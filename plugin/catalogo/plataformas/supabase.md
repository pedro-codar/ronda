# Supabase: as armadilhas da plataforma

O que é próprio do Supabase e cai numa das classes do catálogo. Leia esta página quando o projeto usa
Supabase (há `supabase/config.toml`, `@supabase/supabase-js` no front, ou `supabase/migrations/`).

## Como ler esta página

As classes do catálogo dizem o jeito de errar; esta página diz onde esse jeito costuma morar num projeto
Supabase e como conferir. Cada armadilha aponta, pelo id, para a classe em que se encaixa: é lá que estão a
comprovação, o conserto completo e o reteste. As consultas e os comandos daqui são saber, não roteiro: use o
que ajudar a reconhecer a vulnerabilidade no projeto, e pule o que não se aplica.

Três coisas valem para tudo o que vem abaixo:

- **O estado que roda vale mais que o arquivo.** Uma migration antiga não é o estado atual: a policy ou a
  função pode ter sido trocada depois. Com o Supabase local de pé, leia o banco, sempre numa transação só de
  leitura:

  ```sh
  docker exec $(docker ps -qf name=supabase_db_<project_id>) psql -U postgres -At \
    -c "set default_transaction_read_only = on" -c "<consulta>"
  ```

  O `project_id` está no `supabase/config.toml`; o corpo de uma função sai de
  `select pg_get_functiondef('public.<nome>'::regproc);` (com sobrecarga, `'public.<nome>(<tipos>)'::regprocedure`).
  Sem o local, o retrato é o das migrations do código que está no ar, lidas em ordem: a última que toca um
  objeto é a que vale.
- **O `config.toml` não é o painel.** O `supabase/config.toml` descreve o Auth, a API e o Realtime do
  ambiente local; no projeto hospedado, as mesmas chaves ficam no painel e podem ser diferentes (a
  confirmação de e-mail, por exemplo, nasce desligada no local e ligada no projeto hospedado). O achado que
  depende disso diz que vale conferir a configuração de lá. E o contrário também vale: a proteção que o
  `config.toml` liga (o limite de senha, o captcha, o gancho do login, o cadastro fechado) não conta como "no
  ar" sem ter sido vista no projeto hospedado; sem como ver, a parte sai `nao-deu-para-ver`, com a conexão
  `provedor` (regra 13 do juiz). Uma prova sem login: o `GET <projeto>/auth/v1/settings`, só com a chave
  pública, é público e mostra o que o Auth publicado faz de fato: se o cadastro está aberto (`disable_signup`),
  se o e-mail se confirma sozinho (`mailer_autoconfirm`), o login anônimo (`anonymous_users`) e os provedores
  ligados (`external`). Ele não mostra o limite de senha, o captcha nem os ganchos: para esses, a prova do ar é a
  própria resposta do Auth publicado (o `--repetir` pequeno da regra 8, com a conta de teste e o sim da pessoa),
  ou a pessoa conferindo no painel.
- **A chave pública é pública.** A `anon` (ou a `publishable`, `sb_publishable_...`) vai em todo app e não
  é achado. Quem protege o banco é o RLS; o que importa é o que os papéis `anon` e `authenticated`
  conseguem fazer com ela.

## O que o Supabase dá pronto e o que fica com o projeto

O Supabase publica uma API (PostgREST em `/rest/v1`, e `/graphql/v1` quando o `pg_graphql` está ligado)
para toda tabela, view e função dos schemas expostos (`[api] schemas` no `config.toml`, quase sempre
`public`). Os privilégios padrão do schema `public` dão a `anon` e `authenticated` acesso a tudo o que
nasce ali, e toda função nasce com EXECUTE para `PUBLIC`. Ou seja: o que não foi fechado nasce aberto. O
que separa uma empresa da outra é o RLS das tabelas, a conferência dentro das funções `SECURITY DEFINER`,
as policies do `storage.objects` e do `realtime.messages`, e o código das Edge Functions que usam a chave
de serviço. Cada armadilha abaixo é um desses lugares.

## A comprovação num projeto Supabase

A comprovação segue as regras do [`_COMO-USAR.md`](../_COMO-USAR.md) e termina gravada como evidência
(`ronda evidencia grava`). No Supabase, o Claude conversa com o sistema do jeito que o app conversa, e o
`via` da evidência diz qual foi:

- **`http`:** a API do projeto, com o cabeçalho `apikey` (a chave pública) e o `Authorization: Bearer` da
  conta de teste: `/rest/v1/<tabela>`, `/rest/v1/rpc/<função>`, `/functions/v1/<nome>`,
  `/storage/v1/object/...`, `/auth/v1/...`. É a forma da notação dos exemplos das classes.
- **`sdk`:** o `@supabase/supabase-js` com a chave pública e o login da conta de teste, quando o caminho
  da tela é mais fácil de repetir pela SDK (`.from()`, `.rpc()`, `functions.invoke()`, `storage.from()`).
- **`websocket`:** o Realtime, com a dona e a outra conta assinando o mesmo canal ao mesmo tempo.
- **`sql`:** a leitura do estado (as consultas desta página). Cuidado: o `psql -U postgres` passa por cima
  de todo RLS, então o que ele lê não diz nada sobre o que a conta de teste lê. Para ver o banco com os
  olhos de uma conta, no local, simule o papel numa transação que se desfaz:

  ```sql
  begin;
  set local role authenticated;
  set local request.jwt.claims = '{"sub":"<id da conta de teste>","role":"authenticated"}';
  select count(*) from public.pacientes;   -- o que essa conta veria pela API
  rollback;
  ```

  Vale como conferência; a comprovação de verdade é a do caminho que o app usa.

