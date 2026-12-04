import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nomeDoObjeto, objetosDoCaminho, objetosSemProva } from '../src/cobertura.ts';
import { checkRound, type RoundContext } from '../src/rodada.ts';

test('o caminho da API diz o objeto: tabela, embed do select, função, Edge e bucket', () => {
  assert.deepEqual(objetosDoCaminho('/rest/v1/tarefas?select=*'), ['tarefas']);
  assert.deepEqual(objetosDoCaminho('/rest/v1/tarefas?select=id,projetos(nome),autor:membros!inner(email)&id=eq.1'), ['tarefas', 'projetos', 'membros']);
  assert.deepEqual(objetosDoCaminho('/rest/v1/rpc/fechar_tarefa'), ['fechar_tarefa']);
  assert.deepEqual(objetosDoCaminho('/functions/v1/enviar-convite'), ['enviar-convite']);
  assert.deepEqual(objetosDoCaminho('/storage/v1/object/public/anexos/a/b.png'), ['anexos']);
  assert.deepEqual(objetosDoCaminho('/storage/v1/object/anexos/{{empresa_a}}/x.txt'), ['anexos']);
  assert.deepEqual(objetosDoCaminho('/auth/v1/token?grant_type=password'), []);
  assert.equal(nomeDoObjeto('public.Tarefas (escrita)'), 'tarefas');
});

test('o objeto sem requisição só some da conta quando um resultado o cita ou o "untested" explica', () => {
  const faltam = objetosSemProva(['anexos', 'fechar_tarefa', 'projetos', 'tarefas'], new Set(['tarefas']), ['projetos (escrita)']);
  assert.deepEqual(faltam, ['anexos', 'fechar_tarefa']);
});

const ctx = (objetos?: RoundContext['objetos']): RoundContext => ({
  classIds: [],
  contas: ['dono-a', 'dono-b'],
  vitima: 'dono-a',
  evidence: () => undefined,
  report: () => ['Resumo', 'Vazou', 'Sem veredito', 'O que não foi testado e por quê', 'Dúvidas para conferir', 'Protegido'].map((s) => `## ${s}\n\n${s.startsWith('O que') ? 'fora do catálogo: nada' : '-'}\n`).join('\n'),
  ...(objetos ? { objetos } : {}),
});
const rodada = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({ scope: 's', report: 'r.md', results: [], coverage: [{ class: 'fora-do-catalogo', status: 'testada', why: 'nada' }], doubts: [], ...extra });

test('o fechar recusa a rodada que deixou objeto da área sem requisição e sem motivo', () => {
  const objetos = { exigidos: ['anexos', 'fechar_tarefa', 'tarefas'], tocados: new Set(['tarefas']) };
  const sem = checkRound(rodada(), ctx(objetos));
  assert.equal(sem.round, undefined);
  assert.match(sem.problems.join('\n'), /2 objeto\(s\) .* anexos, fechar_tarefa/);

  const explicado = checkRound(rodada({ untested: [{ targets: ['anexos', 'fechar_tarefa'], status: 'falta no cenário', why: 'o cenário não tem anexo nem tarefa aberta' }] }), ctx(objetos));
  assert.deepEqual(explicado.problems, []);
  assert.equal(explicado.round?.untested?.length, 1);

  // Sem a descoberta (sem "objetos"), a rodada não confere objeto: o projeto pequeno de antes segue igual.
  assert.deepEqual(checkRound(rodada(), ctx()).problems, []);
});

test('o "untested" precisa dos objetos, de um status que explica e do motivo', () => {
  const r = checkRound(rodada({ untested: [{ targets: [], status: 'testada', why: '' }] }), ctx());
  const p = r.problems.join('\n');
  assert.match(p, /untested\[0\]: "targets"/);
  assert.match(p, /untested\[0\]: "status" precisa ser não se aplica/);
  assert.match(p, /untested\[0\]: precisa do motivo/);
});
