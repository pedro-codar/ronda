# A rota que só máquinas deviam chamar aceita qualquer um

O aviso de outro sistema (webhook) ou o robô chamado pelo agendador confere um segredo que pode faltar, que não
é conferido de verdade, ou que é o mesmo que vai ao navegador; vale onde a área recebe avisos de fora ou tem
rotina agendada.

## O que é

Algumas rotas existem só para máquinas: o aviso do meio de pagamento ou do provedor de mensagens, e o robô que o
agendador chama de hora em hora (o lembrete, a cobrança, o resumo do dia). Elas não têm usuário logado, então a
única porta é um segredo combinado entre as duas máquinas. A vulnerabilidade é essa porta abrir sozinha: a
conferência deixa passar quando o segredo não está configurado (pensada para o período de testes, e o sistema
vai ao ar sem ele), ou o "segredo" do agendador é a chave pública do sistema, a mesma que vai ao navegador. Aí
qualquer pessoa dispara o robô a qualquer hora (gasta a cota de plataformas pagas, manda mensagens repetidas) ou
forja o aviso ("o pagamento foi aprovado").

As variantes do mesmo erro: `if (segredo && recebido !== segredo)`, que passa quando a variável falta; a
assinatura do aviso que não é conferida (só a presença do cabeçalho) ou é conferida sobre o corpo já
reinterpretado, e não o corpo bruto; a comparação com `===`, que não é em tempo constante e deixa medir o segredo
aos poucos; e o robô que também ficou exposto como rota "para rodar na mão". O aviso legítimo repetido (o
provedor reenvia até receber resposta) é outra classe, [acao-unica-repetida](acao-unica-repetida.md): a
assinatura prova de onde o aviso veio, não que é a primeira vez. A rota que nem pede segredo é
[sem-autenticacao](sem-autenticacao.md); a função interna que confia na empresa do corpo,
[edge-confia-no-pedido](edge-confia-no-pedido.md). O aviso forjado de "pagamento aprovado" é o caminho que
quem ataca tenta primeiro para ganhar o plano sem pagar; o plano liberado antes do aviso (o checkout que grava o
plano ao abrir) é [acesso-antes-do-pagamento](acesso-antes-do-pagamento.md).

### A regra de negócio que ela costuma quebrar

As regras do que só o sistema faz: "só o meio de pagamento confirma um pagamento", "o lembrete sai uma vez por
consulta", "a cobrança automática roda uma vez por dia", "só o sistema gasta a cota do provedor pago". No mapa
do negócio, toda regra que depende de um aviso de fora ou de uma rotina agendada é candidata.

## Onde achar

### Como costuma aparecer

São exemplos do jeito de errar, não roteiro: o equivalente no projeto pode ter outro nome e outra forma.

- **Supabase / Postgres:** a Edge Function do aviso com `verify_jwt = false` (o provedor não tem token, e isso
  está certo) e `if (segredo && req.headers.get('x-assinatura') !== segredo)`; o `pg_cron` que chama a Edge
  Function do robô por `net.http_post` com a chave `anon` no `Authorization`, e a função que só confere que veio
  um `Authorization`.
- **Firebase:** a `onRequest` do aviso que confere a assinatura só `if (process.env.SEGREDO)`; a função agendada
  que também foi publicada como `onRequest` para "rodar na mão".
- **API própria (Node, Next, Express):** a rota `POST /webhooks/pagamento` que só confere a presença de
  `x-signature`, ou que compara com `===`; o `/api/cron/cobrar` protegido por uma variável `NEXT_PUBLIC_...` (que
  vai ao navegador); a rota do cron que não confere o segredo do agendador da hospedagem.

Como olhar: procure as conferências que retornam "passa" quando o segredo está vazio, e descubra com que
credencial o agendador chama cada robô (a chave que está no agendamento, na configuração da hospedagem) e se ela
vai ao navegador. Para cada aviso, veja se a assinatura é conferida pela biblioteca do provedor, sobre o corpo
bruto.

**Todas, não uma amostra.** Sistema com agendador costuma ter dezenas de robôs, e quem ataca chama todos, um por
um, com corpo vazio. Liste pelo código TODA rota e toda função que atende sem usuário logado (os avisos, os robôs
do agendador, as funções com a conferência do login desligada, as rotas "internas"), cada uma numa linha, e dê a
cada uma a sua nota: **pública de propósito** (o mapa do negócio diz por quê, e ela só lê o que é público ou grava
o que qualquer um pode), **máquina com segredo** (diga qual segredo e onde ele é conferido) ou **vulnerável**
(vira achado). Nenhuma fica sem nota, e nenhuma sai da lista por parecer inofensiva pelo nome: o robô "de limpeza"
também apaga. A lista inteira vai para as partes (`partes.json`), uma parte por rota, e o fechar da rodada cobra
cada uma.

Não é achado: o aviso conferido pela biblioteca oficial do provedor, que recusa sem segredo; o robô chamado só
por dentro (o gatilho do banco, a função agendada sem rota pública); e a rota pública de propósito, que só lê o
que é público e tem limite.

## Como provar

