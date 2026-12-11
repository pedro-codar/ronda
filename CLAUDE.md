# Ronda: regras para quem trabalha neste repositório

O Ronda é um plugin do Claude Code que inspeciona a segurança de qualquer projeto (qualquer stack, com ou sem
banco, com ou sem Docker). Ele é conhecimento, não roteiro: a skill ensina o que um inspetor sabe, o Claude da
pessoa escolhe o caminho, e o código do Ronda só guarda o que importa (o mapa do negócio, as partes do sistema, a
cobertura, os achados, o aprendizado) e mostra no painel. Ele nasceu de uma ferramenta interna feita para um
sistema só, e precisa servir para qualquer projeto.

## Onde estamos

Versão 1.0 (o núcleo): o negócio no centro, a cobertura agnóstica, a comprovação com um sim só e o aprendizado do
projeto. Não há mais modos nem níveis. Desde a 1.16, o Ronda acompanha: o aviso de uma linha ao abrir a sessão
(`plugin/hooks/`, `src/aviso.ts`), a revisão só do que mudou (`ronda mudou`) e o teste de regressão que todo conserto
deixa. Desde a 1.17, o Ronda junta o básico: as conexões (`src/conexoes.ts`, `ronda conexao`) guardam o que as fontes
de fora que a pessoa já tem dizem do sistema (bibliotecas com falha conhecida, segredos, o que está no ar e não está
no repositório, a visão de fora), julgado pelo alcance e mostrado no mesmo painel. O Ronda não vira scanner: conecta,
não reconstrói. Desde a 1.18, o painel tem três abas (Painel, Conexões, Fechadas), só com CSS (`:target` e `:has()`,
sem script na foto e sem afrouxar a CSP); o grupo de cada conexão (a fonte) é dado fixo de `src/conexoes.ts`, não
um `if` na página. A vulnerabilidade que veio de uma conexão tem o cartão na aba Conexões, uma vez só na página (a
origem é o que `conexoes.json` já guarda; o achado não muda de formato), e o placar conta todas. Desde a 1.19, o
painel é um arquivo (`src/painel/arquivo.ts`): "abrir o painel" grava `.ronda/dados/situacao.html` e o abre, e o
servidor ao vivo só entra durante uma inspeção em andamento ou quando a pessoa pede "ao vivo" (`painel --ao-vivo`).
O arquivo se recarrega sozinho a cada 5 minutos com um `<meta refresh>`, sem script e com a mesma CSP. Cada aba é um
arquivo (`situacao.html`, `situacao-conexoes.html`, `situacao-fechadas.html`), porque o navegador não recarrega a
página que tem `#aba` no endereço. Todo comando que muda dado regrava o arquivo no fim, uma vez (o CLI, em
`MANTEM_O_PAINEL`), só se a página sairia diferente, e a falha ao regravar nunca derruba o comando. O "Atualizado
em" é a hora da última gravação. O gancho de início de sessão não regrava nada.
Desde a 1.19.1, montar o painel num repositório grande custa décimos de segundo, não segundos: o que o git respondeu
fica em `.ronda/dados/producao/leitura-do-git.json` (`ConsultasAoGit.comMemoria`, em `src/producao.ts`), amarrado ao
commit de produção e ao HEAD, fora da marca dos dados; mudou um dos dois, tudo é relido. O que o git não achou nunca é
guardado como certo. E a conta de quais áreas e partes mudaram no ar (`LeituraDoQueMudou`) usa um índice no lugar de
perguntar a `tocaAArea` parte por parte: o resultado é o mesmo (o teste `test/leitura-do-git.test.ts` compara os dois).
Desde a 1.20, as conexões são
abertas e trazem sinais: não há lista fechada, qualquer nome é aceito (`ronda conexao conecta`), e as seis das
versões anteriores viraram receitas conhecidas (`RECEITAS_CONHECIDAS` em `src/conexoes.ts`, com as mesmas regras). A
receita de uma conexão aberta é a lista de sinais que a pessoa aprovou (o nome em linguagem de negócio, o tipo
`seguranca` ou `saude`, a unidade, como ler e a faixa normal), gravada em `.ronda/dados/conexoes.json` (versão 2; a
versão 1 continua lendo) com quem aprovou e quando; as leituras ficam em `.ronda/dados/sinais.json`, até
`TETO_DO_HISTORICO` por sinal, uma por dia. O valor de um sinal é um número ou um estado de um conjunto fixo, nunca
uma lista de gente ou de endereços, e toda leitura traz os mesmos sinais da receita. Quem decide o "fora do normal" é
o código (`src/sinais.ts`: limite fixo aprovado, estado esperado, ou a mediana das leituras anteriores; com poucas,
"ainda sem base de comparação"), nunca a opinião de quem leu, e sinal fora do normal não é vulnerabilidade sozinho
(regras 22 a 24 do juiz). No painel, a aba Conexões mostra só o conectado, um grupo `<details>` por conexão, com as
sugestões no fim (quem as grava é a sessão, `ronda conexao sugere`), e a aba Painel ganha uma faixa no topo só quando
há sinal fora do normal. Desde a 1.21, a aba Conexões é organizada por serviço: cada conexão sabe de que serviço é
(`servico` e `leitura` em `DefinicaoDaConexao`; nas receitas conhecidas é fixo, fora duas, marcadas em `servicoVem`: o
histórico do git é do serviço onde o repositório está hospedado, lido do endereço do remoto no git local, sem rede, e
de lá só o nome do serviço é guardado, nunca o endereço; e o provedor leva o nome que a sessão diz ao registrá-lo, com
`--servico`; na conexão aberta vem do campo opcional `servico` da receita aprovada, e a gravada sem ele é o próprio
serviço), e o painel mostra um cartão por
serviço (`servicosNoPainel`, em `src/painel/dados.ts`), sempre fechado: no cabeçalho, a logo, o nome, a frase de
situação e um selo só; dentro, "Ligado" (uma linha por leitura, que abre para os sinais e para as vulnerabilidades
que vieram dela) e "Falta ligar"; os serviços sem nada ligado ficam no fim, em "Dá para conectar". Um número aparece
uma vez (o que está na linha não volta no detalhe), e todo número concorda em singular e plural. As logos
(`src/painel/logos.ts`) são SVG em linha, do Simple Icons (CC0 1.0; a origem está no arquivo e no `plugin/NOTICE`):
nada é buscado na rede, a CSP é a mesma, e o serviço sem logo usa a inicial. O desenho está no documento do dono
(link na memória da sessão, não aqui). Desde a 1.21.1, o serviço aberto segue o padrão de uma área da aba Painel: o
bloco das vulnerabilidades é o mesmo componente (`blocoDeVulnerabilidades`, em `src/painel/pagina.ts`) e vem
primeiro, só quando há, com a frase para pedir o conserto no fim; cada cartão diz de qual leitura veio e o que a fonte
apontou, dentro do próprio detalhe; depois vêm "Leituras ligadas" e "Falta ligar". A situação de um serviço é dita uma
vez, pelo selo: a frase ao lado só diz quantas leituras estão ligadas e quantas faltam, e o que o selo não diz. O topo
de toda aba é uma linha só ("Atualizado em ... · recarrega sozinha a cada 5 minutos"); o que é de sempre (o que está no
ar e de onde vem, que o painel é só de consulta, o que a recarga faz) fica no rodapé. As abas Painel e Fechadas
seguem a mesma regra: a aba Painel não repete as outras duas (só uma linha com link quando há vulnerabilidade vinda de
conexão), o que é cada nível está no ⓘ do cartão dele, e na aba Fechadas quem diz se há teste é o título do grupo, com
uma frase, não um rótulo em cada linha. Texto de tela que só explica o que a tela já mostra é para cortar, não para
reescrever.

