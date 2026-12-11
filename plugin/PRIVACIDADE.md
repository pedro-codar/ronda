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
- **O que ele não consulta:** nenhuma conexão. O aviso não chama o `gh`, o gerenciador de pacotes nem o conector
  do provedor, e não lê o que as conexões disseram.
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

## As conexões: o que cada uma lê, de onde e com a credencial de quem

O Ronda junta o que outras fontes já sabem do sistema. **O código do Ronda não consulta nenhuma delas**: quem
consulta é o Claude da pessoa, na sessão dela, com o que ela já tem ligado, e só quando ela pede uma inspeção, uma
conexão ou uma leitura. O comando `conexao` do Ronda não usa a rede: recebe o que o Claude leu, confere, mascara e
guarda. Nada é instalado, nenhuma conta é criada, nenhum termo é aceito e nenhuma configuração é mudada pelo Ronda.

As seis primeiras linhas são as leituras que a inspeção faz sozinha. A última é a de qualquer serviço que a pessoa
pede para conectar, pelo nome ("Ronda, conecte o Supabase"): ela só existe depois do pedido e do sim da pessoa à
lista do que será lido.

| Conexão | O que o Claude lê | De onde, e com a credencial de quem | O que sai da máquina | O que fica guardado |
| --- | --- | --- | --- | --- |
| Alertas de biblioteca do GitHub | A lista dos alertas de dependência abertos do repositório | A API do GitHub, pelo comando `gh` que a pessoa já instalou e autenticou, com a conta dela | O pedido de leitura ao GitHub (o nome do repositório) | Por alerta: a biblioteca, a versão, o identificador público da falha, se alcança o sistema e o porquê |
| Auditoria do gerenciador de pacotes | As falhas conhecidas das bibliotecas do projeto | O comando de auditoria do gerenciador que o projeto já usa (por exemplo, `npm audit`), no registro de pacotes que o projeto já usa | **Os nomes e as versões das bibliotecas do projeto**, que o próprio gerenciador manda ao registro para consultar | O mesmo do alerta de biblioteca |
| Alertas de segredo do GitHub | A lista dos alertas de segredo do repositório, pedida sem o valor | A API do GitHub, pelo `gh`, com a conta da pessoa (que precisa administrar o repositório) | O pedido de leitura ao GitHub | Por segredo: o que é, o arquivo, o commit, se ainda vale segundo o GitHub e onde dá acesso. **Nunca o valor** |
| Histórico do git | Em que commit e em que arquivo um segredo entrou | O git desta máquina, sem rede | Nada | O mesmo do alerta de segredo. **Nunca o valor** |
| O que está ligado no provedor | O que existe no ar (funções, gatilhos, tarefas agendadas, a proteção das tabelas, a configuração de cadastro e login, os avisos do provedor) | O conector do provedor que a pessoa ligou no Claude Code, com a conta dela no provedor. O Ronda usa só as leituras, mesmo que o conector também escreva, e não lê dado de cliente | O que o conector já troca com o provedor, sob os termos dele | Por diferença: o nome do que difere, o tipo e uma nota. Nenhuma chave e nenhum dado de cliente |
| O sistema visto de fora | Poucas páginas e arquivos públicos do sistema da própria pessoa | O endereço que o repositório publica, ou o ambiente local, sem conta nenhuma | No máximo 30 pedidos de leitura (`GET` e `HEAD`) ao sistema da pessoa, e só com o sim das comprovações gravado | O endereço, quantas requisições foram feitas, e o que estava exposto ou certo |
| Uma conexão que a pessoa pediu (o banco gerenciado, a hospedagem, a proteção na borda, outro serviço) | Só os **sinais** que ela aprovou: números (uma contagem, um percentual) e estados (ligado, desligado, ok, com falha) do projeto dela naquele serviço | O conector ou o comando daquele serviço que a pessoa já ligou, com a conta dela. O Ronda usa só as leituras, mesmo que o conector também escreva, e não lê dado de cliente | O que o conector ou o comando já troca com o provedor para responder a leitura, sob os termos dele | A lista de sinais aprovada (o nome de cada um, como ler e a faixa normal), quem aprovou e quando; e, por sinal, as últimas 30 leituras: **um número ou um estado, e a data**. Nunca uma credencial, e nunca uma lista de IPs, de e-mails, de usuários ou de endereços |

- **Conexão desligada não lê nem manda nada.** O Ronda só guarda que ela está desligada e por quê, e o painel diz o
  que ela destrava e o que a pessoa faz para ligar. Ligar é com a pessoa.
- **O valor de um segredo nunca é guardado nem mostrado.** O Claude pede às fontes que não o mandem, o comando
  `conexao` recusa o arquivo que o traz, não repete nas mensagens o que tem a forma de um segredo, e todo texto
  gravado passa pela máscara. A máscara reconhece as formas comuns (chave com prefixo conhecido, token longo,
  `senha=...`, endereço com usuário e senha, chave privada); uma senha escrita no meio de uma frase ela não
  reconhece, e por isso os formatos não têm campo para o valor e a skill manda o Claude nunca escrevê-lo.
