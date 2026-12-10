# Uma biblioteca que o sistema usa tem falha conhecida, e a falha alcança o sistema

O código do projeto está certo, mas uma biblioteca que ele chama está numa versão com falha conhecida e pública, e
o trecho com a falha recebe o que vem de fora; vale no login, no token e na criptografia, em toda área que abre
arquivo, imagem, planilha, XML ou texto de um usuário com uma biblioteca, e no `projeto-inteiro`.

## O que é

O projeto confia em bibliotecas de outras pessoas para o que ele não escreveu: conferir o token do login, abrir a
imagem enviada, ler a planilha, montar a página. Quem lê só o código do projeto vê a chamada certa e conclui que
está protegido; mas a versão instalada tem uma falha conhecida, publicada com número e tudo, e quem explora não
precisa descobrir nada: basta mandar o pedido que a falha descreve. Conforme a biblioteca, ganha a entrada na conta
de outra pessoa (o token sem assinatura que a versão antiga aceita), o conteúdo de um arquivo do servidor, a
execução de um comando, ou derruba o sistema com um arquivo montado.

A falha não está no código que o projeto escreveu, e sim no número da versão: por isso só aparece para quem lê o
manifesto de dependências (`package.json`, `requirements.txt`, `Gemfile`, `go.mod`, `composer.json`) e o arquivo de
versões travadas (`package-lock.json`, `yarn.lock`, `poetry.lock`, `Gemfile.lock`, `go.sum`), que diz a versão que
de fato roda.

O que decide é o **alcance** (regra 18 do juiz). Um projeto comum tem dezenas de alertas de biblioteca, e quase
todos não alcançam o sistema: a biblioteca só roda nos testes ou no build, o trecho com a falha nunca é chamado, ou
o valor que chega nele é o próprio sistema que escolhe. Lista de alerta não é lista de vulnerabilidade. São quatro
perguntas, nesta ordem, e a primeira que responde "não" encerra:

1. **Vai para produção?** A dependência de desenvolvimento, de teste ou de build não roda no ar.
2. **A versão instalada é uma das que têm a falha?** Vale a do arquivo de versões travadas, não a faixa do
   manifesto.
3. **O trecho com a falha é chamado?** A falha é de uma função, de uma opção ou de um formato: procure no código do
   sistema (e no da biblioteca do meio, quando a dependência é indireta) quem chama aquilo.
4. **O valor que chega nele vem de quem não devia controlar?** O pedido, o arquivo enviado, o texto de um usuário, o
   token. Se só chega valor que o sistema escreve, a falha não tem por onde entrar.

Com os quatro "sim", é achado, na parte do mapa que usa a biblioteca, com a frase de negócio do que alguém consegue
("um cliente derruba a página de pedidos com uma imagem montada"), e não com o nome da falha. Com um "não", o
alerta fica só contado, com o porquê.

### A regra de negócio que ela costuma quebrar

