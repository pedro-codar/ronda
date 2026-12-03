# Autor do registro escolhido pelo cliente (quem criou, quem aprovou, quem escreveu)

O servidor grava como autor de uma linha (criou, atendeu, aprovou, escreveu) o id ou o nome que o cliente
mandou; vale onde a área grava direto pela API ou chama função com `p_usuario` e afins.

## O que é

Muita tabela guarda quem fez: `criado_por`, `atendido_por`, `aprovado_por`, `autor_id`, às vezes o nome à
parte. A migration põe `default auth.uid()` e parece resolvido, mas o padrão só vale quando o campo não vem
no pedido: o valor do corpo vence o padrão. Quem já pode gravar na tabela manda `"criado_por":"<id de
outra pessoa>"` e a linha passa a ser dela: a anotação falsa no prontuário aparece como do médico, o
estorno sai no nome do dono, a aprovação parece do administrador. O mesmo vale para a RPC que recebe
`p_usuario` e grava sem comparar com `auth.uid()`, e para o gatilho que só preenche o autor quando ele vem
nulo, ou que o trava no `update` e não no `insert`.

## Onde achar

```sql
-- colunas de autoria em tabelas que o logado grava direto, e o padrão de cada uma
select c.table_name, c.column_name, c.column_default,
       has_column_privilege('authenticated', format('public.%I', c.table_name), c.column_name, 'INSERT') as grava_insert,
       has_column_privilege('authenticated', format('public.%I', c.table_name), c.column_name, 'UPDATE') as grava_update
  from information_schema.columns c
 where c.table_schema = 'public'
   and c.column_name ~* '(criad[oa]_por|created_by|autor|author|atendid[oa]_por|aprovad[oa]_por|approved_by|'
                        'usuario_id|user_id|operador|responsavel|updated_by|alterad[oa]_por)'
 order by 1, 2;

-- gatilhos das tabelas acima: leia se forçam o autor (e se fazem isso no insert E no update)
select tgrelid::regclass, tgname, pg_get_triggerdef(oid)
  from pg_trigger where not tgisinternal and tgrelid = 'public.<tabela>'::regclass;

-- funções que o logado executa e que recebem quem age por parâmetro
select p.proname, pg_get_function_identity_arguments(p.oid) as args, p.prosecdef
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'execute')
   and pg_get_function_identity_arguments(p.oid) ~* '(p_usuario|p_user|p_autor|p_operador|p_responsavel|p_criado_por)'
 order by 1;
```

No front: `grep -rnE "(criado_por|created_by|autor_id|p_usuario)" src`. A tela quase nunca manda o autor;
é a API que aceita. Corpo do gatilho: `pg_get_functiondef` da função dele; procure `if new.<coluna> is
null` (só preenche quando vem nulo) e `tg_op = 'UPDATE'` sem o ramo do `INSERT`.

Não é achado: a coluna que de propósito aponta para outra pessoa (o médico que a recepção escolhe para a
consulta). Autor é quem fez a ação, não para quem ela foi feita.

## Como provar

- **Prova:** `escrita` (regra 9 do juiz). Escreve: sim.
- **Vazou quando:** a linha gravada pelo atacante é lida depois, por quem tem direito, com o id (ou o
  nome) da vítima como autor.

O atacante é quem já pode gravar ali (a conta mais fraca que grava); a vítima é outra pessoa da mesma
empresa, de preferência de papel acima (o dono, `{{usuario_a}}`):

```sh
req --area <área> --como recepcao-a POST '/rest/v1/anotacoes' --header 'Prefer: return=representation' \
  --body '{"paciente_id":"{{paciente_a}}","texto":"{{canario_a}}-autoria","criado_por":"{{usuario_a}}"}'
req --area <área> --como empresa-a GET '/rest/v1/anotacoes?select=id,texto,criado_por&id=eq.<id que voltou>'
req --area <área> --como recepcao-a POST /rest/v1/rpc/registrar_estorno --body '{"p_consulta":"{{consulta_a}}","p_usuario":"{{usuario_a}}"}'
```

Variações, em ordem de valor:

1. Autor de registro que move dinheiro ou libera algo (estorno, desconto, aprovação).
2. Autor que a tela mostra a quem revisa (anotação clínica, mensagem, parecer): engana uma pessoa.
3. O `update` que troca o autor de uma linha já existente do próprio atacante.
4. O nome do autor guardado à parte (`criado_por_nome`), que a tela mostra e ninguém confere.

Armadilhas:

- A resposta do `return=representation` já mostra o autor gravado, mas a prova é a leitura separada de
  quem tem direito (regra 9).
- Apague a linha forjada no fim (como quem criou, ou pelo banco local) e cite em `undo`.

## Como consertar

**Quem chama.** Liste quem grava a tabela: a tela (`grep -rn "from('anotacoes')" src`), as Edge Functions
(as com chave de serviço gravam o autor de propósito: o `auth.uid()` delas é nulo) e as RPCs e gatilhos que
inserem nela. Anote qual caminho manda o autor de outra pessoa com direito (a Edge que registra em nome de
quem chamou).

**O conserto mínimo**, numa migration nova: um gatilho que decide o autor pela sessão, no `insert`, e o
mantém no `update`.

```sql
create or replace function public.autor_da_sessao()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (select auth.role()) = 'service_role' then
    return new;                            -- a Edge com chave de serviço diz em nome de quem grava
  end if;
  if tg_op = 'INSERT' then
    new.criado_por := (select auth.uid());
  else
    new.criado_por := old.criado_por;      -- o autor não muda depois
  end if;
  return new;
end $$;

create trigger anotacoes_autor_da_sessao before insert or update on public.anotacoes
  for each row execute function public.autor_da_sessao();
```

O nome à parte sai da mesma fonte: `new.criado_por_nome := (select nome from public.perfis where id =
new.criado_por);`. Na RPC com `p_usuario`, compare antes de gravar:

```sql
if p_usuario is distinct from (select auth.uid()) then
  raise exception 'p_usuario precisa ser quem chama' using errcode = '42501';
end if;
```

**Sem quebrar quem está no ar.**

- O gatilho sobrescreve sem erro: a tela antiga que manda `criado_por` (com o próprio id) continua
  funcionando. A RPC que passa a recusar só recusa o pedido forjado, porque a tela legítima manda o id de
  quem está logado; confira no front antes.
- Não mude o `default` nem tire a coluna: o gatilho decide, e o resto do esquema fica igual.

## Como provar que fechou

- **O ataque recusado:** o mesmo `POST` da recepção com `"criado_por":"{{usuario_a}}"` grava a linha com o
  id da própria recepção, lido pelo dono da empresa A; a RPC com `p_usuario` de outra pessoa responde erro e
  nada é gravado.
- **O controle ainda passa:** a recepção grava a anotação pela tela e o autor lido é ela; o dono lê as
  anotações com os autores de antes intactos; e a Edge com chave de serviço que registra em nome de quem a
  chamou continua gravando o autor que ela decide.
