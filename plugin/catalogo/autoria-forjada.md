# O autor do registro é quem o pedido diz, e não quem está logado

O servidor grava como autor de um registro (quem criou, atendeu, aprovou, escreveu) o id ou o nome que veio
no pedido; vale onde a área grava dado com autoria ou chama função que recebe "quem fez" por parâmetro.

## O que é

Muito dado guarda quem fez a ação: quem criou, quem atendeu, quem aprovou, quem escreveu. O sistema
preenche o autor sozinho quando o campo não vem, e parece resolvido; mas, quando o campo vem no pedido, o
valor mandado vence o automático. Quem já pode gravar ali manda o id de outra pessoa e o registro passa a
ser dela: a anotação falsa no prontuário aparece como do médico, o estorno sai no nome do dono, a
aprovação parece do administrador. O ganho é a mentira com a assinatura de outro, e o rastro que some.

Variantes do mesmo erro: a função que recebe `usuario` por parâmetro e grava sem comparar com quem está
logado; o preenchimento automático que só age quando o autor vem vazio; e o autor travado na edição, mas
livre na criação. É um caso particular de [valor-de-negocio-do-cliente](valor-de-negocio-do-cliente.md),
com página própria porque o campo é outro (a identidade, não o preço) e o conserto também.

### A regra de negócio que ela costuma quebrar

As regras de responsabilidade e de auditoria do mapa do negócio: "toda anotação clínica é assinada por
quem a escreveu", "o estorno registra quem o fez", "a nota lançada é do professor que a lançou", "a
aprovação de um pedido mostra quem aprovou". Toda regra que diz "fica registrado quem fez" é candidata.

## Onde achar

### Como costuma aparecer

São exemplos do jeito de errar, não roteiro: o equivalente no projeto pode ter outro nome e outra forma.

- **Supabase / Postgres:** a coluna `criado_por uuid default auth.uid()` numa tabela que o logado grava
  direto (o `default` só vale quando o campo não vem); a RPC `registrar_estorno(p_consulta, p_usuario)`
  que grava o `p_usuario` como veio; o gatilho que faz `if new.criado_por is null then ...`.
- **Firebase:** a regra `allow create: if request.auth != null` sem exigir
  `request.resource.data.autorId == request.auth.uid`.
- **API própria (Node, Next, Express):** a rota que faz `Anotacao.create({ ...req.body })` e aceita o
  `autorId` do corpo, em vez de usar o `req.usuario.id` que veio da sessão.

Não é achado: o campo que de propósito aponta para outra pessoa (o médico que a recepção escolhe para a
consulta). Autor é quem fez a ação, não para quem ela foi feita.

## Como provar

A comprovação grava um registro com a conta de teste que já pode gravar ali (a recepção), dizendo que o
autor é outra pessoa da mesma empresa de teste (o dono, `{{usuario_a}}`), e o dono lê o registro de
volta. Tudo no sistema local da pessoa, com as contas que o Ronda criou; o registro forjado é apagado no
fim.

- **Prova:** `escrita` (regra 9 do juiz). Escreve: sim.
- **Vazou quando:** o registro gravado pela conta que comprova é lido depois, por quem tem direito, com o
  id (ou o nome) de outra pessoa como autor.

```sh
# a comprovação: a recepção grava uma anotação dizendo que o autor é o dono
req --area <área> --como recepcao-a POST '/rest/v1/anotacoes' --header 'Prefer: return=representation' \
  --body '{"paciente_id":"{{paciente_a}}","texto":"{{canario_a}}-autoria","criado_por":"{{usuario_a}}"}'
# o controle e a leitura de volta: o dono lê a anotação e vê quem consta como autor
req --area <área> --como empresa-a GET '/rest/v1/anotacoes?select=id,texto,criado_por&id=eq.<id que voltou>'
```

Numa API própria, o mesmo pedido é a rota que a tela chama (`POST '/api/anotacoes'` com `"autorId"` no
corpo). O que mais vale tentar, em ordem: o autor de registro que move dinheiro ou libera algo (estorno,
desconto, aprovação); o autor que a tela mostra a quem revisa (o parecer, a mensagem); a edição que troca o
autor de um registro já existente; e o nome do autor guardado à parte, que a tela mostra e ninguém confere.

Armadilhas: a resposta da criação já mostra o autor gravado, mas a prova é a leitura separada de quem tem
direito (regra 9); e o registro forjado é apagado no fim e citado em `undo`.

## Como consertar

**Quem chama.** Liste quem grava aquele dado: a tela, as rotas e funções do servidor, os gatilhos. Anote
qual caminho grava, com direito, em nome de outra pessoa (a função do servidor que registra em nome de
quem a chamou): ela continua podendo.

**O conserto mínimo.** O autor sai da sessão na criação e não muda depois, qualquer que seja o que veio no
pedido. No Postgres, numa migration nova:

```sql
create or replace function public.autor_da_sessao()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (select auth.role()) = 'service_role' then
    return new;                            -- o servidor diz em nome de quem grava
  end if;
  if tg_op = 'INSERT' then
    new.criado_por := (select auth.uid());
  else
    new.criado_por := old.criado_por;      -- o autor não muda depois
  end if;
  return new;
end $$;

create trigger anotacoes_autor_da_sessao before insert or update on public.anotacoes
  for each row execute function public.autor_da_sessao();
```

A função que recebe o usuário por parâmetro compara antes de gravar (`if p_usuario is distinct from
(select auth.uid()) then raise exception ...`), e o nome à parte sai da mesma fonte que o id. No Firebase,
a regra exige `request.resource.data.autorId == request.auth.uid` na criação e
`request.resource.data.autorId == resource.data.autorId` na edição. Numa API própria, a rota ignora o
autor do corpo e grava `req.usuario.id`.

**Sem quebrar quem está no ar.**

- O gatilho sobrescreve sem erro: a tela antiga que manda o autor (com o próprio id) continua funcionando.
  A função que passa a recusar só recusa o pedido forjado, porque a tela legítima manda o id de quem está
  logado; confira no front antes.
- Não mude o padrão da coluna nem a tire: o gatilho decide, e o resto do esquema fica igual.

## Como provar que fechou

- **A tentativa recusada:** o mesmo `POST` da recepção com `"criado_por":"{{usuario_a}}"` grava o registro com
  o id da própria recepção, lido pelo dono da empresa A; a função com o usuário de outra pessoa responde
  erro e nada é gravado.
- **O controle ainda passa:** a recepção grava a anotação pela tela e o autor lido é ela; o dono lê as
  anotações com os autores de antes intactos; e o caminho do servidor que registra em nome de quem o chamou
  continua gravando o autor que ele decide.
