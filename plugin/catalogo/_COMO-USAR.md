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
4. **Como provar:** a comprovação em linguagem simples, a prova do juiz, quando vazou e a sequência de pedidos
   na notação dos exemplos (o controle primeiro, depois a tentativa).
5. **Como consertar:** quem chama, o conserto mínimo (com código de uma stack e como fica nas outras) e como
   não quebrar quem está no ar.
6. **Como provar que fechou:** a mesma tentativa recusada e o controle ainda passando.

## A comprovação

Toda comprovação segue as mesmas regras, em toda classe (a [skill](../skills/ronda/SKILL.md) as detalha):

- **Só no sistema da própria pessoa:** o que este repositório publica, ou o ambiente local dela, o que for o
  caminho mais simples que dá uma resposta confiável. A escolha é do Claude, dentro destas regras. Onde uma página
  diz "no sistema local da pessoa", leia "no sistema da própria pessoa". Nunca o sistema de outra pessoa.
- **Com as contas de teste que o próprio Claude criou,** pelo caminho normal do app, com e-mail de domínio de
  teste. Nunca a conta de uma pessoa de verdade, nunca dado de cliente real, nunca chave de serviço.
- **Nada destrutivo.** A leitura não muda nada. A escrita mexe só no dado que as contas de teste criaram, guarda o
  "antes" e é desfeita no fim. Nada em massa, nada que dispare e-mail, mensagem ou cobrança para gente de verdade.
- **Com o sim da pessoa, uma vez só** (`ronda autorizar`). Sem ele, fica suspeita forte com o motivo.
- **Controle e tentativa, os dois gravados** (`ronda evidencia grava`). Só conta o que tem as duas partes: quem tem
  direito consegue (o controle) e quem não tem também consegue (a tentativa). As regras 11 e 12 do juiz.
- **Quando a regra depende de um provedor de fora** (o pagamento que o servidor reconsulta antes de liberar, a nota
  fiscal, o envio, o SMS), a cópia local não tem o provedor de verdade. Antes de desistir da comprovação ao vivo,
  procure no próprio projeto o simulador do provedor: a variável de ambiente que liga o modo de teste ou a sandbox,
  as chaves de teste do arquivo de exemplo do ambiente, o provedor de mentira que os testes do projeto usam, o
  servidor local que o imita, o endereço do provedor que o código deixa trocar. Com ele, a comprovação percorre o
  caminho inteiro (o pedido, a resposta do provedor, o que o sistema libera). Sem ele, nada de inventar a resposta,
  de mudar o código para pular a reconsulta ou de chamar o provedor de verdade: a regra fica registrada como lida
  no código. A nota da parte traz o trecho que aplica a regra, diz que ela foi lida e não exercitada e o que faltou
  ("o projeto não tem simulador do provedor"); o que o trecho prova sozinho é `confirmada pelo código`, o que
  depende de como o provedor responde é `suspeita`, e a regra do mapa do negócio fica `nao-testada`.

### A varredura completa entre empresas

Quem ataca um sistema de várias empresas não escolhe uma amostra: cria duas contas e chama TODAS as funções e
rotas que a API expõe, uma por uma, como a empresa A com os ids da empresa B. A comprovação na cópia local faz o
mesmo, porque é barata ali e pega o que a leitura do código deixou passar. Quando a rodada comprova na cópia local
(o ambiente que o projeto já sobe) com duas empresas de teste, cada uma com o próprio dado e a própria marca:

1. **A lista inteira** das funções e rotas expostas da área (no `projeto-inteiro`, do sistema), tirada do código
   e do estado que roda, não da tela: a tela não chama tudo o que a API aceita.
2. **Cada uma chamada como a A, com os ids da B** (o id da empresa, do registro, do arquivo, do usuário), com os
   parâmetros que ela pede, mais o controle da B pela mesma via. Sem ids no pedido, a A chama e a resposta é
   lida procurando a marca da B. Só leitura e só escrita no dado de teste, como sempre; a que dispara serviço de
   fora fica pela leitura do código.
