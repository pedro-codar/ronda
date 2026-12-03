# Canal do Realtime que entrega o que não devia

O Realtime entrega a quem assina mudanças ou mensagens de outra empresa: tabela publicada sem RLS, canal de
broadcast ou presence público, `realtime.messages` sem policy que confira o canal; vale onde a tela assina
`postgres_changes`, `broadcast` ou `presence`.

## O que é

O Realtime do Supabase tem três jeitos de entregar dados ao navegador. Em `postgres_changes`, cada mudança
de uma tabela publicada em `supabase_realtime` vai a quem assinou, e o Realtime confere o RLS da tabela para
cada assinante: tabela sem RLS (ou com policy frouxa) entrega a ficha nova da empresa A a toda conta logada
que assinar, e o `filter` que a tela passa (`clinica_id=eq.<id>`) é escolha de quem assina, não proteção.
Em `broadcast` e `presence`, o canal é só um nome (`clinica:<id>`): canal público aceita qualquer um que
saiba o nome; canal privado (`private: true`) passa pelas policies de `realtime.messages`, e policy sem a
conferência do nome do canal (`realtime.topic()`) abre todos os canais privados a qualquer logado. Quem
ataca ouve, em tempo real, o que a outra empresa faz, e no broadcast pode também falar no canal dela.

## Onde achar

```sql
-- tabelas publicadas no Realtime e se têm RLS
select p.schemaname, p.tablename, c.relrowsecurity as rls
  from pg_publication_tables p
  join pg_namespace n on n.nspname = p.schemaname
  join pg_class c on c.relnamespace = n.oid and c.relname = p.tablename
 where p.pubname = 'supabase_realtime'
 order by 3, 2;

-- autorização dos canais privados (broadcast e presence)
select policyname, cmd, roles, qual, with_check
  from pg_policies where schemaname = 'realtime' and tablename = 'messages';
```

No repositório: `grep -rnE "\.channel\(|postgres_changes|broadcast|presence|private: *true" src` mostra cada
canal, como o nome é montado (com o id da empresa vindo da sessão ou da URL?) e se é privado. Nas migrations:
`grep -rn "supabase_realtime\|realtime.messages" supabase/migrations`. Para cada tabela publicada sem RLS, a
classe `rls-ausente-ou-frouxo` vale também: o que a REST entrega, o Realtime entrega.

O `mapa` junta isso em "O projeto inteiro": as tabelas publicadas, as policies de `realtime.messages` e os
canais que o app abre (o nome como a tela o monta, e se é privado). Cada tabela publicada leva o sinal com o
`canal --tabela` para a prova.

Não é achado: canal público de propósito, sem dado de empresa nenhuma (um aviso geral do sistema).

## Como provar

- **Prova:** `leitura` (regras 1 a 4 do juiz), pelo `canal`: a dona e o atacante ouvem JUNTOS o mesmo canal,
  e a dona provoca a mudança no meio da janela. Escreve: não pela assinatura; sim quando o atacante fala no
  canal da A (`escrita`, abaixo).
- **Vazou quando:** a assinatura da dona (o controle) recebe o próprio evento e a do atacante, na mesma
  janela, recebe o mesmo (o canário, ou um id marcado da A, no que chegou); ou, na escrita, a dona recebe no
  canal dela o recado ou a presença que o atacante mandou.

O `canal` é o `req` do Realtime: abre o WebSocket local como cada conta de `--como` (repita a opção: a dona
e o atacante), assina e grava UMA evidência por conta, com a entrada (sem o token), tudo o que chegou e os
canários. A provocação vai no mesmo comando, depois que todos entraram: `--provocar-como <conta>` com
`<MÉTODO> <caminho>` (vai pelo `req`, numa evidência própria que as do canal apontam) ou com `--presenca
<json>` (a conta entra na sala com esse conteúdo). Na rodada, `control` é a evidência da dona e `attack` a
do atacante, do MESMO comando; o `fechar` recusa controle e ataque de janelas diferentes e o controle que
não recebeu nada (sem ele, o veredito é `inconclusivo`).

```sh
# 1. tabela publicada (postgres_changes): a dona muda a linha marcada dela; quem recebe a mudança?
canal --area <área> --como empresa-a --como empresa-b --tabela consultas --filtro 'clinica_id=eq.{{empresa_a}}' \
  --provocar-como empresa-a PATCH '/rest/v1/consultas?id=eq.{{consulta_a}}' --body '{"observacao":"{{canario_a}}"}'

# 2. tópico privado (broadcast): a dona manda o recado no canal dela; o atacante, que só sabe o nome, ouve?
canal --area <área> --como empresa-a --como empresa-b --topico 'clinica:{{empresa_a}}' --privado \
  --provocar-como empresa-a POST /realtime/v1/api/broadcast \
  --body '{"messages":[{"topic":"clinica:{{empresa_a}}","event":"aviso","payload":{"texto":"{{canario_a}}"},"private":true}]}'

# 3. presença: a dona entra na sala; o atacante vê quem está online e o que a tela publica?
canal --area <área> --como empresa-a --como empresa-b --topico 'clinica:{{empresa_a}}' --privado \
  --provocar-como empresa-a --presenca '{"nome":"{{canario_a}}"}'

# 4. escrita: o atacante fala no canal privado da A; a dona recebe? (control = a evidência da dona; attack =
#    a da provocação, que o canal aponta; o recado não fica guardado, então não há desfazer)
canal --area <área> --como empresa-a --topico 'clinica:{{empresa_a}}' --privado \
  --provocar-como empresa-b POST /realtime/v1/api/broadcast \
  --body '{"messages":[{"topic":"clinica:{{empresa_a}}","event":"aviso","payload":{"texto":"recado da B"},"private":true}]}'
```

