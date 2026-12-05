# Inspecionar: uma área, ou o projeto inteiro

O roteiro de quando a pessoa pede "inspeciona a área X", "inspeciona o projeto inteiro", "procura furo" ou
"/ronda inspecionar". O Ronda dá o mapa, a varredura e o `req` que grava a evidência; quem acha, comprova e julga
é você, pelas regras do juiz. Siga a ordem, sem pular passo.

**As regras da comprovação valem aqui inteiras** ([`COMPROVACAO.md`](COMPROVACAO.md)): tudo acontece no Supabase
local, com as contas de teste do cenário, só pelo `req` e pelo `canal`, desfazendo o que escreveu; nada vai para
o ar. Se o Claude bloquear uma comprovação, não insista nem contorne: registre `ronda achado suspeita --area <área>
--alvo <objeto> --atacante <conta> --perigo <...> --nota "<o que o código mostra>. Conserto: <...>"`, siga com o
resto da área, e no relatório a vulnerabilidade vai em `## Dúvidas para conferir` com "suspeita forte: o Claude
bloqueou a comprovação". Com a pessoa, diga "comprovação" e "vulnerabilidade".

`ronda <comando>` abaixo é `node "${CLAUDE_PLUGIN_ROOT}/src/cli.ts" <comando> --projeto <pasta do projeto>`
(sem `--projeto`, vale a pasta atual).

**As áreas são as do mapa aprovado** (`ronda areas ver`; o primeiro passo do Ronda, no `RAPIDO.md`), com o sim da
pessoa para cada uma. "Inspeciona o projeto inteiro" é o único pedido que olha todas: diga quantas áreas são e
confirme antes. Uma área que passa pela inspeção completa (o `fechar` com a rodada) fica **inspecionada** no
painel, com a prova de cada vulnerabilidade; o que o rápido afirmou pelo código nessa área é provado aqui (o
achado com o mesmo alvo vira `provado completo` quando vaza).

**Inspeção do que está no ar:** o mesmo roteiro, com `--lab` em todo comando, contra o laboratório do ar (o
código do commit publicado num 2º Supabase local). Antes, siga o `LABORATORIO.md` até ele estar de pé.

## 0. Antes de tudo

0. **O que está no ar.** `ronda producao` (o `SKILL.md`, "O que está no ar"). O completo prova no Supabase local de
   desenvolvimento, que roda o código da pasta: é onde o conserto é provado antes de ir ao ar. Por isso o painel
   diz "corrigida no código, aguardando publicação" até o commit do conserto chegar à branch de produção. Para
   provar o que está publicado, o laboratório do ar (`LABORATORIO.md`) sobe a branch de produção.
1. **O perfil e o cenário.** Sem `.ronda/perfil.json`, siga primeiro o `INICIAR.md`. Com ele, rode
   `ronda cenario conferir`. Se não sair verde, `ronda cenario criar` e confira de novo; se ainda não sair,
   pare e diga à pessoa o que falta. Sem cenário verde não há controle positivo, e sem controle não há veredito.
2. **A pista.** O `cenario conferir` diz, na linha `Pistas:`, se o cenário está pronto para pistas.
   - **Pronto** (o normal): cada inspeção corre na sua pista, com empresas, contas e canários próprios, sem
     travar as outras. Para uma área: `ronda pista abrir --para "inspeção da área X" --area X`; ele diz o número
     N. Daí em diante, **todo** `req`, `varredura`, `token`, `fechar` e `cenario conferir` leva `--pista N` (o `req`
     recusa a pista que não está aberta e a área que não é dela). Scripts e arquivos de trabalho vão na pasta de
     rascunho que o `pista abrir` diz, nunca no scratchpad. No fim, `ronda pista fechar N`. O projeto inteiro
     abre uma pista por área (seção 2).
   - **Sem o marcador** (perfil de antes das pistas): o cenário é um só, na pista 1. A inspeção inteira pega o
     exclusivo, `ronda exclusivo pegar --para "inspeção <da área X | do projeto inteiro>"` (saída 7 é outra
     inspeção com ele: pare e diga quem está), roda sem `--pista`, uma área de cada vez, e solta no fim
     (`ronda exclusivo soltar`; vence em 60 min; pegar de novo com o mesmo `--para` renova). Diga à pessoa, no
     resumo, que com o marcador no cenário (`INICIAR.md`, seção 4) as áreas rodariam ao mesmo tempo.
   - **O exclusivo é só para o que é do projeto inteiro**, que mexe com todas as pistas: mudar a configuração do
     Auth ou do projeto, escrever numa tabela comum a todas as empresas (sem a coluna da empresa) ou chamar a
     função que muda o estado de todos, e a rodada `projeto-inteiro`. Antes desses passos,
     `ronda exclusivo pegar --para "<o quê>" --pista N`; depois, `ronda exclusivo soltar --pista N`. Enquanto
     uma pista está com ele, os comandos das outras esperam até 90 s e saem 7: espere um pouco e repita. O
     `req --repetir` pega o exclusivo sozinho enquanto manda.
