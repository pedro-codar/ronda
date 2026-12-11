// O painel em arquivo (1.19): o `.ronda/dados/situacao.html` é o painel de todo dia. O que estes testes seguram:
//   - a recarga sozinha, sem script e com a política de conteúdo letra por letra igual; cada aba é um arquivo, e a
//     recarga de cada um aponta para ele mesmo (é o que mantém a aba: com # no endereço o navegador não recarrega);
//   - o "Atualizado em <data e hora>" no topo, no arquivo e ao vivo;
//   - o comando que muda um dado deixa o arquivo em dia, uma vez por comando; o que não muda não regrava; a falha ao
//     regravar não derruba o comando;
//   - "abrir o painel" é gravar o arquivo e abri-lo; o servidor ao vivo só sobe com --ao-vivo;
//   - o que roda sozinho ao abrir a sessão (regra 10) não toca no painel.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { addFinding } from '../plugin/src/achados.ts';
import { avisoDaSessao } from '../plugin/src/aviso.ts';
import { COMANDOS, MANTEM_O_PAINEL, NAO_MEXEM_NO_PAINEL, rodar, versao } from '../plugin/src/cli.ts';
import { runSituacao } from '../plugin/src/comandos/situacao.ts';
import { arquivoDaAba, arquivoDaGravacao, arquivoParaEnviar, gravarPainel, lerGravacao, marcaDosDados, montagensDoArquivo, painelEmDia } from '../plugin/src/painel/arquivo.ts';
import { lerSituacao } from '../plugin/src/painel/dados.ts';
import { ABAS, ARQUIVO_DA_ABA, atualizadoEm, COMO_O_ARQUIVO_SE_ATUALIZA, COPIA_PARA_ENVIAR, CSP_DA_FOTO, linhaAoVivo, NA_RECARGA, paginaDaSituacao, RECARGA_DO_ARQUIVO_S, SO_DE_CONSULTA, type Aba } from '../plugin/src/painel/pagina.ts';
import { abrirPasta } from '../plugin/src/projeto.ts';
import { evidenciaDeTeste } from './apoio.ts';

const partes = {
  versao: 1 as const,
  areas: [
    { nome: 'notas', titulo: 'Notas', atores: ['aluno'] },
    { nome: 'mensalidades', titulo: 'Mensalidades', atores: ['aluno'] },
  ],
  partes: [
    { id: 'rota notas', tipo: 'rota', nome: 'GET /notas/:id', area: 'notas' },
    { id: 'rota boletim', tipo: 'rota', nome: 'GET /boletim/:id', area: 'notas' },
    { id: 'rota comprovante', tipo: 'rota', nome: 'POST /mensalidades/comprovante', area: 'mensalidades' },
    { id: 'rota recibo', tipo: 'rota', nome: 'GET /mensalidades/recibo/:id', area: 'mensalidades' },
  ],
};

/** Um projeto inventado (uma escola), sem git. */
function projeto() {
  const raiz = mkdtempSync(join(tmpdir(), 'ronda-arquivo-'));
  const rondaDir = join(raiz, '.ronda');
  const dados = join(rondaDir, 'dados');
  mkdirSync(dados, { recursive: true });
  writeFileSync(join(rondaDir, 'partes.json'), JSON.stringify(partes));
  writeFileSync(join(rondaDir, 'negocio.json'), JSON.stringify({ versao: 1, atores: [{ id: 'aluno', nome: 'Aluno', pode: [], nao_pode: [] }], valores: [], regras: [{ id: 'R-1', texto: 'Um aluno nunca vê a nota de outro aluno.', areas: ['notas'], estado: 'nao-testada' }] }));
  const files = { findings: join(dados, 'achados.json'), locks: join(dados, 'travas') };
  const saida: string[] = [];
  const erros: string[] = [];
  /** Roda o comando pelo CLI, como o Claude da pessoa roda, e devolve o código de saída. */
  const ronda = (...a: string[]): number => rodar([...a, '--projeto', raiz], (t) => saida.push(t), (t) => erros.push(t)) as number;
  const cli = (...a: string[]): void => assert.equal(ronda(...a), 0, `${a.join(' ')}: ${[...erros, ...saida.slice(-4)].join('\n')}`);
  return {
    raiz,
    dados,
    files,
    pasta: abrirPasta(raiz),
    saida,
    erros,
    ronda,
    cli,
    html: (aba: Aba = 'painel') => readFileSync(arquivoDaAba(dados, aba), 'utf8'),
    /** O estado dos três arquivos do painel: muda se qualquer um for regravado. */
    gravados: () => ABAS.map((a) => statSync(arquivoDaAba(dados, a.id)).mtimeMs).join(' '),
    comprovada: (parte: string, area: string, titulo: string) => addFinding({ target: parte, area, attacker: 'aluno', danger: 'alto', nivel: 'comprovada', evidencias: [evidenciaDeTeste(files, { parte })], texto: { titulo } }, files).id,
    peloCodigo: (parte: string, area: string, titulo: string) => addFinding({ target: parte, area, attacker: 'aluno', danger: 'alto', nivel: 'confirmada pelo código', prova: 'a consulta filtra só pelo número, sem o dono', texto: { titulo } }, files).id,
    leitura: (id: string, corpo: unknown) => {
      const f = join(mkdtempSync(join(tmpdir(), 'ronda-leitura-')), `${id}.json`);
      writeFileSync(f, JSON.stringify(corpo));
      cli('conexao', 'grava', id, '--arquivo', f);
    },
  };
}

