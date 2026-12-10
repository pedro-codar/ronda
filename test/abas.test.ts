// As abas do painel (Painel, Conexões, Fechadas): só HTML e CSS, porque a foto não roda script. O que estes testes
// seguram: as três abas no HTML gerado, na ordem e logo abaixo do cabeçalho; a aba Conexões agrupada por fonte, com um
// "como ligar" só para o GitHub quando as duas estão desligadas pelo mesmo motivo; os links entre abas (todo link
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
import { achadosDaLeitura, CONEXOES, conexoesDaFonte, fatosDaLeitura, FONTES, lerConexoes, type Leitura } from '../plugin/src/conexoes.ts';
import { conexoesNoPainel, lerSituacao, type AchadoNoPainel } from '../plugin/src/painel/dados.ts';
import { ABA_ABERTA, ABAS, CONEXOES_SEM_VERIFICAR, conteudoDoPainel, CSP_AO_VIVO, CSP_DA_FOTO, FRASES, NENHUMA_FECHADA, paginaDaSituacao } from '../plugin/src/painel/pagina.ts';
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

/** O projeto com todos os estados: lidas com e sem vulnerabilidade, as duas do GitHub desligadas, uma que não se aplica, uma sem verificar; fechadas com e sem teste. */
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
const grupo = (html: string, id: string): string => {
  const c = secao(html, 'conexoes');
  const inicio = c.indexOf(`data-id="fonte:${id}"`);
  assert.ok(inicio >= 0, id);
  const fim = c.indexOf('data-id="fonte:', inicio + 1);
  return c.slice(inicio, fim < 0 ? c.length : fim);
};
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
  assert.doesNotMatch(painel, /data-id="conexao:|data-id="fechada:|data-id="fonte:/);
  assert.match(painel, /<a class="resumo grave" href="#conexoes" data-id="resumo:conexoes"><b>Conexões<\/b><span>1 vulnerabilidade em aberto \(alta\): o conserto é pedido de lá · 2 de 5 ligadas · 2 desligadas, com o passo para ligar · 1 ainda não verificada<\/span><span class="ir">Ver as conexões<\/span><\/a>/);
  assert.match(painel, /<a class="resumo" href="#fechadas" data-id="resumo:fechadas"><b>Fechadas<\/b><span>1 vulnerabilidade corrigida · a correção está guardada por teste automático<\/span>/);
  assert.equal(vezes(painel, '<a class="resumo'), 2);
  // As linhas de resumo ficam logo depois do placar, antes das áreas: à vista no começo.
  assert.ok(painel.indexOf('class="resumos"') > painel.indexOf('class="gravidades"') && painel.indexOf('class="resumos"') < painel.indexOf('<h2>Áreas</h2>'));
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
  assert.ok(css.includes('[id^="achado-"], [id^="conexao-"], [id^="fechada-"] { scroll-margin-top:84px; }'));
  assert.ok(css.includes('details.area:has(:target) { border-color:var(--destaque); }'));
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
  // O que a fonte disse de cada uma vai junto do cartão.
  assert.match(conexoes, /<div class="pequeno cx-origem">O que a fonte disse: leitor-de-imagem 2\.1\.0 \(GHSA-xxxx-yyyy-zzzz\)<\/div>/);
  // Da aba Painel para a aba Conexões: a parte que não deu para ver aponta a conexão que resolveria.
  assert.ok(painel.includes('Resolve com a conexão <a href="#conexao-provedor">“O que está ligado no provedor”</a>.'));
  assert.ok(conexoes.includes('<li id="conexao-provedor" data-id="conexao:provedor">'));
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

  // 1. O cartão completo, o mesmo das áreas, dentro do grupo e da conexão que trouxe a vulnerabilidade.
  const pc = grupo(html, 'computador');
  for (const [id, parte] of [[p.biblioteca, 'rota comprovante'], [chave, 'tabela mensalidades']] as const) {
    const c = cartao(pc, id);
    for (const t of [`<span class="fid">${id}</span>`, 'class="sev s-', `“Ronda, corrija a vulnerabilidade ${id} (`, '<summary>Detalhes técnicos</summary>', `<b>Parte:</b> <code>${parte}</code>`, '<b>Quem consegue:</b>']) assert.ok(c.includes(t), `${id}: ${t}`);
  }
  assert.ok(pc.indexOf('data-id="conexao:auditoria-de-pacotes"') < pc.indexOf(`id="achado-${p.biblioteca}"`) && pc.indexOf(`id="achado-${p.biblioteca}"`) < pc.indexOf('data-id="conexao:historico-do-git"'));
  assert.ok(pc.indexOf('data-id="conexao:historico-do-git"') < pc.indexOf(`id="achado-${chave}"`));
  assert.match(pc, /<div class="pequeno cx-origem">O que a fonte disse: chave secreta do meio de pagamento, em config\/pagamento\.js<\/div>/);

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
  assert.ok(painel.includes('<p class="pequeno onde-estao" data-id="onde-estao">Das 3 vulnerabilidades em aberto, 1 está nas áreas abaixo e <a href="#conexoes">2 estão na aba Conexões</a>, porque vieram de fontes de fora.</p>'));
  assert.ok(painel.indexOf('class="gravidades"') < painel.indexOf('data-id="onde-estao"') && painel.indexOf('data-id="onde-estao"') < painel.indexOf('<h2>Áreas</h2>'));
  assert.match(painel, /<a class="resumo grave" href="#conexoes" data-id="resumo:conexoes"><b>Conexões<\/b><span>2 vulnerabilidades em aberto \(1 crítica\): o conserto é pedido de lá · /);
  const css = /<style>(.*?)<\/style>/s.exec(html)?.[1] ?? '';
  assert.ok(css.includes('.aba-n.grave { background:var(--verm-f); color:var(--verm-t); }'));

  // 4. A frase pronta para resolver as do grupo de uma vez, só no grupo que tem vulnerabilidade em aberto.
  for (const f of FONTES) assert.match(f.pedidoDeConserto, /^Ronda, corrija as vulnerabilidades que vieram d(o|este) /, f.id);
  assert.match(pc, /<h3>Este computador <span class="status st-vulneravel">2 vulnerabilidades em aberto<\/span><\/h3>/);
  assert.match(pc, /<div class="resolver" data-id="resolver:computador"><span class="pequeno">Para resolver de uma vez as 2 que vieram daqui:<\/span><div class="pedido"><b>Peça ao Claude Code<\/b> <span class="frase">“Ronda, corrija as vulnerabilidades que vieram deste computador\.”<\/span><\/div><\/div>/);
  assert.equal(vezes(conexoes, 'class="resolver"'), 1);
  assert.deepEqual(s.conexoes.fontes.map((f) => Boolean(f.pedidoDeConserto)), [false, true, false, false]);

  // Citada por mais de uma conexão: o cartão aparece uma vez, na primeira; a outra aponta para ele.
  p.leitura('alertas-de-biblioteca', { fonte: 'os alertas de dependência do repositório', alertas: [{ pacote: 'leitor-de-imagem', versao: '2.1.0', id: 'GHSA-xxxx-yyyy-zzzz', escopo: 'producao', alcance: 'alcanca', parte: 'rota comprovante', achado: p.biblioteca }] });
  s = p.situacao();
  html = paginaDaSituacao(s);
  assert.equal(vezes(html, `id="achado-${p.biblioteca}"`), 1);
  assert.ok(grupo(html, 'github').includes(`id="achado-${p.biblioteca}"`));
  assert.ok(grupo(html, 'computador').includes(`<li><a href="#achado-${p.biblioteca}"><span class="fid">${p.biblioteca}</span> O comprovante enviado passa por uma biblioteca com falha conhecida</a> <span class="pequeno">· o cartão dela está em “Alertas de biblioteca do GitHub”, nesta aba</span>`));
  assert.deepEqual(s.conexoes.abertas, { vulnerabilidades: 2, criticas: 1, altas: 1, suspeitas: 0 });
  assert.equal(s.areas.find((a) => a.nome === 'mensalidades')!.vulnerabilidades.find((f) => f.id === p.biblioteca)!.conexao!.id, 'alertas-de-biblioteca');

  // O mesmo componente: com as conexões desligadas, o cartão volta para a área, igual, letra por letra.
  const naConexao = cartao(html, chave);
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
  assert.ok(grupo(html, 'github').includes(`<a href="#fechada-${p.biblioteca}">`));
  assert.equal(s.conexoes.abertas.vulnerabilidades, 0);
  assert.doesNotMatch(html, /class="resolver"|class="da-conexao"|data-id="onde-estao"|aba-n grave/);
  assert.deepEqual(rotulos(html), [['2 abertas', false], ['2 de 5 ligadas', false], ['1 sem teste', false]]);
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
  // Sem vulnerabilidade provada no grupo, não há frase de conserto do grupo.
  assert.ok(c.fontes.every((f) => !f.pedidoDeConserto));
});

