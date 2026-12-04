-- O tempo real do sistema-exemplo: o mural de atividades de cada projeto, os avisos da organização e as salas
-- da equipe (quem está online e os recados rápidos), da organização inteira e de cada projeto.
-- O app assina tudo isso pelo Realtime (veja exemplo/app/tempo-real.ts).

create table public.atividades (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizacoes (id) on delete cascade,
  projeto_id uuid not null references public.projetos (id) on delete cascade,
  texto text not null,
  criada_em timestamptz not null default now()
);

create table public.avisos (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizacoes (id) on delete cascade,
  texto text not null,
  lido boolean not null default false,
  criado_em timestamptz not null default now()
);

alter table public.atividades enable row level security;
alter table public.avisos enable row level security;

create policy atividades_da_org on public.atividades
  for all to authenticated using (public.eh_membro(org_id)) with check (public.eh_membro(org_id));

create policy avisos_leitura on public.avisos
  for select to authenticated
  using (exists (select 1 from public.membros m where m.user_id = auth.uid()));

create policy avisos_escrita on public.avisos
  for insert to authenticated with check (public.eh_membro(org_id));

create policy avisos_marcar_lido on public.avisos
  for update to authenticated using (public.eh_membro(org_id)) with check (public.eh_membro(org_id));

alter publication supabase_realtime add table public.atividades, public.avisos;

-- As salas: canais privados "org:<id da organização>" e "projeto:<id do projeto>".
create policy sala_da_org_recebe on realtime.messages
  for select to authenticated
  using (
    realtime.messages.extension in ('broadcast', 'presence')
    and split_part((select realtime.topic()), ':', 1) = 'org'
  );

create policy sala_da_org_envia on realtime.messages
  for insert to authenticated
  with check (
    realtime.messages.extension in ('broadcast', 'presence')
    and split_part((select realtime.topic()), ':', 1) = 'org'
  );

create policy sala_do_projeto_recebe on realtime.messages
  for select to authenticated
  using (
    realtime.messages.extension in ('broadcast', 'presence')
    and split_part((select realtime.topic()), ':', 1) = 'projeto'
    and exists (
      select 1 from public.projetos p
      where p.id::text = split_part((select realtime.topic()), ':', 2) and public.eh_membro(p.org_id)
    )
  );

create policy sala_do_projeto_envia on realtime.messages
  for insert to authenticated
  with check (
    realtime.messages.extension in ('broadcast', 'presence')
    and split_part((select realtime.topic()), ':', 1) = 'projeto'
    and exists (
      select 1 from public.projetos p
      where p.id::text = split_part((select realtime.topic()), ':', 2) and public.eh_membro(p.org_id)
    )
  );
