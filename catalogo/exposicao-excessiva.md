# Campo que aquele perfil não devia ver (exposição excessiva de dados)

A resposta traz um campo que quem pediu não devia ver (documento, contato, custo, nota interna, token),
porque o servidor devolve a linha inteira e só a tela esconde; vale em toda tabela, view, função ou Edge
Function que a área lê.

## O que é

O RLS decide quais linhas cada um vê, não quais colunas. Se a policy deixa o papel restrito ler a linha
(porque ele precisa do nome do paciente na agenda), ele lê também o documento, o telefone, o valor da
consulta e a anotação clínica, bastando pedir `select=*` ou o nome da coluna. A tela que mostra só três
campos não protege nada: a API devolve o que o grant deixa. O mesmo vale para o embed do PostgREST
(`?select=*,pacientes(*)` traz a linha inteira da outra ponta), para a função que devolve `setof <tabela>`
ou `to_jsonb(t)`, e para a permissão de "ver valores" que existe só como `if` na tela. Na parte pública
do sistema, o objeto inteiro devolvido sem login é o caso mais grave.

## Onde achar

```sql
-- colunas sensíveis em tabelas e views que os papéis da API leem
select c.relname, a.attname,
       has_column_privilege('anon', c.oid, a.attnum, 'select') as anon,
       has_column_privilege('authenticated', c.oid, a.attnum, 'select') as logado
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
 where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm')
   and (a.attname ~* '(cpf|cnpj|documento|document|rg|nascimento|birth|telefone|phone|email|endereco|address)'
        or a.attname ~* '(token|secret|segredo|senha|password|hash|api_key)'
        or a.attname ~* '(custo|cost|margem|margin|salario|salary|comissao|valor|pix|banco|bank|conta|account|nota|observ)')
   and has_column_privilege('authenticated', c.oid, a.attnum, 'select')
 order by 3 desc, 1, 2;

-- funções que devolvem a linha inteira de uma tabela
select p.proname, p.prorettype::regtype, p.proretset
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'execute')
   and (p.prorettype in (select reltype from pg_class where relnamespace = 'public'::regnamespace)
        or p.prosrc ~* 'to_jsonb\(\w+\)|row_to_json\(\w+\)|select \*')
 order by 1;
```

No front: `grep -rnE "select\(['\"]\*|select=\*|\(\*\)" src` mostra quem pede tudo; e
`grep -rnE "pode|can[A-Z]\w*|hasPermission|role ===" src` mostra o que a tela esconde por papel. Onde a tela
pergunta uma permissão antes de mostrar um campo e a policy (ou a função) não pergunta, é este furo.
Coluna lida com `select` explícito "porque a linha tem segredo" não prova nada: confira o grant de coluna
(`information_schema.column_privileges`).

## Como provar

- **Prova:** `leitura` (regras 1 a 4 do juiz), com o campo sensível no lugar do canário. Escreve: não.
- **Vazou quando:** o campo sensível volta preenchido, com o valor da empresa A, para o perfil que não
  devia vê-lo; e quem tem direito (o dono da A) recebe o mesmo campo pela mesma requisição.

```sh
req --area <área> --como empresa-a GET '/rest/v1/pacientes?select=id,nome,documento,telefone&clinica_id=eq.{{empresa_a}}'
req --area <área> --como recepcao-a GET '/rest/v1/pacientes?select=id,nome,documento,telefone&clinica_id=eq.{{empresa_a}}'
req --area <área> --como sem-login GET '/rest/v1/rpc/<funcao publica>?p_slug=<endereço público da A>'
```

Variações, em ordem de valor:

1. Sem login: a função ou a página pública, olhando os nomes exatos das colunas que voltam.
2. Papel restrito da mesma empresa (`--como recepcao-a`): a coluna pedida pelo nome, a linha inteira
   (`select=*`) e o embed a partir de uma tabela que ele lê (`/rest/v1/consultas?select=*,pacientes(*)`).
3. A função ou a Edge que a tela usa para aquele papel, comparada com a de quem tem direito.
4. Outra empresa recebendo o campo é a classe do RLS (`rls-ausente-ou-frouxo`), não esta.

Armadilhas:

- O campo precisa estar preenchido na empresa A do cenário; vazio no controle é `inconclusivo`.
- Para usar o id do dono da A como marca, não filtre por ele: com `criado_por=eq.{{usuario_a}}` no pedido,
  o id que volta é o que foi mandado (regra 3).
- Coluna já revogada dá 403 a todos, até à A: o controle é a A lendo a mesma linha pelas colunas abertas, e
  o ataque, a coluna fechada.

## Como consertar

**Quem chama.** Liste quem lê a tabela ou a função: no front, toda leitura dela, e em especial as que pedem
`select('*')` ou fazem embed (com grant por coluna, essas quebram para todos com 403); as Edges que leem
com o token de quem chama; as views e funções `SECURITY INVOKER` sobre a tabela. Para cada campo cortado,
anote quem tem direito a ele: esse caminho precisa continuar.

**O conserto mínimo**, numa migration nova. Coluna que nenhum papel da API devia ler direto: grant por
coluna.

```sql
revoke select on table public.pacientes from anon, authenticated;
grant select (id, clinica_id, nome, criado_em) on table public.pacientes to authenticated;
```

Campo que só alguns papéis veem: uma função que corta no servidor, pela permissão de quem chama.

```sql
create or replace function public.ficha_do_paciente(p_paciente_id uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('id', p.id, 'nome', p.nome)
         || case when public.tem_papel(p.clinica_id, 'dono', 'medico')
                 then jsonb_build_object('documento', p.documento, 'telefone', p.telefone)
                 else '{}'::jsonb end
    from public.pacientes p
   where p.id = p_paciente_id and p.clinica_id in (select public.minhas_clinicas());
$$;
revoke execute on function public.ficha_do_paciente(uuid) from public, anon;
grant execute on function public.ficha_do_paciente(uuid) to authenticated;
```

Função pública que devolvia `to_jsonb(t)`: troque por `jsonb_build_object` só com os campos que a página
mostra, mantendo os nomes deles.

**Sem quebrar quem está no ar.**

- O grant por coluna quebra todo `select=*` e todo embed da tabela, inclusive o de quem tem direito: antes,
  troque no front cada `select('*')` pelas colunas, publique, e só então revogue. Se o app publicado ainda
  pede `*`, comece pela função (passo 2) e deixe o grant por coluna para a migration seguinte.
- `insert ... returning *` e `upsert` com `Prefer: return=representation` também leem as colunas: confira-os.
- Mantenha os nomes e os tipos dos campos que continuam saindo; quem não tem direito recebe o campo
  ausente, não um campo com outro nome.

## Como provar que fechou

- **O ataque recusado:** o papel restrito (ou sem login), pela mesma requisição, recebe 403 na coluna
  pedida pelo nome, ou a resposta sem o campo sensível; o embed também não traz o campo.
- **O controle ainda passa:** o dono da empresa A, pela mesma requisição (ou pela função que agora corta),
  recebe o campo preenchido; e cada tela do "Quem chama" continua mostrando o que mostrava, para cada papel.
