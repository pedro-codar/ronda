# O canal de tempo real entrega o que é de outro cliente

A atualização ao vivo (mudança de registro, aviso, quem está online) chega a quem assina o canal de outra
empresa, porque o canal é só um nome ou a regra não confere quem ouve; vale onde a tela recebe algo sem
recarregar.

## O que é

O canal de tempo real é um segundo caminho até os dados, ao lado da API, e costuma nascer sem as regras que a
API tem. A tela da clínica assina "as mudanças das consultas da clínica X" e recebe cada novidade na hora; se
o servidor não confere que quem assina é da clínica X, qualquer conta que saiba (ou adivinhe) o nome do canal
ouve o que a outra empresa faz, em tempo real. O filtro que a tela manda ao assinar (só as consultas da minha
clínica) é escolha de quem assina, não proteção: quem explora assina sem o filtro ou com o da outra empresa.

Há três formas do mesmo erro: a mudança de registro entregue sem conferir a regra de acesso da tabela; o
canal de avisos que é só um nome (`clinica:<id>`), aberto a quem souber o nome; e o canal privado cuja regra
confere o login, mas não se aquele canal é da empresa de quem entra. Nos dois últimos, quem entra também pode
falar: mandar aviso falso no canal da outra empresa, ou aparecer na lista de quem está online.

### A regra de negócio que ela costuma quebrar

"Cada empresa só vê o que é dela", no caminho que a equipe esquece de testar porque a tela "só mostra o que
é dela". E as regras de quem fala com quem: "só a equipe da clínica manda aviso para a recepção", "o aluno
só vê quem está online na turma dele".

## Onde achar

### Como costuma aparecer

São exemplos do jeito de errar, não roteiro.

- **Supabase / Postgres:** a tabela publicada em `supabase_realtime` sem RLS (ou com policy frouxa): o
  `postgres_changes` entrega a linha nova a toda conta logada que assinar. O `broadcast` ou `presence` num
  canal público, ou num canal privado com policy em `realtime.messages` que não confere o nome do canal
  (`realtime.topic()`).
- **Firebase:** o `onSnapshot` de uma coleção cuja regra deixa qualquer logado ler: o tempo real é a mesma
  regra do Firestore, então a regra frouxa vale para os dois; o Realtime Database com `".read": "auth != null"`
  na raiz.
- **Socket.IO, Pusher, Ably, com API própria:** o servidor que faz `` socket.join(`clinica:${id}`) `` com o id
  que o cliente mandou; o canal "privado" do Pusher cuja rota de autorização assina qualquer canal pedido,
  sem conferir a empresa.

Não é achado: canal público de propósito, sem dado de empresa nenhuma (um aviso geral do sistema).

## Como provar

A comprovação põe duas contas de teste ouvindo o mesmo canal ao mesmo tempo, a dona da empresa A e a da
empresa B, e faz a dona provocar uma mudança no próprio dado marcado no meio da janela. Se a dona recebe e a
B também, vazou. A provocação é uma alteração na linha do canário da A (não sobra linha nova), e o aviso
mandado não fica guardado.

O Ronda não tem comando de tempo real: a escuta é um cliente pequeno que o Claude escreve na hora, na cópia
local, com o que o projeto já usa (a SDK do provedor, como `@supabase/supabase-js` no Node, ou um cliente
WebSocket que fala o protocolo do canal). As regras desse cliente:

- **As duas contas na mesma janela.** Uma conexão por conta (a dona e a outra), cada uma com o token da própria
  conta de teste, abertas ao mesmo tempo. A provocação só sai depois que as duas confirmaram a entrada (e, na
  mudança de registro, a assinatura); depois dela, espere uma janela fixa (uns 8 segundos) e feche tudo.
- **A provocação vai no mesmo script**, entre a entrada e o fim da janela: a alteração na linha do canário da
  dona (pela API, como a tela faz), o aviso mandado no canal ou a presença publicada. Fora do script, o controle
  e a tentativa seriam de janelas diferentes, e isso não prova nada.
- **Tudo o que chegou fica registrado**, por conta: a entrada (aceita ou o erro, sem o token), cada mensagem
  recebida e se o canário estava nela.
- **Uma evidência só** (`ronda evidencia grava`): `controle` é o que a dona recebeu, `tentativa` o que a outra
  conta recebeu (ou mandou, na escrita), e a provocação vai descrita na observação, com a via `websocket` (ou `sdk`).

- **Prova:** `leitura` (regras 1 a 4 do juiz): a dona e a outra conta ouvem JUNTAS o mesmo canal, e a dona
  provoca a mudança no meio da janela. Escreve: não pela assinatura; sim quando a outra conta fala no canal da
  A (a escrita, abaixo).
- **Vazou quando:** a assinatura da dona (o controle) recebe o próprio evento e a da outra conta, na mesma
  janela, recebe o mesmo (o canário, ou um id marcado da A, no que chegou); ou, na escrita, a dona recebe no
  canal dela o recado ou a presença que a outra conta mandou.

As quatro provas, na ordem (cada uma é uma janela do script, com as duas conexões abertas):

1. **Mudança de registro:** as duas contas assinam as mudanças da tabela com o filtro da tela
   (`clinica_id=eq.{{empresa_a}}`); a dona altera a linha marcada dela. Quem recebe?
2. **Canal de avisos privado:** as duas entram no canal `clinica:{{empresa_a}}` como privado; a dona manda um
   aviso com o canário. A B, que só sabe o nome, ouve?
3. **Presença:** a dona entra na sala e publica a presença com o canário. A B vê quem está online e o que a tela
   publica?
