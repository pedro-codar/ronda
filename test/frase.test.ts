// A frase de instalação aparece em dois lugares (a página do site e o README do plugin): as duas cópias são iguais,
// e a frase leva o que o primeiro teste cego mostrou que faltava.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const RAIZ = join(import.meta.dirname, '..');

function daPagina(): string {
  const html = readFileSync(join(RAIZ, 'docs', 'index.html'), 'utf8').replaceAll('\r\n', '\n');
  const m = /<pre class="frase" id="frase">([\s\S]*?)<\/pre>/.exec(html);
  assert.ok(m, 'a página não tem a frase (<pre id="frase">)');
  return m[1]!.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&amp;', '&');
}

function doReadme(): string {
  const md = readFileSync(join(RAIZ, 'plugin', 'README.md'), 'utf8').replaceAll('\r\n', '\n');
  const m = /## Instale em 1 minuto[\s\S]*?```text\n([\s\S]*?)\n```/.exec(md);
  assert.ok(m, 'o README não tem a frase em "Instale em 1 minuto"');
  return m[1]!;
}

test('a frase de instalação é a mesma na página e no README', () => {
  assert.equal(daPagina(), doReadme());
});

test('a frase diz o próximo passo, o arquivo de configurações certo e os comandos do plano B com o @ comum', () => {
  const f = doReadme();
  assert.match(f, /Ao terminar cada passo, me diga em uma linha o que fez e qual é o próximo/);
  assert.match(f, /arquivo de configurações deste Claude Code \(normalmente `~\/\.claude\/settings\.json`; se a variável `CLAUDE_CONFIG_DIR` estiver definida, o `settings\.json` dessa pasta\)/);
  assert.match(f, /num bloco de código, para eu copiar/);
  assert.match(f, /^ {3}\/plugin marketplace add pedro-codar\/ronda$/m);
  assert.match(f, /^ {3}\/plugin install ronda@ronda$/m);
  assert.doesNotMatch(f, /[＠﹫]/, 'só o @ comum do teclado');
});
