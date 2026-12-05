# O valor de negócio vem do pedido, e não do servidor (preço, status, papel)

O servidor grava o valor que o cliente mandou num campo que só o servidor devia decidir (preço, desconto,
status, papel, quantidade, empresa); vale onde a área grava dado ou chama função que recebe valor de negócio.

## O que é

A tela calcula o total, escolhe o status inicial e manda o papel do novo usuário, e o servidor grava o que
chegou. Parece funcionar porque a tela sempre manda o valor certo; mas quem não usa a tela manda o mesmo
pedido com o valor que quiser. A regra de acesso costuma dizer QUEM grava a linha, não QUAL valor cada
campo pode ter: quem pode editar o próprio telefone edita também o desconto. Quem explora ganha consulta de
graça, aprova a própria solicitação, vira administrador ou grava na empresa dos outros.

O mesmo erro aparece de dois jeitos: a escrita direta no dado (o campo que a tela não mostra, mas o
servidor aceita) e a função que recebe `total`, `status` ou `papel` por parâmetro e grava sem recalcular.
Os casos mais próximos têm página própria: quem é o autor do registro
([autoria-forjada](autoria-forjada.md)) e o papel ou a empresa que vêm de um campo do perfil do usuário
([metadados-do-usuario](metadados-do-usuario.md)).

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
que inverte o sentido da conta.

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

**Sem quebrar quem está no ar.**

- O gatilho que sobrescreve é o mais compatível: a tela antiga continua mandando o campo e não recebe erro;
  só o valor gravado passa a ser o do servidor. O grant por coluna e a lista de campos, ao contrário,
  recusam o pedido que manda o campo: confira antes que a tela manda só o que edita.
- Não troque a assinatura da função: o parâmetro que passa a ser ignorado continua aceito (com `default
  null`).

## Como provar que fechou

- **A tentativa recusada:** o mesmo `PATCH` (ou a mesma chamada de função) da mesma conta não muda o valor: a
  leitura depois, pelo dono da empresa A, mostra o desconto e o status de antes (ou o preço da tabela, não
  o mandado).
- **O controle ainda passa:** o administrador da empresa A muda o status e o desconto pela mesma
  requisição e lê o valor novo; a recepção continua editando a observação e o horário; e o fluxo da tela
  (agendar, pagar) grava o valor certo do começo ao fim.
