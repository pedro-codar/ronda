import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { applyRoundRetest, loadFindingStates, type FindingState, type Inspection } from '../src/achados.ts';
import { RONDA_DIR, rodar } from '../src/cli.ts';
import { runConsertoProvar, runConsertoRefazer, type Sender } from '../src/comandos/conserto.ts';
import { applyFixProof, checkFixCode, checkFixRound, EXIT_FIX_INCOMPLETE, regressionCandidates, sameRequest, type FixCodeFacts, type FixRound } from '../src/conserto.ts';
import { readEvidence, writeEvidence, type Evidence } from '../src/evidencia.ts';
import { isMergedInto } from '../src/git.ts';
import { caminhos } from '../src/projeto.ts';

const raiz = mkdtempSync(join(tmpdir(), 'ronda-conserto-'));
after(() => rmSync(raiz, { recursive: true, force: true }));

const CANARIO = 'CANARIO-RONDA-A-itens';
const CANARIO_2 = 'CANARIO-RONDA-A-pedidos';
let n = 0;

interface Resp {
  status: number;
  body: string;
}

/** Um projeto de teste com as pastas do Ronda, sem Supabase de pé. */
function projeto(perfil?: object) {
  const dir = join(raiz, `p${++n}`);
  mkdirSync(join(dir, 'supabase', 'migrations'), { recursive: true });
  writeFileSync(join(dir, 'supabase', 'config.toml'), 'project_id = "teste"\n');
  const p = { raiz: dir, rondaDir: join(dir, '.ronda'), dadosDir: join(dir, '.ronda', 'dados') };
  mkdirSync(p.dadosDir, { recursive: true });
  if (perfil) writeFileSync(join(p.rondaDir, 'perfil.json'), JSON.stringify(perfil));
  const dirs = caminhos(p);
  const cenario = { contas: { 'dono-a': {}, 'dono-b': {} }, canarios: [{ texto: CANARIO }, { texto: CANARIO_2 }] };
  return { ctx: { projeto: p as never, dirs, cenario: () => cenario as never }, dir, dirs };
}

/** Grava uma evidência como o req gravaria. */
function evidencia(dirs: ReturnType<typeof caminhos>, area: string, como: string, method: string, path: string, r: Resp, date: string, body?: unknown): string {
  const canarios = [CANARIO, CANARIO_2].filter((c) => r.body.includes(c));
  return writeEvidence(
    {
      area,
      date,
      como,
      rotulo: `${como} ${method}`,
      writes: method !== 'GET',
      request: { method, path, pathSent: path, ...(body !== undefined ? { body, bodySent: body } : {}) },
      response: { status: r.status, headers: {}, body: r.body, bodyLength: r.body.length, cut: false },
      ...(canarios.length ? { canarios } : {}),
      curl: '',
    },
    dirs.evidencias,
    dirs.travas,
  ).id;
}

/** O sender falso: responde como o projeto responderia, e grava a evidência agora. */
function sender(dirs: ReturnType<typeof caminhos>, responde: (como: string, method: string, path: string) => Resp): Sender {
  return async (input) => {
    const r = responde(input.como, input.method, input.path);
    const date = new Date().toISOString();
    const id = evidencia(dirs, input.area, input.como, input.method, input.path, r, date, input.body);
    return { id, ev: readEvidence(input.area, id, dirs.evidencias)! };
  };
}

const ANTES = '2026-12-02T12:00:00.000Z';
const lista = (...linhas: string[]) => JSON.stringify(linhas.map((t) => ({ titulo: t })));

