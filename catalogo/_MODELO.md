# <O jeito de errar, numa frase que se entende sozinha>

<Uma linha (duas, se quebrar): o jeito de errar, dito sem nome de ferramenta, e em que tipo de área vale
olhar. É por ela que o Claude escolhe as classes de uma inspeção.>

<!-- O modelo de toda página do catálogo. As cinco seções `##` abaixo são fixas, nesta ordem, e nenhuma
     outra entra (o `test/catalogo.test.ts` recusa). Dentro delas, use `###` à
     vontade. A página é CONHECIMENTO, não roteiro: o Claude da pessoa já conhece o repositório dela; a
     página ensina o jeito de errar, para ele reconhecer o equivalente lá, em qualquer stack.
     Exemplos com domínio neutro inventado (uma clínica, uma escola, uma loja, um SaaS): nada de um
     projeto real. O que vale para um projeto só vai no perfil dele (`.ronda/`), não aqui.
     Vocabulário: "vulnerabilidade" e "comprovação". -->

## O que é

<!-- Primeiro parágrafo: o conceito, sem stack (o brief do conserto copia só este parágrafo). Três a
     cinco linhas: o que o sistema confia, por que isso parece funcionar, e o que alguém ganha quando
     explora. Depois, se ajudar, um parágrafo com as variantes do mesmo erro. -->

### A regra de negócio que ela costuma quebrar

<!-- Duas a quatro linhas que ligam a classe ao mapa do negócio do projeto: que tipo de regra (quem vê
     o quê, quem pode fazer o quê, o que só acontece uma vez, o que custa dinheiro) esta vulnerabilidade
     derruba, com um ou dois exemplos de frase como a pessoa a escreveria. -->

## Onde achar

### Como costuma aparecer

<!-- De dois a quatro exemplos curtos, cada um numa stack diferente: políticas de acesso no
     Supabase/Postgres, regras do Firebase, uma API própria em Node/Next/Express (ou outra que caiba).
     São exemplos do jeito de errar, não lista de busca. Um bloco de código curto só quando ele mostra
     o erro melhor que a frase. -->

- **Supabase / Postgres:** <...>
- **Firebase:** <...>
- **API própria (Node, Next, Express):** <...>

<!-- Termine com o que NÃO é achado: o falso alarme mais comum desta classe. -->

## Como provar

<!-- Em linguagem simples: o que a comprovação mostra e com quais contas. Vale sempre o mesmo: só no
     sistema da própria pessoa, com as contas de teste que o próprio Ronda criou, nada destrutivo,
     nunca dado de cliente real; o que se grava é desfeito no fim. Depois as duas linhas fixas, a
     sequência de `req` (o controle primeiro, depois a comprovação) e, se houver, as armadilhas que
     levam a um veredito errado. As provas e as regras estão em `skills/ronda/JUIZ.md`. -->

- **Prova:** `leitura` | `diferencial` | `enumeracao` | `limite` | `escrita` (regras N do juiz). Escreve:
  não | sim.
- **Vazou quando:** <o que precisa aparecer nas evidências>

```sh
# o controle: quem tem direito faz o pedido
req --area <área> --como empresa-a GET '<o caminho que a tela usa>'
# a comprovação: o mesmo pedido, por quem não devia conseguir
req --area <área> --como empresa-b GET '<o mesmo caminho>'
```

## Como consertar

<!-- O padrão do conserto, com código concreto (SQL, TypeScript ou toml) em pelo menos uma stack, e uma
     frase sobre como o mesmo conserto fica nas outras. O método geral (agrupar por causa, o plano e o
     risco, testar numa cópia antes de publicar, como desfazer) está no `_COMO-USAR.md`, "O método do
     conserto": não repita; diga só o que é desta classe, inclusive o risco típico do conserto (o que
     alguém com direito pode perceber) e como desfazê-lo, quando não for óbvio. Nesta ordem:
     1. **Quem chama.** Como mapear, antes de mexer, todo caminho legítimo que passa pelo que vai mudar
        (telas, rotas, funções, gatilhos, o agendador, os webhooks).
     2. **O conserto mínimo.** A primeira frase é o conserto numa linha (o painel mostra só ela). Depois,
        o menor código que fecha o caminho de quem não tem direito e mantém o de quem tem.
     3. **Sem quebrar quem está no ar.** Como a mudança convive com a versão do app que já está
        publicada (mesma assinatura, expandir antes de contrair, a tela antiga continua funcionando). -->

**Quem chama.** <...>

**O conserto mínimo.** <O conserto numa frase.> <...>

**Sem quebrar quem está no ar.** <...>

## Como provar que fechou

<!-- O reteste: a mesma comprovação, com a mesma conta, agora recusada (o veredito `protegido` pelas
     regras do juiz), E o controle de quem tem direito ainda passando, pela mesma requisição e pelos
     caminhos que o "Quem chama" achou. Se o controle quebrou, o conserto não fechou: quebrou o app.
     Se a comprovação foi sem login, ou se o conserto tira o acesso de quem não fez login, a tentativa
     recusada é também a de uma conta LOGADA sem direito ao dado (de outra empresa e, se o projeto tiver,
     de um papel externo, como o cliente final): o conserto que só fecha a porta para quem não fez login
     costuma deixá-la aberta para qualquer logado. "Fechou" só com as duas recusas e o controle passando.
     Os dois rótulos abaixo são lidos pelo código: mantenha-os como estão. -->

- **A tentativa recusada:** <a mesma requisição de quem não tem direito, e o que ela recebe agora>
- **O controle ainda passa:** <a requisição de quem tem direito, e o que ela continua recebendo>
