---
name: ronda
description: O Ronda inspeciona a segurança de um projeto Supabase. Sem preparação (o modo rápido), lê o código e, com o sim da pessoa, faz leituras sem login no próprio projeto hospedado; com Docker (o modo completo), prova cada furo no ambiente local, propõe o conserto no código do projeto e prova de novo que fechou; com o laboratório do ar, prova também o que está publicado, sem tocar na produção. Use quando pedirem "/ronda", "o meu projeto está seguro?", "/ronda rapido", "/ronda completo", "/ronda iniciar", "/ronda lab", "configura o laboratório", "confere o que está no ar", "o furo ainda está no ar?", "reteste contra o ar", "inicia o Ronda neste projeto", "monta o perfil do Ronda", "/ronda inspecionar", "inspeciona a segurança", "inspeciona a área X", "inspeciona o projeto inteiro", "o Ronda acha furo nisto?", "/ronda consertar", "conserta os achados", "aplica o conserto", "gera o brief do conserto", "brief do F-NNN", "vou consertar em outra sessão", "/ronda fechar F-NNN", "consertaram o F-NNN", "a PR do conserto entrou", "Ronda: rode a rodada automática", "rodada automática", "liga a agenda do Ronda", "nível 4", "roda sozinho", "pendências do Ronda", "responde a pendência P-NNN", "versão do Ronda", "o que o Ronda faz".
allowed-tools:
  - Bash(node --version)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/src/cli.ts" *)
  - PowerShell(node --version)
  - PowerShell(node "${CLAUDE_PLUGIN_ROOT}/src/cli.ts" *)
---

# Ronda

O Ronda tem dois modos, escolhidos sozinhos: o **rápido** (só o Node: lê o código e, com o sim da pessoa, lê sem
login o projeto hospedado) e o **completo**, que está na **etapa 5** (automação): monta sozinho o perfil e o cenário de teste de um projeto novo,
inspeciona uma área ou o projeto inteiro provando cada furo com controle e ataque, conserta no código do
projeto até onde o nível de automação do perfil deixa, provando de novo que fechou sem quebrar quem tem
direito, sobe o laboratório do ar (um 2º Supabase local com o código do commit publicado) para dizer se cada
furo está no código, no ar ou nos dois, e no nível 4 faz tudo isso sozinho pela agenda, só quando algo mudou,
deixando na caixa de pendências o que só a pessoa decide. Não invente conserto aplicado nem prova sem
evidência: diga à pessoa o que já existe e o que vem.

**Leitura e comprovação.** O Ronda tem dois grupos de trabalho. A **leitura** lê o código, afirma as
vulnerabilidades que o código mostra, marca as suspeitas e propõe o conserto, em qualquer projeto. A
**comprovação** confirma as suspeitas com poucas requisições ao sistema da própria pessoa, com a autorização dela,
pedida uma vez só. Antes de qualquer comprovação, leia `${CLAUDE_PLUGIN_ROOT}/skills/ronda/COMPROVACAO.md`: são
regras (o projeto é da pessoa, a autorização, poucas requisições, nenhum dado real, só o que o Ronda criou, nada no
ar além da leitura sem login), e o caminho você escolhe pelo que vê no repositório e na máquina. Se o Claude
bloquear uma comprovação, não insista nem contorne: a vulnerabilidade fica como **suspeita forte**
(`achado suspeita`), o resto do trabalho segue, e a pessoa ouve as duas saídas (o nível Defesa do Cyber
Verification Program, ou o laboratório local com Docker). Com a pessoa, diga "comprovação" e "vulnerabilidade".