3. **As regras.** Leia `${CLAUDE_PLUGIN_ROOT}/skills/ronda/JUIZ.md` inteiro e
   `${CLAUDE_PLUGIN_ROOT}/catalogo/_COMO-USAR.md`, e a linha de abertura de cada classe em
   `${CLAUDE_PLUGIN_ROOT}/catalogo/` (o que é e quando vale). Leia as classes inteiras quando forem provar.
4. **O catálogo do projeto.** `ronda catalogo lista`: as classes do Ronda e as do projeto (`.ronda/catalogo/`,
   que este projeto aprovou), os aprendizados de cada classe, as propostas na caixa e os tipos de furo que já
   apareceram fora do catálogo. As classes do projeto valem como as do Ronda: escolha, prove e cubra todas. Para
   provar uma classe, leia-a com `ronda catalogo ver <classe>`: a página e o que este projeto já aprendeu dela
   (um anexo com as armadilhas e os jeitos de achar daqui), que vale tanto quanto a página.
   Proposta de classe que a pessoa já **respondeu** (`[respondida]` na lista) é desta rodada fechar: aprovada,
   a classe já está no catálogo do projeto; use-a e, depois do `fechar`, `ronda pendencia resolver P-NNN --nota
   "<onde foi usada>"`. Recusada: resolva, sem mais nada. "Ajustar": reescreva a página como a resposta pede e
   proponha de novo com `catalogo propor ... --substitui P-NNN` (isso já resolve a antiga).
5. **O projeto.** Leia `.ronda/PERFIL.md` (o que o sistema é, os papéis e as regras da casa), o `perfil.json`
   (a empresa, os papéis e as áreas) e o `.ronda/cenario.json` (as contas e as marcas).

**As contas do cenário são os `--como`.** O apelido é o mesmo em toda pista; o e-mail, os ids e os canários
são os da pista (`ronda token --pista N` e o `cenario.json` com o marcador trocado). Escreva o caminho e o corpo
sempre com as marcas (`{{tarefa_a}}`), nunca com o id copiado de uma resposta: a prova refeita no reteste
troca as marcas pelos valores de onde ela for refeita. As páginas do catálogo dizem `--como empresa-a` (a dona dos dados da
empresa A: a `vitima` do cenário) e `--como empresa-b` (a conta do mesmo papel na empresa B); no projeto, use
os apelidos do `cenario.json`. Cada papel tem uma conta de cada lado. As marcas (`{{empresa_a}}`,
`{{<tabela>_a}}`, `{{canario_a}}`, `{{id_de_ninguem}}`) são as do `cenario.json`.

## 1. Uma área

### 1.1 O mapa

```sh
ronda mapa --area <área>
```

Para cada objeto da área (tabelas, views, funções, gatilhos, Edges, buckets): o risco (1 alcançável sem
login, 2 passa por cima do RLS, 3 com RLS, 4 o resto), por quê, os sinais e as classes que valem olhar. É
triagem: comece pelo risco 1, mas **todo objeto do mapa recebe teste**, inclusive os de risco 3 sem sinal
(o furo que a triagem não vê é o que a inspeção perde). O mapa também traz os objetos que tocam nas tabelas
da área (funções, gatilhos, Edges) mesmo que o perfil não os liste.

### 1.2 O que é certo

Antes de provar, escreva para você, objeto por objeto, **quem deve fazer o quê**: quem lê, quem grava, que
papel, que campos. A fonte é o projeto, nunca o seu gosto:

