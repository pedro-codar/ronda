# Os formatos do `.ronda/`

Os exemplos são de um sistema inventado, uma escola de cursos on-line. Troque tudo pelo que o código do projeto
mostra. Depois de escrever, rode `ronda negocio conferir` e `ronda partes conferir`: eles dizem o que falta.

## `.ronda/negocio.json`

```json
{
  "versao": 1,
  "sistema": "Escola on-line",
  "resumo": "Alunos compram cursos com créditos; professores publicam aulas e corrigem provas.",
  "atualizado_em": "2026-12-04",
  "atores": [
    { "id": "sem-login", "nome": "Visitante sem login", "pode": ["ver o catálogo de cursos"], "nao_pode": ["ver aulas pagas", "ver dados de aluno"] },
    { "id": "aluno", "nome": "Aluno", "pode": ["ver as próprias notas", "comprar curso com os próprios créditos"], "nao_pode": ["ver a nota de outro aluno", "mudar o próprio saldo", "mudar o preço"] },
    { "id": "professor", "nome": "Professor", "pode": ["corrigir provas dos próprios cursos"], "nao_pode": ["corrigir prova de curso de outro professor"] }
  ],
  "valores": [
    { "nome": "o saldo de créditos do aluno", "porque": "vira curso sem pagar" },
    { "nome": "o preço do curso" }
  ],
  "regras": [
    { "id": "R-1", "texto": "Um aluno nunca vê a nota de outro aluno.", "atores": ["aluno"], "areas": ["notas"], "estado": "de-pe", "testada_em": "2026-12-04", "nota": "Duas contas de teste; a segunda recebeu lista vazia e a primeira viu a própria nota." },
    { "id": "R-2", "texto": "O preço de um curso nunca vem de quem compra.", "atores": ["aluno"], "areas": ["compras"], "estado": "quebrada", "testada_em": "2026-12-04", "achados": ["F-001"] },
    { "id": "R-3", "texto": "Só o professor do curso corrige a prova dele.", "atores": ["professor"], "estado": "nao-testada", "nota": "Falta o sim para comprovar." }
  ],
  "correcoes": [{ "data": "2026-12-05", "texto": "A secretaria vê as notas de todos os alunos: é assim mesmo." }]
}
```

- `estado`: `de-pe` (testada e de pé: precisa de `testada_em`), `quebrada` (precisa de um achado comprovado em
  `achados`) ou `nao-testada`. O painel mostra ✓, ✕ e ○, e uma regra cujo achado comprovado segue aberto aparece
  quebrada mesmo que o mapa esteja atrasado.
- `id` do ator: curto, minúsculo com hífen. É o `--ator` dos achados.

## `.ronda/partes.json`

```json
{
  "versao": 1,
  "atualizado_em": "2026-12-04",
  "areas": [
    { "nome": "compras", "titulo": "Loja", "descricao": "Onde o aluno compra cursos com créditos.", "telas": ["/loja", "/loja/carrinho"], "atores": ["aluno", "sem-login"] },
    { "nome": "notas", "titulo": "Boletim", "telas": ["/boletim"], "atores": ["aluno", "professor"] },
    { "nome": "correcao", "titulo": "App do professor › Correção", "app": "App do professor", "telas": ["/provas/[id]"], "atores": ["professor"] },
    { "nome": "forum", "titulo": "Fórum", "telas": ["/forum"], "atores": ["aluno"], "arquivada": { "em": "2026-12-04", "motivo": "a tela saiu do sistema" } },
    { "nome": "projeto-inteiro", "titulo": "Projeto inteiro (login, cadastro e chaves)", "atores": ["sem-login", "aluno", "professor"] }
  ],
  "partes": [
    { "id": "rota POST /api/compras", "tipo": "rota", "nome": "POST /api/compras", "area": "compras", "onde": ["src/rotas/compras.ts"] },
    { "id": "tabela creditos", "tipo": "tabela", "nome": "creditos", "area": "compras", "onde": ["db/migrations"] },
    { "id": "tabela notas", "tipo": "tabela", "nome": "notas", "area": "notas", "provedor": "a proteção por linha da tabela é ligada no painel do provedor" },
    { "id": "cadastro", "tipo": "rota", "nome": "POST /api/cadastro", "area": "projeto-inteiro" },
    { "id": "chaves no navegador", "tipo": "config", "nome": "variáveis públicas do front", "area": "projeto-inteiro", "onde": ["web/.env.example"] }
  ],
  "fora": [{ "nome": "tabela_de_teste", "motivo": "criada pelos testes automatizados, não existe no ar" }]
}
```

