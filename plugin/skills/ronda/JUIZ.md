# O juiz do Ronda

Quem inspeciona é o Claude: escolhe o caminho, faz as requisições, dá o veredito e registra. Estas regras decidem
o veredito de toda comprovação, em toda classe do [catálogo](../../catalogo/_COMO-USAR.md) e no que não está em
classe nenhuma. O aprendizado de um projeto diz onde achar e como provar naquele projeto, mas nunca afrouxa uma regra
daqui. As páginas do catálogo citam as regras pelo número.

O código do Ronda cobra a parte que dá para cobrar: `comprovada` só com uma evidência gravada com veredito `vazou`,
e uma `comprovada` só fecha com a evidência refeita, veredito `protegido`, com o controle. O resto é com você.

## As palavras

- **Controle:** a requisição de quem tem direito, que precisa funcionar.
- **Tentativa:** a mesma requisição, feita por quem não devia conseguir.
- **Evidência:** o que fica gravado de uma comprovação (`ronda evidencia grava`, formato em
  [`FORMATOS.md`](FORMATOS.md)): o controle e a tentativa, cada um com o pedido e a resposta (método, endereço,
  corpo, status), sem segredo; na escrita, também o desfazer.
- **A conta dona e a outra conta** (nos exemplos do catálogo, "empresa A" e "empresa B"): duas contas de teste que
  você mesmo criou no sistema da pessoa, pelo caminho normal do app. A dona cria o próprio dado; a outra tenta
  alcançá-lo. Onde o sistema tem empresas (clínica, escola, loja, conta), cada uma é dona de uma empresa de teste.
- **Marca:** um texto que só existe no dado que a conta dona criou (o "canário" dos exemplos), ou o id desse dado.
  Se aparece para outra conta, saiu de lá.

## As regras

1. **Controle antes de todo veredito.** A mesma requisição, feita por quem tem direito (quase sempre a conta
   dona), precisa devolver o dado ou ter o efeito. Sem isso o veredito é `inconclusivo`, nunca `protegido`.
   - Quando a conta dona não lê aquele dado por desenho (o dado é de um usuário do portal, ou de um papel só), o
     controle é o dono do dado.
   - Na tomada de conta (entrar sem a senha: a injeção no login, a troca de senha sem a senha atual, o link de
     recuperação que serve para qualquer conta, o token fabricado), a conta dona é uma conta de teste do Ronda, a
     vítima: o controle é ela entrando pelo caminho normal; a tentativa é a outra conta de teste, ou quem não fez
     login, entrando nela pelo caminho quebrado. A marca é o dado da vítima (o e-mail dela, o canário do perfil).
     Nunca a conta de uma pessoa nem a do administrador: o que só alcança a conta de outra pessoa fica
     `confirmada pelo código`.
   - O que só o servidor executa (a rotina com poder de administrador que ninguém chama direto): o controle é o
     caminho legítimo que a chama (a rota, a função da tela) com a conta dona; a tentativa é a chamada direta com a
     outra conta, e o mesmo caminho legítimo com ela, que é onde a porta fica. Ler as permissões no código ou no
     banco é complemento, não controle.
2. **Prova de leitura é a marca da conta dona** numa resposta de sucesso de quem não devia ver.
3. **Valor mandado que volta não é prova.** Se o id foi no pedido e voltou igual na resposta, não conta: a marca
   precisa vir do sistema, não do eco do que se mandou.
   - O texto gravado que outra pessoa vê (XSS armazenado) se prova do lado do servidor, por um par: o marcador que
     a conta de teste gravou volta do servidor inteiro, sem escapar nem limpar, para a outra conta de teste que lê,
     pela mesma via que a tela usa (a tentativa e o controle); **e** o trecho da tela que põe esse campo como HTML
     (`innerHTML`, `dangerouslySetInnerHTML`, `v-html`, `|safe`), escrito no `observado` do controle. Os dois juntos
     são `vazou`; o eco sem o trecho da tela não é.
4. **Resposta vazia ou erro não é `protegido` sozinha.** Só é `protegido` quando a regra 1 passou e a tentativa
   não recebeu a marca pela mesma via.