## Regras

1. **Nada do sistema de origem entra aqui.** Nem nome, nem tabela, nem dado de teste, nem gente. O teste
   `test/sem-rastro.test.ts` recusa; ao copiar código de lá, reescreva com exemplos genéricos. Isso vale
   também para as mensagens de commit.
2. **O código do Ronda só fala com fora da máquina em um caso:** o `git fetch` da branch de produção no remoto do
   próprio repositório (`src/producao.ts`: só leitura, pelo git e pelas credenciais da pessoa, sem pedir senha).
   Quem consulta uma fonte de fora (uma conexão) é o Claude da pessoa, com o que ela já tem ligado (o `gh` já
   autenticado, o comando de auditoria do gerenciador de pacotes do projeto, um conector só de leitura), e só com
   leituras: o CLI recebe, confere, mascara, guarda e mostra (`src/conexoes.ts` e `src/sinais.ts` não importam rede nem processo). De um provedor ficam
   números e estados, nunca credenciais nem lista de gente ou de endereços. O
   Ronda não instala ferramenta, não cria conta, não aceita termo, não faz login por ninguém e não muda
   configuração de repositório nem de provedor. O valor de um segredo nunca entra em `.ronda/`, na saída do CLI,
   no painel nem em commit. A visão de fora é comprovação: só com o sim, só leituras sem conta, no máximo
   `TETO_DA_VISAO_DE_FORA` requisições. A
   comprovação é do Claude, não do código: só no sistema da própria pessoa, só com contas que ele mesmo criar,
   nada que apague, nunca dado de cliente real, e só com o sim gravado (`autorizar`). Nada do projeto da pessoa sai
   do computador: o aprendizado fica em `.ronda/`. Nunca peça nem guarde chave de produção, e todo texto gravado
   passa por `mascarar`.
