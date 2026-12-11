// A memória do que o git respondeu (1.19.1): .ronda/dados/producao/leitura-do-git.json. Num repositório grande, cada
// processo do git custa décimos de segundo e o painel é montado no fim de todo comando que muda dado. O que estes
// testes seguram:
//   - com o commit de produção e o HEAD parados, a montagem seguinte abre um processo do git (o que confere o HEAD) e
//     mais nenhum, e não lê esquema nenhum do disco;
//   - mudou o HEAD ou o commit de produção, a memória é descartada e tudo é relido;
//   - o painel sai idêntico com a memória e sem ela, em todos esses momentos;
//   - arquivo estragado, de formato antigo ou de outro projeto é ignorado sem derrubar o comando;
//   - o arquivo fica fora da marca dos dados: o painel não regrava por causa dele;
//   - o que o git não achou nunca é dado como certo: é perguntado de novo, no mesmo processo que confere o HEAD;
//   - a conta nova do que mudou (com índice) responde o mesmo que `tocaAArea`, arquivo por arquivo.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { addFinding, registrarCorrecao } from '../plugin/src/achados.ts';
import { rodar } from '../plugin/src/cli.ts';
import { gravarInspecao, registrarOlhadas } from '../plugin/src/cobertura.ts';
import { marcarConexoes } from '../plugin/src/conexoes.ts';
import { arquivoDaAba, gravarPainel, marcaDosDados, painelEmDia } from '../plugin/src/painel/arquivo.ts';
import { lerSituacao, type Situacao } from '../plugin/src/painel/dados.ts';
import { ABAS, paginaDaSituacao } from '../plugin/src/painel/pagina.ts';
import { ARQUIVO_DA_LEITURA_DO_GIT, ConsultasAoGit, gitDe, gravarCodigoLido, LeituraDoQueMudou, lerLeituraDoGit, pastasDaProducao, tocaAArea, VERSAO_DA_LEITURA_DO_GIT, type AreaParaConferir, type Git } from '../plugin/src/producao.ts';
import { abrirPasta, type Pasta } from '../plugin/src/projeto.ts';
import { Historia } from './apoio.ts';

const AGORA = new Date('2026-12-11T12:00:00Z');

const partes = {
  versao: 1 as const,
  areas: [
    { nome: 'notas', titulo: 'Notas' },
    { nome: 'mensalidades', titulo: 'Mensalidades' },
  ],
  partes: [
    { id: 'rota notas', tipo: 'rota', nome: 'GET /notas/:id', area: 'notas', onde: ['api/notas.ts'] },
    { id: 'rota boletim', tipo: 'rota', nome: 'GET /boletim/:id', area: 'notas', onde: ['api/boletim.ts'] },
    { id: 'tabela notas', tipo: 'tabela', nome: 'public.notas', area: 'notas' },
    { id: 'rota recibo', tipo: 'rota', nome: 'GET /recibo/:id', area: 'mensalidades', onde: ['api/recibo.ts'] },
    { id: 'tabela mensalidades', tipo: 'tabela', nome: 'public.mensalidades', area: 'mensalidades' },
  ],
};

interface Escola {
  h: Historia;
  p: Pasta;
  memoria: string;
  /** As marcas: a base, a ponta da main (o que está no ar) e o conserto que ainda não foi ao ar. */
  base: number;
  ar: number;
  pendente: number;
  /** Diz ao Ronda que o que está no ar é este commit (o que o `producao` faria depois do fetch). */
  noAr: (marca: number) => void;
}