test('a aba Conexões agrupa por fonte: GitHub, este computador, provedor e site publicado, cada grupo com o título e o que a fonte é', () => {
  // O grupo de cada conexão é dado fixo, junto da definição dela.
  assert.deepEqual(FONTES.map((f) => f.id), ['github', 'computador', 'provedor', 'site']);
  assert.deepEqual(FONTES.map((f) => f.nome), ['GitHub', 'Este computador', 'Provedor', 'Site publicado']);
  assert.deepEqual(Object.fromEntries(FONTES.map((f) => [f.id, conexoesDaFonte(f.id).map((c) => c.id)])), {
    github: ['alertas-de-biblioteca', 'alertas-de-segredo'],
    computador: ['auditoria-de-pacotes', 'historico-do-git'],
    provedor: ['provedor'],
    site: ['visao-de-fora'],
  });
  assert.ok(CONEXOES.every((c) => FONTES.some((f) => f.id === c.fonte)));
  assert.match(FONTES.find((f) => f.id === 'computador')!.oQueE, /Funcionam sem conta nenhuma\./);
  for (const f of FONTES) assert.ok(f.oQueE.length > 40 && !/\b(API|endpoint|token|scanner)\b/i.test(f.oQueE), f.id);

  const p = completo();
  const s = p.situacao();
  assert.deepEqual(s.conexoes.fontes.map((f) => [f.id, f.conexoes.map((c) => `${c.id}:${c.situacao}`)]), [
    ['github', ['alertas-de-biblioteca:desligada', 'alertas-de-segredo:desligada']],
    ['computador', ['auditoria-de-pacotes:ligada', 'historico-do-git:ligada']],
    ['provedor', ['provedor:sem-verificar']],
    ['site', ['visao-de-fora:nao-se-aplica']],
  ]);
  assert.deepEqual([s.conexoes.ligadas, s.conexoes.aplicaveis], [2, 5]);
  const html = paginaDaSituacao(s);
  const aba = secao(html, 'conexoes');
  // Os quatro grupos, na ordem, cada um com o título e a frase do que é.
  assert.deepEqual([...aba.matchAll(/<div class="fonte" data-id="fonte:(\w+)">\s*<h3>([^<]+?)(?: <span class="status [^<]+<\/span>)?<\/h3>\s*<p class="pequeno">([^<]+)<\/p>/g)].map((m) => [m[1], m[2]]), [['github', 'GitHub'], ['computador', 'Este computador'], ['provedor', 'Provedor'], ['site', 'Site publicado']]);
  for (const f of FONTES) assert.ok(grupo(html, f.id).includes(f.oQueE.replace(/"/g, '&quot;')), f.id);
  for (const c of CONEXOES) assert.equal(vezes(grupo(html, c.fonte), `data-id="conexao:${c.id}"`), 1, c.id);
  assert.equal(vezes(aba, 'data-id="conexao:'), CONEXOES.length);

  // A lida: o estado, a data da última leitura, o que disse (em frases curtas) e a vulnerabilidade que veio dela.
  const pc = grupo(html, 'computador');
  assert.match(pc, /<span class="status st-limpa">Lida<\/span> <b>Auditoria do gerenciador de pacotes<\/b> <span class="pequeno">· última leitura em \d\d\/\d\d\/\d{4}<\/span>/);
  assert.match(pc, /<ul class="fatos"><li>3 alertas abertos<\/li><li>1 alcança o seu sistema<\/li><li>1 ficou só contado, com o porquê<\/li><li>1 falta avaliar<\/li><\/ul>/);
  assert.match(pc, /<b>A vulnerabilidade que veio daqui<\/b>/);
  assert.match(pc, /<ul class="fatos"><li>Nenhuma chave ou senha encontrada<\/li><\/ul>/);
  // O que ficou só contado continua numa lista fechada, nunca como vulnerabilidade.
  assert.match(pc, /<details class="tecnico contados" data-id="contados:auditoria-de-pacotes"><summary>O que ficou só contado \(2\), com o porquê<\/summary>/);
  assert.doesNotMatch(aba, /<details[^>]*\sopen/);
  // O que só foi contado não ganha cartão: o único cartão da aba é o da vulnerabilidade que alcança o sistema.
  assert.equal(cartoes(aba), 1);
  assert.doesNotMatch(aba, /achado-[^"]*"[^>]*>[^]*ferramenta-de-teste[^]*<\/details>\s*<div class="pequeno cx-origem"/);
  // A que não se aplica diz por quê; a ainda não verificada diz isso e o que destrava, sem "para ligar".
  assert.match(grupo(html, 'site'), /<span class="status st-nunca">Não se aplica<\/span> <b>O sistema visto de fora<\/b><\/div><div class="pequeno">o sistema ainda não foi publicado<\/div>/);
  const prov = grupo(html, 'provedor');
  assert.match(prov, /<span class="status st-nunca">Ainda não verificada<\/span>.*O Ronda ainda não conferiu se esta conexão está disponível neste projeto\..*<b>O que destrava:<\/b>/s);
  assert.doesNotMatch(prov, /Para ligar/);
  // Desligada não é defeito: nada de vermelho nem de suspeita nos grupos sem vulnerabilidade, e a frase do bloco inteiro continua no fim.
  for (const id of ['github', 'provedor', 'site']) assert.doesNotMatch(grupo(html, id), /st-vulneravel|st-suspeitas|class="resolver"/, id);
  assert.ok(aba.includes(FRASES.conexoes));
});

test('o GitHub com as duas desligadas pelo mesmo motivo: um "como ligar" só para o grupo; com motivos diferentes, o passo de cada uma', () => {
  const p = completo();
  let s = p.situacao();
  const junto = FONTES.find((f) => f.id === 'github')!.ligarJunto!;
  assert.deepEqual(s.conexoes.fontes.find((f) => f.id === 'github')!.ligarJunto, { motivo: 'os alertas não estão ligados no repositório do sistema no GitHub', ...junto });
  assert.ok(s.conexoes.fontes.filter((f) => f.id !== 'github').every((f) => !f.ligarJunto));
  let gh = grupo(paginaDaSituacao(s), 'github');
  // Cada uma diz o estado e o que destrava; o motivo, o passo e a frase pronta aparecem uma vez só, no grupo.
  assert.equal(vezes(gh, '<span class="status st-nunca">Desligada</span>'), 2);
  assert.equal(vezes(gh, '<b>O que destrava:</b>'), 2);
  assert.equal(vezes(gh, 'Por que estão desligadas: os alertas não estão ligados no repositório do sistema no GitHub'), 1);
  assert.equal(vezes(gh, '<b>Para ligar as duas:</b>'), 1);
  assert.equal(vezes(gh, 'Para ligar'), 1);
  assert.equal(vezes(gh, 'class="pedido"'), 1);
  assert.ok(gh.includes('“Ronda, ligue os alertas do GitHub.”'));
  // O passo único manda as duas para o mesmo lugar das configurações de segurança do repositório, e diz quem faz.
  assert.match(junto.ligar, /As duas se ligam no mesmo lugar\..*Settings.*"Advanced Security".*"Dependabot alerts".*"Secret Protection".*quem administra o repositório.*O Ronda não muda configuração do repositório nem entra em conta por ninguém\./s);
  assert.equal(vezes(gh, 'Dependabot alerts'), 1);
  assert.equal(vezes(gh, 'Secret Protection'), 1);

  // O mesmo motivo escrito com outra caixa e sem o ponto continua sendo o mesmo.
  p.cli('conexao', 'desligada', 'alertas-de-segredo', '--motivo', 'Os alertas não estão ligados no repositório do sistema no  GitHub.');
  assert.ok(p.situacao().conexoes.fontes.find((f) => f.id === 'github')!.ligarJunto);

  // Motivos diferentes: cada uma com o porquê, o passo e a frase dela.
  p.cli('conexao', 'desligada', 'alertas-de-segredo', '--motivo', 'a conta do GitHub deste computador não administra o repositório');
  s = p.situacao();
  assert.equal(s.conexoes.fontes.find((f) => f.id === 'github')!.ligarJunto, undefined);
  gh = grupo(paginaDaSituacao(s), 'github');
  assert.equal(vezes(gh, '<b>Para ligar:</b>'), 2);
  assert.equal(vezes(gh, 'class="pedido"'), 2);
  assert.equal(vezes(gh, 'Por que está desligada:'), 2);
  assert.doesNotMatch(gh, /Para ligar as duas|class="ligar-junto"/);

  // Uma lida e a outra desligada: o passo é só o da desligada.
  p.leitura('alertas-de-biblioteca', { fonte: 'os alertas de dependência do repositório', alertas: [] });
  s = p.situacao();
  assert.equal(s.conexoes.fontes.find((f) => f.id === 'github')!.ligarJunto, undefined);
  gh = grupo(paginaDaSituacao(s), 'github');
  assert.match(gh, /<ul class="fatos"><li>Nenhum alerta aberto<\/li><\/ul>/);
  assert.equal(vezes(gh, '<b>Para ligar:</b>'), 1);
  // O que está gravado em .ronda/ não mudou de formato: o agrupamento é só de apresentação.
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
  const conexoes = secao(html, 'conexoes');
  assert.match(conexoes, new RegExp(`<p class="vazio">${CONEXOES_SEM_VERIFICAR} Quando ele conferir, cada uma aparece aqui, no grupo de onde vem\\.</p>`));
  assert.ok(conexoes.includes(FRASES.conexoes));
  // As quatro fontes já aparecem, com o que cada uma é, para a pessoa saber o que vem de onde.
  for (const f of FONTES) assert.ok(conexoes.includes(`<li><b>${f.nome}:</b>`), f.id);
  assert.doesNotMatch(conexoes, /data-id="conexao:|Ainda não verificada|Desligada/);
  const fechadas = secao(html, 'fechadas');
  assert.ok(fechadas.includes(`<p class="vazio">${NENHUMA_FECHADA}</p>`));
  assert.doesNotMatch(fechadas, /<ul|class="pedido"/);
  // Nada com cara de erro nas duas.
  for (const t of [conexoes, fechadas]) assert.doesNotMatch(t, /class="aviso"|st-vulneravel|\berro\b|falhou|não consegui/i);
  // Na aba Painel, a linha das conexões diz que ainda não foram conferidas; a das fechadas não aparece.
  const painel = secao(html, 'painel');
  assert.ok(painel.includes(`<a class="resumo" href="#conexoes" data-id="resumo:conexoes"><b>Conexões</b><span>${CONEXOES_SEM_VERIFICAR}</span>`));
  assert.doesNotMatch(painel, /data-id="resumo:fechadas"/);

  // Antes da primeira inspeção, as três abas existem e a aba Painel não tem linha de resumo nenhuma.
  const vazio = mkdtempSync(join(tmpdir(), 'ronda-abas-vazio-'));
  mkdirSync(join(vazio, '.ronda', 'dados'), { recursive: true });
  const nada = paginaDaSituacao(lerSituacao(abrirPasta(vazio), { agora, semGit: true }));
  assert.equal(vezes(nada, '<a class="aba"'), 3);
  assert.doesNotMatch(nada, /class="resumo"|class="aba-n"/);
  assert.ok(secao(nada, 'painel').includes('O Ronda ainda não inspecionou este sistema.'));
});

test('o que a leitura disse, em frases curtas e sem id de achado; e o que virou vulnerabilidade, uma vez por achado', () => {
  const base = { em: agora.toISOString(), fonte: 'teste' };
  const bibliotecas: Leitura = {
    ...base,
    tipo: 'bibliotecas',
    alertas: [
      { pacote: 'leitor-de-imagem', versao: '2.1.0', id: 'GHSA-xxxx-yyyy-zzzz', alcance: 'alcanca', achado: 'F-001' },
      { pacote: 'leitor-de-imagem', versao: '2.1.0', id: 'GHSA-aaaa-bbbb-cccc', alcance: 'alcanca', achado: 'F-001' },
      { pacote: 'ferramenta-de-teste', alcance: 'sem-alcance', porque: 'só roda nos testes' },
    ],
  };
  assert.deepEqual(fatosDaLeitura(bibliotecas), ['3 alertas abertos', '2 alcançam o seu sistema', '1 ficou só contado, com o porquê']);
  assert.deepEqual(achadosDaLeitura(bibliotecas), [{ achado: 'F-001', origem: ['leitor-de-imagem 2.1.0 (GHSA-xxxx-yyyy-zzzz)', 'leitor-de-imagem 2.1.0 (GHSA-aaaa-bbbb-cccc)'] }]);
  assert.deepEqual(fatosDaLeitura({ ...base, tipo: 'bibliotecas', alertas: [] }), ['Nenhum alerta aberto']);
  const segredos: Leitura = { ...base, tipo: 'segredos', segredos: [{ tipo: 'chave do meio de pagamento', arquivo: 'config/pagamento.js', valido: 'sim', achado: 'F-002' }, { tipo: 'senha de exemplo', valido: 'nao', porque: 'é o valor de exemplo' }] };
  assert.deepEqual(fatosDaLeitura(segredos), ['2 chaves ou senhas encontradas', '1 virou vulnerabilidade', '1 ainda vale, segundo a fonte', '1 ficou só contada, com o porquê']);
  assert.deepEqual(achadosDaLeitura(segredos), [{ achado: 'F-002', origem: ['chave do meio de pagamento, em config/pagamento.js'] }]);
  const ar: Leitura = { ...base, tipo: 'ar', pode_escrever: false, comparado: '3 tabelas e 2 funções', itens: [{ nome: 'pedidos', tipo: 'tabela', diferenca: 'difere', nota: 'a proteção está desligada no ar', achado: 'F-003' }] };
  assert.deepEqual(fatosDaLeitura(ar), ['Comparado com o repositório: 3 tabelas e 2 funções', '1 está diferente no ar']);
  assert.deepEqual(fatosDaLeitura({ ...ar, itens: [] }), ['Comparado com o repositório: 3 tabelas e 2 funções', 'o que está no ar bate com o repositório']);
  const fora: Leitura = { ...base, tipo: 'fora', endereco: 'http://127.0.0.1:56380', requisicoes: 9, itens: [{ nome: '/copia.sql', resultado: 'exposto', nota: 'responde com o conteúdo', achado: 'F-004' }, { nome: 'cabeçalhos', resultado: 'ok', nota: 'a página manda os quatro' }] };
  assert.deepEqual(fatosDaLeitura(fora), ['9 requisições ao seu sistema (o teto é 30)', '1 coisa exposta']);
  assert.deepEqual(achadosDaLeitura(fora), [{ achado: 'F-004', origem: ['/copia.sql: responde com o conteúdo'] }]);
  for (const l of [bibliotecas, segredos, ar, fora]) assert.doesNotMatch(fatosDaLeitura(l).join(' '), /F-\d{3}/);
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
