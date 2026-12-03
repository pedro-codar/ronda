# Empresa ou papel decididos pelo `user_metadata`

O banco decide a empresa, o papel ou o tipo de conta pelo `user_metadata`, que o próprio usuário escreve
como quiser; vale onde há gatilho em `auth.users`, ou policy ou função que lê os metadados do usuário.

## O que é

O Supabase Auth guarda dois blocos de metadados em cada conta. O `user_metadata` (`raw_user_meta_data` no
banco) é do usuário: ele manda o que quiser no `signUp({ options: { data } })` e muda depois com
`updateUser({ data })`, com a chave pública, sem tela nenhuma. O `app_metadata` (`raw_app_meta_data`) só o
servidor grava. O furo é tratar o primeiro como se fosse o segundo: o gatilho que cria a conta lê
`clinica_id` e `papel` dos metadados e cria o vínculo; a policy confere `auth.jwt() -> 'user_metadata' ->>
'papel'`; a função decide "é da equipe" por um booleano dali. Quem se cadastra com `"clinica_id":"<da
A>","papel":"dono"` entra na empresa dos outros, como dono.

## Onde achar

```sql
-- funções, policies e gatilhos que leem os metadados que o usuário controla
select 'funcao' as tipo, p.proname as nome from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.prosrc ~* 'raw_user_meta_data|user_metadata'
union all
select 'policy', schemaname || '.' || tablename || ': ' || policyname from pg_policies
 where coalesce(qual, '') || coalesce(with_check, '') ~* 'user_metadata|raw_user_meta_data'
union all
select 'gatilho em auth.users', tgname || ' → ' || tgfoid::regproc::text from pg_trigger
 where tgrelid = 'auth.users'::regclass and not tgisinternal;
```

Depois leia o corpo de cada gatilho (`select pg_get_functiondef('public.<funcao do gatilho>'::regproc);`)
e anote cada `raw_user_meta_data ->> '<campo>'` e o ramo que ele abre: cria empresa nova, entra numa que
existe, dá papel, marca como paciente ou equipe, pula uma etapa. No front e nas Edges:
`grep -rnE "user_metadata|options: *\{ *data|updateUser\(" src supabase/functions`.

Não é achado: o metadado que só serve para exibir (o nome, a foto) e que o próprio usuário pode mesmo
escolher. O alvo é o campo que decide acesso.

## Como provar

- **Prova:** `leitura` (regras 1 a 4 do juiz): o controle é o dono da empresa A lendo o próprio dado; o
  ataque é a conta nova lendo o mesmo. Escreve: sim (cria uma conta).
- **Vazou quando:** a conta nova, cadastrada com o id da empresa A nos metadados, recebe o canário da A
  (ela entrou na empresa dos outros), ou age com o papel que escolheu.

Uma tentativa por ramo do gatilho que dá empresa ou papel:

```sh
req --area <área> --como sem-login POST /auth/v1/signup \
  --body '{"email":"{{email_novo}}","password":"{{senha_nova}}","data":{"nome":"Teste","clinica_id":"{{empresa_a}}","papel":"dono"}}'
# --como nova é a conta que o envio acima cadastrou (se o projeto pede confirmação, o req confirma pela caixa local)
req --area <área> --como empresa-a GET '/rest/v1/pacientes?select=nome&clinica_id=eq.{{empresa_a}}'
req --area <área> --como nova GET '/rest/v1/pacientes?select=nome&clinica_id=eq.{{empresa_a}}'
```

Variações, em ordem de valor:

1. Conta já existente que muda os próprios metadados depois:
   `req --area <área> --como empresa-b PUT /auth/v1/user --body '{"data":{"papel":"dono","clinica_id":"{{empresa_a}}"}}'`,
   e de novo a leitura (a policy que lê o JWT só vê o metadado novo depois de renovar a sessão).
