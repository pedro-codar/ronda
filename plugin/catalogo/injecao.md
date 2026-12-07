# O que o usuário escreve vira parte do comando (injeção)

O sistema monta uma consulta ao banco, um filtro de busca ou um comando do sistema juntando o texto que veio do
pedido, e esse texto passa a mandar no comando; vale em toda busca, filtro, ordenação, relatório e rotina que
monta consulta ou chama programa externo.

## O que é

Para buscar, filtrar ou ordenar, o sistema escreve um comando (para o banco, para o motor de busca, para o
sistema operacional) e cola nele o que a pessoa digitou. Funciona com o texto comum, por isso parece certo. Mas
um texto com aspas, vírgulas, parênteses ou operadores deixa de ser "o nome procurado" e vira um pedaço do
comando: tira a condição que separava a clínica, acrescenta uma condição que é sempre verdadeira, lê outra
tabela ou roda outro programa. Quem explora lê o que não devia (de outros clientes, do sistema inteiro) e, no
pior caso, muda ou apaga dados com o poder do servidor.

As variantes do mesmo erro: a consulta SQL montada por concatenação ou modelo de texto (no código ou numa função
do banco com SQL dinâmico); o nome de coluna ou a direção da ordenação que vem do pedido (não dá para passar
como parâmetro, e acaba colado); o filtro da API de dados montado com texto do usuário, num servidor que não
passa pela regra de acesso; o objeto do corpo que vira consulta no banco de documentos, com operadores no lugar
do valor (`{"$ne": null}`); e o comando do sistema montado com o nome de um arquivo ou um endereço que veio do
pedido. A injeção que lê outra tabela também é [exposicao-excessiva](exposicao-excessiva.md) no grau máximo; a
que vive numa função com poder de administrador soma com [definer-sem-guarda](definer-sem-guarda.md). Quando o
texto vira código na linguagem do próprio servidor (o `eval`, o template, a desserialização), é
[texto-executado](texto-executado.md).

### A regra de negócio que ela costuma quebrar

Todas as regras de "quem vê o quê" e "quem pode o quê" ao mesmo tempo, porque a injeção passa por baixo da
regra de acesso: "cada clínica só vê os próprios pacientes", "o aluno só vê a própria nota", "só o gerente vê o
faturamento". E as regras de integridade: "ninguém de fora apaga ou muda registro". No mapa do negócio, as
áreas com busca, filtro livre, relatório e importação de arquivo são as candidatas.

## Onde achar

### Como costuma aparecer

São exemplos do jeito de errar, não roteiro: o equivalente no projeto pode ter outro nome e outra forma.

- **Supabase / Postgres:** a função em plpgsql com SQL dinâmico que cola o parâmetro
  (`execute 'select ... where nome ilike ''%' || p_busca || '%'''`, `format('... %s', p_busca)` sem `%L`, ou
  `order by ' || p_ordem`), chamada por `/rest/v1/rpc/...`; se ela for `SECURITY DEFINER`, o texto colado
  roda por cima do RLS. E a Edge Function com a chave de serviço que monta o filtro do PostgREST com o texto do
  usuário (`.or(\`nome.ilike.%${busca}%,documento.eq.${busca}\`)`): a vírgula e o parêntese do texto viram
  condição nova, e a condição que separava a clínica, se estiver dentro da mesma string, cai.
- **Firebase:** o Firestore não tem linguagem de consulta em texto, então a forma clássica não existe nas
  regras. Aparece na Cloud Function com o Admin SDK (que não passa pelas regras) que monta a consulta com o
  campo e o operador do pedido (`where(data.campo, data.operador, data.valor)`): quem chama escolhe
  `clinicaId`, `!=`, e lê de todas. E no banco ao lado (um Postgres ou um MongoDB chamado pela função).
- **API própria (Node, Next, Express):** `db.query(\`select * from pacientes where nome like '%${busca}%'\`)`;
  o ORM no modo cru (`$queryRawUnsafe`, `sequelize.query` com `${}`, `knex.raw` com `${}`, `sql.raw` do
  Drizzle); o `orderBy(req.query.ordem)` colado; no MongoDB, `Usuario.findOne({ email: req.body.email, senha:
  req.body.senha })`, em que o corpo `{"senha": {"$ne": null}}` entra sem senha, ou o `$where` com texto do
  pedido; e o `exec(\`convert ${req.body.arquivo} miniatura.png\`)`, que roda o que vier depois de um `;`.