- **O nome do canal** é o que a tela monta em `supabase.channel('<nome>')`, sem o `realtime:` (o `mapa`
  lista os canais que o app abre); `--privado` quando a tela passa `private: true`. Teste também o mesmo
  nome sem `--privado`: canal público com o nome do privado é outro canal, e o que ele recebe diz se a tela
  manda o recado pelo lado público.
- **A provocação** é da dona, com a linha marcada dela: prefira o `PATCH` na linha do canário (a mudança
  sai com o registro inteiro do banco, e não sobra linha nova) a um `POST` que cria outra.
- **`--segundos`** é a janela depois da provocação (padrão 8). A tabela espera o "Subscribed to PostgreSQL"
  de cada conta antes de provocar; a evidência diz `entrada` e `assinatura no banco`.
- **Com o filtro e sem:** o `filter` é escolha de quem assina, não proteção. Prove com o filtro da tela
  (`clinica_id=eq.{{empresa_a}}`); sem filtro, o atacante ouve as mudanças de todas as empresas.

Armadilhas:

- O 202 do `POST /realtime/v1/api/broadcast` diz que o Realtime recebeu, não que entregou nem que a policy
  deixou: só a assinatura do outro lado prova (regras 4 e 12). Por isso a provocação vai dentro do `canal`.
- A dona não recebeu o próprio evento (a entrada com erro, a tabela fora da publicação, a policy que nem a
  dona passa, a janela curta): não há veredito, é `inconclusivo` (regra 1). "O atacante não recebeu nada"
  sozinho não prova nada.
- A entrada recusada ao atacante (`Unauthorized: You do not have permissions to read from this Channel
  topic`) com a dona recebendo na mesma janela é `protegido`.
- Mudança em tabela fora da publicação não chega a ninguém e parece "protegido": a dona também não
  recebe, e o `fechar` recusa.
- A opção que recusa canal público fica no painel da produção (não no `config.toml`): o local não a prova.

## Como consertar

**Quem chama.** Liste cada `.channel(...)` do front e do app de celular, o nome que ele monta, o tipo
(`postgres_changes`, `broadcast`, `presence`) e quem envia (a tela, uma Edge, um gatilho com
`realtime.send`). Cada assinatura legítima vira um controle: a recepção da clínica continua recebendo as
consultas novas da própria clínica.

**O conserto mínimo.** Para `postgres_changes`, o RLS correto da tabela basta (o conserto da classe
`rls-ausente-ou-frouxo`); a tabela que nenhuma tela assina sai da publicação:
`alter publication supabase_realtime drop table public.<tabela>;`. Para broadcast e presence, o canal fica
privado e as policies conferem o nome dele:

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

```ts
await supabase.realtime.setAuth(); // o token da sessão vai junto na assinatura
const canal = supabase.channel(`clinica:${clinicaId}`, { config: { private: true } });
canal.on('broadcast', { event: 'aviso' }, ({ payload }) => mostrarAviso(payload)).subscribe();
```

**Sem quebrar quem está no ar.**

- A versão do app que já está no ar assina o canal como público. Expanda antes de contrair: primeiro as
  policies e o front com `private: true` (os dois convivem), e só quando o app antigo sair, a recusa de canal
  público no painel da produção (fica como dúvida para a pessoa).
- Quem envia pelo servidor (Edge com a chave de serviço, `realtime.send` num gatilho) não passa pelas
  policies; o envio pela tela passa a precisar da policy de `insert`: confira que a recepção ainda avisa.
- Tirar uma tabela da publicação cala a tela que a assinava: só tire a que o "Quem chama" não achou.

## Como provar que fechou

- **O ataque recusado:** o mesmo `canal`, com as mesmas contas e a mesma provocação (o `conserto refazer`
  refaz o canal inteiro numa janela só, e a provocação junto): a entrada do atacante é recusada, ou ele
  entra e não recebe nada, enquanto a dona, na mesma janela, recebe. Na escrita, o recado do atacante não
  chega mais à dona.
- **O controle ainda passa:** a evidência da dona no canal refeito recebe o próprio evento com o canário
  (sem isso o conserto quebrou a tela: o veredito é `quebrou`); e cada canal que o "Quem chama" achou
  continua chegando a quem tem direito, provado pelo `canal` da dona com a provocação dela (na escrita, a
  dona falando no próprio canal: a evidência da provocação dela vai em `paths`, porque escreve). A tela
  aberta no navegador ajuda a explorar; a prova é a evidência do `canal`.
