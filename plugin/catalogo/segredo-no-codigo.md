# Um segredo ou uma senha padrão está escrita no código do servidor ou ficou no histórico do repositório

A chave que assina o login, a chave de um serviço pago ou a senha de uma conta com poder está escrita no código do
servidor, nos dados iniciais que vão ao ar ou num commit antigo, e não numa variável de ambiente; vale no login (a
chave do token), na configuração, na seed, no histórico do git e em todo repositório que mais gente lê.

## O que é

O segredo fica no servidor, mas escrito no código ou nos dados iniciais. Parece seguro porque "o código está no
servidor", mas o código não é segredo: quem lê o repositório (o colega, o ex-funcionário, o fornecedor, quem achar o
repositório público, a ferramenta por onde o código passou, o backup) tem a chave, e ela continua valendo depois que
a pessoa sai. Com a chave do login, fabrica a entrada de qualquer usuário; com a senha padrão, entra como o
administrador.

O segredo que vai para a tela é [segredo-no-navegador](segredo-no-navegador.md); este não sai do servidor, e mesmo
assim está ao alcance de quem lê o código.

As variantes:

- **A chave que assina o login:** `jwt.sign(dados, 'minha-chave')`, a chave privada no repositório, o segredo da
  sessão (`secret: 'troque-isto'`). Quem a tem fabrica o token de qualquer usuário, inclusive do administrador, sem
  senha nenhuma.
- **O valor de reserva:** `process.env.SEGREDO || 'padrao'`. Se a variável faltar no ar, vale o padrão que todo
  mundo lê.
- **A chave de serviço pago:** a do meio de pagamento (faz estorno), a do e-mail, a da IA, escrita no código do
  servidor.
- **A senha padrão de conta com poder:** a seed, a migration ou o arquivo de dados iniciais que cria o administrador
  com uma senha escrita (ou com o hash de uma senha fraca conhecida), e que roda no ar; o usuário padrão do banco ou
  do painel que ninguém trocou.
- **O segredo que saiu do código, mas ficou no histórico do git**, ou o `.env` que foi para o repositório. Tirar
  do código não tira do histórico: quem clona o repositório recebe todos os commits, e a chave continua valendo até
  ser trocada no provedor.

**O valor nunca é guardado nem repetido** (regra 19 do juiz). Do segredo achado, o Ronda guarda o que ele é, o
arquivo, o commit, se ainda vale segundo a fonte e onde ele dá acesso. O valor não vai para a conversa, para o
achado, para a evidência nem para o arquivo da leitura; e o Claude nunca usa o segredo para ver se ainda funciona.

### A regra de negócio que ela costuma quebrar

"Só o sistema emite o login de alguém", "a conta do administrador é só do dono", "só o sistema fala com o meio de
pagamento em nome da loja". E, com a chave do login ou a do banco na mão, todas as regras de "quem vê o quê".

## Onde achar

### Como costuma aparecer

São exemplos do jeito de errar, não roteiro: o equivalente no projeto pode ter outro nome e outra forma.

- **API própria (Node, Next, Express):** `jwt.sign(payload, 'segredo')` e `jwt.verify(token, 'segredo')`; a chave
  privada lida de um arquivo que está no repositório; `session({ secret: '...' })` com texto fixo;
  `process.env.JWT_SECRET ?? 'padrao'`; o cliente do meio de pagamento criado com a chave secreta escrita; o `.env`
  no git (`git ls-files` mostra).
- **Dados iniciais:** a seed ou a migration que cria `admin@<loja>` com a senha escrita; o arquivo de usuários
  iniciais carregado na subida; o `docker-compose.yml` de produção com a senha do banco; o usuário padrão do painel
  de administração do framework.
- **Python (Django, Flask):** `SECRET_KEY = '...'` no `settings.py` de produção; `app.secret_key = 'dev'`; o
  `createsuperuser` automático com senha fixa no script de deploy.
- **Supabase / Firebase:** a chave de serviço escrita no código de uma Edge Function em vez de lida do ambiente; o
  segredo do JWT do projeto de produção no repositório; o arquivo da conta de serviço do Firebase
  (`serviceAccountKey.json`) commitado.

