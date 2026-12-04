import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { applyLiveRetest, recordInspection, type FindingState } from '../src/achados.ts';
import { RONDA_DIR, rodar, SAIDA } from '../src/cli.ts';
import { rascunhoDaRodada, runLabParar, runLabSituacao, runLabSubir, type LabDeps } from '../src/comandos/laboratorio.ts';
import { abrirContexto } from '../src/contexto.ts';
import { commitDoAr, configDoLab, ehCopiaDoLab, lerEstadoDoLab, RAIZ_DAS_COPIAS, tirarCodigo, type Executor } from '../src/laboratorio.ts';
import { ondeEsta, lerSituacao } from '../src/painel/dados.ts';
import { resposta } from '../src/painel/pagina.ts';
import { conferirPerfilCru } from '../src/perfil-projeto.ts';
import { lerPortas } from '../src/projeto.ts';

const raiz = mkdtempSync(join(tmpdir(), 'ronda-lab-'));
const copias: string[] = [];
after(() => {
  rmSync(raiz, { recursive: true, force: true });
  for (const c of copias) rmSync(c, { recursive: true, force: true });
});

const CONFIG = `project_id = "loja"

[api]
enabled = true
port = 54321

[db]
port = 54322
shadow_port = 54320

[db.pooler]
enabled = false
port = 54329

[studio]
port = 54323

[inbucket]
enabled = true
port = 54324

[edge_runtime]
inspector_port = 8083
`;

const PERFIL = JSON.parse(readFileSync(join(RONDA_DIR, 'exemplo', '.ronda', 'perfil.json'), 'utf8')) as Record<string, unknown>;

