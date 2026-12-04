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

test('achado suspeita e achado muda valem no modo rápido (sem o cenário); achado novo segue do completo', async () => {
  const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  for (const comConfig of [false, true]) {
    const raiz = mkdtempSync(join(tmpdir(), 'ronda-suspeita-'));
    if (comConfig) {
      mkdirSync(join(raiz, 'supabase'));
      writeFileSync(join(raiz, 'supabase', 'config.toml'), 'project_id = "x"\n');
    }
    const saida: string[] = [];
    const out = (t: string) => saida.push(t);
    assert.equal(await rodar(['achado', 'suspeita', '--projeto', raiz, '--alvo', 'projetos', '--perigo', 'alto', '--nota', 'a policy só confere o login'], out), SAIDA.ok);
    assert.match(saida.join('\n'), /F-001 \(de-fora, projetos, quem explora: sem-login, aberto, suspeita forte, perigo alto\)/);
    assert.equal(await rodar(['achado', 'muda', 'F-001', '--projeto', raiz, '--atacante', 'empresa-b', '--nota', 'quem explora é outra empresa'], out), SAIDA.ok);
    assert.match(saida.join('\n'), /quem explora: empresa-b/);
    assert.notEqual(await rodar(['achado', 'novo', '--projeto', raiz, '--area', 'a', '--alvo', 'b', '--atacante', 'sem-login', '--perigo', 'alto', '--nota', 'x'], out), SAIDA.ok);
  }
});
