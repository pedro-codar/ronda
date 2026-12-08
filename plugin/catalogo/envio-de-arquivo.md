# O arquivo enviado é aceito pelo que a tela diz (envio de arquivos)

O servidor aceita o arquivo que o cliente manda conferindo só o que a tela conferiu (o tipo, o tamanho, a extensão), ou
abre o conteúdo sem cuidado (ZIP, XML, SVG, HTML); vale em todo envio de foto, comprovante, documento, planilha,
currículo e importação.

## O que é

A tela diz "só PDF de até 5 MB" e o campo só deixa escolher PDF, então parece que o sistema só recebe PDF. Mas quem
manda o arquivo é o navegador, e qualquer pessoa manda outro pedido, com o arquivo que quiser, o nome que quiser e o
tipo que quiser no cabeçalho. Se o servidor não confere de novo, ele guarda e serve o que vier: a página HTML que
roda no endereço do próprio sistema, o arquivo gigante que enche o disco, o pacote que grava fora da pasta, o
documento que faz o servidor ler os próprios arquivos ou travar.

As variantes do mesmo erro:

- **Tipo e tamanho só na tela:** o `accept=".pdf"` e o limite no JavaScript, e nada no servidor.
- **A extensão disfarçada:** `nota.pdf.html` passa por quem confere "tem `.pdf` no nome"; `foto.jpg%00.html` (o byte
  nulo) passa por quem confere o fim antes de decodificar; o tipo que vem no cabeçalho do pedido é escolha de quem
  manda, não do arquivo.
- **O ZIP extraído sem conferir o caminho:** uma entrada chamada `../../servidor/config.js` é gravada fora da pasta e
  troca um arquivo do servidor (zip slip). Vale para todo pacote: ZIP, TAR, a planilha importada que é um ZIP.
- **O XML com entidade externa:** o leitor de XML com as entidades ligadas resolve `<!ENTITY x SYSTEM
  "file:///...">` e devolve o arquivo do servidor na resposta, ou busca um endereço interno; e a entidade que se
  expande em cadeia trava o servidor. DOCX, XLSX e SVG são XML por dentro.
- **O SVG ou o HTML que roda script:** o arquivo enviado é servido no mesmo endereço do sistema com o tipo que o
  navegador executa, e o script roda com a sessão de quem abre ([xss-armazenado](xss-armazenado.md)).
- **O armazenamento público sem tipo nem tamanho:** a pasta (o bucket) pública aceita qualquer arquivo de quem tem
  permissão de gravar, e quem grava pode ser qualquer conta do cadastro aberto. A regra de quem grava está certa, mas
  o servidor não limita o tipo nem o tamanho: qualquer conta guarda ali o HTML que vira página no endereço do
  sistema, o executável que se espalha com o link "oficial" da empresa, ou gigabytes que a conta da hospedagem paga.
  Em pasta pública, o limite de tipo e de tamanho é do servidor (a configuração do bucket), não da tela.

Quem alcança o arquivo de quem é outra classe ([storage-sem-separacao](storage-sem-separacao.md)); o XML que faz o
servidor buscar um endereço interno também é [url-do-cliente](url-do-cliente.md).

### A regra de negócio que ela costuma quebrar

As regras de "o que entra no sistema": "o cliente só envia o comprovante em PDF", "o currículo enviado não muda nada
no sistema", "o que um cliente envia nunca roda na tela de outro", "a importação de planilha só cria os produtos da
própria loja". E, por baixo, a regra de que o servidor é só do sistema: o arquivo que grava fora da pasta ou faz o
servidor ler os próprios arquivos passa por cima de todas.

## Onde achar

### Como costuma aparecer

São exemplos do jeito de errar, não roteiro: o equivalente no projeto pode ter outro nome e outra forma.

- **API própria (Node, Next, Express):** o `multer` sem `fileFilter` nem `limits`; a conferência pelo nome
  (`file.originalname.includes('.pdf')`) ou pelo `file.mimetype`, que vem do pedido; o nome do cliente usado para
  gravar (`path.join('uploads', file.originalname)`); a pasta de envios servida como estática
  (`express.static('uploads')`), que entrega o HTML enviado como página; o ZIP aberto com
  `path.join(destino, entrada.path)` sem conferir onde caiu; o leitor de XML com as entidades ligadas
  (`parseXml(texto, { noent: true })`).
