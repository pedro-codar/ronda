# O servidor com acesso total confia na empresa que veio no pedido

Código de servidor que roda com acesso total ao banco (passa por cima de toda regra de acesso) e decide a
empresa, o usuário ou o registro pelo corpo ou pela URL; vale onde a área chama função ou rota do servidor.

## O que é

Muito sistema tem um pedaço de servidor que roda com a chave de administrador: lê e grava qualquer dado de
qualquer empresa, e a regra de acesso do banco não vale para ele. A partir daí, toda a separação entre os
clientes passa a ser o código dessa função. A vulnerabilidade é ela tirar a empresa ou o registro do
próprio pedido ("me dê os pacientes da clínica X") e consultar com o acesso total, sem conferir que quem
chama pertence à clínica X. A empresa B troca o id no corpo e recebe, ou altera, o dado da A.

Variantes do mesmo erro: a função que nem confere quem chama (a conferência do login foi desligada, ou ela
só pergunta "veio algum cabeçalho de autorização?", e a chave pública já é um token válido); a que confere
o login mas usa o id do pedido para buscar; e a função interna, feita para o agendador ou para outro
serviço, sem segredo próprio, que qualquer um consegue chamar (a rota que só máquinas deviam chamar tem página
própria: [rota-de-maquina-aberta](rota-de-maquina-aberta.md)).

A variante que mais engana é a **tarefa guardada para depois**: o pedido em que o servidor confia é uma linha
numa fila (a pendência de envio, o trabalho agendado, a mensagem na fila) que o próprio usuário consegue gravar.
Mais tarde, um robô de segundo plano lê a linha e age com o acesso da empresa gravada nela, num sistema externo
(o meio de pagamento, o provedor de mensagens, o sistema de gestão do cliente). Quem gravou não precisa do acesso
da outra empresa: o sistema age por ele, e o estrago acontece lá fora, onde ninguém olha.

Quando o valor em que o servidor confia não está no pedido nem numa tarefa, mas na configuração da própria
empresa (o documento fiscal, o login de integração, o caminho de arquivo que ela mesma gravou na própria linha),
é a classe vizinha, [valor-guardado-pelo-cliente](valor-guardado-pelo-cliente.md): a empresa que chama é a certa,
e o valor guardado é que aponta para a outra.

### A regra de negócio que ela costuma quebrar

As mesmas de [rls-ausente-ou-frouxo](rls-ausente-ou-frouxo.md), "cada empresa só vê e só mexe no que é
dela", agora pela porta do servidor; e as que só o servidor executa: "só a clínica emite o relatório dos
pacientes dela", "só o sistema reenvia o boleto", "a exportação da escola sai só para a escola", "só a loja
dispara a cobrança nos clientes dela".

## Onde achar

### Como costuma aparecer

São exemplos do jeito de errar, não roteiro: o equivalente no projeto pode ter outro nome e outra forma.

- **Supabase / Postgres:** a Edge Function que cria o cliente com `SUPABASE_SERVICE_ROLE_KEY` e faz
  `const { clinica_id } = await req.json()` antes de consultar; às vezes com `verify_jwt = false` no
  `config.toml` e nenhum `getUser`.
- **Firebase:** a Cloud Function (`onCall` ou `onRequest`) que usa o Admin SDK, que ignora as regras do
  Firestore, e busca `db.collection('clinicas').doc(data.clinicaId)` sem comparar com o
  `context.auth.uid`.
- **API própria (Node, Next, Express):** a rota ou Server Action que conecta ao banco com o usuário dono e
  faz `where clinica_id = req.body.clinicaId`, ou o endpoint interno (`/api/internal/...`) sem segredo.

O candidato forte tem as três coisas: acesso total, id de empresa ou registro vindo do pedido, e nenhuma
comparação desse id com o vínculo de quem chama. Não é achado: a função pública de propósito (o
formulário de contato, a página de agendamento aberta) que só lê o que é público. A função que confere o
papel e depois chama uma operação que o usuário também alcança direto é outra porta, a de trás, em
[papel-so-na-tela](papel-so-na-tela.md).

### A tarefa guardada para depois

Procure onde o sistema guarda trabalho para fazer mais tarde: a tabela de pendências que um agendador varre, a
fila (a do banco, uma fila de mensagens, um serviço de jobs), o documento cuja criação dispara um gatilho. Para
cada uma, três perguntas:

- **Quem pode gravar ali?** A tela grava direto, ou só uma função do servidor que confere quem pede?
- **De quem é a tarefa?** A empresa gravada na linha vem da sessão de quem gravou, ou do corpo do pedido? A
  regra de acesso confere a empresa na escrita, ou só na leitura?
- **O que cada tipo de tarefa faz com o conteúdo?** O robô usa um valor (o quanto cobrar ou estornar), um
  destino (o telefone, o e-mail, o endereço do aviso, a conta) ou um id (o registro a enviar, o cliente no
  sistema externo) que veio da linha, e age com o acesso da empresa da linha (o token da integração dela)?

Exemplos do jeito de errar:

- **Supabase / Postgres:** a tabela `envios_pendentes` com policy de insert `with check (auth.uid() is not
  null)`, varrida pelo `pg_cron`, que chama uma Edge Function com a chave de serviço; a função busca a
  integração da `clinica_id` da linha e envia.
- **Firebase:** a coleção `fila` com a regra `allow create: if request.auth != null`, e o gatilho
  `onDocumentCreated` que lê o `clinicaId` do documento e usa o token da integração daquela clínica.
- **API própria (Node, Next, Express):** a rota que põe na fila (BullMQ, Sidekiq, SQS) o `{ lojaId, destino,
  valor }` do corpo; o worker age com a credencial da `lojaId`.

Sem conferência de quem grava e com efeito num sistema externo, é forte candidato a crítico: a empresa dona nem
vê o que aconteceu. Não é achado: a fila que só o servidor grava, com a empresa lida da sessão de quem pediu.

## Como provar

A comprovação copia a chamada que a tela faz como a empresa A e a repete com a conta de teste da empresa B,
trocando só a empresa (depois só o id do registro, depois sem login). Tudo no sistema local da pessoa, com
as contas que o Ronda criou; o que for gravado é desfeito no fim.

- **Prova:** `leitura` (regras 1 a 4 do juiz); `escrita` quando a função grava (regra 9). Escreve: sim
  (toda função de servidor conta como escrita).
- **Vazou quando:** a marca da empresa A volta para a empresa B (ou sem login) pela mesma chamada que a A
  faz, ou a escrita da B muda o dado da A, lido depois pela A.

```sh
# o controle: a empresa A pede o próprio relatório
req --area <área> --como empresa-a POST /functions/v1/relatorio-pacientes --body '{"clinica_id":"{{empresa_a}}"}'
# a comprovação: a B pede o da A, depois o registro da A pelo id, depois sem login
req --area <área> --como empresa-b POST /functions/v1/relatorio-pacientes --body '{"clinica_id":"{{empresa_a}}"}'
req --area <área> --como empresa-b POST /functions/v1/detalhe-paciente --body '{"paciente_id":"{{paciente_a}}"}'
req --area <área> --como sem-login POST /functions/v1/relatorio-pacientes --body '{"clinica_id":"{{empresa_a}}"}'
```

Numa API própria, o caminho é a rota que a tela chama (`POST '/api/relatorios/pacientes'`). O que mais vale
tentar, em ordem: as funções que só leem (relatório, exportação, listagem), sem nada a desfazer; as que
gravam no registro da A, lidas depois pela A; o id pela URL em vez do corpo; e dois ids no mesmo pedido (o
da B onde a função confere, o da A onde ela usa).

Armadilhas: a função que devolve o que a empresa A do cenário não tem (um relatório de período vazio) dá
`inconclusivo`, então ajuste o pedido até o controle da A trazer o canário; e a função que fala com serviço
de fora (e-mail, mensagem, IA, cobrança) aceita uma chamada pontual, com aviso do `req`, e várias só com a
aprovação da pessoa.

Na tarefa guardada para depois, a prova é `escrita` e não dispara nada lá fora: no ambiente local, com o robô
parado (ou com a integração da empresa A de teste no modo de teste do provedor), a empresa B grava uma tarefa em
nome da A, de um tipo sem efeito externo ou com destino de teste; a leitura depois mostra a linha na fila em nome
da A (pela tela da A ou, se nenhuma conta lê a fila, uma leitura só de leitura no banco local), e a linha é
apagada antes de o robô rodar. Nunca deixe o robô executar a tarefa contra o sistema externo de verdade.

