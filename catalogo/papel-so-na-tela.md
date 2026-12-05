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
alterar; e o valor restrito (custo, margem, repasse) calculado no servidor e escondido só na tela.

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

Não é achado: a ação que o mapa do negócio dá a todos os papéis da empresa, mesmo que a tela a mostre só
para alguns (aí a tela é que está mais restrita). Se a tela e o mapa discordam, a dúvida vai para a pessoa.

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

Armadilhas: a resposta "sucesso" é apoio, não prova (a prova é a leitura do dono depois); e o mesmo pedido
feito pelo dono precisa funcionar (regra 1), senão o resultado é `inconclusivo`.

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

**Sem quebrar quem está no ar.**

- Os papéis da conferência são os mesmos que a tela mostra o botão: nem um a menos (quem tem direito perde
  a ação no dia) nem um a mais.
- O papel personalizado (criado pela empresa, com permissões marcadas) precisa entrar na conferência:
  confira se a função de apoio os enxerga.
- Mantenha o nome, os parâmetros e a resposta; quem não pode recebe erro, e a tela já não mostra o botão
  para ele.

## Como provar que fechou

- **A tentativa recusada:** a mesma chamada da `recepcao-a` recebe erro (403 ou `42501`), e o dono da A lê a
  consulta com o status de antes.
- **O controle ainda passa:** a mesma ação feita pelo dono da A (e por cada papel que a tela deixa) tem
  efeito, lido de volta, e é desfeita no fim; as leituras que o papel restrito usa no dia a dia (a agenda)
  continuam devolvendo o mesmo.
