# Ronda

Inspeção de segurança de projetos Supabase dentro do Claude Code. O Ronda acha o furo, **prova** no ambiente
local (o dono do dado consegue, o atacante também consegue = vazou), propõe o conserto no código do projeto,
deixa o Claude da pessoa consertar e prova de novo que fechou sem quebrar quem tem direito.

Só roda contra o que está na máquina: banco, API e e-mail do Supabase local. Nunca fala com a produção.

**Estado: etapa 0 (fundação).** O plugin instala e responde; a inspeção chega nas próximas etapas.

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

## Desenvolver

```sh
npm run check          # tipos + testes (inclui o teste que recusa rastro do sistema de origem)
npm run exemplo:subir  # o sistema-exemplo, um Supabase próprio nas portas 563xx
npm run exemplo:descer
```

O sistema-exemplo (`exemplo/`) é um gerenciador de tarefas com várias organizações e furos plantados de propósito.
É nele que cada etapa é testada. O gabarito fica em `test/gabarito/`, e quem inspeciona o exemplo nunca o lê.
