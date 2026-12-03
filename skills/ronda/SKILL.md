---
name: ronda
description: O Ronda inspeciona a segurança de um projeto Supabase no ambiente local, prova cada furo, propõe o conserto no código do projeto e prova de novo que fechou. Use quando pedirem "/ronda", "inspeciona a segurança", "o Ronda acha furo nisto?", "versão do Ronda", "o que o Ronda faz".
---

# Ronda

O Ronda está na **etapa 0** (fundação): o plugin instala e responde, e ainda não inspeciona nada. Não invente
inspeção, achado ou conserto: diga à pessoa o que já existe e o que vem.

## O que já funciona

- Versão: `node "${CLAUDE_PLUGIN_ROOT}/src/cli.ts" versao`
- Ajuda: `node "${CLAUDE_PLUGIN_ROOT}/src/cli.ts" ajuda`

Precisa do Node 24 ou mais novo. Se o comando falhar por versão, diga isso à pessoa.

## O que vem, em ordem

1. Núcleo: a prova de cada furo com evidência (controle e ataque), as regras do juiz e o catálogo com o conserto
   de cada classe de falha.
2. `iniciar`: descobre o projeto Supabase, pergunta o mínimo e monta duas empresas de teste com dados marcados.
3. Inspeção completa do projeto, por área.
4. Conserto e prova: o Claude conserta numa branch e o Ronda prova que fechou sem quebrar quem tem direito.
5. Rodada automática com agenda.

## Regras que já valem

- O Ronda só fala com o que está na máquina (banco, API e e-mail locais). Nunca aponte para a produção.
- Nunca peça chave de produção.
