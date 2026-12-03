import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { RONDA_DIR, rodar, SAIDA, versao } from '../src/cli.ts';

test('versao diz o nome e a versão do package.json', () => {
  assert.match(versao(), /^ronda \d+\.\d+\.\d+$/);
});

test('comando desconhecido é erro de uso, com a ajuda junto', async () => {
  const saida: string[] = [];
  assert.equal(await rodar(['nao-existe'], (t) => saida.push(t)), SAIDA.uso);
  assert.match(saida.join('\n'), /Comandos:/);
});

test('o CLI roda direto pelo node, sem etapa de build', () => {
  const saida = execFileSync(process.execPath, [join(RONDA_DIR, 'src', 'cli.ts'), 'versao'], { encoding: 'utf8' });
  assert.equal(saida.trim(), versao());
});