As contas de teste nascem pelo cadastro normal do app (a tela, ou o `/auth/v1/signup` que ela chama), com
e-mail de domínio de teste. A chave de serviço (`service_role`, `sb_secret_...`) nunca entra numa
comprovação: ela passa por cima de tudo e não prova nada sobre quem não a tem.

## As armadilhas

### Tabela em schema exposto com o RLS desligado

**Classe:** [rls-ausente-ou-frouxo](../rls-ausente-ou-frouxo.md). **Aviso do Supabase:** `rls_disabled_in_public`.

A tabela criada sem `alter table ... enable row level security` responde pela API a qualquer um com a chave
pública, para ler e gravar, porque os grants padrão já deixam. É a vulnerabilidade mais comum de projeto
Supabase e a mais grave: a tabela inteira, de todas as empresas, para quem não tem nem login.

```sql
-- tabelas e views que a API lê sem RLS (view sem security_invoker passa por cima do RLS de baixo;
-- materialized view nunca tem RLS)
select c.relname, c.relkind,
       has_table_privilege('anon', c.oid, 'select') as anon_le,
       has_table_privilege('authenticated', c.oid, 'insert,update,delete') as logado_grava
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm')
   and not c.relrowsecurity
   and not coalesce(array_to_string(c.reloptions, ',') ~* 'security_invoker=(true|on|1)', false)
   and (has_table_privilege('anon', c.oid, 'select') or has_table_privilege('authenticated', c.oid, 'select'))
 order by 3 desc, 1;
```

Não é achado: a tabela pública de propósito, sem coluna de empresa nem de usuário (os planos do sistema, as
cidades atendidas), e sem grant de escrita. Ler é ok; confira quem grava nela: a função `SECURITY DEFINER` que
grava ali e só exige ser dono de alguma empresa é a tabela comum a todos os clientes, de
[definer-sem-guarda](../definer-sem-guarda.md).

### Policy escrita, mas o RLS desligado

**Classe:** [rls-ausente-ou-frouxo](../rls-ausente-ou-frouxo.md). **Aviso do Supabase:** `policy_exists_rls_disabled`.

A migration cria as policies e esquece o `enable row level security`, ou alguém o desliga para depurar e
não religa. As policies estão lá, parecem certas na revisão, e não valem nada: sem RLS ligado, o Postgres
nem as lê.

```sql
select distinct p.tablename
  from pg_policies p join pg_class c on c.relname = p.tablename
  join pg_namespace n on n.oid = c.relnamespace and n.nspname = p.schemaname
 where p.schemaname = 'public' and not c.relrowsecurity;
```

O caso inverso, RLS ligado e nenhuma policy (`rls_enabled_no_policy`), fecha a tabela para todo mundo pela
API: não é vulnerabilidade, mas confira se é de propósito.

### Policy frouxa: só "está logado", ou uma frouxa ao lado da certa

**Classe:** [rls-ausente-ou-frouxo](../rls-ausente-ou-frouxo.md); com papéis, [papel-so-na-tela](../papel-so-na-tela.md) e [usuario-externo-como-equipe](../usuario-externo-como-equipe.md).

`using (true)`, `auth.role() = 'authenticated'` ou `auth.uid() is not null` separam quem tem conta de quem
não tem, não uma empresa da outra. As policies permissivas da mesma tabela e do mesmo comando se somam com
OR: basta uma frouxa para a certa não valer. Policy sem `to <papel>` vale para `public`, que inclui o `anon`.

```sql
-- policies que não leem a sessão direto; as que chamam uma função de apoio aparecem marcadas: leia a função
select tablename, policyname, permissive, cmd, roles, qual, with_check,
       regexp_replace(coalesce(qual, '') || coalesce(with_check, ''), 'auth\.role\(\)', '', 'g') ~ '\w+\(' as chama_funcao
  from pg_policies
 where schemaname = 'public'
   and coalesce(qual, '') || ' ' || coalesce(with_check, '') !~* 'auth\.uid\(\)|auth\.jwt\(\)'
 order by 8, 1, 4;

-- a tabela filha confere o pai? as chaves estrangeiras mostram quem aponta para quem
select conrelid::regclass as filha, confrelid::regclass as pai, pg_get_constraintdef(oid)
  from pg_constraint where contype = 'f' and connamespace = 'public'::regnamespace order by 1;
```

A policy de `update` sem `with check` usa o `using` também para a linha nova; a de `insert` só tem `with
check`. Confira as duas pontas: a empresa B não pode nem ler a linha da A, nem gravar uma linha com a
empresa da A.

### View que passa por cima do RLS

**Classe:** [rls-ausente-ou-frouxo](../rls-ausente-ou-frouxo.md). **Aviso do Supabase:** `security_definer_view`; para a materialized view, `materialized_view_in_api`.

A view do Postgres roda, por padrão, com os direitos de quem a criou (no Supabase, quase sempre
`postgres`), e o RLS das tabelas de baixo não se aplica a quem consulta. A tabela está protegida, a view
que a junta com outra para "facilitar a tela" não está. Desde o Postgres 15, `security_invoker = true` faz a
view respeitar o RLS de quem chama. A materialized view nunca tem RLS: com grant para `anon` ou
`authenticated`, ela entrega tudo o que guardou.

```sql
select c.relname, c.relkind, c.reloptions
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relkind in ('v', 'm')
   and (has_table_privilege('anon', c.oid, 'select') or has_table_privilege('authenticated', c.oid, 'select'))
   and (c.relkind = 'm' or not coalesce(array_to_string(c.reloptions, ',') ~* 'security_invoker=(true|on|1)', false));
```

### View ou função que expõe o `auth.users`

**Classe:** [exposicao-excessiva](../exposicao-excessiva.md); sem login, [sem-autenticacao](../sem-autenticacao.md). **Aviso do Supabase:** `auth_users_exposed`.