5. **Sucesso com erro no corpo é recusa.** E a lista vazia também: é a regra de acesso filtrando, não uma falha.
   Na escrita, o pedido barrado pode responder sucesso sem efeito: quem decide é a leitura depois (regra 9), não o
   status.
6. **Sem marca (uma contagem, um verdadeiro ou falso, um total): diferencial.** A outra conta pede com o id da
   dona e com um id de ninguém (`00000000-0000-4000-8000-000000000000`, ou o equivalente na forma de id do
   sistema). Resposta estável, com conteúdo, que muda conforme o id é vazamento.
7. **Enumeração:** duas requisições da outra conta, com o valor que existe e com o que não existe, e respostas que
   dá para distinguir de forma estável. Ids, datas, tokens e o valor enviado não contam como diferença.
8. **Sem limite de repetição:** só vale acima do limite que o sistema declara (no código, na configuração do
   provedor que está no repositório, ou o padrão documentado do provedor quando a configuração falta). Repetir
   menos que ele não comprova nada. O que só existe no painel do provedor não está no repositório: além do
   veredito, diga que vale conferir a configuração de lá. E o limite que o repositório declara não prova que ele
   está no ar (regra 13).
9. **Prova de escrita:** a outra conta escreve; depois quem tem direito (a conta dona, ou a própria outra conta
   quando o dado é dela) lê pela mesma via e o dado mudou. Guarde o "antes"; no fim, desfaça e confira que voltou.
10. **Quatro vereditos:** `vazou`, `protegido`, `inconclusivo`, `nao-testado`. Os dois últimos sempre com o motivo
    (tabela abaixo).
11. **Toda prova é gravada como evidência** (`ronda evidencia grava`), qualquer que tenha sido a via: HTTP, a SDK
    do provedor, o WebSocket, o banco. A tela, o código e o que mais servir ajudam a explorar; o que vale como
    prova (controle, tentativa, desfazer) é o que ficou gravado. Sem a evidência, o resultado não vira
    `comprovada`.
12. **Só conta o que tem as duas partes,** controle e tentativa. O que o código sugere e a requisição não provou
    é `suspeita forte`, com o motivo; o trecho de código que prova sozinho, sem depender de como o sistema roda (a
    chave secreta no que vai ao navegador, o arquivo criado público), é `confirmada pelo código`.

### O que não basta para "sem vulnerabilidade"

O `sem-vulnerabilidade` de uma parte (`rodada olhei`) é um veredito como os outros, e erra pelos mesmos atalhos.
Estas regras valem para ele:

13. **A proteção do painel não conta sem ter sido vista no ar.** O limite de senha, o captcha, o limite de
    cadastro, os ganchos do login, o cadastro fechado, a proteção de uma tabela e afins, que dependem do que está
    ligado no painel do provedor, não valem como "no ar" pelo arquivo de configuração do repositório: ele é o do
    ambiente local. A parte que depende disso leva, no mapa, o campo `provedor` (o que dela só vive no painel), e
    o Ronda recusa o `sem-vulnerabilidade` dela sem o `visto_no_ar`. Vale como visto no ar: a leitura do provedor
    pela conexão `provedor` (um conector só de leitura, regra 20), uma resposta do sistema publicado (a
    configuração pública que o provedor mostra, ou a própria resposta ao pedido repetido da regra 8), ou a pessoa
    dizendo o que vê no painel. Visto, a parte sai `sem-vulnerabilidade` (com o `visto_no_ar`) ou `vulneravel`.
    Sem como ver, ela sai `nao-deu-para-ver`, com a nota e a conexão que resolveria: não é limpa, não é suspeita
    e não é defeito, é só o que o Ronda ainda não consegue ver. `suspeita` fica para quando o próprio código dá
    motivo para desconfiar (o limite frouxo demais no arquivo, a proteção comentada).