const git = (dir: string, ...args: string[]) =>
  execFileSync('git', ['-C', dir, '-c', 'user.name=Teste', '-c', 'user.email=teste@exemplo.test', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();

let n = 0;
/** Um projeto git: o commit 1 (tag v1, o "ar") e o commit 2 (o desenvolvimento, à frente). */
function projeto(perfil: Record<string, unknown> | undefined = { ...PERFIL, no_ar: { fonte: 'tag', ref: 'v*' }, laboratorio: { usar: true, deslocamento: 1000 } }) {
  const dir = join(raiz, `p${++n}`);
  mkdirSync(join(dir, 'supabase', 'migrations'), { recursive: true });
  writeFileSync(join(dir, 'supabase', 'config.toml'), CONFIG);
  writeFileSync(join(dir, 'supabase', 'migrations', '001_inicio.sql'), '-- o ar\n');
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'um');
  git(dir, 'tag', 'v1');
  writeFileSync(join(dir, 'supabase', 'migrations', '002_conserto.sql'), '-- só no desenvolvimento\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'dois');
  if (perfil) {
    mkdirSync(join(dir, '.ronda'), { recursive: true });
    writeFileSync(join(dir, '.ronda', 'perfil.json'), JSON.stringify(perfil));
  }
  return dir;
}

/** Um executor de mentira: grava o que pediram e responde ok. */
function falso(respostas: Partial<Record<string, string>> = {}) {
  const chamadas: string[][] = [];
  const exec: Executor = (cmd, args) => {
    chamadas.push([cmd, ...args]);
    const chave = `${cmd} ${args[0]}`;
    if (chave === 'docker ps' || chave === 'docker volume') return { ok: true, texto: respostas[chave] ?? '' };
    return { ok: true, texto: respostas[chave] ?? '' };
  };
  return { exec, chamadas };
}

const deps = (exec: Executor, extra: Partial<LabDeps> = {}): LabDeps => ({
  exec,
  ocupada: async () => false,
  cenario: async () => ({ ok: true, nota: 'cenário criado e conferido' }),
  ...extra,
});

test('o config.toml do laboratório troca o project_id e anda todas as portas, sem tocar no resto', () => {
  const { texto, portas } = configDoLab(CONFIG, { projectId: 'loja-lab', deslocamento: 1000 });
  assert.match(texto, /^project_id = "loja-lab"$/m);
  assert.doesNotMatch(texto, /project_id = "loja"$/m);
  const lidas = lerPortas(texto);
  assert.deepEqual(lidas.portas, { api: 55321, db: 55322, email: 55324 });
  assert.equal(lidas.projectId, 'loja-lab');
  assert.match(texto, /shadow_port = 55320/);
  assert.match(texto, /\[db\.pooler\]\nenabled = false\nport = 55329/);
  assert.match(texto, /inspector_port = 9083/);
  assert.match(texto, /\[api\]\nenabled = true\nport = 55321/);
  assert.deepEqual(portas.sort((a, b) => a - b), [9083, 55320, 55321, 55322, 55323, 55324, 55329]);
});

test('porta sem linha no config.toml recebe o padrão do CLI andado; seção que falta e importa entra no fim', () => {
  const { texto } = configDoLab('[api]\nenabled = true\n\n[db]\nmajor_version = 17\n', { projectId: 'x-lab', deslocamento: 2000 });
  const lidas = lerPortas(texto);
  assert.deepEqual(lidas.portas, { api: 56321, db: 56322, email: 56324 });
  assert.equal(lidas.projectId, 'x-lab');
  assert.match(texto, /\[inbucket\]\nport = 56324/);
  assert.throws(() => configDoLab('[api]\nport = 65000\n', { projectId: 'x', deslocamento: 1000 }), /passa de 65535/);
});

test('o perfil aceita o laboratório e o no_ar por comando; perfil antigo, sem o campo, não usa', () => {
  const antigo = conferirPerfilCru(PERFIL);
  assert.deepEqual(antigo.problemas, []);
  assert.deepEqual(antigo.perfil?.laboratorio, { usar: false, deslocamento: 1000 });
  const novo = conferirPerfilCru({ ...PERFIL, no_ar: { fonte: 'comando', comando: 'git describe --tags --abbrev=0' }, laboratorio: { usar: true, deslocamento: 2000, project_id: 'meu-lab' } });
  assert.deepEqual(novo.problemas, []);
  assert.deepEqual(novo.perfil?.laboratorio, { usar: true, deslocamento: 2000, project_id: 'meu-lab' });
  assert.equal(novo.perfil?.no_ar.comando, 'git describe --tags --abbrev=0');
  const ruim = conferirPerfilCru({ ...PERFIL, no_ar: { fonte: 'comando' }, laboratorio: { usar: 'sim', deslocamento: 5, project_id: 'com espaço' } }).problemas;
  assert.ok(ruim.some((p) => p.includes('"no_ar.comando"')));
  assert.ok(ruim.some((p) => p.includes('"laboratorio.usar"')));
  assert.ok(ruim.some((p) => p.includes('"laboratorio.deslocamento"')));
  assert.ok(ruim.some((p) => p.includes('"laboratorio.project_id"')));
});

test('qual commit está no ar: a branch, a tag mais nova do padrão, o comando ou o --commit', () => {
  const dir = projeto();
  const head = git(dir, 'rev-parse', 'HEAD');
  const v1 = git(dir, 'rev-parse', 'v1^{commit}');
  assert.equal(commitDoAr(dir, { fonte: 'branch', ref: 'main' }).commit, head);
  const tag = commitDoAr(dir, { fonte: 'tag', ref: 'v*' });
  assert.equal(tag.commit, v1);
  assert.equal(tag.origem, 'a tag v1');
  assert.equal(commitDoAr(dir, { fonte: 'comando', comando: 'x' }, { rodar: () => 'v1\nresto' }).commit, v1);
  assert.equal(commitDoAr(dir, { fonte: 'manual', nota: 'pergunte' }, { commit: 'v1' }).commit, v1);
  assert.throws(() => commitDoAr(dir, { fonte: 'manual', nota: 'pergunte' }), /lab subir --commit/);
  assert.throws(() => commitDoAr(dir, { fonte: 'desconhecido' }), /lab subir --commit/);
  assert.throws(() => commitDoAr(dir, { fonte: 'tag', ref: 'release-*' }), /nenhuma tag/);
  assert.throws(() => commitDoAr(dir, { fonte: 'branch', ref: 'producao' }), /não achei o commit/);
});

test('o código do ar sai do git sem mexer no projeto: nem índice, nem branch, nem arquivo', () => {
  const dir = projeto();
  writeFileSync(join(dir, 'supabase', 'migrations', '003_rascunho.sql'), '-- não commitado\n');
  git(dir, 'add', 'supabase/migrations/003_rascunho.sql');
  const statusAntes = git(dir, 'status', '--porcelain');
  const destino = join(raiz, `copia${n}`);
  tirarCodigo(dir, git(dir, 'rev-parse', 'v1^{commit}'), destino, join(raiz, `indice${n}`));
  assert.ok(existsSync(join(destino, 'supabase', 'config.toml')));
  assert.ok(existsSync(join(destino, 'supabase', 'migrations', '001_inicio.sql')));
  assert.ok(!existsSync(join(destino, 'supabase', 'migrations', '002_conserto.sql')), 'o commit do desenvolvimento não vai para o ar');
  assert.ok(!existsSync(join(destino, '.ronda')), 'o perfil não commitado não vai');
  assert.equal(git(dir, 'status', '--porcelain'), statusAntes);
  assert.equal(git(dir, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
  assert.ok(!existsSync(join(raiz, `indice${n}`)), 'o índice próprio é apagado');
});

test('lab subir: tira o ar, grava o config com portas próprias, sobe pelo workdir da cópia e guarda o estado', async () => {
  const dir = projeto();
  const { exec, chamadas } = falso();
  const linhas: string[] = [];
  const codigo = await runLabSubir(dir, {}, deps(exec), (t) => linhas.push(t));
  assert.equal(codigo, 0, linhas.join('\n'));
  const estado = lerEstadoDoLab({ dadosDir: join(dir, '.ronda', 'dados') })!;
  copias.push(estado.pasta);
  assert.equal(estado.commit, git(dir, 'rev-parse', 'v1^{commit}'));
  assert.equal(estado.projectId, 'loja-lab');
  assert.equal(estado.projectIdDoDev, 'loja');
  assert.deepEqual(estado.portas, { api: 55321, db: 55322, email: 55324 });
  assert.ok(ehCopiaDoLab(estado.pasta) && estado.pasta.startsWith(RAIZ_DAS_COPIAS()));
  assert.ok(!estado.codigo.startsWith(dir), 'a cópia fica fora do projeto');
  assert.match(readFileSync(join(estado.codigo, 'supabase', 'config.toml'), 'utf8'), /project_id = "loja-lab"/);
  const start = chamadas.find((c) => c[0] === 'supabase' && c[1] === 'start')!;
  assert.deepEqual(start.slice(0, 4), ['supabase', 'start', '--workdir', estado.codigo]);
  assert.ok(start.includes('vector,logflare,imgproxy,studio'));
  assert.ok(!chamadas.some((c) => c.includes('stop')), 'subir não derruba nada');
  assert.equal(readFileSync(join(dir, 'supabase', 'config.toml'), 'utf8'), CONFIG, 'o config do desenvolvimento fica igual');
  assert.equal(estado.cenario?.ok, true);

  // O contexto --lab: a API e o banco da cópia, o perfil e os achados do projeto, as evidências do laboratório.
  const ctx = abrirContexto(dir, undefined, { lab: true });
  assert.equal(ctx.projeto.apiUrl.port, '55321');
  assert.equal(ctx.projeto.dbUrl.port, '55322');
  assert.equal(ctx.dirs.achados, join(dir, '.ronda', 'dados', 'achados.json'));
  assert.equal(ctx.dirs.inspecoes, join(dir, '.ronda', 'dados', 'inspecoes'));
  assert.equal(ctx.dirs.evidencias, join(dir, '.ronda', 'dados', 'laboratorio', 'evidencias'));
  assert.equal(ctx.dirs.sessoes, join(dir, '.ronda', 'dados', 'laboratorio', 'sessoes.json'));
  assert.equal(ctx.lab?.estado.curto, estado.curto);
  assert.equal(abrirContexto(dir).projeto.apiUrl.port, '54321', 'sem --lab, o desenvolvimento');

  // O ar andou: subir de novo recusa até derrubar.
  git(dir, 'tag', 'v2');
  await assert.rejects(runLabSubir(dir, {}, deps(exec), () => undefined), /lab parar/);
});

test('lab subir recusa: perfil que não usa, porta ocupada (sem deixar cópia), project_id igual ao do desenvolvimento', async () => {
  const semLab = projeto({ ...PERFIL, no_ar: { fonte: 'tag', ref: 'v*' } });
  await assert.rejects(runLabSubir(semLab, {}, deps(falso().exec), () => undefined), /não usa o laboratório/);
  const dir = projeto();
  await assert.rejects(runLabSubir(dir, {}, deps(falso().exec, { ocupada: async (p) => p === 55322 }), () => undefined), /55322 já estão em uso/);
  assert.equal(lerEstadoDoLab({ dadosDir: join(dir, '.ronda', 'dados') }), undefined);
  const igual = projeto({ ...PERFIL, no_ar: { fonte: 'tag', ref: 'v*' }, laboratorio: { usar: true, deslocamento: 1000, project_id: 'loja' } });
  await assert.rejects(runLabSubir(igual, {}, deps(falso().exec), () => undefined), /mesmo do desenvolvimento/);
});

test('lab parar: para só o Supabase da cópia, confere o Docker, apaga a cópia e o estado e guarda as evidências', async () => {
  const dir = projeto();
  const { exec, chamadas } = falso();
  await runLabSubir(dir, {}, deps(exec), () => undefined);
  const dados = join(dir, '.ronda', 'dados');
  const estado = lerEstadoDoLab({ dadosDir: dados })!;
  copias.push(estado.pasta);
  mkdirSync(join(dados, 'laboratorio', 'evidencias', 'tarefas'), { recursive: true });
  writeFileSync(join(dados, 'laboratorio', 'sessoes.json'), '{}');
  const linhas: string[] = [];
  assert.equal(runLabParar(dir, { exec }, (t) => linhas.push(t)), 0, linhas.join('\n'));
  const stop = chamadas.find((c) => c[1] === 'stop')!;
  assert.deepEqual(stop, ['supabase', 'stop', '--workdir', estado.codigo, '--no-backup']);
  assert.ok(chamadas.some((c) => c[0] === 'docker' && c.includes('label=com.supabase.cli.project=loja-lab')));
  assert.ok(!chamadas.some((c) => c.includes('loja') && !c.some((x) => x.includes('loja-lab'))), 'nada com o project_id do desenvolvimento');
  assert.ok(!existsSync(estado.pasta));
  assert.ok(!existsSync(join(dados, 'laboratorio', 'estado.json')));
  assert.ok(!existsSync(join(dados, 'laboratorio', 'sessoes.json')));
  assert.ok(existsSync(join(dados, 'laboratorio', 'evidencias', 'tarefas')));
  assert.match(linhas.join('\n'), /não foi tocado/);
  assert.equal(runLabParar(dir, { exec }, () => undefined), 0, 'parar de novo não faz nada');
});

test('lab parar recusa estado que aponta para o desenvolvimento e não apaga com resto no Docker', async () => {
  const dir = projeto();
  const { exec } = falso();
  await runLabSubir(dir, {}, deps(exec), () => undefined);
  const dados = join(dir, '.ronda', 'dados');
  const arquivo = join(dados, 'laboratorio', 'estado.json');
  const estado = JSON.parse(readFileSync(arquivo, 'utf8'));
  copias.push(estado.pasta);
  writeFileSync(arquivo, JSON.stringify({ ...estado, projectId: 'loja' }));
  assert.throws(() => runLabParar(dir, { exec }, () => undefined), /project_id do desenvolvimento/);
  writeFileSync(arquivo, JSON.stringify({ ...estado, pasta: dir }));
  assert.throws(() => runLabParar(dir, { exec }, () => undefined), /não está no temporário/);
  writeFileSync(arquivo, JSON.stringify(estado));
  const sobra = falso({ 'docker ps': 'supabase_db_loja-lab\n' });
  assert.equal(runLabParar(dir, { exec: sobra.exec }, () => undefined), 1);
  assert.ok(existsSync(estado.pasta), 'com resto no Docker, a cópia fica para o próximo parar');
});

const achado = (extra: Partial<FindingState> = {}): FindingState => ({
  id: 'F-001',
  target: 'tarefas',
  area: 'tarefas',
  attacker: 'membro-b',
  status: 'aberto',
  danger: 'alto',
  history: [{ date: '2026-12-01', status: 'aberto', note: 'Registrado na inspeção. A empresa B lê as tarefas da A.' }],
  ...extra,
});

test('o reteste contra o ar grava o "no ar" e o histórico, e nunca muda o estado do código', () => {
  const fechado = achado({ status: 'fechado' });
  const r = applyLiveRetest([fechado], [{ target: 'tarefas', attacker: 'membro-b', outcome: 'vazou', evidence: ['2026-12-03/001', '2026-12-03/002'] }], '2026-12-03T10:00:00Z', 'ar', 'abc1234');
  const f = r.findings[0]!;
  assert.equal(f.status, 'fechado');
  assert.deepEqual(f.live, { verdict: 'vazou', commit: 'abc1234', since: 'abc1234', date: '2026-12-03', evidence: ['2026-12-03/001', '2026-12-03/002'] });
  assert.deepEqual(r.leaking, ['F-001']);
  assert.match(f.history.at(-1)!.note, /no ar \(abc1234\): vazou/);
  // Outro commit, ainda vazando: o "desde" fica no primeiro.
  const r2 = applyLiveRetest(r.findings, [{ target: 'tarefas', attacker: 'membro-b', outcome: 'vazou', evidence: ['x'] }], '2026-12-04', 'ar', 'def5678');
  assert.equal(r2.findings[0]!.live?.since, 'abc1234');
  // Publicado o conserto: o ar recusa.
  const r3 = applyLiveRetest(r2.findings, [{ target: 'tarefas', attacker: 'membro-b', outcome: 'recusado', evidence: ['y'] }], '2026-12-05', 'ar', '9999999');
  assert.equal(r3.findings[0]!.live?.verdict, 'protegido');
  assert.deepEqual(r3.refused, ['F-001']);
  // Outro atacante não casa.
  assert.equal(applyLiveRetest([achado()], [{ target: 'tarefas', attacker: 'dono-b', outcome: 'vazou', evidence: [] }], '2026-12-03', 'ar', 'x').findings[0]!.live, undefined);
});

test('a rodada do ar fica registrada como do ar e não substitui a do desenvolvimento do mesmo dia', () => {
  const dir = join(raiz, `r${++n}`);
  const files = { findings: join(dir, 'achados.json'), inspections: join(dir, 'inspecoes'), locks: join(dir, 'travas') };
  mkdirSync(dir, { recursive: true });
  writeFileSync(files.findings, JSON.stringify({ findings: [achado()] }));
  const base = { area: 'tarefas', scope: 's', attackers: ['membro-b'], counts: {}, rodada: 'tarefas/2026-12-03/_rodada.json', files };
  const dev = recordInspection({ ...base, roundOutcomes: [{ target: 'tarefas', attacker: 'membro-b', outcome: 'vazou', evidence: ['a'] }], date: new Date('2026-12-03T10:00:00Z') });
  const ar = recordInspection({
    ...base,
    rodada: 'laboratorio/tarefas/2026-12-03/_rodada.json',
    roundOutcomes: [{ target: 'tarefas', attacker: 'membro-b', outcome: 'vazou', evidence: ['b'] }],
    live: { commit: 'abc1234' },
    date: new Date('2026-12-03T11:00:00Z'),
  });
  assert.equal(ar.inspection.live, true);
  assert.equal(ar.inspection.commit, 'abc1234');
  assert.deepEqual(ar.inspection.liveLeaking, ['F-001']);
  assert.equal(ar.replaced, undefined);
  assert.ok(existsSync(dev.file) && existsSync(ar.file));
  const f = JSON.parse(readFileSync(files.findings, 'utf8')).findings[0];
  assert.equal(f.status, 'aberto');
  assert.equal(f.live.verdict, 'vazou');
});

test('onde está o furo, em palavras, para cada estado do código e do ar', () => {
  const vaz = { verdict: 'vazou' as const, commit: 'abc1234', since: 'aaa0001', date: '2026-12-03', evidence: [] };
  const rec = { verdict: 'protegido' as const, commit: 'abc1234', date: '2026-12-03', evidence: [] };
  assert.equal(ondeEsta({ status: 'aberto', live: vaz }, true, true), 'No código e no ar desde aaa0001.');
  assert.match(ondeEsta({ status: 'aberto', live: vaz }, false, true)!, /no código de desenvolvimento ainda não foi testado/);
  assert.match(ondeEsta({ status: 'corrigido', live: vaz }, true, true)!, /^Corrigido numa branch, mas ainda no ar/);
  assert.match(ondeEsta({ status: 'fechado', live: vaz }, true, true)!, /^Fechado no código, mas ainda no ar.*falta publicar/);
  assert.match(ondeEsta({ status: 'aberto', live: rec }, true, true)!, /^Só no código de desenvolvimento/);
  assert.match(ondeEsta({ status: 'fechado', live: rec }, true, true)!, /fora do ar/);
  assert.equal(ondeEsta({ status: 'aberto' }, true, true), 'No ar: ainda não testado no laboratório.');
  assert.equal(ondeEsta({ status: 'aberto' }, true, false), undefined, 'sem laboratório, nada muda no painel');
});

test('o painel conta o fechado que ainda está no ar como exposto', () => {
  const dir = join(raiz, `s${++n}`);
  const dados = join(dir, '.ronda', 'dados');
  mkdirSync(dados, { recursive: true });
  mkdirSync(join(dir, '.ronda'), { recursive: true });
  writeFileSync(join(dir, '.ronda', 'perfil.json'), JSON.stringify({ ...PERFIL, laboratorio: { usar: true } }));
  writeFileSync(
    join(dados, 'achados.json'),
    JSON.stringify({ findings: [achado({ status: 'fechado', live: { verdict: 'vazou', commit: 'abc1234', since: 'abc1234', date: '2026-12-03', evidence: [] } }), achado({ id: 'F-002', target: 'faturas', area: 'cobranca' })] }),
  );
  const s = lerSituacao({ raiz: dir, rondaDir: join(dir, '.ronda'), dadosDir: dados }, new Map());
  const f1 = s.achados.find((a) => a.id === 'F-001')!;
  assert.equal(f1.exposto, true);
  assert.match(f1.onde!, /Fechado no código, mas ainda no ar/);
  assert.equal(s.achados.find((a) => a.id === 'F-002')!.onde, 'No ar: ainda não testado no laboratório.');
  assert.equal(s.areas.find((a) => a.nome === 'tarefas')!.abertos, 1);
  const r = resposta(s);
  assert.match(r.titulo, /^Não\. Há 2 vulnerabilidades abertas/);
  assert.match(r.detalhe, /1 já está corrigida no código, mas ainda está no ar: falta publicar/);
  assert.equal(s.laboratorio?.usar, true);
});

test('o rascunho da rodada do ar junta os resultados e completa a cobertura com o resto do catálogo', () => {
  const arquivo = join(raiz, `rodada${++n}.json`);
  const r = { achado: 'F-001', target: 'tarefas', class: 'rls-ausente-ou-frouxo', attacker: 'membro-b', verdict: '' as const, proof: 'leitura', control: '2026-12-03/001', attack: '2026-12-03/002', why: '' as const, sinais: [] };
  const novo = rascunhoDaRodada(arquivo, 'tarefas', '2026-12-03', 'abc1234', [r], ['rls-ausente-ou-frouxo', 'corrida'])!;
  assert.equal(novo.report, '2026-12-03-ar-tarefas.md');
  assert.equal((novo.results as unknown[]).length, 1);
  const cov = novo.coverage as Array<{ class: string; status: string }>;
  assert.deepEqual(cov.map((c) => c.class).sort(), ['corrida', 'fora-do-catalogo']);
  writeFileSync(arquivo, JSON.stringify({ ...novo, results: [{ ...r, verdict: 'vazou', why: 'julgado' }] }));
  const de2 = rascunhoDaRodada(arquivo, 'tarefas', '2026-12-03', 'abc1234', [{ ...r, attack: '2026-12-03/009' }], ['rls-ausente-ou-frouxo', 'corrida'])!;
  assert.equal((de2.results as Array<{ attack: string }>)[0]!.attack, '2026-12-03/009', 'o mesmo achado refeito substitui');
  writeFileSync(arquivo, '{ estragado');
  assert.equal(rascunhoDaRodada(arquivo, 'tarefas', '2026-12-03', 'x', [r], []), undefined);
});

test('--lab sem laboratório de pé diz como subir; conserto e situacao recusam --lab', async () => {
  const dir = projeto();
  const linhas: string[] = [];
  assert.equal(await rodar(['token', '--lab', '--projeto', dir], (t) => linhas.push(t)), SAIDA.configuracao);
  assert.match(linhas.join('\n'), /lab subir/);
  assert.equal(await rodar(['conserto', 'refazer', '--lab', '--projeto', dir], () => undefined), SAIDA.uso);
  assert.equal(await rodar(['situacao', '--lab', '--projeto', dir], () => undefined), SAIDA.uso);
  assert.equal(await rodar(['lab', 'ligar', '--projeto', dir], () => undefined), SAIDA.uso);
  const sit: string[] = [];
  assert.equal(runLabSituacao(dir, { exec: falso().exec }, (t) => sit.push(t)), 0);
  assert.match(sit.join('\n'), /não está de pé\. O ar é .* \(a tag v1\)/);
});
