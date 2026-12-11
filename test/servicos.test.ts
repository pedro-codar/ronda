// A aba Conexões por serviço (Ronda 1.21): um cartão por serviço, com tudo o que é dele dentro (as leituras ligadas e
// as que falta ligar); todos fechados; um selo só por cabeçalho; a ordem dos cartões pelo que pede atenção; cada número
// uma vez; o singular e o plural; a logo em SVG em linha, ou a inicial do nome; de onde vem o serviço de uma conexão
// aberta, e o que acontece com a conexão gravada antes de existir serviço; e a página sem script, sem endereço de fora
// e com a mesma política de conteúdo.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { addFinding, loadFindingStates } from '../plugin/src/achados.ts';
import { rodar } from '../plugin/src/cli.ts';
import { comServicoDito, conectar, definicaoDe, gravarLeitura, gravarSugestoes, HOSPEDEIROS_DE_REPOSITORIO, idDoServico, lerConexoes, lerSugestoes, marcarConexoes, pedidoDeConserto, RECEITAS_CONHECIDAS, registrarFalha, servicoDoRemoto, servicoNoPainel } from '../plugin/src/conexoes.ts';
import { arquivoDaAba, gravarPainel } from '../plugin/src/painel/arquivo.ts';
import { conexoesNoPainel, lerSituacao, type ServicoNoPainel } from '../plugin/src/painel/dados.ts';
import { inicialDoServico, LOGOS_DE_MARCA, logoDoServico, SERVICOS_DO_RONDA } from '../plugin/src/painel/logos.ts';
import { ABAS, CSP_DA_FOTO, fraseComDestaque, fraseDoServico, seloDaVulnerabilidade, paginaDaSituacao, ROTULO_DO_SERVICO, TITULO_DAS_LEITURAS, TITULO_DO_QUE_DA_PARA_CONECTAR, TITULO_DO_QUE_FALTA } from '../plugin/src/painel/pagina.ts';
import { abrirPasta } from '../plugin/src/projeto.ts';

/** O meio-dia (UTC) de um dia de dezembro de 2026. */
const dia = (n: number) => new Date(Date.UTC(2026, 11, n, 12));
const agora = dia(10);
const APROVOU = 'a dona da padaria, na conversa: "pode ser essa lista"';
const LE = 'o conector do provedor desta sessão, só as leituras';

const partes = {
  versao: 1 as const,
  areas: [
    { nome: 'pagamentos', titulo: 'Pagamentos' },
    { nome: 'encomendas', titulo: 'Encomendas' },
  ],
  partes: [
    { id: 'rota pagar', tipo: 'rota', nome: 'POST /pagamentos', area: 'pagamentos' },
    { id: 'tabela encomendas', tipo: 'tabela', nome: 'encomendas', area: 'encomendas' },
    { id: 'rota cadastro', tipo: 'rota', nome: 'POST /cadastro', area: 'encomendas' },
  ],
};

type Normal = { ate: number } | { desde: number } | { estados: string[] } | { historico: 'sobe' | 'desce' | 'muda' };
const sinal = (id: string, nome: string, tipo: 'seguranca' | 'saude', normal: Normal, unidade?: string) => ({ id, nome, tipo, ...(unidade ? { unidade } : {}), como_ler: `a leitura de "${nome.toLowerCase()}" no painel do provedor, pelo conector desta sessão`, normal });
/** Uma receita curta: um sinal de segurança com limite fixo e um de saúde. */
const receita = (servico?: string) => ({ ...(servico ? { servico } : {}), le: LE, sinais: [sinal('tentativas', 'Tentativas de entrada recusadas', 'seguranca', { ate: 50 }, 'por dia'), sinal('espaco', 'Espaço usado', 'saude', { ate: 85 }, '%')] });
const lido = (tentativas = 7, espaco = 40) => ({ pode_escrever: false, sinais: { tentativas, espaco } });

function projeto() {
  const raiz = mkdtempSync(join(tmpdir(), 'ronda-servicos-'));
  const dados = join(raiz, '.ronda', 'dados');
  mkdirSync(dados, { recursive: true });
  writeFileSync(join(raiz, '.ronda', 'partes.json'), JSON.stringify(partes));
  const files = { findings: join(dados, 'achados.json'), locks: join(dados, 'travas') };
  const conexoes = join(dados, 'conexoes.json');
  const saida: string[] = [];
  const erros: string[] = [];
  const ctx = () => ({ achados: new Set(loadFindingStates(files.findings).map((f) => f.id)), autorizado: true });
  return {
    raiz,
    dados,
    conexoes,
    travas: files.locks,
    saida,
    erros,
    cli: (...a: string[]) => rodar([...a, '--projeto', raiz], (t) => saida.push(t), (t) => erros.push(t)) as number,
    arquivo: (nome: string, corpo: unknown) => {
      const f = join(mkdtempSync(join(tmpdir(), 'ronda-receita-')), nome);
      writeFileSync(f, JSON.stringify(corpo));
      return f;
    },
    conecta: (nome: string, r: unknown, quando = dia(1)) => conectar(conexoes, files.locks, nome, r, APROVOU, quando),
    le: (id: string, corpo: unknown, quando = dia(9)) => gravarLeitura(conexoes, files.locks, id, corpo, ctx(), quando),
    marca: (ids: string[], estado: 'ligada' | 'desligada' | 'nao-se-aplica', motivo?: string) => marcarConexoes(conexoes, files.locks, ids, estado, motivo, dia(9)),
    sugere: (lista: unknown) => gravarSugestoes(conexoes, files.locks, lista, dia(9)),
    achado: (parte: string, area: string, titulo: string, perigo: 'critico' | 'alto' | 'medio' = 'alto') =>
      addFinding({ target: parte, area, attacker: 'visitante', danger: perigo, nivel: 'confirmada pelo código', prova: 'o arquivo de configuração de exemplo, no repositório, traz a chave, e a fonte diz que ela ainda vale', texto: { titulo } }, files).id,
    situacao: (quando = agora) => lerSituacao(abrirPasta(raiz), { agora: quando, semGit: true }),
  };
}

