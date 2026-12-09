# Ronda

Inspeção de segurança de qualquer projeto, dentro do Claude Code. Qualquer stack, com ou sem banco, com ou sem
Docker: o Ronda é conhecimento (o que um inspetor de segurança sabe) e um lugar para guardar o que importa. O
Claude da pessoa, que já conhece o repositório, escolhe o caminho.

## Instale em 1 minuto

Abra o Claude Code, cole a frase abaixo na conversa e, quando ele terminar, abra uma sessão nova. A página
[pedro-codar.github.io/ronda](https://pedro-codar.github.io/ronda/) explica passo a passo, com o botão de copiar.

```text
Instale o plugin Ronda para mim, seguindo estes passos. Ao terminar cada passo, me diga em uma linha o que fez e qual é o próximo.
1. Confira se tenho o git e o Node 24 ou mais novo. Se faltar algum, me ajude a instalar, com explicações simples, e só depois siga.
2. Rode `claude plugin marketplace add pedro-codar/ronda` e depois `claude plugin install ronda@ronda`. Se o comando `claude` não existir neste computador, me mostre num bloco de código, para eu copiar, os dois comandos que eu digito aqui na conversa, um de cada vez, com o @ comum do teclado (não troque por outro símbolo):
   /plugin marketplace add pedro-codar/ronda
   /plugin install ronda@ronda
   Quando eu disser que digitei os dois, siga para o passo 3.
3. Ligue a atualização automática: no arquivo de configurações deste Claude Code (normalmente `~/.claude/settings.json`; se a variável `CLAUDE_CONFIG_DIR` estiver definida, o `settings.json` dessa pasta), dentro de `extraKnownMarketplaces`, deixe a entrada `"ronda": { "source": { "source": "github", "repo": "pedro-codar/ronda" }, "autoUpdate": true }`. Mescle com o que já existe no arquivo, sem apagar nada.
4. No fim, me diga que a instalação terminou e que não falta mais nada, e o que fazer agora: abrir uma sessão nova do Claude Code (ou digitar `/reload-plugins`) e depois digitar `/ronda` na pasta do meu projeto.
```

A frase liga a atualização automática, para as versões novas chegarem sozinhas. Ela vem depois do `marketplace add`
porque esse comando regrava a entrada do marketplace sem o `autoUpdate`.

## Suporte

Dúvidas e problemas, de graça, pelo WhatsApp [(73) 9 9807-4737](https://wa.me/5573998074737) ou pelo e-mail
[calmaraapp@gmail.com](mailto:calmaraapp@gmail.com). Use esses canais, e não as issues do repositório: as issues são
públicas, e uma vulnerabilidade do seu sistema ficaria exposta.

## O que o Ronda faz

Numa rodada, o Claude:

1. lê **o que está no ar** (a branch que vai para produção, descoberta sozinha), não a pasta de trabalho;
2. monta o **mapa do negócio**: quem usa o sistema, o que cada um pode e não pode, o que vale dinheiro e as regras
   que nunca podem quebrar ("Um aluno nunca vê a nota de outro aluno");
3. divide o sistema em **áreas pelas telas** (o menu, as rotas, as telas, com os nomes que a pessoa vê), cada uma
   com quem a usa, e põe nelas **as partes do sistema** (tabelas, coleções, rotas, funções, filas, buckets). O Ronda
   confere a lista contra o que o código mostra e cobra o que ficou de fora; a tela nova vira área nova, e a área
   cuja tela saiu do sistema é arquivada, com o histórico;
4. a partir do segundo `/ronda`, inspeciona **uma área por vez, até o fim** (a primeira é a do dinheiro e dos dados pessoais): percorre o
   **catálogo de vulnerabilidades** contra cada parte e cada regra da área, e registra o que achou. A rodada só fecha
   quando cada parte foi olhada, ou pulada com um motivo real (fora do escopo, não se aplica): nada de "olhei uma
   amostra" nem de "não deu tempo";
5. **comprova** o que achou, na mesma rodada, com um sim só da pessoa: poucas requisições no sistema dela, com contas que o próprio
   Claude criar, sem apagar nem estragar nada e sem tocar em dado de cliente real. Cada comprovação fica gravada
   como evidência (o que quem tem direito vê e o que a outra conta conseguiu, sem segredo): "comprovada" só com ela.
   O que entra numa conta sem a senha se comprova contra uma conta de teste do próprio Ronda, nunca contra a de uma
   pessoa ou a do administrador. Cada conta de teste fica registrada e, no fim da área, o Ronda a lista e oferece
   apagar (pelo próprio app, quando há como), só com o sim da pessoa;
6. propõe o **conserto** no código, do jeito que o projeto já trabalha: agrupa por causa, das críticas para as
   baixas, faz o plano antes de mexer (o que muda, quem pode ser afetado, o risco), testa numa cópia antes de
   publicar, diz como desfazer, nunca aplica em produção sem a pessoa e, depois de publicado, comprova de novo que
   fechou;
7. **aprende** o que é deste projeto e guarda em `.ronda/`, sem nada sair do computador.

Tudo aparece num **painel** enxuto, em linguagem de negócio e fiel ao que está no ar: no topo, cada nível pelo
nome (as vulnerabilidades comprovadas ao vivo, as confirmadas pelo código e as suspeitas, cada uma com o motivo) e o
quanto do sistema foi conferido na versão do ar (a parte que mudou no ar depois de olhada volta a contar como não
conferida); um aviso só quando há correção no código que ainda não está no ar; e as áreas, cada uma com as regras
do negócio dela (de pé, quebrada ou ainda não testada) e um selo que segue a cobertura: "Não inspecionada" sem
nenhuma parte conferida, "Inspeção incompleta · 5 de 10" com parte sem conferir, e "Nenhuma vulnerabilidade
encontrada" só com todas conferidas. Cada
vulnerabilidade e cada suspeita traz a frase pronta para pedir ao Claude Code. Quando o Ronda cria contas de teste no
sistema, o painel mostra "Contas de teste criadas pelo Ronda", com as que continuam lá e as já apagadas. O mapa do negócio e o aprendizado
ficam em `.ronda/`, fora da página: o que estiver errado no negócio, a pessoa diz ao Claude. O painel é uma página
local, sem nada da internet, que mostra o que está no ar e se atualiza enquanto estiver aberta.

## Onde funciona

Só no **Claude Code** (no terminal, no app de desktop ou na extensão do editor), aberto na pasta do projeto. O Ronda
precisa de terminal, de `git` e do [Node 24](https://nodejs.org) ou mais novo na máquina. Não funciona no chat do
claude.ai nem no Cowork, que não rodam comandos na pasta do projeto.

## Instalar

Precisa do [Claude Code](https://code.claude.com) e do [Node 24](https://nodejs.org) ou mais novo:

```sh
claude plugin marketplace add pedro-codar/ronda
claude plugin install ronda@ronda
```

**Use só no seu próprio sistema, ou com autorização do dono dele:** para comprovar o que encontra, o Ronda faz
requisições de verdade ao sistema.

Sem `npm install`, sem Docker, sem conta de teste. Para as versões novas chegarem sozinhas, ligue a atualização
automática: `/plugin` → Marketplaces → ronda (ou use a frase de [Instale em 1 minuto](#instale-em-1-minuto), que já
liga). Para atualizar na hora: `claude plugin update ronda@ronda`.

## Usar

Abra o Claude Code na pasta do projeto e peça **`/ronda`** (ou "o meu projeto está seguro?"). Na primeira vez, o
Claude só organiza: monta o mapa do sistema inteiro, abre o painel com as áreas na ordem do caminho de quem ataca (todas "Não
inspecionada") e sugere por onde começar ("Sugiro começar por Cadastro e login, por onde quem ataca entra. Digite /ronda
para inspecionar, ou peça outra área"), dizendo quanto tempo cada área leva (pequena, média ou grande, com os minutos
aproximados). Cada `/ronda` seguinte é uma área inspecionada até o fim, com a comprovação, e termina dizendo a
próxima. Dá para parar a qualquer momento: o que foi olhado fica guardado, e o próximo `/ronda` diz que está
retomando a área de onde parou. "Ronda, inspeciona a área X" escolhe a área. O Claude não faz
pergunta técnica: decide e diz, em palavras simples, o que considerou. As únicas perguntas são o sim para as
comprovações (uma vez só: "Este sistema é seu, ou você tem autorização do dono para testá-lo? Se for, posso fazer
requisições nele, com contas que eu mesmo criar, para comprovar o que encontrei?"), o sim para apagar as contas de teste que ele criou (no fim de cada área) e, no conserto, o sim
para a correção que muda o que alguém com direito faz ou pode quebrar algo (sempre com a recomendação do Claude).

Depois, pelo painel ou na conversa:

- "Ronda, corrija a vulnerabilidade F-001": o conserto no código, do jeito que o projeto trabalha;
- "Ronda, comprove a suspeita F-002": a comprovação que faltava;
- "o atendente pode ver todos os pedidos, é assim mesmo": o Claude ajusta o mapa do negócio. Nada depende disso:
  sem correção, o Ronda segue com o que o código mostra.

## O painel ao vivo

Peça ao Claude "abre o painel do Ronda". Abrir o painel já é ao vivo: ninguém precisa ligar nada.

- **O que faz:** ao abrir, a página busca o que está no ar (o `git fetch` da branch de produção) e, enquanto estiver
  visível, de 15 em 15 minutos; o botão "Atualizar agora" busca na hora. A linha do topo diz "Reflete o que está no
  ar · atualizado às 14:05". Se a busca falhar (sem internet, acesso que pede login), nada se apaga: a página
  mantém o que tinha e diz o erro numa frase, na mesma linha.
- **Como funciona:** `ronda painel` sobe um servidor local do próprio Node, só em `127.0.0.1`, numa porta livre, com
  uma chave aleatória no endereço, e abre o navegador (o endereço também é impresso, para quem roda o Claude Code
  em outra máquina abrir com redirecionamento de porta). Ele recusa o pedido sem a chave e o que vier com outro
  `Host`, não tem CORS, só lê o projeto e só escreve em `.ronda/dados/`. Abrir de novo reaproveita o que já está de
  pé, se for da mesma versão do Ronda; o de outra versão (o plugin foi atualizado com a aba ainda aberta) é desligado
  e trocado, para não servir o código de antes. A página pronta fica guardada: o servidor só a monta de novo quando os dados do `.ronda/` mudam (o commit do
  ar incluído), e as consultas ao git de cada montagem vão em lote, então ela abre rápido mesmo num projeto com
  milhares de partes. `ronda painel --sem-abrir` (ou `RONDA_SEM_ABRIR=1`) sobe o painel sem abrir o navegador
  desta máquina: é o que os testes usam.
- **Quando para:** fechada a página, o servidor sai sozinho em cerca de 2 minutos. Antes da primeira abertura ele
  espera até 10 minutos (quem acompanha pelo celular demora a abrir o endereço). Não fica nada rodando nem
  agendado no sistema.
- **Sem janela:** quando a sessão não tem como abrir o navegador na tela da pessoa (ela acompanha pelo celular, pelo
  Remote Control, ou a sessão roda sem tela), o Claude entrega a foto do painel como arquivo em vez do endereço ao
  vivo, que só abre nesta máquina.
- **O que nunca faz:** inspecionar, chamar a IA, gastar o plano ou falar com outro lugar além do remoto do próprio
  repositório, só para leitura.

A foto do painel continua em `.ronda/dados/situacao.html`, sem script: ela diz de quando é ("Foto de 05/12, 14:05")
e como ver ao vivo.

## O que o Ronda roda, envia e busca

Tudo num lugar só, para quem quer saber exatamente o que acontece na máquina:

- **Roda:** só o `node` com a linha de comando do próprio plugin (`node "${CLAUDE_PLUGIN_ROOT}/src/cli.ts"`), que é
  quem guarda os achados, a cobertura e o painel. É código TypeScript legível, que o Node 24 roda direto: nada é
  compilado, baixado ou instalado (sem `npm install`, sem `npx`, sem dependência). O plugin não tem hook, não tem
  servidor MCP e não muda as permissões do Claude Code. Além do Node, o código chama o `git` do projeto (ler a branch
  de produção, o `git fetch`, o `git log` local que acha o commit do conserto pela linha `Ronda: F-NNN` e o nome de
  quem registra o achado) e o comando do sistema que abre o navegador no painel.
- **Busca:** o `git fetch` da branch de produção no remoto do próprio repositório da pessoa, só para leitura, com as
  credenciais que o git dela já tem (o Ronda nunca pede nem guarda senha ou chave).
- **Envia:** nada sai do código do Ronda para fora da máquina. Na **comprovação**, quem faz as requisições é o Claude,
  e só no sistema da própria pessoa, só depois do sim dela (gravado em `.ronda/dados/`), com contas que ele mesmo
  criar, sem apagar nada e sem tocar em dado de cliente real. As contas de teste ficam registradas em
  `.ronda/dados/contas-de-teste.json` e só são apagadas com outro sim dela.
- **Serve:** o painel ao vivo é um servidor local do Node, só em `127.0.0.1`, com uma chave aleatória no endereço;
  sai sozinho quando a página fecha.
- **Nunca:** nada vai para a Anthropic, para o autor do Ronda ou para terceiros. Não há telemetria, conta nem
  servidor do Ronda.

O que o Ronda lê, manda e guarda está também na [política de privacidade](PRIVACIDADE.md).

## O que fica no projeto

| Onde | O quê |
| --- | --- |
| `.ronda/negocio.json` | o mapa do negócio |
| `.ronda/partes.json` | as áreas e as partes do sistema |
| `.ronda/aprendizado.json` | o que o Ronda aprendeu deste projeto |
| `.ronda/producao.json` | de onde sai o que está no ar (só quando a pessoa corrige) |
| `.ronda/dados/` | fora do git: os achados, as evidências, a cobertura, a autorização, as contas de teste que o Ronda criou no sistema (`contas-de-teste.json`: o e-mail de teste, a data, a área e se já foi apagada, nunca a senha), as pendências, os briefs de conserto, a foto do painel (`situacao.html`), a última leitura do ar (`atualizacao.json`) e o endereço do painel ao vivo enquanto ele está aberto (`painel.json`) |

`.ronda/` vai para o git do projeto (o git desfaz qualquer engano). Um `.ronda/` da 0.x continua legível: os achados
antigos aparecem no painel e as áreas antigas valem até existir o `partes.json`.

## Comandos

Quem chama é o Claude; a lista completa está em `node "${CLAUDE_PLUGIN_ROOT}/src/cli.ts" ajuda`.

| Comando | Para quê |
| --- | --- |
| `producao [ver\|descobrir]` | descobre a branch de produção, faz o `git fetch` e tira o código dela para ler |
| `negocio conferir\|ver` | confere e mostra o mapa do negócio |
| `partes conferir\|ver` | confere a lista das partes contra o que o código mostra |
| `rodada abrir\|olhei\|falta\|fechar\|ver` | uma área por rodada (sem `--area`, a próxima da lista); o `fechar` recusa enquanto faltar parte ou a comprovação, e diz a próxima área |
| `evidencia grava\|ver` | a prova gravada de cada comprovação: o controle e a tentativa, sem segredo |
| `achado novo\|muda\|correcao\|brief\|ver` | os achados: comprovada (com a evidência), confirmada pelo código ou suspeita forte (sempre com o motivo); o brief leva o conserto para outra sessão, e o commit do conserto com a linha `Ronda: F-NNN` no fim da mensagem é ligado sozinho (o `correcao` é para o commit sem ela) |
| `pendencia nova\|lista\|responder\|resolver` | a decisão de negócio que espera a pessoa, sem parar a rodada |
| `autorizar [--nao\|ver\|retirar]` | a resposta única à pergunta das comprovações (o não também fica gravado) |
| `conta nova\|lista\|apagada\|manter` | as contas de teste que o Claude criou no sistema: registradas logo que nascem, listadas no fim da área e apagadas só com o sim da pessoa |
| `aprendi` | o aprendizado do projeto |
| `painel [--sem-abrir]` | o painel ao vivo: mostra o que está no ar e se atualiza enquanto estiver aberto; `--sem-abrir` não abre o navegador |
| `situacao [--abrir [--sem-abrir]]` | a foto do painel e o placar; `--abrir` abre o painel ao vivo |
| `atualizar` | a leitura do ar sem IA, que o painel ao vivo usa: o `git fetch`, a correção dos commits com a linha `Ronda: F-NNN` e a foto de novo |

## Desenvolver

O código, os testes e os sistemas-exemplo ficam no [repositório do Ronda](https://github.com/pedro-codar/ronda); o
que se instala é só esta pasta.

## Licença

O Ronda é distribuído sob a [Apache License 2.0](LICENSE). O software é fornecido "no estado em que se encontra", sem
garantia de nenhum tipo.