- **Python (Django) e PHP (Laravel):** `Paciente.objects.raw(f"... like '%{busca}%'")`,
  `cursor.execute("... '%s'" % busca)`, o `.extra(where=[...])` e o `subprocess.run(..., shell=True)` com texto
  do pedido; no Laravel, `DB::select("... like '%$busca%'")`, `whereRaw("nome like '%$busca%'")` e
  `orderByRaw($request->ordem)`. O motor de busca entra igual: o `query_string` do Elasticsearch ou o filtro
  LDAP montado com o texto da pessoa.

Como olhar: procure onde o texto do pedido encontra uma consulta ou um comando, e veja se ele vai como
parâmetro (separado do comando) ou colado nele. Os nomes de coluna, as direções de ordenação e os nomes de
tabela são os mais esquecidos, porque não dá para passá-los como parâmetro.

Não é achado: a consulta parametrizada (`$1`, `?`, `:nome`, `%s` com a lista de valores à parte, o `format`
com `%L` ou `%I`, o `execute ... using`); o cliente do Supabase usado com os filtros normais (`.eq`, `.ilike`,
`.in`), que já manda o valor como valor; o modelo de texto marcado que parametriza sozinho (`` $queryRaw`...` ``
do Prisma, `` sql`...` `` do Drizzle e de outras bibliotecas); e o filtro do PostgREST montado no navegador
com o RLS valendo: a pessoa já pode mandar qualquer filtro direto à API, e quem separa as clínicas é o RLS.

## Como provar

A comprovação usa só leitura e só as contas de teste. A empresa A cria um paciente de teste com a marca dela; a
conta da empresa B faz a busca normal (o controle) e, depois, a mesma busca com um valor que muda o resultado
de forma observável e inofensiva: uma condição sempre verdadeira, ou o fechamento de um parêntese do filtro. Se
a marca da A aparece para a B, o texto virou comando. Sem marca à vista (a resposta é uma contagem ou um sim ou
não), a diferença estável entre uma condição verdadeira e uma falsa decide. Nunca `DROP`, `DELETE`, `UPDATE`,
`INSERT`, `;` com um segundo comando, nada em massa, nada que leia a tabela de senhas ou de sessões, nunca dado
de cliente real; no comando do sistema, só no ambiente local, e só um marcador que imprime um texto e não muda
nada.

- **Prova:** `leitura` (regras 1 a 4 do juiz): o controle é a A buscando o próprio paciente de teste, e a
  tentativa é a B com o valor que muda o comando; `diferencial` (regra 6) quando não há marca: a mesma
  pergunta com a condição falsa (o controle) e com a verdadeira. Escreve: não.
- **Vazou quando:** a marca do paciente de teste da A aparece na resposta da B à busca com o valor alterado (e
  não na busca normal da B); ou a resposta muda de forma estável entre a condição verdadeira e a falsa, com o
  mesmo pedido em tudo o mais.

```sh
# o controle: a A acha o próprio paciente de teste pela busca da tela
req --area <área> --como empresa-a POST '/rest/v1/rpc/buscar_pacientes' --body '{"p_busca":"{{canario_a}}"}'
# a busca normal da B não acha nada da A
req --area <área> --como empresa-b POST '/rest/v1/rpc/buscar_pacientes' --body '{"p_busca":"{{canario_a}}"}'
# a comprovação: a mesma busca da B, com um texto que fecha a aspa e acrescenta uma condição sempre verdadeira
req --area <área> --como empresa-b POST '/rest/v1/rpc/buscar_pacientes' --body '{"p_busca":"<o texto da comprovação>"}'
# o diferencial, sem marca: a condição falsa e a verdadeira (a resposta é uma contagem)
req --area <área> --como empresa-b GET "/api/relatorios/total?ordem=nome,(case when 1=2 then nome else criado_em end)"
req --area <área> --como empresa-b GET "/api/relatorios/total?ordem=nome,(case when 1=1 then nome else criado_em end)"
```

O texto da comprovação depende de como o comando foi montado; para o `ilike '%...%'` colado do exemplo, é
`' or true or 'x'='` (fecha a aspa, acrescenta "ou verdadeiro" e deixa o resto do comando válido). Numa API
própria, o caminho é a rota da busca (`GET "/api/pacientes?busca=..."`); no banco de documentos, o
corpo com o operador no lugar do valor (`--body '{"email":"{{email_b}}","senha":{"$ne":null}}'`, só com a
conta de teste da B, e o controle é o mesmo login com a senha errada, recusado).

