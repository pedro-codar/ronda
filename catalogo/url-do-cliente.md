# URL que o cliente escolhe (retorno do e-mail, URL gravada, busca no servidor)

O servidor usa ou grava uma URL que o cliente mandou: o retorno do link de e-mail, a imagem ou o webhook
gravados, o endereço que uma Edge busca; vale em "esqueci a senha", cadastro, convite e em toda função,
Edge ou coluna que recebe URL.

## O que é

Três defeitos com a mesma raiz. **O retorno do Auth:** o link de nova senha, de confirmação ou de convite
leva o `redirect_to` que a tela pediu; o Supabase só aceita o que está em `site_url` e
`additional_redirect_urls`, mas uma lista com curinga largo (`https://*.vercel.app/**`,
`http://localhost:*/**`) aceita o endereço de quem ataca, e o link que a vítima clica entrega a sessão
dela lá. **A URL gravada:** a tela sobe a foto ao Storage e manda a URL para gravar; quem ataca grava
`javascript:...` ou um endereço dele, e a tela de outra pessoa exibe ou abre. **A busca no servidor
(SSRF):** a Edge ou o `pg_net` busca a URL recebida (gerar miniatura, testar webhook) e quem ataca aponta
para dentro da rede do servidor.

## Onde achar

```sh
# a lista de retorno do Auth (local; a produção tem a sua no painel)
grep -nE "site_url|additional_redirect_urls" supabase/config.toml
# o redirect que a tela pede
grep -rnE "redirectTo|emailRedirectTo|redirect_to" src
# servidor que busca URL recebida
grep -rnE "fetch\((body|req|payload|params|url|data)\b" supabase/functions
```

```sql
-- funções que recebem URL, e as que chamam o pg_net
select p.proname, pg_get_function_identity_arguments(p.oid) from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and (pg_get_function_identity_arguments(p.oid) ~* '(url|link|redirect|callback|webhook|href|uri)'
        or p.prosrc ~* 'net\.http_(get|post)')
 order by 1;

-- colunas que guardam URL e que o logado grava direto
select table_name, column_name from information_schema.column_privileges
 where grantee = 'authenticated' and table_schema = 'public' and privilege_type in ('INSERT', 'UPDATE')
   and column_name ~* '(url|link|imagem|image|avatar|logo|foto|photo|webhook|site)'
 order by 1, 2;
```

Não é achado: o link que a pessoa grava para ela mesma ver (o site da própria clínica no perfil) e que a
tela exibe como texto, sem abrir nem buscar.

## Como provar

- **Prova:** `diferencial` (regra 6 do juiz): as duas do atacante, com o retorno legítimo (controle) e
  com o dele (ataque); `escrita` para a URL gravada (regra 9). Escreve: sim (dispara e-mail ou grava).
- **Vazou quando:** o link do e-mail, seguido pelo `req`, manda para o endereço do atacante (o `Location`
  da resposta), e com o retorno legítimo manda para o app; ou a URL do atacante fica gravada e é lida por
  outra pessoa.

```sh
req --area <área> --como sem-login POST '/auth/v1/recover?redirect_to=https://atacante.invalid/colher' --body '{"email":"{{email_a}}"}'
# abra o e-mail na caixa do Supabase local (Mailpit, porta [inbucket] do config.toml) e copie o link
req --area <área> --como sem-login --rotulo "segue o link do e-mail" GET '/auth/v1/verify?token=<token>&type=recovery&redirect_to=https://atacante.invalid/colher'
# controle: o mesmo par com redirect_to=<a URL do app que está na lista>
```

Variações, em ordem de valor:

1. Formas que enganam o casamento de padrão: `http://localhost:3000.atacante.invalid`,
   `https://app.exemplo.invalid@atacante.invalid`, o subdomínio que o curinga aceita.
2. A URL gravada: `PATCH '/rest/v1/perfis?id=eq.<o próprio>'` com `"avatar_url":"javascript:alert(1)"` ou
   `"https://atacante.invalid/x.png"`; a empresa A lê a linha (e a tela dela exibe).
3. SSRF: o motor do Ronda não recebe chamada do servidor, então não prova que a Edge buscou a URL. O
   veredito é `nao-testado`, com o motivo ("falta no motor: receber a chamada") e o que o código mostra
   (a linha do `fetch` com a URL do pedido, sem conferir o endereço).

Armadilhas:

- Fora da lista, o Auth troca o `redirect_to` pelo `site_url` sem erro: o 200 do `recover` não diz nada,
  a prova é o `Location` do `verify`.
- Seguir o link de nova senha do dono da A abre uma sessão dele: não troque a senha.
- A lista do local não é a da produção: o veredito sai com a dúvida "conferir as URLs de retorno no painel
  da produção".

## Como consertar

**Quem chama.** Os retornos que o app usa de verdade (`grep -rn "redirectTo" src`, os apps de celular com
o esquema próprio, as prévias de cada branch); quem grava a coluna de URL (a tela de perfil, o upload); e
quem chama a Edge que busca a URL.

**O conserto mínimo.** A lista de retorno com os endereços exatos, sem curinga que caiba um domínio de
outra pessoa:

```toml
[auth]
site_url = "http://127.0.0.1:3000"
additional_redirect_urls = ["http://127.0.0.1:3000/auth/retorno", "https://app.exemplo.com.br/auth/retorno"]
```

A URL gravada vira o caminho do arquivo no Storage, não um endereço livre:

```sql
alter table public.perfis add constraint avatar_do_storage
  check (avatar_url is null or avatar_url ~ '^avatares/[0-9a-f-]{36}/[^/]+$') not valid;
```

A Edge que busca confere o endereço antes:

```ts
const destino = new URL(body.url);
const PERMITIDOS = new Set(['hooks.exemplo.com.br']);
if (destino.protocol !== 'https:' || !PERMITIDOS.has(destino.hostname)) {
  return new Response(JSON.stringify({ erro: 'endereço não permitido' }), { status: 400 });
}
const resposta = await fetch(destino, { redirect: 'manual' });  // não segue redirecionamento para dentro
```

**Sem quebrar quem está no ar.**

- Antes de tirar o curinga, liste os retornos que o app usa (as prévias de branch e o app de celular
  costumam depender dele) e ponha cada um na lista exata.
- A constraint entra `not valid`: só as linhas novas são conferidas, e as antigas não travam a migration.
  Troque a tela para gravar o caminho antes, ou junto; um `validate constraint` vem depois de limpar.

## Como provar que fechou

- **O ataque recusado:** o mesmo `recover` com o retorno do atacante gera um link cujo `verify` manda para
  o `site_url`, não para ele; o `PATCH` com `javascript:` responde 400 (`check constraint`) e a linha fica
  igual.
- **O controle ainda passa:** o mesmo par com o retorno legítimo manda para o app; a troca de foto pela
  tela grava e exibe; e a Edge continua buscando o endereço permitido.
