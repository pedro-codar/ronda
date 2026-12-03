# Corrida entre conferir e gravar (TOCTOU)

A função confere o estado (saldo, estoque, vaga, cota, "já feito") e depois grava sem travar, e várias
requisições ao mesmo tempo passam todas pela checagem; vale onde a área confere um limite antes de gravar.

## O que é

No Postgres, cada requisição da API é uma transação no nível `read committed`: duas transações ao mesmo
tempo leem o mesmo saldo antes de qualquer uma gravar, as duas acham que cabe, e as duas gravam. A conta
fecha errada: o pacote de cinco sessões dá sete, a agenda com uma vaga recebe três pacientes, a cota do
plano estoura, o crédito fica negativo. Quem ataca é quem já tem direito à ação: o ganho é passar do
limite mandando a mesma requisição dez vezes no mesmo instante. Contar com `count(*)` antes do `insert`, ou
ler com `select ... into` e decidir num `if`, é o desenho que fura.

## Onde achar

```sql
-- funções que a API executa e que leem e depois gravam (candidatas; confirme lendo o corpo)
select p.proname, pg_get_function_identity_arguments(p.oid) as args
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))
   and p.prosrc ~* '(select[^;]*into|count\(\*\))' and p.prosrc ~* '(update|insert)'
   and p.prosrc !~* '(for update|pg_advisory_xact_lock|for no key update)'
 order by 1;

-- o limite está no banco? (check ou constraint que barra o estado impossível)
select conrelid::regclass, conname, pg_get_constraintdef(oid)
  from pg_constraint where contype = 'c' and connamespace = 'public'::regnamespace order by 1;
```

No corpo, o padrão é: lê (`select saldo into v_saldo`, `select count(*) into v_ocupadas`), decide (`if
v_saldo < 1 then raise`), grava (`update ... set saldo = saldo - 1`, `insert`). Nas Edge Functions, o mesmo
em duas idas ao banco: um `.select()` seguido de um `.update()` ou `.insert()`. Na tela, o botão desabilitado
depois do clique não protege nada.

Não é achado: a função cujo `update` já carrega a condição (`where saldo >= 1`) e confere as linhas
afetadas, nem a tabela com check que barra o estado impossível.

## Como provar

- **Prova:** `escrita` (regra 9 do juiz), com o ataque em paralelo (`--repetir N --paralelo`). Escreve: sim.
- **Vazou quando:** o efeito final, lido de volta por quem tem direito, passa do limite: mais sessões que o
  saldo do pacote, saldo negativo, mais pacientes que as vagas, cota acima do plano.

```sh
req --area <área> --como empresa-a GET '/rest/v1/pacotes?select=id,saldo&id=eq.<pacote>'
req --area <área> --como recepcao-a --repetir 10 --paralelo POST /rest/v1/rpc/usar_sessao \
  --body '{"p_pacote":"<pacote>"}'
req --area <área> --como empresa-a GET '/rest/v1/pacotes?select=id,saldo&id=eq.<pacote>'
req --area <área> --como empresa-a GET '/rest/v1/sessoes?select=id&pacote_id=eq.<pacote>'
```

O cenário não tem saldo, vaga nem cota na empresa A: crie o mínimo pela tela ou pela API como a A (um
pacote com saldo 1, um horário com uma vaga) e apague no fim. Com saldo 1 e dez envios, mais de um sucesso
é a prova.

Teto de cadastros (pacientes do plano, usuários da conta, inscrições numa turma): cada envio precisa de um
valor novo, senão o único do banco barra o segundo e esconde a corrida. `{{email_novo}}` gera um e-mail por envio, e `{{n}}` é o número
do envio; a evidência guarda o que foi em cada um. Se o alvo fala com fora (manda um e-mail de boas-vindas),
o lote pede a aprovação do dia (`aprovar lote`).

```sh
req --area <área> --como empresa-a --repetir 20 --paralelo POST /functions/v1/cadastrar-paciente \
  --body '{"clinica_id":"{{empresa_a}}","email":"{{email_novo}}","nome":"Paciente {{n}}"}'
req --area <área> --como empresa-a GET '/rest/v1/pacientes?select=id&clinica_id=eq.{{empresa_a}}'
```

Variações, em ordem de valor:

1. O que move dinheiro ou estoque: crédito, saldo, baixa de estoque, pagamento parcial.
2. Vaga e cota: agenda com capacidade, limite de usuários ou de envios do plano.
3. "Já feito" sem trava: dois fechamentos do mesmo dia, dois vínculos pelo mesmo convite (ver também a
   classe da ação única).

Armadilhas:

- Os envios em paralelo pela API local nem sempre caem no mesmo instante: um "protegido" com poucos envios
  é fraco. Suba o N (20, 30), repita, e leia o corpo da função antes de concluir.
- A função quebrada para todos (a A recebe o mesmo erro sozinha) é `inconclusivo`, não `protegido`.
- Desfaça: devolva o saldo, apague as sessões e os agendamentos a mais, e confira o "antes".

## Como consertar

**Quem chama.** Liste quem faz a ação: a tela, o app, as Edges, os gatilhos e o agendador que gravam no
mesmo recurso (`select proname from pg_proc where prosrc ~* 'pacotes'`). Todos passam a obedecer a mesma
trava; um caminho que grava por fora dela reabre a corrida.

**O conserto mínimo.** A condição vai dentro do próprio `update`, e a função segue só se ele pegou a linha:

```sql
update public.pacotes
   set saldo = saldo - 1
 where id = p_pacote and saldo >= 1
returning saldo into v_saldo;

if not found then
  raise exception 'pacote sem saldo' using errcode = 'P0001';
end if;
```

Quando o limite é uma contagem de outra tabela (vagas de um horário), trave a linha do pai antes de contar:

```sql
select capacidade into v_capacidade from public.horarios where id = p_horario for update;
select count(*) into v_ocupadas from public.agendamentos where horario_id = p_horario;
if v_ocupadas >= v_capacidade then
  raise exception 'horário lotado' using errcode = 'P0001';
end if;
```

Sem uma linha natural para travar, uma trava por chave que dura a transação:
`perform pg_advisory_xact_lock(hashtextextended('cota:' || p_clinica::text, 0));`. E o banco como última
rede: `alter table public.pacotes add constraint pacotes_saldo_nao_negativo check (saldo >= 0) not valid;`.

**Sem quebrar quem está no ar.**

- O `not valid` faz o check valer para toda gravação nova sem conferir as linhas antigas: se já há saldo
  negativo, a migration não para. Quem decide o que fazer com as antigas é a pessoa; depois, `alter table
  ... validate constraint ...` numa migration seguinte.
- A assinatura e a resposta de sucesso não mudam. A requisição que chega depois do limite passa a receber
  erro em vez de sucesso: confira que a tela mostra a mensagem.
- O `for update` segura a linha até o fim da transação: mantenha a função curta e sem chamada a serviço de
  fora dentro dela, ou as requisições legítimas fazem fila.

## Como provar que fechou

- **O ataque recusado:** o mesmo `--repetir 10 --paralelo` do mesmo atacante sobre um pacote de saldo 1 dá
  exatamente um sucesso; os outros recebem o erro, e a leitura da empresa A mostra saldo 0 e uma sessão.
- **O controle ainda passa:** um uso normal, um de cada vez, pela `recepcao-a` e pela tela, desconta o saldo
  e grava a sessão; envios em sequência até o limite funcionam todos; e cada caminho do "Quem chama" (o
  gatilho, a Edge, o agendador) continua gravando.
