# Política de privacidade do Ronda

O Ronda é um plugin do Claude Code que roda inteiro no computador de quem o instala. Não há servidor do Ronda, conta,
telemetria nem coleta de dados. Esta página diz o que ele lê, o que manda e para onde, e o que guarda.

## O que roda sozinho

Uma coisa só: **o aviso ao abrir a sessão**. O plugin registra um gancho do Claude Code (`hooks/hooks.json`, no
evento `SessionStart`), que roda quando a pessoa inicia ou retoma uma sessão. Todo o resto do Ronda só roda quando a
pessoa pede.

- **O que ele roda:** `node hooks/aviso.mjs`, do próprio plugin. Numa pasta sem `.ronda/dados/`, ele sai na hora,
  sem ler mais nada. Sem Node 24, ou com qualquer erro, também: a sessão abre como sempre.
- **O que ele lê:** os arquivos do Ronda no projeto (`.ronda/partes.json`, `.ronda/producao.json` e, em
  `.ronda/dados/`, os achados, a cobertura e a última leitura do ar) e, dentro do `.git`, a referência da branch de
  produção. Chama o `git` no máximo uma vez (um `git diff-tree` local, que diz quais arquivos mudaram entre commits
  que a máquina já tem), e só quando algo mudou desde a última sessão. Ele não lê o conteúdo do código do projeto.
- **O que ele manda:** nada. Não usa a rede (nem o `git fetch`) e não chama a IA.
- **O que ele escreve:** `.ronda/dados/aviso.json` (se está desligado, os códigos do que já avisou e os números;
  nenhum texto do projeto) e, na pasta de dados do próprio plugin, fora do projeto, o cache do Node com o código do
  Ronda já preparado (nada do projeto vai para lá).
- **O que ele entrega à sessão:** uma linha de texto fixo e números ("2 partes sensíveis do sistema mudaram no ar
  desde a última inspeção"), ou nada. Nenhum título de vulnerabilidade, nome de arquivo ou texto do projeto entra na
  linha, e a mesma novidade não se repete.
- **Como desligar:** "Ronda, pare de me avisar" (o comando `aviso desligar`, que vale para o projeto), ou a variável
  de ambiente `RONDA_SEM_AVISO=1`, que vale para a máquina.

O modelo de workflow para pull requests (`modelos/revisao-de-pr.yml`) é só um arquivo: o Ronda não o instala nem o
executa. Se a pessoa o copiar para o projeto dela, quem roda é o GitHub Actions dela, com a conta da Anthropic dela,
sob os termos da Claude Code Action.

## O que o Ronda lê

- **O código do projeto** em que a pessoa abriu o Claude Code: a branch que vai para produção (o que está no ar), para
  montar o mapa do negócio, as partes do sistema e os achados.
- **O remoto git do próprio projeto**, só para leitura: o `git fetch` da branch de produção, com as credenciais que o
  git da pessoa já tem. O Ronda nunca pede nem guarda senha, token ou chave.
- **O nome configurado no git** (`git config user.name`), para registrar quem anotou cada achado.
- **As mensagens dos commits que o git daqui já tem** (`git log`, sem buscar nada a mais), só para achar o commit do
  conserto pela linha `Ronda: F-NNN` no fim da mensagem.
- **A lista dos arquivos que mudaram** entre commits que o git daqui já tem, e na pasta de trabalho (`git diff`,
  `git ls-files`), para a revisão do que mudou (`mudou`) e para o aviso da abertura da sessão.

## O que o Ronda manda, e para onde

- **Para o sistema da própria pessoa, e só com o sim dela.** Na comprovação de uma vulnerabilidade, o Claude faz
  poucas requisições ao sistema da pessoa, com contas que ele mesmo criar, sem apagar nada e sem tocar em dado de
  cliente real. Sem o sim gravado, não há comprovação. As contas que ele cria ficam no sistema da pessoa até serem
  apagadas: o Ronda registra cada uma e, no fim de cada área, as lista e oferece apagar, só com outro sim dela e só
  as que ele mesmo criou.
- **Para o remoto git da própria pessoa:** só o pedido de leitura do `git fetch`.
- **Para mais ninguém.** Nada vai para a Anthropic, para o autor do Ronda nem para terceiros. O código do Ronda não
  fala com a internet fora do `git fetch`.

O Claude Code em si conversa com a Anthropic como sempre faz, sob os termos e a política de privacidade do Claude
Code; o Ronda não muda isso nem manda nada a mais.

## O que o Ronda guarda

Tudo fica na pasta `.ronda/` do projeto, no computador da pessoa:

- o mapa do negócio, as áreas e partes do sistema e o aprendizado do projeto (`.ronda/*.json`, que a pessoa pode
  versionar no git do projeto);
- em `.ronda/dados/`, fora do git: os achados, as evidências das comprovações, a cobertura, o sim das comprovações,
  o registro das contas de teste que ele criou no sistema da pessoa (o e-mail de teste, a data, a área e se já foi
  apagada; nunca a senha, e nunca o e-mail de uma pessoa: só domínio de teste), as pendências, a foto do painel e o
  que o aviso da abertura da sessão já disse (códigos e números).

O teste de regressão que o conserto deixa (com o sim da pessoa) é um arquivo do projeto dela, junto dos outros
testes: sem segredo e sem dado real, só com contas de teste ou os dados de exemplo do projeto. O Ronda guarda só o
caminho dele, no achado.

As evidências guardam o que foi pedido e o que o sistema respondeu, sem segredo e sem dado real de cliente: todo
texto gravado passa por uma máscara que tira chaves, tokens e senhas. Para apagar tudo, basta apagar a pasta `.ronda/`.

## O modo mantenedor

É só para quem mantém o Ronda, e vem **desligado**: só liga com a variável de ambiente `RONDA_MANTENEDOR=1`, que
ninguém precisa ter. Ligado, ele grava propostas de melhoria do próprio Ronda (só o padrão, sem nada do projeto) numa
pasta do computador, fora de qualquer projeto e fora do git. Ele também não envia nada: as propostas não saem do
computador.

## O painel

O painel ao vivo é um servidor local do Node que escuta só em `127.0.0.1` (não aparece na rede), com uma chave
aleatória no endereço. Ele só lê o projeto, só escreve em `.ronda/dados/` e sai sozinho quando a página fecha.

## Dúvidas

Pelo WhatsApp [(73) 9 9807-4737](https://wa.me/5573998074737) ou pelo e-mail
[calmaraapp@gmail.com](mailto:calmaraapp@gmail.com). Use esses canais, e não as issues do repositório: as issues são
públicas, e uma vulnerabilidade do seu sistema ficaria exposta.