O `auth.users` não está na API, mas a view em `public` que o lê ("a lista de usuários com e-mail, para a
tela de equipe") está, e roda como o dono: entrega e-mail, telefone, último acesso e metadados de todas as
contas do sistema, de todas as empresas. O mesmo vale para a função `SECURITY DEFINER` que devolve linhas
do `auth.users`.

```sql
select distinct v.relname as view_ou_mv
  from pg_depend d join pg_rewrite r on r.oid = d.objid
  join pg_class v on v.oid = r.ev_class join pg_namespace n on n.oid = v.relnamespace
 where d.refobjid = 'auth.users'::regclass and n.nspname = 'public';

select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.prosecdef and p.prosrc ~* 'auth\.users';
```

O jeito comum de fazer certo é uma tabela `public.perfis` com só o que a tela precisa, preenchida por
gatilho e protegida por RLS.

### Função `SECURITY DEFINER` que a API chama e que confia no parâmetro

**Classe:** [definer-sem-guarda](../definer-sem-guarda.md); sem login, [sem-autenticacao](../sem-autenticacao.md).

Toda função do schema exposto vira `/rest/v1/rpc/<nome>`, e toda função nasce com EXECUTE para `PUBLIC`
(os privilégios padrão do Supabase ainda dão a `anon` e `authenticated`). A `SECURITY DEFINER` roda como o
dono e ignora o RLS: só é segura se conferir por conta própria quem chama (`auth.uid()` cruzado com a
empresa do objeto). As variantes: a função que só confere se está logado e depois usa o `p_clinica_id`; a
validação opcional (`if p_usuario_id is not null then ...`), que some quando o parâmetro não vem; e a função
feita para um gatilho ou para o `pg_cron`, que ficou chamável pela API.

```sql
-- funções SECURITY DEFINER que a API alcança e que não leem a sessão
select p.proname, pg_get_function_identity_arguments(p.oid) as args,
       has_function_privilege('anon', p.oid, 'execute') as anon,
       has_function_privilege('authenticated', p.oid, 'execute') as logado
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.prosecdef and p.prokind = 'f'
   and (has_function_privilege('anon', p.oid, 'execute')
        or has_function_privilege('authenticated', p.oid, 'execute'))
   and p.prosrc !~* 'auth\.uid\(\)|auth\.jwt\(\)'
 order by 3 desc, 1;

-- os gatilhos que rodam função SECURITY DEFINER (gravam por cima do RLS)
select t.tgrelid::regclass as tabela, t.tgname, p.proname
  from pg_trigger t join pg_proc p on p.oid = t.tgfoid
 where not t.tgisinternal and p.prosecdef order by 1;

-- o que toda função ou tabela nova ganha ao nascer
select pg_get_userbyid(d.defaclrole) as dono, d.defaclnamespace::regnamespace as schema,
       d.defaclobjtype as tipo, d.defaclacl
  from pg_default_acl d order by 1, 2, 3;
```

A função que chama uma de apoio (`minhas_clinicas()`) não aparece na primeira consulta: leia o corpo de toda
função com parâmetro de empresa ou usuário. Função só de gatilho ou do agendador fecha com
`revoke execute on function public.<nome>(<tipos>) from public, anon, authenticated;` (o gatilho e o
`cron` rodam como o dono e continuam).

O conserto que pensa só em quem não fez login cai numa armadilha: o `revoke execute ... from anon` sozinho.
Numa função, ele não tira nada de fato enquanto o EXECUTE de `PUBLIC` continuar, porque o `anon` herda de
`PUBLIC`: a chamada sem login a `/rest/v1/rpc/<nome>` segue respondendo. E, mesmo quando tira, deixa o
`authenticated` com acesso: qualquer conta logada, de outra empresa ou de um papel externo (o cliente final
do portal), chama a mesma função. O certo é `revoke execute ... from public, anon` e decidir o
`authenticated` explicitamente: o `grant execute ... to authenticated` quando a tela logada usa a função (e
aí ela confere quem chama pela sessão), ou o revoke dele também quando só o servidor a chama. Na tabela, o
`revoke ... from anon` também deixa o `authenticated` com os grants padrão, e quem separa as contas logadas
é o RLS. Por isso o reteste desse conserto é feito também com uma conta logada sem direito, e não só sem
login (o passo 6 de "O método do conserto", no `_COMO-USAR.md`).

```sql
-- quem ainda executa a função depois do conserto (PUBLIC aparece no proacl como "=X/<dono>")
select p.proacl,
       has_function_privilege('anon', p.oid, 'execute') as anon,
       has_function_privilege('authenticated', p.oid, 'execute') as logado
  from pg_proc p where p.oid = 'public.<nome>(<tipos>)'::regprocedure;
```

O ajudante interno (a função que só outra função chama) é o mesmo caso, e passa batido porque ninguém o
chama da tela. A consulta lista as funções do `public` que outra função do `public` cita no corpo e que a
API ainda alcança direto:

```sql
-- ajudantes que outras funções chamam e que anon ou authenticated ainda executam
select a.proname, pg_get_function_identity_arguments(a.oid) as args, a.prosecdef as definer,
       a.prosrc ~* 'auth\.uid\(\)|auth\.jwt\(\)' as le_sessao,
       has_function_privilege('anon', a.oid, 'execute') as anon,
       has_function_privilege('authenticated', a.oid, 'execute') as logado,
       string_agg(distinct q.proname, ', ') as chamada_por
  from pg_proc a join pg_namespace n on n.oid = a.pronamespace
  join pg_proc q on q.pronamespace = n.oid and q.oid <> a.oid
                and q.prosrc ~* ('\m' || a.proname || '\s*\(')
 where n.nspname = 'public' and a.prokind = 'f'
   and (has_function_privilege('anon', a.oid, 'execute')
        or has_function_privilege('authenticated', a.oid, 'execute'))
 group by a.oid, a.proname, a.prosecdef, a.prosrc
 order by 3 desc, 4, 1;
```

O candidato é o `definer` que não lê a sessão e recebe o id da conta por parâmetro. A função de apoio que
as policies usam (`minhas_clinicas()`, `tem_papel()`) precisa do EXECUTE para `authenticated` e lê a
sessão: não é achado. Se quem chama o ajudante também é `SECURITY DEFINER`, o revoke não quebra nada.

### `search_path` mutável na função `SECURITY DEFINER`

**Classe:** [definer-sem-guarda](../definer-sem-guarda.md). **Aviso do Supabase:** `function_search_path_mutable`.

Sem `set search_path` fixo, a função procura as tabelas e as funções que cita pelo caminho de quem chama.
Quem consegue criar um objeto num schema que vem antes no caminho troca o que a função usa, e ela roda isso
com os direitos do dono. No Supabase, a API não cria objetos, então o risco direto é menor; mas o aviso é
barato de fechar e o mesmo descuido costuma andar junto com a falta de guarda.

```sql
select p.proname, p.proconfig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.prosecdef
   and not coalesce(array_to_string(p.proconfig, ',') ~ 'search_path=', false);
```

O conserto é `set search_path = ''` na definição, com os nomes completos no corpo (`public.pacientes`).

### Policy ou função que decide pelo `user_metadata`

**Classe:** [metadados-do-usuario](../metadados-do-usuario.md). **Aviso do Supabase:** `rls_references_user_metadata`.

O `user_metadata` (`raw_user_meta_data` no banco) é do usuário: ele manda o que quiser no
`signUp({ options: { data } })` e muda depois com `updateUser({ data })`, só com a chave pública. O
`app_metadata` (`raw_app_meta_data`) só o servidor grava. A vulnerabilidade é tratar o primeiro como o
segundo: a policy que confere `auth.jwt() -> 'user_metadata' ->> 'papel'`, o gatilho em `auth.users` que lê
`clinica_id` e `papel` dos metadados e cria o vínculo, a função que decide "é da equipe" por um booleano dali.

```sql
select 'funcao' as tipo, p.proname as nome from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.prosrc ~* 'raw_user_meta_data|user_metadata'
union all
select 'policy', schemaname || '.' || tablename || ': ' || policyname from pg_policies
 where coalesce(qual, '') || coalesce(with_check, '') ~* 'user_metadata|raw_user_meta_data'
union all
select 'gatilho em auth.users', tgname || ' → ' || tgfoid::regproc::text from pg_trigger
 where tgrelid = 'auth.users'::regclass and not tgisinternal;
```

No front e nas Edges, `options: { data` e `updateUser(` mostram o que a tela manda. O metadado que só serve
para exibir (o nome, a foto) não é achado: o alvo é o campo que decide acesso.

### A chave de serviço no front, ou um segredo em variável pública do build

**Classe:** [segredo-no-navegador](../segredo-no-navegador.md).

O empacotador embute no pacote do navegador toda variável `VITE_*`, `NEXT_PUBLIC_*` e `EXPO_PUBLIC_*`. A
`service_role` (ou a chave secreta nova, `sb_secret_...`) posta ali para "fazer funcionar" dá a qualquer
visitante o poder de passar por cima de todo RLS. O mesmo vale para a chave do provedor de IA, de e-mail ou
de pagamento, e para a credencial de integração gravada numa coluna que a API entrega.

```sh
# variáveis que o empacotador embute no front
grep -rhoE "(import\.meta\.env\.VITE_|process\.env\.(NEXT_PUBLIC_|EXPO_PUBLIC_))[A-Z0-9_]+" src app 2>/dev/null | sort | uniq -c
# chave de serviço ou segredo literal no front e no pacote construído
grep -rnE "service_role|SERVICE_ROLE|sb_secret_|sk_live|sk-[A-Za-z0-9]{20}|eyJhbGciOi" src app dist 2>/dev/null
```

Um JWT achado no front: leia só a parte do meio (base64) e o `role`. `anon` é a chave pública;
`service_role` é o achado. Segredo que o banco precisa guardar tem lugar próprio, o Vault
(`vault.decrypted_secrets`, fora da API), e não uma coluna de tabela do `public`.

### Bucket público, ou policy do `storage.objects` sem a empresa

**Classe:** [storage-sem-separacao](../storage-sem-separacao.md); o bucket sem tipo nem tamanho, [envio-de-arquivo](../envio-de-arquivo.md).

Cada arquivo é uma linha em `storage.objects`, e o RLS dessa tabela decide quem lê, sobe, troca e apaga.
Bucket marcado como público serve qualquer arquivo a quem tiver a URL, sem login e sem policy nenhuma, e a
URL costuma ser adivinhável (`<empresa>/<paciente>/laudo.pdf`). Em bucket privado, a convenção comum é a
primeira pasta do caminho ser o id da empresa, e a policy precisa conferir essa pasta em cada comando. As
formas do erro: policy só com `bucket_id = '...'`; a pasta conferida no `insert` e esquecida no `update` e no
`delete`; o `owner` conferido no envio e não na leitura; e a URL assinada com validade de anos.

```sql
select id, public, allowed_mime_types, file_size_limit from storage.buckets order by public desc, id;

select policyname, cmd, roles, qual, with_check
  from pg_policies where schemaname = 'storage' and tablename = 'objects' order by cmd, policyname;

-- como os arquivos estão organizados de fato (a primeira pasta é mesmo a empresa?)
select bucket_id, (storage.foldername(name))[1] as primeira_pasta, count(*)
  from storage.objects group by 1, 2 order by 1, 3 desc limit 50;
```

Na tela, `storage.from(` mostra de onde vem a pasta (da sessão ou da URL), e `getPublicUrl` o que ela trata
como público. Não é achado: bucket público com o que é público de propósito (o logotipo, a foto do perfil
público), sem dado pessoal nem documento. Mas todo bucket público precisa de `allowed_mime_types` e
`file_size_limit` (a primeira consulta acima): sem eles, qualquer conta que a policy deixa gravar ali serve HTML,
SVG ou arquivo gigante com o endereço do projeto, e isso é achado de envio de arquivo mesmo com a policy certa.

### Realtime: tabela publicada sem RLS, canal público, ou `realtime.messages` sem conferir o canal

**Classe:** [realtime-sem-autorizacao](../realtime-sem-autorizacao.md); para a tabela publicada, também [rls-ausente-ou-frouxo](../rls-ausente-ou-frouxo.md).

Em `postgres_changes`, cada mudança de uma tabela da publicação `supabase_realtime` vai a quem assinou, e o
Realtime confere o RLS da tabela para cada assinante: o que a REST entrega, o Realtime entrega, ao vivo. O
`filter` que a tela passa (`clinica_id=eq.<id>`) é escolha de quem assina, não proteção. Em `broadcast` e
`presence`, o canal é só um nome: canal público aceita quem souber o nome; canal privado (`private: true`)
passa pelas policies de `realtime.messages`, e a policy que não confere `realtime.topic()` abre todos os
canais privados a qualquer logado.

```sql
-- tabelas publicadas no Realtime e se têm RLS
select p.schemaname, p.tablename, c.relrowsecurity as rls
  from pg_publication_tables p
  join pg_namespace n on n.nspname = p.schemaname
  join pg_class c on c.relnamespace = n.oid and c.relname = p.tablename
 where p.pubname = 'supabase_realtime' order by 3, 2;

-- autorização dos canais privados
select policyname, cmd, roles, qual, with_check
  from pg_policies where schemaname = 'realtime' and tablename = 'messages';
```

No app, cada `.channel(` mostra o nome do canal, como ele é montado e se é privado. A comprovação abre o
mesmo canal como a dona e como a outra conta, ao mesmo tempo; a dona provoca a mudança, e a evidência
(`via: websocket`) guarda o que cada uma recebeu. A recusa de canal público para o projeto inteiro é uma
opção do painel: no local ela não aparece, e o achado diz que vale conferir lá.

### Edge Function com `verify_jwt = false`, ou com a chave de serviço confiando no corpo

**Classe:** [edge-confia-no-pedido](../edge-confia-no-pedido.md); sem login nenhum, [sem-autenticacao](../sem-autenticacao.md).

A Edge Function roda no servidor e, com `SUPABASE_SERVICE_ROLE_KEY`, lê e grava qualquer linha de qualquer
empresa. Toda a separação passa a ser o código dela. A vulnerabilidade é ela tirar a empresa ou o objeto do
pedido (`const { clinica_id } = await req.json()`) sem conferir que quem chama pertence àquela empresa.
`verify_jwt = false` no bloco `[functions.<nome>]` desliga a conferência do token na porta; e mesmo com ela
ligada, a chave pública já é um JWT válido (do papel `anon`), então a função que só pergunta "veio um
Authorization?" deixa passar quem não tem conta. A conferência de verdade é `auth.getUser()` (ou
`auth.getClaims()`) com o token de quem chama, e a empresa lida do vínculo desse usuário.