/** A inspeção de antes: F-001 (itens vaza para a B) e uma prova protegido (pedidos). */
function inspecaoDeAntes(dirs: ReturnType<typeof caminhos>) {
  const c1 = evidencia(dirs, 'vendas', 'dono-a', 'GET', '/rest/v1/itens?select=*', { status: 200, body: lista(CANARIO) }, ANTES);
  const a1 = evidencia(dirs, 'vendas', 'dono-b', 'GET', '/rest/v1/itens?select=*', { status: 200, body: lista(CANARIO, 'da B') }, ANTES);
  const c2 = evidencia(dirs, 'vendas', 'dono-a', 'GET', '/rest/v1/pedidos?select=*', { status: 200, body: lista(CANARIO_2) }, ANTES);
  const a2 = evidencia(dirs, 'vendas', 'dono-b', 'GET', '/rest/v1/pedidos?select=*', { status: 200, body: '[]' }, ANTES);
  const inspecao: Inspection = {
    date: ANTES,
    area: 'vendas',
    scope: 'inspeção de vendas',
    attackers: ['dono-b'],
    who: 'teste',
    counts: { vazou: 1, protegido: 1 },
    leaked: ['itens'],
    closed: [],
    reopened: [],
    results: [
      { target: 'itens', class: 'rls-ausente-ou-frouxo', attacker: 'dono-b', verdict: 'vazou', proof: 'leitura', control: c1, attack: a1 },
      { target: 'pedidos', class: 'rls-ausente-ou-frouxo', attacker: 'dono-b', verdict: 'protegido', proof: 'leitura', control: c2, attack: a2 },
    ],
  };
  mkdirSync(dirs.inspecoes, { recursive: true });
  writeFileSync(join(dirs.inspecoes, '2026-12-02-12-00-00-vendas.json'), JSON.stringify(inspecao));
  const finding: FindingState = {
    id: 'F-001',
    target: 'itens',
    area: 'vendas',
    attacker: 'dono-b',
    status: 'aberto',
    danger: 'critico',
    history: [{ date: '2026-12-02', status: 'aberto', note: `Registrado na inspeção. A B lê os itens da A. Evidências ${c1}, ${a1}. Conserto: policy por empresa.` }],
  };
  writeFileSync(dirs.achados, JSON.stringify({ findings: [finding] }));
  return { c1, a1, c2, a2, inspecao, finding };
}

/** O projeto depois de um bom conserto: a B não lê os itens da A, a A continua lendo. */
const consertado = (como: string, _m: string, path: string): Resp =>
  path.includes('itens') ? (como === 'dono-a' ? { status: 200, body: lista(CANARIO) } : { status: 200, body: lista('da B') }) : como === 'dono-a' ? { status: 200, body: lista(CANARIO_2) } : { status: 200, body: '[]' };

function julga(file: string, veredito: string, why: string, regressao = 'protegido'): FixRound {
  const round = JSON.parse(readFileSync(file, 'utf8')) as FixRound;
  for (const fx of round.fixes) Object.assign(fx, { verdict: veredito, why });
  for (const r of round.regression) Object.assign(r, { verdict: regressao, ...(regressao === 'protegido' ? {} : { why: 'o controle quebrou' }) });
  writeFileSync(file, JSON.stringify(round, null, 2));
  return round;
}

