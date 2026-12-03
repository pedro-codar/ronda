# Tabela ou view que não separa as empresas (RLS ausente ou frouxo)

Tabela ou view que a API expõe sem separar as empresas: sem RLS, com policy `using (true)` ou só "está
logado", ou a tabela filha que não confere o pai; vale em toda tabela ou view que a área lê ou grava.

## O que é

No Supabase, toda tabela do schema exposto (quase sempre `public`) responde pela API a quem tem a chave
pública, e os grants padrão dão leitura e escrita a `anon` e `authenticated`. O que separa uma empresa da
outra é só o RLS. Sem ele, ou com uma policy frouxa, qualquer conta logada da empresa B lê e grava os dados
da A pela mesma URL que a tela usa. As formas mais comuns: tabela criada sem `enable row level security`;
policy `using (true)` ou `auth.role() = 'authenticated'`; uma policy correta e outra frouxa na mesma
tabela (as policies permissivas se somam com OR: basta uma); view que roda com os direitos do dono e passa
por cima do RLS das tabelas de baixo; e a tabela filha (o prontuário de uma consulta) cuja policy confere a
coluna da própria linha, mas não a quem pertence o pai que ela aponta.

## Onde achar

```sql
-- tabelas e views que a API lê sem RLS (view sem security_invoker passa por cima do RLS de baixo;
-- materialized view nunca tem RLS)
select c.relname, c.relkind, c.reloptions,
       has_table_privilege('anon', c.oid, 'select') as anon_le,
       has_table_privilege('authenticated', c.oid, 'insert,update,delete') as logado_grava
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm')
   and not c.relrowsecurity
   and not coalesce(array_to_string(c.reloptions, ',') ~* 'security_invoker=(true|on|1)', false)
   and (has_table_privilege('anon', c.oid, 'select') or has_table_privilege('authenticated', c.oid, 'select'))
 order by 4 desc, 1;

-- policies que não leem a sessão direto (auth.uid() ou auth.jwt()); as que chamam uma função de apoio
-- também aparecem, marcadas: leia a função
select tablename, policyname, permissive, cmd, roles, qual, with_check,
       regexp_replace(coalesce(qual, '') || coalesce(with_check, ''), 'auth\.role\(\)', '', 'g') ~ '\w+\(' as chama_funcao
  from pg_policies
 where schemaname = 'public'
   and coalesce(qual, '') || ' ' || coalesce(with_check, '') !~* 'auth\.uid\(\)|auth\.jwt\(\)'
 order by 8, 1, 4;

-- tabelas com RLS ligado e nenhuma policy (ninguém lê pela API: confira se é de propósito)
select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relkind in ('r', 'p') and c.relrowsecurity
   and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname);

-- chaves estrangeiras: a tabela filha aponta para o pai; a policy dela confere o pai?
select conrelid::regclass as filha, confrelid::regclass as pai, pg_get_constraintdef(oid)
  from pg_constraint where contype = 'f' and connamespace = 'public'::regnamespace order by 1;
```

No repositório: `grep -rniE "create table|enable row level security|create policy|create (or replace )?view|security_invoker"
supabase/migrations` mostra o que nasceu sem RLS e o que foi aberto depois. Na segunda consulta, as sem
função (`chama_funcao` falso) vêm primeiro: `true`, `auth.role() = 'authenticated'`, coluna comparada com
constante. Nas com função, leia o corpo dela (`pg_get_functiondef`) para ver se lê a sessão ou só devolve
verdadeiro.

Não é achado: a tabela pública de propósito, cujo conteúdo não é de empresa nenhuma (os planos do
sistema, uma lista de cidades). Confira se ela não tem coluna de empresa nem de usuário.

## Como provar

- **Prova:** `leitura` (regras 1 a 4 do juiz); `escrita` para a escrita cruzada (regra 9). Escreve: só a
  escrita cruzada.
- **Vazou quando:** o canário ou um id marcado da empresa A, que não foi mandado no pedido, aparece para
  a empresa B (ou sem login), e a empresa A recebe pela mesma requisição; ou a escrita da B muda o dado da
  A, lido depois pela A.

```sh
req --area <área> --como empresa-a GET '/rest/v1/pacientes?select=*&clinica_id=eq.{{empresa_a}}'
req --area <área> --como empresa-b GET '/rest/v1/pacientes?select=*&clinica_id=eq.{{empresa_a}}'
req --area <área> --como sem-login GET '/rest/v1/pacientes?select=*&clinica_id=eq.{{empresa_a}}'
```

Variações, em ordem de valor:

1. Sem filtro nenhum, como a B: `GET '/rest/v1/pacientes?select=*'`. O canário aparece sem adivinhar id,
   e o id da empresa A que volta não foi mandado (regra 3).