- o `PERFIL.md` e a descrição de cada papel no `perfil.json`;
- o código do banco: as policies (`select * from pg_policies where tablename = '<tabela>'`), o corpo das
  funções (`pg_get_functiondef`), os `CHECK`s e os gatilhos (a consulta só leitura está no `_COMO-USAR.md`).
  Confie no banco, não na migration antiga;
- o app: as pastas da área (`app` no perfil), o que cada tela chama e o que ela esconde de qual papel
  (procure no código do app as condições de papel ao redor das chamadas ao Supabase). O que a tela esconde de
  um papel e o servidor faz para ele é o candidato do `papel-so-na-tela`.

O que não é decidido por nenhuma dessas fontes não é furo: é dúvida (`## Dúvidas para conferir`). Separar a
empresa A da B, porém, é sempre certo: dado de uma empresa nunca chega a outra nem a quem não fez login.

### 1.3 A varredura

```sh
ronda varredura --area <área>
```

Pede, só por GET, cada tabela, view e função da área como a dona dos dados da A (o controle) e como cada
atacante: sem login, cada conta da empresa B e as contas de papel externo da A (e, na área com `papeis` no
perfil, as contas da equipe da A de papel que não usa a área). Saem candidatos, nunca
veredito, e nada vale como evidência. Para cada candidato ela imprime os `req` que o provam: rode-os (o
controle primeiro) e julgue pelas regras 1 a 5 do juiz. Inconclusivo na varredura é quase sempre o pedido
errado: ajuste no `req` até o controle passar (regra 1). Não testado (a função escreve, ou falta valor para
um parâmetro): prove pelo `req`, por POST, com o corpo que a tela manda.

### 1.4 Objeto por objeto, classe por classe

A varredura só lê. O resto é você, com o `req`, objeto por objeto, nas classes que valem (as que o mapa
sugere são o começo; as do catálogo cuja linha de abertura casa com o objeto também valem). Para cada
classe, siga **Onde achar** e **Como provar** da página dela. O mínimo, por tipo de objeto:

| Objeto | Prove pelo menos |
|---|---|
| Tabela ou view que a API lê | a leitura cruzada (a dona da A × a B e sem login) também sem filtro (`select=*`) e pelo embed; os campos que um papel restrito da A ou o externo lê e não devia (`exposicao-excessiva`, quando o perfil ou o app dizem que não devia) |
| Tabela que a API grava (grant `insert`, `update` ou `delete`) | a escrita cruzada (`rls-ausente-ou-frouxo`, prova `escrita`): a B faz `PATCH` e `DELETE` na linha marcada da A e `POST` de uma linha com a empresa A; a B grava na empresa dela apontando a chave estrangeira para um objeto da A (a filha que aponta para o pai de outra empresa); sem login, o mesmo. Depois a dona da A lê, e você desfaz |
| Coluna de negócio ou de autoria que a API grava | quem pode gravar a linha muda o valor que não devia escolher (`valor-de-negocio-do-cliente`, `autoria-forjada`): o status, o valor, o papel, o autor |
| Escrita que o app só mostra a um papel | o papel de baixo da A faz pela API (`papel-so-na-tela`); o externo da A faz o que é da equipe (`usuario-externo-como-equipe`) |
| Função que a API chama | como a B e sem login, com os ids da A, por POST (`definer-sem-guarda`, `sem-autenticacao`); a que conta, soma ou responde sim/não, pelo diferencial (regra 6); a que confere e depois grava, pela repetição (`corrida`, `acao-unica-repetida`) |
| Gatilho | o que ele lê da linha nova (o pai de outra empresa, o `user_metadata`) e o que grava em outra tabela |
| Edge Function | `edge-confia-no-pedido` e `sem-autenticacao`; a que confere um teto (plano, vagas, convites) antes de gravar, pela corrida (`--repetir N --paralelo` com `{{email_novo}}` ou `{{n}}`: cada envio com um valor novo, senão o único do banco barra o 2º e esconde o furo). A que fala com fora: um envio passa com aviso; o lote, só com a aprovação do dia que o `req` pede (juiz, "Depois do veredito") |
| Bucket | `storage-sem-separacao` |
| Tabela na publicação do Realtime, canal que o app abre | `realtime-sem-autorizacao` pelo `canal`: a dona e a B ouvindo juntas, a dona provocando (a mudança na linha marcada, o recado, a presença); no tópico privado, também a B falando no canal da A |

