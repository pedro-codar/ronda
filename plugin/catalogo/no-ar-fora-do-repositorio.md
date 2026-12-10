# O que está no ar não é o que o repositório diz (criado ou mudado direto no painel do provedor)

Uma função, um gatilho, uma tarefa agendada, a proteção de uma tabela ou uma configuração de login foi criada ou
mudada direto no painel do provedor, e o repositório não sabe; vale em todo sistema que roda num provedor de fora
(banco, hospedagem, autenticação) e, mais ainda, no que já teve mais de uma pessoa com acesso ao painel.

## O que é

O repositório conta uma história, e o que roda de verdade é outra. Alguém entrou no painel do provedor para
resolver uma urgência: desligou a proteção de uma tabela "só para testar", criou uma função para um relatório,
agendou uma tarefa, abriu o cadastro, aumentou um limite. Nada disso passou pelo código, então ninguém revisa,
nenhum teste cobre e a inspeção que lê só o repositório conclui que está tudo certo. Quem explora não lê o
repositório: fala com o que está no ar, e encontra a porta que o código não mostra.

São quatro formas do mesmo desencontro:

- **Só no ar:** a função, o gatilho, a tarefa agendada, a tabela ou o balde de arquivos que existe no provedor e
  não aparece em nenhum arquivo do repositório. É uma parte do sistema como as outras, e ninguém a inspecionou.
- **Diferente no ar:** existe nos dois, e o ar perdeu a proteção: a tabela com a proteção por linha desligada, a
  regra de acesso trocada por uma mais frouxa, a função recriada sem a conferência.
- **Só no painel:** a configuração que nunca esteve em arquivo nenhum: cadastro aberto ou fechado, confirmação de
  e-mail, limite de tentativas de senha, captcha, endereços de retorno do login, domínios aceitos.
- **O aviso do próprio provedor:** a verificação de segurança que o painel mostra e ninguém olhou.

### A regra de negócio que ela costuma quebrar

Qualquer uma, porque a proteção que o mapa dá por certa pode não estar ligada: "uma clínica nunca vê o paciente de
outra" (a proteção por linha desligada no ar), "só quem foi convidado entra" (o cadastro aberto no painel), "o
relatório é só da diretoria" (a função criada à mão sem conferir quem chama).

## Onde achar

Só dá para ver com uma leitura do provedor (a conexão `provedor`, em `ronda conexao`): um conector do provedor
ligado na sessão do Claude Code, de preferência no modo só de leitura e apontado só para o projeto. O Ronda usa só
as leituras, mesmo que o conector também escreva (regra 20 do juiz): listar, descrever e consultar; nada que crie,
altere, apague, publique ou rode migration. Sem conector, a conexão fica desligada, e as partes que dependem do
provedor saem `nao-deu-para-ver` (regra 13 do juiz).

O que comparar, em qualquer provedor:

1. **O inventário do ar contra o `partes.json`:** as funções, os gatilhos, os agendamentos, as tabelas, as
   visões e os baldes de arquivos que o provedor lista. O que não está no repositório vira parte do mapa
   (`ronda partes`), na área que ele toca, e é inspecionado na mesma rodada, pelo corpo que o provedor mostra.
2. **A proteção de cada parte que o repositório protege:** a proteção por linha ligada em cada tabela, a regra de
   acesso com o mesmo texto, a função com a mesma conferência. Leia o corpo no ar, não só o nome.
3. **A configuração que só vive no painel:** o cadastro, a confirmação de e-mail, os limites do login, o captcha,
   os endereços de retorno. Compare com o que o mapa do negócio diz que devia valer.
4. **Os avisos de segurança do provedor,** quando o conector os mostra: cada um aponta para uma classe do
   catálogo, e o aviso sozinho não é achado.

### Como costuma aparecer

São exemplos do jeito de errar, não roteiro: o equivalente no projeto pode ter outro nome e outra forma.

- **Supabase / Postgres:** a tabela `prontuarios` com a proteção por linha desligada no ar, enquanto a migration
  a liga; a função `relatorio_geral` criada pelo editor de SQL do painel, com poder de administrador e chamável
  pela API; a tarefa do `pg_cron` que chama uma função com a chave de serviço; o cadastro aberto no painel de um
  sistema só para convidados. Os comandos de leitura estão em [plataformas/supabase](plataformas/supabase.md).
- **Firebase:** as regras publicadas pelo console mais abertas que o arquivo de regras do repositório; a Cloud
  Function publicada à mão que não está na pasta de funções; o provedor de login anônimo ligado no console.
