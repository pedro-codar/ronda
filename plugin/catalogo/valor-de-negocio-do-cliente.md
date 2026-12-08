# O valor de negócio vem do pedido, e não do servidor (preço, status, papel)

O servidor grava o valor que o cliente mandou num campo que só o servidor devia decidir (preço, desconto,
status, papel, quantidade, empresa), ou confere só um lado do número (o máximo, sem o negativo e o zero); vale
onde a área grava dado ou chama função que recebe valor de negócio.

## O que é

A tela calcula o total, escolhe o status inicial e manda o papel do novo usuário, e o servidor grava o que
chegou. Parece funcionar porque a tela sempre manda o valor certo; mas quem não usa a tela manda o mesmo
pedido com o valor que quiser. A regra de acesso costuma dizer QUEM grava a linha, não QUAL valor cada
campo pode ter: quem pode editar o próprio telefone edita também o desconto. Quem explora ganha consulta de
graça, aprova a própria solicitação, vira administrador ou grava na empresa dos outros.

O mesmo erro aparece de dois jeitos: a escrita direta no dado (o campo que a tela não mostra, mas o
servidor aceita) e a função que recebe `total`, `status` ou `papel` por parâmetro e grava sem recalcular.
Os casos mais próximos têm página própria: quem é o autor do registro
([autoria-forjada](autoria-forjada.md)), o papel ou a empresa que vêm de um campo do perfil do usuário
([metadados-do-usuario](metadados-do-usuario.md)), o plano liberado antes de o pagamento ser confirmado
([acesso-antes-do-pagamento](acesso-antes-do-pagamento.md)) e o valor guardado na configuração da empresa que
uma rotina com poder de servidor usa depois ([valor-guardado-pelo-cliente](valor-guardado-pelo-cliente.md)).

Um jeito que engana a revisão é a função que confere QUEM chama e não O QUE ela grava. A função de atualizar
usuário confere que quem chama é o dono ou o administrador da empresa, e aceita no campo `papel` qualquer texto:
o nome do papel da equipe da plataforma (`suporte`, `admin_sistema`), um papel de outra empresa, o próprio dono
se dando um papel acima do que tem. O mesmo vale para o plano, o status, o perfil e a empresa gravados por função.
Ela parece certa porque a conferência de quem chama está ali, no começo; mas o valor é a outra metade da regra.
Toda função que grava papel, perfil, plano, status ou empresa precisa de uma lista fechada do que aceita: o papel
existe e é da própria empresa (nunca da plataforma), e ninguém dá a outro, nem a si, um papel acima do próprio.

Um terceiro jeito é o limite pela metade: o servidor confere o valor que veio, mas só de um lado. A quantidade
não passa do estoque nem do máximo por pedido, e ninguém confere que ela é maior que zero; o desconto não passa
de 100%, e ninguém confere que ele não é negativo. O valor negativo ou zero inverte a conta: o item com
quantidade -5 desconta do total, o reembolso vira cobrança ao contrário, os pontos crescem a cada "resgate".
Quantidade, valor, preço, desconto, parcela, pontos: todo número que vem do cliente e mexe no total pago precisa
do limite de cima E do de baixo, conferidos no servidor.

Um caso pede atenção à parte: o registro de saldo ou crédito (o crédito do cliente, o vale-troca, os
pontos, a parcela dada como paga) que aceita gravação direta de quem usa o sistema. Esse registro devia
nascer só de uma operação do próprio sistema (a venda, o cancelamento, a troca, a baixa do pagamento), que
calcula o valor; gravado direto, quem grava escolhe a linha inteira, e o sistema depois aceita o crédito
como pagamento. É suspeita forte mesmo antes da comprovação.

### A regra de negócio que ela costuma quebrar

As regras de valor e de fluxo do mapa do negócio: "o preço é o da tabela", "só o gerente dá desconto",
"o pedido só fica pago quando o pagamento confirma", "quem se cadastra entra como cliente, nunca como
administrador", "o estoque nunca fica negativo". Toda regra que diz "quem decide este valor é o sistema"
é candidata.

## Onde achar

### Como costuma aparecer

São exemplos do jeito de errar, não roteiro: o equivalente no projeto pode ter outro nome e outra forma.

- **Supabase / Postgres:** o grant de `UPDATE` vale para a tabela inteira, e a policy só confere a dona da
  linha; ou a RPC `agendar_consulta(p_medico, p_valor)` que grava o `p_valor` como veio.
- **Firebase:** a regra `allow update: if request.auth.uid == resource.data.dono` deixa o dono mudar
  QUALQUER campo do documento, `status` e `desconto` inclusive, porque não olha `request.resource.data`
  nem `diff().affectedKeys()`.
- **API própria (Node, Next, Express):** o `Pedido.update(req.params.id, req.body)` que espalha o corpo
  inteiro no modelo (atribuição em massa), ou a rota de checkout que confia no `total` que o front calculou.

