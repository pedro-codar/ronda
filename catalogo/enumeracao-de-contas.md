# Resposta que diz se a conta existe (enumeração de contas)

Login, cadastro, nova senha ou uma função de "já existe?" respondem diferente quando o e-mail, o telefone
ou o documento já tem conta; vale onde a área tem essas telas ou função aberta a quem não está logado.

## O que é

Saber quem tem conta já é informação: num sistema de clínica, dizer que um e-mail tem cadastro diz que a
pessoa é paciente dali. E a lista de contas que existem é o primeiro passo da força bruta e do golpe por
e-mail. O Supabase Auth cuida do básico (senha errada e e-mail inexistente dão a mesma mensagem; a nova
senha responde igual), mas o projeto costuma abrir a porta por fora: a função `email_existe(p_email)` que
a tela de cadastro chama ao sair do campo, executável por `anon`; a Edge que procura o paciente pelo
documento antes de cadastrar; o cadastro com a confirmação desligada, que responde "já registrado" ao
e-mail que existe.

## Onde achar

```sql
-- funções que o anon executa e que conferem existência por e-mail, telefone ou documento
select p.proname, pg_get_function_identity_arguments(p.oid) as args, p.prorettype::regtype as devolve
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')
   and (p.proname ~* '(exist|disponivel|available|check|verifica|busca|find)'
        or pg_get_function_identity_arguments(p.oid) ~* '(email|telefone|phone|cpf|documento|document)')
 order by 1;

-- tabelas com e-mail ou documento que o anon lê (aí é exposição, não só enumeração)
select table_name, column_name from information_schema.column_privileges
 where grantee = 'anon' and privilege_type = 'SELECT' and table_schema = 'public'
   and column_name ~* '(email|telefone|phone|cpf|documento)';
```

No front: as chamadas ao Auth (`signInWithPassword`, `signUp`, `resetPasswordForEmail`, `signInWithOtp`)
e as RPCs ou Edges chamadas no `onBlur` dos campos de e-mail e documento. No `config.toml`,
`enable_confirmations` (desligada, o `signup` revela o e-mail que existe).

Não é achado sozinho: a mensagem diferente atrás do login, para quem já é da equipe (o administrador que
convida um e-mail e ouve "já está na sua clínica").

## Como provar

- **Prova:** `enumeracao` (regra 7 do juiz): as duas do atacante, o valor que existe × o que não existe.
  Escreve: não para as funções; sim para o cadastro pelo Auth (cria conta).
- **Vazou quando:** as duas respostas são distinguíveis de forma estável (status, corpo, mensagem, campo
  a mais), sem contar ids, datas, tokens e o valor enviado.

```sh
req --area <área> --como sem-login --repetir 2 GET '/rest/v1/rpc/email_existe?p_email={{email_a}}'
req --area <área> --como sem-login --repetir 2 GET '/rest/v1/rpc/email_existe?p_email={{email_inexistente}}'
```

Variações, em ordem de valor:

1. Documento ou telefone: a mesma função (ou a Edge do cadastro) com o documento do dono da A × um que
   ninguém tem.
2. Auth: `POST '/auth/v1/token?grant_type=password'` com senha errada para `{{email_a}}` × para
   `{{email_inexistente}}`; e `POST /auth/v1/otp` com os dois (o login por código pode responder
   diferente quando `should_create_user` é falso).
3. Cadastro pelo Auth: `POST /auth/v1/signup` com `{{email_a}}` × `{{email_novo}}`. Com a confirmação
   ligada, o Supabase devolve um usuário falso para o e-mail que existe (`identities` vazio): compare o
   corpo inteiro, não só o status.

Armadilhas:

- `--repetir 2` em cada uma mostra que a diferença é estável (regra 7), e não um acaso.
- O tempo de resposta não conta como diferença aqui: o `req` não mede com precisão para provar.
- Função que existe para o cadastro funcionar ainda é achado, mas o conserto precisa manter a tela de
  cadastro funcionando.

## Como consertar

**Quem chama.** `grep -rn "email_existe" src supabase/functions`: quase sempre é só a tela de cadastro (e
às vezes o convite da equipe, já logado). Anote o que a tela faz com a resposta e com um erro.

**O conserto mínimo.** A pergunta "esta conta existe?" sai do alcance de quem não está logado; para quem
está logado e precisa dela (o administrador que convida), ela responde só dentro da empresa dele.

```sql
revoke execute on function public.email_existe(text) from public, anon;
grant execute on function public.email_existe(text) to authenticated;

create or replace function public.email_existe(p_email text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.vinculos v join auth.users u on u.id = v.usuario_id
     where lower(u.email) = lower(p_email) and v.clinica_id in (select public.minhas_clinicas())
  )
$$;
```

O cadastro público deixa o Auth decidir: com a confirmação ligada, o `signUp` responde igual para o e-mail
que existe e o que não existe, e quem já tem conta recebe o aviso no próprio e-mail. A mensagem da tela
passa a ser "confira seu e-mail" nos dois casos.

**Sem quebrar quem está no ar.**

- A tela publicada continua chamando a função como `anon` e passa a receber 401: confira que ela trata o
  erro como "não sei" e segue o cadastro, sem travar. Se ela travar, mantenha a função para `anon` por uma
  versão, respondendo sempre `false` (mesma assinatura), e tire o `grant` quando a tela nova estiver no ar.
- Para a confirmação do Auth e o que ela pede da tela, veja
  [email-sem-confirmacao](email-sem-confirmacao.md).

## Como provar que fechou

- **O ataque recusado:** as mesmas duas requisições sem login recebem a mesma resposta (401 nas duas, ou
  `false` nas duas), e o cadastro pelo Auth devolve o mesmo formato para o e-mail que existe e o novo.
- **O controle ainda passa:** o dono da empresa A, logado, pergunta pelo e-mail de alguém da A e recebe
  `true` (e `false` para o e-mail da B); a tela de cadastro, sem login, completa o cadastro de uma conta
  nova até o fim.
