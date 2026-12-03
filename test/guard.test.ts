import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertLocalUrl, NotLocalError, RefusedError } from '../src/guard.ts';
import { requestUrl } from '../src/http.ts';
import { clientConfig } from '../src/db.ts';
import { planReq } from '../src/comandos/req.ts';
import { lerCenario } from '../src/perfil.ts';

const aceitas = [
  'postgresql://postgres:postgres@127.0.0.1:56322/postgres',
  'postgres://postgres@localhost:56322/postgres',
  'http://127.0.0.1:56321',
  'http://localhost:3000/painel',
  'http://[::1]:56321',
  'http://127.0.0.2:56321',
];

const recusadas: Array<[string, string]> = [
  ['https://app.exemplo.com', 'host de fora'],
  ['http://192.168.0.10:56321', 'endereço da rede local não é loopback'],
  ['http://127.0.0.1@fora.exemplo/', 'truque do userinfo: o host real é outro'],
  ['http://127.0.0.1.fora.exemplo/', 'prefixo de loopback num domínio de fora'],
  ['http://localhost.fora.exemplo/', 'prefixo localhost num domínio de fora'],
  ['postgresql://postgres@127.0.0.1:56322/postgres?host=fora.exemplo', 'troca de host pela query'],
  ['postgresql://postgres@127.0.0.1:56322/postgres?hostaddr=10.0.0.1', 'troca de hostaddr pela query'],
  ['postgresql:///postgres', 'host vazio cai no PGHOST'],
  ['postgresql://postgres@0x7f.1:56322/postgres', 'grafia não canônica do loopback'],
  ['postgresql://postgres@127.0.0.1,fora.exemplo:56322/postgres', 'lista com vários hosts'],
  ['ftp://127.0.0.1/', 'protocolo não permitido'],
  ['não é url', 'não dá para interpretar'],
];

for (const raw of aceitas) {
  test(`a trava aceita ${raw}`, () => {
    assert.doesNotThrow(() => assertLocalUrl(raw, 'TESTE'));
  });
}

for (const [raw, porque] of recusadas) {
  test(`a trava recusa ${raw} (${porque})`, () => {
    assert.throws(() => assertLocalUrl(raw, 'TESTE'), NotLocalError);
  });
}

test('a mensagem de erro da trava nunca repete a senha', () => {
  try {
    assertLocalUrl('postgresql://postgres:s3cr3t@db.exemplo.com:5432/postgres', 'TESTE');
    assert.fail('devia ter lançado erro');
  } catch (err) {
    assert.ok(err instanceof NotLocalError);
    assert.ok(!(err as Error).message.includes('s3cr3t'));
  }
});

test('a URL final da requisição passa pela trava, mesmo com caminho malicioso', () => {
  const api = new URL('http://127.0.0.1:56321');
  assert.equal(requestUrl(api, '/rest/v1/tarefas?id=eq.1').host, '127.0.0.1:56321');
  // "//host" no começo do caminho viraria outro host numa concatenação ingênua.
  assert.equal(requestUrl(api, '//fora.exemplo/x').host, '127.0.0.1:56321');
  assert.throws(() => requestUrl(new URL('http://fora.exemplo'), '/x'), NotLocalError);
});

test('o banco abre só local e em transação só de leitura', () => {
  const cfg = clientConfig(new URL('postgresql://postgres:postgres@127.0.0.1:56322/postgres'));
  assert.equal(cfg.host, '127.0.0.1');
  assert.match(String(cfg.options), /default_transaction_read_only=on/);
  assert.throws(() => clientConfig(new URL('postgresql://postgres@fora.exemplo:5432/postgres')), NotLocalError);
});

const cenario = lerCenario(
  JSON.stringify({
    senha: 'x',
    vitima: 'dono-a',
    contas: { 'dono-a': { email: 'dono-a@exemplo.test', lado: 'A' }, 'dono-b': { email: 'dono-b@exemplo.test', lado: 'B' } },
    marcas: { org_a: 'aaaa0000-0000-4000-a000-000000000010' },
    canarios: [{ tabela: 'tarefas', filtro: 'id=eq.{{org_a}}', texto: 'MARCA', dono: 'dono-a' }],
    sql: { criar: 'cenario/criar.sql', apagar: 'cenario/apagar.sql' },
  }),
  '/projeto/.ronda',
);

test('o req recebe o caminho, nunca a URL', () => {
  for (const path of ['https://fora.exemplo/rest/v1/x', 'http://127.0.0.1:56321/rest/v1/x', '//fora.exemplo/x']) {
    assert.throws(() => planReq({ area: 'geral', como: 'dono-a', method: 'GET', path }, cenario), RefusedError);
  }
});

test('o req só manda como sem-login ou uma conta do cenário', () => {
  assert.throws(() => planReq({ area: 'geral', como: 'alguem@fora.exemplo', method: 'GET', path: '/rest/v1/x' }, cenario), /--como inválido/);
  const plan = planReq({ area: 'geral', como: 'dono-b', method: 'GET', path: '/rest/v1/tarefas?org_id=eq.{{org_a}}' }, cenario);
  assert.equal(plan.pathSent, '/rest/v1/tarefas?org_id=eq.aaaa0000-0000-4000-a000-000000000010');
  assert.throws(() => planReq({ area: 'geral', como: 'dono-b', method: 'GET', path: '/rest/v1/x?id=eq.{{nao_existe}}' }, cenario), /marca desconhecida/);
});

test('o SQL do cenário não sai da pasta .ronda', () => {
  const base = { senha: 'x', vitima: 'a', contas: { a: { email: 'a@x.test', lado: 'A' } }, canarios: [{ tabela: 't', filtro: 'id=eq.1', texto: 'M', dono: 'a' }] };
  assert.throws(() => lerCenario(JSON.stringify({ ...base, sql: { criar: '../../fora.sql', apagar: 'a.sql' } }), '/projeto/.ronda'), /sai da pasta/);
  assert.throws(() => lerCenario(JSON.stringify({ ...base, contas: { a: { email: 'a@empresa.com', lado: 'A' } }, sql: { criar: 'c.sql', apagar: 'a.sql' } }), '/projeto/.ronda'), /\.test/);
});