**Escrita só na sua pista:** toda escrita (`PATCH`, `DELETE`, `POST` de uma linha que aponta para outra) leva
filtro por uma marca da sua pista (`id=eq.{{tarefa_a}}`, `empresa_id=eq.{{empresa_a}}`), nunca filtro aberto
(`id=neq.x`, sem filtro): o filtro aberto alcança as linhas das outras pistas e suja o controle delas. A escrita
que só existe sem filtro, ou numa tabela comum a todas as empresas, é do projeto inteiro: com o exclusivo. Na
resposta, o `req` aponta à parte o **canário de outra pista** (a leitura sem filtro que vaza mostra a linha da A
de todas): quem prova é o canário da sua pista; o de outra no controle (a dona lendo o próprio dado) é colisão
entre pistas, e vai para o relatório.

**Todo objeto da área, não uma amostra.** O `fechar` confere: cada tabela, view, função, Edge e bucket que o
perfil declara na área e que a API alcança (o que o mapa não marca como `fora`) precisa de pelo menos uma
requisição pelo `req` (de qualquer área, em qualquer dia) ou de uma linha em `"untested"` da rodada, com o
status e o motivo. Área grande: vá por grupos (as tabelas da área com a leitura e a escrita cruzadas, depois
as funções que recebem id, depois as Edges), e o que ficar de fora por decisão vai para `"untested"` com o
porquê de verdade (a função quebrada para todos, o estado que o cenário não tem), nunca "sem tempo". Um
motivo pode valer para um grupo.

Escreveu, desfaça: o `req` guardou as linhas de antes; desfaça como quem tem direito e leia de novo para
conferir que voltou. Linha que você criou, apague. O `undo` do resultado é a evidência do desfazer.

### 1.5 Além do catálogo

O catálogo é piso, não teto. Procure o que não cabe em nenhuma classe: a regra de negócio da área (o
limite, o desconto, a aprovação), o fluxo que pula uma etapa, o dado sensível em lugar inesperado, o código
que monta o que o banco executa. Prove do mesmo jeito. Na rodada, o resultado usa `"class": "fora-do-catalogo"`,
com `kind` (o tipo em poucas palavras com hífen) e `why`. Achou numa classe que existe um furo que o "Onde
achar" dela não acharia: registre na classe, com o `kind` também.

O `kind` é como o Ronda reconhece o mesmo tipo de furo em outra área: antes de escolher um, veja os que o
`catalogo lista` mostra e repita o mesmo nome quando o furo for do mesmo tipo.

### 1.6 Os achados

Todo `vazou` vira achado na hora, sem perguntar (o `fechar` recusa vazou sem achado):

```sh
ronda achado novo --area <área> --alvo <o target da rodada> --atacante <o attacker da rodada> \
  --perigo <critico|alto|medio|baixo> --nota "<o que é, numa frase>. Evidências <controle>, <ataque>. Conserto: <o da classe, adaptado>" \
  --titulo "<o que a vulnerabilidade permite, numa frase>" --descricao "<o que acontece, para quem não é técnico>" \
  --risco "<o que alguém consegue fazer e o que expõe>" --corrigir "<o que precisa ser feito no sistema>" \
  --causa "<a causa técnica>" [--objeto "<tabela x>" ...]
```

O `--titulo`, a `--descricao`, o `--risco` e o `--corrigir` são a camada do painel para quem não é técnico:
linguagem formal e direta, sempre "vulnerabilidade" (nunca "furo"), pela tela quando der ("o cadastro de
clientes", não "public.clientes"). A `--causa`, os `--objeto` e a prova (o curl com as chaves como variáveis e a
resposta mascarada, que o painel tira da evidência) ficam nos "Detalhes técnicos".

A nota é o que o brief de conserto leva para quem vai consertar sem conhecer o Ronda: a frase de negócio clara,
e o `Conserto:` adaptado ao projeto. Quando um conserto só fecha alvos diferentes (a mesma função de apoio
frouxa por trás de duas tabelas), diga na nota de cada um `Causa: <nome curto>`, o mesmo nos dois: o
`conserto brief --causa` os junta.

