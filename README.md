# Ronda

Inspeção de segurança de projetos Supabase dentro do Claude Code. O Ronda acha o furo, **prova** no ambiente
local (o dono do dado consegue, o atacante também consegue = vazou), propõe o conserto no código do projeto,
deixa o Claude da pessoa consertar e prova de novo que fechou sem quebrar quem tem direito.

Dois modos, escolhidos sozinhos:

- **Rápido** (é como todo mundo começa; só precisa do Node): lê o código do projeto (migrations, policies,
  funções, buckets, Edges) e aponta as **suspeitas**, cada uma com o motivo e como provar; depois, com o seu sim,
  faz algumas leituras **sem login** no seu projeto hospedado, só com a chave pública que já está no seu site, e
  prova o que qualquer pessoa na internet consegue ler. Nada é escrito, ninguém é cadastrado, nenhum valor lido é
  guardado.
- **Completo** (precisa do Docker e do Supabase CLI): o Supabase local do projeto, com duas empresas de teste,
  prova cada furo com controle e ataque (inclusive o que precisa de login, escrita e Edge), conserta e prova de
  novo. Só roda contra o que está na máquina; nunca fala com a produção.

**Estado: etapa 5 (automação).** Num projeto novo, o Ronda descobre como ele se organiza, pergunta o mínimo e
monta sozinho o perfil e o cenário de teste; depois inspeciona uma área ou o projeto inteiro, acha sozinho o que
testar e prova cada furo com evidência; conserta no código do projeto, até onde o nível de automação deixa,
provando que fechou sem quebrar quem tem direito; com o laboratório do ar, prova o que está publicado (o código
do commit no ar, num 2º Supabase local, sem tocar na produção); e, no nível 4, faz isso sozinho pela agenda, só
quando algo mudou, deixando numa caixa de pendências o que só a pessoa decide.

## Instalar, do zero

