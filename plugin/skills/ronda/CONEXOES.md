# As conexões do Ronda

Leia esta página quando o `ronda producao` terminar com a linha CONEXÕES, quando uma parte depender do que está ligado
fora do repositório, ou quando a pessoa pedir algo das conexões. Fora disso, a inspeção não precisa dela.

O Ronda junta o básico que outras fontes já sabem do sistema, em vez de refazer o que elas fazem. Cada fonte é uma
**conexão**. Quem consulta é você, com o que a pessoa já tem ligado nesta máquina e nesta sessão; o `ronda conexao`
não usa a rede: diz o que cada conexão pede agora, recebe o que você leu **já julgado**, confere, mascara, guarda e
mostra na aba "Conexões" do painel, agrupadas pela fonte: GitHub (os alertas de biblioteca e os de segredo), Este
computador (o histórico do git e a auditoria do gerenciador de pacotes, que funcionam sem conta nenhuma), Provedor
e Site publicado (a visão de fora).

| Conexão | O que você lê, e com o quê | O que vira |
| --- | --- | --- |
| `alertas-de-biblioteca` | Os alertas de dependência do repositório no GitHub, com o `gh` já autenticado da pessoa | Achado só do que alcança o sistema; o resto, contado |
| `auditoria-de-pacotes` | O comando de auditoria do gerenciador de pacotes que o projeto já usa | O mesmo |
| `alertas-de-segredo` | Os alertas de segredo do repositório no GitHub, com o `gh`, pedindo que o valor não venha | Achado de segredo, sem o valor |
| `historico-do-git` | O histórico do git desta máquina (sem rede) | O mesmo |
| `provedor` | O que o conector do provedor mostra (banco, hospedagem, autenticação), só as leituras | Parte nova, achado, ou a parte que deixa de ser "não deu para ver" |
| `visao-de-fora` | Poucas páginas e arquivos públicos do sistema da pessoa, sem conta, com o sim | Achado comum, com evidência |

**Regras que valem para todas:**

- **Nunca pergunte à pessoa o que está ligado.** Descubra sozinho (o `ronda conexao` diz como, em cada linha): o
  repositório tem remoto no GitHub e o `gh auth status` responde? O projeto tem gerenciador de pacotes com arquivo
  de versões travadas? A pasta é um repositório git? Esta sessão tem as ferramentas de um conector do provedor do
  projeto? O sistema está no ar e o sim está gravado? Registre o que achou: `ronda conexao desligada <id> --motivo
  "..."`, `ronda conexao nao-se-aplica <id> --motivo "..."`, ou leia e grave.
- **Nada é instalado, nenhuma conta é criada, nenhum termo é aceito, nenhuma configuração é mudada.** Você não roda
  `gh auth login`, não liga alerta no repositório, não instala ferramenta de varredura nem conector. Se falta algo,
  a conexão fica `desligada`, com o motivo em palavras simples, e o painel diz o que ela destrava e o que a pessoa
  faz para ligar. Quando as duas do GitHub estão desligadas pela mesma razão (o `gh` sem conta, o repositório sem
  os alertas ligados), marque as duas num comando só, com o mesmo motivo (`ronda conexao desligada
  alertas-de-biblioteca alertas-de-segredo --motivo "..."`): o painel mostra então um passo só para ligar as duas,
  em vez de repetir o mesmo passo em cada uma.
- **Os comandos das fontes não são do Ronda** (`gh api ...`, `git log ...`, a auditoria do gerenciador): se o
  Claude Code pedir aprovação, diga numa linha o que o comando lê e de onde. Só comandos que leem.
- **O que veio de fora passa pelo [juiz](JUIZ.md)** (regras 18 a 21): alerta não é achado, o alcance decide; o
  valor de um segredo nunca é lido para guardar, repetido nem testado; do provedor, só leitura; a visão de fora é
  pouca, pública e sem conta.
- **Não repita trabalho.** A leitura vale por sete dias (a do histórico do git, até o que está no ar mudar de
  versão), a conexão desligada só é conferida de novo depois de sete dias, e a que não se aplica, depois de sete
  dias e só se o sistema mudou no ar. O `ronda producao` avisa com uma linha (CONEXÕES) quando alguma pede algo;
  sem a linha, não rode nada nem fale delas.
- **A leitura nova substitui a anterior** daquela conexão: grave junto o que continua valendo (o segredo antigo que
  segue no histórico, o alerta que segue aberto). Os achados não somem com a leitura: seguem no registro.