Como olhar: procure nos arquivos do servidor e nos dados iniciais as chamadas que recebem um segredo (assinar,
verificar, conectar, criar o cliente de um serviço, criar usuário) e veja de onde vem o valor. Confira também se a
seed roda no ar (o script de deploy, o comando de subida).

### O histórico e os alertas

Duas fontes de fora dizem onde um segredo foi parar, e o Ronda usa as que a pessoa já tem (`ronda conexao`); nada é
instalado:

- **Os alertas de segredo do GitHub** (conexão `alertas-de-segredo`), lidos com o `gh` da pessoa, pedindo ao
  GitHub que não mande o valor e escolhendo só os campos que não o carregam:
  `gh api "repos/{owner}/{repo}/secret-scanning/alerts?state=open&hide_secret=true&per_page=100" --jq '.[] | {number, secret_type_display_name, validity, publicly_leaked}'`.
  O arquivo e o commit de cada um vêm de `.../alerts/<número>/locations`, também só com os campos de lugar
  (`--jq '.[] | .details | {path, start_line, commit_sha}'`). Nunca peça o campo `secret`.
- **O histórico do git deste computador** (conexão `historico-do-git`), com comandos que mostram o commit e o nome
  do arquivo, nunca a linha: os arquivos de segredo que já estiveram no repositório
  (`git log --all --diff-filter=A --name-only --format='%h %ad' --date=short -- '*.env' '*.pem' '*.key' '*.p12' '*serviceAccount*.json'`)
  e os commits em que um nome de segredo que o código usa entrou ou saiu (`git log --all -S 'NOME_DA_VARIAVEL=' --format='%h %ad %s' --date=short --name-only`,
  com os nomes que o código do projeto lê do ambiente). Se a pessoa já tem uma ferramenta de varredura de segredos
  instalada, use-a com a opção que esconde o valor (no gitleaks, `--redact`); não instale nenhuma. Para conferir um
  caso, olhe só os nomes das variáveis, com o valor trocado antes de chegar à tela
  (`git show <commit>:<arquivo> | sed -E 's/([=:]).*/\1 <valor>/'`); se alguma saída trouxer um valor, não o repita
  em lugar nenhum.

Cada segredo achado vai para a leitura (`ronda conexao grava`, formato em `skills/ronda/FORMATOS.md`) com o que é,
o arquivo, o commit, a validade e onde dá acesso: com o achado, ou com o porquê de não ser um. O Ronda recusa a
leitura que traz o valor.

Não é achado, e fica só contado com o porquê: o segredo que a pessoa já trocou no provedor (o do histórico não
vale mais); o segredo do ambiente local que o ar não usa (o padrão do Supabase local no `config.toml`, o
`.env.example` com valores de mentira), desde que o código de produção leia o segredo do ambiente e falhe sem ele;
a chave pública (a de verificar, não a de assinar); a seed que só roda no ambiente local.

## Como provar

Quase sempre o trecho prova sozinho, e o achado é `confirmada pelo código`: a chave escrita e usada para assinar, a
senha padrão na seed que roda no ar, o commit que pôs a chave no histórico. A prova cita o arquivo e o commit,
nunca o valor. A chave de serviço pago, de e-mail ou de IA nunca é testada: a validade é a que a fonte diz (o
alerta do GitHub traz), ou "não sei", e a gravidade considera que ela vale até a pessoa confirmar a troca. A comprovação ao vivo, quando cabe, mostra que a chave escrita é a do ar sem
tocar em conta de ninguém: a conta de teste do Ronda entra pelo login normal e lê os próprios dados (o controle);
depois o Claude assina, com a chave do código, um token igual ao do login para a MESMA conta de teste (o mesmo id, o
mesmo papel, nada a mais) e faz o mesmo pedido (a tentativa). Se o sistema aceita, a chave do código é a do ar.
Nunca um token de outro usuário nem com papel maior; nunca entrar na conta do administrador com a senha padrão (é a
conta de outra pessoa: a senha padrão fica `confirmada pelo código`, e a pessoa confere se já trocou); nunca usar a
chave de pagamento, de e-mail ou de serviço.

