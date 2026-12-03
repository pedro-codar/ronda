-- Apaga o cenário do sistema-exemplo: as duas organizações de teste (o resto das linhas delas sai em cascata) e
-- as contas @exemplo.test (as identidades e as sessões saem em cascata). Só o que o criar.sql cria.

delete from public.organizacoes
where id in ('aaaa0000-0000-4000-a000-000000000010', 'bbbb0000-0000-4000-b000-000000000010');

delete from auth.users
where email in ('dono-a@exemplo.test', 'membro-a@exemplo.test', 'dono-b@exemplo.test', 'membro-b@exemplo.test')
   or id in (
     'aaaa0000-0000-4000-a000-000000000001', 'aaaa0000-0000-4000-a000-000000000002',
     'bbbb0000-0000-4000-b000-000000000001', 'bbbb0000-0000-4000-b000-000000000002'
   );
