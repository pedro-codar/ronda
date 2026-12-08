# O servidor usa um endereço que o cliente escolheu (retorno, link gravado, busca)

O servidor usa ou grava uma URL que veio do pedido: o retorno do link de e-mail, a imagem ou o webhook
gravados, o endereço que o servidor vai buscar; vale em "esqueci a senha", cadastro, convite e em toda
função, rota ou campo que recebe URL.

## O que é

Três vulnerabilidades com a mesma raiz: o endereço é escolhido por quem faz o pedido. **O retorno:** o link
de nova senha, de confirmação ou de convite leva para onde a tela pediu; se a lista de retornos aceitos é
larga demais, aceita o endereço de outra pessoa, e o link que a vítima clica entrega a sessão dela lá. **O
link gravado:** a tela manda a URL da foto ou do site para gravar; quem explora grava `javascript:...` ou
um endereço dele, e a tela de outra pessoa exibe ou abre. **A busca no servidor (SSRF):** o servidor busca
a URL recebida (gerar miniatura, testar webhook, gerar PDF de uma página), e quem explora aponta para dentro
da rede do servidor: o endereço de metadados da nuvem (`169.254.169.254`, que entrega as credenciais da
máquina), o banco ou o painel interno (`localhost`, `10.x`, `192.168.x`), ou um endereço de fora que
redireciona para dentro. O HTML do usuário dentro do PDF faz o mesmo ([xss-armazenado](xss-armazenado.md)).
O endereço gravado na configuração da empresa e usado depois por uma rotina com poder de servidor (o aviso que
o robô manda para a URL que a loja cadastrou) também é
[valor-guardado-pelo-cliente](valor-guardado-pelo-cliente.md).

### A regra de negócio que ela costuma quebrar

As regras de confiança do mapa do negócio: "o link que o sistema manda leva sempre para o próprio sistema",
"o que um cliente grava não executa na tela de outro", "o sistema só fala com os parceiros que ele
conhece". São regras que o mapa raramente escreve, porque parecem óbvias: vale perguntar à pessoa.

## Onde achar

### Como costuma aparecer

São exemplos do jeito de errar, não roteiro: o equivalente no projeto pode ter outro nome e outra forma.

- **Supabase / Postgres:** `additional_redirect_urls` com curinga largo (`https://*.vercel.app/**`,
  `http://localhost:*/**`) no `config.toml` ou no painel; a coluna `avatar_url` que o logado grava livre;
  a função que chama `net.http_post` com a URL do parâmetro.
- **Firebase:** o domínio autorizado largo demais no Authentication, ou o `continueUrl` do link de e-mail
  escolhido pela tela; a Cloud Function que faz `fetch(data.url)`.
- **API própria (Node, Next, Express):** o `res.redirect(req.query.next)` depois do login; o
  `callbackUrl` do NextAuth sem conferir o domínio; a rota que baixa a imagem de `req.body.url` para gerar
  a miniatura.

Não é achado: o link que a pessoa grava para ela mesma ver (o site da própria clínica no perfil) e que a
tela exibe como texto, sem abrir nem buscar.

## Como provar

A comprovação pede um link de nova senha para a conta de teste do dono da empresa A (que o Ronda criou),
com um retorno que não é do sistema, abre o e-mail na caixa local e segue o link sem trocar a senha,
comparando com o mesmo par feito com o retorno legítimo. Nenhum e-mail sai da máquina e nenhum endereço de
fora é chamado: o domínio usado é inventado (`.invalid`).

- **Prova:** `diferencial` (regra 6 do juiz): as duas da mesma conta, com o retorno legítimo (controle) e
  com o de fora (comprovação); `escrita` para a URL gravada (regra 9). Escreve: sim (dispara e-mail ou
  grava).
- **Vazou quando:** o link do e-mail, seguido pelo `req`, manda para o endereço de fora (o `Location` da
  resposta), e com o retorno legítimo manda para o app; ou a URL escolhida fica gravada e é lida por outra
  pessoa.

