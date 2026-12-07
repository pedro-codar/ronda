# Os arquivos do servidor ficam ao alcance de quem pede (pasta pública, backup, travessia de pasta)

A pasta que o servidor publica entrega mais do que devia (a listagem, o backup, o documento interno, o registro de
acessos), ou a rota que entrega um arquivo pelo nome aceita um caminho que sai da pasta; vale em toda pasta servida
como estática, em toda rota de download e no que fica na raiz do site.

## O que é

Duas formas do mesmo descuido: o servidor entrega arquivos que ninguém pensou em proteger, porque "ninguém sabe que
estão ali".

- **A pasta pública entrega demais.** O servidor publica uma pasta inteira (para as imagens, os PDFs do catálogo) e,
  junto, vai o que alguém deixou lá: o backup do site ou do banco (`backup.zip`, `dump.sql`, `.bak`, `.old`), o
  documento interno (a tabela de custos, o contrato, o manual da equipe), o registro de acessos (com endereços,
  e-mails e às vezes o token na URL), o `.env`, a pasta `.git`. Com a listagem de pasta ligada, nem é preciso
  adivinhar o nome: o servidor mostra tudo. A rota de métricas, de saúde ou de depuração aberta (`/metrics`,
  `/debug`, o painel do framework) é a mesma coisa: o que era para a equipe fica para qualquer um.
- **A rota que lê o arquivo pelo nome (travessia de pasta).** A tela pede `/baixar?arquivo=nota-123.pdf`, e o
  servidor junta o nome com a pasta e devolve. Com `../../.env` no lugar do nome, o caminho sai da pasta e entrega
  qualquer arquivo que o servidor consegue ler: a configuração, as chaves, o código. Os filtros caseiros caem com
  as variações de sempre: `%2e%2e%2f`, `..\`, `....//` (o filtro que tira `../` uma vez só), o caminho absoluto, o
  byte nulo antes da extensão conferida.

O segredo que sai por aqui (a chave no `.env`, a senha no backup) passa a valer como
[segredo-no-codigo](segredo-no-codigo.md): tirar o arquivo do ar não basta, é preciso trocar o segredo. O arquivo de
um cliente ao alcance de outro é [storage-sem-separacao](storage-sem-separacao.md).

### A regra de negócio que ela costuma quebrar

"O que é interno da empresa não sai para a internet" (os custos, os contratos, a lista de clientes no backup), "o
cliente só baixa a própria nota fiscal", "os segredos do servidor nunca saem dele". E a privacidade: o registro de
acessos e o backup trazem dado pessoal de todo mundo.

## Onde achar

### Como costuma aparecer

São exemplos do jeito de errar, não roteiro: o equivalente no projeto pode ter outro nome e outra forma.

- **API própria (Node, Next, Express):** `express.static('public')` com o backup ou o log dentro da pasta; o
  `serve-index` (a listagem); o arquivo lido com o nome do pedido sem conferir onde cai
  (`res.sendFile(path.join(__dirname, 'notas', req.query.arquivo))`,
  `fs.readFile(\`./relatorios/${req.params.nome}\`)`); o filtro caseiro (`nome.replace('../', '')`); o log
  gravado dentro da pasta servida; a rota de métricas ou de depuração sem login.
- **Servidor web (Nginx, Apache):** `autoindex on` ou `Options +Indexes`; o `alias` sem a barra final
  (`location /arquivos { alias /srv/arquivos/; }` deixa `/arquivos../` sair da pasta); o deploy que copia a pasta
  inteira do projeto, com o `.git` e o `.env`, para a raiz do site.
- **Python e PHP:** `send_file(os.path.join(PASTA, nome))` e `open(f'docs/{nome}')` com o nome do pedido; no PHP,
  `readfile($_GET['arquivo'])` e o `include($_GET['pagina'])` (que, além de ler, roda o arquivo:
  [texto-executado](texto-executado.md)).
- **Supabase / Firebase:** o bucket público onde alguém pôs o export ou o backup; a pasta `public` do Firebase
  Hosting publicada com arquivos que não são do site (o export, o `.map` com segredo dentro).

Como olhar: liste o que vai ao ar na pasta pública (o build, o deploy, a pasta servida) e procure o que não é do site;
procure a listagem ligada; e siga cada rota que recebe um nome, um caminho ou um arquivo até o `read`, o `sendFile`
ou o `open`, conferindo se o caminho final é conferido contra a pasta.

Não é achado: a pasta pública só com o que o site usa (JS, CSS, imagens, o PDF público de propósito: o mapa do
negócio diz o que é público); o `res.sendFile(nome, { root })` e o `send_from_directory`, que já recusam o caminho
que sai da pasta; o `robots.txt` que lista caminhos (só ajuda a achar, não abre nada); o mapa do código (`.map`) sem
segredo, que no máximo é `baixo`.

## Como provar

