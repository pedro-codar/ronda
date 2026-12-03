# Como usar o catálogo

Cada página é uma classe de falha de projeto Supabase com várias empresas (os clientes do sistema) no mesmo
banco: o que é, como achar em qualquer projeto, como provar com evidência, como consertar no código do
projeto e como provar que fechou sem quebrar quem tem direito. As regras que decidem cada veredito estão em
[`skills/ronda/JUIZ.md`](../skills/ronda/JUIZ.md); leia o juiz antes da primeira prova.

## A ordem numa inspeção

1. Leia a linha de abertura de cada classe (o que é e quando vale testar) e escolha as que valem na área.
2. **Onde achar** lista os candidatos no banco local e no repositório do projeto.
3. **Como provar** diz a prova, a sequência de `req` (controle e ataque) e as armadilhas. Só conta o que
   tem as duas evidências gravadas pelo `req` (regras 11 e 12 do juiz).
4. Todo `vazou` vira achado na hora (`achado novo`), com o conserto de **Como consertar** já adaptado ao
   código do projeto: quem recebe o achado não precisa ser especialista para pedir ao Claude que aplique.
5. Depois do conserto, **Como provar que fechou**: o mesmo ataque recusado e o controle ainda passando.

No fim da rodada, toda classe do catálogo aparece no relatório: testada (com os vereditos) ou não testada,
com o motivo. O catálogo é piso, não teto: o furo que não cabe em nenhuma classe também se procura e se
prova pelas mesmas regras.

## As classes

| Página | A falha | Prova |
|---|---|---|
| [rls-ausente-ou-frouxo](rls-ausente-ou-frouxo.md) | Tabela ou view que não separa as empresas | `leitura`, `escrita` |
| [definer-sem-guarda](definer-sem-guarda.md) | Função `SECURITY DEFINER` que confia no id do parâmetro | `leitura`, `diferencial` |
| [sem-autenticacao](sem-autenticacao.md) | O que responde a quem só tem a chave pública | `leitura`, `diferencial` |
| [exposicao-excessiva](exposicao-excessiva.md) | Campo que aquele perfil não devia ver | `leitura` |
| [papel-so-na-tela](papel-so-na-tela.md) | Permissão de papel imposta só na tela | `escrita`, `leitura` |
| [alvo-de-papel-acima](alvo-de-papel-acima.md) | Ação sobre a conta de quem tem papel acima | `escrita` |
| [usuario-externo-como-equipe](usuario-externo-como-equipe.md) | Usuário do portal tratado como equipe | `leitura`, `escrita` |
| [valor-de-negocio-do-cliente](valor-de-negocio-do-cliente.md) | Preço, status ou papel decidido pelo cliente | `escrita` |
| [autoria-forjada](autoria-forjada.md) | Autor do registro escolhido pelo cliente | `escrita` |
| [edge-confia-no-pedido](edge-confia-no-pedido.md) | Edge com a chave de serviço que confia na empresa do pedido | `leitura`, `escrita` |
| [metadados-do-usuario](metadados-do-usuario.md) | Empresa ou papel decididos pelo `user_metadata` | `leitura` |
| [email-sem-confirmacao](email-sem-confirmacao.md) | Conta que age antes de confirmar o e-mail | `diferencial` |
| [enumeracao-de-contas](enumeracao-de-contas.md) | Resposta que diz se a conta existe | `enumeracao` |
| [sem-limite-de-repeticao](sem-limite-de-repeticao.md) | Força bruta e ação cara sem limite | `limite` |
| [acao-unica-repetida](acao-unica-repetida.md) | Ação de uso único que aceita repetição | `escrita` |
| [corrida](corrida.md) | Conferir e depois gravar sem trava | `escrita` |
| [url-do-cliente](url-do-cliente.md) | URL de retorno, gravada ou buscada que o cliente escolhe | `diferencial` |
| [segredo-no-navegador](segredo-no-navegador.md) | Segredo do servidor que chega ao navegador | `leitura` |
| [storage-sem-separacao](storage-sem-separacao.md) | Arquivo do Storage que outra empresa lê ou grava | `leitura`, `escrita` |
| [realtime-sem-autorizacao](realtime-sem-autorizacao.md) | Canal do Realtime que entrega o que não devia | `leitura`, `escrita` |
| [plano-so-na-tela](plano-so-na-tela.md) | Limite do plano ou assinatura imposto só na tela | `escrita` |

Página nova segue o [`_MODELO.md`](_MODELO.md) e entra nesta tabela; o teste `test/catalogo.test.ts` confere
as duas coisas.

## O cenário e o perfil do projeto

