import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { promisify } from 'node:util';
import { addFinding, applyRoundRetest, changeFinding, FindingError, loadFindingStates, recordInspection, type InspectionResult, type StateFiles } from '../src/achados.ts';
import { closeRound } from '../src/comandos/fechar.ts';
import { writeEvidence, type Evidence } from '../src/evidencia.ts';

const dir = mkdtempSync(join(tmpdir(), 'ronda-achados-'));
after(() => rmSync(dir, { recursive: true, force: true }));

let n = 0;
function files(): StateFiles {
  const base = join(dir, String(++n));
  return { findings: join(base, 'achados.json'), inspections: join(base, 'inspecoes'), locks: join(base, 'travas') };
}
const contas = ['dono-a', 'membro-a', 'dono-b'];
const novo = (over: Partial<Parameters<typeof addFinding>[0]> = {}) => ({ area: 'geral', target: 'tarefas', attacker: 'dono-b', danger: 'alto', note: 'lê o da A. Evidências x, y.', ...over });

test('o achado novo recebe o próximo número, a partir do F-001', () => {
  const f = files();
  assert.equal(addFinding(novo(), f, contas).id, 'F-001');
  assert.equal(addFinding(novo({ target: 'projetos' }), f, contas).id, 'F-002');
  assert.deepEqual(loadFindingStates(f.findings).map((x) => x.id), ['F-001', 'F-002']);
});

test('o mesmo alvo com o mesmo atacante é recusado; com outro atacante, é outro achado', () => {
  const f = files();
  addFinding(novo(), f, contas);
  assert.throws(() => addFinding(novo({ target: 'tarefas(uuid)' }), f, contas), /F-001 já é o achado/);
  assert.equal(addFinding(novo({ attacker: 'sem-login' }), f, contas).id, 'F-002');
});

test('atacante fora do cenário, perigo inválido e "fechado" à mão são recusados', () => {
  const f = files();
  assert.throws(() => addFinding(novo({ attacker: 'alguem-de-fora' }), f, contas), FindingError);
  assert.throws(() => addFinding(novo({ danger: 'gravissimo' }), f, contas), FindingError);
  addFinding(novo(), f, contas);
  assert.throws(() => changeFinding({ id: 'F-001', note: 'arrumei', status: 'fechado' }, f, contas), /só o reteste/);
  assert.throws(() => changeFinding({ id: 'F-001', note: 'fica', status: 'aceito' }, f, contas), /motivo/);
  // "Corrigido" é só da prova do conserto (conserto provar), nunca à mão.
  assert.throws(() => changeFinding({ id: 'F-001', note: 'o projeto arrumou', status: 'corrigido' }, f, contas), /só a prova do conserto/);
  const mudado = changeFinding({ id: 'F-001', note: 'fica aberto por enquanto', status: 'aceito', reason: 'a pessoa decidiu' }, f, contas);
  assert.equal(mudado.status, 'aceito');
  assert.equal(mudado.history.length, 2);
});

test('o reteste fecha o achado recusado com o mesmo atacante e reabre o que voltou a vazar', () => {
  const f = files();
  addFinding(novo(), f, contas);
  const [achado] = loadFindingStates(f.findings);
  const outroAtacante = applyRoundRetest([achado!], [{ target: 'tarefas', attacker: 'sem-login', outcome: 'recusado', evidence: ['e1'] }], '2026-12-03T10:00:00Z', 'r');
  assert.deepEqual(outroAtacante.closed, []);
  const fechou = applyRoundRetest([achado!], [{ target: 'tarefas', attacker: 'dono-b', outcome: 'recusado', evidence: ['e1', 'e2'] }], '2026-12-03T10:00:00Z', 'r');
  assert.deepEqual(fechou.closed, ['F-001']);
  const reabriu = applyRoundRetest(fechou.findings, [{ target: 'tarefas', attacker: 'dono-b', outcome: 'vazou', evidence: ['e3'] }], '2026-12-04T10:00:00Z', 'r');
  assert.deepEqual(reabriu.reopened, ['F-001']);
});

test('vários processos registrando ao mesmo tempo: números diferentes, nenhum achado perdido', async () => {
  const f = files();
  mkdirSync(join(f.findings, '..'), { recursive: true });
  const script = join(dir, 'registra.ts');
  const src = join(import.meta.dirname, '..', 'src', 'achados.ts').replaceAll('\\', '/');
  writeFileSync(
    script,
    `import { addFinding } from 'file:///${src.replace(/^\//, '')}';\n` +
      `const [findings, inspections, locks, alvo] = process.argv.slice(2);\n` +
      `addFinding({ area: 'geral', target: alvo, attacker: 'dono-b', danger: 'alto', note: 'corrida' }, { findings, inspections, locks });\n`,
  );
  const run = promisify(execFile);
  await Promise.all(Array.from({ length: 6 }, (_, i) => run(process.execPath, [script, f.findings, f.inspections, f.locks, `alvo${i}`])));
  const ids = loadFindingStates(f.findings).map((x) => x.id).sort();
  assert.deepEqual(ids, ['F-001', 'F-002', 'F-003', 'F-004', 'F-005', 'F-006']);
});

