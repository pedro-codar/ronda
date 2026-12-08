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
não vem); a função feita para um gatilho ou para o agendador que ficou chamável pela API; o ajudante interno,
feito para ser chamado só por outra função do servidor, que ficou alcançável porque a plataforma dá
permissão de execução a toda função ou rota nova por padrão, e que confia no id da conta que recebe como
parâmetro (quem o escreveu pensou "só a outra função me chama, e ela já conferiu"); o gatilho privilegiado
que grava no registro pai a partir de uma chave da linha nova, sem conferir de quem é o pai; e a função
privilegiada que grava numa tabela comum a todos os clientes (as permissões dos papéis padrão, o catálogo de
preços, a configuração global) e só confere se quem chama é administrador de alguma empresa: como qualquer pessoa
que se cadastra vira administradora da própria, qualquer pessoa muda o que vale para todas.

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

### Os ajudantes internos

A função "de dentro" é a que ninguém revisa como porta: o saldo da conta, o débito, o recálculo, a baixa
do estoque, chamados por uma função maior que já conferiu quem pede. Liste os ajudantes internos da área (o
que só outra função do servidor chama) e, para cada um, confira uma de duas coisas: a permissão de execução
foi retirada de quem usa a API, ou ele lê quem chama da sessão, e não do parâmetro. O que nasce aberto
depende da plataforma:

- **Supabase / Postgres:** toda função nasce com EXECUTE para `PUBLIC`, e a do schema exposto vira
  `/rest/v1/rpc/<funcao>`; o ajudante `debitar_saldo(p_conta_id, p_valor)` que só a função de compra
  chamava responde a qualquer logado.
- **Next.js:** o ajudante posto num arquivo com `'use server'` vira Server Action, e toda Server Action é
  um endpoint público por POST (a documentação do Next pede para tratar cada uma como rota aberta), mesmo
  que só outra ação o use; a rota em `app/api/` existe para quem souber o caminho.
- **Firebase:** toda função exportada no `index` é publicada; o ajudante `onCall` (ou `onRequest`) que a
  outra função chamava por HTTP fica chamável por qualquer um com o app.
- **API própria (Node, Express):** a rota "interna" (`/interno/recalcular`) montada antes do middleware de
  login, ou num roteador que não o usa.

A mensagem de erro do ajudante também conta: o "saldo insuficiente: disponível 1.250,00" devolvido para a
conta de outra pessoa entrega o valor dela, mesmo quando a ação é recusada. Esse vazamento pelo erro é da
classe [exposicao-excessiva](exposicao-excessiva.md).

### A tabela comum a todos os clientes

Alguns dados valem para todos os clientes ao mesmo tempo: as permissões dos papéis padrão, o catálogo de preços
ou de planos, a configuração global. A tabela não tem coluna de empresa, e é comum a equipe fechar a escrita
direta nela e esquecer as funções privilegiadas antigas que gravam ali por dentro e só conferem um papel de
empresa ("é dono ou administrador de alguma clínica"). Quem se cadastra vira dono da própria empresa, então
qualquer pessoa altera o que vale para todas: dá a um papel externo uma permissão interna em todas as empresas,
muda o preço de um plano para todo mundo. O papel acima de todas as empresas é o da plataforma (a equipe que
opera o sistema), e confundir os dois é parente de [alvo-de-papel-acima](alvo-de-papel-acima.md).

Para cada tabela sem coluna de empresa com a escrita direta fechada, liste as funções privilegiadas que gravam
nela (insert, update, delete) e confira que exigem um papel da plataforma, guardado onde nenhuma empresa grava,
ou que só o servidor as alcança (sem permissão de execução para a API); nunca um papel de empresa.

- **Supabase / Postgres:** as funções `SECURITY DEFINER` cujo corpo grava na tabela comum, chamáveis por
  `authenticated`, que conferem `tem_papel(<qualquer clínica>, 'dono')` ou um `exists` em `vinculos` sem fixar a
  clínica:

  ```sql
  select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where p.prosecdef and p.prokind = 'f' and n.nspname = 'public'
     and pg_get_functiondef(p.oid) ~* '(insert\s+into|update|delete\s+from)\s+(public\.)?permissoes_padrao\M'
     and has_function_privilege('authenticated', p.oid, 'execute');
  ```

- **Firebase:** a Cloud Function que grava em `config/permissoesPadrao` depois de conferir só o claim `admin`, que
  o próprio cadastro dá ao dono de cada empresa.
- **API própria (Node, Next, Express):** a rota `PUT /api/permissoes-padrao` atrás de `exigePapel('admin')`, em
  que `admin` é o administrador da empresa de quem chama.

### A função que só o servidor executa ainda tem quem a chama