/** Um projeto inventado (uma escola) com história no git: o ar andou depois da inspeção e há consertos a caminho. */
function escola(): Escola {
  const h = new Historia();
  const base = h.commit('main', undefined, {
    'api/notas.ts': 'export const notas = 1;\n',
    'api/boletim.ts': 'export const boletim = 1;\n',
    'api/recibo.ts': 'export const recibo = 1;\n',
    'banco/0001_base.sql': 'create table notas (id int);\ncreate table mensalidades (id int);\n',
  });
  const m2 = h.commit('main', base, { 'api/notas.ts': 'export const notas = 2;\n' });
  const m3 = h.commit('main', m2, { 'banco/0002_politica.sql': 'alter table public.mensalidades enable row level security;\n' });
  // Um conserto que entrou na main, e um que ainda está numa branch.
  const ar = h.commit('main', m3, { 'api/boletim.ts': 'export const boletim = 2; // confere o dono\n' });
  const pendente = h.commit('conserto', ar, { 'api/recibo.ts': 'export const recibo = 2; // confere o dono\n' });
  h.gravar();
  const p = abrirPasta(h.raiz);
  mkdirSync(p.dadosDir, { recursive: true });
  writeFileSync(join(p.rondaDir, 'partes.json'), JSON.stringify(partes));
  const noAr = (marca: number): void => {
    h.noAr(marca);
    gravarCodigoLido(p.dadosDir, { versao: 1, origem: 'producao', pasta: h.raiz, lido_em: '2026-12-11T10:00:00.000Z', remoto: 'origin', branch: 'main', commit: h.de(marca), curto: h.de(marca).slice(0, 7), data: '2026-12-11T09:00:00Z', forca: 'fraca', evidencia: 'teste', fetch: 'ok' });
  };
  noAr(ar);
  // As duas áreas foram inspecionadas na base, e as partes olhadas na mesma versão.
  for (const a of partes.areas) gravarInspecao(join(p.dadosDir, 'inspecoes'), { date: '2026-12-01T10:00:00.000Z', area: a.nome, scope: 'a área inteira', who: 'teste', commit: h.de(base) });
  assert.deepEqual(registrarOlhadas(partes.partes.map((x) => ({ parte: x.id, resultado: 'sem-vulnerabilidade', nota: 'conferida' })), partes, join(p.dadosDir, 'cobertura.json'), { versao: h.de(base).slice(0, 7) }), []);
  const files = { findings: join(p.dadosDir, 'achados.json'), locks: join(p.dadosDir, 'travas') };
  const achado = (parte: string, area: string, titulo: string, commit: string) => {
    const f = addFinding({ area, target: parte, attacker: 'aluno', danger: 'alto', nivel: 'confirmada pelo código', prova: 'a consulta filtra só pelo número, sem o dono', texto: { titulo } }, files);
    registrarCorrecao(f.id, commit, files, '2026-12-08');
  };
  achado('rota boletim', 'notas', 'Um aluno vê o boletim de outro aluno', h.de(ar));
  achado('rota recibo', 'mensalidades', 'Um aluno vê o recibo de outro aluno', h.de(pendente));
  return { h, p, memoria: pastasDaProducao(p.dadosDir).leituraDoGit, base, ar, pendente, noAr };
}

/** O git de verdade, contando os processos. */
function contado(raiz: string): { git: Git; processos: () => number } {
  const g = gitDe(raiz);
  let n = 0;
  return {
    git: (args, o) => {
      n++;
      return g(args, o);
    },
    processos: () => n,
  };
}

interface Montagem {
  s: Situacao;
  processos: number;
  reaproveitou: boolean;
}

/** Uma montagem do painel com a memória do projeto, dizendo quantos processos do git abriu e se reaproveitou. */
function montar(p: Pasta): Montagem {
  const g = contado(p.raiz);
  let reaproveitou = false;
  const s = lerSituacao(p, { agora: AGORA, git: g.git, aoConsultar: (c) => (reaproveitou = c.reaproveitou) });
  return { s, processos: g.processos(), reaproveitou };
}

/** A montagem sem a memória: pergunta tudo ao git e não grava nada. */
const semMemoria = (p: Pasta): Situacao => lerSituacao(p, { agora: AGORA, semMemoria: true });

/** O painel sai idêntico: a situação inteira e as três páginas, letra por letra. */
function mesmoPainel(com: Situacao, sem: Situacao, quando: string): void {
  assert.deepEqual(com, sem, quando);
  for (const a of ABAS) assert.equal(paginaDaSituacao(com, 'ronda teste', undefined, a.id), paginaDaSituacao(sem, 'ronda teste', undefined, a.id), `${quando}: ${a.id}`);
}

test('com o commit de produção e o HEAD parados, a montagem seguinte abre um processo do git e mostra o mesmo painel', () => {
  const e = escola();
  const esperado = semMemoria(e.p);
  // A montagem sem a memória não deixa arquivo nenhum.
  assert.ok(!existsSync(e.memoria));
  // O que o painel mostra, para o resto do teste valer: o ar andou depois da inspeção e um conserto espera a publicação.
  assert.equal(esperado.numeros.aguardandoPublicacao, 1);
  assert.deepEqual(esperado.areas.find((a) => a.nome === 'notas')?.desatualizada, ['api/boletim.ts', 'api/notas.ts']);
  assert.deepEqual(esperado.areas.find((a) => a.nome === 'mensalidades')?.desatualizada, ['banco/0002_politica.sql']);
  assert.deepEqual(esperado.conferido, { pct: 20, conferidas: 1, total: 5, puladas: 0, mudaram: 4, semVer: 0 });

  const primeira = montar(e.p);
  assert.equal(primeira.reaproveitou, false);
  assert.ok(primeira.processos > 1 && primeira.processos <= 8, `processos do git na primeira montagem: ${primeira.processos}`);
  mesmoPainel(primeira.s, esperado, 'a primeira montagem');
  // A memória fica em .ronda/dados/producao/, ao lado do estado do que foi lido do ar.
  assert.equal(e.memoria, join(e.p.dadosDir, 'producao', ARQUIVO_DA_LEITURA_DO_GIT));
  assert.ok(existsSync(e.memoria));

  const segunda = montar(e.p);
  assert.equal(segunda.reaproveitou, true);
  assert.equal(segunda.processos, 1, 'com a memória em dia, só o processo que confere o HEAD');
  mesmoPainel(segunda.s, esperado, 'a segunda montagem');
  // E de novo: reaproveitar não gasta a memória.
  const terceira = montar(e.p);
  assert.deepEqual([terceira.reaproveitou, terceira.processos], [true, 1]);
  mesmoPainel(terceira.s, esperado, 'a terceira montagem');
});

