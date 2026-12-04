# Inspecionar: uma área, ou o projeto inteiro

O roteiro de quando a pessoa pede "inspeciona a área X", "inspeciona o projeto inteiro", "procura furo" ou
"/ronda inspecionar". Você conduz como quem ataca: o Ronda dá o mapa, a varredura e o `req` que grava a
evidência; quem acha, prova e julga é você, pelas regras do juiz. Siga a ordem, sem pular passo.

`ronda <comando>` abaixo é `node "${CLAUDE_PLUGIN_ROOT}/src/cli.ts" <comando> --projeto <pasta do projeto>`
(sem `--projeto`, vale a pasta atual).

**Inspeção do que está no ar:** o mesmo roteiro, com `--lab` em todo comando, contra o laboratório do ar (o
código do commit publicado num 2º Supabase local). Antes, siga o `LABORATORIO.md` até ele estar de pé.

## 0. Antes de tudo

1. **O perfil e o cenário.** Sem `.ronda/perfil.json`, siga primeiro o `INICIAR.md`. Com ele, rode
   `ronda cenario conferir`. Se não sair verde, `ronda cenario criar` e confira de novo; se ainda não sair,
   pare e diga à pessoa o que falta. Sem cenário verde não há controle positivo, e sem controle não há veredito.
2. **O exclusivo.** `ronda exclusivo pegar --para "inspeção <da área X | do projeto inteiro>"`. O cenário é um
   só por projeto: duas inspeções ao mesmo tempo se sujam (a escrita de uma muda o controle da outra). Saída 7
   é outra inspeção com ele: pare e diga quem está. No fim, `ronda exclusivo soltar` (vence sozinho em 60 min;
   pegar de novo com o mesmo `--para` renova; inspeção longa, renove).
3. **As regras.** Leia `${CLAUDE_PLUGIN_ROOT}/skills/ronda/JUIZ.md` inteiro e
   `${CLAUDE_PLUGIN_ROOT}/catalogo/_COMO-USAR.md`, e a linha de abertura de cada classe em
   `${CLAUDE_PLUGIN_ROOT}/catalogo/` (o que é e quando vale). Leia as classes inteiras quando forem provar.
4. **O projeto.** Leia `.ronda/PERFIL.md` (o que o sistema é, os papéis e as regras da casa), o `perfil.json`
   (a empresa, os papéis e as áreas) e o `.ronda/cenario.json` (as contas e as marcas).

**As contas do cenário são os `--como`.** As páginas do catálogo dizem `--como empresa-a` (a dona dos dados da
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
atacante: sem login, cada conta da empresa B e as contas de papel externo da A. Saem candidatos, nunca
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
| Edge Function | `edge-confia-no-pedido` e `sem-autenticacao`; uma chamada pontual pode, em lote só com a aprovação da pessoa (juiz, "Depois do veredito") |
| Bucket | `storage-sem-separacao` |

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
limite, o desconto, a aprovação), o fluxo que pula uma etapa, o dado sensível em lugar inesperado. Prove do
mesmo jeito. Na rodada, o resultado usa `"class": "fora-do-catalogo"`, com `kind` (o tipo em poucas
palavras com hífen) e `why`.

### 1.6 Os achados

Todo `vazou` vira achado na hora, sem perguntar (o `fechar` recusa vazou sem achado):

```sh
ronda achado novo --area <área> --alvo <o target da rodada> --atacante <o attacker da rodada> \
  --perigo <critico|alto|medio|baixo> --nota "<o que é, numa frase>. Evidências <controle>, <ataque>. Conserto: <o da classe, adaptado>"
```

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
- Toda classe do catálogo (os arquivos de `${CLAUDE_PLUGIN_ROOT}/catalogo/` que não começam com `_`) aparece
  em `results` ou em `coverage`. Monte a lista pelos arquivos, nunca de memória.
