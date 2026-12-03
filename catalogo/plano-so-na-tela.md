# Limite do plano ou da assinatura imposto só na tela

A empresa com a assinatura vencida, ou sem o recurso no plano, é bloqueada pela tela, mas o servidor
executa mesmo assim; vale em toda área que grava dado ou tem recurso que depende do plano (e no sistema
que cobra por uso: mensagens, IA, número de usuários).

## O que é

Sistema vendido por assinatura decide o que cada empresa pode pelo plano: quantos usuários, quais módulos,
quantos envios. É comum a regra morar só no front: uma rota protegida que leva à tela de pagamento quando a
assinatura venceu, um `if (plano.tem('teleconsulta'))` que esconde o menu. O servidor não pergunta nada: a
função, a Edge e a policy de escrita só conferem a empresa. A empresa que parou de pagar (ou a conta nova
do cadastro público, que nasce sem plano pago) usa tudo pela API, e o que custa dinheiro ao dono do sistema
(mensagem, IA, nota fiscal) sai sem cobrança. Também entra o teto do plano (o quinto usuário num plano de
quatro) conferido só na tela.

## Onde achar

```sql
-- onde o plano e a assinatura ficam (tabelas e colunas com esses nomes)
select table_name, column_name from information_schema.columns
 where table_schema = 'public'
   and column_name ~* '(plano|plan|assinatura|subscription|recurso|feature|limite|limit|status_pag|vence|expira)'
 order by 1, 2;

-- quem no servidor olha o plano: se só aparecem leituras, nenhuma escrita confere
select p.proname, p.provolatile from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.prosrc ~* '(plano|plan_|assinatura|subscription|recurso|feature)'
 order by 1;

-- policies que olham o plano
select tablename, policyname, cmd from pg_policies
 where schemaname = 'public' and coalesce(qual, '') || coalesce(with_check, '') ~* '(plano|plan|assinatura|subscription)';
```

Na tela: `grep -rnE "plano|plan|assinatura|subscription|feature|hasFeature|bloque" src` mostra o que o
front bloqueia; para cada bloqueio, a função, a Edge ou a tabela que a tela chamaria, e se o servidor faz
a mesma pergunta. Nas Edges: `grep -rnE "plan|plano|subscription|assinatura" supabase/functions`.

## Como provar

- **Prova:** `escrita` (regra 9 do juiz), com o dado da própria empresa: o controle é a leitura depois,
  pela própria conta. Ou `diferencial` do mesmo pedido em dois estados (com o plano e sem), com a nota
  `"state"` (o juiz, "As provas"). Escreve: sim.
- **Atacante:** a empresa sem o recurso: a empresa A com o plano tirado no banco local (e devolvido no
  fim), ou uma conta do cadastro público, que nasce sem plano pago (`{{email_novo}}`).
- **Vazou quando:** a empresa sem o recurso (ou com a assinatura vencida) grava pela API e lê de volta o
  que gravou, ou dispara a ação que o plano não tem.

```sh
req --area <área> --como empresa-a POST '/rest/v1/rpc/<funcao do recurso>' --body '{"p_clinica_id":"{{empresa_a}}"}'
# no banco local: a empresa A perde o recurso (ou a assinatura vence); anote o valor de antes
req --area <área> --como empresa-a POST '/rest/v1/rpc/<funcao do recurso>' --body '{"p_clinica_id":"{{empresa_a}}"}'
req --area <área> --como empresa-a GET '/rest/v1/<tabela do efeito>?select=*&id=eq.<id que voltou>'
# no banco local: devolva o plano da empresa A
```

Variações, em ordem de valor:

1. O que custa dinheiro ou sai da máquina (mensagem, IA, nota fiscal): uma chamada pontual pode, em lote
   só com a aprovação da pessoa.
2. O teto: o usuário a mais, o paciente a mais, além do limite do plano.
3. O módulo inteiro fora do plano (as escritas dele).
4. A assinatura vencida gravando qualquer coisa.

Armadilhas:

- Mudar o plano pelo banco local é preparar o estado, não prova: a prova é o `req` antes e depois, e a
  mudança vai descrita na nota `"state"`.
- Escrita direta na tabela costuma ser barrada por grant; a escrita real passa pela função ou pela Edge.

## Como consertar

**Quem chama.** Liste os caminhos do recurso: as telas (e o bloqueio de cada uma), as funções e Edges que
elas chamam, e os que não passam pela tela (o agendador que dispara mensagens, o webhook). O agendador de
uma empresa que parou de pagar também devia parar: é decisão da pessoa, não do conserto.

**O conserto mínimo**, numa migration nova: uma função de apoio que responde no servidor se a empresa tem
o recurso, usada pela função, pela Edge e pela policy de escrita.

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

-- na policy de escrita do módulo
create policy teleconsultas_so_no_plano on public.teleconsultas as restrictive for insert to authenticated
  with check (public.clinica_tem_recurso(clinica_id, 'teleconsulta'));
```

A policy `as restrictive` soma com AND às que já existem: não precisa reescrevê-las. Na função do recurso,
a mesma pergunta antes de agir (`if not public.clinica_tem_recurso(p_clinica_id, 'teleconsulta') then
raise exception 'recurso fora do plano' using errcode = '42501'; end if;`). Na Edge, antes de chamar o
serviço pago:

```ts
const { data: tem } = await doUsuario.rpc('clinica_tem_recurso', { p_clinica: clinica_id, p_recurso: 'mensagens' });
if (!tem) return new Response(JSON.stringify({ erro: 'recurso fora do plano' }), { status: 402 });
```

**Sem quebrar quem está no ar.**

- A empresa que já usa o recurso hoje sem tê-lo no plano (cortesia, plano antigo, erro de cadastro) perde
  o acesso no dia. Antes de publicar, liste quem usa e não tem (`select distinct clinica_id from
  public.teleconsultas where not public.clinica_tem_recurso(clinica_id, 'teleconsulta')`, rodado como dono)
  e leve a lista à pessoa: é decisão de negócio.
- Só a escrita e a ação fecham: a leitura do que a empresa já tem continua (ela precisa ver os próprios
  dados, até para exportar).
- Mantenha a assinatura das funções e a forma das respostas; o caso novo é só o erro.

## Como provar que fechou

- **O ataque recusado:** a mesma chamada da empresa sem o recurso (o mesmo estado da prova) recebe o erro,
  e a leitura depois não mostra nada gravado.
- **O controle ainda passa:** a empresa A, com o plano devolvido, faz a mesma chamada e o efeito aparece na
  leitura; desfaça no fim. A leitura dos dados antigos continua para a empresa sem o recurso.
