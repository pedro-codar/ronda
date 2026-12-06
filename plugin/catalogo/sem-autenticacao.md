# O que devia exigir login responde a qualquer um

Dado, função ou rota que só faz sentido para quem está logado responde a quem não tem conta nenhuma, só com o
que qualquer visitante tira do navegador; vale em tudo o que a área expõe e não é público de propósito.

## O que é

Todo app que roda no navegador carrega o endereço da API e, muitas vezes, uma chave pública: qualquer pessoa
abre a página, copia os dois e chama a API do jeito que quiser. O que responde sem login responde à internet
inteira. O erro quase nunca é uma decisão: é o padrão da ferramenta que deixa a porta aberta e ninguém fecha
(a função que nasce executável por todos, a rota nova sem o middleware de login), ou a conferência que
pergunta "veio alguma credencial?" em vez de "quem é o usuário?".

A variante mais traiçoeira é a chave pública que já é uma credencial válida: a porta confere que há um
token, o token é o da chave pública, e quem não tem conta passa por ela como se tivesse.

### A regra de negócio que ela costuma quebrar

"Só quem tem conta no sistema usa o sistema" e, por consequência, todas as regras de quem vê o quê: se o
visitante anônimo lê, a separação entre empresas e papéis nem chega a ser testada. O mapa do negócio costuma
dizer também o que é público de propósito (a página da clínica, o cadastro, o agendamento por link): o resto
não é.

## Onde achar

### Como costuma aparecer

São exemplos do jeito de errar, não roteiro: o equivalente no projeto pode ter outro nome e outra forma.

- **Supabase / Postgres:** a função com EXECUTE para `anon` (toda função nasce com EXECUTE para `PUBLIC`, e
  os privilégios padrão do Supabase dão ao `anon` o que nasce no `public`); a tabela que o `anon` lê; a
  Edge Function com `verify_jwt = false` que não chama `auth.getUser()`, ou a que só confere que existe um
  `Authorization` (a chave pública é um JWT válido, do papel `anon`).
- **Firebase:** a regra `allow read: if true` deixada do modo de teste; a Cloud Function HTTP (`onRequest`)
  que não verifica o token de ID; ou a que aceita qualquer chamada `onCall` sem olhar `context.auth`.
- **API própria (Node, Next, Express):** a rota registrada antes do middleware de login (`app.use(auth)`
  vem depois dela), a rota de API do Next sem a checagem de sessão que as outras têm, ou o middleware que
  aceita qualquer cabeçalho `Authorization` sem validar a assinatura do token.

Não é achado: o que o perfil do projeto declara público (a página pública, o cadastro, o link de
agendamento com código). Mas o público precisa devolver só o que a página mostra; se devolve mais, é
`exposicao-excessiva`.

## Como provar

A comprovação faz o mesmo pedido duas vezes no sistema local da pessoa: pela dona da empresa A de teste,
logada, e sem login nenhum, só com a chave pública. Se a resposta sem login traz o dado marcado da A, está
comprovado. Por `GET` nada muda; a rota que grava mexe só no dado de teste e é desfeita.

- **Prova:** `leitura` (sem login, com a marca da empresa A); `diferencial` quando o parâmetro não é id ou
  a resposta não traz canário (regra 6). Escreve: não por `GET`; sim para Edge Function e `POST`.
- **Vazou quando:** dado de alguma empresa chega a quem só tem a chave pública, e a empresa A recebe o
  mesmo pela mesma requisição; ou uma resposta estável muda conforme o valor mandado.

```sh
# o controle: a dona da empresa A, logada
req --area <área> --como empresa-a GET '/rest/v1/rpc/<funcao>?p_clinica_id={{empresa_a}}'
req --area <área> --como empresa-a POST '/functions/v1/<edge>' --body '{"paciente_id":"{{paciente_a}}"}'
# a comprovação: o mesmo pedido, sem login
req --area <área> --como sem-login GET '/rest/v1/rpc/<funcao>?p_clinica_id={{empresa_a}}'
req --area <área> --como sem-login POST '/functions/v1/<edge>' --body '{"paciente_id":"{{paciente_a}}"}'
```

Numa API própria, o caminho é a rota (`GET '/api/pacientes/{{paciente_a}}'`). O que mais vale tentar: cada
função, tabela e rota que responde ao anônimo; o parâmetro que não é id (código, e-mail, documento), pelo
diferencial entre o valor que existe e o que não existe; e a rota que grava, com o efeito lido depois pela A.
Se a rota fala com um serviço de fora (e-mail, mensagem), uma chamada pontual pode, e o `req` avisa.

Armadilhas: o `sem-login` manda a chave pública como `Authorization`, então a porta que só confere "tem
cabeçalho" passa, que é exatamente o que se quer pegar; e a função aberta ao anônimo que filtra pela sessão
devolve vazio sem login: com o controle passando é `protegido`, e a abertura vai como dúvida, não achado.

## Como consertar

**Quem chama.** Antes de fechar, confirme que nada público usa aquilo: as páginas sem login do front, os
webhooks que chegam de fora (eles não têm token de usuário: precisam de um segredo próprio) e o agendador.

**O conserto mínimo.** Quem não tem login perde o acesso, e a rota passa a exigir um usuário de verdade, não
só um cabeçalho. No Postgres, numa migration nova:

```sql
revoke execute on function public.<funcao>(<tipos>) from public, anon;
grant execute on function public.<funcao>(<tipos>) to authenticated;

revoke all on table public.<tabela> from anon;

-- daqui em diante, função nova não nasce aberta (vale para as criadas pelo papel das migrations)
alter default privileges for role postgres revoke execute on functions from public;
alter default privileges for role postgres in schema public revoke execute on functions from anon;
```

E na rota do servidor, a conferência vem antes de tudo:

```ts
// Edge Function: a chave pública é um JWT válido, mas não tem usuário, e getUser() devolve null
const { data: { user } } = await doUsuario.auth.getUser();
if (!user) return new Response(JSON.stringify({ erro: 'não autenticado' }), { status: 401 });
```

Com `verify_jwt = true` no `config.toml`, exceto o webhook de fora, que confere um segredo próprio. No
Firebase, a regra pede `request.auth != null` (e a separação por empresa, que é outra classe) e a Cloud
Function verifica o token de ID; numa API própria, o middleware de login vale para o roteador inteiro, e as
rotas públicas ficam numa lista explícita.

**Sem quebrar quem está no ar.**

- O app logado não muda: ele já chama com o token do usuário.
- A tela pública que usava o objeto quebra no dia: se ela existe, o conserto é uma função ou rota pública
  própria que devolve só o que a tela precisa, e o resto fecha.
- O `alter default privileges` vale só para o papel citado e só para o que nascer depois; as funções novas
  passam a precisar de `grant execute ... to authenticated` explícito, senão a tela recebe 403.

## Como provar que fechou

- **A tentativa recusada:** a mesma requisição `sem-login` recebe 401 ou 403 (função: `permission denied for
  function`; tabela: `permission denied for table`; Edge ou rota: 401), sem a marca da empresa A.
- **O controle ainda passa:** a empresa A, logada, pela mesma requisição, recebe o canário; e o que o
  perfil declara público (a página pública, o cadastro, o webhook com o segredo) continua respondendo.