- **O Ronda não pede nem guarda chave, token ou senha** de nenhuma dessas fontes: usa o acesso que a pessoa já
  deu ao `gh`, ao gerenciador de pacotes e ao conector.
- **De um provedor ficam números e estados, nunca credenciais.** A lista de sinais de uma conexão só é gravada com
  o sim da pessoa, e toda leitura traz só aqueles sinais: o comando `conexao` recusa a leitura com um sinal a mais,
  com texto ou lista no lugar do número, com e-mail ou endereço de rede, e a que traz o que parece uma chave. Quem
  decide se um número está fora do normal é o código do Ronda, com o limite aprovado ou com as leituras guardadas
  no próprio projeto: nada é mandado para fora para comparar.
- **Quando a leitura falha, fica só o motivo**, em palavras simples. Nenhum número é inventado.
- **Desconectar apaga** a lista de sinais e as leituras daquela conexão. Os achados que vieram dela continuam no
  registro de achados do projeto.
- **De quanto em quanto tempo:** uma leitura vale por sete dias; nesse prazo, a inspeção não consulta a fonte de
  novo. Fora de uma inspeção ou de um pedido da pessoa, ninguém consulta nada.

## O que o Ronda manda, e para onde

- **Para o sistema da própria pessoa, e só com o sim dela.** Na comprovação de uma vulnerabilidade, o Claude faz
  poucas requisições ao sistema da pessoa, com contas que ele mesmo criar, sem apagar nada e sem tocar em dado de
  cliente real. Sem o sim gravado, não há comprovação. As contas que ele cria ficam no sistema da pessoa até serem
  apagadas: o Ronda registra cada uma e, no fim de cada área, as lista e oferece apagar, só com outro sim dela e só
  as que ele mesmo criou.
- **Para o remoto git da própria pessoa:** só o pedido de leitura do `git fetch`.
- **Para as fontes das conexões, pelo Claude e com o que a pessoa já tem ligado:** os pedidos de leitura da tabela
  acima (o GitHub, o registro de pacotes do projeto, o provedor e os serviços que a pessoa pediu para conectar). É o Claude da pessoa que os faz, com as
  ferramentas dela; o código do Ronda não.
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
  apagada; nunca a senha, e nunca o e-mail de uma pessoa: só domínio de teste), o que as conexões disseram
  (`conexoes.json`: o estado de cada uma, a data da leitura, o resumo julgado, a lista de sinais que a pessoa
  aprovou para cada conexão, com quem aprovou e quando, e as sugestões do que ainda dá para conectar; sem valor de
  segredo), as leituras dos sinais (`sinais.json`: números e estados lidos dos provedores e a data de cada leitura,
  até 30 por sinal; nunca credenciais, nunca lista de gente ou de endereços), as
  pendências, o painel em arquivo, o que o aviso da abertura da sessão já disse (códigos e números), o código do
  que está no ar (`producao/codigo/`, tirado do git do próprio projeto) e a memória do que esse git respondeu
  (`producao/leitura-do-git.json`: ids de commit e nomes de arquivo do repositório, para o painel não perguntar
  de novo a cada comando; nenhum conteúdo de arquivo).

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

O painel é um arquivo em `.ronda/dados/` (`situacao.html` e os arquivos das outras duas abas), aberto direto do
disco. Ele não tem script, e a política da página proíbe carregar qualquer coisa de fora: abrir o painel não fala
com ninguém. As logos dos serviços, na aba Conexões, são desenhos embutidos na própria página, não imagens buscadas
na internet. Para saber em que cartão fica a leitura do histórico do git, o Ronda lê o endereço do remoto no git
deste computador, sem usar a rede, e guarda só o nome do serviço ("GitHub", por exemplo): o endereço, que pode
trazer usuário e senha, não é gravado nem mostrado. A página se recarrega sozinha a cada 5 minutos, do próprio disco. O Ronda regrava o arquivo no fim de
cada comando que muda o que ele mostra, sem usar a rede; nada fica rodando nem agendado para isso, e o gancho da
abertura da sessão não regrava o painel.

O painel ao vivo só entra durante uma inspeção em andamento ou quando a pessoa pede "ao vivo". É um servidor local
do Node que escuta só em `127.0.0.1` (não aparece na rede), com uma chave aleatória no endereço. Ele só lê o
projeto, só escreve em `.ronda/dados/` e sai sozinho quando a página fecha.

## Dúvidas

Pelo WhatsApp [(73) 9 9807-4737](https://wa.me/5573998074737) ou pelo e-mail
[calmaraapp@gmail.com](mailto:calmaraapp@gmail.com). Use esses canais, e não as issues do repositório: as issues são
públicas, e uma vulnerabilidade do seu sistema ficaria exposta.
