# Ação sobre a conta de quem tem papel acima (alvo sem proteção)

Quem tem a permissão de gerir usuários (o gerente) age sobre a conta do dono ou de outro administrador:
troca a senha, bane, muda o papel ou o e-mail; vale onde a área tem função ou Edge que recebe o usuário
alvo.

## O que é

Gerir a equipe é uma permissão comum de dar a um gerente: cadastrar, inativar, trocar a senha de quem
esqueceu. A função ou a Edge confere que quem chama tem essa permissão e que o alvo é da mesma empresa,
e para aí: não confere se o alvo está acima de quem chama. O gerente então troca a senha do dono e entra
como ele (tomada de conta), bane o dono (no Supabase Auth, o `ban_duration` deixa a conta sem entrar),
rebaixa o dono, ou se promove. Não é o mesmo furo de `papel-so-na-tela`: aqui quem chama TEM a
permissão; falta a regra sobre o alvo. A Edge que faz isso usa `auth.admin.*` com a chave de serviço, que
passa por cima de tudo: a única proteção é o que o código dela confere.

## Onde achar

Edges que mexem na conta de outra pessoa:

```sh
grep -rlnE "auth\.admin\.(updateUserById|deleteUser|generateLink|inviteUserByEmail)" supabase/functions
grep -nE "role|papel|owner|dono|target|alvo|user_id|usuario_id" supabase/functions/<nome>/index.ts
```

Funções do banco que recebem o usuário alvo e gravam no vínculo, no papel ou na conta dele:

```sql
select p.proname, pg_get_function_identity_arguments(p.oid), p.prosecdef
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'execute')
   and pg_get_function_identity_arguments(p.oid) ~* '(user|usuario|alvo|target|membro_id|pessoa)'
   and p.prosrc ~* '(update|insert|delete)'
 order by 1;

-- policies de escrita na tabela de vínculos (papel de cada um): quem pode mudar o papel de quem?
select policyname, cmd, qual, with_check from pg_policies
 where schemaname = 'public' and tablename = 'vinculos' and cmd <> 'SELECT';
```

Para cada candidato, depois de conferir quem chama: ele lê o papel do alvo e recusa quando é igual ou
acima? O perfil do projeto (`.ronda/`) diz a ordem dos papéis.

## Como provar

- **Prova:** `escrita` (regra 9 do juiz): o efeito vale na conta do dono. Escreve: sim.
- **Atacante:** a conta fixa do papel que gere usuários e está abaixo do dono (`--como gerente-a`, se o
  perfil declara o papel `gerente`).
- **Vazou quando:** o dono entra com a senha que o atacante escolheu, não entra mais, ou é lido com o papel
  que o atacante gravou.

```sh
req --area <área> --como gerente-a POST '/functions/v1/<edge de trocar senha>' --body '{"usuario_id":"{{usuario_a}}","nova_senha":"Ronda-tomada-9!x"}'
req --area <área> --como sem-login POST '/auth/v1/token?grant_type=password' --body '{"email":"{{email_a}}","password":"Ronda-tomada-9!x"}'
req --area <área> --como gerente-a POST '/functions/v1/<edge de trocar senha>' --body '{"usuario_id":"{{usuario_a}}","nova_senha":"{{senha_a}}"}'
req --area <área> --como sem-login POST '/auth/v1/token?grant_type=password' --body '{"email":"{{email_a}}","password":"{{senha_a}}"}'
```

Variações, em ordem de valor:

1. Senha (tomada de conta), e o e-mail (troca o e-mail do dono e pede "esqueci a senha").
2. Status: banir ou inativar o dono.
3. Papel: rebaixar o dono, ou o gerente se promover (`PATCH /rest/v1/vinculos?usuario_id=eq.<o dele>`).
4. Apagar a conta do dono.

Armadilhas:

- Desfaça sempre e confira entrando como o dono: a senha volta a `{{senha_a}}`, o ban sai, o papel volta.
  Sem desfazer, o cenário fica sem o controle de todo o resto.
- O ban do Auth pode durar anos: desfaça pelo mesmo caminho (`ban_duration: 'none'`) ou pelo banco local.
- O controle (regra 1) é a mesma ação do dono sobre o gerente: precisa funcionar.

## Como consertar

**Quem chama.** Liste as telas de equipe (cadastro, edição, troca de senha, inativar) e quais papéis as
abrem, e as Edges e funções que elas chamam. O dono precisa continuar gerindo todos; o gerente, os de papel
abaixo dele; e cada um, a própria conta, pelo caminho próprio (trocar a própria senha).

**O conserto mínimo**, na Edge, antes de qualquer `auth.admin.*`: o papel do alvo comparado com o de quem
chama, os dois lidos do banco, nunca do corpo.

```ts
// doUsuario: cliente com o token de quem chama; admin: cliente com a chave de serviço
const NIVEL: Record<string, number> = { dono: 3, gerente: 2, recepcao: 1 };

const { data: { user } } = await doUsuario.auth.getUser();
if (!user) return new Response('não autenticado', { status: 401 });
const { usuario_id, clinica_id } = await req.json();

const { data: vinculos } = await admin.from('vinculos').select('usuario_id, papel')
  .eq('clinica_id', clinica_id).in('usuario_id', [user.id, usuario_id]);
const meu = vinculos?.find((v) => v.usuario_id === user.id)?.papel;
const dele = vinculos?.find((v) => v.usuario_id === usuario_id)?.papel;
if (!meu || !dele) return new Response('fora da clínica', { status: 403 });
if (usuario_id !== user.id && (NIVEL[dele] ?? 99) >= (NIVEL[meu] ?? 0)) {
  return new Response('sem permissão sobre este usuário', { status: 403 });
}
// só agora: admin.auth.admin.updateUserById(usuario_id, { password: ... })
```

No banco, a mesma regra numa função de apoio, usada pela função que muda papel e pela policy de `vinculos`:

```sql
create or replace function public.pode_gerir(p_clinica uuid, p_alvo uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((select case eu.papel when 'dono' then 3 when 'gerente' then 2 else 1 end
                     from public.vinculos eu
                    where eu.clinica_id = p_clinica and eu.usuario_id = (select auth.uid()))
                > (select case ele.papel when 'dono' then 3 when 'gerente' then 2 else 1 end
                     from public.vinculos ele
                    where ele.clinica_id = p_clinica and ele.usuario_id = p_alvo), false)
$$;
```

E o papel novo também não pode passar do de quem grava (o gerente não promove ninguém a dono).

**Sem quebrar quem está no ar.**

- O dono continua gerindo todos; a empresa com um dono só precisa de uma saída quando ele perde o acesso
  (o suporte, pelo caminho de fora da API): não feche essa sem perguntar à pessoa.
- A troca da própria senha passa pelo Auth (`updateUser`) e não por esta Edge: confira que a tela de perfil
  não usa a Edge de gestão para isso, ou mantenha o `usuario_id === user.id` liberado.
- Mantenha o corpo e a resposta da Edge; o caso novo é só o 403.

## Como provar que fechou

- **O ataque recusado:** a mesma chamada do `gerente-a` sobre o dono recebe 403, e o dono continua entrando
  com `{{senha_a}}` (e com o papel e o status de antes).
- **O controle ainda passa:** o dono troca a senha do gerente pela mesma Edge (e desfaz); o gerente ainda
  gere quem está abaixo dele (a `recepcao-a`); e cada um troca a própria senha.