O `cenario criar` monta, no banco local do projeto, duas empresas de teste a partir do perfil
(`<projeto>/.ronda/`): a **empresa A**, dona dos dados marcados, e a **empresa B**, outra cliente do mesmo
banco. O perfil diz como o projeto chama a empresa (clínica, escola, loja), quais são os papéis, onde o
canário é gravado e quais objetos da empresa A ganham id marcado. O `cenario conferir` diz se está tudo lá;
o `cenario apagar` desfaz.

## O `req`

Toda requisição de prova passa por ele (`node "${CLAUDE_PLUGIN_ROOT}/src/cli.ts" req ...`; nas páginas
aparece só `req`). Ele fala só com a API local do projeto e grava a evidência: pedido, resposta, curl e, em
toda escrita, as linhas de antes.

```sh
req --area <área> --como <quem> [--rotulo "<nome>"] [--repetir N [--paralelo]] [--header '<cabeçalho>'] \
  [--autorizacao <nome>] <MÉTODO> '<caminho>' [--body '<json>' | --arquivo <arquivo> | --campo 'nome=valor'...]
```

- **`--como`:** `empresa-a` (o dono da empresa A, o controle de quase tudo), `empresa-b` (o dono da B),
  `sem-login` (só a chave pública), e a conta fixa de cada papel da empresa A que o perfil declara, com o
  nome do papel: `<papel>-a` (nas páginas, `recepcao-a` é um papel restrito da equipe e `paciente-a` um
  usuário do portal, os exemplos da clínica). O reteste só fecha um achado com o MESMO atacante, por isso
  o perfil de dentro da empresa é sempre o fixo.
- **`--como nova`:** qualquer um que se cadastra pelo cadastro público. É a última conta que o `req`
  cadastrou com `{{email_novo}}` (abaixo); se ainda não há nenhuma, o `req` cadastra uma antes, pelo
  `POST /auth/v1/signup` local, numa evidência própria. Se o Auth local pede a confirmação do e-mail, o
  `req` segue o link que chegou à caixa local (o atacante é dono do e-mail com que se cadastra) e grava a
  confirmação noutra evidência; sem o e-mail na caixa, ele recusa dizendo que a conta ficou sem confirmar.
  Na rodada e no achado, o atacante é `nova`, qualquer que seja o e-mail: o reteste fecha o achado com
  outra conta nova. Uma conta nova certa: `--como <e-mail dela>`. O `cenario apagar` tira todas do banco
  local (e as linhas que apontam para elas sem cascata).
- **Caminho, nunca URL:** `/rest/v1/...`, `/rest/v1/rpc/...`, `/functions/v1/...`, `/storage/v1/...`,
  `/auth/v1/...`, entre aspas simples. A base é sempre a API local.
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
  (`repeat.variantes`). É assim que se prova a corrida de N cadastros contra um teto: N pedidos ou
  cadastros com e-mails diferentes, ao mesmo tempo (o único do banco barra os iguais e esconde o furo).
- **Limite do Auth:** com o alvo no `/auth/v1/...`, o `req` mostra (e a evidência guarda) o limite de
  tentativas que vale no local (`[auth.rate_limit]` do config.toml, ou o padrão do Supabase). Repetir menos
  que ele não prova nada (regra 8 do juiz).
- **`--arquivo <caminho>`:** com `POST`, `PUT` ou `PATCH`, manda os bytes do arquivo como estão, como corpo
  (o Storage aceita assim, sem multipart; o `req` não troca marca dentro do arquivo); o tipo vem da extensão
  (ou de um `--header 'Content-Type: ...'`). A evidência guarda o nome, o tamanho, o tipo e o sha256, e o
  conteúdo só quando é texto de até 2 000 bytes. O que subiu ao Storage, o `cenario apagar` tira no fim
  (pela API, como quem subiu).
- **`--campo 'nome=valor'` e `--campo 'nome=@<arquivo>'`:** um formulário multipart (o que a tela manda com
  `FormData`), no lugar do `--body` e do `--arquivo`; o valor aceita marcas, e `;type=<tipo>` depois do
  arquivo troca o tipo da extensão. A evidência guarda cada campo, e o arquivo pelo mesmo resumo (com o
  sha256). Um texto que começa com `@` vai escrito `\@`.
- **`--autorizacao <nome>`:** o Authorization próprio que o projeto aceita além do login (token de parceiro,
  chave de API do próprio projeto), só quando o cenário o declara em `"autorizacoes"` e só com `--como
  sem-login` (ele entra no lugar do login). A trava recusa a service_role, a chave secreta, a chave "live" de
  um provedor e o JWT de um Supabase de fora. O valor nunca vai para a evidência (o curl usa
  `$AUTORIZACAO_<NOME>`, do `token`). O `--header Authorization` continua recusado.
