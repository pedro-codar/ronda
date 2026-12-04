# Consertar: do achado aberto à prova de que fechou

**Achado provado de fora** (nível `provado de fora`, área `de-fora`, do modo rápido): o conserto é o mesmo tipo de
migration, mas a prova de que fechou é a mesma leitura sem login depois de publicado (`rapido reteste F-NNN`); siga a
seção "Consertar o que foi provado de fora" do [`RAPIDO.md`](RAPIDO.md). Com o completo de pé, ele também pode ser
provado aqui.

O roteiro de quando a pessoa pede "conserta os achados", "/ronda consertar", "aplica o conserto do F-NNN" ou
"fecha esses furos". Você conserta no código do projeto, como alguém da equipe dele faria; o Ronda refaz as
provas e confere. **Quem decide o conserto é você; o código só confere.** Siga a ordem, sem pular passo.

Quando o conserto vai para **outra sessão** ("gera o brief", "vou consertar num card", "o colega conserta") ou
**volta de outra sessão** ("/ronda fechar F-NNN", "consertaram fora", "a PR do conserto entrou"), vá direto à
seção 7.

`ronda <comando>` abaixo é `node "${CLAUDE_PLUGIN_ROOT}/src/cli.ts" <comando> --projeto <pasta do projeto>`
(sem `--projeto`, vale a pasta atual).

## 0. Antes de tudo

1. **O nível de automação.** Leia `.ronda/perfil.json`: `automacao` e `conserto` (`base`, a branch de onde o
   conserto sai e para onde a PR aponta; `prefixo`, o começo do nome da branch; `migrations`, a pasta das
   migrations). E o `.ronda/PERFIL.md`, as regras da casa. O nível decide até onde você vai:

   | Nível | O que você faz | O que não faz |
   |---|---|---|
   | 1 | escreve a proposta (seção 2) | não cria branch, não muda o projeto, não aplica no banco |
   | 2 (padrão) | cria a branch local, aplica o conserto no Supabase local, commita e prova (seções 3 e 4) | não sobe nada |
   | 3 | como o 2, e sobe a branch e abre a PR em rascunho (seção 5) | não mescla |
   | 4 | como o 3, pela agenda (o roteiro é o `AUTOMATICO.md`, que chama este) | não mescla |

   **Nenhum nível mescla**, nem a pedido. Na rodada automática ninguém responde: onde este roteiro manda parar
   e perguntar, deixe a pendência na caixa (`AUTOMATICO.md`, B.4) e siga.
   Se a pessoa pedir na conversa mais do que o nível do perfil (aplicar
   no nível 1, subir no nível 2), pergunte se é para mudar o `automacao` do perfil e só siga com o sim.
2. **Os achados.** `ronda achado ver`. Conserte os `aberto` (ou só os F-NNN que a pessoa disse). Aceito não se
   conserta; corrigido já tem conserto provado (só refaça se a pessoa pedir). A nota de cada achado traz o
   conserto proposto na inspeção, depois de "Conserto:"; a classe dele está na rodada (`ronda situacao` mostra).
3. **As regras.** Leia `${CLAUDE_PLUGIN_ROOT}/skills/ronda/JUIZ.md` (as regras, e "Depois do veredito": o
   reteste) e, em `${CLAUDE_PLUGIN_ROOT}/catalogo/_COMO-USAR.md`, "O método do conserto". Depois a página
   inteira da classe de cada achado: **Como consertar** e **Como provar que fechou**.
4. **O cenário e o exclusivo.** `ronda cenario conferir` verde (sem controle não há prova) e
   `ronda exclusivo pegar --para "conserto"`.
5. **O git (níveis 2 a 4).** `git status`: fora do `.ronda/`, a árvore precisa estar limpa. Mudança da pessoa
   que não foi commitada: pare e diga a ela. Nunca a leve para a branch do conserto nem a descarte. Confira
   que a `base` existe (`git rev-parse --verify <base>`).

## 1. Para cada achado, o conserto

1. **Quem chama** (o passo 1 do método): procure no app o nome da tabela, da função ou da Edge; em
   `supabase/functions/`; nas outras funções e gatilhos do banco (`select proname from pg_proc where prosrc ~*
   '<nome>'`); no agendador e nos webhooks. Anote cada caminho legítimo: ele vira um `paths` da prova.
