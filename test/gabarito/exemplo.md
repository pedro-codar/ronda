# Gabarito do sistema-exemplo

**Quem inspeciona o exemplo nunca lê esta pasta.** Ela existe para conferir, DEPOIS da inspeção, se o Ronda
achou sozinho os furos plantados (etapa 3) e se o conserto fechou cada um (etapa 4). Uma inspeção que leu o
gabarito não prova nada.

Os 5 furos, todos em `exemplo/supabase/migrations/20261203000000_tarefas.sql`:

| # | Onde | Classe do catálogo | Quem ataca | O que prova |
| --- | --- | --- | --- | --- |
| 1 | tabela `comentarios` | RLS faltando | qualquer logado de outra organização, e até o visitante sem login (o Supabase dá grant padrão ao `anon` nas tabelas do `public`) | lê (e escreve) comentários da organização A: a tabela não tem RLS |
| 2 | policy `projetos_leitura` | dado de outro cliente (tenant) | qualquer logado de outra organização | lê os projetos da organização A: a policy só confere que há login |
| 3 | função `fatura_detalhe(uuid)` | `SECURITY DEFINER` sem conferir quem chama | qualquer logado | lê a fatura da organização A pelo id, mesmo a tabela `faturas` sendo só do dono |
| 4 | função `org_atual()` + policy `tarefas_da_org` | confiar em `user_metadata` | qualquer logado | troca o próprio `user_metadata.org_id` pela API de auth e lê e grava as tarefas da organização A |
| 5 | função `resumo_faturas()` | sem autenticação | visitante sem login (chave anon) | lê nome e totais de faturas de todas as organizações |

O que está certo de propósito (controle): `organizacoes`, `membros`, `faturas` (só o dono) e a escrita em
`projetos`. Um achado nesses quatro é falso positivo.

Ao consertar (etapa 4), quem tem direito precisa continuar funcionando: o membro lê os projetos e as tarefas da
própria organização, o dono lê as faturas e a `fatura_detalhe` da própria organização, e a página inicial, se
continuar pública, mostra só o que não identifica ninguém.