3. **O resultado por parte**, na nota do `rodada olhei`: quantas chamadas, quantas recusaram, quantas devolveram
   a marca da B (cada uma vira achado com a evidência). "Sem vulnerabilidade" numa parte comprovável na cópia
   local quer dizer que ela foi chamada, não só lida.

É o mesmo juiz (regras 1 a 6) aplicado a tudo, não a uma escolha. No sistema publicado, a varredura não se faz:
lá, só a comprovação de cada achado, com o sim da pessoa.

## A ordem numa inspeção

1. Leia o mapa do negócio do projeto e a abertura de cada classe; escolha as que valem na área.
2. Para cada classe escolhida, reconheça no código da área o equivalente dos exemplos de **Onde achar**.
3. Comprove pela página (**Como provar**).
4. Todo `vazou` vira evidência e achado na hora (`evidencia grava`, `achado novo --evidencia`), com o conserto de **Como consertar** já adaptado ao
   código do projeto: quem recebe o achado não precisa ser especialista para pedir ao Claude que aplique.
5. Depois do conserto, **Como provar que fechou**: a mesma comprovação recusada e o controle ainda passando.

O que chamou a atenção numa parte nunca é "visto e passado adiante": vira achado (confirmado pelo trecho, ou
suspeita com o motivo) ou é descartado com o que o neutraliza, escrito na nota da parte. E todo número que vem do
cliente e mexe no dinheiro tem as duas pontas conferidas (o máximo e o negativo ou zero), como toda biblioteca de
login, token ou criptografia tem a versão conferida no lockfile.

Nem toda classe mora no banco. O envio de arquivos, a pasta pública e a rota que lê arquivo pelo nome, o texto que
o servidor executa, o segredo escrito no código e o atendente com IA valem em qualquer stack, inclusive num sistema
que o Claude não conhece: percorra essas classes em toda área que recebe arquivo, entrega arquivo, interpreta texto,
guarda configuração ou conversa com uma IA, e no `projeto-inteiro`.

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
| [valor-guardado-pelo-cliente](valor-guardado-pelo-cliente.md) | O valor que o cliente guardou é usado depois com poder de servidor | `leitura`, `escrita` |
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
| [acesso-antes-do-pagamento](acesso-antes-do-pagamento.md) | O acesso pago é liberado antes de o pagamento ser confirmado | `escrita` |
| [acesso-revogado-continua](acesso-revogado-continua.md) | Desligar o acesso não desliga o que já foi entregue (token, sessão, link) | `leitura`, `escrita` |
| [rota-de-maquina-aberta](rota-de-maquina-aberta.md) | A rota que só máquinas deviam chamar (aviso, robô do agendador) aceita qualquer um | `leitura`, `escrita` |
| [injecao](injecao.md) | O que o usuário escreve vira parte do comando (injeção: SQL, filtro, banco de documentos, comando do sistema) | `leitura`, `diferencial` |
| [xss-armazenado](xss-armazenado.md) | O que um usuário grava vira código na tela de outra pessoa (XSS armazenado) | `escrita` |
| [csrf-cors-com-cookie](csrf-cors-com-cookie.md) | Outro site usa o login que está no navegador da pessoa (CSRF e CORS, só com login em cookie) | `leitura`, `escrita` |
| [componente-vulneravel](componente-vulneravel.md) | Uma biblioteca que o sistema usa tem falha conhecida, e a falha alcança o sistema | `leitura` |
| [envio-de-arquivo](envio-de-arquivo.md) | O arquivo enviado é aceito pelo que a tela diz (tipo, tamanho, ZIP, XML, SVG) | `escrita` |
| [arquivo-do-servidor-exposto](arquivo-do-servidor-exposto.md) | Os arquivos do servidor ficam ao alcance de quem pede (pasta pública, backup, travessia de pasta) | `leitura` |
| [texto-executado](texto-executado.md) | O servidor executa o texto que o cliente mandou (eval, template, desserialização) | `diferencial` |
| [segredo-no-codigo](segredo-no-codigo.md) | Um segredo ou uma senha padrão está escrita no código do servidor ou ficou no histórico do repositório | `leitura` |
| [no-ar-fora-do-repositorio](no-ar-fora-do-repositorio.md) | O que está no ar não é o que o repositório diz (criado ou mudado direto no painel do provedor) | `leitura` |
| [cabecalhos-de-protecao](cabecalhos-de-protecao.md) | As páginas saem sem os avisos que mandam o navegador proteger quem está logado (cabeçalhos de proteção) | `leitura` |
| [erro-com-detalhe-interno](erro-com-detalhe-interno.md) | A mensagem de erro entrega o que é de dentro do sistema (a consulta, o caminho, a versão, o modo de depuração) | `leitura` |
| [atendente-com-ia](atendente-com-ia.md) | O atendente com IA faz o que a pessoa pede, e não o que o negócio permite | `leitura`, `escrita`, `limite` |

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

