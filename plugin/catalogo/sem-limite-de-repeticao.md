# O sistema não conta quantas vezes a mesma coisa é pedida

Senha, código, token ou PIN que aceitam tentativas sem fim, ou ação que custa dinheiro ou atinge uma pessoa
(e-mail, mensagem, IA, nota fiscal) repetida sem teto; vale no login, em "esqueci a senha", em convite, em
reenvio e em toda função que confere segredo curto ou chama serviço pago.

## O que é

O servidor responde a cada pedido como se fosse o primeiro: não sabe quantas vezes aquela conta, aquele
alvo ou aquele endereço já pediu a mesma coisa. Isso tem duas faces. Na adivinhação, quem explora testa
senhas, códigos de seis dígitos ou tokens curtos até acertar e entra na conta ou no convite de outra
pessoa. Na ação cara, cada pedido custa ao dono do sistema (a mensagem enviada, a chamada à IA, a nota
emitida) ou bombardeia uma pessoa de verdade com e-mails e mensagens: ninguém ganha dado, mas a empresa
paga a conta ou tem o domínio de e-mail queimado.

O provedor de login costuma trazer limites próprios para o que é dele (login, código, e-mail de recuperação),
e é fácil achar que isso cobre o resto. Não cobre: a função que confere o código do convite, a rota que
manda o lembrete e a chamada à IA só têm o limite que o código do projeto fizer. O atendente com IA que,
além de custar, faz o que a conversa pede é [atendente-com-ia](atendente-com-ia.md).

Três casos que costumam escapar:

- **O cupom e o código promocional** são um segredo curto que se adivinha: palavras e números da campanha
  (`BEMVINDO10`, `NATAL50`). A rota que aplica o cupom precisa de limite por conta, por empresa e por endereço,
  como a de senha; sem ele, quem ataca testa centenas por minuto até acertar um. E, como regra de negócio a
  conferir no mapa: cupom ativo sem validade e sem teto de uso (desconto alto, vale para sempre, para quantos
  quiserem) transforma o acerto num prejuízo sem fim.
- **O cadastro aberto a robôs:** quem ataca cria contas por programa, às dezenas, para ter várias "empresas" de
  teste contra o sistema (e para repetir o que tem limite por conta). Os sinais: sem captcha nem prova de que é
  gente, sem filtro de e-mail descartável, sem limite de cadastro por endereço, e a confirmação de e-mail que
  chega e se clica em segundos (o e-mail descartável lê o link sozinho). Sozinho, o cadastro aberto é `baixo`;
  ele multiplica todo o resto.
- **O teto de custo que é um só para todos os clientes:** o limite diário de um serviço pago (a IA, as mensagens),
  ou o número de trabalhos ao mesmo tempo, conferido no total do sistema, e não por cliente. Um cliente (ou quem
  ataca, com uma conta nova) esgota o teto, e todos os outros perdem a função até o dia virar. O conserto é o
  teto por cliente (por empresa, por conta), com o global só como rede.

E o limite que mora no painel do provedor (o de senha, o de cadastro, o captcha do login) não conta como "no
ar" só porque o `config.toml` (ou o equivalente) do repositório tem o valor: esse arquivo é o do ambiente local.
Sem ter visto o que está no ar (a leitura do provedor, a resposta do sistema publicado, ou a pessoa olhando o
painel), a parte sai `nao-deu-para-ver`, com a conexão que resolveria (regra 13 do juiz).

### A regra de negócio que ela costuma quebrar

As regras de custo e de sossego: "a clínica paga por mensagem enviada e não pode ser surpreendida na
conta do provedor", "o paciente recebe no máximo um lembrete por consulta", "o plano gratuito tem tantas
análises por mês", "o uso de uma clínica não tira a função das outras". As do dinheiro: "o cupom de campanha
vale até o fim da campanha e para tantos usos". E a regra implícita de toda conta: "só entra quem sabe a senha
ou recebeu o código".

## Onde achar

### Como costuma aparecer

