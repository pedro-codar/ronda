# O primeiro uso: o mapa por áreas e o modo rápido

É como todo mundo começa. Não precisa de Docker, de Supabase local, de conta de teste nem de perfil. O primeiro
`/ronda` lê o repositório e propõe o **mapa das áreas** do sistema, com os nomes que a pessoa reconhece (as telas e
os módulos: Vendas, Clientes, Produtos, Administração), para ela aprovar. Depois, a inspeção vai **área por área,
sempre com o sim da pessoa**: em cada área você julga as pistas que a leitura do código apontou e, se o projeto
hospedado foi achado, prova de fora o que dá para provar sem login. O painel mostra, desde o começo, todas as áreas
e o que já foi olhado.

Todo comando é `node "${CLAUDE_PLUGIN_ROOT}/src/cli.ts" <comando> --projeto <pasta do projeto>` (abaixo,
`ronda <comando>`), escrito sempre nessa forma: é a forma que a skill libera no Claude Code. A pasta do projeto é a
raiz do repositório (a que tem `supabase/`, ou o app).

**Antes de comprovar qualquer coisa, leia as regras da comprovação: [`COMPROVACAO.md`](COMPROVACAO.md).** Elas
valem aqui inteiras: só o projeto da própria pessoa, a autorização uma vez só, poucas leituras, nenhum dado real
guardado, nada no ar além da leitura sem login, e o que fazer quando o Claude bloquear.

## Regras do modo rápido

1. **Área por área, sempre com o sim.** Nunca "inspeciono tudo de uma vez": você sugere a próxima área pela ordem
   do risco, pergunta, e só começa com o sim (`areas comecar` recusa sem ele). Terminou uma área, pergunta de novo.
   Se a pessoa autorizar de uma vez todas as que faltam, ainda assim vá uma por uma (`comecar` com as palavras
   dela, `fechar` em cada), e mostre o painel no fim.
2. **Só leitura, só o próprio projeto, com a autorização dela, uma vez só.** Nenhum pedido sai antes de a pessoa
   confirmar que o endereço é o projeto dela e autorizar a comprovação (o `COMPROVACAO.md`). Nada de escrita,
   cadastro, login, Edge ou rajada: a trava do Ronda recusa, e você não tenta outro jeito (nem curl, nem WebFetch,
   nem o navegador).
3. **Nunca a chave secreta.** O Ronda usa só a chave pública que o repositório entrega ao front. Se ele achar a
   service_role ou a `sb_secret_` num lugar que vai para o navegador, isso é pista crítica; nunca leia o valor nem o
   repita.
4. **Sem dado real.** A evidência guarda a contagem, os nomes das colunas e uma amostra mascarada. Nunca peça,
   mostre ou copie um valor lido.
5. **Vulnerabilidade é o que foi confirmado.** A pista vira vulnerabilidade quando você a julga CONFIRMADA (o
   código sozinho a prova) ou quando a leitura sem login a prova (provada de fora). A FORTE (o código mostra, mas
   depende de como o sistema está no ar ou do login) é **suspeita**: fica na área, fora da contagem, até uma
   comprovação. A pista ainda não julgada aparece só como "N pontos para analisar".
6. **Nunca "tudo certo".** O rápido vê o código e o que um visitante sem login vê. O que precisa de login, a
   escrita e as Edges só o completo prova.
7. **Pergunte só o necessário:** o sim do mapa (com a autorização da comprovação, na mesma mensagem), o sim de
   cada área e, se algo vazou, se é público de propósito. Mais nada.

## 1. A máquina

```sh
node --version
ronda ambiente
ronda producao
```

O `producao` diz o que está no ar ("Reflete o que está no ar: a branch main, que ..."): o Ronda lê o código de lá,
não da pasta de trabalho. Não pergunte nada sobre isso à pessoa; ele decide e diz (o `SKILL.md`, "O que está no ar").

