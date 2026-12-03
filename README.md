# Ronda

Inspeção de segurança de projetos Supabase dentro do Claude Code. O Ronda acha o furo, **prova** no ambiente
local (o dono do dado consegue, o atacante também consegue = vazou), propõe o conserto no código do projeto,
deixa o Claude da pessoa consertar e prova de novo que fechou sem quebrar quem tem direito.

Só roda contra o que está na máquina: banco, API e e-mail do Supabase local. Nunca fala com a produção.

**Estado: etapa 5 (automação).** Num projeto novo, o Ronda descobre como ele se organiza, pergunta o mínimo e
monta sozinho o perfil e o cenário de teste; depois inspeciona uma área ou o projeto inteiro, acha sozinho o que
testar e prova cada furo com evidência; conserta no código do projeto, até onde o nível de automação deixa,
provando que fechou sem quebrar quem tem direito; e, no nível 4, faz isso sozinho pela agenda, só quando algo
mudou, deixando numa caixa de pendências o que só a pessoa decide.

## Começar num projeto

Com o Supabase local do projeto de pé, abra o Claude Code na pasta do projeto e peça "/ronda iniciar". O
Claude roda o `descobrir`, propõe a empresa, os papéis e as áreas, faz de 3 a 6 perguntas (cada uma com um
padrão, se você não quiser responder), escreve o cenário com duas empresas de teste, cria e confere até ficar
verde e mostra o perfil para você aprovar. Fica tudo em `<projeto>/.ronda/`:

| Arquivo | O que é |
| --- | --- |
| `perfil.json` | empresa, papéis, áreas, como saber o que está no ar, nível de automação (1 a 4, padrão 2), onde o conserto chega, onde ficam os dados, serviços de fora |
| `PERFIL.md` | as regras da casa, em texto |
| `cenario.json` e `cenario/*.sql` | as contas de teste (uma de cada papel em cada empresa), as marcas, os canários e o SQL de criar e apagar |
| `dados/` | o que o Ronda grava nesta máquina (descoberta, evidências, achados); fica fora do git |

## Inspecionar

Com o perfil pronto, peça "/ronda inspeciona o projeto inteiro" (ou "inspeciona a área X"). O Claude segue o
roteiro da skill (`skills/ronda/INSPECIONAR.md`): pega o exclusivo, lê o mapa de cada área, roda a varredura,
prova cada candidato e cada classe do catálogo que vale com o `req` (controle e ataque), registra cada vazou
como achado F-NNN, escreve o relatório e fecha a rodada. O que nenhuma área cobre e o que é do projeto inteiro
(o Auth, o segredo no app, o Realtime) vão numa rodada `projeto-inteiro`.

## Consertar

Com achados abertos, peça "/ronda conserta os achados". O Claude segue `skills/ronda/CONSERTAR.md`, até onde o
nível de automação do perfil deixa: no 1, só escreve a proposta; no 2 (padrão), cria uma branch local a partir da
base do perfil, escreve o conserto numa migration nova (nunca muda uma que já existe), aplica no Supabase local,
commita e prova; no 3, também sobe a branch e abre a PR em rascunho. Nenhum nível mescla.

A prova: `conserto refazer` repete o mesmo ataque, o mesmo controle e toda prova `protegido` que já existia; o
Claude julga cada um; `conserto provar` confere e só então o achado vira `corrigido`, com as evidências de antes
e de depois ligadas. Ataque fechado com o controle quebrado é conserto ruim, não fechado. O achado fica `fechado`
no reteste de uma inspeção depois que a branch entra na base.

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

## Precisa de

- Node 24 ou mais novo (roda o TypeScript direto, sem etapa de build)
- Supabase CLI e Docker, com o Supabase local do projeto de pé

## Instalar

Numa máquina, uma vez:

```sh
git clone <este repositório> ronda
cd ronda && npm install
claude plugin marketplace add <pasta do ronda>
claude plugin install ronda@ronda
```

Para testar sem instalar, abra o Claude Code com `claude --plugin-dir <pasta do ronda>`.

## Comandos

```sh
node src/cli.ts <comando> --projeto <pasta do projeto>   # sem --projeto, vale a pasta atual
```

A pasta do projeto tem o `supabase/config.toml`: as portas da API, do banco e do e-mail vêm dele, e as chaves do
Supabase local vêm do `supabase status`. Toda URL passa pela trava de só-local antes de abrir conexão, e o banco
abre em transação só de leitura (quem escreve no banco é só o cenário). O que o Ronda grava fica em
`<projeto>/.ronda/dados/` (evidências, achados, registros, logins guardados), e o `.ronda/.gitignore` o deixa fora
do git do projeto.