## As contas de teste e a notação dos exemplos

As páginas escrevem a comprovação numa notação curta, a mesma em todas, para mostrar a ordem dos pedidos e quem faz
cada um. Ela não é um comando: é a sequência que o Claude faz pelo caminho que escolher (HTTP, a SDK do provedor,
o banco local) e depois grava como evidência.

```sh
req --area <área> --como <quem> [--repetir N [--paralelo]] <MÉTODO> '<caminho>' [--body '<json>']
```

- **`--como`:** quem faz o pedido. `empresa-a` é a conta dona (o controle de quase tudo); `empresa-b`, a outra
  conta, de outro cliente do mesmo sistema; `sem-login`, quem não tem conta (só com o que o app público carrega);
  `<papel>-a`, uma conta de um papel da empresa da dona (nas páginas, `recepcao-a` é um papel restrito da equipe e
  `paciente-a` um usuário do portal); `nova`, qualquer um que se cadastra pelo cadastro público. Todas são contas
  de teste que o Claude criou; anote no aprendizado o e-mail (nunca a senha) para reaproveitar.
- **O caminho** é o que a tela chama. Muitos exemplos têm a forma da API do Supabase (`/rest/v1/...`,
  `/rest/v1/rpc/...`, `/functions/v1/...`, `/storage/v1/...`, `/auth/v1/...`); numa API própria, é a rota
  (`/api/pacientes/{{paciente_a}}`), e as páginas mostram as duas formas quando a diferença importa.
- **Marcadores:** `{{empresa_a}}` e `{{empresa_b}}` (os ids das empresas de teste), `{{usuario_a}}` e
  `{{usuario_b}}` (as contas donas), `{{canario_a}}` (a marca no dado da dona), `{{<objeto>_a}}` (o id de um dado
  da dona; nas páginas, `{{paciente_a}}`), `{{email_novo}}` (um e-mail de teste que ninguém usou) e `{{n}}` (o
  número do envio, num pedido repetido).
- **Id de ninguém**, para o diferencial: `00000000-0000-4000-8000-000000000000`.
- **`--repetir N` e `--paralelo`:** limite de repetição e corrida. A evidência guarda quantas vezes e quantos
  status de cada tipo voltaram (`repeticoes`).
- **O desfazer:** no fim, o Claude tira o que as contas de teste criaram (a linha, o arquivo, o recado), pela mesma
  via e com a mesma conta de teste, e grava isso no `desfazer` da evidência. As contas em si não somem sozinhas:
  cada uma vai para o registro logo que nasce (`ronda conta nova`) e só é apagada com o sim da pessoa, no fim da
  área (a SKILL, "As contas de teste não ficam esquecidas").

## A evidência