2. Pelo id de um objeto marcado: `GET '/rest/v1/pacientes?select=*&id=eq.{{paciente_a}}'`.
3. Pelo embed: a tabela protegida através de uma sem proteção (`/rest/v1/<tabela aberta>?select=*,pacientes(*)`).
4. Escrita cruzada: `req --area <área> --como empresa-b PATCH '/rest/v1/pacientes?id=eq.{{paciente_a}}'
   --body '{"nome":"{{canario_a}}-alterado-pela-b"}'`; a A lê o paciente; desfaça como a A com o valor que
   o `req` guardou em "antes".
5. Inserção na empresa dos outros: a B grava uma linha com `"clinica_id":"{{empresa_a}}"` e a A a lê.
6. Tabela filha: a B grava um prontuário com a `clinica_id` dela e o `consulta_id` de uma consulta da A. Se
   um gatilho propaga a linha para o pai (um total, um status), a A lê o pai mudado.

Armadilhas:

- Tabela sem canário dá `inconclusivo`: a A não tem linha ali. Use uma tabela que o cenário marca, ou crie
  a linha como a A antes (e apague no fim).
- 200 com `[]` é o RLS filtrando, não erro (regra 5). Com o controle passando, é `protegido`.
- View com `security_invoker` ligado sobre tabela sem SELECT para os papéis da API dá `permission denied`
  até à A: a regra 1 não passa. Prove pelo diferencial, a empresa A × uma de ninguém, com o mesmo atacante.

## Como consertar

**Quem chama.** Antes de mexer, liste quem lê e grava a tabela: no front, `grep -rn "from('pacientes')"`;
nas Edge Functions, as que criam o cliente com o token de quem chama (essas passam a ser filtradas) e as
que usam a chave de serviço (essas não mudam); no banco, as funções `SECURITY INVOKER` e as views que leem
a tabela (`select proname from pg_proc where prosrc ~* 'pacientes'`), que também passam a ser filtradas.
Cada uma vira um controle do reteste.

**O conserto mínimo**, numa migration nova:

```sql
alter table public.pacientes enable row level security;

create policy pacientes_da_minha_clinica on public.pacientes
  for all to authenticated
  using (clinica_id in (select public.minhas_clinicas()))
  with check (clinica_id in (select public.minhas_clinicas()));

-- nada de pacientes para quem só tem a chave pública
revoke all on table public.pacientes from anon;
```

Policy frouxa ao lado de uma certa: tire a frouxa na mesma migration
(`drop policy if exists "<nome da frouxa>" on public.pacientes;`). Tabela filha sem coluna de empresa: a
policy confere o pai.

```sql
create policy prontuarios_da_minha_clinica on public.prontuarios
  for all to authenticated
  using (exists (select 1 from public.consultas c
                  where c.id = prontuarios.consulta_id and c.clinica_id in (select public.minhas_clinicas())))
  with check (exists (select 1 from public.consultas c
                       where c.id = prontuarios.consulta_id and c.clinica_id in (select public.minhas_clinicas())));
```

View: `alter view public.<view> set (security_invoker = true);` (Postgres 15 ou mais novo) faz ela
respeitar o RLS de quem chama. Materialized view não tem RLS: `revoke select on public.<view> from anon,
authenticated;` e sirva o dado por uma função que confere a empresa.

**Sem quebrar quem está no ar.**

- RLS ligado sem policy recusa todo mundo pela API, até o dono: a policy vai na mesma migration, nunca
  numa seguinte.
- A policy depende de cada usuário legítimo ter o vínculo com a empresa. Antes de publicar, conte quem usa
  o sistema e não tem vínculo (essas contas perdem o acesso no dia).
- A Edge com chave de serviço não muda. A Edge com o token de quem chama, a função `SECURITY INVOKER` e a
  view passam a ver só a empresa de quem chama: confira que era isso que elas queriam.
- Índice na coluna da empresa (`create index if not exists ... on public.pacientes (clinica_id)`) e
  `(select auth.uid())` dentro das funções de apoio: o RLS roda em toda linha, e sem índice a tela fica
  lenta.

## Como provar que fechou

- **O ataque recusado:** a mesma requisição da empresa B (e a sem login) devolve 200 com `[]`, sem o
  canário; a escrita cruzada não muda nada (a A lê o paciente igual ao "antes").
- **O controle ainda passa:** a empresa A, pela mesma requisição, recebe o canário; o papel restrito da A
  que tem direito à tabela também (`req --area <área> --como recepcao-a GET
  '/rest/v1/pacientes?select=*&clinica_id=eq.{{empresa_a}}'`); e cada caminho do "Quem chama" (a tela, a
  Edge com o token, a view) continua devolvendo o dado da empresa de quem chama.
