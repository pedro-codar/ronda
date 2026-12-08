# A permissão do papel só existe na tela

A tela esconde de alguns papéis a ação de dono, gerente ou financeiro, mas o servidor a executa para qualquer
conta logada da empresa; vale onde a área tem ação ou dado que só alguns papéis deviam alcançar.

## O que é

A tela lê o papel de quem entrou e some com o botão de cancelar, estornar, mudar o preço, apagar o cadastro
ou exportar o financeiro. Para quem usa a tela, a regra funciona. O servidor, porém, só confere que a conta é
da empresa, e não que ela tem aquele papel: quem tem o papel mais baixo chama a mesma API que o botão
chamaria, e a ação acontece. A permissão existe, mas mora no lugar que quem usa a API pula.

As variantes do mesmo erro: a permissão conferida na rota que lista e esquecida na que age (apaga, estorna,
aprova); a regra de escrita ampla ("pode tudo na própria empresa") que dá a quem só devia ler o poder de
alterar; o valor restrito (custo, margem, repasse) calculado no servidor e escondido só na tela; e a
permissão conferida na porta da frente e não na de trás: o serviço do meio (uma função de servidor, a rota
do back-end, o BFF) confere o perfil e depois chama uma operação (uma função do banco, a tabela, outro
endpoint) que o próprio usuário também alcança direto, com o mesmo login. A conferência da frente não
protege nada, porque quem tem o login pula o serviço do meio e vai direto à operação de trás.

### A regra de negócio que ela costuma quebrar

As frases do mapa do negócio que começam por um papel: "só o gerente estorna", "só o dono muda o preço",
"a recepção agenda, mas não cancela", "o professor lança a nota, a secretaria não", "só o financeiro exporta
os valores". Cada uma delas é uma regra que o servidor precisa conferir por conta própria.

## Onde achar

### Como costuma aparecer

São exemplos do jeito de errar, não roteiro: o equivalente no projeto pode ter outro nome e outra forma.

- **Supabase / Postgres:** a policy de escrita que só confere a empresa (`clinica_id in (select
  minhas_clinicas())`) sem papel; a policy `for all` que dá `update` e `delete` junto com o `select`; a
  função `SECURITY DEFINER` que confere a empresa e não o papel.
- **Firebase:** a regra que confere que o usuário é da escola e libera a escrita, enquanto o papel
  (`professor`, `secretaria`) só é lido no app para decidir o que mostrar.
- **API própria (Node, Next, Express):** a rota que usa o middleware de login e não o de permissão
  (`router.delete('/vendas/:id', autenticado, ...)` sem `exigePapel('gerente')`); ou o componente
  `<PodeVer papel="dono">` no React sem a mesma pergunta na rota que ele chama.

### A porta da frente e a de trás

Quando a área tem um serviço no meio, a pergunta não é "o serviço confere o papel?", e sim "a operação que
ele chama também confere, ou só ele a alcança?". Para cada ação ou dado sensível, siga a chamada até o fim e
veja se o usuário chega lá sem passar pelo meio:

- **Supabase / Postgres:** a Edge Function confere o papel e depois chama, com o token de quem pediu,
  `rpc('estornar_venda')` ou grava na tabela; a função e a policy só conferem a empresa, e o mesmo login
  chama `/rest/v1/rpc/estornar_venda` direto.
- **Firebase:** a Cloud Function confere o custom claim `gerente` e grava no Firestore, mas as regras
  também deixam qualquer membro da escola gravar naquela coleção pelo SDK do app.
- **API própria (Node, Next, Express):** o BFF ou a Server Action confere o papel e repassa o token do
  usuário ao serviço de trás (`/api/v2/notas/:id`), que só confere o login; ou a rota de Next confere e
  chama uma tabela que o cliente do banco no navegador também alcança.

É diferente de [edge-confia-no-pedido](edge-confia-no-pedido.md): lá o servidor com acesso total usa a
empresa que veio no pedido, e o vazamento é entre empresas; aqui a porta de trás é a do próprio usuário,
dentro da empresa dele, e o que falta é o papel. As duas podem morar no mesmo serviço do meio.