```sh
grep -nE "^\[functions\.|verify_jwt" supabase/config.toml
grep -rlE "SERVICE_ROLE|service_role" supabase/functions --include=*.ts
grep -nE "req\.json\(\)|searchParams|auth\.getUser|getClaims|Authorization" supabase/functions/<nome>/index.ts
```

Lembre do código compartilhado (`supabase/functions/_shared/`): a conferência pode estar num módulo que só
algumas funções importam. A função interna, feita para o agendador ou para um webhook, sem segredo próprio,
é a mesma porta, na armadilha seguinte. Não é achado: a função pública de propósito (o formulário de contato) que só grava o que é
público e tem limite.

### O agendador que chama a Edge Function com a chave pública, ou o aviso que passa sem segredo

**Classe:** [rota-de-maquina-aberta](../rota-de-maquina-aberta.md); o aviso repetido, [acao-unica-repetida](../acao-unica-repetida.md).

O `pg_cron` chama o robô por `net.http_post` com a chave `anon` no `Authorization`: com `verify_jwt` ligado, a
porta aceita a chave pública, que está em todo app, então qualquer um dispara o robô. A função do aviso
(`verify_jwt = false`, porque o provedor não manda token) que confere o segredo só quando a variável existe passa
tudo no projeto em que ela não foi criada.

