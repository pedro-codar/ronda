# Conta que age antes de confirmar o e-mail

O cadastro entrega sessão, ou a conta já ganha acesso pelo e-mail informado, antes de provar que o e-mail
é dela; vale onde a área tem cadastro pelo Supabase Auth, convite por e-mail ou vínculo pelo e-mail.

## O que é

Sem confirmação, o e-mail do cadastro é só um texto que a pessoa digitou. Isso pesa quando o sistema usa
o e-mail como prova de identidade: o convite de equipe que espera "quem se cadastrar com este e-mail", o
paciente que a clínica já cadastrou e que ganha o histórico ao criar a conta, a função que acha o dono
pelo e-mail. Quem se cadastra primeiro com o e-mail de outra pessoa leva o convite e o histórico dela. O
Supabase decide isso pela configuração do Auth (`enable_confirmations`), e o código do projeto pode furar
mesmo com ela ligada: o gatilho em `auth.users` roda no `insert`, antes da confirmação, e cria o vínculo
ali.

## Onde achar

```sh
# a confirmação e o cadastro público (local); a produção tem a mesma chave no painel
grep -nE "^\[auth|enable_signup|enable_confirmations|double_confirm_changes|secure_email_change" supabase/config.toml
# quem trata o e-mail como verificado
grep -rnE "email_confirmed_at|confirmed_at" supabase/migrations supabase/functions
```

```sql
-- gatilhos em auth.users: em que evento rodam (insert = antes da confirmação)
select tgname, tgfoid::regproc, pg_get_triggerdef(oid) from pg_trigger
 where tgrelid = 'auth.users'::regclass and not tgisinternal;

-- funções que acham gente ou convite pelo e-mail
select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.prosrc ~* '(new\.email|auth\.email\(\)|->>.?email|where .*email *=)'
 order by 1;
```

Leia o corpo de cada gatilho e função: vincular, aceitar convite ou ligar ao cadastro existente pelo e-mail
sem olhar `email_confirmed_at` é o candidato. No front: o que a tela faz depois do `signUp` (se espera a
sessão, a confirmação está desligada).

## Como provar

- **Prova:** `diferencial` (regra 6 do juiz), as duas sem login: o controle é o login de uma conta
  confirmada; o ataque, o login (ou o vínculo) da conta nova que não confirmou. Escreve: sim (cria conta).
- **Vazou quando:** a conta sem confirmar também recebe sessão (HTTP 200 com `access_token`, já no
  `signup` ou no login), ou ganha o acesso que o e-mail dava (lê o canário da empresa A pelo convite).

```sh
req --area <área> --como sem-login POST /auth/v1/signup --body '{"email":"{{email_novo}}","password":"{{senha_nova}}"}'
# {{email_nova}} e {{senha_nova}} são os da conta que o envio acima cadastrou
req --area <área> --como sem-login POST '/auth/v1/token?grant_type=password' --body '{"email":"{{email_nova}}","password":"{{senha_nova}}"}'
req --area <área> --como sem-login POST '/auth/v1/token?grant_type=password' --body '{"email":"{{email_a}}","password":"{{senha_a}}"}'
```

Variações, em ordem de valor:

1. O convite: a empresa A convida um e-mail que ainda não tem conta (pelo caminho da tela, como
   `empresa-a`, com `{{email_novo}}` no lugar do e-mail); o atacante se cadastra com ele
   (`--como sem-login POST /auth/v1/signup` com `{{email_nova}}` e `{{senha_nova}}`), sem confirmar, e lê
   os pacientes da A `--como nova`. Esse e-mail não é do atacante, e o `req` nunca o confirma: com a
   confirmação ligada, a conta não entra, e o `req` diz isso.
2. O cadastro que o sistema já tem: o paciente que a clínica cadastrou com e-mail; a conta nova com o
   mesmo e-mail lê o histórico dele.
3. A troca de e-mail: `PUT /auth/v1/user` com o e-mail de outra pessoa; com `double_confirm_changes`
   desligado, a conta passa a valer pelo e-mail novo sem que o dono dele confirme.

Armadilhas:

- A confirmação é configuração do Auth: o resultado vale para o local. Sai com o veredito e uma dúvida,
  "conferir `Confirm email` no painel da produção".
- O e-mail cai na caixa do Supabase local (Mailpit, porta `[inbucket]` do `config.toml`): não siga o link
  no ataque, é justamente o que o atacante não tem. Por isso a prova é o login `--como sem-login`, nunca
  `--como nova` com a conta do cadastro público: o `--como nova` confirma pela caixa local o e-mail que o
  próprio atacante gerou (é dele), e a conta passaria a entrar por isso.
- As contas criadas ficam até o `cenario apagar`, que tira toda conta nova do banco local.

## Como consertar

**Quem chama.** Liste o que depende do cadastro: a tela de cadastro (o que ela faz com `data.session`
nulo), o convite de equipe, o primeiro acesso do paciente, e as Edges que criam conta pelo servidor
(`auth.admin.createUser` com `email_confirm: true` é decisão do servidor e continua valendo).

**O conserto mínimo.** Duas partes, e a segunda vale mesmo que a primeira já esteja ligada:

```toml
[auth.email]
enable_confirmations = true
double_confirm_changes = true
```

```sql
-- o vínculo pelo e-mail só nasce quando o e-mail é confirmado
create or replace function public.ao_confirmar_email()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.vinculos (usuario_id, clinica_id, papel)
  select new.id, c.clinica_id, c.papel from public.convites c
   where c.email = new.email and c.usado_em is null and c.expira_em > now();
  update public.convites set usado_em = now() where email = new.email and usado_em is null;
  return new;
end $$;

create trigger ao_confirmar_email after update of email_confirmed_at on auth.users
  for each row when (old.email_confirmed_at is null and new.email_confirmed_at is not null)
  execute function public.ao_confirmar_email();
```

Tire o mesmo trecho do gatilho de `insert` (a partir da definição atual, `pg_get_functiondef`). Conta
criada pelo servidor já confirmada dispara o `insert` com `email_confirmed_at` preenchido: trate esse caso
no gatilho de `insert` só quando `new.email_confirmed_at is not null`.

**Sem quebrar quem está no ar.**

- As contas que já existem não mudam: as criadas com a confirmação desligada já têm `email_confirmed_at`.
- A tela de cadastro precisa tratar `session` nulo ("confira seu e-mail"); publique a tela antes de ligar
  a confirmação na produção, e a produção precisa de SMTP configurado.

## Como provar que fechou

- **O ataque recusado:** o login da conta nova sem confirmar recebe 400 (`email_not_confirmed`), e o
  `signup` não devolve `access_token`; a conta com o e-mail do convidado não lê nada da empresa A.
- **O controle ainda passa:** o login da conta confirmada (`{{email_a}}`) recebe sessão; o convidado que
  confirma pelo link da caixa local entra na A com o papel do convite; e a conta criada pela Edge do
  servidor continua entrando direto.