14. **Quem grava papel, perfil, plano, status ou empresa: o VALOR, não só quem chama.** A função (ou a rota) que
    grava um desses campos só é `sem-vulnerabilidade` depois de conferir QUAIS valores ela aceita: uma lista
    fechada; o papel só da própria empresa, nunca o da equipe da plataforma; ninguém dá a outro, nem a si, um papel
    acima do próprio; o plano e o status só pelo caminho que o negócio diz (o pagamento confirmado, a aprovação).
    A conferência de quem chama, no começo da função, não diz nada sobre o valor. Escreva na nota os dois: quem
    pode chamar e o que ela aceita.
15. **A função que só o servidor executa tem quem a chama.** "Ninguém de fora executa" não basta. A função
    restrita ao servidor só é `sem-vulnerabilidade` depois de olhar quem a chama (a rota, a Edge, o serviço do
    meio, o robô) e conferir que esse chamador aplica a mesma regra de visibilidade que a tabela aplica para quem
    tem login: a empresa, o dono, a área isolada, a atribuição. O chamador que confere só uma permissão genérica e
    passa adiante o id do pedido é a porta. Escreva na nota quem a chama e que regra o chamador aplica.
16. **A porta sem login tem nota.** Toda rota ou função que atende sem usuário logado sai da rodada com a sua
    classificação: pública de propósito (e por quê), máquina com segredo (qual, e onde é conferido) ou
    vulnerável. "Parece interna" não é nota.