Node abaixo do 24: diga à pessoa que o Ronda precisa do Node 24 ou mais novo (https://nodejs.org) e pare. O
`ambiente` diz se esta máquina tem Docker e o Supabase CLI; guarde a resposta para o fim. Mesmo com o completo de
pé, o primeiro uso é este (a não ser que a pessoa tenha pedido o completo).

Já existe mapa aprovado (`ronda areas ver` mostra o mapa, a ordem e o estado de cada área)? Pule para o passo 3.

## 2. O mapa das áreas (só no primeiro uso)

```sh
ronda areas propor
```

Ele lê o código (as migrations, as policies, as funções, os buckets, as Edges e o que cada módulo do app chama no
banco), acha o projeto hospedado (a URL e a chave pública no `.env` do front ou no `createClient`) e grava o
RASCUNHO em `.ronda/dados/areas/rascunho.json`: uma área por módulo do app, com as tabelas, funções, Edges, buckets
e pastas que ele usa, e a área `projeto-inteiro` (login, chaves expostas, tempo real e armazenamento, o que vale
para o sistema todo). O que nenhum módulo chama fica em `sem_area`.

O rascunho é dos módulos do código; a pessoa reconhece as **telas**. Leia o menu, as rotas e as telas do app e
ajuste o rascunho (é o único arquivo que você escreve à mão no Ronda):

- `titulo`: o nome que a pessoa vê no sistema ("Vendas", "Clientes", "Administração"), nunca o nome técnico;
  `telas`: as telas da área; `descricao`: uma frase do que a área faz, para quem não é técnico.
- **Junte** módulos que são da mesma tela; **separe** o que é de telas diferentes; ponha cada item de `sem_area`
  numa área (o que é do sistema todo vai para `projeto-inteiro`). O `nome` é minúsculo com hífen (vai no `--area`).
- Entre 3 e 15 áreas costuma ser o certo. Não invente área sem nada dentro.

```sh
ronda areas gravar
```

Confere o rascunho (nomes que não existem, objeto em duas áreas, objeto sem área viram avisos), grava o mapa e
calcula a **ordem sugerida pelo risco** (as áreas com as pistas mais graves primeiro). Mostre à pessoa, numa
mensagem só e em palavras simples: cada área com o nome, as telas e quantos pontos suspeitos o código aponta nela,
na ordem do risco. Pergunte: **"Este é o mapa do seu sistema. Aprova, ou quer renomear, juntar ou dividir alguma
área?"** Se o `areas propor` achou o projeto hospedado e imprimiu o texto da AUTORIZAÇÃO, a mesma mensagem pergunta
também se aquele endereço é o projeto dela e se o Ronda pode comprovar as suspeitas nele, com o texto em palavras
simples (é a única vez que você pergunta isso). Na mesma mensagem, numa linha: "Depois da sua resposta, o Claude
Code pode pedir para aprovar o comando do Ronda (`node "<pasta do plugin>/src/cli.ts" *`)". Espere a resposta.

- Mais de um endereço no repositório: o Ronda pega o de fora antes do desta máquina e lista os outros. Se não for
  o certo, pergunte qual é o de produção e rode `ronda rapido ler --url <endereço>` (só aceita um dos que o
  repositório declara). Não achou o projeto: diga o que faltou (a URL ou a chave pública) e siga só com o código.
  Não peça a chave nem a URL no chat.

- **Mudanças:** ajuste o rascunho e rode `areas gravar` de novo; mostre o que mudou e pergunte outra vez.
- **Sim:** `ronda areas aprovar --por "<nome da pessoa, ou 'a pessoa, na conversa'>"`. Se ela autorizou também a
  comprovação: `ronda rapido aprovar --por "<o mesmo>"` (fica gravada com a data e o endereço). Mudar as áreas depois
  (renomear, juntar, mover objeto) tira a aprovação: o `gravar` avisa, e você pergunta de novo.
- Depois do sim: `ronda situacao --abrir`. O painel nasce com todas as áreas "Não inspecionada" e os pontos
  suspeitos de cada uma.

## 3. Uma área por vez, com o sim

Sugira **uma** área: a primeira da ordem do risco que ainda não foi olhada (o `areas aprovar`, o `areas fechar` e
o `areas ver` dizem qual). Pergunte: **"Posso olhar a área <título> agora? São N pontos suspeitos no código."** Se
a pessoa preferir outra, é a dela. Com o sim:

```sh
ronda areas comecar <área> --por "<quem disse sim>"
ronda areas pistas <área>
```

## 4. O julgamento das pistas da área

Para cada pista, abra o arquivo e a linha que ela cita **na pasta do código da produção que o `areas pistas` mostra**
(`.ronda/dados/producao/codigo/`, nunca a pasta de trabalho) e a página da classe em `${CLAUDE_PLUGIN_ROOT}/catalogo/`
(o "como provar" diz o que confirmar no código). Decida:

- **CONFIRMADA**: o código sozinho prova a vulnerabilidade, sem depender de como o sistema está no ar nem de
  um teste (o bucket criado público na migration, a view que devolve a coluna de custo a qualquer papel, a função
  que usa a loja recebida no pedido). O painel a mostra como vulnerabilidade "confirmada pela leitura do código".
- **FORTE**: o código mostra a vulnerabilidade, mas só um teste confirma (a tabela sem RLS com o anon lendo, que
  pode estar diferente no ar; a policy frouxa que só um login de outra empresa prova; a função `security definer`
  sem conferir quem chama). O painel a mostra como **suspeita**, com o que falta para comprovar. Na dúvida entre as
  duas, é FORTE.
  O `motivo` é o que o código mostra.
- **DESCARTADA**: não é vulnerabilidade, com o motivo escrito (a policy de outra migration fecha, a tabela é
  pública de propósito, a coluna não existe mais). Nunca descarte sem ler o código.

Várias pistas da mesma causa são **uma** vulnerabilidade só (um julgamento com todas as pistas). Escreva o
julgamento em `.ronda/dados/areas/julgar-<área>.json`, uma lista:

```json
[
  { "pistas": ["<id>", "<id>"], "veredito": "forte", "perigo": "alto",
    "motivo": "<o que o código mostra, técnico>",
    "titulo": "<o que a vulnerabilidade permite, numa frase>",
    "descricao": "<o que acontece, para quem não é técnico>",
    "risco": "<o que alguém de fora consegue fazer e o que isso expõe>",
    "corrigir": "<o que precisa ser feito no sistema, não o pedido ao Claude>",
    "causa": "<a causa técnica: o objeto e a regra que falta>" },
  { "pistas": ["<id>"], "veredito": "descartada", "motivo": "<por que não é vulnerabilidade>" }
]
```

Quem explora: sem o campo, `sem-login` quando a pista é das que a leitura sem login alcança, e `outra-conta`
(qualquer conta logada de outra empresa) nas outras. Se o código mostra outro caminho, ponha `"atacante":
"sem-login"` ou `"atacante": "outra-conta"` no julgamento.

O `titulo`, a `descricao`, o `risco` e o `corrigir` vão para o painel na camada de quem não é técnico: linguagem
formal e direta, um pouco descritiva, sempre "vulnerabilidade" (nunca "furo", nem no `motivo`), sem nome de tabela
quando der para dizer pela tela ("o cadastro de clientes", não "public.clientes"). Na FORTE, o `titulo` é uma
possibilidade ("Uma loja pode estar conseguindo consultar as vendas de outra loja") e a `descricao` é o porquê da
suspeita, em palavras simples (o painel a mostra em "Por que é suspeita"). O técnico (`motivo`, `causa`, os objetos)
vai nos "Detalhes técnicos".

```sh
ronda areas julgar <área> --arquivo .ronda/dados/areas/julgar-<área>.json
```

Cada CONFIRMADA vira um achado `F-NNN` com o nível **confirmada pelo código**; cada FORTE, com o nível **suspeita
forte**; cada descartada fica no painel com o motivo. Julgar de novo a mesma pista não duplica o achado: atualiza o
texto dele (e passa de FORTE para CONFIRMADA, ou o contrário, enquanto nenhum teste o comprovou).

**Achou lendo a área uma vulnerabilidade que nenhuma pista aponta?** Ela entra no mesmo arquivo, sem `"pistas"`,
como CONFIRMADA ou FORTE, com o `"alvo"` (o objeto da área: a tabela, a função, `realtime:<canal>`, `bucket:<nome>`) e o
`"perigo"`, mais os mesmos textos. Não a deixe nas pendências: pendência é decisão da pessoa, não vulnerabilidade.
O alvo precisa ser desta área (o de outra área espera a vez dela).

## 5. A comprovação de fora da área (com a autorização gravada)

Só quando o projeto hospedado foi achado e a pessoa autorizou a comprovação (passo 2). Sem isso, pule para o passo
6: o que precisaria da comprovação fica como suspeita forte, e você diz que a comprovação espera a autorização.

```sh
ronda rapido plano --area <área>
ronda rapido provar --area <área>
```

Só os objetos da área entram. Com a autorização gravada, não pergunte de novo: mostre o plano em uma ou duas linhas
("vou fazer 4 leituras sem login em <host>: 3 tabelas e 1 bucket") e siga. Pergunte de novo só se o endereço mudou
ou se o plano passa do teto autorizado.

Leia o resultado pelo [juiz](JUIZ.md) (a regra 13). Cada leitura sai como `VAZOU`, `nada lido`, `recusado`,
`não existe` ou `inconclusivo`. A leitura sem login recusada não derruba a suspeita forte: se o código mostra que
uma conta logada chega lá, julgue de novo a mesma pista com `"atacante": "outra-conta"` (não use `achado muda`).
O que não existe no projeto hospedado (o repositório está à frente do que está no ar) diga à pessoa no fim. O que vazou vira achado `provado de fora` (a
suspeita forte que vazou sobe de nível, com a evidência). Se algo vazou, pergunte **uma vez, numa mensagem
só**, se algum é público de propósito (a vitrine do site, a lista de planos), com o padrão "não é público" para
quem não responder. O que ela confirmar: `ronda rapido publico <objeto> --motivo "<as palavras dela>" --por
"<quem>"` (vai para `.ronda/publico.json` e não é lido de novo).

**O Claude bloqueou** a comprovação (recusa, resposta cortada, modelo trocado): não insista. O que você já julgou
forte continua suspeita forte; o que ficou sem julgamento e sem comprovação vira `ronda achado suspeita --area
<área> --alvo <objeto> --perigo <...> --nota "<o que o código mostra>. Conserto: <...>"`, e você segue para o passo 6
(o `COMPROVACAO.md`, "Quando o Claude bloquear").

## 6. Fechar a área e dizer o que achou

```sh
ronda areas fechar <área>
ronda situacao --abrir
```

O `fechar` recusa se faltar pista sem julgamento. Fechada, a área conta como inspecionada no painel, com o status
pelo que ela tem: **Vulnerável** (alguma vulnerabilidade confirmada ou comprovada), **Com suspeitas** ou **Sem
vulnerabilidades**. O selo no canto do painel diz o nível do Ronda no projeto: 1 (a leitura do código) ou 2 (a
comprovação, com a autorização gravada ou o completo configurado). Sem navegador, ou numa rodada sem conversa,
`ronda situacao`. Escreva para quem não é especialista, curto:

1. **O que a área tem:** cada vulnerabilidade numa linha, com o que permite e o que precisa ser feito para
   corrigir; as suspeitas à parte, com o que falta para comprová-las; e quantos pontos foram descartados.
2. **A frase honesta:** o que foi olhado (esta área, pelo código, e o que foi provado de fora) e o que falta (as
   outras áreas; o que precisa de login, que só o completo prova). Nunca "está seguro".
3. **A próxima área:** "A próxima pelo risco é <título>, com N pontos suspeitos. Posso olhar?" E espere.
4. Quando a pessoa parar, ou todas as áreas forem olhadas, o próximo passo é o completo:
   - o `ambiente` viu Docker e o Supabase CLI: ofereça **"eu configuro o completo agora"** (é o
     [`INICIAR.md`](INICIAR.md); ele usa as áreas deste mapa);
   - não viu: diga numa frase o que o completo precisa (o Docker e o Supabase CLI) e o que ele prova a mais.
5. Se o Claude Code pediu alguma permissão no caminho, diga qual foi e por quê.

## Corrigir o que foi achado

A correção é código do projeto: uma migration nova em `supabase/migrations/` com o que o achado propõe (o RLS, a
policy, o `revoke` do anon, a view com `security_invoker`, o bucket privado). Não mude uma migration que já existe.
Só escreva a correção se a pessoa pedir; mostre a migration antes. Com a correção commitada, registre o commit:

```sh
ronda achado correcao F-NNN --commit <commit>
```

A correção só vale no ar: o painel mostra "corrigida no código, aguardando publicação" até aquele commit chegar à
branch de produção (por merge ou squash), e "corrigida" depois, sozinho. A pessoa publica (o merge na branch de
produção, `supabase db push`, ou o SQL no painel do projeto); o Ronda nunca publica nem escreve na produção. Depois de
publicado, para o que foi provado de fora:

```sh
ronda rapido reteste F-NNN
```

É a mesma leitura sem login, só daquele achado, dentro da autorização que já existe: se agora não lê nada, o
achado fecha. Se ainda lê, continua aberto e o reteste diz o que voltou. A suspeita forte que a leitura de fora
não alcança fecha pelo completo (o `INSPECIONAR.md` comprova e o reteste fecha).
