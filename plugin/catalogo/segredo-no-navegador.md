# Um segredo do servidor foi parar no navegador

Chave que devia ficar no servidor (a de administrador do banco, a de IA, pagamento, e-mail, mensagem) vai no
pacote do front ou volta numa resposta; vale onde a tela lê variável de ambiente com nome de segredo ou onde
a área guarda credenciais de integração.

## O que é

Tudo o que o front usa chega ao navegador de quem abre a página, e qualquer pessoa lê. Uma chave posta ali
para "fazer funcionar" entrega a qualquer visitante o poder dela: a chave de administrador do banco passa
por cima de toda regra de acesso, a chave do provedor de IA ou de e-mail gasta a conta da empresa, a do meio
de pagamento faz estorno. O mesmo acontece quando a credencial de uma integração fica gravada junto com o
resto do cadastro (o token da conta de mensagens da clínica, a senha do emissor de nota) e a resposta da API
entrega a linha inteira: a tela pede só o nome, mas o navegador recebe o segredo.

A chave pública do projeto (a `anon` ou `publishable` do Supabase, a `apiKey` do Firebase) é pública de
propósito e não é achado: quem protege os dados são as regras de acesso, não ela. O segredo que fica no servidor,
mas escrito no código (a chave que assina o login, a senha padrão da seed), é
[segredo-no-codigo](segredo-no-codigo.md).

### A regra de negócio que ela costuma quebrar

Quase sempre a regra que ninguém escreveu, de tão óbvia: "só o sistema fala com o provedor em nome da
empresa". E, por tabela, todas as outras: com a chave de administrador na mão, "cada empresa só vê o que é
dela" deixa de valer. No mapa do negócio, as integrações pagas (mensagens, IA, nota fiscal, cobrança) dizem
quais segredos existem.

## Onde achar

### Como costuma aparecer

São exemplos do jeito de errar, não roteiro.

- **Front com empacotador (Vite, Next, Expo):** toda variável `VITE_*`, `NEXT_PUBLIC_*` ou `EXPO_PUBLIC_*` vai
  escrita no pacote. A `VITE_SUPABASE_SERVICE_ROLE_KEY`, a `NEXT_PUBLIC_OPENAI_KEY` ou um `sk_live_...` literal
  no código da tela são o caso clássico. Um JWT achado no front se lê pelo meio: `role: anon` é a chave
  pública; `role: service_role` é o achado.
- **Supabase / Postgres:** a tabela de integrações com a coluna `token` ou `api_key` e uma policy que deixa a
  equipe ler a linha inteira; a função que devolve `row_to_json` da configuração.
- **Firebase:** a credencial do Admin SDK (o JSON da conta de serviço) importada num arquivo que o front
  também usa; o documento `config/integracoes` que a regra deixa qualquer logado ler.
- **API própria (Node, Next, Express):** a rota de configuração que faz `res.json(empresa)` com o objeto
  inteiro do ORM, segredo junto; o `getServerSideProps` que passa a chave nas props da página.

Não é achado: a chave pública do projeto, nem a chave publicável de um provedor que foi feita para o
navegador (a `pk_` do meio de pagamento).

## Como provar

O segredo no pacote do front não se prova por requisição: é achado de código, que vai para "Dúvidas para
conferir" com o arquivo, a linha e o tipo da chave, e o relatório o põe no topo. A chave achada nunca é usada
contra o provedor nem contra o banco: a prova é ela estar exposta, não funcionar. Na resposta da API, a
comprovação é a de sempre: a empresa A grava uma credencial de teste com o canário (o cenário não traz
integração), e se vê quem mais a recebe. A credencial de teste é apagada no fim.

- **Prova:** `leitura` (regras 1 a 4 do juiz). Escreve: não.
- **Vazou quando:** o segredo gravado na empresa A chega pela API a quem não devia ter (sem login, a empresa
  B, um papel restrito da A), e quem tem direito recebe o mesmo valor pela mesma requisição.

```sh
# o controle: a dona da empresa A lê a integração dela
req --area <área> --como empresa-a GET '/rest/v1/integracoes?select=*&clinica_id=eq.{{empresa_a}}'
# a comprovação: um papel restrito da A e a empresa B pedem o mesmo
req --area <área> --como recepcao-a GET '/rest/v1/integracoes?select=*&clinica_id=eq.{{empresa_a}}'
req --area <área> --como empresa-b GET '/rest/v1/integracoes?select=*&clinica_id=eq.{{empresa_a}}'
```

Numa API própria, o caminho é a rota de configuração que a tela chama (`GET '/api/configuracoes'`). Vale
também pedir só a coluna do segredo (`select=token`) quando a tela pede as outras, e a função ou rota que
devolve a configuração inteira.

Armadilhas: sem o segredo gravado na A, o controle não mostra nada (`inconclusivo`); e a coluna fechada para
todos dá `permission denied` até à A, então o controle é a A lendo a mesma linha pelas colunas abertas.

## Como consertar

**Quem chama.** Liste quem usa o segredo: cada lugar do front que lê a variável, e cada tela que lê a tabela
de integrações (e se pede tudo). Cada uso do segredo passa a ir por uma função do servidor, e cada tela que
lia a tabela vira um controle.

**O conserto mínimo.** O segredo sai do front e da resposta e passa a ser lido só no servidor, numa função
que confere quem chama antes de usá-lo:

```ts
const chave = Deno.env.get('PROVEDOR_API_KEY'); // na API própria, process.env.PROVEDOR_API_KEY
if (!chave) return new Response('configuração ausente', { status: 500 });
const resposta = await fetch('https://api.provedor.example/v1/mensagens', {
  method: 'POST',
  headers: { Authorization: `Bearer ${chave}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ para, texto }),
});
```

Na coluna, o grant por coluna só vale se a tabela não tiver o SELECT inteiro:

```sql
revoke select on table public.integracoes from anon, authenticated;
grant select (id, clinica_id, provedor, ativo, criado_em) on table public.integracoes to authenticated;
```

Ou o segredo muda de lugar (o Vault do Supabase, o Secret Manager no Firebase, o cofre da hospedagem) e é
lido só pelo servidor. Numa API própria, a resposta passa a ser montada campo a campo (ou o modelo marca o
segredo como `select: false`), nunca o objeto inteiro.

**Sem quebrar quem está no ar.**

- Depois do grant por coluna, o `select('*')` da tela dá `permission denied`. Expanda antes de contrair:
  primeiro o front que pede as colunas pelo nome, depois a migration.
- O que usava a chave de administrador no front perde o poder no dia em que ela sai: cada chamada vira função
  do servidor antes.
- A chave que já vazou continua valendo depois do conserto: trocá-la no provedor é da pessoa, fora do Ronda,
  e o achado diz isso com todas as letras.

## Como provar que fechou

- **A tentativa recusada:** a mesma requisição da `recepcao-a` e da empresa B recebe `permission denied` na
  coluna (ou a linha sem ela), e a busca no pacote construído não acha mais a variável nem a chave.
- **O controle ainda passa:** a empresa A lê a integração pelas colunas abertas
  (`req --area <área> --como empresa-a GET '/rest/v1/integracoes?select=id,provedor,ativo&clinica_id=eq.{{empresa_a}}'`),
  a tela de integrações abre, e a função que usa o segredo funciona numa chamada pontual.
