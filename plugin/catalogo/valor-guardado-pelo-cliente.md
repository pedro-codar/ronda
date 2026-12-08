# O valor que o cliente guardou é usado depois com poder de servidor

A empresa grava um campo na própria linha (um documento, um login de integração, um caminho de arquivo, um
endereço, o id de outra empresa) e depois um código com a chave de serviço usa esse valor como verdade; vale em
toda configuração da empresa que uma rotina do servidor, um robô ou uma integração lê depois.

## O que é

É a confiança de segunda ordem. A regra de acesso está certa na hora de gravar: a empresa A só grava na própria
linha. Mas o que ela grava é um valor que aponta para fora dela: o documento fiscal de quem emite a nota, o login do
sistema parceiro, o caminho da pasta de arquivos, o endereço do aviso, o id da filial. Mais tarde, uma rotina com
a chave de serviço (que passa por cima de toda regra de acesso) lê aquele valor e age com ele, sem perguntar a
quem ele pertence: busca as notas daquele documento, entra no parceiro com aquele login, lê aquela pasta, chama
aquele endereço. A empresa A escreveu "o meu documento é o da B" na própria linha, e a rotina entrega a ela o que é da B.

Parece seguro porque cada metade, olhada sozinha, está certa: a escrita confere a dona da linha, e a rotina lê
só a linha da empresa que pediu. O erro está no meio: ninguém confere que o valor guardado pertence à empresa que
o guardou, nem quando grava, nem quando usa. As variantes: o documento fiscal que decide de
quem são as notas buscadas; a credencial ou o login de integração que decide de quem são os dados trazidos; o
caminho ou o prefixo de arquivo que a rotina lê ou apaga; a URL que a rotina chama (aí soma com
[url-do-cliente](url-do-cliente.md)); o id de outra empresa guardado como "matriz" ou "filial". Quando a empresa
vem direto do pedido, e não de um valor guardado antes, é [edge-confia-no-pedido](edge-confia-no-pedido.md).

### A regra de negócio que ela costuma quebrar

A regra da separação entre empresas, mas pelo caminho de trás: "cada clínica só vê as próprias notas", "a
integração de uma escola nunca traz os dados de outra", "cada loja só mexe nos próprios arquivos". No mapa do
negócio, todo valor que identifica algo fora do sistema (um documento, uma conta num parceiro, um caminho, um
endereço) e que alguma rotina usa depois é candidato.

## Onde achar

### Como costuma aparecer

São exemplos do jeito de errar, não roteiro: o equivalente no projeto pode ter outro nome e outra forma.

- **Supabase / Postgres:** a tabela `configuracoes_da_clinica` com o campo `documento_fiscal` que o dono grava pela
  API (a policy confere só a clínica da linha), e a Edge Function agendada que, com a chave de serviço, busca no
  serviço fiscal as notas daquele documento e grava na clínica; o campo `pasta_dos_arquivos` que a Edge usa como
  prefixo no `storage.from().list()` com a chave de serviço.
- **Firebase:** o documento `escolas/{id}` com `loginDoParceiro` gravável pelo diretor, e a função agendada que
  usa esse login para importar as notas dos alunos para a escola.
- **API própria (Node, Next, Express):** o job que lê `loja.webhook_url` e manda os pedidos para lá; o importador
  que lê `empresa.documento` e busca no provedor tudo o que está naquele documento; o `empresa.matriz_id` que a
  rota de relatório soma sem conferir que a matriz reconhece a filial.

Como olhar: liste as rotinas que rodam com poder de servidor (a chave de serviço, o Admin SDK, o usuário do banco
que vê tudo): os robôs do agendador, os importadores, as integrações, as funções de servidor chamadas pela tela.
Em cada uma, veja de onde vem cada valor que decide o QUE ela busca ou ONDE ela age. Se vem de um campo que a
própria empresa escreve, siga até a escrita: há conferência de que o valor é dela (o documento validado contra o
cadastro, o login testado e ligado à empresa, o caminho montado pelo servidor)?

Não é achado: o valor que o servidor monta (o caminho `<id da empresa>/...` gerado na hora), o valor conferido
quando é gravado (o documento confirmado por um processo que prova a posse, a conta do parceiro ligada por OAuth
da própria empresa), e o campo que a rotina só mostra de volta para a mesma empresa sem buscar nada com ele.

## Como provar

A comprovação usa duas empresas de teste do Ronda. A empresa B tem um dado próprio que a rotina alcança (as notas
de teste da B, o arquivo de teste da B, o login de teste da B no parceiro de teste, quando o ambiente local tem
um). A empresa A grava na própria linha o valor que aponta para a B e dispara a rotina pelo caminho normal (o botão
da tela, ou o robô chamado como o agendador chama, no ambiente local). Nada de valor de gente de verdade: o
documento, o login e o caminho são todos das contas de teste; no fim, o valor da A volta ao de antes.

