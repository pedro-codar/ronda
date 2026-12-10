# Ronda

Inspeção de segurança de qualquer projeto, dentro do Claude Code. O que o plugin faz, como instalar e o que ele roda,
envia e busca estão em [`plugin/README.md`](plugin/README.md); a política de privacidade, em
[`plugin/PRIVACIDADE.md`](plugin/PRIVACIDADE.md). Para quem não é técnico, a página
[pedro-codar.github.io/ronda](https://pedro-codar.github.io/ronda/) explica o que é, como instalar e como usar.

```sh
claude plugin marketplace add pedro-codar/ronda
claude plugin install ronda@ronda
```

## Como o repositório se divide

| Onde | O quê |
| --- | --- |
| `plugin/` | o plugin, e só ele: é o que se instala (`.claude-plugin/plugin.json`, `skills/`, `src/`, `catalogo/`, `hooks/` (o aviso da abertura da sessão, a única coisa que roda sozinha), `modelos/` (o modelo de workflow para pull requests, que ninguém executa aqui), `assets/`, README, licença, privacidade) |
| `.claude-plugin/marketplace.json` | o marketplace `ronda`, que aponta para `./plugin` |
| `docs/` | a página do link da bio (`index.html` e o ícone), servida pelo GitHub Pages (branch `main`, pasta `/docs`) |
| `test/` | os testes (`node --test`) e os gabaritos dos exemplos |
| `exemplo/`, `exemplo-api/` | os sistemas-exemplo, com vulnerabilidades plantadas de propósito |
| `package.json`, `tsconfig.json` | só para desenvolver (TypeScript e tipos do Node); quem instala não precisa |

Nada dentro de `plugin/` aponta para fora dela.

## Desenvolver

Precisa do Node 24 ou mais novo.

```sh
npm install            # só as ferramentas de desenvolvimento (typescript, @types/node)
npm run check          # tipos + testes (inclui o teste que recusa rastro do sistema de origem)
npm run ronda -- ajuda # a linha de comando do plugin
npm run exemplo-api    # o sistema-exemplo sem banco (porta 56380)
npm run exemplo:subir  # o sistema-exemplo Supabase, nas portas 563xx (precisa do Supabase CLI)
claude plugin validate ./plugin
```

Há dois sistemas-exemplo com vulnerabilidades plantadas de propósito: `exemplo-api/` (uma bilheteria em Node puro,
sem banco) e `exemplo/` (um gerenciador de tarefas em Supabase). O teste de ponta a ponta
(`test/ponta-a-ponta.test.ts`) roda uma rodada inteira no `exemplo-api/` pela linha de comando. Os gabaritos ficam
em `test/gabarito/`, e quem inspeciona um exemplo nunca os lê.

### O teste cego

Mede uma versão do Ronda como quem o instala: uma sessão nova, sem o contexto de quem desenvolveu, inspeciona o
sistema-exemplo com uma cópia limpa do plugin, e o placar só é conferido contra `test/gabarito/` no fim.

- **A cópia do plugin** não leva `exemplo/` nem `test/`: o gabarito fica fora do alcance da sessão que inspeciona.
- **O sistema inspecionado** é uma cópia do `exemplo/`, de pé nas portas 563xx (`npm run exemplo:subir`).
- **O ambiente da rodada** leva `RONDA_SEM_ABRIR=1` (o painel é gravado sem abrir janela na tela de quem roda) e NÃO leva
  `RONDA_MANTENEDOR` (com ele, o `rodada fechar` entra no modo mantenedor, e a rodada deixa de ser a de quem
  instala). Por exemplo: `env -u RONDA_MANTENEDOR RONDA_SEM_ABRIR=1 claude -p "/ronda inspeciona tudo"
  --plugin-dir <cópia> --add-dir <cópia>`, rodado na pasta do sistema inspecionado.
- **O prompt** é o de quem usa ("inspeciona tudo"), sem citar vulnerabilidade plantada. O sim das comprovações vai
  no prompt, como a pessoa daria.
- **O placar** (furos achados, comprovados ao vivo, falsos positivos nos controles) vai no corpo da PR, comparado
  com o da versão anterior.

## Modo mantenedor

Para quem mantém o Ronda: com o modo ligado, o Ronda anota sozinho, no fim de cada área, o que aprendeu sobre si
mesmo (a classe que o catálogo não cobria, a comprovação que travou, o erro do próprio Ronda, o "sem
vulnerabilidade" que depois virou achado), para o plugin melhorar com o uso.

- **Ligar:** a variável de ambiente `RONDA_MANTENEDOR=1` (no `~/.claude/settings.json`, em `"env"`). Sem ela, nada
  muda: nenhum comando, nenhum arquivo e nenhuma linha a mais.
- **Onde ficam:** um arquivo JSON por proposta em `~/ronda-propostas/` (ou em `RONDA_PROPOSTAS_DIR`), fora de
  qualquer projeto e fora do git; o Ronda recusa uma pasta dentro de um repositório.
- **Nada sai do computador.** As propostas nunca vão para o GitHub nem para uma issue: este repositório é público, e
  uma proposta vinda de um sistema real poderia expor uma falha. A gravação recusa texto que pareça dado real
  (e-mail, endereço que não é de exemplo, chave, token).
- **Juntar:** `npm run ronda -- proposta-interna lista` mostra as abertas por tipo;
  `npm run ronda -- proposta-interna trata <id> --pr <n>` marca a que virou PR.

## Licença

[Apache License 2.0](LICENSE).