/** A aba Conexões: do `<section ... id="conexoes"` até a próxima seção, ou o rodapé. */
function aba(html: string): string {
  const inicio = html.search(/<section class="secao[^"]*" id="conexoes"/);
  assert.ok(inicio >= 0, 'a aba Conexões não está na página');
  const resto = html.slice(inicio + 1);
  return html.slice(inicio, inicio + 1 + resto.search(/<section class="secao[^"]*" id="|<footer/));
}
/** Um pedaço da aba: de `inicio` até a próxima das marcas, ou o fim. */
function ate(c: string, inicio: number, marcas: readonly string[]): string {
  const fim = marcas.map((m) => c.indexOf(m, inicio + 1)).filter((x) => x >= 0);
  return c.slice(inicio, fim.length ? Math.min(...fim) : c.length);
}
/** O cartão de um serviço, inteiro. */
function cartao(html: string, id: string): string {
  const c = aba(html);
  const inicio = c.search(new RegExp(`<details class="svc( leve)?" id="servico-${id}"`));
  assert.ok(inicio >= 0, `o cartão do serviço ${id} não está na aba`);
  return ate(c, inicio, FIM_DO_CARTAO);
}
/** Onde acaba o cartão de um serviço: no próximo cartão, na nota ou na linha do fim da aba, ou em "Dá para conectar". */
const FIM_DO_CARTAO = ['<details class="svc', '<p class="pequeno cx-', '<div class="grupo sugestoes"'];
/** A caixa de uma leitura ligada, inteira: um `<details>` quando tem o que abrir, um `<div>` quando é só a linha. */
function leitura(html: string, id: string): string {
  const c = aba(html);
  const inicio = c.search(new RegExp(`<(details|div) class="lt" id="conexao-${id}"`));
  assert.ok(inicio >= 0, `a leitura da conexão ${id} não está na aba`);
  return ate(c, inicio, ['<details class="lt" ', '<div class="lt" ', '<div class="svc-bloco" ', ...FIM_DO_CARTAO]);
}
/** O bloco das vulnerabilidades de um serviço aberto: do começo do corpo do cartão até "Leituras ligadas". */
function blocoDoServico(html: string, id: string): string {
  const c = cartao(html, id);
  const inicio = c.indexOf('<div class="area-corpo svc-corpo">');
  assert.ok(inicio >= 0, `o cartão do serviço ${id} não tem corpo`);
  return ate(c, inicio, ['<div class="svc-bloco" ']).slice('<div class="area-corpo svc-corpo">'.length);
}
/** O cabeçalho (o `<summary>`, ou a linha da leitura que não abre) de um cartão ou de uma leitura, e o que vem depois. */
const cabecalho = (pedaco: string): string => (pedaco.includes('</summary>') ? pedaco.slice(0, pedaco.indexOf('</summary>')) : pedaco);
const detalhe = (pedaco: string): string => (pedaco.includes('</summary>') ? pedaco.slice(pedaco.indexOf('</summary>')) : '');
/** As leituras ligadas da aba, na ordem em que aparecem. */
const leituras = (pedaco: string): string[] => [...pedaco.matchAll(/<(?:details|div) class="lt" id="conexao-([a-z0-9-]+)"/g)].map((m) => m[1]!);
const vezes = (t: string, pedaco: string): number => t.split(pedaco).length - 1;
/** Os cartões da aba, na ordem: o id, a frase de situação, os selos do cabeçalho e se é dos leves. */
const cartoes = (html: string): Array<{ id: string; frase: string; selos: string[]; leve: boolean; aberto: boolean }> =>
  [...aba(html).matchAll(/<details class="svc( leve)?" id="servico-([a-z0-9-]+)" data-id="servico:[a-z0-9-]+"( open)?>\s*<summary>(.*?)<\/summary>/gs)].map((m) => ({
    id: m[2]!,
    frase: (/<span class="svc-frase">(.*?)<\/span>/.exec(m[4]!)?.[1] ?? '').replace(/<\/?b>/g, ''),
    selos: [...m[4]!.matchAll(/<span class="status [^"]+">([^<]*)<\/span>/g)].map((x) => x[1]!),
    leve: Boolean(m[1]),
    aberto: Boolean(m[3]),
  }));

/**
 * O caso que pediu este desenho: um serviço com uma leitura ligada (que trouxe uma vulnerabilidade) e duas por ligar;
 * duas leituras ligadas e normais, cada uma de um serviço; e um provedor ainda por ligar.
 */
function casoDeUmServicoComTresLeituras() {
  const p = projeto();
  const chave = p.achado('rota pagar', 'pagamentos', 'A chave secreta do meio de pagamento está no repositório', 'critico');
  p.le('alertas-de-segredo', { fonte: 'os alertas de segredo do repositório', segredos: [{ tipo: 'chave secreta do meio de pagamento', arquivo: 'config/exemplo.env', valido: 'sim', acesso: 'cobra e estorna em nome da padaria', achado: chave }] });
  p.marca(['alertas-de-biblioteca'], 'desligada', 'os alertas de biblioteca não estão ligados no repositório do sistema');
  p.sugere([{ nome: 'Varredura de código do GitHub', servico: 'GitHub', pronta: false, falta: 'a varredura de código não está ligada no repositório do sistema', pedido: 'Ronda, conecte a varredura de código do GitHub.' }]);
  p.le('auditoria-de-pacotes', { fonte: 'a auditoria do gerenciador de pacotes', alertas: [{ pacote: 'leitor-de-planilha', versao: '0.9.3', alcance: 'sem-alcance', porque: 'o trecho com a falha lê arquivo enviado, e a padaria não recebe arquivo de ninguém' }] });
  p.le('visao-de-fora', { fonte: 'leituras de páginas públicas, sem conta', endereco: 'http://127.0.0.1:56380/', requisicoes: 12, itens: [{ nome: 'cabeçalhos de proteção', tipo: 'cabeçalho', resultado: 'ok', nota: 'os cabeçalhos esperados estão na resposta' }] });
  p.marca(['provedor'], 'desligada', 'esta sessão não tem um conector do provedor do banco ligado');
  p.marca(['historico-do-git'], 'nao-se-aplica', 'o histórico deste repositório começou ontem');
  return { ...p, chave };
}

test('cada serviço aparece uma vez, com o que está ligado e o que falta ligar dentro dele', () => {
  const p = casoDeUmServicoComTresLeituras();
  const s = p.situacao();
  const html = paginaDaSituacao(s);
  // Os dados: quatro serviços, cada um com as leituras ligadas e as que faltam.
  assert.deepEqual(s.conexoes.servicos.map((x) => [x.id, x.nome, x.ligadas.map((c) => c.id), x.falta.map((f) => f.leitura), x.selo]), [
    ['github', 'GitHub', ['alertas-de-segredo'], ['Varredura de código do GitHub', 'Alertas de biblioteca'], 'vulnerabilidades'],
    ['este-computador', 'Este computador', ['auditoria-de-pacotes'], [], 'normal'],
    ['site-publicado', 'Site publicado', ['visao-de-fora'], [], 'normal'],
    ['provedor-do-sistema', 'Provedor do sistema', [], ['O que está ligado no provedor'], 'falta'],
  ]);
  // A página: um cartão por serviço, uma vez só, e nenhuma leitura fora do cartão do serviço dela.
  const c = aba(html);
  assert.deepEqual(cartoes(html).map((x) => x.id), ['github', 'este-computador', 'site-publicado', 'provedor-do-sistema']);
  for (const x of s.conexoes.servicos) assert.equal(vezes(c, `id="servico-${x.id}"`), 1, x.id);
  assert.deepEqual(leituras(c), ['alertas-de-segredo', 'auditoria-de-pacotes', 'visao-de-fora']);
  assert.equal(vezes(c, '<li class="ft'), 3);

  // O cartão do GitHub: o bloco "Leituras ligadas" com a leitura ligada, e o bloco "Falta ligar" com as duas que faltam.
  const github = cartao(html, 'github');
  const ligado = ate(github, github.indexOf(`<div class="svc-bloco" data-id="ligado:github"><h3>${TITULO_DAS_LEITURAS}</h3>`), ['<div class="svc-bloco" data-id="falta-ligar:']);
  const falta = github.slice(github.indexOf(`<div class="svc-bloco" data-id="falta-ligar:github"><h3>${TITULO_DO_QUE_FALTA}</h3>`));
  assert.ok(ligado.length > 0 && falta.length > 0 && github.indexOf('data-id="ligado:github"') < github.indexOf('data-id="falta-ligar:github"'));
  assert.deepEqual([TITULO_DAS_LEITURAS, TITULO_DO_QUE_FALTA], ['Leituras ligadas', 'Falta ligar']);
  assert.deepEqual(leituras(ligado), ['alertas-de-segredo']);
  // O cartão da vulnerabilidade que a leitura trouxe fica no topo do serviço, antes das leituras, e não dentro da leitura.
  assert.ok(ligado.includes('<span class="lt-nome">Alertas de segredo</span>') && !ligado.includes(`id="achado-${p.chave}"`));
  assert.ok(github.indexOf(`id="achado-${p.chave}"`) > 0 && github.indexOf(`id="achado-${p.chave}"`) < github.indexOf('data-id="ligado:github"'));
  assert.deepEqual([...falta.matchAll(/<li class="ft" data-id="falta:([a-z-]+)"><span class="lt-nome">(.*?)<\/span>/g)].map((m) => [m[1], m[2]]), [
    ['varredura-de-codigo-do-github', 'Varredura de código do GitHub'],
    ['alertas-de-biblioteca', 'Alertas de biblioteca'],
  ]);
  // Em "Falta ligar", cada linha diz o que falta em uma frase, sem prefixo, e traz a frase para pedir a ligação.
  assert.ok(falta.includes('<span class="ft-oque">a varredura de código não está ligada no repositório do sistema</span><div class="pedido leve"><b>Feito isso, peça</b> <span class="frase">“Ronda, conecte a varredura de código do GitHub.”</span></div>'));
  assert.ok(falta.includes('<span class="ft-oque">os alertas de biblioteca não estão ligados no repositório do sistema</span><div class="pedido leve"><b>Feito isso, peça</b> <span class="frase">“Ronda, ligue os alertas do GitHub.”</span></div>'));
  // O cabeçalho, na ordem de peso: a logo, o nome, a frase (quantas ligadas e quantas faltam) e um selo só. A situação
  // quem diz é o selo: a frase não a repete.
  assert.match(
    cabecalho(github),
    /^<details class="svc" id="servico-github" data-id="servico:github">\s*<summary><span class="logo" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false" fill="currentColor"><path d="[^"]+"\/><\/svg><\/span><span class="svc-meio"><span class="svc-nome">GitHub<\/span><span class="svc-frase">1 ligada · <b>faltam 2<\/b><\/span><\/span><span class="status st-vulneravel">Vulnerabilidade crítica<\/span>$/,
  );
  // Os serviços ligados e normais: só o bloco "Leituras ligadas", sem o das vulnerabilidades e sem frase de correção.
  for (const id of ['este-computador', 'site-publicado']) {
    assert.ok(cartao(html, id).includes(`data-id="ligado:${id}"`) && !cartao(html, id).includes('data-id="falta-ligar:'), id);
    assert.equal(blocoDoServico(html, id).trim(), '', id);
  }
  assert.deepEqual(cartoes(html).slice(1, 3).map((x) => [x.frase, x.selos]), [['1 ligada', ['Dentro do normal']], ['1 ligada', ['Dentro do normal']]]);

  // O serviço sem nada ligado fica no fim, em "Dá para conectar", mais leve, no mesmo formato de cartão.
  const fim = c.slice(c.indexOf('data-id="sugestoes"'));
  assert.ok(fim.includes(`<h3>${TITULO_DO_QUE_DA_PARA_CONECTAR}</h3>`) && fim.includes('<details class="svc leve" id="servico-provedor-do-sistema"'));
  assert.equal(vezes(fim, '<details class="svc'), 1);
  assert.equal(vezes(c.slice(0, c.indexOf('data-id="sugestoes"')), '<details class="svc leve"'), 0);
  const provedor = cartao(html, 'provedor-do-sistema');
  // Sem nada ligado, o selo "Falta ligar" já diz tudo: o cartão fechado não tem frase, e dentro não repete o título.
  assert.deepEqual(cartoes(html)[3], { id: 'provedor-do-sistema', frase: '', selos: ['Falta ligar'], leve: true, aberto: false });
  assert.ok(provedor.includes('data-id="falta-ligar:provedor-do-sistema"') && !provedor.includes('data-id="ligado:') && !provedor.includes('<h3>'));
  assert.ok(provedor.includes('<span class="ft-oque">esta sessão não tem um conector do provedor do banco ligado</span>'));
  // A que não se aplica não aparece em lugar nenhum da aba.
  assert.doesNotMatch(c, /Histórico do git|o histórico deste repositório começou ontem/);
});

test('todos os cartões e todas as linhas vêm fechados, com um selo só no cabeçalho e sem fila de etiquetas', () => {
  const p = casoDeUmServicoComTresLeituras();
  // Mais um serviço, com um sinal fora do normal e uma leitura que não deu certo: os estados que antes vinham abertos.
  p.conecta('Proteção na borda', receita());
  p.le('protecao-na-borda', lido(900));
  p.conecta('Fila de mensagens', receita());
  registrarFalha(p.conexoes, p.travas, 'fila-de-mensagens', 'o conector do provedor não respondeu nesta sessão', dia(9));
  const html = paginaDaSituacao(p.situacao());
  const c = aba(html);
  // Nenhum cartão de serviço e nenhuma linha de leitura traz "open": abrir é só no clique (ou no teclado).
  assert.equal(vezes(c, '<details class="svc'), 6);
  assert.doesNotMatch(c, /<details class="(svc|lt|item|tecnico)[^>]*\sopen|<div class="lt"[^>]*\sopen/);
  assert.ok(cartoes(html).every((x) => !x.aberto));
  // Um selo por cabeçalho, nem mais nem menos; e a linha da leitura não tem selo nenhum, só texto.
  for (const x of cartoes(html)) assert.equal(x.selos.length, 1, x.id);
  assert.deepEqual(cartoes(html).map((x) => x.selos[0]), ['Vulnerabilidade crítica', 'Fora do normal', 'Dentro do normal', 'Dentro do normal', 'Não deu para ler', 'Falta ligar']);
  for (const id of ['alertas-de-segredo', 'auditoria-de-pacotes', 'visao-de-fora', 'protecao-na-borda', 'fila-de-mensagens']) assert.doesNotMatch(cabecalho(leitura(html, id)), /class="status|class="chip/, id);
  // É <details> e <summary>, sem script e sem manipulador de evento: dá para andar com o teclado, e o foco aparece.
  assert.doesNotMatch(html, /<script|\son[a-z]+\s*=|tabindex="-1"[^>]*class="svc/i);
  assert.ok(html.includes('details.svc > summary:focus-visible, details.lt > summary:focus-visible { outline:2px solid var(--destaque);'));
  // Na impressão nada da aba é escondido: o que a regra de impressão tira é só a barra das abas e os botões.
  const impressao = /@media print \{(.*?)\n  \}/s.exec(html)?.[1] ?? '';
  assert.ok(impressao.length > 0);
  assert.doesNotMatch(impressao, /\.svc|\.lt\b|\.conexoes/);
});

test('a ordem dos cartões: com vulnerabilidade aberta, com sinal fora do normal, ligado e normal; e, no fim, os que não têm nada ligado', () => {
  const p = projeto();
  // Conectados na ordem contrária à da tela, para a ordem não ser a da gravação.
  p.sugere([
    { nome: 'Envio de mensagens', pronta: false, falta: 'esta sessão não tem um conector do serviço de mensagens' },
    { nome: 'Cobrança', pronta: true, como: 'o conector do meio de pagamento desta sessão respondeu a uma leitura de teste' },
  ]);
  p.conecta('Hospedagem', receita());
  p.le('hospedagem', lido());
  p.conecta('Fila de tarefas', receita());
  p.conecta('Proteção na borda', receita());
  p.le('protecao-na-borda', lido(900));
  p.conecta('Banco de dados', receita());
  const achado = p.achado('tabela encomendas', 'encomendas', 'Um cliente lê a encomenda de outro cliente');
  p.le('banco-de-dados', { ...lido(), achados: [{ achado, origem: 'a proteção por linha da tabela de encomendas está desligada no provedor' }] });
  const s = p.situacao();
  assert.deepEqual(s.conexoes.servicos.map((x) => [x.id, x.selo]), [
    ['banco-de-dados', 'vulnerabilidades'],
    ['protecao-na-borda', 'fora'],
    ['fila-de-tarefas', 'nao-lida'],
    ['hospedagem', 'normal'],
    ['cobranca', 'falta'],
    ['envio-de-mensagens', 'falta'],
  ]);
  const html = paginaDaSituacao(s);
  assert.deepEqual(cartoes(html).map((x) => [x.id, x.frase, x.leve]), [
    ['banco-de-dados', '1 ligada', false],
    ['protecao-na-borda', '1 ligada', false],
    ['fila-de-tarefas', '1 ligada', false],
    ['hospedagem', '1 ligada', false],
    ['cobranca', 'dá para conectar agora', true],
    ['envio-de-mensagens', '', true],
  ]);
  // A situação está no selo, uma vez só por cartão.
  assert.deepEqual(cartoes(html).map((x) => x.selos), [['Vulnerabilidade alta'], ['Fora do normal'], ['Ainda não lida'], ['Dentro do normal'], ['Falta ligar'], ['Falta ligar']]);
  // Os leves ficam todos depois do título "Dá para conectar"; os ligados, todos antes.
  const c = aba(html);
  const titulo = c.indexOf(`<h3>${TITULO_DO_QUE_DA_PARA_CONECTAR}</h3>`);
  assert.ok(c.indexOf('id="servico-hospedagem"') < titulo && titulo < c.indexOf('id="servico-cobranca"'));
  // Só a vulnerabilidade, o fora do normal e o normal têm cor: os outros selos são neutros.
  assert.deepEqual([...c.matchAll(/<span class="status (st-[a-z]+)">/g)].map((m) => m[1]), ['st-vulneravel', 'st-aviso', 'st-nunca', 'st-limpa', 'st-falta', 'st-falta']);
});

test('cada número aparece uma vez: o que está na linha da leitura não volta no detalhe com outra roupa', () => {
  const p = casoDeUmServicoComTresLeituras();
  p.conecta('Banco de dados', receita());
  p.le('banco-de-dados', lido(7, 40));
  const html = paginaDaSituacao(p.situacao());
  // Receita conhecida: os números da linha (contados e julgados) não se repetem no detalhe, nem em frases.
  const segredo = leitura(html, 'alertas-de-segredo');
  // O que só conta o que virou vulnerabilidade não entra na linha: o cartão dela, no topo do serviço, já diz.
  assert.deepEqual([...cabecalho(segredo).matchAll(/<span class="lt-num"><b>(\d+)<\/b> <span>(.*?)<\/span><\/span>/g)].map((m) => `${m[1]} ${m[2]}`), ['1 chave ou senha encontrada']);
  assert.doesNotMatch(segredo, /viraram? vulnerabilidade|ainda valem?, segundo a fonte|class="fatos"/);
  assert.doesNotMatch(detalhe(segredo), /chaves? ou senhas? encontradas?|class="lt-num/);
  const fora = leitura(html, 'visao-de-fora');
  assert.deepEqual([...cabecalho(fora).matchAll(/<span class="lt-num"><b>(\d+)<\/b> <span>(.*?)<\/span><\/span>/g)].map((m) => `${m[1]} ${m[2]}`), ['0 coisas expostas', '12 requisições ao seu sistema']);
  assert.doesNotMatch(detalhe(fora), /coisas? expostas?|requisiç(ão|ões) ao seu sistema|class="lt-num/);
  // A vulnerabilidade aparece uma vez no serviço: no selo (a gravidade) e no cartão dela. A frase do cabeçalho e a
  // linha da leitura não a contam de novo.
  const github = cartao(html, 'github');
  assert.ok(cabecalho(github).includes('>Vulnerabilidade crítica<') && !/vulnerabilidades? abertas?/.test(cabecalho(github)));
  assert.doesNotMatch(segredo, /e-vuln|vulnerabilidades? abertas?/);
  assert.equal(vezes(github, '<h3>Vulnerabilidades (1)</h3>'), 1);
  assert.equal(vezes(github, `id="achado-${p.chave}"`), 1);
  // Conexão aberta: os números da linha são os sinais da tabela. A linha os marca, e o CSS os tira quando ela abre,
  // porque a tabela os mostra com a faixa normal. Cada sinal está uma vez na tabela.
  const banco = leitura(html, 'banco-de-dados');
  assert.ok(cabecalho(banco).includes('<span class="lt-nums na-tabela"><span class="lt-num"><b>7 por dia</b> <span>Tentativas de entrada recusadas</span></span><span class="lt-num"><b>40%</b> <span>Espaço usado</span></span></span>'));
  assert.ok(html.includes('details.lt[open] > summary .lt-nums.na-tabela { display:none; }'));
  assert.equal(vezes(detalhe(banco), '<b class="s-valor">7 por dia</b>'), 1);
  assert.equal(vezes(detalhe(banco), '<b class="s-valor">40%</b>'), 1);
  // A linha de uma receita conhecida não leva a marca: os números dela continuam à vista com a linha aberta.
  assert.ok(cabecalho(segredo).includes('<span class="lt-nums">') && !cabecalho(segredo).includes('na-tabela'));
});

test('a frase do cartão diz quantas leituras estão ligadas e quantas faltam, e só acrescenta o que o selo não diz; o selo da vulnerabilidade diz a mais grave', () => {
  const leituraLigada = (mais: Record<string, unknown> = {}) => ({ id: 'x', antiga: false, ...mais });
  const servico = (ligadas: number, falta: number, mais: Partial<ServicoNoPainel> = {}, prontas = 0): ServicoNoPainel =>
    ({
      id: 'servico',
      nome: 'Serviço',
      ligadas: Array.from({ length: ligadas }, () => leituraLigada()),
      falta: Array.from({ length: falta }, (_, i) => ({ pronta: i < prontas })),
      selo: 'normal',
      abertas: 0,
      grave: false,
      criticas: 0,
      altas: 0,
      foraDoNormal: 0,
      ...mais,
    }) as unknown as ServicoNoPainel;
  // O estado quem diz é o selo, ao lado: a frase não o repete.
  assert.equal(fraseDoServico(servico(1, 0)), '1 ligada');
  assert.equal(fraseDoServico(servico(2, 0)), '2 ligadas');
  // O que falta ligar vem por extenso, no singular e no plural.
  assert.equal(fraseDoServico(servico(2, 1)), '2 ligadas · falta 1');
  assert.equal(fraseDoServico(servico(1, 2)), '1 ligada · faltam 2');
  // Uma vulnerabilidade só: o selo já a diz, com a gravidade. De várias, a frase conta quantas são e as mais graves; e
  // o sinal fora do normal, que o selo da vulnerabilidade encobre, a frase diz.
  assert.equal(fraseDoServico(servico(1, 2, { selo: 'vulnerabilidades', abertas: 1, criticas: 1 })), '1 ligada · faltam 2');
  assert.equal(fraseDoServico(servico(1, 0, { selo: 'vulnerabilidades', abertas: 1, altas: 1 })), '1 ligada');
  assert.equal(fraseDoServico(servico(1, 0, { selo: 'vulnerabilidades', abertas: 1, altas: 1, foraDoNormal: 1 })), '1 ligada · 1 sinal fora do normal');
  assert.equal(fraseDoServico(servico(2, 1, { selo: 'vulnerabilidades', abertas: 2, criticas: 1, altas: 1, foraDoNormal: 1 })), '2 ligadas · falta 1 · 2 vulnerabilidades abertas (1 crítica) · 1 sinal fora do normal');
  // Na frase, só o que a pessoa pode fazer ganha o peso do texto comum: o que falta ligar e o que dá para conectar agora.
  assert.equal(fraseComDestaque('1 ligada · faltam 2'), '1 ligada · <b>faltam 2</b>');
  assert.equal(fraseComDestaque('2 ligadas · falta 1 · 2 vulnerabilidades abertas (1 crítica)'), '2 ligadas · <b>falta 1</b> · 2 vulnerabilidades abertas (1 crítica)');
  assert.equal(fraseComDestaque('dá para conectar agora'), '<b>dá para conectar agora</b>');
  assert.equal(fraseComDestaque('1 ligada'), '1 ligada');
  assert.equal(seloDaVulnerabilidade({ abertas: 1, criticas: 1, altas: 0 }), 'Vulnerabilidade crítica');
  assert.equal(seloDaVulnerabilidade({ abertas: 3, criticas: 1, altas: 2 }), 'Vulnerabilidade crítica');
  assert.equal(seloDaVulnerabilidade({ abertas: 2, criticas: 0, altas: 1 }), 'Vulnerabilidade alta');
  assert.equal(seloDaVulnerabilidade({ abertas: 1, criticas: 0, altas: 0 }), 'Vulnerabilidade aberta');
  assert.equal(seloDaVulnerabilidade({ abertas: 2, criticas: 0, altas: 0 }), 'Vulnerabilidades abertas');
  assert.equal(fraseDoServico(servico(2, 0, { selo: 'vulnerabilidades', abertas: 3, altas: 2 })), '2 ligadas · 3 vulnerabilidades abertas (2 altas)');
  // Fora do normal: o selo diz; a frase só conta os sinais quando é mais de um.
  assert.equal(fraseDoServico(servico(3, 0, { selo: 'fora', foraDoNormal: 2 })), '3 ligadas · 2 sinais fora do normal');
  assert.equal(fraseDoServico(servico(1, 0, { selo: 'fora', foraDoNormal: 1 })), '1 ligada');
  // Os estados que o selo diz inteiros ("Não deu para ler", "Ainda não lida", "Sem base de comparação"): sem frase a mais.
  for (const selo of ['nao-leu', 'nao-lida', 'sem-base'] as const) assert.equal(fraseDoServico(servico(1, 0, { selo })), '1 ligada', selo);
  // A leitura antiga: o selo diz que é antiga, e a frase diz de quando.
  assert.equal(fraseDoServico({ ...servico(1, 0, { selo: 'antiga' }), ligadas: [leituraLigada({ antiga: true, dias: 9 })] } as unknown as ServicoNoPainel), '1 ligada · leitura de 9 dias atrás');
  // Sem nada ligado, o selo "Falta ligar" basta; a frase só aparece para dizer que dá para conectar agora.
  assert.equal(fraseDoServico(servico(0, 2, { selo: 'falta' })), '');
  assert.equal(fraseDoServico(servico(0, 2, { selo: 'falta' }, 1)), 'dá para conectar agora');
  // Nenhuma frase repete o que o selo dela diz.
  for (const selo of ['normal', 'fora', 'nao-leu', 'nao-lida', 'sem-base', 'antiga', 'falta'] as const) assert.doesNotMatch(fraseDoServico(servico(selo === 'falta' ? 0 : 1, 1, { selo, foraDoNormal: selo === 'fora' ? 1 : 0 })), /dentro do normal|não deu certo|primeira leitura|base de comparação|nada ligado|passo antes/, selo);
  // O selo é um estado, sem número; o da vulnerabilidade diz a mais grave.
  assert.deepEqual(Object.values(ROTULO_DO_SERVICO).filter((r) => /\d/.test(r)), []);
  const p = projeto();
  p.conecta('Banco de dados', receita());
  const a1 = p.achado('tabela encomendas', 'encomendas', 'Um cliente lê a encomenda de outro cliente');
  p.le('banco-de-dados', { ...lido(), achados: [{ achado: a1, origem: 'a proteção por linha da tabela de encomendas está desligada' }] });
  assert.deepEqual(cartoes(paginaDaSituacao(p.situacao()))[0], { id: 'banco-de-dados', frase: '1 ligada', selos: ['Vulnerabilidade alta'], leve: false, aberto: false });
  const a2 = p.achado('rota pagar', 'pagamentos', 'Qualquer visitante marca um pagamento como feito', 'critico');
  p.le('banco-de-dados', { ...lido(), achados: [{ achado: a1, origem: 'a proteção por linha da tabela de encomendas está desligada' }, { achado: a2, origem: 'a função de pagamento aceita chamada sem conta' }] }, dia(10));
  const html = paginaDaSituacao(p.situacao());
  assert.deepEqual(cartoes(html)[0], { id: 'banco-de-dados', frase: '1 ligada · 2 vulnerabilidades abertas (1 crítica)', selos: ['Vulnerabilidade crítica'], leve: false, aberto: false });
  // As duas estão no bloco do topo do serviço, a mais grave primeiro, com uma frase só para pedir a correção das duas.
  const bloco = blocoDoServico(html, 'banco-de-dados');
  assert.deepEqual([...bloco.matchAll(/<details class="item" id="achado-(F-\d+)"/g)].map((m) => m[1]), [a2, a1]);
  assert.equal(vezes(bloco, '<div class="pedido"><b>Peça ao Claude Code</b> <span class="frase">“Ronda, corrija as vulnerabilidades que vieram da conexão Banco de dados.”</span></div>'), 1);
  assert.doesNotMatch(leitura(html, 'banco-de-dados'), /e-vuln|vulnerabilidades? abertas?|que vieram daqui|Para corrigir/);
});

test('o serviço de uma conexão aberta vem da receita aprovada; as leituras do mesmo serviço ficam num cartão só; e a conexão gravada sem serviço fica num cartão com o nome dela', () => {
  const p = projeto();
  // Duas conexões do mesmo serviço, dito com letra diferente: um cartão só, com as duas leituras, cada uma com o nome dela.
  p.conecta('Banco de dados', receita('Supabase'));
  assert.equal(p.cli('conexao', 'conecta', 'Login e cadastro', '--arquivo', p.arquivo('receita.json', receita('supabase')), '--por', APROVOU), 0, p.erros.join('\n'));
  assert.match(p.saida.join('\n'), /No painel, ela fica no cartão do serviço "supabase", na aba Conexões\./);
  // Sem "servico": a conexão é o próprio serviço, e a saída diz como juntar.
  p.saida.length = 0;
  assert.equal(p.cli('conexao', 'conecta', 'Hospedagem', '--arquivo', p.arquivo('receita.json', receita()), '--por', APROVOU), 0, p.erros.join('\n'));
  assert.match(p.saida.join('\n'), /No painel, ela fica no cartão do serviço "Hospedagem", na aba Conexões \(para juntar esta leitura às outras de um mesmo serviço, a receita diz "servico"/);
  const gravado = lerConexoes(p.conexoes);
  assert.deepEqual([gravado['banco-de-dados']!.receita!.servico, gravado['login-e-cadastro']!.receita!.servico, gravado['hospedagem']!.receita!.servico], ['Supabase', 'supabase', undefined]);
  p.le('banco-de-dados', lido());
  p.le('login-e-cadastro', lido());
  p.le('hospedagem', lido());
  // E o que ainda falta ligar desse serviço entra no mesmo cartão.
  p.sugere([{ nome: 'Arquivos enviados', servico: 'Supabase', pronta: false, falta: 'esta sessão ainda não leu a área de arquivos do provedor' }]);
  assert.deepEqual(lerSugestoes(p.conexoes).map((x) => [x.nome, x.servico]), [['Arquivos enviados', 'Supabase']]);
  let s = p.situacao();
  assert.deepEqual(s.conexoes.servicos.map((x) => [x.id, x.nome, x.ligadas.map((c) => c.leitura), x.falta.map((f) => f.leitura)]), [
    ['supabase', 'Supabase', ['Banco de dados', 'Login e cadastro'], ['Arquivos enviados']],
    ['hospedagem', 'Hospedagem', ['Sinais'], []],
  ]);
  let html = paginaDaSituacao(s);
  assert.deepEqual(cartoes(html).map((x) => [x.id, x.frase]), [['supabase', '2 ligadas · falta 1'], ['hospedagem', '1 ligada']]);
  const supabase = cartao(html, 'supabase');
  assert.deepEqual([...supabase.matchAll(/<span class="lt-nome">(.*?)<\/span>/g)].map((m) => m[1]), ['Banco de dados', 'Login e cadastro', 'Arquivos enviados']);
  assert.equal(idDoServico('Supabase'), idDoServico('  supabase '));

  // O nome do serviço é texto curto, sem segredo e sem gente: o que não serve recusa a receita inteira, e nada muda.
  const antes = readFileSync(p.conexoes, 'utf8');
  const com = (servico: unknown) => ({ ...receita(), servico });
  assert.throws(() => p.conecta('Fila', com(7)), /"servico" é o nome do serviço de que a conexão é/);
  assert.throws(() => p.conecta('Fila', com(`ghp_${'Ab1'.repeat(12)}`)), /"servico" traz o que parece uma chave/);
  assert.throws(() => p.conecta('Fila', com('Conta ana@padaria.example')), /"servico" traz um e-mail, um endereço de rede/);
  assert.throws(() => p.conecta('Fila', com('O provedor de banco de dados gerenciado do ambiente de produção')), /"servico" é longo demais ou não pode ser usado/);
  assert.throws(() => p.conecta('Fila', com('constructor')), /"servico" é longo demais ou não pode ser usado/);
  assert.throws(() => p.sugere([{ nome: 'Fila', servico: 'Conta ana@padaria.example', pronta: false, falta: 'um jeito de ler' }]), /"servico" traz um e-mail, um endereço de rede/);
  assert.throws(() => p.conecta('Fila', { ...receita(), servidor: 'x' }), /"le", "sinais" e, quando o nome da conexão não é o do serviço, "servico"/);
  assert.equal(readFileSync(p.conexoes, 'utf8'), antes);
  assert.doesNotMatch(antes, /ghp_|padaria\.example/);

  // A conexão gravada antes de existir serviço (a receita sem o campo): o cartão leva o nome dela, e a leitura é "Sinais".
  const arquivo = JSON.parse(antes) as { conexoes: Record<string, { receita?: { servico?: string } }> };
  for (const r of Object.values(arquivo.conexoes)) delete r.receita?.servico;
  writeFileSync(p.conexoes, JSON.stringify(arquivo));
  p.sugere([]);
  s = p.situacao();
  assert.deepEqual(s.conexoes.servicos.map((x) => [x.id, x.nome, x.ligadas.map((c) => c.leitura)]), [
    ['banco-de-dados', 'Banco de dados', ['Sinais']],
    ['hospedagem', 'Hospedagem', ['Sinais']],
    ['login-e-cadastro', 'Login e cadastro', ['Sinais']],
  ]);
  html = paginaDaSituacao(s);
  assert.deepEqual(cartoes(html).map((x) => [x.id, x.frase, x.selos]), [
    ['banco-de-dados', '1 ligada', ['Dentro do normal']],
    ['hospedagem', '1 ligada', ['Dentro do normal']],
    ['login-e-cadastro', '1 ligada', ['Dentro do normal']],
  ]);
  assert.ok(cabecalho(cartao(html, 'banco-de-dados')).includes('<span class="svc-nome">Banco de dados</span>'));
});

test('o histórico do git é do serviço onde o repositório está hospedado: o endereço do remoto diz qual, e só o nome do serviço sai dele', () => {
  // O endereço do remoto, nas formas que o git aceita. A senha que ele pode trazer não importa: só o servidor é lido.
  assert.equal(servicoDoRemoto('https://github.com/padaria/loja.git'), 'GitHub');
  assert.equal(servicoDoRemoto('https://caixa:senha-de-teste@github.com/padaria/loja.git'), 'GitHub');
  assert.equal(servicoDoRemoto('git@github.com:padaria/loja.git'), 'GitHub');
  assert.equal(servicoDoRemoto('ssh://git@github.com:22/padaria/loja.git'), 'GitHub');
  assert.equal(servicoDoRemoto('https://codigo.github.padaria.example/padaria/loja'), 'GitHub');
  assert.equal(servicoDoRemoto('git@gitlab.com:padaria/loja.git'), 'GitLab');
  assert.equal(servicoDoRemoto('https://gitlab.padaria.example/padaria/loja.git'), 'GitLab');
  assert.equal(servicoDoRemoto('https://bitbucket.org/padaria/loja.git'), 'Bitbucket');
  assert.equal(servicoDoRemoto('https://dev.azure.com/padaria/loja/_git/loja'), 'Azure DevOps');
  assert.equal(servicoDoRemoto('https://codeberg.org/padaria/loja.git'), 'Codeberg');
  // Servidor desconhecido, nome parecido, caminho local ou nada: sem resposta (o cartão é "Repositório").
  for (const e of ['https://git.padaria.example/loja.git', 'https://meugithub.example/loja.git', 'https://example.com/github/loja.git', '/srv/git/loja.git', 'C:\\repos\\loja.git', 'C:/repos/loja.git', '../loja.git', 'file:///srv/git/loja.git', '', undefined]) assert.equal(servicoDoRemoto(e), undefined, String(e));
  assert.deepEqual([...new Set(HOSPEDEIROS_DE_REPOSITORIO.map((h) => h.servico))], ['GitHub', 'GitLab', 'Bitbucket', 'Azure DevOps', 'Codeberg']);
  // Só a leitura marcada como "do remoto" muda de cartão; as outras ficam no serviço da definição.
  const historico = RECEITAS_CONHECIDAS.find((c) => c.id === 'historico-do-git')!;
  const auditoria = RECEITAS_CONHECIDAS.find((c) => c.id === 'auditoria-de-pacotes')!;
  assert.deepEqual(RECEITAS_CONHECIDAS.filter((c) => c.servicoVem).map((c) => [c.id, c.servicoVem]), [['historico-do-git', 'remoto'], ['provedor', 'dito']]);
  assert.deepEqual([servicoNoPainel(historico, 'GitHub'), servicoNoPainel(historico, undefined), servicoNoPainel(auditoria, 'GitHub')], ['GitHub', 'Repositório', 'Este computador']);

  // O caso que pediu a mudança: o histórico do git lido, com uma chave achada, e os dois alertas do GitHub por ligar.
  const p = projeto();
  p.marca(['alertas-de-biblioteca', 'alertas-de-segredo'], 'desligada', 'os alertas não estão ligados no repositório do sistema');
  p.marca(['auditoria-de-pacotes', 'historico-do-git'], 'ligada');
  p.le('auditoria-de-pacotes', { fonte: 'o comando de auditoria do gerenciador de pacotes', alertas: [] });
  const chave = p.achado('rota pagar', 'pagamentos', 'A chave do meio de pagamento está no histórico do repositório', 'critico');
  p.le('historico-do-git', { fonte: 'o histórico do git deste computador', segredos: [{ tipo: 'chave secreta do meio de pagamento', arquivo: 'config/exemplo.env', commit: 'abc1234', valido: 'sim', acesso: 'cobrar em nome da padaria', achado: chave }] });
  const conexoes = (hospedagem?: string) => {
    const s = p.situacao();
    return { ...s, conexoes: conexoesNoPainel(lerConexoes(p.conexoes), agora, undefined, new Map(s.conexoes.conectadas.flatMap((c) => c.vulnerabilidades.flatMap((v) => (v.cartao ? [[v.id, { titulo: v.cartao.titulo, cartao: v.cartao }] as const] : [])))), {}, [], hospedagem) };
  };
  // Remoto do GitHub: o GitHub no topo, com o histórico em "Ligado" e os dois alertas em "Falta ligar". A auditoria
  // continua em "Este computador".
  let html = paginaDaSituacao(conexoes('GitHub'));
  assert.deepEqual(cartoes(html), [
    { id: 'github', frase: '1 ligada · faltam 2', selos: ['Vulnerabilidade crítica'], leve: false, aberto: false },
    { id: 'este-computador', frase: '1 ligada', selos: ['Dentro do normal'], leve: false, aberto: false },
  ]);
  const github = cartao(html, 'github');
  assert.match(github, /<div class="svc-bloco" data-id="ligado:github"><h3>Leituras ligadas<\/h3><(details|div) class="lt" id="conexao-historico-do-git"/);
  assert.ok(github.includes('<span class="lt-nome">Histórico do git</span>') && github.includes(`id="achado-${chave}"`));
  assert.deepEqual([...github.matchAll(/<li class="ft" data-id="falta:([a-z-]+)">/g)].map((m) => m[1]), ['alertas-de-biblioteca', 'alertas-de-segredo']);
  assert.ok(cartao(html, 'este-computador').includes('id="conexao-auditoria-de-pacotes"') && !cartao(html, 'este-computador').includes('historico-do-git'));
  assert.equal(vezes(aba(html), 'id="servico-github"'), 1);
  // Outro hospedeiro: o cartão dele, com a logo dele; os alertas do GitHub ficam no cartão do GitHub, sem nada ligado.
  html = paginaDaSituacao(conexoes('GitLab'));
  assert.deepEqual(cartoes(html).map((x) => [x.id, x.frase, x.leve]), [
    ['gitlab', '1 ligada', false],
    ['este-computador', '1 ligada', false],
    ['github', '', true],
  ]);
  assert.ok(cabecalho(cartao(html, 'gitlab')).includes(`<path d="${LOGOS_DE_MARCA.find((l) => l.nome === 'GitLab')!.d}"/>`));
  // Sem remoto reconhecido: um cartão "Repositório", com a inicial (não há logo para ele).
  html = paginaDaSituacao(conexoes(undefined));
  assert.deepEqual(cartoes(html).map((x) => [x.id, x.frase, x.leve]), [
    ['repositorio', '1 ligada', false],
    ['este-computador', '1 ligada', false],
    ['github', '', true],
  ]);
  assert.ok(cabecalho(cartao(html, 'repositorio')).includes('<span class="logo inicial" aria-hidden="true">R</span>') && cabecalho(cartao(html, 'repositorio')).includes('<span class="svc-nome">Repositório</span>'));
  // O histórico desligado (por ligar) também vai para o cartão do hospedeiro.
  p.marca(['historico-do-git'], 'desligada', 'a pasta ainda não é um repositório git');
  assert.deepEqual([...cartao(paginaDaSituacao(conexoes('GitHub')), 'github').matchAll(/<li class="ft" data-id="falta:([a-z-]+)">/g)].map((m) => m[1]), ['alertas-de-biblioteca', 'alertas-de-segredo', 'historico-do-git']);
  // O comando diz onde a leitura fica, sem prometer um nome de serviço que ele não sabe.
  assert.equal(p.cli('conexao', 'desligada', 'historico-do-git', '--motivo', 'a pasta ainda não é um repositório git'), 0);
  assert.match(p.saida.join('\n'), /Histórico do git: desligada\. No painel, ela fica em "Falta ligar", no cartão do serviço onde o repositório está hospedado, na aba Conexões/);
});

test('o provedor do projeto: com o nome dito pela sessão, o cartão leva o nome e a logo dele; sem o nome, "Provedor do sistema"', () => {
  const p = projeto();
  const MOTIVO = 'esta sessão não tem um conector do provedor ligado';
  // Sem o nome: o cartão genérico, com o desenho da nuvem.
  p.marca(['provedor'], 'desligada', MOTIVO);
  let html = paginaDaSituacao(p.situacao());
  assert.deepEqual(cartoes(html).map((x) => [x.id, x.frase]), [['provedor-do-sistema', '']]);
  assert.ok(cabecalho(cartao(html, 'provedor-do-sistema')).includes(`<path d="${SERVICOS_DO_RONDA.find((l) => l.nome === 'Provedor do sistema')!.d}"/>`));
  // Com o nome (a sessão sabe qual é o provedor pelo próprio projeto): o cartão é o do provedor, com a logo dele.
  assert.equal(p.cli('conexao', 'desligada', 'provedor', '--motivo', MOTIVO, '--servico', 'Supabase'), 0);
  assert.match(p.saida.join('\n'), /O que está ligado no provedor: desligada\. No painel, ela fica em "Falta ligar", no cartão do serviço "Supabase", na aba Conexões/);
  assert.equal(lerConexoes(p.conexoes).provedor!.servico, 'Supabase');
  html = paginaDaSituacao(p.situacao());
  assert.deepEqual(cartoes(html).map((x) => [x.id, x.frase]), [['supabase', '']]);
  const fechado = cabecalho(cartao(html, 'supabase'));
  assert.ok(fechado.includes('<span class="svc-nome">Supabase</span>') && fechado.includes(`<path d="${LOGOS_DE_MARCA.find((l) => l.nome === 'Supabase')!.d}"/>`));
  assert.ok(cartao(html, 'supabase').includes('data-id="falta:provedor"') && !aba(html).includes('Provedor do sistema'));
  // O nome fica: registrar de novo sem dizer não o apaga, e a leitura gravada também não.
  p.marca(['provedor'], 'ligada');
  assert.equal(lerConexoes(p.conexoes).provedor!.servico, 'Supabase');
  p.le('provedor', { fonte: 'o conector do provedor desta sessão, só as leituras', pode_escrever: false, comparado: '3 tabelas, 2 funções e a configuração de cadastro', itens: [] });
  assert.equal(lerConexoes(p.conexoes).provedor!.servico, 'Supabase');
  // E junta com as conexões abertas do mesmo serviço: um cartão só.
  p.conecta('Banco de dados', receita('supabase'));
  p.le('banco-de-dados', lido());
  html = paginaDaSituacao(p.situacao());
  assert.deepEqual(cartoes(html).map((x) => [x.id, x.frase]), [['supabase', '2 ligadas']]);
  assert.ok(cartao(html, 'supabase').includes('id="conexao-provedor"') && cartao(html, 'supabase').includes('id="conexao-banco-de-dados"'));
  assert.ok(leitura(html, 'provedor').includes('<span class="lt-nome">O que está ligado no provedor</span>'));
  // Quem diz o serviço é só a receita cujo serviço não é fixo; e o nome passa pela mesma conferência dos outros textos.
  assert.throws(() => marcarConexoes(p.conexoes, p.travas, ['auditoria-de-pacotes'], 'ligada', undefined, dia(9), undefined, 'Supabase'), /o serviço já é conhecido/);
  assert.throws(() => marcarConexoes(p.conexoes, p.travas, ['provedor'], 'ligada', undefined, dia(9), undefined, 'conta de caixa@padaria.example'), /e-mail|endereço/);
  assert.equal(lerConexoes(p.conexoes).provedor!.servico, 'Supabase');
  // O serviço dito troca: é o último que a sessão disse.
  marcarConexoes(p.conexoes, p.travas, ['provedor'], 'ligada', undefined, dia(9), undefined, 'Firebase');
  assert.equal(definicaoDe('provedor', lerConexoes(p.conexoes))!.servico, 'Firebase');
  assert.equal(comServicoDito(RECEITAS_CONHECIDAS.find((c) => c.id === 'provedor')!, undefined).servico, 'Provedor do sistema');
});

test('a logo do serviço: a marca conhecida em SVG em linha, o desenho do Ronda para o que não é marca, e a inicial para o serviço sem logo', () => {
  // Pelo nome: a palavra inteira escolhe a logo; um pedaço de palavra, não.
  assert.equal(logoDoServico('GitHub')?.nome, 'GitHub');
  assert.equal(logoDoServico('Banco no Supabase')?.nome, 'Supabase');
  assert.equal(logoDoServico('google cloud')?.nome, 'Google Cloud');
  assert.equal(logoDoServico('Este computador')?.traco, true);
  assert.equal(logoDoServico('Site publicado')?.nome, 'Site publicado');
  assert.equal(logoDoServico('Provedor do sistema')?.nome, 'Provedor do sistema');
  for (const nome of ['Banco gerenciado', 'Hospedagem', 'Renderização de páginas', 'Supabaseado', 'Envio de e-mail', '']) assert.equal(logoDoServico(nome), undefined, nome);
  assert.deepEqual(['Banco gerenciado', 'água e luz', '  9 filas', '«»'].map(inicialDoServico), ['B', 'A', '9', '?']);
  // Cada logo é um desenho só, de um caminho: nada de endereço, de imagem embutida nem de texto dentro dela.
  const todas = [...LOGOS_DE_MARCA, ...SERVICOS_DO_RONDA];
  assert.equal(new Set(todas.flatMap((l) => l.palavras)).size, todas.flatMap((l) => l.palavras).length);
  for (const l of todas) {
    assert.match(l.d, /^[MmLlHhVvCcSsQqTtAaZz0-9 .,e-]+$/, l.nome);
    assert.ok(l.d.length > 10 && l.d.length < 6000, l.nome);
    assert.ok(l.palavras.length > 0 && l.palavras.every((p) => /^[a-z0-9]+(-[a-z0-9]+)*$/.test(p)), l.nome);
  }
  // A origem e a licença estão anotadas no arquivo e no NOTICE do plugin.
  const raiz = join(import.meta.dirname, '..');
  for (const arquivo of ['plugin/src/painel/logos.ts', 'plugin/NOTICE']) assert.match(readFileSync(join(raiz, arquivo), 'utf8'), /Simple Icons[\s\S]+CC0 1\.0/, arquivo);

  // Na página: a marca conhecida com o desenho dela, o serviço do Ronda com o traço, e o sem logo com a inicial.
  const p = casoDeUmServicoComTresLeituras();
  p.conecta('Banco gerenciado', receita());
  p.conecta('Repositório', receita('GitHub'));
  const html = paginaDaSituacao(p.situacao());
  const github = LOGOS_DE_MARCA.find((l) => l.nome === 'GitHub')!;
  assert.ok(cabecalho(cartao(html, 'github')).includes(`<span class="logo" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false" fill="currentColor"><path d="${github.d}"/></svg></span><span class="svc-meio"><span class="svc-nome">GitHub</span>`));
  assert.ok(cabecalho(cartao(html, 'este-computador')).includes('<span class="logo" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="'));
  assert.ok(cabecalho(cartao(html, 'banco-gerenciado')).includes('<span class="logo inicial" aria-hidden="true">B</span><span class="svc-meio"><span class="svc-nome">Banco gerenciado</span>'));
  // A conexão aberta de um serviço com logo fica no cartão dele, com as receitas conhecidas do mesmo serviço.
  assert.deepEqual(leituras(cartao(html, 'github')), ['alertas-de-segredo', 'repositorio']);
  // A logo é enfeite: toda ela com aria-hidden, e o nome do serviço sempre escrito ao lado. Uma logo por cartão.
  const c = aba(html);
  assert.equal(vezes(c, '<span class="logo'), vezes(c, '<details class="svc'));
  assert.equal(vezes(c, '<span class="logo'), vezes(c, 'aria-hidden="true"><svg') + vezes(c, '<span class="logo inicial" aria-hidden="true">'));
  for (const x of cartoes(html)) assert.match(cabecalho(cartao(html, x.id)), /<\/span><span class="svc-meio"><span class="svc-nome">[^<]+<\/span>/, x.id);
  assert.doesNotMatch(c, /<svg[^>]*(role=|aria-label=|xmlns)|<title>|<image\b|<use\b|<img\b/);
});

test('os três arquivos do painel, com logos: a mesma política de conteúdo, letra por letra, nenhum script e nenhum endereço de fora', () => {
  const p = casoDeUmServicoComTresLeituras();
  p.conecta('Banco de dados', receita('Supabase'));
  p.le('banco-de-dados', lido(900));
  p.sugere([{ nome: 'Varredura de código do GitHub', servico: 'GitHub', pronta: false, falta: 'a varredura de código não está ligada no repositório do sistema' }, { nome: 'Cloudflare', pronta: true, como: 'o conector do provedor desta sessão respondeu a uma leitura de teste' }]);
  const pasta = abrirPasta(p.raiz);
  gravarPainel(pasta, { semGit: true, agora });
  assert.equal(CSP_DA_FOTO, "default-src 'none'; style-src 'unsafe-inline'; script-src 'none'; img-src data:");
  const arquivos = { painel: 'situacao.html', conexoes: 'situacao-conexoes.html', fechadas: 'situacao-fechadas.html' } as const;
  for (const a of ABAS) {
    const arquivo = arquivoDaAba(pasta.dadosDir, a.id);
    assert.ok(arquivo.endsWith(arquivos[a.id]), a.id);
    const html = readFileSync(arquivo, 'utf8');
    assert.equal(vezes(html, `<meta http-equiv="Content-Security-Policy" content="${CSP_DA_FOTO}">`), 1, a.id);
    assert.equal(vezes(html, 'Content-Security-Policy'), 1, a.id);
    assert.equal(vezes(html, `<meta http-equiv="refresh" content="300; url=${arquivos[a.id]}">`), 1, a.id);
    // As logos estão na página (as três marcas e os desenhos do Ronda), e mesmo assim: zero script, nenhuma imagem,
    // nenhuma fonte, nenhum endereço de fora, nenhum estilo que busque arquivo.
    assert.ok(vezes(html, '<svg viewBox="0 0 24 24" focusable="false"') >= 5, a.id);
    assert.doesNotMatch(html, /<script|<\/script|javascript:|\son[a-z]+\s*=|<iframe|<object|<embed|<link\b|<form\b|<img\b|<image\b|<use\b|@import|@font-face|url\(|xlink:|xmlns/i, a.id);
    assert.doesNotMatch(html, /https?:\/\/(?!127\.0\.0\.1)|\/\/[a-z0-9-]+\.[a-z]{2,}/i, a.id);
    // Todo link da página é interno: uma âncora ou um dos três arquivos.
    for (const m of html.matchAll(/href="([^"]*)"/g)) assert.match(m[1]!, /^(#[A-Za-z0-9-]+|situacao(-conexoes|-fechadas)?\.html(#[A-Za-z0-9-]+)?)$/, `${a.id}: ${m[1]}`);
  }
  // O link da faixa do fora do normal, no arquivo da aba Painel, leva à linha do sinal, dentro do cartão do serviço certo.
  const painel = readFileSync(arquivoDaAba(pasta.dadosDir, 'painel'), 'utf8');
  assert.ok(painel.includes('<a href="situacao-conexoes.html#sinal-banco-de-dados-tentativas" data-id="fora:banco-de-dados:tentativas">'));
  const conexoes = readFileSync(arquivoDaAba(pasta.dadosDir, 'conexoes'), 'utf8');
  assert.equal(vezes(conexoes, 'id="sinal-banco-de-dados-tentativas"'), 1);
  assert.ok(cartao(conexoes, 'supabase').includes('id="sinal-banco-de-dados-tentativas"') && !cartao(conexoes, 'github').includes('id="sinal-banco-de-dados-tentativas"'));
  // Todo id da página é único, e todo link interno tem destino (também os dos cartões de serviço e dos sinais).
  const ids = [...conexoes.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]!);
  assert.equal(new Set(ids).size, ids.length, ids.filter((x, i) => ids.indexOf(x) !== i).join(', '));
  // Cada cartão, cada linha e cada detalhe da aba tem um data-id só dele: é por ele que o painel ao vivo reabre o que
  // estava aberto depois de atualizar. (O "Detalhes técnicos" de dentro do cartão de um achado é do componente das áreas.)
  const marcas = [...aba(conexoes).matchAll(/<details class="(?:svc|svc leve|lt|tecnico [a-z-]+)"(?: id="[^"]*")?(?: data-id="([^"]*)")?/g)].map((m) => m[1]);
  assert.ok(marcas.length >= 10 && marcas.every(Boolean), 'há um <details> sem data-id na aba Conexões');
  assert.equal(new Set(marcas).size, marcas.length);
});

// ---------------------------------------------------------------------------------------------------------
// O serviço aberto no padrão da aba Painel (Ronda 1.21.1)

/** O esqueleto de um pedaço de HTML: cada tag com a classe dela, na ordem, sem o texto, sem id e sem data-id. */
const esqueleto = (h: string): string[] => [...h.matchAll(/<([a-z0-9]+)(\s[^>]*)?>/g)].map((m) => `${m[1]}${/\sclass="([^"]*)"/.exec(m[2] ?? '')?.[1]?.replace(/^/, '.') ?? ''}`);
/** O bloco das vulnerabilidades de uma área aberta, na aba Painel: do título "Vulnerabilidades" ao fim do corpo da área. */
function blocoDaArea(html: string, nome: string): string {
  const inicio = html.indexOf(`<details class="area" data-id="area:${nome}">`);
  assert.ok(inicio >= 0, `a área ${nome} não está na página`);
  const corpo = ate(html, inicio, ['<details class="area" ', '</section>']);
  return corpo.slice(corpo.indexOf('<h3>Vulnerabilidades'), corpo.lastIndexOf('</div>'));
}
/** A linha "Veio de", que só o cartão da aba Conexões tem. */
const VEIO_DE = /<div data-id="veio-de:[^"]+"><div class="rotulo">[^<]*<\/div>(?:<div>[^<]*<\/div>)?<\/div>/g;

test('o serviço aberto segue o padrão da área do Painel: primeiro o bloco das vulnerabilidades, com os mesmos cartões, e no fim a frase para pedir a correção', () => {
  const p = casoDeUmServicoComTresLeituras();
  // Uma vulnerabilidade que a inspeção encontrou, da mesma gravidade: o cartão dela fica na área, na aba Painel.
  const daArea = p.achado('tabela encomendas', 'encomendas', 'Um cliente lê a encomenda de outro cliente', 'critico');
  const s = p.situacao();
  const html = paginaDaSituacao(s);
  const github = cartao(html, 'github');
  // A primeira coisa do cartão aberto é o bloco das vulnerabilidades: o título com a conta, a linha discreta com a
  // contagem por nível e o cartão; depois, a frase pronta; só então "Leituras ligadas" e "Falta ligar".
  assert.match(github, /<\/summary>\s*<div class="area-corpo svc-corpo">\s*<h3>Vulnerabilidades \(1\)<\/h3><p class="pequeno">1 confirmada pelo código<\/p><details class="item" id="achado-F-\d+" data-id="achado:F-\d+">/);
  const ordem = ['<h3>Vulnerabilidades (1)</h3>', `id="achado-${p.chave}"`, '<div class="pedido"><b>Peça ao Claude Code</b> <span class="frase">“Ronda, corrija as vulnerabilidades que vieram da conexão', `<h3>${TITULO_DAS_LEITURAS}</h3>`, `<h3>${TITULO_DO_QUE_FALTA}</h3>`].map((t) => github.lastIndexOf(t));
  assert.ok(ordem.every((x) => x >= 0), JSON.stringify(ordem));
  assert.deepEqual([...ordem].sort((a, b) => a - b), ordem);
  // É o mesmo componente da área: tag por tag e classe por classe, o bloco do serviço é o da área. A única diferença
  // é a linha "Veio de", dentro do detalhe do cartão.
  const doServico = blocoDoServico(html, 'github');
  const daAreaHtml = blocoDaArea(html, 'encomendas');
  assert.ok(daAreaHtml.includes(`id="achado-${daArea}"`) && !daAreaHtml.includes('veio-de'));
  assert.equal(vezes(doServico, 'data-id="veio-de:'), 1);
  assert.deepEqual(esqueleto(doServico.replace(VEIO_DE, '')), esqueleto(daAreaHtml));
  assert.ok(esqueleto(daAreaHtml).length > 20);
  assert.deepEqual(esqueleto(doServico).slice(0, 4), ['h3', 'p.pequeno', 'details.item', 'summary']);
  // O cartão, por dentro: o selo da gravidade, o título, o nível, o id e o detalhe inteiro (o pedido e os detalhes técnicos).
  assert.match(doServico, new RegExp(`<summary><span class="sev s-critico">Crítica</span><span class="titulo">A chave secreta do meio de pagamento está no repositório</span><span class="pequeno">confirmada pela leitura do código</span><span class="fid">${p.chave}</span></summary>`));
  assert.ok(doServico.includes(`“Ronda, corrija a vulnerabilidade ${p.chave} (A chave secreta do meio de pagamento está no repositório).”`) && doServico.includes('<details class="tecnico"><summary>Detalhes técnicos</summary>'));
  // De qual leitura veio e o que a fonte apontou: dentro do detalhe do próprio cartão, antes de tudo.
  assert.match(doServico, new RegExp(`<div class="corpo">\\s*<div data-id="veio-de:${p.chave}"><div class="rotulo">Veio de: Alertas de segredo</div><div>A fonte apontou: chave secreta do meio de pagamento, em config/exemplo\\.env</div></div>`));
  // A frase para pedir a correção, no mesmo formato da frase da área (a mesma caixa, o mesmo rótulo).
  const frase = (bloco: string) => bloco.slice(bloco.lastIndexOf('<div class="pedido">'));
  assert.equal(frase(doServico).trim(), '<div class="pedido"><b>Peça ao Claude Code</b> <span class="frase">“Ronda, corrija as vulnerabilidades que vieram da conexão Alertas de segredo do GitHub.”</span></div>');
  assert.equal(frase(daAreaHtml).trim(), '<div class="pedido"><b>Peça ao Claude Code</b> <span class="frase">“Ronda, corrija as vulnerabilidades da área Encomendas.”</span></div>');
  assert.equal(s.conexoes.servicos[0]!.pedidoDeConserto, 'Ronda, corrija as vulnerabilidades que vieram da conexão Alertas de segredo do GitHub.');
  // O corpo do serviço é o corpo da área (a mesma classe, o mesmo espaçamento e os mesmos títulos), e os títulos dos
  // blocos do serviço são <h3>, como "Vulnerabilidades": texto forte, sem caixa alta.
  assert.ok(html.includes('.area-corpo { padding:4px 14px 14px; border-top:1px solid var(--borda); display:flex; flex-direction:column; gap:8px; }'));
  assert.equal(vezes(github, '<div class="area-corpo svc-corpo">'), 1);
  assert.deepEqual([...github.matchAll(/<h3>(.*?)<\/h3>/g)].map((m) => m[1]), ['Vulnerabilidades (1)', TITULO_DAS_LEITURAS, TITULO_DO_QUE_FALTA]);
  const css = /<style>(.*?)<\/style>/s.exec(html)![1]!;
  assert.doesNotMatch(css, /h[34]\s*\{[^}]*text-transform/);
  // As caixas das leituras e do que falta ligar têm a borda e o fundo dos cartões de vulnerabilidade.
  assert.ok(css.includes('details.item { background:var(--fundo); }') && css.includes('.lt, li.ft { background:var(--fundo); border:1px solid var(--borda); border-radius:10px; }'));
  // A vulnerabilidade continua uma vez só na página, e na área dela fica a linha que leva à aba Conexões.
  assert.equal(vezes(html, `id="achado-${p.chave}"`), 1);
});

test('serviço sem vulnerabilidade não mostra o bloco das vulnerabilidades; e a leitura que não tem nada além da linha não abre', () => {
  const p = casoDeUmServicoComTresLeituras();
  p.conecta('Proteção na borda', receita());
  p.le('protecao-na-borda', lido(900));
  const html = paginaDaSituacao(p.situacao());
  for (const id of ['este-computador', 'site-publicado', 'protecao-na-borda', 'provedor-do-sistema']) {
    const c = cartao(html, id);
    assert.equal(blocoDoServico(html, id).trim(), '', id);
    assert.doesNotMatch(c, /<h3>Vulnerabilidades|<h3>Suspeitas|<details class="item|<div class="pedido">|veio-de/, id);
  }
  // Os sinais continuam dentro da leitura, com a faixa normal ao lado, e o que está fora do normal diz em que sentido.
  const borda = leitura(html, 'protecao-na-borda');
  assert.ok(borda.startsWith('<details class="lt" '));
  assert.ok(borda.includes('<li class="sinal fora" id="sinal-protecao-na-borda-tentativas" data-id="sinal:protecao-na-borda:tentativas"><span class="s-nome">Tentativas de entrada recusadas</span><span class="s-dados"><b class="s-valor">900 por dia</b><span class="s-faixa">normal: até 50 por dia · <span class="s-estado">'));
  assert.ok(borda.includes('<li class="sinal" id="sinal-protecao-na-borda-espaco" data-id="sinal:protecao-na-borda:espaco"><span class="s-nome">Espaço usado</span><span class="s-dados"><b class="s-valor">40%</b><span class="s-faixa">normal: até 85%</span></span></li>'));
  // A leitura dos alertas de segredo só tem a linha (o cartão da vulnerabilidade está no topo do serviço): é uma caixa
  // sem seta e sem nada para abrir, com o mesmo id e o mesmo data-id de sempre.
  const segredo = leitura(html, 'alertas-de-segredo');
  assert.match(segredo, /^<div class="lt" id="conexao-alertas-de-segredo" data-id="conexao:alertas-de-segredo"><div class="lt-linha"><span class="lt-cab"><span class="lt-nome">Alertas de segredo<\/span><span class="lt-sub"><span title="[^"]+">lido há 1 dia<\/span><\/span><\/span><span class="lt-nums"><span class="lt-num"><b>1<\/b> <span>chave ou senha encontrada<\/span><\/span><\/span><\/div><\/div>/);
  assert.doesNotMatch(segredo, /<summary|<details|lt-corpo/);
});

test('duas leituras do mesmo serviço que trouxeram a mesma vulnerabilidade: um cartão só, que diz as duas, e uma frase só para a correção', () => {
  const p = projeto();
  p.conecta('Banco de dados', receita('Supabase'));
  p.conecta('Login e cadastro', receita('Supabase'));
  p.conecta('Fila de tarefas', receita());
  const a1 = p.achado('tabela encomendas', 'encomendas', 'Um cliente lê a encomenda de outro cliente');
  const a2 = p.achado('rota pagar', 'pagamentos', 'Qualquer visitante marca um pagamento como feito', 'critico');
  p.le('banco-de-dados', { ...lido(), achados: [{ achado: a1, origem: 'a proteção por linha da tabela de encomendas está desligada' }, { achado: a2, origem: 'a função de pagamento aceita chamada sem conta' }] });
  const a3 = p.achado('rota cadastro', 'encomendas', 'O cadastro aceita senha de uma letra', 'medio');
  p.le('login-e-cadastro', { ...lido(), achados: [{ achado: a1, origem: 'o cadastro aberto deixa qualquer pessoa criar conta' }, { achado: a3, origem: 'o tamanho mínimo da senha está em 1' }] });
  // Outro serviço cita a mesma vulnerabilidade: o cartão fica no primeiro serviço, e lá ele leva um link.
  p.le('fila-de-tarefas', { ...lido(), achados: [{ achado: a2, origem: 'a fila aceita tarefa de pagamento sem conta' }] });
  const s = p.situacao();
  const html = paginaDaSituacao(s);
  const supabase = s.conexoes.servicos.find((x) => x.id === 'supabase')!;
  assert.deepEqual(supabase.vulnerabilidades.map((v) => [v.cartao.id, v.leituras, v.fonte]), [
    [a2, ['Banco de dados'], ['a função de pagamento aceita chamada sem conta']],
    [a1, ['Banco de dados', 'Login e cadastro'], ['a proteção por linha da tabela de encomendas está desligada', 'o cadastro aberto deixa qualquer pessoa criar conta']],
    [a3, ['Login e cadastro'], ['o tamanho mínimo da senha está em 1']],
  ]);
  const bloco = blocoDoServico(html, 'supabase');
  assert.ok(bloco.includes('<h3>Vulnerabilidades (3)</h3><p class="pequeno">3 confirmadas pelo código</p>'));
  assert.deepEqual([...bloco.matchAll(/<details class="item" id="achado-(F-\d+)"/g)].map((m) => m[1]), [a2, a1, a3]);
  assert.ok(bloco.includes(`<div data-id="veio-de:${a1}"><div class="rotulo">Veio de: Banco de dados e Login e cadastro</div><div>A fonte apontou: a proteção por linha da tabela de encomendas está desligada; o cadastro aberto deixa qualquer pessoa criar conta</div></div>`));
  assert.equal(vezes(bloco, '<div class="pedido"><b>Peça ao Claude Code</b> <span class="frase">“Ronda, corrija as vulnerabilidades que vieram das conexões Banco de dados e Login e cadastro.”</span></div>'), 1);
  assert.equal(pedidoDeConserto(['A', 'B', 'C']), 'Ronda, corrija as vulnerabilidades que vieram das conexões A, B e C.');
  assert.equal(pedidoDeConserto('A'), pedidoDeConserto(['A']));
  // Cada cartão uma vez só na página; as leituras do serviço não o repetem nem o contam.
  for (const id of [a1, a2, a3]) assert.equal(vezes(html, `id="achado-${id}"`), 1, id);
  for (const id of ['banco-de-dados', 'login-e-cadastro']) assert.doesNotMatch(leitura(html, id), /F-\d+|vulnerabilidade/, id);
  // No outro serviço, a leitura cita a vulnerabilidade numa linha, com o link para o cartão e o nome do serviço onde ele está.
  const fila = cartao(html, 'fila-de-tarefas');
  assert.equal(blocoDoServico(html, 'fila-de-tarefas').trim(), '');
  assert.ok(fila.includes(`<ul class="lista cx-vulns" data-id="citadas:fila-de-tarefas"><li><a href="#achado-${a2}"><span class="fid">${a2}</span> Qualquer visitante marca um pagamento como feito</a> <span class="pequeno">· o cartão dela está em “Supabase”, nesta aba</span> <span class="pequeno">· a fila aceita tarefa de pagamento sem conta</span></li></ul>`));
});

test('o que foi cortado da aba Conexões não aparece mais, e as duas frases da aba ficam numa linha só, no fim', () => {
  const p = casoDeUmServicoComTresLeituras();
  p.conecta('Proteção na borda', receita());
  p.le('protecao-na-borda', lido(900));
  p.conecta('Banco de dados', receita('Supabase'));
  p.le('banco-de-dados', lido());
  p.conecta('Fila de mensagens', receita());
  p.conecta('Hospedagem', receita());
  p.le('hospedagem', lido(), dia(1));
  registrarFalha(p.conexoes, p.travas, 'fila-de-mensagens', 'o conector do provedor não respondeu nesta sessão', dia(9));
  const html = paginaDaSituacao(p.situacao());
  const c = aba(html);
  for (const cortado of [
    'O que a fonte disse',
    'Para corrigir, peça',
    'Para corrigir as',
    'que vieram daqui',
    'que veio daqui',
    'falta um passo antes',
    'nada ligado ainda',
    'O que falta:',
    'O Ronda já conseguiu ler:',
    'Sobre esta leitura',
    'Leitura antiga é a que tem',
    'Esta conexão ainda não foi lida',
    'Lida em',
    'virou vulnerabilidade',
    'viraram vulnerabilidade',
    'ainda vale, segundo a fonte',
    'dentro do normal ·',
    '· dentro do normal',
    'tudo dentro do normal',
    'à espera da primeira leitura',
    'class="resolver"',
    'class="cx-origem"',
    'class="e-vuln"',
  ])
    assert.ok(!c.includes(cortado), cortado);
  // "Para ler todas de novo" e "Para saber o que mais dá para conectar": uma vez cada, na mesma linha discreta, no fim.
  const pe = /<p class="pequeno cx-pe" data-id="pedidos-das-conexoes">(.*?)<\/p>/s.exec(c)?.[1] ?? '';
  assert.equal(pe, 'Para ler todas de novo, peça <span class="frase">“Ronda, leia as conexões.”</span> · Para saber o que mais dá para conectar, peça <span class="frase">“Ronda, o que dá para conectar no meu sistema?”</span>');
  assert.equal(vezes(c, 'Para ler todas de novo'), 1);
  assert.equal(vezes(c, 'Para saber o que mais dá para conectar'), 1);
  assert.ok(c.trimEnd().endsWith(`${pe}</p>\n  </section>`));
  // O selo de cada cartão diz a situação uma vez: a frase ao lado nunca a repete.
  for (const x of cartoes(html)) assert.ok(!x.frase.toLowerCase().includes(x.selos[0]!.toLowerCase()), `${x.id}: "${x.frase}" repete o selo "${x.selos[0]}"`);
  assert.deepEqual(cartoes(html).map((x) => [x.id, x.frase, x.selos[0]]), [
    ['github', '1 ligada · faltam 2', 'Vulnerabilidade crítica'],
    ['protecao-na-borda', '1 ligada', 'Fora do normal'],
    ['este-computador', '1 ligada', 'Dentro do normal'],
    ['site-publicado', '1 ligada', 'Dentro do normal'],
    ['supabase', '1 ligada', 'Dentro do normal'],
    ['fila-de-mensagens', '1 ligada', 'Não deu para ler'],
    ['hospedagem', '1 ligada · leitura de 9 dias atrás', 'Leitura antiga'],
    ['provedor-do-sistema', '', 'Falta ligar'],
  ]);
});
