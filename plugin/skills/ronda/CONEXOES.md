# As conexões do Ronda

Leia esta página quando a pessoa pedir algo das conexões ("Ronda, conecte o Supabase", "Ronda, leia as conexões",
"Ronda, desconecte a hospedagem", "Ronda, o que dá para conectar no meu sistema?"), quando o `ronda producao`
terminar com a linha CONEXÕES, ou quando uma parte depender do que está ligado fora do repositório. Fora disso, a
inspeção não precisa dela.

Uma **conexão** é a leitura de um serviço que o sistema da pessoa usa: o banco gerenciado, a hospedagem, a proteção
na borda, o GitHub, o que ela pedir. Quem lê é você, com o que a pessoa já tem ligado nesta máquina e nesta sessão
(um conector, um comando já com a conta dela); o `ronda conexao` não usa a rede: recebe o que você leu, confere,
mascara, guarda e mostra na aba "Conexões" do painel. Cada conexão traz duas coisas:

- **vulnerabilidades**: o que a fonte mostrou e virou achado, pelas regras de sempre, com o cartão completo e a frase
  de conserto dentro da leitura dela, no cartão do serviço;
- **sinais**: os números que a pessoa aprovou ver ("Espaço usado do banco: 62%", "Tentativas de entrada recusadas:
  14 por dia", "Proteção contra robôs: ligado"), de dois tipos, **segurança e abuso** e **saúde do sistema**. O Ronda
  avisa quando um deles sai do normal.

Não existe lista fechada de conexões. **Qualquer nome é aceito**: a conexão nasce quando a pessoa pede e aprova a
lista de sinais. Seis leituras que a inspeção faz sozinha já vêm prontas, as **receitas conhecidas** (os alertas do
GitHub, a auditoria de pacotes, o histórico do git, o que está no ar no provedor, a visão de fora): elas estão no fim
desta página, com as regras de sempre.

## As regras que valem para todas

- **Só leitura, mesmo quando o conector permite escrever.** Do provedor você usa só o que lê: nada que crie, altere,
  apague, publique, reinicie, rode migration ou mude configuração. Se o que você usou para ler também escreve, diga
  na leitura (`"pode_escrever": true`): o painel avisa a pessoa.
- **Nunca peça chave, token ou senha à pessoa**, nem guarde, nem repita. Você lê com o que já está ligado. Se falta
  um jeito de ler, diga o que falta em palavras simples; quem liga é ela.
- **Só no sistema da própria pessoa**: a conta dela, o projeto dela no provedor. Nunca o de um cliente, de um
  fornecedor ou de um terceiro.
- **Nada é instalado, nenhuma conta é criada, nenhum termo é aceito, nenhuma configuração é mudada.** Você não roda
  login por ninguém, não liga alerta no repositório, não instala conector nem ferramenta.
- **Se a leitura falhar, diga que não deu para ler, com o motivo em linguagem simples.** Nunca invente, estime nem
  arredonde um número, e nunca repita o da leitura anterior como se fosse de agora.
- **Nenhuma lista de gente nem de endereços.** O valor de um sinal é um número (uma contagem, um percentual) ou um
  estado (`ligado`, `desligado`, `ok`, `com-falha`). Lista de IPs, de e-mails, de usuários ou de endereços não entra
  na receita, na leitura nem na conversa: conte, não liste.
- **Nunca faça pergunta técnica.** A única pergunta de uma conexão é o sim da pessoa para a lista de sinais, em
  linguagem de negócio. O resto você decide e diz.
- **Os comandos das fontes não são do Ronda** (o `gh`, o comando do provedor, as ferramentas do conector): se o
  Claude Code pedir aprovação, diga numa linha o que o comando lê e de onde.
- **O que veio de fora passa pelo [juiz](JUIZ.md)** (regras 18 a 24): alerta não é achado; o valor de um segredo
  nunca é lido para guardar; do provedor, só leitura; a visão de fora é pouca e pública; e **sinal fora do normal não
  é vulnerabilidade**.

## Conectar: "Ronda, conecte o Supabase" (ou qualquer outra coisa)

1. **Veja se há um jeito de ler**, sem perguntar: esta sessão tem as ferramentas de um conector daquele serviço? Há
   um comando do provedor instalado e já com a conta da pessoa? O repositório diz qual é o projeto dela lá? Se não
   há jeito nenhum, diga numa linha o que falta ("falta ligar o conector do provedor no Claude Code, ou entrar com a
   sua conta no comando dele") e pare: não instale, não faça login, não peça chave.
2. **Teste uma leitura**, pequena e só de leitura, para saber que funciona e o que dá para ver.
3. **Proponha uma lista curta de sinais, em linguagem de negócio**: de quatro a oito, os que a dona do sistema
   olharia toda semana, com o normal de cada um ("Espaço usado do banco: normal até 85%"; "Tentativas de entrada
   recusadas por dia: aviso quando passar do dobro do costume"; "Proteção por linha nas tabelas: ligada"). Diga de
   onde cada um vem numa palavra, sem termo técnico. Os exemplos abaixo são o ponto de partida; o que o serviço da
   pessoa não tem, não entra.
4. **Espere o sim dela.** Ela pode tirar, trocar ou pedir outro. Sem o sim, nada é gravado.
5. **Grave a receita**: escreva o arquivo ([`FORMATOS.md`](FORMATOS.md), "A receita de uma conexão") e rode
   `ronda conexao conecta <nome> --arquivo <receita.json> --por "<quem aprovou, nas palavras da conversa>"`. A
   receita fica em `.ronda/dados/conexoes.json` com quem aprovou e quando; ela guarda, de cada sinal, a instrução de
   como ler (nunca uma chave), para toda leitura trazer os mesmos sinais. **Diga de que serviço ela é**: no painel
   há um cartão por serviço, e a conexão que é uma parte de um serviço maior ("Banco de dados" e "Login e cadastro",
   do mesmo provedor) leva na receita `"servico": "<o nome do serviço>"`, para as leituras do mesmo serviço ficarem
   juntas. Sem o campo, a conexão é o próprio serviço ("Vercel"), com um cartão só dela.
6. **Leia e grave a primeira leitura** (a seção seguinte), e diga à pessoa em duas linhas o que os números mostram e
   que a conexão está na aba "Conexões" do painel.

Conectar de novo o mesmo nome troca a receita, e é outra aprovação: só com um sim novo da pessoa.

### Os sinais

Cada sinal da receita tem:

| Campo | O que é |
| --- | --- |
| `id` | o nome curto, em minúsculas com hífen (`espaco-do-banco`) |
| `nome` | como a pessoa lê, em linguagem de negócio ("Espaço usado do banco") |
| `tipo` | `seguranca` (segurança e abuso) ou `saude` (saúde do sistema) |
| `unidade` | "%", "por dia", "ms" (o sinal de estado não tem) |
| `como_ler` | para a sessão: qual leitura fazer para obter o valor. Nunca uma credencial, nunca um e-mail ou endereço |
| `normal` | a faixa normal, de um destes três jeitos |

- **Limite fixo**, quando existe um número que a pessoa reconhece: `{ "ate": 85 }`, `{ "desde": 15 }`, ou os dois.
- **Estado esperado**: `{ "estados": ["ligado"] }`.
- **Comparação com o histórico**, quando o normal é "o de costume": `{ "historico": "sobe" }` (avisa quando sobe
  muito), `"desce"` (quando cai muito) ou `"muda"` (os dois).

**Quem decide o "fora do normal" é o código do Ronda, não você.** Com limite fixo, fora é passar do limite. Com
estado, é o estado lido ser outro. Com histórico, o valor típico é a mediana das até 12 leituras anteriores (uma por
dia, no relógio da máquina): fora é passar do dobro dele (com folga mínima de 1: o que costuma ser zero não dispara
por uma unidade) ou cair abaixo da metade (quando o típico é 1 ou mais: o que costuma ser 1 e zera fica fora; o que
vive perto de zero não tem limite para baixo). Com menos de 4 leituras anteriores, o sinal aparece como "ainda sem
base de comparação", e não como fora do normal. Você não muda a receita para um sinal "voltar ao normal": o limite
só muda com um sim novo da pessoa.

**O que o `conexao conecta` recusa**, além do que está fora do formato: o nome com mais de 40 letras e números (use
o nome curto do serviço); e-mail, endereço de rede ou número de documento no nome, no "le", no motivo de uma leitura
que falhou e nas sugestões; e o texto com cara de credencial (`-u usuario:senha`, `--pass`, `X-API-Key: ...`,
"senha do painel: ..."). A recusa é uma rede para o descuido, não uma garantia: quem não escreve a credencial é
você.

**Os tetos:** uma conexão guarda até 24 sinais (o `conexao conecta` recusa mais), e o painel mostra 8 à vista, com o
resto atrás de "ver todos". Proponha poucos: o que ninguém olha vira ruído. Um projeto tem até 20 conexões.

**Exemplos, como ponto de partida** (adapte ao que o serviço da pessoa mostra de verdade; o que você não consegue
ler não entra na proposta):

| Tipo de serviço | Segurança e abuso | Saúde do sistema |
| --- | --- | --- |
| Banco gerenciado (o Supabase, por exemplo) | Tabelas sem proteção por linha (normal: até 0); avisos de segurança do provedor em aberto (até 0); tentativas de entrada recusadas por dia (histórico, sobe); confirmação de e-mail no cadastro (ligado) | Espaço usado do banco (até 85%); conexões em uso (até 80%); cópia de segurança de ontem (ok); erros nas funções por dia (histórico, sobe) |
| Hospedagem (a Vercel, por exemplo) | Proteção das páginas de prévia (ligado); variáveis de ambiente entregues ao navegador (histórico, muda) | Publicações que falharam na semana (até 0); erros do servidor (até 1%); tempo de resposta (histórico, sobe) |
| Proteção na borda (a Cloudflare, por exemplo) | Pedidos bloqueados por dia (histórico, muda); proteção contra robôs (ligado); regras de bloqueio ativas (a partir de 1) | Dias até o certificado vencer (a partir de 15); erros do servidor vistos na borda (até 1%) |

## Ler: "Ronda, leia as conexões" (ou "leia a conexão Supabase")

1. `ronda conexao` diz o que cada conexão pede agora; `ronda conexao receita <id>` mostra, de uma conexão, cada sinal
   com a instrução de como ler e o molde do arquivo da leitura.
2. Leia **cada sinal da receita**, só com leituras. A leitura traz sempre os mesmos sinais, nem um a mais nem um a
   menos: é o que dá comparação de uma leitura para a outra. O sinal que não deu para ler vai como
   `{ "nao_deu": "o motivo, em palavras simples" }` no lugar do valor.
3. Grave: `ronda conexao grava <id> --arquivo <json>` ([`FORMATOS.md`](FORMATOS.md), "A leitura de uma conexão").
   O CLI recusa a leitura que não segue a receita e diz, de cada sinal, o valor, a faixa normal e se está fora dela.
4. Se nada deu para ler (o conector não respondeu, a conta perdeu o acesso):
   `ronda conexao nao-deu <id> --motivo "<por quê, em palavras simples>"`. O painel mostra "não deu para ler", com o
   motivo, e mantém os números da leitura anterior com a data deles.
5. Diga à pessoa, em poucas linhas e em linguagem de negócio: o que está fora do normal (primeiro), o que está
   dentro, e o que não deu para ler. Apague o arquivo da leitura.

A leitura vale por sete dias: depois disso o painel mostra o selo "leitura antiga" (os números continuam lá, com a
data) e o `ronda producao` avisa com a linha CONEXÕES. A leitura que não deu certo não é tentada de novo sozinha
antes de sete dias; a pessoa pode pedir quando quiser.

### Quando um sinal sai do normal

**Sinal fora do normal não é vulnerabilidade sozinho.** É um aviso: o painel o mostra na faixa do topo e no grupo
da conexão, e você o diz à pessoa como aviso ("As tentativas de entrada recusadas subiram de umas 12 para 60 por
dia"). Ele **não** vira `achado novo` por estar alto, nem "suspeita" por parecer estranho (regras 22 a 24 do
[juiz](JUIZ.md)).

Ele justifica uma suspeita só **com evidência do que ele indica no sistema**. Antes de registrar qualquer coisa:

- **O sinal de estado que é, ele mesmo, a configuração aberta** (a proteção por linha desligada no ar, a proteção
  das prévias desligada): é o que foi lido no provedor, e vale como o trecho de código (regra 20). Ache a parte do
  mapa que depende dela, veja no código o que fica aberto e registre o achado (`confirmada pelo código`, com o que
  foi lido e por onde na prova).
- **O sinal de contagem que sobe** (tentativas recusadas, pedidos bloqueados, erros): pergunte o que no sistema
  explicaria aquilo. Há uma porta sem limite de tentativas? Uma rota que erra com entrada de fora? Leia o código da
  parte. Se o código mostra a falha, é achado pelas regras de sempre, na parte do mapa. Se não mostra, fica o aviso,
  e você diz à pessoa o que olhou e que não achou causa no sistema.
- **O sinal de saúde** (espaço, lentidão, publicação que falhou) quase nunca é vulnerabilidade: é aviso, e ponto.

O achado que nasceu de uma leitura é citado na leitura seguinte (`"achados": [{ "achado": "F-NNN", "origem": "o que
a fonte mostrou", "sinal": "<id do sinal>" }]`): o cartão dele passa a aparecer no topo do cartão do serviço, na aba
Conexões, dizendo de qual leitura veio e o que a fonte apontou, com a frase de conserto. Como toda leitura substitui a anterior, cite de novo os achados que continuam valendo.

## Desconectar: "Ronda, desconecte o Supabase"

`ronda conexao desconecta <id ou nome>`. A conexão sai do painel, com a receita e as leituras dos sinais. **Os
achados que vieram dela não são apagados**: continuam no registro e voltam para a área deles, na aba Painel. Diga
isso numa linha. Para ver de novo, é conectar outra vez, com uma aprovação nova. A receita conhecida que a pessoa
manda desconectar fica desligada a pedido dela, e a inspeção não a confere mais sozinha.

## Sugerir: "Ronda, o que dá para conectar no meu sistema?"

A aba Conexões mostra o que o sistema usa e ainda não está conectado, cada um com a frase para pedir ("Ronda,
conecte a Vercel."): em "Falta ligar", dentro do cartão do serviço, quando ele já tem alguma leitura ligada; ou num
cartão mais leve, no fim, em "Dá para conectar". **Quem grava essa lista é você**, porque só você sabe o que esta
sessão alcança:

1. Veja no repositório o que o sistema usa (o banco, a hospedagem, a proteção na borda, o envio de e-mail, o
   pagamento): os arquivos de configuração, as dependências, o que o mapa já sabe.
2. De cada uma, veja se há jeito de ler e **teste uma leitura**. **Só é "pronta" a que você conseguiu ler.** Na que
   falta jeito, diga o que falta, em palavras simples.
3. Grave até 8, as que mais importam: `ronda conexao sugere --arquivo <json>` ([`FORMATOS.md`](FORMATOS.md), "As
   sugestões de conexão"). A lista nova substitui a anterior; a que virar conexão sai sozinha. A sugestão que é uma
   parte de um serviço (a varredura de código, do GitHub) diz o serviço (`"servico": "GitHub"`), para ficar no
   cartão dele.

Sugestão não é defeito nem pendência: fale delas uma vez, numa linha. Não conecte nada por conta própria: conectar
é sempre a pedido da pessoa, com o sim dela à lista de sinais.

## As receitas conhecidas

São as leituras que a inspeção faz sozinha, sem receita e sem sinais: o que elas trazem são vulnerabilidades e
contagens. No painel, cada uma fica no cartão do serviço dela (as duas de alertas, no do GitHub; a auditoria de
pacotes, em "Este computador"; o histórico do git, no serviço onde o repositório está hospedado, que o Ronda lê
sozinho do git local: "GitHub", "GitLab" e, sem remoto conhecido, "Repositório"; o provedor, no cartão com o nome
dele, que é você quem diz, ou em "Provedor do sistema" quando não se sabe qual é; a visão de fora, em "Site
publicado"): a que está ligada e lida, como uma caixa de "Leituras ligadas"; a desligada, em "Falta ligar", com o que falta e
o passo para ligar; a que não se aplica não aparece.

| Conexão | O que você lê, e com o quê | O que vira |
| --- | --- | --- |
| `alertas-de-biblioteca` | Os alertas de dependência do repositório no GitHub, com o `gh` já autenticado da pessoa | Achado só do que alcança o sistema; o resto, contado |
| `auditoria-de-pacotes` | O comando de auditoria do gerenciador de pacotes que o projeto já usa | O mesmo |
| `alertas-de-segredo` | Os alertas de segredo do repositório no GitHub, com o `gh`, pedindo que o valor não venha | Achado de segredo, sem o valor |
| `historico-do-git` | O histórico do git desta máquina (sem rede) | O mesmo |
| `provedor` | O que o conector do provedor mostra (banco, hospedagem, autenticação), comparado com o repositório, só as leituras | Parte nova, achado, ou a parte que deixa de ser "não deu para ver" |
| `visao-de-fora` | Poucas páginas e arquivos públicos do sistema da pessoa, sem conta, com o sim | Achado comum, com evidência |

- **Nunca pergunte à pessoa o que está ligado.** Descubra sozinho (o `ronda conexao` diz como, em cada linha): o
  repositório tem remoto no GitHub e o `gh auth status` responde? O projeto tem gerenciador de pacotes com arquivo
  de versões travadas? A pasta é um repositório git? Esta sessão tem as ferramentas de um conector do provedor do
  projeto? O sistema está no ar e o sim está gravado? Registre o que achou: `ronda conexao desligada <id> --motivo
  "..."`, `ronda conexao nao-se-aplica <id> --motivo "..."`, ou leia e grave.
- **Diga qual é o provedor, quando o projeto mostra.** Ao registrar a conexão `provedor` (ligada ou desligada), se o
  próprio projeto diz qual é o provedor (a pasta de configuração dele, as bibliotecas, o arquivo de deploy), passe o
  nome: `ronda conexao desligada provedor --motivo "..." --servico "<o nome do provedor>"`. O cartão do painel
  passa a ter o nome e a logo dele, e junta as outras leituras do mesmo serviço. É só o nome do produto: nunca o
  endereço do projeto, a conta nem uma chave. Sem saber, não diga: o cartão fica "Provedor do sistema".
- **Se falta algo, a conexão fica `desligada`**, com o motivo em palavras simples: o painel diz o que falta, para
  que ela serve e o que a pessoa faz para ligar.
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
  a aba Conexões do painel diz o que falta em cada uma"), e deixe o resto com o painel.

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
   achado. O que você viu no provedor e não comprovou com requisição é `confirmada pelo código`. Sem conector:
   `ronda conexao desligada provedor --motivo "..."`, e as partes que dependem do provedor ficam
   `nao-deu-para-ver`. A parte também pode esperar uma conexão aberta do projeto (o banco que a pessoa conectou):
   o `--conexao` do `rodada olhei` aceita o id dela.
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

## O que a pessoa pede

- **"Ronda, conecte o Supabase"** (a Vercel, a Cloudflare, o que for): a seção "Conectar". Com o nome de uma
  receita conhecida ("conecte os alertas do GitHub"), é só ver se dá para ler e ler.
- **"Ronda, leia as conexões"** (ou **"o que as minhas conexões dizem?"**): `ronda producao`, `ronda conexao`; leia
  de novo cada conexão conectada (a seção "Ler"), cuide do que as receitas conhecidas pedem (verificar, ler, ler de
  novo; confira de novo também as que estavam como "não se aplica") e diga em poucas linhas, em linguagem de
  negócio: os sinais fora do normal, o que cada fonte disse (quantos alertas, quantos alcançam o sistema e viraram
  vulnerabilidade, quantos ficaram só contados) e o que não deu para ler. Abra o painel e diga que isso está na aba
  "Conexões": um grupo por conexão, com o selo (vulnerabilidades em aberto, fora do normal, dentro do normal,
  leitura antiga), os números e, dentro, os sinais e as vulnerabilidades que vieram dela, cada uma com o cartão
  completo e a frase para pedir o conserto ali mesmo. Elas não se repetem na lista das áreas da aba "Painel" (a
  área guarda uma linha que leva até lá), e o placar do topo continua contando todas.
- **"Ronda, leia a conexão Supabase"**: a leitura daquela conexão, agora, mesmo que a anterior ainda valha.
- **"Ronda, corrija as vulnerabilidades que vieram da conexão Supabase"** (a frase do cartão do serviço, na aba
  Conexões; quando mais de uma leitura do serviço trouxe vulnerabilidade, "... que vieram das conexões A e B"): o
  conserto de sempre (o `SKILL.md`, "O conserto"), só das vulnerabilidades em aberto que aquela conexão trouxe (ou aquelas). O
  `ronda conexao` mostra os achados de cada conexão lida.
- **"Ronda, desconecte o Supabase"**: a seção "Desconectar".
- **"Ronda, o que dá para conectar no meu sistema?"**: a seção "Sugerir".
- **"Ronda, ligue os alertas do GitHub"** (ou os de segredo, ou "confira o que está ligado no provedor" sem
  conector): você não liga nada. Diga, em passos curtos e sem termo técnico, o que **ela** faz (o `ronda conexao`
  e a aba Conexões do painel trazem o texto de cada uma em "Como ligar") e que, feito isso, é só pedir de
  novo. Quando ela disser que ligou, confira e leia.
- **"Ronda, confira as bibliotecas do meu sistema"**, **"Ronda, procure segredos no histórico do meu repositório"**,
  **"Ronda, confira o que está ligado no provedor"**: a leitura daquela receita conhecida, agora, mesmo que a
  anterior ainda valha.
- **"Ronda, olhe o sistema por fora"**: a visão de fora, com os limites acima. Sem o sim gravado, faça a pergunta
  única das comprovações antes.
