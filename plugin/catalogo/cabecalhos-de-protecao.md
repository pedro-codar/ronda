# As páginas saem sem os avisos que mandam o navegador proteger quem está logado (cabeçalhos de proteção)

A resposta do sistema publicado não traz os cabeçalhos que dizem ao navegador o que ele pode fazer com a página
(abrir dentro de outro site, rodar script de fora, voltar para a conexão sem cadeado); vale nas páginas com login,
formulário ou dado de cliente, e é o que a visão de fora confere primeiro.

## O que é

O navegador de quem usa o sistema protege a pessoa de várias coisas, mas só quando o servidor pede. O pedido vai
em cabeçalhos da resposta, que ninguém vê na tela, e por isso é comum faltarem: o sistema funciona igual sem eles.
Sem eles, outro site consegue abrir a tela do sistema escondida dentro de uma página e fazer a pessoa logada clicar
onde não quer; um script que entrou por um texto gravado roda sem freio e manda os dados para fora; e a primeira
visita pode ser desviada para a versão sem cadeado. Sozinha, a falta de um cabeçalho raramente é o caminho do
ataque: ela é o que deixa outra vulnerabilidade ir até o fim.

Os que importam, pelo que cada um evita:

- **A página dentro de outro site (clique sequestrado):** `Content-Security-Policy` com `frame-ancestors`, ou o
  antigo `X-Frame-Options`. Sem um dos dois, qualquer site emoldura a tela de pagamento ou a de mudar a senha.
- **O script de fora:** `Content-Security-Policy` com a lista de onde vem script. Sem ela, o texto gravado que vira
  código ([xss-armazenado](xss-armazenado.md)) roda e conversa com qualquer endereço.
- **A conexão sem cadeado:** `Strict-Transport-Security`, que manda o navegador nunca mais pedir a página sem
  HTTPS.
- **O tipo adivinhado:** `X-Content-Type-Options: nosniff`, para o navegador não tratar como página o arquivo que
  um usuário enviou.
- **O endereço que vaza para outros sites:** `Referrer-Policy`, quando o endereço da página carrega um id ou um
  código (o link de recuperação de senha, o do convite).

O login em cookie aceito por outro site (o `Access-Control-Allow-Origin` que repete quem pediu, junto com as
credenciais) é outra classe: [csrf-cors-com-cookie](csrf-cors-com-cookie.md).

### A regra de negócio que ela costuma quebrar

"Só o próprio cliente faz o pagamento, muda a senha ou apaga a conta" (o clique sequestrado faz por ele) e "o dado
do cliente não sai do sistema" (o script que entrou manda para fora). Num site só de vitrine, sem login nem
formulário, não quebra regra nenhuma.

## Onde achar

Pela visão de fora (`ronda conexao`, conexão `visao-de-fora`): uma leitura da página inicial, da de login e de uma
página de dentro do sistema publicado, olhando só os cabeçalhos da resposta. São três ou quatro requisições, dentro
do teto (regra 21 do juiz). O código ajuda a explicar, mas quem manda o cabeçalho costuma ser a hospedagem, e ela
não está no repositório: o que vale é a resposta do ar.

### Como costuma aparecer

São exemplos do jeito de errar, não roteiro: o equivalente no projeto pode ter outro nome e outra forma.

- **API própria (Node, Next, Express):** o servidor sem o middleware de cabeçalhos (ou com ele só em parte das
  rotas); o `next.config` sem a função `headers()`; a página de login servida por uma rota e os cabeçalhos postos
  em outra.
- **Hospedagem estática (Vercel, Netlify, o balde de arquivos com site):** o arquivo de configuração da hospedagem
  (`vercel.json`, `netlify.toml`, `_headers`) sem a seção de cabeçalhos; o HTTPS forçado, mas sem o
  `Strict-Transport-Security`.
- **Supabase / Firebase:** o provedor responde pela API, mas a tela é servida por outra hospedagem, e é a
  resposta dela que conta; o Firebase Hosting sem `headers` no `firebase.json`.

