# <Nome da classe de falha>

<Uma linha (duas, se quebrar): o que é e quando vale testar numa área. É por ela que o Claude escolhe as
classes de uma inspeção.>

<!-- O modelo de toda página do catálogo. As cinco seções abaixo são fixas, nesta ordem, e nenhuma outra
     seção `##` entra (o teste `test/catalogo.test.ts` recusa). Dentro delas, use `###` à vontade.
     Exemplos com domínio neutro inventado (uma clínica, uma escola) ou `<tabela>`: nada de um projeto
     real. O que vale para um projeto só vai no perfil dele (`.ronda/`), não aqui. -->

## O que é

<!-- Três a seis linhas: o defeito, por que ele acontece num projeto Supabase com várias empresas no
     mesmo banco, e o que quem ataca ganha. Sem CWE, sem história: o que ajuda a reconhecer o furo. -->

## Onde achar

<!-- Como listar os candidatos em QUALQUER projeto Supabase: consultas ao banco local (só leitura, ver
     `_COMO-USAR.md`) e buscas no repositório (migrations, policies, `SECURITY DEFINER`, grants, Edge
     Functions, buckets, `supabase/config.toml`, o front). Termine com o que separa o candidato do
     falso alarme. -->

## Como provar

<!-- A primeira linha diz a prova (as provas e as regras estão em `skills/ronda/JUIZ.md`) e se escreve.
     A segunda, quando vazou. Depois a sequência de `req` (controle e ataque), as variações em ordem de
     valor e as armadilhas que levam a um veredito errado. -->

- **Prova:** `leitura` | `diferencial` | `enumeracao` | `limite` | `escrita` (regras N do juiz). Escreve:
  não | sim.
- **Vazou quando:** <o que precisa aparecer nas evidências>

```sh
req --area <área> --como empresa-a GET '/rest/v1/<tabela>?select=*'
req --area <área> --como empresa-b GET '/rest/v1/<tabela>?select=*'
```

## Como consertar

<!-- O padrão do conserto com SQL ou TypeScript de Edge concreto, nesta ordem:
     1. **Quem chama:** como mapear, antes de mexer, todo caminho legítimo que passa pelo que vai mudar
        (telas, Edges, outras funções, gatilhos, o agendador).
     2. **O conserto mínimo:** o menor código que fecha o caminho do atacante e mantém o de quem tem
        direito. Migration nova, nunca editar a antiga; função alterada parte da definição que está no
        banco agora (`pg_get_functiondef`), não do arquivo velho.
     3. **Sem quebrar quem está no ar:** como a migration convive com a versão do app que já está
        publicada (mesma assinatura, expandir antes de contrair, a tela antiga continua funcionando). -->

## Como provar que fechou

<!-- O reteste: o mesmo ataque, com o mesmo atacante, agora recusado (o veredito `protegido` pelas regras
     do juiz), E o controle de quem tem direito ainda passando, pela mesma requisição e pelos caminhos
     que o "Quem chama" achou. Se o controle quebrou, o conserto não fechou: quebrou o app. -->

- **O ataque recusado:** <a mesma requisição do atacante e o que ela recebe agora>
- **O controle ainda passa:** <a requisição de quem tem direito e o que ela continua recebendo>
