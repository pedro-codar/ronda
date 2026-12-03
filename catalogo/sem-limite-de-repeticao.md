# Repetição sem limite (força bruta e ação cara)

Login, código, token ou PIN que aceitam tentativas sem fim, ou ação que custa dinheiro ou atinge um terceiro
(e-mail, mensagem, IA, nota fiscal, frete) repetida sem limite; vale no login, em "esqueci a senha", em
convite, reenvio e em toda função ou Edge Function que confere segredo curto ou chama serviço pago.

## O que é

Duas faces do mesmo defeito: o servidor não conta quantas vezes a mesma coisa foi pedida. Na força bruta,
quem ataca testa senhas, códigos de seis dígitos ou tokens curtos até acertar e entra na conta ou no
convite dos outros. Na ação cara, cada pedido custa ao dono do sistema (a mensagem enviada, a chamada à IA,
a nota emitida) ou bombardeia uma pessoa de verdade com e-mails e mensagens: quem ataca não ganha dado,
mas gasta o dinheiro da empresa ou queima o domínio de e-mail dela. No Supabase, o Auth tem limites
próprios (`[auth.rate_limit]` no `supabase/config.toml`), mas as funções do banco e as Edge Functions não
têm nenhum: o limite, se existe, é o código do projeto que faz.

## Onde achar

No `supabase/config.toml`: a seção `[auth.rate_limit]` (`sign_in_sign_ups`, `token_verifications`,
`email_sent`, `sms_sent`); sem ela vale o padrão do Supabase. Confira também se o limite chega ao Auth
local (`docker inspect` do contêiner `supabase_auth_<project_id>` e as variáveis `GOTRUE_RATE_LIMIT_*`):
sem elas, o local não limita e o veredito vem com uma dúvida de produção.

```sql
-- funções que conferem segredo curto e que o anon ou o logado executam
select p.proname, pg_get_function_identity_arguments(p.oid) as args,
       has_function_privilege('anon', p.oid, 'execute') as anon
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))
   and pg_get_function_identity_arguments(p.oid) ~* '(codigo|code|token|pin|senha|password|otp|chave)'
 order by 3 desc, 1;
```

```sh
# Edge Functions que falam com serviço pago e se contam envios
grep -lE "fetch\(|resend|twilio|openai|anthropic|sendgrid|api\.whatsapp|graph\.facebook" supabase/functions/*/index.ts
grep -nE "rate|limit|throttle|cooldown|count|ultimo_envio" supabase/functions/<nome>/index.ts
grep -rn "functions.invoke('<nome>'" src
```

Não é achado: o limite que já existe e é baixo para o espaço do segredo (seis dígitos, cinco tentativas
por código), nem o envio só ao próprio usuário logado com limite por conta.

## Como provar

- **Prova:** `limite` (regra 8 do juiz). Escreve: sim (todo pedido ao Auth e toda Edge conta como escrita).
- **Vazou quando:** nenhuma das N tentativas foi barrada (sem 429, sem erro de limite no corpo) e N passa
  do limite do `[auth.rate_limit]` do projeto (ou do padrão do Supabase) ou do limite que o código declara.

```sh
# força bruta no login: senha errada, N acima do limite configurado
req --area <área> --como sem-login --repetir 40 POST '/auth/v1/token?grant_type=password' \
  --body '{"email":"{{email_a}}","password":"senha-errada-de-proposito"}'
# código curto conferido por função do banco
req --area <área> --como sem-login --repetir 40 POST '/rest/v1/rpc/conferir_codigo_do_convite' \
  --body '{"p_codigo":"000000"}'
```

Variações, em ordem de valor:

1. Código, PIN ou token de link conferido por função ou Edge: o valor do achado é o tamanho do espaço
   (seis dígitos sem limite caem em horas). Diga no achado o espaço e o ritmo que a evidência mostrou.
2. "Esqueci a senha" pelo Auth: o e-mail cai na caixa local do Supabase e nada sai da máquina.
   `req --area <área> --como sem-login --repetir 10 POST /auth/v1/recover --body '{"email":"{{email_a}}"}'`.