```sh
grep -rnE "cron\.schedule|net\.http_post" supabase/migrations
grep -rnE "Deno\.env\.get\(['\"][A-Z_]*(SECRET|SEGREDO|WEBHOOK)" supabase/functions --include=*.ts
```

```sql
select jobname, schedule, command from cron.job where command ~* 'http_post|functions/v1';
```

Os segredos das Edge Functions do projeto hospedado ficam no painel (`supabase secrets list`): o achado diz que
vale conferir lá se a variável existe.

### Toda porta sem login: a lista inteira, com a nota de cada uma

**Classe:** [rota-de-maquina-aberta](../rota-de-maquina-aberta.md); a que entrega dado sem login, [sem-autenticacao](../sem-autenticacao.md).

Quem ataca um projeto Supabase lista as portas e chama todas, com corpo vazio. O Ronda lista antes, pelo código,
e dá a cada uma a nota (pública de propósito, máquina com segredo, ou vulnerável). As portas sem login são três:
a Edge Function com `verify_jwt = false`, ou com ele ligado mas sem `auth.getUser()`/`getClaims()` no código (a
chave pública já passa pela porta); a função do banco com EXECUTE para `anon` (toda função nasce assim, até o
`revoke`); e a tabela ou view com grant e policy para `anon`. Os robôs do `pg_cron` entram na lista pelo que
chamam.

