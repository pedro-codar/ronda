# Ronda

Inspeção de segurança de qualquer projeto, dentro do Claude Code. Qualquer stack, com ou sem banco, com ou sem
Docker: o Ronda é conhecimento (o que um inspetor de segurança sabe) e um lugar para guardar o que importa. O
Claude da pessoa, que já conhece o repositório, escolhe o caminho.

Numa rodada, o Claude:

1. lê **o que está no ar** (a branch que vai para produção, descoberta sozinha), não a pasta de trabalho;
2. monta o **mapa do negócio**: quem usa o sistema, o que cada um pode e não pode, o que vale dinheiro e as regras
   que nunca podem quebrar ("Um aluno nunca vê a nota de outro aluno");
3. divide o sistema em **áreas pelas telas** (o menu, as rotas, as telas, com os nomes que a pessoa vê), cada uma
   com quem a usa, e põe nelas **as partes do sistema** (tabelas, coleções, rotas, funções, filas, buckets). O Ronda
   confere a lista contra o que o código mostra e cobra o que ficou de fora; a tela nova vira área nova, e a área
   cuja tela saiu do sistema é arquivada, com o histórico;
4. percorre o **catálogo de vulnerabilidades** contra cada parte e cada regra, e registra o que achou. A rodada só
   fecha quando cada parte foi olhada, ou pulada com o motivo: nada de "olhei uma amostra";
5. **comprova** o que achou, com um sim só da pessoa: poucas requisições no sistema dela, com contas que o próprio
   Claude criar, sem apagar nem estragar nada e sem tocar em dado de cliente real. Cada comprovação fica gravada
   como evidência (o que quem tem direito vê e o que a outra conta conseguiu, sem segredo): "comprovada" só com ela;
6. propõe o **conserto** no código, do jeito que o projeto já trabalha: agrupa por causa, das críticas para as
   baixas, faz o plano antes de mexer (o que muda, quem pode ser afetado, o risco), testa numa cópia antes de
   publicar, diz como desfazer, nunca aplica em produção sem a pessoa e, depois de publicado, comprova de novo que
   fechou;
7. **aprende**: o que é deste projeto fica em `.ronda/`; o que é geral vira uma proposta anônima para melhorar o
   Ronda, que só sai do computador com o sim da pessoa.

Tudo aparece num **painel** enxuto, em linguagem de negócio e fiel ao que está no ar: no topo, as vulnerabilidades
comprovadas, as suspeitas (cada uma com o motivo) e o quanto do sistema foi conferido na versão do ar (a parte que
mudou no ar depois de olhada volta a contar como não conferida); um aviso só quando há correção no código que ainda
não está no ar; e as áreas, cada uma com as regras do negócio dela (de pé, quebrada ou ainda não testada). Cada
vulnerabilidade e cada suspeita traz a frase pronta para pedir ao Claude Code. O mapa do negócio e o aprendizado
ficam em `.ronda/`, fora da página: o que estiver errado no negócio, a pessoa diz ao Claude. O painel é uma página
local, sem script e sem nada da internet.

## Instalar