- **Serviço de fora:** a Edge, a função do banco ou o gatilho da tabela que fala com e-mail, mensagem, IA ou
  cobrança sai da máquina. O `req` confere antes de mandar: uma requisição pontual passa com aviso; o lote
  (`--repetir`), só com a aprovação do dia que a pessoa dá (`aprovar lote <alvo> --vezes N --por "<quem>"`).
  Sem ela, ele recusa e deixa a pendência na caixa (o juiz, "Depois do veredito").

## O `canal`

O `req` do Realtime (`node "${CLAUDE_PLUGIN_ROOT}/src/cli.ts" canal ...`): abre o WebSocket do Realtime
local como cada conta de `--como` (repita a opção: a dona e o atacante ouvem juntos, na mesma janela),
assina uma tabela publicada (`--tabela`, com `--filtro` e `--evento`) ou um tópico (`--topico`, com
`--privado`), escuta `--segundos` e grava uma evidência por conta: a entrada (sem o token), o que chegou e
os canários. A provocação vai no mesmo comando, depois que todos entraram: `--provocar-como <conta>` com
`<MÉTODO> <caminho>` (pelo `req`, numa evidência própria) ou com `--presenca <json>`. As marcas valem como
no `req`. O jeito de provar está em [`realtime-sem-autorizacao`](realtime-sem-autorizacao.md).

```sh
canal --area <área> --como empresa-a --como empresa-b --tabela <tabela> --filtro 'clinica_id=eq.{{empresa_a}}' \
  --provocar-como empresa-a PATCH '/rest/v1/<tabela>?id=eq.{{<objeto>_a}}' --body '{"<coluna>":"{{canario_a}}"}'
```

## Ler o banco local (só leitura)

As consultas de **Onde achar** rodam no Postgres do Supabase local do projeto, sempre numa transação
somente leitura:

```sh
docker exec $(docker ps -qf name=supabase_db_<project_id>) psql -U postgres -At \
  -c "set default_transaction_read_only = on" -c "<consulta>"
```

O `project_id` está no `supabase/config.toml`. Confie no banco, não nas migrations: a migration antiga não
é o estado atual, e a função pode ter sido trocada depois. Para o corpo de uma função:
`select pg_get_functiondef('public.<nome>'::regproc);` (com sobrecarga, use `'public.<nome>(<tipos>)'::regprocedure`).

## Os exemplos das páginas

Os exemplos usam domínios inventados. O principal é uma clínica: `clinicas` (a empresa), `vinculos` (quem
trabalha em qual clínica e com que papel), `pacientes`, `consultas` e `prontuarios`; às vezes uma escola
(`escolas`, `alunos`, `notas`). Troque pelos nomes do projeto. Duas funções de apoio aparecem nos
consertos; se o projeto não tem nada parecido, o primeiro conserto as cria:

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
entraria em recursão), e leem só a sessão: não recebem o usuário por parâmetro.

## O método do conserto

Valem para toda classe, e cada página só diz o que é dela:

1. **Mapear quem chama antes de mudar.** O que vai ser fechado tem caminhos legítimos: a tela (`grep` no
   front pelo nome da tabela, da RPC ou da Edge), as Edge Functions (`supabase/functions/`), as outras
   funções e gatilhos do banco (`select proname from pg_proc where prosrc ~* '<nome>'`), o agendador
   (`cron.job`) e os webhooks. Cada um vira um controle do reteste.
2. **O conserto mínimo.** Feche o caminho do atacante e só ele. Não aproveite para reescrever a função,
   renomear coluna nem mudar regra de negócio: isso é outra mudança, com outro teste.
3. **Migration nova, sempre.** Nunca edite migration que já existe (`supabase migration new <nome>`). Para
   mudar uma função, parta da definição que está no banco agora (`pg_get_functiondef`), não do arquivo
   antigo: outra migration pode tê-la trocado depois, e um `create or replace` de um corpo velho desfaz o
   que veio depois.
4. **Compatível com o app que está no ar.** A versão publicada do app continua chamando o que chamava até
   a nova chegar a todos (e o app de celular demora). Mantenha a assinatura das funções, os nomes das
   colunas e o formato das respostas; quando o conserto pede mudar um contrato, expanda antes de contrair:
   primeiro o caminho novo ao lado do velho, depois o app passa a usá-lo, e só numa migration seguinte o
   velho sai.
5. **Se fechar exige mudar o que alguém com direito faz** (uma tela some para um papel, um recurso passa a
   ser de outro plano), não decida sozinho: o achado diz as opções e quem decide é a pessoa.
6. **Provar que fechou**, pela página da classe: o mesmo ataque recusado, o controle ainda passando, e cada
   caminho do passo 1 ainda funcionando para quem tem direito.

## Local × produção

