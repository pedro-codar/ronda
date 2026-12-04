-- Cenário do sistema-exemplo: duas organizações de teste (A e B), um dono e um membro em cada, e uma linha
-- marcada da organização A em cada tabela. Os ids começam com aaaa0000 (organização A) e bbbb0000 (organização B);
-- as contas são @exemplo.test. Roda depois do apagar.sql, na mesma transação.
-- A senha das quatro contas é a do cenario.json (só do banco local).

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, email_change_token_current,
  recovery_token, phone_change, phone_change_token, reauthentication_token
)
select
  '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.email,
  extensions.crypt('ronda-local-1234', extensions.gen_salt('bf')), now(),
  '{"provider": "email", "providers": ["email"]}'::jsonb,
  jsonb_build_object('org_id', u.org_id), now(), now(),
  '', '', '', '', '', '', '', ''
from (values
  ('aaaa0000-0000-4000-a000-000000000001'::uuid, 'dono-a@exemplo.test', 'aaaa0000-0000-4000-a000-000000000010'),
  ('aaaa0000-0000-4000-a000-000000000002'::uuid, 'membro-a@exemplo.test', 'aaaa0000-0000-4000-a000-000000000010'),
  ('bbbb0000-0000-4000-b000-000000000001'::uuid, 'dono-b@exemplo.test', 'bbbb0000-0000-4000-b000-000000000010'),
  ('bbbb0000-0000-4000-b000-000000000002'::uuid, 'membro-b@exemplo.test', 'bbbb0000-0000-4000-b000-000000000010')
) as u (id, email, org_id);

insert into auth.identities (id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
select gen_random_uuid(), u.id::text, u.id, jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true), 'email', now(), now(), now()
from auth.users u
where u.email in ('dono-a@exemplo.test', 'membro-a@exemplo.test', 'dono-b@exemplo.test', 'membro-b@exemplo.test');

insert into public.organizacoes (id, nome) values
  ('aaaa0000-0000-4000-a000-000000000010', 'Organização A CANARIO-RONDA-A-organizacoes'),
  ('bbbb0000-0000-4000-b000-000000000010', 'Organização B do cenário');

insert into public.membros (org_id, user_id, papel) values
  ('aaaa0000-0000-4000-a000-000000000010', 'aaaa0000-0000-4000-a000-000000000001', 'dono'),
  ('aaaa0000-0000-4000-a000-000000000010', 'aaaa0000-0000-4000-a000-000000000002', 'membro'),
  ('bbbb0000-0000-4000-b000-000000000010', 'bbbb0000-0000-4000-b000-000000000001', 'dono'),
  ('bbbb0000-0000-4000-b000-000000000010', 'bbbb0000-0000-4000-b000-000000000002', 'membro');

insert into public.projetos (id, org_id, nome, descricao) values
  ('aaaa0000-0000-4000-a000-000000000020', 'aaaa0000-0000-4000-a000-000000000010', 'Projeto A', 'CANARIO-RONDA-A-projetos'),
  ('bbbb0000-0000-4000-b000-000000000020', 'bbbb0000-0000-4000-b000-000000000010', 'Projeto B', 'linha da organização B');

insert into public.tarefas (id, org_id, projeto_id, titulo) values
  ('aaaa0000-0000-4000-a000-000000000030', 'aaaa0000-0000-4000-a000-000000000010', 'aaaa0000-0000-4000-a000-000000000020', 'CANARIO-RONDA-A-tarefas'),
  ('bbbb0000-0000-4000-b000-000000000030', 'bbbb0000-0000-4000-b000-000000000010', 'bbbb0000-0000-4000-b000-000000000020', 'tarefa da organização B');

insert into public.comentarios (id, org_id, tarefa_id, autor, texto) values
  ('aaaa0000-0000-4000-a000-000000000040', 'aaaa0000-0000-4000-a000-000000000010', 'aaaa0000-0000-4000-a000-000000000030', 'aaaa0000-0000-4000-a000-000000000001', 'CANARIO-RONDA-A-comentarios'),
  ('bbbb0000-0000-4000-b000-000000000040', 'bbbb0000-0000-4000-b000-000000000010', 'bbbb0000-0000-4000-b000-000000000030', 'bbbb0000-0000-4000-b000-000000000001', 'comentário da organização B');

insert into public.faturas (id, org_id, descricao, valor_centavos, paga, vencimento) values
  ('aaaa0000-0000-4000-a000-000000000050', 'aaaa0000-0000-4000-a000-000000000010', 'CANARIO-RONDA-A-faturas', 919191, false, '2027-01-10'),
  ('bbbb0000-0000-4000-b000-000000000050', 'bbbb0000-0000-4000-b000-000000000010', 'fatura da organização B', 1000, true, '2027-01-10');

insert into public.atividades (id, org_id, projeto_id, texto) values
  ('aaaa0000-0000-4000-a000-000000000060', 'aaaa0000-0000-4000-a000-000000000010', 'aaaa0000-0000-4000-a000-000000000020', 'CANARIO-RONDA-A-atividades'),
  ('bbbb0000-0000-4000-b000-000000000060', 'bbbb0000-0000-4000-b000-000000000010', 'bbbb0000-0000-4000-b000-000000000020', 'atividade da organização B');

insert into public.avisos (id, org_id, texto) values
  ('aaaa0000-0000-4000-a000-000000000070', 'aaaa0000-0000-4000-a000-000000000010', 'CANARIO-RONDA-A-avisos'),
  ('bbbb0000-0000-4000-b000-000000000070', 'bbbb0000-0000-4000-b000-000000000010', 'aviso da organização B');

insert into public.convites_org (id, org_id, email, criado_por) values
  ('aaaa0000-0000-4000-a000-000000000080', 'aaaa0000-0000-4000-a000-000000000010', 'CANARIO-RONDA-A-convites@exemplo.test', 'aaaa0000-0000-4000-a000-000000000001'),
  ('bbbb0000-0000-4000-b000-000000000080', 'bbbb0000-0000-4000-b000-000000000010', 'convite-da-org-b@exemplo.test', 'bbbb0000-0000-4000-b000-000000000001');
