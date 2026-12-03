# Segredo do servidor que chega ao navegador

Chave que devia ficar no servidor (a `service_role` do Supabase, a de IA, pagamento, e-mail, mensagem) vai no
pacote do front ou volta numa resposta da API; vale onde a tela lê variável de ambiente com nome de segredo
ou onde a área guarda credenciais de integração no banco.

## O que é

Tudo o que o front usa chega ao navegador de quem abre a página: o Vite embute no pacote toda variável
`VITE_*`, o Next toda `NEXT_PUBLIC_*`, o Expo toda `EXPO_PUBLIC_*`. Uma chave de serviço posta ali para
"fazer funcionar" dá a qualquer visitante o poder dela: a `service_role` passa por cima de todo RLS do
banco; a chave do provedor de IA ou de e-mail gasta a conta da empresa. O mesmo vale para a credencial de
integração gravada numa coluna que a API entrega (o token da conta de mensagens da clínica, a senha do
emissor de nota): a tela pede só o nome, mas a policy entrega a linha inteira. A chave pública do Supabase
(`anon` ou `publishable`) é pública de propósito e não é achado: quem protege o banco é o RLS.

## Onde achar

```sh
# variáveis que o empacotador embute no front
grep -rhoE "(import\.meta\.env\.VITE_|process\.env\.(NEXT_PUBLIC_|EXPO_PUBLIC_))[A-Z0-9_]+" src app 2>/dev/null | sort | uniq -c
grep -hoE "^(VITE_|NEXT_PUBLIC_|EXPO_PUBLIC_)[A-Z0-9_]+" .env.example .env* 2>/dev/null | sort -u
# chave de serviço ou segredo literal no front (e no pacote já construído)
grep -rnE "service_role|SERVICE_ROLE|sk_live|sk_test|sk-[A-Za-z0-9]{20}|re_[A-Za-z0-9]{20}|eyJhbGciOi" src app dist 2>/dev/null
```

Um JWT achado no front: decodifique só o meio (`echo '<parte do meio>' | base64 -d`) e leia o `role`. `anon`
é a chave pública; `service_role` é o achado.

```sql
-- colunas com cara de credencial e quem as lê pela API
select c.table_name, c.column_name,
       has_column_privilege('anon', format('public.%I', c.table_name), c.column_name, 'select') as anon,
       has_column_privilege('authenticated', format('public.%I', c.table_name), c.column_name, 'select') as logado
  from information_schema.columns c
 where c.table_schema = 'public'
   and c.column_name ~* '(api_key|secret|segredo|token|senha|password|client_secret|webhook_secret|chave)'
 order by 4 desc, 3 desc, 1;
```

E as funções que devolvem essas colunas (`row_to_json`, `select *` de uma tabela de integração) ou as Edges
que repassam a configuração inteira para a tela.

## Como provar

- **Prova:** `leitura` (regras 1 a 4 do juiz). Escreve: não.
- **Vazou quando:** o segredo gravado na empresa A chega pela API a quem não devia ter (sem login, a empresa
  B, um papel restrito da A), e quem tem direito recebe o mesmo valor pela mesma requisição.

O segredo no pacote do front não tem prova pelo `req`: é achado de código. Vai para "Dúvidas para
conferir", com o arquivo, a linha e o `role` do JWT, e o relatório o põe no topo: a `service_role` exposta
vale mais que qualquer furo de policy. Na resposta da API, a prova é a de sempre. O cenário não tem
integração configurada: grave como a empresa A uma credencial de teste com o canário
(`"token":"{{canario_a}}-segredo"`) pela tela ou pela API, e apague no fim.

```sh
req --area <área> --como empresa-a GET '/rest/v1/integracoes?select=*&clinica_id=eq.{{empresa_a}}'
req --area <área> --como recepcao-a GET '/rest/v1/integracoes?select=*&clinica_id=eq.{{empresa_a}}'
req --area <área> --como empresa-b GET '/rest/v1/integracoes?select=*&clinica_id=eq.{{empresa_a}}'
```

Variações: pedir só a coluna (`select=token`), quando a tela pede as outras; a Edge de configuração que a
tela chama; a função que devolve a linha inteira.

Armadilhas:

- Sem o segredo gravado na A, o controle não mostra nada: `inconclusivo`.
- Nunca use uma chave achada contra o provedor nem contra o banco: a prova é ela estar exposta, não
  funcionar.
- Coluna revogada para todos dá `permission denied` até à A: o controle é a A lendo a mesma linha pelas
  colunas abertas, e o ataque é a coluna secreta pedida por quem não devia.

## Como consertar

**Quem chama.** Liste quem usa o segredo: no front, cada lugar que lê a variável (`grep` pelo nome dela);
no banco, as telas que leem a tabela de integração (`grep -rn "from('integracoes')"`) e se pedem `select('*')`.
Cada uso passa a ir por uma Edge Function, e cada tela que lia a tabela vira um controle.

**O conserto mínimo.** O segredo sai do front e vira segredo da Edge (`supabase secrets set
PROVEDOR_API_KEY=...` na produção; no local, `supabase/functions/.env`), lido só no servidor:

```ts
const chave = Deno.env.get('PROVEDOR_API_KEY');
if (!chave) return new Response('configuração ausente', { status: 500 });
const resposta = await fetch('https://api.provedor.example/v1/mensagens', {
  method: 'POST',
  headers: { Authorization: `Bearer ${chave}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ para, texto }),
});
```

A tela chama `supabase.functions.invoke('enviar-lembrete', { body: { ... } })`, e a Edge confere quem chama
antes de usar a chave. Na coluna, o grant de coluna só vale se a tabela não tiver o SELECT inteiro:

```sql
revoke select on table public.integracoes from anon, authenticated;
grant select (id, clinica_id, provedor, ativo, criado_em) on table public.integracoes to authenticated;
```

Ou o segredo muda de lugar: o Supabase Vault (`select vault.create_secret('<valor>', '<nome>')`), lido só por
função `SECURITY DEFINER` sem EXECUTE para a API.

**Sem quebrar quem está no ar.**

- Depois do grant por coluna, o `select('*')` da tela dá `permission denied`. Expanda antes de contrair:
  publique primeiro o front que pede as colunas pelo nome, e só depois a migration.
- O que usava a `service_role` no front perde o poder no dia em que ela sai: cada chamada vira Edge antes.
- A chave que já vazou continua valendo depois do conserto: trocá-la no provedor (e no painel do Supabase,
  para a `service_role`) é da pessoa, fora do Ronda. O achado diz isso com todas as letras.

## Como provar que fechou

- **O ataque recusado:** a mesma requisição da `recepcao-a` e da empresa B recebe `permission denied` na
  coluna (ou a linha sem ela), e o `grep` do pacote construído não acha mais a variável nem o JWT de serviço.
- **O controle ainda passa:** a empresa A lê a integração pelas colunas abertas
  (`req --area <área> --como empresa-a GET '/rest/v1/integracoes?select=id,provedor,ativo&clinica_id=eq.{{empresa_a}}'`),
  a tela de integrações abre, e a Edge que usa o segredo funciona numa chamada pontual.
