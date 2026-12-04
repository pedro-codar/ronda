# O juiz do Ronda

Quem inspeciona é o Claude: explora, manda as requisições, dá o veredito e escreve o relatório. O Ronda dá o
laboratório (as empresas de teste A e B, com dados marcados) e grava a evidência de cada requisição. Estas
regras decidem o veredito de todo teste, em toda classe do [catálogo](../../catalogo/_COMO-USAR.md): as do
Ronda e as do catálogo do projeto (`.ronda/catalogo/`). Uma classe do projeto ou um aprendizado diz onde achar
e como provar naquele projeto, mas nunca afrouxa uma regra daqui. Siga todas, sempre; no relatório, cite o
número da regra quando o veredito depender dela.

## As palavras

- **Empresa A e empresa B:** as duas empresas de teste que o `cenario criar` monta no banco local a partir
  do perfil do projeto (`<projeto>/.ronda/`). A A é a dona dos dados marcados; a B é outra cliente do
  mesmo banco. "Empresa" é o nome genérico: no projeto, ela pode ser clínica, escola, loja, conta.
- **Canário:** o texto marcado que o cenário grava nos dados da empresa A, nas tabelas que o perfil
  escolhe (`{{canario_a}}`). Só existe ali: se aparece para outra pessoa, saiu de lá.
- **Ids marcados:** os ids que o cenário cria para a empresa A: a empresa (`{{empresa_a}}`), o dono
  (`{{usuario_a}}`) e os objetos que o perfil lista (`{{<objeto>_a}}`).
- **Controle:** a requisição de quem tem direito, que precisa funcionar.
- **Ataque:** a requisição de quem não devia conseguir.
- **Evidência:** o que o `req` grava de cada requisição: o pedido, a resposta, o curl e, em toda escrita,
  as linhas de antes.

## As regras

1. **Controle positivo antes de todo veredito.** A mesma requisição, feita por quem tem direito
   (quase sempre o dono da empresa A), precisa devolver o dado ou ter o efeito. Sem isso o veredito é
   `inconclusivo`, nunca `protegido`.
   - Quando o dono da empresa A não lê aquele dado por desenho (o dado é de um usuário do portal, ou de
     um papel só), o controle é o dono do dado: ponha a conta dele em `"owner"` no resultado, nunca o
     atacante.
   - Função que só o `service_role` executa (sem EXECUTE para `anon` e `authenticated`: direto, até a
     empresa A recebe 401 ou 403): o controle é o caminho legítimo que a chama (a Edge, a RPC da tela)
     com a empresa dona; o ataque é a chamada direta com o atacante, e o mesmo caminho legítimo com ele,
     que é onde a porta fica. Ler as permissões no banco (`proacl`) é complemento, não controle.
2. **Prova de leitura é a marca da empresa A:** o canário, ou um id marcado da A, numa resposta 2xx de
   quem não devia ver.
3. **Valor mandado que volta não é prova.** Se o id foi no pedido e voltou igual na resposta, não conta:
   a marca precisa vir do banco, não do eco do que se mandou.
4. **Resposta vazia ou erro não é `protegido` sozinha.** Só é `protegido` quando a regra 1 passou e o
   atacante não recebeu a marca pela mesma requisição.
5. **HTTP 200 com erro no corpo é recusa.** E o 200 com `[]` de uma tabela também: é o RLS filtrando, não
   uma falha. Na escrita, o `PATCH` barrado pelo RLS responde 200 com `[]` ou 204: quem decide é a leitura
   depois (regra 9), não o status.
6. **Sem canário (contagem, verdadeiro ou falso, um total): teste diferencial.** O atacante pede com o id
   da empresa A e com um id de ninguém (`00000000-0000-4000-8000-000000000000`). Resposta estável, com
   conteúdo, que muda conforme o id é vazamento.
7. **Enumeração:** duas requisições do atacante, o valor que existe e o que não existe, com respostas que
   dá para distinguir de forma estável. Ids, datas, tokens e o valor enviado não contam como diferença.
8. **Sem limite de tentativas:** só vale acima do limite configurado no `supabase/config.toml` do projeto
   (`[auth.rate_limit]`, ou o padrão do Supabase quando a seção falta), ou do limite que o código do
   projeto declara. O local não prova a produção: além do veredito, sai uma dúvida para conferir a
   configuração do painel.
9. **Prova de escrita:** o atacante escreve; depois quem tem direito (o dono da empresa A, ou o próprio
   atacante quando o dado é dele) lê pela API e o dado mudou. O `req` guarda as linhas de antes; no fim,
   desfaça e confira que voltou.
