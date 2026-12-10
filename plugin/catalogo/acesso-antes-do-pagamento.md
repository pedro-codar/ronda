# O acesso pago é liberado antes de o pagamento ser confirmado

O plano, o módulo, o adicional ou a assinatura mudam no cadastro antes de o provedor de pagamento confirmar; vale
no checkout, na troca de plano, na compra de adicional e na volta do pagamento para o sistema.

## O que é

O sistema vende acesso: o plano, o módulo, o adicional, os créditos. O caminho certo é um só: a empresa pede,
o provedor cobra, o provedor confirma (pelo aviso assinado, ou pela consulta que o servidor faz a ele) e só
então o cadastro muda. A vulnerabilidade é o cadastro mudar antes da confirmação: o checkout grava o plano
novo ao abrir a página de pagamento, a troca de plano grava direto sem conferir que existe assinatura ativa e
paga, ou a volta do navegador ("pagamento aprovado", com o id na URL) é tratada como prova de pagamento.
Parece funcionar porque quem paga de verdade passa pelos mesmos passos; quem abandona o pagamento, ou chama a
troca direto, fica com o plano sem pagar.

As variantes do mesmo erro: o checkout que grava `plano = 'completo'` e depois redireciona ao provedor; a
função de trocar de plano que confere só quem chama (o dono da empresa) e não se há assinatura paga; a rota de
retorno (`/pagamento/sucesso?sessao=...`) que libera o acesso pelo parâmetro; a assinatura em teste grátis que
vira "ativa" sem cartão; o cancelamento ou o estorno que não tira o acesso (o aviso de "cancelado" não é
tratado). O aviso de pagamento forjado, sem assinatura conferida, é
[rota-de-maquina-aberta](rota-de-maquina-aberta.md); o plano que existe mas só é conferido na tela é
[plano-so-na-tela](plano-so-na-tela.md); o preço ou o valor que vêm do pedido são
[valor-de-negocio-do-cliente](valor-de-negocio-do-cliente.md).

### A regra de negócio que ela costuma quebrar

A regra do dinheiro do dono do sistema: "o plano só muda quando o pagamento é confirmado", "o módulo
adicional só liga depois de pago", "quem cancela ou tem o pagamento estornado volta ao plano gratuito". No mapa
do negócio, todo valor que a empresa compra do dono do sistema é candidato. É a classe em que o prejuízo é do
dono do sistema, e ela costuma ser a primeira coisa que quem ataca procura num SaaS.

## Onde achar

### Como costuma aparecer

São exemplos do jeito de errar, não roteiro: o equivalente no projeto pode ter outro nome e outra forma.

- **Supabase / Postgres:** a Edge Function do checkout que, antes de criar a sessão no provedor, faz
  `update assinaturas set plano_id = <novo>` com a chave de serviço; a RPC `trocar_plano(p_plano)` que confere
  `tem_papel(..., 'dono')` e grava sem olhar `assinaturas.status`; o gatilho que liga o módulo quando a linha
  de `compras` nasce, e não quando ela fica paga.
- **Firebase:** a Cloud Function `onCall` que grava `plano` no documento da escola e devolve o link do
  pagamento; a regra do Firestore que deixa o dono da escola gravar o próprio campo `plano`.
- **API própria (Node, Next, Express):** a rota `GET /checkout/sucesso` que lê `session_id` da URL e liga o
  plano sem perguntar ao provedor se a sessão foi paga; a rota `POST /api/plano` que troca o plano de quem
  chama sem conferir a assinatura.

Como olhar: siga as três pontas. O pedido (o checkout, a troca, a compra do adicional): o que ele grava antes
de o provedor responder? A confirmação (o aviso do provedor, a consulta ao provedor): é o único caminho que
muda o acesso? E a volta (cancelamento, estorno, falha da renovação): o aviso tira o acesso? Procure toda
escrita no campo do plano, do módulo ou da assinatura, e confira de onde cada uma é chamada.

Não é achado: o registro do pedido de compra em estado "pendente" (a intenção, sem acesso nenhum); o período de
teste grátis que o mapa do negócio dá de propósito, com prazo e sem o que custa dinheiro; e o acesso liberado
pela consulta do servidor ao provedor, que confere o valor e a situação "pago".

## Como provar

A comprovação usa só a empresa A de teste: ela abre o checkout (ou pede a troca de plano) e não paga; depois lê
o próprio plano e tenta usar o recurso pago. Nada vai ao provedor além do que a tela já manda ao abrir o
pagamento, nenhum cartão é usado, e no fim o plano da A volta ao de antes.

- **Prova:** `escrita` (regra 9 do juiz): o controle é a leitura do próprio plano pela A antes; a tentativa é o
  pedido sem pagar, seguido da mesma leitura. Ou o mesmo pedido em dois estados (antes e depois do checkout
  abandonado), com o `observado` de cada passo. Escreve: sim (só no plano da empresa de teste, desfeito no fim).
- **Vazou quando:** depois do checkout abandonado (ou da troca chamada direto, ou da volta forjada), a leitura da
  A mostra o plano novo, ou o recurso pago responde para ela, sem nenhum aviso confirmado do provedor.

