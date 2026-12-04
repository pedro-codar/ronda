# Automático: a rodada pela agenda (nível 4) e a caixa de pendências

Dois roteiros: **ligar a agenda** (quando a pessoa pede o nível 4, "liga a agenda do Ronda", "roda sozinho") e
**a rodada automática** (quando a agenda chama, ou a pessoa pede "roda uma rodada automática"). Mais o que
fazer quando a pessoa **responde uma pendência** ("responde a P-002: ..."). Siga a ordem, sem pular passo.

`ronda <comando>` abaixo é `node "${CLAUDE_PLUGIN_ROOT}/src/cli.ts" <comando> --projeto <pasta do projeto>`
(sem `--projeto`, vale a pasta atual).

**A regra de ouro da rodada automática: ninguém está do outro lado.** Ela nunca para esperando resposta e
nunca pergunta na conversa. Toda dúvida, decisão, aviso ou trabalho que espera a pessoa vira uma pendência na
caixa (`ronda pendencia nova`), e a rodada segue com o que dá para fazer. A resposta é lida pela rodada
seguinte.

## A. Ligar a agenda

1. **O perfil no nível 4.** No `.ronda/perfil.json`, `"automacao": 4` e
   `"agenda": { "via": "<app | loop | sistema>", "intervalo": <minutos, padrão 60> }`, e `"agenda": "pessoa"`
   ou `"padrao"` em `origem`. `ronda perfil conferir` verde. O nível 4 entrega como o 3: conserta numa branch,
   prova, e sobe a branch com a PR em rascunho quando o projeto tem remoto. **Nunca mescla, nunca publica.**
   Diga isso à pessoa, e também: quando a rodada conserta, ela volta a árvore para a branch de antes e o banco
   local para as migrations dela (`supabase db reset` e o cenário de novo), e dado local que não está no seed
   se perde.
2. **Onde a agenda roda**, nesta ordem (a primeira que a máquina tem). Agenda na nuvem não serve: a rodada
   precisa do Supabase local, que só existe nesta máquina.
   1. **Tarefa agendada do app Claude** (local): se você tem a ferramenta de tarefas agendadas do app (o nome
      tem `scheduled-tasks`), crie a tarefa com a pasta do projeto, o cron e o pedido que `ronda agenda ver`
      imprime. Nunca a de nuvem.
   2. **`/loop`**, numa sessão do Claude Code que fica aberta nesta pasta: `/loop <intervalo>m <o pedido>`
      (o `agenda ver` imprime a linha). Para quando a sessão fecha: diga isso à pessoa.
   3. **O agendador do sistema** (schtasks no Windows, crontab no Mac e no Linux): `ronda agenda ver` grava o
      script em `.ronda/dados/agenda/` e imprime o comando para registrar. O script roda primeiro o gatilho só
      olhando (segundos, sem Claude) e só chama o `claude -p` se há trabalho. **Registrar muda o sistema: só
      com o sim da pessoa.**
3. **As permissões.** Em qualquer via, a rodada roda sem ninguém para aprovar comando: sem as permissões do
   Ronda liberadas no projeto, ela para no primeiro `node`. O `agenda ver` imprime o bloco para o
   `.claude/settings.local.json` do projeto (`node`, `git`, `supabase`, `gh`, ler e escrever arquivo). Mostre-o à
   pessoa: **quem libera é ela**; você nunca escreve regra de permissão por conta própria.
4. **Sem ninguém para dizer sim** (a sessão é ela mesma uma rodada sem conversa): escreva a escolha no perfil,
   não registre nada no sistema, e deixe na caixa:
   `ronda pendencia nova --tipo decisao --titulo "Ligar a agenda do Ronda neste projeto?" --detalhe "<o comando de registrar que o agenda ver imprimiu>" --opcao "registrar como está" --opcao "outro intervalo (diga qual)" --padrao "a rodada só roda quando alguém pede"`. As permissões também: se faltam, uma pendência `--tipo decisao` com o bloco no `--detalhe`.
5. `ronda agenda ver` de novo: confira a agenda do perfil e diga à pessoa onde ela roda e como desligar.

## B. A rodada automática

### B.0 O gatilho (sempre primeiro, e nada antes dele)

```sh
ronda agenda gatilho
```