A comprovação chama o robô como quem não tem conta (sem credencial nenhuma, ou só com a chave pública do app) e
vê se ele roda. Só um robô que só lê (o resumo, a contagem, o relatório), uma vez; nunca o que manda mensagem,
cobra ou gasta cota paga. No aviso, só no ambiente local da pessoa, com um pedido de teste da empresa A, e o
pedido volta ao "antes" no fim.

- **Prova:** `leitura` (regras 1 a 4 do juiz): o controle é o caminho legítimo (a chamada como o agendador ou o
  provedor a faz, com o segredo de verdade, no ambiente local) e a tentativa é a mesma chamada sem ele; `escrita`
  no aviso que grava (regra 9). Escreve: só no aviso.
- **Vazou quando:** o robô roda para quem chamou sem segredo (ou com a chave que vai ao navegador) e devolve o
  mesmo resultado que a chamada legítima; ou o aviso sem assinatura válida muda o pedido de teste da A, lido
  depois pela A.

```sh
# o controle: o robô, chamado como o agendador chama (com o segredo dele, no ambiente local), roda
req --area <área> --como agendador POST '/functions/v1/resumo-diario' --body '{}'
# a comprovação: a mesma chamada por quem não tem conta, só com a chave pública do app
req --area <área> --como sem-login POST '/functions/v1/resumo-diario' --body '{}'
# o aviso: um evento sem assinatura válida sobre o pedido de teste da A, e a leitura da A depois
req --area <área> --como sem-login POST '/functions/v1/aviso-pagamento' --body '{"tipo":"pagamento.aprovado","pedido":"<pedido de teste da A>"}'
req --area <área> --como empresa-a GET '/rest/v1/pedidos?id=eq.<pedido de teste da A>&select=situacao'
```

`--como agendador` é a chamada com a credencial que o agendador usa. Numa API própria, o caminho é a rota
(`POST '/api/cron/resumo'`, `POST '/webhooks/pagamento'`).

Armadilhas: o segredo pode estar configurado no ambiente local e faltar no ar (é configuração do painel da
hospedagem): o trecho que passa sem segredo é achado pelo código, e o achado diz que vale conferir a variável no
ar. A comparação que não é em tempo constante não se comprova por requisição: é `confirmada` pelo trecho, de
gravidade baixa sozinha. O robô que só tem efeito externo fica `suspeita forte`, com o trecho e o motivo, em vez
de ser disparado.

## Como consertar

**Quem chama.** Liste cada provedor que manda aviso (e o segredo com que ele assina), cada agendamento que chama
um robô (e a credencial que usa) e quem mais chama o robô (o botão "rodar agora" da equipe). Cada um vira um
controle.

**O conserto mínimo.** Sem segredo configurado, recusa; o segredo é comparado em tempo constante; e o agendador
tem um segredo próprio, que não vai ao navegador. Num robô em TypeScript:

```ts
import { timingSafeEqual } from 'node:crypto';

function segredoConfere(recebido: string | null, esperado: string | undefined): boolean {
  if (!esperado) return false; // sem segredo configurado, ninguém passa
  const a = Buffer.from(recebido ?? '');
  const b = Buffer.from(esperado);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(req: Request) {
  if (!segredoConfere(req.headers.get('x-segredo-do-agendador'), process.env.SEGREDO_DO_AGENDADOR)) {
    return new Response('não autorizado', { status: 401 });
  }
  // ... o trabalho do robô, como antes
}
```

No aviso, a assinatura é conferida pela biblioteca do provedor, sobre o corpo bruto, e falta de segredo é
recusa. No Supabase, o `pg_cron` manda o segredo do agendador guardado no Vault, num cabeçalho próprio, e a Edge
Function o confere como acima:

```sql
select cron.schedule('resumo-diario', '0 6 * * *', $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'url_do_projeto') || '/functions/v1/resumo-diario',
    headers := jsonb_build_object('x-segredo-do-agendador',
      (select decrypted_secret from vault.decrypted_secrets where name = 'segredo_do_agendador'))
  );
$$);
```

No Firebase, a função agendada fica só como `onSchedule` (sem rota), e o aviso confere a assinatura antes de
tudo; numa API própria, o middleware da rota do cron faz a mesma comparação.

**Sem quebrar quem está no ar.**

- O segredo precisa estar configurado no ar, no agendador e no provedor ANTES da versão que recusa sem ele: senão
  o aviso de verdade passa a receber 401 e o pagamento confirmado não chega. Publique nessa ordem, e confira o
  registro do robô e do provedor logo depois.
- O provedor reenvia o aviso recusado por um tempo; se algum foi recusado na troca, ele volta sozinho, ou dá para
  pedir o reenvio no painel do provedor.
- O desfazer é voltar à versão anterior da função; o segredo novo pode ficar.

## Como provar que fechou

- **A tentativa recusada:** a chamada sem credencial e a com a chave pública recebem 401 e o robô não roda; o
  aviso sem assinatura válida recebe 401 e o pedido de teste da A não muda; no ambiente local, com o segredo
  vazio, tudo é recusado.
- **O controle ainda passa:** o agendador, com o segredo próprio, roda o robô e recebe o mesmo resultado de antes;
  o aviso de teste assinado pelo provedor é processado e o pedido de teste da A muda como devia.
