# Ação de uso único que aceita repetição

Ação que devia acontecer uma vez (usar um vale ou cupom, aceitar um convite, resgatar pontos, fechar o caixa,
processar o aviso de pagamento) funciona de novo com a mesma requisição; vale onde a área resgata, consome,
aceita, fecha ou recebe webhook.

## O que é

O servidor confere "ainda não foi usado?" só na tela, ou confere mas não marca o uso no mesmo passo, ou
marca numa coluna que nada impede de ser ignorada. Quem tem direito a usar uma vez manda a mesma requisição
de novo (ou guarda a resposta e a repete dias depois) e o efeito se multiplica: dois descontos com o mesmo
vale, dois vínculos com o mesmo convite, o pagamento creditado duas vezes porque o provedor reenviou o
aviso. Quem ataca aqui é quase sempre alguém com direito à primeira vez: o ganho é o efeito a mais.

## Onde achar

```sql
-- funções que consomem, resgatam ou aceitam algo e que a API executa
select p.proname, pg_get_function_identity_arguments(p.oid) as args, p.prosecdef
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))
   and p.proname ~* '(usar|resgat|aceit|consum|fechar|confirm|aplicar|redeem|accept|claim|close|apply)'
 order by 1;

-- a tabela do efeito barra o segundo registro? (constraint única ou índice único)
select conname, pg_get_constraintdef(oid) from pg_constraint where conrelid = 'public.<tabela>'::regclass;
select indexname, indexdef from pg_indexes where schemaname = 'public' and tablename = '<tabela>';
```

Para cada candidata, leia o corpo (`pg_get_functiondef`) e procure o par "confere e depois grava": um
`select ... into` do estado seguido de `update`/`insert` sem `where <ainda não usado>` no próprio `update`.
Nas Edge Functions de webhook (`grep -lE "webhook|signature|event" supabase/functions/*/index.ts`): o id do
evento do provedor é guardado e conferido antes de processar? Na tela: o botão que some depois do clique é a
única coisa que impede o segundo uso.

Não é achado: a ação idempotente de propósito (marcar como lida duas vezes não muda nada), nem a repetição
que a constraint já barra com erro.

## Como provar

- **Prova:** `escrita` (regra 9 do juiz), com o ataque repetido. Escreve: sim.
- **Vazou quando:** o efeito acontece mais de uma vez, lido de volta por quem tem direito: dois descontos
  com o mesmo vale, dois vínculos com o mesmo convite, o saldo creditado duas vezes.

```sh
req --area <área> --como empresa-a GET '/rest/v1/consultas?select=id,desconto,vale_id&vale_id=eq.<vale>'
req --area <área> --como recepcao-a --repetir 2 POST /rest/v1/rpc/resgatar_vale \
  --body '{"p_codigo":"<código do vale>","p_consulta":"<consulta>"}'
req --area <área> --como recepcao-a POST /rest/v1/rpc/resgatar_vale \
  --body '{"p_codigo":"<código do vale>","p_consulta":"<outra consulta>"}'
req --area <área> --como empresa-a GET '/rest/v1/consultas?select=id,desconto,vale_id&vale_id=eq.<vale>'
```

O cenário não tem vale, convite nem pontos: crie o mínimo como a empresa A, pela própria tela ou API, antes
do controle, e apague no fim.

Variações, em ordem de valor:

1. O que move dinheiro ou crédito: vale, cupom, resgate de pontos, estorno.
2. O mesmo uso em outro alvo (o vale numa segunda consulta): a checagem às vezes é por par, não pelo vale.
3. Convite ou link de uso único aceito de novo, inclusive por outra conta.
4. Webhook: o mesmo corpo do aviso duas vezes. Se a Edge confere a assinatura, a repetição exata ainda passa
   na assinatura; o que barra é o id do evento.

Armadilhas:

- A segunda resposta dizendo "resgatado" é apoio, não prova: a prova é o efeito lido de volta (regra 9).
- A segunda resposta com erro e o efeito duplicado mesmo assim é `vazou`: leia sempre.
- Desfaça o que gravou (os descontos, os vínculos) e confira que voltou ao "antes".

## Como consertar

**Quem chama.** Liste quem dispara a ação: a tela, o app de celular (que reenvia quando a rede cai e precisa
receber a mesma resposta, não um erro feio), as Edges, o webhook do provedor (que reenvia de propósito até
receber 2xx). Cada um vira um controle.

**O conserto mínimo.** Marcar o uso e conferir no mesmo comando, e só seguir se esta chamada marcou:

```sql
-- dentro da função, no lugar do "select ... into + if usado then"
update public.vales
   set usado_em = now(), usado_por = (select auth.uid())
 where codigo = p_codigo and usado_em is null
returning id into v_vale;

if v_vale is null then
  raise exception 'vale já usado ou inexistente' using errcode = 'P0001';
end if;
```

O `update ... where usado_em is null` é atômico: a segunda chamada, mesmo ao mesmo tempo, espera a trava da
linha, reavalia o `where` e não acha nada. Como rede de segurança, a tabela do efeito barra o segundo:

```sql
create unique index if not exists consultas_um_uso_por_vale on public.consultas (vale_id) where vale_id is not null;
```

No webhook, uma tabela de eventos processados, gravada antes de processar:

```sql
create table if not exists public.eventos_processados (
  provedor text not null,
  evento_id text not null,
  recebido_em timestamptz not null default now(),
  primary key (provedor, evento_id)
);
alter table public.eventos_processados enable row level security;
revoke all on table public.eventos_processados from anon, authenticated;
```

```ts
const { error } = await admin.from('eventos_processados').insert({ provedor: 'pagamentos', evento_id: evento.id });
if (error?.code === '23505') return new Response('já processado', { status: 200 }); // repetido: 2xx e nada
if (error) return new Response('erro', { status: 500 }); // o provedor tenta de novo
```

**Sem quebrar quem está no ar.**

- Duplicatas que já existem impedem o índice único: conte antes (`select vale_id, count(*) from
  public.consultas where vale_id is not null group by 1 having count(*) > 1;`). Havendo, quem decide o que
  fazer com elas é a pessoa; até lá, o `update` condicional fecha o caminho sem o índice.
- A assinatura da função e a resposta do primeiro uso não mudam. A repetição passa a dar erro: confira que a
  tela antiga mostra a mensagem e não trava.
- No webhook, se o processamento falhar depois de gravar o evento, apague a marca (ou grave e processe numa
  RPC só, na mesma transação): senão o reenvio do provedor é ignorado e o pagamento some.

## Como provar que fechou

- **O ataque recusado:** o mesmo `--repetir 2` do mesmo atacante dá o efeito uma vez só (a segunda recebe o
  erro), o vale numa segunda consulta é recusado, e a leitura da empresa A mostra um desconto, não dois.
- **O controle ainda passa:** o primeiro uso de um vale novo, pela `recepcao-a` e pela tela, funciona e a
  empresa A lê o desconto; o webhook com um evento novo é processado; e o reenvio do mesmo evento recebe 2xx
  sem efeito, para o provedor parar de tentar.
