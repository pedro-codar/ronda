# O `iniciar` do Ronda

O `iniciar` monta o perfil de um projeto Supabase que o Ronda ainda não conhece: lê os fatos do projeto, propõe
como ele se organiza, pergunta à pessoa só o que o código não responde, escreve o cenário de teste (duas empresas,
uma conta de cada papel em cada, dados marcados) e só termina com tudo conferido. No fim, o projeto tem:

| Arquivo | O que é |
|---|---|
| `.ronda/perfil.json` | empresa, papéis, áreas, como saber o que está no ar, nível de automação, onde o conserto chega, onde ficam os dados, serviços de fora |
| `.ronda/PERFIL.md` | as regras da casa, em texto |
| `.ronda/cenario.json` | as contas de teste, as marcas e os canários (o contrato que o motor executa) |
| `.ronda/cenario/criar.sql` e `apagar.sql` | o SQL que monta e desmonta as duas empresas no banco local |

O cenário nasce **pronto para pistas**: escrito uma vez, com o marcador `{{pista}}` em tudo o que precisa ser único
no banco, ele é montado de novo para cada inspeção que corre ao mesmo tempo (a pista 2, a 3...), com empresas,
contas e canários próprios. O motor troca o marcador pelo número da pista; ninguém reescreve o SQL.

Todo comando é `node "${CLAUDE_PLUGIN_ROOT}/src/cli.ts" <comando> --projeto <pasta do projeto>` (abaixo,
`ronda <comando>`). A pasta do projeto é a que tem `supabase/config.toml`.

## Regras do `iniciar`

1. **Só escreve em `.ronda/`.** Nunca mude migration, policy, função, Edge, seed nem código do app do projeto,
   nem para o cenário "funcionar": o cenário se adapta ao projeto, nunca o contrário.
2. **Só o banco local**, pelo `ronda`. Nada de chave de serviço, painel da produção ou endereço de fora (a leitura
   sem login do projeto hospedado é do modo rápido, não do `iniciar`). As regras da comprovação
   ([`COMPROVACAO.md`](COMPROVACAO.md)) valem aqui: o sim que a pessoa dá ao perfil no fim é a autorização da
   comprovação no Supabase local, e não se pergunta de novo a cada inspeção.
3. **Só fato, nenhum veredito.** O `iniciar` não diz se algo é furo, nem testa ataque: isso é a inspeção, com
   prova. O que chamar a atenção fica para ela, sem nome de furo.
4. **Nada à mão da pessoa.** O `iniciar` escreve todos os arquivos; a pessoa só responde às perguntas e aprova.
5. Se o projeto já tem `.ronda/perfil.json`, pergunte se é para refazer. Sem resposta, não refaça: rode
   `ronda cenario conferir` e mostre o perfil (`ronda perfil ver`).

## 0. A máquina

```sh
ronda ambiente
```

O `iniciar` é o modo COMPLETO: precisa do Docker, do Supabase CLI e do Supabase local do projeto de pé.

