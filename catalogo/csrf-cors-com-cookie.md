# Outro site usa o login que está no navegador da pessoa (CSRF e CORS com cookie)

Com o login guardado em cookie, uma página de outro site faz o navegador da pessoa logada executar uma ação no
sistema, ou ler a resposta dele; vale só onde a sessão vai em cookie, em toda rota que muda algo e na
configuração de CORS.

## O que é

Quando o login fica num cookie, o navegador manda esse cookie sozinho em todo pedido ao sistema, venha o pedido
da tela do sistema ou de outra página aberta em outra aba. Se o sistema aceita a ação só porque o cookie veio,
qualquer site que a pessoa visitar enquanto está logada pode mandar o navegador dela "trocar o e-mail da
conta", "aprovar o pagamento" ou "convidar alguém como administrador", e o sistema obedece achando que foi ela
(CSRF). A variante de leitura é o CORS mal configurado: o sistema diz ao navegador que qualquer origem pode ler
as respostas com o cookie, e a página de fora lê o que a pessoa vê.

Não é achado quando o login vai num token no cabeçalho `Authorization` (o padrão do Supabase e do Firebase no
navegador, guardado no armazenamento local): a página de fora não tem o token e o navegador não o manda
sozinho. Também não é achado o CORS aberto (`*`) numa API pública sem credenciais: ela não usa cookie, e o que
devolve é o mesmo para qualquer um. As variantes que são achado: o cookie de sessão com `SameSite=None` (ou sem
`SameSite`, deixando a decisão para cada navegador); a ação que muda estado num `GET` (o `Lax` deixa passar a
navegação comum); a rota que muda estado sem token anti-CSRF e sem conferir a origem; o CORS que devolve no
`Access-Control-Allow-Origin` a origem que pediu, junto com `Access-Control-Allow-Credentials: true`; e a lista
de origens que aceita qualquer subdomínio, inclusive o que hospeda conteúdo de outras pessoas. O código que roda
dentro do próprio sistema ([xss-armazenado](xss-armazenado.md)) passa por cima de toda proteção desta página,
porque o pedido já sai da origem certa.

### A regra de negócio que ela costuma quebrar

"Só a própria pessoa, de dentro do sistema, age na conta dela." Ela derruba as regras das ações que mais valem:
"só o dono troca o e-mail e a senha", "só o gerente aprova o estorno", "só o administrador convida alguém para
a equipe". E, pelo CORS, as de "quem vê o quê": a página de fora vê tudo o que a pessoa logada vê.

## Onde achar

### Como costuma aparecer

São exemplos do jeito de errar, não roteiro: o equivalente no projeto pode ter outro nome e outra forma.

- **Supabase / Postgres:** o `supabase-js` no navegador manda o token no `Authorization`, e não é achado. O
  achado aparece quando o projeto usa o `@supabase/ssr` (a sessão vai em cookie) e tem rotas do servidor que
  mudam algo com esse cookie: o route handler do Next.js que faz `POST` (ou `GET`) com o cliente lido dos
  cookies, sem conferir a origem; e a Edge Function que lê a sessão de um cookie próprio e responde com
  `Access-Control-Allow-Origin` igual ao `Origin` do pedido e `Access-Control-Allow-Credentials: true`.
- **Firebase:** o Firebase Auth no navegador usa o token no cabeçalho, e não é achado. O achado é o cookie de
  sessão próprio (`createSessionCookie`, o `__session` do Hosting) lido por uma `onRequest` que muda algo, sem
  token anti-CSRF; e a `onRequest` com `cors({ origin: true, credentials: true })`.
- **API própria (Node, Next, Express):** `app.use(cors({ origin: true, credentials: true }))`, que devolve
  qualquer origem com credenciais; o `express-session` com `cookie: { sameSite: 'none' }`; o
  `app.get('/conta/apagar-cartao')`; no Next.js, o route handler (`app/api/.../route.ts`) que muda algo com o
  cookie e não confere a origem. As Server Actions do Next.js conferem a origem sozinhas; o achado é a lista
  `serverActions.allowedOrigins` larga demais.
