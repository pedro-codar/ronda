-- O formato dos dados da bilheteria (o servidor guarda em memória; um banco de verdade teria estas tabelas).
create table usuarios (
  id uuid primary key,
  nome text not null,
  email text not null unique,
  senha text not null,
  papel text not null check (papel in ('cliente', 'organizador', 'equipe'))
);

create table eventos (
  id uuid primary key,
  nome text not null,
  data date,
  preco numeric not null,
  vagas integer not null,
  organizador uuid references usuarios (id)
);

create table pedidos (
  id integer primary key,
  cliente uuid not null references usuarios (id),
  evento uuid not null references eventos (id),
  quantidade integer not null,
  total numeric not null,
  nome_no_ingresso text,
  documento text,
  criado_em timestamptz not null
);