/** O projeto com algo em cada aba: uma aberta da inspeção, uma aberta que veio de uma conexão e uma fechada. */
function completo() {
  const p = projeto();
  const nota = p.comprovada('rota notas', 'notas', 'Um aluno vê a nota de outro aluno');
  const biblioteca = p.peloCodigo('rota comprovante', 'mensalidades', 'O comprovante enviado passa por uma biblioteca com falha conhecida');
  const boletim = p.comprovada('rota boletim', 'notas', 'Um aluno vê o boletim de outro aluno');
  p.cli('achado', 'muda', boletim, '--estado', 'fechado', '--evidencia', evidenciaDeTeste(p.files, { parte: 'rota boletim', veredito: 'protegido', achado: boletim }), '--nota', 'A comprovação refeita foi recusada.', '--sem-teste', 'o projeto ainda não tem testes');
  p.leitura('auditoria-de-pacotes', { fonte: 'a auditoria do gerenciador de pacotes', alertas: [{ pacote: 'leitor-de-imagem', versao: '2.1.0', id: 'GHSA-xxxx-yyyy-zzzz', escopo: 'producao', alcance: 'alcanca', parte: 'rota comprovante', achado: biblioteca }] });
  return { ...p, nota, biblioteca, boletim };
}

const AGORA = new Date('2026-12-10T17:32:00Z');
const semHora = (h: string) => h.replace(/Atualizado em [^<]+/, '').replace(/Gerado pelo Ronda[^<]+/, '');
const ACHADO_NOVO = ['achado', 'novo', '--parte', 'rota notas', '--area', 'notas', '--ator', 'aluno', '--perigo', 'alto', '--nivel', 'confirmada', '--titulo', 'Um aluno vê a nota de outro aluno', '--prova', 'a consulta filtra só pelo número, sem o dono'];

// ---------------------------------------------------------------------------------------------------------
// A recarga e a política de conteúdo