- **Prova:** `leitura` (regras 1 a 4 do juiz): o controle é a B recebendo o próprio dado pela rotina; a tentativa
  é a A recebendo o mesmo dado (a marca da B) depois de guardar o valor da B. `escrita` quando a rotina grava ou
  apaga no lugar da B (regra 9). Escreve: sim (só no campo da empresa de teste A, desfeito no fim).
- **Vazou quando:** depois de guardar o valor que aponta para a B, a A recebe a marca da B pela rotina (as notas,
  o arquivo, os dados importados), ou a rotina mexe no que é da B.

```sh
# o controle: a B, com o próprio valor, recebe o próprio dado pela rotina
req --area <área> --como empresa-b POST '/functions/v1/importar-notas' --body '{}'
req --area <área> --como empresa-b GET '/rest/v1/notas?select=numero,observacao'
# a tentativa: a A guarda o valor da B na própria linha e dispara a mesma rotina
req --area <área> --como empresa-a PATCH '/rest/v1/configuracoes_da_clinica?clinica_id=eq.{{empresa_a}}' --body '{"documento_fiscal":"<o da B de teste>"}'
req --area <área> --como empresa-a POST '/functions/v1/importar-notas' --body '{}'
req --area <área> --como empresa-a GET '/rest/v1/notas?select=numero,observacao'
# o desfazer: o valor da A volta ao de antes, e o que a rotina trouxe para a A sai
```

Numa API própria, as rotas que a tela chama (`PUT '/api/configuracoes'`, `POST '/api/importar'`). Quando a rotina
só roda pelo agendador, o controle e a tentativa são a chamada como o agendador faz, no ambiente local.

Armadilhas: a rotina que fala com um serviço de fora (o fiscal, o parceiro) só se comprova com o modo de teste
dele ou com um dublê que o projeto já tem; sem nenhum, é `confirmada` pelo trecho (a escrita sem conferência e a
leitura com a chave de serviço, os dois trechos juntos) ou `suspeita forte` com o motivo, nunca uma chamada ao
serviço de verdade com o documento de alguém.

## Como consertar

**Quem chama.** Liste as escritas do campo (a tela de configuração, o cadastro, a equipe da plataforma) e as
rotinas que o usam (o agendador, os importadores, os botões que disparam a integração). Cada uma vira um controle.

**O conserto mínimo.** No momento do uso, a rotina confere a quem pertence o valor lido, e não usa o que não é da
empresa. A conferência certa depende do valor: o documento precisa bater com o cadastro validado da empresa (e não
pode estar em outra), o caminho é montado pelo servidor a partir do id da empresa, o login do parceiro só vale
depois de ligado pela própria empresa. Na rotina:

```ts
// antes de usar o documento guardado, a conferência de que ele é desta empresa e de mais nenhuma
const { data: cfg } = await admin.from('configuracoes_da_clinica').select('documento_fiscal').eq('clinica_id', clinicaId).single();
const { count } = await admin.from('configuracoes_da_clinica')
  .select('clinica_id', { count: 'exact', head: true })
  .eq('documento_fiscal', cfg.documento_fiscal).neq('clinica_id', clinicaId);
const validado = await documentoValidadoDaClinica(clinicaId);   // o que o cadastro provou, não o que ela digitou
if (count || cfg.documento_fiscal !== validado) throw new Error('o documento guardado não é desta clínica');

// o caminho de arquivo é do servidor, nunca do campo
const pasta = `${clinicaId}/`;
```

No banco, uma restrição de unicidade no valor (o mesmo documento em duas empresas é recusado) e a escrita do campo
por uma função que confere a posse fecham a ponta da gravação; a conferência no uso continua, porque o valor antigo
já está gravado. No Firebase, a função agendada faz a mesma conferência antes do Admin SDK; numa API própria, o job.

**Sem quebrar quem está no ar.**

- Antes de publicar, liste as empresas cujo valor guardado não passa na conferência (o documento repetido, o login
  sem ligação): é a lista de quem usou a porta, ou de cadastros antigos com erro. A rotina passa a pular essas e
  avisar; o que fazer com elas é decisão da pessoa.
- A restrição de unicidade nova falha na migration se já houver repetidos: resolva a lista antes, ou crie a
  conferência no uso primeiro e a restrição numa mudança seguinte.
- O desfazer é voltar à versão anterior da rotina e apagar a restrição.

## Como provar que fechou

- **A tentativa recusada:** com o valor da B guardado na linha da A, a mesma rotina disparada pela A não traz a
  marca da B (pula, ou responde o erro) e nada da B muda.
- **O controle ainda passa:** a B, com o próprio valor, continua recebendo o próprio dado pela rotina, e a A, com
  o valor de volta ao dela, também.
