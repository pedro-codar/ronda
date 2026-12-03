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

Não é achado: canal público de propósito, sem dado de empresa nenhuma (um aviso geral do sistema).

## Como provar

- **Prova:** `leitura` (regras 1 a 4 do juiz), quando o motor assinar canais. Escreve: não pela assinatura;
  sim pelo envio de broadcast.
- **Vazou quando:** chega ao atacante, numa assinatura, uma mudança ou mensagem com o canário ou um id
  marcado da empresa A, e a assinatura da A recebe a mesma; ou o atacante fala no canal privado da A.

O `req` ainda não fala WebSocket: a assinatura não tem prova pelo motor. Hoje a classe sai assim:

1. **Tabela publicada sem RLS ou com policy frouxa:** prove a leitura pela REST, a mesma tabela, com a
   classe `rls-ausente-ou-frouxo`; o relatório diz que o mesmo dado sai pelo Realtime.
2. **Canal de broadcast e presence:** `nao-testado`, motivo "falta no motor", com o que o código mostra (o
   nome do canal, se é privado, a policy de `realtime.messages`) em "Dúvidas para conferir".

```sh
req --area <área> --como empresa-a GET '/rest/v1/consultas?select=*&clinica_id=eq.{{empresa_a}}'
req --area <área> --como empresa-b GET '/rest/v1/consultas?select=*&clinica_id=eq.{{empresa_a}}'
# exploração do envio ao canal privado da A; a resposta sozinha não é prova
req --area <área> --como empresa-b POST '/realtime/v1/api/broadcast' \
  --body '{"messages":[{"topic":"clinica:{{empresa_a}}","event":"aviso","payload":{"texto":"{{canario_a}}-da-b"},"private":true}]}'
```

Armadilhas:

- O 202 do envio de broadcast diz que o Realtime recebeu, não que entregou nem que a policy deixou: sem a
  assinatura do outro lado, não é prova (regras 4 e 12).
- A mudança precisa cair numa tabela publicada; mudança em tabela fora da publicação não chega a ninguém e
  parece "protegido".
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

- **O ataque recusado:** a leitura da empresa B pela REST na tabela publicada volta 200 com `[]`; as
  policies de `realtime.messages` conferem o nome do canal (a consulta do "Onde achar"); e, quando o motor
  assinar canais, a assinatura da B no canal da A é recusada e não recebe nada.
- **O controle ainda passa:** a empresa A lê a tabela pela REST
  (`req --area <área> --como empresa-a GET '/rest/v1/consultas?select=*&clinica_id=eq.{{empresa_a}}'`), e na
  tela da A, aberta no navegador, a consulta nova continua aparecendo sozinha e o aviso do broadcast chega.
  Esse último é exploração, não evidência do `req`: o relatório diz que foi conferido na tela.