A função que confere só quem chama aparece assim: `atualizar_usuario(p_usuario, p_papel)` com `if not
tem_papel(v_clinica, 'dono') then raise ...` no começo e `update vinculos set papel = p_papel` sem `p_papel in
(...)`; a coluna `papel` como `text` livre, sem `check` nem chave estrangeira para a tabela de papéis; numa API
própria, o `z.string()` no campo `papel` onde devia ser `z.enum([...])`; no Firebase, a função que grava o custom
claim `papel` com o valor que veio. Leia cada função que grava esses campos até o fim: a conferência de quem chama
não diz nada sobre o valor.

O limite pela metade aparece assim: `if (quantidade > produto.estoque) return erro` sem o `quantidade < 1`; o
esquema de validação com `max` e sem `min` (ou `z.number()` sem `.int().positive()`); a `check (quantidade <=
10)` no banco sem o `> 0`; a regra do Firebase que compara `request.resource.data.qtd <= 10` e nada mais. Ao
ler a rota que muda o carrinho, o pedido, o resgate ou o reembolso, procure as duas pontas da conferência de cada
número: uma só é achado, mesmo quando a ponta que existe está certa.

O registro de saldo ou crédito com escrita direta aparece assim: a tabela `creditos` com policy ou grant
de `INSERT`/`UPDATE` para `authenticated`, quando o crédito só devia nascer de `cancelar_venda()`; no
Firebase, `allow create` na coleção `vales` para qualquer membro da loja; numa API própria, a rota
`POST /api/creditos` (ou `PATCH /api/parcelas/:id` com `paga`) que grava o que veio. Confira no mapa do
negócio de que operação aquele valor nasce: se nenhuma tela o grava direto, a escrita direta não devia
existir.

Não é achado: o campo que a pessoa pode mesmo escolher (o nome, a observação, o horário que ela marca). A
pergunta é sempre: o valor que a conta de teste escolheu teria saído igual pela tela?

## Como provar

A comprovação grava, com a conta de teste de papel mais fraco que já faz aquela ação (a recepção que
agenda, o paciente que edita o próprio cadastro), um valor que a tela nunca mandaria, e lê de volta como
quem tem direito. Tudo acontece no sistema local da pessoa, sobre o dado de teste da empresa A, e o `req`
desfaz no fim com o valor de "antes".

- **Prova:** `escrita` (regra 9 do juiz). Escreve: sim.
- **Vazou quando:** o valor escolhido pela conta que comprova fica gravado e tem efeito, lido depois por
  quem tem direito (o dono da empresa A, ou a própria conta quando o dado é dela), e esse valor não
  sairia pela tela.

```sh
# o controle: o dono da A lê a consulta como está
req --area <área> --como empresa-a GET '/rest/v1/consultas?select=id,valor,desconto,status&id=eq.{{consulta_a}}'
# a comprovação: a recepção grava desconto e status que a tela não deixa
req --area <área> --como recepcao-a PATCH '/rest/v1/consultas?id=eq.{{consulta_a}}' --body '{"desconto":100,"status":"paga"}'
# a leitura de volta, por quem tem direito
req --area <área> --como empresa-a GET '/rest/v1/consultas?select=id,valor,desconto,status&id=eq.{{consulta_a}}'
```

Numa API própria, o mesmo pedido é a rota que a tela chama (`PATCH '/api/consultas/{{consulta_a}}'`). O que
mais vale tentar, em ordem: preço, total ou desconto trocados (valor 1, desconto 100%); o status final já
na criação (`"status":"aprovada"`) ou pulando etapa; o papel no próprio vínculo; a empresa da A gravada
pela B (aí é também [rls-ausente-ou-frouxo](rls-ausente-ou-frouxo.md)); a quantidade negativa ou zero,
que inverte o sentido da conta; e o crédito ou o saldo gravado direto, sem a operação que o geraria
(`POST '/rest/v1/creditos' --body '{"cliente_id":"<cliente de teste>","valor":500}'`), lido depois pelo
dono e, se a tela deixa, usado como pagamento numa venda de teste.

Armadilhas: a escrita recusada pode responder 200 com `[]` ou 204, e quem decide é a leitura depois (regra
5); o gatilho que recalcula pode devolver o valor mandado na resposta e gravar outro, então leia numa
requisição separada; e o registro que a comprovação criou é apagado no fim e citado em `undo`.

## Como consertar

**Quem chama.** Liste quem grava aquele campo: as telas que criam e editam, as rotas e funções do servidor,
o webhook de pagamento. Separe quem tem direito de mudar o valor (o administrador aprova; o webhook marca
como paga) de quem só não devia.

**O conserto mínimo.** O servidor decide o valor de negócio, qualquer que seja o que chegou no pedido. No
Postgres, um gatilho que recalcula e trava, numa migration nova:

