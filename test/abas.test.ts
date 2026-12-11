// As abas do painel (Painel, Conexões, Fechadas): só HTML e CSS, porque a foto não roda script. O que estes testes
// seguram: as três abas no HTML gerado, na ordem e logo abaixo do cabeçalho; a aba Conexões só com o que está
// conectado, um cartão por serviço, e o resto em "Falta ligar" e em "Dá para conectar"; os links entre abas (todo link
// interno tem destino); a vulnerabilidade que veio de uma conexão, com o cartão completo na aba Conexões, uma vez só
// na página, uma linha na área dela, o placar igual à soma das duas abas e o rótulo que sinaliza a grave; as abas
// vazias, que dizem isso numa frase; e a política de conteúdo da foto, intacta e sem script.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { addFinding } from '../plugin/src/achados.ts';
import { autorizar } from '../plugin/src/autorizacao.ts';
import { rodar } from '../plugin/src/cli.ts';
import { registrarOlhadas } from '../plugin/src/cobertura.ts';
import { achadosDaLeitura, lerConexoes, numerosDaLeitura, pedidoDeConserto, RECEITAS_CONHECIDAS, type Leitura } from '../plugin/src/conexoes.ts';
import { conexoesNoPainel, lerSituacao, type AchadoNoPainel } from '../plugin/src/painel/dados.ts';
import { ABA_ABERTA, ABAS, conteudoDoPainel, INTRO_DAS_CONEXOES, NENHUMA_CONEXAO, O_QUE_E_O_NIVEL, CSP_AO_VIVO, CSP_DA_FOTO, FRASES, NENHUMA_FECHADA, paginaDaSituacao } from '../plugin/src/painel/pagina.ts';
import { SCRIPT_AO_VIVO } from '../plugin/src/painel/servidor.ts';
import { abrirPasta } from '../plugin/src/projeto.ts';
import { evidenciaDeTeste } from './apoio.ts';

const agora = new Date('2026-12-10T12:00:00Z');

const partes = {
  versao: 1 as const,
  areas: [
    { nome: 'notas', titulo: 'Notas' },
    { nome: 'mensalidades', titulo: 'Mensalidades' },
  ],
  partes: [
    { id: 'rota notas', tipo: 'rota', nome: 'GET /notas/:id', area: 'notas' },
    { id: 'rota boletim', tipo: 'rota', nome: 'GET /boletim/:id', area: 'notas' },
    { id: 'rota comprovante', tipo: 'rota', nome: 'POST /mensalidades/comprovante', area: 'mensalidades' },
    { id: 'tabela mensalidades', tipo: 'tabela', nome: 'mensalidades', area: 'mensalidades', provedor: 'a proteção por linha é ligada no painel do provedor' },
  ],
};

function projeto() {
  const raiz = mkdtempSync(join(tmpdir(), 'ronda-abas-'));
  const ronda = join(raiz, '.ronda');
  const dados = join(ronda, 'dados');
  mkdirSync(dados, { recursive: true });
  mkdirSync(join(raiz, 'test'));
  writeFileSync(join(raiz, 'test', 'boletim.test.js'), '// o aluno B não lê o boletim do aluno A\n');
  writeFileSync(join(ronda, 'partes.json'), JSON.stringify(partes));
  const files = { findings: join(dados, 'achados.json'), locks: join(dados, 'travas') };
  const erros: string[] = [];
  const cli = (...a: string[]) => {
    const codigo = rodar([...a, '--projeto', raiz], () => undefined, (t) => erros.push(t)) as number;
    assert.equal(codigo, 0, `${a.join(' ')}: ${erros.join('\n')}`);
  };
  return {
    raiz,
    dados,
    files,
    cli,
    comprovada: (parte: string, area: string, titulo: string) => addFinding({ target: parte, area, attacker: 'aluno', danger: 'alto', nivel: 'comprovada', evidencias: [evidenciaDeTeste(files, { parte })], texto: { titulo } }, files).id,
    peloCodigo: (parte: string, area: string, titulo: string, perigo: 'critico' | 'alto' | 'medio' | 'baixo' = 'alto') =>
      addFinding({ target: parte, area, attacker: 'aluno', danger: perigo, nivel: 'confirmada pelo código', prova: 'o arquivo de versões travadas instala a versão com a falha, e a rota chama o trecho', texto: { titulo } }, files).id,
    fechar: (id: string, parte: string, ...mais: string[]) => cli('achado', 'muda', id, '--estado', 'fechado', '--evidencia', evidenciaDeTeste(files, { parte, veredito: 'protegido', achado: id }), '--nota', 'A comprovação refeita foi recusada.', ...mais),
    leitura: (id: string, corpo: unknown) => {
      const f = join(mkdtempSync(join(tmpdir(), 'ronda-leitura-')), `${id}.json`);
      writeFileSync(f, JSON.stringify(corpo));
      cli('conexao', 'grava', id, '--arquivo', f);
    },
    situacao: () => lerSituacao(abrirPasta(raiz), { agora, semGit: true }),
  };
}

/** O projeto com todos os estados das receitas conhecidas: lidas com e sem vulnerabilidade, as duas do GitHub desligadas, uma que não se aplica, uma sem verificar; fechadas com e sem teste. */
function completo() {
  const p = projeto();
  const nota = p.comprovada('rota notas', 'notas', 'Um aluno vê a nota de outro aluno');
  const biblioteca = p.peloCodigo('rota comprovante', 'mensalidades', 'O comprovante enviado passa por uma biblioteca com falha conhecida');
  const boletim = p.comprovada('rota boletim', 'notas', 'Um aluno vê o boletim de outro aluno');
  p.fechar(boletim, 'rota boletim', '--teste', 'test/boletim.test.js');
  registrarOlhadas([{ parte: 'tabela mensalidades', resultado: 'nao-deu-para-ver', nota: 'a proteção pode ter sido desligada no painel', conexao: 'provedor' }], partes, join(p.dados, 'cobertura.json'), { agora });
  p.cli('conexao', 'desligada', 'alertas-de-biblioteca', 'alertas-de-segredo', '--motivo', 'os alertas não estão ligados no repositório do sistema no GitHub');
  p.cli('conexao', 'nao-se-aplica', 'visao-de-fora', '--motivo', 'o sistema ainda não foi publicado');
  p.leitura('auditoria-de-pacotes', {
    fonte: 'a auditoria do gerenciador de pacotes',
    alertas: [
      { pacote: 'leitor-de-imagem', versao: '2.1.0', id: 'GHSA-xxxx-yyyy-zzzz', escopo: 'producao', alcance: 'alcanca', parte: 'rota comprovante', achado: biblioteca },
      { pacote: 'ferramenta-de-teste', versao: '9.0.1', alcance: 'sem-alcance', porque: 'só roda nos testes, não vai para produção' },
      { pacote: 'leitor-de-planilha', alcance: 'a-avaliar' },
    ],
  });
  p.leitura('historico-do-git', { fonte: 'o histórico do git deste computador', segredos: [] });
  return { ...p, nota, biblioteca, boletim };
}