- **Hospedagem (Vercel, Netlify, Render e afins):** a variável de ambiente pública com um segredo, a proteção de
  acesso do ambiente de prévia desligada, o domínio antigo ainda apontando para uma versão velha do sistema.

Não é achado, e fica só contado com a nota: o que o provedor cria sozinho (os esquemas e as funções internas dele);
a diferença que não abre nada (um índice, um comentário, uma função de apoio que ninguém de fora chama, conferido
quem a chama); a configuração do painel que bate com o que o negócio quer.

## Como provar

O que foi lido no provedor prova como o trecho de código prova (regra 20 do juiz): o achado é
`confirmada pelo código`, e a prova diz o que foi lido e por onde ("o conector, só leitura: a tabela aparece com a
proteção por linha desligada"). Quando a diferença abre uma porta que dá para comprovar, a comprovação é a da
classe da porta ([rls-ausente-ou-frouxo](rls-ausente-ou-frouxo.md), [definer-sem-guarda](definer-sem-guarda.md),
[sem-autenticacao](sem-autenticacao.md)), no ambiente local quando ele reproduz o estado do ar, com as duas contas
de teste: a conta A cria o dado e lê (o controle); a conta B pede o mesmo dado (a tentativa).

- **Prova:** `leitura` (regras 1 a 4, 13 e 20 do juiz). Escreve: não.
- **Vazou quando:** a conta B recebe o dado da conta A (a marca dela) pela parte que só existe no ar, ou pela
  tabela cuja proteção o ar perdeu.

```sh
# o controle: a conta A lê o próprio registro
req --area <área> --como empresa-a GET '/rest/v1/prontuarios?select=id,observacao'
# a comprovação: a conta B faz o mesmo pedido e não devia receber nada da A
req --area <área> --como empresa-b GET '/rest/v1/prontuarios?select=id,observacao'
```

Armadilhas: o ambiente local nasce do repositório, então ele NÃO tem o que só existe no ar: comprovar no local
"protegido" não diz nada sobre o ar. A comprovação no sistema publicado só com o sim da pessoa, só com as contas de
teste e só leitura. E a leitura do conector com conta de administrador passa por cima de toda regra de acesso: ela
mostra o estado, não o que uma conta comum consegue.

## Como consertar

**Quem chama.** Antes de fechar o que só existe no ar, descubra quem depende dele: a tela, o relatório de alguém, a
tarefa agendada, a integração. O que foi criado à mão quase sempre tem um dono que não sabe que aquilo não está no
código.

**O conserto mínimo.** Traga o que está no ar para o repositório, já com a proteção certa, numa migration (ou no
arquivo de regras, ou no arquivo de configuração do provedor), para o código voltar a ser a verdade; o que ninguém
usa sai. Numa tabela que perdeu a proteção e numa função criada à mão:

```sql
-- a proteção volta a existir no repositório, e a migration é segura de rodar onde ela já está ligada
alter table public.prontuarios enable row level security;

-- a função que só existia no ar entra no código, sem poder de administrador e sem acesso de fora
create or replace function public.relatorio_geral() returns setof public.prontuarios
  language sql security invoker set search_path = '' as
$$ select * from public.prontuarios $$;
revoke execute on function public.relatorio_geral() from public, anon;
```

A configuração que só vive no painel quem muda é a pessoa, no painel; onde o provedor aceita a configuração em
arquivo, ela passa a ficar no repositório. No Firebase, o arquivo de regras do repositório volta a ser publicado
pelo deploy; na hospedagem, a variável sai do ambiente público e o segredo é trocado.

**Sem quebrar quem está no ar.**

- Ligar a proteção de uma tabela que estava aberta pode tirar o acesso de quem dependia dela sem saber: confira,
  antes, que cada caminho legítimo tem a regra de acesso que o cobre.
- A migration que recria o que já existe no ar precisa aceitar o que encontra (`create or replace`,
  `if not exists`), ou falha na publicação.
- Não apague o que só existe no ar sem o sim da pessoa: é a correção que muda o comportamento. Para desfazer, o
  corpo que o provedor mostrava fica guardado no próprio conserto.

## Como provar que fechou

- **A tentativa recusada:** a leitura do provedor, depois da publicação, mostra o ar igual ao repositório (a
  proteção ligada, a função com a conferência, a configuração como o negócio quer); onde houve comprovação, a
  conta B não recebe mais nada da conta A.
- **O controle ainda passa:** a conta A continua lendo o próprio registro, e quem usava a função ou a tarefa criada
  à mão continua sendo atendido pelo caminho que entrou no código.
