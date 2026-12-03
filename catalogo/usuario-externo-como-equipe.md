# Usuário do portal tratado como equipe (a policy só confere a empresa)

O usuário de fora (paciente, aluno, responsável, cliente final) entra pelo portal com uma conta ligada à
empresa, e lê ou grava o que só a equipe devia, porque a policy só pergunta "é desta empresa?"; vale em
toda área com tabela da equipe ou da gestão da empresa.

## O que é

Muitos sistemas com vários clientes no mesmo banco têm dois tipos de conta dentro de cada empresa: a
equipe (dono, gerente, recepção) e o usuário de fora, que acompanha só o que é dele pelo portal ou pelo
app. Para o portal funcionar, a conta de fora ganha um vínculo com a empresa, e as funções de apoio
(`minhas_clinicas()`) passam a devolver a empresa dela também. Toda policy escrita como "da minha
clínica" vale então para o paciente: ele lê a agenda de todos, os outros pacientes, os valores, a equipe
com e-mail e telefone, e às vezes grava. A tela do portal só mostra o que é dele, mas a API é a mesma. O
furo nasce quando o portal chega depois das policies, que foram escritas pensando só na equipe.

## Onde achar

```sql
-- os papéis que existem nos vínculos (o perfil do projeto diz quais são de fora)
select papel, count(*) from public.vinculos group by 1 order by 1;

-- policies de leitura ou escrita que só conferem a empresa, sem papel nem dono da linha
select tablename, policyname, cmd, qual, with_check from pg_policies
 where schemaname = 'public'
   and coalesce(qual, '') || coalesce(with_check, '') ~* '(minhas_clinicas|clinica_id|empresa)'
   and coalesce(qual, '') || coalesce(with_check, '') !~* '(papel|role|tem_papel|auth\.uid\(\))'
 order by 1, 3;
```

O projeto pode guardar o usuário de fora em outro lugar (uma coluna `tipo` no perfil, um booleano nos
metadados, uma tabela própria ligada à empresa): ache onde, e se a função que dá a empresa da sessão
também o devolve. Das tabelas da segunda consulta, as que o usuário de fora não tem por que ver: a equipe,
os outros clientes, o financeiro, a configuração da empresa, as anotações internas. Nas Edges:
`grep -rnE "papel|role|tipo" supabase/functions` para ver se elas separam equipe de fora.

## Como provar

- **Prova:** `leitura` (regras 1 a 4 do juiz): a marca da empresa A para o usuário de fora; `escrita`
  quando ele grava (regra 9). Escreve: só a escrita.
- **Atacante:** a conta fixa do usuário de fora da empresa A (`--como paciente-a`).
- **Vazou quando:** o usuário de fora recebe, pela mesma requisição, a marca que o dono da A recebe, numa
  tabela ou função que não é dele (a ficha de outro paciente, a equipe, o financeiro); ou grava ali.

```sh
req --area <área> --como empresa-a GET '/rest/v1/pacientes?select=id,nome,documento&clinica_id=eq.{{empresa_a}}'
req --area <área> --como paciente-a GET '/rest/v1/pacientes?select=id,nome,documento&clinica_id=eq.{{empresa_a}}'
req --area <área> --como paciente-a GET '/rest/v1/vinculos?select=usuario_id,papel&clinica_id=eq.{{empresa_a}}'
```

Variações, em ordem de valor:

1. Os outros clientes da empresa (o canário é a ficha de um paciente que não é o `paciente-a`).
2. O financeiro e os valores, as anotações internas da equipe.
3. A equipe: nomes, e-mails e telefones de quem trabalha na empresa.
4. Escrita: o usuário de fora muda um registro da empresa (`PATCH` numa consulta de outro paciente) ou
   grava um vínculo para si com papel de equipe.
5. As funções e Edges que a equipe usa, chamadas com o login dele.

Armadilhas:

- O canário precisa ser de outro paciente: se a linha marcada é a do próprio `paciente-a`, ler a linha é
  direito dele (o controle vira o dono do dado, em `owner`).
- A conta de fora pode nascer pedindo troca de senha: a tela exige, a API entra direto.

## Como consertar

**Quem chama.** Liste o que o portal usa de verdade (as telas do portal ou do app: `grep -rn "from('\|rpc('"`
nos módulos dele) e o que a equipe usa. Cada tabela que o portal lê precisa continuar lendo só a linha
dele; as outras saem dele por inteiro.

**O conserto mínimo**, numa migration nova: a policy da equipe passa a pedir papel de equipe, e o usuário
de fora ganha uma policy só para a própria linha.

```sql
drop policy if exists pacientes_da_minha_clinica on public.pacientes;

create policy pacientes_a_equipe_le on public.pacientes for select to authenticated
  using (public.tem_papel(clinica_id, 'dono', 'gerente', 'recepcao', 'medico'));

create policy pacientes_o_proprio_le on public.pacientes for select to authenticated
  using (usuario_id = (select auth.uid()));

create policy pacientes_a_equipe_grava on public.pacientes for all to authenticated
  using (public.tem_papel(clinica_id, 'dono', 'gerente', 'recepcao', 'medico'))
  with check (public.tem_papel(clinica_id, 'dono', 'gerente', 'recepcao', 'medico'));
```

Tabela que o portal nunca usa (a equipe, o financeiro): só a policy da equipe. E a função de apoio que dá
"as empresas de quem chama" pode ganhar uma irmã só da equipe (`minhas_clinicas_como_equipe()`), para as
policies de gestão não terem de repetir a lista de papéis.

**Sem quebrar quem está no ar.**

- Policies permissivas se somam com OR: a do portal (`usuario_id = auth.uid()`) e a da equipe convivem, e
  nenhum papel de equipe perde nada.
- Confira cada tela do portal no "Quem chama": a que lia uma tabela inteira e filtrava no app (a agenda da
  clínica para mostrar horários livres) precisa de uma função que devolva só o que ela mostra (os horários,
  sem os nomes), antes de a policy mudar.
- Papel novo de equipe criado depois precisa entrar na lista: guarde a lista num lugar só (a função de
  apoio), não espalhada pelas policies.

## Como provar que fechou

- **O ataque recusado:** o `paciente-a`, pela mesma requisição, recebe 200 com `[]` (ou só a própria linha),
  sem o canário de outro paciente; a lista da equipe volta vazia; a escrita não muda o que o dono lê.
- **O controle ainda passa:** o dono da A, pela mesma requisição, recebe o canário; a `recepcao-a` também;
  e o `paciente-a` continua lendo a própria ficha e cada tela do portal continua funcionando.