/** O pedaço do HTML de uma seção (uma aba): do `<section ... id="x"` até a próxima seção de aba, ou o rodapé. */
function secao(html: string, id: string): string {
  const inicio = html.search(new RegExp(`<section class="secao[^"]*" id="${id}"`));
  assert.ok(inicio >= 0, `a seção ${id} não está na página`);
  const resto = html.slice(inicio + 1);
  const fim = resto.search(/<section class="secao[^"]*" id="|<footer/);
  return html.slice(inicio, inicio + 1 + fim);
}
/** Onde acaba um pedaço da aba Conexões: na próxima das marcas, ou no fim da aba. */
const ate = (c: string, inicio: number, marcas: readonly string[]): string => {
  const fim = marcas.map((m) => c.indexOf(m, inicio + 1)).filter((x) => x >= 0);
  return c.slice(inicio, fim.length ? Math.min(...fim) : c.length);
};
/** Onde acaba o cartão de um serviço: no próximo cartão, na nota ou na linha do fim da aba, ou em "Dá para conectar". */
const FIM_DO_CARTAO = ['<details class="svc', '<p class="pequeno cx-', '<div class="grupo sugestoes"'];
/** A caixa de uma leitura ligada, na aba Conexões: do `data-id` dela até a próxima leitura, o bloco seguinte ou o próximo cartão. */
const grupo = (html: string, id: string): string => {
  const c = secao(html, 'conexoes');
  const inicio = c.indexOf(`data-id="conexao:${id}"`);
  assert.ok(inicio >= 0, id);
  return ate(c, inicio, ['data-id="conexao:', '<div class="svc-bloco" ', ...FIM_DO_CARTAO]);
};
/** O cartão de um serviço, na aba Conexões: do `<details class="svc"` dele até o próximo cartão, ou o fim da lista. */
const doServico = (html: string, id: string): string => {
  const c = secao(html, 'conexoes');
  const inicio = c.search(new RegExp(`<details class="svc( leve)?" id="servico-${id}"`));
  assert.ok(inicio >= 0, `o cartão do serviço ${id} não está na aba`);
  return ate(c, inicio, FIM_DO_CARTAO);
};
/** O topo de um serviço aberto: o bloco das vulnerabilidades e a frase da correção, antes de "Leituras ligadas". */
const topoDoServico = (html: string, id: string): string => {
  const c = doServico(html, id);
  return ate(c, c.indexOf('<div class="area-corpo svc-corpo">'), ['<div class="svc-bloco" ']);
};
/** Os cartões de serviço da aba, na ordem: o id, a frase de situação, o selo (ou os selos, se houvesse mais de um), se é dos leves e se veio aberto. */
const servicos = (html: string): string[][] =>
  [...secao(html, 'conexoes').matchAll(/<details class="svc( leve)?" id="servico-([a-z0-9-]+)" data-id="servico:[a-z0-9-]+"( open)?>\s*<summary>.*?<span class="svc-nome">[^<]*<\/span>(?:<span class="svc-frase">(.*?)<\/span>)?<\/span>((?:<span class="status [^"]+">[^<]*<\/span>)*)<\/summary>/gs)].map((m) => [m[2]!, (m[4] ?? '').replace(/<\/?b>/g, ''), m[5]!.replace(/<span class="status ([^"]+)">([^<]*)<\/span>/g, '$1=$2;'), m[1] ? 'leve' : '', m[3] ? 'aberto' : 'fechado']);
/** As leituras ligadas dentro de um pedaço da aba, na ordem, e se alguma veio aberta. */
const leituras = (pedaco: string): Array<[string, boolean]> => [...pedaco.matchAll(/<(?:details|div) class="lt" id="conexao-([a-z-]+)" data-id="conexao:[a-z-]+"( open)?>/g)].map((m) => [m[1]!, Boolean(m[2])]);
const vezes = (t: string, pedaco: string): number => t.split(pedaco).length - 1;
/** Os números curtos dos rótulos das abas, na ordem, com a marca de destaque de cada um. */
const rotulos = (html: string): Array<[string, boolean]> => {
  const barra = /<nav class="abas".*?<\/nav>/s.exec(html)?.[0] ?? '';
  return [...barra.matchAll(/<span class="aba-n( grave)?">([^<]+)<\/span>/g)].map((m) => [m[2]!, Boolean(m[1])]);
};
/** O cartão de um achado, inteiro: do `<details ... id="achado-X"` ao fecho dele. */
const cartao = (html: string, id: string): string => {
  const inicio = html.indexOf(`<details class="item" id="achado-${id}"`);
  assert.ok(inicio >= 0, `o cartão de ${id} não está na página`);
  return html.slice(inicio, html.indexOf('\n  </details>', inicio));
};
/** Quantos cartões de vulnerabilidade (sem as suspeitas) há num pedaço da página. */
const cartoes = (t: string): number => vezes(t, '<details class="item" id="achado-');

test('as três abas no HTML gerado: na ordem, logo abaixo do cabeçalho, cada uma com a seção dela e o número curto no rótulo', () => {
  const p = completo();
  const s = p.situacao();
  const html = paginaDaSituacao(s, 'ronda 1.18.0');
  assert.deepEqual(ABAS.map((a) => a.id), ['painel', 'conexoes', 'fechadas']);
  // A barra das abas: três links, na ordem, com o número que ajuda e o que o leitor de tela ouve na que está aberta.
  const barra = /<nav class="abas" aria-label="Seções do painel">(.*?)<\/nav>/s.exec(html)?.[1] ?? '';
  assert.deepEqual([...barra.matchAll(/<a class="aba" href="#(\w+)" data-aba="(\w+)">([^<]+)/g)].map((m) => [m[1], m[2], m[3]!.trim()]), [['painel', 'painel', 'Painel'], ['conexoes', 'conexoes', 'Conexões'], ['fechadas', 'fechadas', 'Fechadas']]);
  // O rótulo de cada aba conta o que está nela: a da inspeção no Painel, a que veio de uma conexão na aba Conexões.
  assert.deepEqual(rotulos(html), [['1 aberta', false], ['1 aberta · alta', true], ['1 protegida', false]]);
  assert.equal(vezes(barra, `<span class="aba-atual">${ABA_ABERTA}</span>`), 3);
  // A ordem da página: o cabeçalho, a linha da inspeção, a barra, e as três seções.
  const ordem = ['<h1>', '<div class="topo">', '<nav class="abas"', '<section class="secao" id="painel"', '<section class="secao secao-b conexoes" id="conexoes"', '<section class="secao secao-b fechadas" id="fechadas"', '<footer'].map((t) => html.indexOf(t));
  assert.ok(ordem.every((x, i) => x >= 0 && (i === 0 || x > ordem[i - 1]!)), ordem.join(' '));
  // Cada seção é focável (o foco vai para ela ao trocar de aba) e tem nome para o leitor de tela.
  assert.match(html, /<section class="secao" id="painel" data-id="painel" tabindex="-1" aria-label="Painel">/);
  assert.match(html, /id="conexoes" data-id="conexoes" tabindex="-1" aria-labelledby="t-conexoes">\s*<h2 id="t-conexoes">Conexões<\/h2>/);
  assert.match(html, /id="fechadas" data-id="fechadas" tabindex="-1" aria-labelledby="t-fechadas">\s*<h2 id="t-fechadas">Vulnerabilidades fechadas<\/h2>/);

  // A aba Painel: o placar, as áreas e as vulnerabilidades da inspeção; das outras duas, só uma linha de cada, que leva à aba.
  const painel = secao(html, 'painel');
  for (const t of ['<div class="numeros">', '<div class="gravidades"', '<h2>Áreas</h2>', `data-id="achado:${p.nota}"`, 'Algo errado sobre o seu negócio?']) assert.ok(painel.includes(t), t);
  assert.doesNotMatch(painel, /data-id="conexao:|data-id="fechada:|data-id="sugestoes"|data-id="fora-do-normal"/);
  // Das outras duas abas, a aba Painel não repete nada (os rótulos das abas já dizem os números): só, quando há
  // vulnerabilidade vinda de conexão, uma linha discreta que diz quantas e leva a elas, logo depois do placar.
  assert.ok(painel.includes('<p class="pequeno onde-estao" data-id="onde-estao">1 vulnerabilidade veio de uma conexão: <a href="#conexoes">ver em Conexões</a></p>'));
  assert.ok(painel.indexOf('data-id="onde-estao"') > painel.indexOf('class="gravidades"') && painel.indexOf('data-id="onde-estao"') < painel.indexOf('<h2>Áreas</h2>'));
  assert.doesNotMatch(html, /class="resumos?[ "]|Ver as conexões|Ver as fechadas|o conserto é pedido de lá|nas áreas abaixo|fontes? de fora/);
  // O que é cada nível fica no ⓘ do cartão dele (o mesmo balão de CSS da gravidade, com a frase no aria-label); o
  // parágrafo que explicava a tela, antes das áreas, saiu.
  for (const f of Object.values(O_QUE_E_O_NIVEL)) assert.equal(vezes(painel, `<span class="dica"><span class="info" tabindex="0" role="img" aria-label="${f}">ⓘ</span><span class="balao" aria-hidden="true">${f}</span></span></div>`), 1, f);
  assert.match(painel, /<div class="numero"><b>\d+<\/b><span>[^<]*comprovadas? ao vivo<\/span><span class="dica">/);
  assert.doesNotMatch(html, /As áreas mais graves aparecem primeiro|<p class="pequeno">[^<]*Comprovada é/);
  assert.match(painel, /<h2>Áreas<\/h2>\s*<details class="area"/);
  // As outras duas abas não repetem o que é da aba Painel.
  for (const id of ['conexoes', 'fechadas']) assert.doesNotMatch(secao(html, id), /class="numeros"|<h2>Áreas<\/h2>|data-id="area:/);
  assert.doesNotMatch(secao(html, 'fechadas'), /data-id="achado:/);
  // O que o painel ao vivo troca a cada atualização é o mesmo conteúdo: a barra e as três seções.
  const conteudo = conteudoDoPainel(s, 'ronda 1.18.0', true);
  for (const t of ['<nav class="abas"', 'id="painel"', 'id="conexoes"', 'id="fechadas"']) assert.ok(conteudo.includes(t), t);
});

test('as abas são só CSS: o alvo do endereço abre a aba, sem rádio, sem rótulo de formulário e sem script; nada some na impressão nem no navegador antigo', () => {
  const html = paginaDaSituacao(completo().situacao());
  const css = /<style>(.*?)<\/style>/s.exec(html)?.[1] ?? '';
  // A seção aberta é a que é o alvo, ou a que tem o alvo dentro; sem alvo em outra, o Painel.
  assert.ok(css.includes('.conteudo:not([data-aba]) > .secao-b:target, .conteudo:not([data-aba]) > .secao-b:has(:target), .conteudo:not([data-aba]):not(:has(.secao-b:target, .secao-b :target)) > #painel { display:flex; }'));
  // Sem `:has()`, nenhuma seção é escondida: as três aparecem uma abaixo da outra. Fora do `@supports`, só o painel
  // em arquivo esconde seção, e pelo arquivo (o `data-aba` do conteúdo), não pelo alvo do endereço.
  const semSuporte = css.slice(0, css.indexOf('@supports selector(:has(*))'));
  assert.ok(css.includes('@supports selector(:has(*)) {\n    .conteudo:not([data-aba]) > .secao { display:none; }'));
  assert.deepEqual([...semSuporte.matchAll(/([^{}]*\.secao[^{]*)\{[^}]*display:none/g)].map((m) => m[1]!.trim()), ['.conteudo[data-aba] > .secao']);
  assert.doesNotMatch(html, /<div class="conteudo" id="conteudo" data-aba=/);
  // Na impressão, as três seções aparecem.
  assert.match(css, /@media print \{[^@]*\.secao \{ display:flex !important; \}/);
  // A aba que está aberta é marcada no CSS e dita ao leitor de tela (o texto só existe na que está aberta).
  assert.ok(css.includes('.aba-atual { display:none; }'));
  assert.match(css, /\.conteudo:not\(\[data-aba\]\):has\(#conexoes:target, #conexoes :target\) \.aba\[data-aba="conexoes"\] \.aba-atual,/);
  // O teclado: a aba em foco tem contorno; em tela estreita, as três abas dividem a largura.
  assert.ok(css.includes('.aba:focus-visible { outline:2px solid var(--destaque); outline-offset:-2px; }'));
  assert.match(css, /@media \(max-width:560px\) \{ \.aba \{ flex:1 1 0;/);
  // O cartão apontado pelo link não fica atrás da barra das abas, e a área dele é marcada.
  assert.ok(css.includes('[id^="achado-"], [id^="conexao-"], [id^="servico-"], [id^="fechada-"] { scroll-margin-top:84px; }'));
  assert.ok(css.includes('details.area:has(:target), details.svc:has(:target) { border-color:var(--destaque); }'));
  // Nada de rádio, rótulo de formulário, script, manipulador nem folha de estilo de fora.
  assert.doesNotMatch(html, /type="radio"|<input|<label|<script|<link|<iframe|onclick|onload|javascript:|@import|url\(/i);
});

test('a política de conteúdo: a da foto continua a mesma e sem script; a do painel ao vivo, também', () => {
  // As duas políticas, letra por letra: esta entrega não as afrouxa.
  assert.equal(CSP_DA_FOTO, "default-src 'none'; style-src 'unsafe-inline'; script-src 'none'; img-src data:");
  assert.equal(CSP_AO_VIVO, "default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'");
  const s = completo().situacao();
  const foto = paginaDaSituacao(s);
  assert.ok(foto.includes(`<meta http-equiv="Content-Security-Policy" content="${CSP_DA_FOTO}">`));
  assert.doesNotMatch(foto, /<script/i);
  const vivo = paginaDaSituacao(s, '', { script: 'painel.js' });
  assert.ok(vivo.includes(`<meta http-equiv="Content-Security-Policy" content="${CSP_AO_VIVO}">`));
  assert.equal(vezes(vivo, '<script'), 1);
  // Fora o cabeçalho (a foto diz de quando é; ao vivo, a linha e o botão), as abas são o mesmo HTML e o mesmo CSS.
  const abas = (h: string) => /<nav class="abas".*?<\/nav>/s.exec(h)?.[0];
  assert.equal(abas(vivo), abas(foto));
  assert.equal(/<style>.*?<\/style>/s.exec(vivo)?.[0], /<style>.*?<\/style>/s.exec(foto)?.[0]);
});

test('os links entre abas: todo link interno tem destino; a vulnerabilidade em aberto de uma conexão tem o cartão na aba Conexões, e a já fechada leva à aba Fechadas', () => {
  const p = completo();
  // Mais uma leitura, que cita uma vulnerabilidade aberta e uma já fechada.
  autorizar(p.dados, 'a pessoa, na conversa');
  p.leitura('visao-de-fora', {
    fonte: 'leituras de páginas públicas, sem conta',
    endereco: 'http://127.0.0.1:56380/',
    requisicoes: 4,
    itens: [
      { nome: '/notas/1', tipo: 'página', resultado: 'exposto', nota: 'responde sem login', achado: p.nota },
      { nome: '/boletim/1', tipo: 'página', resultado: 'exposto', nota: 'respondia sem login', achado: p.boletim },
    ],
  });
  const s = p.situacao();
  const html = paginaDaSituacao(s);
  // Nenhum id repetido, e todo link interno aponta para um id que existe.
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]!);
  assert.equal(new Set(ids).size, ids.length, ids.filter((x, i) => ids.indexOf(x) !== i).join(', '));
  const links = [...html.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]!);
  assert.ok(links.length >= 8, String(links.length));
  for (const l of links) assert.ok(ids.includes(l), `o link #${l} não tem destino`);

  const [painel, conexoes, fechadas] = ['painel', 'conexoes', 'fechadas'].map((id) => secao(html, id)) as [string, string, string];
  // A vulnerabilidade em aberto que veio de uma conexão: o cartão dela está na aba Conexões, e na área fica a linha
  // que leva até ele. As abas são do alvo do endereço: o CSS abre a aba que tem o alvo dentro.
  for (const [id, area] of [[p.biblioteca, 'mensalidades'], [p.nota, 'notas']] as const) {
    assert.ok(conexoes.includes(`<details class="item" id="achado-${id}" data-id="achado:${id}">`), id);
    assert.ok(painel.includes(`<a class="da-conexao" href="#achado-${id}" data-id="da-conexao:${area}">`), id);
    assert.ok(!painel.includes(`id="achado-${id}"`) && !fechadas.includes(`id="achado-${id}"`));
  }
  // A que já fechou não tem cartão: o link leva à linha dela, na aba Fechadas, que diz de que conexão ela veio.
  assert.ok(conexoes.includes(`<a href="#fechada-${p.boletim}"><span class="fid">${p.boletim}</span> Um aluno vê o boletim de outro aluno</a> <span class="pequeno">· já fechada</span>`));
  assert.ok(fechadas.includes(`<li id="fechada-${p.boletim}" data-id="fechada:${p.boletim}">`));
  assert.match(fechadas, /fechada em \d\d\/\d\d\/\d{4} · veio da conexão <a href="#conexao-visao-de-fora">“O sistema visto de fora”<\/a><\/span>/);
  assert.ok(!html.includes(`id="achado-${p.boletim}"`));
  // De qual leitura veio e o que a fonte apontou: dentro do detalhe do próprio cartão.
  assert.ok(cartao(conexoes, p.biblioteca).includes(`<div data-id="veio-de:${p.biblioteca}"><div class="rotulo">Veio de: Auditoria de pacotes</div><div>A fonte apontou: leitor-de-imagem 2.1.0 (GHSA-xxxx-yyyy-zzzz)</div></div>`));
  assert.doesNotMatch(conexoes, /cx-origem|O que a fonte disse/);
  // Da aba Painel para a aba Conexões: a parte que não deu para ver diz a conexão que resolveria. A que ainda não está
  // conectada não tem linha na aba, e por isso o nome dela não é link (todo link tem destino).
  assert.ok(painel.includes('Resolve com a conexão “O que está ligado no provedor”.'));
  assert.ok(!html.includes('id="conexao-provedor"'));
  assert.ok(doServico(html, 'site-publicado').includes('<details class="lt" id="conexao-visao-de-fora" data-id="conexao:visao-de-fora">'));
  // O achado que não está mais em aberto nem fechado (descartado) fica sem link.
  const dados = s.conexoes.lista.find((c) => c.id === 'visao-de-fora')!;
  assert.deepEqual(dados.vulnerabilidades.map((v) => [v.id, v.onde, Boolean(v.cartao)]), [[p.nota, 'conexoes', true], [p.boletim, 'fechadas', false]]);
  dados.vulnerabilidades[0] = { id: 'F-999', origem: ['/copia.sql: respondia'] };
  assert.ok(paginaDaSituacao(s).includes('<li><span class="fid">F-999</span> <span class="pequeno">· não está mais em aberto</span>'));
});

test('a vulnerabilidade que veio de uma conexão: o cartão completo na aba Conexões, uma vez só na página; na área, uma linha; o placar igual à soma das duas abas; o rótulo sinaliza a grave', () => {
  const p = completo();
  // Mais uma, crítica, que veio do histórico do git: a chave que ainda vale.
  const chave = p.peloCodigo('tabela mensalidades', 'mensalidades', 'A chave do meio de pagamento ficou no histórico do repositório', 'critico');
  p.leitura('historico-do-git', { fonte: 'o histórico do git deste computador', segredos: [{ tipo: 'chave secreta do meio de pagamento', arquivo: 'config/pagamento.js', commit: 'abc1234', valido: 'sim', acesso: 'cobrar em nome da escola', achado: chave }] });
  let s = p.situacao();
  let html = paginaDaSituacao(s);
  const [painel, conexoes] = ['painel', 'conexoes'].map((id) => secao(html, id)) as [string, string];

  // 1. O cartão completo, o mesmo das áreas, no topo do serviço da leitura que trouxe a vulnerabilidade, antes das
  // leituras; e a leitura não o repete.
  for (const [id, parte, servico, conexao] of [[p.biblioteca, 'rota comprovante', 'este-computador', 'auditoria-de-pacotes'], [chave, 'tabela mensalidades', 'repositorio', 'historico-do-git']] as const) {
    const topo = topoDoServico(html, servico);
    const c = cartao(topo, id);
    for (const t of [`<span class="fid">${id}</span>`, 'class="sev s-', `“Ronda, corrija a vulnerabilidade ${id} (`, '<summary>Detalhes técnicos</summary>', `<b>Parte:</b> <code>${parte}</code>`, '<b>Quem consegue:</b>']) assert.ok(c.includes(t), `${id}: ${t}`);
    assert.match(topo, /^<div class="area-corpo svc-corpo">\s*<h3>Vulnerabilidades \(1\)<\/h3><p class="pequeno">1 confirmada pelo código<\/p><details class="item" /);
    assert.ok(doServico(html, servico).indexOf(`id="achado-${id}"`) < doServico(html, servico).indexOf(`data-id="conexao:${conexao}"`));
    assert.doesNotMatch(grupo(html, conexao), /id="achado-|class="item"/);
  }
  assert.ok(cartao(conexoes, chave).includes(`<div data-id="veio-de:${chave}"><div class="rotulo">Veio de: Histórico do git</div><div>A fonte apontou: chave secreta do meio de pagamento, em config/pagamento.js</div></div>`));

  // 2. Não aparece duas vezes: cada achado tem um cartão só na página, e o da conexão não está na lista da área.
  for (const id of [p.nota, p.biblioteca, chave]) {
    assert.equal(vezes(html, `id="achado-${id}"`), 1, id);
    assert.equal(vezes(html, `data-id="achado:${id}"`), 1, id);
  }
  assert.ok(painel.includes(`id="achado-${p.nota}"`) && !conexoes.includes(`id="achado-${p.nota}"`));
  assert.ok(!painel.includes(`id="achado-${p.biblioteca}"`) && !painel.includes(`id="achado-${chave}"`));
  // Na área dela fica uma linha só, que leva à aba Conexões; o status da área continua o de quem tem vulnerabilidade.
  const mensalidades = s.areas.find((a) => a.nome === 'mensalidades')!;
  assert.equal(mensalidades.status, 'vulneravel');
  assert.deepEqual(mensalidades.vulnerabilidades.map((f) => [f.id, f.conexao?.id]).sort(), [[p.biblioteca, 'auditoria-de-pacotes'], [chave, 'historico-do-git']].sort());
  assert.match(painel, /<a class="da-conexao" href="#conexoes" data-id="da-conexao:mensalidades"><b>2 vulnerabilidades desta área vieram de conexões\.<\/b><span>Os cartões delas estão na aba Conexões, na conexão que trouxe cada uma\.<\/span><span class="ir">Ver na aba Conexões<\/span><\/a>/);
  assert.equal(vezes(painel, 'class="da-conexao"'), 1);
  assert.equal(s.areas.find((a) => a.nome === 'notas')!.vulnerabilidades[0]!.conexao, undefined);

  // 3. Nada some das contas: o placar conta todas, e é a soma do que está nas duas abas; o rótulo diz quantas e sinaliza a grave.
  assert.equal(s.numeros.vulnerabilidades, 3);
  assert.equal(cartoes(painel) + cartoes(conexoes), s.numeros.vulnerabilidades);
  assert.deepEqual(s.conexoes.abertas, { vulnerabilidades: 2, criticas: 1, altas: 1, suspeitas: 0 });
  assert.deepEqual(rotulos(html), [['1 aberta', false], ['2 abertas · 1 crítica', true], ['1 protegida', false]]);
  const [noPainel, nasConexoes] = rotulos(html).map(([t]) => Number.parseInt(t, 10)) as [number, number];
  assert.equal(noPainel + nasConexoes, s.numeros.vulnerabilidades);
  assert.equal(Object.values(s.numeros.porGravidade).reduce((a, b) => a + b, 0), 3);
  assert.ok(painel.includes('<p class="pequeno onde-estao" data-id="onde-estao">2 vulnerabilidades vieram de conexões: <a href="#conexoes">ver em Conexões</a></p>'));
  assert.ok(painel.indexOf('class="gravidades"') < painel.indexOf('data-id="onde-estao"') && painel.indexOf('data-id="onde-estao"') < painel.indexOf('<h2>Áreas</h2>'));
  const css = /<style>(.*?)<\/style>/s.exec(html)?.[1] ?? '';
  assert.ok(css.includes('.aba-n.grave { background:var(--verm-f); color:var(--verm-t); }'));

  // 4. A frase pronta para corrigir o que veio do serviço, no fim do bloco das vulnerabilidades dele, só no serviço que
  // tem vulnerabilidade em aberto; e a linha da leitura, só com o que o cartão da vulnerabilidade não diz.
  assert.equal(pedidoDeConserto('Histórico do git'), 'Ronda, corrija as vulnerabilidades que vieram da conexão Histórico do git.');
  const git = grupo(html, 'historico-do-git');
  assert.match(
    git,
    /^data-id="conexao:historico-do-git"><div class="lt-linha"><span class="lt-cab"><span class="lt-nome">Histórico do git<\/span><span class="lt-sub"><span title="[^"]+">lido há menos de 1 dia<\/span><\/span><\/span><span class="lt-nums"><span class="lt-num"><b>1<\/b> <span>chave ou senha encontrada<\/span><\/span><\/span><\/div><\/div>/,
  );
  assert.ok(topoDoServico(html, 'repositorio').trimEnd().endsWith('<div class="pedido"><b>Peça ao Claude Code</b> <span class="frase">“Ronda, corrija as vulnerabilidades que vieram da conexão Histórico do git.”</span></div>'));
  assert.equal(vezes(conexoes, '“Ronda, corrija as vulnerabilidades que vieram da conexão '), 2);
  assert.doesNotMatch(conexoes, /class="resolver"|Para corrigir, peça|e-vuln|virou vulnerabilidade|ainda vale, segundo a fonte/);
  assert.deepEqual(s.conexoes.conectadas.map((c) => [c.id, c.selo, Boolean(c.pedidoDeConserto)]), [['auditoria-de-pacotes', 'vulnerabilidades', true], ['historico-do-git', 'vulnerabilidades', true]]);
  // O histórico do git é do serviço onde o repositório está hospedado; aqui não há remoto, e o cartão é "Repositório".
  // O de vulnerabilidade crítica vem antes. E tudo vem fechado, também com vulnerabilidade.
  assert.deepEqual(servicos(html), [
    ['repositorio', '1 ligada', 'st-vulneravel=Vulnerabilidade crítica;', '', 'fechado'],
    ['este-computador', '1 ligada', 'st-vulneravel=Vulnerabilidade alta;', '', 'fechado'],
    ['github', '', 'st-falta=Falta ligar;', 'leve', 'fechado'],
  ]);
  assert.deepEqual([leituras(doServico(html, 'este-computador')), leituras(doServico(html, 'repositorio'))], [[['auditoria-de-pacotes', false]], [['historico-do-git', false]]]);

  // Citada por mais de uma conexão: o cartão aparece uma vez, na primeira; a outra aponta para ele.
  p.leitura('alertas-de-biblioteca', { fonte: 'os alertas de dependência do repositório', alertas: [{ pacote: 'leitor-de-imagem', versao: '2.1.0', id: 'GHSA-xxxx-yyyy-zzzz', escopo: 'producao', alcance: 'alcanca', parte: 'rota comprovante', achado: p.biblioteca }] });
  s = p.situacao();
  html = paginaDaSituacao(s);
  assert.equal(vezes(html, `id="achado-${p.biblioteca}"`), 1);
  assert.ok(topoDoServico(html, 'github').includes(`id="achado-${p.biblioteca}"`) && !topoDoServico(html, 'este-computador').includes('id="achado-'));
  // O GitHub passou a ter uma leitura ligada e outra por ligar: as duas dentro do mesmo cartão, que sobe para os ligados (depois do serviço que tem a vulnerabilidade crítica).
  assert.deepEqual(servicos(html).map((x) => [x[0], x[1], x[3]]), [['repositorio', '1 ligada', ''], ['github', '1 ligada · falta 1', ''], ['este-computador', '1 ligada', '']]);
  assert.equal(vezes(secao(html, 'conexoes'), 'id="servico-github"'), 1);
  assert.ok(doServico(html, 'github').includes('<div class="svc-bloco" data-id="ligado:github"><h3>Leituras ligadas</h3>') && doServico(html, 'github').includes('<div class="svc-bloco" data-id="falta-ligar:github"><h3>Falta ligar</h3>'));
  assert.ok(grupo(html, 'auditoria-de-pacotes').includes(`<li><a href="#achado-${p.biblioteca}"><span class="fid">${p.biblioteca}</span> O comprovante enviado passa por uma biblioteca com falha conhecida</a> <span class="pequeno">· o cartão dela está em “GitHub”, nesta aba</span>`));
  assert.deepEqual(s.conexoes.abertas, { vulnerabilidades: 2, criticas: 1, altas: 1, suspeitas: 0 });
  assert.equal(s.areas.find((a) => a.nome === 'mensalidades')!.vulnerabilidades.find((f) => f.id === p.biblioteca)!.conexao!.id, 'alertas-de-biblioteca');

  // O mesmo componente: com as conexões desligadas, o cartão volta para a área, igual, letra por letra. A única
  // diferença é a linha "Veio de", que só existe na aba Conexões.
  const naConexao = cartao(html, chave).replace(/<div data-id="veio-de:[^"]+"><div class="rotulo">[^<]*<\/div><div>[^<]*<\/div><\/div>/, '');
  assert.notEqual(naConexao, cartao(html, chave));
  p.cli('conexao', 'desligada', 'historico-do-git', '--motivo', 'a pasta deixou de ser um repositório git');
  s = p.situacao();
  html = paginaDaSituacao(s);
  assert.equal(cartao(secao(html, 'painel'), chave), naConexao);
  assert.ok(!secao(html, 'conexoes').includes(`id="achado-${chave}"`));
  assert.deepEqual(rotulos(html), [['2 abertas', false], ['1 aberta · alta', true], ['1 protegida', false]]);
  assert.equal(cartoes(secao(html, 'painel')) + cartoes(secao(html, 'conexoes')), s.numeros.vulnerabilidades);
  assert.match(secao(html, 'painel'), /<b>1 vulnerabilidade desta área veio de uma conexão\.<\/b><span>O cartão dela está na aba Conexões, na conexão que a trouxe\.<\/span>/);
  assert.ok(secao(html, 'painel').includes(`<a class="da-conexao" href="#achado-${p.biblioteca}" data-id="da-conexao:mensalidades">`));

  // 5. Fechada, ela vai para a aba Fechadas como as outras, dizendo de que conexão veio; e sai das contas.
  p.fechar(p.biblioteca, 'rota comprovante', '--sem-teste', 'o projeto ainda não tinha testes desta parte');
  s = p.situacao();
  html = paginaDaSituacao(s);
  assert.equal(s.fechadas.lista.find((f) => f.id === p.biblioteca)!.conexao!.id, 'alertas-de-biblioteca');
  assert.match(secao(html, 'fechadas'), new RegExp(`<li id="fechada-${p.biblioteca}" data-id="fechada:${p.biblioteca}">.*?veio da conexão <a href="#conexao-alertas-de-biblioteca">“Alertas de biblioteca do GitHub”</a></span>`));
  assert.ok(!html.includes(`id="achado-${p.biblioteca}"`));
  assert.ok(grupo(html, 'alertas-de-biblioteca').includes(`<a href="#fechada-${p.biblioteca}">`));
  assert.equal(s.conexoes.abertas.vulnerabilidades, 0);
  assert.doesNotMatch(html, /class="resolver"|class="da-conexao"|data-id="onde-estao"|aba-n grave/);
  // Sem nada que peça atenção nas conexões, o rótulo da aba fica sem número.
  assert.deepEqual(rotulos(html), [['2 abertas', false], ['1 sem teste', false]]);
  // Nada mudou no formato do que fica em .ronda/: o achado não leva a origem.
  const gravado = JSON.parse(readFileSync(join(p.dados, 'achados.json'), 'utf8')) as unknown;
  assert.doesNotMatch(JSON.stringify(gravado), /"conexao"|"origem"/);
});

test('a suspeita que veio de uma conexão também fica na aba Conexões, fora das contas das vulnerabilidades', () => {
  const visto = agora.toISOString();
  const registros = { 'visao-de-fora': { estado: 'ligada' as const, visto_em: visto, leitura: { tipo: 'fora' as const, em: visto, fonte: 'leituras públicas', endereco: 'http://127.0.0.1:56380', requisicoes: 2, itens: [{ nome: '/entrar', resultado: 'exposto' as const, nota: 'a resposta muda quando a conta existe', achado: 'F-001' }] } } };
  const suspeita = { id: 'F-001', titulo: 'A tela de entrada revela quais contas existem', objetos: ['tela de entrada'], parte: 'tela de entrada', area: 'contas', ator: 'sem-login', perigo: 'alto', nivel: 'suspeita forte', status: 'aberto', evidencias: [], ultimo: { data: visto, nota: 'falta comprovar' }, pedido: 'Ronda, comprove a suspeita F-001.' } as AchadoNoPainel;
  const c = conexoesNoPainel(registros, agora, undefined, new Map([['F-001', { titulo: suspeita.titulo, cartao: suspeita }]]));
  assert.deepEqual(c.abertas, { vulnerabilidades: 0, criticas: 0, altas: 0, suspeitas: 1 });
  assert.equal(c.lista.find((x) => x.id === 'visao-de-fora')!.vulnerabilidades[0]!.cartao, suspeita);
  // Sem vulnerabilidade provada na conexão, não há frase de conserto dela, e o selo não diz "vulnerabilidade".
  assert.ok(c.conectadas.every((x) => !x.pedidoDeConserto));
  assert.deepEqual(c.conectadas.map((x) => [x.id, x.selo]), [['visao-de-fora', 'lida']]);
});

test('a aba Conexões mostra só o que está conectado, um cartão por serviço com as leituras dele dentro; o que não está conectado some da frente', () => {
  // As seis das versões 1.17 a 1.19 são receitas conhecidas, não a lista das conexões. Cada uma sabe de que serviço é.
  assert.deepEqual(RECEITAS_CONHECIDAS.map((c) => c.id), ['alertas-de-biblioteca', 'auditoria-de-pacotes', 'alertas-de-segredo', 'historico-do-git', 'provedor', 'visao-de-fora']);
  assert.ok(RECEITAS_CONHECIDAS.every((c) => c.conhecida));
  assert.deepEqual(RECEITAS_CONHECIDAS.map((c) => [c.servico, c.leitura]), [
    ['GitHub', 'Alertas de biblioteca'],
    ['Este computador', 'Auditoria de pacotes'],
    ['GitHub', 'Alertas de segredo'],
    ['Repositório', 'Histórico do git'],
    ['Provedor do sistema', 'O que está ligado no provedor'],
    ['Site publicado', 'O sistema visto de fora'],
  ]);

  const p = completo();
  const s = p.situacao();
  assert.deepEqual(s.conexoes.lista.map((c) => `${c.id}:${c.situacao}`), ['alertas-de-biblioteca:desligada', 'auditoria-de-pacotes:ligada', 'alertas-de-segredo:desligada', 'historico-do-git:ligada', 'provedor:sem-verificar', 'visao-de-fora:nao-se-aplica']);
  // Conectadas: só as ligadas, a que pede atenção primeiro.
  assert.deepEqual(s.conexoes.conectadas.map((c) => [c.id, c.selo]), [['auditoria-de-pacotes', 'vulnerabilidades'], ['historico-do-git', 'lida']]);
  const html = paginaDaSituacao(s);
  const aba = secao(html, 'conexoes');
  // Um cartão por serviço: a auditoria é deste computador e o histórico do git, do repositório (sem remoto conhecido);
  // as duas do GitHub, desligadas, ficam num cartão só, mais leve, em "Dá para conectar". Cada cabeçalho tem um selo,
  // e nenhum cartão vem aberto.
  assert.deepEqual(servicos(html), [
    ['este-computador', '1 ligada', 'st-vulneravel=Vulnerabilidade alta;', '', 'fechado'],
    ['repositorio', '1 ligada', 'st-limpa=Dentro do normal;', '', 'fechado'],
    ['github', '', 'st-falta=Falta ligar;', 'leve', 'fechado'],
  ]);
  for (const x of servicos(html)) assert.equal(vezes(x[2]!, ';'), 1, x[0]);
  assert.deepEqual(leituras(aba), [['auditoria-de-pacotes', false], ['historico-do-git', false]]);
  assert.deepEqual([leituras(doServico(html, 'este-computador')), leituras(doServico(html, 'repositorio'))], [[['auditoria-de-pacotes', false]], [['historico-do-git', false]]]);
  assert.equal(vezes(aba, 'data-id="conexao:'), 2);
  // A desligada, a que não se aplica e a ainda não verificada não têm linha de leitura, nem etiqueta de estado na frente.
  for (const id of ['alertas-de-biblioteca', 'alertas-de-segredo', 'provedor', 'visao-de-fora']) assert.ok(!aba.includes(`data-id="conexao:${id}"`), id);
  assert.doesNotMatch(aba, /Desligada<|Não se aplica|Ainda não verificada|o sistema ainda não foi publicado|servico-provedor|servico-site-publicado/);

  // A linha da leitura, fechada: o nome, "lido há X" e até três números, no singular quando é um. O que virou
  // vulnerabilidade ("1 alcança o seu sistema") não entra: o cartão dela, no topo do serviço, já diz.
  const auditoria = grupo(html, 'auditoria-de-pacotes');
  assert.match(
    auditoria,
    /<summary><span class="lt-cab"><span class="lt-nome">Auditoria de pacotes<\/span><span class="lt-sub"><span title="\d\d\/\d\d\/\d{4} \d\d:\d\d">lido há menos de 1 dia<\/span><\/span><\/span><span class="lt-nums"><span class="lt-num"><b>3<\/b> <span>alertas abertos<\/span><\/span><span class="lt-num"><b>1<\/b> <span>por avaliar<\/span><\/span><\/span><\/summary>/,
  );
  const git = grupo(html, 'historico-do-git');
  // A leitura que não tem nada além da linha é uma caixa que não abre.
  assert.match(git, /^data-id="conexao:historico-do-git"><div class="lt-linha"><span class="lt-cab"><span class="lt-nome">Histórico do git<\/span><span class="lt-sub"><span title="[^"]+">lido há menos de 1 dia<\/span><\/span><\/span><span class="lt-nums"><span class="lt-num"><b>0<\/b> <span>chaves ou senhas encontradas<\/span><\/span><\/span><\/div><\/div>/);
  assert.doesNotMatch(git, /<summary|<details/);
  assert.ok(vezes(git, 'class="lt-num"') <= 3);
  // A vulnerabilidade que veio dela está no topo do serviço, não dentro da leitura. Os números da linha não voltam no
  // detalhe com outra roupa.
  assert.ok(topoDoServico(html, 'este-computador').includes(`id="achado-${p.biblioteca}"`) && topoDoServico(html, 'repositorio').trim() === '<div class="area-corpo svc-corpo">');
  const detalhe = auditoria.slice(auditoria.indexOf('</summary>'));
  assert.doesNotMatch(auditoria, /que veio daqui|alcançam? o seu sistema|id="achado-/);
  assert.doesNotMatch(detalhe, /alertas? abertos?|falta avaliar|class="lt-num|class="fatos"/);
  // O que ficou só contado continua numa lista fechada, nunca como vulnerabilidade.
  assert.match(auditoria, /<details class="tecnico contados" data-id="contados:auditoria-de-pacotes"><summary>O que ficou só contado \(2\), com o porquê<\/summary>/);
  // O que só foi contado não ganha cartão: o único cartão da aba é o da vulnerabilidade que alcança o sistema.
  assert.equal(cartoes(aba), 1);
  // A leitura sem nada que peça atenção não pinta nada; e a frase da aba inteira continua no fim.
  assert.doesNotMatch(git, /st-vulneravel|st-suspeitas|st-aviso|class="resolver"|e-vuln|e-fora/);
  assert.ok(aba.includes(FRASES.conexoes) && FRASES.conexoes === 'Ronda, leia as conexões.');
  // Com serviço ligado, a aba não explica o que é uma conexão; e a nota da leitura antiga só aparece quando há uma.
  assert.ok(!aba.includes(INTRO_DAS_CONEXOES) && !aba.includes('Leitura antiga é a que tem'));
});

test('as sugestões: a receita conhecida desligada vira uma linha de "Falta ligar" no cartão do serviço dela, com o que falta; a que a pessoa pediu para desconectar não volta', () => {
  const p = completo();
  let s = p.situacao();
  // As duas do GitHub estão desligadas: saem da frente e viram sugestão, com o motivo, o passo e a frase.
  assert.deepEqual(s.conexoes.sugestoes.map((x) => [x.nome, x.pronta, x.detalhe, x.servico.id, x.leitura]), [
    ['Alertas de biblioteca do GitHub', false, 'os alertas não estão ligados no repositório do sistema no GitHub', 'github', 'Alertas de biblioteca'],
    ['Alertas de segredo do GitHub', false, 'os alertas não estão ligados no repositório do sistema no GitHub', 'github', 'Alertas de segredo'],
  ]);
  let html = paginaDaSituacao(s);
  let aba = secao(html, 'conexoes');
  const fim = aba.slice(aba.indexOf('data-id="sugestoes"'));
  assert.ok(aba.indexOf('data-id="sugestoes"') > aba.lastIndexOf('data-id="conexao:'));
  // Sem nada do GitHub ligado, o cartão dele fica em "Dá para conectar", uma vez só, com as duas linhas dentro.
  assert.match(fim, /<h3>Dá para conectar<\/h3>/);
  assert.equal(vezes(aba, 'id="servico-github"'), 1);
  const github = doServico(html, 'github');
  assert.ok(fim.includes('id="servico-github"') && github.includes('<div class="svc-bloco" data-id="falta-ligar:github"><ul class="faltas">') && !github.includes('data-id="ligado:github"') && !github.includes('<h3>'));
  assert.deepEqual([...github.matchAll(/<li class="ft" data-id="falta:([a-z-]+)"><span class="lt-nome">(.*?)<\/span>/g)].map((m) => [m[1], m[2]]), [['alertas-de-biblioteca', 'Alertas de biblioteca'], ['alertas-de-segredo', 'Alertas de segredo']]);
  assert.equal(vezes(github, '<span class="ft-oque">os alertas não estão ligados no repositório do sistema no GitHub</span>'), 2);
  assert.doesNotMatch(github, /O que falta:|falta um passo antes|nada ligado ainda/);
  assert.ok(github.includes('<summary>Como ligar</summary>') && github.includes('Dependabot alerts') && github.includes('<b>Feito isso, peça</b> <span class="frase">“Ronda, ligue os alertas do GitHub.”</span>'));
  assert.doesNotMatch(fim, /st-vulneravel|st-suspeitas|st-aviso|<details[^>]*\sopen/);
  // A que não se aplica e a ainda não verificada não viram sugestão.
  assert.doesNotMatch(fim, /visto de fora|ligado no provedor/);

  // "Ronda, desconecte o histórico do git": a conexão sai da frente, o achado que veio dela continua, e ela não vira sugestão.
  const chave = p.peloCodigo('tabela mensalidades', 'mensalidades', 'A chave do meio de pagamento ficou no histórico do repositório', 'critico');
  p.leitura('historico-do-git', { fonte: 'o histórico do git deste computador', segredos: [{ tipo: 'chave secreta do meio de pagamento', arquivo: 'config/pagamento.js', valido: 'sim', achado: chave }] });
  assert.equal(p.situacao().conexoes.abertas.vulnerabilidades, 2);
  p.cli('conexao', 'desconecta', 'historico-do-git');
  s = p.situacao();
  assert.deepEqual(lerConexoes(join(p.dados, 'conexoes.json'))['historico-do-git'], { estado: 'desligada', visto_em: lerConexoes(join(p.dados, 'conexoes.json'))['historico-do-git']!.visto_em, motivo: 'Desconectada a seu pedido.', a_pedido: true });
  assert.deepEqual(s.conexoes.conectadas.map((c) => c.id), ['auditoria-de-pacotes']);
  assert.ok(!s.conexoes.sugestoes.some((x) => x.nome === 'Histórico do git'));
  assert.equal(s.numeros.vulnerabilidades, 3);
  html = paginaDaSituacao(s);
  aba = secao(html, 'conexoes');
  assert.ok(!aba.includes(`id="achado-${chave}"`) && secao(html, 'painel').includes(`id="achado-${chave}"`));
  assert.deepEqual(servicos(html).map((x) => [x[0], x[1]]), [['este-computador', '1 ligada'], ['github', '']]);
  assert.ok(!doServico(html, 'este-computador').includes('Histórico do git'));
  // O que está gravado em .ronda/ das receitas conhecidas não mudou de formato.
  assert.deepEqual(Object.keys(lerConexoes(join(p.dados, 'conexoes.json'))['alertas-de-segredo']!).sort(), ['estado', 'motivo', 'visto_em']);
});



test('as abas vazias dizem isso numa frase: sem conexão verificada e sem nenhuma fechada, sem número no rótulo e sem parecer erro', () => {
  const p = projeto();
  p.comprovada('rota notas', 'notas', 'Um aluno vê a nota de outro aluno');
  const s = p.situacao();
  assert.equal(s.conexoes.verificadas, false);
  assert.equal(s.fechadas.total, 0);
  const html = paginaDaSituacao(s);
  // Os rótulos: o Painel com as abertas; as outras duas sem número.
  const barra = /<nav class="abas".*?<\/nav>/s.exec(html)?.[0] ?? '';
  assert.deepEqual(rotulos(barra), [['1 aberta', false]]);
  assert.equal(s.conexoes.conectadas.length, 0);
  const conexoes = secao(html, 'conexoes');
  // Sem nenhuma conexão: a aba diz em duas linhas o que é uma conexão, e mostra como pedir e como descobrir as sugestões.
  assert.ok(conexoes.includes(`<p class="explica">${INTRO_DAS_CONEXOES}</p>`));
  assert.ok(conexoes.includes(`<p class="vazio">${NENHUMA_CONEXAO} Para conectar um serviço, peça pelo nome dele ao Claude Code`));
  assert.ok(conexoes.includes(FRASES.sugestoes) && FRASES.sugestoes === 'Ronda, o que dá para conectar no meu sistema?');
  assert.doesNotMatch(conexoes, /data-id="conexao:|Ainda não verificada|Desligada/);
  const fechadas = secao(html, 'fechadas');
  assert.ok(fechadas.includes(`<p class="vazio">${NENHUMA_FECHADA}</p>`));
  assert.doesNotMatch(fechadas, /<ul|class="pedido"/);
  // Nada com cara de erro nas duas.
  for (const t of [conexoes, fechadas]) assert.doesNotMatch(t, /class="aviso"|st-vulneravel|\berro\b|falhou|não consegui/i);
  // Na aba Painel, nenhuma linha sobre as outras abas, nem a faixa do fora do normal.
  const painel = secao(html, 'painel');
  assert.doesNotMatch(painel, /class="resumo|data-id="onde-estao"|data-id="fora-do-normal"/);

  // Antes da primeira inspeção, as três abas existem e a aba Painel não tem linha de resumo nenhuma.
  const vazio = mkdtempSync(join(tmpdir(), 'ronda-abas-vazio-'));
  mkdirSync(join(vazio, '.ronda', 'dados'), { recursive: true });
  const nada = paginaDaSituacao(lerSituacao(abrirPasta(vazio), { agora, semGit: true }));
  assert.equal(vezes(nada, '<a class="aba"'), 3);
  assert.doesNotMatch(nada, /class="resumo"|class="aba-n"/);
  assert.ok(secao(nada, 'painel').includes('O Ronda ainda não inspecionou este sistema.'));
});

test('os números de uma leitura, no singular e no plural e sem id de achado; e o que virou vulnerabilidade, uma vez por achado', () => {
  const base = { em: agora.toISOString(), fonte: 'teste' };
  const numeros = (l: Leitura) => numerosDaLeitura(l).map((n) => `${n.valor} ${n.rotulo}`);
  const alerta = { pacote: 'leitor-de-imagem', versao: '2.1.0', id: 'GHSA-xxxx-yyyy-zzzz', alcance: 'alcanca' as const, achado: 'F-001' };
  const bibliotecas: Leitura = { ...base, tipo: 'bibliotecas', alertas: [alerta, { ...alerta, id: 'GHSA-aaaa-bbbb-cccc' }, { pacote: 'ferramenta-de-teste', alcance: 'sem-alcance', porque: 'só roda nos testes' }] };
  assert.deepEqual(numeros(bibliotecas), ['3 alertas abertos', '2 alcançam o seu sistema']);
  assert.deepEqual(achadosDaLeitura(bibliotecas), [{ achado: 'F-001', origem: ['leitor-de-imagem 2.1.0 (GHSA-xxxx-yyyy-zzzz)', 'leitor-de-imagem 2.1.0 (GHSA-aaaa-bbbb-cccc)'] }]);
  assert.deepEqual(numeros({ ...base, tipo: 'bibliotecas', alertas: [alerta, { pacote: 'leitor-de-planilha', alcance: 'a-avaliar' }] }), ['2 alertas abertos', '1 alcança o seu sistema', '1 por avaliar']);
  assert.deepEqual(numeros({ ...base, tipo: 'bibliotecas', alertas: [{ pacote: 'ferramenta-de-teste', alcance: 'sem-alcance', porque: 'só roda nos testes' }] }), ['1 alerta aberto', '0 alcançam o seu sistema']);
  assert.deepEqual(numeros({ ...base, tipo: 'bibliotecas', alertas: [] }), ['0 alertas abertos']);
  const chave = { tipo: 'chave do meio de pagamento', arquivo: 'config/pagamento.js', valido: 'sim' as const, achado: 'F-002' };
  const segredos: Leitura = { ...base, tipo: 'segredos', segredos: [chave, { tipo: 'senha de exemplo', valido: 'nao', porque: 'é o valor de exemplo' }] };
  assert.deepEqual(numeros(segredos), ['2 chaves ou senhas encontradas', '1 virou vulnerabilidade']);
  assert.deepEqual(achadosDaLeitura(segredos), [{ achado: 'F-002', origem: ['chave do meio de pagamento, em config/pagamento.js'] }]);
  // Com uma só, tudo no singular: "1 chave ou senha encontrada", nunca "1 chaves ou senhas encontradas".
  assert.deepEqual(numeros({ ...base, tipo: 'segredos', segredos: [chave] }), ['1 chave ou senha encontrada', '1 virou vulnerabilidade']);
  assert.deepEqual(numeros({ ...base, tipo: 'segredos', segredos: [chave, { ...chave, arquivo: 'config/outro.js', achado: 'F-005' }] }), ['2 chaves ou senhas encontradas', '2 viraram vulnerabilidade']);
  assert.deepEqual(numeros({ ...base, tipo: 'segredos', segredos: [] }), ['0 chaves ou senhas encontradas']);
  const ar: Leitura = { ...base, tipo: 'ar', pode_escrever: false, comparado: '3 tabelas e 2 funções', itens: [{ nome: 'pedidos', tipo: 'tabela', diferenca: 'difere', nota: 'a proteção está desligada no ar', achado: 'F-003' }] };
  assert.deepEqual(numeros(ar), ['1 diferença entre o ar e o repositório']);
  assert.deepEqual(numeros({ ...ar, itens: [...ar.itens, { nome: 'chave de envio', tipo: 'configuração', diferenca: 'so-no-provedor', nota: 'só existe no painel' }, { nome: 'tabela sem proteção', tipo: 'aviso', diferenca: 'aviso', nota: 'o provedor avisa' }, { nome: 'outra', tipo: 'tabela', diferenca: 'so-no-ar', nota: 'não está no repositório' }] }), ['2 diferenças entre o ar e o repositório', '1 configuração só no painel do provedor', '1 aviso de segurança do provedor']);
  assert.deepEqual(numeros({ ...ar, itens: [] }), ['0 diferenças entre o ar e o repositório']);
  const fora: Leitura = { ...base, tipo: 'fora', endereco: 'http://127.0.0.1:56380', requisicoes: 9, itens: [{ nome: '/copia.sql', resultado: 'exposto', nota: 'responde com o conteúdo', achado: 'F-004' }, { nome: 'cabeçalhos', resultado: 'ok', nota: 'a página manda os quatro' }] };
  assert.deepEqual(numeros(fora), ['1 coisa exposta', '9 requisições ao seu sistema']);
  assert.deepEqual(numeros({ ...fora, requisicoes: 1, itens: [...fora.itens, { nome: '/painel', resultado: 'exposto', nota: 'abre sem login' }] }), ['2 coisas expostas', '1 requisição ao seu sistema']);
  assert.deepEqual(achadosDaLeitura(fora), [{ achado: 'F-004', origem: ['/copia.sql: responde com o conteúdo'] }]);
  // O número que só conta o que virou vulnerabilidade vem marcado: acima de zero, o painel não o põe na linha da
  // leitura, porque o cartão da vulnerabilidade, no topo do serviço, já diz. O segredo que ainda vale é sempre
  // vulnerabilidade, e não tem número próprio.
  const queVirou = (l: Leitura) => numerosDaLeitura(l).filter((n) => n.virou).map((n) => n.rotulo);
  assert.deepEqual([queVirou(bibliotecas), queVirou(segredos), queVirou(ar), queVirou(fora)], [['alcançam o seu sistema'], ['virou vulnerabilidade'], [], ['coisa exposta']]);
  for (const l of [bibliotecas, segredos, ar, fora]) assert.doesNotMatch(numeros(l).join(' '), /ainda valem?/);
  // Nunca mais de três números por leitura, e nenhum id de achado no rótulo.
  for (const l of [bibliotecas, segredos, ar, fora]) {
    assert.ok(numerosDaLeitura(l).length <= 3);
    assert.doesNotMatch(numeros(l).join(' '), /F-\d{3}/);
  }
});

test('o painel ao vivo: a atualização mantém o elemento que é o alvo do endereço, a rolagem e o foco', () => {
  // As abas não dependem do script. Ele só cuida de a troca do conteúdo não tirar a pessoa de onde está: o alvo do
  // endereço (a aba, ou o cartão apontado) continua o mesmo elemento, com o conteúdo novo.
  assert.match(SCRIPT_AO_VIVO, /const alvo = conteudo\.querySelector\(':target'\);/);
  assert.match(SCRIPT_AO_VIVO, /par\.replaceWith\(alvo\);\n\s*\}\n\s*conteudo\.replaceChildren\(\.\.\.novo\.childNodes\);/);
  assert.match(SCRIPT_AO_VIVO, /const x = window\.scrollX;\n\s*const y = window\.scrollY;/);
  assert.match(SCRIPT_AO_VIVO, /window\.scrollTo\(x, y\);/);
  assert.match(SCRIPT_AO_VIVO, /f\.focus\(\{ preventScroll: true \}\)/);
  // Se o navegador esquecer o alvo na troca, o endereço é aplicado de novo, e a rolagem volta em seguida.
  assert.match(SCRIPT_AO_VIVO, /if \(destino && !destino\.matches\(':target'\)\) \{\n\s*location\.replace\(location\.hash\);/);
  // O script não troca de aba nem guarda estado: nada de clique em aba, de classe de aba ou de armazenamento.
  assert.doesNotMatch(SCRIPT_AO_VIVO, /localStorage|sessionStorage|classList\.(add|remove)\(|\.aba'\)\.forEach|addEventListener\('hashchange'/);
  // O que estava aberto continua aberto (a 1.15 já fazia), e o script continua um arquivo só, do próprio servidor.
  assert.match(SCRIPT_AO_VIVO, /details\[open\]\[data-id\]/);
});