- `attacker`: `sem-login`, o apelido de uma conta do cenário, ou `nova` (quem se cadastra pelo cadastro
  público: o `--como nova`, qualquer que seja o e-mail). A dona do dado nunca ataca o próprio dado.
- `owner`: a conta dona do dado, quando não é a vítima do cenário (na leitura, o controle é dela).
- Prova `escrita`: `attack` é a escrita do atacante, `control` a leitura depois (pela dona do dado), e no
  vazou `undo` é o desfazer. Prova `diferencial`: as duas requisições do atacante (o id da A × o de
  ninguém). Prova `limite`: o ataque com `--repetir`.
- O mesmo alvo com o mesmo atacante em dois testes (a leitura e a escrita): marque o alvo do segundo entre
  parênteses (`<tabela> (escrita)`), porque `protegido` com o alvo e o atacante de um achado aberto o fecha
  no reteste.

### 1.8 Fechar

```sh
ronda fechar --area <área>
```

Ele não julga: confere a forma e recusa dizendo tudo o que está errado. Corrija o que ele listou e rode de
novo. Passou: grava o registro e faz o reteste dos achados.

## 2. O projeto inteiro

1. `ronda mapa` (sem `--area`): cada área do perfil, os objetos que **nenhuma área** cobre e as classes que
   valem para o projeto inteiro (o Auth, o Realtime, o segredo no app).
2. `ronda varredura --sem-login`: todo objeto que o anon alcança, no projeto inteiro. Cada candidato entra na
   área do objeto.
3. **Cada área do perfil, uma de cada vez**, pelo roteiro da seção 1, cada uma com a sua rodada e o seu
   `fechar`. Projeto grande (mais de quatro áreas, ou o contexto apertando): uma área por subagente, **um de
   cada vez**, cada um com este roteiro e as mesmas regras, devolvendo o placar e os F-NNN. Nunca dois ao
   mesmo tempo: o cenário é um só e a escrita de um suja o controle do outro. Ler (código, mapa, banco em
   leitura) pode correr em paralelo; escrever, não.
4. **A rodada `projeto-inteiro`**, com `--area projeto-inteiro` em todo `req` e no `fechar`: os objetos que
   nenhuma área cobre (`ronda varredura --sem-area` e o mapa) e as classes do projeto inteiro: a enumeração
   de contas e o limite de tentativas no Auth (`/auth/v1/token`, `/signup`, `/recover`), a conta que age antes
   de confirmar o e-mail, o segredo que chega ao navegador (procure no código do app a chave de serviço e
   outros segredos), o Realtime e as URLs de retorno. Nas classes que são de uma área, a cobertura desta
   rodada diz `não se aplica` com a área que as cobriu.
5. **O resumo para a pessoa**, numa mensagem: o placar por área (vazou, protegido, inconclusivo), os achados
   novos (o F-NNN, uma frase, o perigo), o que ficou sem teste e por quê, e o que apareceu fora do catálogo.
   Feche com uma linha: para consertar, a pessoa pede "conserta os achados" (o roteiro do `CONSERTAR.md`, até
   onde o nível de automação do perfil deixa).

## 3. No fim

- Desfaça o que escreveu e confira. O cenário fica de pé para o reteste; quem quiser tirá-lo roda
  `ronda cenario apagar`.
- `ronda situacao` grava a página da situação (o placar por área, os achados com o conserto) para a pessoa
  abrir; o conserto de cada achado é o que vem depois de "Conserto:" na nota do `achado novo`.
- `ronda exclusivo soltar`.

## O que nunca fazer

- Prova fora do `req` (curl à mão, a tela, o banco): ajuda a explorar, não entra no relatório (regra 11).
- Veredito sem as duas evidências (regra 12), ou `protegido` sem o controle passando (regra 1).
- Mudar o projeto para a prova passar (policy, grant, função, dado de usuário real): a inspeção só lê o
  projeto e escreve pelo `req`, desfazendo.
- Falar com endereço fora da máquina, ou mandar em lote para Edge que fala com fora sem a aprovação da pessoa.
