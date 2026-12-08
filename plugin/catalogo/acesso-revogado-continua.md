# Desligar o acesso não desliga o que já foi entregue

Suspender o aplicativo delegado, remover alguém da equipe, desativar o usuário ou apagar o link de convite ou de
compartilhamento, e o token, a sessão ou o link já emitidos continuam aceitos e renováveis; vale onde a área
desliga acesso de alguém ou de algo.

## O que é

O sistema tem um botão para tirar o acesso: suspender o aplicativo de terceiro que age em nome dos usuários (ou
banir quem o fez), remover alguém da equipe, desativar o usuário, apagar o link de convite ou de
compartilhamento. O botão muda a situação no cadastro, mas o que já tinha sido entregue não passa por ali: o
token de acesso, a chave de renovação, a sessão aberta e o link assinado continuam valendo, porque o uso e a
renovação só conferem a assinatura e a validade, não a situação de agora. Quem perdeu o acesso continua lendo e
gravando, às vezes sem fim, porque a chave de renovação gera uma nova a cada vez.

As variantes do mesmo erro: suspender o aplicativo impede só as instalações novas, e as antigas continuam
renovando; a pessoa removida da equipe continua com o papel gravado dentro do token até ele vencer, e o token vale
por dias; desativar o usuário não encerra as sessões abertas; o link de compartilhamento apagado da lista continua
abrindo, porque o endereço assinado que já saiu vale por meses; o convite cancelado ainda é aceito, porque só a
assinatura do link é conferida.

Um caso pede atenção à parte: **banir ou bloquear a conta**. É o botão que a equipe aperta quando descobre quem
está atacando, e é comum ele só marcar a conta como banida no provedor de login: o login novo e a renovação passam
a ser recusados, mas o token de acesso que já saiu continua aceito pela API (pelo banco, pelas rotas, pelas
funções) até vencer, porque o uso confere só a assinatura e a validade. Quem ataca, já com o token na mão, segue
pelos minutos ou horas que faltam; com a validade aumentada, por dias.

### A regra de negócio que ela costuma quebrar

As regras de saída: "quem sai da clínica perde o acesso na hora", "o aplicativo suspenso não age mais em nome de
ninguém", "o aluno que trancou a matrícula não vê mais as notas da turma", "o link apagado não abre mais". No mapa
do negócio, toda ação de remover, suspender, desativar ou cancelar é candidata.

## Onde achar

### Como costuma aparecer

São exemplos do jeito de errar, não roteiro: o equivalente no projeto pode ter outro nome e outra forma.

- **Supabase / Postgres:** o papel ou a clínica gravados no token (pelo gancho de token, ou no `app_metadata`)
  e lidos pelas policies via `auth.jwt()`, em vez de ler o vínculo de agora: a pessoa removida continua com o
  papel até o token vencer, e a validade foi aumentada para dias; o "desativar" que grava `ativo = false` num
  perfil que nenhuma policy confere; e o link de arquivo gerado por `createSignedUrl` com validade de um ano,
  guardado no compartilhamento que depois é apagado. O banimento (`auth.admin.updateUserById` com
  `ban_duration`) recusa o login e a renovação, mas o token de acesso já emitido segue aceito pelo PostgREST,
  pelo Storage e pelas Edge Functions até o `exp` (o `jwt_expiry` do Auth, uma hora por padrão, às vezes
  aumentado); nada no banco confere se a conta está banida.
- **Firebase:** desativar o usuário no Admin SDK não invalida os tokens já emitidos, e a função que usa
  `verifyIdToken(token)` sem o segundo argumento (`checkRevoked`) aceita o token até ele vencer; os custom claims
  antigos ficam no token até a renovação.
- **API própria (Node, Next, Express), com acesso delegado (OAuth):** o botão de suspender grava
  `aplicativos.situacao = 'suspenso'`, mas a rota de renovação (`grant_type=refresh_token`) só confere a chave de
  renovação, e o middleware da API só confere a assinatura do token; a sessão em Redis que o "desativar usuário"
  não apaga; o JWT de trinta dias sem lista de revogação; o convite cujo link é conferido só pela assinatura.

Como olhar: siga os três caminhos (a ação de desligar, a renovação e o uso) e veja, em cada um, se a situação de
agora é conferida (o aplicativo, quem o fez, o vínculo, o usuário, o link) e se a ação de desligar revoga o que
já foi entregue (as instalações, as chaves de renovação, as sessões, os links).

Não é achado: o token de acesso curto (minutos) cuja renovação confere a situação de agora; a janela até ele
vencer é o normal, e só vira achado quando a validade é longa (horas, dias) ou o dado é sensível o bastante para
o negócio dizer que não pode esperar.

## Como provar

A comprovação usa só o que as contas de teste criaram: a empresa A instala um aplicativo de teste próprio (ou
convida uma conta de teste para a equipe, ou compartilha um registro de teste por link), a conta que recebeu o
acesso lê o dado da A, a A desliga o acesso pelo caminho normal do sistema, e a mesma conta tenta usar e renovar o
que já tinha. No fim, o que foi criado é apagado.

- **Prova:** `leitura` (regras 1 a 4 do juiz), o mesmo pedido em dois estados (antes e depois de desligar, com o
  `observado` de cada passo); `escrita` quando o acesso desligado ainda grava (regra 9). Escreve: sim (instalar,
  convidar e desligar mexem só no que as contas de teste criaram).
- **Vazou quando:** depois de desligado, o token, a sessão ou o link antigos ainda trazem a marca da empresa A, ou
  a chave de renovação antiga ainda devolve um token novo que traz a marca.

