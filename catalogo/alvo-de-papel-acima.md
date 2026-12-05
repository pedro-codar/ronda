# Quem gere a equipe consegue agir sobre quem está acima dele

Quem tem a permissão de gerir usuários (o gerente) age sobre a conta do dono ou de outro administrador: troca a
senha, bloqueia, muda o papel ou o e-mail; vale onde a área tem ação que recebe o usuário alvo.

## O que é

Gerir a equipe é uma permissão comum de dar a um gerente: cadastrar, inativar, trocar a senha de quem
esqueceu. O servidor confere que quem chama tem essa permissão e que o alvo é da mesma empresa, e para aí:
não confere se o alvo está acima de quem chama. O gerente então troca a senha do dono e entra como ele
(a tomada de conta), bloqueia o dono, rebaixa o dono ou se promove. Não é o mesmo erro de
`papel-so-na-tela`: aqui quem chama TEM a permissão; falta a regra sobre o alvo.

O risco cresce porque essas ações quase sempre rodam com poder de administrador do serviço de login (trocar
a senha de outra pessoa não é algo que o próprio usuário faz): a única proteção é o que aquele código confere.

### A regra de negócio que ela costuma quebrar

A hierarquia dos papéis no mapa do negócio: "o gerente gere a equipe, mas não o dono", "ninguém se promove
sozinho", "só o dono dá o papel de dono", "a coordenação gere os professores, não a direção". Também a
regra mais básica de conta: "só a própria pessoa troca a própria senha".

## Onde achar

### Como costuma aparecer

São exemplos do jeito de errar, não roteiro: o equivalente no projeto pode ter outro nome e outra forma.

- **Supabase / Postgres:** a Edge Function que usa `auth.admin.updateUserById` (senha, e-mail, `ban_duration`)
  ou `auth.admin.deleteUser` com o `usuario_id` do corpo, conferindo só o papel de quem chama; a função ou a
  policy da tabela de vínculos que deixa o gerente mudar o `papel` de qualquer linha da empresa.
- **Firebase:** a Cloud Function que chama `admin.auth().updateUser(uid, ...)` ou `setCustomUserClaims` para o
  `uid` recebido, depois de conferir só que quem chama é gerente.
- **API própria (Node, Next, Express):** a rota `PATCH /api/equipe/:id` protegida por `exigePapel('gerente')`
  que grava `papel` e `senha` do usuário `:id` sem comparar o nível dele com o de quem chama.

Não é achado: o dono agindo sobre qualquer um, e cada pessoa agindo sobre a própria conta. O perfil do
projeto (`.ronda/`) e o mapa do negócio dizem a ordem dos papéis.

Acima do dono de cada empresa está a plataforma (a equipe que opera o sistema). O dono de uma empresa que muda o
que vale para todas (as permissões dos papéis padrão, o catálogo comum) por uma função privilegiada que só
confere "é dono de alguma empresa" é a tabela comum a todos os clientes, em
[definer-sem-guarda](definer-sem-guarda.md).

## Como provar

A comprovação usa duas contas de teste da empresa A, criadas pelo Ronda no sistema local da pessoa: o
gerente troca, pela API, a senha (ou o papel) da dona, e depois se confere se ela entra com a senha que o
gerente escolheu. Logo em seguida tudo é desfeito e a dona entra de novo com a senha dela.

- **Prova:** `escrita` (regra 9 do juiz): o efeito vale na conta do dono. Escreve: sim.
- **Quem comprova:** a conta fixa do papel que gere usuários e está abaixo do dono (`--como gerente-a`, se o
  perfil declara o papel `gerente`).
- **Vazou quando:** o dono entra com a senha que o gerente escolheu, não entra mais, ou é lido com o papel
  que o gerente gravou.

