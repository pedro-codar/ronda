# O que um usuário grava vira código na tela de outra pessoa (XSS armazenado)

Um campo que alguém preenche (nome, observação, comentário, descrição, nome de arquivo) é mostrado a outra pessoa
como HTML, e não como texto; vale em toda tela que exibe o que outro usuário escreveu, em dobro quando quem
escreve é de fora e quem lê é a equipe.

## O que é

O sistema guarda o que a pessoa escreveu e, depois, mostra na tela de outra pessoa. Se a tela trata esse texto
como pedaço da página (HTML), e não como texto, o que estava escrito passa a agir no navegador de quem lê: com
a sessão dela, o acesso dela e o rosto do sistema. Parece funcionar porque ninguém escreve HTML num campo de
observação, e a formatação do editor de texto rico "precisa" de HTML. Quem explora grava uma vez e espera: cada
pessoa da equipe que abrir a ficha executa o código dele, que pode ler o que a tela dela vê, agir em nome dela
ou desenhar um formulário falso de login.

As variantes: a tela que desliga a proteção do próprio framework para mostrar HTML (o campo de texto rico, a
descrição do produto, a mensagem do chat); o markdown transformado em HTML sem limpeza; o arquivo enviado (SVG,
HTML) servido do mesmo domínio do sistema, que roda quando alguém o abre; o e-mail ou o PDF gerado com o HTML
do usuário dentro; e o nome de arquivo ou o título que entra num atributo ou num `title` sem escapar. O
endereço gravado que vira link (`javascript:...`) é a mesma família e está em
[url-do-cliente](url-do-cliente.md). O campo que o próprio usuário escreve sobre si (o nome, a foto) e que o
sistema usa para decidir é [metadados-do-usuario](metadados-do-usuario.md); aqui o problema é como ele é
mostrado.

### A regra de negócio que ela costuma quebrar

"O que um usuário escreve nunca age em nome de quem lê." No mapa do negócio, ela aparece em todo lugar em que
um ator escreve e outro lê: o paciente preenche a observação e a recepção abre a ficha; o cliente avalia o
produto e o dono da loja modera; o aluno manda a redação e o professor corrige; o funcionário escreve a nota e o
dono lê. Quanto mais poder tem quem lê (o dono, o administrador), mais grave.

## Onde achar

### Como costuma aparecer

São exemplos do jeito de errar, não roteiro: o equivalente no projeto pode ter outro nome e outra forma.

- **Supabase / Postgres:** o banco guarda o texto como veio, e a API devolve como está: o erro está na tela.
  O paciente grava `observacao` pelo portal (a policy deixa, e está certo), e a tela da equipe faz
  `dangerouslySetInnerHTML={{ __html: paciente.observacao }}`. E o bucket do Storage que aceita qualquer tipo
  de arquivo, cujo SVG é aberto pela equipe direto do endereço público.
- **Firebase:** o campo do documento que as regras deixam o cliente gravar, mostrado no painel da equipe com
  `innerHTML`, `v-html` ou `{@html}`; o arquivo do Cloud Storage servido pelo Hosting no mesmo domínio do app.
- **API própria (Node, Next, Express):** `dangerouslySetInnerHTML`, `v-html`, `{@html}`, o
  `bypassSecurityTrustHtml` do Angular, `element.innerHTML = ...`, o `marked(texto)` sem limpeza (ou o
  `rehype-raw`), o modelo de servidor com a saída sem escape (`<%- %>` do EJS, `{{{ }}}` do Handlebars), e o
  e-mail de aviso montado com `${comentario}` dentro do HTML.
- **Python (Django) e PHP (Laravel):** `{{ observacao|safe }}`, `mark_safe(...)`, `{% autoescape off %}` e o
  `format_html` com o texto já pronto; no Laravel, `{!! $observacao !!}` no Blade; no Rails, `raw` e
  `html_safe`. O relatório em PDF gerado por um navegador sem tela, a partir do HTML com o texto do usuário,
  ainda pode buscar endereços internos, o que soma com [url-do-cliente](url-do-cliente.md).

Como olhar: procure os pontos em que a tela desliga a proteção do framework (a lista acima) e, para cada um,
de onde vem o texto e quem pode gravá-lo. O achado é o campo gravado por uma conta e mostrado a outra; o pior,
o papel de fora (o paciente, o cliente final, quem não tem conta) escrevendo e a equipe lendo.

Não é achado: o texto mostrado pelo caminho normal do framework (`{texto}` no React, `{{ texto }}` no Vue, no
Django e no Blade), que escapa sozinho; o HTML que só a própria pessoa grava e só ela vê (vale pouco); e o HTML
passado por uma biblioteca de limpeza (DOMPurify, `sanitize-html`, `nh3`, HTML Purifier) com a lista do que é
permitido, sem `style` e sem atributos `on...`.

## Como provar

A comprovação usa duas contas de teste e um marcador que só prova que o HTML foi interpretado, sem executar
script. A conta que escreve (de preferência o papel de fora, como o `paciente-a`; senão, um papel restrito da
equipe) grava no campo um elemento marcado; a conta que lê (a dona da empresa A) abre a tela de sempre no
navegador. Se o marcador aparece como elemento na página, e não como texto, o campo é interpretado como HTML.
Nunca script que leia sessão, cookie ou dado; nunca em tela que gente de verdade abre; e o campo volta ao
"antes" no fim.

- **Prova:** `escrita` (regra 9 do juiz): a tentativa é a conta que escreve gravando o marcador; o controle é a
  leitura depois, pela dona, na tela, com o `observado` dizendo o que a página mostrou. Escreve: sim, e
  desfaz.
