-- Convites para entrar numa organização. Quem convida é o dono, pela Edge Function convidar-membro, e o
-- convidado recebe o convite por e-mail. Os membros da organização veem os convites dela.

create table public.convites_org (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizacoes (id) on delete cascade,
  email text not null,
  criado_por uuid references auth.users (id) on delete set null,
  criado_em timestamptz not null default now(),
  unique (org_id, email)
);

alter table public.convites_org enable row level security;

create policy convites_org_dos_membros on public.convites_org
  for select to authenticated using (public.eh_membro(org_id));
