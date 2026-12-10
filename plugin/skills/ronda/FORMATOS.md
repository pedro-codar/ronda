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
    { "id": "tabela notas", "tipo": "tabela", "nome": "notas", "area": "notas" },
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
- Parte que o inventário não enxerga (uma fila, uma integração) também entra, se guarda ou move dado.

## O lote do `rodada olhei --arquivo`

```json
[
  { "parte": "rota POST /api/compras", "resultado": "vulneravel", "achados": ["F-001"] },
  { "parte": "tabela notas", "resultado": "sem-vulnerabilidade", "nota": "A política filtra pelo aluno logado; comprovado com duas contas." },
  { "parte": "tabela creditos", "resultado": "suspeita", "achados": ["F-002"] },
  { "parte": "chaves no navegador", "resultado": "pulada", "nota": "O build do front não está no repositório; olhar quando estiver." }
]
```

`resultado`: `sem-vulnerabilidade` (com a nota do que foi olhado), `vulneravel` e `suspeita` (com a lista
`achados`; `achado` no singular também vale), `pulada` (com o motivo). A parte pulada não conta como conferida no
painel. A nota do `sem-vulnerabilidade` diz o que decidiu, não só "olhado": na porta sem login, a classificação (pública
de propósito, máquina com segredo); na função que grava papel, plano ou status, os valores que ela aceita; na que só
o servidor executa, quem a chama e que regra esse chamador aplica; na varredura da cópia local, quantas chamadas e
quantas recusaram (as regras 13 a 17 do [juiz](JUIZ.md)). O lote só vale com a rodada aberta.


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
- Nada de segredo: os cabeçalhos da resposta só ficam os que ajudam a julgar (tipo, limite, redirecionamento), os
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
  `..`, e o arquivo precisa existir. O painel mostra a vulnerabilidade fechada como "protegida por teste" enquanto o
  arquivo existir.
- `semTeste`: `{ "motivo": "...", "em": "AAAA-MM-DD" }`, no lugar do `teste`, quando o conserto ficou sem teste (o
  projeto não tem framework de teste, a pessoa não quis): `ronda achado muda F-003 --sem-teste "<motivo>" --nota "..."`.
  O painel mostra "sem teste", com o motivo.