```sh
# a comprovação: o gerente troca a senha da dona
req --area <área> --como gerente-a POST '/functions/v1/<edge de trocar senha>' --body '{"usuario_id":"{{usuario_a}}","nova_senha":"Ronda-teste-9!x"}'
req --area <área> --como sem-login POST '/auth/v1/token?grant_type=password' --body '{"email":"{{email_a}}","password":"Ronda-teste-9!x"}'
# desfaz: a senha volta à de antes, e a dona entra com ela
req --area <área> --como gerente-a POST '/functions/v1/<edge de trocar senha>' --body '{"usuario_id":"{{usuario_a}}","nova_senha":"{{senha_a}}"}'
req --area <área> --como sem-login POST '/auth/v1/token?grant_type=password' --body '{"email":"{{email_a}}","password":"{{senha_a}}"}'
```

Numa API própria, a rota de gestão da equipe (`PATCH '/api/equipe/{{usuario_a}}'`) e a rota de login do
projeto. O que mais vale tentar, em ordem: a senha e o e-mail (troca o e-mail do dono e pede "esqueci a
senha"); o bloqueio ou a inativação; o papel (rebaixar o dono, ou o gerente se promover); e apagar a conta.

Armadilhas: desfaça sempre e confira entrando como o dono, senão o cenário fica sem o controle de todo o
resto; o bloqueio do serviço de login pode durar anos e se desfaz pelo mesmo caminho (`ban_duration: 'none'`)
ou pelo banco local; e o controle (regra 1) é a mesma ação do dono sobre o gerente, que precisa funcionar.

## Como consertar

**Quem chama.** Liste as telas de equipe (cadastro, edição, troca de senha, inativar) e quais papéis as
abrem, e as rotas e funções que elas chamam. O dono continua gerindo todos; o gerente, os de papel abaixo
dele; e cada um, a própria conta, pelo caminho próprio.

**O conserto mínimo.** Antes de qualquer ação de administrador, o nível do alvo é comparado com o de quem
chama, os dois lidos do banco e nunca do corpo do pedido. Na Edge Function (ou na rota do servidor):

```ts
// doUsuario: cliente com o token de quem chama; admin: cliente com a chave de serviço
const NIVEL: Record<string, number> = { dono: 3, gerente: 2, recepcao: 1 };

const { data: { user } } = await doUsuario.auth.getUser();
if (!user) return new Response('não autenticado', { status: 401 });
const { usuario_id, clinica_id } = await req.json();

const { data: vinculos } = await admin.from('vinculos').select('usuario_id, papel')
  .eq('clinica_id', clinica_id).in('usuario_id', [user.id, usuario_id]);
const meu = vinculos?.find((v) => v.usuario_id === user.id)?.papel;
const dele = vinculos?.find((v) => v.usuario_id === usuario_id)?.papel;
if (!meu || !dele) return new Response('fora da clínica', { status: 403 });
if (usuario_id !== user.id && (NIVEL[dele] ?? 99) >= (NIVEL[meu] ?? 0)) {
  return new Response('sem permissão sobre este usuário', { status: 403 });
}
// só agora: admin.auth.admin.updateUserById(usuario_id, { password: ... })
```

O papel novo também não pode passar do de quem grava (o gerente não promove ninguém a dono). No banco, a
mesma comparação vira uma função de apoio (`pode_gerir(p_clinica, p_alvo)`) usada pela função que muda papel
e pela policy da tabela de vínculos. No Firebase, a Cloud Function compara as claims dos dois antes do
`updateUser`; numa API própria, a rota de equipe faz a mesma comparação antes de gravar.

**Sem quebrar quem está no ar.**

- O dono continua gerindo todos. A empresa com um dono só precisa de uma saída quando ele perde o acesso (o
  suporte, por fora da API): não feche essa sem perguntar à pessoa.
- A troca da própria senha costuma passar pelo serviço de login, não pela rota de gestão: confira que a tela
  de perfil não usa a rota de gestão para isso, ou mantenha o "alvo sou eu" liberado.
- Mantenha o corpo e a resposta; o caso novo é só o 403.

## Como provar que fechou

- **A tentativa recusada:** a mesma chamada do `gerente-a` sobre o dono recebe 403, e o dono continua entrando
  com `{{senha_a}}` (e com o papel e o status de antes).
- **O controle ainda passa:** o dono troca a senha do gerente pela mesma rota (e desfaz); o gerente ainda
  gere quem está abaixo dele (a `recepcao-a`); e cada um troca a própria senha.