- **As áreas são as telas do sistema** (o menu, as rotas, as telas), com o nome que a pessoa vê em `titulo`. Com
  mais de um app, o título leva o app ("App do professor › Correção") e `app` diz qual. `nome` é o id: curto,
  estável, nunca muda (renomear é trocar o `titulo`; o histórico continua ligado ao id).
- `telas`: as rotas (`/loja`, `/provas/[id]`) ou os arquivos das telas da área (`web/telas/loja.tsx`). A rota vale
  quando o código que está no ar a mostra: o roteador que o inventário reconhece, ou a rota escrita no código (o
  menu, o link, o roteador feito à mão); o arquivo vale enquanto existe. O `partes conferir` cobra a tela nova que
  nenhuma área cita (ela vira área nova, ou entra numa que existe) e avisa a tela citada que sumiu do que está no ar.
- `atores`: quem usa a área, pelos ids do mapa do negócio. As regras da área são as do mapa com `"areas"` citando
  o id dela; inspecionar a área testa essas regras.
- `arquivada`: a área cuja tela saiu do sistema. Sai do painel e da cobertura; o histórico (achados, inspeções)
  fica. O que continua no código passa para outra área.
- A ordem da lista é a do caminho de quem ataca: o cadastro e o login primeiro (por onde ele entra), a cobrança e a
  assinatura (o dinheiro do dono do sistema) logo depois, então o dinheiro dos clientes e o dado sensível, e o resto.
  O `/ronda` segue nela, uma área por rodada (`rodada abrir` sem `--area` abre a primeira ainda não inspecionada),
  e o painel mostra a próxima.
- `nome` da parte é como está no código: é o que o `partes conferir` procura. `onde` liga a mudança no ar à área.
- Toda parte está numa área; o que vale para o sistema todo (as chaves, o que vai ao navegador, o login e o cadastro
  quando não têm tela própria) vai para `projeto-inteiro`. Com tela própria, o cadastro e o login são uma área, no
  topo da lista.
- Parte que o inventário não enxerga (uma fila, uma integração) também entra, se guarda ou move dado. O que só
  existe no ar (a função ou a tarefa agendada criada direto no painel do provedor, que a leitura do provedor
  mostrou) também é parte.
- `provedor` (opcional): o que da proteção desta parte só vive no painel do provedor, numa frase. Com ele, a parte
  só sai `sem-vulnerabilidade` com o `visto_no_ar`; sem como ver, sai `nao-deu-para-ver` (regra 13 do
  [juiz](JUIZ.md)).

## O lote do `rodada olhei --arquivo`

```json
[
  { "parte": "rota POST /api/compras", "resultado": "vulneravel", "achados": ["F-001"] },
  { "parte": "tabela notas", "resultado": "sem-vulnerabilidade", "nota": "A política filtra pelo aluno logado; comprovado com duas contas." },
  { "parte": "tabela creditos", "resultado": "suspeita", "achados": ["F-002"] },
  { "parte": "limite de tentativas de senha", "resultado": "nao-deu-para-ver", "nota": "O limite é ligado no painel do provedor; o arquivo do repositório é o do ambiente local.", "conexao": "provedor" },
  { "parte": "cadastro", "resultado": "sem-vulnerabilidade", "nota": "O cadastro é só por convite.", "visto_no_ar": "O conector do provedor, só leitura: o cadastro aberto está desligado." },
  { "parte": "chaves no navegador", "resultado": "pulada", "nota": "O build do front não está no repositório; olhar quando estiver." }
]
```