```sh
# a comprovação: o pedido de nova senha com um retorno que não é do sistema
req --area <área> --como sem-login POST '/auth/v1/recover?redirect_to=https://outro.invalid/colher' --body '{"email":"{{email_a}}"}'
# abra o e-mail na caixa local e copie o token do link
req --area <área> --como sem-login --rotulo "segue o link do e-mail" GET '/auth/v1/verify?token=<token>&type=recovery&redirect_to=https://outro.invalid/colher'
# o controle: o mesmo par com redirect_to=<a URL do app que está na lista>
```

Numa API própria, o caminho é a rota que redireciona (`GET '/api/login/retorno?next=https://outro.invalid'`).
O que mais vale tentar, em ordem: as formas que enganam o casamento de padrão
(`http://localhost:3000.outro.invalid`, `https://app.exemplo.invalid@outro.invalid`, o subdomínio que o
curinga aceita); a URL gravada (`"avatar_url":"javascript:alert(1)"` no próprio perfil, lido depois pela
empresa A). A busca no servidor não se prova aqui, porque o Ronda não recebe chamada de fora: o veredito é
`nao-testado`, com o motivo e a linha do código que busca a URL do pedido sem conferir o endereço.

Armadilhas: fora da lista, o serviço de login troca o retorno pelo padrão sem erro, então o 200 do pedido
não diz nada e a prova é o `Location` do link; seguir o link de nova senha abre uma sessão do dono da A,
então a senha nunca é trocada; e a lista do local não é a da produção, então o veredito sai com a dúvida
"conferir as URLs de retorno na produção".

## Como consertar

**Quem chama.** Liste os retornos que o app usa de verdade (a tela de login, os apps de celular com o
esquema próprio, as prévias de cada branch), quem grava o campo de URL (a tela de perfil, o envio de
arquivo) e quem chama a função que busca a URL.

**O conserto mínimo.** O servidor só aceita endereços de uma lista exata, sem curinga que caiba um domínio
de outra pessoa. No Supabase, a lista de retorno:

```toml
[auth]
site_url = "http://127.0.0.1:3000"
additional_redirect_urls = ["http://127.0.0.1:3000/auth/retorno", "https://app.exemplo.com.br/auth/retorno"]
```

A URL gravada vira o caminho do arquivo no armazenamento, não um endereço livre (no Postgres, uma
`check` que aceita só `avatares/<id>/<arquivo>`, criada `not valid`). A função que busca confere o
endereço antes:

```ts
const destino = new URL(body.url);
const PERMITIDOS = new Set(['hooks.exemplo.com.br']);
if (destino.protocol !== 'https:' || !PERMITIDOS.has(destino.hostname)) {
  return new Response(JSON.stringify({ erro: 'endereço não permitido' }), { status: 400 });
}
const resposta = await fetch(destino, { redirect: 'manual' });  // não segue redirecionamento para dentro
```

A lista do que é permitido é o que fecha. Quando não dá para ter lista (o cliente cadastra o próprio webhook),
resolva o nome antes de buscar e recuse todo endereço interno (privado, `localhost`, `169.254.0.0/16`, `::1`,
`fc00::/7`), conecte no IP já conferido (para o nome não mudar entre a conferência e a busca) e não siga
redirecionamento, ou confira cada salto pela mesma regra.

No Firebase, os domínios autorizados ficam só os do app. Numa API própria, o `next` do redirecionamento só
aceita caminho relativo (começa com `/` e não com `//`), e a busca usa a mesma lista.

**Sem quebrar quem está no ar.**

- Antes de tirar o curinga, liste os retornos que o app usa (as prévias de branch e o app de celular
  costumam depender dele) e ponha cada um na lista exata.
- A `check` entra `not valid`: só as linhas novas são conferidas, e as antigas não travam a migration.
  Troque a tela para gravar o caminho antes, ou junto; a validação das antigas vem depois de limpar.

## Como provar que fechou

- **A tentativa recusada:** o mesmo pedido de nova senha com o retorno de fora gera um link que manda para o
  endereço padrão do app, não para fora; a gravação com `javascript:` responde 400 e a linha fica igual; a
  busca de `http://169.254.169.254/` ou `http://localhost/` responde 400 sem buscar.
- **O controle ainda passa:** o mesmo par com o retorno legítimo manda para o app; a troca de foto pela
  tela grava e exibe; e a função continua buscando o endereço permitido.
