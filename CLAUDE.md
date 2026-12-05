# Ronda: regras para quem trabalha neste repositório

O Ronda é um plugin do Claude Code que inspeciona a segurança de projetos Supabase no ambiente local, prova
cada furo, propõe o conserto e prova que fechou. Ele nasceu de uma ferramenta interna feita para um sistema só,
e precisa servir para qualquer projeto Supabase.

## Onde estamos

Etapa 0 (fundação) de 8. O desenho, com as camadas, o perfil do projeto e as etapas, está no documento do dono
(link na memória da sessão, não aqui). Cada etapa termina testada no sistema-exemplo antes da próxima começar.

## Regras

1. **Nada do sistema de origem entra aqui.** Nem nome, nem tabela, nem dado de teste, nem gente. O teste
   `test/sem-rastro.test.ts` recusa; ao copiar código de lá, reescreva com exemplos genéricos. Isso vale
   também para as mensagens de commit.
2. **Só local, com três exceções.** Nenhum comando do Ronda fala com endereço fora da máquina, exceto: o `git fetch` da
   branch de produção no remoto do próprio repositório (`src/producao.ts`: só leitura, pelo git e pelas credenciais
   da pessoa, sem pedir senha); o `supabase migration list --linked`, só se o CLI já está ligado ao projeto; e a
   leitura sem login do próprio projeto da pessoa no modo rápido: um host só (o que o repositório declara), só a
   chave pública, só leitura, com teto de pedidos e só com o sim gravado (`src/guard.ts`, `assertPedidoDeFora`).
   Nunca peça nem guarde chave de produção, e nunca grave um valor lido de fora.
3. **O gabarito é fechado.** A sessão que inspeciona o `exemplo/` nunca lê `test/gabarito/`, nem cita um furo
   plantado num prompt. Os comentários do `exemplo/` nunca dizem onde está o furo.
4. **O fixo fica no código, o resto no perfil.** Antes de escrever um `if` para um tipo de projeto, pergunte se
   aquilo é decisão do perfil do projeto (`.ronda/`) ou do Claude na hora.
5. **`npm run check` verde antes de todo commit.** Node 24, TypeScript sem build, testes com `node --test`.
6. **Português** nas mensagens, nos comandos e nos commits, na língua de quem usa.
7. O sistema-exemplo usa as portas 563xx (project_id `ronda-exemplo`), para não brigar com outro Supabase local.
8. **Versão sobe em toda PR que muda o plugin.** `.claude-plugin/plugin.json`: patch para ajuste, minor para
   funcionalidade nova. O plugin é instalado pelo GitHub, e o `claude plugin update` só entrega versão nova.
9. **O painel reflete o que está no ar.** A inspeção lê o código de `<remoto>/<branch de produção>`, nunca a pasta de
   trabalho (`src/producao.ts`), e o Claude da pessoa nunca faz pergunta técnica: decide e diz no painel.
