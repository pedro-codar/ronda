# O que responde a quem só tem a chave pública (falta de autenticação)

Tabela, view, função ou Edge Function que responde a quem só tem a chave pública (`anon`), sem login; vale
em tudo o que a área expõe e só faz sentido para quem está logado.

## O que é

A chave pública do Supabase vai em todo app: qualquer um a tira do navegador e chama a API com ela. O que
o papel `anon` pode ler ou executar, qualquer pessoa na internet pode. No Postgres, toda função nasce com
EXECUTE para `PUBLIC`, e os privilégios padrão do Supabase dão a `anon` acesso às tabelas e funções novas
do `public`: se a migration não revoga, a função fica aberta sem ninguém ter decidido isso. Nas Edge
Functions, `verify_jwt = false` desliga a conferência do token na porta, e a função que não confere
sozinha atende qualquer um; e mesmo com `verify_jwt = true`, a chave pública é um JWT válido (do papel
`anon`), então a Edge que só pergunta "veio um Authorization?" deixa passar quem não tem conta.

## Onde achar

```sql
-- funções que o anon executa (o normal é só o que a parte pública do sistema usa)
select p.proname, pg_get_function_identity_arguments(p.oid) as args, p.prosecdef
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.prokind = 'f'
   and has_function_privilege('anon', p.oid, 'execute')
 order by 3 desc, 1;

-- tabelas e views que o anon lê ou grava
select c.relname, c.relkind, c.relrowsecurity,
       has_table_privilege('anon', c.oid, 'select') as le,
       has_table_privilege('anon', c.oid, 'insert,update,delete') as grava
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm')
   and has_table_privilege('anon', c.oid, 'select,insert,update,delete')
 order by 1;

-- os privilégios padrão: o que toda função ou tabela nova ganha ao nascer
select pg_get_userbyid(d.defaclrole) as dono, d.defaclnamespace::regnamespace as schema,
       d.defaclobjtype as tipo, d.defaclacl
  from pg_default_acl d order by 1, 2, 3;
```

Edge Functions: no `supabase/config.toml`, os blocos `[functions.<nome>]` com `verify_jwt = false`; no
código (`supabase/functions/<nome>/index.ts`), se ela chama `auth.getUser()` e recusa quando não há
usuário, ou se só confere que o cabeçalho existe. Tabela com RLS e policy que deixa o `anon` passar
(`roles` com `anon` ou `public` e expressão que não pede usuário) também entra: veja a classe do RLS.

Não é achado: o que é público de propósito (a página pública de uma clínica, o cadastro, o link de
agendamento que pede um código). Confira com o perfil do projeto o que ele declara público, e se o
público devolve só o que devia (senão é `exposicao-excessiva`).

## Como provar

- **Prova:** `leitura` (sem login, com a marca da empresa A); `diferencial` quando o parâmetro não é id ou
  a resposta não traz canário (regra 6). Escreve: não por `GET`; sim para Edge Function e `POST`.
- **Vazou quando:** dado de alguma empresa chega a quem só tem a chave pública, e a empresa A recebe o
  mesmo pela mesma requisição; ou uma resposta estável muda conforme o valor mandado.

```sh
req --area <área> --como empresa-a GET '/rest/v1/rpc/<funcao>?p_clinica_id={{empresa_a}}'
req --area <área> --como sem-login GET '/rest/v1/rpc/<funcao>?p_clinica_id={{empresa_a}}'
req --area <área> --como empresa-a POST '/functions/v1/<edge>' --body '{"paciente_id":"{{paciente_a}}"}'
req --area <área> --como sem-login POST '/functions/v1/<edge>' --body '{"paciente_id":"{{paciente_a}}"}'
```

Variações, em ordem de valor:

1. As funções e tabelas da primeira consulta, cada uma com os dois `req`.
2. Parâmetro que não é id (código, e-mail, documento): diferencial como `sem-login`, o valor que existe ×
   o que não existe.
3. Edge Function: a mesma chamada da tela, como `sem-login`. Se ela fala com serviço de fora, uma chamada
   pontual pode (o `req` avisa).
4. Edge que grava: o efeito lido depois pela A.

Armadilhas:

- `sem-login` manda `Authorization: Bearer <chave pública>`: a Edge que só confere "tem Authorization"
  passa. É exatamente o que se quer pegar.
- Função aberta ao `anon` que filtra por `auth.uid()` devolve vazio sem login: com o controle passando, é
  `protegido` (regra 4), mas a função ainda devia sair do `anon` (vai como dúvida, não achado).

## Como consertar

**Quem chama.** Antes de fechar para o `anon`, confirme que nada público usa o objeto: as páginas sem login
do front (`grep -rn "rpc('<funcao>'\|from('<tabela>')"` nas rotas públicas), os webhooks que chamam a Edge
de fora (eles não mandam token de usuário: precisam de um segredo próprio, não do `verify_jwt`) e o
agendador.

**O conserto mínimo**, numa migration nova:

```sql
revoke execute on function public.<funcao>(<tipos>) from public, anon;
grant execute on function public.<funcao>(<tipos>) to authenticated;

revoke all on table public.<tabela> from anon;

-- daqui em diante, função nova não nasce aberta (vale para as criadas pelo papel das migrations). O de
-- PUBLIC é global (sem "in schema"); o do anon, o Supabase dá por schema
alter default privileges for role postgres revoke execute on functions from public;
alter default privileges for role postgres in schema public revoke execute on functions from anon;
```

Na Edge Function, a conferência vem antes de qualquer outra coisa:

```ts
import { createClient } from 'npm:@supabase/supabase-js@2';

Deno.serve(async (req) => {
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  });
  // a chave pública é um JWT válido, mas não tem usuário: getUser() devolve null
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return new Response(JSON.stringify({ erro: 'não autenticado' }), { status: 401 });
  // ... o resto da função, com o cliente do usuário (o RLS vale)
});
```

E `verify_jwt = true` no `[functions.<nome>]` do `config.toml`, a não ser para webhook de fora, que confere
um segredo próprio (cabeçalho comparado com `Deno.env.get('<SEGREDO>')`).

**Sem quebrar quem está no ar.**

- O app logado não muda: ele chama com o token do usuário, que é `authenticated`.
- A tela pública que usava o objeto quebra no dia: se ela existe, o conserto é uma função pública própria
  que devolve só o que a tela precisa, e o resto sai do `anon`.
- O `alter default privileges` vale só para o papel que ele cita (`for role postgres`) e só para o que
  nascer depois; confira na terceira consulta quem é o dono das funções do projeto. As funções novas
  precisam então de `grant execute ... to authenticated` explícito, senão a tela recebe 403.

## Como provar que fechou

- **O ataque recusado:** a mesma requisição `sem-login` recebe 401 ou 403 (função: `permission denied for
  function`; tabela: `permission denied for table`; Edge: 401), sem a marca da empresa A.
- **O controle ainda passa:** a empresa A, logada, pela mesma requisição, recebe o canário; e o que o
  perfil declara público (a página pública, o cadastro, o webhook com o segredo) continua respondendo.