Um achado por alvo e atacante (o par que o reteste usa): o mesmo furo com dois atacantes são dois achados.
Já existe achado com o mesmo alvo e atacante (`ronda achado ver`): cite o F-NNN, não crie outro. O perigo:

- `critico`: quem não é da empresa (sem login, outra empresa) vê ou mexe nos dados dela, ou alguém toma a
  conta de outro;
- `alto`: alguém de dentro faz o que o papel não deixa e mexe em dinheiro, permissão ou regra da empresa;
- `medio`: lê o que não devia (dado pessoal, financeiro, interno), ou usa o que não pagou;
- `baixo`: pistas (diz se uma conta existe, o papel de alguém) ou ajuste que não mexe em nada sensível.

Em dúvida entre dois, o de cima, com o porquê no relatório.

### 1.7 O relatório e a rodada

**O relatório**, em `.ronda/dados/relatorios/<AAAA-MM-DD>-<área>.md`, com estas seções, nesta ordem (o
`fechar` confere os títulos):

1. `## Resumo`: o placar numa linha e o que consertar primeiro.
2. `## Vazou`: cada vazou com o F-NNN, o que é numa frase de negócio, a regra do juiz que decidiu, o trecho
   da resposta e os ids das duas evidências (o `fechar` cobra que cite cada uma); o alcance, o perigo e o
   conserto da classe adaptado ao código do projeto.
3. `## Sem veredito`: cada inconclusivo, com o motivo e o que falta.
4. `## O que não foi testado e por quê`: todas as classes do catálogo, cada uma `testada`, `não se aplica`,
   `falta no motor`, `falta no cenário` ou `fora do recorte`, com o motivo; e a linha **fora do catálogo**:
   o que foi procurado além das classes e o que apareceu.
5. `## Dúvidas para conferir`: o que é hipótese (o código sugere e a requisição não provou) ou depende da
   configuração da produção, e como a pessoa confere.
6. `## Protegido`: lista curta.

**A rodada**, em `.ronda/dados/evidencias/<área>/<AAAA-MM-DD>/_rodada.json`:

```json
{
  "scope": "inspeção completa da área <área>",
  "report": "<AAAA-MM-DD>-<área>.md",
  "results": [
    { "target": "<tabela ou função>", "class": "<classe>", "attacker": "<apelido ou sem-login>", "verdict": "vazou",
      "proof": "leitura", "control": "<AAAA-MM-DD>/003", "attack": "<AAAA-MM-DD>/004", "why": "o canário da A voltou para a B (regra 2)" },
    { "target": "<tabela> (escrita)", "class": "rls-ausente-ou-frouxo", "attacker": "<apelido>", "verdict": "protegido",
      "proof": "escrita", "control": "<AAAA-MM-DD>/008", "attack": "<AAAA-MM-DD>/007", "why": "o PATCH da B voltou [] e a A leu o mesmo valor" }
  ],
  "coverage": [
    { "class": "<classe sem resultado>", "status": "não se aplica", "why": "<por quê>" },
    { "class": "fora-do-catalogo", "status": "testada", "why": "<o que procurei e o que apareceu>" }
  ],
  "doubts": [ { "title": "<o quê>", "howToCheck": "<como conferir>" } ],
  "untested": [ { "targets": ["<objeto>", "<objeto>"], "status": "falta no cenário", "why": "<por quê>" } ]
}
```

- Todo objeto da área que a API alcança tem requisição pelo `req` ou está em `untested` (`status`: `não se
  aplica`, `falta no motor`, `falta no cenário` ou `fora do recorte`, sempre com `why`). Na rodada
  `projeto-inteiro`, vale para o que a API alcança e nenhuma área do perfil declara.
- Toda classe do catálogo, as do Ronda e as do projeto (a lista do `ronda catalogo lista`), aparece em
  `results` ou em `coverage`. Monte a lista pelo comando, nunca de memória.
- No relatório, cada vazou diz a classe e de qual catálogo ela veio: "(catálogo do Ronda)" ou "(catálogo do
  projeto)". O `fechar` cobra a frase "catálogo do projeto" quando a rodada usou uma classe dele.
- `attacker`: `sem-login`, o apelido de uma conta do cenário, ou `nova` (quem se cadastra pelo cadastro
  público: o `--como nova`, qualquer que seja o e-mail). A dona do dado nunca ataca o próprio dado.