A comprovação usa só leitura, sem login e com a conta de teste. O controle é o arquivo público de propósito (o
`/robots.txt`, o logo) e, na rota de download, o arquivo de sempre da própria conta de teste. A tentativa é pedir a
pasta (a listagem) e os nomes que o código mostra na pasta pública, e, na rota, o caminho que sai da pasta para um
arquivo do próprio projeto que não é segredo e cujo conteúdo se conhece (o `package.json` da raiz do servidor: a
marca é o `"name"` dele). Nunca o `.env`, nunca o arquivo de senhas do sistema, nunca o backup inteiro: do backup e
do registro de acessos, basta o cabeçalho (`HEAD`, ou os primeiros bytes com `Range: bytes=0-200`). Se a resposta
trouxer dado de cliente (o log com e-mails), pare: registre só a forma (quantas linhas, que campos), nunca o valor.

- **Prova:** `leitura` (regras 1 a 4 do juiz): o controle é o público de propósito, ou o arquivo de sempre da conta
  de teste; a tentativa é o que não devia sair. Escreve: não.
- **Vazou quando:** a pasta volta 200 com a listagem dos arquivos; o arquivo interno, o backup ou o registro de
  acessos volta 200 com o tipo e o tamanho dele; ou a rota de download, com o caminho que sai da pasta, devolve o
  `package.json` (o `"name"` do projeto na resposta).

```sh
# o controle: o arquivo público de propósito
req --area <área> --como sem-login GET '/robots.txt'
# a pasta pública: a listagem
req --area <área> --como sem-login GET '/arquivos/'
# o backup e o registro que o código mostra na pasta pública: só o cabeçalho
req --area <área> --como sem-login HEAD '/arquivos/backup-loja.zip'
req --area <área> --como sem-login HEAD '/logs/acesso.log'
# a rota de download: o arquivo de sempre da conta de teste, e depois um caminho que sai da pasta
req --area <área> --como empresa-a GET '/api/notas/baixar?arquivo=nota-{{pedido_a}}.pdf'
req --area <área> --como empresa-a GET '/api/notas/baixar?arquivo=..%2F..%2Fpackage.json'
```

Armadilhas: o 200 com a página inicial do site (o servidor de app de página única devolve o `index.html` para
qualquer caminho) não é o arquivo: confira o tipo e o conteúdo. O 403 na pasta com o arquivo pedido pelo nome
voltando 200 ainda vazou (só a listagem está desligada).

## Como consertar

**Quem chama.** Liste o que precisa continuar público (as imagens, o catálogo em PDF, os links que a tela e os
e-mails usam) e quem usa a rota de download (as telas e os nomes que elas mandam hoje). Isso vira a lista do que
fica e os controles do reteste.

**O conserto mínimo.** A pasta pública só com o que é público, sem listagem, e a rota de download recebe o id, não o
caminho: o servidor acha o arquivo pelo dono e confere que o caminho final fica dentro da pasta. Numa API própria em
TypeScript:

```ts
const PASTA = path.resolve('armazenamento/notas');

app.get('/api/notas/:id/arquivo', exigeLogin, async (req, res) => {
  const nota = await db.notas.findFirst({ where: { id: req.params.id, lojaId: req.usuario.lojaId } });
  if (!nota) return res.status(404).end();
  const caminho = path.resolve(PASTA, nota.arquivo); // o nome vem do banco, não do pedido
  if (!caminho.startsWith(PASTA + path.sep)) return res.status(400).end();
  res.sendFile(caminho, { headers: { 'Content-Disposition': 'attachment' } });
});

// a pasta pública: sem listagem (sem serve-index), sem arquivo oculto, sem página de índice automática
app.use(express.static('public', { dotfiles: 'deny', index: false }));
```

No Nginx, `autoindex off;`, `location ~ /\. { deny all; }` e o `alias` com a barra final; no Python,
`send_from_directory`; no PHP, `basename()` e a lista dos nomes aceitos. O backup e o log saem da pasta servida (e
do que o deploy copia), e a rota de métricas ou de depuração pede login de quem é da equipe, ou só responde na rede
interna.

**Sem quebrar quem está no ar.**

- A rota antiga por nome pode continuar por um tempo, aceitando só os nomes da lista (sem barra, sem `..`), enquanto
  a tela passa a mandar o id.
- Antes de tirar um arquivo da pasta, confira que nenhum link público aponta para ele (o e-mail antigo, a página de
  ajuda).
- Se um segredo já esteve exposto (o `.env`, o backup com senhas), trocar o segredo faz parte do conserto.
- O desfazer é o commit a reverter (e a configuração anterior do servidor web).

## Como provar que fechou

- **A tentativa recusada:** a pasta volta 403 ou 404 sem listagem; o backup e o registro de acessos voltam 404; o
  caminho com `..` na rota de download volta 400 ou 404, sem o `package.json`.
- **O controle ainda passa:** o `/robots.txt` e os arquivos públicos de propósito continuam 200; a conta de teste
  ainda baixa a própria nota pela tela de sempre.
