# A resposta traz mais do que aquela pessoa devia ver

O servidor devolve o registro inteiro e só a tela esconde o campo que aquele perfil não devia ver (documento,
contato, custo, nota interna, token); vale em toda leitura da área, e em dobro na parte pública.

## O que é

A regra de acesso costuma decidir quais registros cada um vê, não quais campos. Se a recepção pode ler a
ficha do paciente porque precisa do nome na agenda, ela lê também o documento, o telefone, o valor da
consulta e a anotação clínica: basta pedir tudo, ou o campo pelo nome. A tela que mostra só três campos
não protege nada, porque quem chama a API recebe o que o servidor manda. O erro é tratar "esconder na tela"
como se fosse "não entregar".

As variantes: a junção que traz o registro inteiro da outra ponta; a função que devolve a linha toda
convertida em objeto; a permissão de "ver valores" que existe só como um `if` na tela; a mensagem de erro
que conta o valor de outra conta mesmo recusando a ação ("saldo insuficiente: disponível 1.250,00", comum no
ajudante interno de [definer-sem-guarda](definer-sem-guarda.md)); e, o caso mais grave, a página pública que
recebe o objeto inteiro e mostra só o nome.

### A regra de negócio que ela costuma quebrar

As regras de "quem vê qual informação" dentro da mesma empresa: "só o médico vê o prontuário", "o custo e a
margem são só do dono", "a recepção não vê o salário de ninguém", "o aluno vê a própria nota, não a dos
colegas". Também a regra de privacidade dos dados pessoais: documento, telefone e endereço só para quem
precisa deles.

## Onde achar

### Como costuma aparecer

São exemplos do jeito de errar, não roteiro: o equivalente no projeto pode ter outro nome e outra forma.

- **Supabase / Postgres:** o RLS deixa o papel restrito ler a linha, e o grant da tabela inteira entrega
  todas as colunas a quem pedir `select=*` ou a coluna pelo nome; o embed do PostgREST
  (`?select=*,pacientes(*)`); a função que devolve `setof <tabela>` ou `to_jsonb(t)`.
- **Firebase:** o documento do Firestore com campos públicos e privados juntos; as regras liberam o
  documento, e o documento vem inteiro (o Firestore não lê só alguns campos).
- **API própria (Node, Next, Express):** a rota que faz `res.json(paciente)` com o objeto do ORM e deixa
  para o front escolher o que mostrar; ou o serializador que existe para a tela de lista e falta na rota de
  detalhe.

Não é achado: o campo que aquele perfil tem direito de ver pelo mapa do negócio, mesmo que a tela não o
mostre. E outra empresa recebendo o campo é a classe da separação entre clientes (`rls-ausente-ou-frouxo`).

## Como provar

A comprovação pede o mesmo registro da empresa A de teste duas vezes, no sistema local da pessoa: pela dona,
que tem direito ao campo sensível, e pelo perfil que não tem (um papel restrito da A, ou sem login). Se o
campo volta preenchido para os dois, está comprovado. Só leitura, nada muda.

- **Prova:** `leitura` (regras 1 a 4 do juiz), com o campo sensível no lugar do canário. Escreve: não.
- **Vazou quando:** o campo sensível volta preenchido, com o valor da empresa A, para o perfil que não
  devia vê-lo; e quem tem direito (o dono da A) recebe o mesmo campo pela mesma requisição.

```sh
# o controle: a dona da empresa A lê o campo sensível
req --area <área> --como empresa-a GET '/rest/v1/pacientes?select=id,nome,documento,telefone&id=eq.{{paciente_a}}'
# a comprovação: o papel restrito pede o mesmo; e a página pública, sem login
req --area <área> --como recepcao-a GET '/rest/v1/pacientes?select=id,nome,documento,telefone&id=eq.{{paciente_a}}'
req --area <área> --como sem-login GET '/rest/v1/rpc/<funcao publica>?p_slug=<endereço público da A>'
```

Numa API própria, a rota de detalhe que a tela usa para aquele papel (`GET '/api/pacientes/{{paciente_a}}'`),
olhando os nomes exatos dos campos que voltam. O que mais vale tentar: a página pública; o papel restrito
pedindo a linha inteira e a junção a partir de algo que ele lê; a rota que a tela usa para ele comparada
com a de quem tem direito; e o texto do erro da ação recusada, com o valor da A no lugar do canário.

Armadilhas: o campo precisa estar preenchido na empresa A do cenário (vazio no controle é `inconclusivo`);
filtrar pelo valor que se quer ver faz ele voltar porque foi mandado (regra 3); e o campo que já dá 403 a
todos, até à A, pede como controle a A lendo a mesma linha pelos campos abertos.

## Como consertar

**Quem chama.** Liste quem lê aquele dado: as telas (em especial as que pedem tudo ou fazem junção, que
quebram quando os campos fecham), as rotas e Edges, as views e funções. Para cada campo cortado, anote quem
tem direito a ele: esse caminho precisa continuar.

**O conserto mínimo.** O servidor corta o campo para quem não tem direito, e a tela deixa de ser a única
coisa que o esconde. No Postgres, o campo que nenhum papel da API lê direto sai do grant; o que só alguns
papéis veem passa por uma função que corta pela permissão de quem chama:

```sql
revoke select on table public.pacientes from anon, authenticated;
grant select (id, clinica_id, nome, criado_em) on table public.pacientes to authenticated;

create or replace function public.ficha_do_paciente(p_paciente_id uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('id', p.id, 'nome', p.nome)
         || case when public.tem_papel(p.clinica_id, 'dono', 'medico')
                 then jsonb_build_object('documento', p.documento, 'telefone', p.telefone)
                 else '{}'::jsonb end
    from public.pacientes p
   where p.id = p_paciente_id and p.clinica_id in (select public.minhas_clinicas());
$$;
revoke execute on function public.ficha_do_paciente(uuid) from public, anon;
grant execute on function public.ficha_do_paciente(uuid) to authenticated;
```

No Firebase, os campos restritos vão para um documento ou subcoleção à parte, com regra própria; numa API
própria, a resposta passa por um serializador por papel (lista explícita de campos), nunca o objeto do ORM
inteiro. A função pública devolve só os campos que a página mostra, com os mesmos nomes. O erro da ação
recusada diz o motivo, não o valor de ninguém ("saldo insuficiente", sem o saldo).

**Sem quebrar quem está no ar.**

- Fechar campos quebra todo pedido de "tudo" e toda junção da tabela, até os de quem tem direito: troque
  antes, no front, cada pedido de tudo pela lista de campos, publique, e só então feche. Se o app publicado
  ainda pede tudo, comece pela função e deixe o fechamento para a mudança seguinte.
- A gravação que devolve o registro (`returning *`, `return=representation`) também lê os campos: confira.
- Mantenha os nomes e os tipos dos campos que continuam saindo; quem não tem direito recebe o campo
  ausente, não um campo com outro nome.

## Como provar que fechou

- **A tentativa recusada:** o papel restrito (ou sem login), pela mesma requisição, recebe 403 no campo pedido
  pelo nome, ou a resposta sem o campo sensível; a junção também não o traz.
- **O controle ainda passa:** o dono da empresa A, pela mesma requisição (ou pela função que agora corta),
  recebe o campo preenchido; e cada tela do "Quem chama" continua mostrando o que mostrava, para cada papel.