```sh
# o controle: com o acesso ligado, o aplicativo de teste (ou a conta convidada) lê o dado da A
req --area <área> --como recepcao-a GET '/api/pacientes/{{paciente_a}}'
# a A desliga o acesso pelo caminho normal (suspende o aplicativo, remove a pessoa, apaga o link)
req --area <área> --como empresa-a DELETE '/api/equipe/<vínculo da recepcao-a>'
# a comprovação: o mesmo pedido com o token de antes, e a renovação com a chave de antes
req --area <área> --como recepcao-a GET '/api/pacientes/{{paciente_a}}'
req --area <área> --como recepcao-a POST '/oauth/token' --body '{"grant_type":"refresh_token","refresh_token":"<a de antes>"}'
```

Num projeto Supabase, o uso é a mesma leitura da tela (`/rest/v1/pacientes?...`) e a renovação é
`/auth/v1/token?grant_type=refresh_token`. O que mais vale, em ordem: o aplicativo delegado (o que mais dura); a
pessoa removida da equipe; o usuário desativado; o link de compartilhamento ou de convite apagado.

Armadilhas: o token que venceu no meio do teste dá uma recusa que não prova nada, então faça a tentativa logo
depois de desligar e anote a validade; e a recusa no uso com a renovação ainda funcionando é `vazou`, porque a
chave nova traz o acesso de volta. No banimento, o controle é a conta de teste lendo o próprio dado antes; a
tentativa, o mesmo pedido com o token de antes, logo depois do banimento feito pelo caminho que a equipe usa
(no ambiente local; a conta banida é sempre de teste).

A comprovação pode travar por diferença do ambiente local, e não pelo código do achado: a troca de chave ou de
token do acesso delegado depende de uma extensão de criptografia ou de uma função de hash que, no local, está
em outro esquema ou em outra versão, e o app de teste não consegue nem receber o acesso para depois perdê-lo.
Antes de montar o app de teste, confira que a função de hash ou de assinatura que o fluxo usa responde no local
(chamada como o fluxo a chama). Se travar mesmo assim, não force: o achado fica como está, e o motivo do
`rodada fechar --sem-comprovar` nomeia a diferença do ambiente ("a extensão de criptografia está em outro
esquema no ambiente local; a troca de chave não roda aqui"), para a próxima rodada saber o que ajustar.

## Como consertar

**Quem chama.** Liste os caminhos que entregam acesso (o login, a instalação do aplicativo, o convite, o link) e
os que o usam ou renovam (o middleware da API, as policies, a rota de renovação, o gerador de link). Liste também
quem desliga: a tela do dono, o painel da equipe da plataforma, a rotina que desativa quem não paga.

**O conserto mínimo.** Desligar revoga o que já foi entregue, e o uso e a renovação conferem a situação de agora.
As duas pontas: a ação de desligar apaga (ou marca como revogadas) as instalações, as chaves de renovação, as
sessões e os links daquele aplicativo, pessoa ou compartilhamento; e o caminho de renovação (e o de uso, quando o
token é longo) recusa o que pertence a algo suspenso.

```ts
// suspender o aplicativo revoga o que ele já recebeu
await db.query('begin');
await db.query(`update aplicativos set situacao = 'suspenso' where id = $1`, [aplicativoId]);
await db.query(`update instalacoes set revogada_em = now() where aplicativo_id = $1 and revogada_em is null`, [aplicativoId]);
await db.query('commit');

// na renovação, a situação de agora, não a do dia em que a chave saiu
const { rows } = await db.query(
  `select 1 from instalacoes i join aplicativos a on a.id = i.aplicativo_id
    where i.id = $1 and i.revogada_em is null and a.situacao = 'ativo'`, [chave.instalacaoId]);
if (!rows.length) return res.status(401).json({ erro: 'acesso revogado' });
```

No Supabase, a policy lê o vínculo de agora (`minhas_clinicas()`), não o papel gravado no token; o desligar usa
`auth.admin.signOut` ou o banimento para encerrar as sessões; e o link de arquivo sai com validade curta, gerado
na hora por uma função que confere se o compartilhamento ainda existe. Banir corta a sessão: a validade do
token de acesso é curta (minutos), o banimento vem junto do encerramento das sessões, e, onde o dado não pode
esperar o token vencer, a policy (ou o middleware) confere a situação da conta a cada pedido:

```sql
-- a conta banida perde o acesso na hora, não quando o token vencer
create or replace function public.conta_ativa()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((select u.banned_until is null or u.banned_until < now()
                     from auth.users u where u.id = (select auth.uid())), false)
$$;
create policy pacientes_so_conta_ativa on public.pacientes as restrictive for all to authenticated
  using (public.conta_ativa());
```

No Firebase, desativar chama `revokeRefreshTokens(uid)`, e as funções usam `verifyIdToken(token, true)`.

**Sem quebrar quem está no ar.**

- Quem não foi desligado não pode perder a sessão: a revogação mira o aplicativo, a pessoa ou o link desligados,
  nunca todos.
- Conferir a situação a cada uso custa uma leitura: prefira conferir na renovação e encurtar a validade do token
  de acesso; conferir a cada uso só onde o dado é sensível.
- O desfazer é religar: o aplicativo volta a ativo e o usuário instala de novo; diga isso no achado, porque as
  instalações revogadas não voltam sozinhas.

## Como provar que fechou

- **A tentativa recusada:** depois de desligar, o mesmo pedido com o token antigo recebe 401 (ou 403) sem a marca
  da A, e a renovação com a chave antiga é recusada; o link apagado não abre; a conta banida, com o token de
  antes, é recusada no pedido seguinte ao banimento.
- **O controle ainda passa:** antes de desligar, a mesma conta lê o dado da A; outra conta ou outro aplicativo que
  não foi desligado continua lendo e renovando; e religar e instalar (ou convidar) de novo devolve o acesso.
