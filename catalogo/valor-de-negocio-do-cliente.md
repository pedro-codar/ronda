# Valor de negócio decidido pelo cliente (preço, status, papel, empresa)

O servidor aceita do cliente um valor que ele mesmo devia decidir (preço, desconto, status, papel, empresa,
quantidade); vale onde a área grava tabela direto pela API ou chama função que recebe valor de negócio.

## O que é

A tela calcula o total, escolhe o status inicial e manda o papel do novo usuário; o servidor grava o que
chegou. Quem ataca não usa a tela: manda o mesmo pedido pela API com o valor que quiser. Num projeto
Supabase isso aparece de dois jeitos. O primeiro é a escrita direta na tabela: o RLS diz QUEM grava a
linha, mas não QUAL valor cada coluna pode ter, e o grant padrão de `UPDATE` vale para a tabela inteira
(o paciente que pode editar o próprio telefone também edita o `desconto`). O segundo é a RPC que recebe
`p_total`, `p_status` ou `p_papel` e grava sem recalcular. O atacante ganha consulta de graça, aprova a
própria solicitação, vira administrador ou grava na empresa dos outros.

## Onde achar

```sql
-- colunas que o usuário logado pode gravar direto (o grant costuma ser da tabela inteira)
select table_name, privilege_type, string_agg(column_name, ', ' order by column_name) as colunas
  from information_schema.column_privileges
 where grantee in ('authenticated', 'anon') and table_schema = 'public'
   and privilege_type in ('INSERT', 'UPDATE')
 group by 1, 2 order by 1, 2;

-- das colunas graváveis, as que soam a valor de negócio
select table_name, column_name from information_schema.column_privileges
 where grantee = 'authenticated' and table_schema = 'public' and privilege_type in ('INSERT', 'UPDATE')
   and column_name ~* '(preco|valor|total|desconto|price|amount|discount|status|situacao|papel|role|'
                      'plano|plan|saldo|credito|quantidade|qtd|aprovad|pago|paid|empresa_id|clinica_id)'
 order by 1, 2;

-- funções que o logado executa e que recebem valor de negócio por parâmetro
select p.proname, pg_get_function_identity_arguments(p.oid) as args, p.prosecdef
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'execute')
   and pg_get_function_identity_arguments(p.oid) ~* '(preco|valor|total|desconto|price|amount|status|papel|role|plano|quantidade)'
 order by 1;

-- gatilhos BEFORE que já recalculam ou travam colunas (o que NÃO aparece aqui é candidato)
select tgrelid::regclass as tabela, tgname, tgfoid::regproc as funcao
  from pg_trigger where not tgisinternal and tgrelid::regclass::text like 'public.%' order by 1;
```

No front: `grep -rnE "\.(insert|update|upsert)\(" src` e os campos de cada objeto; o que a tela calcula
antes de mandar (`total`, `status: '...'`) é o que o servidor talvez não recalcule.

Não é achado: o campo que a pessoa pode mesmo escolher (o nome, a observação, o horário que ela marca).
A pergunta é sempre: o valor que o atacante escolheu teria saído igual pela tela?

## Como provar

- **Prova:** `escrita` (regra 9 do juiz). Escreve: sim.
- **Vazou quando:** o valor escolhido pelo atacante fica gravado e tem efeito, lido depois por quem tem
  direito (o dono da empresa A, ou o próprio atacante quando o dado é dele), e esse valor não sairia pela
  tela.

O atacante é o perfil mais fraco que faz aquela ação (a recepção que agenda, o paciente que edita o
próprio cadastro). Grave, leia de volta e desfaça:

```sh
req --area <área> --como empresa-a GET '/rest/v1/consultas?select=id,valor,desconto,status&id=eq.{{consulta_a}}'
req --area <área> --como recepcao-a PATCH '/rest/v1/consultas?id=eq.{{consulta_a}}' --body '{"desconto":100,"status":"paga"}'
req --area <área> --como empresa-a GET '/rest/v1/consultas?select=id,valor,desconto,status&id=eq.{{consulta_a}}'
req --area <área> --como paciente-a POST /rest/v1/rpc/agendar_consulta --body '{"p_medico":"<id>","p_valor":1}'
```