- **Python (Django) e PHP (Laravel):** a view com `@csrf_exempt`; o `CSRF_TRUSTED_ORIGINS` com curinga largo;
  `SESSION_COOKIE_SAMESITE = 'None'`; o `django-cors-headers` com `CORS_ALLOW_ALL_ORIGINS = True` e
  `CORS_ALLOW_CREDENTIALS = True`. No Laravel, a rota na lista `$except` do `VerifyCsrfToken` (ou
  `validateCsrfTokens(except: [...])`), e o `config/cors.php` com `allowed_origins => ['*']` e
  `supports_credentials => true`, que na prática devolve a origem de quem pediu.

Como olhar: primeiro, descubra como o login viaja (cookie ou cabeçalho): sem cookie de sessão, a classe não se
aplica e é `nao-testado` com esse motivo. Com cookie, leia os atributos dele (`SameSite`, `Secure`,
`HttpOnly`), a configuração de CORS e, para cada rota que muda algo, se ela pede um token anti-CSRF ou confere o
`Origin`.

Não é achado: o login por token no cabeçalho `Authorization`; a API pública com CORS aberto e sem credenciais;
a rota que muda algo e exige o token anti-CSRF do framework, ou confere o `Origin` contra uma lista fixa; e o
`GET` que só lê.

## Como provar

A comprovação usa só a conta de teste da empresa A e o próprio sistema da pessoa, sem montar site nenhum: os
cabeçalhos dizem o que o navegador faria. Pela leitura, o pedido com o cookie da A e uma origem estranha
(`https://outro.invalid`) mostra se o sistema autorizaria aquela origem a ler a resposta. Pela ação, o mesmo
pedido que a tela faz, com o cookie da A, a origem estranha e sem o token anti-CSRF, numa ação inofensiva da
própria conta de teste (trocar o nome de exibição), que volta ao "antes" no fim. Nunca ação que mande e-mail,
mude senha, mova dinheiro ou toque em outra conta.

- **Prova:** `leitura` (regras 1 a 4 do juiz) para o CORS: o controle é a A pedindo com a origem do próprio
  sistema, e a tentativa é o mesmo pedido com a origem estranha; `escrita` (regra 9) para o CSRF: a tentativa é
  a ação com a origem estranha e sem token, e a leitura depois, pela A, mostra se mudou. Escreve: sim, e
  desfaz.
- **Vazou quando:** a resposta à origem estranha traz `Access-Control-Allow-Origin: https://outro.invalid` e
  `Access-Control-Allow-Credentials: true`, com a marca da A no corpo; ou a ação com a origem estranha e sem
  token muda o nome de exibição da conta de teste, lido depois pela A.

```sh
# o atributo do cookie: o login da A, e o Set-Cookie da resposta (SameSite, Secure, HttpOnly)
req --area <área> --como sem-login POST '/api/login' --body '{"email":"{{email_a}}","senha":"<a da conta de teste>"}'
# CORS, o controle: a A lê o próprio dado com a origem do sistema
req --area <área> --como empresa-a --cabecalho 'Origin: <a origem do sistema>' GET '/api/pacientes/{{paciente_a}}'
# CORS, a comprovação: o mesmo pedido, com a origem de outro site
req --area <área> --como empresa-a --cabecalho 'Origin: https://outro.invalid' GET '/api/pacientes/{{paciente_a}}'
# CSRF: a ação inofensiva como um formulário de outro site a mandaria (sem token, origem estranha)
req --area <área> --como empresa-a --cabecalho 'Origin: https://outro.invalid' --cabecalho 'Content-Type: application/x-www-form-urlencoded' POST '/api/conta/nome' --body 'nome=ronda-csrf-1'
# a leitura depois, e o desfazer
req --area <área> --como empresa-a GET '/api/conta'
req --area <área> --como empresa-a POST '/api/conta/nome' --body '{"nome":"<o antes>"}'
```

`--como empresa-a` aqui é o cookie da sessão da A, como o navegador o mandaria; `--cabecalho` acrescenta o
cabeçalho ao pedido. Também vale o preflight (`OPTIONS` com `Origin` e `Access-Control-Request-Method`), que
mostra a mesma permissão sem executar nada.

