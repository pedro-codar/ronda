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
    { "nome": "compras", "titulo": "Loja", "descricao": "Onde o aluno compra cursos com créditos." },
    { "nome": "notas", "titulo": "Boletim" },
    { "nome": "projeto-inteiro", "titulo": "Projeto inteiro (login, cadastro e chaves)" }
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

- `nome` é como está no código: é o que o `partes conferir` procura. `onde` liga a mudança no ar à área.
- Parte que o inventário não enxerga (uma tela, uma fila, uma integração) também entra, se guarda ou move dado.

## O lote do `rodada olhei --arquivo`

```json
[
  { "parte": "rota POST /api/compras", "resultado": "vulneravel", "achados": ["F-001"] },
  { "parte": "tabela notas", "resultado": "sem-vulnerabilidade", "nota": "A política filtra pelo aluno logado; comprovado com duas contas." },
  { "parte": "tabela creditos", "resultado": "suspeita", "achados": ["F-002"] },
  { "parte": "chaves no navegador", "resultado": "pulada", "nota": "O build do front não está no repositório; olhar quando estiver." }
]
```

`resultado`: `sem-vulnerabilidade` (com a nota do que foi olhado), `vulneravel` e `suspeita` (com o achado),
`pulada` (com o motivo). A parte pulada não conta como conferida no painel.