O local prova o código: tabelas, policies, funções, gatilhos, Edge Functions e o que está no
`supabase/config.toml`. Não prova a configuração que só existe no painel da produção: limites e
confirmação de e-mail do Auth, URLs de retorno permitidas, buckets e segredos criados à mão. Achado que
depende disso sai com o veredito do local e uma dúvida: "vale no local; conferir a configuração de
produção".

## O catálogo cresce

Este catálogo, o do Ronda, é de todo projeto Supabase e é fixo: entra aqui só o que vale para qualquer um (um
jeito novo de achar, uma armadilha de prova que leva a veredito errado, um conserto melhor), e só pelos
mantenedores do Ronda. O que é de um projeto só (o nome da função de permissão dele, a tabela que guarda o
papel, o caminho que a tela usa, o jeito de errar que só ele tem) vai para o perfil do projeto, em `.ronda/`,
e a próxima inspeção daquele projeto lê de lá.

## O catálogo do projeto aprende

Cada projeto tem o seu catálogo, em `<projeto>/.ronda/catalogo/`, versionado no repositório dele junto com o
resto do perfil. A inspeção o lê junto com este (`catalogo lista`, `catalogo ver <classe>`). Ele é do projeto:
nada dele é enviado a lugar nenhum, e nada volta para o Ronda. Tem duas coisas:

- **Aprendizado de uma classe que já existe** (do Ronda ou do projeto): `<classe>.aprendizado.md`, uma linha
  datada por caso, `- (AAAA-MM-DD, <área>) <o caso>. Onde apareceu: <...>. Muda: <o que mudou no jeito de achar
  ou de provar>.` Quem grava é a própria inspeção (`catalogo aprender`), sem perguntar, e o relatório da rodada
  o cita. Ninguém apaga nem reescreve a linha de outra rodada; a que envelheceu ganha no fim
  ` (superado em AAAA-MM-DD: <motivo>)`.
- **Classe nova**: `<id>.md`, no formato do [`_MODELO.md`](_MODELO.md), que a pessoa aprovou. Ela nasce como
  proposta (`catalogo propor`) na caixa de pendências, com o texto pronto e as opções aprovar, ajustar e
  recusar, e só entra com a aprovação; vale a partir da rodada seguinte. O frontmatter opcional `tipos:`
  (tabela, view, funcao, gatilho, edge, bucket) e `sinal:` (uma expressão regular procurada no nome e no código
  do objeto) faz o `mapa` sugeri-la nos objetos certos.

### As quatro condições do aprendizado

Grava quando as **quatro** valem:

1. **É deste projeto:** cita uma função, tabela, Edge, papel ou jeito de errar daqui. O que vale para qualquer
   projeto (o que é IDOR, que dois pedidos em paralelo furam a conferência antes do `insert`) já está nas
   classes ou o Claude já sabe, e não entra.
2. **Muda a próxima inspeção:** faz achar o que a página da classe não acharia, ou evita uma prova errada ou
   inconclusiva (a armadilha que custou tempo nesta rodada).
3. **Foi visto nesta rodada:** provado pelo `req` ou conferido no código ou no banco. Hipótese, dúvida e "falta
   no cenário" não entram (vão para as Dúvidas do relatório).
4. **Não repete a classe:** leia a página e o anexo antes. O mesmo padrão em outro objeto não entra, a não ser
   que o jeito de achá-lo seja outro.

Nunca entra: o achado em si (ele está nos achados), o problema do próprio Ronda (vai para o relatório) e o que
é de um dia só.

### As quatro condições da classe nova

Propõe quando as **quatro** valem (o `catalogo propor` confere a primeira e a forma; as outras são suas):

1. **Vazou nesta máquina:** um `vazou` pelas regras do juiz (controle e ataque gravados pelo `req`, a marca da
   empresa A onde não devia), numa rodada fechada, com o achado registrado. Hipótese não vira classe.
2. **Nenhuma classe cobre bem:** nem do Ronda nem do projeto. O furo veio da busca além do catálogo
   (`fora-do-catalogo`, ou uma classe cujo "Onde achar" não o acharia), com um `kind`. Se uma classe o acharia
   com um ajuste, é aprendizado dela, não classe nova.
3. **É um jeito de errar, não um objeto:** vale para outros objetos do projeto (a próxima tabela, a próxima
   função). O furo de um objeto só é achado, não classe. O sinal mais forte é o mesmo `kind` vazando em duas
   áreas: aí a proposta é automática (o `fechar` avisa e a inspeção propõe).
4. **Ensina a próxima rodada sozinha:** a página diz onde achar os outros casos (a consulta ao banco, a busca no
   código), como provar com controle e ataque, como consertar e como provar que fechou, sem depender desta
   conversa.