test('um dado do .ronda que muda não descarta a memória: o painel novo sai certo com um processo do git', () => {
  const e = escola();
  montar(e.p);
  // Uma olhada nova na versão do ar: a parte volta a contar como conferida.
  assert.deepEqual(registrarOlhadas([{ parte: 'rota notas', resultado: 'sem-vulnerabilidade', nota: 'conferida de novo' }], partes, join(e.p.dadosDir, 'cobertura.json'), { versao: e.h.de(e.ar).slice(0, 7) }), []);
  const m = montar(e.p);
  assert.deepEqual([m.reaproveitou, m.processos], [true, 1]);
  assert.equal(m.s.conferido.conferidas, 2);
  mesmoPainel(m.s, semMemoria(e.p), 'depois da olhada');
  // Um conserto novo, de um commit que a memória ainda não conhecia: só o que falta é perguntado.
  const files = { findings: join(e.p.dadosDir, 'achados.json'), locks: join(e.p.dadosDir, 'travas') };
  const f = addFinding({ area: 'notas', target: 'rota notas', attacker: 'aluno', danger: 'medio', nivel: 'confirmada pelo código', prova: 'a rota não confere o dono', texto: { titulo: 'Um aluno vê a nota de outro aluno' } }, files);
  registrarCorrecao(f.id, e.h.de(e.base), files, '2026-12-09');
  const n = montar(e.p);
  assert.equal(n.reaproveitou, true);
  assert.ok(n.processos > 1 && n.processos <= 3, `processos do git com um conserto novo: ${n.processos}`);
  mesmoPainel(n.s, semMemoria(e.p), 'depois do conserto novo');
  assert.deepEqual([montar(e.p).processos], [1]);
});