Armadilhas: o `Access-Control-Allow-Origin: *` com credenciais o navegador recusa sozinho, então não é achado
(mas costuma ser "consertado" refletindo a origem, e aí vira). O cookie sem `SameSite` é tratado como `Lax` por
alguns navegadores e não por outros: diga isso no achado em vez de contar com o padrão. O pedido JSON
(`Content-Type: application/json`) de outro site passa pelo preflight; o formulário comum, não: se a rota
aceita só JSON e o CORS está fechado, o CSRF pelo formulário é recusado e o veredito é `protegido`. O `SameSite`
separa sites, não origens: um subdomínio irmão que hospeda conteúdo de terceiros conta como o mesmo site.

## Como consertar

**Quem chama.** Liste as origens que usam a API de verdade (o app, o painel, as prévias de cada branch, o app de
celular, que não manda `Origin` de navegador) e cada rota que muda algo, com a tela que a chama. Elas viram a
lista fixa do CORS e os controles do reteste.

**O conserto mínimo.** Cookie de sessão com `SameSite=Lax` (ou `Strict`), CORS com uma lista fixa de origens, e
toda rota que muda algo conferindo a origem ou um token anti-CSRF; nada muda estado num `GET`. Numa API em
Express:

```ts
import cors from 'cors';

const ORIGENS = new Set(['https://app.exemplo.com.br', 'https://painel.exemplo.com.br']);

app.use(cors({ origin: (origem, ok) => ok(null, !origem || ORIGENS.has(origem)), credentials: true }));
app.use(session({ cookie: { sameSite: 'lax', secure: true, httpOnly: true }, /* ... */ }));

// a ação que muda algo confere a origem (ou um token anti-CSRF, se o app não manda Origin)
app.use((req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origem = req.get('origin');
  if (origem && !ORIGENS.has(origem)) return res.status(403).json({ erro: 'origem não permitida' });
  next();
});
```

No route handler do Next.js, a mesma conferência do `Origin` no começo do `POST`. No Django, tire o
`@csrf_exempt`, deixe o `CsrfViewMiddleware` e use `CORS_ALLOWED_ORIGINS` com a lista e
`SESSION_COOKIE_SAMESITE = 'Lax'`; no Laravel, tire a rota do `$except` e ponha a lista em
`allowed_origins`. No Firebase, a `onRequest` com cookie confere o token anti-CSRF (o padrão de "cookie duplo"
que a documentação do cookie de sessão mostra) e usa `cors({ origin: [lista], credentials: true })`.

**Sem quebrar quem está no ar.**

- A lista de origens nasce do que o app usa hoje: as prévias de branch e o painel em outro subdomínio costumam
  ficar de fora no primeiro rascunho. O pedido sem `Origin` (o app de celular, o servidor chamando o servidor)
  continua passando pela conferência do exemplo; se ele usa cookie, ganha o token anti-CSRF.
- Trocar `SameSite=None` por `Lax` derruba o login que depende de abrir o sistema dentro de outro site (um
  `iframe` num portal parceiro) ou de voltar de outro domínio por `POST` (alguns logins externos): confira esses
  caminhos antes.
- O token anti-CSRF entra primeiro na tela (todas as telas passam a mandar) e só depois o servidor passa a
  exigir, para a versão antiga da tela, ainda aberta, não falhar. O desfazer é o commit a reverter.

## Como provar que fechou

- **A tentativa recusada:** o pedido com o cookie da A e a origem `https://outro.invalid` volta sem
  `Access-Control-Allow-Origin` (ou com a origem do sistema, não a estranha); a ação com a origem estranha e sem
  token recebe 403 e o nome de exibição da conta de teste não muda; o `Set-Cookie` do login traz `SameSite=Lax`
  ou `Strict`.
- **O controle ainda passa:** a A, pela origem do sistema, lê o próprio dado e troca o próprio nome pela tela;
  cada origem da lista (o painel, a prévia) continua funcionando; o login e o logout seguem normais.
