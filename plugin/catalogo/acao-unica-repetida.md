# A ação que só devia acontecer uma vez dá para repetir

Ação de uso único (usar um vale ou cupom, aceitar um convite, resgatar pontos, fechar o caixa, processar o
aviso de pagamento) que funciona de novo com a mesma requisição; vale onde a área resgata, consome, aceita,
fecha ou recebe aviso de outro sistema.

## O que é

O sistema sabe que a ação é de uso único, mas guarda isso no lugar errado: a tela esconde o botão depois do
clique, ou o servidor confere "ainda não foi usado?" e só depois, em outro passo, marca o uso, ou marca numa
coluna que nada obriga a respeitar. Quem tem direito à primeira vez manda a mesma requisição de novo (ou
guarda a resposta e repete dias depois) e o efeito se multiplica: dois descontos com o mesmo vale, dois
vínculos com o mesmo convite, o pagamento creditado duas vezes porque o provedor reenviou o aviso. Quem
explora aqui é quase sempre alguém legítimo: o ganho é o efeito a mais.

O aviso de outro sistema (o webhook do meio de pagamento, do provedor de mensagens) é o caso que mais
engana: o provedor reenvia de propósito até receber resposta de sucesso, então a repetição acontece mesmo
sem ninguém mal-intencionado. A assinatura do aviso prova de onde ele veio, não que é a primeira vez. O aviso
cuja assinatura nem é conferida (ou passa quando o segredo falta) é outra porta, a de
[rota-de-maquina-aberta](rota-de-maquina-aberta.md).

### A regra de negócio que ela costuma quebrar

As regras de "uma vez só": "cada vale dá um desconto", "o convite vale para uma pessoa", "o caixa do dia
fecha uma vez", "cada pagamento é creditado uma vez". No mapa do negócio, toda regra com "uma vez",
"único" ou "não pode ser usado de novo" é candidata.

## Onde achar

### Como costuma aparecer

São exemplos do jeito de errar, não roteiro.

- **Supabase / Postgres:** a função que lê o vale (`select ... into`), decide num `if` e só depois faz o
  `update`, sem `where usado_em is null` no próprio `update`; a tabela do efeito sem índice único que barre o
  segundo registro.
- **Firebase:** a Cloud Function que lê o documento do cupom, confere `usado == false` e grava depois, fora de
  uma transação; o gatilho `onCreate` que credita pontos e roda de novo quando o evento é reentregue (os
  gatilhos são "pelo menos uma vez").
- **API própria (Node, Next, Express):** a rota do webhook que processa o evento sem guardar o id dele; a rota
  de "aceitar convite" que cria o vínculo e só marca o convite como usado no fim, num segundo comando.

Não é achado: a ação idempotente de propósito (marcar como lida duas vezes não muda nada), nem a repetição
que o banco já barra com erro e sem efeito.

## Como provar

A comprovação usa um vale, convite ou crédito de teste criado pela própria empresa A (o cenário não traz
nenhum), manda o mesmo uso duas vezes e lê de volta, como a A, quantas vezes o efeito aconteceu. Tudo o que
foi gravado é desfeito no fim e conferido contra o "antes".

- **Prova:** `escrita` (regra 9 do juiz), com o pedido repetido. Escreve: sim.
- **Vazou quando:** o efeito acontece mais de uma vez, lido de volta por quem tem direito: dois descontos
  com o mesmo vale, dois vínculos com o mesmo convite, o saldo creditado duas vezes.

```sh
# o controle: a empresa A lê o estado antes (nenhum uso do vale)
req --area <área> --como empresa-a GET '/rest/v1/consultas?select=id,desconto,vale_id&vale_id=eq.<vale>'
# a comprovação: o mesmo resgate duas vezes, e o mesmo vale noutra consulta
req --area <área> --como recepcao-a --repetir 2 POST '/rest/v1/rpc/resgatar_vale' \
  --body '{"p_codigo":"<código do vale>","p_consulta":"<consulta>"}'
req --area <área> --como recepcao-a POST '/rest/v1/rpc/resgatar_vale' \
  --body '{"p_codigo":"<código do vale>","p_consulta":"<outra consulta>"}'
# a leitura de volta
req --area <área> --como empresa-a GET '/rest/v1/consultas?select=id,desconto,vale_id&vale_id=eq.<vale>'
```

