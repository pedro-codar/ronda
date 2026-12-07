# O servidor executa o texto que o cliente mandou (eval, template, desserialização)

O texto do pedido vira código no próprio servidor: passado ao `eval`, usado como o modelo de um template, ou aberto
como objeto (YAML, objeto serializado), e o documento que trava o servidor; vale em calculadoras e regras
configuráveis, modelos de e-mail e de documento, importação de arquivo e todo campo que o servidor "interpreta".

## O que é

O servidor pega um texto que veio de fora (do pedido, do que um cliente salvou, de um arquivo enviado) e o trata
como código na própria linguagem: roda, monta como modelo ou abre como objeto. Funciona com o texto comum, por isso
parece certo; quem explora manda código, e ele roda com tudo o que o servidor pode: as chaves, o banco, os arquivos.
Ou manda um documento feito para travar, e o sistema sai do ar para todos.

Na [injecao](injecao.md), o texto vira pedaço de um comando para outro programa (o banco, o sistema operacional);
aqui, vira código no próprio servidor.

As variantes do mesmo erro:

- **O `eval` do texto:** a fórmula de preço, a regra de comissão ou o filtro configurável que o servidor roda com
  `eval`, `new Function`, `vm` (que não é uma caixa fechada) ou `setTimeout` com texto.
- **O template montado com o texto (injeção de template):** o motor de template (Pug, EJS, Handlebars, Nunjucks,
  Jinja, ERB) recebe o texto do cliente como o próprio modelo, e não como dado. No modelo de e-mail que a loja edita,
  na mensagem de boas-vindas com o nome colado no modelo, no PDF montado de um texto, `{{7*7}}` vira `49`, e daí
  para qualquer código.
- **A desserialização insegura:** o servidor abre o que o cliente mandou como objeto da linguagem, e o objeto traz
  código: o YAML com as tags da linguagem (`!!js/function`, `!!python/object`), o `pickle`, o `unserialize` do PHP,
  o objeto Java serializado, os pacotes que "serializam funções".
- **O documento que trava o servidor:** o YAML ou o XML com apelidos que se expandem em cadeia (bilhão de risadas), o
  JSON aninhado sem fim, a expressão regular montada com o texto do cliente que demora para sempre (ReDoS). Ninguém
  lê nada, mas o sistema sai do ar para todos.

### A regra de negócio que ela costuma quebrar

Todas ao mesmo tempo: quem executa código no servidor tem a chave de tudo, então "cada loja só vê o que é dela", "só
o gerente estorna" e "os segredos nunca saem do servidor" deixam de valer. E a disponibilidade: "a loja não sai do
ar porque um cliente mandou um arquivo".

## Onde achar

### Como costuma aparecer

São exemplos do jeito de errar, não roteiro: o equivalente no projeto pode ter outro nome e outra forma.

- **API própria (Node, Next, Express):** `eval(req.body.formula)`, `new Function('preco', regraDaLoja)`,
  `vm.runInNewContext(texto)`; o texto do cliente como modelo (`pug.render(\`p Olá ${nome}\`)`,
  `ejs.render(modeloDoCliente, dados)`, `nunjucks.renderString(texto)`); o `js-yaml` antigo (3.x) com `load`, que
  aceita `!!js/function`; os pacotes que desserializam funções; o `new RegExp(req.query.busca)`.
- **Python:** `eval`, `exec`, `Template(texto).render()` ou `render_template_string(f"Olá {nome}")` com o texto no
  modelo; `yaml.load(f)` sem o carregador seguro; `pickle.loads` de qualquer coisa que veio de fora (o cookie, o
  arquivo enviado, a fila).
- **PHP, Java, Ruby:** `unserialize($_COOKIE[...])`, `ObjectInputStream.readObject` com dado de fora,
  `Marshal.load`, `ERB.new(texto).result`, `eval` com texto do pedido.
- **Supabase / Firebase:** a Edge Function ou a Cloud Function que roda com `new Function` ou `eval` a regra que a
  própria loja salvou, ou que monta o e-mail com um motor de template usando o texto salvo como modelo.

Como olhar: procure as chamadas que executam ou interpretam (`eval`, `Function`, `vm`, `render` e `compile` de
template, `load` de YAML, `unserialize`, `pickle`, `new RegExp`) e siga de onde vem o texto. Se vier do pedido, do
banco (o que um cliente salvou) ou de um arquivo enviado, é candidato.

Não é achado: o template fixo no código com o texto do cliente como dado (`res.render('pedido', { nome })`, o
`{{ nome }}` escapado); o `JSON.parse` (não executa nada); o `js-yaml` 4 com `load` e o `yaml.safe_load`, que só
montam dados; o motor sem lógica (Mustache), em que `{{7*7}}` não calcula; o `eval` de um texto que vem só do próprio
código.

## Como provar