Não é achado: a ação que o mapa do negócio dá a todos os papéis da empresa, mesmo que a tela a mostre só
para alguns (aí a tela é que está mais restrita); e a operação de trás que o usuário não alcança (só o
serviço do meio a chama, com credencial própria). Se a tela e o mapa discordam, a dúvida vai para a pessoa.

## Como provar

A comprovação usa duas contas de teste da mesma empresa A, criadas pelo Ronda no sistema local da pessoa: o
papel mais baixo, que não devia conseguir, faz a ação pela API; a dona lê o resultado depois. O objeto da
ação é criado antes como a A e a mudança é desfeita no fim.

- **Prova:** `escrita` (regra 9 do juiz); `leitura` quando a ação só devolve dado restrito (regras 1 a 4).
  Escreve: sim.
- **Quem comprova:** a conta fixa do papel mais baixo que não devia fazer a ação (`--como recepcao-a`), da
  mesma empresa A.
- **Vazou quando:** a ação feita pelo papel sem a permissão tem efeito, lido de volta pelo dono da
  empresa A; ou o dado restrito volta para ele preenchido.

```sh
# o controle: a dona lê a consulta antes
req --area <área> --como empresa-a GET '/rest/v1/consultas?select=id,status&id=eq.<id da consulta>'
# a comprovação: a recepção cancela pela API
req --area <área> --como recepcao-a POST '/rest/v1/rpc/cancelar_consulta' --body '{"p_consulta_id":"<id da consulta>"}'
# a dona lê de novo: o status mudou?
req --area <área> --como empresa-a GET '/rest/v1/consultas?select=id,status&id=eq.<id da consulta>'
```

Numa API própria, a rota que o botão chama (`POST '/api/consultas/<id>/cancelar'`). O que mais vale tentar,
em ordem: o que move dinheiro (estornar, dar desconto, mudar preço ou repasse); gerir usuários e papéis
(dar a si mesmo um papel acima); apagar ou cancelar o registro de outra pessoa; a escrita direta no dado
quando a tela usa uma função (a regra direta pode ser mais frouxa); e ver o restrito (o relatório
financeiro, o custo, a exportação).

Quando há serviço no meio, a recusa da porta da frente não fecha o caso. Para cada operação de dado
sensível, depois do controle mostrar que a conta com o papel consegue, a conta sem o papel chama a operação
de trás direto, com o mesmo login, e a dona lê o efeito:

```sh
# o controle: a dona estorna pela porta da frente, e pela operação de trás direto
req --area <área> --como empresa-a POST /functions/v1/estornar-venda --body '{"venda_id":"<venda 1>"}'
req --area <área> --como empresa-a POST '/rest/v1/rpc/estornar_venda' --body '{"p_venda_id":"<venda 2>"}'
# a porta da frente recusa a recepção: é o esperado, e não prova nada sozinho
req --area <área> --como recepcao-a POST /functions/v1/estornar-venda --body '{"venda_id":"<venda 3>"}'
# a comprovação: a recepção chama direto a operação que o serviço do meio usa
req --area <área> --como recepcao-a POST '/rest/v1/rpc/estornar_venda' --body '{"p_venda_id":"<venda 3>"}'
# a dona lê a venda 3: foi estornada?
req --area <área> --como empresa-a GET '/rest/v1/vendas?select=id,status&id=eq.<venda 3>'
```

Numa API própria, a porta da frente é a rota do BFF e a de trás, o endpoint do serviço que ele chama (com o
mesmo token); no Firebase, a de trás é a gravação direta pelo SDK do app.

Armadilhas: a resposta "sucesso" é apoio, não prova (a prova é a leitura do dono depois); o mesmo pedido
feito pelo dono precisa funcionar (regra 1), senão o resultado é `inconclusivo`; e, com serviço no meio, o
controle da operação de trás é a dona chamando ela direto, não só pela frente.

Quando a permissão é por ação de um módulo (ver, criar, editar, apagar) e nenhum papel pronto do sistema tem
exatamente "só ver", monte o estado com o que a própria tela da empresa oferece: um perfil próprio da empresa de
teste, criado pela dona, com só a ação de ver naquele módulo, dado à conta de equipe de teste. Se a tela não deixa
(o ajuste por empresa só aceita uma ação fixa), crie o perfil só na linha da empresa de teste no banco local,
descrito na nota do estado, e apague no fim. Se o módulo depende do plano, a empresa de teste precisa do plano
ligado durante a prova (a receita está em [plano-so-na-tela](plano-so-na-tela.md), "Como provar").