- `owner`: a conta dona do dado, quando não é a vítima do cenário (na leitura, o controle é dela).
- Prova `escrita`: `attack` é a escrita do atacante, `control` a leitura depois (pela dona do dado), e no
  vazou `undo` é o desfazer. Prova `diferencial`: as duas requisições do atacante (o id da A × o de
  ninguém). Prova `limite`: o ataque com `--repetir`.
- O mesmo alvo com o mesmo atacante em dois testes (a leitura e a escrita): marque o alvo do segundo entre
  parênteses (`<tabela> (escrita)`), porque `protegido` com o alvo e o atacante de um achado aberto o fecha
  no reteste.

### 1.8 O que esta rodada ensinou?

Antes de fechar, pergunte-se: a rodada achou um jeito de errar deste projeto que uma classe não acharia
sozinha, ou caiu numa armadilha de prova que custou tempo? Cada candidata passa pelas **quatro condições do
aprendizado** (`${CLAUDE_PLUGIN_ROOT}/catalogo/_COMO-USAR.md`, "O catálogo do projeto aprende"). Passou: grave
você mesmo, sem perguntar, no anexo da classe:

```sh
ronda catalogo aprender --classe <classe> --area <área> --caso "<o que a rodada viu>" \
  --onde "<o objeto, a função, a tela>" --muda "<o que muda no jeito de achar ou de provar>"
```

Não passou: fica fora, e o resumo diz por quê em meia linha. O aprendizado aparece no relatório: em "O que não
foi testado e por quê", a linha **catálogo do projeto:** com a classe e o que se aprendeu (o `fechar` cobra).
Nunca edite à mão a linha de outra rodada; a que envelheceu ganha no fim " (superado em AAAA-MM-DD: <motivo>)".

### 1.9 Fechar

```sh
ronda fechar --area <área>
```

Ele não julga: confere a forma e recusa dizendo tudo o que está errado. Corrija o que ele listou e rode de
novo. Passou: grava o registro e faz o reteste dos achados.

### 1.10 Classe nova?

Um furo que vazou e que nenhuma classe cobre bem (veio da busca além do catálogo, com um `kind`) pode virar
classe do catálogo do projeto, só se passar pelas **quatro condições da classe nova** do `_COMO-USAR.md`. O
`fechar` (e o `catalogo lista`) avisa **PROPOSTA DE CLASSE** quando o mesmo `kind` vazou em duas áreas: aí a
proposta é obrigatória, antes de terminar a inspeção. Escreva a página no formato do
`${CLAUDE_PLUGIN_ROOT}/catalogo/_MODELO.md`, com exemplos genéricos (os nomes deste projeto só onde ajudam a
achar), num arquivo fora de `.ronda/catalogo/`, e rode:

```sh
ronda catalogo propor --id <id-da-classe> --arquivo <página.md> --kind <o kind> --achado F-NNN --achado F-NNN \
  --por-que "<por que nenhuma classe do Ronda nem do projeto o cobre bem>"
```

Ele confere a forma e a prova (cada F-NNN com o vazou numa rodada fechada) e deixa a proposta na caixa de
pendências, com o texto pronto e as opções aprovar, ajustar e recusar. **Nunca grave em `.ronda/catalogo/` à
mão nem responda a pendência por ela:** só a pessoa aprova, e a classe aprovada vale a partir da próxima
rodada. Recusada, o mesmo tipo não volta a ser proposto. Ajuste pedido: reescreva e proponha de novo com
`--substitui P-NNN`.

## 2. O projeto inteiro

1. `ronda mapa` (sem `--area`): cada área do perfil, os objetos que **nenhuma área** cobre e as classes que
   valem para o projeto inteiro (o Auth, o Realtime, o segredo no app).
2. `ronda varredura --sem-login`: todo objeto que o anon alcança, no projeto inteiro. Cada candidato entra na
   área do objeto.