- **Saída 9**: nada mudou (ou o Supabase local está desligado, e o aviso já está na caixa). **Termine aqui**,
  com uma linha só, sem ler mais nada e sem outro comando. É isso que faz a rodada sem mudança custar segundos.
- **Saída 7**: outra rodada automática em curso, alguém com o exclusivo, ou uma inspeção correndo em pistas.
  Termine com uma linha.
- **Saída 4**: falta o perfil, ou o perfil não está no nível 4. Termine com uma linha dizendo isso (sem perfil
  não há caixa onde deixar a pergunta).
- **Saída 0**: há trabalho. Ele diz o que mudou, as **áreas para olhar** (com o porquê), os achados para o
  reteste, as respostas na caixa e o estado da árvore. A rodada está em curso (outra não começa até o
  `agenda fim`), mas **não segura o exclusivo**: as áreas dela correm em pistas, ao mesmo tempo. Onde os roteiros
  dizem `exclusivo pegar` (o que é do projeto inteiro, o conserto, a volta do banco), use
  `--para "rodada automática"`; o `agenda fim` o solta se ficou. Anote a branch em que o projeto está: é a da
  pessoa.

### B.1 A caixa: as respostas primeiro

`ronda pendencia lista`. Para cada **respondida**, faça o que a resposta pede, dentro do que o nível deixa:

- uma decisão de conserto (a opção escolhida): conserte esse achado nesta rodada (B.4);
- "aceito", "é de propósito": `ronda achado muda F-NNN --estado aceito --motivo "<a resposta>" --nota "decisão da pessoa (P-NNN)"`;
- uma dúvida respondida ("o membro pode, sim"): é a regra da casa; acrescente-a ao `.ronda/PERFIL.md` e use-a no
  julgamento desta rodada;
- uma proposta de classe aprovada: a resposta já a gravou em `.ronda/catalogo/`; inspecione com ela as áreas
  desta rodada (ela entra em `results` ou `coverage`) e resolva dizendo onde foi usada. Recusada: resolva, sem
  mais nada. "Ajustar": reescreva a página como a resposta pede e proponha de novo com `catalogo propor ...
  --substitui P-NNN` (isso já resolve a antiga);
- a agenda confirmada: registre como em A.2;
- o lote para um alvo que fala com fora ("Aprovar hoje um lote do req para <alvo>...?") com o sim: grave a
  aprovação com o que a pessoa respondeu, `ronda aprovar lote <alvo> --vezes <N do detalhe> --por "resposta da
  P-NNN"` (ele resolve a pendência), e refaça a prova com o lote; com o não, resolva dizendo que a prova fica
  sem o lote;
- uma revisão ("revisei, pode abrir a PR"): siga o que ela diz, sem mesclar.

E então `ronda pendencia resolver P-NNN --nota "<o que você fez>"`. Resposta que você não entende, ou que pede
o que nenhum nível faz (mesclar, publicar, apontar para a produção): resolva com a nota dizendo por quê e abra
outra pendência com a pergunta certa.

As **abertas** continuam esperando: não as repita. A mesma pergunta guardada de novo volta a que já existe.

### B.2 Antes de inspecionar

1. `ronda cenario conferir`. Não saiu verde: `ronda cenario criar` e confira de novo. Ainda não: pendência
   `--tipo aviso` com o que falhou, `ronda agenda fim --resumo "<o que houve>" --parou "cenário não ficou verde"`
   e termine.
2. **A árvore** (o gatilho disse): limpa, na branch da pessoa, a rodada pode consertar. Com mudança não
   commitada, na branch de um conserto do Ronda, ou sem git: a rodada só inspeciona, e deixa
   `pendencia nova --tipo aviso --titulo "A rodada automática não consertou: <o motivo>" --padrao "a próxima rodada conserta quando a árvore estiver limpa"`.
   Nunca leve mudança da pessoa para a branch do conserto, nunca a descarte, nunca troque de branch com a árvore
   suja.

### B.3 Inspecionar só o que mudou

Siga o `INSPECIONAR.md` (lido do começo ao fim na primeira rodada da sessão; o juiz e o `_COMO-USAR.md`
também), mas só para as **áreas que o gatilho listou**, cada uma com a sua rodada e o seu `fechar`:

- **as áreas ao mesmo tempo**, como na seção 2, passo 3, do `INSPECIONAR.md`: quantas pistas (`pista lista`: o
  padrão do perfil e o teto da máquina), uma pista por área (`pista abrir --para "rodada automática: área <X>"
  --area <X>`), um subagente por área, todos na mesma mensagem, com o brief de lá (acrescente: "é a rodada
  automática; a dúvida vira pendência, nunca pergunta"), e logo depois `pista esperar` (de novo a cada "Ainda
  correndo"), sem encerrar a mensagem: a rodada roda sem ninguém olhando, e a sua vez acabar derruba os
  subagentes no meio. Girando as pistas até acabar as áreas. Uma área só, ou
  cenário sem o marcador `{{pista}}`: você mesmo, na pista 1;
- uma área do perfil: a seção 1 inteira (mapa, o que é certo, varredura, cada classe, fechar). O `fechar` faz o
  reteste dos achados dela, inclusive o dos consertos que entraram na base;
- `projeto-inteiro`: a seção 2, passo 4, depois das áreas, com o exclusivo;
- no fim da inspeção, `pista lista` sem nenhuma pista aberta (feche a que ficou);
- os "outros arquivos" (fora das áreas): procure neles segredo que chega ao navegador (a chave de serviço, uma
  chave de API); achou, prove pela rodada `projeto-inteiro`. Não inspecione o resto por causa deles;
- na primeira rodada, o gatilho lista todas as áreas e o projeto inteiro: é a inspeção completa.

O que a rodada ensinou vai para o catálogo do projeto como no INSPECIONAR (1.8 e 1.10): o aprendizado entra
direto; a classe nova vai para a caixa pelo `catalogo propor` e **nunca** é gravada sem a aprovação da pessoa.

**O Claude bloqueou uma comprovação** (as regras em [`COMPROVACAO.md`](COMPROVACAO.md)): não insista nem
contorne. A vulnerabilidade vira suspeita forte (`ronda achado suspeita ...`), a rodada segue, e a caixa ganha um
aviso com as duas saídas: `ronda pendencia nova --tipo aviso --titulo "Não foi possível comprovar <F-NNN>: o Claude
bloqueou a comprovação" --achado F-NNN --detalhe "Para comprovar: o nível Defesa do Cyber Verification Program da
Anthropic, ou o laboratório local com Docker."`. Uma rodada automática nunca pede autorização: sem a autorização
gravada, a comprovação de fora não acontece, e a caixa diz isso.

Cada **dúvida** do relatório (o `doubts` do `_rodada.json`, o que nenhuma fonte do projeto decide) vira
pendência: `ronda pendencia nova --tipo duvida --titulo "<a pergunta>" --area <área> --detalhe "<como conferir>" --padrao "<o que a rodada considera até a resposta>"`.

### B.4 Consertar (nível 4)

Siga o `CONSERTAR.md`, seções 0 a 5, como no nível 3, com estas diferenças:

- **O conserto muda o banco de todas as pistas.** Antes de aplicar a primeira migration,
  `ronda exclusivo pegar --para "rodada automática" --minutos 120`, com as pistas da rodada já fechadas. Se
  `pista lista` mostra pista aberta por outra sessão, não conserte agora: pendência `--tipo aviso` ("A rodada
  automática não consertou: outra inspeção corria em pistas") e siga para o B.6.

- Conserte os achados **abertos** desta rodada e os que uma resposta da caixa mandou consertar. Uma branch só
  por rodada, a partir da `base` do perfil.
- **Onde o CONSERTAR manda parar e perguntar, não pare:** deixe a pendência e siga para o próximo achado.
  - O conserto muda o que alguém com direito faz (seção 1.4): `ronda pendencia nova --tipo decisao --titulo "F-NNN: <a escolha, numa frase>" --achado F-NNN --area <área> --opcao "<A>" --opcao "<B>" --padrao "o furo fica aberto até a resposta"`.
  - Três tentativas no mesmo achado sem fechar: pendência `--tipo aviso` com o que falhou.
- **No máximo uma PR rascunho por rodada**, como no nível 3 (seção 5). Sem remoto ou sem `gh`, a branch fica
  local. Em qualquer caso, deixe:
  `ronda pendencia nova --tipo revisar --titulo "Revise o conserto de F-NNN, F-NNN" --onde "<a PR, ou a branch local>" --achado F-NNN --achado F-NNN --detalhe "<o que cada um era e a prova, numa linha>" --padrao "nada é mesclado; o achado fecha no reteste depois que a branch entrar na base"`.
- Achado que nenhum conserto desta rodada cobriu (decisão pendente, conserto que não fechou): ele já está na
  caixa pela pendência acima. Não abra outra para o mesmo achado. O brief dele sai no B.6, e a pendência aponta
  para ele: no `--detalhe`, "o brief para consertar em outra sessão: .ronda/dados/briefs/<arquivo>".
- A resposta da caixa diz que o conserto foi feito fora ("consertei no card", "a PR entrou"): siga a seção 7.2 do
  `CONSERTAR.md` (o `reteste`, o julgamento e o `fechar --reteste`) nesta rodada.
- **Nunca mescle, nunca publique, nunca `--admin`, nunca auto-merge.** A rodada nunca roda `supabase db push`,
  `supabase link` nem nada que fale com a produção.

### B.5 Voltar como estava

Se a rodada trocou de branch:

1. `git switch <a branch da pessoa>` (a que o gatilho disse).
2. Com o exclusivo ainda seu e nenhuma pista aberta (`ronda pista lista`):
   `supabase db reset --workdir <pasta do projeto>`, `ronda cenario criar` e `ronda cenario conferir`: o banco
   local volta a combinar com o código da pessoa. O reset apaga o cenário de toda pista: nunca com pista aberta.

Se a rodada não consertou, não há o que voltar.

### B.6 Fechar a rodada

1. **Os briefs.** Se sobrou achado aberto (novo, ou que esta rodada não consertou): `ronda conserto brief
   --causa`. Cada achado aberto fica com o brief pronto em `.ronda/dados/briefs/`, para a pessoa levar a outra
   sessão, e o painel e a caixa apontam para ele. Uma pendência por causa que espera a pessoa, se ainda não há
   uma para os mesmos achados: `ronda pendencia nova --tipo revisar --titulo "Consertar <F-NNN, F-NNN>: o brief
   está pronto" --achado F-NNN --onde ".ronda/dados/briefs/<arquivo>" --padrao "o furo fica aberto; o reteste
   fecha quando o conserto entrar na base"`. No nível 4, o achado que esta rodada consertou já tem a pendência
   da PR (B.4): não abra outra.
2. `ronda agenda fim --resumo "<uma linha: áreas olhadas, pistas ao mesmo tempo, achados novos, consertos, pendências deixadas>"`
   (solta o exclusivo da rodada, se ficou). Se a
   rodada não pôde terminar o que o gatilho pediu, `--parou "<motivo>"`: a próxima refaz.
3. `ronda situacao`, depois do `fim`: grava o painel com a caixa no topo e esta rodada como a última.
4. A última mensagem, curta: o que mudou, o que a rodada fez, os achados novos (o F-NNN, uma frase e o brief), a
   branch ou a PR, e quantas pendências esperam a pessoa (com os P-NNN). Sem pergunta: a pergunta está na caixa.

## C. A pessoa responde uma pendência

Quando a pessoa diz "responde a P-NNN: ...", "na P-002, a opção 1", ou responde a uma pendência que você
mostrou: `ronda pendencia responder P-NNN --resposta "<as palavras dela, ou o número da opção>"`. Não aja na
hora, a não ser que ela peça: quem age é a rodada seguinte (B.1), que lê a resposta e resolve a pendência. Para
ver a caixa: `ronda pendencia lista` (ou o painel, `ronda situacao --abrir`).

## O que nunca fazer

- Esperar resposta, ou perguntar na conversa, dentro da rodada automática.
- Mesclar, publicar, falar com a produção; subir algo além da branch do conserto no nível 4.
- Registrar a agenda no sistema sem o sim da pessoa; agenda na nuvem.
- Gravar token ou chave em arquivo, ou qualquer coisa do Ronda fora de `.ronda/dados/`.
- Editar `pendencias.json`, `achados.json` ou os arquivos de `.ronda/dados/agenda/` à mão: só pelos comandos.
- Responder uma pendência pela pessoa, ou gravar uma classe em `.ronda/catalogo/` sem a aprovação dela.
- Pular o gatilho, ou seguir depois da saída 9.
- Insistir ou contornar quando o Claude bloquear uma comprovação, ou autorizar uma comprovação pela pessoa.