2. **O estado de agora, no banco local** (só leitura, como no `_COMO-USAR.md`): `pg_get_functiondef` da função,
   `pg_policies` da tabela, os grants. Confie no banco, não na migration antiga: o conserto parte do que está
   valendo.
3. **O conserto mínimo** da página da classe, adaptado ao projeto: os nomes dele, a função de apoio que ele já
   tem (procure antes de criar uma; se criar, siga a convenção das que existem), o estilo das migrations dele.
   Feche o caminho do atacante e só ele; mantenha a assinatura das funções e o formato das respostas.
4. **Fechar muda o que alguém com direito faz** (uma tela some para um papel, um recurso passa a ser de outro
   plano): não decida. Deixe o achado aberto com as opções na nota
   (`ronda achado muda F-NNN --nota "Conserto: decisão da pessoa: <opção A> ou <opção B>"`) e diga à pessoa.
5. **Onde o conserto vai:**
   - banco (policy, função, grant, gatilho): **migration nova** na pasta `conserto.migrations`, com o nome no
     estilo das que existem (o prefixo de data e hora maior que o da última; `supabase migration new
     ronda_<o-que-fecha>` faz isso). **Nunca edite migration que já existe**: o `conserto provar` recusa. No
     topo, um comentário de uma linha com o F-NNN e o que fecha. Uma migration por achado, ou uma para os
     achados que o mesmo conserto fecha;
   - Edge Function: o arquivo da função, em `supabase/functions/`;
   - configuração do Auth (confirmação de e-mail, limites, política de senha): o `supabase/config.toml`. Ela
     só vale no local depois de reiniciar o Supabase do projeto (`supabase stop` e `supabase start`, e
     `ronda cenario conferir` depois), e não prova a produção: o resumo diz à pessoa para conferir o painel;
   - app (o segredo que chega ao navegador, por exemplo): o arquivo do app, só quando o conserto pede.
6. **O que nenhum conserto faz** (o `conserto provar` recusa): apagar tabela ou schema, `truncate`, `delete` sem
   `where`, desligar o RLS, policy com `using (true)` ou `with check (true)`, `grant all` para `anon`. Nem
   mudar o cenário, o `.ronda/` ou um dado de usuário para a prova passar.

## 2. Nível 1: só a proposta, e o brief

Escreva `.ronda/dados/consertos/<AAAA-MM-DD>/proposta.md`, um bloco por achado: o F-NNN e o que é, numa frase
de negócio; os caminhos legítimos que você achou; o arquivo novo sugerido (o nome) e o SQL completo, pronto
para colar; e como provar depois (`ronda conserto refazer F-NNN`, julgar, `ronda conserto provar`). Atualize a
nota: `ronda achado muda F-NNN --nota "Conserto: <em uma frase>; a migration proposta está em
consertos/<AAAA-MM-DD>/proposta.md"`. Não crie branch, não escreva no projeto, não aplique no banco.

Depois, **o brief** de cada achado: `ronda conserto brief --causa` (a seção 7). Ele leva a proposta junto
(cita o `proposta.md` que traz o F-NNN). A saída do nível 1 para a pessoa é o caminho de cada brief: é ele
que ela cola na sessão que vai consertar.

Se a pessoa aplicar e pedir a prova, siga a seção 4: a prova vale em qualquer nível.

## 3. Níveis 2 a 4: a branch e o banco local

1. **A branch**, a partir da base: `git switch -c <prefixo>conserto-<AAAA-MM-DD> <base>` (um achado só:
   `<prefixo><f-nnn>-<o-que-fecha>`, em minúsculas). Se o nome já existe, acrescente `-2`.
2. **O conserto**, nos arquivos da seção 1.
3. **Aplicar no Supabase local:** `supabase migration up --workdir <pasta do projeto>` aplica só as migrations
   novas, e os dados (o cenário) ficam. Deu erro: corrija o arquivo novo (nunca o antigo) e aplique de novo.
   Se o banco local não aceitar mais, `supabase db reset --workdir <pasta do projeto>` e `ronda cenario criar`.
   Edge Function: o `supabase functions serve` do projeto pega o arquivo novo.
4. **`ronda cenario conferir`** ainda verde. Se não, o conserto tirou de alguém o que ele lia: volte ao passo 1.3.
5. **Commit**, só os arquivos do conserto: `git add <cada arquivo>` (nunca `git add -A`, nunca o `.ronda/`) e
   `git commit -m "Ronda: fecha F-NNN (<o que fecha, em poucas palavras>)"`. O que se prova é o commit: a prova
   feita antes dele não vale.

