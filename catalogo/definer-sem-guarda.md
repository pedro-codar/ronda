# A rotina com poder de administrador confia no id que veio do pedido

Uma função que roda com mais poder que quem a chama (passa por cima da regra de acesso) decide a empresa, o
usuário ou o objeto pelo que recebe no pedido; vale onde a área chama função do banco, gatilho ou rotina privilegiada.

## O que é

Alguns trechos do sistema rodam com os direitos do dono do banco, e não com os de quem pediu: para eles a
regra de acesso que separa os clientes não existe. Isso é útil (somar dados de várias tabelas, gravar onde o
usuário não grava direto), mas joga toda a segurança dentro do próprio código. Se a função recebe "de qual
clínica" ou "de qual paciente" como parâmetro e confia no valor, qualquer conta logada (e, se a função
estiver aberta, qualquer um) troca o id e lê ou grava na empresa dos outros. Do lado de fora, parece uma
chamada comum; por dentro, é uma porta que não pergunta quem está entrando.

As variantes do mesmo erro: a função que confere a sessão só para saber se há alguém logado e depois usa o
id do parâmetro; a conferência opcional, que só roda quando um parâmetro vem preenchido (e some quando ele
não vem); a função feita para um gatilho ou para o agendador que ficou chamável pela API; e o gatilho
privilegiado que grava no registro pai a partir de uma chave da linha nova, sem conferir de quem é o pai.

### A regra de negócio que ela costuma quebrar

"Cada empresa só vê e só mexe no que é dela", no ponto em que essa regra deixa de ser automática: os
resumos, os totais, os relatórios e as ações que mexem em várias tabelas de uma vez. Também "só a equipe da
clínica mexe na agenda dela" quando a agenda é alterada por uma função, e não direto na tabela.

## Onde achar

### Como costuma aparecer

São exemplos do jeito de errar, não roteiro: o equivalente no projeto pode ter outro nome e outra forma.

- **Supabase / Postgres:** a função `SECURITY DEFINER` (roda como `postgres`, sem RLS) chamada por
  `/rest/v1/rpc/<funcao>` que recebe `p_clinica_id` ou `p_usuario_id` e não cruza com `auth.uid()`; ou que
  tem `if p_usuario_id is not null then <confere>`; ou que nasceu para um gatilho e ficou com EXECUTE para
  `authenticated` (toda função nasce com EXECUTE para `PUBLIC`).
- **Firebase:** a Cloud Function chamável (`onCall`) que usa o Admin SDK, que ignora as regras do
  Firestore, e lê `data.escolaId` sem comparar com o que `context.auth` diz do usuário.
- **API própria (Node, Next, Express):** o serviço interno que conecta ao banco com um usuário que vê tudo
  (sem o escopo do cliente) e é exposto numa rota com `req.body.lojaId`; ou o job de relatório reaproveitado
  como endpoint.

Não é achado: a função privilegiada que lê a empresa da sessão (ou de uma função de apoio que lê a sessão) e
recusa o id de fora dela, e a que só roda por dentro (gatilho, agendador) sem permissão de execução para a API.

## Como provar

A comprovação mostra que a conta da empresa B, criada pelo Ronda no sistema local da pessoa, consegue o dado
da empresa A ao chamar a função com o id da A, enquanto a própria A recebe o mesmo dado pela mesma chamada.
Quando a função grava, o efeito cai só no dado de teste da A e é desfeito no fim.

- **Prova:** `leitura` (regras 1 a 4 do juiz); `diferencial` quando a função devolve só contagem ou
  verdadeiro e falso (regra 6); `escrita` quando ela grava (regra 9). Escreve: só a função que grava.
- **Vazou quando:** a marca da empresa A (canário, ou id marcado que não foi mandado) volta para a
  empresa B ou sem login, e a A recebe pela mesma requisição; ou a escrita da B muda o dado da A.

```sh
# o controle: a empresa A chama a função com o próprio id
req --area <área> --como empresa-a GET '/rest/v1/rpc/<funcao>?p_clinica_id={{empresa_a}}'
# a comprovação: a empresa B e quem não tem login chamam com o id da A
req --area <área> --como empresa-b GET '/rest/v1/rpc/<funcao>?p_clinica_id={{empresa_a}}'
req --area <área> --como sem-login GET '/rest/v1/rpc/<funcao>?p_clinica_id={{empresa_a}}'
```

