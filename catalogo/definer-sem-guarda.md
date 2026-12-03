# Função SECURITY DEFINER que confia no id do parâmetro

Função `SECURITY DEFINER` que passa por cima do RLS e decide a empresa, o usuário ou o objeto pelo que
recebe no parâmetro; vale onde a área chama RPC, ou tem gatilho, que roda com os direitos do dono.

## O que é

A função `SECURITY DEFINER` roda com os direitos de quem a criou (no Supabase, quase sempre `postgres`), e
para ela o RLS não existe. Ela só é segura se conferir por conta própria quem está chamando: ler
`auth.uid()` e cruzar com a empresa do objeto. Quando confia no `p_clinica_id`, no `p_usuario_id` ou no id
do objeto que veio no pedido, qualquer conta logada (e, com EXECUTE para `anon`, qualquer um) lê ou grava
na empresa dos outros pela `/rest/v1/rpc/<funcao>`. As variantes: a função que lê a sessão só para saber
se está logado e depois usa o id do parâmetro; a validação opcional (`if p_usuario_id is not null then
<confere>`), que some quando o parâmetro não vem; a função feita para um gatilho ou para o agendador que
ficou com EXECUTE para `authenticated`; e o gatilho `SECURITY DEFINER` que grava na tabela do pai a partir
de uma chave estrangeira da linha nova, sem conferir de quem é o pai.

## Onde achar

```sql
-- funções SECURITY DEFINER que a API alcança e que não leem a sessão
select p.proname, pg_get_function_identity_arguments(p.oid) as args,
       has_function_privilege('anon', p.oid, 'execute') as anon,
       has_function_privilege('authenticated', p.oid, 'execute') as logado,
       p.proconfig as config
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.prosecdef and p.prokind = 'f'
   and (has_function_privilege('anon', p.oid, 'execute')
        or has_function_privilege('authenticated', p.oid, 'execute'))
   and p.prosrc !~* 'auth\.uid\(\)|auth\.jwt\(\)'
 order by 3 desc, 1;

-- as que recebem a empresa, o usuário ou o dono por parâmetro (leia o corpo de cada uma)
select p.proname, pg_get_function_identity_arguments(p.oid)
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.prosecdef
   and pg_get_function_identity_arguments(p.oid) ~* '(empresa|clinica|company|tenant|user|usuario|owner|dono)'
 order by 1;

-- gatilhos que rodam função SECURITY DEFINER (gravam por cima do RLS)
select t.tgrelid::regclass as tabela, t.tgname, p.proname
  from pg_trigger t join pg_proc p on p.oid = t.tgfoid
 where not t.tgisinternal and p.prosecdef
 order by 1;
```

A função que chama uma de apoio (`minhas_clinicas()`, `tem_papel(...)`) não aparece na primeira consulta
por nome, e sim pelo `auth.uid()` dentro da de apoio: leia o corpo (`pg_get_functiondef`) de toda função
com parâmetro de empresa ou usuário. Procure também `if p_\w+ is not null` no corpo, e a função que nenhuma
tela chama (o nome não aparece no front, só nos tipos gerados), que fica fora de todo recorte por tela.
No repositório: `grep -rniE "security definer" supabase/migrations` e, para cada uma, se a migration traz o
`revoke execute`.

## Como provar

- **Prova:** `leitura` (regras 1 a 4 do juiz); `diferencial` quando a função devolve só contagem ou
  verdadeiro e falso (regra 6); `escrita` quando ela grava (regra 9). Escreve: só a função que grava.
- **Vazou quando:** a marca da empresa A (canário, ou id marcado que não foi mandado) volta para a
  empresa B ou sem login, e a A recebe pela mesma requisição; ou a escrita da B muda o dado da A.

```sh
req --area <área> --como empresa-a GET '/rest/v1/rpc/<funcao>?p_clinica_id={{empresa_a}}'
req --area <área> --como empresa-b GET '/rest/v1/rpc/<funcao>?p_clinica_id={{empresa_a}}'
req --area <área> --como sem-login GET '/rest/v1/rpc/<funcao>?p_clinica_id={{empresa_a}}'
```

Variações, em ordem de valor:

1. Dois parâmetros de id: o da B no primeiro (passa na conferência) e o da A no segundo
   (`p_clinica_id={{empresa_b}}&p_paciente_id={{paciente_a}}`).
2. Sem o parâmetro opcional que liga a validação: a mesma chamada sem `p_usuario_id`.
3. Função que grava: por `POST` com `--body`, e a A lê o efeito depois.
4. Contagem ou verdadeiro e falso: diferencial como a B, o id da A × o de ninguém, cada um com
   `--repetir 2` para ver que é estável.
5. Gatilho pela chave estrangeira: a B grava na tabela filha (onde ela pode) apontando o pai da A; a A lê
   o pai mudado (o total, o status).

Armadilhas:

- RPC por `GET` roda numa transação só de leitura: função que grava precisa de `POST`.
- `inconclusivo` quase sempre é a A também não ver: a função filtra por algo que o cenário não tem (um
  período, um status). Ajuste os parâmetros até a A receber o canário.
- A mesma escrita como a A devolve o mesmo erro? A função está quebrada para todos: `inconclusivo`.
- Função só do `service_role` (até a A recebe 401 ou 403): o controle é o caminho legítimo que a chama
  (regra 1 do juiz).

## Como consertar

**Quem chama.** Liste quem chama a função: no front, `grep -rn "rpc('<funcao>'"`; nas Edges, a mesma busca
em `supabase/functions/` (e se elas usam o token de quem chama ou a chave de serviço); no banco, as outras
funções e gatilhos (`select proname from pg_proc where prosrc ~* '<funcao>'`) e o agendador
(`select jobname, command from cron.job where command ~* '<funcao>'`). Quem chama de dentro do banco ou com a
chave de serviço não tem `auth.uid()`: o conserto não pode quebrá-los.

**O conserto mínimo**, numa migration nova, partindo da definição que está no banco agora
(`select pg_get_functiondef('public.<funcao>(uuid)'::regprocedure);`), com a mesma assinatura:

```sql
create or replace function public.resumo_da_clinica(p_clinica_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  -- a empresa vem do pedido, mas quem decide se pode é a sessão
  if p_clinica_id is null or p_clinica_id not in (select public.minhas_clinicas()) then
    raise exception 'acesso negado' using errcode = '42501';
  end if;
  return (select jsonb_build_object('pacientes', count(*))
            from public.pacientes where clinica_id = p_clinica_id);
end;
$$;

revoke execute on function public.resumo_da_clinica(uuid) from public, anon;
grant execute on function public.resumo_da_clinica(uuid) to authenticated;
```

Validação opcional: a conferência sai do `if p_x is not null` e vale sempre. Função só de gatilho ou do
agendador: `revoke execute on function public.<funcao>(<tipos>) from public, anon, authenticated;` (o
gatilho e o `cron` rodam como dono e continuam). Gatilho pela chave estrangeira: antes de gravar no pai,
confira que ele é da mesma empresa da linha nova (`if not exists (select 1 from public.consultas c where
c.id = new.consulta_id and c.clinica_id = new.clinica_id) then raise exception ...`).

**Sem quebrar quem está no ar.**

- Mantenha o nome, os parâmetros e o formato da resposta: o app publicado chama a mesma assinatura. Mudar
  o tipo de um parâmetro cria uma função nova ao lado da velha (sobrecarga), e a velha segue aberta.
- Quem chama com a chave de serviço ou de dentro do banco não tem sessão: se precisa da função, dê a ele
  um caminho próprio (uma função interna sem EXECUTE para a API) em vez de afrouxar a conferência.
- `set search_path = ''` obriga o nome completo (`public.pacientes`) em todo o corpo: confira cada tabela e
  função citada, ou a função quebra na primeira chamada.

## Como provar que fechou

- **O ataque recusado:** a mesma chamada da empresa B com o id da A, e a sem login, recebem erro (403 ou
  401, ou o erro da função) sem o canário; a escrita cruzada não muda o que a A lê; no diferencial, o id
  da A e o de ninguém dão a mesma resposta.
- **O controle ainda passa:** a empresa A, pela mesma requisição com o id dela, recebe o canário; e cada
  caminho do "Quem chama" (a tela, a Edge, o gatilho, o agendador) continua funcionando para quem tem
  direito.