São exemplos do jeito de errar, não roteiro.

- **Supabase / Postgres:** o limite do Auth configurado frouxo (ou sem chegar ao ambiente local) no
  `[auth.rate_limit]` do `supabase/config.toml`; a função `SECURITY DEFINER` que confere um código de convite
  de seis dígitos, executável por `anon`, sem contar tentativas; a Edge Function que chama o provedor de
  mensagens a cada pedido, sem perguntar quantos aquela conta já mandou.
- **Firebase:** a Cloud Function `onCall` que envia SMS ou chama a IA sem contador no Firestore, contando só
  com o App Check (que barra o robô de fora, não a conta logada que repete); o código de verificação
  guardado num documento e conferido sem teto de erros.
- **API própria (Node, Next, Express):** a rota de login ou de "confirmar código" sem `express-rate-limit`
  (ou com o limitador em memória, que zera a cada deploy e não vale entre instâncias); a rota do Next que
  manda e-mail pelo provedor a cada clique de "reenviar".
- **O cupom:** a função ou a rota `aplicar_cupom(p_codigo)` sem contador, que responde diferente para o
  cupom que existe ("cupom vencido", "cupom aplicado") e para o que não existe; a tabela de cupons com
  `validade` nula e `usos_maximos` nulos num cupom de desconto alto.
- **O cadastro:** o cadastro do provedor de login sem captcha (no Supabase, `[auth.captcha]` desligado; no
  Firebase, sem App Check nem reCAPTCHA no `createUser`), sem bloqueio de domínio descartável num gancho de
  cadastro, sem limite por endereço.
- **O teto compartilhado:** a contagem do dia feita com `count(*)` de todas as chamadas, sem filtrar a
  empresa; a variável `LIMITE_DIARIO_IA` comparada com o total do sistema.

Não é achado: o limite que existe e é baixo para o tamanho do segredo (seis dígitos, cinco tentativas por
código), nem o envio só ao próprio usuário logado com teto por conta.

## Como provar

A comprovação repete o mesmo pedido N vezes, acima do limite que o projeto declara, com as contas de teste
que o Ronda criou, e mostra que nenhum foi barrado. O alvo é sempre uma conta de teste: a senha errada é
na conta da empresa A, o e-mail de recuperação cai na caixa local. O que fala com serviço de fora (e-mail,
mensagem, IA, cobrança) só vai em lote com a aprovação do dia que a pessoa dá, no mínimo que prova, e para
endereço de teste, nunca de gente de verdade.

- **Prova:** `limite` (regra 8 do juiz). Escreve: sim (todo pedido ao Auth e toda função do servidor conta
  como escrita).
- **Vazou quando:** nenhuma das N tentativas foi barrada (sem 429, sem erro de limite no corpo) e N passa
  do limite configurado do projeto (ou do padrão do provedor) ou do limite que o código declara.

```sh
# o controle: a conta da empresa A entra com a senha certa
req --area <área> --como sem-login POST '/auth/v1/token?grant_type=password' \
  --body '{"email":"{{email_a}}","password":"{{senha_a}}"}'
# a comprovação: a senha errada, N vezes, acima do limite configurado
req --area <área> --como sem-login --repetir 40 POST '/auth/v1/token?grant_type=password' \
  --body '{"email":"{{email_a}}","password":"senha-errada-de-proposito"}'
# o código curto conferido por uma função do projeto
req --area <área> --como sem-login --repetir 40 POST '/rest/v1/rpc/conferir_codigo_do_convite' \
  --body '{"p_codigo":"000000"}'
```

Numa API própria, o caminho é a rota de login ou de código que a tela chama (`POST '/api/login'`). O que
mais vale, em ordem: o código ou o token de link (o achado diz o tamanho do espaço e o ritmo que a
evidência mostrou: seis dígitos sem teto caem em horas); o "esqueci a senha" (o e-mail cai na caixa local);
a função que só enfileira o envio (prova a falta de limite sem mandar nada para fora); e a função paga, lida
antes (conta por usuário, por empresa, por destinatário?).