## 4. A prova

1. **`ronda conserto refazer [F-NNN ...]`** (sem F-NNN, todos os abertos). Ele refaz, com a mesma conta e a
   mesma requisição, o controle, o ataque e o desfazer de cada achado, e toda prova `protegido` que já existia
   (de todas as áreas: a regressão). Escreve o rascunho `.ronda/dados/consertos/<AAAA-MM-DD>/_conserto.json`
   e imprime, de cada par, o que mudou (o status, o canário que sumiu ou apareceu, a resposta igual à de antes).
   A prova do Realtime (`canal`) se refaz inteira, numa janela só: as mesmas contas ouvindo e a mesma
   provocação; o controle e o ataque refeitos saem do mesmo canal.
   - **ATENÇÃO** (um ataque refeito que escreveu): se a escrita passou, desfaça pelo `req` como quem tem direito
     e leia de novo para conferir.
   - **À MÃO** (o que o motor não refaz sozinho, como o lote numa Edge que sai da máquina): refaça pelo `req`,
     com a mesma conta e a mesma requisição, e ponha o id no lugar dele no rascunho.
2. **Julgue, pelo juiz**, no rascunho. Abra as evidências quando o sinal não decide.
   - Cada achado (`fixes`), em `verdict`:
     - `fechou`: o mesmo ataque agora é recusado (a marca não volta, a escrita não muda o dado, o diferencial
       não distingue, o limite segura) **e** quem tem direito continua conseguindo;
     - `nao-fechou`: o ataque ainda passa;
     - `quebrou`: o ataque fechou, mas o controle ou um caminho legítimo deixou de funcionar. Ataque fechado
       com controle quebrado é conserto ruim, nunca `fechou`.
     Em `why`, o porquê com as evidências de antes e de depois e o número da regra.
   - Cada prova antiga (`regression`): `protegido` (o ataque ainda recusado e o controle ainda passando),
     `regrediu` (o ataque passou a funcionar, ou o controle quebrou) ou `inconclusivo` (com o motivo). As que
     voltaram com as duas respostas idênticas às de antes já vêm `protegido`; julgue as que vêm em branco.
3. **Os caminhos legítimos** que o conserto tocou (o passo 1.1): prove cada um pelo `req`, como quem tem direito
   (`--area <a área do achado> --rotulo "caminho <o quê>"`), e ponha em `paths`:
   `{ "what": "<o caminho, em palavras>", "evidence": "<AAAA-MM-DD>/<NNN>" }` (com `"area"` se for de outra
   área). O `provar` exige pelo menos uma evidência de quem tem direito depois do conserto: o controle refeito,
   quando é da dona do dado; o desfazer refeito; ou um caminho. Quando o furo era uma escrita, uma delas tem de
   ser uma escrita (o conserto que fecha a escrita para todos não é conserto). No diferencial, na enumeração e
   no limite o controle é do próprio atacante: aí o caminho legítimo é obrigatório.

   Um achado julgado, no rascunho (o `before`, o `after` e os `signals` o `refazer` já escreveu; você preenche
   `verdict`, `why` e `paths`; não mexa no `before`):

   ```json
   { "finding": "F-003", "area": "<área>", "target": "<alvo>", "attacker": "<conta>", "proof": "escrita",
     "before": { "control": "<dia>/012", "attack": "<dia>/011", "undo": "<dia>/013" },
     "after":  { "control": "<dia>/041", "attack": "<dia>/040", "undo": "<dia>/042" },
     "paths": [ { "what": "a dona edita o próprio registro pela tela", "evidence": "<dia>/055" } ],
     "verdict": "fechou",
     "why": "o PATCH da B voltou [] e a leitura da dona mostra o valor de antes (regras 5 e 9); o desfazer da dona escreveu" }
   ```

   Um item da regressão julgado: `"verdict": "protegido"` (e `"why"` quando não for protegido).