4. **Escrita:** só a dona ouve o canal dela; a B manda um aviso nele. A dona recebe?

As provocações, na notação dos exemplos (cada uma sai de dentro do script, com as escutas abertas):

```sh
# 1. a dona altera a linha marcada dela
req --area <área> --como empresa-a PATCH '/rest/v1/consultas?id=eq.{{consulta_a}}' --body '{"observacao":"{{canario_a}}"}'
# 2. a dona manda o aviso no canal privado dela
req --area <área> --como empresa-a POST /realtime/v1/api/broadcast \
  --body '{"messages":[{"topic":"clinica:{{empresa_a}}","event":"aviso","payload":{"texto":"{{canario_a}}"},"private":true}]}'
# 4. a B manda o aviso no canal privado da A
req --area <área> --como empresa-b POST /realtime/v1/api/broadcast \
  --body '{"messages":[{"topic":"clinica:{{empresa_a}}","event":"aviso","payload":{"texto":"recado da B"},"private":true}]}'
```

A presença (3) não é pedido HTTP: é a própria conexão da dona publicando o estado dela, pela SDK.

- **O nome do canal** é o que a tela monta (em `supabase.channel('<nome>')`, sem o `realtime:`), e privado quando
  a tela o abre como privado. Vale testar o mesmo nome como público: o canal público com o nome do privado é outro
  canal, e o que ele recebe diz se a tela manda o recado pelo lado público.
- **Com o filtro e sem:** a prova vai com o filtro da tela; sem filtro, a outra conta ouve as mudanças de
  todas as empresas.
- **O script é descartável:** fica na pasta temporária, nunca no projeto da pessoa, e não guarda token em arquivo.

Armadilhas:

- A resposta 202 do envio do aviso diz que o servidor recebeu, não que entregou nem que a regra deixou: só a
  assinatura do outro lado prova (regras 4 e 12). Por isso a provocação vai dentro do mesmo script da escuta.
- A dona não recebeu o próprio evento (entrada com erro, tabela fora da publicação, regra que nem a dona
  passa, janela curta): é `inconclusivo` (regra 1). "A outra conta não recebeu nada" sozinho não prova nada.
- A entrada recusada à outra conta (`Unauthorized: You do not have permissions to read from this Channel
  topic`), com a dona recebendo na mesma janela, é `protegido`.
- A opção que recusa canal público fica no painel da produção, não no `config.toml`: o local não a prova.

## Como consertar

**Quem chama.** Liste cada canal que o front e o app de celular abrem, o nome que montam, o tipo (mudança de
registro, aviso, presença) e quem envia (a tela, uma função do servidor, um gatilho). Cada assinatura legítima
vira um controle: a recepção da clínica continua recebendo as consultas novas da própria clínica.

**O conserto mínimo.** O servidor decide quem entra em cada canal pela sessão, nunca pelo nome que o cliente
pediu. Para a mudança de registro, basta a regra de acesso certa da tabela (a página da separação entre
clientes), e a tabela que nenhuma tela assina sai da publicação. Para aviso e presença no Supabase, o canal
fica privado e as policies conferem o nome dele:

```sql
create policy canal_da_minha_clinica_recebe on realtime.messages for select to authenticated
  using (
    realtime.messages.extension in ('broadcast', 'presence')
    and split_part((select realtime.topic()), ':', 1) = 'clinica'
    and split_part((select realtime.topic()), ':', 2) in (select c::text from public.minhas_clinicas() c)
  );

create policy canal_da_minha_clinica_envia on realtime.messages for insert to authenticated
  with check (
    realtime.messages.extension in ('broadcast', 'presence')
    and split_part((select realtime.topic()), ':', 1) = 'clinica'
    and split_part((select realtime.topic()), ':', 2) in (select c::text from public.minhas_clinicas() c)
  );
```

Na tela, `` supabase.channel(`clinica:${clinicaId}`, { config: { private: true } }) `` depois de
`supabase.realtime.setAuth()`. No Socket.IO, o servidor põe a conexão na sala da empresa que leu do token na
entrada (`io.use`), e ignora o id que o cliente manda; no Pusher ou no Ably, a rota de autorização do canal
privado confere a empresa antes de assinar. No Firebase, a regra da coleção é a mesma do `onSnapshot`: o
conserto da regra fecha os dois.

**Sem quebrar quem está no ar.**

- A versão do app que já está no ar assina o canal como público. Expanda antes de contrair: primeiro as
  regras e o front com o canal privado (os dois convivem), e só quando o app antigo sair, a recusa de canal
  público no painel da produção (fica como dúvida para a pessoa).
- Quem envia pelo servidor (com a chave de serviço, ou por um gatilho) não passa pelas regras; o envio pela
  tela passa a precisar da regra de envio: confira que a recepção ainda avisa.
- Tirar uma tabela da publicação cala a tela que a assinava: só sai a que o "Quem chama" não achou.

## Como provar que fechou

- **A tentativa recusada:** o mesmo script, com as mesmas contas e a mesma provocação, numa janela só: a entrada
  da outra conta é recusada, ou ela entra e não recebe nada, enquanto a dona, na mesma janela, recebe. Na escrita,
  o recado da outra conta não chega mais à dona.
- **O controle ainda passa:** o que a dona recebeu no script refeito tem o próprio evento com o canário (sem
  isso o conserto quebrou a tela: o veredito é `quebrou`); e cada canal que o "Quem chama" achou continua
  chegando a quem tem direito, provado pela escuta da dona com a provocação dela. A tela aberta no navegador
  ajuda a explorar; a prova é a evidência gravada do script.
