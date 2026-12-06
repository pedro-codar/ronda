import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { addFinding, changeFinding, ehSuspeita, FindingError, loadFindingStates, nivelDe, registrarCorrecao, type StateFiles } from '../plugin/src/achados.ts';
import { lerEvidencia } from '../plugin/src/evidencia.ts';
import { evidenciaDeTeste } from './apoio.ts';

const arquivos = (): StateFiles => {
  const d = mkdtempSync(join(tmpdir(), 'ronda-achados-'));
  return { findings: join(d, 'achados.json'), locks: join(d, 'travas') };
};
const base = { target: 'GET /api/notas/:id', area: 'notas', attacker: 'aluno', danger: 'alto', texto: { titulo: 'Um aluno vê a nota de outro aluno' } };

test('vulnerável só com prova; suspeita forte sempre com o motivo; título de negócio sempre', () => {
  const f = arquivos();
  assert.throws(() => addFinding({ ...base, nivel: 'comprovada' }, f), /só com a evidência gravada/);
  // O texto da prova não basta: "comprovada" é a evidência gravada.
  assert.throws(() => addFinding({ ...base, nivel: 'comprovada', prova: 'a segunda conta leu' }, f), /só com a evidência gravada/);
  assert.throws(() => addFinding({ ...base, nivel: 'comprovada', evidencias: ['E-999'] }, f), /E-999 não existe/);
  const protegido = evidenciaDeTeste(f, { veredito: 'protegido' });
  assert.throws(() => addFinding({ ...base, nivel: 'comprovada', evidencias: [protegido] }, f), /deu "vazou"/);
  assert.throws(() => addFinding({ ...base, nivel: 'confirmada pelo código' }, f), /só com o trecho/);
  assert.throws(() => addFinding({ ...base, nivel: 'suspeita forte' }, f), /sempre com o motivo/);
  const e = evidenciaDeTeste(f);
  assert.throws(() => addFinding({ ...base, nivel: 'comprovada', evidencias: [e], texto: {} }, f), /título em linguagem de negócio/);
  const a = addFinding({ ...base, nivel: 'suspeita forte', motivo: 'falta o sim para comprovar' }, f);
  assert.equal(a.id, 'F-001');
  assert.ok(ehSuspeita(a));
  // A mesma parte com o mesmo ator: muda o que existe, não cria outro.
  assert.throws(() => addFinding({ ...base, nivel: 'comprovada', evidencias: [e] }, f), /F-001 já é o achado/);
  const b = addFinding({ ...base, attacker: 'sem-login', nivel: 'comprovada', evidencias: [e] }, f);
  assert.equal(b.id, 'F-002');
  assert.deepEqual(b.evidencias, [e]);
  assert.match(b.history[0]!.note, new RegExp(`Comprovada \\(${e}\\)`));
  const c = addFinding({ ...base, target: 'chave no front', nivel: 'confirmada pelo código', prova: 'web/config.ts exporta a chave secreta' }, f);
  assert.equal(nivelDe(c), 'confirmada pelo código');
});

test('o ator vem do mapa do negócio, quando ele existe', () => {
  const f = arquivos();
  const e = evidenciaDeTeste(f);
  assert.throws(() => addFinding({ ...base, attacker: 'professor', nivel: 'comprovada', evidencias: [e] }, f, ['aluno']), /não é um ator do mapa do negócio/);
  assert.equal(addFinding({ ...base, attacker: 'sem-login', nivel: 'comprovada', evidencias: [e] }, f, ['aluno']).attacker, 'sem-login');
});

test('a suspeita sobe com a prova, a comprovação não desce, e só a suspeita se descarta', () => {
  const f = arquivos();
  const s = addFinding({ ...base, nivel: 'suspeita forte', motivo: 'o Claude bloqueou a comprovação' }, f);
  assert.throws(() => changeFinding({ id: s.id, note: 'subiu', nivel: 'comprovada' }, f), /mande a evidência gravada/);
  assert.throws(() => changeFinding({ id: s.id, note: 'subiu', nivel: 'comprovada', prova: 'a segunda conta leu' }, f), /mande a evidência gravada/);
  const vazou = evidenciaDeTeste(f, { achado: s.id });
  const c = changeFinding({ id: s.id, note: 'comprovada com duas contas', nivel: 'comprovada', evidencias: [vazou] }, f);
  assert.equal(nivelDe(c), 'comprovada');
  assert.deepEqual(c.evidencias, [vazou]);
  assert.throws(() => changeFinding({ id: s.id, note: 'x', nivel: 'suspeita forte' }, f), /não desce/);
  assert.throws(() => changeFinding({ id: s.id, note: 'x', status: 'descartado', motivo: 'y' }, f), /não se descarta/);
  // Fechar uma comprovada: só a comprovação refeita e gravada, "protegido", com o controle. O texto não basta.
  assert.throws(() => changeFinding({ id: s.id, note: 'x', status: 'fechado' }, f), /comprovação refeita/);
  assert.throws(() => changeFinding({ id: s.id, note: 'x', status: 'fechado', prova: 'a segunda conta recebeu 404' }, f), /comprovação refeita/);
  assert.throws(() => changeFinding({ id: s.id, note: 'x', status: 'fechado', evidencias: [vazou] }, f), /comprovação refeita/);
  const refeita = evidenciaDeTeste(f, { veredito: 'protegido', achado: s.id });
  const fechado = changeFinding({ id: s.id, note: 'reteste', status: 'fechado', evidencias: [refeita] }, f);
  assert.equal(fechado.status, 'fechado');
  assert.equal(fechado.fechamento, refeita);
  assert.match(fechado.history.at(-1)!.note, new RegExp(`Prova de que fechou: ${refeita} \\(A conta B não lê mais`));
  // A confirmada pelo código fecha com o trecho que mudou.
  const conf = addFinding({ ...base, target: 'chave no front', nivel: 'confirmada pelo código', prova: 'web/config.ts exporta a chave' }, f);
  assert.equal(changeFinding({ id: conf.id, note: 'conserto', status: 'fechado', prova: 'web/config.ts não exporta mais a chave' }, f).status, 'fechado');
  const outra = addFinding({ ...base, target: 'tabela notas', nivel: 'suspeita forte', motivo: 'x' }, f);
  assert.throws(() => changeFinding({ id: outra.id, note: 'x', status: 'descartado' }, f), /precisa do motivo/);
  assert.equal(changeFinding({ id: outra.id, note: 'outra camada confere', status: 'descartado', motivo: 'a rota filtra pelo aluno logado' }, f).status, 'descartado');
});

