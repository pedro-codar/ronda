# A regra de acesso não separa um cliente do outro

O sistema guarda os dados de vários clientes no mesmo lugar e a regra de acesso não separa um do outro: não
existe, deixa passar qualquer logado, ou confere a linha e esquece o pai; vale em todo dado que a área lê ou grava.

## O que é

Quando várias empresas (as clínicas, as escolas, as lojas de um SaaS) dividem o mesmo banco, o que impede
a empresa B de ler a A é uma regra de acesso que diz "esta linha é de quem?" e compara com quem está
pedindo. Se essa regra não existe, ou se ela só pergunta "está logado?", a conta de qualquer cliente lê e
grava os dados de todos pelo mesmo caminho que a tela usa. A tela parece certa porque ela sempre filtra pela
empresa de quem entrou; quem chama a API direto não precisa filtrar.

As formas mais comuns do mesmo erro: a regra que falta numa tabela nova; a regra que devolve verdadeiro
para qualquer conta logada; duas regras na mesma coleção, uma certa e outra frouxa, em que basta a frouxa;
a visão (view, consulta pronta, endpoint de relatório) que lê com os direitos do dono e passa por cima da
regra de baixo; e o registro filho (o prontuário de uma consulta, o item de um pedido) que confere a
própria linha, mas não a quem pertence o pai que ele aponta.

### A regra de negócio que ela costuma quebrar

A primeira de quase todo mapa do negócio: "cada empresa só vê e só mexe no que é dela". Também as variantes
mais finas, como "o paciente de uma clínica nunca aparece para outra" ou "a nota do aluno só é vista pela
escola dele". Se o mapa diz que algum dado é público de propósito (a lista de planos, as cidades
atendidas), aquele dado não entra aqui.

## Onde achar

### Como costuma aparecer

São exemplos do jeito de errar, não roteiro: o equivalente no projeto pode ter outro nome e outra forma.

- **Supabase / Postgres:** a tabela do schema exposto sem `enable row level security` (os grants padrão já
  dão leitura e escrita pela API a `anon` e `authenticated`); a policy `using (true)` ou
  `auth.role() = 'authenticated'`; uma policy correta ao lado de uma frouxa (as permissivas se somam com
  OR); a view sem `security_invoker`, que roda como o dono e ignora o RLS das tabelas de baixo.
- **Firebase:** a regra do Firestore ou do Storage que só confere o login, e esquece a empresa do
  documento:

  ```
  match /pacientes/{id} { allow read, write: if request.auth != null; }
  ```

  ou a regra herdada de um `match /{document=**}` largo que valia "só no começo do projeto".
- **API própria (Node, Next, Express):** a rota que busca pelo id da URL e devolve, sem juntar a empresa de
  quem chama na consulta (`findById(req.params.id)`); ou o ORM com um "escopo do cliente" que existe na
  maioria das rotas e falta numa (a de exportar, a de relatório, a nova).

Não é achado: o dado público de propósito, que não é de empresa nenhuma. Confira se ele não tem coluna de
empresa nem de usuário, e se o mapa do negócio o chama de público. A regra que só confere a empresa separa
um cliente do outro, mas não a equipe do cliente final da mesma empresa: o registro de valor (saldo,
crédito, parcelas) só com ela, ao lado de um cadastro principal com regra por papel, é
[usuario-externo-como-equipe](usuario-externo-como-equipe.md).

## Como provar

A comprovação mostra, com as duas empresas de teste que o Ronda criou no sistema local da pessoa, que a
conta da empresa B consegue ler (ou alterar) o dado marcado da empresa A pelo mesmo pedido que a A faz. A
leitura não muda nada; a escrita mexe só no dado de teste da A e é desfeita no fim.

- **Prova:** `leitura` (regras 1 a 4 do juiz); `escrita` para a escrita cruzada (regra 9). Escreve: só a
  escrita cruzada.
- **Vazou quando:** o canário ou um id marcado da empresa A, que não foi mandado no pedido, aparece para
  a empresa B (ou sem login), e a empresa A recebe pela mesma requisição; ou a escrita da B muda o dado da
  A, lido depois pela A.

