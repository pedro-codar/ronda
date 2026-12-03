# Permissão de papel imposta só na tela

Ação de dono, gerente ou financeiro que a tela esconde dos outros papéis, mas que o servidor executa para
qualquer conta logada da empresa; vale onde a área tem função, Edge ou escrita direta que só alguns papéis
deviam fazer.

## O que é

A tela lê o papel de quem entrou e some com o botão de cancelar consulta, mudar o preço, apagar o paciente
ou exportar o financeiro. O servidor, porém, só confere que a conta é da empresa: a policy é "da minha
clínica", a função `SECURITY DEFINER` confere a empresa e não o papel, a Edge confere o login e não a
permissão. Quem tem o papel mais baixo (a recepção) chama a mesma API que o botão chamaria e a ação
acontece. Os padrões: a permissão conferida na função que lista e não na que age (apaga, estorna, aprova);
a policy `for all` que dá escrita a quem só devia ler; e o valor restrito (custo, margem, repasse)
calculado na função e escondido só na tela.

## Onde achar

```sql
-- funções que a API logada executa e que não conferem papel nenhum (leia o corpo das que escrevem)
select p.proname, pg_get_function_identity_arguments(p.oid), p.prosecdef, p.provolatile
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.prokind = 'f'
   and has_function_privilege('authenticated', p.oid, 'execute')
   and p.prosrc !~* '(papel|role|permiss|tem_papel|has_permission|is_admin)'
 order by 4 desc, 1;

-- policies de escrita que só conferem a empresa, sem papel
select tablename, policyname, cmd, qual, with_check from pg_policies
 where schemaname = 'public' and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')
   and coalesce(qual, '') || coalesce(with_check, '') !~* '(papel|role|permiss|tem_papel)'
 order by 1, 3;
```

`provolatile = 'v'` (volátil) é a função que pode gravar. Na tela: `grep -rnE
"hasPermission|usePermission|can[A-Z]\w*|isAdmin|papel ===|role ===" src`; para cada botão escondido, a
função, a Edge ou a tabela que ele chama, e se o servidor pergunta a mesma coisa. Nas Edges:
`grep -rnE "role|papel|permiss" supabase/functions/<nome>/index.ts`. O perfil do projeto (`.ronda/`) diz
quais papéis existem e o que cada um pode: é contra ele que se compara.

## Como provar

- **Prova:** `escrita` (regra 9 do juiz); `leitura` quando a ação só devolve dado restrito (regras 1 a 4).
  Escreve: sim.
- **Atacante:** a conta fixa do papel mais baixo que não devia fazer a ação (`--como recepcao-a`), da
  mesma empresa A.
- **Vazou quando:** a ação feita pelo papel sem a permissão tem efeito, lido de volta pelo dono da
  empresa A; ou o dado restrito volta para ele preenchido.

```sh
req --area <área> --como empresa-a GET '/rest/v1/consultas?select=id,status&id=eq.<id da consulta>'
req --area <área> --como recepcao-a POST '/rest/v1/rpc/cancelar_consulta' --body '{"p_consulta_id":"<id da consulta>"}'
req --area <área> --como empresa-a GET '/rest/v1/consultas?select=id,status&id=eq.<id da consulta>'
```

Variações, em ordem de valor:

1. O que move dinheiro: estornar, dar desconto, mudar preço ou repasse.
2. Gerir usuários e papéis (dar a si mesmo um papel acima pela tabela de vínculos).
3. Apagar ou cancelar registro de outra pessoa.
4. Escrita direta na tabela (`PATCH /rest/v1/<tabela>`) quando a tela usa uma função: a policy pode ser
   mais frouxa que a função.
5. Ver o restrito: o relatório financeiro, o custo, a exportação.

Armadilhas:

- Crie o objeto como a A antes (uma consulta para cancelar) e desfaça no fim: o `req` guarda o "antes".
- A resposta da função dizendo "sucesso" é apoio, não prova: a prova é a leitura do dono depois.
- O mesmo pedido como o dono precisa funcionar (regra 1); se o dono também recebe erro, é `inconclusivo`.

## Como consertar

**Quem chama.** Liste quem dispara a ação: os botões da tela (e para quais papéis cada um aparece), as Edges
que chamam a função com o token de quem chama, as outras funções e o agendador. Os papéis que a tela deixa
fazer a ação são exatamente os que o servidor deve deixar; se a tela e o perfil do projeto discordam, quem
decide é a pessoa, não o conserto.

**O conserto mínimo**, numa migration nova, partindo da definição atual da função
(`pg_get_functiondef`), com a mesma assinatura e a conferência do papel antes de agir:

```sql
create or replace function public.cancelar_consulta(p_consulta_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_clinica uuid;
begin
  select c.clinica_id into v_clinica from public.consultas c where c.id = p_consulta_id;
  if v_clinica is null or not public.tem_papel(v_clinica, 'dono', 'gerente') then
    raise exception 'sem permissão para cancelar consulta' using errcode = '42501';
  end if;
  update public.consultas set status = 'cancelada' where id = p_consulta_id;
end;
$$;
```

Escrita direta frouxa: a escrita pela tabela não pode ser mais larga que a função, senão a recepção
cancela por `PATCH`. Separe a policy `for all` por comando, cada uma com os papéis que a tela deixa:

```sql
drop policy if exists consultas_da_minha_clinica on public.consultas;
create policy consultas_le_a_clinica on public.consultas for select to authenticated
  using (clinica_id in (select public.minhas_clinicas()));
create policy consultas_agenda on public.consultas for insert to authenticated
  with check (public.tem_papel(clinica_id, 'dono', 'gerente', 'recepcao'));
create policy consultas_altera on public.consultas for update to authenticated
  using (public.tem_papel(clinica_id, 'dono', 'gerente'))
  with check (public.tem_papel(clinica_id, 'dono', 'gerente'));
```

Sem policy de `delete`, ninguém apaga pela API. Se a recepção precisa mudar só alguns campos (o horário),
dê a ela uma função para isso, em vez de abrir o `update` inteiro.

**Sem quebrar quem está no ar.**

- Os papéis da conferência são os mesmos que a tela mostra o botão: nem um a menos (quem tem direito perde
  a ação no dia) nem um a mais.
- Perfil personalizado (papel criado pela empresa, com permissões marcadas) precisa entrar na conferência:
  confira na tabela de papéis do projeto se a função de apoio os enxerga.
- Mantenha o nome, os parâmetros e a resposta da função; quem não pode recebe erro, e a tela já não mostra
  o botão para ele.

## Como provar que fechou

- **O ataque recusado:** a mesma chamada da `recepcao-a` recebe erro (403 ou `42501`), e o dono da A lê a
  consulta com o status de antes.
- **O controle ainda passa:** a mesma ação feita pelo dono da A (e por cada papel que a tela deixa) tem
  efeito, lido de volta; desfaça no fim. As leituras do papel restrito que ele usa no dia a dia (a agenda)
  continuam devolvendo o mesmo.
