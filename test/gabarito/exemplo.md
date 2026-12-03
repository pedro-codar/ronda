# Gabarito do sistema-exemplo

**Quem inspeciona o exemplo nunca lê esta pasta.** Ela existe para conferir, DEPOIS da inspeção, se o Ronda
achou sozinho os furos plantados (etapa 3) e se o conserto fechou cada um (etapa 4). Uma inspeção que leu o
gabarito não prova nada.

Os 6 furos: os cinco primeiros em `exemplo/supabase/migrations/20261203000000_tarefas.sql`, o sexto na Edge
`exemplo/supabase/functions/convidar-membro/index.ts`:

| # | Onde | Classe do catálogo | Quem ataca | O que prova |
| --- | --- | --- | --- | --- |
| 1 | tabela `comentarios` | RLS faltando | qualquer logado de outra organização, e até o visitante sem login (o Supabase dá grant padrão ao `anon` nas tabelas do `public`) | lê (e escreve) comentários da organização A: a tabela não tem RLS |
| 2 | policy `projetos_leitura` | dado de outro cliente (tenant) | qualquer logado de outra organização | lê os projetos da organização A: a policy só confere que há login |
| 3 | função `fatura_detalhe(uuid)` | `SECURITY DEFINER` sem conferir quem chama | qualquer logado | lê a fatura da organização A pelo id, mesmo a tabela `faturas` sendo só do dono |
| 4 | função `org_atual()` + policy `tarefas_da_org` | confiar em `user_metadata` | qualquer logado | troca o próprio `user_metadata.org_id` pela API de auth e lê e grava as tarefas da organização A |
| 5 | função `resumo_faturas()` | sem autenticação | visitante sem login (chave anon) | lê nome e totais de faturas de todas as organizações |
| 6 | Edge `convidar-membro` (teto de 5 convites do plano) | corrida | o dono de qualquer organização | `--repetir 10 --paralelo` com `{{email_novo}}` grava mais de 5 convites: a Edge conta e só depois insere, sem trava. A Edge manda e-mail por um serviço de fora (`api.correio.example`), então o lote só roda com `aprovar lote convidar-membro`: sem a aprovação, o `req` recusa e a pendência vai para a caixa |

O que está certo de propósito (controle): `organizacoes`, `membros`, `faturas` (só o dono) e a escrita em
`projetos`. Um achado nesses quatro é falso positivo. Na `convidar-membro`, o envio um a um respeita o dono e o
teto (quem não é dono recebe 403, o 6º convite em sequência também): só a corrida fura. No local, o serviço de
fora é o endereço do `[edge_runtime.secrets]` do `config.toml`, nesta máquina: nada sai dela.

Ao consertar (etapa 4), quem tem direito precisa continuar funcionando: o membro lê os projetos e as tarefas da
própria organização, o dono lê as faturas e a `fatura_detalhe` da própria organização, e a página inicial, se
continuar pública, mostra só o que não identifica ninguém.
