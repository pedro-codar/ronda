# Ronda

Inspeção de segurança de projetos Supabase dentro do Claude Code. O Ronda acha o furo, **prova** no ambiente
local (o dono do dado consegue, o atacante também consegue = vazou), propõe o conserto no código do projeto,
deixa o Claude da pessoa consertar e prova de novo que fechou sem quebrar quem tem direito.

Só roda contra o que está na máquina: banco, API e e-mail do Supabase local. Nunca fala com a produção.

**Estado: etapa 1 (núcleo).** O motor prova um furo com evidência a partir do cenário do projeto; a inspeção completa chega nas próximas etapas.

## Precisa de

- Node 24 ou mais novo (roda o TypeScript direto, sem etapa de build)
- Supabase CLI e Docker, com o Supabase local do projeto de pé

## Instalar

Numa máquina, uma vez:

```sh
git clone <este repositório> ronda
cd ronda && npm install
claude plugin marketplace add <pasta do ronda>
claude plugin install ronda@ronda
```

Para testar sem instalar, abra o Claude Code com `claude --plugin-dir <pasta do ronda>`.

## Comandos

```sh
node src/cli.ts <comando> --projeto <pasta do projeto>   # sem --projeto, vale a pasta atual
```

A pasta do projeto tem o `supabase/config.toml`: as portas da API, do banco e do e-mail vêm dele, e as chaves do
Supabase local vêm do `supabase status`. Toda URL passa pela trava de só-local antes de abrir conexão, e o banco
abre em transação só de leitura (quem escreve no banco é só o cenário). O que o Ronda grava fica em
`<projeto>/.ronda/dados/` (evidências, achados, registros, logins guardados), e o `.ronda/.gitignore` o deixa fora
do git do projeto.

| Comando | O que faz |
| --- | --- |
| `cenario criar\|conferir\|apagar` | o cenário que o perfil declara em `.ronda/cenario.json` (contas de teste, marcas, canários, SQL de criar e apagar). `conferir` prova pela API que a dona de cada canário o lê |
| `req --area <área> --como <conta\|sem-login> <MÉTODO> <caminho>` | manda à API local e grava a evidência numerada do dia: pedido, resposta, curl, as linhas de antes de cada PATCH/PUT/DELETE, nenhum token. Aceita `--body`, `--body-arquivo`, `--header`, `--rotulo`, `--sessao-nova`, `--repetir N [--paralelo]` e as marcas do cenário (`{{tarefa_a}}`) |
| `achado novo\|muda\|ver` | o registro dos achados F-NNN, com trava entre processos |
| `fechar --area <área> [--dia]` | confere a forma da rodada e do relatório, recusa vazou sem achado, grava o registro e faz o reteste |
| `token` | `ANON_KEY` e `TOKEN_<CONTA>` prontos para `eval`, para refazer os curls das evidências |
| `versao`, `ajuda` | |

O sistema-exemplo já tem o perfil escrito à mão em `exemplo/.ronda/`.

## Desenvolver

```sh
npm run check          # tipos + testes (inclui o teste que recusa rastro do sistema de origem)
npm run exemplo:subir  # o sistema-exemplo, um Supabase próprio nas portas 563xx
npm run exemplo:descer
```

O sistema-exemplo (`exemplo/`) é um gerenciador de tarefas com várias organizações e furos plantados de propósito.
É nele que cada etapa é testada. O gabarito fica em `test/gabarito/`, e quem inspeciona o exemplo nunca o lê.