- **Prova:** `leitura` (regras 1 a 4 do juiz): o controle é a conta de teste com o token do login; a tentativa, a
  mesma conta com o token que o Claude assinou com a chave do código. Escreve: não.
- **Vazou quando:** o pedido com o token assinado pelo Claude recebe a mesma resposta do controle (os dados da conta
  de teste), e não 401.

```sh
# o controle: a conta de teste, com o token do login normal, lê os próprios dados
req --area <área> --como empresa-a GET '/api/eu'
# a tentativa: o mesmo pedido, com um token para a MESMA conta de teste, assinado com a chave escrita no código
# (Authorization: Bearer <o token que o Claude assinou: o mesmo id e o mesmo papel da conta de teste>)
req --area <área> --como empresa-a GET '/api/eu'
```

Armadilhas: o sistema que aceita o token assinado porque não confere a assinatura (aceita qualquer coisa) é outra
vulnerabilidade, mais grave ([componente-vulneravel](componente-vulneravel.md) ou a verificação errada): confira com
um token assinado com uma chave qualquer, que precisa ser recusado. A chave escrita que o ar não usa (o ar lê outra
do ambiente) dá 401 na tentativa: o achado cai para `baixo` (a chave do ambiente local exposta) ou é descartado.

## Como consertar

**Quem chama.** Liste tudo o que usa o segredo (o login, a verificação em cada rota, as integrações, os robôs do
agendador) e quem já tem algo emitido com ele: trocar a chave do login derruba as sessões abertas, e trocar a chave
de uma integração exige trocar no painel do provedor ao mesmo tempo.

**O conserto mínimo.** Troque a chave no provedor (quem troca é a pessoa, no painel de quem emitiu a chave) e só
depois tire do código: o segredo passa a vir do ambiente (ou do cofre do provedor), porque o antigo já vazou e
apagar do código, ou do histórico, sem trocar não fecha nada, e o sistema não sobe sem ele; a senha padrão sai da seed, e a pessoa troca a
senha da conta administradora que está no ar. Numa API própria em TypeScript:

```ts
const SEGREDO = process.env.JWT_SECRET;
if (!SEGREDO || SEGREDO.length < 32) throw new Error('JWT_SECRET ausente ou curto: o sistema não sobe sem ele');

const token = jwt.sign({ sub: usuario.id }, SEGREDO, { algorithm: 'HS256', expiresIn: '1h' });
const dados = jwt.verify(token, SEGREDO, { algorithms: ['HS256'] });

// a seed: a senha do primeiro administrador vem do ambiente, só na criação, sem valor padrão
const senhaInicial = process.env.SENHA_INICIAL_ADMIN;
if (!senhaInicial) throw new Error('defina SENHA_INICIAL_ADMIN para criar o administrador');
```

No Django, `SECRET_KEY = os.environ['SECRET_KEY']`; no Supabase, o segredo da função com `supabase secrets set` e
`Deno.env.get(...)`, e a troca do segredo do JWT no painel do projeto; no Firebase, a conta de serviço trocada no
console e lida do ambiente. Limpar o histórico do git é opcional e não substitui a troca.

**Sem quebrar quem está no ar.**

- Trocar a chave do login desloga todo mundo: diga à pessoa antes (é a correção que muda o que alguém percebe). Para
  não derrubar ninguém, o servidor pode aceitar por um prazo curto as duas chaves só para verificar, emitindo só com
  a nova.
- A chave nova da integração entra no painel do provedor e no ambiente antes de o código novo ir ao ar.
- A senha do administrador a pessoa troca pela tela; o Ronda não entra na conta dela.
- O desfazer é o commit a reverter; a chave antiga não volta (ela vazou).

## Como provar que fechou

- **A tentativa recusada:** o token assinado com a chave que estava no código recebe 401 no mesmo pedido; no
  segredo de serviço, a pessoa confirma que trocou no provedor (e o alerta do GitHub, quando há, sai de "ativo").
- **O controle ainda passa:** a conta de teste entra pelo login normal e lê os próprios dados; as integrações
  continuam respondendo com a chave nova.