Fechar a permissão de execução para a API não fecha o caso: a função restrita ao servidor ainda é chamada por
alguém (a rota do servidor, a Edge Function, o serviço do meio), e esse chamador é a porta. Ela só é "sem
vulnerabilidade" depois de olhar quem a chama e conferir que o chamador aplica a mesma regra de visibilidade que
a tabela aplica para quem tem login: a empresa, o dono do registro, a área isolada, a atribuição ("o vendedor só vê
os próprios clientes"). O chamador que confere só uma permissão genérica da equipe ("pode ver relatórios") e
passa adiante o id que veio no pedido entrega, pela função privilegiada, o registro que aquela pessoa não veria
pela tabela. A nota "ninguém de fora executa" não basta: diga quem a chama e que regra o chamador aplica.

Não é achado: a função privilegiada que lê a empresa da sessão (ou de uma função de apoio que lê a sessão) e
recusa o id de fora dela; a que só roda por dentro (gatilho, agendador) sem permissão de execução para a API,
quando quem a dispara não leva dado de quem pede; e o ajudante interno que ficou sem a permissão de execução para
quem usa a API, cujos chamadores aplicam a mesma regra de visibilidade da tabela.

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
o gatilho pela chave do pai (a B grava a linha filha apontando o pai da A, e a A lê o pai mudado); e o
ajudante interno chamado direto, com o id da conta da A, olhando também o texto do erro (o valor da A que
ele conta, mesmo recusando).

Na tabela comum a todos os clientes, a prova é `escrita` medida em outra empresa: a dona da empresa B (como
qualquer um que se cadastra) chama a função que grava na tabela comum e dá uma permissão inofensiva (só de
leitura) a um papel que hoje não tem nenhuma; a leitura depois é de uma conta da empresa A com aquele papel, que
passa a ter a permissão; em seguida a mesma função (ou a de remover) apaga o que foi gravado, e a leitura da A
confere que voltou ao "antes".

```sh
# o controle: a conta da A com o papel sem permissão lê o que pode (nada)
req --area <área> --como recepcao-a GET '/rest/v1/rpc/minhas_permissoes'
# a comprovação: a dona da B grava na tabela comum, e a A lê de novo
req --area <área> --como empresa-b POST '/rest/v1/rpc/definir_permissao_padrao' \
  --body '{"p_papel":"<papel sem permissão>","p_permissao":"<permissão só de leitura>"}'
req --area <área> --como recepcao-a GET '/rest/v1/rpc/minhas_permissoes'
```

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

A conferência opcional passa a valer sempre. A função só de gatilho, do agendador ou de outra função (o
ajudante interno) perde o EXECUTE para a API (`revoke execute ... from public, anon, authenticated`), e o
gatilho, o agendador e a função `SECURITY DEFINER` que a chama continuam, porque rodam como o dono; se quem
chama o ajudante roda com os direitos do usuário, o revoke quebra esse caminho, e aí o ajudante passa a ler
quem chama da sessão. Fora do Postgres, o ajudante sai do que é publicado: no Next, vai para um módulo só do
servidor (`import 'server-only'`, sem `'use server'`); no Firebase, vira uma função comum importada, não
exportada no `index`; numa API própria, deixa de ser rota ou passa pelo middleware de login. O gatilho
pela chave do pai confere, antes de gravar, que o pai é da mesma empresa da linha nova. No Firebase, a
Cloud Function lê as empresas do usuário a partir de `context.auth.uid` e recusa com `permission-denied`;
numa API própria, o id do pedido é comparado com a empresa da sessão (`req.usuario.clinicas.includes(id)`)
antes da consulta privilegiada.

Na tabela comum a todos os clientes, a função exige o papel da plataforma, guardado numa tabela que nenhuma
empresa grava, ou, se só o servidor a usa, perde a permissão de execução para a API:

```sql
create or replace function public.definir_permissao_padrao(p_papel text, p_permissao text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  -- o que vale para todas as clínicas é da equipe da plataforma, não do dono de uma clínica
  if not exists (select 1 from public.equipe_da_plataforma where usuario_id = (select auth.uid())) then
    raise exception 'acesso negado' using errcode = '42501';
  end if;
  insert into public.permissoes_padrao (papel, permissao) values (p_papel, p_permissao)
  on conflict do nothing;
end;
$$;
```

Se a tela do dono usava essa função para ajustar os papéis da própria empresa, o que ele quer é uma tabela por
empresa (com a coluna da empresa), não a comum: é uma mudança de comportamento, e a decisão vai à pessoa com a
recomendação.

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
  da A e o de ninguém dão a mesma resposta; o ajudante interno chamado direto recebe a recusa (sem permissão
  de execução, a rota que não existe mais, ou o erro da conferência pela sessão), sem valor da A no erro; a
  dona da B chamando a função da tabela comum recebe a recusa, e a leitura da conta da A não muda.
- **O controle ainda passa:** a empresa A, pela mesma requisição com o id dela, recebe o canário; e cada
  caminho do "Quem chama" (a tela, a Edge, o gatilho, o agendador) continua funcionando para quem tem
  direito; e a equipe da plataforma (ou o servidor) ainda grava na tabela comum.