test('a recarga sozinha: os três arquivos do painel trazem o <meta refresh> de 5 minutos para si mesmos, sem script e com a política de conteúdo igual', () => {
  // A política do arquivo, letra por letra: a recarga não pediu nada a ela.
  assert.equal(CSP_DA_FOTO, "default-src 'none'; style-src 'unsafe-inline'; script-src 'none'; img-src data:");
  assert.equal(RECARGA_DO_ARQUIVO_S, 300);
  const p = completo();
  gravarPainel(p.pasta, { semGit: true, agora: AGORA });
  assert.deepEqual(readdirSync(p.dados).filter((f) => f.endsWith('.html')).sort(), ['situacao-conexoes.html', 'situacao-fechadas.html', 'situacao.html']);
  for (const a of ABAS) {
    const html = p.html(a.id);
    // Uma recarga só, de 300 segundos, apontando para o próprio arquivo e sem # (com # o navegador não recarrega).
    assert.deepEqual([...html.matchAll(/<meta http-equiv="refresh"[^>]*>/g)].map((m) => m[0]), [`<meta http-equiv="refresh" content="300; url=${ARQUIVO_DA_ABA[a.id]}">`], a.id);
    assert.equal(html.split('http-equiv="Content-Security-Policy"').length - 1, 1);
    assert.ok(html.includes(`<meta http-equiv="Content-Security-Policy" content="${CSP_DA_FOTO}">`), a.id);
    // Nenhuma tag de script, nenhum manipulador, nada de fora.
    assert.doesNotMatch(html, /<script|<link|<iframe|<object|<embed|<form|<input|onclick|onload|javascript:|@import|url\(/i, a.id);
    assert.ok(html.includes(COMO_O_ARQUIVO_SE_ATUALIZA), a.id);
  }
  assert.equal(COMO_O_ARQUIVO_SE_ATUALIZA, 'recarrega sozinha a cada 5 minutos');
  // O painel ao vivo não leva a recarga (quem o atualiza é o script dele); a cópia para enviar, também não.
  const s = lerSituacao(p.pasta, { semGit: true, agora: AGORA });
  assert.doesNotMatch(paginaDaSituacao(s, '', { script: 'painel.js' }), /http-equiv="refresh"/);
  assert.doesNotMatch(paginaDaSituacao(s), /http-equiv="refresh"/);
});

test('cada aba é um arquivo: cada um mostra a sua seção, os links das abas trocam de arquivo e o link para o que está em outra aba leva ao arquivo dela', () => {
  const p = completo();
  gravarPainel(p.pasta, { semGit: true, agora: AGORA });
  const paginas = Object.fromEntries(ABAS.map((a) => [a.id, p.html(a.id)])) as Record<Aba, string>;
  const ids = (h: string) => new Set([...h.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]!));
  let comArquivo = 0;
  for (const a of ABAS) {
    const html = paginas[a.id];
    // O conteúdo diz de que aba é o arquivo: é por ele que o CSS mostra a seção (não pelo # do endereço).
    assert.ok(html.includes(`<div class="conteudo" id="conteudo" data-aba="${a.id}">`), a.id);
    // A barra: três links, cada um para o arquivo da aba, e a aba aberta marcada para o leitor de tela.
    const barra = /<nav class="abas".*?<\/nav>/s.exec(html)?.[0] ?? '';
    assert.deepEqual(
      [...barra.matchAll(/<a class="aba" href="([^"]+)" data-aba="(\w+)"( aria-current="page")?>/g)].map((m) => [m[1], m[2], Boolean(m[3])]),
      ABAS.map((x) => [ARQUIVO_DA_ABA[x.id], x.id, x.id === a.id]),
    );
    // Nenhum link deixa a pessoa numa aba pelo # (a recarga a tiraria de lá): link de aba é link de arquivo.
    assert.doesNotMatch(html, /href="#(painel|conexoes|fechadas)"/, a.id);
    // Todo link tem destino: o # de um link está no arquivo para onde ele leva, na seção que aquele arquivo mostra.
    for (const m of html.matchAll(/href="([^"#]*)#([^"]+)"/g)) {
      const [arquivo, id] = [m[1]!, m[2]!];
      const destino = arquivo === '' ? a.id : (Object.keys(ARQUIVO_DA_ABA) as Aba[]).find((x) => ARQUIVO_DA_ABA[x] === arquivo);
      assert.ok(destino, `${a.id}: ${arquivo} não é arquivo do painel`);
      assert.ok(arquivo === '' || destino !== a.id, `${a.id}: o link para a própria aba não precisa do arquivo (${arquivo}#${id})`);
      const secao = new RegExp(`<section class="secao[^"]*" id="${destino}".*?(?=<section class="secao|<footer)`, 's').exec(paginas[destino!])?.[0] ?? '';
      assert.ok(ids(secao).has(id), `${a.id}: ${arquivo}#${id} não está na aba ${destino}`);
      if (arquivo) comArquivo++;
    }
  }
  assert.ok(comArquivo >= 2, String(comArquivo));
  // A vulnerabilidade que veio de uma conexão: na aba Painel, a linha da área leva ao cartão no arquivo da aba Conexões.
  assert.ok(paginas.painel.includes(`<a class="da-conexao" href="situacao-conexoes.html#achado-${p.biblioteca}"`));
  assert.ok(paginas.conexoes.includes(`<details class="item" id="achado-${p.biblioteca}"`));
  // O resumo das fechadas na aba Painel leva ao arquivo da aba Fechadas.
  assert.ok(paginas.painel.includes('<a class="resumo" href="situacao-fechadas.html" data-id="resumo:fechadas">'));
  // Fora os links, a barra e a recarga, os três arquivos têm o mesmo conteúdo inteiro (as três seções).
  for (const a of ABAS) for (const x of ABAS) assert.match(paginas[a.id], new RegExp(`<section class="secao[^"]*" id="${x.id}"`), `${a.id} sem a seção ${x.id}`);
  // O CSS mostra a seção pelo arquivo, sem depender de `:has()` nem do alvo do endereço.
  const css = /<style>(.*?)<\/style>/s.exec(paginas.painel)?.[1] ?? '';
  assert.ok(css.includes('.conteudo[data-aba] > .secao { display:none; }'));
  assert.ok(css.includes('.conteudo[data-aba="painel"] > #painel, .conteudo[data-aba="conexoes"] > #conexoes, .conteudo[data-aba="fechadas"] > #fechadas { display:flex; }'));
});

// ---------------------------------------------------------------------------------------------------------
// "Atualizado em"

test('"Atualizado em <data e hora>" no topo: no arquivo é a hora em que ele foi gravado; ao vivo, a da última leitura do ar', () => {
  const p = completo();
  const dois = (n: number) => String(n).padStart(2, '0');
  const esperado = `Atualizado em ${dois(AGORA.getDate())}/${dois(AGORA.getMonth() + 1)}/${AGORA.getFullYear()} às ${dois(AGORA.getHours())}:${dois(AGORA.getMinutes())}`;
  assert.equal(atualizadoEm(AGORA.toISOString()), esperado);
  assert.match(esperado, /^Atualizado em \d\d\/\d\d\/\d{4} às \d\d:\d\d$/);
  gravarPainel(p.pasta, { semGit: true, agora: AGORA });
  for (const a of ABAS) {
    const html = p.html(a.id);
    // No topo: dentro do cabeçalho, logo abaixo do nome do projeto e antes das abas.
    const cabecalho = /<header>(.*?)<\/header>/s.exec(html)?.[1] ?? '';
    assert.ok(cabecalho.includes(`<p class="pequeno atualizado" data-id="atualizado">${esperado} · ${COMO_O_ARQUIVO_SE_ATUALIZA} · `), a.id);
    assert.ok(html.indexOf(esperado) < html.indexOf('<nav class="abas"'));
  }
  assert.equal(lerGravacao(p.dados)?.gravado_em, AGORA.toISOString());
  // Ao vivo: a linha que o painel mostra depois de buscar o ar.
  const s = lerSituacao(p.pasta, { semGit: true, agora: AGORA });
  const noAr = { ...s, ar: { frase: 'Reflete o que está no ar: a branch main.', codigo: { origem: 'producao' } as never }, atualizacao: { em: '2026-12-10T14:05:00Z' } };
  assert.deepEqual(linhaAoVivo(noAr), { texto: `Reflete o que está no ar · ${atualizadoEm('2026-12-10T14:05:00Z')}`, erro: false });
  // A cópia para enviar também diz de quando é, e que não se atualiza sozinha.
  assert.ok(paginaDaSituacao(s).includes(`<p class="pequeno atualizado" data-id="atualizado">${esperado} · ${COPIA_PARA_ENVIAR} · `));
});

test('o topo de toda aba é uma linha só e discreta (quando foi atualizado e que recarrega sozinha); o resto que o topo dizia está no rodapé', () => {
  const p = completo();
  gravarPainel(p.pasta, { semGit: true, agora: AGORA });
  const rodape = (html: string) => /<footer class="pequeno">(.*?)<\/footer>/s.exec(html)?.[1] ?? '';
  const frente = (html: string) => html.slice(html.indexOf('<body>'), html.indexOf('<footer'));
  for (const a of ABAS) {
    const html = p.html(a.id);
    // No cabeçalho, o nome do projeto e a linha: nada mais. Sem caixa de destaque.
    const cabecalho = (/<header>(.*?)<\/header>/s.exec(html)?.[1] ?? '').trim();
    assert.match(cabecalho, /^<h1>[^<]+<\/h1>\s*<p class="pequeno atualizado" data-id="atualizado">Atualizado em \d\d\/\d\d\/\d{4} às \d\d:\d\d · recarrega sozinha a cada 5 minutos · (Última inspeção em \d\d\/\d\d\/\d{4}|Ainda sem inspeção)<\/p>$/, a.id);
    assert.doesNotMatch(html, /class="foto"|\.foto\s*\{/, a.id);
    // O que saiu da frente: que o painel é só de consulta, que os cartões abertos se fecham na recarga e a dica do
    // painel ao vivo. Estão no rodapé, em letra pequena, uma vez só.
    for (const t of [SO_DE_CONSULTA, NA_RECARGA]) {
      assert.ok(!frente(html).includes(t), `${a.id}: ${t}`);
      assert.equal(rodape(html).split(t).length - 1, 1, `${a.id}: ${t}`);
    }
    assert.doesNotMatch(frente(html), /só de consulta|cartões abertos se fecham|ao vivo, peça|continua na mesma aba/, a.id);
  }
  assert.equal(SO_DE_CONSULTA, 'Este painel é só de consulta: as correções e as inspeções são feitas pelo Claude Code.');
  assert.equal(NA_RECARGA, 'Na recarga, os cartões abertos se fecham. Para acompanhar uma inspeção ao vivo, peça ao Claude “abre o painel do Ronda ao vivo”.');
  // "Reflete o que está no ar (lido em, publicado em)" também sai da frente: é o caso de sempre, e fica no rodapé,
  // com o "de onde vem". No topo só fica o aviso de quando o painel NÃO reflete o que está no ar.
  const s = lerSituacao(p.pasta, { semGit: true, agora: AGORA });
  const noAr = { ...s, ar: { frase: 'Reflete o que está no ar: a branch main.', codigo: { origem: 'producao', lido_em: '2026-12-10T14:05:00Z' } as never, publicadoEm: '2026-12-03' } };
  for (const aba of ABAS) {
    const html = paginaDaSituacao(noAr, '', undefined, aba.id);
    assert.doesNotMatch(frente(html), /Reflete o que está no ar|class="topo"|data-id="no-ar"/, aba.id);
    assert.match(rodape(html), /<div class="ar" data-id="no-ar">Reflete o que está no ar \(lido em 10\/12\/2026 \d\d:\d\d, publicado em 03\/12\/2026\)\. <details class="de-onde"><summary>de onde vem<\/summary>Reflete o que está no ar: a branch main\.<\/details><\/div>/, aba.id);
  }
  const foraDoAr = p.html('conexoes');
  assert.match(frente(foraDoAr), /<div class="topo">\s*<p class="ar" data-id="no-ar">[^<]+<\/p>\s*<\/div>/);
  assert.doesNotMatch(rodape(foraDoAr), /data-id="no-ar"/);
  // Ao vivo, o mesmo enxugamento: a linha do topo é a do próprio painel ao vivo, a última inspeção vem logo abaixo, e o
  // rodapé leva a versão publicada e o "só de consulta" (sem falar de recarga: quem atualiza é o script).
  const aoVivo = paginaDaSituacao(noAr, '', { script: 'painel.js' });
  assert.match(frente(aoVivo), /<div class="topo">\s*<p class="pequeno">(Última inspeção em \d\d\/\d\d\/\d{4}|Ainda sem inspeção)<\/p>\s*<\/div>/);
  assert.doesNotMatch(frente(aoVivo), /só de consulta|data-id="no-ar"|data-id="atualizado"/);
  assert.ok(rodape(aoVivo).includes('<div class="ar" data-id="no-ar">Versão publicada em 03/12/2026. <details class="de-onde"><summary>de onde vem</summary>') && rodape(aoVivo).includes(SO_DE_CONSULTA) && !aoVivo.includes(NA_RECARGA));
});

// ---------------------------------------------------------------------------------------------------------
// O arquivo em dia

test('o comando que muda um dado deixa o arquivo em dia, sem ninguém pedir; o que não muda não regrava', () => {
  const p = projeto();
  // Antes do primeiro comando não há painel; o primeiro comando que grava um dado já o deixa pronto.
  assert.equal(existsSync(arquivoDaAba(p.dados, 'painel')), false);
  p.cli(...ACHADO_NOVO);
  assert.match(p.html(), /Um aluno vê a nota de outro aluno/);
  assert.match(p.html(), /<b>1<\/b><span>confirmada pelo código, sem teste ao vivo<\/span>/);
  assert.equal(lerGravacao(p.dados)?.ronda, versao());
  assert.equal(lerGravacao(p.dados)?.marca, marcaDosDados(p.pasta.rondaDir));
  const f = /F-\d+/.exec(p.saida.join('\n'))![0];

  // Os comandos que só leem não regravam nada: os três arquivos e a anotação da gravação ficam como estavam.
  const antes = { gravados: p.gravados(), html: p.html(), anotacao: readFileSync(arquivoDaGravacao(p.dados), 'utf8'), montagens: montagensDoArquivo() };
  for (const c of [['achado', 'ver'], ['rodada', 'ver'], ['conexao', 'ver'], ['autorizar', 'ver'], ['partes', 'ver'], ['pendencia', 'lista'], ['conta', 'lista']]) p.ronda(...c);
  assert.equal(p.gravados(), antes.gravados);
  assert.equal(p.html(), antes.html);
  assert.equal(readFileSync(arquivoDaGravacao(p.dados), 'utf8'), antes.anotacao);
  assert.equal(montagensDoArquivo(), antes.montagens, 'um comando que só lê montou o painel');

  // Cada tipo de comando que muda o que o painel mostra: o arquivo acompanha.
  assert.match(p.html(), /Autorize as comprovações/);
  p.cli('autorizar', '--por', 'a dona da escola, na conversa');
  assert.doesNotMatch(p.html(), /Autorize as comprovações/);
  p.cli('achado', 'muda', f, '--nota', 'a gravidade é do negócio', '--perigo', 'critico');
  assert.match(p.html(), /<span class="sev s-critico">Crítica<\/span>/);
  p.cli('conexao', 'desligada', 'alertas-de-biblioteca', 'alertas-de-segredo', '--motivo', 'os alertas não estão ligados no repositório');
  assert.match(p.html('conexoes'), /os alertas não estão ligados no repositório/);
  p.cli('conta', 'nova', '--email', 'ronda-1@teste.example', '--area', 'notas', '--ator', 'aluno', '--onde', 'local');
  assert.match(p.html(), /ronda-1@teste\.example/);
  p.cli('pendencia', 'nova', '--titulo', 'O professor pode ver a mensalidade do aluno?', '--tipo', 'decisao');
  assert.match(p.html(), /1 decisão do seu negócio espera você/);
  p.cli('rodada', 'abrir', '--area', 'notas');
  assert.match(p.html(), /Inspeção em andamento desde/);
  p.cli('rodada', 'olhei', '--parte', 'rota boletim', '--resultado', 'sem-vulnerabilidade', '--nota', 'filtra pelo dono');
  assert.match(p.html(), /1 de 2 partes conferidas/);
  // A vulnerabilidade aceita (fica aberta de propósito, com o motivo) sai do placar.
  p.cli('achado', 'muda', f, '--estado', 'aceito', '--nota', 'a escola decidiu assim', '--motivo', 'as notas são públicas no mural da escola');
  assert.match(p.html(), /<b>0<\/b><span>confirmadas pelo código, sem teste ao vivo<\/span>/);
});

test('uma regravação por comando, no fim dele: o comando que mexe em várias coisas monta o painel uma vez só', () => {
  const p = projeto();
  p.cli('autorizar', '--por', 'a dona da escola');
  let antes = montagensDoArquivo();
  // Quatro conexões marcadas num comando só.
  p.cli('conexao', 'desligada', 'alertas-de-biblioteca', 'alertas-de-segredo', 'provedor', 'historico-do-git', '--motivo', 'ainda não foram ligadas');
  assert.equal(montagensDoArquivo() - antes, 1);
  // Várias partes registradas num comando só.
  p.cli('rodada', 'abrir', '--area', 'notas');
  const olhadas = join(p.raiz, 'olhadas.json');
  writeFileSync(olhadas, JSON.stringify(partes.partes.filter((x) => x.area === 'notas').map((x) => ({ parte: x.id, resultado: 'sem-vulnerabilidade', nota: 'filtra pelo dono' }))));
  antes = montagensDoArquivo();
  p.cli('rodada', 'olhei', '--arquivo', olhadas);
  assert.equal(montagensDoArquivo() - antes, 1);
  assert.match(p.html(), /2 de 2 partes conferidas/);
  // O comando chamado do jeito errado não gravou nada: nem confere o painel.
  antes = montagensDoArquivo();
  assert.equal(p.ronda('achado', 'novo'), 2);
  assert.equal(p.ronda('rodada', 'inventado'), 2);
  assert.equal(montagensDoArquivo(), antes);
});

test('o painel em dia: grava quando a página muda, não regrava quando ela seria a mesma, e a hora é sempre a da última gravação', () => {
  const p = completo();
  const o = { semGit: true, versao: 'ronda 1.19.0' };
  const t1 = new Date('2026-12-10T14:00:00Z');
  const t2 = new Date('2026-12-10T15:30:00Z');
  const t3 = new Date('2026-12-10T16:45:00Z');
  gravarPainel(p.pasta, { ...o, agora: t1 });
  assert.ok(p.html().includes(atualizadoEm(t1.toISOString())));
  // Nada mudou: alguns `stat`, e nada é montado nem gravado.
  let antes = { gravados: p.gravados(), montagens: montagensDoArquivo() };
  assert.equal(painelEmDia(p.pasta, { ...o, agora: t2 }), 'em-dia');
  assert.equal(montagensDoArquivo(), antes.montagens);
  assert.equal(p.gravados(), antes.gravados);
  // Um arquivo de dados foi regravado com o mesmo conteúdo: a página seria a mesma, então o arquivo fica, com a hora
  // dele (que continua verdadeira: é quando ele foi gravado). Só a marca anda, e o comando seguinte nem monta.
  utimesSync(p.files.findings, t2, t2);
  assert.equal(painelEmDia(p.pasta, { ...o, agora: t2 }), 'igual');
  assert.equal(p.gravados(), antes.gravados);
  assert.ok(p.html().includes(atualizadoEm(t1.toISOString())) && !p.html().includes(atualizadoEm(t2.toISOString())));
  assert.equal(lerGravacao(p.dados)?.gravado_em, t1.toISOString());
  antes = { gravados: p.gravados(), montagens: montagensDoArquivo() };
  assert.equal(painelEmDia(p.pasta, { ...o, agora: t2 }), 'em-dia');
  assert.equal(montagensDoArquivo(), antes.montagens);
  // Um dado mudou de verdade: os três arquivos são regravados e a hora passa a ser a desta gravação.
  p.peloCodigo('rota recibo', 'mensalidades', 'Um aluno baixa o recibo de outro aluno');
  assert.equal(painelEmDia(p.pasta, { ...o, agora: t2 }), 'gravou');
  for (const a of ABAS) {
    assert.ok(p.html(a.id).includes(atualizadoEm(t2.toISOString())), a.id);
    assert.match(p.html(a.id), /Um aluno baixa o recibo de outro aluno/);
  }
  assert.equal(lerGravacao(p.dados)?.gravado_em, t2.toISOString());
  // Quem pede o painel (situacao, painel, atualizar) grava sempre: a hora anda mesmo sem nada novo, e só a hora muda.
  const html2 = p.html();
  assert.equal(runSituacao(p.raiz, { ...o, agora: t3 }, () => undefined), 0);
  assert.ok(p.html().includes(atualizadoEm(t3.toISOString())));
  assert.equal(semHora(p.html()), semHora(html2));
  assert.equal(painelEmDia(p.pasta, { ...o, agora: t3 }), 'em-dia');
  // Outra versão do Ronda gravou o arquivo: a desta regrava, para a página não ficar com o desenho de antes.
  assert.equal(painelEmDia(p.pasta, { semGit: true, versao: 'ronda 1.20.0', agora: t3 }), 'gravou');
  assert.match(p.html(), /Gerado pelo Ronda 1\.20\.0/);
  // Um dos três arquivos sumiu: o próximo comando grava de novo.
  rmSync(arquivoDaAba(p.dados, 'fechadas'));
  assert.equal(painelEmDia(p.pasta, { semGit: true, versao: 'ronda 1.20.0', agora: t3 }), 'gravou');
  assert.ok(existsSync(arquivoDaAba(p.dados, 'fechadas')));
});

test('o que não aparece no painel não o regrava: o aprendizado e o aviso da abertura da sessão', () => {
  const p = completo();
  p.cli('achado', 'ver');
  const antes = { gravados: p.gravados(), montagens: montagensDoArquivo(), marca: marcaDosDados(p.pasta.rondaDir) };
  p.cli('aprendi', '--tipo', 'negocio', '--texto', 'O responsável paga a mensalidade, não o aluno.');
  writeFileSync(join(p.dados, 'aviso.json'), '{"versao":1}');
  p.cli('achado', 'ver');
  assert.equal(marcaDosDados(p.pasta.rondaDir), antes.marca);
  assert.equal(montagensDoArquivo(), antes.montagens);
  assert.equal(p.gravados(), antes.gravados);
});

test('a falha ao regravar o painel não derruba o comando: o dado fica salvo, sai um aviso curto, e o próximo comando acerta o arquivo', () => {
  const p = projeto();
  p.cli('autorizar', '--por', 'a dona da escola');
  const antes = p.html();
  // Algo impede a gravação do arquivo (aqui, uma pasta no lugar do arquivo que a gravação escreve ao lado).
  const estorvo = `${arquivoDaAba(p.dados, 'fechadas')}.${process.pid}.tmp`;
  mkdirSync(estorvo);
  p.erros.length = 0;
  const codigo = p.ronda(...ACHADO_NOVO);
  // O comando deu certo e o dado está salvo.
  assert.equal(codigo, 0, p.erros.join('\n'));
  assert.match(readFileSync(p.files.findings, 'utf8'), /Um aluno vê a nota de outro aluno/);
  // Um aviso só, curto, que diz o que aconteceu e o que fazer.
  assert.equal(p.erros.length, 1, p.erros.join('\n'));
  assert.match(p.erros[0]!, /^Aviso: o comando gravou o que tinha de gravar, mas o arquivo do painel não foi regravado \(.+\)\. O próximo comando tenta de novo; para tentar agora: situacao\.$/);
  assert.ok(p.erros[0]!.length < 400, p.erros[0]);
  assert.equal(p.html(), antes);
  // Passado o estorvo, o próximo comando (mesmo um que só lê) deixa o arquivo em dia.
  rmSync(estorvo, { recursive: true });
  p.cli('achado', 'ver');
  assert.match(p.html(), /Um aluno vê a nota de outro aluno/);
});

test('sem nada do Ronda no projeto, nenhum comando cria painel; e todo comando está numa das duas listas', () => {
  const raiz = mkdtempSync(join(tmpdir(), 'ronda-vazio-'));
  assert.equal(painelEmDia(abrirPasta(raiz)), 'sem-dados');
  rodar(['negocio', 'ver', '--projeto', raiz], () => undefined, () => undefined);
  rodar(['mudou', '--projeto', raiz], () => undefined, () => undefined);
  assert.equal(existsSync(join(raiz, '.ronda', 'dados')), false);
  // Todo comando do CLI ou mantém o painel em dia no fim, ou está na lista dos que não mexem nele, nunca nas duas.
  for (const c of Object.keys(COMANDOS)) assert.equal(MANTEM_O_PAINEL.has(c) !== NAO_MEXEM_NO_PAINEL.has(c), true, c);
  assert.deepEqual([...MANTEM_O_PAINEL, ...NAO_MEXEM_NO_PAINEL].filter((c) => !(c in COMANDOS)), []);
  // Os que gravam o painel eles mesmos, os que não têm projeto e o aviso ficam de fora.
  for (const c of ['situacao', 'painel', 'atualizar', 'aviso', 'ajuda', 'versao']) assert.ok(NAO_MEXEM_NO_PAINEL.has(c), c);
});

// ---------------------------------------------------------------------------------------------------------
// O que roda sozinho (regra 10)

test('o aviso da abertura da sessão não regrava o painel: só escreve o aviso.json, e o comando `aviso` também não mexe no painel', () => {
  const p = completo();
  p.cli('achado', 'ver');
  const antes = { gravados: p.gravados(), anotacao: readFileSync(arquivoDaGravacao(p.dados), 'utf8'), montagens: montagensDoArquivo() };
  const arquivos = () => readdirSync(p.dados).filter((f) => f !== 'travas').sort();
  const lista = arquivos();
  avisoDaSessao({ projeto: p.raiz, env: {} });
  for (const sub of ['ver', 'desligar', 'ligar']) assert.equal(p.ronda('aviso', sub), 0);
  assert.equal(p.gravados(), antes.gravados);
  assert.equal(readFileSync(arquivoDaGravacao(p.dados), 'utf8'), antes.anotacao);
  assert.equal(montagensDoArquivo(), antes.montagens);
  // O único arquivo novo que pode aparecer é o do aviso.
  assert.deepEqual(arquivos().filter((f) => !lista.includes(f) && f !== 'aviso.json'), []);
  // O código do gancho e do aviso não conhece o arquivo do painel.
  const plugin = join(import.meta.dirname, '..', 'plugin');
  for (const f of [join(plugin, 'hooks', 'aviso.mjs'), join(plugin, 'src', 'aviso.ts')]) assert.doesNotMatch(readFileSync(f, 'utf8'), /painel\/arquivo|gravarPainel|painelEmDia|situacao\.html/, f);
});

// ---------------------------------------------------------------------------------------------------------
// Abrir o painel

test('"abrir o painel" é gravar o arquivo e abri-lo: sem servidor, e sem abrir nada com --sem-abrir', () => {
  const p = completo();
  const abertos: string[] = [];
  const linhas: string[] = [];
  const t = new Date('2026-12-10T18:00:00Z');
  assert.equal(runSituacao(p.raiz, { abrir: true, abridor: (a) => abertos.push(a), semGit: true, agora: t }, (l) => linhas.push(l)), 0);
  // Abriu o arquivo da primeira aba (um caminho desta máquina, não um endereço de servidor), já regravado.
  assert.deepEqual(abertos, [arquivoDaAba(p.dados, 'painel')]);
  assert.ok(p.html().includes(atualizadoEm(t.toISOString())));
  assert.match(linhas[0]!, /^2 vulnerabilidades abertas \(1 comprovada ao vivo, 1 confirmada pelo código\), 0 suspeitas\./);
  assert.ok(linhas.includes(`Painel: ${arquivoDaAba(p.dados, 'painel')}`));
  assert.ok(linhas.some((l) => /recarrega sozinha a cada 5 minutos/.test(l) && /painel --ao-vivo/.test(l)));
  assert.equal(existsSync(join(p.dados, 'painel.json')), false, 'abrir o painel subiu o servidor ao vivo');
  // --sem-abrir (ou RONDA_SEM_ABRIR=1): grava e não abre.
  abertos.length = 0;
  linhas.length = 0;
  const t2 = new Date('2026-12-10T19:00:00Z');
  assert.equal(runSituacao(p.raiz, { abrir: true, semAbrir: true, abridor: (a) => abertos.push(a), semGit: true, agora: t2 }, (l) => linhas.push(l)), 0);
  assert.deepEqual(abertos, []);
  assert.ok(p.html().includes(atualizadoEm(t2.toISOString())));
  assert.ok(linhas.some((l) => /não abri o navegador nesta máquina/.test(l)));
  // Pelo CLI: o `painel` termina na hora (não espera servidor nenhum) e respeita a variável.
  const env = process.env.RONDA_SEM_ABRIR;
  process.env.RONDA_SEM_ABRIR = '1';
  try {
    p.saida.length = 0;
    assert.equal(rodar(['painel', '--projeto', p.raiz], (l) => p.saida.push(l), (l) => p.erros.push(l)), 0);
    assert.ok(p.saida.some((l) => /não abri o navegador nesta máquina/.test(l)), p.saida.join('\n'));
    assert.equal(rodar(['situacao', '--abrir', '--projeto', p.raiz], () => undefined, () => undefined), 0);
    assert.equal(existsSync(join(p.dados, 'painel.json')), false);
    assert.equal(rodar(['painel', 'inventado', '--projeto', p.raiz], () => undefined, () => undefined), 2);
  } finally {
    if (env === undefined) delete process.env.RONDA_SEM_ABRIR;
    else process.env.RONDA_SEM_ABRIR = env;
  }
});

test('a cópia para enviar: um arquivo só, com as três abas dentro, sem recarga, feita só a pedido', () => {
  const p = completo();
  const linhas: string[] = [];
  assert.equal(runSituacao(p.raiz, { semGit: true, agora: AGORA }, (l) => linhas.push(l)), 0);
  assert.equal(existsSync(arquivoParaEnviar(p.dados)), false);
  assert.ok(linhas.some((l) => /situacao --para-enviar/.test(l)));
  linhas.length = 0;
  assert.equal(runSituacao(p.raiz, { semGit: true, agora: AGORA, paraEnviar: true }, (l) => linhas.push(l)), 0);
  assert.ok(linhas.some((l) => l.includes(arquivoParaEnviar(p.dados))));
  const copia = readFileSync(arquivoParaEnviar(p.dados), 'utf8');
  // As abas são do endereço (#conexoes), dentro do próprio arquivo: nenhum link para outro arquivo.
  assert.doesNotMatch(copia, /href="situacao/);
  assert.match(copia, /<a class="aba" href="#conexoes" data-aba="conexoes">/);
  assert.doesNotMatch(copia, /http-equiv="refresh"|<script/);
  assert.ok(copia.includes(COPIA_PARA_ENVIAR));
  // Ela não conta como dado: o painel segue em dia depois de gravada.
  assert.equal(painelEmDia(p.pasta, { semGit: true }), 'em-dia');
});
