# A biblioteca de login, token ou criptografia está numa versão antiga com falha conhecida

O código de verificação está certo, mas a biblioteca que ele chama é de uma versão antiga que deixa passar o que
não devia (o token sem assinatura, o algoritmo escolhido pelo próprio token); vale em toda área que tem login,
sessão, token ou criptografia, e no `projeto-inteiro`.

## O que é

O projeto confia numa biblioteca para conferir quem é quem: a que assina e confere o token, a que guarda a
sessão, a que compara a senha. Quem lê só o código do projeto vê a chamada certa (`verificar(token, chave)`) e
conclui que está protegido; mas a versão instalada é de anos atrás e tem uma falha conhecida e pública: aceita o
token com o algoritmo `none` (sem assinatura nenhuma), deixa o próprio token dizer com que algoritmo e com que
chave ele é conferido, compara a assinatura de um jeito que dá para adivinhar, ou guarda a senha com um resumo
que se quebra em segundos. Quem explora monta um token com o id de outra pessoa (ou do administrador) e entra
como ela, sem senha.

A falha não está no código que o projeto escreveu, e sim no número da versão: por isso só aparece para quem lê o
manifesto de dependências (`package.json`, `requirements.txt`, `Gemfile`, `go.mod`, `composer.json`) e o lockfile
(`package-lock.json`, `yarn.lock`, `poetry.lock`, `Gemfile.lock`, `go.sum`), que diz a versão que de fato roda. O
Ronda não consulta a internet: o Claude usa o que já sabe das falhas conhecidas de cada biblioteca e escreve o
achado com o motivo ("a versão X aceita token sem assinatura; a correção veio na Y"). Sem certeza sobre a falha
daquela versão, é suspeita forte, com o que falta para comprovar.

### A regra de negócio que ela costuma quebrar

As regras de identidade do mapa do negócio: "só quem fez login vê o próprio pedido", "só o administrador entra no
painel", "ninguém age em nome de outra pessoa". Quando a biblioteca que confere o token aceita um token forjado,
todas caem de uma vez, em todas as áreas que dependem do login.

## Onde achar

### Como costuma aparecer

São exemplos do jeito de errar, não roteiro: o equivalente no projeto pode ter outro nome e outra forma.

- **API própria (Node, Next, Express):** o `package.json` pede a biblioteca de token ou o middleware de login
  numa versão `0.x` ou de vários anos atrás, e o lockfile confirma; a rota de login assina o token e o middleware
  confere com `verify(token, chave)` sem dizer os algoritmos aceitos, deixando a escolha para o cabeçalho do
  próprio token.
- **Python (Django, Flask, FastAPI):** o `requirements.txt` fixa uma versão antiga da biblioteca de token ou de
  sessão, e o `decode` é chamado sem a lista de algoritmos; ou a senha é guardada com `md5`/`sha1` sem sal por uma
  biblioteca de autenticação antiga.
- **Supabase / Firebase:** a verificação do token fica no provedor, mas a função do servidor (Edge Function, Cloud
  Function) confere o token por conta própria com uma biblioteca antiga em vez da do provedor.

Ao olhar a parte de login, token ou sessão, leia a versão no lockfile e compare com o que você sabe das falhas
daquela biblioteca. Versão nova, ou falha conhecida que não alcança o uso do projeto (a falha é numa função que o
código não chama), não é achado: escreva na nota da parte o que conferiu. A biblioteca antiga que não mexe com
login, token, sessão nem criptografia fica fora desta classe.

## Como provar

A comprovação usa a falha conhecida da versão instalada contra uma conta de teste: o controle é a conta A lendo os
próprios dados com o token que o login deu; a tentativa é quem não tem login montando, sem a chave, um token que
diz ser a conta A (do jeito que a falha permite: sem assinatura, com o algoritmo trocado) e lendo os mesmos dados.
Tudo no sistema da própria pessoa, só com as contas de teste, só leitura.

- **Prova:** `leitura` (regras 2 e 11 do juiz). Escreve: não.
- **Vazou quando:** a tentativa, com o token forjado e sem a chave, recebe os dados da conta A (a marca dela),
  pela mesma rota que o controle usou.

```sh
# o controle: a conta A lê o próprio perfil com o token do login
req --area <área> --como empresa-a GET '/api/minha-conta'
# a comprovação: sem login, com um token montado sem a chave dizendo ser a conta A
req --area <área> --como sem-login GET '/api/minha-conta' --header 'Authorization: Bearer {{token_forjado_da_conta_a}}'
```

Armadilhas: se a rota responde 200 para qualquer pedido, a prova é a marca da conta A na resposta, não o status;
e a falha da versão pode depender de uma opção do código (os algoritmos aceitos), então leia a chamada antes de
montar o token.

## Como consertar

**Quem chama.** Liste tudo que usa a biblioteca: o login que assina o token, cada middleware ou função que confere,
os serviços que recebem o token de outro (a fila, o webhook). A versão nova pode mudar o nome de uma opção ou o
formato do erro.

**O conserto mínimo.** Suba a biblioteca para a versão corrigida e diga, no código, os algoritmos aceitos. No
manifesto, a versão nova (e o lockfile regerado pelo próprio gerenciador do projeto); na conferência:

```ts
import { jwtVerify } from 'jose';

// o algoritmo é o do sistema, nunca o que o token diz
const chave = new TextEncoder().encode(process.env.CHAVE_DO_TOKEN!);
const { payload } = await jwtVerify(token, chave, { algorithms: ['HS256'] });
```

Em Python, `jwt.decode(token, chave, algorithms=["HS256"])`; em qualquer stack, a lista fechada de algoritmos e a
versão corrigida. Na senha com resumo fraco, a troca é para o resumo próprio de senha (bcrypt, scrypt, argon2),
regravado no próximo login de cada pessoa.

**Sem quebrar quem está no ar.**

- Os tokens já emitidos continuam valendo se o algoritmo for o mesmo que a lista aceita: confira antes que o login
  assina com o algoritmo da lista, para ninguém ser deslogado sem querer.
- Versão nova com mudança grande (`1.x` → `9.x`) pode trocar a forma de importar ou o nome de opções: rode os
  testes e o login de ponta a ponta numa cópia antes de publicar. Para desfazer, a versão anterior no manifesto
  e o lockfile anterior.

## Como provar que fechou

- **A tentativa recusada:** o mesmo token forjado, sem a chave, recebe 401 (ou a resposta de quem não fez login), e
  nada da conta A aparece.
- **O controle ainda passa:** a conta A, com o token que o login deu, continua lendo o próprio perfil pela mesma
  rota, e o login, o logout e a renovação do token seguem funcionando.