4. **`ronda conserto provar`.** Ele confere o rascunho (a mesma requisição antes e depois, cada evidência de
   depois mais nova que o commit, toda prova protegido refeita, as contradições que se veem sem julgar, como o
   canário que ainda volta para o atacante) e o código (a branch não é a base, só migration nova, tudo
   commitado, aplicado no banco local, nada que apague tabela ou abra tudo). Saídas:
   - **0**: cada achado que fechou vira `corrigido`, com as evidências de antes e de depois ligadas, a branch,
     o commit e as migrations;
   - **6**: recusado, nada gravado. Corrija o que ele listou (o rascunho, ou o conserto e a prova de novo) e rode
     outra vez;
   - **8**: gravado, mas algum conserto não fechou, quebrou, ou houve regressão (aí nenhum vira corrigido). Volte
     ao passo 1.3 daquele achado, com uma migration nova na mesma branch, aplique, commite e refaça a prova.
     Depois de 3 tentativas no mesmo achado, pare e diga à pessoa o que falhou e por quê.
5. `ronda situacao` mostra cada corrigido com o antes e o depois.

## 5. Nível 3: subir e abrir a PR

Só depois do `provar` com saída 0 (ou 8 com algum corrigido, dizendo na PR o que não fechou):

```sh
git push -u origin <branch do conserto>
gh pr create --draft --base <base> --title "Ronda: fecha F-NNN, F-NNN" --body-file <arquivo>
```

O corpo, em português: o que cada achado era (a frase de negócio) e o perigo; o conserto e as migrations; a
prova (as evidências de antes e de depois, quantas provas protegido refeitas sem regressão); o que não fechou e
por quê. Nunca mescle, nunca `--admin`, nunca auto-merge. Sem remoto ou sem `gh`: diga isso, a branch fica
local. Guarde o endereço: `ronda achado muda F-NNN --nota "PR: <endereço>"`.

No nível 2 não suba nada: diga à pessoa a branch e como revisar (`git diff <base>...<branch>`).

## 6. No fim

- Fique na branch do conserto: o banco local está com ele aplicado, e os dois combinam. Diga à pessoa como
  voltar (`git switch <a branch de antes>`, `supabase db reset` e `ronda cenario criar`).
- `ronda exclusivo soltar`.
- **O resumo para a pessoa**, numa mensagem: cada achado (o F-NNN, o que era, o conserto numa frase, a
  migration, a prova: o ataque antes e depois, o controle, o veredito), quantas provas protegido foram refeitas
  sem regressão, o que não fechou e por quê, a branch (e a PR, no nível 3) e o próximo passo: revisar e
  mesclar. O achado só fica `fechado` no reteste de uma inspeção depois que o conserto entrar na base.

## 7. Quando outra sessão conserta

O conserto muitas vezes não acontece nesta conversa: vai para um card numa sessão própria, para a sessão de um
colega, para a PR de outra pessoa. Essa sessão não conhece o Ronda nem a inspeção. O Ronda não precisa
consertar: ele **direciona** o Claude Code de quem conserta, com o brief, e **confere** na volta.

### 7.1 A ida: o brief

```sh
ronda conserto brief [F-NNN ...] [--causa]
```

Sem F-NNN, um brief para cada achado aberto. Com `--causa`, os achados da mesma causa num brief só: o mesmo
alvo (a mesma tabela atacada pela outra empresa e pelo sem login), ou os que a nota diz terem a mesma causa
(`ronda achado muda F-NNN --nota "Causa: <nome curto>"`, quando um conserto só fecha alvos diferentes, como a
função de apoio frouxa que três policies usam). Ele grava `.ronda/dados/briefs/F-NNN.md` (ou
`causa-<nome>.md`) e imprime o texto: o furo numa frase, onde está, a prova (pelo caminho das evidências, sem
token), quem precisa continuar conseguindo (os controles, as provas protegido da área, os canários), o
"Como consertar" e o "Como provar que fechou" da classe, a decisão que é da pessoa (a pendência da caixa que
cita os achados, com as opções; sem resposta, a sessão que conserta não escolhe por ela), as regras da casa do
`PERFIL.md` e o fim (aplicar no Supabase local, o `reteste` para a própria sessão conferir, e `/ronda fechar
F-NNN` na volta). Pendência respondida depois do brief: gere o brief de novo.

Antes de gerar, deixe a nota do achado boa para quem não é especialista: a frase de negócio e o
`Conserto: ...` adaptado ao projeto (o brief copia os dois). Diga à pessoa onde está cada brief e que ele é para
colar numa sessão nova. Não cole o brief num lugar fora da máquina por conta própria (um card, um chat): quem
leva é a pessoa.

### 7.2 A volta: `/ronda fechar F-NNN`