```sh
# as Edge Functions: a porta desligada, e as que não conferem quem chama
grep -nE "^\[functions\.|verify_jwt" supabase/config.toml
for f in supabase/functions/*/index.ts; do grep -qE "auth\.getUser|getClaims" "$f" || echo "sem conferir quem chama: $f"; done
```

```sql
-- as funções que quem não tem login executa pela API
select p.oid::regprocedure as funcao, p.prosecdef as definer
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.prokind = 'f' and has_function_privilege('anon', p.oid, 'execute')
 order by 1;
-- os robôs do agendador e o que cada um chama
select jobname, schedule, command from cron.job order by jobname;
```

O código compartilhado (`supabase/functions/_shared/`) pode conferir quem chama por um módulo: siga o `import`
antes de marcar uma função como aberta. Cada linha das três listas vira uma parte em `partes.json`.

### Banir a conta não derruba o token já emitido

**Classe:** [acesso-revogado-continua](../acesso-revogado-continua.md).

O banimento (`ban_duration` no `auth.admin.updateUserById`, ou o botão do painel) recusa o login e a renovação,
mas o token de acesso já emitido continua aceito pelo PostgREST, pelo Storage e pelas Edge Functions até o `exp`,
porque eles conferem só a assinatura e a validade. A validade vem do `jwt_expiry` do Auth (uma hora por padrão;
no local, `[auth] jwt_expiry` do `config.toml`, e no hospedado, o painel). Nenhuma policy olha `banned_until`.

```sh
grep -nE "jwt_expiry" supabase/config.toml
grep -rnE "ban_duration|banned_until|signOut\(" supabase/functions src app 2>/dev/null
```

O conserto junta as três: a validade curta, o banimento com o encerramento das sessões, e, onde o dado não pode
esperar, a policy restritiva que confere a conta ativa (o exemplo está na classe).

### Confirmação de e-mail desligada, e o gatilho de cadastro que age antes dela

**Classe:** [email-sem-confirmacao](../email-sem-confirmacao.md); a resposta "já registrado" cai em [enumeracao-de-contas](../enumeracao-de-contas.md).

`[auth.email] enable_confirmations` decide se o cadastro devolve sessão antes de provar o e-mail; no local
ela nasce desligada e no projeto hospedado, ligada, então a comprovação local precisa saber qual vale na
produção. Mesmo com ela ligada, o projeto pode errar sozinho: o gatilho em `auth.users` roda no `insert`, antes da
confirmação, e é ali que costuma estar o "acha o convite ou o cadastro antigo por este e-mail e liga à conta".
Com a confirmação desligada, o `signUp` de um e-mail que já existe responde diferente, e isso conta quem tem
conta. `double_confirm_changes` e `secure_email_change` decidem se a troca de e-mail exige confirmar os dois
endereços.

```sh
grep -nE "^\[auth|enable_signup|enable_confirmations|double_confirm_changes|secure_email_change|secure_password_change" supabase/config.toml
```

```sql
-- gatilhos em auth.users e em que evento rodam (insert = antes da confirmação)
select tgname, tgfoid::regproc, pg_get_triggerdef(oid) from pg_trigger
 where tgrelid = 'auth.users'::regclass and not tgisinternal;
```

No corpo de cada gatilho, ligar ao convite pelo e-mail sem olhar `email_confirmed_at` é o candidato.

### Cadastro aberto, ou login anônimo, num sistema que não devia ter

**Classe:** [rls-ausente-ou-frouxo](../rls-ausente-ou-frouxo.md), [usuario-externo-como-equipe](../usuario-externo-como-equipe.md) e [plano-so-na-tela](../plano-so-na-tela.md). **Aviso do Supabase:** `auth_allow_anonymous_sign_ins`.

`enable_signup = true` (o padrão) deixa qualquer um criar conta pela API do Auth, mesmo quando a tela de
cadastro não existe porque o sistema é só por convite. A conta nova é `authenticated`, e toda policy
"está logado" passa a valer para ela; a conta nova também nasce sem plano pago. O login anônimo
(`enable_anonymous_sign_ins`) é pior: a conta anônima também recebe o papel `authenticated`, e só a
policy que confere `(auth.jwt() ->> 'is_anonymous')::boolean` a separa de uma conta de verdade.

```sh
grep -nE "enable_signup|enable_anonymous_sign_ins" supabase/config.toml
```

Confira com o mapa do negócio se o sistema tem cadastro público. Se não tem, o cadastro aberto não é achado
por si: ele é o que torna `authenticated` qualquer pessoa, e o achado é a policy que confia nisso.

### URLs de retorno largas no Auth

**Classe:** [url-do-cliente](../url-do-cliente.md).

O link de nova senha, de confirmação e de convite leva o `redirect_to` que a tela pediu; o Auth só aceita o
que está em `site_url` e `additional_redirect_urls`. Uma lista com curinga largo
(`https://*.vercel.app/**`, `http://localhost:*/**` na produção) aceita o endereço de quem explora, e o link
que a vítima clica entrega a sessão dela lá.

```sh
grep -nE "site_url|additional_redirect_urls" supabase/config.toml
grep -rnE "redirectTo|emailRedirectTo|redirect_to" src app 2>/dev/null
```

A lista da produção fica no painel; o local só diz o que a equipe costuma pôr.

### Limites do Auth e envios sem teto

**Classe:** [sem-limite-de-repeticao](../sem-limite-de-repeticao.md).

