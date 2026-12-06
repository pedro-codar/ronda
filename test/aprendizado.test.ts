// O aprendizado do projeto, a trava mínima (mascarar) e o sim único.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { aprender, lerAprendizado } from '../plugin/src/aprendizado.ts';
import { autorizar, lerAutorizacao, retirarAutorizacao } from '../plugin/src/autorizacao.ts';
import { mascarar } from '../plugin/src/guard.ts';

const tmp = () => mkdtempSync(join(tmpdir(), 'ronda-auto-'));

test('mascarar: tokens, chaves, senhas, cookies, e-mail de gente e documentos saem; o e-mail de teste fica', () => {
  const t = mascarar(
    'Authorization: Bearer abcdefghijklmnopqrstuvwxyz eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc sb_secret_abcdefghijk sk_live_1234567890abcdef ' +
      '{"password":"hunter2"} ?token=xyz senha=abc123 cookie: sessao=zzz joana@empresa.com.br aluno-a@exemplo.test 529.982.247-25 (11) 98765-4321',
  );
  for (const x of ['abcdefghijklmnop', 'eyJ', 'sb_secret', 'sk_live', 'hunter2', 'xyz', 'abc123', 'sessao=zzz', 'joana@', '529.982', '98765']) assert.ok(!t.includes(x), `${x} ficou: ${t}`);
  assert.ok(t.includes('aluno-a@exemplo.test'));
  assert.equal(mascarar('em 2026-12-04, 3 linhas, status 200'), 'em 2026-12-04, 3 linhas, status 200');
  // O token solto, sem rótulo: hex ou base64url longo, com letra e número.
  assert.equal(mascarar('a sessão 1966ca502c53491104b7abcc3250d4754ea582dc9449e26a abriu'), 'a sessão <token apagado> abriu');
  assert.equal(mascarar('chave Zm9vYmFyYmF6cXV4cXV1eDEyMzQ1Njc4OTA_-xyz'), 'chave <token apagado>');
  assert.equal(mascarar('a_funcao_que_confere_o_dono_do_pedido_inteiro'), 'a_funcao_que_confere_o_dono_do_pedido_inteiro');
});

test('o aprendizado do projeto entra sem aprovação, mascarado e com a data', () => {
  const arq = join(tmp(), 'aprendizado.json');
  aprender(arq, 'falso-alarme', 'a tabela de cidades é pública de propósito; token=abc', new Date('2026-12-04T10:00:00Z'));
  aprender(arq, 'negocio', 'o atendente vê todos os pedidos', new Date('2026-12-05T10:00:00Z'));
  const a = lerAprendizado(arq);
  assert.deepEqual(a.map((x) => [x.data, x.tipo]), [['2026-12-04', 'falso-alarme'], ['2026-12-05', 'negocio']]);
  assert.doesNotMatch(a[0]!.texto, /abc/);
  assert.throws(() => aprender(arq, 'outro', 'x'), /o tipo é/);
});

test('o sim único: gravado com quem e quando; o da 0.x vale; retirar apaga os dois', () => {
  const dados = tmp();
  assert.equal(lerAutorizacao(dados), undefined);
  mkdirSync(join(dados, 'rapido'));
  writeFileSync(join(dados, 'rapido', 'aprovacao.json'), JSON.stringify({ host: 'x.supabase.co', data: '2026-12-01T10:00:00Z', por: 'a pessoa', teto: 30, leituras: 5 }));
  assert.equal(lerAutorizacao(dados)?.por, 'a pessoa');
  assert.throws(() => autorizar(dados, ' '), /quem disse sim/);
  assert.match(autorizar(dados, 'a pessoa, na conversa').pergunta, /com contas que eu mesmo criar/);
  assert.equal(lerAutorizacao(dados)?.por, 'a pessoa, na conversa');
  assert.equal(retirarAutorizacao(dados), true);
  assert.equal(lerAutorizacao(dados), undefined);
});