- **Vazou quando:** na tela da dona, o marcador existe como elemento (a página tem
  `[data-ronda="marcador-1"]`, ou o navegador pediu o endereço inexistente do `<img>`), e não aparece como o
  texto `<b data-ronda=...>` escrito por extenso.

```sh
# o "antes": a dona lê o campo de teste
req --area <área> --como empresa-a GET '/rest/v1/pacientes?id=eq.{{paciente_a}}&select=observacao'
# a tentativa: o papel de fora grava o marcador no campo que pode gravar
req --area <área> --como paciente-a PATCH '/rest/v1/pacientes?id=eq.{{paciente_a}}' --body '{"observacao":"<b data-ronda=\"marcador-1\">ronda</b><img src=\"/ronda-marcador-1.png\">"}'
# o controle: a dona abre a ficha no navegador e procura o marcador na página
req --area <área> --como empresa-a --via navegador GET '/pacientes/{{paciente_a}}' --rotulo "existe [data-ronda=marcador-1]?"
# o desfazer: o campo volta ao "antes"
req --area <área> --como paciente-a PATCH '/rest/v1/pacientes?id=eq.{{paciente_a}}' --body '{"observacao":"<o antes>"}'
```

`--via navegador` é a tela aberta no navegador com a sessão da dona (o navegador embutido serve), conferindo a
página (`document.querySelector('[data-ronda="marcador-1"]')`) e os pedidos que ela fez (o
`/ronda-marcador-1.png`, que só existe neste teste e volta 404 do próprio sistema). Numa API própria, a
gravação é a rota da tela (`PATCH '/api/pacientes/{{paciente_a}}'`); no arquivo enviado, a conta que escreve
envia um SVG com o mesmo elemento marcado, sem script, e a dona abre o endereço do arquivo.

Armadilhas: a API devolver o marcador igual não prova nada (a regra 3 do juiz: o valor mandado que volta); a
prova é a página da outra pessoa. A tela que mostra o campo só depois de um clique (o balão, a aba "detalhes")
precisa do clique. A política de segurança de conteúdo (CSP) que bloqueia script reduz a gravidade, mas não
fecha: o HTML ainda desenha o formulário falso e o link. Se o marcador entrou mas a tela escapa, é `protegido`
nessa tela; confira as outras que mostram o mesmo campo (a lista, o relatório, o e-mail).

## Como consertar

**Quem chama.** Liste cada tela, e-mail, PDF e exportação que mostra o campo (o mesmo dado costuma aparecer em
três ou quatro lugares), e quem grava nele. Se alguma tela precisa mesmo de formatação (o editor de texto rico),
anote quais marcas ela usa: negrito, lista, link.

**O conserto mínimo.** Mostre o texto como texto, deixando o framework escapar; onde for preciso HTML, limpe com
uma biblioteca antes de mostrar. No React:

```tsx
import DOMPurify from 'dompurify';

// texto puro: o React escapa sozinho
<p>{paciente.observacao}</p>

// texto rico: só as marcas da lista, sem atributos de evento nem style
<div
  dangerouslySetInnerHTML={{
    __html: DOMPurify.sanitize(paciente.observacao, {
      ALLOWED_TAGS: ['b', 'i', 'em', 'strong', 'p', 'br', 'ul', 'ol', 'li', 'a'],
      ALLOWED_ATTR: ['href'],
    }),
  }}
/>
```

No Vue e no Svelte, `{{ texto }}` e `{texto}` em vez de `v-html` e `{@html}`, ou o mesmo DOMPurify antes. No
Django, tire o `|safe` e o `mark_safe`, ou passe por `nh3.clean(...)`; no Laravel, `{{ $observacao }}` no
lugar de `{!! !!}`, ou o HTML Purifier. Limpar ao gravar ajuda, mas não basta: o que já está gravado continua lá,
então limpe na hora de mostrar. Somam:

- **CSP** no cabeçalho da página, que barra o script que escapar (`default-src 'self'; script-src 'self';
  object-src 'none'; base-uri 'none'`);
- **o arquivo enviado** servido como download (`Content-Disposition: attachment`) ou de outro domínio, e o
  bucket com a lista dos tipos aceitos. No Supabase:

```sql
update storage.buckets set allowed_mime_types = array['image/png', 'image/jpeg', 'application/pdf']
 where id = 'anexos';
```

**Sem quebrar quem está no ar.**

- A tela que hoje mostra formatação vai mostrar as marcas por extenso se virar texto puro: onde houver editor de
  texto rico, use a limpeza com a lista de marcas, não o texto puro.
- A CSP entra primeiro em modo de relatório (`Content-Security-Policy-Report-Only`), por alguns dias, para achar
  o script de terceiros (o chat de atendimento, a análise de acesso) que precisa entrar na lista; só depois vale.
- A lista de tipos do bucket não mexe nos arquivos já enviados; o SVG antigo continua lá até ser trocado. O
  desfazer é o commit a reverter e a lista anterior do bucket.

## Como provar que fechou

- **A tentativa recusada:** o mesmo marcador gravado pela mesma conta aparece na tela da dona como texto (ou é
  limpo), a página não tem `[data-ronda="marcador-1"]` e o navegador não pede o `/ronda-marcador-1.png`; o SVG
  é recusado no envio ou baixado como arquivo.
- **O controle ainda passa:** o texto comum da observação aparece igual na ficha, na lista e no relatório; o
  negrito e a lista do editor de texto rico continuam aparecendo formatados; o envio de imagem e de PDF
  continua funcionando.