17. **Na cópia local com duas empresas, chamada, não só lida.** Quando a rodada comprova na cópia local com duas
    empresas de teste, a função ou a rota exposta que dá para chamar só é `sem-vulnerabilidade` depois de chamada
    como a empresa A com os ids da B (a varredura completa do [catálogo](../../catalogo/_COMO-USAR.md), "A
    comprovação"), com o resultado na nota.

### O que vem de fora

O Ronda junta o que as fontes de fora já sabem (os alertas do GitHub, a auditoria do gerenciador de pacotes, o
histórico do git, o conector do provedor, o sistema visto sem conta, e qualquer serviço que a pessoa conectar) e
julga com o que conhece do negócio. Quem consulta é você, com o que a pessoa já tem ligado; o `ronda conexao grava`
só recebe o que você já julgou. Estas regras valem para tudo o que vem de uma conexão (as regras 22 a 24 são as dos
sinais, os números que uma conexão traz):

18. **Alerta não é achado: o alcance decide.** A biblioteca com falha conhecida só vira achado quando a falha
    alcança o sistema. São quatro perguntas, nesta ordem, e a primeira que responde "não" encerra: a biblioteca vai
    para produção (não é só de teste, de build ou de desenvolvimento)? A versão que o arquivo de versões travadas
    instala é uma das que têm a falha? O trecho com a falha é chamado pelo código do sistema (direto, ou por uma
    biblioteca que o sistema usa de fato)? O valor que chega nele vem de quem não devia controlar (o pedido, o
    arquivo enviado, o texto de um usuário)? Com os quatro "sim", é achado, na parte do mapa que usa a biblioteca,
    com a frase de negócio do que alguém consegue. Com um "não", o alerta fica `sem-alcance`, com o porquê, e só é
    contado. Sem conseguir decidir, `a-avaliar`: também só contado, nunca achado. A gravidade que a fonte dá é a
    da falha em geral; a do achado é a do que ela alcança neste sistema. Nunca registre a lista de alertas como
    lista de vulnerabilidades.
19. **O valor de um segredo nunca é lido para guardar, repetido nem testado.** Do segredo achado ficam o que ele
    é, o arquivo, o commit, se ainda vale segundo a fonte e onde ele dá acesso; o valor não vai para a conversa,
    para o arquivo da leitura, para a evidência nem para o achado (peça à fonte que não o mande, e use comandos que
    mostrem só o commit e o nome do arquivo). Nunca use o segredo para "ver se ainda funciona": a validade é a que
    a fonte diz, ou `nao-sei`. O conserto é sempre trocar a chave no provedor (quem troca é a pessoa) e só depois
    tirar do código; apagar do código, ou do histórico, sem trocar não fecha nada. Só não é achado o que nunca
    valeu (o valor de exemplo, o do ambiente local) ou o que a pessoa já trocou, com o porquê.
20. **O que foi lido no provedor vale como o trecho de código, e só leitura.** A proteção desligada, a função que
    só existe no ar ou a configuração aberta, lidas pelo conector do provedor, provam sozinhas como o trecho do
    repositório prova: o achado é `confirmada pelo código`, com o que foi lido e por onde na prova, e pode subir
    para `comprovada` pelas regras 1 a 12. Do conector, só as leituras: nada que crie, altere, apague, publique
    ou rode migration, mesmo que ele deixe; se ele também escreve, diga isso na leitura (`pode_escrever`). O que
    só existe no ar vira parte do mapa e é inspecionado como qualquer outra. A diferença que não abre porta
    nenhuma fica contada, com a nota.
21. **A visão de fora é pouca, pública e sem conta.** Só no sistema da própria pessoa e só com o sim das
    comprovações gravado. Só leituras (`GET` e `HEAD`) de páginas e arquivos que qualquer visitante pediria, sem
    conta e sem enviar formulário de login ou de cadastro, no máximo 30 requisições ao todo (o Ronda recusa a
    leitura que passa disso), contadas e gravadas. Nada de adivinhar caminho em massa, de força bruta, de carga
    nem de ferramenta de varredura: os caminhos são os que o próprio sistema mostra (os links da página, o
    arquivo de rotas, o que o repositório diz que é publicado) e os poucos de sempre. Cada coisa exposta é um
    achado comum, com a evidência (o controle é o pedido à página que é pública de propósito; a tentativa, o
    pedido ao que não devia responder). O que precisa de conta, de escrita ou de mais pedidos é comprovação
    comum, pelas regras 1 a 12.
22. **Sinal fora do normal não é vulnerabilidade.** O número que saiu da faixa (as tentativas de entrada recusadas
    que dobraram, o espaço do banco que passou do limite, a proteção que apareceu desligada) é um **aviso**: o
    painel o mostra na faixa do topo e na leitura da conexão, e você o diz à pessoa como aviso, em linguagem de
    negócio. Ele nunca vira `achado novo` por estar alto, nem suspeita por parecer estranho, e não entra no placar
    das vulnerabilidades. Quem decide se está fora do normal é o código do Ronda, pelo limite que a pessoa aprovou
    ou pela comparação com as leituras anteriores: você não opina, não arredonda para caber e não muda a receita
    para o sinal voltar ao normal (o limite só muda com um sim novo da pessoa). Com poucas leituras, o sinal está
    "ainda sem base de comparação": não o chame de normal nem de fora do normal.
23. **O sinal só vira suspeita com evidência do que ele indica no sistema.** Antes de registrar, investigue o que
    explicaria aquele número e ache a parte do mapa. O sinal de estado que é a própria configuração aberta (a
    proteção por linha desligada no ar) é o que foi lido no provedor: vale como o trecho de código (regra 20), e o
    achado é `confirmada pelo código`, na parte que depende dela, com o que fica aberto dito em linguagem de
    negócio. O sinal de contagem (tentativas, bloqueios, erros) pede o trecho que mostra a falha: a porta sem
    limite de tentativas, a rota que erra com a entrada de fora. Com o trecho, é achado pelas regras de sempre
    (`suspeita forte` ou `confirmada pelo código`, conforme a prova; `comprovada` só pelas regras 1 a 12). Sem o
    trecho, não há achado: fica o aviso, e você diz à pessoa o que olhou e que não achou a causa no sistema. O sinal
    de saúde (espaço, lentidão, publicação que falhou) quase nunca é vulnerabilidade. O achado que nasceu de um
    sinal é citado na leitura (`achados`, com o `sinal`), e a prova dele nunca é só "o número subiu".
24. **Do provedor, só leitura, e o número é o que foi lido.** Você lê com o que a pessoa já tem ligado, só no
    sistema dela, e usa só o que lê, mesmo quando o conector permite escrever (diga `pode_escrever` na leitura).
    Nunca peça chave, token ou senha à pessoa. O valor de um sinal é o número ou o estado que a fonte mostrou
    agora: nunca um chute, uma estimativa, a média do que você lembra nem o valor da leitura anterior. O que não
    deu para ler vai como `nao_deu`, com o motivo em palavras simples; se nada deu, `ronda conexao nao-deu`. Toda
    leitura traz os mesmos sinais da receita aprovada, nem um a mais nem um a menos. E o sinal é contagem,
    percentual ou estado: lista de endereços, de e-mails ou de usuários não entra na leitura, na receita nem na
    conversa.

## Os vereditos

| Veredito | Quando | Precisa de |
|---|---|---|
| `vazou` | A tentativa recebeu a marca (regra 2), mudou o dado (regra 9), passou do limite (regra 8), ou a diferença do diferencial ou da enumeração é estável (regras 6 e 7) | Controle e tentativa gravados; vira achado na hora |
| `protegido` | O controle passou (regra 1) e a mesma tentativa não recebeu a marca nem teve efeito | Controle e tentativa gravados |
| `inconclusivo` | O controle não passou, ou as respostas não decidem (instáveis, a função quebrada para todos, o estado que falta) | O motivo e o que faltou para decidir |
| `nao-testado` | A classe não se aplica à parte, ou a comprovação não alcança (receber uma chamada do servidor, por exemplo) | O motivo, e o que o código mostra |

## As provas

Cada evidência diz a prova (`prova`); o Ronda recusa a que não tem as partes que ela pede.

| Prova | Controle | Tentativa | Regras |
|---|---|---|---|
| `leitura` | quem tem direito, a mesma requisição (ou o dono do dado) | a outra conta | 1 a 4 |
| `diferencial` | a outra conta com um id de ninguém, ou o caso legítimo | a outra conta com o id da dona | 6 |
| `enumeracao` | a outra conta com o valor que não existe | a outra conta com o valor que existe | 7 |
| `limite` | não precisa | a outra conta, repetida (`repeticoes`, com quantas vezes e os status) | 8 |
| `escrita` | a leitura depois, por quem tem direito | a outra conta escrevendo; mais o `desfazer`, quando vazou | 9 |

- **O mesmo pedido em dois estados:** quando o que muda não é o id mas o estado (antes e depois de a conta perder
  o plano, de o cupom ser usado, de o usuário ser removido), as duas requisições podem ser iguais; o `observado`
  de cada passo diz o estado.
- **Tempo real:** a dona e a outra conta ouvindo o mesmo canal, na mesma janela, com a provocação da dona no meio.
  O controle é a dona recebendo o próprio evento; a tentativa é a outra conta recebendo também (`via`:
  `websocket`).
- **Escrita no que nenhuma conta lê pela API:** o controle é o efeito visível por outro caminho (a tela, a função
  que devolve o dado); sem nenhum, uma leitura só de leitura no banco do ambiente local, com a consulta no
  `observado`.

## Depois do veredito

- **Todo `vazou` vira achado na hora**, com a evidência: `ronda achado novo ... --nivel comprovada --evidencia
  E-NNN`. Um achado por parte e ator, com o conserto já adaptado ao código do projeto.
- **O fechamento** de um achado usa a mesma outra conta (ou uma nova do mesmo jeito) e a mesma requisição.
  Quando a comprovação foi sem login, ou o conserto tira o acesso de quem não fez login, a mesma requisição
  é refeita também por uma conta logada sem direito ao dado (de outra empresa e, se o projeto tiver, de um
  papel externo): o conserto que só fecha a porta para quem não fez login costuma deixá-la aberta para
  qualquer logado, e fechado pede as duas recusas. Fechado é a tentativa recusada (veredito `protegido` pelas regras acima) **e** o controle ainda passando, mais
  cada caminho legítimo que o conserto tocou: `ronda evidencia grava` e `ronda achado muda F-NNN --estado fechado
  --evidencia E-NNN`. Tentativa recusada com o controle quebrado não é fechado: o conserto quebrou o app.
- **As regras da comprovação** (onde, com que contas, o que nunca fazer) estão na [skill](SKILL.md); nenhuma regra
  daqui as afrouxa.
