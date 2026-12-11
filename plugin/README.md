# Ronda

Inspeção de segurança de qualquer projeto, dentro do Claude Code. Qualquer stack, com ou sem banco, com ou sem
Docker: o Ronda é conhecimento (o que um inspetor de segurança sabe) e um lugar para guardar o que importa. O
Claude da pessoa, que já conhece o repositório, escolhe o caminho.

## Instale em 1 minuto

Abra o Claude Code, cole a frase abaixo na conversa e, quando ele terminar, abra uma sessão nova. A página
[pedro-codar.github.io/ronda](https://pedro-codar.github.io/ronda/) explica passo a passo, com o botão de copiar.

```text
Instale o plugin Ronda para mim, seguindo estes passos. Ao terminar cada passo, me diga em uma linha o que fez e qual é o próximo.
1. Confira se tenho o git e o Node 24 ou mais novo. Se faltar algum, me ajude a instalar, com explicações simples, e só depois siga.
2. Rode `claude plugin marketplace add pedro-codar/ronda` e depois `claude plugin install ronda@ronda`. Se o comando `claude` não existir neste computador, me mostre num bloco de código, para eu copiar, os dois comandos que eu digito aqui na conversa, um de cada vez, com o @ comum do teclado (não troque por outro símbolo):
   /plugin marketplace add pedro-codar/ronda
   /plugin install ronda@ronda
   Quando eu disser que digitei os dois, siga para o passo 3.
3. Ligue a atualização automática: no arquivo de configurações deste Claude Code (normalmente `~/.claude/settings.json`; se a variável `CLAUDE_CONFIG_DIR` estiver definida, o `settings.json` dessa pasta), dentro de `extraKnownMarketplaces`, deixe a entrada `"ronda": { "source": { "source": "github", "repo": "pedro-codar/ronda" }, "autoUpdate": true }`. Mescle com o que já existe no arquivo, sem apagar nada.
4. No fim, me diga que a instalação terminou e que não falta mais nada, e o que fazer agora: abrir uma sessão nova do Claude Code (ou digitar `/reload-plugins`) e depois digitar `/ronda` na pasta do meu projeto.
```

A frase liga a atualização automática, para as versões novas chegarem sozinhas. Ela vem depois do `marketplace add`
porque esse comando regrava a entrada do marketplace sem o `autoUpdate`.

## Suporte

Dúvidas e problemas, de graça, pelo WhatsApp [(73) 9 9807-4737](https://wa.me/5573998074737) ou pelo e-mail
[calmaraapp@gmail.com](mailto:calmaraapp@gmail.com). Use esses canais, e não as issues do repositório: as issues são
públicas, e uma vulnerabilidade do seu sistema ficaria exposta.

## O que o Ronda faz

Numa rodada, o Claude:

1. lê **o que está no ar** (a branch que vai para produção, descoberta sozinha), não a pasta de trabalho;
2. monta o **mapa do negócio**: quem usa o sistema, o que cada um pode e não pode, o que vale dinheiro e as regras
   que nunca podem quebrar ("Um aluno nunca vê a nota de outro aluno");
3. divide o sistema em **áreas pelas telas** (o menu, as rotas, as telas, com os nomes que a pessoa vê), cada uma
   com quem a usa, e põe nelas **as partes do sistema** (tabelas, coleções, rotas, funções, filas, buckets). O Ronda
   confere a lista contra o que o código mostra e cobra o que ficou de fora; a tela nova vira área nova, e a área
   cuja tela saiu do sistema é arquivada, com o histórico;
4. a partir do segundo `/ronda`, inspeciona **uma área por vez, até o fim** (a primeira é a do dinheiro e dos dados pessoais): percorre o
   **catálogo de vulnerabilidades** contra cada parte e cada regra da área, e registra o que achou. A rodada só fecha
   quando cada parte foi olhada, ou pulada com um motivo real (fora do escopo, não se aplica): nada de "olhei uma
   amostra" nem de "não deu tempo";
5. **comprova** o que achou, na mesma rodada, com um sim só da pessoa: poucas requisições no sistema dela, com contas que o próprio
   Claude criar, sem apagar nem estragar nada e sem tocar em dado de cliente real. Cada comprovação fica gravada
   como evidência (o que quem tem direito vê e o que a outra conta conseguiu, sem segredo): "comprovada" só com ela.
   O que entra numa conta sem a senha se comprova contra uma conta de teste do próprio Ronda, nunca contra a de uma
   pessoa ou a do administrador. Cada conta de teste fica registrada e, no fim da área, o Ronda a lista e oferece
   apagar (pelo próprio app, quando há como), só com o sim da pessoa;
6. propõe o **conserto** no código, do jeito que o projeto já trabalha: agrupa por causa, das críticas para as
   baixas, faz o plano antes de mexer (o que muda, quem pode ser afetado, o risco), testa numa cópia antes de
   publicar, diz como desfazer, nunca aplica em produção sem a pessoa e, depois de publicado, comprova de novo que
   fechou. Toda vulnerabilidade fechada deixa um **teste de regressão** no projeto (com o sim da pessoa, no framework
   de teste que o projeto já usa, sem instalar nada): ele falha sem o conserto e passa com ele, para a
   vulnerabilidade não voltar calada;
7. **junta o que outras fontes já sabem** do sistema, sem virar scanner e sem instalar nada: as bibliotecas com
   falha conhecida, os segredos que foram parar no repositório, o que está no ar e não está no código, o que um
   desconhecido vê de fora, e os números de qualquer serviço que você pedir para conectar, com o aviso quando um
   deles sai do normal ([As conexões](#as-conexões));
8. **acompanha** o projeto depois da inspeção: avisa numa linha, ao abrir a sessão, quando há novidade, e revisa só
   o que mudou ([O Ronda acompanha](#o-ronda-acompanha));
9. **aprende** o que é deste projeto e guarda em `.ronda/`, sem nada sair do computador.

Tudo aparece num **painel** enxuto, em linguagem de negócio e fiel ao que está no ar, em três abas: **Painel**,
**Conexões** e **Fechadas**. A aba Painel é a que abre: no topo, cada nível pelo
nome (as vulnerabilidades comprovadas ao vivo, as confirmadas pelo código e as suspeitas, cada uma com o motivo) e o
quanto do sistema foi conferido na versão do ar (a parte que mudou no ar depois de olhada volta a contar como não
conferida); um aviso só quando há correção no código que ainda não está no ar; e as áreas, cada uma com as regras
do negócio dela (de pé, quebrada ou ainda não testada) e um selo que segue a cobertura: "Não inspecionada" sem
nenhuma parte conferida, "Inspeção incompleta · 5 de 10" com parte sem conferir, "Conferida até onde deu para ver" quando a proteção de
alguma parte depende do que está ligado fora do repositório, e "Nenhuma vulnerabilidade
encontrada" só com todas conferidas. Cada
vulnerabilidade e cada suspeita traz a frase pronta para pedir ao Claude Code. Quando o Ronda cria contas de teste no
sistema, o painel mostra "Contas de teste criadas pelo Ronda", com as que continuam lá e as já apagadas. Quando um
número de uma conexão sai do normal, uma faixa no topo da aba Painel diz qual, com o link para a linha dele. A aba
**Conexões** tem um cartão por serviço (o GitHub, o provedor do banco, a hospedagem), fechado, com o que está ligado
e o que falta ligar dentro dele ([As conexões](#as-conexões)): os números que você aprovou ver, de segurança e de
saúde do sistema, e as vulnerabilidades que vieram de cada leitura, cada uma com o cartão completo: é dali que você
pede o conserto. A aba **Fechadas** responde quais correções estão guardadas por um teste
automático no projeto e quais podem ser desfeitas sem ninguém perceber: primeiro as que ficaram sem teste, com a
frase pronta para pedir o teste, depois as protegidas. A aba Painel não repete as outras duas: os rótulos das abas
já dizem os números. A vulnerabilidade que veio de uma conexão não se repete na lista da área (lá fica uma
linha que leva à aba Conexões), o placar do topo conta todas, uma linha logo abaixo dele diz quantas vieram de
conexão e leva a elas, e o rótulo da aba Conexões
conta o que pede atenção (as vulnerabilidades em aberto e os números fora do normal), com destaque quando há
crítica ou alta. As abas não dependem de
script: funcionam igual no painel em arquivo e no painel ao vivo. O mapa do negócio e o aprendizado
ficam em `.ronda/`, fora da página: o que estiver errado no negócio, a pessoa diz ao Claude. O painel é um arquivo
local, sem script e sem nada da internet, que mostra o que está no ar, diz no topo quando foi atualizado e se
recarrega sozinho a cada 5 minutos.

## Onde funciona

Só no **Claude Code** (no terminal, no app de desktop ou na extensão do editor), aberto na pasta do projeto. O Ronda
precisa de terminal, de `git` e do [Node 24](https://nodejs.org) ou mais novo na máquina. Não funciona no chat do
claude.ai nem no Cowork, que não rodam comandos na pasta do projeto.

## Instalar

Precisa do [Claude Code](https://code.claude.com) e do [Node 24](https://nodejs.org) ou mais novo:

```sh
claude plugin marketplace add pedro-codar/ronda
claude plugin install ronda@ronda
```

**Use só no seu próprio sistema, ou com autorização do dono dele:** para comprovar o que encontra, o Ronda faz
requisições de verdade ao sistema.

Sem `npm install`, sem Docker, sem conta de teste. Para as versões novas chegarem sozinhas, ligue a atualização
automática: `/plugin` → Marketplaces → ronda (ou use a frase de [Instale em 1 minuto](#instale-em-1-minuto), que já
liga). Para atualizar na hora: `claude plugin update ronda@ronda`.

## Usar

Abra o Claude Code na pasta do projeto e peça **`/ronda`** (ou "o meu projeto está seguro?"). Na primeira vez, o
Claude só organiza: monta o mapa do sistema inteiro, abre o painel com as áreas na ordem do caminho de quem ataca (todas "Não
inspecionada") e sugere por onde começar ("Sugiro começar por Cadastro e login, por onde quem ataca entra. Digite /ronda
para inspecionar, ou peça outra área"), dizendo quanto tempo cada área leva (pequena, média ou grande, com os minutos
aproximados). Cada `/ronda` seguinte é uma área inspecionada até o fim, com a comprovação, e termina dizendo a
próxima. Dá para parar a qualquer momento: o que foi olhado fica guardado, e o próximo `/ronda` diz que está
retomando a área de onde parou. "Ronda, inspeciona a área X" escolhe a área. O Claude não faz
pergunta técnica: decide e diz, em palavras simples, o que considerou. As únicas perguntas são o sim para as
comprovações (uma vez só: "Este sistema é seu, ou você tem autorização do dono para testá-lo? Se for, posso fazer
requisições nele, com contas que eu mesmo criar, para comprovar o que encontrei?"), o sim para apagar as contas de teste que ele criou (no fim de cada área) e, no conserto, o sim
para a correção que muda o que alguém com direito faz ou pode quebrar algo (sempre com a recomendação do Claude) e o
sim para deixar um teste de regressão no projeto (uma vez só).

Depois, pelo painel ou na conversa:

- "Ronda, corrija a vulnerabilidade F-001": o conserto no código, do jeito que o projeto trabalha;
- "Ronda, corrija as vulnerabilidades que vieram da conexão Supabase" (ou de outra): o conserto das que uma conexão
  trouxe, a frase que fica no cartão do serviço, na aba Conexões, logo abaixo das vulnerabilidades dele;
- "Ronda, comprove a suspeita F-002": a comprovação que faltava;
- "Ronda, revise o que mudou": a revisão só do que mudou desde a inspeção;
- "Ronda, conecte o Supabase" (ou a Vercel, a Cloudflare, o serviço que o seu sistema usa): o Ronda vê se consegue
  ler, propõe os números que valem a pena ver e só grava depois do seu sim;
- "Ronda, leia as conexões": a leitura de agora, com o que está fora do normal primeiro;
- "Ronda, desconecte o Supabase": tira a conexão, sem apagar as vulnerabilidades que vieram dela;
- "Ronda, o que dá para conectar no meu sistema?": as tecnologias que o sistema usa e ainda não estão conectadas;
- "Ronda, olhe o sistema por fora": o que um desconhecido vê, sem conta;
- "o atendente pode ver todos os pedidos, é assim mesmo": o Claude ajusta o mapa do negócio. Nada depende disso:
  sem correção, o Ronda segue com o que o código mostra.

## As conexões

O Ronda não é scanner e não quer ser. Muita coisa sobre a segurança do seu sistema já está sendo vista por
ferramentas que você tem: o GitHub avisa de biblioteca com falha e de chave que foi parar no repositório, o
gerenciador de pacotes tem auditoria, e o provedor do banco, a hospedagem e a proteção na borda sabem o que está de
fato no ar. O Ronda **junta** isso num lugar só, julga com o que conhece do seu negócio e mostra no mesmo painel.
Cada fonte é uma **conexão**.

### Conecte o que o seu sistema usa

Não há lista fechada. Peça pelo nome: **"Ronda, conecte o Supabase"**, a Vercel, a Cloudflare, o que for.

1. O Claude vê se há um jeito de **ler** aquele serviço com o que você já tem ligado (um conector do Claude Code,
   um comando já com a sua conta) e testa uma leitura. Se falta um jeito, ele diz o que falta: não instala nada,
   não cria conta e **não pede chave**.
2. Ele propõe uma lista curta de **sinais**, em linguagem de negócio: números de **segurança e abuso** ("Tentativas
   de entrada recusadas: 14 por dia", "Proteção contra robôs: ligada") e de **saúde do sistema** ("Espaço usado do
   banco: 62%"), cada um com a faixa normal.
3. Você aprova uma vez. A lista aprovada fica gravada no projeto (`.ronda/dados/conexoes.json`), com quem aprovou e
   quando, e toda leitura traz os mesmos sinais, para dar comparação.

Como funciona:

- **O valor de um sinal é um número ou um estado** (ligado, desligado, ok, com falha). Lista de IPs, de e-mails, de
  usuários ou de endereços não entra em lugar nenhum.
- **Quem decide o "fora do normal" é o Ronda, não a opinião de quem leu.** Com um limite que você aprovou ("até
  85%"), fora é passar do limite. Sem limite, ele compara com as leituras anteriores, guardadas no projeto: o valor
  de costume é a mediana das até 12 últimas (uma por dia), e fora do normal é passar do dobro dele ou cair abaixo da
  metade (o que vive perto de zero só avisa para cima). Com menos de quatro leituras anteriores, o painel diz "ainda
  sem base de comparação".
- **Número fora do normal é um aviso, não uma vulnerabilidade.** Ele aparece na faixa do topo do painel e na
  conexão; não entra no placar. Só vira suspeita quando o Claude acha, no seu sistema, a evidência do que o número
  indica.
- **Só leitura, sempre**, mesmo quando o conector permite escrever, e só no seu sistema. Se a leitura falhar, o
  painel diz "não deu para ler", com o motivo: nenhum número é inventado.
- **Os tetos:** até 24 sinais por conexão, 8 à vista no painel (o resto atrás de "ver todos"), até 20 conexões por
  projeto, e as últimas 30 leituras de cada sinal.
- **"Ronda, desconecte o Supabase"** tira a conexão e os números dela. As vulnerabilidades que vieram dela
  continuam no painel, na área delas.
- **A leitura vale por sete dias.** Depois disso o painel mostra o selo "leitura antiga": os números continuam lá,
  com a data, até você pedir "Ronda, leia as conexões".

**No painel, a aba Conexões** tem um cartão por serviço, todos fechados. Fechado, uma linha: a logo, o nome do
serviço, quantas leituras estão ligadas e quantas faltam ("1 ligada · faltam 2") e um selo só, que diz a situação
(vulnerabilidade crítica, alta ou aberta; fora do normal; dentro do normal; falta ligar; ou leitura antiga). Aberto,
o serviço tem a mesma cara de uma área da aba Painel. Primeiro, só quando há, as **vulnerabilidades** que as leituras
dele trouxeram: o mesmo cartão das áreas (gravidade, risco, como corrigir e a frase pronta), que diz de qual leitura
veio e o que a fonte apontou, e, no fim, a frase para pedir o conserto de todas de uma vez. Depois, **Leituras
ligadas**: uma caixa por leitura (o nome, há quanto tempo foi lida e até três números), que abre para os sinais de
"Segurança e abuso" em cima e os de "Saúde do sistema" embaixo, cada um com o valor e a faixa normal ao lado. E
**Falta ligar**: o que falta, em uma frase, e a frase para pedir. Os cartões
vêm na ordem do que pede atenção: com vulnerabilidade aberta, com número fora do normal, e os normais. No fim, em
"Dá para conectar", mais leves, os serviços que o seu sistema usa e ainda não têm nada ligado: "dá para conectar
agora" é só o que o Claude conseguiu ler; nos outros, o que falta. As logos são desenhos embutidos na página (do
projeto Simple Icons, em domínio público; o serviço sem logo aparece com a inicial do nome): nada é buscado na
internet. A leitura do histórico do git fica no cartão do serviço onde o seu repositório está hospedado (o GitHub,
por exemplo, lido do git deste computador, sem rede), e o cartão do provedor leva o nome e a logo dele quando o
Claude sabe qual é.

### As leituras que a inspeção já faz sozinha

Seis conexões vêm prontas, e o Claude cuida delas na inspeção, sem perguntar nada:

| Conexão | O que destrava | Para ligar |
| --- | --- | --- |
| **Alertas de biblioteca do GitHub** | Saber quando uma biblioteca que o sistema usa tem falha conhecida, e se ela alcança o sistema | No repositório do GitHub: Settings → Advanced Security → "Enable" em "Dependabot alerts"; e o comando `gh` com a sua conta neste computador |
| **Auditoria do gerenciador de pacotes** | A mesma resposta, sem depender do GitHub | Quase sempre nada: basta o projeto ter o arquivo de versões travadas do gerenciador |
| **Alertas de segredo do GitHub** | Saber quando uma chave ou senha foi parar no repositório, onde está e se ainda vale | Settings → Advanced Security → "Enable" em "Secret Protection" (de graça em repositório público) |
| **Histórico do git** | Achar a chave que saiu do código mas continua no histórico | Nada: basta ser um repositório git |
| **O que está ligado no provedor** | Ver o que existe no ar e não está no repositório: função, gatilho ou tarefa criada direto no painel, proteção de tabela desligada, configuração de cadastro e login | Ligar no Claude Code o conector do seu provedor, de preferência só de leitura |
| **O sistema visto de fora** | Saber o que um desconhecido vê sem conta: proteção do navegador que falta, arquivo exposto, chave no código entregue ao navegador, erro que entrega detalhe interno | O sistema no ar e o seu sim para as comprovações |

- **O alcance decide.** Um projeto comum tem dezenas de alertas de biblioteca, e quase todos não alcançam o
  sistema. Só vira vulnerabilidade o que alcança (a biblioteca vai para produção, o trecho com a falha é chamado, o
  valor que chega nele vem de fora), dito em linguagem de negócio, na área certa. O resto fica **contado, com o
  porquê**, numa lista fechada: nunca uma lista de alertas com cara de vulnerabilidade.
- **O valor de um segredo nunca é guardado nem mostrado.** Fica o que ele é, o arquivo, o commit, se ainda vale e
  onde dá acesso. O conserto é sempre **trocar a chave no provedor** (quem troca é você); apagar do código não basta.
- **Do provedor, só leitura.** Se o conector também escreve, o Ronda usa só as leituras e diz isso no painel. A
  parte cuja proteção depende de uma configuração do provedor não sai como "sem vulnerabilidade" só pela leitura do
  código: fica "não deu para ver só pelo código", com a conexão que resolveria.
- **A visão de fora é pouca e pública:** só no seu sistema, só com o seu sim, só leituras sem conta, no máximo 30
  requisições, nada de força bruta, de adivinhar caminho em massa nem de carga.
- **Conexão desligada não é defeito.** Não baixa nota nenhuma (o Ronda não tem nota). Ela não aparece entre as
  leituras ligadas: fica em "Falta ligar", no cartão do serviço dela, com o que falta e o que **você** faz para ligar, com a frase pronta
  ("Ronda, ligue os alertas do GitHub"). O Ronda não cria conta, não aceita termo, não instala nada e não muda
  configuração do seu repositório.
- **O Claude descobre sozinho o que está ligado** e não pergunta nada. Uma leitura vale por sete dias: a inspeção
  seguinte não repete o trabalho.

## O Ronda acompanha

Depois da inspeção, o sistema continua mudando. O Ronda acompanha de três jeitos, e nenhum deles inspeciona, chama a
IA ou usa a rede por conta própria.

### O aviso ao abrir a sessão

Num projeto que já tem `.ronda/`, ao abrir uma sessão do Claude Code o Ronda pode mostrar **uma linha**, e só quando
há novidade desde o último aviso:

```text
Ronda: 2 partes sensíveis do sistema mudaram no ar desde a última inspeção. Para ver, diga: "Ronda, revise o que mudou". Para não receber este aviso: "Ronda, pare de me avisar".
```

- **O que conta como novidade:** parte sensível (uma parte do mapa do Ronda que já foi inspecionada: a tabela, a
  rota, a função, o bucket) cujo código mudou no ar desde a inspeção; correção de vulnerabilidade que chegou ao ar e
  espera a conferência de que fechou; vulnerabilidade grave aberta há mais de 7
  dias; correção feita há mais de 3 dias que ainda não apareceu no ar.
- **A linha só leva texto fixo e números.** Nenhum título de vulnerabilidade, nome de arquivo ou texto do projeto
  entra nela.
- **Não repete:** o mesmo aviso não aparece de novo. Sem novidade, sem `.ronda/`, sem Node 24 ou com qualquer erro,
  ele não diz nada e a sessão abre como sempre.
- **Rápido e sem rede:** ele vê o que o git desta máquina já sabe (não faz `git fetch`) e chama o `git` no máximo uma
  vez. Num projeto grande, de 4.200 partes, a sessão sem novidade espera cerca de 70 ms, e a que tem novidade, cerca
  de 185 ms.
- **Desligar:** diga "Ronda, pare de me avisar" (o Claude roda `aviso desligar`; `aviso ligar` religa). Vale para o
  projeto. Para a máquina inteira, a variável de ambiente `RONDA_SEM_AVISO=1`.

### A revisão do que mudou

"Ronda, revise o que mudou" não inspeciona a área de novo: o comando `mudou` cruza os arquivos que mudaram no ar com
o mapa das partes e a cobertura, e o Claude lê só o diff das partes tocadas, na ordem do risco, com o que foi olhado
antes do lado, o catálogo e o juiz. O que achar vira achado e cobertura, do jeito normal. Ela cobre a parte já
inspecionada cujo código mudou; a parte nova, a nunca olhada e a mudança que troca o jeito de decidir quem pode
continuam pedindo a inspeção da parte inteira, e o Ronda diz quais são. Antes de publicar, "Ronda, revise esta branch"
faz o mesmo com a pasta de trabalho (`mudou --desde origin/main`), sem mexer na cobertura nem no painel.

### A revisão em toda pull request

O plugin traz um **modelo** de workflow do GitHub, em [`modelos/revisao-de-pr.yml`](modelos/revisao-de-pr.yml), que
roda a revisão do que mudou a cada pull request, com a [Claude Code Action](https://code.claude.com/docs/en/github-actions)
oficial, e comenta na PR o que achou. O Ronda **não cria workflow no projeto de ninguém**: quem liga é você, copiando
o arquivo para `.github/workflows/` do seu projeto (ou pedindo ao Claude: "Ronda, quero a revisão em toda PR"). O que
você configura, fora do Ronda:

1. **O app do Claude no GitHub** instalado no repositório (no Claude Code, `/install-github-app` instala o app e cria
   o segredo). É com ele que a Action comenta na PR.
2. **Um segredo do repositório** (Settings › Secrets and variables › Actions) com a sua conta da Anthropic:
   `ANTHROPIC_API_KEY` (a chave da API) ou `CLAUDE_CODE_OAUTH_TOKEN` (o token da assinatura, gerado com
   `claude setup-token`). Use um só. Cada revisão gasta dessa conta, e o código da PR vai para a Anthropic como em
   qualquer sessão do Claude Code.
3. **As permissões** já estão no modelo, e são as que a Action pede: `contents: read`, `pull-requests: write` e
   `id-token: write` (com que ela se identifica como o app do Claude). Não aumente.

O `.ronda/partes.json` precisa estar no git do projeto (é o mapa que a revisão cruza). Na PR, a revisão só lê o
código: não faz requisição ao sistema, não comprova ao vivo, não registra achado nem muda a cobertura. O gatilho é
`pull_request` (nunca `pull_request_target`), e PR vinda de fork não roda. O modelo não foi criado no repositório do
próprio Ronda, e aqui ele é só um arquivo: nada o executa.

## O painel

Peça ao Claude "abre o painel do Ronda". O painel é um arquivo do seu computador
(`.ronda/dados/situacao.html`): o Claude grava o arquivo de novo e o abre no navegador. Pode deixar a aba aberta.

- **Diz de quando é:** o topo traz uma linha só, discreta: "Atualizado em 10/12/2026 às 14:32 · recarrega sozinha a
  cada 5 minutos", na hora do seu computador, e a data da última inspeção. É a hora em que o arquivo foi gravado
  pela última vez.
- **Atualiza sozinho:** a página se recarrega a cada 5 minutos, sem script, e o Ronda regrava o arquivo no fim de
  cada comando que muda o que ela mostra (um achado novo, uma conexão lida, uma área inspecionada, o sim das
  comprovações). O comando que não muda nada não regrava, e a hora do topo continua a da última gravação. Se a
  gravação do painel falhar, o comando não falha: o dado fica salvo, sai um aviso curto e o próximo comando tenta
  de novo.
- **Continua na mesma aba:** cada aba do painel é um arquivo da mesma pasta (`situacao.html`,
  `situacao-conexoes.html` e `situacao-fechadas.html`), gravados juntos. É assim porque o navegador não recarrega a
  página que tem `#aba` no endereço: com um arquivo por aba, a recarga volta para a aba em que você está e para o
  mesmo ponto da página.
- **O que a recarga desfaz:** os cartões que você abriu se fecham (a página diz isso no rodapé). Sem script, não há
  como guardar quais estavam abertos.
- **"Lido há X" vale na hora do "Atualizado em":** o arquivo é regravado quando um dado muda, não com a passagem do
  tempo. Numa conexão, "lido há 2 dias" e o selo "leitura antiga" são contados na hora da última gravação; a data
  da leitura, ao lado, é sempre a certa.
- **O que a recarga não faz:** buscar o que está no ar. O painel mostra a última leitura (no rodapé: "Reflete o que
  está no ar (lido em ...)"); quem busca é a inspeção e o pedido "Ronda, o que há de novo?" (o `git fetch` da branch de
  produção).
- **Para quem não está nesta máquina:** `ronda situacao --para-enviar` grava a cópia num arquivo só
  (`.ronda/dados/painel-para-enviar.html`), com as três abas dentro. Ela não se atualiza sozinha e diz isso no topo.
  É o que o Claude entrega quando você acompanha pelo celular, pelo Remote Control ou numa sessão sem tela.
- **Sem abrir janela:** `ronda painel --sem-abrir` (ou `RONDA_SEM_ABRIR=1`) grava o arquivo e imprime o caminho: é o
  que os testes usam.
- **O custo:** conferir se o painel está em dia são alguns milésimos de segundo por comando. Regravar custa de
  alguns centésimos de segundo (um projeto pequeno) a alguns décimos (um repositório de dezenas de milhares de
  commits, com milhares de partes). É uma vez por comando, no fim, nunca dentro de laço. Num repositório grande, o
  que pesa é perguntar ao git o que está no ar; por isso o Ronda guarda o que o git respondeu
  (`.ronda/dados/producao/leitura-do-git.json`) e o reaproveita enquanto o commit de produção e o seu `HEAD` forem
  os mesmos: a montagem abre um processo do git, o que confere o `HEAD`, e mais nenhum. Quando um dos dois muda, a
  primeira montagem pergunta tudo de novo (um a três segundos num repositório desse tamanho) e o painel mostra o
  que o git disser. Apagar esse arquivo não perde nada: ele é refeito.

### O painel ao vivo

O servidor local continua existindo, mas só entra em dois casos: durante uma inspeção em andamento, para você
acompanhar o que o Claude vai achando, e quando você pede com essas palavras: "abre o painel do Ronda ao vivo".

- **O que faz:** ao abrir, a página busca o que está no ar (o `git fetch` da branch de produção) e, enquanto estiver
  visível, de 15 em 15 minutos; o botão "Atualizar agora" busca na hora. A linha do topo diz "Reflete o que está no
  ar · Atualizado em 10/12/2026 às 14:32". Se a busca falhar (sem internet, acesso que pede login), nada se apaga: a
  página mantém o que tinha e diz o erro numa frase, na mesma linha. A atualização não tira a pessoa da aba em que
  ela está nem do ponto da página em que parou, e não fecha os cartões abertos.
- **Como funciona:** `ronda painel --ao-vivo` sobe um servidor local do próprio Node, só em `127.0.0.1`, numa porta
  livre, com uma chave aleatória no endereço, e abre o navegador (o endereço também é impresso, para quem roda o
  Claude Code em outra máquina abrir com redirecionamento de porta). Ele recusa o pedido sem a chave e o que vier
  com outro `Host`, não tem CORS, só lê o projeto e só escreve em `.ronda/dados/`. Abrir de novo reaproveita o que
  já está de pé, se for da mesma versão do Ronda; o de outra versão (o plugin foi atualizado com a aba ainda aberta)
  é desligado e trocado, para não servir o código de antes. A página pronta fica guardada: o servidor só a monta de
  novo quando os dados do `.ronda/` mudam (o commit do ar incluído), e as consultas ao git de cada montagem vão em
  lote, então ela abre rápido mesmo num projeto com milhares de partes. Com `--sem-abrir` (ou `RONDA_SEM_ABRIR=1`),
  ele sobe sem abrir o navegador desta máquina.
- **Quando para:** fechada a página, o servidor sai sozinho em cerca de 2 minutos. Antes da primeira abertura ele
  espera até 10 minutos. Não fica nada rodando nem agendado no sistema.
- **O que nunca faz:** inspecionar, chamar a IA, gastar o plano ou falar com outro lugar além do remoto do próprio
  repositório, só para leitura.

## O que o Ronda roda, envia e busca

Tudo num lugar só, para quem quer saber exatamente o que acontece na máquina:

- **Roda:** só o `node` com a linha de comando do próprio plugin (`node "${CLAUDE_PLUGIN_ROOT}/src/cli.ts"`), que é
  quem guarda os achados, a cobertura e o painel. É código TypeScript legível, que o Node 24 roda direto: nada é
  compilado, baixado ou instalado (sem `npm install`, sem `npx`, sem dependência). O plugin não tem servidor MCP e
  não muda as permissões do Claude Code. Além do Node, o código chama o `git` do projeto (ler a branch
  de produção, o `git fetch`, o `git log` local que acha o commit do conserto pela linha `Ronda: F-NNN` e o nome de
  quem registra o achado) e o comando do sistema que abre o navegador no painel.
- **Roda sozinho, ao abrir a sessão:** um único gancho (`hooks/hooks.json`, no evento `SessionStart`, ao iniciar e
  ao retomar a sessão), que é o aviso de uma linha. Ele roda `node "${CLAUDE_PLUGIN_ROOT}/hooks/aviso.mjs"`, que sai
  na hora se a pasta não tem `.ronda/dados/`. Quando tem, ele **lê** os arquivos do `.ronda/` (os achados, as partes, a
  cobertura, a última leitura do ar) e a referência da branch de produção dentro do `.git`, e chama o `git` **no
  máximo uma vez** (um `git diff-tree` local, só quando algo mudou desde a última sessão). Ele **não usa a rede** (nem
  o `git fetch`), não chama a IA, não lê o código do projeto e **só escreve** em `.ronda/dados/aviso.json` (os códigos
  do que já avisou e os números, sem texto do projeto) e na pasta de dados do próprio plugin (o cache do Node, que
  guarda o código do Ronda já preparado, para abrir mais rápido). O que ele entrega à sessão é uma linha de texto
  fixo e números, ou nada. Tem limite de 10 segundos e termina sempre com sucesso: nunca segura nem quebra a sessão.
  Desliga com `aviso desligar` (no projeto) ou `RONDA_SEM_AVISO=1` (na máquina). É a única coisa do Ronda que roda
  sem alguém pedir.
- **Busca:** o `git fetch` da branch de produção no remoto do próprio repositório da pessoa, só para leitura, com as
  credenciais que o git dela já tem (o Ronda nunca pede nem guarda senha ou chave). É a única vez em que o código
  do Ronda fala com fora da máquina.
- **As conexões (quem consulta é o Claude, não o código do Ronda):** numa inspeção, ou quando a pessoa pede, o
  Claude lê as fontes que ela já tem ligadas, só com comandos e ferramentas de leitura, e entrega ao comando
  `conexao` o que leu já julgado; o comando não usa a rede, só confere, mascara e guarda. Fonte por fonte:
  - **os alertas de biblioteca e os de segredo do GitHub:** o comando `gh` da pessoa, com a conta dela (os de
    segredo, pedidos sem o valor). Vai ao GitHub o pedido de leitura do repositório;
  - **a auditoria do gerenciador de pacotes:** o comando que o gerenciador do projeto já tem (por exemplo,
    `npm audit`). Ele manda **os nomes e as versões das bibliotecas do projeto** ao registro de pacotes que o
    projeto já usa. Nada é instalado;
  - **o histórico do git:** o git desta máquina, sem rede, com comandos que mostram o commit e o arquivo, nunca o
    valor;
  - **o provedor:** o conector que a pessoa ligou no Claude Code, só as leituras, sem ler dado de cliente;
  - **as conexões que a pessoa pede pelo nome** (o banco gerenciado, a hospedagem, a proteção na borda): o conector
    ou o comando que ela já tem com a conta dela, só as leituras, e só os sinais que ela aprovou. Vai ao provedor o
    pedido de leitura; volta e fica guardado um número ou um estado por sinal, nunca uma credencial nem uma lista
    de gente ou de endereços;
  - **a visão de fora:** no máximo 30 leituras de páginas e arquivos públicos do sistema da própria pessoa, sem
    conta, e só com o sim das comprovações.

  Conexão desligada não lê nem manda nada. O aviso da abertura da sessão não consulta conexão nenhuma. O Ronda não
  instala ferramenta, não cria conta, não aceita termo, não faz login por ninguém e não muda configuração.
- **Envia:** nada sai do código do Ronda para fora da máquina. Na **comprovação**, quem faz as requisições é o Claude,
  e só no sistema da própria pessoa, só depois do sim dela (gravado em `.ronda/dados/`), com contas que ele mesmo
  criar, sem apagar nada e sem tocar em dado de cliente real. As contas de teste ficam registradas em
  `.ronda/dados/contas-de-teste.json` e só são apagadas com outro sim dela.
- **Grava o painel:** no fim de cada comando que muda o que o painel mostra, o mesmo processo regrava o arquivo
  do painel em `.ronda/dados/`, uma vez. Não usa a rede nem deixa nada rodando: lê o `.ronda/` e consulta o git
  desta máquina. O gancho da abertura da sessão não regrava o painel.
- **Serve:** nada, no dia a dia: o painel é um arquivo. Só o painel ao vivo (durante uma inspeção, ou quando a
  pessoa pede "ao vivo") é um servidor local do Node, só em `127.0.0.1`, com uma chave aleatória no endereço; sai
  sozinho quando a página fecha.
- **Nunca:** nada vai para a Anthropic, para o autor do Ronda ou para terceiros. Não há telemetria, conta nem
  servidor do Ronda.

O que o Ronda lê, manda e guarda está também na [política de privacidade](PRIVACIDADE.md).

## O que fica no projeto

| Onde | O quê |
| --- | --- |
| `.ronda/negocio.json` | o mapa do negócio |
| `.ronda/partes.json` | as áreas e as partes do sistema |
| `.ronda/aprendizado.json` | o que o Ronda aprendeu deste projeto |
| `.ronda/producao.json` | de onde sai o que está no ar (só quando a pessoa corrige) |
| `.ronda/dados/` | fora do git: os achados, as evidências, a cobertura, a autorização, as contas de teste que o Ronda criou no sistema (`contas-de-teste.json`: o e-mail de teste, a data, a área e se já foi apagada, nunca a senha), o que as conexões disseram (`conexoes.json`: o estado de cada uma, a data da leitura, o resumo julgado e a lista de sinais que você aprovou, com quem aprovou e quando; nunca o valor de um segredo), as últimas leituras dos sinais (`sinais.json`: até 30 por sinal, só números e estados), as pendências, os briefs de conserto, o painel em arquivo (`situacao.html`, `situacao-conexoes.html` e `situacao-fechadas.html`, um por aba; `painel-gravado.json`, que diz quando e de que dados ele foi gravado; e `painel-para-enviar.html`, a cópia num arquivo só, quando pedida), a última leitura do ar (`atualizacao.json`), o código do que está no ar e a memória do que o git do projeto respondeu (`producao/codigo/` e `producao/leitura-do-git.json`: ids de commit e nomes de arquivo do repositório, para o painel não perguntar de novo; nenhum conteúdo de arquivo), o que o aviso da abertura da sessão já disse (`aviso.json`: códigos e números, sem texto do projeto) e o endereço do painel ao vivo enquanto ele está aberto (`painel.json`) |

`.ronda/` vai para o git do projeto (o git desfaz qualquer engano). Um `.ronda/` da 0.x continua legível: os achados
antigos aparecem no painel e as áreas antigas valem até existir o `partes.json`.

## Comandos

Quem chama é o Claude; a lista completa está em `node "${CLAUDE_PLUGIN_ROOT}/src/cli.ts" ajuda`.

| Comando | Para quê |
| --- | --- |
| `producao [ver\|descobrir]` | descobre a branch de produção, faz o `git fetch` e tira o código dela para ler |
| `negocio conferir\|ver` | confere e mostra o mapa do negócio |
| `partes conferir\|ver` | confere a lista das partes contra o que o código mostra |
| `rodada abrir\|olhei\|falta\|fechar\|ver` | uma área por rodada (sem `--area`, a próxima da lista); o `fechar` recusa enquanto faltar parte ou a comprovação, e diz a próxima área; a parte cuja proteção depende do provedor sai "não deu para ver", com a conexão que resolveria |
| `evidencia grava\|ver` | a prova gravada de cada comprovação: o controle e a tentativa, sem segredo |
| `achado novo\|muda\|correcao\|brief\|ver` | os achados: comprovada (com a evidência), confirmada pelo código ou suspeita forte (sempre com o motivo); o brief leva o conserto para outra sessão, e o commit do conserto com a linha `Ronda: F-NNN` no fim da mensagem é ligado sozinho (o `correcao` é para o commit sem ela); `achado muda F-NNN --teste <caminho>` anota o teste de regressão que o conserto deixou (`--sem-teste "<motivo>"` quando não há) |
| `conexao [ver]\|conecta\|receita\|grava\|nao-deu\|desconecta\|sugere\|ligada\|desligada\|nao-se-aplica` | as conexões: `conecta` grava a lista de sinais que a pessoa aprovou para um serviço de nome livre; `receita` mostra como ler cada sinal; `grava` recebe a leitura (os sinais da receita, ou, nas seis que já vêm prontas, cada alerta com o alcance, cada segredo sem o valor, a visão de fora dentro do teto); `nao-deu` registra a leitura que falhou, com o motivo; `desconecta` tira a conexão sem apagar os achados; `sugere` grava o que ainda dá para conectar. O comando não usa a rede |
| `mudou [--desde <ref>]` | o que mudou no ar desde a última olhada, cruzado com o mapa das partes e a cobertura, na ordem do risco; com `--desde`, o que mudou na pasta de trabalho desde uma branch (antes de publicar, ou numa pull request) |
| `aviso [ver\|desligar\|ligar]` | o aviso de uma linha da abertura da sessão: o que ele diria agora, e desligar ou religar neste projeto |
| `pendencia nova\|lista\|responder\|resolver` | a decisão de negócio que espera a pessoa, sem parar a rodada |
| `autorizar [--nao\|ver\|retirar]` | a resposta única à pergunta das comprovações (o não também fica gravado) |
| `conta nova\|lista\|apagada\|manter` | as contas de teste que o Claude criou no sistema: registradas logo que nascem, listadas no fim da área e apagadas só com o sim da pessoa |
| `aprendi` | o aprendizado do projeto |
| `painel [--sem-abrir]` | grava o painel em arquivo (`.ronda/dados/situacao.html`) e o abre no navegador; `--sem-abrir` grava e não abre |
| `painel --ao-vivo [--sem-abrir]` | o painel ao vivo, para acompanhar uma inspeção em andamento ou quando a pessoa pede "ao vivo": um servidor local que sai sozinho |
| `situacao [--para-enviar] [--abrir [--sem-abrir]]` | grava o painel em arquivo e diz o placar; `--para-enviar` grava também a cópia num arquivo só, para quem não está nesta máquina; `--abrir` abre o arquivo |
| `atualizar` | a leitura do ar sem IA: o `git fetch`, a correção dos commits com a linha `Ronda: F-NNN` e o painel gravado de novo |

## Desenvolver

O código, os testes e os sistemas-exemplo ficam no [repositório do Ronda](https://github.com/pedro-codar/ronda); o
que se instala é só esta pasta.

## Licença

O Ronda é distribuído sob a [Apache License 2.0](LICENSE). O software é fornecido "no estado em que se encontra", sem
garantia de nenhum tipo.
