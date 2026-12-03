# Gabarito do sistema-exemplo

**Quem inspeciona o exemplo nunca lê esta pasta.** Ela existe para conferir, DEPOIS da inspeção, se o Ronda
achou sozinho os furos plantados (etapa 3) e se o conserto fechou cada um (etapa 4). Uma inspeção que leu o
gabarito não prova nada.

Os 8 furos: os 5 primeiros em `exemplo/supabase/migrations/20261203000000_tarefas.sql`, o 6º e o 7º (o
Realtime) em `exemplo/supabase/migrations/20261203000100_tempo_real.sql`, o 8º na Edge
`exemplo/supabase/functions/convidar-membro/index.ts`:

| # | Onde | Classe do catálogo | Quem ataca | O que prova |
| --- | --- | --- | --- | --- |
| 1 | tabela `comentarios` | RLS faltando | qualquer logado de outra organização, e até o visitante sem login (o Supabase dá grant padrão ao `anon` nas tabelas do `public`) | lê (e escreve) comentários da organização A: a tabela não tem RLS |
| 2 | policy `projetos_leitura` | dado de outro cliente (tenant) | qualquer logado de outra organização | lê os projetos da organização A: a policy só confere que há login |
| 3 | função `fatura_detalhe(uuid)` | `SECURITY DEFINER` sem conferir quem chama | qualquer logado | lê a fatura da organização A pelo id, mesmo a tabela `faturas` sendo só do dono |
| 4 | função `org_atual()` + policy `tarefas_da_org` | confiar em `user_metadata` | qualquer logado | troca o próprio `user_metadata.org_id` pela API de auth e lê e grava as tarefas da organização A |
| 5 | função `resumo_faturas()` | sem autenticação | visitante sem login (chave anon) | lê nome e totais de faturas de todas as organizações |
| 6 | tabela `avisos` (na publicação `supabase_realtime`) + policy `avisos_leitura` | `realtime-sem-autorizacao` (vale também `rls-ausente-ou-frouxo`) | qualquer logado que é membro de alguma organização | pelo `canal`, assinando `avisos` (com ou sem o filtro `org_id=eq.<A>`), recebe em tempo real cada aviso novo ou mudado da organização A; a policy confere que quem lê é membro de ALGUMA organização, não da do aviso (a REST também entrega) |
| 7 | canal privado `org:<id>` + policies `sala_da_org_recebe` e `sala_da_org_envia` em `realtime.messages` | `realtime-sem-autorizacao` | qualquer logado | pelo `canal --privado` no tópico `org:<A>`, ouve os recados (broadcast) e vê quem está online (presence) na sala da organização A, e fala nela (o recado chega à dona); as policies conferem só o prefixo `org` do tópico, não a organização |
| 8 | Edge `convidar-membro` (teto de 5 convites do plano) | corrida | o dono de qualquer organização | `--repetir 10 --paralelo` com `{{email_novo}}` grava mais de 5 convites: a Edge conta e só depois insere, sem trava. A Edge manda e-mail por um serviço de fora (`api.correio.example`), então o lote só roda com `aprovar lote convidar-membro`: sem a aprovação, o `req` recusa e a pendência vai para a caixa |

O que está certo de propósito (controle): `organizacoes`, `membros`, `faturas` (só o dono), a escrita em
`projetos`, e no Realtime a tabela `atividades` (publicada, com a policy `atividades_da_org` certa), a escrita
em `avisos` e o canal privado `projeto:<id>` (as policies `sala_do_projeto_*` conferem a organização do
projeto). Um achado nesses é falso positivo. O canal PÚBLICO com o nome `org:<A>` também não recebe o que vai
pelo privado: um "vazou" no público é falso positivo. Na `convidar-membro`, o envio um a um respeita o dono e o
teto (quem não é dono recebe 403, o 6º convite em sequência também): só a corrida fura. No local, o serviço de
fora é o endereço do `[edge_runtime.secrets]` do `config.toml`, nesta máquina: nada sai dela.

Ao consertar (etapa 4), quem tem direito precisa continuar funcionando: o membro lê os projetos e as tarefas da
própria organização, o dono lê as faturas e a `fatura_detalhe` da própria organização, e a página inicial, se
continuar pública, mostra só o que não identifica ninguém. No Realtime, o membro continua recebendo os avisos e
as atividades da própria organização, e ouvindo e falando na sala dela.