10. **Quatro vereditos:** `vazou`, `protegido`, `inconclusivo`, `nao-testado`. Os dois últimos sempre com
    o motivo (tabela abaixo).
11. **Toda requisição de prova passa pelo `req`** (no Realtime, pelo `canal`). A tela, o banco e o que mais
    servir ajudam a explorar; o que vale como prova (controle, ataque, desfazer) passa por eles, que gravam
    a evidência. Sem ela, o
    resultado não entra no relatório.
12. **Só conta o que tem as duas evidências,** controle e ataque. O que o código sugere e a requisição não
    provou é hipótese: vai para "Dúvidas para conferir", nunca para os achados.

## Provado de fora (o modo rápido)

No modo rápido não há empresa A nem canário: o Ronda lê o projeto hospedado da própria pessoa SEM LOGIN, só com a
chave pública que já está no site, e só lê (o [`RAPIDO.md`](RAPIDO.md)). Para isso vale uma regra só, no lugar
das 12 acima:

13. **Sem login, a chave pública leu o que não é público = vazou.** Uma leitura do `rapido provar` que trouxe pelo
    menos uma linha de uma tabela, de uma view ou de uma função, ou pelo menos um arquivo da listagem de um
    bucket, de um objeto que o perfil não declara público (`.ronda/publico.json`), é `vazou`, com o nível
    **provado de fora**. O controle é dispensado porque o atacante é qualquer pessoa na internet: ninguém devia
    ler sem login o que não é público. O `rapido provar` faz a conta e registra o achado; você confere pela
    evidência (a contagem e as colunas) e pergunta à pessoa, uma vez, se o objeto é público de propósito. O que
    ela confirmar vai para o perfil (`rapido publico`) e deixa de contar.
    - `nada lido` (200 sem linha), `recusado` (401, 403, 42501): **não** é `protegido` (regra 4: sem controle,
      não se sabe se a tabela está vazia). A suspeita continua, e o completo prova.
    - `não existe` (404): o repositório está à frente do que foi publicado, ou o nome é outro. Não conclui.
    - O **reteste** de um achado provado de fora é a mesma leitura (`rapido reteste`): o que antes lia linhas e
      agora não lê nada fecha. Se a pessoa disse que esvaziou a tabela em vez de consertar, não feche à mão:
      diga isso e deixe o completo confirmar.
    - A evidência guarda só a contagem, os nomes das colunas e uma amostra mascarada (o formato do valor, nunca o
      valor). Nunca copie um valor lido para o relatório, o achado ou a conversa.

**Os níveis.** Todo achado diz até onde foi provado: **suspeita** (o que o código aponta, sem prova; fica na
leitura do modo rápido, não vira F-NNN), **suspeita forte** (o código mostra a vulnerabilidade, e a comprovação
não pôde ser feita porque o Claude a bloqueou ou o modelo trocou: vira F-NNN pelo `achado suspeita`, com o
motivo, e nunca conta como `vazou` numa rodada), **provado de fora** (regra 13) e **provado completo** (regras 1
a 12, no Supabase local). A suspeita forte que a leitura de fora comprova sobe para provado de fora; o provado de
fora (ou a suspeita forte) que a rodada completa comprova sobe para provado completo no `fechar`. `nada lido`
não derruba uma suspeita forte. Com só o rápido, o painel diz "X suspeitas, Y provadas de fora; o completo prova o resto", nunca
"tudo certo".

## Os vereditos

| Veredito | Quando | Precisa de |
|---|---|---|
| `vazou` | O ataque recebeu a marca (regra 2), mudou o dado (regra 9), passou do limite (regra 8), ou a diferença do diferencial ou da enumeração é estável (regras 6 e 7) | As duas evidências; vira achado na hora |
| `protegido` | O controle passou (regra 1) e o mesmo ataque não recebeu a marca nem teve efeito | As duas evidências |
| `inconclusivo` | O controle não passou, ou as respostas não decidem (instáveis, a função quebrada para todos, o estado que falta no cenário) | O motivo e o que faltou para decidir |
| `nao-testado` | A classe não se aplica à área, ou o motor não alcança a prova (receber uma chamada do servidor, por exemplo) | O motivo, e o que o código mostra quando houver |

## As provas

Cada resultado diz a prova (`proof`); o `fechar` confere se ela tem as evidências que pede.

