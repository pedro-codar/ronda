# O primeiro uso: o modo rápido

É como todo mundo começa. Não precisa de Docker, de Supabase local, de conta de teste nem de perfil: o Ronda lê o
código do projeto e, com o sim da pessoa, faz algumas leituras SEM LOGIN no projeto hospedado dela, só com a chave
pública que já está no site. A pessoa tem o primeiro resultado em um minuto e sabe o que fazer a seguir.

Todo comando é `node "${CLAUDE_PLUGIN_ROOT}/src/cli.ts" <comando> --projeto <pasta do projeto>` (abaixo,
`ronda <comando>`), escrito sempre nessa forma: é a forma que a skill libera no Claude Code. A pasta do projeto é a
raiz do repositório (a que tem `supabase/`, ou o app).

## Regras do modo rápido

1. **Só leitura, só o próprio projeto, só com o sim.** Nenhum pedido sai antes de a pessoa ver o plano e dizer
   sim. Nada de escrita, cadastro, login, Edge ou rajada: a trava do Ronda recusa, e você não tenta outro jeito
   (nem curl, nem WebFetch, nem o navegador).
2. **Nunca a chave secreta.** O Ronda usa só a chave pública que o repositório entrega ao front. Se ele achar a
   service_role ou a `sb_secret_` num lugar que vai para o navegador, isso é suspeita crítica; nunca leia o valor
   nem o repita.
3. **Sem dado real.** A evidência guarda a contagem, os nomes das colunas e uma amostra mascarada. Nunca peça,
   mostre ou copie um valor lido.
4. **Nunca "tudo certo".** O rápido vê só o que um visitante sem login vê. O resto (o que precisa de login, a
   escrita, as Edges) fica como suspeita até o completo provar.
5. **Pergunte só o necessário:** o sim do plano e, se algo vazou, se é público de propósito. Mais nada.

## 1. A máquina

```sh
node --version
ronda ambiente
```

Node abaixo do 24: diga à pessoa que o Ronda precisa do Node 24 ou mais novo (https://nodejs.org) e pare. O
`ambiente` diz se esta máquina tem Docker e o Supabase CLI; guarde a resposta para o fim. Mesmo com o completo de
pé, o primeiro uso é o rápido (a não ser que a pessoa tenha pedido o completo).

## 2. A leitura do código

```sh
ronda rapido ler
```

Ele acha o projeto hospedado (a URL e a chave pública no `.env` do front ou no `createClient`) e lê as
migrations, as policies, as funções, os buckets e as Edges do repositório pelas classes do catálogo. Saem as
SUSPEITAS, cada uma com a classe, o motivo, onde está e como provar: as que a leitura sem login prova e as que só o
completo prova. Se quiser entender uma suspeita, abra o arquivo e a linha que ela cita e a página da classe em
`${CLAUDE_PLUGIN_ROOT}/catalogo/`.

- **Mais de um endereço no repositório:** o Ronda pega o de fora antes do desta máquina e lista os outros. Se não
  for o certo, pergunte à pessoa qual é o de produção e rode `ronda rapido ler --url <endereço>` (só aceita um dos
  que o repositório declara).
- **Não achou o projeto:** diga o que faltou (a URL ou a chave pública) e entregue só as suspeitas do código; a
  prova de fora fica para quando o front declarar o projeto. Não peça a chave à pessoa no chat.

## 3. O plano e o sim

```sh
ronda rapido plano
```

Mostre à pessoa, numa mensagem só e em palavras simples: o host, quantas leituras, o que cada uma lê, e que nada é
escrito. Pergunte: **"Posso fazer estas N leituras sem login em <host>?"**. Na mesma mensagem, numa linha: "Depois do
seu sim, o Claude Code pode pedir para aprovar o comando do Ronda (`node "<pasta do plugin>/src/cli.ts" *`); é ele
que faz as leituras, com a trava de um host só". Espere a resposta.

- **Sim:** `ronda rapido aprovar --por "<nome da pessoa, ou 'a pessoa, na conversa'>"`. A aprovação fica gravada com
  a data e o host; as próximas rodadas no mesmo host não perguntam de novo (o plano ainda é mostrado).
- **Não, ou ninguém para responder** (rodada sem conversa): não aprove por ela. Pule para o passo 5 só com as
  suspeitas do código e diga que a prova de fora espera o sim.

## 4. A prova de fora

```sh
ronda rapido provar
```

Leia o resultado pelo [juiz](JUIZ.md) (a regra "provado de fora"). Cada leitura sai como `VAZOU`, `nada lido`,
`recusado`, `não existe` ou `inconclusivo`; o que vazou vira achado `F-NNN` com o nível `provado de fora` e o
conserto proposto.

Se algo vazou, pergunte à pessoa **uma vez, numa mensagem só**, se algum é público de propósito (a vitrine do site,
a lista de planos), com o padrão "não é público" para quem não responder. O que ela confirmar:
`ronda rapido publico <objeto> --motivo "<as palavras dela>" --por "<quem>"`. Vai para o perfil
(`.ronda/publico.json`) e não é lido nem cobrado de novo.

## 5. O que dizer no fim

```sh
ronda situacao --abrir
```

(Sem navegador, ou numa rodada sem conversa, `ronda situacao`.) Escreva para quem não é especialista, curto:

1. **O que foi provado de fora:** cada achado numa linha, com o que qualquer pessoa na internet consegue ver e o
   conserto em uma frase.
2. **As suspeitas:** quantas, as mais graves numa linha cada, e que são o que o código aponta, ainda sem prova.
3. **A frase honesta do painel:** "X suspeitas, Y provadas de fora; o completo prova o resto". Nunca "está seguro".
4. **O próximo passo, um só:** consertar o que foi provado de fora (abaixo) e, para o resto, o completo:
   - o `ambiente` viu Docker e o Supabase CLI: ofereça **"eu configuro o completo agora"** (é o
     [`INICIAR.md`](INICIAR.md); ele sobe o Supabase local do projeto e cria as contas de teste);
   - não viu: diga numa frase o que o completo precisa (o Docker e o Supabase CLI) e o que ele prova a mais.
5. Se o Claude Code pediu alguma permissão no caminho, diga qual foi e por quê.

## Consertar o que foi provado de fora

O conserto é código do projeto: uma migration nova em `supabase/migrations/` com o que o achado propõe (o RLS, a
policy, o `revoke` do anon, a view com `security_invoker`, o bucket privado). Não mude uma migration que já existe.
Só escreva o conserto se a pessoa pedir; mostre a migration antes. A pessoa publica (`supabase db push`, ou o SQL no
painel do projeto); o Ronda nunca publica nem escreve na produção. Depois de publicado:

```sh
ronda rapido reteste F-NNN
```

É a mesma leitura sem login, só daquele achado: se agora não lê nada, o achado fecha. Se ainda lê, continua aberto
e o reteste diz o que voltou.