3. Função do banco que só enfileira o envio: o `--repetir` nela prova a falta de limite sem mandar nada.
4. Edge Function paga: leia o código antes (conta por usuário, por empresa, por destinatário?). Uma chamada
   pontual pode, com aviso; o `--repetir` contra serviço de fora o `req` só manda com a aprovação do dia
   (`aprovar lote`), no mínimo que prova, e para endereço de teste, nunca de gente de verdade.

Armadilhas: o `--repetir` queima o limite do IP local por alguns minutos (rode por último, ou o resto da
rodada recebe 429 e parece protegido); o 200 com erro de limite no corpo é recusa (regra 5); N abaixo do
limite configurado não prova nada.

## Como consertar

**Quem chama.** Liste quem faz o pedido legítimo e quantas vezes: a tela (`grep` pelo nome da RPC ou da
Edge), o app de celular (que pode reenviar sozinho quando a rede cai), o agendador (`cron.job`) e as outras
Edges. O limite precisa caber no uso normal de todos eles com folga.

**O conserto mínimo.** No Auth, o limite é configuração, numa linha do `supabase/config.toml` (na
produção, o mesmo valor no painel):

```toml
[auth.rate_limit]
sign_in_sign_ups = 30      # por 5 minutos, por IP
token_verifications = 30   # códigos e links do Auth, por 5 minutos, por IP
email_sent = 4             # por hora
```

Fora do Auth, uma tabela de contagem e uma função que conta por chave e janela, chamada no começo da RPC
ou da Edge:

```sql
create table if not exists public.limite_de_tentativas (
  chave text not null,
  janela timestamptz not null,
  tentativas int not null default 0,
  primary key (chave, janela)
);
alter table public.limite_de_tentativas enable row level security;  -- sem policy: ninguém pela API
revoke all on table public.limite_de_tentativas from anon, authenticated;

create or replace function public.contar_tentativa(p_chave text, p_maximo int, p_janela interval)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_segundos double precision := extract(epoch from p_janela);
  v_janela timestamptz := to_timestamp(floor(extract(epoch from now()) / v_segundos) * v_segundos);
  v_total int;
begin
  insert into public.limite_de_tentativas as l (chave, janela, tentativas)
  values (p_chave, v_janela, 1)
  on conflict (chave, janela) do update set tentativas = l.tentativas + 1
  returning l.tentativas into v_total;
  return v_total <= p_maximo;
end
$$;
revoke execute on function public.contar_tentativa(text, int, interval) from public, anon, authenticated;
```

Dentro da função `SECURITY DEFINER` que confere o código, a chave é o alvo e não quem pede (quem ataca
troca de conta): `if not public.contar_tentativa('convite:' || p_convite::text, 5, interval '15 minutes')
then return false; end if;`. Na Edge, com o cliente de serviço:

```ts
const { data: permitido, error } = await admin.rpc('contar_tentativa', {
  p_chave: `lembrete:${usuario.id}`,
  p_maximo: 20,
  p_janela: '1 hour',
});
if (error || !permitido) {
  return new Response(JSON.stringify({ erro: 'muitas tentativas, tente mais tarde' }), {
    status: 429,
    headers: { 'Content-Type': 'application/json' },
  });
}
```

**Sem quebrar quem está no ar.**

- A contagem roda na mesma transação da função: se ela termina em exceção quando o código está errado, a
  contagem volta junto e o limite nunca chega. A função que confere devolve falso (ou o erro no corpo), não
  `raise exception`.
- O limite é folgado: várias vezes o uso normal medido no "Quem chama". O app antigo trata o 429 como um
  erro qualquer e mostra a mensagem genérica; o formato da resposta de sucesso não muda.
- A tabela cresce: apague as janelas velhas pelo agendador (`cron.job`).

## Como provar que fechou

- **O ataque recusado:** o mesmo `--repetir` do atacante agora recebe 429 (ou o erro de limite no corpo)
  depois do limite, e o código certo mandado depois do limite também é recusado até a janela passar.
- **O controle ainda passa:** dentro do limite, o pedido legítimo funciona: a `empresa-a` entra com
  `{{senha_a}}` (`req --area <área> --como sem-login POST '/auth/v1/token?grant_type=password'
  --body '{"email":"{{email_a}}","password":"{{senha_a}}"}'`), o convite certo é aceito na primeira
  tentativa, e cada caminho do "Quem chama" (a tela, o app, o agendador) segue sem 429 no uso normal.