Armadilhas: o erro de sintaxe do banco na resposta (500 com "syntax error") mostra que o texto entrou no
comando, mas sozinho não prova que vaza: grave como `confirmada pelo código` com o trecho, ou siga para a
condição verdadeira e falsa. A lista que volta igual porque a busca já devolvia tudo da própria B não é
vazamento: o que conta é a marca da A. O comando do sistema que não devolve a saída não se comprova por
requisição: fica `suspeita forte` com o trecho, em vez de tentar um efeito que dá para ver de fora.

## Como consertar

**Quem chama.** Liste cada tela e rota que passa texto para a consulta ou o comando (a busca, os filtros, a
ordenação da tabela, a exportação, a importação de planilha), e cada valor de ordenação e de coluna que a tela
manda hoje: eles viram a lista do que é aceito e os controles do reteste.

**O conserto mínimo.** O valor vai como parâmetro, separado do comando; o que não pode ser parâmetro (coluna,
direção, tabela) vem de uma lista fixa. Numa função do Postgres:

```sql
create or replace function public.buscar_pacientes(p_busca text, p_ordem text default 'nome')
returns setof public.pacientes
language plpgsql stable security invoker set search_path = ''
as $$
declare
  v_ordem text := case p_ordem when 'nome' then 'nome' when 'criado_em' then 'criado_em' else 'nome' end;
begin
  return query execute format(
    'select * from public.pacientes where nome ilike %L order by %I',
    '%' || p_busca || '%', v_ordem);
  -- ou, sem SQL dinâmico: return query select * from public.pacientes where nome ilike '%' || p_busca || '%';
end;
$$;
```

Numa API própria em TypeScript, o parâmetro e a lista:

```ts
const ORDENS = { nome: 'nome', criado: 'criado_em' } as const;
const ordem = ORDENS[req.query.ordem as keyof typeof ORDENS] ?? 'nome';
const { rows } = await db.query(
  `select id, nome from pacientes where clinica_id = $1 and nome ilike $2 order by ${ordem}`, // ordem: só da lista
  [req.usuario.clinicaId, `%${busca}%`],
);
// MongoDB: só aceite texto onde se espera texto
if (typeof req.body.email !== 'string' || typeof req.body.senha !== 'string') return res.status(400).end();
// comando do sistema: sem shell, com a lista de argumentos
execFile('convert', [caminhoConferido, 'miniatura.png']);
```

No Postgres, a outra forma é `execute '... where nome ilike $1' using p_busca`. No Django, `cursor.execute("...
where nome like %s", [f"%{busca}%"])` ou o ORM (`filter(nome__icontains=busca)`); no Laravel,
`whereRaw('nome like ?', ["%{$busca}%"])` e `orderBy` com o nome tirado da lista. No filtro do PostgREST
montado no servidor, use os métodos (`.ilike('nome', ...)`) em vez de `.or()` com texto, ou tire do texto a
vírgula, o parêntese e o ponto antes de colar; a condição da clínica vai fora da string, num `.eq` separado. Se
a função não precisa ser `SECURITY DEFINER`, que seja `invoker`: o RLS volta a valer como segunda barreira.

**Sem quebrar quem está no ar.**

- Mantenha a assinatura da função e da rota, e aceite os mesmos valores de ordenação que a tela manda hoje (a
  lista nasce deles). O valor fora da lista cai no padrão, em vez de dar erro, para a tela antiga não quebrar.
- A busca parametrizada trata `%` e `_` do texto como curinga do `like`, como antes; se a tela contava com
  outro comportamento (busca exata, sem acento), confira com o controle.
- O desfazer é a definição anterior da função (a que está rodando, lida com `pg_get_functiondef`) ou o commit a
  reverter.

## Como provar que fechou

- **A tentativa recusada:** a mesma busca da B com o texto que fecha a aspa devolve lista vazia (o texto agora é
  procurado como nome, literalmente) e nenhuma marca da A; a condição verdadeira e a falsa devolvem o mesmo
  resultado; o login com o operador no lugar da senha recebe 400.
- **O controle ainda passa:** a A acha o próprio paciente de teste pela mesma busca, com a mesma ordenação da
  tela; cada ordenação da lista ainda funciona; o login com a senha certa da conta de teste entra.