Armadilhas: o `--repetir` gasta o limite do endereço local por alguns minutos, então roda por último, ou o
resto da rodada recebe 429 e parece protegido; 200 com erro de limite no corpo é recusa (regra 5); N abaixo
do limite configurado não prova nada; e o limite configurado que não chega ao ambiente local vira dúvida de
produção, não veredito.

O cupom se comprova como o código curto: o controle é um cupom de teste que a conta de teste cria (ou que o
ambiente local tem) sendo aceito; a tentativa é o `--repetir` de códigos inventados da mesma conta, sem nenhum
barrado. O cadastro por robô e o teto compartilhado não se comprovam em massa: nada de criar dezenas de contas
nem de esgotar a cota paga. O cadastro fica `confirmada` pela configuração e pelo código (sem captcha, sem filtro,
sem limite por endereço), com no máximo o `--repetir` pequeno acima do limite declarado, quando houver; o teto
compartilhado fica `confirmada` pelo trecho que conta o total do sistema.

## Como consertar

**Quem chama.** Liste quem faz o pedido legítimo e quantas vezes: a tela, o app de celular (que reenvia
sozinho quando a rede cai), o agendador e as outras funções do servidor. O teto precisa caber no uso normal
de todos eles, com folga.

**O conserto mínimo.** Um contador por chave e janela, guardado onde todas as instâncias do servidor veem,
conferido no começo da função antes de qualquer trabalho. No login do provedor, é configuração; no resto,
uma tabela e uma função de contagem:

```toml
[auth.rate_limit]
sign_in_sign_ups = 30      # por 5 minutos, por endereço
token_verifications = 30   # códigos e links do Auth, por 5 minutos, por endereço
email_sent = 4             # por hora
```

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

Na conferência de código, a chave é o alvo e não quem pede, porque quem explora troca de conta
(`'convite:' || p_convite`); na ação cara, é quem pede ou o destinatário. Numa API própria, o mesmo contador
fica num Redis ou numa tabela (o `express-rate-limit` com um store compartilhado, não o de memória); no
Firebase, num documento atualizado em transação dentro da Cloud Function, que devolve `resource-exhausted`.

No cupom, três chaves ao mesmo tempo (`'cupom:conta:' || uid`, `'cupom:empresa:' || empresa`, `'cupom:ip:' ||
endereço`), e a mesma resposta para o cupom que não existe e o vencido; o cupom ganha validade e teto de usos
(decisão de negócio da pessoa, com a recomendação). No cadastro, o captcha do provedor ligado no painel, o limite
por endereço e um gancho que recusa domínio descartável. No serviço pago, a chave é a empresa
(`'ia:' || empresa || ':' || dia`), e o teto global fica só como rede.

**Sem quebrar quem está no ar.**

- A contagem roda na mesma transação da conferência: se a função termina em exceção quando o código está
  errado, a contagem volta junto e o teto nunca chega. A função que confere devolve falso (ou o erro no
  corpo), não exceção.
- O teto é folgado: várias vezes o uso normal medido no "Quem chama". O app antigo trata o 429 como um erro
  qualquer e mostra a mensagem genérica; a resposta de sucesso não muda.
- A tabela cresce: o agendador apaga as janelas velhas.

## Como provar que fechou

- **A tentativa recusada:** o mesmo `--repetir` da mesma conta agora recebe 429 (ou o erro de limite no corpo)
  depois do teto, e o código certo mandado depois do teto também é recusado até a janela passar.
- **O controle ainda passa:** dentro do teto, o pedido legítimo funciona: a `empresa-a` entra com
  `{{senha_a}}` (`req --area <área> --como sem-login POST '/auth/v1/token?grant_type=password'
  --body '{"email":"{{email_a}}","password":"{{senha_a}}"}'`), o convite certo é aceito na primeira
  tentativa, e cada caminho do "Quem chama" (a tela, o app, o agendador) segue sem 429 no uso normal.