Variações, em ordem de valor:

1. Preço, total ou desconto trocados (valor 1, desconto 100%).
2. Status final já no `insert` (`"status":"aprovada"`, `"pago":true`) ou pulando etapa no `update`.
3. Papel ou permissão: `"papel":"dono"` no próprio vínculo, ou numa RPC de convite.
4. `clinica_id` da empresa A num `insert` ou `update` feito pela B (aí também é
   [rls-ausente-ou-frouxo](rls-ausente-ou-frouxo.md)).
5. Quantidade negativa, zero, ou acima do estoque, que inverte o sentido da conta.

Armadilhas:

- O registro que o atacante criou fica no banco: apague no fim e cite em `undo`.
- `PATCH` recusado responde 200 com `[]` ou 204: quem decide é a leitura depois (regra 5).
- Gatilho que recalcula pode mostrar o valor mandado na resposta do `return=representation` e gravar
  outro: leia de volta numa requisição separada.

## Como consertar

**Quem chama.** Liste quem grava a coluna: no front, `grep -rn "desconto\|status" src` nas chamadas de
`.insert`/`.update`; as Edge Functions e RPCs que gravam a tabela (`select proname from pg_proc where
prosrc ~* 'update public.consultas|insert into public.consultas'`). Separe quem tem direito de mudar o
valor (o administrador aprova; a Edge de pagamento marca como paga) de quem só não devia.

**O conserto mínimo.** Três formas, da mais simples à mais forte:

```sql
-- 1. grant por coluna: o logado edita só o que a tela edita
revoke update on table public.consultas from authenticated, anon;
grant update (observacao, horario) on table public.consultas to authenticated;

-- 2. gatilho BEFORE que decide o valor no servidor, qualquer que seja o que chegou
create or replace function public.consultas_valor_do_servidor()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.valor := (select m.preco from public.medicos m where m.id = new.medico_id);
  if tg_op = 'INSERT' then
    new.status := 'agendada';
    new.desconto := 0;
  elsif not public.tem_papel(old.clinica_id, 'dono', 'gerente') then
    new.status := old.status;     -- só o dono e o gerente mudam status e desconto
    new.desconto := old.desconto;
  end if;
  return new;
end $$;

create trigger consultas_valor_do_servidor before insert or update on public.consultas
  for each row execute function public.consultas_valor_do_servidor();
```

3. A RPC calcula em vez de receber: ignore `p_valor` e leia o preço da tabela (mantenha o parâmetro na
assinatura, com `default null`, para o app publicado não quebrar).

Quando o gatilho roda também para a Edge com chave de serviço (que tem direito de mudar o status), deixe
passar quem não é usuário: `if (select auth.role()) = 'service_role' then return new; end if;` no começo.

**Sem quebrar quem está no ar.**

- O gatilho que sobrescreve é o mais compatível: a tela antiga continua mandando o campo e não recebe
  erro; só o valor gravado passa a ser o do servidor. O `revoke` de coluna, ao contrário, faz o `PATCH`
  que manda a coluna inteira falhar com 403: confira antes que a tela manda só as colunas que edita.
- Não troque a assinatura da RPC: o parâmetro que passa a ser ignorado continua aceito.

## Como provar que fechou

- **O ataque recusado:** o mesmo `PATCH` (ou a mesma RPC) do mesmo atacante não muda o valor: a leitura
  depois, pelo dono da empresa A, mostra o desconto e o status de antes (ou o preço da tabela, não o
  mandado).
- **O controle ainda passa:** o administrador da empresa A muda o status e o desconto pela mesma
  requisição e lê o valor novo; a recepção continua editando a observação e o horário; e o fluxo da tela
  (agendar, pagar pela Edge) grava o valor certo do começo ao fim.