```sh
# o controle: a empresa A lê o próprio paciente
req --area <área> --como empresa-a GET '/rest/v1/pacientes?select=*&id=eq.{{paciente_a}}'
# a comprovação: a empresa B e quem não tem login pedem o mesmo
req --area <área> --como empresa-b GET '/rest/v1/pacientes?select=*&id=eq.{{paciente_a}}'
req --area <área> --como sem-login GET '/rest/v1/pacientes?select=*&id=eq.{{paciente_a}}'
```

O caminho é o que a tela usa no projeto: numa API própria, algo como `GET '/api/pacientes/{{paciente_a}}'`.
O que mais vale tentar, em ordem: a lista sem filtro nenhum (o canário aparece sem adivinhar id); a lista
que junta a coleção protegida a partir de uma aberta (o embed, o `include` do ORM); a escrita cruzada (a B
altera o paciente da A, a A lê, e o `req` desfaz com o valor de "antes"); e o registro filho gravado pela B
apontando para o pai da A.

Armadilhas: sem canário na tabela, o resultado é `inconclusivo` (a A não tem o que ler ali); lista vazia
com 200 é a regra filtrando, não erro; e a view que recusa até a A não passa na regra 1, então a prova é o
diferencial entre a empresa A e um id de ninguém.

## Como consertar

**Quem chama.** Antes de mexer, liste quem lê e grava aquele dado: as telas, as rotas e funções do
servidor, os relatórios e as views. No Supabase, separe as Edge Functions que usam o token de quem chama
(passam a ser filtradas) das que usam a chave de serviço (não mudam). Cada caminho vira um controle do
reteste.

**O conserto mínimo.** Uma regra de acesso que compara a empresa da linha com as empresas de quem chama,
lidas da sessão e nunca do pedido. No Postgres, numa migration nova:

```sql
alter table public.pacientes enable row level security;

create policy pacientes_da_minha_clinica on public.pacientes
  for all to authenticated
  using (clinica_id in (select public.minhas_clinicas()))
  with check (clinica_id in (select public.minhas_clinicas()));

revoke all on table public.pacientes from anon;

-- o registro filho confere o pai
create policy prontuarios_da_minha_clinica on public.prontuarios
  for all to authenticated
  using (exists (select 1 from public.consultas c
                  where c.id = prontuarios.consulta_id and c.clinica_id in (select public.minhas_clinicas())))
  with check (exists (select 1 from public.consultas c
                       where c.id = prontuarios.consulta_id and c.clinica_id in (select public.minhas_clinicas())));
```

A policy frouxa ao lado sai na mesma migration (`drop policy if exists ...`), e a view passa a respeitar
quem chama com `alter view ... set (security_invoker = true)`. No Firebase, a regra compara a empresa do
documento com a do usuário (`resource.data.clinicaId in get(/databases/$(database)/documents/usuarios/$(request.auth.uid)).data.clinicas`,
e o mesmo com `request.resource` na escrita). Numa API própria, a empresa de quem chama entra no `where` de
toda consulta (`{ id, clinicaId: req.usuario.clinicaId }`), de preferência num escopo único que nenhuma
rota pula.

**Sem quebrar quem está no ar.**

- Ligar a regra sem dar o acesso de quem tem direito recusa todo mundo, até o dono: a regra e a permissão
  entram juntas, na mesma migration ou no mesmo deploy.
- A regra depende de cada usuário legítimo ter o vínculo com a empresa. Antes de publicar, conte quem usa o
  sistema e não tem vínculo: essas contas perdem o acesso no dia.
- O que roda com a chave de serviço ou como administrador não muda; o que roda como quem chama passa a ver
  só a empresa dele. Confira que era isso que cada caminho do "Quem chama" queria.
- Índice na coluna da empresa: a regra roda em toda linha, e sem índice a tela fica lenta.

## Como provar que fechou

- **A tentativa recusada:** a mesma requisição da empresa B (e a sem login) devolve 200 com `[]` (ou 403, ou
  404 numa API própria), sem o canário; a escrita cruzada não muda nada (a A lê o paciente igual ao "antes").
- **O controle ainda passa:** a empresa A, pela mesma requisição, recebe o canário; o papel restrito da A
  que tem direito ao dado também (`req --area <área> --como recepcao-a GET
  '/rest/v1/pacientes?select=*&id=eq.{{paciente_a}}'`); e cada caminho do "Quem chama" continua devolvendo
  o dado da empresa de quem chama.