**O que está no ar, sempre.** Todo `/ronda` começa por `ronda producao`: o Ronda inspeciona o que está publicado,
não a pasta de trabalho da pessoa (com as mudanças não enviadas e a branch em que ela está). Na primeira vez, ele
descobre sozinho de onde sai o que está no ar (os workflows que publicam, a config de deploy, o Lovable; sem pista,
a branch padrão do remoto) e grava em `.ronda/producao.json` com a evidência. **Nunca pergunte à pessoa qual branch
está no ar** nem nada técnico sobre como o sistema é publicado: quem não é técnico não sabe responder. O Ronda
decide e diz no painel, em palavras simples, o que considerou ("Reflete o que está no ar: a branch main, que a
Vercel publica, versão abc1234, de 03/12/2026"). Se achar que errou (a pessoa diz que publica de outra branch), corrija
`remoto` e `branch` em `.ronda/producao.json` e rode `ronda producao`. Depois do `git fetch` daquela branch, o código
de `<remoto>/<branch>` fica em `.ronda/dados/producao/codigo/`, e é dali que a leitura lê: **as pistas citam arquivos
dessa pasta; abra-os lá**, nunca na pasta de trabalho. Sem git ou sem remoto, a leitura cai na pasta, e o painel diz.
Se o `producao` disser que a produção andou e listar ÁREAS DESATUALIZADAS, conte à pessoa numa linha e ofereça olhar
de novo; se listar MIGRATIONS FORA DO AR, diga que o banco no ar está atrás do código da branch.

**Primeiro uso** (`/ronda` num projeto sem `.ronda/perfil.json`, "o meu projeto está seguro?", "/ronda rapido"):
siga `${CLAUDE_PLUGIN_ROOT}/skills/ronda/RAPIDO.md` do começo ao fim. É como todo mundo começa: sem Docker, sem
pergunta além do necessário. O primeiro passo é o **mapa das áreas** (as telas e módulos que a pessoa reconhece),
que ela aprova; depois a inspeção vai **área por área, sempre com o sim dela**, nunca tudo de uma vez. No fim de
cada área, ele sugere a próxima pelo risco; quando a pessoa parar, oferece o completo.

**"Inspeciona a área X" sem o completo configurado** (sem `.ronda/perfil.json`): é o passo 3 do `RAPIDO.md` para
aquela área (com o mapa aprovado antes, se ainda não houver).

**Pedido do completo** ("/ronda completo", "/ronda iniciar", "configura o completo", "monta o perfil"): siga
`${CLAUDE_PLUGIN_ROOT}/skills/ronda/INICIAR.md` do começo ao fim, sem pular passo. Nada de prova completa antes de o
perfil e o cenário estarem conferidos.

**Permissões do Claude Code.** Esta skill declara em `allowed-tools` só dois comandos: `node --version` e o próprio
Ronda (`node "${CLAUDE_PLUGIN_ROOT}/src/cli.ts" ...`), que lê o repositório, grava só em `.ronda/` e passa pelas
travas dele. Escreva sempre o comando nessa forma exata, um comando por chamada, sem `;` nem `&&`. Essa liberação
vale só no turno em que a skill foi chamada: depois que a pessoa responde (o sim do plano, por exemplo), o Claude
Code pode pedir para aprovar o comando do Ronda. Por isso, quando você fizer uma pergunta à pessoa, diga na mesma
mensagem que isso pode acontecer e o que aprovar (o comando `node "<pasta do plugin>/src/cli.ts" *`, com o caminho
escrito por extenso). O Ronda nunca tenta driblar as proteções do Claude Code: se um comando for bloqueado, diga à
pessoa, numa linha, o que aprovar e por quê (ex.: "é o Ronda lendo as migrations; ele não escreve fora de
`.ronda/`"), não tente outro caminho e siga com o que dá.

**Pedido de inspeção (uma área, o projeto inteiro, "procura furo"):** siga
`${CLAUDE_PLUGIN_ROOT}/skills/ronda/INSPECIONAR.md` do começo ao fim, sem pular passo.

**Pedido de conserto ("conserta os achados", "aplica o conserto do F-NNN"):** siga
`${CLAUDE_PLUGIN_ROOT}/skills/ronda/CONSERTAR.md` do começo ao fim, sem pular passo. Nenhum nível mescla.

**O conserto em outra sessão** ("gera o brief", "vou consertar num card") **e a volta** ("/ronda fechar F-NNN",
"consertaram o F-002", "a PR do conserto entrou"): a seção 7 do `CONSERTAR.md`. O brief é o texto que qualquer
sessão do Claude Code executa sozinha; na volta, o `reteste` refaz a prova e o `fechar --reteste` fecha.

**Pedido sobre o que está no ar ("confere o que está no ar", "sobe o laboratório", "o furo ainda está no
ar?", "configura o laboratório"):** siga `${CLAUDE_PLUGIN_ROOT}/skills/ronda/LABORATORIO.md` do começo ao fim,
sem pular passo. Nunca aponte para a produção: o laboratório é local, com o código do ar e os dados de teste.

**Rodada automática, agenda ou pendência** ("Ronda: rode a rodada automática", "liga a agenda", "nível 4",
"responde a P-NNN"): siga `${CLAUDE_PLUGIN_ROOT}/skills/ronda/AUTOMATICO.md`. A rodada automática começa pelo
`agenda gatilho` e, se ele disser que nada mudou, termina ali, sem mais nada. Ela nunca para esperando
resposta: a dúvida vai para a caixa de pendências.

**Antes de julgar qualquer resultado, leia `${CLAUDE_PLUGIN_ROOT}/skills/ronda/JUIZ.md`** (as 12 regras do completo, a 13ª do modo rápido e os
quatro vereditos). Para saber o que procurar e como consertar, o catálogo está em
`${CLAUDE_PLUGIN_ROOT}/catalogo/`: comece pelo `_COMO-USAR.md`; cada classe traz como provar, como consertar e
como provar que fechou. O projeto tem também o seu catálogo, em `.ronda/catalogo/` (abaixo); a inspeção lê os
dois.

## O catálogo do projeto é do projeto

O catálogo do Ronda é fixo: muda só pelos mantenedores do plugin, no repositório dele. Quem aprende é o
projeto. Cada inspeção pergunta "o que esta rodada ensinou?" e guarda a resposta em `<projeto>/.ronda/catalogo/`:
o aprendizado de uma classe que já existe entra direto (uma linha datada, que o relatório cita), e uma classe
nova, só com um furo provado que nenhuma classe cobre, vai para a caixa de pendências e só entra com a
aprovação da pessoa. Seja proativo em achar o que é novo neste sistema, mas siga as quatro condições do
`_COMO-USAR.md`.

Esse catálogo fica no repositório do projeto, versionado com o resto do perfil, e é dele: **nada é enviado a
lugar nenhum**, nem ao Ronda, nem aos mantenedores, nem a outro projeto. Nunca proponha mandar uma classe do
projeto para o plugin; se a pessoa quiser melhorar o Ronda para todos, ela abre uma contribuição no
repositório do Ronda por conta dela.

## O que já funciona

- O que está no ar (o primeiro comando de todo `/ronda`): `producao` (descobre a branch de produção sem perguntar, faz
  o `git fetch` dela, tira o código de `<remoto>/<branch>` para `.ronda/dados/producao/codigo/`, lê de novo se a
  produção andou e diz as áreas desatualizadas e, com o Supabase CLI já ligado ao projeto, as migrations da branch
  que o ar ainda não tem), `producao ver` e `producao descobrir` (refaz a descoberta). `rapido ler`, `areas
  propor` e `rapido provar` também leem pela produção. `achado correcao F-NNN --commit <commit>` registra o commit da
  correção: o painel mostra "corrigida no código, aguardando publicação" até ele chegar à branch de produção (por
  merge ou squash), e "corrigida" depois.
- Mapa por áreas (o primeiro passo, no `RAPIDO.md`): `areas propor` (lê o repositório e grava o rascunho das
  áreas pelos módulos do app, mais o `projeto-inteiro`), `areas gravar` (confere o rascunho que você ajustou com
  os nomes das telas e grava o mapa, na ordem sugerida pelo risco), `areas ver`, `areas aprovar --por <quem>`,
  `areas comecar <área> --por <quem>` (o sim para AQUELA área), `areas pistas <área>`, `areas julgar <área>
  --arquivo <json>` (cada pista vira vulnerabilidade confirmada pelo código, suspeita forte, ou é descartada com o
  motivo) e `areas
  fechar <área>` (a área fica olhada pelo código). Tudo em `.ronda/dados/areas/`.
- Modo rápido (o roteiro está em `RAPIDO.md`; não precisa do `supabase/config.toml` nem de Docker): `ambiente`
  (Node, Docker, Supabase CLI, o Supabase local de pé, e qual modo roda), `rapido ler` (as SUSPEITAS do código, cada
  uma com a classe, o motivo e como provar; no fim, o texto da autorização, se ela ainda não existe para aquele
  endereço), `rapido aprovar --por <quem>` (a autorização da comprovação, uma vez só, gravada com a data e o
  host; vale para as rodadas seguintes), `rapido plano` ("vou fazer N leituras sem login em <host>"), `rapido
  provar` (a leitura sem login; o que vazou vira achado `provado de fora`; `plano` e `provar` aceitam `--area
  <área>`, só os objetos dela), `rapido reteste [F-NNN ...]` e `rapido publico <objeto> --motivo --por` (público
  de propósito, no perfil).
- Suspeita forte que não pôde ser comprovada: `achado suspeita --alvo <objeto> --perigo <...> --nota <o que o
  código mostra> [--motivo] [--area] [--atacante]` (vale sem o perfil): a vulnerabilidade que a comprovação não
  pôde confirmar porque o Claude a bloqueou. A comprovação que vier depois a sobe de nível. (A suspeita forte do
  julgamento de uma área nasce no `areas julgar`.)

Todo comando é `node "${CLAUDE_PLUGIN_ROOT}/src/cli.ts" <comando> --projeto <pasta do projeto>` (sem
`--projeto`, vale a pasta atual). No completo, a pasta precisa ter `supabase/config.toml` e o Supabase local de pé; as portas
vêm do config.toml e as chaves do `supabase status`. Tudo o que o Ronda grava fica em `<projeto>/.ronda/dados/`,
fora do git do projeto.

- Versão e ajuda: `versao`, `ajuda`.
- Iniciar: o roteiro está em `INICIAR.md`. Usa `descobrir` (os fatos do projeto, só leitura, gravados em
  `.ronda/dados/descoberta.json`: config.toml, tabelas, chaves, policies, funções, gatilhos, buckets, Edges,
  pastas do app e git) e `perfil conferir|ver` (a forma do perfil, a coerência com o cenário e os nomes no
  banco local; `ver` mostra o perfil em texto para a pessoa aprovar).
- Cenário: `cenario criar|conferir|apagar`. Roda o que o perfil declara em `.ronda/cenario.json` (contas de
  teste, marcas, canários e o SQL de criar e apagar). `conferir` é o controle positivo: cada conta entra e a
  dona de cada canário o lê pela API; com `.ronda/perfil.json`, confere o perfil também. Sem o cenário, rode o
  `iniciar`; não escreva cenário fora dele.
- Prova: `req --area <área> --como <conta|sem-login> <MÉTODO> <caminho>` manda à API local e grava a evidência
  (pedido, resposta, curl, as linhas de antes de cada PATCH/PUT/DELETE; nenhum token). O caminho aceita as
  marcas do cenário (`{{empresa_a}}`). Toda requisição de prova passa por aqui; nunca curl à mão. A conta
  recém-cadastrada é `--como nova`, o upload ao Storage é `--arquivo` (ou `--campo` para formulário
  multipart), no `--repetir` cada envio leva os valores dele com `{{n}}` e `{{email_novo}}`, e o token de
  parceiro que o cenário declara vai com `--autorizacao <nome>` (o `_COMO-USAR.md` do catálogo diz como).
- Lote para o que fala com fora: o `req` recusa o `--repetir` num alvo que chama serviço de fora sem a
  aprovação do dia e deixa a pendência na caixa. Com o sim da pessoa: `aprovar lote <alvo> --vezes N --por
  "<quem aprovou>"` (`aprovar ver` mostra as de hoje).
- Realtime: `canal --area <área> --como <dona> --como <atacante> (--tabela <t> [--filtro] | --topico <nome>
  [--privado]) [--provocar-como <conta> (<MÉTODO> <caminho> [--body] | --presenca <json>)]` é o `req` do
  Realtime: as contas ouvem juntas o WebSocket local, a provocação acontece no meio da janela, e sai uma
  evidência por conta (a da dona é o controle, a do atacante o ataque). O jeito está em
  `catalogo/realtime-sem-autorizacao.md`.
- Achados: `achado novo --area --alvo --atacante --perigo --nota [--titulo --descricao --risco --corrigir --causa
  --objeto]` (o texto do painel: a camada de quem não é técnico e a causa técnica), `achado muda F-NNN --nota [...]`,
  `achado ver [F-NNN]`. Nunca edite o `achados.json` à mão.
- Fechar: `fechar --area <área> [--dia AAAA-MM-DD]` confere a forma da rodada (`_rodada.json` na pasta das
  evidências do dia e o relatório em `.ronda/dados/relatorios/`), recusa vazou sem achado, grava o registro e faz
  o reteste. As regras de julgar estão em `JUIZ.md`.
- `token`: as chaves e os logins do cenário, para a pessoa refazer os curls das evidências no terminal.
- Inspeção: o roteiro está em `INSPECIONAR.md`. Usa `mapa [--area <área>]` (o que cada área expõe, por risco,
  com os sinais e as classes do catálogo que valem olhar; sem `--area`, todas, o que nenhuma área cobre e as
  classes do projeto inteiro), `varredura --area <área> | --sem-area | --sem-login` (a listagem em massa, só
  por GET: saem candidatos, que o `req` prova), `pista abrir|lista|fechar` (o cenário montado de novo para
  cada inspeção que corre ao mesmo tempo, com empresas, contas e canários próprios; `--pista N` em `req`,
  `varredura`, `token`, `cenario`, `exclusivo` e `fechar`) e `exclusivo pegar|soltar|ver [--pista N]` (a janela
  do que é do projeto inteiro: enquanto uma pista está com ela, as outras esperam). O projeto inteiro roda as
  áreas ao mesmo tempo, um subagente por pista.
- Conserto: o roteiro está em `CONSERTAR.md`. Usa `conserto refazer [F-NNN ...]` (refaz o controle, o ataque e
  o desfazer de cada achado e toda prova `protegido` que existia, e escreve o rascunho da prova para você
  julgar) e `conserto provar` (confere a prova julgada e o código do conserto e marca como `corrigido` o que
  fechou, com o antes e o depois). `corrigido` só o `conserto provar` marca; `fechado`, só o reteste do `fechar`,
  depois que o conserto entra na base.
- Laboratório do ar: o roteiro está em `LABORATORIO.md`. Usa `lab subir [--commit <ref>]` (o código do commit
  no ar num 2º Supabase local, com portas e project_id próprios e o cenário de teste), `lab situacao`,
  `lab parar` (derruba só ele) e `lab reteste [F-NNN ...]` (refaz contra o ar a prova de cada achado e escreve
  o rascunho da rodada do ar). Com `--lab`, `mapa`, `descobrir`, `varredura`, `req`, `canal`, `cenario`, `token`,
  `exclusivo`, `achado` e `fechar` falam com o laboratório; o `fechar --lab` grava o "no ar" de cada achado
  (vazou ou recusado, com o commit) sem mudar o estado do código.
- Brief de conserto: `conserto brief [F-NNN ...] [--causa]` grava em `.ronda/dados/briefs/` (`F-NNN.md`, ou
  `causa-<nome>.md` com `--causa`) e imprime o texto para colar numa sessão que não conhece o Ronda: o furo, onde
  está, a prova, quem precisa continuar conseguindo, o conserto do catálogo, as regras da casa e o comando que
  confere. O brief de cada achado aberto: `.ronda/dados/briefs/_indice.json` diz o arquivo, e o painel mostra.
- Reteste: `reteste [F-NNN ...]` refaz a prova dos achados (e as provas protegido de hoje) depois de um conserto
  feito fora e escreve o rascunho `_reteste.json` para você julgar; `fechar --area <área> --reteste` fecha. O
  achado aberto só fecha quando o código testado está na `base` do perfil.
- Situação: `situacao [--abrir]` grava e abre `.ronda/dados/situacao.html`, o painel "Segurança do sistema" para
  quem não é especialista: no topo, o selo do nível (1, Leitura do código; 2, Comprovação, com a autorização
  gravada ou o completo), que abre a explicação dos níveis sem script, a caixa de pendências, os totais de
  vulnerabilidades abertas por gravidade e "N de M áreas inspecionadas"; depois uma área por bloco (as mais graves
  primeiro), com o status (Vulnerável, Com suspeitas, Sem vulnerabilidades, Em inspeção, Não inspecionada) e,
  dentro, cada vulnerabilidade em duas camadas: Descrição, Risco e Como corrigir; e, fechados, os Detalhes técnicos
  (objetos, causa, comprovação, o curl com as chaves como variáveis e a resposta mascarada, o brief). A suspeita
  forte fica na seção "Suspeitas" da área, fora da contagem, com o que falta para comprovar; ponto sem julgamento
  só aparece como "N pontos para analisar". No fim da área, a frase para pedir ao Claude Code. Lê só
  `.ronda/dados/`.
- Rodada automática: o roteiro está em `AUTOMATICO.md`. Usa `agenda gatilho` (só abre a rodada se algo mudou:
  o commit, as migrations, o config.toml, um conserto que entrou na base, uma resposta na caixa; diz as áreas
  para olhar; sem mudança sai 9 em segundos), `agenda fim --resumo` (guarda o que a rodada viu) e `agenda ver`
  (a agenda do perfil e como registrá-la: tarefa do app Claude, `/loop` ou o agendador do sistema).
- Pistas: o cenário nasce no `iniciar` com o marcador `{{pista}}` nos ids, nos e-mails e nos canários; o
  motor o troca pelo número da pista. Perfil sem o marcador segue com uma pista só (a inspeção pega o exclusivo
  inteira, como antes).
- Catálogo: `catalogo lista` (as duas camadas, os aprendizados, as propostas e os tipos de furo fora do
  catálogo), `catalogo ver <classe>` (a página e o que o projeto aprendeu dela), `catalogo aprender` (uma linha
  datada no anexo da classe) e `catalogo propor` (a classe nova, com prova, vai para a caixa; a resposta
  "aprovar" da pessoa a grava em `.ronda/catalogo/`). Nunca grave em `.ronda/catalogo/` à mão.
- Caixa de pendências: `pendencia nova --titulo <pergunta> [--tipo decisao|duvida|revisar|aviso] [--opcao]...
  [--padrao] [--area] [--achado F-NNN]...`, `pendencia lista`, `pendencia responder P-NNN --resposta`,
  `pendencia resolver P-NNN --nota`. Nunca edite o `pendencias.json` à mão.

Precisa do Node 24 ou mais novo. Se o comando falhar por versão, diga isso à pessoa.

## O que vem, em ordem

1. O laboratório pela agenda: a rodada automática sobe o laboratório, retesta contra o ar e o derruba sozinha quando o ar andar.

## Regras que já valem

- O Ronda só fala com o que está na máquina (banco, API e e-mail locais), com três exceções: o `git fetch` da
  branch de produção no remoto do próprio repositório (só leitura, pelo git e pelas credenciais que a pessoa já
  usa, sem pedir senha); o `supabase migration list --linked`, só se o Supabase CLI já está ligado ao projeto; e,
  no modo rápido, com a autorização da pessoa, a leitura sem login do próprio projeto hospedado que o repositório
  declara, só com a chave pública, só leitura e com um teto pequeno de pedidos. Nunca escreva, cadastre ou faça
  login na produção.
- Teste de invasão, exploit, varredura de sistema de terceiros, carga e adivinhar senha ficam fora do Ronda.
- Nunca peça chave de produção. A chave pública vem do repositório; a secreta e a service_role nunca.
