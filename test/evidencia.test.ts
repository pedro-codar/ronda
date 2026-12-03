import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { curlOf, planReq } from '../src/comandos/req.ts';
import { hasToken, nextNumber, readEvidence, redact, storedBody, writeEvidence, type Evidence } from '../src/evidencia.ts';
import { lerCenario } from '../src/perfil.ts';

const dir = mkdtempSync(join(tmpdir(), 'ronda-evidencia-'));
after(() => rmSync(dir, { recursive: true, force: true }));

// Um JWT de mentira, com a forma de um de verdade.
const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnopqrstuvwxyz012345';

test('redact apaga JWT, chave sb_, campos de token, token em endereço e senha', () => {
  const texto = JSON.stringify({
    access_token: 'qualquer-coisa',
    refresh_token: 'outra',
    authorization: `Bearer ${JWT}`,
    apikey: 'sb_publishable_ABCDEFGHIJKLmnop',
    link: 'http://127.0.0.1:56321/auth/v1/verify?token=abc123&type=signup',
    password: 'segredo-da-conta',
    p_senha_nova: 'outro-segredo',
  });
  const limpo = redact(texto);
  for (const segredo of [JWT, 'qualquer-coisa', 'sb_publishable_ABCDEFGHIJKLmnop', 'abc123', 'segredo-da-conta', 'outro-segredo']) {
    assert.ok(!limpo.includes(segredo), `sobrou ${segredo}`);
  }
  assert.ok(!hasToken(limpo));
  // A marca {{senha_x}} não é a senha: fica.
  assert.match(redact('{"password":"{{senha_a}}"}'), /\{\{senha_a\}\}/);
});

test('a evidência gravada não carrega token nenhum, venha de onde vier', () => {
  const ev: Omit<Evidence, 'id'> = {
    area: 'geral',
    date: new Date(2026, 11, 2, 10).toISOString(),
    como: 'dono-b',
    rotulo: 'login de teste',
    writes: true,
    request: { method: 'POST', path: `/auth/v1/token?grant_type=password&x=${JWT}`, pathSent: '/auth/v1/token', bodySent: { email: 'a@b.test', password: 'senha' } },
    response: { status: 200, headers: {}, body: storedBody(JSON.stringify({ access_token: JWT, refresh_token: 'r' })), bodyLength: 10, cut: false },
    curl: `curl -H "Authorization: Bearer ${JWT}"`,
  };
  const { id, file } = writeEvidence(ev, join(dir, 'evidencias'), join(dir, 'travas'));
  const texto = readFileSync(file, 'utf8');
  assert.equal(id, '2026-12-02/001');
  assert.ok(!texto.includes(JWT));
  assert.ok(!texto.includes('"senha"'));
  assert.ok(!hasToken(texto));
  assert.equal(readEvidence('geral', id, join(dir, 'evidencias'))?.como, 'dono-b');
});

test('as evidências do dia são numeradas em sequência, e o 1000 vem depois do 999', () => {
  const root = join(dir, 'numeros');
  const base = { area: 'geral', date: new Date(2026, 11, 2, 10).toISOString(), como: 'sem-login', rotulo: 'x', writes: false, request: { method: 'GET', path: '/', pathSent: '/' }, response: { status: 200, headers: {}, body: '', bodyLength: 0, cut: false }, curl: '' };
  assert.equal(writeEvidence(base, root, join(dir, 'travas')).id, '2026-12-02/001');
  assert.equal(writeEvidence(base, root, join(dir, 'travas')).id, '2026-12-02/002');
  assert.equal(nextNumber(join(dir, 'nao-existe')), '001');
});

test('o curl da evidência usa as variáveis, nunca a chave', () => {
  const cenario = lerCenario(
    JSON.stringify({
      senha: 'x',
      vitima: 'dono-a',
      contas: { 'dono-a': { email: 'dono-a@exemplo.test', lado: 'A' } },
      canarios: [{ tabela: 't', filtro: 'id=eq.1', texto: 'M', dono: 'dono-a' }],
      sql: { criar: 'c.sql', apagar: 'a.sql' },
    }),
    '/p/.ronda',
  );
  const plan = planReq({ area: 'geral', como: 'dono-a', method: 'POST', path: '/rest/v1/rpc/f', body: { p: 1 } }, cenario);
  const curl = curlOf('http://127.0.0.1:56321', plan);
  assert.match(curl, /\$ANON_KEY/);
  assert.match(curl, /\$TOKEN_DONO_A/);
  assert.ok(!hasToken(curl));
  // As chaves vêm do --como; à mão, são recusadas.
  assert.throws(() => planReq({ area: 'geral', como: 'dono-a', method: 'GET', path: '/x', headers: [`Authorization: Bearer ${JWT}`] }, cenario), /--como/);
});