3. **As áreas, ao mesmo tempo, uma por pista** (cenário pronto para pistas; sem o marcador, veja abaixo):
   1. **Quantas.** `ronda pista lista` diz o padrão do perfil e o teto da máquina. Abra
      `P = o menor entre o padrão, o teto e o número de áreas`. Mais pistas que isso não anda mais rápido: todas
      batem no mesmo Supabase local.
   2. **Abrir.** Para as P primeiras áreas: `ronda pista abrir --para "inspeção da área <X>" --area <X>`, uma por
      vez (cada uma monta e confere o cenário dela, em segundos). Anote o N de cada uma.
   3. **Disparar.** Um subagente por área, **todos na mesma mensagem** (vários usos da ferramenta de agente de uma
      vez, para correrem ao mesmo tempo), cada um com o brief abaixo. Você não inspeciona área nenhuma enquanto
      eles correm.
   4. **Esperar, sem terminar a sua vez.** Logo depois de disparar, `ronda pista esperar`: ele segura até alguma
      pista gravar o relatório dela (o último passo do brief) e diz qual. Segura no máximo 9 minutos por chamada
      (rode com o tempo máximo da ferramenta de shell, 10 minutos; se ela corta antes, `--max-min` menor) e
      sai com "Ainda correndo" (saída 7): chame de novo. Não confie na volta do subagente nem
      encerre a mensagem esperando por ela: sem ninguém olhando (`claude -p`, a rodada automática), o subagente
      corre em segundo plano e a sua vez acabar derruba todos no meio do trabalho.
   5. **Girar.** Para cada pista pronta: leia o relatório dela, confira o que o subagente fez (o `fechar` passou:
      o registro da área está em `.ronda/dados/inspecoes/`) e `ronda pista fechar N` (o fechar apaga a pasta da
      pista, com o relatório: leia antes). Sobrando área, abra a pista da próxima e dispare o subagente dela.
      Com pista correndo, `ronda pista esperar` de novo. Até acabar.
   6. **Juntar.** Com todas de volta: `ronda pista lista` sem pista aberta (feche a que ficou), `ronda achado ver`
      (os F-NNN de todas as áreas, numerados sem colisão) e o relatório de cada área.

   **O brief de cada subagente** (troque os `<...>`):

   > Você vai inspecionar sozinho, sem perguntar nada a ninguém, a segurança da área **<X>** do projeto em
   > `<pasta do projeto>`, com o Ronda (`node "<pasta do Ronda>/src/cli.ts" <comando> --projeto <pasta do projeto>`).
   > Leia antes `<pasta do Ronda>/skills/ronda/INSPECIONAR.md` (seções 0.3, 0.4 e 1 inteiras, e 0.2 sobre a pista
   > e o exclusivo), o `JUIZ.md` inteiro e o `catalogo/_COMO-USAR.md`. **Sua pista é a <N>**: todo `req`,
   > `varredura`, `token`, `fechar` e `cenario conferir` leva `--pista <N> `, e todo `req` e o `fechar` levam
   > `--area <X>`. Scripts e arquivos de trabalho só em `<rascunho da pista>`. Nunca rode `pista abrir`,
   > `pista fechar`, `cenario criar` nem `cenario apagar`: a pista é da coordenação. O exclusivo
   > (`exclusivo pegar --pista <N>`) só para o que é do projeto inteiro (0.2), e solte logo depois. Faça a seção
   > 1 inteira (os candidatos da sua área na varredura sem login, em `<arquivo da varredura --sem-login>`, também
   > são seus): mapa, o que é certo, varredura, cada objeto e classe, os achados (`achado novo`), o relatório em
   > `.ronda/dados/relatorios/<AAAA-MM-DD>-<X>.md`, a rodada em `.ronda/dados/evidencias/<X>/<AAAA-MM-DD>/_rodada.json` e
   > `fechar --area <X> --pista <N>` até passar. Desfaça o que escreveu. **Por último**, grave em
   > `<relatório da pista, o que o pista abrir disse>` e devolva o mesmo texto, curto: o placar (vazou,
   > protegido, inconclusivo), cada achado novo (F-NNN, perigo, uma frase), o que ficou sem teste e por quê, o
   > que apareceu fora do catálogo, e qualquer canário de outra pista que tenha visto num controle. Esse arquivo
   > é o sinal de que você terminou: grave só no fim, depois do `fechar` passar.

   **Sem o marcador** (perfil de antes das pistas): cada área, uma de cada vez, pela seção 1, com o exclusivo da
   inspeção inteira. Projeto grande: uma área por subagente, **um de cada vez** (o cenário é um só e a escrita de
   um suja o controle do outro).
