---
name: ronda
description: O Ronda inspeciona a segurança de um projeto Supabase no ambiente local, prova cada furo, propõe o conserto no código do projeto e prova de novo que fechou. Use quando pedirem "/ronda", "inspeciona a segurança", "o Ronda acha furo nisto?", "versão do Ronda", "o que o Ronda faz".
---

# Ronda

O Ronda está na **etapa 1** (núcleo): prova um ponto que a pessoa apontar, com controle e ataque, e registra o
achado; ainda não monta o perfil sozinho nem inspeciona o projeto inteiro. Não invente inspeção, achado ou conserto:
diga à pessoa o que já existe e o que vem.

**Antes de julgar qualquer resultado, leia `${CLAUDE_PLUGIN_ROOT}/skills/ronda/JUIZ.md`** (as 12 regras e os
quatro vereditos). Para saber o que procurar e como consertar, o catálogo está em
`${CLAUDE_PLUGIN_ROOT}/catalogo/`: comece pelo `_COMO-USAR.md`; cada classe traz como provar, como consertar e
como provar que fechou.

## O que já funciona

Todo comando é `node "${CLAUDE_PLUGIN_ROOT}/src/cli.ts" <comando> --projeto <pasta do projeto>` (sem
`--projeto`, vale a pasta atual). A pasta precisa ter `supabase/config.toml` e o Supabase local de pé; as portas
vêm do config.toml e as chaves do `supabase status`. Tudo o que o Ronda grava fica em `<projeto>/.ronda/dados/`,
fora do git do projeto.

- Versão e ajuda: `versao`, `ajuda`.
- Cenário: `cenario criar|conferir|apagar`. Só roda se o projeto já tem o perfil `.ronda/cenario.json` (contas
  de teste, marcas, canários e o SQL de criar e apagar). `conferir` é o controle positivo: cada conta entra e a
  dona de cada canário o lê pela API. Sem o perfil, diga que ele chega com o `iniciar` (etapa 2); não o invente.
- Prova: `req --area <área> --como <conta|sem-login> <MÉTODO> <caminho>` manda à API local e grava a evidência
  (pedido, resposta, curl, as linhas de antes de cada PATCH/PUT/DELETE; nenhum token). O caminho aceita as
  marcas do cenário (`{{tarefa_a}}`). Toda requisição de prova passa por aqui; nunca curl à mão.
- Achados: `achado novo --area --alvo --atacante --perigo --nota`, `achado muda F-NNN --nota [...]`,
  `achado ver [F-NNN]`. Nunca edite o `achados.json` à mão.
- Fechar: `fechar --area <área> [--dia AAAA-MM-DD]` confere a forma da rodada (`_rodada.json` na pasta das
  evidências do dia e o relatório em `.ronda/dados/relatorios/`), recusa vazou sem achado, grava o registro e faz
  o reteste. As regras de julgar estão em `JUIZ.md`.
- `token`: as chaves e os logins do cenário, para a pessoa refazer os curls das evidências no terminal.

A inspeção completa de um projeto (achar sozinho o que testar) ainda não existe: com o cenário de pé, o Claude
prova um ponto que a pessoa apontar, com controle e ataque. Precisa do Node 24 ou mais novo. Se o comando falhar
por versão, diga isso à pessoa.

## O que vem, em ordem

1. `iniciar`: descobre o projeto Supabase, pergunta o mínimo e monta duas empresas de teste com dados marcados.
2. Inspeção completa do projeto, por área.
3. Conserto e prova: o Claude conserta numa branch e o Ronda prova que fechou sem quebrar quem tem direito.
4. Rodada automática com agenda.

## Regras que já valem

- O Ronda só fala com o que está na máquina (banco, API e e-mail locais). Nunca aponte para a produção.
- Nunca peça chave de produção.
