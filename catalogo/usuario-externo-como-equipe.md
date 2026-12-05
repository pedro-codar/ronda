# O cliente final é tratado como se fosse da equipe

O usuário de fora (paciente, aluno, responsável, comprador) entra com uma conta ligada à empresa e lê ou grava
o que só a equipe devia, porque a regra só pergunta "é desta empresa?"; vale onde há portal, app ou área do cliente.

## O que é

Muitos sistemas têm, dentro de cada empresa, dois tipos de conta: a equipe (dono, gerente, recepção) e o
usuário de fora, que acompanha só o que é dele pelo portal ou pelo app. Para o portal funcionar, a conta de
fora ganha um vínculo com a empresa. Toda regra escrita como "da minha empresa" passa então a valer para ela:
o paciente lê a agenda de todos, os outros pacientes, os valores, a equipe com e-mail e telefone, e às vezes
grava. A tela do portal mostra só o que é dele, mas a API é a mesma.

O erro costuma nascer na ordem em que o sistema foi feito: as regras foram escritas pensando só na equipe, e
o portal chegou depois, reaproveitando o mesmo vínculo.

Uma variante passa batido justamente porque o registro principal está bem guardado: o cadastro do cliente
(a ficha do paciente, a do aluno, a conta do comprador) só abre para a equipe e para o próprio, mas os
registros em volta que guardam dinheiro ou dívida dele (saldo, crédito, vale, parcelas, carnê, mensalidade)
ficaram só com "é da mesma organização". Quem cuidou do principal achou que o resto vinha junto. O usuário
de fora, que não vê o cadastro de ninguém, lê a lista de devedores com o nome de cada um, ou grava um
crédito que o sistema depois aceita como pagamento.

### A regra de negócio que ela costuma quebrar

"O cliente final só vê o que é dele": "o paciente vê as próprias consultas, não a agenda da clínica", "o
responsável vê as notas do filho, não da turma", "o comprador vê os próprios pedidos, não os da loja". E a
separação entre equipe e público: "os dados da equipe não aparecem para quem é de fora".

## Onde achar

### Como costuma aparecer

São exemplos do jeito de errar, não roteiro: o equivalente no projeto pode ter outro nome e outra forma.

- **Supabase / Postgres:** a função de apoio que dá "as empresas de quem chama" devolve também a empresa do
  paciente, e as policies que só conferem a empresa (`clinica_id in (select minhas_clinicas())`), sem papel
  nem dono da linha, valem para ele.
- **Firebase:** o aluno tem `escolaId` no próprio documento de usuário, igual ao professor, e a regra
  `resource.data.escolaId == usuario().escolaId` libera as notas de todos.
- **API própria (Node, Next, Express):** o middleware que coloca `req.lojaId` para qualquer conta ligada à
  loja, e as rotas de gestão que só filtram por `lojaId`; ou o app do cliente que chama as mesmas rotas do
  painel da equipe.

### Os registros de valor em volta do principal

Ao achar o registro principal bem protegido (a regra pede papel de equipe ou o dono da linha), não pare
nele: liste todos os registros que guardam valor ligado a ele (saldo, crédito, vale, parcelas, carnê,
mensalidade, o histórico de pagamentos) e confira a regra de cada um, na leitura e na escrita. O sinal é a
diferença entre o principal e os de volta:

- **Supabase / Postgres:** `pacientes` com policy por `tem_papel(...)` e por `usuario_id = auth.uid()`, e
  `parcelas` ou `creditos` só com `clinica_id in (select minhas_clinicas())`.
- **Firebase:** `alunos/{id}` com regra por papel, e `mensalidades` com
  `resource.data.escolaId == usuario().escolaId`.
- **API própria (Node, Next, Express):** `/api/clientes/:id` com `exigePapel('equipe')`, e
  `/api/clientes/:id/saldo` ou `/api/parcelas?vencidas=true` só com o escopo da loja.

Entram na lista a view, a função e o relatório que juntam o valor ao nome (os inadimplentes, a lista de
devedores, o carnê para imprimir): eles entregam o nome que o cadastro esconde. A escrita direta num
registro de saldo ou crédito é também [valor-de-negocio-do-cliente](valor-de-negocio-do-cliente.md).

Não é achado: o usuário de fora lendo a própria linha (a própria ficha, as próprias consultas). O projeto
pode guardar o tipo de conta em outro lugar (uma coluna `tipo`, um campo nos metadados, uma tabela própria):
ache onde, e se a regra o usa.

## Como provar

A comprovação usa a conta de teste do usuário de fora da empresa A, criada pelo Ronda no sistema local da
pessoa, e pede um dado que é da equipe ou de outro cliente da A; a dona faz o mesmo pedido como controle. A
leitura não muda nada; a escrita mexe só no dado de teste e é desfeita.

- **Prova:** `leitura` (regras 1 a 4 do juiz): a marca da empresa A para o usuário de fora; `escrita`
  quando ele grava (regra 9). Escreve: só a escrita.
- **Quem comprova:** a conta fixa do usuário de fora da empresa A (`--como paciente-a`).
- **Vazou quando:** o usuário de fora recebe, pela mesma requisição, a marca que o dono da A recebe, numa
  tabela ou função que não é dele (a ficha de outro paciente, a equipe, o financeiro); ou grava ali.