Precisa do [Claude Code](https://code.claude.com) e do [Node 24](https://nodejs.org) ou mais novo. No terminal:

```sh
claude plugin marketplace add pedro-codar/ronda
claude plugin install ronda@ronda
```

Pronto. Não precisa de `npm install`, de Docker nem de conta de teste para o primeiro uso.

## O primeiro uso: o mapa por áreas e o modo rápido

Abra o Claude Code na pasta do seu projeto e peça **`/ronda`** (o nome completo é `/ronda:ronda`; ou "o meu projeto
está seguro?"). O Claude:

1. confere o Node e o que a máquina tem (`ambiente`) e o que está no ar (`producao`): descobre sozinho de onde sai
   o que está publicado (os workflows que publicam, a config de deploy da Vercel, Netlify, Cloudflare, Render, o
   Lovable; sem pista, a branch padrão do remoto), faz o `git fetch` dessa branch e lê o código dela, não o da sua
   pasta. Nada é perguntado: o painel diz, em palavras simples, o que foi considerado;
2. lê o repositório e propõe o **mapa das áreas** do seu sistema (`areas propor`, `areas gravar`): uma área por
   tela ou módulo que você reconhece (Vendas, Clientes, Administração), cada uma com as tabelas, funções, Edges,
   arquivos e telas dela, e a área "Projeto inteiro" (login, chaves e armazenamento). As áreas vêm na ordem do
   risco (as que o código aponta como mais graves primeiro). Você aprova, renomeia, junta ou divide
   (`areas aprovar`); o painel nasce com todas as áreas "Não inspecionada";
3. na mesma mensagem do mapa, se o repositório declara o projeto hospedado (a URL e a chave **pública** no `.env`
   do front ou no `createClient`), pergunta uma vez só, junto com "este é o seu projeto?", se pode comprovar as
   suspeitas nele, dizendo em palavras simples o que vai ler, quantas leituras, o que guarda e o que não faz. A sua
   autorização fica gravada com a data e o host (`rapido aprovar`);
4. sugere a primeira área pelo risco e só começa com o seu sim (`areas comecar`). **Uma área por vez**, nunca tudo
   de uma vez;
5. na área, julga cada pista que a leitura do código apontou, lendo o código: a que o código afirma vira
   **suspeita forte** (uma vulnerabilidade que o código mostra, ainda sem comprovação); a que não é, fica
   descartada com o motivo escrito (`areas julgar`). O que ele achar lendo a área sem pista automática também
   entra como suspeita forte;
6. com a autorização gravada, mostra o plano curto daquela área (`rapido plano --area`, "vou fazer N leituras sem
   login em <seu projeto>") e faz as leituras (`rapido provar --area`): só GET em tabelas, views e funções de
   leitura e a listagem dos buckets, um pedido de cada vez, até 30 por rodada. O que leu sem login o que não devia
   fica **provado de fora**. Se algo é público de propósito (a vitrine do site), você diz uma vez e ele não cobra
   mais;
7. fecha a área (`areas fechar`: no painel ela fica **Vulnerável**, **Com suspeitas** ou **Sem vulnerabilidades**), abre o painel (`situacao`), diz em palavras
   simples o que achou e pergunta se pode olhar a próxima área. Nunca diz "tudo certo". Quando você parar, se a
   máquina tem Docker e o Supabase CLI, ele oferece configurar o completo, que usa as mesmas áreas.

Cada vulnerabilidade diz até onde foi provada: **confirmada pela leitura do código** (o código sozinho prova),
**provada de fora** (lida sem login no seu projeto) ou **provada completa** (controle e comprovação no Supabase
local). A **suspeita forte** (o código mostra por que a falha pode existir, mas só um teste confirma, ou a
comprovação não pôde ser feita) não entra na contagem: aparece como suspeita, dentro da área, com o que falta para
comprovar. O ponto que ainda não foi julgado aparece só como "N pontos para analisar" da área. O painel mostra o
nível do projeto no topo: **1, Leitura do código**, ou **2, Comprovação** (com a autorização gravada ou o modo
completo). Depois de corrigir e publicar, `rapido reteste` refaz a mesma leitura e fecha o que agora é
recusado.

**Permissões do Claude Code.** A skill do Ronda libera só dois comandos: `node --version` e o próprio Ronda
(`node <plugin>/src/cli.ts ...`). A leitura de fora é feita pelo Ronda, com a trava dele (um host só, só leitura,
só a chave pública), e só depois do seu sim. A liberação da skill vale no turno em que você a chama; quando você
responde (o sim do plano), o Claude Code pode pedir para aprovar o comando do Ronda: aprove esse, e só esse. Se o
Claude Code pedir permissão para algo, o Claude diz o que é e por quê.

**Leitura e comprovação.** A leitura do código funciona em qualquer projeto, sem pedir nada. A comprovação segue
regras fixas (`skills/ronda/COMPROVACAO.md`): só o seu projeto, só com a sua autorização, poucas requisições, nenhum
dado real guardado, nada no ar além da leitura sem login. Teste de invasão, exploit, varredura de terceiros, carga
e adivinhar senha ficam fora do Ronda. Às vezes o detector automático do Claude recusa uma comprovação de
segurança, mesmo no seu próprio sistema (não é infração): o Ronda não insiste, deixa a vulnerabilidade como
suspeita forte e diz as saídas (o nível Defesa do Cyber Verification Program da Anthropic, ou o laboratório local
com Docker).

## Começar o completo num projeto

Com Docker e o Supabase CLI, peça "/ronda completo" (ou "/ronda iniciar"). Na primeira vez, o Ronda instala a
dependência do banco (`npm install` na pasta do plugin) e sobe o Supabase local do projeto, com o seu sim. O
Claude roda o `descobrir`, propõe a empresa, os papéis e as áreas, faz de 3 a 6 perguntas (cada uma com um
padrão, se você não quiser responder), escreve o cenário com duas empresas de teste, cria e confere até ficar
verde e mostra o perfil para você aprovar. Fica tudo em `<projeto>/.ronda/`:

| Arquivo | O que é |
| --- | --- |
| `perfil.json` | empresa, papéis, áreas, como saber o que está no ar, se usa o laboratório do ar, nível de automação (1 a 4, padrão 2), onde o conserto chega, onde ficam os dados, serviços de fora |
| `PERFIL.md` | as regras da casa, em texto |
| `cenario.json` e `cenario/*.sql` | as contas de teste (uma de cada papel em cada empresa), as marcas, os canários e o SQL de criar e apagar |
| `dados/` | o que o Ronda grava nesta máquina (descoberta, evidências, achados); fica fora do git |

## Inspecionar

Com o perfil pronto, peça "/ronda inspeciona o projeto inteiro" (ou "inspeciona a área X"). O Claude segue o
roteiro da skill (`skills/ronda/INSPECIONAR.md`): lê o mapa de cada área, roda a varredura, prova cada
candidato e cada classe do catálogo que vale com o `req` (controle e ataque; no Realtime, com o `canal`, a dona
e o atacante ouvindo juntos o WebSocket local), registra cada vazou como achado F-NNN, escreve o relatório e
fecha a rodada. O que nenhuma área cobre e o que é do projeto inteiro (o Auth, o segredo no app, o Realtime) vão
numa rodada `projeto-inteiro`.

**As áreas correm ao mesmo tempo, cada uma na sua pista.** O cenário é escrito uma vez, com o marcador
`{{pista}}` nos ids, nos e-mails e nos canários, e o `pista abrir` o monta de novo (pista 2, 3... até 9) com
empresas, contas e canários próprios, sem ninguém reescrever o SQL. O Claude abre uma pista por área (até o
padrão do perfil, `"pistas"`, e o teto da máquina), dispara um subagente por área ao mesmo tempo, espera
o relatório de cada uma (`pista esperar`: cada subagente grava o dele na pasta da pista ao terminar) e
fecha as pistas (`pista fechar` apaga só o que é da pista e confere que nada das outras saiu) e junta os
relatórios. Os achados de todas as pistas vão para o mesmo `achados.json`, numerados sob trava. O exclusivo
fica só para o que é do projeto inteiro (a configuração do Auth, a escrita que muda o estado de todos, o lote do
`req --repetir`, a rodada `projeto-inteiro`): enquanto uma pista está com ele, os comandos das outras esperam.
Perfil sem o marcador continua funcionando com uma pista só, uma área de cada vez.

## Consertar

Com achados abertos, peça "/ronda conserta os achados". O Claude segue `skills/ronda/CONSERTAR.md`, até onde o
nível de automação do perfil deixa: no 1, só escreve a proposta; no 2 (padrão), cria uma branch local a partir da
base do perfil, escreve o conserto numa migration nova (nunca muda uma que já existe), aplica no Supabase local,
commita e prova; no 3, também sobe a branch e abre a PR em rascunho. Nenhum nível mescla.

A prova: `conserto refazer` repete o mesmo ataque, o mesmo controle e toda prova `protegido` que já existia; o
Claude julga cada um; `conserto provar` confere e só então o achado vira `corrigido`, com as evidências de antes
e de depois ligadas. Ataque fechado com o controle quebrado é conserto ruim, não fechado. O achado fica `fechado`
no reteste de uma inspeção depois que a branch entra na base.

O conserto também pode acontecer em outra sessão (um card, a sessão de um colega, a PR de outra pessoa). O
Ronda direciona o Claude Code de quem conserta: `conserto brief` transforma o achado num texto que uma sessão
que não conhece o Ronda executa sozinha (o furo, onde está, a prova, quem precisa continuar conseguindo, o
conserto da classe, as regras da casa e o comando que confere). No nível 1, a inspeção já entrega o brief de
cada achado. Na volta, "/ronda fechar F-NNN": o `reteste` refaz a prova e as provas `protegido` de hoje, o
Claude julga e o `fechar --reteste` fecha o achado, se o conserto já está na base.

## O que está no ar

O painel é o reflexo do que está publicado. Todo `/ronda` começa por `producao`: a branch de produção fica em
`.ronda/producao.json`, com a evidência ("o workflow .github/workflows/deploy.yml roda `supabase db push` no push da
main"), e o código de `<remoto>/<branch>` é extraído para `.ronda/dados/producao/codigo/` (fora do git do projeto).
É dali que a leitura lê: uma mudança que só está na sua pasta, sem commit ou sem push, não entra. O cabeçalho do
painel diz "Reflete o que está no ar: a branch main, que a Vercel publica, versão abc1234, de 03/12/2026"; sem pista
de deploy, que é a branch principal do repositório; sem git ou sem remoto, que é o código da pasta. Se a produção
andou desde a última inspeção, o `/ronda` avisa e o painel marca como **desatualizadas** as áreas cujo código mudou.
A correção só vale no ar: fica "corrigida no código, aguardando publicação" até o commit dela chegar à branch de
produção (por merge ou squash), e aí vira "corrigida". Com o Supabase CLI já ligado ao projeto, o `producao` diz
também as migrations da branch que o projeto no ar ainda não aplicou.

O desenvolvimento anda à frente do que está publicado: o furo fechado numa branch continua aberto para quem usa
o sistema até a publicação, e o furo novo do desenvolvimento ainda não expõe ninguém. Peça "/ronda confere o que
está no ar". O Claude segue `skills/ronda/LABORATORIO.md`:

1. `lab subir` descobre o commit do ar pelo perfil (`no_ar`: a ponta de uma branch, a tag mais nova de um padrão
   ou um comando local; ou `--commit`; com `no_ar` "desconhecido", a branch de produção do `producao`), tira o código dele do git local para uma pasta temporária e sobe um 2º
   Supabase local nela, com `project_id` próprio (`<project_id>-lab`) e as portas do `config.toml` mais o
   deslocamento do perfil (padrão 1000). As migrations são as daquele commit; os dados, só o cenário de teste.
   Nenhuma URL, chave ou dado da produção entra;
2. com `--lab`, a inspeção e o `req` falam com ele, e `lab reteste` refaz contra o ar a prova de cada achado;
3. `fechar --lab` grava em cada achado o **no ar** (vazou, com o commit e desde quando, ou o ar recusa), sem
   mudar o estado do código. O painel diz onde está cada furo: "no código e no ar", "fechado no código, mas
   ainda no ar: falta publicar", "só no código de desenvolvimento"...;
4. `lab parar` derruba só o Supabase da cópia e apaga a cópia. O de desenvolvimento não é tocado.

`fechado` continua sendo do código (o reteste com o conserto na base); o ar é um eixo à parte, e o achado
fechado que ainda vaza no ar conta como exposto no topo do painel até o ar recusar.

## Rodada automática e caixa de pendências

No nível 4 de automação, peça "liga a agenda do Ronda". O Claude segue `skills/ronda/AUTOMATICO.md`: escolhe
onde a agenda roda, na ordem do que a máquina tem (tarefa agendada do app Claude, `/loop` numa sessão aberta,
agendador do sistema; nunca na nuvem, porque a rodada precisa do Supabase local), guarda a escolha e o
intervalo no perfil (`"agenda": { "via", "intervalo" }`) e só registra no sistema com o seu sim.

Cada rodada começa pelo **gatilho**: compara o projeto com o que a última rodada viu (o commit do HEAD e o da
base, as migrations no disco, o `config.toml`, os consertos que entraram na base, as respostas na caixa).
Nada mudou: termina em segundos, sem chamar o banco nem a API (o script do agendador do sistema roda o gatilho
antes de chamar o Claude). Mudou: diz quais áreas olhar, e a rodada inspeciona só elas, conserta numa branch,
prova, abre no máximo uma PR em rascunho (como o nível 3) e volta a árvore e o banco local para como estavam.
Nunca mescla, nunca publica.

A rodada nunca para esperando resposta: toda dúvida, decisão ou trabalho que espera você vai para a **caixa de
pendências** (`.ronda/dados/pendencias.json`), que o painel `situacao` mostra no topo. Responda quando puder
("responde a P-002: a opção 1", ou `pendencia responder P-002 --resposta 1`); a rodada seguinte lê a resposta,
age e resolve a pendência.

## O catálogo do projeto aprende

O catálogo do Ronda (`catalogo/`, 21 classes) é fixo e muda só pelos mantenedores. Cada projeto tem também o
seu, em `<projeto>/.ronda/catalogo/`, versionado no repositório do projeto junto com o perfil; a inspeção lê os
dois. No fim de cada área, o Claude pergunta "o que esta rodada ensinou?":

- o aprendizado de uma classe que já existe (um jeito de achar ou uma armadilha de prova deste projeto) entra
  direto, numa linha datada em `<classe>.aprendizado.md`, e o relatório da rodada o cita;
- um furo que **vazou** (controle e ataque provados) e que nenhuma classe cobre vira proposta de classe nova
  (`catalogo propor`), com o texto pronto, na caixa de pendências. O mesmo tipo de furo provado em duas áreas
  é proposto sempre. Só a resposta "aprovar" da pessoa grava a classe em `.ronda/catalogo/`, e ela vale a
  partir da próxima rodada; na rodada automática, nada é gravado sem essa aprovação.

O painel e o relatório dizem de qual catálogo veio cada achado. Nada do catálogo do projeto sai da máquina nem
volta para o Ronda.

## Precisa de

- Modo rápido: Node 24 ou mais novo (roda o TypeScript direto, sem etapa de build). Só isso.
- Modo completo: também o Docker e o Supabase CLI, com o Supabase local do projeto de pé.

Para desenvolver o Ronda ou testar sem instalar: `git clone`, `npm install` e `claude --plugin-dir <pasta do ronda>`.

## Comandos

```sh
node src/cli.ts <comando> --projeto <pasta do projeto>   # sem --projeto, vale a pasta atual
```

No completo, a pasta do projeto tem o `supabase/config.toml`: as portas da API, do banco e do e-mail vêm dele, e as chaves do
Supabase local vêm do `supabase status`. Toda URL passa pela trava de só-local antes de abrir conexão (a única
exceção é a trava de fora do modo rápido, acima), e o banco
abre em transação só de leitura (quem escreve no banco é só o cenário). O que o Ronda grava fica em
`<projeto>/.ronda/dados/` (evidências, achados, registros, logins guardados), e o `.ronda/.gitignore` o deixa fora
do git do projeto.

| Comando | O que faz |
| --- | --- |
| `ambiente [--json]` | o que a máquina tem (Node, Docker, Supabase CLI, o Supabase local deste projeto) e qual modo roda. `RONDA_SEM_DOCKER=1` força o rápido |
| `rapido ler [--url <endereço>] [--json]` | a leitura do repositório, sem banco e sem rede: o projeto hospedado declarado (a URL e de onde vem a chave pública, que não é gravada) e as suspeitas, cada uma com a classe, o motivo, onde está, como provar e se a leitura de fora prova. Grava `.ronda/dados/rapido/leitura.json` |
| `areas propor \| gravar [--arquivo] \| ver [--json] \| aprovar --por <quem>` | o mapa das áreas, o primeiro passo: `propor` lê o repositório e grava o rascunho (uma área por módulo do app, mais o `projeto-inteiro`) em `.ronda/dados/areas/rascunho.json`, e imprime o texto da autorização da comprovação, se ela ainda não existe; o Claude ajusta os nomes pelas telas; `gravar` confere e grava o mapa na ordem do risco; `aprovar` grava o sim da pessoa |
| `areas comecar <área> --por <quem> \| pistas <área> \| julgar <área> --arquivo <json> \| fechar <área>` | a inspeção do rápido, uma área por vez e com o sim: as pistas da área, o julgamento do Claude (cada uma vira vulnerabilidade confirmada pelo código ou suspeita forte, com o texto do painel, ou é descartada com o motivo; o que ele achou sem pista entra com o alvo) e o fim (a área fica olhada pelo código) |
| `rapido plano [--teto N] [--area <área>]` | "vou fazer N leituras sem login em <host>": as suspeitas primeiro, até 30 por rodada (60 no máximo), sem o que o perfil diz que é público; com `--area`, só os objetos da área |
| `rapido aprovar --por <quem> [--teto N]` | grava a autorização da comprovação para o host que o repositório declara, uma vez só, com a data e o teto (60, sem `--teto`), em `.ronda/dados/rapido/aprovacao.json`. Não precisa do plano; vale para as rodadas seguintes no mesmo host |
| `rapido provar [--url] [--area <área>]` | a leitura sem login, pela trava de fora: só GET em `/rest/v1/<tabela ou view>` e `/rest/v1/rpc/<função STABLE ou IMMUTABLE do repositório>`, e a listagem dos buckets do repositório; um pedido de cada vez. A evidência (`.ronda/dados/rapido/evidencias/`) guarda a contagem, as colunas e uma amostra mascarada; o que vazou vira achado `provado de fora` (na área do mapa; sem mapa, `de-fora`), e a suspeita forte que vazou sobe de nível |
| `rapido reteste [F-NNN ...]` | a mesma leitura, só dos achados provados de fora: o que agora não lê nada fecha, o que voltou a ler reabre |
| `rapido publico <objeto> --motivo --por` | o que é público de propósito vai para o perfil (`.ronda/publico.json`): sai do plano, e o achado dele fica aceito |
| `descobrir [--json]` | os fatos do projeto para o perfil, só leitura: portas e serviços do config.toml, tabelas com colunas, chaves e grants, a empresa e o vínculo candidatos (com a evidência), policies, funções, gatilhos, buckets, Edges, pastas do app e git. Grava `.ronda/dados/descoberta.json` |
| `perfil conferir\|ver` | confere o `perfil.json` e o `PERFIL.md` (forma, coerência com o cenário, nomes que existem no banco local); `ver` mostra o perfil em texto |
| `cenario criar\|conferir\|apagar` | o cenário que o perfil declara em `.ronda/cenario.json` (contas de teste, marcas, canários, SQL de criar e apagar). `conferir` prova pela API que a dona de cada canário o lê e, com o `perfil.json`, confere o perfil também |
| `mapa [--area <área>] [--json]` | o que cada área expõe, por risco (tabelas, policies, funções, grants, gatilhos, Edges, buckets), com os sinais e as classes do catálogo que valem olhar; sem `--area`, todas as áreas, o que nenhuma cobre e as classes do projeto inteiro. Triagem, nunca veredito |
| `varredura --area <área> \| --sem-area \| --sem-login [--como <conta>]` | a listagem em massa, só por GET: a leitura cruzada da área (a dona da A como controle; sem login, a B e o papel externo da A como atacantes) ou o anon no projeto inteiro. Saem candidatos, que o `req` prova; a lista vai para `.ronda/dados/varredura/` |
| `pista abrir --para <o quê> [--area <área>] \| lista \| esperar \| fechar <N>` | as pistas: o cenário montado de novo (2 a 9) para uma inspeção que corre ao mesmo tempo; `abrir` reserva, monta e confere, e confere que o das outras continua no banco; `fechar` apaga só o que é da pista; `lista` diz quem está em cada uma e quantas a máquina aguenta; `esperar` segura até alguma pista gravar o relatório dela |
| `exclusivo pegar --para <o quê> [--pista N] \| soltar \| ver` | a janela do que é do projeto inteiro: enquanto uma pista está com ela, os comandos das outras esperam (até 90 s, depois saem 7); o `req --repetir` a pega sozinho; vence em 60 minutos |
| `canal --area <área> --como <conta>... (--tabela <t> \| --topico <nome> [--privado]) [--provocar-como <conta> ...]` | o `req` do Realtime: abre o WebSocket local como cada conta (a dona e o atacante ouvem juntos), assina a tabela publicada (`--filtro`, `--evento`) ou o tópico (broadcast e presence), provoca no meio da janela (a escrita da dona pelo `req`, o envio de broadcast, ou `--presenca`) e grava uma evidência por conta, com o que chegou e os canários. O `fechar` confere que a dona recebeu e que as duas são da mesma janela; o `conserto refazer` e o `lab reteste` refazem o canal inteiro |
| `req --area <área> --como <conta\|sem-login\|nova> <MÉTODO> <caminho>` | manda à API local e grava a evidência numerada do dia: pedido, resposta, curl, as linhas de antes de cada PATCH/PUT/DELETE, nenhum token. Aceita `--body`, `--body-arquivo`, `--arquivo` (sobe ao Storage; a evidência guarda nome, tamanho e tipo), `--header`, `--rotulo`, `--sessao-nova`, `--repetir N [--paralelo]` e as marcas do cenário (`{{empresa_a}}`). `{{email_novo}}` cadastra uma conta nova e `--como nova` manda como ela; o `cenario apagar` a tira. No `--repetir`, `{{n}}` (o número do envio) e `{{email_novo}}` mudam a cada envio, e a evidência guarda o que foi em cada um (a corrida de N cadastros contra um teto). `--campo nome=valor` e `--campo nome=@arquivo` mandam um formulário multipart (com o sha256 do arquivo); `--autorizacao <nome>` manda o token de parceiro que o cenário declara, com `--como sem-login`, e nunca o grava. Com o alvo no Auth, mostra o limite do `[auth.rate_limit]`. Alvo que fala com serviço de fora (a Edge, a função do banco, o gatilho): um envio passa com aviso; o lote só com a aprovação do dia, senão recusa e deixa a pendência na caixa |
| `aprovar lote <alvo> --vezes N --por <quem> \| aprovar ver` | grava o sim da pessoa para o lote do `req` num alvo que fala com fora: só hoje, até N envios. Resolve a pendência do lote daquele alvo. O serviço que o perfil marca com `"teste"` passa sem aprovação |
| `achado novo\|muda\|ver` | o registro dos achados F-NNN, com trava entre processos; `--titulo --descricao --risco --corrigir --causa --objeto` dão o texto do painel |
| `achado suspeita --alvo --perigo --nota [--motivo] [--area] [--atacante]` | a suspeita forte que não pôde ser comprovada (sem `--motivo`: o Claude bloqueou a comprovação). Vale sem o perfil (área `de-fora`, sem login); a comprovação que vier depois a sobe de nível |
| `fechar --area <área> [--dia] [--reteste]` | confere a forma da rodada e do relatório, recusa vazou sem achado, grava o registro e faz o reteste; com `--reteste`, a rodada é o rascunho do `reteste`. O achado aberto só fecha quando o código testado está na base do conserto |
| `reteste [F-NNN ...] [--sem-regressao]` | depois de um conserto feito fora (um card, outra sessão, uma PR): refaz o controle, o ataque e o desfazer de cada achado e as provas `protegido` de hoje, e escreve `.ronda/dados/evidencias/<área>/<dia>/_reteste.json` para o Claude julgar |
| `conserto refazer [F-NNN ...]` | depois do conserto aplicado e commitado: refaz o controle, o ataque e o desfazer de cada achado e toda prova `protegido` que existia, e escreve o rascunho da prova em `.ronda/dados/consertos/<dia>/_conserto.json` |
| `conserto brief [F-NNN ...] [--causa]` | o brief de conserto, para colar numa sessão do Claude Code que não conhece o Ronda: o furo, onde está, a prova (as evidências pelo caminho, sem token), quem precisa continuar conseguindo, o conserto e a prova de que fechou da classe, as regras da casa e o comando que confere. `--causa` junta os achados da mesma causa. Grava em `.ronda/dados/briefs/` e imprime |
| `conserto provar [--dia]` | confere a prova julgada (a mesma requisição, depois do commit, sem regressão) e o código do conserto (migration nova, commitada, aplicada no banco local, numa branch que não é a base, sem apagar tabela nem abrir tudo); o que fechou vira `corrigido`. Saída 6 recusado, 8 nem tudo fechou |
| `situacao [--abrir]` | o painel local "Segurança do sistema" em `.ronda/dados/situacao.html` (sem rede e sem script): a caixa de pendências, estou seguro?, os totais de vulnerabilidades por gravidade e "N de M áreas inspecionadas"; uma área por bloco, as mais graves primeiro, com o estado e, dentro, cada vulnerabilidade em duas camadas (Descrição, Risco, Como corrigir; e os Detalhes técnicos, com o curl de reprodução com as chaves como variáveis e a resposta mascarada) |
| `agenda gatilho [--so-olhar] [--json]` | a rodada automática (nível 4) só trabalha se algo mudou desde a última: diz o que mudou, as áreas para olhar e o estado da árvore, e deixa a rodada em curso (as áreas dela correm em pistas); sem mudança, ou com o Supabase local desligado, sai 9 em segundos |
| `agenda fim --resumo <texto> [--parou <motivo>]` | fecha a rodada: o que ela viu vira a régua do próximo gatilho (a que parou é refeita) |
| `agenda ver` | a agenda do perfil, as últimas rodadas e como registrar (app Claude, `/loop`, ou o script do agendador do sistema em `.ronda/dados/agenda/`) |
| `catalogo lista\|ver <classe>` | o catálogo nas duas camadas (o do Ronda e o do projeto), com os aprendizados, as propostas na caixa e os tipos de furo vistos fora do catálogo; `ver` mostra a página e o que o projeto aprendeu dela |
| `catalogo propor --id --arquivo --achado F-NNN... --por-que [--kind] [--substitui P-NNN]` | a classe nova só com prova (o vazou numa rodada fechada, que nenhuma classe cobre): confere a página e a deixa na caixa de pendências (aprovar, ajustar, recusar); "aprovar" a grava em `.ronda/catalogo/` |
| `catalogo aprender --classe --area --caso --onde --muda` | o que a rodada ensinou sobre uma classe que já existe, numa linha datada no anexo dela |
| `pendencia nova\|lista\|responder\|resolver` | a caixa de pendências: a rodada guarda a pergunta (`--tipo decisao\|duvida\|revisar\|aviso`, `--opcao`, `--padrao`, `--area`, `--achado`), a pessoa responde (o texto ou o número da opção), a rodada seguinte resolve dizendo o que fez |
| `token` | `ANON_KEY` e `TOKEN_<CONTA>` prontos para `eval`, para refazer os curls das evidências |
| `lab subir [--commit <ref>] \| situacao \| parar` | o laboratório do ar: o código do commit publicado num 2º Supabase local (portas e project_id próprios, cópia no temporário, o cenário de teste); `situacao` diz se o ar andou; `parar` derruba só ele, confere o Docker e apaga a cópia (as evidências do ar ficam) |
| `lab reteste [F-NNN ...]` | refaz contra o ar o controle, o ataque e o desfazer de cada achado e escreve o rascunho da rodada do ar (`.ronda/dados/laboratorio/evidencias/<área>/<dia>/_rodada.json`) para o Claude julgar |
| `--lab` | em `descobrir`, `mapa`, `varredura`, `req`, `canal`, `cenario`, `token`, `exclusivo`, `pista`, `achado` e `fechar`: fala com o laboratório. O `fechar --lab` grava o "no ar" de cada achado |
| `--pista N` | em `req`, `canal`, `varredura`, `token`, `cenario`, `exclusivo` e `fechar`: as contas, as marcas e os canários da pista N (aberta com `pista abrir`); sem ele, a 1, o cenário de sempre |
| `versao`, `ajuda` | |

O sistema-exemplo tem um perfil escrito à mão em `exemplo/.ronda/`, de referência; o `iniciar` chega a um
equivalente sozinho numa cópia sem ele.

## Desenvolver

```sh
npm run check          # tipos + testes (inclui o teste que recusa rastro do sistema de origem)
npm run exemplo:subir  # o sistema-exemplo, um Supabase próprio nas portas 563xx
npm run exemplo:descer
```

O sistema-exemplo (`exemplo/`) é um gerenciador de tarefas com várias organizações e furos plantados de propósito.
É nele que cada etapa é testada. O gabarito fica em `test/gabarito/`, e quem inspeciona o exemplo nunca o lê.