A comprovação usa só uma conta inofensiva, cujo resultado se vê, e só no que a conta de teste cria. O controle é o
texto comum (a prévia do modelo de mensagem com "Olá, cliente 77" volta igual); a tentativa é o mesmo pedido com uma
conta na sintaxe do motor que o código usa (`{{7*7}}`, `${7*7}`, `#{7*7}`, `<%= 7*7 %>`), ou `7*7` no campo de
fórmula. Se a resposta traz `49` no lugar da expressão, o texto foi executado. Nunca comando do sistema, nunca leitura
de arquivo, nunca `require` ou `import`, nada que demore. A desserialização e o documento que trava não se comprovam
ao vivo: o objeto que roda código já é o ataque, e o documento que trava derruba o sistema de verdade. Ficam
`confirmada pelo código`, com o trecho (a chamada e a versão da biblioteca no lockfile). No fim, a conta de teste
volta o modelo dela ao "antes".

- **Prova:** `diferencial` (regra 6 do juiz): o mesmo pedido com o texto comum (o controle) e com a expressão (a
  tentativa). Escreve: só no modelo da própria conta de teste, e desfaz.
- **Vazou quando:** a resposta à tentativa traz o resultado calculado (`49`) onde o texto tinha a expressão, e o
  controle volta o texto igual ao enviado.

```sh
# o controle: a prévia do modelo de mensagem da conta de teste, com um texto comum
req --area <área> --como empresa-a POST '/api/modelos/previa' --body '{"modelo":"Olá, cliente 77"}'
# a tentativa: a mesma prévia, com uma conta inofensiva na sintaxe do motor
req --area <área> --como empresa-a POST '/api/modelos/previa' --body '{"modelo":"Olá, cliente {{7*7}}"}'
# no campo de fórmula: o número e a expressão
req --area <área> --como empresa-a POST '/api/comissoes/simular' --body '{"formula":"10"}'
req --area <área> --como empresa-a POST '/api/comissoes/simular' --body '{"formula":"7*7"}'
```

Armadilhas: a calculadora feita para calcular (o campo de fórmula da loja, de propósito) devolver `49` não é achado
sozinho: o achado é ela aceitar o que não é conta (um nome de variável do servidor, um texto). Teste com
`(7*7).toString()` ou o equivalente que só uma linguagem inteira entende, não um avaliador de contas. O motor que
escapa o texto (devolve `{{7*7}}` literal) é `protegido`; o que devolve vazio também.

## Como consertar

**Quem chama.** Liste as telas que mandam o texto interpretado (o editor de modelo, a fórmula, a importação) e os
textos que já estão gravados (os modelos e as regras que as lojas salvaram): eles mostram o que as pessoas usam de
verdade e viram os controles do reteste.

**O conserto mínimo.** O texto do cliente nunca vira código: o modelo vai para um motor sem lógica (ou para um modelo
fixo com o texto como dado), a fórmula para um avaliador que só conhece números e operações, e o arquivo para o
carregador seguro, com limite de tamanho. Numa API própria em TypeScript:

```ts
import Mustache from 'mustache';
import { load, JSON_SCHEMA } from 'js-yaml'; // versão 4

// antes: pug.render(req.body.modelo, dados), em que o texto da loja era o próprio template, com lógica
const html = Mustache.render(req.body.modelo, { nome: cliente.nome, pedido: pedido.numero }); // {{7*7}} não calcula

// antes: eval(req.body.formula)
const formula = String(req.body.formula ?? '');
if (formula.length > 200 || !/^[\d\s.+\-*/()]+$/.test(formula)) return res.status(400).json({ erro: 'fórmula inválida' });
const valor = avaliarConta(formula); // um avaliador de contas pequeno (números, + - * / e parênteses), nunca eval

// o arquivo: só dados, com teto de tamanho
if (texto.length > 1_000_000) return res.status(413).end();
const dados = load(texto, { schema: JSON_SCHEMA });
```

No Python, `yaml.safe_load`, o template fixo com `render_template('pedido.html', nome=nome)` (e, se o modelo precisa
vir da loja, o `SandboxedEnvironment` do Jinja como último recurso), e nunca `pickle` com dado de fora. No PHP,
`json_decode` no lugar de `unserialize`. A expressão regular com texto do cliente leva o texto escapado, ou é trocada
por uma busca simples. Atualize a biblioteca do motor e do YAML: as versões antigas são
[componente-vulneravel](componente-vulneravel.md).

**Sem quebrar quem está no ar.**

- Os modelos já salvos com a sintaxe do motor antigo (`#{nome}`, `<%= nome %>`) passam para `{{nome}}` numa migração
  dos dados, e por um tempo o servidor aceita as duas formas só para os nomes da lista (nome, pedido, data).
- A fórmula legítima que a tela permite (números e as quatro operações) continua funcionando.
- O YAML legítimo não usa as tags da linguagem; se algum usar, a importação diz qual linha recusou, em vez de falhar
  calada.
- O desfazer é o commit a reverter (e a migração inversa dos modelos, se houve).

## Como provar que fechou

- **A tentativa recusada:** a prévia com `{{7*7}}` volta com a expressão literal ou vazia, nunca `49`; a fórmula com
  texto que não é conta recebe 400.
- **O controle ainda passa:** a prévia com "Olá, cliente 77" e os modelos já salvos (com os nomes da lista) saem
  iguais; a fórmula de números continua calculando.