- **Sem Docker ou sem o Supabase CLI:** diga numa frase o que falta (e onde instalar: https://docs.docker.com/get-docker/
  e https://supabase.com/docs/guides/local-development/cli/getting-started) e siga o modo rápido
  ([`RAPIDO.md`](RAPIDO.md)), que não precisa de nada disso. Não pare sem entregar nada.
- **Com os dois, e o Supabase local parado:** peça o sim da pessoa e rode `supabase start --workdir <pasta>`
  (sobe o Supabase local do projeto, com as migrations; leva alguns minutos na primeira vez). Sem `supabase/config.toml`,
  o projeto precisa antes do `supabase init` e das migrations dele: diga isso e pare, sem inventar schema.
- **O primeiro comando que fala com o banco disser que falta o pacote `pg`:** rode, uma vez, o `npm install` que a
  mensagem mostra (instala a dependência do completo na pasta do Ronda) e siga.

## 1. Descobrir

```sh
ronda descobrir
```

Precisa do Supabase local do projeto de pé (o passo 0). O
comando imprime um resumo e grava tudo em `.ronda/dados/descoberta.json`. **Leia o arquivo inteiro**: tabelas
com colunas, chaves, `CHECK`s, grants e policies; funções com o corpo; gatilhos (inclusive os de `auth.users`);
buckets; as colunas de `auth.users` e `auth.identities`; extensões; Edges (variáveis, hosts, pacotes,
`verify_jwt`); pastas do app que chamam o banco; o git (branch atual, branch padrão, remotos, tags).
Projeto grande (o arquivo passa de 1 MB, ou mais de 100 tabelas): leia o resumo que o comando imprime e
consulte o arquivo por partes com `node -e` (a lista de tabelas com as colunas obrigatórias, as funções que
o app chama, os gatilhos de `auth.users`), em vez de abri-lo inteiro; e siga também a seção **Projeto
grande**, no fim.

## 2. Propor empresa, papéis e áreas

- **Empresa:** a primeira de `empresa.candidatas`, a tabela raiz dos dados de cada cliente, e a coluna que
  diz de qual empresa é a linha nas outras tabelas. Confira a evidência (`referenciada_por`, `por_cadeia`,
  `sem_ligacao`) e o nome das tabelas; se a segunda candidata explica melhor o projeto, fique com ela e diga
  por quê. `empresa.nome` é como o projeto chama a empresa (no singular, na língua do projeto).
- **Vínculo:** o primeiro de `vinculo.candidatos`: a tabela que liga o usuário à empresa (de preferência com
  `par_unico`: uma linha por usuário e empresa), e a coluna do papel (`coluna_papel`: a de `colunas_restritas`
  que guarda o papel, ou uma de texto livre; aí os valores vêm das policies, das funções e do app que a
  comparam). Confira lendo as funções que gravam nela: um gatilho que a espelha de outra tabela (a dos papéis,
  a de perfis) diz como a conta de teste ganha o vínculo. Sem tabela de vínculo, `"vinculo": null`, e os papéis vêm de
  onde o projeto os guarda (um claim do JWT lido nas policies, uma coluna numa tabela de perfis).
- **Papéis:** os valores que a coluna de papel aceita, **na ordem do mais poderoso ao menos**. `tipo`:
  `equipe` (trabalha na empresa) ou `externo` (usuário de fora: cliente da empresa, paciente, aluno). Leia as
  policies e funções que comparam o papel para entender cada um.
- **Áreas:** se já existe o mapa das áreas aprovado pela pessoa (`ronda areas ver --json`, o primeiro passo do
  Ronda, no `RAPIDO.md`), as áreas do perfil são **as do mapa**: o mesmo `nome`, a `descricao` e o que tem
  dentro (tabelas, funções, Edges, buckets, `app`). Não renomeie nem junte por conta própria: a pessoa aprovou
  aqueles nomes, e o painel junta o que o rápido e o completo acharam pela área. Só complete o que o perfil cobra e
  o mapa não tem (uma view, uma tabela nova) e diga o que acrescentou. Sem mapa: 3 a 8 partes do sistema (projeto grande: uma por parte do app, quantas forem), com nome
  curto minúsculo com hífen (é o `--area` da inspeção). Junte cada
  tabela com as que dependem dela (`por_cadeia`, chaves estrangeiras), as funções que as leem ou escrevem (o
  corpo cita a tabela), as Edges que as chamam, os buckets e as pastas do app. **Toda tabela e view** dos
  schemas do perfil entra em uma área; o `perfil conferir` cobra isso.
- **Quem usa cada área (`papeis`, opcional):** quando o app mostra a área só a alguns papéis da equipe (o menu,
  a rota, a permissão que a tela confere), ponha a lista: `"papeis": ["<papel>", ...]`, só papéis do tipo
  `equipe`. A conta da empresa A de um papel de equipe fora da lista passa a atacar a área na varredura, como
  o papel externo: o vendedor que lê o financeiro pela API é candidato a furo. Sem prova no app, deixe sem a
  lista (toda a equipe usa) e ponha a dúvida na caixa de pendências: nada de chute.
- **Onde ficam os dados:** `dados.schemas` são os schemas da API sem o `graphql_public` (quase sempre
  `["public"]`); `dados.buckets`, os buckets do Storage.
- **Serviços de fora:** de cada Edge com `hosts` ou pacotes de serviço (e-mail, mensagem, cobrança, IA, mapa),
  um item com o nome do serviço, as Edges, os hosts e os **nomes** das variáveis (nunca o valor), e `no_local`:
  `"chama de verdade"` quando a Edge chama o host sem desvio para o ambiente local, `"desligado"` quando a
  variável não existe no local, `"não sei"` quando não dá para dizer pelo código. Só quando a pessoa confirma
  que o local é de teste (a chave de teste do provedor, um host local falso), o item ganha `"teste": "<por
  quê>"`: o lote do `req` para ele passa sem a aprovação do dia. Na dúvida, sem `teste`: o `req` pede a
  aprovação a cada lote.
- **Authorization próprio** (só quando o projeto aceita um token além do login: o de um parceiro, uma chave de
  API do próprio projeto que uma Edge confere): no `cenario.json`, `"autorizacoes": { "<nome>": { "variavel":
  "<VARIAVEL_DO_TOKEN_DE_TESTE>", "descricao": "..." } }` (ou `"valor": "Bearer <token de teste>"`, se o token
  for só do local). Nunca o da produção: a trava recusa a service_role, a chave secreta e a chave "live".

## 3. Perguntar o que o código não responde

Faça de 3 a 6 perguntas, **todas numa mensagem só**, cada uma com o padrão que vale se ninguém responder.
Sempre estas três:

1. **Nível de automação** (padrão 2):
   1. só relatório: inspeciona quando pedem e entrega o relatório com o conserto proposto; não toca no código;
   2. conserto na branch: aplica o conserto numa branch local e prova que fechou; a pessoa revisa e sobe;
   3. PR pronta: como o 2, e sobe a branch e abre a PR em rascunho; nunca mescla;
   4. rodada sozinha: roda pela agenda, sem ninguém pedir, e entrega como o 3; nunca mescla. Só trabalha
      quando algo mudou, e o que só a pessoa decide vai para a caixa de pendências. Com o 4, a agenda: onde roda
      (o que a máquina tem, nesta ordem: tarefa agendada do app Claude, `/loop` numa sessão aberta, agendador
      do sistema; nunca na nuvem) e de quanto em quanto tempo (padrão 60 min). Registrar a agenda segue o
      `AUTOMATICO.md`, seção A.
2. **Onde o conserto chega:** a branch de onde o conserto sai e para onde a PR aponta. Padrão: a
   `git.branch_padrao`; sem ela, a `git.branch_atual`; sem git, `main`. O prefixo da branch do conserto é
   `ronda/` e as migrations novas vão para `supabase/migrations`, salvo resposta diferente.
3. **Como saber o que está no ar, e se o Ronda sobe o laboratório do ar:** a branch que está publicada
   (`"fonte": "branch"`), a tag mais nova de um padrão (`"tag"`, com `"ref": "v*"`), um comando local que
   escreve o commit na primeira linha (`"comando"`, com `"comando"`; só lê o que está na máquina, ex.: `git
   describe --tags --abbrev=0`), um jeito que a pessoa descreve (`"manual"`, com `nota`), ou não se sabe
   (`"desconhecido"`). E se o projeto usa o **laboratório do ar** (um 2º Supabase local com o código do commit
   publicado e só os dados de teste, para provar o que está no ar sem tocar na produção; veja `LABORATORIO.md`):
   `"laboratorio": { "usar": true, "deslocamento": 1000 }`, com as portas do `config.toml` mais o deslocamento.
   Deduza, sem perguntar: o `.ronda/producao.json` (o `ronda producao`) já diz a branch de produção e como o Ronda
   sabe; proponha `"fonte": "branch"` com `"ref": "<remoto>/<branch>"` dele. Sem ele, com `git.tags.quantas` > 0 e as
   tags com cara de versão, `"tag"` com o padrão delas; senão, `"desconhecido"` (o laboratório usa então a branch de
   produção descoberta). O
   padrão do laboratório é **sim** quando o no_ar é branch, tag ou comando, e **não** quando é manual ou
   desconhecido (sem saber o commit, o laboratório pede o `--commit` toda vez). Se a pessoa já pediu o
   laboratório no pedido, a resposta é dela: `"laboratorio": "pessoa"` em `origem`.

E só se a descoberta deixou dúvida (cada uma também com o padrão):

4. a empresa ou os papéis, quando as candidatas empatam ou um papel não se explica pelo código (padrão: a
   proposta do passo 2);
5. os serviços de fora em que o `no_local` ficou `"não sei"` (padrão: `"não sei"`, e a inspeção não os chama
   em lote sem aprovação);
6. regras da casa: o que a inspeção nunca deve tocar ou sempre deve saber (padrão: nenhuma).

Se a pessoa não pode responder agora (rodada sem conversa, ou ela pediu para seguir com os padrões), **siga
com os padrões** e marque em `origem` cada pergunta: `"pessoa"` ou `"padrao"`. No fim, liste as perguntas com
o padrão usado, para ela poder mudar depois.

## 4. Escrever o cenário

O cenário são duas empresas de teste no banco local: a **A**, dona dos dados marcados, e a **B**, outra
cliente. Leia `descoberta.json` de novo para cada tabela que for preencher: colunas obrigatórias sem padrão,
`CHECK`s, únicos, chaves estrangeiras e gatilhos.

### O marcador `{{pista}}`

O mesmo cenário é montado até 9 vezes no mesmo banco, uma por pista (`ronda pista abrir`): a inspeção do projeto
inteiro roda várias áreas ao mesmo tempo, cada uma na sua pista. O motor troca `{{pista}}` pelo número da pista
(um dígito, de 1 a 9) no `cenario.json` e nos dois SQL antes de usá-los. Escreva o marcador em **tudo o que tem
de ser único no banco ou que prova alguma coisa**, sempre no mesmo lugar do valor:

| O quê | Como fica |
|---|---|
| ids marcados (uuid) | `aaaa000{{pista}}-0000-4000-a000-0000000000NN` (A) e `bbbb000{{pista}}-0000-4000-b000-0000000000NN` (B): o marcador é o 8º caractere |
| e-mails das contas | `<apelido>-p{{pista}}@ronda.test` (o apelido continua `<papel>-a`, sem a pista) |
| textos dos canários e a marca `canario_a` | `CANARIO-RONDA-P{{pista}}-A-<tabela>` e `CANARIO-RONDA-P{{pista}}-A` |
| chaves de texto e números únicos | `ronda-p{{pista}}-a-<tabela>`; número `91{{pista}}0NN` (A) e `92{{pista}}0NN` (B); slug, documento, telefone: com o marcador dentro |
| o `apagar.sql` e toda condição por e-mail | `like '%-p{{pista}}@ronda.test'` (nunca `'%@ronda.test'`, que alcança as outras pistas) |

Fica **sem** marcador só o que é igual em toda pista e não está no SQL de criar: `id_de_ninguem`,
`email_inexistente`, a senha. O `cenario conferir` diz se o cenário está pronto para pistas; o `pista abrir` recusa
o que não está e diz o porquê (a conta com o mesmo e-mail em toda pista, a marca do SQL com o mesmo valor).

### As contas

- Uma conta de **cada papel em cada empresa**: apelido `<papel>-a` e `<papel>-b` (minúsculo, sem acento, com
  hífen), e-mail `<apelido>-p{{pista}}@ronda.test` (só domínio `.test` loga), a mesma senha para todas (escreva uma
  nova, só do banco local, ex.: `ronda-local-` mais 6 dígitos).
- `vitima` é a conta do papel mais poderoso da A. `lado` é `"A"` ou `"B"`; `papel` é o valor do perfil.
- Cada conta fica ligada à empresa **do mesmo jeito que o app liga um usuário real daquele papel**: a linha
  do vínculo com o papel, a tabela de perfil, e os claims que as policies ou funções leem (`jwt` na
  descoberta: um campo `user_metadata.<x>` ou `app_metadata.<x>` vira a chave `<x>` em
  `raw_user_meta_data` ou `raw_app_meta_data` da conta, com o valor que o app gravaria para ela).
- As contas entram direto em `auth.users` e `auth.identities` (o cadastro pela API mandaria e-mail). O
  modelo, para conferir com as colunas de `banco.auth` na descoberta (coluna obrigatória sem padrão que não
  está aqui entra com `''` ou o valor do tipo; a que não existe sai), e com o schema do `pgcrypto` em
  `banco.extensoes`:

```sql
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, email_change_token_current,
  recovery_token, phone_change, phone_change_token, reauthentication_token
)
select
  '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.email,
  extensions.crypt('<senha>', extensions.gen_salt('bf')), now(),
  '{"provider": "email", "providers": ["email"]}'::jsonb || u.app_meta, u.user_meta, now(), now(),
  '', '', '', '', '', '', '', ''
from (values
  ('aaaa000{{pista}}-0000-4000-a000-000000000001'::uuid, '<papel1>-a-p{{pista}}@ronda.test', '{}'::jsonb, '{}'::jsonb)
  -- uma linha por conta, A e B
) as u (id, email, app_meta, user_meta);

insert into auth.identities (id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
select gen_random_uuid(), u.id::text, u.id,
  jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true), 'email', now(), now(), now()
from auth.users u
where u.email like '%-p{{pista}}@ronda.test';
```

- **Gatilho em `auth.users`** (em `banco.gatilhos`): ele cria linhas sozinho quando a conta nasce. Leia a
  função dele; o cenário não insere essas linhas de novo: atualiza (`update`) ou usa
  `insert ... on conflict (...) do update`.

### Os ids e as marcas

- Ids com prefixo reconhecível: empresa A `aaaa000{{pista}}-0000-4000-a000-0000000000NN`, empresa B
  `bbbb000{{pista}}-0000-4000-b000-0000000000NN`. Contas de 01 a 09; a empresa 10; depois 20, 30, 40... por tabela.
  Chave numérica: `91{{pista}}0NN` (A) e `92{{pista}}0NN` (B); chave de texto: `ronda-p{{pista}}-a-<tabela>` e
  `ronda-p{{pista}}-b-<tabela>`.
- Marcas obrigatórias (o catálogo e o juiz as usam): `empresa_a`, `empresa_b`, `usuario_a` (o id da vítima),
  `usuario_b` (o id da conta do mesmo papel na B), `id_de_ninguem` (`00000000-0000-4000-8000-000000000000`),
  `canario_a` (`CANARIO-RONDA-P{{pista}}-A`). E também: `email_a` e `email_b` (os e-mails dessas duas contas),
  `senha_a` (a senha), `email_inexistente` (`ninguem@ronda.test`), `usuario_<papel>_a` e `usuario_<papel>_b`
  de cada conta, e `<tabela>_a` e `<tabela>_b` de cada linha marcada (sublinhado no lugar do hífen).

### As linhas e os canários

- Em **cada tabela de cada área**, uma linha da A e uma da B, na ordem das chaves estrangeiras (a empresa
  primeiro, depois quem aponta para ela). View não recebe linha: ela leva canário com o filtro que acha a
  linha marcada nela, se mostra a coluna do canário, ou vai para `sem_canario`. Toda coluna obrigatória sem padrão recebe valor que passa nos
  `CHECK`s; as colunas que apontam para usuário recebem a conta certa da mesma empresa (o autor, o dono, o
  responsável).
- O **canário** da linha da A: uma coluna de texto livre (nome, título, descrição; não chave, não valor de
  lista fechada) recebe `CANARIO-RONDA-P{{pista}}-A-<tabela>`. Sem coluna de texto livre, o texto do canário é um id
  marcado que está na linha. A linha da B leva um texto comum (`linha da empresa B`).
- No `cenario.json`, um canário por tabela: `tabela`, `filtro` do PostgREST que acha a linha (`id=eq.{{<tabela>_a}}`;
  sem coluna `id`, pela chave da tabela), `texto` e `dono`: a conta da A que lê aquela linha **pelo desenho do
  app** (quase sempre a vítima; se só um papel lê aquele dado, a conta desse papel).
- Tabela que não leva canário (comum a todas as empresas, sem linha por empresa, ou que nenhuma conta lê pela
  API por desenho) vai para `sem_canario` no perfil, com o motivo. Ela continua na área.
- `sql.criar` e `sql.apagar` apontam para `cenario/criar.sql` e `cenario/apagar.sql`.

### O `apagar.sql`

O `cenario criar` roda o apagar antes do criar, na mesma transação: o apagar precisa funcionar com o cenário
inteiro, pela metade ou ausente. Apague só o que o criar cria **na pista**, pelos ids marcados (A e B, com o
marcador) e pelos e-mails `-p{{pista}}@ronda.test`, nunca por um padrão que alcance outra pista: primeiro as linhas que apontam para as outras (filhas antes das mães, as que apontam para
`auth.users` antes das contas), depois as empresas, por último `auth.users` (as identidades saem em cascata).

## 5. Criar e conferir até ficar verde

```sh
ronda cenario criar
ronda cenario conferir
```

Corrija **os arquivos do cenário** (nunca o projeto) e rode os dois de novo até o `conferir` sair verde:

| O que deu | O que olhar |
|---|---|
| `cenario criar` com erro de SQL | a mensagem diz a tabela e a coluna: ordem das chaves estrangeiras, coluna obrigatória, `CHECK`, único repetido, linha que um gatilho já criou |
| `NÃO ENTRA` | a conta em `auth.users` e `auth.identities`: e-mail confirmado, senha com `crypt(..., gen_salt('bf'))`, as colunas do modelo |
| `NÃO LÊ`, HTTP 401 ou 403 | o grant da tabela para `authenticated` (`grants`) e se o schema está na API |
| `NÃO LÊ`, HTTP 200 e 0 linha | a policy de `select` da tabela (e as funções que ela chama) decide; a linha ou a conta não cumpre a condição que um usuário real cumpre: a linha do vínculo, o papel, o claim do JWT, a coluna que aponta para o usuário, um estado da linha. Ajuste os dados do cenário. Se por desenho só outro papel lê, o `dono` do canário é a conta desse papel; se nenhuma conta da A lê pela API, a tabela vai para `sem_canario` |
| `NÃO LÊ`, linhas mas `sem a marca` | o `filtro` acha outra linha, ou o `texto` não está na linha |
| `Perfil com problema` | cada linha diz o campo; corrija o `perfil.json`, o `PERFIL.md` ou o cenário |
| `Pistas: ... se cruzariam` | o marcador `{{pista}}` falta num arquivo, num e-mail, num canário ou numa marca que o SQL usa (a tabela do começo da seção 4) |

Verde, **prove as pistas** uma vez: `ronda pista abrir --para "conferir as pistas"` monta a pista 2 ao lado da 1,
confere o cenário dela pela API e confere que o da 1 continua inteiro no banco; depois `ronda pista fechar 2`
apaga só o que é dela e confere que nada dela ficou e nada da 1 saiu. Se uma das duas disser que algo sumiu ou
ficou, o SQL alcança o que não é da pista: corrija e repita.

O que **não** vale para ficar verde: mudar policy, grant ou função do projeto; tirar tabela de área; dar à
conta um papel que um usuário real daquele papel não teria. Se depois de 5 rodadas ainda não ficou verde,
pare e mostre à pessoa o que falta e por quê.

## 6. Escrever o perfil

`.ronda/perfil.json` (o formato completo está no começo de `src/perfil-projeto.ts` do Ronda):

```json
{
  "versao": 1,
  "empresa": { "nome": "<como o projeto chama>", "tabela": "<tabela>", "chave": "id", "coluna": "<coluna nas outras tabelas>",
               "vinculo": { "tabela": "<tabela>", "usuario": "<coluna>", "empresa": "<coluna>", "papel": "<coluna>" } },
  "papeis": [ { "nome": "<valor no banco>", "tipo": "equipe", "descricao": "<o que faz>" } ],
  "areas": [ { "nome": "<area>", "descricao": "<o que é>", "tabelas": [], "funcoes": [], "edges": [], "buckets": [], "app": [], "papeis": ["<papel de equipe>"] } ],
  "sem_canario": [ { "tabela": "<tabela>", "motivo": "<por quê>" } ],
  "no_ar": { "fonte": "branch", "ref": "<branch>" },
  "laboratorio": { "usar": true, "deslocamento": 1000 },
  "automacao": 2,
  "pistas": 4,
  "agenda": { "via": "app | loop | sistema (só no nível 4; sem nível 4, omita)", "intervalo": 60 },
  "conserto": { "base": "<branch>", "prefixo": "ronda/", "migrations": "supabase/migrations" },
  "dados": { "schemas": ["public"], "buckets": [] },
  "servicos_de_fora": [ { "nome": "<serviço>", "edges": [], "hosts": [], "variaveis": [], "no_local": "<o que acontece no local>" } ],
  "origem": { "automacao": "padrao", "conserto": "padrao", "no_ar": "padrao", "laboratorio": "padrao" }
}
```

`.ronda/PERFIL.md`: um parágrafo sobre o que o sistema é e como a empresa e os papéis funcionam, e a seção
`## Regras da casa` com as respostas da pessoa (ou "nenhuma por enquanto").

Confira com `ronda cenario conferir` (ele confere o perfil também; `ronda perfil conferir` confere só o
perfil) até sair verde.

## 7. Mostrar para aprovar

Rode `ronda perfil ver` e mostre à pessoa, numa mensagem só:

- o perfil em texto (a saída do `perfil ver`);
- o placar do `cenario conferir` (contas que entram, canários lidos) e a prova das pistas;
- as perguntas com o padrão usado em cada uma, para ela mudar o que quiser;
- quantas rodadas o cenário levou até ficar verde.

Pergunte se aprova. Se ela pedir mudança, mude, confira de novo e mostre de novo. O cenário fica de pé no
banco local para a inspeção; quem quiser tirá-lo roda `ronda cenario apagar`.

## Projeto grande

Num projeto com centenas de tabelas, funções e Edges, o roteiro acima vale com três ajustes. A régua do que é
"grande": mais de 100 tabelas, ou a descoberta passando de 1 MB.

- **As áreas saem do app, por script.** O `descobrir` agrupa o app por módulo (`src/modules/<módulo>`): cada
  área junta os módulos de uma parte do sistema. Escreva um script (fora do projeto, no seu rascunho) que lê a
  descoberta e põe cada tabela na área cujos módulos e Edges mais a citam; a tabela que ninguém cita vai com a
  mãe pela chave estrangeira, ou pelo nome. As funções que a API chama entram na área de quem as chama, ou das
  tabelas que o corpo cita. O script gera o `areas` do perfil; confira a lista por amostra, não linha a linha.
- **O canário é por amostra.** A linha marcada vai na tabela da empresa, na do vínculo e nas 1 a 3 tabelas
  principais de cada área (as que a tela da área lista e edita). As outras tabelas vão para `sem_canario` com
  o motivo de verdade: `view` (o canário fica nas tabelas de onde ela lê), `comum a todas as empresas`, `da
  plataforma` (nenhuma conta de empresa lê pela API, por desenho) ou `amostra` (projeto grande: a inspeção cria
  a linha marcada da tabela quando a prova pedir). Nunca tire a tabela da área por isso.
- **O apagar é genérico.** Com dezenas de gatilhos que criam linhas sozinhos na empresa nova, não dá para
  listar a ordem das filhas à mão: o `apagar.sql` percorre em passadas toda tabela com a coluna da empresa,
  apagando as linhas das empresas de teste, e a que uma chave ou uma trava segura fica para a passada
  seguinte; no fim, as contas e as empresas. Se sobrar tabela presa depois das passadas, o apagar falha
  dizendo quais.