test('o HEAD mudou: a memória é descartada, tudo é relido e o painel sai o mesmo de quem pergunta tudo', () => {
  const e = escola();
  montar(e.p);
  assert.equal(montar(e.p).reaproveitou, true);
  // Um commit novo na pasta de trabalho (o ar não andou).
  const head = e.h.commit('main', e.ar, { 'api/notas.ts': 'export const notas = 3;\n' });
  e.h.gravar();
  assert.equal(execFileSync('git', ['-C', e.h.raiz, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), e.h.de(head));
  const depois = montar(e.p);
  assert.equal(depois.reaproveitou, false);
  assert.ok(depois.processos > 1, `processos do git depois do HEAD mudar: ${depois.processos}`);
  mesmoPainel(depois.s, semMemoria(e.p), 'depois do HEAD mudar');
  // A memória nova vale para o HEAD novo.
  assert.deepEqual(lerLeituraDoGit(e.memoria)?.chave.nomes, { HEAD: e.h.de(head) });
  assert.deepEqual([montar(e.p).reaproveitou, montar(e.p).processos], [true, 1]);
});

test('o commit de produção mudou: a memória é descartada e o painel mostra o ar novo (o conserto que chegou por squash)', () => {
  const e = escola();
  const antes = montar(e.p);
  assert.equal(antes.s.numeros.aguardandoPublicacao, 1);
  assert.equal(montar(e.p).reaproveitou, true);
  // O conserto da branch entra na main por squash (a mesma mudança, outra história) e vai ao ar.
  const squash = e.h.commit('main', e.ar, { 'api/recibo.ts': 'export const recibo = 2; // confere o dono\n' });
  e.h.gravar();
  e.noAr(squash);
  const depois = montar(e.p);
  assert.equal(depois.reaproveitou, false);
  assert.ok(depois.processos > 1);
  assert.equal(depois.s.numeros.aguardandoPublicacao, 0);
  assert.deepEqual(depois.s.areas.find((a) => a.nome === 'mensalidades')?.desatualizada, ['api/recibo.ts', 'banco/0002_politica.sql']);
  mesmoPainel(depois.s, semMemoria(e.p), 'depois de o ar andar');
  assert.equal(lerLeituraDoGit(e.memoria)?.chave.producao, e.h.de(squash));
  const outra = montar(e.p);
  assert.deepEqual([outra.reaproveitou, outra.processos], [true, 1]);
  mesmoPainel(outra.s, depois.s, 'a montagem seguinte, com o ar novo');
});

test('a memória estragada, de formato antigo, de outro projeto ou com posição fora do lugar é ignorada, e o comando não cai', () => {
  const e = escola();
  const esperado = semMemoria(e.p);
  montar(e.p);
  const boa = JSON.parse(readFileSync(e.memoria, 'utf8')) as Record<string, unknown> & { chave: Record<string, unknown>; mudancas: Record<string, number[]>; caminhos: string[] };
  assert.equal(boa.versao, VERSAO_DA_LEITURA_DO_GIT);
  assert.ok(Object.keys(boa.mudancas).length > 0 && boa.caminhos.length > 0);
  const umPar = Object.keys(boa.mudancas)[0]!;
  const ruins: Array<[string, string]> = [
    ['não é JSON', '{ "versao": 1, "chave": '],
    ['vazio', ''],
    ['uma lista', '[1, 2, 3]'],
    ['de formato antigo', JSON.stringify({ ...boa, versao: VERSAO_DA_LEITURA_DO_GIT - 1 })],
    ['de formato futuro', JSON.stringify({ ...boa, versao: VERSAO_DA_LEITURA_DO_GIT + 1 })],
    ['sem a chave', JSON.stringify({ ...boa, chave: undefined })],
    ['sem o HEAD na chave', JSON.stringify({ ...boa, chave: { ...boa.chave, nomes: {} } })],
    ['com uma posição que não existe', JSON.stringify({ ...boa, mudancas: { ...boa.mudancas, [umPar]: [boa.caminhos.length + 5] } })],
    ['com um id que não é do git', JSON.stringify({ ...boa, objetos: { 'abc1234^{tree}': 'não é um id' } })],
    ['com uma quebra de linha num nome', JSON.stringify({ ...boa, chave: { ...boa.chave, nomes: { HEAD: null, 'x\ny': null } } })],
  ];
  for (const [qual, conteudo] of ruins) {
    writeFileSync(e.memoria, conteudo);
    assert.equal(lerLeituraDoGit(e.memoria), undefined, qual);
    const m = montar(e.p);
    assert.equal(m.reaproveitou, false, qual);
    mesmoPainel(m.s, esperado, qual);
    // A montagem regrava a memória, e a seguinte já a reaproveita.
    assert.ok(lerLeituraDoGit(e.memoria), qual);
    assert.deepEqual([montar(e.p).reaproveitou], [true], qual);
  }
  // De outro projeto (outra pasta) ou de outro commit de produção: bem formada, e não vale aqui.
  for (const chave of [{ ...boa.chave, raiz: join(e.p.raiz, '..', 'outro-projeto') }, { ...boa.chave, producao: e.h.de(e.base) }]) {
    writeFileSync(e.memoria, JSON.stringify({ ...boa, chave }));
    assert.ok(lerLeituraDoGit(e.memoria));
    const m = montar(e.p);
    assert.equal(m.reaproveitou, false);
    mesmoPainel(m.s, esperado, 'a memória de outro projeto');
  }
  // Pelo CLI, como o Claude da pessoa roda: o comando que muda dado e o `situacao` não caem com a memória estragada.
  writeFileSync(e.memoria, 'lixo');
  const erros: string[] = [];
  assert.equal(rodar(['pendencia', 'nova', '--titulo', 'O recibo de outro aluno pode ser visto pela secretaria?', '--projeto', e.p.raiz], () => {}, (l) => erros.push(l)), 0);
  writeFileSync(e.memoria, 'lixo');
  assert.equal(rodar(['situacao', '--projeto', e.p.raiz], () => {}, (l) => erros.push(l)), 0);
  assert.deepEqual(erros, []);
  assert.ok(lerLeituraDoGit(e.memoria));
});

test('a memória que não dá para ler nem gravar não derruba a montagem: o painel sai certo, perguntando tudo', () => {
  const e = escola();
  const esperado = semMemoria(e.p);
  // Uma pasta no lugar do arquivo: nem a leitura nem a gravação funcionam.
  mkdirSync(join(e.memoria, 'ocupado'), { recursive: true });
  const m = montar(e.p);
  assert.equal(m.reaproveitou, false);
  mesmoPainel(m.s, esperado, 'com a memória fora de alcance');
  rmSync(e.memoria, { recursive: true });
});

test('a memória fica fora da marca dos dados: o painel não regrava por causa dela, e o comando que não muda dado não a refaz', () => {
  const e = escola();
  const semArquivo = marcaDosDados(e.p.rondaDir);
  gravarPainel(e.p, { versao: 'ronda teste', agora: AGORA });
  assert.ok(existsSync(e.memoria));
  const comArquivo = marcaDosDados(e.p.rondaDir);
  // A gravação do painel muda a marca? Não: nem os arquivos do painel nem a memória entram nela.
  assert.equal(comArquivo, semArquivo);
  assert.equal(painelEmDia(e.p, { versao: 'ronda teste' }), 'em-dia');
  // Mexer na memória (ou apagá-la) não faz o painel montar de novo.
  writeFileSync(e.memoria, 'lixo');
  assert.equal(marcaDosDados(e.p.rondaDir), semArquivo);
  assert.equal(painelEmDia(e.p, { versao: 'ronda teste' }), 'em-dia');
  rmSync(e.memoria);
  assert.equal(painelEmDia(e.p, { versao: 'ronda teste' }), 'em-dia');
  assert.ok(!existsSync(e.memoria), 'o comando que só confere os stat não chama o git nem grava a memória');
  // Só o que muda dado monta de novo, e aí a memória volta.
  assert.deepEqual(registrarOlhadas([{ parte: 'rota notas', resultado: 'sem-vulnerabilidade', nota: 'conferida de novo' }], partes, join(e.p.dadosDir, 'cobertura.json'), { versao: e.h.de(e.ar).slice(0, 7) }), []);
  assert.equal(painelEmDia(e.p, { versao: 'ronda teste', agora: AGORA }), 'gravou');
  assert.ok(lerLeituraDoGit(e.memoria));
  // Nada do que o reaproveitamento grava sai de .ronda/dados.
  assert.ok(dirname(e.memoria).startsWith(e.p.dadosDir));
});

test('o que o git não achou nunca é dado como certo: é perguntado de novo ao abrir, e a branch que anda descarta a memória', () => {
  const e = escola();
  const arquivo = e.memoria;
  const abrir = () => {
    const g = contado(e.p.raiz);
    const c = ConsultasAoGit.comMemoria(g.git, { arquivo, raiz: e.p.raiz, producao: e.h.de(e.ar) });
    return { c, processos: g.processos };
  };
  // Um commit que este computador ainda não tem: o id é o do conteúdo, calculado sem gravar.
  const arvore = execFileSync('git', ['-C', e.p.raiz, 'rev-parse', `${e.h.de(e.ar)}^{tree}`], { encoding: 'utf8' }).trim();
  const conteudo = `tree ${arvore}\nparent ${e.h.de(e.ar)}\nauthor Teste <teste@exemplo.test> 1780009000 +0000\ncommitter Teste <teste@exemplo.test> 1780009000 +0000\n\nchega depois\n`;
  const id = execFileSync('git', ['-C', e.p.raiz, 'hash-object', '-t', 'commit', '--stdin'], { input: conteudo, encoding: 'utf8' }).trim();
  const nome = `${id}^{commit}`;

  let a = abrir();
  assert.equal(a.c.reaproveitou, false);
  assert.equal(a.c.objetos([nome]).get(nome), undefined);
  assert.equal(a.c.guardar(), true);
  assert.deepEqual(lerLeituraDoGit(arquivo)?.desconhecidos, [nome]);

  // Ainda não chegou: a resposta continua "não sei", perguntada no mesmo processo que confere o HEAD.
  a = abrir();
  assert.equal(a.c.reaproveitou, true);
  assert.equal(a.c.objetos([nome]).get(nome), undefined);
  assert.equal(a.processos(), 1);
  assert.equal(a.c.guardar(), false, 'nada de novo: o arquivo não é regravado');

  // O commit chega (um fetch de outra branch, um commit em outra pasta de trabalho): nem o HEAD nem a produção mudaram.
  assert.equal(execFileSync('git', ['-C', e.p.raiz, 'hash-object', '-w', '-t', 'commit', '--stdin'], { input: conteudo, encoding: 'utf8' }).trim(), id);
  a = abrir();
  assert.equal(a.c.reaproveitou, true);
  assert.equal(a.c.objetos([nome]).get(nome), id);
  assert.equal(a.processos(), 1);
  // Está na história da produção? Não: é filho dela. E a produção está na história dele.
  assert.deepEqual([...a.c.naHistoria(e.h.de(e.ar), [id, e.h.de(e.base)])!], [[id, false], [e.h.de(e.base), true]]);
  assert.deepEqual([...a.c.naHistoria(id, [e.h.de(e.ar)])!], [[e.h.de(e.ar), true]]);
  assert.equal(a.c.guardar(), true);
  const guardada = lerLeituraDoGit(arquivo)!;
  assert.deepEqual(guardada.desconhecidos, []);
  assert.equal(guardada.objetos[nome], id);

  // Agora é resposta certa, e a história também: nenhum processo além do que abre.
  a = abrir();
  assert.equal(a.c.objetos([nome]).get(nome), id);
  assert.deepEqual([...a.c.naHistoria(e.h.de(e.ar), [id, e.h.de(e.base)])!], [[id, false], [e.h.de(e.base), true]]);
  assert.equal(a.processos(), 1);

  // O nome que não é um commit (a branch de onde o banco publica) entra na chave: se ela anda, a memória não vale.
  const ramo = 'refs/remotes/origin/banco^{commit}';
  execFileSync('git', ['-C', e.p.raiz, 'update-ref', 'refs/remotes/origin/banco', e.h.de(e.base)]);
  assert.equal(a.c.objetos([ramo]).get(ramo), e.h.de(e.base));
  a.c.guardar();
  assert.deepEqual(lerLeituraDoGit(arquivo)?.chave.nomes, { HEAD: e.h.de(e.ar), [ramo]: e.h.de(e.base) });
  a = abrir();
  assert.equal(a.c.reaproveitou, true);
  assert.equal(a.c.objetos([ramo]).get(ramo), e.h.de(e.base));
  assert.equal(a.processos(), 1);
  execFileSync('git', ['-C', e.p.raiz, 'update-ref', 'refs/remotes/origin/banco', e.h.de(e.ar)]);
  a = abrir();
  assert.equal(a.c.reaproveitou, false);
  assert.equal(a.c.objetos([ramo]).get(ramo), e.h.de(e.ar));
});

test('o que cada esquema do ar cita fica guardado com a memória: a montagem seguinte não lê esquema nenhum, e nome novo de parte faz ler de novo', () => {
  const e = escola();
  const areas: AreaParaConferir[] = [
    { nome: 'notas', caminhos: ['api/notas.ts'], nomes: ['public.notas'] },
    { nome: 'mensalidades', caminhos: [], nomes: ['public.mensalidades'] },
  ];
  const mudou = ['api/notas.ts', 'banco/0001_base.sql', 'banco/0002_politica.sql'];
  const abrir = () => ConsultasAoGit.comMemoria(gitDe(e.p.raiz), { arquivo: e.memoria, raiz: e.p.raiz, producao: e.h.de(e.ar) });
  const ler = (f: string) => readFileSync(join(e.p.raiz, f), 'utf8');
  const esperado = areas.map((a) => tocaAArea(a, mudou, ler));
  assert.deepEqual(esperado, [['api/notas.ts', 'banco/0001_base.sql'], ['banco/0001_base.sql', 'banco/0002_politica.sql']]);

  const nomes = areas.flatMap((a) => a.nomes);
  let c = abrir();
  let l = new LeituraDoQueMudou(e.p.raiz, c);
  l.conhecer(nomes);
  assert.deepEqual(areas.map((a) => l.tocados(a, mudou)), esperado);
  assert.equal(l.lidos, 2);
  l.guardar();
  assert.equal(c.guardar(), true);

  c = abrir();
  l = new LeituraDoQueMudou(e.p.raiz, c);
  l.conhecer(nomes);
  assert.deepEqual(areas.map((a) => l.tocados(a, mudou)), esperado);
  assert.equal(l.lidos, 0, 'os mesmos nomes, o mesmo commit: nada é lido do disco');
  l.guardar();
  assert.equal(c.guardar(), false);

  // Uma parte nova no mapa: o que estava guardado não foi perguntado por ela, e os esquemas são lidos de novo.
  c = abrir();
  l = new LeituraDoQueMudou(e.p.raiz, c);
  const comNova = [...areas, { nome: 'matriculas', caminhos: [], nomes: ['row'] }];
  l.conhecer(comNova.flatMap((a) => a.nomes));
  assert.deepEqual(comNova.map((a) => l.tocados(a, mudou)), [...esperado, ['banco/0002_politica.sql']]);
  assert.equal(l.lidos, 2);
});

// ---------------------------------------------------------------------------------------------------------
// A conta com índice responde o mesmo que `tocaAArea`

/** Um gerador repetível: o teste que falhar falha sempre igual. */
function sorteio(semente: number): () => number {
  let s = semente;
  return () => {
    s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}

test('a conta do que mudou com índice responde o mesmo que tocaAArea, arquivo por arquivo: caminhos, pastas, esquemas, hífen e caixa', () => {
  const r = sorteio(20261211);
  const um = <T>(l: readonly T[]): T => l[Math.floor(r() * l.length)]!;
  const pasta = mkdtempSync(join(tmpdir(), 'ronda-mudou-'));
  const PALAVRAS = ['notas', 'Notas', 'NOTAS', 'nota', 'notas_fiscais', 'boletim', 'boletim-final', 'boletim-final-2', 'final', 'aluno', 'alunos', 'turma-a', 'a-turma', 'x', 'id', 'recibo', 'recibos', 'matricula', 'mat-ri-cu-la', 'turma--b', '-solto', 'solto-', 'um-dois-tres-quatro-cinco-seis-sete-oito-nove', 'Kelvin', 'kelvin', 'İstambul'];
  const COLAS = [' ', '\n', '.', '(', ')', ';', '-', '--', '_', '"', ',', 'x', '9', '/', 'é', 'K', 'İ'];
  const texto = () => {
    let t = '';
    for (let i = 0, n = Math.floor(r() * 14); i < n; i++) t += um(PALAVRAS) + um(COLAS) + (r() < 0.3 ? um(COLAS) : '');
    return t;
  };
  const PASTAS = ['api', 'api/notas', 'api/notas-velhas', 'api/notas/interno', 'banco', 'banco/migracoes', 'src/telas', 'docs', 'tests', 'src'];
  const NOMES_DE_ARQUIVO = ['notas.ts', 'notas', 'boletim.ts', 'esquema.sql', 'esquema.prisma', 'regras.rules', 'tipos.d.ts', 'leia.md', 'rota.test.ts', '0001.sql', '0002.SQL', 'consulta.graphql', 'a.sql', 'grande.sql'];
  const todos = [...new Set(PASTAS.flatMap((d) => NOMES_DE_ARQUIVO.map((n) => `${d}/${n}`)))].filter((f) => !PASTAS.includes(f));
  // O conteúdo de cada arquivo na versão nova; alguns não existem (foram apagados) e um passa do tamanho que se lê.
  for (const f of todos) {
    if (r() < 0.1) continue;
    mkdirSync(dirname(join(pasta, f)), { recursive: true });
    writeFileSync(join(pasta, f), f.endsWith('grande.sql') ? `notas ${'x'.repeat(600 * 1024)}` : texto());
  }
  // O leitor de referência: o arquivo que não existe ou que passa do tamanho que o Ronda lê não tem texto.
  const lidos = new Map<string, string | undefined>();
  const ler = (f: string): string | undefined => {
    if (!lidos.has(f)) {
      let t: string | undefined;
      try {
        t = readFileSync(join(pasta, f), 'utf8');
        if (Buffer.byteLength(t) > 512 * 1024) t = undefined;
      } catch {
        t = undefined;
      }
      lidos.set(f, t);
    }
    return lidos.get(f);
  };
  const NOMES = [...PALAVRAS, 'public.notas', 'public.boletim-final', 'app.alunos', 'GET /notas/:id', 'ab', 'tabela com espaço', 'recibo.', 'turma-a-', 'a_turma'];
  const CAMINHOS = [...PASTAS, ...todos.slice(0, 40), './api', 'api/', './banco/migracoes/', 'api/notas.ts', 'não-existe', '', './', 'api/nota'];
  const leitura = new LeituraDoQueMudou(pasta);
  let comparados = 0;
  let tocaram = 0;
  for (let rodada = 0; rodada < 60; rodada++) {
    const lista = todos.filter(() => r() < 0.5).sort(() => r() - 0.5);
    for (let k = 0; k < 12; k++) {
      const area: AreaParaConferir = {
        nome: `area-${rodada}-${k}`,
        caminhos: Array.from({ length: Math.floor(r() * 4) }, () => um(CAMINHOS)),
        nomes: Array.from({ length: Math.floor(r() * 4) }, () => um(NOMES)),
      };
      const esperado = tocaAArea(area, lista, ler);
      assert.deepEqual(leitura.tocados(area, lista), esperado, JSON.stringify(area));
      assert.equal(leitura.toca(area, lista), esperado.length > 0, JSON.stringify(area));
      comparados++;
      if (esperado.length) tocaram++;
    }
  }
  // O sorteio cobre os dois lados: áreas tocadas e não tocadas.
  assert.ok(comparados === 720 && tocaram > 150 && tocaram < 650, `${tocaram} de ${comparados}`);
  // Uma leitura nova, parte a parte, com os nomes chegando aos poucos: o mesmo resultado.
  const outra = new LeituraDoQueMudou(pasta);
  for (const nome of NOMES) {
    const area: AreaParaConferir = { nome, caminhos: [], nomes: [nome] };
    assert.deepEqual(outra.tocados(area, todos), tocaAArea(area, todos, ler), nome);
    assert.equal(outra.toca(area, todos), tocaAArea(area, todos, ler).length > 0, nome);
  }
});

test('onde o repositório está hospedado: lido do remoto no git local, uma vez; só o nome do serviço vai para a memória, nunca o endereço', () => {
  const e = escola();
  const git = (...args: string[]) => execFileSync('git', ['-C', e.h.raiz, ...args], { encoding: 'utf8' });
  const conexoes = join(e.p.dadosDir, 'conexoes.json');
  const travas = join(e.p.dadosDir, 'travas');
  const servicos = (s: Situacao) => s.conexoes.servicos.map((x) => [x.nome, x.ligadas.map((c) => c.id), x.falta.map((f) => f.id)]);

  // Sem a leitura do histórico do git no painel, ninguém pergunta ao git onde o repositório mora.
  git('config', 'remote.origin.url', 'https://diretora:senha-de-teste@github.com/escola/portal.git');
  marcarConexoes(conexoes, travas, ['alertas-de-biblioteca', 'alertas-de-segredo'], 'desligada', 'os alertas não estão ligados no repositório', AGORA);
  const sem = montar(e.p);
  assert.equal(lerLeituraDoGit(e.memoria)!.hospedagem, undefined);
  assert.deepEqual(servicos(sem.s), [['GitHub', [], ['alertas-de-biblioteca', 'alertas-de-segredo']]]);

  // Com ela: o remoto é do GitHub, e o histórico entra no cartão do GitHub, com os alertas por ligar.
  marcarConexoes(conexoes, travas, ['historico-do-git'], 'ligada', undefined, AGORA);
  const primeira = montar(e.p);
  assert.deepEqual(servicos(primeira.s), [['GitHub', ['historico-do-git'], ['alertas-de-biblioteca', 'alertas-de-segredo']]]);
  assert.equal(primeira.processos, 2, 'o que confere o HEAD e o que lê o endereço do remoto');
  // Na memória fica o nome do serviço. O endereço, que aqui traz usuário e senha, não vai para arquivo nenhum do Ronda.
  assert.deepEqual(lerLeituraDoGit(e.memoria)!.hospedagem, { servico: 'GitHub' });
  gravarPainel(e.p, { agora: AGORA });
  for (const f of [e.memoria, conexoes, ...ABAS.map((a) => arquivoDaAba(e.p.dadosDir, a.id))]) {
    const t = readFileSync(f, 'utf8');
    assert.ok(!/senha-de-teste|diretora|github\.com|escola\/portal/.test(t), f);
  }
  // Com a memória em dia, o git não é perguntado de novo.
  const segunda = montar(e.p);
  assert.deepEqual([segunda.reaproveitou, segunda.processos], [true, 1]);
  assert.deepEqual(servicos(segunda.s), servicos(primeira.s));
  assert.ok(paginaDaSituacao(segunda.s).includes('id="servico-github"'));

  // Outro hospedeiro: o cartão dele (a memória de antes não vale para outro commit de produção, e tudo é relido).
  git('config', 'remote.origin.url', 'git@gitlab.com:escola/portal.git');
  e.noAr(e.base);
  assert.deepEqual(servicos(montar(e.p).s), [['GitLab', ['historico-do-git'], []], ['GitHub', [], ['alertas-de-biblioteca', 'alertas-de-segredo']]]);
  assert.deepEqual(lerLeituraDoGit(e.memoria)!.hospedagem, { servico: 'GitLab' });
  // Servidor que o Ronda não conhece: o cartão "Repositório". É uma resposta certa, e fica guardada (null).
  git('config', 'remote.origin.url', 'https://git.escola.example/portal.git');
  e.noAr(e.ar);
  assert.deepEqual(servicos(montar(e.p).s)[0], ['Repositório', ['historico-do-git'], []]);
  assert.deepEqual(lerLeituraDoGit(e.memoria)!.hospedagem, { servico: null });
  assert.deepEqual([montar(e.p).processos], [1]);
  // Sem remoto: "Repositório", e o que o git não respondeu não é guardado como certo.
  git('config', '--unset', 'remote.origin.url');
  e.noAr(e.base);
  assert.deepEqual(servicos(montar(e.p).s)[0], ['Repositório', ['historico-do-git'], []]);
  assert.equal(lerLeituraDoGit(e.memoria)!.hospedagem, undefined);
  // Sem a memória (e sem o que está no ar lido): a mesma resposta, perguntada direto ao git.
  git('config', 'remote.origin.url', 'ssh://git@github.com/escola/portal.git');
  assert.deepEqual(servicos(lerSituacao(e.p, { agora: AGORA, semMemoria: true }))[0], ['GitHub', ['historico-do-git'], ['alertas-de-biblioteca', 'alertas-de-segredo']]);
  // A memória com a hospedagem malformada não é lida.
  const guardada = JSON.parse(readFileSync(e.memoria, 'utf8')) as Record<string, unknown>;
  writeFileSync(e.memoria, JSON.stringify({ ...guardada, hospedagem: { servico: 'x'.repeat(61) } }));
  assert.equal(lerLeituraDoGit(e.memoria), undefined);
  writeFileSync(e.memoria, JSON.stringify({ ...guardada, hospedagem: 'https://github.com/escola/portal.git' }));
  assert.equal(lerLeituraDoGit(e.memoria), undefined);
});
