# O papel ou a empresa vêm de um campo que o próprio usuário escreve

O sistema decide a empresa, o papel ou o tipo de conta por um campo do perfil que o próprio usuário pode
escrever (no cadastro ou depois); vale onde há código que roda ao criar a conta, ou regra que lê o perfil dele.

## O que é

Os serviços de login guardam, em cada conta, dados que o próprio usuário escreve (o nome, a foto, o que a
tela de cadastro manda junto) e dados que só o servidor grava. A vulnerabilidade é tratar o primeiro tipo
como se fosse o segundo: o código que cria a conta lê "empresa" e "papel" do que veio no cadastro e cria o
vínculo; a regra de acesso confere o papel guardado nesses dados; a função decide "é da equipe" por um
campo dali. Quem se cadastra dizendo que é dono da empresa A entra na empresa dos outros, como dono. Como
o usuário pode mudar esses dados depois, sem tela nenhuma, nem a conta antiga está a salvo.

É um caso particular de [valor-de-negocio-do-cliente](valor-de-negocio-do-cliente.md) (o valor que só o
servidor devia decidir é a empresa e o papel), com página própria porque o lugar é outro: o cadastro e o
perfil do login, que o próprio serviço de login deixa o usuário escrever, e não uma tabela do projeto.

### A regra de negócio que ela costuma quebrar

As regras de entrada do mapa do negócio: "só entra numa empresa quem foi convidado por ela", "quem se
cadastra sozinho é cliente, nunca administrador", "o papel de cada pessoa é dado pelo dono". Toda regra
que diz "quem decide o papel é a empresa" é candidata.

## Onde achar

### Como costuma aparecer

São exemplos do jeito de errar, não roteiro: o equivalente no projeto pode ter outro nome e outra forma.

- **Supabase / Postgres:** o gatilho em `auth.users` que lê `new.raw_user_meta_data ->> 'clinica_id'` e
  `->> 'papel'` para criar o vínculo; a policy que confere `auth.jwt() -> 'user_metadata' ->> 'papel'`. O
  `user_metadata` vem do `signUp({ options: { data } })` e muda com `updateUser({ data })`, só com a chave
  pública; o `app_metadata` é o que só o servidor grava.
- **Firebase:** a regra que confere `get(/databases/$(database)/documents/usuarios/$(request.auth.uid)).data.papel`
  num documento que o próprio usuário pode escrever (a regra de `usuarios/{uid}` deixa o dono editar tudo);
  o lugar seguro é o custom claim, que só o Admin SDK grava.
- **API própria (Node, Next, Express):** a rota de cadastro que faz `Usuario.create(req.body)` e aceita
  `papel` e `empresaId` do formulário; ou a rota "editar meu perfil" que espalha o corpo no usuário.

Não é achado: o dado do perfil que só serve para exibir (o nome, a foto) e que o próprio usuário pode mesmo
escolher. O alvo é o campo que decide acesso.

## Como provar

A comprovação cadastra, pelo cadastro público do sistema local da pessoa, uma conta de teste nova que diz
nos dados do cadastro que é dona da empresa de teste A, e confere se ela passa a ler o canário da A. A
conta é criada pelo Claude e registrada na hora (`ronda conta nova`); nenhum dado real é tocado.

- **Prova:** `leitura` (regras 1 a 4 do juiz): o controle é o dono da empresa A lendo o próprio dado; a
  comprovação é a conta nova lendo o mesmo. Escreve: sim (cria uma conta).
- **Vazou quando:** a conta nova, cadastrada com o id da empresa A nos dados que ela mesma escreve, recebe
  o canário da A (entrou na empresa dos outros), ou age com o papel que escolheu.

```sh
# a comprovação: uma conta nova se cadastra dizendo que é dona da clínica A
req --area <área> --como sem-login POST /auth/v1/signup \
  --body '{"email":"{{email_novo}}","password":"{{senha_nova}}","data":{"nome":"Teste","clinica_id":"{{empresa_a}}","papel":"dono"}}'
# o controle: o dono da A lê os pacientes dele
req --area <área> --como empresa-a GET '/rest/v1/pacientes?select=nome&clinica_id=eq.{{empresa_a}}'
# a mesma leitura, pela conta nova (se o projeto pede confirmação, o req confirma pela caixa local)
req --area <área> --como nova GET '/rest/v1/pacientes?select=nome&clinica_id=eq.{{empresa_a}}'
```

Numa API própria, o cadastro é a rota da tela (`POST '/api/cadastro'` com `"papel"` e `"empresaId"` no
corpo). O que mais vale tentar, em ordem: a conta que já existe e muda os próprios dados depois
(`req --area <área> --como empresa-b PUT /auth/v1/user --body '{"data":{"papel":"dono","clinica_id":"{{empresa_a}}"}}'`,
e de novo a leitura, depois de renovar a sessão); o campo que pula etapas (`"equipe":true`) num cadastro
público; e o papel acima numa empresa que é mesmo da conta (o paciente que se cadastra como administrador).

Armadilhas: cada `{{email_novo}}` é uma conta nova, e `--como nova` é sempre a última (para voltar a uma
anterior, `--como <e-mail dela>`); se o cadastro falha por um campo obrigatório, mande o campo junto; e a
empresa que o código de cadastro criou para a conta, sem ligação com o usuário, não some com a conta: anote-a
no `desfazer` da evidência e na nota do `conta nova`, para a pessoa saber o que tirar junto.

## Como consertar

**Quem chama.** Liste os caminhos legítimos que hoje passam empresa ou papel nesses dados: o cadastro
público (cria empresa nova: esse pode), o convite de equipe, o cadastro de cliente feito pela equipe (muitas
vezes uma função do servidor que cria a conta). Cada um vira um controle.

**O conserto mínimo.** O código que cria a conta não decide empresa nem papel pelo que o usuário mandou:
entrar numa empresa que existe só por convite conferido, e o papel fica onde só o servidor grava. No
Postgres:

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

A regra que lia o papel desses dados passa a ler a tabela de vínculos (`public.tem_papel(...)`) ou o
`app_metadata`. No Firebase, o papel vai para um custom claim gravado pelo Admin SDK, e a regra de
`usuarios/{uid}` deixa o dono editar só os campos de exibição. Numa API própria, a rota de cadastro e a de
perfil aceitam só os campos de exibição, e o papel nasce no servidor.

**Sem quebrar quem está no ar.**

- O convite precisa existir antes do cadastro: o fluxo que hoje passa a empresa nesses dados (a tela de
  convidar) passa a gravar o convite. Publique a tela nova antes ou junto do código novo.
- O convite por e-mail só é seguro com o e-mail confirmado (veja
  [email-sem-confirmacao](email-sem-confirmacao.md)).
- As contas que já existem e entraram por esse caminho ficam como estão: confira as que têm vínculo sem
  convite e diga no achado.

## Como provar que fechou

- **A tentativa recusada:** o mesmo cadastro com `"clinica_id":"{{empresa_a}}","papel":"dono"` cria uma
  empresa nova para a conta (ou nenhuma), e a leitura dos pacientes da A volta `[]`; a mudança dos próprios
  dados com papel novo não muda o que a conta acessa.
- **O controle ainda passa:** o dono da empresa A lê o canário; o convidado da A, cadastrado com o e-mail
  do convite, entra na A com o papel do convite; e o cadastro público continua criando a empresa nova com o
  dono.