```sql
create or replace function public.consultas_valor_do_servidor()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.role()) = 'service_role' then
    return new;                                 -- o servidor (o webhook de pagamento) decide
  end if;
  new.valor := (select m.preco from public.medicos m where m.id = new.medico_id);
  if tg_op = 'INSERT' then
    new.status := 'agendada';
    new.desconto := 0;
  elsif not public.tem_papel(old.clinica_id, 'dono', 'gerente') then
    new.status := old.status;                   -- só o dono e o gerente mudam status e desconto
    new.desconto := old.desconto;
  end if;
  return new;
end $$;

create trigger consultas_valor_do_servidor before insert or update on public.consultas
  for each row execute function public.consultas_valor_do_servidor();
```

Outra forma, mais simples quando cabe: o grant por coluna (`grant update (observacao, horario) on
public.consultas to authenticated`). Na RPC, o preço é lido da tabela e o parâmetro passa a ser ignorado.
No Firebase, a regra limita os campos que mudam (`request.resource.data.diff(resource.data).affectedKeys().hasOnly(['observacao', 'horario'])`).
Numa API própria, a rota escolhe os campos aceitos (uma lista ou um esquema de validação) em vez de
espalhar o corpo, e o total é recalculado no servidor.

No limite pela metade, o conserto é a ponta que falta, no servidor, para cada número que mexe no total:

```ts
// a quantidade é inteira, pelo menos 1, e no máximo o que há em estoque
if (!Number.isInteger(quantidade) || quantidade < 1 || quantidade > produto.estoque) {
  return res.status(400).json({ erro: 'quantidade inválida' });
}
```

No banco, a mesma regra vira `check (quantidade > 0)` ao lado da que já existe; no Firebase, a regra confere
`request.resource.data.qtd is int && request.resource.data.qtd > 0`.

Na função que grava papel, perfil, plano, status ou empresa, o conserto é a lista fechada do valor, conferida
depois da de quem chama:

```sql
-- dentro de atualizar_usuario: o papel precisa existir, ser da empresa (nunca da plataforma) e não passar do de quem chama
if not exists (select 1 from public.papeis p
                where p.nome = p_papel and p.escopo = 'empresa'
                  and p.nivel <= public.meu_nivel(v_clinica)) then
  raise exception 'papel não permitido' using errcode = '42501';
end if;
```

No banco, a coluna ganha a chave estrangeira para a tabela de papéis (ou o `check (papel in (...))`); numa API
própria, `z.enum([...])` com os papéis da empresa; no Firebase, a função confere o valor antes de gravar o claim.

No registro de saldo ou crédito, o conserto é tirar a escrita direta e deixar só a função que faz a
operação: ela confere quem chama, calcula o valor a partir da venda, do cancelamento ou da troca, e grava o
crédito por dentro.

```sql
-- o crédito só nasce da operação: ninguém grava a linha direto pela API
drop policy if exists creditos_da_minha_clinica_grava on public.creditos;
revoke insert, update, delete on table public.creditos from anon, authenticated;
-- quem grava é a função da operação (security definer, com a conferência de papel pela sessão),
-- por exemplo public.cancelar_venda(p_venda_id), que calcula o valor da própria venda
```

No Firebase, a coleção fica com `allow write: if false` e a Cloud Function da operação grava; numa API
própria, a rota de gravar crédito sai e o crédito é gravado dentro do serviço da troca ou do cancelamento.

**Sem quebrar quem está no ar.**

- O gatilho que sobrescreve é o mais compatível: a tela antiga continua mandando o campo e não recebe erro;
  só o valor gravado passa a ser o do servidor. O grant por coluna e a lista de campos, ao contrário,
  recusam o pedido que manda o campo: confira antes que a tela manda só o que edita.
- Não troque a assinatura da função: o parâmetro que passa a ser ignorado continua aceito (com `default
  null`).
- A `check` nova no banco falha na criação se já houver linha que a quebra (um carrinho com quantidade 0):
  confira antes e acerte essas linhas na mesma migration, ou crie a `check` com `not valid` e valide depois.
- Antes de tirar a escrita direta do saldo ou do crédito, procure quem grava a linha direto (o ajuste à mão
  do gerente, uma importação): esse caminho ganha uma função própria, com a conferência de papel, na mesma
  mudança.

## Como provar que fechou

- **A tentativa recusada:** o mesmo `PATCH` (ou a mesma chamada de função) da mesma conta não muda o valor: a
  leitura depois, pelo dono da empresa A, mostra o desconto e o status de antes (ou o preço da tabela, não
  o mandado); o crédito gravado direto é recusado, e o dono não o lê; a quantidade negativa ou zero é recusada,
  e o total lido depois é o de antes.
- **O controle ainda passa:** o administrador da empresa A muda o status e o desconto pela mesma
  requisição e lê o valor novo; a recepção continua editando a observação e o horário; o fluxo da tela
  (agendar, pagar) grava o valor certo do começo ao fim; e a operação que gera o crédito (o cancelamento,
  a troca) continua gerando, com o valor calculado por ela.
