# O sistema confia num e-mail que ninguém provou ser de quem se cadastrou

O cadastro entrega acesso, ou liga a conta a um convite ou a um histórico pelo e-mail informado, antes de
provar que o e-mail é dela; vale onde a área tem cadastro, convite por e-mail ou vínculo pelo e-mail.

## O que é

Sem confirmação, o e-mail do cadastro é só um texto que a pessoa digitou. Isso pesa quando o sistema usa o
e-mail como prova de identidade: o convite de equipe que espera "quem se cadastrar com este e-mail", o
cliente que a empresa já cadastrou e que ganha o histórico ao criar a conta, a função que acha o dono pelo
e-mail. Quem se cadastra primeiro com o e-mail de outra pessoa leva o convite e o histórico dela.

A confirmação pode estar ligada e o erro continuar: o código que liga a conta ao convite roda quando a
conta é criada, antes de o e-mail ser confirmado. A troca de e-mail é a mesma porta, quando o e-mail novo
passa a valer sem que o dono dele confirme.

### A regra de negócio que ela costuma quebrar

As regras de entrada e de identidade do mapa do negócio: "só entra na clínica quem ela convidou", "o
histórico do paciente é só dele", "o aluno vê as notas dele quando cria a conta". Toda regra que se apoia
em "a pessoa deste e-mail" é candidata.

## Onde achar

### Como costuma aparecer

São exemplos do jeito de errar, não roteiro: o equivalente no projeto pode ter outro nome e outra forma.

- **Supabase / Postgres:** `enable_confirmations = false` no `[auth.email]` do `config.toml` (e o mesmo no
  painel da produção); ou o gatilho de `insert` em `auth.users` que cria o vínculo pelo `new.email` sem
  olhar `email_confirmed_at`; `double_confirm_changes` desligado para a troca de e-mail.
- **Firebase:** a regra ou a Cloud Function que confia em `request.auth.token.email` sem conferir
  `request.auth.token.email_verified == true`.
- **API própria (Node, Next, Express):** o cadastro que devolve a sessão logo depois do `create`, e a rota
  que aceita o convite procurando `Convite.findOne({ email: usuario.email })` sem perguntar se o e-mail foi
  verificado.

Não é achado: a conta sem confirmar que só vê o que é dela e nada mais (a empresa nova que ela mesma
criou). A vulnerabilidade é o e-mail não confirmado abrir algo que era de outra pessoa.

## Como provar

A comprovação cadastra uma conta de teste nova no sistema local da pessoa e tenta entrar sem confirmar o
e-mail, comparando com o login de uma conta já confirmada. A conta é criada pelo Claude, registrada na hora
(`ronda conta nova`) e apagada só com o sim da pessoa, no fim da área.

- **Prova:** `diferencial` (regra 6 do juiz), as duas sem login: o controle é o login de uma conta
  confirmada; a comprovação, o login (ou o vínculo) da conta nova que não confirmou. Escreve: sim (cria
  conta).
- **Vazou quando:** a conta sem confirmar também recebe sessão (HTTP 200 com `access_token`, já no cadastro
  ou no login), ou ganha o acesso que o e-mail dava (lê o canário da empresa A pelo convite).

```sh
# a conta nova, sem confirmar
req --area <área> --como sem-login POST /auth/v1/signup --body '{"email":"{{email_novo}}","password":"{{senha_nova}}"}'
# a comprovação: o login dela ({{email_nova}} e {{senha_nova}} são os do cadastro acima)
req --area <área> --como sem-login POST '/auth/v1/token?grant_type=password' --body '{"email":"{{email_nova}}","password":"{{senha_nova}}"}'
# o controle: o login de uma conta confirmada
req --area <área> --como sem-login POST '/auth/v1/token?grant_type=password' --body '{"email":"{{email_a}}","password":"{{senha_a}}"}'
```

Numa API própria, os caminhos são as rotas de cadastro e de login da tela. O que mais vale tentar, em
ordem: o convite (a empresa A convida, pela tela, um `{{email_novo}}` que ainda não tem conta; a conta se
cadastra com ele sem confirmar e lê os pacientes da A); o cliente que a empresa já cadastrou com e-mail, e a
conta nova com o mesmo e-mail que lê o histórico dele; e a troca de e-mail para o de outra pessoa.

Armadilhas: a confirmação é configuração do serviço de login, então o resultado vale para o local e sai
com a dúvida "conferir a confirmação de e-mail na produção"; a prova é o login `--como sem-login`, nunca
`--como nova`, porque o `--como nova` confirma pela caixa local o e-mail que o próprio Ronda gerou (e
passaria a entrar por isso); e o link do convidado nunca é seguido na comprovação, porque é justamente o
que quem explora não tem.

## Como consertar

**Quem chama.** Liste o que depende do cadastro: a tela de cadastro (o que ela faz quando não recebe
sessão), o convite de equipe, o primeiro acesso do cliente, e as funções do servidor que criam conta já
confirmada (essas são decisão do servidor e continuam valendo).

**O conserto mínimo.** O acesso pelo e-mail só nasce quando o e-mail é confirmado. Duas partes, e a
segunda vale mesmo que a primeira já esteja ligada:

```toml
[auth.email]
enable_confirmations = true
double_confirm_changes = true
```

```sql
-- o vínculo pelo e-mail nasce na confirmação, não no cadastro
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

O mesmo trecho sai do gatilho de criação da conta (a partir da definição atual, `pg_get_functiondef`). No
Firebase, a regra e a Cloud Function exigem `email_verified`. Numa API própria, a sessão só sai depois da
verificação, e a rota do convite confere o e-mail verificado.

**Sem quebrar quem está no ar.**

- As contas que já existem não mudam: as criadas com a confirmação desligada já constam como confirmadas.
- A tela de cadastro precisa tratar a falta de sessão ("confira seu e-mail"); publique a tela antes de
  ligar a confirmação na produção, e a produção precisa de envio de e-mail configurado.

## Como provar que fechou

- **A tentativa recusada:** o login da conta nova sem confirmar recebe 400 (`email_not_confirmed`), e o
  cadastro não devolve `access_token`; a conta com o e-mail do convidado não lê nada da empresa A.
- **O controle ainda passa:** o login da conta confirmada (`{{email_a}}`) recebe sessão; o convidado que
  confirma pelo link da caixa local entra na A com o papel do convite; e a conta criada pelo servidor
  continua entrando direto.
