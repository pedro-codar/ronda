# Edge Function com a chave de serviço que confia na empresa do pedido

Edge Function que usa a chave de serviço (passa por cima de todo RLS) e decide a empresa, o usuário ou o
objeto pelo corpo ou pela URL; vale onde a área chama Edge Function.

## O que é

A Edge Function roda no servidor e, com `SUPABASE_SERVICE_ROLE_KEY`, lê e grava qualquer linha de qualquer
empresa: o RLS não vale para ela. Toda a separação passa a ser o código da função. O furo é ela tirar a
empresa ou o objeto do pedido (`const { clinica_id } = await req.json()`) e consultar com a chave de
serviço sem conferir que quem chama pertence àquela empresa. Às vezes ela nem confere quem chama:
`verify_jwt = false` no `config.toml` e nenhum `getUser`; ou confere só que há um `Authorization`, e a
chave pública já é um JWT válido. A empresa B troca o id no corpo e recebe, ou altera, o dado da A.
A função interna, feita para o agendador ou para outra função, sem segredo próprio, é a mesma porta.

## Onde achar

```sh
# funções que usam a chave de serviço
grep -rlE "SERVICE_ROLE|service_role" supabase/functions --include=*.ts
# de onde cada uma tira a empresa e o objeto: corpo/URL (suspeito) × sessão
grep -nE "req\.json\(\)|searchParams|clinica_id|empresa_id|user_id|usuario_id" supabase/functions/<nome>/index.ts
grep -nE "auth\.getUser|getClaims|Authorization" supabase/functions/<nome>/index.ts
# quem pula a conferência do token na entrada
grep -nE "^\[functions\.|verify_jwt" supabase/config.toml
```

Na tela: `grep -rn "functions.invoke('<nome>'" src` mostra o corpo que o app manda, que é o pedido a
copiar. Lembre do código compartilhado (`supabase/functions/_shared/`): a conferência pode estar num
módulo que só algumas funções importam.

O candidato forte tem as três coisas: chave de serviço, id de empresa ou objeto vindo do pedido, e nenhuma
comparação desse id com o vínculo de quem chama. Não é achado: a função pública de propósito (o
formulário de contato, a página de agendamento aberta) que só lê o que é público.

## Como provar

- **Prova:** `leitura` (regras 1 a 4 do juiz); `escrita` quando a função grava (regra 9). Escreve: sim
  (toda Edge Function conta como escrita).
- **Vazou quando:** a marca da empresa A volta para a empresa B (ou sem login) pela mesma chamada que a A
  faz, ou a escrita da B muda o dado da A, lido depois pela A.

Copie a chamada que a tela faz e troque só a empresa; depois só o id do objeto; depois tire o login:

```sh
req --area <área> --como empresa-a POST /functions/v1/relatorio-pacientes --body '{"clinica_id":"{{empresa_a}}"}'
req --area <área> --como empresa-b POST /functions/v1/relatorio-pacientes --body '{"clinica_id":"{{empresa_a}}"}'
req --area <área> --como empresa-b POST /functions/v1/detalhe-paciente --body '{"paciente_id":"{{paciente_a}}"}'
req --area <área> --como sem-login POST /functions/v1/relatorio-pacientes --body '{"clinica_id":"{{empresa_a}}"}'
```

Variações, em ordem de valor:

1. As que só leem (`get-*`, `listar-*`, relatório, exportação): provam sem nada a desfazer.
2. As que gravam no objeto da A (atualizar, cancelar, reenviar): leia como a A depois e desfaça.
3. O id pela URL (`?clinica_id=`) em vez do corpo, e dois ids no corpo (o da B onde a função confere, o da
   A onde ela usa).

Armadilhas:

- **Inconclusivo:** a função devolve o que a empresa A do cenário não tem (um relatório de um período sem
  dados). Ajuste o pedido até o controle da A trazer o canário.
- Função que fala com serviço de fora (e-mail, mensagem, IA, cobrança): uma chamada pontual pode, e o
  `req` avisa; várias, só com a aprovação da pessoa.

## Como consertar

**Quem chama.** `grep -rn "functions.invoke('<nome>'" src` e, nas outras funções, `grep -rn "functions/v1/<nome>"
supabase/functions`; no banco, o agendador e o `pg_net` (`select jobname, command from cron.job`). Separe
quem chama com o token de um usuário (a tela) de quem chama de dentro (o agendador, outra Edge).

**O conserto mínimo.** A empresa vem do vínculo de quem chama; o pedido só diz qual das empresas dele.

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

Quando a função não precisa passar por cima do RLS, é mais simples ainda: crie o cliente com o token de
quem chama e deixe o RLS decidir (`createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: {
headers: { Authorization: req.headers.get('Authorization')! } } })`). Objeto pelo id: busque o objeto e
confira a empresa DELE contra o vínculo, não a empresa que veio no corpo. Função interna: um segredo
próprio no cabeçalho, comparado na entrada, e `verify_jwt` de volta a `true` quando ninguém de fora chama.

```ts
if (req.headers.get('x-segredo-interno') !== Deno.env.get('SEGREDO_INTERNO')) {
  return new Response('proibido', { status: 403 });
}
```

**Sem quebrar quem está no ar.**

- Mantenha o mesmo corpo e a mesma resposta: a tela publicada continua mandando `clinica_id`, e para quem
  tem vínculo nada muda.
- O segredo interno precisa estar no ambiente das funções e em quem chama (o `cron.job`, a outra Edge)
  antes da versão que o exige; publique os dois juntos, e diga no achado que a produção precisa do segredo
  configurado (`supabase secrets set`).

## Como provar que fechou

- **O ataque recusado:** a mesma chamada da empresa B com `"clinica_id":"{{empresa_a}}"` (e com o
  `paciente_id` da A) recebe 403, sem o canário; a sem login recebe 401; a escrita da B não muda nada que
  a A lê.
- **O controle ainda passa:** a empresa A, pela mesma chamada, recebe o canário; a recepção da A, com
  vínculo, também; e cada chamador interno (o agendador, a outra Edge, com o segredo) continua
  funcionando.
