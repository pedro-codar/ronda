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
| `plugin/` | o plugin, e só ele: é o que se instala (`.claude-plugin/plugin.json`, `skills/`, `src/`, `catalogo/`, `assets/`, README, licença, privacidade) |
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

## Licença

[Apache License 2.0](LICENSE).