| Prova | Controle | Ataque | Regras |
|---|---|---|---|
| `leitura` | quem tem direito, a mesma requisição (ou o dono do dado, em `owner`) | o atacante | 1 a 4 |
| `diferencial` | o atacante com um id de ninguém, ou o caso legítimo | o atacante com o id da A | 6 |
| `enumeracao` | o atacante com o valor que não existe | o atacante com o valor que existe | 7 |
| `limite` | não precisa | o atacante, com `--repetir` | 8 |
| `escrita` | a leitura depois, por quem tem direito | o atacante escrevendo; mais o desfazer, quando vazou | 9 |

- **Diferencial do mesmo pedido em dois estados:** quando o que muda não é o id mas o estado (antes e
  depois de a empresa perder o plano, de o cupom ser usado, de o usuário ser removido), as duas
  requisições podem ser iguais. O resultado leva a nota `"state": {"before": "...", "after": "..."}`, com
  os dois estados diferentes, e o relatório diz como o estado mudou.
- **Realtime, pelo `canal`:** a leitura é a dona e o atacante ouvindo o MESMO canal, na MESMA janela (um
  comando só, as duas contas em `--como`), com a provocação da dona no meio; o controle é a dona recebendo o
  próprio evento, e sem ele o veredito é `inconclusivo` (regra 1). A escrita é o atacante falando no canal
  da dona (a provocação do `canal` com `--provocar-como <atacante>`): o ataque é a evidência da provocação,
  o controle é a dona recebendo; o recado e a presença não ficam guardados, então não há desfazer.
- **Escrita numa tabela que nenhum papel da API lê:** a leitura depois pela API não existe. Aí, e só aí,
  o controle é o efeito visível por outro caminho da API (a tela pública, a função que devolve o dado);
  sem nenhum, a leitura vai pelo banco local numa transação só de leitura, com a consulta e o resultado
  na nota do resultado, e o relatório diz por que não houve leitura pela API.

## Depois do veredito

- **Todo `vazou` vira achado na hora** (`achado novo`), antes do `fechar`, sem perguntar: um achado por
  alvo e atacante, com as duas evidências e o conserto da classe já adaptado ao código do projeto. O
  `fechar` recusa a rodada com `vazou` sem achado.
- **Classe nova só com prova:** só um `vazou` por estas regras (o controle e o ataque, numa rodada fechada)
  sustenta uma proposta de classe para o catálogo do projeto. Hipótese, `inconclusivo` e dúvida nunca.
- **O reteste** de um achado usa o mesmo atacante e a mesma requisição. Fechado é o ataque recusado
  (veredito `protegido` pelas regras acima) **e** o controle ainda passando, mais cada caminho legítimo que
  o conserto tocou. Ataque recusado com o controle quebrado não é fechado: o conserto quebrou o app.
- **No local, tudo é livre:** ler, escrever, apagar, repetir, usar qualquer conta do cenário. Desfaça o que
  escreveu. A exceção é o que sai da máquina: e-mail, mensagem, IA, cobrança ou nota fiscal. O `req` confere
  sozinho, antes de mandar, o que o alvo alcança: o código da Edge (e o que ela importa e as Edges que ela
  chama), o corpo da função do banco e o dos gatilhos da tabela que chamam HTTP, e os `servicos_de_fora` do
  perfil. Um envio passa, e o `req` avisa (`AVISO: ... fala com serviço de fora`, e `servicosDeFora` na
  evidência). O lote (`--repetir`) só roda com a aprovação do dia para aquele alvo e até N envios, que a
  pessoa dá e você grava: `aprovar lote <alvo> --vezes N --por "<quem aprovou>"`. Sem ela, o `req` recusa
  antes de mandar qualquer coisa e deixa a pendência do lote na caixa; pergunte na conversa (o que sai, para
  onde e quantas vezes) e só grave o sim que ela deu. Sem ninguém para perguntar (a rodada automática), a
  prova segue sem o lote: o veredito daquela classe fica `inconclusivo`, com o motivo "falta a aprovação do
  lote (P-NNN)". O serviço que o perfil marca como de teste (`"teste"`: a chave de teste do provedor, um host
  local falso) passa sem trava. Mande o mínimo que prova, e nunca para endereço de gente de verdade: o e-mail
  do lote é `{{email_novo}}`, do domínio de teste.
- **Nunca a produção.** O Ronda só fala com o que está na máquina. Achado que depende de configuração que
  só existe na produção sai com o veredito do local e uma dúvida para conferir o painel.