function git(dir: string, ...args: string[]): string {
  return execFileSync('git', ['-C', dir, '-c', 'user.name=teste', '-c', 'user.email=teste@ronda.test', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

const PERFIL = { automacao: 2, conserto: { base: 'main', prefixo: 'ronda/', migrations: 'supabase/migrations' } };

/** Um repositório com a base (main, uma migration) e a branch do conserto com uma migration nova, commitada. */
function repoComConserto(dir: string, sql = 'create policy itens_da_empresa on public.itens for select using (empresa_id in (select public.minhas_empresas()));\n') {
  writeFileSync(join(dir, '.gitignore'), '.ronda/dados/\n');
  writeFileSync(join(dir, 'supabase', 'migrations', '20260101000000_base.sql'), 'create table public.itens (id uuid primary key);\n');
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'add', '-A', '.gitignore', 'supabase');
  git(dir, 'commit', '-q', '-m', 'base');
  git(dir, 'switch', '-q', '-c', 'ronda/conserto-teste');
  writeFileSync(join(dir, 'supabase', 'migrations', '20261203000000_ronda_itens_por_empresa.sql'), sql);
  git(dir, 'add', 'supabase');
  git(dir, 'commit', '-q', '-m', 'conserto');
}

// Um perfil mínimo que o carregarPerfil aceita.
function perfilCompleto(extra: object = {}) {
  const base = JSON.parse(readFileSync(join(RONDA_DIR, 'exemplo', '.ronda', 'perfil.json'), 'utf8')) as Record<string, unknown>;
  return { ...base, ...PERFIL, ...extra };
}

const aplicadas = async () => ['20260101000000', '20261203000000'];

test('o caminho inteiro: refazer, julgar e provar marca o achado como corrigido, com o antes e o depois', async () => {
  const { ctx, dir, dirs } = projeto(perfilCompleto());
  const antes = inspecaoDeAntes(dirs);
  repoComConserto(dir);

  const saida: string[] = [];
  assert.equal(await runConsertoRefazer(ctx, ['F-001'], { send: sender(dirs, consertado) }, (t) => saida.push(t)), 0);
  const texto = saida.join('\n');
  assert.match(texto, /F-001\s+itens\s+atacante dono-b/);
  assert.match(texto, /canário sumiu \(CANARIO-RONDA-A-itens\)/);
  assert.match(texto, /Regressão: 1 prova\(s\) protegido refeita\(s\)/);

  const arquivo = saida[0]!.replace(/^Rascunho da prova: /, '').replace(/ \(.*$/, '');
  const round = julga(arquivo, 'fechou', 'a B voltou só a linha dela e a A ainda lê o canário (regras 1 e 4)');
  assert.equal(round.fixes[0]!.before.attack, antes.a1);
  assert.ok(round.fixes[0]!.after.attack && round.fixes[0]!.after.control);
  assert.equal(round.regression.length, 1);
  assert.ok(sameRequest(readEvidence('vendas', antes.a1, dirs.evidencias)!, readEvidence('vendas', round.fixes[0]!.after.attack!, dirs.evidencias)!));

  const out: string[] = [];
  assert.equal(await runConsertoProvar(ctx, {}, { applied: aplicadas }, (t) => out.push(t), (t) => out.push(t)), 0, out.join('\n'));
  assert.match(out.join('\n'), /Corrigido \(provado, falta entrar no ar\): F-001/);
  const [f] = loadFindingStates(dirs.achados);
  assert.equal(f!.status, 'corrigido');
  assert.equal(f!.fix?.branch, 'ronda/conserto-teste');
  assert.deepEqual(f!.fix?.migrations, ['supabase/migrations/20261203000000_ronda_itens_por_empresa.sql']);
  assert.deepEqual(f!.fix?.before, { control: antes.c1, attack: antes.a1 });
  assert.equal(f!.fix?.after.attack, round.fixes[0]!.after.attack);
  assert.equal(f!.fix?.regression, 1);
  assert.match(f!.history.at(-1)!.note, /conserto provado \(branch ronda\/conserto-teste, commit \w+\)/);

  // O reteste de uma inspeção depois NÃO fecha enquanto o conserto não entra na base; depois do merge, fecha.
  const recusado = [{ target: 'itens', attacker: 'dono-b', outcome: 'recusado' as const, evidence: ['x'] }];
  const espera = applyRoundRetest([f!], recusado, '2026-12-04T10:00:00Z', 'r', (c) => isMergedInto(dir, c, 'main') !== false);
  assert.deepEqual([espera.closed, espera.waiting], [[], ['F-001']]);
  git(dir, 'switch', '-q', 'main');
  git(dir, 'merge', '-q', '--no-ff', '-m', 'mescla', 'ronda/conserto-teste');
  const fecha = applyRoundRetest([f!], recusado, '2026-12-04T10:00:00Z', 'r', (c) => isMergedInto(dir, c, 'main') !== false);
  assert.deepEqual(fecha.closed, ['F-001']);
});

test('ataque fechado com o controle quebrado: "fechou" é recusado; "quebrou" grava e o achado fica aberto', async () => {
  const { ctx, dir, dirs } = projeto(perfilCompleto());
  inspecaoDeAntes(dirs);
  repoComConserto(dir);
  // O conserto "fechou tudo": ninguém lê os itens, nem a dona.
  const fechouTudo = (como: string, m: string, path: string): Resp => (path.includes('itens') ? { status: 200, body: '[]' } : consertado(como, m, path));
  const saida: string[] = [];
  await runConsertoRefazer(ctx, [], { send: sender(dirs, fechouTudo) }, (t) => saida.push(t));
  const arquivo = saida[0]!.replace(/^Rascunho da prova: /, '').replace(/ \(.*$/, '');

  julga(arquivo, 'fechou', 'a B não lê mais');
  const out: string[] = [];
  assert.equal(await runConsertoProvar(ctx, {}, { applied: aplicadas }, (t) => out.push(t), (t) => out.push(t)), 6);
  assert.match(out.join('\n'), /o controle não lê mais o canário \(CANARIO-RONDA-A-itens\): o veredito é "quebrou"/);
  assert.equal(loadFindingStates(dirs.achados)[0]!.status, 'aberto');

  julga(arquivo, 'quebrou', 'a dona também deixou de ler os itens');
  const out2: string[] = [];
  assert.equal(await runConsertoProvar(ctx, {}, { applied: aplicadas }, (t) => out2.push(t), (t) => out2.push(t)), EXIT_FIX_INCOMPLETE);
  const [f] = loadFindingStates(dirs.achados);
  assert.equal(f!.status, 'aberto');
  assert.equal(f!.fix, undefined);
  assert.match(f!.history.at(-1)!.note, /não fechou: o ataque fechou, mas quem tem direito deixou de conseguir/);
});

test('"fechou" com o canário ainda no ataque, regressão e falta de regressão são recusados', async () => {
  const { ctx, dir, dirs } = projeto(perfilCompleto());
  inspecaoDeAntes(dirs);
  repoComConserto(dir);
  // Conserto que não fechou nada e ainda abriu os pedidos.
  const piorou = (como: string): Resp => ({ status: 200, body: lista(CANARIO, CANARIO_2, como) });
  const saida: string[] = [];
  await runConsertoRefazer(ctx, ['F-001'], { send: sender(dirs, piorou) }, (t) => saida.push(t));
  const arquivo = saida[0]!.replace(/^Rascunho da prova: /, '').replace(/ \(.*$/, '');
  julga(arquivo, 'fechou', 'diz que fechou');
  const out: string[] = [];
  assert.equal(await runConsertoProvar(ctx, {}, { applied: aplicadas }, (t) => out.push(t), (t) => out.push(t)), 6);
  const texto = out.join('\n');
  assert.match(texto, /"fechou", mas o ataque refeito ainda recebe o canário/);
  assert.match(texto, /"protegido", mas o ataque refeito agora recebe o canário \([^)]*CANARIO-RONDA-A-pedidos\): é regressão/);

  // Tirar a regressão da lista não passa.
  const round = JSON.parse(readFileSync(arquivo, 'utf8')) as FixRound;
  round.regression = [];
  writeFileSync(arquivo, JSON.stringify(round));
  const out2: string[] = [];
  await runConsertoProvar(ctx, {}, { applied: aplicadas }, (t) => out2.push(t), (t) => out2.push(t));
  assert.match(out2.join('\n'), /falta refazer a prova protegido de pedidos/);

  // Refeita e julgada com a regressão: grava, e nenhum achado vira corrigido.
  await runConsertoRefazer(ctx, ['F-001'], { send: sender(dirs, piorou) }, () => undefined);
  julga(arquivo, 'nao-fechou', 'o canário ainda volta para a B', 'regrediu');
  const out3: string[] = [];
  assert.equal(await runConsertoProvar(ctx, {}, { applied: aplicadas }, (t) => out3.push(t), (t) => out3.push(t)), EXIT_FIX_INCOMPLETE, out3.join('\n'));
  assert.match(out3.join('\n'), /REGRESSÃO: pedidos \(dono-b, regrediu\)/);
  assert.equal(loadFindingStates(dirs.achados)[0]!.status, 'aberto');
});

test('a prova antes do commit do conserto não vale, e o código do conserto é conferido', async () => {
  const { ctx, dir, dirs } = projeto(perfilCompleto());
  inspecaoDeAntes(dirs);
  // Refaz ANTES de commitar o conserto.
  writeFileSync(join(dir, '.gitignore'), '.ronda/dados/\n');
  writeFileSync(join(dir, 'supabase', 'migrations', '20260101000000_base.sql'), 'create table public.itens (id uuid primary key);\n');
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'add', '-A', '.gitignore', 'supabase');
  git(dir, 'commit', '-q', '-m', 'base');
  const saida: string[] = [];
  await runConsertoRefazer(ctx, ['F-001'], { send: sender(dirs, consertado) }, (t) => saida.push(t));
  const arquivo = saida[0]!.replace(/^Rascunho da prova: /, '').replace(/ \(.*$/, '');
  julga(arquivo, 'fechou', 'ok');
  // Agora "conserta" editando a migration que já existia, na própria main, sem commitar.
  await new Promise((r) => setTimeout(r, 1100));
  writeFileSync(join(dir, 'supabase', 'migrations', '20260101000000_base.sql'), 'create table public.itens (id uuid primary key);\ndrop table public.itens;\n');
  const out: string[] = [];
  assert.equal(await runConsertoProvar(ctx, {}, { applied: async () => ['20260101000000', '20991231000000'] }, (t) => out.push(t), (t) => out.push(t)), 6);
  const texto = out.join('\n');
  assert.match(texto, /o conserto está na própria base \(main\)/);
  assert.match(texto, /há mudança sem commit/);
  assert.match(texto, /o banco local tem migration que não está nesta branch \(20991231000000\)/);

  git(dir, 'switch', '-q', '-c', 'ronda/conserto');
  git(dir, 'commit', '-q', '-am', 'edita a migration antiga');
  const out2: string[] = [];
  assert.equal(await runConsertoProvar(ctx, {}, { applied: aplicadas }, (t) => out2.push(t), (t) => out2.push(t)), 6);
  const texto2 = out2.join('\n');
  assert.match(texto2, /a migration supabase\/migrations\/20260101000000_base\.sql já existia na main e foi mudada/);
  assert.match(texto2, /é de antes do commit do conserto/);
  assert.match(texto2, /não está aplicada no Supabase local|não está nesta branch/);
});

test('checkFixCode: o que nenhum conserto faz, e o conserto certo passa', () => {
  const ok: FixCodeFacts = {
    level: 2,
    base: 'main',
    prefix: 'ronda/',
    migrationsDir: 'supabase/migrations',
    isRepo: true,
    branch: 'ronda/conserto',
    head: { commit: 'abc1234', date: '2026-12-03T10:00:00-03:00' },
    baseExists: true,
    migrationChanges: [{ status: 'A', path: 'supabase/migrations/2_conserto.sql' }],
    branchChanges: 1,
    uncommitted: [],
    migrationFiles: ['1_base.sql', '2_conserto.sql'],
    applied: ['1', '2'],
    newMigrationSql: { 'supabase/migrations/2_conserto.sql': 'drop policy if exists x on public.t;\ncreate policy x on public.t for select using (empresa_id in (select public.minhas()));\n-- nada de drop table aqui\n' },
  };
  const bom = checkFixCode(ok);
  assert.deepEqual(bom.problems, []);
  assert.deepEqual(bom.meta.migrations, ['supabase/migrations/2_conserto.sql']);
  for (const [sql, re] of [
    ['drop table public.t;', /apaga uma tabela/],
    ['alter table public.t disable row level security;', /desliga o RLS/],
    ['create policy y on public.t for select using ( true );', /deixa todo mundo/],
    ['delete from public.t;', /apaga todas as linhas/],
    ['grant all on public.t to anon;', /dá tudo a quem não fez login/],
  ] as const) {
    const r = checkFixCode({ ...ok, newMigrationSql: { 'supabase/migrations/2_conserto.sql': sql } });
    assert.match(r.problems.join('\n'), re, sql);
  }
  assert.match(checkFixCode({ ...ok, applied: ['1'] }).problems.join('\n'), /2_conserto\.sql não está aplicada/);
  assert.match(checkFixCode({ ...ok, branch: 'outra' }).problems.join('\n'), /não começa com o prefixo/);
  assert.match(checkFixCode({ ...ok, branchChanges: 0 }).problems.join('\n'), /não tem nenhuma mudança/);
  assert.match(checkFixCode({ ...ok, isRepo: false }).problems.join('\n'), /não é um repositório git/);
  assert.deepEqual(checkFixCode({ ...ok, isRepo: false, level: 1 }).problems, []);
  assert.deepEqual(checkFixCode({ ...ok, applied: undefined }).problems, []);
});

test('escrita: sem uma escrita de quem tem direito depois do conserto, não há prova', () => {
  const { dirs } = projeto();
  const w = (como: string, date: string, status = 204) => evidencia(dirs, 'vendas', como, 'PATCH', '/rest/v1/itens?id=eq.{{item_a}}', { status, body: '' }, date, { titulo: 'x' });
  const r = (date: string, body: string) => evidencia(dirs, 'vendas', 'dono-a', 'GET', '/rest/v1/itens?id=eq.{{item_a}}', { status: 200, body }, date);
  const atk = w('dono-b', ANTES);
  const ctl = r('2026-12-02T12:00:01.000Z', lista('x'));
  const undo = w('dono-a', '2026-12-02T12:00:02.000Z');
  const inspecao: Inspection = {
    date: ANTES, area: 'vendas', scope: 's', attackers: [], who: 't', counts: {}, leaked: [], closed: [], reopened: [],
    results: [{ target: 'itens (escrita)', class: 'rls-ausente-ou-frouxo', attacker: 'dono-b', verdict: 'vazou', proof: 'escrita', control: ctl, attack: atk, undo }],
  };
  const finding: FindingState = { id: 'F-001', target: 'itens (escrita)', area: 'vendas', attacker: 'dono-b', status: 'aberto', danger: 'alto', history: [{ date: '2026-12-02', status: 'aberto', note: 'n' }] };
  const atk2 = w('dono-b', '2026-12-03T12:00:00.000Z');
  const ctl2 = r('2026-12-03T12:00:01.000Z', lista(CANARIO));
  const base = {
    scope: 's',
    fixes: [{ finding: 'F-001', area: 'vendas', before: { control: ctl, attack: atk, undo }, after: { control: ctl2, attack: atk2 }, paths: [], verdict: 'fechou', why: 'a leitura depois mostra o valor de antes' }],
    regression: [],
  };
  const ctx = { findings: [finding], inspections: [inspecao], contas: ['dono-a', 'dono-b'], evidence: (a: string, id: string) => readEvidence(a, id, dirs.evidencias) };
  assert.match(checkFixRound(JSON.stringify(base), ctx).problems.join('\n'), /o furo era uma escrita; prove que quem tem direito ainda escreve/);
  // Com o desfazer refeito pela dona (uma escrita de quem tem direito), passa.
  const undo2 = w('dono-a', '2026-12-03T12:00:02.000Z');
  const comDesfazer = { ...base, fixes: [{ ...base.fixes[0]!, after: { ...base.fixes[0]!.after, undo: undo2 } }] };
  const ok = checkFixRound(JSON.stringify(comDesfazer), ctx);
  assert.deepEqual(ok.problems, []);
  assert.deepEqual(ok.fixed.map((x) => x.finding), ['F-001']);
  // E a mesma leitura de quando a escrita passou não é "fechou".
  const igual = r('2026-12-03T12:00:03.000Z', lista('x'));
  const mesmaLeitura = { ...comDesfazer, fixes: [{ ...comDesfazer.fixes[0]!, after: { ...comDesfazer.fixes[0]!.after, control: igual } }] };
  assert.match(checkFixRound(JSON.stringify(mesmaLeitura), ctx).problems.join('\n'), /mostra o mesmo que quando a escrita passou/);
  // Outra requisição no lugar do ataque é recusada.
  const outro = evidencia(dirs, 'vendas', 'dono-b', 'PATCH', '/rest/v1/itens?id=eq.{{item_b}}', { status: 204, body: '' }, '2026-12-03T12:00:04.000Z', { titulo: 'x' });
  const trocado = { ...comDesfazer, fixes: [{ ...comDesfazer.fixes[0]!, after: { ...comDesfazer.fixes[0]!.after, attack: outro } }] };
  assert.match(checkFixRound(JSON.stringify(trocado), ctx).problems.join('\n'), /não é a mesma requisição/);

  const applied = applyFixProof([finding], ok, { branch: 'ronda/x', commit: 'abc' }, '2026-12-03T12:10:00.000Z');
  assert.deepEqual(applied.corrected, ['F-001']);
  assert.equal(applied.findings[0]!.status, 'corrigido');
  assert.equal(applied.findings[0]!.fix?.after.undo, undo2);
});

test('a lista da regressão: o resultado mais novo de cada alvo e atacante, só os protegido', () => {
  const insp = (date: string, results: Inspection['results']): Inspection => ({ date, area: 'a', scope: 's', attackers: [], who: 't', counts: {}, leaked: [], closed: [], reopened: [], results });
  const lista2 = regressionCandidates(
    [
      insp('2026-12-01T00:00:00Z', [{ target: 'x', class: 'c', attacker: 'b', verdict: 'protegido', attack: '1', control: '2' }]),
      insp('2026-12-02T00:00:00Z', [
        { target: 'x', class: 'c', attacker: 'b', verdict: 'vazou', attack: '3', control: '4' },
        { target: 'y', class: 'c', attacker: 'b', verdict: 'protegido', attack: '5', control: '6' },
        { target: 'z', class: 'c', attacker: 'b', verdict: 'inconclusivo', why: 'w' },
      ]),
    ],
    [{ area: 'a', target: 'w', attacker: 'b' }],
  );
  assert.deepEqual(lista2.map((r) => [r.target, r.before.attack]), [['y', '5']]);
});

test('a ajuda e a saída do CLI têm o conserto', async () => {
  const ajuda: string[] = [];
  await rodar(['ajuda'], (t) => ajuda.push(t));
  assert.match(ajuda.join('\n'), /conserto refazer \[F-NNN \.\.\.\]/);
  assert.match(ajuda.join('\n'), /conserto provar/);
  assert.doesNotMatch(ajuda.join('\n'), /--estado aberto\|corrigido/);
});

test('o roteiro do conserto existe, a SKILL aponta para ele, e ele é genérico', () => {
  const skill = readFileSync(join(RONDA_DIR, 'skills', 'ronda', 'SKILL.md'), 'utf8');
  assert.match(skill, /skills\/ronda\/CONSERTAR\.md/);
  const roteiro = readFileSync(join(RONDA_DIR, 'skills', 'ronda', 'CONSERTAR.md'), 'utf8');
  for (const trecho of ['ronda conserto refazer', 'ronda conserto provar', 'automacao', 'Nível 1', 'Nível 2', 'Nível 3', 'nunca mescl', 'migration nova', 'JUIZ.md', '_COMO-USAR.md']) {
    assert.ok(roteiro.toLowerCase().includes(trecho.toLowerCase()), trecho);
  }
});

// Evita aviso de import sem uso quando o TypeScript poda tipos.
export type { Evidence };