Precisa do [Claude Code](https://code.claude.com) e do [Node 24](https://nodejs.org) ou mais novo:

```sh
claude plugin marketplace add pedro-codar/ronda
claude plugin install ronda@ronda
```

Sem `npm install`, sem Docker, sem conta de teste. Para atualizar: `claude plugin update ronda@ronda`.

## Usar

Abra o Claude Code na pasta do projeto e peça **`/ronda`** (ou "o meu projeto está seguro?"). O Claude não faz
pergunta técnica: decide e diz, em palavras simples, o que considerou. As únicas perguntas são o sim para as
comprovações (uma vez só: "Posso fazer requisições no seu sistema, com contas que eu mesmo criar, para comprovar o
que encontrei?"), o sim para uma proposta de melhoria sair para o Ronda e, no conserto, o sim para a correção que
muda o que alguém com direito faz ou pode quebrar algo (sempre com a recomendação do Claude).

Depois, pelo painel ou na conversa:

- "Ronda, corrija a vulnerabilidade F-001": o conserto no código, do jeito que o projeto trabalha;
- "Ronda, comprove a suspeita F-002": a comprovação que faltava;
- "o atendente pode ver todos os pedidos, é assim mesmo": o Claude ajusta o mapa do negócio. Nada depende disso:
  sem correção, o Ronda segue com o que o código mostra.

## Atualização automática

Opcional, e só quando a pessoa pede ao Claude ("liga a atualização automática do Ronda"). O painel mostra, ao lado
das áreas, se está acompanhando o que está no ar ou parado numa foto.

- **O que faz:** uma tarefa do sistema operacional, do próprio usuário e sem administrador (o Agendador de Tarefas
  no Windows, o `launchd` no macOS, um timer do `systemd --user` ou o `crontab` no Linux), roda `ronda atualizar` a
  cada hora: o `git fetch` da branch de produção e o painel de novo (as áreas que mudaram no ar, as correções que
  chegaram ao ar, o sistema conferido). O painel aberto se recarrega sozinho.
- **O que nunca faz:** inspecionar, chamar a IA, gastar o plano, escrever fora de `.ronda/dados/` ou falar com
  outro lugar além do remoto do próprio repositório, só para leitura. Se o `git fetch` falhar (sem internet,
  acesso que pede login), nada se apaga: o painel diz o erro numa frase.
- **Como desligar:** peça ao Claude "desliga a atualização automática do Ronda" (ou `ronda agenda desligar`). Sai
  tudo o que foi criado: a tarefa do sistema e os arquivos dela em `.ronda/dados/agenda/`.

## O que fica no projeto

| Onde | O quê |
| --- | --- |
| `.ronda/negocio.json` | o mapa do negócio |
| `.ronda/partes.json` | as áreas e as partes do sistema |
| `.ronda/aprendizado.json` | o que o Ronda aprendeu deste projeto |
| `.ronda/propostas-para-o-ronda/` | as propostas anônimas, esperando o sim |
| `.ronda/producao.json` | de onde sai o que está no ar (só quando a pessoa corrige) |
| `.ronda/dados/` | fora do git: os achados, as evidências, a cobertura, a autorização, as pendências, os briefs de conserto, o painel (`situacao.html`) e a atualização automática (`agenda.json`, `agenda/`) |

`.ronda/` vai para o git do projeto (o git desfaz qualquer engano). Um `.ronda/` da 0.x continua legível: os achados
antigos aparecem no painel e as áreas antigas valem até existir o `partes.json`.

## Comandos

Quem chama é o Claude; a lista completa está em `node src/cli.ts ajuda`.

| Comando | Para quê |
| --- | --- |
| `producao [ver\|descobrir]` | descobre a branch de produção, faz o `git fetch` e tira o código dela para ler |
| `negocio conferir\|ver` | confere e mostra o mapa do negócio |
| `partes conferir\|ver` | confere a lista das partes contra o que o código mostra |
| `rodada abrir\|olhei\|falta\|fechar\|ver` | a rodada e a cobertura; o `fechar` recusa enquanto faltar parte |
| `evidencia grava\|ver` | a prova gravada de cada comprovação: o controle e a tentativa, sem segredo |
| `achado novo\|muda\|correcao\|brief\|ver` | os achados: comprovada (com a evidência), confirmada pelo código ou suspeita forte (sempre com o motivo); o brief leva o conserto para outra sessão |
| `pendencia nova\|lista\|responder\|resolver` | a decisão de negócio que espera a pessoa, sem parar a rodada |
| `autorizar [ver\|retirar]` | o sim único para as comprovações |
| `aprendi` | o aprendizado do projeto |
| `proposta nova\|lista\|texto\|enviada` | as propostas anônimas para o Ronda |
| `situacao [--abrir]` | o painel |
| `atualizar` | o painel acompanhando o ar, sem IA: o `git fetch` e o painel de novo |
| `agenda ligar [--a-cada <min>]\|desligar\|ver` | a atualização automática (só quando a pessoa pede) |

## Desenvolver

```sh
npm run check          # tipos + testes (inclui o teste que recusa rastro do sistema de origem)
npm run exemplo-api    # o sistema-exemplo sem banco (porta 56380)
npm run exemplo:subir  # o sistema-exemplo Supabase, nas portas 563xx (precisa do Supabase CLI)
```

Há dois sistemas-exemplo com vulnerabilidades plantadas de propósito: `exemplo-api/` (uma bilheteria em Node puro,
sem banco) e `exemplo/` (um gerenciador de tarefas em Supabase). O teste de ponta a ponta
(`test/ponta-a-ponta.test.ts`) roda uma rodada inteira no `exemplo-api/` pela linha de comando. Os gabaritos ficam
em `test/gabarito/`, e quem inspeciona um exemplo nunca os lê.
