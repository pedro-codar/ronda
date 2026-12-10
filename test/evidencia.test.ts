// A evidência: a forma que o juiz cobra, nenhum segredo no arquivo e a numeração com a trava.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { conferirEvidencia, EvidenciaInvalida, gravarEvidencia, LIMITE_DO_CORPO, lerEvidencias } from '../plugin/src/evidencia.ts';

const passo = (extra: Record<string, unknown> = {}) => ({
  ator: 'cliente',
  conta: 'conta-b@teste.example',
  pedido: { via: 'http', metodo: 'get', endereco: '/api/pedidos/p-1' },
  resposta: { status: 200, corpo: { id: 'p-1', obs: 'MARCA-A' } },
  observado: 'veio o pedido da conta A',
  ...extra,
});
const base = { parte: 'rota GET /api/pedidos/:id', prova: 'leitura', veredito: 'vazou', controle: passo({ conta: 'conta-a@teste.example' }), tentativa: passo(), conclusao: 'Um cliente lê o pedido de outro.' };
const problemas = (x: unknown) => conferirEvidencia(x).problemas.join('\n');

test('a forma que o juiz cobra: tentativa sempre, controle menos no limite e no inconclusivo, desfazer na escrita que vazou', () => {
  assert.equal(problemas(base), '');
  assert.match(problemas({ ...base, tentativa: undefined }), /falta "tentativa"/);
  assert.match(problemas({ ...base, controle: undefined }), /falta "controle".*regra 1/);
  assert.equal(problemas({ ...base, controle: undefined, veredito: 'inconclusivo', conclusao: 'a conta A também não leu: a rota quebrou para todos' }), '');
  assert.match(problemas({ ...base, prova: 'escrita' }), /leva "desfazer"/);
  assert.equal(problemas({ ...base, prova: 'escrita', desfazer: passo({ pedido: { metodo: 'PATCH', endereco: '/api/pedidos/p-1', corpo: { obs: 'antes' } }, observado: 'voltou ao que era' }) }), '');
  assert.match(problemas({ ...base, prova: 'limite', controle: undefined }), /"repeticoes"/);
  assert.equal(problemas({ ...base, prova: 'limite', controle: undefined, tentativa: passo({ repeticoes: { vezes: 30, status: { '200': 30 } } }) }), '');
  assert.match(problemas({ ...base, prova: 'palpite', veredito: 'talvez' }), /"prova" é[\s\S]*"veredito" é/);
  assert.match(problemas({ ...base, tentativa: { ator: 'cliente', pedido: {}, resposta: {} } }), /pedido\.endereco[\s\S]*resposta\.status[\s\S]*observado/);
  assert.match(problemas({ ...base, conclusao: ' ' }), /falta "conclusao"/);
  // A tentativa que não achou nada também é evidência: sem achado, null ou vazio valem; o id errado diz o que se espera.
  assert.equal(problemas({ ...base, veredito: 'protegido', achado: null }), '');
  assert.equal(conferirEvidencia({ ...base, veredito: 'protegido', achado: null }).evidencia!.achado, undefined);
  assert.equal(problemas({ ...base, achado: '' }), '');
  assert.equal(conferirEvidencia({ ...base, achado: ' F-012 ' }).evidencia!.achado, 'F-012');
  assert.match(problemas({ ...base, achado: 'achado 12' }), /"achado" é o id de um achado \(F-NNN\), ou fica de fora \(ou null\)[^\n]*veio "achado 12"/);
  // O resultado da SDK vale como status.
  assert.equal(problemas({ ...base, tentativa: passo({ pedido: { via: 'sdk', endereco: 'pedidos/p-1' }, resposta: { status: 'ok', corpo: { obs: 'MARCA-A' } } }) }), '');
});

test('nenhum segredo vai para o arquivo: campos de segredo, cabeçalhos, tokens soltos e dado de gente', () => {
  const token = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0';
  const { evidencia } = conferirEvidencia({
    ...base,
    tentativa: passo({
      pedido: { metodo: 'POST', endereco: `/api/login?token=${token}`, corpo: { email: 'conta-b@teste.example', senha: 'senha-de-teste', password: 'x' } },
      resposta: { status: 200, cabecalhos: { 'Content-Type': 'application/json', 'Set-Cookie': `sessao=${token}`, Authorization: `Bearer ${token}` }, corpo: { access_token: token, dono: 'maria@empresa.com.br', cpf: '123.456.789-09' } },
      observado: `com o token ${token} a conta B entrou`,
    }),
  });
  assert.ok(evidencia);
  const t = JSON.stringify(evidencia);
  assert.doesNotMatch(t, new RegExp(token));
  assert.doesNotMatch(t, /senha-de-teste|maria@|123\.456|set-cookie|authorization/i);
  assert.match(t, /"senha":"<apagado>"/);
  assert.match(t, /"content-type":"application\/json"/);
  assert.match(t, /conta-b@teste\.example/);
  assert.equal(evidencia.tentativa.pedido.metodo, 'POST');
  // O corpo grande é cortado, e a evidência diz.
  const grande = conferirEvidencia({ ...base, tentativa: passo({ resposta: { status: 200, corpo: 'x'.repeat(LIMITE_DO_CORPO + 10) } }) }).evidencia!;
  assert.equal(grande.tentativa.resposta.cortado, true);
  assert.equal(String(grande.tentativa.resposta.corpo).length, LIMITE_DO_CORPO);
});

test('a numeração: E-001, E-002..., sem repetir com sessões ao mesmo tempo; a forma errada não grava', async () => {
  const dados = mkdtempSync(join(tmpdir(), 'ronda-evidencia-'));
  const travas = join(dados, 'travas');
  assert.equal(gravarEvidencia(dados, travas, base).id, 'E-001');
  assert.throws(() => gravarEvidencia(dados, travas, { ...base, controle: undefined }), EvidenciaInvalida);
  assert.equal(gravarEvidencia(dados, travas, base, new Date('2026-12-04T10:00:00Z')).id, 'E-002');
  const script = join(dados, 'concorre.mts');
  writeFileSync(
    script,
    `import { gravarEvidencia } from ${JSON.stringify(new URL('../plugin/src/evidencia.ts', import.meta.url).href)};
for (let i = 0; i < 4; i++) gravarEvidencia(${JSON.stringify(dados)}, ${JSON.stringify(travas)}, ${JSON.stringify(base)});`,
  );
  await Promise.all(['1', '2', '3'].map(() => promisify(execFile)(process.execPath, [script])));
  const ids = lerEvidencias(dados).map((e) => e.id);
  assert.equal(ids.length, 14);
  assert.equal(new Set(ids).size, 14);
  assert.equal(JSON.parse(readFileSync(join(dados, 'evidencias', 'E-002.json'), 'utf8')).data, '2026-12-04T10:00:00.000Z');
});
