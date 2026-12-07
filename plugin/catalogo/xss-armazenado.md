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

A comprovação é do lado do servidor, com duas contas de teste do Ronda e um marcador que não roda nada. A conta que
escreve (de preferência o papel de fora, como o `paciente-a`; senão, um papel restrito da equipe) grava no campo um
elemento marcado, sem script; a conta que lê (a vítima, outra conta de teste, como a dona da empresa A de teste) pede
o campo pela mesma via que a tela usa. Comprova o par: o marcador volta do servidor inteiro, sem escapar nem limpar,
**e** o código da tela que mostra esse campo o põe como HTML (o trecho vai no `observado` do controle). Abrir a tela
no navegador com a sessão da conta de teste que lê é a prova mais forte, quando dá; nunca na tela que gente de
verdade abre (o painel da equipe, a lista do administrador): ali basta o lado do servidor e o trecho da tela. Nunca
script que leia sessão, cookie ou dado; e o campo volta ao "antes" no fim.

- **Prova:** `escrita` (regras 3 e 9 do juiz): a tentativa é a conta que escreve gravando o marcador; o controle é a
  leitura depois, pela conta de teste que lê, pela via da tela, com o trecho da tela no `observado`. Escreve: sim, e
  desfaz.
- **Vazou quando:** a leitura devolve o marcador inteiro (`<b data-ronda="marcador-1">`, sem virar `&lt;b`) **e** o
  trecho da tela põe o campo como HTML (`innerHTML`, `dangerouslySetInnerHTML`, `v-html`, `[innerHTML]`, `|safe`,
  `bypassSecurityTrust...`); ou, no navegador da conta de teste, a página tem o elemento `[data-ronda="marcador-1"]`.

```sh
# o "antes": a conta de teste que lê pede o campo pela via da tela
req --area <área> --como empresa-a GET '/rest/v1/pacientes?id=eq.{{paciente_a}}&select=observacao'
# a tentativa: o papel de fora grava o marcador no campo que pode gravar
req --area <área> --como paciente-a PATCH '/rest/v1/pacientes?id=eq.{{paciente_a}}' --body '{"observacao":"<b data-ronda=\"marcador-1\">ronda</b>"}'
# o controle: a mesma leitura pela conta que lê; o marcador volta inteiro? (e o trecho da tela vai no observado)
req --area <área> --como empresa-a GET '/rest/v1/pacientes?id=eq.{{paciente_a}}&select=observacao'
# a prova mais forte, quando dá: a tela aberta no navegador com a sessão da conta de teste que lê
req --area <área> --como empresa-a --via navegador GET '/pacientes/{{paciente_a}}' --rotulo "existe [data-ronda=marcador-1]?"
# o desfazer: o campo volta ao "antes"
req --area <área> --como paciente-a PATCH '/rest/v1/pacientes?id=eq.{{paciente_a}}' --body '{"observacao":"<o antes>"}'
```

`--via navegador` é a tela aberta no navegador com a sessão da conta de teste que lê (o navegador embutido serve),
conferindo a página (`document.querySelector('[data-ronda="marcador-1"]')`). Numa API própria, a gravação e a leitura
são as rotas da tela (`PATCH` e `GET '/api/pacientes/{{paciente_a}}'`); no arquivo enviado, a conta que escreve envia
um SVG com o mesmo elemento marcado, sem script ([envio-de-arquivo](envio-de-arquivo.md)), e a leitura é o endereço
do arquivo, com o tipo da resposta.

Armadilhas: o marcador que volta igual, sozinho, não prova nada (a regra 3 do juiz): falta o trecho da tela. A tela
que escapa o campo (`{campo}` no React, `{{ campo }}` no Vue e no Angular, o `textContent`) é `protegido` nessa tela;
confira as outras que mostram o mesmo campo (a lista, o relatório, o e-mail, o PDF). O servidor que limpa o HTML
(devolve `ronda` sem a tag) também é `protegido`. A política de segurança de conteúdo (CSP) que bloqueia script
reduz a gravidade, mas não fecha: o HTML ainda desenha o formulário falso e o link.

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

- **A tentativa recusada:** o mesmo marcador gravado pela mesma conta volta limpo do servidor, ou a tela passou a
  mostrá-lo como texto (o trecho novo da tela, sem `innerHTML` e afins, no `observado`); no navegador da conta de
  teste que lê, a página não tem `[data-ronda="marcador-1"]`; o SVG é recusado no envio ou baixado como arquivo.
- **O controle ainda passa:** o texto comum da observação aparece igual na ficha, na lista e no relatório; o
  negrito e a lista do editor de texto rico continuam aparecendo formatados; o envio de imagem e de PDF
  continua funcionando.