3. **O gabarito é fechado.** A sessão que inspeciona um sistema-exemplo (`exemplo/`, `exemplo-api/`) nunca lê
   `test/gabarito/`, nem cita uma vulnerabilidade plantada num prompt. Os comentários dos exemplos nunca dizem onde
   ela está. O teste cego (README, "O teste cego") roda com `RONDA_SEM_ABRIR=1` e SEM `RONDA_MANTENEDOR` no
   ambiente.
4. **O fixo fica no código, o resto no conhecimento.** Antes de escrever um `if` para um tipo de projeto ou de
   stack, pergunte se aquilo é decisão do Claude na hora (a skill ensina) ou do `.ronda/` do projeto. O código
   não sabe de stack: o inventário de `src/partes.ts` é só uma rede para cobrar o que a lista esqueceu.
5. **`npm run check` verde antes de todo commit.** Node 24, TypeScript sem build, testes com `node --test`.
6. **Português** nas mensagens, nos comandos e nos commits, na língua de quem usa. Com a pessoa, as palavras são
   "vulnerabilidade" e "comprovação".
7. Os sistemas-exemplo usam as portas 563xx (o Supabase do `exemplo/` com project_id `ronda-exemplo`; o
   `exemplo-api/` na 56380), para não brigar com outro sistema local.
8. **Versão sobe em toda PR que muda o plugin.** `.claude-plugin/plugin.json`: patch para ajuste, minor para
   funcionalidade nova. O plugin é instalado pelo GitHub, e o `claude plugin update` só entrega versão nova.
9. **O painel reflete o que está no ar.** A inspeção lê o código de `<remoto>/<branch de produção>`, nunca a pasta de
   trabalho (`src/producao.ts`), e o Claude da pessoa nunca faz pergunta técnica: decide e diz no painel. As únicas
   perguntas são o sim das comprovações, o sim para a lista de sinais de uma conexão (em linguagem de negócio) e, no
   conserto, o sim para a correção que muda o comportamento e o sim para deixar o teste de regressão no projeto.
10. **O que roda sozinho é só o aviso, e ele é barato.** O gancho de `SessionStart` não usa a rede, não consulta
    conexão nenhuma, chama o `git` no
    máximo uma vez (nunca uma vez por achado ou por área), só escreve em `.ronda/dados/aviso.json`, termina sempre com
    sucesso e só diz texto fixo e números. Tudo o que roda sozinho está descrito em `plugin/PRIVACIDADE.md` e no
    README do plugin ("O que o Ronda roda, envia e busca"). O Claude não oferece o Ronda por conta própria.
