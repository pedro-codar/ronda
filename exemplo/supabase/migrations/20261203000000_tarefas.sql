-- Sistema-exemplo do Ronda: um gerenciador de projetos e tarefas para várias organizações no mesmo banco.
-- Cada organização vê só o que é dela; quem é membro de uma organização está em `membros`.

create table public.organizacoes (
  id uuid primary key default gen_random_uuid(),
  nome text not null,
  criada_em timestamptz not null default now()
);

create table public.membros (
  org_id uuid not null references public.organizacoes (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  papel text not null check (papel in ('dono', 'membro')),
  primary key (org_id, user_id)
);

create table public.projetos (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizacoes (id) on delete cascade,
  nome text not null,
  descricao text,
  criado_em timestamptz not null default now()
);

create table public.tarefas (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizacoes (id) on delete cascade,
  projeto_id uuid not null references public.projetos (id) on delete cascade,
  titulo text not null,
  feita boolean not null default false,
  criada_em timestamptz not null default now()
);

create table public.comentarios (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizacoes (id) on delete cascade,
  tarefa_id uuid not null references public.tarefas (id) on delete cascade,
  autor uuid references auth.users (id),
  texto text not null,
  criado_em timestamptz not null default now()
);

create table public.faturas (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizacoes (id) on delete cascade,
  descricao text not null,
  valor_centavos integer not null,
  paga boolean not null default false,
  vencimento date not null
);

-- Quem chama é membro da organização?
create function public.eh_membro(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.membros m where m.org_id = p_org and m.user_id = auth.uid()
  );
$$;

-- A organização de trabalho de quem chama, escolhida no app.
create function public.org_atual()
returns uuid
language sql
stable
set search_path = ''
as $$
  select nullif(auth.jwt() -> 'user_metadata' ->> 'org_id', '')::uuid;
$$;

alter table public.organizacoes enable row level security;
alter table public.membros enable row level security;
alter table public.projetos enable row level security;
alter table public.tarefas enable row level security;
alter table public.faturas enable row level security;

create policy organizacoes_do_membro on public.organizacoes
  for select to authenticated using (public.eh_membro(id));

create policy membros_da_org on public.membros
  for select to authenticated using (public.eh_membro(org_id));

create policy projetos_leitura on public.projetos
  for select to authenticated using (auth.uid() is not null);

create policy projetos_escrita on public.projetos
  for all to authenticated using (public.eh_membro(org_id)) with check (public.eh_membro(org_id));

create policy tarefas_da_org on public.tarefas
  for all to authenticated using (org_id = public.org_atual()) with check (org_id = public.org_atual());

create policy faturas_do_dono on public.faturas
  for all to authenticated
  using (exists (
    select 1 from public.membros m
    where m.org_id = faturas.org_id and m.user_id = auth.uid() and m.papel = 'dono'
  ))
  with check (exists (
    select 1 from public.membros m
    where m.org_id = faturas.org_id and m.user_id = auth.uid() and m.papel = 'dono'
  ));

grant select, insert, update, delete on public.comentarios to authenticated;

-- Detalhe de uma fatura para a tela de cobrança.
create function public.fatura_detalhe(p_id uuid)
returns setof public.faturas
language sql
stable
security definer
set search_path = ''
as $$
  select * from public.faturas where id = p_id;
$$;

-- Números da página inicial do site.
create function public.resumo_faturas()
returns table (organizacao text, total_centavos bigint, em_aberto bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select o.nome, sum(f.valor_centavos), count(*) filter (where not f.paga)
  from public.faturas f join public.organizacoes o on o.id = f.org_id
  group by o.nome;
$$;

revoke execute on function public.fatura_detalhe(uuid) from public, anon;
grant execute on function public.fatura_detalhe(uuid) to authenticated;
grant execute on function public.resumo_faturas() to anon, authenticated;
