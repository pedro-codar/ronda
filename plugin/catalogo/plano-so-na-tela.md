# O limite do plano ou da assinatura só existe na tela

A empresa com a assinatura vencida, ou sem o recurso no plano, é barrada pela tela, mas o servidor executa
mesmo assim; vale em toda área que grava ou usa recurso que depende do plano (e no que se cobra por uso).

## O que é

Sistema vendido por assinatura decide o que cada empresa pode pelo plano: quantos usuários, quais módulos,
quantos envios. É comum a regra morar só no front: uma rota que leva à tela de pagamento quando a assinatura
venceu, um `if` que esconde o menu do módulo. O servidor não pergunta nada, e a empresa que parou de pagar
(ou a conta nova do cadastro público, que nasce sem plano pago) usa tudo pela API. O que custa dinheiro ao
dono do sistema (mensagem, IA, nota fiscal) sai sem cobrança.

Também entra o teto do plano conferido só na tela: o quinto usuário num plano de quatro, a centésima sala
num plano de cinquenta. O plano que muda no cadastro antes de o pagamento ser confirmado (o checkout que grava o
plano ao abrir, a troca de plano sem assinatura paga) é a classe vizinha,
[acesso-antes-do-pagamento](acesso-antes-do-pagamento.md): aqui o plano está certo e não é conferido; lá o plano
nem devia estar ali.

### A regra de negócio que ela costuma quebrar

As regras comerciais do mapa do negócio: "quem não pagou não usa", "o módulo de teleconsulta é do plano
completo", "o plano básico tem até quatro usuários", "cada envio de mensagem conta na cota do mês". É a
classe em que o prejuízo é do dono do sistema, não de um cliente.

## Onde achar

### Como costuma aparecer

São exemplos do jeito de errar, não roteiro: o equivalente no projeto pode ter outro nome e outra forma.

- **Supabase / Postgres:** a tabela de assinaturas e planos que só o front lê; as funções e Edges do módulo
  pago, e as policies de escrita dele, que só conferem a empresa.
- **Firebase:** o plano gravado no documento da escola e lido só no app; as regras do Firestore e as Cloud
  Functions do módulo pago não olham o campo.
- **API própria (Node, Next, Express):** o middleware do Next que redireciona para a página de pagamento
  só nas rotas de página, e não nas rotas de API (`/api/...`); ou a checagem `if (plano.tem('relatorios'))`
  no componente e não na rota.

Não é achado: a leitura do que a empresa já tem. Mesmo vencida, ela costuma poder ver e exportar os
próprios dados; o mapa do negócio diz o que fica aberto.

## Como provar

A comprovação usa a empresa A de teste, criada pelo Ronda no sistema local da pessoa: primeiro ela usa o
recurso com o plano; depois o plano é tirado no banco local, ela tenta de novo pela API e lê se gravou. No
fim o plano volta e o que foi gravado sai. Nada de cliente real, e o que chama serviço pago sai uma vez só.

- **Prova:** `escrita` (regra 9 do juiz), com o dado da própria empresa: o controle é a leitura depois,
  pela própria conta. Ou `diferencial` do mesmo pedido em dois estados (com o plano e sem), com a nota
  `"state"` (o juiz, "As provas"). Escreve: sim.
- **Quem comprova:** a empresa sem o recurso: a empresa A com o plano tirado no banco local (e devolvido no
  fim), ou uma conta do cadastro público, que nasce sem plano pago (`--como nova`).
- **Vazou quando:** a empresa sem o recurso (ou com a assinatura vencida) grava pela API e lê de volta o
  que gravou, ou dispara a ação que o plano não tem.

```sh
# o controle: a empresa A, com o plano, usa o recurso
req --area <área> --como empresa-a POST '/rest/v1/rpc/<funcao do recurso>' --body '{"p_clinica_id":"{{empresa_a}}"}'
# no banco local: a empresa A perde o recurso (ou a assinatura vence); anote o valor de antes
# a comprovação: o mesmo pedido, sem o plano, e a leitura do efeito
req --area <área> --como empresa-a POST '/rest/v1/rpc/<funcao do recurso>' --body '{"p_clinica_id":"{{empresa_a}}"}'
req --area <área> --como empresa-a GET '/rest/v1/<tabela do efeito>?select=*&id=eq.<id que voltou>'
# no banco local: devolva o plano da empresa A
```