| Comando | O que faz |
| --- | --- |
| `descobrir [--json]` | os fatos do projeto para o perfil, só leitura: portas e serviços do config.toml, tabelas com colunas, chaves e grants, a empresa e o vínculo candidatos (com a evidência), policies, funções, gatilhos, buckets, Edges, pastas do app e git. Grava `.ronda/dados/descoberta.json` |
| `perfil conferir\|ver` | confere o `perfil.json` e o `PERFIL.md` (forma, coerência com o cenário, nomes que existem no banco local); `ver` mostra o perfil em texto |
| `cenario criar\|conferir\|apagar` | o cenário que o perfil declara em `.ronda/cenario.json` (contas de teste, marcas, canários, SQL de criar e apagar). `conferir` prova pela API que a dona de cada canário o lê e, com o `perfil.json`, confere o perfil também |
| `mapa [--area <área>] [--json]` | o que cada área expõe, por risco (tabelas, policies, funções, grants, gatilhos, Edges, buckets), com os sinais e as classes do catálogo que valem olhar; sem `--area`, todas as áreas, o que nenhuma cobre e as classes do projeto inteiro. Triagem, nunca veredito |
| `varredura --area <área> \| --sem-area \| --sem-login [--como <conta>]` | a listagem em massa, só por GET: a leitura cruzada da área (a dona da A como controle; sem login, a B e o papel externo da A como atacantes) ou o anon no projeto inteiro. Saem candidatos, que o `req` prova; a lista vai para `.ronda/dados/varredura/` |
| `exclusivo pegar --para <o quê> \| soltar \| ver` | uma inspeção por projeto de cada vez (o cenário é um só); vence sozinho em 60 minutos |
| `req --area <área> --como <conta\|sem-login\|nova> <MÉTODO> <caminho>` | manda à API local e grava a evidência numerada do dia: pedido, resposta, curl, as linhas de antes de cada PATCH/PUT/DELETE, nenhum token. Aceita `--body`, `--body-arquivo`, `--arquivo` (sobe ao Storage; a evidência guarda nome, tamanho e tipo), `--header`, `--rotulo`, `--sessao-nova`, `--repetir N [--paralelo]` e as marcas do cenário (`{{empresa_a}}`). `{{email_novo}}` cadastra uma conta nova e `--como nova` manda como ela; o `cenario apagar` a tira |
| `achado novo\|muda\|ver` | o registro dos achados F-NNN, com trava entre processos |
| `fechar --area <área> [--dia]` | confere a forma da rodada e do relatório, recusa vazou sem achado, grava o registro e faz o reteste |
| `conserto refazer [F-NNN ...]` | depois do conserto aplicado e commitado: refaz o controle, o ataque e o desfazer de cada achado e toda prova `protegido` que existia, e escreve o rascunho da prova em `.ronda/dados/consertos/<dia>/_conserto.json` |
| `conserto provar [--dia]` | confere a prova julgada (a mesma requisição, depois do commit, sem regressão) e o código do conserto (migration nova, commitada, aplicada no banco local, numa branch que não é a base, sem apagar tabela nem abrir tudo); o que fechou vira `corrigido`. Saída 6 recusado, 8 nem tudo fechou |
| `situacao [--abrir]` | a página local da situação em `.ronda/dados/situacao.html` (sem rede): a caixa de pendências no topo, estou seguro?, o placar por área do perfil, os achados abertos por perigo com o conserto proposto, os fechados e o caminho até as evidências |
| `agenda gatilho [--so-olhar] [--json]` | a rodada automática (nível 4) só trabalha se algo mudou desde a última: diz o que mudou, as áreas para olhar e o estado da árvore, e pega o exclusivo; sem mudança, ou com o Supabase local desligado, sai 9 em segundos |
| `agenda fim --resumo <texto> [--parou <motivo>]` | fecha a rodada: o que ela viu vira a régua do próximo gatilho (a que parou é refeita) |
| `agenda ver` | a agenda do perfil, as últimas rodadas e como registrar (app Claude, `/loop`, ou o script do agendador do sistema em `.ronda/dados/agenda/`) |
| `pendencia nova\|lista\|responder\|resolver` | a caixa de pendências: a rodada guarda a pergunta (`--tipo decisao\|duvida\|revisar\|aviso`, `--opcao`, `--padrao`, `--area`, `--achado`), a pessoa responde (o texto ou o número da opção), a rodada seguinte resolve dizendo o que fez |
| `token` | `ANON_KEY` e `TOKEN_<CONTA>` prontos para `eval`, para refazer os curls das evidências |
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