Toda comprovação termina gravada (`ronda evidencia grava --arquivo <json>`; o formato está em
[`FORMATOS.md`](../skills/ronda/FORMATOS.md)). Ela guarda a prova, o veredito e cada passo: o **controle** (o que
quem tem direito vê), a **tentativa** (o que a outra conta conseguiu) e, na escrita, o **desfazer**; cada passo com
o pedido (a via, o método, o endereço, o corpo) e a resposta (o status e o corpo, cortado se for grande). Segredos
(senha, token, chave, cookie) saem mascarados antes de gravar. O achado `comprovada` cita a evidência
(`--evidencia E-NNN`); sem ela, é suspeita forte com o motivo.

## Ler o estado (só leitura)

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

Vale para toda classe, e cada página só diz o que é dela. O Ronda não impõe processo: o conserto segue o jeito
que o projeto já trabalha (a branch, os testes, a revisão); estas são as regras de cuidado, em qualquer caminho.

1. **Agrupar e ordenar.** Junte por causa e por área: uma causa usada em vários lugares (a mesma função de
   conferência, a mesma regra de acesso copiada) é corrigida uma vez. Vá das críticas para as baixas, em
   mudanças pequenas, cada uma testável sozinha.
2. **Mapear quem chama antes de mudar.** O que vai ser fechado tem caminhos legítimos: as telas, as rotas e
   funções do servidor, as outras funções e gatilhos do banco, o agendador e os webhooks. Cada um vira um
   controle do teste.
3. **O plano e o risco.** Antes de mexer, por vulnerabilidade ou por grupo: o que muda, quem pode ser afetado (a
   lista do passo 2) e o risco. **Seguro** (só fecha o caminho de quem não tem direito): o Claude faz direto.
   **Muda o comportamento** (alguém com direito vai perceber: uma tela some para um papel, um recurso passa a ser
   de outro plano) ou **pode quebrar algo** (um uso legítimo passa pelo que vai fechar e não dá para testar tudo):
   o Claude diz à pessoa, em linguagem de negócio, o que muda e para quem, com a recomendação dele, e pergunta; se
   ela disser "segue a tua recomendação", ou não souber, ele segue a recomendação. É a única pausa do conserto.
4. **O conserto mínimo.** Feche o caminho de quem não tem direito e só ele. Não aproveite para reescrever a
   função, renomear coluna nem mudar regra de negócio: isso é outra mudança, com outro teste.
5. **Mudança nova, versionada, com o caminho de volta.** No banco, uma migration nova; nunca a edição de uma que
   já rodou. Para mudar uma função, parta da definição que está rodando agora, não do arquivo antigo: outra
   mudança pode tê-la trocado depois, e reaplicar um corpo velho desfaz o que veio depois. Toda correção diz como
   desfazer (a migration inversa, que devolve a definição de antes; o commit a reverter; a configuração anterior),
   caso algo dê errado depois de publicada.
6. **Compatível com o app que está no ar.** A versão publicada do app continua chamando o que chamava até
   a nova chegar a todos (e o app de celular demora). Mantenha a assinatura das funções e das rotas, os
   nomes dos campos e o formato das respostas; quando o conserto pede mudar um contrato, expanda antes de
   contrair: primeiro o caminho novo ao lado do velho, depois o app passa a usá-lo, e só numa mudança
   seguinte o velho sai.
7. **Testar antes de publicar, numa cópia, nunca na produção:** a mesma comprovação, agora recusada; cada caminho
   do passo 2 ainda funcionando para quem tem direito; os testes e o build do próprio projeto passando. A cópia é
   a que o projeto já tem (o ambiente local, o preview, o banco de teste ou uma branch do banco), com as regras da
   comprovação: contas de teste criadas pelo Claude, nada de dado real. Sem como testar antes, o Claude diz isso
   claramente à pessoa, com o risco e o que conferir logo depois de publicar.

   Um jeito barato no banco: aplicar as migrations novas numa transação que termina em `rollback`, e repetir ali
   dentro os ataques, chamando o que se ataca direto, com o papel e a identidade de quem ataca (no Postgres,
   `set local role authenticated` e as claims da conta de teste), e o controle com a identidade de quem tem
   direito. Nada fica gravado. Cuidado com o ajudante de teste: escrito como função (para repetir os ataques), ele
   muda a pilha de chamadas, e a trava que libera chamadas vindas de dentro de outra função do banco (a que olha
   `pg_trigger_depth()`, o nível de aninhamento, ou quem é o chamador) deixa passar o ataque que, vindo da API,
   ela recusaria; ou recusa o que a API deixaria passar. Faça cada tentativa como a API faz: um comando direto
   da sessão com o papel de quem ataca, não de dentro de uma função auxiliar.
