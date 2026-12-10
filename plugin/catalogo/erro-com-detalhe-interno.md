# A mensagem de erro entrega o que é de dentro do sistema (a consulta, o caminho, a versão, o modo de depuração)

Quando algo dá errado, a resposta mostra a quem pediu o que só a equipe devia ver: a pilha de chamadas, a consulta
ao banco, o caminho dos arquivos, a versão das bibliotecas, a página de depuração do framework; vale em toda rota
que recebe o que o usuário escreve e no `projeto-inteiro`.

## O que é

O sistema trata bem o pedido certo e, no pedido torto, devolve o erro do jeito que ele nasceu. A mensagem foi
escrita para quem desenvolve e ajuda muito na hora de consertar; no ar, ela ajuda igual quem ataca. A pilha de
chamadas diz os nomes dos arquivos e das funções; o erro do banco diz o nome da tabela, das colunas e às vezes a
consulta inteira; a página de depuração mostra as variáveis de ambiente; o cabeçalho diz a versão exata do
servidor. Nada disso é a invasão, mas é o mapa dela: quem lê sabe onde tentar a injeção, qual falha conhecida
procurar e que nomes adivinhar. E às vezes o próprio erro já carrega dado: o registro de outro cliente que estava
na memória, a chave que estava na configuração.

As formas de sempre:

- **A pilha de chamadas na resposta** (o erro 500 com os caminhos do servidor e os números de linha).
- **O erro do banco repassado** (o texto do banco de dados, com tabela, coluna, restrição e a consulta).
- **O modo de depuração ligado no ar** (a página de erro interativa do framework, o `DEBUG=True`, o painel de
  desenvolvimento acessível).
- **O erro que diferencia o que existe do que não existe** vai em [enumeracao-de-contas](enumeracao-de-contas.md).
- **A versão anunciada** (`Server`, `X-Powered-By`, o rodapé do painel): sozinha, é só uma nota.

### A regra de negócio que ela costuma quebrar

"O que é interno da empresa não sai para a internet", e as de dado quando o erro carrega dado: "um cliente nunca vê
o que é de outro". Em geral ela não quebra uma regra sozinha: ela encurta o caminho de quem vai quebrar.

## Onde achar

Pela visão de fora (`ronda conexao`, conexão `visao-de-fora`), com dois ou três pedidos que qualquer visitante
erraria: um endereço que não existe, um id no formato errado numa rota pública, um parâmetro vazio. Sem enviar
carga nenhuma de ataque e dentro do teto (regra 21 do juiz). E pelo código: procure onde o erro vira resposta.

### Como costuma aparecer

São exemplos do jeito de errar, não roteiro: o equivalente no projeto pode ter outro nome e outra forma.

- **API própria (Node, Next, Express):** `res.status(500).json({ erro: e.message, stack: e.stack })`; o `catch` que
  devolve o objeto de erro inteiro; nenhum tratador de erro no fim das rotas, e o padrão do framework rodando em
  modo de desenvolvimento no ar (`NODE_ENV` sem valor).
- **Python (Django, Flask, FastAPI):** `DEBUG = True` no ar; `app.run(debug=True)`; a exceção devolvida com
  `str(e)` e `traceback.format_exc()` no corpo.
- **Supabase / Firebase:** a função do servidor que devolve o erro do banco como veio (`return new Response(JSON.stringify(error))`,
  com a mensagem, o detalhe e a dica do banco); a regra que recusa com uma mensagem que conta a estrutura.

Não é achado: o erro de validação que diz ao usuário o que ele preencheu errado ("o e-mail é obrigatório"); o
código de erro e o número de acompanhamento sem detalhe; o erro detalhado que só aparece no ambiente local. A versão
anunciada num cabeçalho, sem falha conhecida que alcance o sistema, fica como nota da parte, não como achado.

## Como provar

O controle é o pedido bem formado, que recebe a resposta normal; a tentativa é o mesmo pedido com o valor torto
(o id no formato errado, o campo que falta), feito por quem não tem conta, e o que se observa é o detalhe interno
na resposta. Só leitura, no sistema da própria pessoa, e sem repetir: um pedido torto basta. No código, o trecho
que devolve a pilha ou o erro do banco prova sozinho: `confirmada pelo código`.

- **Prova:** `leitura` (regras 1 a 4 e 21 do juiz). Escreve: não.
- **Vazou quando:** a resposta da tentativa traz o que é de dentro: o caminho de um arquivo do servidor, o nome de
  uma tabela ou a consulta, a pilha de chamadas, uma variável de ambiente, ou a página de depuração.

```sh
# o controle: o pedido bem formado recebe a resposta normal
req --area <área> --como sem-login GET '/api/produtos/123'
# a comprovação: o mesmo pedido com o id no formato errado devolve o erro de dentro
req --area <área> --como sem-login GET '/api/produtos/abc'
```

Armadilhas: a mensagem guardada na evidência passa pela máscara do Ronda, mas se o erro trouxer uma chave ou um
dado de cliente, não repita o valor em lugar nenhum e trate como [segredo-no-codigo](segredo-no-codigo.md) (a chave
precisa ser trocada); e o erro detalhado do ambiente local não prova o do ar, onde o modo costuma ser outro.

## Como consertar

**Quem chama.** Veja quem lê a mensagem de erro hoje: a tela que mostra o texto do erro ao usuário, o aplicativo
que decide pelo texto (em vez do código), o monitoramento que conta os erros pelo corpo. Eles precisam continuar
recebendo o que usam.

**O conserto mínimo.** Um tratador de erro só, no fim das rotas, que guarda o detalhe no registro do servidor e
devolve a quem pediu uma mensagem fixa com um número de acompanhamento; e o modo de depuração desligado no ar.
Numa API própria em TypeScript:

```ts
import { randomUUID } from 'node:crypto';

// o detalhe fica no servidor; quem pediu recebe uma mensagem fixa e o número para o suporte achar o erro
app.use((erro: Error, req: Request, res: Response, _next: NextFunction) => {
  const protocolo = randomUUID();
  console.error(protocolo, req.method, req.path, erro);
  res.status(500).json({ erro: 'Não foi possível concluir. Tente de novo.', protocolo });
});
```

Em Django, `DEBUG = False` e as páginas de erro próprias; numa função do servidor, o `catch` que registra o erro e
devolve a mensagem fixa. O erro de validação continua dizendo o que o usuário preencheu errado: o que sai é só o
que é de dentro.

**Sem quebrar quem está no ar.**

- Mantenha o status e o campo que a tela já lê (o nome do campo do erro), mudando só o conteúdo: a tela antiga
  continua mostrando uma mensagem.
- Se algum cliente decide pelo texto do erro, dê a ele um código fixo antes de tirar o texto.
- O detalhe não se perde: passa a ficar no registro do servidor, com o número de acompanhamento. Para desfazer, é
  reverter o tratador.

## Como provar que fechou

- **A tentativa recusada:** o mesmo pedido torto recebe a mensagem fixa (e o número de acompanhamento), sem caminho
  de arquivo, sem nome de tabela, sem pilha de chamadas e sem página de depuração.
- **O controle ainda passa:** o pedido bem formado recebe a mesma resposta de antes, e o erro de validação continua
  dizendo ao usuário o que corrigir.