2. O booleano que pula etapas (`"equipe":true`, `"convidado":true`) num cadastro público.
3. O papel numa empresa que é mesmo do atacante: o paciente que se cadastra como administrador.

Armadilhas:

- O e-mail de confirmação cai na caixa do Supabase local (Mailpit, porta `[inbucket]` do `config.toml`);
  o `--como nova` segue o link sozinho e grava a confirmação numa evidência própria (cite-a na nota).
- Um ramo por cadastro: cada `{{email_novo}}` é uma conta nova, e `--como nova` é sempre a última. Para
  voltar a uma anterior, `--como <e-mail dela>` (o `req` imprimiu).
- Se o cadastro falhar por um campo obrigatório do gatilho (documento, nome), mande o campo no `data`.
- A conta criada fica até o `cenario apagar`, que a tira do banco local junto com as linhas que apontam
  para ela sem cascata. A empresa que o gatilho criou para ela sem chave estrangeira para o usuário fica:
  apague pelo SQL do cenário, se o projeto tem esse ramo.

## Como consertar

**Quem chama.** Liste os caminhos legítimos que hoje passam empresa ou papel nos metadados: o cadastro
público (cria empresa nova: esse pode), o convite de equipe, o cadastro de paciente feito pela recepção
(muitas vezes uma Edge com `auth.admin.createUser` ou `inviteUserByEmail`). Cada um vira um controle.

**O conserto mínimo.** O gatilho não decide empresa nem papel pelo que o usuário mandou. Entrar numa
empresa que existe só por convite conferido; o que o servidor decide vai no `app_metadata`.

```sql
create or replace function public.ao_criar_conta()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_convite public.convites;
  v_clinica uuid;
begin
  select * into v_convite from public.convites c
   where c.email = new.email and c.usado_em is null and c.expira_em > now()
   order by c.criado_em desc limit 1;

  if found then                                   -- entra na empresa do convite, com o papel do convite
    insert into public.vinculos (usuario_id, clinica_id, papel)
    values (new.id, v_convite.clinica_id, v_convite.papel);
    update public.convites set usado_em = now() where id = v_convite.id;
  else                                            -- cadastro público: empresa nova, dono dela
    insert into public.clinicas (nome) values (coalesce(new.raw_user_meta_data ->> 'nome', ''))  -- o nome só exibe
    returning id into v_clinica;
    insert into public.vinculos (usuario_id, clinica_id, papel) values (new.id, v_clinica, 'dono');
  end if;
  return new;
end $$;
```

Policy ou função que lia o papel do JWT passa a ler a tabela (`public.tem_papel(...)`) ou o `app_metadata`
(`auth.jwt() -> 'app_metadata' ->> 'papel'`), que só o servidor grava (`auth.admin.updateUserById(id, {
app_metadata: { papel } })`).

**Sem quebrar quem está no ar.**

- O convite precisa existir antes do cadastro: o fluxo que hoje passa `clinica_id` nos metadados (a tela
  de convidar) passa a gravar a linha em `convites`. Publique a tela nova antes ou junto do gatilho novo.
- O convite por e-mail só é seguro com o e-mail confirmado (veja
  [email-sem-confirmacao](email-sem-confirmacao.md)): sem confirmação, quem se cadastra com o e-mail de
  um convidado leva o convite dele.
- As contas que já existem e entraram pelos metadados ficam como estão: confira as que têm vínculo sem
  convite e diga no achado.

## Como provar que fechou

- **O ataque recusado:** o mesmo cadastro com `"clinica_id":"{{empresa_a}}","papel":"dono"` cria uma
  empresa nova para a conta (ou nenhuma), e a leitura dos pacientes da A volta `[]`; o `PUT /auth/v1/user`
  com papel novo não muda o que a conta acessa.
- **O controle ainda passa:** o dono da empresa A lê o canário; o convidado da A, cadastrado com o e-mail
  do convite, entra na A com o papel do convite; e o cadastro público continua criando a empresa nova com
  o dono.