```sh
# a tarefa guardada para depois: a A grava a própria (o controle), a B grava uma em nome da A
req --area <área> --como empresa-a POST '/rest/v1/envios_pendentes' --body '{"clinica_id":"{{empresa_a}}","tipo":"teste"}'
req --area <área> --como empresa-b POST '/rest/v1/envios_pendentes' --body '{"clinica_id":"{{empresa_a}}","tipo":"teste"}'
```

## Como consertar

**Quem chama.** Liste quem chama a função: a tela (com o token de um usuário), as outras funções, o
agendador, os webhooks. Separe quem chama em nome de um usuário de quem chama de dentro do sistema.

**O conserto mínimo.** A empresa vem do vínculo de quem chama, lido pela sessão; o pedido só diz qual das
empresas dele. Numa Edge Function:

```ts
import { createClient } from 'npm:@supabase/supabase-js@2';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

Deno.serve(async (req) => {
  const token = req.headers.get('Authorization')?.replace(/^Bearer /, '') ?? '';
  const { data: { user } } = await admin.auth.getUser(token);
  if (!user) return new Response(JSON.stringify({ erro: 'entre de novo' }), { status: 401 });

  const { clinica_id } = await req.json();              // o mesmo corpo de antes
  const { data: vinculo } = await admin.from('vinculos').select('papel')
    .eq('usuario_id', user.id).eq('clinica_id', clinica_id).maybeSingle();
  if (!vinculo) return new Response(JSON.stringify({ erro: 'sem acesso a esta clínica' }), { status: 403 });

  const { data } = await admin.from('pacientes').select('id, nome').eq('clinica_id', clinica_id);
  return Response.json(data);
});
```

Quando a função não precisa do acesso total, é mais simples ainda: ela roda com o token de quem chama e a
regra do banco decide. Registro pelo id: busque o registro e confira a empresa DELE contra o vínculo, não a
que veio no corpo. Função interna: um segredo próprio no cabeçalho, comparado na entrada. No Firebase, a
Cloud Function lê o vínculo pelo `context.auth.uid` antes de usar o Admin SDK; numa API própria, a rota
pega a empresa do usuário da sessão (`req.usuario`) e não do corpo.

Na tarefa guardada para depois, o conserto é nas duas pontas. Quem grava: a empresa da linha vem da sessão (a
escrita passa por uma função que confere, ou a regra de acesso da fila confere a empresa na escrita). Quem
executa: o robô confere, na hora, que quem gravou ainda pertence à empresa da linha, e que o destino e o valor
são os permitidos para ela (o telefone de um cliente dela, o valor do pedido dela), em vez de confiar no que a
linha diz.

```sql
drop policy if exists "logado grava pendencia" on public.envios_pendentes;
create policy "a clínica grava só as próprias pendências" on public.envios_pendentes
  for insert to authenticated
  with check (clinica_id in (select public.minhas_clinicas()) and criado_por = (select auth.uid()));
```

No Firebase, a regra de `create` da fila compara o `clinicaId` com o vínculo de `request.auth.uid`; numa API
própria, a rota que enfileira tira a `lojaId` da sessão, e o worker relê o vínculo de quem criou antes de agir.

**Sem quebrar quem está no ar.**

- Mantenha o mesmo corpo e a mesma resposta: a tela publicada continua mandando `clinica_id`, e para quem
  tem vínculo nada muda.
- O segredo interno precisa estar no ambiente da função e em quem a chama antes da versão que o exige;
  publique os dois juntos, e diga no achado que a produção precisa do segredo configurado.

## Como provar que fechou

- **A tentativa recusada:** a mesma chamada da empresa B com `"clinica_id":"{{empresa_a}}"` (e com o
  `paciente_id` da A) recebe 403, sem o canário; a sem login recebe 401; a escrita da B não muda nada que a
  A lê; a tarefa gravada pela B em nome da A é recusada, e nenhuma linha dela chega à fila.
- **O controle ainda passa:** a empresa A, pela mesma chamada, recebe o canário; a recepção da A, com
  vínculo, também; cada chamador interno (o agendador, a outra função, com o segredo) continua
  funcionando; e a tarefa gravada pela própria A entra na fila e o robô a executa (no modo de teste do
  provedor).