O caminho é o da função no projeto: numa API própria, a rota que a tela chama (`POST '/api/relatorios/resumo'`
com o id no corpo). O que mais vale tentar, em ordem: dois ids, o da B onde a função confere e o da A onde
ela age (`p_clinica_id={{empresa_b}}&p_paciente_id={{paciente_a}}`); a mesma chamada sem o parâmetro que
liga a conferência; a função que grava, por `POST`, com a A lendo o efeito depois; a contagem ou o
verdadeiro e falso, pelo diferencial entre o id da A e um de ninguém (`--repetir 2` para ver que é estável);
e o gatilho pela chave do pai (a B grava a linha filha apontando o pai da A, e a A lê o pai mudado).

Armadilhas: a chamada por `GET` roda só de leitura, então a função que grava precisa de `POST`; se a A
também não recebe o canário, a função filtra por algo que o cenário não tem (um período, um status) e o
resultado é `inconclusivo` até ajustar os parâmetros; se a A recebe o mesmo erro, a função está quebrada para
todos; e a função que nem a A alcança (só a chave de serviço) tem como controle o caminho legítimo que a chama.

## Como consertar

**Quem chama.** Antes de mexer, liste quem chama a função: a tela, as rotas e Edges do servidor (e se elas
usam o token de quem chama ou a chave de serviço), as outras funções, os gatilhos e o agendador. Quem chama
de dentro do banco ou com a chave de serviço não tem sessão de usuário: o conserto não pode quebrá-los.

**O conserto mínimo.** A função confere, pela sessão, que quem chama pertence à empresa do id recebido e
recusa antes de fazer qualquer coisa. No Postgres, numa migration nova, partindo da definição que está no
banco agora (`pg_get_functiondef`) e com a mesma assinatura:

```sql
create or replace function public.resumo_da_clinica(p_clinica_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  -- a empresa vem do pedido, mas quem decide se pode é a sessão
  if p_clinica_id is null or p_clinica_id not in (select public.minhas_clinicas()) then
    raise exception 'acesso negado' using errcode = '42501';
  end if;
  return (select jsonb_build_object('pacientes', count(*))
            from public.pacientes where clinica_id = p_clinica_id);
end;
$$;

revoke execute on function public.resumo_da_clinica(uuid) from public, anon;
grant execute on function public.resumo_da_clinica(uuid) to authenticated;
```

A conferência opcional passa a valer sempre. A função só de gatilho ou do agendador perde o EXECUTE para a
API (`revoke execute ... from public, anon, authenticated`), e o gatilho e o agendador continuam. O gatilho
pela chave do pai confere, antes de gravar, que o pai é da mesma empresa da linha nova. No Firebase, a
Cloud Function lê as empresas do usuário a partir de `context.auth.uid` e recusa com `permission-denied`;
numa API própria, o id do pedido é comparado com a empresa da sessão (`req.usuario.clinicas.includes(id)`)
antes da consulta privilegiada.

**Sem quebrar quem está no ar.**

- Mantenha o nome, os parâmetros e o formato da resposta: o app publicado chama a mesma assinatura. No
  Postgres, mudar o tipo de um parâmetro cria uma função nova ao lado da velha, e a velha segue aberta.
- Quem chama sem sessão (a chave de serviço, o banco) e precisa da função ganha um caminho próprio, sem
  permissão para a API, em vez de a conferência afrouxar.
- `set search_path = ''` obriga o nome completo (`public.pacientes`) em todo o corpo: confira cada tabela e
  função citada, ou a função quebra na primeira chamada.

## Como provar que fechou

- **A tentativa recusada:** a mesma chamada da empresa B com o id da A, e a sem login, recebem erro (403 ou
  401, ou o erro da função) sem o canário; a escrita cruzada não muda o que a A lê; no diferencial, o id
  da A e o de ninguém dão a mesma resposta.
- **O controle ainda passa:** a empresa A, pela mesma requisição com o id dela, recebe o canário; e cada
  caminho do "Quem chama" (a tela, a Edge, o gatilho, o agendador) continua funcionando para quem tem
  direito.
