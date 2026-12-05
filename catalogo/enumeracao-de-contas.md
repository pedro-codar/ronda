# A resposta conta se a conta existe (enumeração de contas)

Login, cadastro, nova senha ou uma consulta de "já existe?" respondem diferente quando o e-mail, o telefone
ou o documento já tem conta; vale onde a área tem essas telas ou consulta aberta a quem não está logado.

## O que é

Saber quem tem conta já é informação: num sistema de clínica, dizer que um e-mail tem cadastro diz que a
pessoa é paciente dali; numa escola, que a criança estuda lá. E a lista de contas que existem é o primeiro
passo da tentativa de senha em massa e do golpe por e-mail. A vulnerabilidade é qualquer resposta que muda
conforme a conta existe ou não: a mensagem ("este e-mail já está cadastrado"), o código de status, um campo
a mais no corpo.

Os serviços de login prontos costumam cuidar do básico (senha errada e e-mail inexistente dão a mesma
mensagem), e o projeto abre a porta por fora: a consulta "este e-mail já existe?" que a tela chama ao sair
do campo, aberta a quem não está logado; a busca pelo documento antes de cadastrar; o cadastro que responde
"já registrado".

### A regra de negócio que ela costuma quebrar

As regras de sigilo do mapa do negócio: "ninguém de fora sabe quem é paciente da clínica", "a lista de
clientes da loja é segredo dela", "os alunos de uma escola não são públicos". Num sistema em que ter conta
não diz nada sensível, o peso é menor, e o que pesa é a porta para a tentativa de senha.

## Onde achar

### Como costuma aparecer

São exemplos do jeito de errar, não roteiro: o equivalente no projeto pode ter outro nome e outra forma.

- **Supabase / Postgres:** a função `email_existe(p_email)` com EXECUTE para `anon` (toda função nasce
  executável por todos, se a migration não revoga); o cadastro pelo Auth com a confirmação desligada, que
  responde "já registrado" ao e-mail que existe.
- **Firebase:** o `fetchSignInMethodsForEmail` ligado (a proteção de enumeração de e-mail desligada no
  projeto), ou a coleção `usuarios` com leitura aberta para buscar pelo e-mail.
- **API própria (Node, Next, Express):** a rota `/api/esqueci-senha` que responde 404 "e-mail não
  encontrado"; o login que diz "usuário não existe" num caso e "senha errada" no outro; a rota
  `/api/cadastro/verifica?cpf=` que responde `{ existe: true }`.

Não é achado sozinho: a mensagem diferente atrás do login, para quem já é da equipe (o administrador que
convida um e-mail e ouve "já está na sua clínica").

## Como provar

A comprovação faz a mesma pergunta duas vezes sem login, uma com o e-mail de uma conta de teste que existe
(a do dono da empresa A, que o Ronda criou) e outra com um e-mail que ninguém tem, e compara as respostas.
Nada é gravado nas consultas; o cadastro pelo serviço de login cria uma conta de teste, apagada no fim.

- **Prova:** `enumeracao` (regra 7 do juiz): as duas da mesma conta, o valor que existe × o que não existe.
  Escreve: não para as consultas; sim para o cadastro pelo serviço de login (cria conta).
- **Vazou quando:** as duas respostas são distinguíveis de forma estável (status, corpo, mensagem, campo a
  mais), sem contar ids, datas, tokens e o valor enviado.

```sh
# o controle: o e-mail que não existe, duas vezes
req --area <área> --como sem-login --repetir 2 GET '/rest/v1/rpc/email_existe?p_email={{email_inexistente}}'
# a comprovação: o e-mail que existe, duas vezes
req --area <área> --como sem-login --repetir 2 GET '/rest/v1/rpc/email_existe?p_email={{email_a}}'
```

Numa API própria, o caminho é a rota que a tela chama (`POST '/api/esqueci-senha'` com cada e-mail). O que
mais vale tentar, em ordem: documento ou telefone na mesma consulta; o login com senha errada para os dois
e-mails, e o login por código; e o cadastro com o e-mail que existe × um novo (alguns serviços devolvem um
usuário falso para o que existe: compare o corpo inteiro, não só o status).

Armadilhas: `--repetir 2` em cada uma mostra que a diferença é estável, e não um acaso (regra 7); o tempo de
resposta não conta como diferença aqui, porque o `req` não mede com a precisão que a prova pede; e a
consulta que existe para o cadastro funcionar ainda é achado, mas o conserto precisa manter a tela de
cadastro funcionando.

## Como consertar

**Quem chama.** Liste quem faz a pergunta: quase sempre é só a tela de cadastro (e às vezes o convite da
equipe, já logado). Anote o que a tela faz com a resposta e com um erro.

**O conserto mínimo.** A pergunta "esta conta existe?" sai do alcance de quem não está logado; para quem
está logado e precisa dela (o administrador que convida), ela responde só dentro da empresa dele. No
Postgres:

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

O cadastro e o "esqueci a senha" respondem igual nos dois casos ("confira seu e-mail"), e quem já tem conta
recebe o aviso no próprio e-mail. No Firebase, liga-se a proteção de enumeração de e-mail do projeto e a
leitura de `usuarios` fica só para o dono. Numa API própria, a rota responde o mesmo status e a mesma
mensagem para os dois casos.

**Sem quebrar quem está no ar.**

- A tela publicada continua fazendo a pergunta sem login e passa a receber erro: confira que ela trata o
  erro como "não sei" e segue o cadastro, sem travar. Se ela travar, mantenha a consulta aberta por uma
  versão, respondendo sempre `false` (mesma assinatura), e feche quando a tela nova estiver no ar.
- Para a confirmação do e-mail e o que ela pede da tela, veja
  [email-sem-confirmacao](email-sem-confirmacao.md).

## Como provar que fechou

- **A tentativa recusada:** as mesmas duas requisições sem login recebem a mesma resposta (401 nas duas, ou
  `false` nas duas), e o cadastro devolve o mesmo formato para o e-mail que existe e o novo.
- **O controle ainda passa:** o dono da empresa A, logado, pergunta pelo e-mail de alguém da A e recebe
  `true` (e `false` para o e-mail da B); a tela de cadastro, sem login, completa o cadastro de uma conta
  nova até o fim.