O Auth tem limites próprios (`[auth.rate_limit]`: `sign_in_sign_ups`, `token_verifications`, `email_sent`,
`sms_sent`) e o captcha (`[auth.captcha]`, desligado por padrão: sem ele, o cadastro por programa cria contas às
dezenas); as funções do banco e as Edge Functions não têm nenhum. O código curto conferido numa função
`rpc` aberta, e a Edge que manda e-mail, mensagem ou chama IA a cada pedido, só têm o limite que o projeto
escreveu. No local, confira se o limite chega mesmo ao contêiner do Auth (`docker inspect` do
`supabase_auth_<project_id>`, variáveis `GOTRUE_RATE_LIMIT_*`): sem elas, o local não limita, e o achado diz
que vale conferir o limite do projeto hospedado. Repetir pedidos ao Auth nunca é em massa, e nunca dispara
e-mail para gente de verdade: o domínio é de teste.

### O grant de `UPDATE` vale para a tabela inteira

**Classe:** [valor-de-negocio-do-cliente](../valor-de-negocio-do-cliente.md) e [autoria-forjada](../autoria-forjada.md).

O RLS diz QUEM grava a linha, não QUAL valor cada coluna pode ter, e o grant padrão de `insert` e `update`
vale para todas as colunas. O paciente que pode editar o próprio telefone também edita o `desconto`; o
`default auth.uid()` do `criado_por` vale só quando o campo não vem no corpo, e o valor do corpo vence. O
conserto costuma ser o grant por coluna (`revoke update on ...; grant update (telefone) on ...`) ou um
gatilho `before` que recalcula ou trava a coluna.

```sql
-- o que o logado grava direto, por coluna
select table_name, privilege_type, string_agg(column_name, ', ' order by column_name) as colunas
  from information_schema.column_privileges
 where grantee in ('authenticated', 'anon') and table_schema = 'public'
   and privilege_type in ('INSERT', 'UPDATE')
 group by 1, 2 order by 1, 2;
```

### Schemas e extensões expostos na API

**Classe:** [sem-autenticacao](../sem-autenticacao.md), [rls-ausente-ou-frouxo](../rls-ausente-ou-frouxo.md) e [exposicao-excessiva](../exposicao-excessiva.md). **Avisos do Supabase:** `foreign_table_in_api`, `insecure_queue_exposed_in_api`, `extension_in_public`.

Tudo o que está num schema da lista `[api] schemas` vira API. Os casos que escapam da revisão:

- **Outro schema exposto** "para a tela ler a configuração": as tabelas dele seguem as mesmas regras do
  `public`, e quase nunca têm RLS.
- **Foreign table** (os wrappers do Supabase, `postgres_fdw`) no schema exposto: ela não tem RLS, e entrega
  o dado do sistema de fora (o cliente do provedor de pagamento, a planilha) a quem tem o grant.
- **A fila** (`pgmq`) exposta pelo schema `pgmq_public` sem RLS nas tabelas da fila: qualquer logado lê e
  grava as mensagens de todos. Mesmo com RLS, a fila (ou a tabela de pendências que o `pg_cron` varre) em que um
  logado grava uma tarefa em nome de outra empresa, que o robô executa com o acesso dela num sistema externo, é a
  tarefa guardada para depois de [edge-confia-no-pedido](../edge-confia-no-pedido.md).
- **GraphQL** (`/graphql/v1`, quando o `pg_graphql` está ligado): respeita os mesmos grants e o mesmo RLS da
  REST, então não abre nada novo; mas a introspecção mostra a quem tem a chave pública o nome de toda tabela
  e coluna que o `anon` alcança, um mapa pronto do que testar.
- **Extensão instalada no `public`**: as funções dela viram RPC com EXECUTE padrão. As de rede (`pg_net`,
  `http`) chamáveis pela API são a busca de URL pelo servidor, da classe [url-do-cliente](../url-do-cliente.md).

```sh
grep -nE "^\[api\]|^schemas|extra_search_path" supabase/config.toml
```

```sql
select c.relname, n.nspname from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where c.relkind = 'f' and has_table_privilege('authenticated', c.oid, 'select');

select e.extname, n.nspname from pg_extension e join pg_namespace n on n.oid = e.extnamespace
 where n.nspname = 'public';
```

### SQL dinâmico numa função, ou o filtro do PostgREST montado com texto no servidor

**Classe:** [injecao](../injecao.md); se a função é `SECURITY DEFINER`, soma com [definer-sem-guarda](../definer-sem-guarda.md).

O `execute` de uma função em plpgsql roda o texto que ela montou: o parâmetro colado com `||`, ou passado ao
`format` com `%s` em vez de `%L` (valor) e `%I` (nome), vira comando, e o nome de coluna da ordenação é o
mais esquecido. Na Edge Function com a chave de serviço, o `.or()` e o `.filter()` montados com o texto do
usuário recebem condições novas pela vírgula e pelo parêntese; no navegador, com o RLS valendo, o mesmo filtro
não é achado.

```sql
-- funções que montam SQL em texto: leia o corpo de cada uma
select p.proname, p.prosecdef as definer
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.prosrc ~* 'execute\s' and p.prosrc ~* '\|\||format\('
 order by 2 desc, 1;
```

```sh
grep -rnE "\.(or|filter)\(\s*\`" supabase/functions --include=*.ts
```

### Arquivo enviado aberto direto do Storage

**Classe:** [xss-armazenado](../xss-armazenado.md).

O bucket sem `allowed_mime_types` aceita SVG e HTML, e o endereço público (ou assinado) do arquivo abre no
navegador de quem clica. O Storage responde de outro domínio (o do projeto), o que diminui o alcance, mas o
domínio próprio ou o proxy que serve os arquivos pelo domínio do app o devolve inteiro.

```sql
select id, public, allowed_mime_types from storage.buckets order by 1;
```

### Sessão em cookie com o `@supabase/ssr`