- **Python e PHP:** o `tarfile.extractall()` sem `filter='data'`; o leitor de XML do `lxml` com `resolve_entities`
  ou `load_dtd` ligados; no PHP, o `move_uploaded_file` com o nome que veio do cliente, a conferência por
  `$_FILES['arquivo']['type']` (que vem do pedido) e o `LIBXML_NOENT`.
- **Supabase / Firebase:** o bucket sem `allowed_mime_types` nem `file_size_limit`, que aceita qualquer tipo e
  tamanho (no bucket público, isso basta para ser achado quando qualquer conta grava nele); a regra do Storage do Firebase que só pede login (`allow write: if request.auth != null`), sem
  `request.resource.size` nem `request.resource.contentType.matches(...)`; a função do servidor que abre o arquivo
  enviado (a planilha, o ZIP) com os mesmos erros da API própria.

Como olhar: siga o arquivo do campo da tela até onde ele é gravado e até onde ele é servido ou aberto. Em cada
ponto, pergunte o que o servidor confere por conta própria (os primeiros bytes do conteúdo, a extensão final, o
tamanho), quem dá o nome e o caminho, e com que tipo e de que endereço ele volta.

Não é achado: o tipo conferido no servidor pelo conteúdo, com o nome gerado pelo servidor; o arquivo servido de um
endereço só de arquivos (outro domínio) ou com `Content-Disposition: attachment` e `X-Content-Type-Options: nosniff`;
o leitor de XML com as entidades desligadas, que é o padrão da maioria das bibliotecas novas (confira a versão no
lockfile).

## Como provar

A comprovação usa a conta de teste e o envio da própria tela. O controle é o arquivo que a tela aceita (um PDF
pequeno); a tentativa é o arquivo que a tela recusaria, sem nada que rode: um `.html` (ou um `.pdf.html`) com um
marcador inofensivo, sem script (`<b data-ronda="marcador-2">ronda</b>`), e o pedido do endereço em que ele ficou. No
tamanho, nunca um arquivo enorme: no máximo um pouco acima do limite que a tela declara. No XML, só a entidade
interna, que repete um texto (`<!DOCTYPE r [<!ENTITY ronda "marcador-3">]><r>&ronda;</r>`): se a resposta traz
`marcador-3` no lugar de `&ronda;`, o leitor processa entidades, e a entidade externa fica `confirmada pelo código`
com o trecho. Nunca a entidade que lê um arquivo do servidor, nunca a que se expande em cadeia, nunca o ZIP com
caminho para fora da pasta no sistema publicado (ele troca um arquivo de verdade): o zip slip se comprova só no
ambiente local, com uma entrada `../ronda-marcador.txt`, ou fica `confirmada pelo código`. No fim, a conta de teste
apaga o que enviou.

- **Prova:** `escrita` (regra 9 do juiz): a tentativa é o envio do arquivo que a tela recusa; o controle é a leitura
  depois, do endereço em que ele ficou, com o tipo da resposta. Escreve: sim, e desfaz.
- **Vazou quando:** o servidor aceitou o arquivo que a tela recusa e o devolve, no endereço do próprio sistema, com o
  tipo que o navegador executa (`text/html`, `image/svg+xml`) e sem `attachment`; ou a entidade interna voltou
  expandida; ou, no local, o marcador do ZIP apareceu fora da pasta de envios.

```sh
# o controle: a conta de teste envia o comprovante que a tela aceita
req --area <área> --como empresa-a POST '/api/pedidos/{{pedido_a}}/comprovante' --body '<multipart: arquivo=comprovante.pdf, PDF de 1 página>'
# a tentativa: o mesmo envio, com um HTML marcado e sem script
req --area <área> --como empresa-a POST '/api/pedidos/{{pedido_a}}/comprovante' --body '<multipart: arquivo=comprovante.pdf.html, <b data-ronda="marcador-2">ronda</b>>'
# a leitura: o endereço que a resposta deu, e o tipo com que ele volta
req --area <área> --como empresa-a GET '<o endereço do arquivo enviado>'
# o XML: só a entidade interna, na importação que a tela usa
req --area <área> --como empresa-a POST '/api/produtos/importar' --body '<?xml version="1.0"?><!DOCTYPE r [<!ENTITY ronda "marcador-3">]><r><produto>&ronda;</produto></r>'
# o desfazer: a conta de teste apaga o que enviou
req --area <área> --como empresa-a DELETE '<o endereço do arquivo enviado>'
```