test('nenhum segredo nem dado de gente vai para o registro', () => {
  const f = arquivos();
  const a = addFinding({ ...base, nivel: 'confirmada pelo código', prova: 'com Bearer abcdefghijklmnopqrstuvwxyz0123 a resposta trouxe maria@empresa.com.br e 123.456.789-09; conta de teste aluno-b@exemplo.test' }, f);
  assert.doesNotMatch(a.prova!, /abcdefghijklmnop|maria@|123\.456/);
  assert.match(a.prova!, /aluno-b@exemplo\.test/);
  // A evidência também: o token no corpo, o campo de senha e o e-mail de gente de verdade não vão para o arquivo.
  const e = evidenciaDeTeste(f, { corpo: { nome: 'maria@empresa.com.br', password: 'segredo123', access_token: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc' } });
  const gravada = JSON.stringify(lerEvidencia(join(f.findings, '..'), e));
  assert.doesNotMatch(gravada, /maria@|segredo123|eyJhbGci/);
  assert.match(gravada, /<apagado>/);
});

test('o conserto no código: corrigido, aguardando o ar', () => {
  const f = arquivos();
  const a = addFinding({ ...base, nivel: 'comprovada', evidencias: [evidenciaDeTeste(f)] }, f);
  assert.throws(() => registrarCorrecao(a.id, 'nao-e-hash', f), /hash do git/);
  assert.equal(registrarCorrecao(a.id, 'abc1234', f, '2026-12-04').status, 'corrigido');
});

test('o achados.json da 0.x continua legível: os níveis antigos contam como comprovados', () => {
  const f = arquivos();
  mkdirSync(join(f.findings, '..'), { recursive: true });
  writeFileSync(
    f.findings,
    JSON.stringify({
      findings: [
        { id: 'F-001', target: 'tarefas', area: 'tarefas', attacker: 'outra-conta', status: 'aberto', danger: 'alto', nivel: 'provado de fora', history: [{ date: '2026-12-01', status: 'aberto', note: 'x' }] },
        { id: 'F-002', target: 'faturas', area: 'cobranca', attacker: 'dono-b', status: 'corrigido', danger: 'critico', fix: { date: '2026-12-02', before: { attack: 'a' }, after: { attack: 'b' } }, live: { verdict: 'vazou', commit: 'abc', date: '2026-12-02', evidence: [] }, history: [{ date: '2026-12-01', status: 'aberto', note: 'x' }] },
        { id: 'F-003', target: 'x', area: 'a', attacker: 'sem-login', status: 'aceito', reason: 'é público', nivel: 'suspeita forte', history: [{ date: '2026-12-01', status: 'aberto', note: 'x' }] },
      ],
    }),
  );
  const todos = loadFindingStates(f.findings);
  assert.deepEqual(todos.map(nivelDe), ['comprovada', 'comprovada', 'suspeita forte']);
  // E o próximo número continua a sequência.
  assert.equal(addFinding({ ...base, nivel: 'suspeita forte', motivo: 'x' }, f).id, 'F-004');
});

test('duas sessões ao mesmo tempo recebem números diferentes e nenhuma apaga a outra', async () => {
  const f = arquivos();
  const script = `import { addFinding } from ${JSON.stringify(new URL('../plugin/src/achados.ts', import.meta.url).href)};
for (let i = 0; i < 5; i++) addFinding({ target: 'parte-' + process.argv[2] + '-' + i, area: 'a', attacker: 'x', danger: 'baixo', nivel: 'suspeita forte', motivo: 'p', texto: { titulo: 't' } }, ${JSON.stringify(f)});`;
  const arq = join(f.locks, '..', 'concorre.mts');
  writeFileSync(arq, script);
  await Promise.all(['1', '2', '3'].map((n) => promisify(execFile)(process.execPath, [arq, n])));
  const ids = loadFindingStates(f.findings).map((x) => x.id);
  assert.equal(ids.length, 15);
  assert.equal(new Set(ids).size, 15);
});

test('o registro estragado é erro, nunca lista vazia', () => {
  const f = arquivos();
  mkdirSync(join(f.findings, '..'), { recursive: true });
  writeFileSync(f.findings, '{ isto não é json');
  assert.throws(() => loadFindingStates(f.findings), FindingError);
});