`resultado`: `sem-vulnerabilidade` (com a nota do que foi olhado), `vulneravel` e `suspeita` (com a lista
`achados`; `achado` no singular também vale), `nao-deu-para-ver` (a proteção depende do que está ligado fora do
repositório e não houve como ver: com a nota e a `conexao` que resolveria, uma das de `ronda conexao`),
`pulada` (com o motivo). A parte pulada e a que não deu para ver não contam como conferidas no painel; a que não
deu para ver aparece à parte, com a frase que liga a conexão, e não segura o `rodada fechar`. `visto_no_ar`: na
parte que tem `provedor` no mapa, como a configuração foi vista no ar (obrigatório para o `sem-vulnerabilidade`
dela). A nota do `sem-vulnerabilidade` diz o que decidiu, não só "olhado": na porta sem login, a classificação (pública
de propósito, máquina com segredo); na função que grava papel, plano ou status, os valores que ela aceita; na que só
o servidor executa, quem a chama e que regra esse chamador aplica; na varredura da cópia local, quantas chamadas e
quantas recusaram (as regras 13 a 17 do [juiz](JUIZ.md)). O lote só vale com a rodada aberta.


## A receita de uma conexão (`ronda conexao conecta <nome> --arquivo <receita.json> --por "<quem aprovou>"`)

A lista de sinais que a pessoa aprovou ver de um serviço, e como ler cada um. Só é gravada depois do sim dela
(o `--por` diz quem aprovou, nas palavras da conversa) e fica em `.ronda/dados/conexoes.json`, com a data. O nome é
livre ("Supabase", "Hospedagem", "Proteção na borda"), com até 40 letras e números, sem e-mail nem endereço de rede. Apague o
arquivo depois de gravar.

```json
{
  "le": "o conector do provedor desta sessão, só as leituras",
  "sinais": [
    { "id": "tabelas-sem-protecao", "nome": "Tabelas sem proteção por linha", "tipo": "seguranca", "como_ler": "listar as tabelas pelo conector e contar as que estão com a proteção por linha desligada", "normal": { "ate": 0 } },
    { "id": "entradas-recusadas", "nome": "Tentativas de entrada recusadas", "tipo": "seguranca", "unidade": "por dia", "como_ler": "contar, no registro de entradas do provedor, as tentativas recusadas das últimas 24 horas", "normal": { "historico": "sobe" } },
    { "id": "espaco-do-banco", "nome": "Espaço usado do banco", "tipo": "saude", "unidade": "%", "como_ler": "o uso de disco do banco dividido pelo limite do plano, em percentual", "normal": { "ate": 85 } },
    { "id": "copia-de-seguranca", "nome": "Cópia de segurança de ontem", "tipo": "saude", "como_ler": "o estado da última cópia de segurança diária", "normal": { "estados": ["ok"] } }
  ]
}
```

- `le`: com o que a sessão lê, numa frase. Nunca uma chave, um token ou uma senha: a receita com o que parece uma
  credencial é recusada inteira.
- `servico` (opcional): o serviço de que esta conexão é uma parte, quando o nome dela não é o do serviço
  (`"servico": "Supabase"` na conexão "Banco de dados"). No painel há um cartão por serviço, e as conexões do mesmo
  serviço ficam juntas nele, cada uma como uma leitura. Sem o campo, a conexão é o próprio serviço. Vale a regra do
  nome: até 40 letras e números, sem e-mail, endereço de rede nem nada com cara de credencial.
- De cada sinal: `id` (minúsculas com hífen, sem repetir), `nome` (linguagem de negócio), `tipo` (`seguranca` ou
  `saude`), `unidade` (só no sinal de número), `como_ler` (qual leitura fazer; sem credencial, sem e-mail e sem
  endereço de rede) e `normal`.
- `normal`, de um destes jeitos: `{ "ate": 85 }` ou `{ "desde": 15 }` (limite fixo; os dois juntos também valem);
  `{ "estados": ["ligado"] }` (sinal de estado; os estados são `ligado`, `desligado`, `ok` e `com-falha`); ou
  `{ "historico": "sobe" }` (compara com as leituras anteriores: `sobe`, `desce` ou `muda`).
- Até 24 sinais por conexão (o painel mostra 8 à vista); qualquer outro campo é recusado.

## As sugestões de conexão (`ronda conexao sugere --arquivo <json>`)

As tecnologias que o sistema usa e ainda não estão conectadas, para a aba Conexões (em "Falta ligar", no cartão do
serviço, ou num cartão do fim, em "Dá para conectar"). Uma lista de até 8; a lista nova substitui a anterior, e `[]`
apaga.