test('o fechar recusa o vazou sem achado e, com o achado, grava o registro', () => {
  const f = files();
  const root = join(dir, `fechar-${n}`);
  const evRoot = join(root, 'evidencias');
  const reports = join(root, 'relatorios');
  const date = new Date(2026, 11, 2, 10).toISOString();
  const ev = (como: string, writes = false): Omit<Evidence, 'id'> => ({
    area: 'geral', date, como, rotulo: como, writes,
    request: { method: 'GET', path: '/rest/v1/tarefas', pathSent: '/rest/v1/tarefas' },
    response: { status: 200, headers: {}, body: '[]', bodyLength: 2, cut: false }, curl: '',
  });
  const control = writeEvidence(ev('dono-a'), evRoot, f.locks).id;
  const attack = writeEvidence(ev('dono-b'), evRoot, f.locks).id;
  const dayDir = join(evRoot, 'geral', '2026-12-02');
  writeFileSync(
    join(dayDir, '_rodada.json'),
    JSON.stringify({
      scope: 'teste',
      report: 'r.md',
      results: [{ target: 'tarefas', class: 'dado-de-outro-tenant', attacker: 'dono-b', verdict: 'vazou', proof: 'leitura', control, attack, why: 'voltou' }],
      coverage: [{ class: 'fora-do-catalogo', status: 'fora do recorte', why: 'teste' }],
      doubts: [],
    }),
  );
  mkdirSync(reports, { recursive: true });
  const secoes = ['Resumo', 'Vazou', 'Sem veredito', 'O que não foi testado e por quê', 'Dúvidas para conferir', 'Protegido'];
  writeFileSync(join(reports, 'r.md'), secoes.map((s) => `## ${s}\n\n${s === 'Vazou' ? `${control} ${attack}` : s.startsWith('O que') ? 'fora do catálogo: não' : '-'}\n`).join('\n'));
  const input = { area: 'geral', day: '2026-12-02', classIds: [], contas, vitima: 'dono-a', evidenceRoot: evRoot, reportsDir: reports, files: f };

  const semAchado = closeRound(input);
  assert.equal(semAchado.ok, false);
  assert.match(!semAchado.ok ? semAchado.problems.join('\n') : '', /não tem achado/);

  addFinding(novo(), f, contas);
  const fechado = closeRound(input);
  assert.equal(fechado.ok, true);
  assert.equal(fechado.ok && fechado.record.inspection.counts.vazou, 1);
});

test('o fechar recusa o controle de leitura mandado por quem não é a dona do dado', () => {
  const f = files();
  const root = join(dir, `controle-${n}`);
  const evRoot = join(root, 'evidencias');
  const date = new Date(2026, 11, 2, 10).toISOString();
  const ev = (como: string): Omit<Evidence, 'id'> => ({
    area: 'geral', date, como, rotulo: como, writes: false,
    request: { method: 'GET', path: '/x', pathSent: '/x' }, response: { status: 200, headers: {}, body: '[]', bodyLength: 2, cut: false }, curl: '',
  });
  const control = writeEvidence(ev('membro-a'), evRoot, f.locks).id;
  const attack = writeEvidence(ev('dono-b'), evRoot, f.locks).id;
  writeFileSync(
    join(evRoot, 'geral', '2026-12-02', '_rodada.json'),
    JSON.stringify({
      scope: 't', report: 'nao-existe.md',
      results: [{ target: 'x', class: 'dado-de-outro-tenant', attacker: 'dono-b', verdict: 'protegido', proof: 'leitura', control, attack }],
      coverage: [{ class: 'fora-do-catalogo', status: 'testada', why: 'nada' }],
    }),
  );
  const r = closeRound({ area: 'geral', day: '2026-12-02', classIds: [], contas, vitima: 'dono-a', evidenceRoot: evRoot, reportsDir: join(root, 'rel'), files: f });
  assert.equal(r.ok, false);
  const problemas = !r.ok ? r.problems.join('\n') : '';
  assert.match(problemas, /controle .* é da dona do dado \(dono-a\)/);
  assert.match(problemas, /relatório "nao-existe.md" não existe/);
});

test('fechar de novo a mesma rodada substitui o registro; outra rodada da área no mesmo dia (evidências novas) soma', () => {
  const f = files();
  const res = (ataque: string, controle: string): InspectionResult[] => [{ target: 'tarefas', class: 'x', attacker: 'dono-b', verdict: 'protegido', attack: ataque, control: controle }];
  const fechar = (results: InspectionResult[], hora: string) =>
    recordInspection({ area: 'geral', scope: 'area', attackers: ['dono-b'], counts: { protegido: 1 }, roundOutcomes: [], results, rodada: 'geral/2026-12-03/_rodada.json', date: new Date(`2026-12-03T${hora}Z`), files: f });
  fechar(res('2026-12-03/002', '2026-12-03/001'), '10:00:00');
  const deNovo = fechar(res('2026-12-03/002', '2026-12-03/003'), '10:05:00');
  assert.equal(deNovo.replaced?.length, 1, 'a mesma rodada (evidência em comum): substitui');
  const outra = fechar(res('2026-12-03/040', '2026-12-03/041'), '15:00:00');
  assert.equal(outra.replaced, undefined, 'outra rodada do mesmo dia: não apaga a anterior');
  assert.equal(readdirSync(f.inspections).length, 2);
});