```sh
# o controle: a empresa A lê o próprio plano e o recurso pago recusa
req --area <área> --como empresa-a GET '/rest/v1/assinaturas?clinica_id=eq.{{empresa_a}}&select=plano_id,status'
# a tentativa: a A abre o checkout do plano completo e não paga
req --area <área> --como empresa-a POST '/functions/v1/checkout' --body '{"plano":"completo"}'
# a leitura depois: o plano mudou sem pagamento?
req --area <área> --como empresa-a GET '/rest/v1/assinaturas?clinica_id=eq.{{empresa_a}}&select=plano_id,status'
# a troca direta, sem assinatura paga
req --area <área> --como empresa-a POST '/rest/v1/rpc/trocar_plano' --body '{"p_plano":"completo"}'
```

Numa API própria, o caminho é a rota que a tela chama (`POST '/api/checkout'`, `GET '/checkout/sucesso?session_id=x'`).
O que mais vale, em ordem: o checkout que grava antes; a troca de plano direta; a volta do navegador tratada como
prova; o cancelamento que não tira o acesso.

**Quando o servidor reconsulta o provedor.** O aviso de pagamento bem feito não acredita no corpo que chegou: com o
id do pagamento, o servidor pergunta ao provedor se foi pago mesmo, e só então liga o plano. Na cópia local não há
provedor de verdade, e isso não encerra a comprovação: procure no projeto o simulador do provedor (a variável de
ambiente do modo de teste ou da sandbox, as chaves de teste do arquivo de exemplo do ambiente, o provedor de mentira
dos testes, o servidor local que o imita, o endereço do provedor que o código deixa trocar). Com ele, o controle é o
pagamento confirmado pelo simulador ligando o plano da A, e a tentativa é o checkout abandonado, o aviso forjado ou
o id de um pagamento que não é da A. Sem simulador, não forje a resposta do provedor nem pule a reconsulta: a regra
fica registrada como lida no código, com o trecho que reconsulta e confere de quem é o pagamento, e a nota da parte
diz que faltou o simulador (o método está em [`_COMO-USAR.md`](_COMO-USAR.md), "A comprovação").

Armadilhas: a resposta do checkout traz o link do provedor e parece normal, então quem decide é a leitura do
plano depois; o recurso pode ter cache no front, então leia pelo servidor; e a conta de teste não pode ter um
pagamento de verdade aprovado no provedor (se o ambiente local fala com o modo de teste do provedor, não use
cartão nenhum). Para ligar e desligar o plano da empresa de teste durante a prova (o controle de quem pagou), mude
só a linha dela no banco local, sem disparar os gatilhos que avisam gente de verdade (e-mail de boas-vindas, nota
fiscal), e devolva no fim.

## Como consertar

**Quem chama.** Liste toda escrita no plano, no módulo, no adicional e na assinatura: o checkout, a troca, o
aviso do provedor, a tela da equipe da plataforma (a cortesia), o agendador (a renovação, o fim do teste) e as
migrations de dados. Cada uma vira um controle.

**O conserto mínimo.** Só o aviso confirmado do provedor (ou a consulta do servidor a ele) muda o acesso; o
pedido grava só a intenção. O checkout cria a compra "pendente" e a sessão no provedor; o aviso assinado, depois
de conferido, liga o plano:

```ts
// o checkout: guarda só a intenção, nunca o plano
const { data: compra } = await admin.from('compras')
  .insert({ clinica_id: clinicaDeQuemChama, plano: pedido.plano, situacao: 'pendente' })
  .select('id').single();
const sessao = await provedor.checkout.sessions.create({ metadata: { compra: compra.id }, /* ... */ });

// o aviso do provedor, com a assinatura conferida sobre o corpo bruto: o único que liga o plano
if (evento.type === 'checkout.session.completed' && evento.data.object.payment_status === 'paid') {
  const compra = await buscarCompra(evento.data.object.metadata.compra);  // o plano vem da compra, não do aviso
  await admin.rpc('ligar_plano_pago', { p_compra: compra.id });
}
```

A troca de plano sem pagamento (o rebaixamento, a cortesia) confere no servidor o que o mapa do negócio permite:
descer para um plano mais barato pode ser direto; subir passa pelo checkout. A volta do navegador só mostra "estamos
confirmando" e lê o estado. No Firebase, o campo do plano sai da regra de escrita do cliente e só a função do aviso
o grava; numa API própria, a rota de retorno consulta o provedor (`sessions.retrieve`) e confere `paid` e o valor.

**Sem quebrar quem está no ar.**

- Quem já está no plano continua: o conserto muda o caminho de quem pede, não o estado de quem pagou.
- Antes de publicar, liste as empresas com plano pago e sem pagamento confirmado no provedor: é a lista de quem
  usou a porta (ou de cortesias manuais). O que fazer com elas é decisão de negócio da pessoa.
- O aviso do provedor precisa estar configurado no ar antes da versão que deixa de ligar o plano no checkout,
  senão quem paga não recebe o plano. Publique nessa ordem; o desfazer é voltar à versão anterior das funções.

## Como provar que fechou

- **A tentativa recusada:** o checkout abandonado e a troca direta deixam a leitura do plano da A igual à de antes,
  e o recurso pago continua recusando.
- **O controle ainda passa:** o aviso de teste assinado (no ambiente local, com o segredo do ambiente local) liga o
  plano da A e o recurso passa a responder; o rebaixamento permitido continua direto; desfeito no fim.