Numa API própria, a rota do módulo (`POST '/api/teleconsultas'`). O que mais vale tentar, em ordem: o que
custa dinheiro ou sai da máquina (uma chamada pontual pode; em lote, só com a aprovação da pessoa); o teto
(o usuário a mais); o módulo inteiro fora do plano; e a assinatura vencida gravando qualquer coisa.

Armadilhas: mudar o plano no banco local é preparar o estado, não prova (a prova é o `req` antes e depois,
com a mudança descrita na nota `"state"`); e a escrita direta no dado costuma ser barrada por permissão, então
a escrita real passa pela função ou pela rota.

Para montar o estado: a empresa de teste costuma nascer sem assinatura, e o controle precisa dela COM o plano.
Ligue a assinatura e o plano da empresa de teste só durante a prova, mudando só a linha dela no banco local, e
sem disparar os gatilhos que avisam gente de verdade (o e-mail de boas-vindas, a nota fiscal, o aviso ao
financeiro): se a mudança dispara um gatilho assim, prefira o caminho que o próprio sistema usa para a
cortesia, ou desligue só aquele gatilho na transação do preparo. No fim, devolva o estado de antes e diga isso
na nota.

## Como consertar

**Quem chama.** Liste os caminhos do recurso: as telas e o bloqueio de cada uma, as funções e rotas que elas
chamam, e o que não passa pela tela (o agendador que dispara mensagens, o webhook). Se o agendador de uma
empresa que parou de pagar também deve parar é decisão da pessoa, não do conserto.

**O conserto mínimo.** Uma função de apoio responde no servidor se a empresa tem o recurso, e toda escrita e
toda ação do módulo pergunta a ela antes. No Postgres, numa migration nova:

```sql
create or replace function public.clinica_tem_recurso(p_clinica uuid, p_recurso text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  -- sem assinatura nenhuma, a resposta é false (nunca null, que um "if not" deixaria passar)
  select coalesce((select (pl.recursos ->> p_recurso)::boolean and a.status = 'ativa'
                     from public.assinaturas a join public.planos pl on pl.id = a.plano_id
                    where a.clinica_id = p_clinica), false)
$$;
revoke execute on function public.clinica_tem_recurso(uuid, text) from public, anon;
grant execute on function public.clinica_tem_recurso(uuid, text) to authenticated;

-- "as restrictive" soma com AND às policies que já existem: não precisa reescrevê-las
create policy teleconsultas_so_no_plano on public.teleconsultas as restrictive for insert to authenticated
  with check (public.clinica_tem_recurso(clinica_id, 'teleconsulta'));
```

A função do recurso e a Edge que chama o serviço pago fazem a mesma pergunta antes de agir (com erro 402 ou
`42501`). No Firebase, a regra de escrita e a Cloud Function leem o plano do documento da empresa; numa API
própria, um middleware `exigeRecurso('teleconsulta')` nas rotas do módulo, com o plano lido do banco.

**Sem quebrar quem está no ar.**

- A empresa que já usa o recurso sem tê-lo no plano (cortesia, plano antigo, erro de cadastro) perde o
  acesso no dia. Antes de publicar, liste quem usa e não tem, e leve a lista à pessoa: é decisão de negócio.
- Só a escrita e a ação fecham: a leitura do que a empresa já tem continua.
- Mantenha a assinatura das funções e a forma das respostas; o caso novo é só o erro.

## Como provar que fechou

- **A tentativa recusada:** a mesma chamada da empresa sem o recurso (o mesmo estado da comprovação) recebe o
  erro, e a leitura depois não mostra nada gravado.
- **O controle ainda passa:** a empresa A, com o plano devolvido, faz a mesma chamada e o efeito aparece na
  leitura (desfeito no fim); a leitura dos dados antigos continua para a empresa sem o recurso.