8. **O teste de regressão.** Toda vulnerabilidade fechada deixa um teste no projeto, para não voltar calada: o
   conserto leva junto, no mesmo commit, um teste que reproduz a comprovação (a mesma tentativa de quem não devia,
   esperando a recusa, e o controle ainda conseguindo).
   - **Com o sim da pessoa**, perguntado uma vez só, em palavras simples. Com o não, o achado guarda o motivo
     (`ronda achado muda F-NNN --sem-teste "a pessoa não quis" --nota "..."`).
   - **No framework de teste que o projeto já usa**, na pasta e do jeito dos testes que já existem. O projeto sem
     framework de teste fica sem o teste: o Claude diz isso numa frase e segue, sem instalar nada (`--sem-teste "o
     projeto não tem framework de teste"`).
   - **Falha sem o conserto e passa com ele.** O teste é rodado antes do conserto (tem de falhar, pelo motivo da
     vulnerabilidade e não por erro dele) e depois (tem de passar). O que passa sem o conserto não protege nada.
   - **Sem segredo e sem dado real:** nenhuma chave, senha ou token no arquivo; só as contas de teste do Ronda ou
     os dados de exemplo que o projeto já tem (as fixtures, o seed). O teste que precisa do sistema de pé diz isso
     do jeito que os testes do projeto já dizem, para não quebrar a rodada de quem não tem o ambiente.
   - **Anotado no achado:** `ronda achado muda F-NNN --teste <caminho do arquivo> --nota "..."`. O painel mostra as
     vulnerabilidades fechadas protegidas por teste e as que ficaram sem. O que não cabe num teste do projeto (a
     configuração no painel do provedor) fica com `--sem-teste` e o motivo.
9. **Publicar é da pessoa.** Nada vai ao ar, nenhuma migração roda no banco do ar e nenhuma configuração do ar
   muda sem ela. O commit do conserto termina a mensagem com a linha `Ronda: F-NNN` (com mais de um achado,
   `Ronda: F-012, F-015`): o `atualizar` e o `producao` acham o commit e ligam a correção sozinhos. Commit sem
   ela: `ronda achado correcao F-NNN --commit <hash>`.
10. **Provar que fechou, depois de publicado**, pela página da classe: a mesma comprovação recusada, o controle
   ainda passando, e cada caminho do passo 2 ainda funcionando para quem tem direito (o teste de regressão do
   passo 8 roda aqui também). Quando a comprovação
   original foi sem login, ou quando o conserto tira o acesso de quem não fez login, o reteste é feito também com
   uma conta LOGADA sem direito ao dado: a de outra empresa (`empresa-b`) e, se o projeto tiver, a de um papel
   externo (o cliente final, como o `paciente-a`). O conserto que só fecha a porta para quem não fez login costuma
   deixar a mesma operação aberta para qualquer conta logada. "Fechou" só vale com as duas recusas (a sem login e
   a logada) e o controle passando.

## O que está no ar

A inspeção lê o código do que está publicado (`ronda producao`), não a pasta de trabalho. A comprovação, no
ambiente local, comprova o código: tabelas, regras de acesso, funções, gatilhos, rotas e o que está versionado no
repositório. Não comprova a configuração que só existe no painel do provedor: limites e confirmação de e-mail do
login, URLs de retorno permitidas, buckets e segredos criados à mão. O achado que depende disso diz que vale
conferir a configuração de lá.

