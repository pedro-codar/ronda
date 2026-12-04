# O primeiro uso: o modo rápido

É como todo mundo começa. Não precisa de Docker, de Supabase local, de conta de teste nem de perfil: o Ronda lê o
código do projeto (a leitura) e, com a autorização da pessoa, confirma as suspeitas com algumas leituras SEM LOGIN
no projeto hospedado dela, só com a chave pública que já está no site (a comprovação). A pessoa tem o primeiro
resultado em um minuto e sabe o que fazer a seguir.

Todo comando é `node "${CLAUDE_PLUGIN_ROOT}/src/cli.ts" <comando> --projeto <pasta do projeto>` (abaixo,
`ronda <comando>`), escrito sempre nessa forma: é a forma que a skill libera no Claude Code. A pasta do projeto é a
raiz do repositório (a que tem `supabase/`, ou o app).

**Antes de comprovar qualquer coisa, leia as regras da comprovação: [`COMPROVACAO.md`](COMPROVACAO.md).** Elas
valem aqui inteiras: só o projeto da própria pessoa, a autorização uma vez só, poucas leituras, nenhum dado real
guardado, nada no ar além da leitura sem login, e o que fazer quando o Claude bloquear.

## O que este modo garante

- **Nunca "tudo certo".** O rápido vê só o que um visitante sem login vê. O resto (o que precisa de login, a
  escrita, as Edges) fica como suspeita até o completo comprovar.
- **Pergunte só o necessário:** a autorização (uma vez, junto com "este é o seu projeto?") e, se algo vazou, se é
  público de propósito. Mais nada.
- **Node 24 ou mais novo** (`node --version`). Abaixo dele, diga à pessoa que o Ronda precisa do Node 24 ou mais novo
  (https://nodejs.org) e pare.

## Os comandos e quando usar cada um

A ordem natural é a da lista, mas você decide pelo que vê: numa rodada seguinte, com a autorização gravada, vá
direto do `ler` ao `provar`.

- **`ronda ambiente`**: o que a máquina tem (Node, Docker, Supabase CLI, o Supabase local de pé). Guarde a
  resposta para o fim: é ela que diz se dá para oferecer o completo. Mesmo com o completo de pé, o primeiro uso é
  o rápido (a não ser que a pessoa tenha pedido o completo).
- **`ronda rapido ler`**: acha o projeto hospedado (a URL e a chave pública no `.env` do front ou no
  `createClient`) e lê as migrations, as policies, as funções, os buckets e as Edges pelas classes do catálogo.
  Saem as SUSPEITAS, cada uma com a classe, o motivo, onde está e como comprovar. No fim, ele diz se a comprovação
  já está autorizada para aquele endereço; se não, imprime o texto da autorização.
  - Mais de um endereço no repositório: o Ronda pega o de fora antes do desta máquina e lista os outros. Se não for
    o certo, pergunte qual é o de produção e rode `ronda rapido ler --url <endereço>` (só aceita um dos que o
    repositório declara).
  - Não achou o projeto: diga o que faltou (a URL ou a chave pública) e entregue só as suspeitas do código. Não
    peça a chave nem a URL no chat.
- **A autorização** (só se o `ler` pediu): uma mensagem com a confirmação do projeto e o texto que o `ler`
  imprimiu, em palavras simples. Com o sim, `ronda rapido aprovar --por "<quem>"`. Sem o sim, pule para o fim só
  com as suspeitas do código e diga que a comprovação espera a autorização.
- **`ronda rapido plano`**: as leituras da rodada (`--teto N` para menos). Com a autorização gravada, mostre-o em
  uma ou duas linhas ("vou fazer 14 leituras sem login em <host>: 9 tabelas, 3 funções, 2 buckets") e siga, sem
  perguntar.
- **`ronda rapido provar`**: a comprovação. Leia o resultado pelo [juiz](JUIZ.md) (a regra 13). Cada leitura sai
  como `VAZOU`, `nada lido`, `recusado`, `não existe` ou `inconclusivo`; o que vazou vira achado `F-NNN` com o
  nível `provado de fora` e o conserto proposto. Se algo vazou, pergunte **uma vez, numa mensagem só**, se algum é
  público de propósito (a vitrine do site, a lista de planos), com o padrão "não é público" para quem não
  responder. O que ela confirmar: `ronda rapido publico <objeto> --motivo "<as palavras dela>" --por "<quem>"` (vai
  para `.ronda/publico.json` e não é lido de novo).
- **O Claude bloqueou** a comprovação (recusa, resposta cortada, modelo trocado): não insista. Cada suspeita que
  ficou sem comprovar vira `ronda achado suspeita --alvo <objeto> --perigo <...> --nota "<o que o código mostra>.
  Conserto: <...>"` e você segue para o fim (o `COMPROVACAO.md`, "Quando o Claude bloquear").
- **`ronda situacao --abrir`**: a página para a pessoa (sem navegador, ou sem conversa, `ronda situacao`).

## O que dizer no fim

Escreva para quem não é especialista, curto:

1. **O que foi comprovado de fora:** cada achado numa linha, com o que qualquer pessoa na internet consegue ver e
   o conserto em uma frase.
2. **As suspeitas:** quantas, as mais graves numa linha cada, e que são o que o código aponta, ainda sem
   comprovação. As suspeitas fortes (o Claude bloqueou) com as duas linhas das saídas (`COMPROVACAO.md`).
3. **A frase honesta do painel:** "X suspeitas, Y provadas de fora; o completo prova o resto". Nunca "está seguro".
4. **O próximo passo, um só:** consertar o que foi comprovado (abaixo) e, para o resto, o completo:
   - o `ambiente` viu Docker e o Supabase CLI: ofereça **"eu configuro o completo agora"** (o
     [`INICIAR.md`](INICIAR.md); ele sobe o Supabase local do projeto e cria as contas de teste);
   - não viu: diga numa frase o que o completo precisa (o Docker e o Supabase CLI) e o que ele comprova a mais.
5. Se o Claude Code pediu alguma permissão no caminho, diga qual foi e por quê.

## Consertar o que foi comprovado de fora

O conserto é código do projeto: uma migration nova em `supabase/migrations/` com o que o achado propõe (o RLS, a
policy, o `revoke` do anon, a view com `security_invoker`, o bucket privado). Não mude uma migration que já existe.
Só escreva o conserto se a pessoa pedir; mostre a migration antes. A pessoa publica (`supabase db push`, ou o SQL no
painel do projeto); o Ronda nunca publica nem escreve na produção. Depois de publicado:

```sh
ronda rapido reteste F-NNN
```

É a mesma leitura sem login, só daquele achado, dentro da autorização que já existe: se agora não lê nada, o
achado fecha. Se ainda lê, continua aberto e o reteste diz o que voltou.