**Classe:** [csrf-cors-com-cookie](../csrf-cors-com-cookie.md).

O `supabase-js` no navegador manda o token no `Authorization`, e não cai na classe. Com o `@supabase/ssr`, a
sessão também vai em cookie (`sb-<ref>-auth-token`, `SameSite=Lax` por padrão), e o route handler, o middleware
ou a Edge Function que lê o cliente desse cookie e muda algo precisa conferir a origem. O `GET` que muda algo
passa pelo `Lax`.

```sh
grep -rnE "createServerClient|@supabase/ssr" --include=*.ts --include=*.tsx . 2>/dev/null | grep -v node_modules
grep -rnE "Access-Control-Allow-(Origin|Credentials)" supabase/functions --include=*.ts
```

### O que está no projeto hospedado e não está nas migrations

Alguém abriu o editor de SQL do painel e criou uma função, um gatilho ou uma tarefa do `pg_cron`, desligou o RLS
de uma tabela "só para testar", ou mudou o Auth pelo painel. O repositório não sabe, e o ambiente local, que nasce
das migrations, também não.

**Classe:** [no-ar-fora-do-repositorio](../no-ar-fora-do-repositorio.md)

Só dá para ver com uma leitura do projeto hospedado: o conector do Supabase ligado na sessão do Claude Code
(a conexão `provedor`). O modo só de leitura do conector (`read_only=true` no endereço dele) e o projeto fixo
(`project_ref=<id>`) são o jeito mais seguro de ligar; se a sessão tem o conector com escrita, use só as
ferramentas que leem (`list_tables`, `list_migrations`, `list_edge_functions`, `get_edge_function`,
`get_advisors`, e o `execute_sql` só com `select`), e nunca `apply_migration` nem nada que publique. O que
comparar com o repositório, sempre com consultas que só leem:

```sql
-- o RLS de cada tabela exposta, no ar
select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relkind = 'r' order by 1;
-- as funções do ar (compare a lista e o corpo com as migrations)
select p.proname, p.prosecdef, pg_get_function_identity_arguments(p.oid) from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' order by 1;
-- os gatilhos e os agendamentos
select tgname, tgrelid::regclass from pg_trigger where not tgisinternal order by 1;
select jobname, schedule, command from cron.job order by 1;
```

A última migration aplicada no ar (`list_migrations`) diz se o repositório está à frente ou atrás; as Edge
Functions publicadas (`list_edge_functions`) se comparam com `supabase/functions/`. O que só existe no ar vira
parte do mapa e é inspecionado pelo corpo que o banco mostra (`pg_get_functiondef`). A consulta que mostraria dado
de cliente não é feita: só o catálogo do banco. No local, para exercitar, as mesmas consultas rodam no banco do
ambiente local (o `psql` da seção "Como ler esta página").

## Os avisos do próprio Supabase

O Supabase tem um conjunto de verificações de segurança, o Security Advisor, que aparece no Studio
(também no Studio local, no endereço que o `supabase status` mostra, em "Advisors"). Elas olham o mesmo
estado que as consultas desta página, e o aviso de lá é um bom ponto de partida: cada um cai numa classe.
O aviso diz que a forma é suspeita; a classe é que diz como comprovar se vaza. O `supabase db lint` é outra
coisa: confere erros nas funções em plpgsql, não a segurança.

| Aviso | O que diz | Classe |
|---|---|---|
| `rls_disabled_in_public` | Tabela do `public` sem RLS | [rls-ausente-ou-frouxo](../rls-ausente-ou-frouxo.md) |
| `policy_exists_rls_disabled` | Tem policy, mas o RLS está desligado | [rls-ausente-ou-frouxo](../rls-ausente-ou-frouxo.md) |
| `rls_enabled_no_policy` | RLS ligado sem policy (fechado para todos) | nenhuma: confira se é de propósito |
| `security_definer_view` | View que roda como o dono | [rls-ausente-ou-frouxo](../rls-ausente-ou-frouxo.md) |
| `materialized_view_in_api` | Materialized view na API (sem RLS) | [rls-ausente-ou-frouxo](../rls-ausente-ou-frouxo.md) |
| `auth_users_exposed` | O `auth.users` exposto por view | [exposicao-excessiva](../exposicao-excessiva.md) |
| `function_search_path_mutable` | Função sem `search_path` fixo | [definer-sem-guarda](../definer-sem-guarda.md) |
| `rls_references_user_metadata` | Policy que lê o `user_metadata` | [metadados-do-usuario](../metadados-do-usuario.md) |
| `auth_allow_anonymous_sign_ins` | Login anônimo ligado | [rls-ausente-ou-frouxo](../rls-ausente-ou-frouxo.md) |
| `foreign_table_in_api` | Foreign table na API (sem RLS) | [rls-ausente-ou-frouxo](../rls-ausente-ou-frouxo.md) |
| `insecure_queue_exposed_in_api` | Fila exposta sem RLS | [rls-ausente-ou-frouxo](../rls-ausente-ou-frouxo.md) |
| `extension_in_public` | Extensão instalada no `public` | [sem-autenticacao](../sem-autenticacao.md) |

Com o conector do Supabase ligado na sessão (a conexão `provedor`), os mesmos avisos vêm por `get_advisors`
(tipo `security`), do projeto hospedado: grave cada um na leitura como `"diferenca": "aviso"`, com a classe na
nota, e trate como ponto de partida.

O painel do projeto hospedado mostra também avisos do Auth (a proteção contra senha vazada desligada, poucos
fatores de login, a validade longa do código por e-mail). Eles são configuração do painel, não do código: o
achado diz que vale conferir lá, e o da validade longa conversa com
[sem-limite-de-repeticao](../sem-limite-de-repeticao.md). Os nomes dos avisos podem mudar entre versões do
Supabase; o que vale é o assunto de cada um.