Não é achado: a resposta de uma API que só devolve JSON (o cabeçalho de moldura não protege nada ali); o site sem
login, sem formulário e sem dado de ninguém; a política de script que existe e é mais estreita do que a de um
modelo pronto. Junte todos os cabeçalhos que faltam num achado só, na área `projeto-inteiro`: cinco achados por
cinco cabeçalhos é barulho.

## Como provar

A resposta do sistema publicado prova sozinha, como um trecho de código prova: o achado é `confirmada pelo código`,
e a prova cita a página pedida e os cabeçalhos que vieram e os que faltaram. Quando a pessoa deu o sim, grave a
evidência das duas leituras: o controle é a página que é pública de propósito respondendo; a tentativa é a página
com login ou formulário, e o que se observa é a resposta dela sem o cabeçalho. A gravidade é `baixo`, e sobe para
`medio` quando a página sem proteção de moldura faz algo que custa (pagar, mudar a senha, apagar) com um clique só,
ou quando o sistema já tem um achado de texto que vira código.

- **Prova:** `leitura` (regras 12 e 21 do juiz). Escreve: não.
- **Vazou quando:** a página com login, formulário ou dado de cliente responde sem `frame-ancestors` e sem
  `X-Frame-Options`, ou sem política de script, ou sem o cabeçalho que prende a conexão ao HTTPS.

```sh
# o controle: a página pública responde (os cabeçalhos da resposta ficam na evidência)
req --area projeto-inteiro --como sem-login GET '/'
# a comprovação: a página de login, pedida por um desconhecido, vem sem os cabeçalhos de proteção
req --area projeto-inteiro --como sem-login GET '/entrar'
```

Armadilhas: o ambiente local quase nunca manda os cabeçalhos que a hospedagem manda, então olhe o publicado (ou
diga que o que viu foi o local); o cabeçalho pode vir numa rota e faltar em outra; e a política posta numa
etiqueta `<meta>` da página vale para script, mas não para `frame-ancestors`.

## Como consertar

**Quem chama.** Veja o que a página carrega de fora antes de fechar: os scripts de análise, o mapa, a fonte, o
vídeo, o meio de pagamento que abre numa moldura, e quem emoldura o sistema de propósito (o painel de um parceiro).
A política que esquece um deles quebra a tela.

**O conserto mínimo.** Mande os cabeçalhos em todas as respostas de página, num lugar só: na configuração da
hospedagem ou no servidor. Na hospedagem que lê `netlify.toml` (as outras têm o equivalente):

```toml
[[headers]]
  for = "/*"
  [headers.values]
    Content-Security-Policy = "default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'"
    Strict-Transport-Security = "max-age=31536000; includeSubDomains"
    X-Content-Type-Options = "nosniff"
    Referrer-Policy = "strict-origin-when-cross-origin"
```

Num servidor Node, o middleware de cabeçalhos da própria stack faz o mesmo; no Next, a função `headers()` do
`next.config`. Acrescente à política só os endereços que a tela usa de fato.

**Sem quebrar quem está no ar.**

- Comece a política de script em modo de aviso (`Content-Security-Policy-Report-Only`), olhe o que ela recusaria
  nas telas principais e só então ligue de verdade: é o cabeçalho que mais quebra tela.
- O `Strict-Transport-Security` prende o domínio ao HTTPS pelo prazo dado: comece com um prazo curto e só inclua
  os subdomínios quando todos tiverem cadeado.
- O `frame-ancestors 'none'` derruba quem emoldura o sistema de propósito: se existe, liste o endereço dele. Para
  desfazer, é tirar a seção e publicar de novo.

## Como provar que fechou

- **A tentativa recusada:** a mesma página, pedida de fora do mesmo jeito, agora responde com os cabeçalhos (a
  proteção de moldura, a política de script, o que prende ao HTTPS).
- **O controle ainda passa:** a página pública e a de login continuam abrindo, e as telas principais continuam
  funcionando com tudo o que carregam de fora (o pagamento, o mapa, o vídeo).
