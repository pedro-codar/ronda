import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { rodar, SAIDA } from '../src/cli.ts';
import { lerPendencias, naCaixa, novaPendencia, PendenciaError, resolverPendencia, responderPendencia } from '../src/pendencias.ts';

const raiz = mkdtempSync(join(tmpdir(), 'ronda-pendencias-'));
after(() => rmSync(raiz, { recursive: true, force: true }));

let n = 0;
function pastas() {
  const dados = join(raiz, `d${++n}`);
  mkdirSync(dados, { recursive: true });
  return { dados, travas: join(dados, 'travas') };
}

test('guardar, listar, responder e resolver: o ciclo da caixa', () => {
  const { dados, travas } = pastas();
  assert.deepEqual(lerPendencias(dados), [], 'sem arquivo, a caixa está vazia');
  const a = novaPendencia(dados, travas, { tipo: 'decisao', titulo: 'Fechar a leitura das faturas para o membro?', opcoes: ['só o dono lê', 'todo membro lê'], padrao: 'fica aberto', area: 'cobranca', achados: ['F-003'] }).pendencia;
  const b = novaPendencia(dados, travas, { titulo: 'O membro pode apagar comentário dos outros?' }).pendencia;
  assert.equal(a.id, 'P-001');
  assert.equal(b.id, 'P-002');
  assert.equal(b.tipo, 'duvida', 'o tipo padrão é dúvida');

  const repetida = novaPendencia(dados, travas, { titulo: '  fechar a leitura das faturas  para o membro? ' });
  assert.equal(repetida.repetida, true, 'a mesma pergunta aberta não se repete');
  assert.equal(repetida.pendencia.id, 'P-001');

  const r = responderPendencia(dados, travas, 'P-001', '1');
  assert.equal(r.estado, 'respondida');
  assert.equal(r.resposta?.texto, 'opção 1: só o dono lê', 'o número vira a opção');
  assert.deepEqual(naCaixa(lerPendencias(dados)).map((p) => p.id), ['P-001', 'P-002'], 'a respondida vem primeiro: é a que a rodada lê');

  resolverPendencia(dados, travas, 'P-001', 'consertado na branch ronda/conserto-2026-12-03');
  assert.deepEqual(naCaixa(lerPendencias(dados)).map((p) => p.id), ['P-002']);
  assert.throws(() => responderPendencia(dados, travas, 'P-001', 'outra'), PendenciaError, 'a resolvida não se responde');
  assert.equal(novaPendencia(dados, travas, { titulo: 'Fechar a leitura das faturas para o membro?' }).pendencia.id, 'P-003', 'depois de resolvida, a mesma pergunta abre outra');
});

test('a caixa recusa o que não se entende', () => {
  const { dados, travas } = pastas();
  assert.throws(() => novaPendencia(dados, travas, { titulo: ' ' }), /falta o título/);
  assert.throws(() => novaPendencia(dados, travas, { titulo: 'x', tipo: 'pedido' }), /--tipo é um de/);
  assert.throws(() => novaPendencia(dados, travas, { titulo: 'x', opcoes: ['uma'] }), /uma opção só/);
  assert.throws(() => novaPendencia(dados, travas, { titulo: 'x', achados: ['3'] }), /não é F-NNN/);
  novaPendencia(dados, travas, { titulo: 'Qual?', opcoes: ['a', 'b'] });
  assert.throws(() => responderPendencia(dados, travas, 'P-001', '3'), /não há a 3/);
  assert.throws(() => responderPendencia(dados, travas, 'P-009', 'a'), /não há P-009/);
  assert.throws(() => resolverPendencia(dados, travas, 'P-001', ''), /falta --nota/);
  writeFileSync(join(dados, 'pendencias.json'), '{"pendencias":[{"id":"P-001"}]}');
  assert.throws(() => lerPendencias(dados), /estragada/);
});

test('pendencia pelo CLI: nova, lista, responder, resolver', async () => {
  const projeto = join(raiz, `p${++n}`);
  mkdirSync(join(projeto, 'supabase'), { recursive: true });
  writeFileSync(join(projeto, 'supabase', 'config.toml'), 'project_id = "teste"\n');
  const saida: string[] = [];
  const cli = (...args: string[]) => rodar([...args, '--projeto', projeto], (t) => saida.push(t));

  assert.equal(await cli('pendencia', 'nova', '--tipo', 'decisao', '--titulo', 'Qual conserto?', '--opcao', 'A', '--opcao', 'B', '--achado', 'F-001'), SAIDA.ok);
  assert.match(saida.at(-1)!, /Guardada na caixa: P-001/);
  assert.equal(await cli('pendencia', 'lista'), SAIDA.ok);
  assert.match(saida.join('\n'), /1 esperando resposta[^]*P-001 \[decisão, aberta\] Qual conserto\?[^]*1\. A[^]*2\. B/);
  assert.equal(await cli('pendencia', 'responder', 'P-001', '--resposta', '2'), SAIDA.ok);
  assert.equal(await cli('pendencia', 'resolver', 'P-001', '--nota', 'feito o B'), SAIDA.ok);
  saida.length = 0;
  assert.equal(await cli('pendencia', 'lista'), SAIDA.ok);
  assert.match(saida.join('\n'), /caixa está vazia/);
  assert.equal(await cli('pendencia', 'responder', 'P-001', '--resposta', 'x'), SAIDA.uso, 'erro da caixa é erro de uso');
  assert.equal(await cli('pendencia', 'nova'), SAIDA.uso);
  const arquivo = JSON.parse(readFileSync(join(projeto, '.ronda', 'dados', 'pendencias.json'), 'utf8'));
  assert.equal(arquivo.pendencias[0].resposta.texto, 'opção 2: B');
  assert.equal(arquivo.pendencias[0].resolucao.texto, 'feito o B');
});
