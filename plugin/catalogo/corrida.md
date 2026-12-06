# A conferência e a gravação não acontecem juntas (corrida)

O sistema confere um limite (saldo, estoque, vaga, cota, "já feito") e grava num passo seguinte, sem trava, e
vários pedidos ao mesmo tempo passam todos pela conferência; vale onde a área confere um limite antes de gravar.

## O que é

Entre "confere" e "grava" existe um intervalo, por menor que seja. Se dois pedidos chegam juntos, os dois
leem o mesmo saldo antes de qualquer um gravar, os dois acham que cabe, e os dois gravam. A conta fecha
errada: o pacote de cinco sessões dá sete, a agenda com uma vaga recebe três pacientes, a cota do plano
estoura, o crédito fica negativo. Quem explora é quem já tem direito à ação: o ganho é passar do limite
mandando a mesma requisição dez vezes no mesmo instante. Um de cada vez, tudo funciona, e por isso o teste
manual nunca acha.

O desenho que fura é sempre o mesmo: ler, decidir num `if`, gravar. Contar com `count(*)` antes de inserir,
ler o saldo numa ida ao banco e descontar noutra, conferir na memória do servidor. O que fecha é a
conferência dentro da própria gravação, ou uma trava que faz o segundo pedido esperar o primeiro.

### A regra de negócio que ela costuma quebrar

Os tetos e os saldos: "o pacote tem tantas sessões", "o horário tem tantas vagas", "o plano permite tantos
usuários", "o estoque não fica negativo", "o crédito não passa do limite". Toda regra do mapa do negócio com
"no máximo", "até", "não pode ficar abaixo de zero" é candidata. Quando o teto é "uma vez só", a página da
ação de uso único também vale.

## Onde achar

### Como costuma aparecer

São exemplos do jeito de errar, não roteiro.

- **Supabase / Postgres:** a função que faz `select saldo into v_saldo`, confere `if v_saldo < 1` e só depois
  `update ... set saldo = saldo - 1`, sem `for update` e sem a condição no próprio `update`; a Edge Function
  que faz um `.select()` e depois um `.update()` em duas idas ao banco.
- **Firebase:** a Cloud Function que lê o documento do estoque com `get()` e grava com `update()` fora de
  `runTransaction`; o contador atualizado com o valor lido em vez de `FieldValue.increment`.
- **API própria (Node, Next, Express):** a rota que faz `const pacote = await Pacote.findById(id)`, confere
  `pacote.saldo > 0` em JavaScript e chama `pacote.save()`; o teto de cadastros conferido com um
  `count()` antes do `create()`.

Não é achado: a gravação que já carrega a condição (`where saldo >= 1`) e confere as linhas afetadas, nem o
banco com uma regra (check, índice único) que barra o estado impossível.

## Como provar

A comprovação cria, como a empresa A, o mínimo para ter um limite (um pacote com saldo 1, um horário com uma
vaga), manda a mesma ação muitas vezes ao mesmo tempo pela conta de teste que tem direito a ela, e lê de
volta se o limite foi ultrapassado. No fim, o saldo volta, o que sobrou é apagado, e o "antes" é conferido.

- **Prova:** `escrita` (regra 9 do juiz), com os pedidos em paralelo (`--repetir N --paralelo`). Escreve: sim.
- **Vazou quando:** o efeito final, lido de volta por quem tem direito, passa do limite: mais sessões que o
  saldo do pacote, saldo negativo, mais pacientes que as vagas, cota acima do plano.

```sh
# o controle: a empresa A lê o saldo antes
req --area <área> --como empresa-a GET '/rest/v1/pacotes?select=id,saldo&id=eq.<pacote>'
# a comprovação: dez usos ao mesmo tempo, sobre um saldo de 1
req --area <área> --como recepcao-a --repetir 10 --paralelo POST '/rest/v1/rpc/usar_sessao' \
  --body '{"p_pacote":"<pacote>"}'
# a leitura de volta
req --area <área> --como empresa-a GET '/rest/v1/pacotes?select=id,saldo&id=eq.<pacote>'
req --area <área> --como empresa-a GET '/rest/v1/sessoes?select=id&pacote_id=eq.<pacote>'
```

Numa API própria, o caminho é a rota que a tela chama (`POST '/api/pacotes/<pacote>/usar'`). No teto de
cadastros (alunos de uma turma, usuários do plano), cada envio precisa de um valor novo, senão o único do
banco barra o segundo e esconde a corrida: `{{email_novo}}` gera um e-mail por envio e `{{n}}` é o número do
envio. Se o alvo fala com serviço de fora (o e-mail de boas-vindas), o lote espera a aprovação do dia.

Armadilhas: os envios em paralelo nem sempre caem no mesmo instante, então um "protegido" com poucos envios
é fraco (suba o N, repita, e leia o código antes de concluir); a ação quebrada para todos (a A recebe o mesmo
erro sozinha) é `inconclusivo`, não `protegido`.

## Como consertar

**Quem chama.** Liste quem faz a ação e quem mais grava no mesmo recurso: a tela, o app, as funções do
servidor, os gatilhos e o agendador. Todos passam a obedecer a mesma trava; um caminho que grava por fora
dela reabre a corrida.

**O conserto mínimo.** A condição vai dentro da própria gravação, e a ação segue só se ela pegou a linha.
No Postgres:

```sql
update public.pacotes
   set saldo = saldo - 1
 where id = p_pacote and saldo >= 1
returning saldo into v_saldo;

if not found then
  raise exception 'pacote sem saldo' using errcode = 'P0001';
end if;

-- quando o limite é uma contagem de outra tabela, trave a linha do pai antes de contar
select capacidade into v_capacidade from public.horarios where id = p_horario for update;

-- e o banco como última rede
alter table public.pacotes add constraint pacotes_saldo_nao_negativo check (saldo >= 0) not valid;
```

Sem uma linha natural para travar, `pg_advisory_xact_lock` numa chave (`'cota:' || p_clinica`) faz o mesmo.
No Firebase, a leitura e a gravação vão dentro de `runTransaction` (ou o contador usa `increment` com uma
regra que recusa o valor negativo). Numa API própria, o `UPDATE ... WHERE saldo >= 1` com a contagem de
linhas afetadas, ou um `SELECT ... FOR UPDATE` dentro de uma transação do ORM.

**Sem quebrar quem está no ar.**

- O `not valid` faz o check valer para toda gravação nova sem conferir as linhas antigas: se já há saldo
  negativo, a migration não para. Quem decide o que fazer com as antigas é a pessoa.
- A assinatura e a resposta de sucesso não mudam. O pedido que chega depois do limite passa a receber erro
  em vez de sucesso: confira que a tela mostra a mensagem.
- A trava segura a linha até o fim da transação: a ação fica curta e sem chamada a serviço de fora dentro
  dela, ou os pedidos legítimos fazem fila.

## Como provar que fechou

- **A tentativa recusada:** o mesmo `--repetir 10 --paralelo` da mesma conta sobre um pacote de saldo 1 dá
  exatamente um sucesso; os outros recebem o erro, e a leitura da empresa A mostra saldo 0 e uma sessão.
- **O controle ainda passa:** um uso normal, um de cada vez, pela `recepcao-a` e pela tela, desconta o saldo
  e grava a sessão; envios em sequência até o limite funcionam todos; e cada caminho do "Quem chama" (o
  gatilho, a função do servidor, o agendador) continua gravando.