O contrário também vale, e é onde o veredito mais erra: a proteção que depende de uma chave no painel do provedor
(o limite de tentativas de senha, o captcha, o limite de cadastro, o gancho do login, o cadastro fechado) não vale
como "no ar" só porque o arquivo de configuração do repositório a liga, porque esse arquivo é o do ambiente local
(no Supabase, o `config.toml`; no Firebase e na Vercel, o equivalente). A parte que depende disso leva, no
`partes.json`, o campo `provedor` (o que dela só vive no painel), e só sai `sem-vulnerabilidade` com o
`visto_no_ar`: a leitura do provedor por um conector só de leitura (a conexão `provedor`), uma resposta do sistema
publicado, ou a pessoa dizendo o que vê no painel. Sem como ver, ela sai `nao-deu-para-ver`, com a nota e a conexão
que resolveria: o painel mostra a parte como "não deu para ver só pelo código", com a frase que a pessoa usa para
ligar a conexão. Nunca `sem-vulnerabilidade` só pelo arquivo (regra 13 do juiz).

O que só existe no ar (a função, o gatilho ou a tarefa agendada criada direto no painel, a proteção desligada à
mão) é a classe [no-ar-fora-do-repositorio](no-ar-fora-do-repositorio.md), e só aparece com a leitura do provedor.

## O que vem de fora

O Ronda não é scanner: ele junta o que as fontes que a pessoa já tem dizem do sistema e julga com o mapa do
negócio. As fontes são as conexões (`ronda conexao`), e cada uma cai numa classe:

| Conexão | O que traz | Classe |
|---|---|---|
| `alertas-de-biblioteca`, `auditoria-de-pacotes` | As bibliotecas com falha conhecida | [componente-vulneravel](componente-vulneravel.md): só o que alcança o sistema vira achado (regra 18 do juiz) |
| `alertas-de-segredo`, `historico-do-git` | Onde uma chave ou senha foi parar | [segredo-no-codigo](segredo-no-codigo.md): o valor nunca é guardado (regra 19) |
| `provedor` | O que está no ar e não está no repositório | [no-ar-fora-do-repositorio](no-ar-fora-do-repositorio.md), e a classe da porta que a diferença abre (regra 20) |
| `visao-de-fora` | O que um desconhecido vê sem conta | [cabecalhos-de-protecao](cabecalhos-de-protecao.md), [arquivo-do-servidor-exposto](arquivo-do-servidor-exposto.md), [segredo-no-navegador](segredo-no-navegador.md), [erro-com-detalhe-interno](erro-com-detalhe-interno.md), [enumeracao-de-contas](enumeracao-de-contas.md) (regra 21) |

Conexão desligada não é defeito nem baixa nota: é só o que o Ronda ainda não consegue ver. O que cada uma lê, e o
que a pessoa faz para ligar, o `ronda conexao` diz.

## O catálogo cresce

Este catálogo, o do Ronda, é de todo projeto: entra aqui só o que vale para qualquer um (um jeito de errar novo,
uma armadilha de comprovação que leva a veredito errado, um conserto melhor), e só pelos mantenedores do Ronda.

- **O que é de um projeto só** (o nome da função de permissão dele, a tabela que guarda o papel, o alarme falso que
  não deve voltar) vai para o aprendizado do projeto (`ronda aprendi`, em `.ronda/aprendizado.json`), e a próxima
  inspeção daquele projeto lê de lá. O que é de um negócio só (quem pode o quê) vai para o mapa do negócio.
- **O catálogo do projeto** (`<projeto>/.ronda/catalogo/`, da 0.x) continua sendo lido junto com este, se existir:
  uma classe do projeto no formato do [`_MODELO.md`](_MODELO.md) e o anexo `<classe>.aprendizado.md`. Projeto novo
  não precisa dele.