- **O achado precisa de uma parte do mapa.** Se a fonte mostrou algo que não tem parte (a biblioteca usada num
  arquivo novo, o site publicado, a função que só existe no ar), acrescente a parte ao `partes.json` (e a área, se
  for o caso) antes do `achado novo`. A parte nova fica por inspecionar: o próximo `/ronda` a pega.
- **Desligada não é defeito.** Não entra em contagem nenhuma, não é pendência e não segura a rodada. Fale das
  desligadas uma vez só, na rodada em que foram conferidas, numa linha ("Três fontes de fora ainda estão desligadas;
  a aba Conexões do painel diz o que cada uma destrava e como ligar"), e deixe o resto com o painel.

**Como ler cada uma** (os comandos e os campos estão nas fichas; o formato do arquivo, em
[`FORMATOS.md`](FORMATOS.md), "A leitura de uma conexão"):

1. **As bibliotecas** ([`componente-vulneravel`](../../catalogo/componente-vulneravel.md)). Leia os alertas
   abertos (o `gh api` dos alertas de dependência; a auditoria do gerenciador, de preferência só do que vai para
   produção). Para cada alerta, as quatro perguntas do alcance: vai para produção? a versão instalada é das que têm
   a falha? o trecho com a falha é chamado? o valor que chega nele vem de fora? O que alcança vira achado na parte
   que usa a biblioteca (`ronda achado novo --classe componente-vulneravel`, em linguagem de negócio) e entra na
   leitura como `alcanca`; o que não alcança entra como `sem-alcance`, com o porquê; o que não deu para decidir,
   `a-avaliar`. Com muitos alertas, julgue primeiro os de produção e os graves, e junte os de desenvolvimento num
   porquê só ("não vai para produção"). `ronda conexao grava alertas-de-biblioteca --arquivo <json>` (ou
   `auditoria-de-pacotes`). Nunca despeje a lista de alertas como lista de vulnerabilidades, nem na conversa.
2. **Os segredos** ([`segredo-no-codigo`](../../catalogo/segredo-no-codigo.md)). Nos alertas do GitHub, peça sem o
   valor (`hide_secret=true`) e escolha só os campos que não o carregam. No histórico, use comandos que mostram o
   commit e o nome do arquivo, nunca a linha; ferramenta de varredura só se já estiver instalada, com a opção que
   esconde o valor. De cada segredo ficam o que ele é, o arquivo, o commit, se ainda vale (o que a fonte diz, ou
   `nao-sei`) e onde dá acesso. O que vale, ou pode valer, vira achado (`--classe segredo-no-codigo`), e o conserto
   é sempre **trocar a chave no provedor** (quem troca é a pessoa) e só depois tirar do código; o valor de exemplo
   e o que já foi trocado ficam contados, com o porquê. `ronda conexao grava historico-do-git --arquivo <json>` (ou
   `alertas-de-segredo`). O Ronda recusa a leitura que traz o valor: nunca tente contornar.
3. **O que está no ar** ([`no-ar-fora-do-repositorio`](../../catalogo/no-ar-fora-do-repositorio.md)). Com um
   conector do provedor nesta sessão, compare o que ele mostra com o repositório: a função, o gatilho ou a tarefa
   agendada que só existe no ar (vira parte no `partes.json`, e é inspecionada como qualquer outra); a proteção de
   tabela desligada no ar; a configuração de cadastro, login e limites que só vive no painel; os avisos de
   segurança do próprio provedor. **Só leitura, sempre**: se o conector também escreve, use só as ferramentas que
   leem e diga isso na leitura (`"pode_escrever": true`). `ronda conexao grava provedor --arquivo <json>`. Lida a
   configuração, as partes que estavam `nao-deu-para-ver` saem de verdade: `vulneravel`, com o achado, ou
   `sem-vulnerabilidade`, com o `visto_no_ar`. O `conexao grava` lista quais esperavam por ela, e o `rodada olhei`
   delas vale sem rodada aberta (só o que a conexão mostrou; o resto da inspeção é em rodada): a que a leitura não
   alcançou continua `nao-deu-para-ver`, com a nota do que ainda falta ver, e o painel passa a pedir à pessoa o que
   ela vê no painel do provedor; a parte já olhada que a leitura mostrou vulnerável passa a `vulneravel`, com o
   achado. O que você viu no provedor e não comprovou com requisição é `confirmada pelo código`. Sem conector: `ronda conexao desligada provedor --motivo "..."`, e
   as partes que dependem do provedor ficam `nao-deu-para-ver`.
4. **A visão de fora.** O que um desconhecido vê no sistema publicado, sem conta: os cabeçalhos de proteção que
   faltam ([`cabecalhos-de-protecao`](../../catalogo/cabecalhos-de-protecao.md)), o arquivo que não devia
   responder ([`arquivo-do-servidor-exposto`](../../catalogo/arquivo-do-servidor-exposto.md)), a chave no código
   entregue ao navegador ([`segredo-no-navegador`](../../catalogo/segredo-no-navegador.md)), o erro que entrega o
   que é de dentro ([`erro-com-detalhe-interno`](../../catalogo/erro-com-detalhe-interno.md)) e o que a tela de
   login revela ([`enumeracao-de-contas`](../../catalogo/enumeracao-de-contas.md), só olhando a página e o código
   dela; enviar o formulário é comprovação comum, não visão de fora). É uma comprovação, com limites duros:
   - só no sistema da própria pessoa (o endereço que o repositório publica, ou o ambiente local dela) e só com o
     sim das comprovações gravado; sem o sim, ou sem sistema no ar, `ronda conexao desligada visao-de-fora --motivo
     "..."`;
   - só leituras (`GET` e `HEAD`) de páginas e arquivos que qualquer visitante pediria, sem conta, sem enviar
     formulário, sem cabeçalho de login;
   - **no máximo 30 requisições ao todo**, contadas: planeje antes (a página inicial, a de login, os arquivos que a
     página carrega, um endereço que não existe, e os poucos caminhos que o próprio repositório mostra que são
     publicados sem dever), e pare no teto. O Ronda recusa a leitura que passa dele;
   - nada de adivinhar caminho em massa, de força bruta, de carga, nem de ferramenta de varredura;
   - uma leitura é de um endereço, e o teto é dela. A leitura de outro endereço do mesmo sistema (o site e a API)
     substitui a anterior no painel; diga na `fonte` que a anterior segue valendo nos achados dela. O pedido que
     uma ficha manda tentar para comprovar (um só, a um arquivo que não é segredo) é comprovação comum, com
     evidência, e também conta no teto.
   Cada coisa exposta vira achado comum, com a evidência (`ronda evidencia grava`: o controle é a página pública
   respondendo; a tentativa, o pedido ao que não devia responder), e entra na leitura com o achado; o que foi
   olhado e está certo entra como `ok`. `ronda conexao grava visao-de-fora --arquivo <json>`, com o endereço e o
   número de requisições feitas. Na inspeção, ela entra no passo 7 da primeira rodada com o sim e o sistema no ar.

**O que a pessoa pede:**

- **"Ronda, o que as minhas conexões dizem?"**: `ronda producao`, `ronda conexao`; cuide do que ele pede (verificar,
  ler, ler de novo), confira de novo também as que estavam como "não se aplica" (o projeto pode ter ganho um
  gerenciador de pacotes ou um remoto no GitHub desde então) e diga em poucas linhas, em linguagem de negócio: o que cada fonte ligada disse (quantos alertas,
  quantos alcançam o sistema e viraram vulnerabilidade, quantos ficaram só contados) e, de cada desligada, o que ela
  destrava. Abra o painel e diga que isso está na aba "Conexões": de cada conexão, a situação (lida, desligada, não
  se aplica, ainda não verificada), a data da última leitura, o que ela disse e as vulnerabilidades que vieram dela,
  cada uma com o cartão completo e a frase para pedir o conserto ali mesmo. Elas não se repetem na lista das áreas
  da aba "Painel" (a área guarda uma linha que leva até lá), e o placar do topo continua contando todas.
- **"Ronda, corrija as vulnerabilidades que vieram do GitHub"** (ou deste computador, do provedor, do site
  publicado: a frase de cada grupo da aba Conexões): o conserto de sempre (o `SKILL.md`, "O conserto"), só das
  vulnerabilidades em aberto que as conexões daquele grupo trouxeram. O `ronda conexao` mostra os achados de cada
  conexão lida.
- **"Ronda, ligue os alertas do GitHub"** (ou os de segredo, ou "confira o que está ligado no provedor" sem
  conector): você não liga nada. Diga, em passos curtos e sem termo técnico, o que **ela** faz (o `ronda conexao`
  e a aba Conexões do painel trazem o texto de cada conexão em "Para ligar"; as duas do GitHub, quando desligadas
  pela mesma razão, têm um passo só, "Para ligar as duas") e que, feito isso, é só pedir de novo. Quando ela
  disser que ligou, confira e leia.
- **"Ronda, confira as bibliotecas do meu sistema"**, **"Ronda, procure segredos no histórico do meu repositório"**,
  **"Ronda, confira o que está ligado no provedor"**: a leitura daquela conexão, agora, mesmo que a anterior ainda
  valha.
- **"Ronda, olhe o sistema por fora"**: a visão de fora, com os limites acima. Sem o sim gravado, faça a pergunta
  única das comprovações antes.