Armadilhas: o arquivo aceito e guardado, mas servido de outro domínio só de arquivos ou como download, é `protegido`
para o script (sobra o tipo não conferido, que vale `baixo`). O HTML que volta como `text/plain` não roda. O "erro
ao processar" de um XML não prova nada sozinho: o que prova é a entidade expandida.

## Como consertar

**Quem chama.** Liste cada envio (as telas, a importação, o aplicativo de celular, a integração que manda arquivo) e
os tipos que as pessoas mandam hoje: o que já está guardado mostra as extensões e os tamanhos reais. Essa lista vira
a lista do que é aceito e os controles do reteste.

**O conserto mínimo.** O servidor confere de novo o tipo pelo conteúdo, a extensão final e o tamanho, dá o nome ao
arquivo e o serve como download ou de outro endereço. No pacote, confere que cada entrada cai dentro da pasta; no
XML, desliga as entidades. Numa API própria em TypeScript:

```ts
const ACEITOS = { pdf: { tipo: 'application/pdf', assinatura: Buffer.from('%PDF-') }, png: { tipo: 'image/png', assinatura: Buffer.from([0x89, 0x50, 0x4e, 0x47]) } } as const;
const envio = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });

app.post('/api/pedidos/:id/comprovante', exigeLogin, envio.single('arquivo'), async (req, res) => {
  const a = req.file;
  if (!a) return res.status(400).end();
  const extensao = a.originalname.toLowerCase().split('\0')[0]!.split('.').pop() as keyof typeof ACEITOS;
  const aceito = ACEITOS[extensao];
  if (!aceito || !a.buffer.subarray(0, aceito.assinatura.length).equals(aceito.assinatura)) return res.status(415).end();
  const nome = `${crypto.randomUUID()}.${extensao}`; // o nome é do servidor, nunca o do cliente
  await guardar(nome, a.buffer, aceito.tipo);
  res.status(201).json({ arquivo: nome });
});

// ao servir: o tipo que o servidor conferiu, como download, sem o navegador adivinhar outro
res.set({ 'Content-Type': aceito.tipo, 'Content-Disposition': 'attachment', 'X-Content-Type-Options': 'nosniff' });

// no ZIP: cada entrada precisa cair dentro da pasta
const destino = path.resolve(pasta, entrada.path);
if (!destino.startsWith(path.resolve(pasta) + path.sep)) throw new Error('entrada do pacote fora da pasta');

// no XML: sem entidades, sem DTD e sem rede
const doc = parseXml(texto, { noent: false, dtdload: false, nonet: true });
```

No Python, `tarfile.extractall(destino, filter='data')` e o `defusedxml` no lugar do leitor comum; no PHP, o nome
gerado com `bin2hex(random_bytes(16))`, o tipo pelo `finfo` e o XML sem `LIBXML_NOENT`. No Supabase, o bucket com a
lista e o limite (`update storage.buckets set allowed_mime_types = array['application/pdf'], file_size_limit =
5242880 where id = '<bucket>'`); no Firebase, a regra com `request.resource.size < 5 * 1024 * 1024 &&
request.resource.contentType.matches('application/pdf')` (e a conferência do conteúdo na função que abre o arquivo).

**Sem quebrar quem está no ar.**

- A lista dos aceitos nasce do que as pessoas já mandam, e o limite de tamanho fica acima do maior arquivo legítimo.
  O app de celular antigo que manda o tipo errado no cabeçalho continua passando, porque a conferência é pelo
  conteúdo.
- Os arquivos já guardados continuam com o nome antigo; só os novos ganham o nome do servidor.
- O `attachment` troca "abrir no navegador" por "baixar". Se a tela mostra a imagem ou o PDF dentro da página, deixe
  `inline` só para esses tipos conferidos (imagem comum e PDF), e `attachment` para o resto. Isso muda o que a
  pessoa vê: diga a ela antes.
- O desfazer é o commit a reverter (e, no bucket, o `update` com a configuração anterior).

## Como provar que fechou

- **A tentativa recusada:** o mesmo envio do `.pdf.html` marcado recebe 415 (ou 400) e nada é guardado; o XML com a
  entidade interna volta com `&ronda;` sem expandir, ou é recusado.
- **O controle ainda passa:** o comprovante em PDF da conta de teste é aceito e baixado de novo, com o tipo certo;
  cada tipo da lista dos aceitos ainda passa pela tela de sempre.