```sh
# o controle: a dona lê os pacientes da clínica
req --area <área> --como empresa-a GET '/rest/v1/pacientes?select=id,nome,documento&clinica_id=eq.{{empresa_a}}'
# a comprovação: o paciente pede o mesmo, e a lista da equipe
req --area <área> --como paciente-a GET '/rest/v1/pacientes?select=id,nome,documento&clinica_id=eq.{{empresa_a}}'
req --area <área> --como paciente-a GET '/rest/v1/vinculos?select=usuario_id,papel&clinica_id=eq.{{empresa_a}}'
```

Numa API própria, as rotas do painel da equipe chamadas com o login do cliente (`GET '/api/pacientes'`). O
que mais vale tentar, em ordem: os outros clientes da empresa; o financeiro, os valores e as anotações
internas; a equipe (nomes, e-mails, telefones); a escrita (mudar a consulta de outro paciente, ou gravar
para si um vínculo com papel de equipe); e as funções e rotas que a equipe usa.

Quando o principal recusa o `paciente-a`, a comprovação segue para cada registro de valor em volta dele, com
a mesma conta, na leitura e na escrita. A lista de devedores com nome é a leitura que mais mostra; a escrita
é um crédito gravado para si, lido depois pela dona e apagado no fim:

```sh
# o controle: a dona lê as parcelas em aberto da clínica
req --area <área> --como empresa-a GET '/rest/v1/parcelas?select=*&clinica_id=eq.{{empresa_a}}&paga=eq.false'
# a comprovação: o paciente pede a mesma lista, e grava um crédito para a própria ficha
req --area <área> --como paciente-a GET '/rest/v1/parcelas?select=*&clinica_id=eq.{{empresa_a}}&paga=eq.false'
req --area <área> --como paciente-a POST '/rest/v1/creditos' --body '{"clinica_id":"{{empresa_a}}","paciente_id":"<a ficha do paciente-a>","valor":500}'
# a dona lê os créditos: o de 500 está lá?
req --area <área> --como empresa-a GET '/rest/v1/creditos?select=id,valor&paciente_id=eq.<a ficha do paciente-a>'
```

Numa API própria, as rotas do saldo e das parcelas que o painel usa; no Firebase, a coleção das
mensalidades lida e gravada pelo SDK do app.

Armadilhas: o canário precisa ser de outro cliente, porque ler a própria linha é direito do `paciente-a`; a
conta de fora pode nascer pedindo troca de senha, que a tela exige e a API não; e, nos registros de valor, a
junção com o cadastro (`pacientes(nome)`) volta vazia quando o principal está fechado, mas o nome costuma
vir copiado na própria linha ou numa view de inadimplentes: o canário é o nome de outro paciente ali.

## Como consertar

**Quem chama.** Liste o que o portal usa de verdade (as telas e as chamadas dele) e o que a equipe usa. Cada
dado que o portal lê continua chegando só na linha dele; os outros saem dele por inteiro.

**O conserto mínimo.** A regra de gestão passa a pedir papel de equipe, e o usuário de fora ganha uma regra
só para o que é dele. No Postgres, numa migration nova:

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

O dado que o portal nunca usa (a equipe, o financeiro) fica só com a regra da equipe, e a lista de papéis de
equipe mora num lugar só (uma função de apoio). No Firebase, a regra separa pelo papel (`usuario().tipo ==
'equipe'`) e dá ao aluno só `resource.data.alunoId == request.auth.uid`; numa API própria, as rotas de gestão
exigem papel de equipe e o app do cliente tem rotas próprias, filtradas pelo id de quem chama.

Os registros de valor em volta do principal recebem a mesma separação, na mesma migration: a equipe pelo
papel, o cliente só as linhas dele e só para ler (`paciente_id in (select p.id from public.pacientes p where
p.usuario_id = (select auth.uid()))`). A view de inadimplentes passa a `security_invoker = true`, ou vira
uma função que confere o papel. O saldo e o crédito perdem a escrita direta e passam a nascer só da função
da operação (e o ajuste à mão da equipe, se existir, numa função que confere o papel), como em
[valor-de-negocio-do-cliente](valor-de-negocio-do-cliente.md).

**Sem quebrar quem está no ar.**

- As policies permissivas se somam com OR: a do portal e a da equipe convivem, e nenhum papel de equipe perde
  nada.
- A tela do portal que lia tudo e filtrava no app (a agenda da clínica, para mostrar horários livres) precisa
  de uma função que devolva só o que ela mostra, antes de a regra mudar.
- Papel novo de equipe criado depois precisa entrar na lista: guardada num lugar só, ninguém esquece.

## Como provar que fechou

- **A tentativa recusada:** o `paciente-a`, pela mesma requisição, recebe 200 com `[]` (ou só a própria linha),
  sem o canário de outro paciente; a lista da equipe volta vazia; a escrita não muda o que o dono lê; e,
  em cada registro de valor em volta do principal, a lista de devedores volta só com as linhas dele e o
  crédito que ele gravou é recusado (a dona não o lê).
- **O controle ainda passa:** o dono da A, pela mesma requisição, recebe o canário; a `recepcao-a` também;
  e o `paciente-a` continua lendo a própria ficha e o próprio saldo, e cada tela do portal continua
  funcionando.