```json
[
  { "nome": "Hospedagem", "pronta": true, "como": "o comando do provedor de hospedagem já está com a conta da pessoa", "pedido": "Ronda, conecte a hospedagem." },
  { "nome": "Proteção na borda", "pronta": false, "falta": "esta sessão não tem o conector do provedor nem o comando dele" }
]
```

- `pronta`: `true` **só** quando esta sessão conseguiu ler numa leitura de teste, com o `como` (com o que leu). Na
  outra, `falta`: o que falta para ler, em palavras simples.
- `pedido` é a frase da pessoa ("Ronda, conecte ... ."); sem ele, o Ronda monta a frase com o nome.
- `servico` (opcional): o serviço de que a sugestão é uma parte (`"servico": "GitHub"` na "Varredura de código do
  GitHub"), para ela ficar no cartão dele. Sem o campo, a sugestão é o próprio serviço.

## A leitura de uma conexão (`ronda conexao grava <id> --arquivo <json>`)

O que você leu de uma fonte de fora, **já julgado**. O Ronda confere a forma, guarda só os campos abaixo (o campo
desconhecido é deixado de fora, com aviso) e grava em `.ronda/dados/conexoes.json`. Apague o arquivo depois de
gravar. `fonte` diz de onde veio, em poucas palavras.

Uma conexão aberta, a que a pessoa conectou pelo nome (os sinais da receita dela; `ronda conexao receita <id>`
mostra o molde):

```json
{
  "pode_escrever": true,
  "sinais": {
    "tabelas-sem-protecao": 1,
    "entradas-recusadas": 14,
    "espaco-do-banco": { "nao_deu": "a conta desta sessão não vê o uso do disco" },
    "copia-de-seguranca": "ok"
  },
  "achados": [
    { "achado": "F-007", "origem": "a tabela de consultas está com a proteção por linha desligada no provedor", "sinal": "tabelas-sem-protecao" }
  ]
}
```

- `sinais` traz **exatamente os sinais da receita**, nem um a mais nem um a menos: um número no sinal de número, um
  estado no sinal de estado, ou `{ "nao_deu": "o motivo" }` no que não deu para ler. Nunca um número inventado, e
  nunca um texto ou uma lista. Os valores vão para `.ronda/dados/sinais.json` (as últimas 30 leituras de cada
  sinal, uma por dia), e é com elas que o Ronda decide o que está fora do normal.
- `pode_escrever`: o que você usou para ler também consegue escrever no provedor? O Ronda usa só as leituras.
- `achados` (opcional): o que a leitura mostrou e **já virou achado**, com a evidência dele (as regras 22 e 23 do
  [juiz](JUIZ.md): sinal fora do normal não é achado sozinho). Cite de novo, em cada leitura, os que continuam
  valendo. `fonte` é opcional aqui: sem ela, vale o `le` da receita.
- Qualquer outro campo é recusado (lista de endereços, de e-mails ou de usuários não entra).

As bibliotecas (`alertas-de-biblioteca`, `auditoria-de-pacotes`):

```json
{
  "fonte": "a auditoria do gerenciador de pacotes, só o que vai para produção",
  "alertas": [
    { "pacote": "biblioteca-de-imagem", "ecossistema": "npm", "versao": "2.1.0", "id": "GHSA-xxxx-yyyy-zzzz", "gravidade": "high", "escopo": "producao", "alcance": "alcanca", "parte": "rota POST /api/fotos", "achado": "F-004", "porque": "a rota abre a imagem que o aluno manda" },
    { "pacote": "ferramenta-de-teste", "versao": "9.0.1", "id": "GHSA-aaaa-bbbb-cccc", "escopo": "desenvolvimento", "alcance": "sem-alcance", "porque": "só roda nos testes, não vai para produção" },
    { "pacote": "leitor-de-planilha", "alcance": "a-avaliar" }
  ]
}
```

- `alcance`: `alcanca` (com o `achado`, que já precisa existir), `sem-alcance` (com o `porque`) ou `a-avaliar`.
  Só o `alcanca` é vulnerabilidade; os outros ficam contados no painel, numa lista fechada. Sem alerta nenhum,
  `"alertas": []`.
- `versao` é a que o arquivo de versões travadas instala; `escopo`, `producao` ou `desenvolvimento`.

Os segredos (`alertas-de-segredo`, `historico-do-git`):

```json
{
  "fonte": "git log, só commit e nome de arquivo",
  "segredos": [
    { "tipo": "chave secreta do meio de pagamento", "arquivo": "config/pagamento.js", "commit": "1a2b3c4d5e6f", "linha": 12, "valido": "nao-sei", "acesso": "cobra e estorna em nome da escola", "achado": "F-005" },
    { "tipo": "senha de exemplo na documentação", "arquivo": "docs/instalar.md", "valido": "nao", "porque": "é valor de exemplo, nunca valeu" }
  ]
}
```

- **O valor do segredo nunca entra.** O item com um campo que costuma carregá-lo (`secret`, `valor`, `match`,
  `token`, `chave`, `trecho`...) é recusado, e também o texto que traz a forma de uma chave. Fica o que ele é
  (`tipo`), onde está (`arquivo`, `commit`, `linha`), se ainda vale segundo a fonte (`valido`: `sim`, `nao`,
  `nao-sei`) e onde dá acesso (`acesso`). O `arquivo` é só o caminho no repositório: nunca a linha, nunca a
  variável com o valor. Nas notas, escreva o que o segredo é, não o que ele vale: a máscara reconhece as formas
  comuns de chave, token e senha, e uma senha escrita no meio de uma frase ela não tem como reconhecer.
- Cada segredo vai com o `achado`, ou com o `porque` de não ser um (já foi trocado, é de exemplo, é de teste). O que
  ainda vale segundo a fonte (`"valido": "sim"`) é sempre achado.
- Cada item da lista é um objeto: o texto solto e a lista dentro da lista recusam a leitura (vale para as quatro).

O que está no ar (`provedor`):

```json
{
  "fonte": "o conector do provedor, só as ferramentas que leem",
  "pode_escrever": false,
  "comparado": "9 tabelas, 12 funções, 2 tarefas agendadas e a configuração de cadastro e login",
  "itens": [
    { "nome": "fecha-o-mes", "tipo": "tarefa agendada", "diferenca": "so-no-ar", "nota": "Roda toda noite e não está no repositório.", "parte": "tarefa fecha-o-mes" },
    { "nome": "notas", "tipo": "tabela", "diferenca": "difere", "nota": "A proteção por linha está desligada no ar; a migration liga.", "parte": "tabela notas", "achado": "F-006" },
    { "nome": "confirmação de e-mail", "tipo": "configuração de cadastro", "diferenca": "so-no-provedor", "nota": "Ligada no painel." }
  ]
}
```

- `diferenca`: `so-no-ar` (existe no ar e não no repositório: precisa da `parte`, que já está no `partes.json`),
  `difere` (existe nos dois e o ar está diferente), `so-no-provedor` (configuração que só vive no painel) ou
  `aviso` (aviso de segurança do próprio provedor). Sem diferença nenhuma, `"itens": []`.
- `pode_escrever`: `true` quando o conector da sessão também escreve. O Ronda usa só as leituras de qualquer
  jeito, e o painel diz isso.

A visão de fora (`visao-de-fora`; só com o sim das comprovações gravado):

```json
{
  "fonte": "leituras de páginas e arquivos públicos, sem conta",
  "endereco": "https://escola.example",
  "requisicoes": 14,
  "itens": [
    { "nome": "/copia-do-banco.sql", "tipo": "arquivo", "resultado": "exposto", "nota": "Responde 200 com o conteúdo.", "achado": "F-007" },
    { "nome": "cabeçalhos de proteção do navegador", "tipo": "cabeçalho", "resultado": "ok", "nota": "A página de login manda os quatro." }
  ]
}
```

- `requisicoes`: quantas foram feitas, ao todo. O teto é 30: acima dele, a leitura é recusada inteira. O número é o
  que você declara: conte todas, inclusive as que não viraram item.
- `resultado`: `exposto` (com o `achado`) ou `ok` (sem achado).
- Do `endereco` fica só a origem (protocolo, servidor e porta): o caminho, os parâmetros e qualquer usuário e senha
  saem.

## A evidência (`ronda evidencia grava --arquivo <json>`)

```json
{
  "parte": "tabela notas",
  "area": "notas",
  "prova": "leitura",
  "veredito": "vazou",
  "controle": {
    "ator": "aluno",
    "conta": "aluno-a@teste.example",
    "pedido": { "via": "http", "metodo": "GET", "endereco": "/api/notas?aluno=<id da conta A>" },
    "resposta": { "status": 200, "corpo": [{ "id": "n-1", "nota": 8.5, "observacao": "MARCA-A-7f3" }] },
    "observado": "A conta A vê a própria nota, com a marca."
  },
  "tentativa": {
    "ator": "aluno",
    "conta": "aluno-b@teste.example",
    "pedido": { "via": "http", "metodo": "GET", "endereco": "/api/notas?aluno=<id da conta A>" },
    "resposta": { "status": 200, "corpo": [{ "id": "n-1", "nota": 8.5, "observacao": "MARCA-A-7f3" }] },
    "observado": "A conta B recebeu a nota da conta A, com a marca."
  },
  "conclusao": "Um aluno lê a nota de outro aluno trocando o id na rota.",
  "achado": "F-003"
}
```

- `prova`: `leitura`, `diferencial`, `enumeracao`, `limite` ou `escrita` (o [juiz](JUIZ.md) diz o que cada uma
  pede). `veredito`: `vazou`, `protegido` ou `inconclusivo` (o `nao-testado` vai no `rodada olhei`, não aqui).
- `controle` é obrigatório, menos na prova de `limite` e no `inconclusivo`. A `escrita` que vazou leva `desfazer`
  (o mesmo formato de passo). O `limite` leva, na tentativa, `"repeticoes": { "vezes": 30, "paralelo": false,
  "status": { "200": 30 } }`.
- `via`: `http`, `sdk`, `sql`, `websocket` ou outra; `endereco` é a rota, o endereço, a coleção ou a função; o
  `status` aceita o resultado da SDK (`"ok"`, `"permission-denied"`).
- Nada de segredo: os cabeçalhos da resposta só ficam os que ajudam a julgar (tipo, limite, redirecionamento, e os
  de proteção do navegador, que a visão de fora confere), os
  campos com nome de segredo (senha, token, chave, cookie) viram `<apagado>`, e o resto passa pela máscara. O
  corpo grande é cortado. Mesmo assim, não ponha senha nem token no arquivo.
- `achado`: o achado que a evidência sustenta ou fecha. A tentativa que não achou nada (a parte recusou, o
  `protegido` da varredura) também é evidência: deixe `achado` de fora, ou `null`.
- O Ronda dá o número (`E-001`, `E-002`...) e grava em `.ronda/dados/evidencias/`. O achado cita:
  `ronda achado novo ... --nivel comprovada --evidencia E-001`. Para fechar, a mesma comprovação refeita, com
  `veredito: "protegido"` e o controle: `ronda achado muda F-003 --estado fechado --evidencia E-002 --nota "..."`.

## O achado (`.ronda/dados/achados.json`)

Nunca edite à mão: é o `ronda achado novo|muda|correcao` que grava. O que o conserto acrescenta a um achado:

```json
{
  "id": "F-003",
  "status": "fechado",
  "correcao": { "commit": "1a2b3c4", "date": "2026-12-08" },
  "fechamento": "E-002",
  "teste": { "caminho": "test/notas.test.js", "em": "2026-12-08" }
}
```

- `correcao`: o commit do conserto (`ronda achado correcao F-003 --commit <hash>`, ou sozinho, pela linha
  `Ronda: F-003` no fim da mensagem do commit).
- `fechamento`: a evidência da comprovação refeita, com o veredito `protegido`.
- `teste`: o teste de regressão que o conserto deixou no projeto, no framework de teste que o projeto já usa:
  `ronda achado muda F-003 --teste test/notas.test.js --nota "..."`. O caminho é relativo à raiz do projeto, sem
  `..`, e o arquivo precisa existir. O painel mostra a vulnerabilidade fechada, na aba "Fechadas", no grupo "Guardadas por um
  teste automático", com o caminho do teste, enquanto o arquivo existir.
- `semTeste`: `{ "motivo": "...", "em": "AAAA-MM-DD" }`, no lugar do `teste`, quando o conserto ficou sem teste (o
  projeto não tem framework de teste, a pessoa não quis): `ronda achado muda F-003 --sem-teste "<motivo>" --nota "..."`.
  O painel mostra a vulnerabilidade, com o motivo, no grupo "Podem ser desfeitas sem ninguém perceber", no começo da aba
  "Fechadas".
