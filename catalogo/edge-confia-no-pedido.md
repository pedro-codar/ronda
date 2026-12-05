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
serviço, sem segredo próprio, que qualquer um consegue chamar.

### A regra de negócio que ela costuma quebrar

As mesmas de [rls-ausente-ou-frouxo](rls-ausente-ou-frouxo.md), "cada empresa só vê e só mexe no que é
dela", agora pela porta do servidor; e as que só o servidor executa: "só a clínica emite o relatório dos
pacientes dela", "só o sistema reenvia o boleto", "a exportação da escola sai só para a escola".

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

**Sem quebrar quem está no ar.**

- Mantenha o mesmo corpo e a mesma resposta: a tela publicada continua mandando `clinica_id`, e para quem
  tem vínculo nada muda.
- O segredo interno precisa estar no ambiente da função e em quem a chama antes da versão que o exige;
  publique os dois juntos, e diga no achado que a produção precisa do segredo configurado.

## Como provar que fechou

- **A tentativa recusada:** a mesma chamada da empresa B com `"clinica_id":"{{empresa_a}}"` (e com o
  `paciente_id` da A) recebe 403, sem o canário; a sem login recebe 401; a escrita da B não muda nada que a
  A lê.
- **O controle ainda passa:** a empresa A, pela mesma chamada, recebe o canário; a recepção da A, com
  vínculo, também; e cada chamador interno (o agendador, a outra função, com o segredo) continua
  funcionando.