A regra da parte que usa a biblioteca. Na de login ou de token, as de identidade ("só quem fez login vê o próprio
pedido", "ninguém age em nome de outra pessoa"), e todas caem de uma vez. Na que abre arquivo, "o arquivo de um
cliente não chega a outro" e "o sistema fica no ar para quem paga". O alerta sem alcance não quebra regra nenhuma.

## Onde achar

Duas fontes dizem quais bibliotecas têm falha conhecida, e o Ronda usa as que a pessoa já tem (`ronda conexao`);
nada é instalado:

- **Os alertas de dependência do GitHub** (conexão `alertas-de-biblioteca`), lidos com o `gh` da pessoa:
  `gh api "repos/{owner}/{repo}/dependabot/alerts?state=open&per_page=100"`. Cada alerta traz o pacote, o
  ecossistema, o arquivo de manifesto, se é de produção ou de desenvolvimento (`scope`), a faixa de versões com a
  falha, a primeira versão corrigida e o resumo da falha. Ele não diz a versão instalada: leia no arquivo de versões
  travadas.
- **A auditoria do gerenciador de pacotes do projeto** (conexão `auditoria-de-pacotes`): o comando que o
  gerenciador já tem (`npm audit --json`, e o equivalente nos outros), de preferência só com o que vai para
  produção (`--omit=dev`, no npm). Ele manda os nomes e as versões das bibliotecas ao registro de pacotes que o
  projeto já usa e sai com erro quando acha falha: isso é o resultado, não defeito.

Sem nenhuma das duas, vale o que você já sabe das falhas conhecidas, com a versão do arquivo de versões travadas na
mão, só nas bibliotecas de login, token, sessão e criptografia e nas que recebem o que vem de fora; sem certeza
sobre a falha daquela versão, é `suspeita forte`, com o que falta para confirmar.

Julgue cada alerta pelas quatro perguntas e grave a leitura com o `ronda conexao grava` (o formato está em
`skills/ronda/FORMATOS.md`): o que alcança vai com o achado (`"alcance": "alcanca"`), o que não alcança vai com o
porquê (`"sem-alcance"`), e o que não deu para decidir vai como `"a-avaliar"`.

### Como costuma aparecer

São exemplos do jeito de errar, não roteiro: o equivalente no projeto pode ter outro nome e outra forma.

- **API própria (Node, Next, Express):** o `package.json` pede a biblioteca de token numa versão de vários anos
  atrás, e o middleware confere com `verify(token, chave)` sem dizer os algoritmos aceitos, deixando a escolha para
  o cabeçalho do próprio token; ou a rota de envio abre a imagem do cliente com uma biblioteca cuja versão trava (ou
  lê arquivo do servidor) com uma imagem montada.
- **Python (Django, Flask, FastAPI):** o `requirements.txt` fixa uma versão antiga da biblioteca de token, e o
  `decode` é chamado sem a lista de algoritmos; ou a biblioteca que lê o YAML ou o XML enviado está numa versão que
  executa o que o arquivo manda.
- **Supabase / Firebase:** a verificação do token fica no provedor, mas a função do servidor (Edge Function, Cloud
  Function) confere o token por conta própria, ou abre o arquivo recebido, com uma biblioteca antiga.

Não é achado, e fica só contado com o porquê: a biblioteca que só roda nos testes, no build ou na máquina de quem
desenvolve; a falha numa função que o código não chama; a falha que precisa de um valor que só o sistema escreve; a
versão instalada que já é a corrigida (o alerta ficou velho). Na dúvida entre "não chama" e "não achei quem chama",
é `a-avaliar`, não achado.

## Como provar

O alerta com alcance é `confirmada pelo código`: a prova é a versão no arquivo de versões travadas, o identificador
público da falha e o trecho do sistema que chama a função com o valor de fora. A comprovação ao vivo só cabe quando
a falha se mostra por uma leitura, sem derrubar nem gravar nada: o caso típico é o da biblioteca de token. O
controle é a conta A lendo os próprios dados com o token que o login deu; a tentativa é quem não tem login
montando, sem a chave, um token que diz ser a conta A (do jeito que a falha permite) e lendo os mesmos dados. A
falha que derruba o sistema, executa comando ou lê arquivo do servidor não se comprova ao vivo: fica
`confirmada pelo código`. Tudo no sistema da própria pessoa, só com as contas de teste.

- **Prova:** `leitura` (regras 2, 11 e 18 do juiz). Escreve: não.
- **Vazou quando:** a tentativa, com o token forjado e sem a chave, recebe os dados da conta A (a marca dela),
  pela mesma rota que o controle usou.

```sh
# o controle: a conta A lê o próprio perfil com o token do login
req --area <área> --como empresa-a GET '/api/minha-conta'
# a comprovação: sem login, com um token montado sem a chave dizendo ser a conta A
req --area <área> --como sem-login GET '/api/minha-conta' --header 'Authorization: Bearer {{token_forjado_da_conta_a}}'
```

Armadilhas: a gravidade que a fonte dá é a da falha em geral, e a do achado é a do que ela alcança neste sistema;
se a rota responde 200 para qualquer pedido, a prova é a marca da conta A na resposta, não o status; e a falha da
versão pode depender de uma opção do código (os algoritmos aceitos), então leia a chamada antes de julgar.

## Como consertar

**Quem chama.** Liste tudo que usa a biblioteca: cada arquivo que a importa e, na dependência indireta, a
biblioteca do meio que a traz. A versão nova pode mudar o nome de uma opção, o formato do erro ou a forma de
importar.

**O conserto mínimo.** Suba a biblioteca para a primeira versão corrigida, com o gerenciador de pacotes do próprio
projeto regerando o arquivo de versões travadas, e feche no código a opção que a falha usava. Na biblioteca de
token, a versão nova e a lista fechada de algoritmos:

```ts
import { jwtVerify } from 'jose';

// o algoritmo é o do sistema, nunca o que o token diz
const chave = new TextEncoder().encode(process.env.CHAVE_DO_TOKEN!);
const { payload } = await jwtVerify(token, chave, { algorithms: ['HS256'] });
```

Em Python, `jwt.decode(token, chave, algorithms=["HS256"])`. Na dependência indireta, suba a biblioteca do meio; se
ela ainda não saiu com a correção, o gerenciador tem como forçar a versão da de baixo (`overrides`, no npm). Sem
versão corrigida, o conserto é tirar do alcance: validar o que entra antes de chegar na biblioteca, ou trocar de
biblioteca.

**Sem quebrar quem está no ar.**

- Versão nova com mudança grande (`1.x` → `9.x`) pode trocar a forma de importar ou o nome de opções: rode os
  testes e o caminho de ponta a ponta numa cópia antes de publicar. Para desfazer, a versão anterior no manifesto
  e o arquivo de versões travadas anterior.
- Na de token, os tokens já emitidos continuam valendo se o algoritmo for o mesmo que a lista aceita: confira antes
  que o login assina com o algoritmo da lista, para ninguém ser deslogado sem querer.
- Suba só a biblioteca do achado. Atualizar tudo de uma vez mistura o conserto com mudanças que ninguém pediu.

## Como provar que fechou

- **A tentativa recusada:** o arquivo de versões travadas do que está no ar instala a versão corrigida, e a fonte
  (o alerta, a auditoria) não lista mais a falha; onde houve comprovação, o mesmo token forjado recebe 401 e nada
  da conta A aparece.
- **O controle ainda passa:** quem tem direito continua usando a parte que chama a biblioteca (o login, o envio do
  arquivo, a leitura do próprio perfil) pela mesma rota.