## Como consertar

**Quem chama.** Liste quem dispara a ação: os botões da tela e para quais papéis cada um aparece, as rotas e
funções que eles chamam, e o agendador. Os papéis que a tela deixa fazer a ação são os que o servidor deve
deixar; se a tela e o mapa do negócio discordam, quem decide é a pessoa, não o conserto.

**O conserto mínimo.** O servidor confere o papel de quem chama, lido do banco, antes de agir. No Postgres,
numa migration nova, partindo da definição atual da função e com a mesma assinatura:

```sql
create or replace function public.cancelar_consulta(p_consulta_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_clinica uuid;
begin
  select c.clinica_id into v_clinica from public.consultas c where c.id = p_consulta_id;
  if v_clinica is null or not public.tem_papel(v_clinica, 'dono', 'gerente') then
    raise exception 'sem permissão para cancelar consulta' using errcode = '42501';
  end if;
  update public.consultas set status = 'cancelada' where id = p_consulta_id;
end;
$$;

-- a escrita direta não pode ser mais larga que a função: a policy "for all" vira uma por comando
drop policy if exists consultas_da_minha_clinica on public.consultas;
create policy consultas_le_a_clinica on public.consultas for select to authenticated
  using (clinica_id in (select public.minhas_clinicas()));
create policy consultas_agenda on public.consultas for insert to authenticated
  with check (public.tem_papel(clinica_id, 'dono', 'gerente', 'recepcao'));
create policy consultas_altera on public.consultas for update to authenticated
  using (public.tem_papel(clinica_id, 'dono', 'gerente'))
  with check (public.tem_papel(clinica_id, 'dono', 'gerente'));
```

Sem policy de `delete`, ninguém apaga pela API; se a recepção precisa mudar só alguns campos, ela ganha uma
função para isso. No Firebase, a regra de escrita lê o papel do documento do usuário
(`get(...usuarios/$(request.auth.uid)).data.papel in ['dono', 'gerente']`); numa API própria, um middleware
de permissão (`exigePapel('dono', 'gerente')`) em cada rota que age, com o papel lido do banco e não do token
que o cliente guarda.

Com serviço no meio, a conferência mora na operação de trás: é a função do banco, a regra da coleção ou o
endpoint do serviço que pergunta o papel, como a `cancelar_consulta` acima, e a conferência da frente fica
só como gentileza (a mensagem de erro mais cedo). O outro caminho é a operação de trás perder o acesso
direto do usuário: só o serviço do meio a chama, com credencial própria (no Postgres, `revoke execute ...
from public, anon, authenticated` e a Edge chamando com a chave de serviço; no serviço de trás, um segredo
entre os dois), e aí a conferência da frente passa a valer. Nesse caso o serviço do meio vira o de
[edge-confia-no-pedido](edge-confia-no-pedido.md): ele precisa ler a empresa do vínculo de quem chama, não do
pedido.

**Sem quebrar quem está no ar.**

- Os papéis da conferência são os mesmos que a tela mostra o botão: nem um a menos (quem tem direito perde
  a ação no dia) nem um a mais.
- O papel personalizado (criado pela empresa, com permissões marcadas) precisa entrar na conferência:
  confira se a função de apoio os enxerga.
- Mantenha o nome, os parâmetros e a resposta; quem não pode recebe erro, e a tela já não mostra o botão
  para ele.
- Tirar o acesso direto à operação de trás quebra toda tela que a chamava sem passar pelo meio: procure
  essas chamadas (no app publicado também) antes de fechar; se houver, a conferência na operação de trás é
  o conserto que não quebra ninguém.

## Como provar que fechou

- **A tentativa recusada:** a mesma chamada da `recepcao-a` recebe erro (403 ou `42501`), e o dono da A lê a
  consulta com o status de antes; com serviço no meio, a chamada direta à operação de trás também.
- **O controle ainda passa:** a mesma ação feita pelo dono da A (e por cada papel que a tela deixa) tem
  efeito, lido de volta, e é desfeita no fim; as leituras que o papel restrito usa no dia a dia (a agenda)
  continuam devolvendo o mesmo.