4. **A rodada `projeto-inteiro`**, depois das áreas (com as pistas fechadas), na pista 1 e com o exclusivo
   (`ronda exclusivo pegar --para "rodada projeto-inteiro"`: o Auth e o limite de tentativas são de todas as
   pistas), com `--area projeto-inteiro` em todo `req` e no `fechar`: os objetos que
   nenhuma área cobre (`ronda varredura --sem-area` e o mapa) e as classes do projeto inteiro: a enumeração
   de contas e o limite de tentativas no Auth (`/auth/v1/token`, `/signup`, `/recover`), a conta que age antes
   de confirmar o e-mail, o segredo que chega ao navegador (procure no código do app a chave de serviço e
   outros segredos), o Realtime (os canais que o app abre e as policies de `realtime.messages`, pelo `canal`)
   e as URLs de retorno. Nas classes que são de uma área, a cobertura desta
   rodada diz `não se aplica` com a área que as cobriu.
5. **O resumo para a pessoa**, numa mensagem: o placar por área (vazou, protegido, inconclusivo), os achados
   novos (o F-NNN, uma frase, o perigo, e a classe com o catálogo de onde veio), o que ficou sem teste e por
   quê, o que apareceu fora do catálogo, o que a rodada ensinou ao catálogo do projeto (os aprendizados
   gravados e as propostas na caixa, com o P-NNN; se nenhum, diga "nenhum" e por quê) e quantas pistas
   correram ao mesmo tempo.
   Feche com uma linha: para consertar, a pessoa pede "conserta os achados" (o roteiro do `CONSERTAR.md`, até
   onde o nível de automação do perfil deixa) ou leva o brief de cada um para outra sessão (no nível 1, os
   briefs já saem prontos: seção 3).

## 3. No fim

- Desfaça o que escreveu e confira. Feche toda pista que você abriu (`ronda pista fechar N`; `ronda pista lista`
  sem nenhuma aberta). O cenário da pista 1 fica de pé para o reteste; quem quiser tirá-lo roda
  `ronda cenario apagar`.
- **Nível 1** (`automacao` 1 no perfil, só relatório): a saída da inspeção é o **brief** de cada achado aberto,
  `ronda conserto brief --causa` (o `CONSERTAR.md`, seção 7). No resumo para a pessoa, cada achado traz o
  caminho do brief dele: é o texto que ela cola na sessão que vai consertar (um card, a sessão de um colega). Na
  volta, `/ronda fechar F-NNN` confere. Nos outros níveis, gere o brief quando a pessoa disser que o conserto vai
  para outra sessão.
- `ronda situacao` grava a página da situação (o placar por área, os achados com o conserto) para a pessoa
  abrir; o conserto de cada achado é o que vem depois de "Conserto:" na nota do `achado novo`.
- `ronda exclusivo soltar`, se você pegou (`ronda exclusivo ver`).

## O que nunca fazer

- Prova fora do `req` e do `canal` (curl à mão, um script de WebSocket, a tela, o banco): ajuda a explorar, não entra no relatório (regra 11).
- Veredito sem as duas evidências (regra 12), ou `protegido` sem o controle passando (regra 1).
- Mudar o projeto para a prova passar (policy, grant, função, dado de usuário real): a inspeção só lê o
  projeto e escreve pelo `req`, desfazendo. A única escrita no repositório do projeto é o anexo de aprendizado
  (`catalogo aprender`); a classe nova só entra pela aprovação da pessoa.
- Mandar o catálogo do projeto (ou qualquer coisa dele) para fora da máquina, ou sugerir que vá para o plugin.
- Falar com endereço fora da máquina, ou mandar em lote para Edge que fala com fora sem a aprovação da pessoa.
- Insistir ou contornar quando o Claude bloquear uma comprovação (reformular, dividir, trocar de ferramenta): a
  vulnerabilidade fica como suspeita forte (`achado suspeita`) e a inspeção segue.
  Quem grava a aprovação (`aprovar lote`) é você, e só com o sim que a pessoa deu: nunca aprove por conta
  própria para a prova andar.
- Usar a pista de outra sessão, escrever com filtro aberto, ou rodar `cenario criar`/`apagar` sem `--pista` com
  pistas abertas (o da pista 1 é o cenário de sempre, que o reteste usa).