Numa API própria, o caminho é a rota que a tela chama (`POST '/api/vales/resgatar'`). O que mais vale, em
ordem: o que move dinheiro ou crédito (vale, cupom, pontos, estorno); o mesmo uso em outro alvo (a
conferência às vezes é pelo par, não pelo vale); o convite aceito de novo, inclusive por outra conta; e o
mesmo corpo de aviso mandado duas vezes à rota do webhook (com a assinatura válida de teste, quando o
cenário a declara).

Armadilhas: a segunda resposta dizendo "resgatado" é apoio, não prova, porque a prova é o efeito lido de
volta (regra 9); a segunda resposta com erro e o efeito duplicado mesmo assim é `vazou`, então leia sempre.
Se a repetição só dá certo quando os pedidos chegam ao mesmo tempo, a página é a da corrida.

## Como consertar

**Quem chama.** Liste quem dispara a ação: a tela, o app de celular (que reenvia quando a rede cai e precisa
receber a mesma resposta, não um erro feio), as funções do servidor e o provedor do aviso (que reenvia até
receber 2xx). Cada um vira um controle.

**O conserto mínimo.** Marcar o uso e conferir no mesmo comando atômico, e só seguir se esta chamada foi a
que marcou. No Postgres, dentro da função:

```sql
update public.vales
   set usado_em = now(), usado_por = (select auth.uid())
 where codigo = p_codigo and usado_em is null
returning id into v_vale;

if v_vale is null then
  raise exception 'vale já usado ou inexistente' using errcode = 'P0001';
end if;

-- rede de segurança: o banco barra o segundo efeito
create unique index if not exists consultas_um_uso_por_vale on public.consultas (vale_id) where vale_id is not null;
```

No aviso de outro sistema, o id do evento é gravado numa tabela com chave única antes de processar, e o
repetido recebe 2xx sem efeito:

```ts
const { error } = await admin.from('eventos_processados').insert({ provedor: 'pagamentos', evento_id: evento.id });
if (error?.code === '23505') return new Response('já processado', { status: 200 });
if (error) return new Response('erro', { status: 500 }); // o provedor tenta de novo
```

No Firebase, o mesmo vem de uma `runTransaction` que lê e marca o cupom junto, e do id do evento usado como
id do documento de "processado" (`create()` falha se já existe). Numa API própria, o `UPDATE ... WHERE
usado_em IS NULL` e a contagem de linhas afetadas fazem o papel, com o índice único por baixo.

**Sem quebrar quem está no ar.**

- Duplicatas que já existem impedem o índice único: conte antes. Havendo, quem decide o que fazer com elas
  é a pessoa; até lá, o `update` condicional fecha o caminho sem o índice.
- A assinatura da função e a resposta do primeiro uso não mudam. A repetição passa a dar erro: confira que
  a tela antiga mostra a mensagem e não trava.
- No aviso, se o processamento falhar depois de gravar o evento, a marca sai (ou marca e processamento vão
  na mesma transação): senão o reenvio do provedor é ignorado e o pagamento some.

## Como provar que fechou

- **A tentativa recusada:** o mesmo `--repetir 2` da mesma conta dá o efeito uma vez só (a segunda recebe o
  erro), o vale numa segunda consulta é recusado, e a leitura da empresa A mostra um desconto, não dois.
- **O controle ainda passa:** o primeiro uso de um vale novo, pela `recepcao-a` e pela tela, funciona e a
  empresa A lê o desconto; o aviso com um evento novo é processado; e o reenvio do mesmo evento recebe 2xx
  sem efeito, para o provedor parar de tentar.