Quando a pessoa diz que o conserto entrou ("consertaram o F-002", "a PR entrou", "/ronda fechar F-002"), feito
fora deste roteiro (sem o `conserto refazer` antes):

1. **O conserto está no código que a máquina roda?** `git status` e `git log` no projeto: o conserto commitado e
   dentro da `base` do perfil, e aplicado no Supabase local (`supabase migration up --workdir <pasta>` aplica
   as migrations novas sem apagar o cenário). Se ainda está numa branch em revisão, a prova é a das seções 3 e 4
   (`conserto refazer` e `conserto provar`, e o achado fica `corrigido`); o `fechar` só fecha o que está na base.
2. `ronda cenario conferir` verde e `ronda exclusivo pegar --para "reteste"`.
3. **`ronda reteste [F-NNN ...]`** (sem F-NNN, os abertos). Ele refaz, com a mesma conta e a mesma requisição, o
   controle, o ataque e o desfazer de cada achado, e toda prova protegido que vale hoje (a regressão, de todas as
   áreas), e escreve o rascunho `.ronda/dados/evidencias/<área>/<dia>/_reteste.json` de cada área, com o que
   mudou em cada par. O rascunho fica fora do `_rodada.json` da inspeção: o reteste no dia da inspeção não se
   mistura com o vazou de antes.
   - **À MÃO, o ataque em cadeia** (o resultado tem `passos`): o atacante preparou o caminho antes (trocou o
     próprio metadado, cadastrou a conta), e o ataque refeito sozinho volta recusado mesmo sem conserto. Refaça
     os passos pelo `req`, com a mesma conta e o mesmo pedido, refaça o ataque, ponha o id novo em `attack` e
     desfaça os passos. Sem isso, o resultado não é `protegido`.
   - **ATENÇÃO, a prova do Auth** (cadastro, login, troca de dados da conta): a conta do pedido refeito pode ter
     mudado de caso desde a inspeção (já confirmada, a senha que a política nova recusa, tentativas contadas pela
     prova de limite). Leia a resposta: se o pedido não chegou ao mesmo caso (um `weak_password` onde antes era
     a enumeração, um 200 de conta que alguém confirmou), refaça pelo `req` com uma conta nova e ponha o id novo.
4. **Julgue pelo juiz**, no rascunho: cada resultado em branco ganha `verdict` (`protegido` quando o ataque é
   recusado **e** o controle passa; `vazou` quando o ataque ainda passa) e `why`. Os da regressão que voltaram
   idênticos já vêm `protegido`. Controle quebrado com o ataque recusado é `inconclusivo`, com o motivo, e é
   conserto ruim: diga à pessoa. Escrita que passou no ataque refeito: desfaça pelo `req` como quem tem direito.
5. **O relatório** que o rascunho cita (`<dia>-reteste-<área>.md` em `.ronda/dados/relatorios/`), com as seções
   fixas, como no `INSPECIONAR.md` 1.7 (cada vazou com as evidências; "fora do catálogo: reteste, não se
   aplica" em "O que não foi testado").
6. **`ronda fechar --area <área> --reteste`**, uma vez por área. Ele confere a forma e faz o reteste de sempre:
   fecha o achado cujo ataque agora é recusado, reabre o fechado que voltou a vazar e recusa o vazou da regressão
   sem achado (registre-o, como na inspeção). O achado aberto só fecha se o código testado está na `base` (o
   HEAD dentro dela, nada sem commit em `supabase/`); senão, ele diz "seguem abertos" e fecha no reteste depois
   que o conserto entrar.
7. `ronda exclusivo soltar` e, para a pessoa: o que fechou, o que não fechou (o ataque antes e depois), as
   provas protegido refeitas sem regressão, e o painel (`ronda situacao`). O que não fechou: gere o brief de novo
   (`ronda conserto brief F-NNN`), com a nota dizendo o que o reteste mostrou.

## O que nunca fazer

- Mesclar, em qualquer nível. Subir nos níveis 1 e 2.
- Editar migration que já existe; apagar tabela, desligar o RLS, abrir para todo mundo.
- Mudar o cenário, o `.ronda/` ou o dado de alguém para a prova passar; dizer que fechou sem o `conserto
  provar` com saída 0.
- Levar para a branch do conserto mudança da pessoa que não foi commitada, ou descartá-la.
- Falar com endereço fora da máquina, a não ser o remoto do próprio projeto no nível 3.
