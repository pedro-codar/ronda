# Como usar o catálogo

O catálogo é conhecimento, não roteiro. Cada página descreve um **jeito de errar** que se repete em sistemas
com vários clientes, papéis e regras: o sistema confia num id que vem do pedido, a permissão só existe na
tela, a ação dá para repetir, um segredo foi parar no navegador. A página não diz onde procurar no projeto:
o Claude da pessoa já conhece o repositório dela. Ela diz como esse erro costuma aparecer em stacks
diferentes (Supabase/Postgres, Firebase, uma API própria em Node, Next ou Express), para que ele reconheça o
equivalente no código que tem na frente, qualquer que seja a stack.

As regras que decidem cada veredito estão em [`skills/ronda/JUIZ.md`](../skills/ronda/JUIZ.md); leia o juiz
antes da primeira comprovação.

## O catálogo e o mapa do negócio

O catálogo é a camada geral: vale para qualquer projeto. O que é de cada negócio fica no **mapa do negócio**
do projeto: quem são os atores (a empresa cliente, a equipe e os papéis dela, o usuário de fora, quem não
tem conta), o que cada um pode fazer e as regras que nunca podem quebrar ("cada clínica só vê os próprios
pacientes", "só o gerente estorna", "o cupom vale uma vez", "o plano gratuito tem três usuários").

Cada página termina "O que é" com **a regra de negócio que ela costuma quebrar**. É a ponte entre as duas
camadas: a regra do mapa diz o que importa naquele negócio; a classe diz de que jeitos aquela regra costuma
ser quebrada pela técnica. Uma regra do mapa sem nenhuma classe que a cubra é sinal de procurar além do
catálogo; uma classe sem nenhuma regra do mapa que ela quebre vale menos naquele projeto.

## As seções de uma página

Toda página tem a mesma forma (o [`_MODELO.md`](_MODELO.md)), para o Claude achar o que procura sem ler tudo:

1. **A abertura**, a linha logo abaixo do título: o jeito de errar e em que tipo de área vale olhar. É por
   ela que se escolhem as classes de uma inspeção.
2. **O que é:** o conceito, sem stack, as variantes do mesmo erro e a regra de negócio que ele quebra.
3. **Onde achar:** como costuma aparecer, em exemplos curtos de stacks diferentes, e o que não é achado.
   Os exemplos ilustram; o equivalente no projeto pode ter outro nome e outra forma.
4. **Como provar:** a comprovação em linguagem simples, a prova do juiz, quando vazou e a sequência de `req`
   (o controle primeiro, depois a comprovação).
5. **Como consertar:** quem chama, o conserto mínimo (com código de uma stack e como fica nas outras) e como
   não quebrar quem está no ar.
6. **Como provar que fechou:** a mesma comprovação recusada e o controle ainda passando.

## A comprovação

Toda comprovação segue as mesmas regras, em toda classe:

- **Só no sistema da própria pessoa**, no ambiente local (ou no laboratório do ar), nunca na produção de
  ninguém.
- **Com as contas de teste que o próprio Ronda criou** (as empresas A e B do cenário, as contas de cada
  papel, a conta nova do cadastro público). Nunca com a conta de uma pessoa de verdade, nunca com dado de
  cliente real.
- **Nada destrutivo.** A leitura não muda nada. A escrita mexe só no dado de teste, guarda o "antes" e é
  desfeita no fim. O lote que dispara serviço de fora (e-mail, mensagem, IA, cobrança) só com a aprovação
  do dia.
- **Controle e comprovação, os dois gravados.** Só conta o que tem as duas evidências do `req`: quem tem
  direito consegue (o controle) e quem não tem também consegue (a comprovação). As regras 11 e 12 do juiz.

## A ordem numa inspeção

1. Leia o mapa do negócio do projeto e a abertura de cada classe; escolha as que valem na área.
2. Para cada classe escolhida, reconheça no código da área o equivalente dos exemplos de **Onde achar**.
3. Comprove pela página (**Como provar**).
4. Todo `vazou` vira achado na hora (`achado novo`), com o conserto de **Como consertar** já adaptado ao
   código do projeto: quem recebe o achado não precisa ser especialista para pedir ao Claude que aplique.
5. Depois do conserto, **Como provar que fechou**: a mesma comprovação recusada e o controle ainda passando.

No fim da rodada, toda classe do catálogo aparece no relatório: testada (com os vereditos) ou não testada,
com o motivo. O catálogo é piso, não teto: a vulnerabilidade que não cabe em nenhuma classe também se procura
e se comprova pelas mesmas regras.

## As classes

| Página | O jeito de errar | Prova |
|---|---|---|
| [rls-ausente-ou-frouxo](rls-ausente-ou-frouxo.md) | A regra de acesso não separa um cliente do outro | `leitura`, `escrita` |
| [definer-sem-guarda](definer-sem-guarda.md) | A rotina com poder de administrador confia no id que veio do pedido | `leitura`, `diferencial` |
| [sem-autenticacao](sem-autenticacao.md) | O que devia exigir login responde a qualquer um | `leitura`, `diferencial` |
| [exposicao-excessiva](exposicao-excessiva.md) | A resposta traz mais do que aquela pessoa devia ver | `leitura` |
| [papel-so-na-tela](papel-so-na-tela.md) | A permissão do papel só existe na tela | `escrita`, `leitura` |
| [alvo-de-papel-acima](alvo-de-papel-acima.md) | Quem gere a equipe consegue agir sobre quem está acima dele | `escrita` |
| [usuario-externo-como-equipe](usuario-externo-como-equipe.md) | O cliente final é tratado como se fosse da equipe | `leitura`, `escrita` |
| [valor-de-negocio-do-cliente](valor-de-negocio-do-cliente.md) | O valor de negócio vem do pedido, e não do servidor (preço, status, papel) | `escrita` |
| [autoria-forjada](autoria-forjada.md) | O autor do registro é quem o pedido diz, e não quem está logado | `escrita` |
| [edge-confia-no-pedido](edge-confia-no-pedido.md) | O servidor com acesso total confia na empresa que veio no pedido | `leitura`, `escrita` |
| [metadados-do-usuario](metadados-do-usuario.md) | O papel ou a empresa vêm de um campo que o próprio usuário escreve | `leitura` |
| [email-sem-confirmacao](email-sem-confirmacao.md) | O sistema confia num e-mail que ninguém provou ser de quem se cadastrou | `diferencial` |
| [enumeracao-de-contas](enumeracao-de-contas.md) | A resposta conta se a conta existe (enumeração de contas) | `enumeracao` |
| [sem-limite-de-repeticao](sem-limite-de-repeticao.md) | O sistema não conta quantas vezes a mesma coisa é pedida | `limite` |
| [acao-unica-repetida](acao-unica-repetida.md) | A ação que só devia acontecer uma vez dá para repetir | `escrita` |
| [corrida](corrida.md) | A conferência e a gravação não acontecem juntas (corrida) | `escrita` |
| [url-do-cliente](url-do-cliente.md) | O servidor usa um endereço que o cliente escolheu (retorno, link gravado, busca) | `diferencial` |
| [segredo-no-navegador](segredo-no-navegador.md) | Um segredo do servidor foi parar no navegador | `leitura` |
| [storage-sem-separacao](storage-sem-separacao.md) | O arquivo de um cliente fica ao alcance de outro | `leitura`, `escrita` |
| [realtime-sem-autorizacao](realtime-sem-autorizacao.md) | O canal de tempo real entrega o que é de outro cliente | `leitura`, `escrita` |
| [plano-so-na-tela](plano-so-na-tela.md) | O limite do plano ou da assinatura só existe na tela | `escrita` |

O nome do arquivo é o id da classe: o código do Ronda e o `.ronda/` de cada projeto apontam para ele. Por
isso algumas classes têm id com nome de ferramenta (`rls-`, `definer-`, `edge-`, `storage-`, `realtime-`)
e título pelo conceito: vale o título. Página nova segue o [`_MODELO.md`](_MODELO.md) e entra nesta tabela;
o teste `test/catalogo.test.ts` confere as duas coisas.

## A camada de plataforma

As classes são gerais de propósito: o exemplo de Supabase numa classe é um entre três. Mas cada plataforma
tem os seus jeitos próprios de cair numa classe (o RLS desligado, a view que roda como o dono, o bucket
público, a função que nasce chamável pela API), e os comandos para conferir. Esse saber fica numa página
por plataforma, em [`plataformas/`](plataformas/), que o Claude lê **só quando o projeto usa aquela
plataforma**:

- [Supabase](plataformas/supabase.md): o projeto tem `supabase/config.toml`, `supabase/migrations/` ou
  `@supabase/supabase-js` no front.

A ligação é sempre da plataforma para a classe. Cada armadilha da página da plataforma é um `###` com a
linha `**Classe:**`, que aponta pelo id para a classe (ou as classes) em que ela se encaixa, e, quando
existe, o nome do aviso da própria plataforma. A armadilha diz como reconhecer e conferir naquela
plataforma; a classe continua dizendo como comprovar, consertar e provar que fechou. Por isso a página de
plataforma não tem as cinco seções de uma classe, não entra na tabela acima nem na cobertura da rodada, e
não ganha id: o achado é sempre de uma classe.

Plataforma nova (por exemplo `plataformas/firebase.md`) segue a forma da do Supabase: título, "Como ler
esta página", "As armadilhas" (cada uma com a sua linha `**Classe:**`) e, se a plataforma tem, a tabela
dos avisos dela mapeados para as classes. Ela entra na lista acima, e o teste confere que cada
`**Classe:**` aponta para uma classe que existe.

## O cenário e o perfil do projeto

O `cenario criar` monta, no ambiente local do projeto, duas empresas de teste a partir do perfil
(`<projeto>/.ronda/`): a **empresa A**, dona dos dados marcados, e a **empresa B**, outra cliente do mesmo
sistema. O perfil diz como o projeto chama a empresa (clínica, escola, loja), quais são os papéis, onde o
canário é gravado e quais objetos da empresa A ganham id marcado. O `cenario conferir` diz se está tudo lá;
o `cenario apagar` desfaz.

## O `req`

Toda requisição de comprovação passa por ele (`node "${CLAUDE_PLUGIN_ROOT}/src/cli.ts" req ...`; nas páginas
aparece só `req`). Ele fala só com a API local do projeto e grava a evidência: pedido, resposta, curl e, em
toda escrita, as linhas de antes.

```sh
req --area <área> --como <quem> [--rotulo "<nome>"] [--repetir N [--paralelo]] [--header '<cabeçalho>'] \
  [--autorizacao <nome>] <MÉTODO> '<caminho>' [--body '<json>' | --arquivo <arquivo> | --campo 'nome=valor'...]
```

- **`--como`:** `empresa-a` (o dono da empresa A, o controle de quase tudo), `empresa-b` (o dono da B),
  `sem-login` (sem conta, só com o que o app público carrega), e a conta fixa de cada papel da empresa A que
  o perfil declara, com o nome do papel: `<papel>-a` (nas páginas, `recepcao-a` é um papel restrito da
  equipe e `paciente-a` um usuário do portal, os exemplos da clínica). O reteste só fecha um achado com a
  MESMA conta que comprovou, por isso o perfil de dentro da empresa é sempre o fixo.
- **`--como nova`:** qualquer um que se cadastra pelo cadastro público. É a última conta que o `req`
  cadastrou com `{{email_novo}}` (abaixo); se ainda não há nenhuma, o `req` cadastra uma antes, numa
  evidência própria. Se o cadastro local pede a confirmação do e-mail, o `req` segue o link que chegou à
  caixa local (quem se cadastra é dono do e-mail que usou) e grava a confirmação noutra evidência; sem o
  e-mail na caixa, ele recusa dizendo que a conta ficou sem confirmar. Na rodada e no achado, quem comprova
  é `nova`, qualquer que seja o e-mail: o reteste fecha o achado com outra conta nova. Uma conta nova certa:
  `--como <e-mail dela>`. O `cenario apagar` tira todas do ambiente local.
- **Caminho, nunca URL**, entre aspas simples: a base é sempre a API local do projeto. Hoje ela é a do
  Supabase local (`/rest/v1/...`, `/rest/v1/rpc/...`, `/functions/v1/...`, `/storage/v1/...`,
  `/auth/v1/...`), e é por isso que a maioria dos exemplos das páginas tem essa forma. Numa API própria, o
  caminho é a rota que a tela chama (`/api/pacientes/{{paciente_a}}`): as páginas mostram as duas formas
  quando a diferença importa.
- **Marcadores**, no caminho e no corpo: `{{empresa_a}}`, `{{empresa_b}}`, `{{usuario_a}}` e
  `{{usuario_b}}` (os donos), `{{email_a}}`, `{{senha_a}}`, `{{email_b}}`, `{{email_inexistente}}`,
  `{{canario_a}}` (o texto do canário) e `{{<objeto>_a}}` para cada objeto marcado do perfil (nas páginas,
  `{{paciente_a}}`). A conta nova: `{{email_novo}}` gera, a cada `req`, um e-mail e uma senha que
  ninguém usou (`{{senha_nova}}` no mesmo envio é a senha dele); o `req` imprime o e-mail e guarda o par em
  `.ronda/dados/contas-novas.json`. Depois, `{{email_nova}}` e `{{senha_nova}}` são os da última conta nova
  (ou da que manda, com `--como nova`). A senha nunca vai para a evidência.
- **Id de ninguém**, para o diferencial: `00000000-0000-4000-8000-000000000000`.
- **`--repetir N` e `--paralelo`:** limite de tentativas, repetição e corrida, numa evidência só. Sem
  marca que muda, os N envios são iguais. Com `{{n}}` (o número do envio, de 1 a N, em qualquer lugar:
  caminho, corpo, cabeçalho, campo) ou `{{email_novo}}` (uma conta nova por envio), cada envio leva os
  valores dele, e a evidência guarda o que foi em cada um (`repeat.envios`) e as respostas diferentes
  (`repeat.variantes`). É assim que se comprova a corrida de N cadastros contra um teto: N pedidos ou
  cadastros com e-mails diferentes, ao mesmo tempo (o único do banco barra os iguais e esconde a
  vulnerabilidade).
- **Limite do login:** com o alvo no `/auth/v1/...`, o `req` mostra (e a evidência guarda) o limite de
  tentativas que vale no local (`[auth.rate_limit]` do config.toml, ou o padrão do Supabase). Repetir menos
  que ele não comprova nada (regra 8 do juiz).
- **`--arquivo <caminho>`:** com `POST`, `PUT` ou `PATCH`, manda os bytes do arquivo como estão, como corpo
  (o Storage aceita assim, sem multipart; o `req` não troca marca dentro do arquivo); o tipo vem da extensão
  (ou de um `--header 'Content-Type: ...'`). A evidência guarda o nome, o tamanho, o tipo e o sha256, e o
  conteúdo só quando é texto de até 2 000 bytes. O que subiu, o `cenario apagar` tira no fim (pela API,
  como quem subiu).
- **`--campo 'nome=valor'` e `--campo 'nome=@<arquivo>'`:** um formulário multipart (o que a tela manda com
  `FormData`), no lugar do `--body` e do `--arquivo`; o valor aceita marcas, e `;type=<tipo>` depois do
  arquivo troca o tipo da extensão. A evidência guarda cada campo, e o arquivo pelo mesmo resumo (com o
  sha256). Um texto que começa com `@` vai escrito `\@`.
- **`--autorizacao <nome>`:** o Authorization próprio que o projeto aceita além do login (token de parceiro,
  chave de API do próprio projeto), só quando o cenário o declara em `"autorizacoes"` e só com `--como
  sem-login` (ele entra no lugar do login). A trava recusa a chave de serviço, a chave secreta, a chave
  "live" de um provedor e o token de um ambiente de fora. O valor nunca vai para a evidência (o curl usa
  `$AUTORIZACAO_<NOME>`, do `token`). O `--header Authorization` continua recusado.
- **Serviço de fora:** a rota, a função do banco ou o gatilho que fala com e-mail, mensagem, IA ou cobrança
  sai da máquina. O `req` confere antes de mandar: uma requisição pontual passa com aviso; o lote
  (`--repetir`), só com a aprovação do dia que a pessoa dá (`aprovar lote <alvo> --vezes N --por "<quem>"`).
  Sem ela, ele recusa e deixa a pendência na caixa (o juiz, "Depois do veredito").

## O `canal`

O `req` do tempo real (`node "${CLAUDE_PLUGIN_ROOT}/src/cli.ts" canal ...`): abre o WebSocket do Realtime
local como cada conta de `--como` (repita a opção: a dona e a conta que comprova ouvem juntas, na mesma
janela), assina uma tabela publicada (`--tabela`, com `--filtro` e `--evento`) ou um tópico (`--topico`, com
`--privado`), escuta `--segundos` e grava uma evidência por conta: a entrada (sem o token), o que chegou e
os canários. A provocação vai no mesmo comando, depois que todos entraram: `--provocar-como <conta>` com
`<MÉTODO> <caminho>` (pelo `req`, numa evidência própria) ou com `--presenca <json>`. As marcas valem como
no `req`. O jeito de comprovar está em [`realtime-sem-autorizacao`](realtime-sem-autorizacao.md).

```sh
canal --area <área> --como empresa-a --como empresa-b --tabela <tabela> --filtro 'clinica_id=eq.{{empresa_a}}' \
  --provocar-como empresa-a PATCH '/rest/v1/<tabela>?id=eq.{{<objeto>_a}}' --body '{"<coluna>":"{{canario_a}}"}'
```

## Ler o estado local (só leitura)

O que vale é o estado que está rodando, não o arquivo antigo: a migration velha não é o estado atual, e a
regra ou a função pode ter sido trocada depois. Leia sempre sem escrever:

- **Supabase / Postgres:** o Postgres local, numa transação somente leitura. O `project_id` está no
  `supabase/config.toml`; o corpo de uma função sai de `pg_get_functiondef`.

  ```sh
  docker exec $(docker ps -qf name=supabase_db_<project_id>) psql -U postgres -At \
    -c "set default_transaction_read_only = on" -c "<consulta>"
  ```

  As consultas que reconhecem cada armadilha estão em [`plataformas/supabase.md`](plataformas/supabase.md).
- **Firebase:** as regras que o emulador carregou (`firestore.rules`, `storage.rules`, o `firebase.json`
  diz quais), e as Cloud Functions do repositório.
- **API própria:** o código da rota e do middleware que a atende, e o esquema do banco que ela usa.

## Os exemplos das páginas

Os exemplos usam domínios inventados. O principal é uma clínica: `clinicas` (a empresa), `vinculos` (quem
trabalha em qual clínica e com que papel), `pacientes`, `consultas` e `prontuarios`; às vezes uma escola
(`escolas`, `alunos`, `notas`), uma loja (`pedidos`, `cupons`) ou um SaaS por assinatura. Troque pelos
nomes do projeto. Nos consertos em Postgres aparecem duas funções de apoio; se o projeto não tem nada
parecido, o primeiro conserto as cria:

```sql
-- as empresas de quem chama, lidas da sessão (nunca do pedido)
create or replace function public.minhas_clinicas()
returns setof uuid
language sql stable security definer set search_path = ''
as $$
  select v.clinica_id from public.vinculos v where v.usuario_id = (select auth.uid())
$$;

-- quem chama tem um destes papéis nesta clínica?
create or replace function public.tem_papel(p_clinica uuid, variadic p_papeis text[])
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.vinculos v
     where v.usuario_id = (select auth.uid()) and v.clinica_id = p_clinica and v.papel = any (p_papeis)
  )
$$;

revoke execute on function public.minhas_clinicas(), public.tem_papel(uuid, text[]) from public, anon;
grant execute on function public.minhas_clinicas(), public.tem_papel(uuid, text[]) to authenticated;
```

As duas são `SECURITY DEFINER` para que a policy de `vinculos` não precise ler a própria tabela (o que
entraria em recursão), e leem só a sessão: não recebem o usuário por parâmetro. Numa API própria, o
equivalente é um middleware que carrega, a partir da sessão, as empresas e os papéis de quem chama
(`req.usuario`), e que toda rota usa; no Firebase, um documento do usuário (ou os custom claims, que só o
servidor grava) que as regras leem com `get()`.

## O método do conserto

Vale para toda classe, e cada página só diz o que é dela:

1. **Mapear quem chama antes de mudar.** O que vai ser fechado tem caminhos legítimos: as telas, as rotas e
   funções do servidor, as outras funções e gatilhos do banco, o agendador e os webhooks. Cada um vira um
   controle do reteste.
2. **O conserto mínimo.** Feche o caminho de quem não tem direito e só ele. Não aproveite para reescrever a
   função, renomear coluna nem mudar regra de negócio: isso é outra mudança, com outro teste.
3. **Mudança nova, versionada.** No banco, uma migration nova; nunca a edição de uma que já rodou. Para
   mudar uma função, parta da definição que está rodando agora, não do arquivo antigo: outra mudança pode
   tê-la trocado depois, e reaplicar um corpo velho desfaz o que veio depois.
4. **Compatível com o app que está no ar.** A versão publicada do app continua chamando o que chamava até
   a nova chegar a todos (e o app de celular demora). Mantenha a assinatura das funções e das rotas, os
   nomes dos campos e o formato das respostas; quando o conserto pede mudar um contrato, expanda antes de
   contrair: primeiro o caminho novo ao lado do velho, depois o app passa a usá-lo, e só numa mudança
   seguinte o velho sai.
5. **Se fechar exige mudar o que alguém com direito faz** (uma tela some para um papel, um recurso passa a
   ser de outro plano), não decida sozinho: o achado diz as opções e quem decide é a pessoa.
6. **Provar que fechou**, pela página da classe: a mesma comprovação recusada, o controle ainda passando, e
   cada caminho do passo 1 ainda funcionando para quem tem direito.

## Local × produção

O local comprova o código: tabelas, regras de acesso, funções, gatilhos, rotas e o que está versionado no
repositório. Não comprova a configuração que só existe no painel da produção: limites e confirmação de
e-mail do login, URLs de retorno permitidas, buckets e segredos criados à mão. Achado que depende disso sai
com o veredito do local e uma dúvida: "vale no local; conferir a configuração de produção".

## O catálogo cresce

Este catálogo, o do Ronda, é de todo projeto e é fixo: entra aqui só o que vale para qualquer um (um jeito
de errar novo, uma armadilha de comprovação que leva a veredito errado, um conserto melhor), e só pelos
mantenedores do Ronda. O que é de um projeto só (o nome da função de permissão dele, a tabela que guarda o
papel, o caminho que a tela usa, o jeito de errar que só ele tem) vai para o perfil do projeto, em `.ronda/`,
e a próxima inspeção daquele projeto lê de lá. O que é de um negócio só (quem pode o quê) vai para o mapa
do negócio.

## O catálogo do projeto aprende

Cada projeto tem o seu catálogo, em `<projeto>/.ronda/catalogo/`, versionado no repositório dele junto com o
resto do perfil. A inspeção o lê junto com este (`catalogo lista`, `catalogo ver <classe>`). Ele é do projeto:
nada dele é enviado a lugar nenhum, e nada volta para o Ronda. Tem duas coisas:

- **Aprendizado de uma classe que já existe** (do Ronda ou do projeto): `<classe>.aprendizado.md`, uma linha
  datada por caso, `- (AAAA-MM-DD, <área>) <o caso>. Onde apareceu: <...>. Muda: <o que mudou no jeito de achar
  ou de comprovar>.` Quem grava é a própria inspeção (`catalogo aprender`), sem perguntar, e o relatório da
  rodada o cita. Ninguém apaga nem reescreve a linha de outra rodada; a que envelheceu ganha no fim
  ` (superado em AAAA-MM-DD: <motivo>)`.
- **Classe nova**: `<id>.md`, no formato do [`_MODELO.md`](_MODELO.md), que a pessoa aprovou. Ela nasce como
  proposta (`catalogo propor`) na caixa de pendências, com o texto pronto e as opções aprovar, ajustar e
  recusar, e só entra com a aprovação; vale a partir da rodada seguinte. O frontmatter opcional `tipos:`
  (tabela, view, funcao, gatilho, edge, bucket) e `sinal:` (uma expressão regular procurada no nome e no código
  do objeto) faz o `mapa` sugeri-la nos objetos certos.

### As quatro condições do aprendizado

Grava quando as **quatro** valem:

1. **É deste projeto:** cita uma função, tabela, rota, papel ou jeito de errar daqui. O que vale para qualquer
   projeto (o que é IDOR, que dois pedidos em paralelo passam juntos pela conferência antes do `insert`) já
   está nas classes ou o Claude já sabe, e não entra.
2. **Muda a próxima inspeção:** faz achar o que a página da classe não acharia, ou evita uma comprovação
   errada ou inconclusiva (a armadilha que custou tempo nesta rodada).
3. **Foi visto nesta rodada:** comprovado pelo `req` ou conferido no código ou no banco. Hipótese, dúvida e
   "falta no cenário" não entram (vão para as Dúvidas do relatório).
4. **Não repete a classe:** leia a página e o anexo antes. O mesmo padrão em outro objeto não entra, a não ser
   que o jeito de achá-lo seja outro.

Nunca entra: o achado em si (ele está nos achados), o problema do próprio Ronda (vai para o relatório) e o que
é de um dia só.

### As quatro condições da classe nova

Propõe quando as **quatro** valem (o `catalogo propor` confere a primeira e a forma; as outras são suas):

1. **Vazou nesta máquina:** um `vazou` pelas regras do juiz (controle e comprovação gravados pelo `req`, a
   marca da empresa A onde não devia), numa rodada fechada, com o achado registrado. Hipótese não vira classe.
2. **Nenhuma classe cobre bem:** nem do Ronda nem do projeto. A vulnerabilidade veio da busca além do
   catálogo (`fora-do-catalogo`, ou uma classe cujos exemplos não a reconheceriam), com um `kind`. Se uma
   classe a reconheceria com um ajuste, é aprendizado dela, não classe nova.
3. **É um jeito de errar, não um objeto:** vale para outros objetos do projeto (a próxima tabela, a próxima
   rota). A vulnerabilidade de um objeto só é achado, não classe. O sinal mais forte é o mesmo `kind`
   vazando em duas áreas: aí a proposta é automática (o `fechar` avisa e a inspeção propõe).
4. **Ensina a próxima rodada sozinha:** a página diz como o erro costuma aparecer, como comprovar com
   controle e comprovação, como consertar e como provar que fechou, sem depender desta conversa.
