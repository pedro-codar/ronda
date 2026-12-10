import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

/**
 * O modelo de workflow para pull requests é só um arquivo: o Ronda não o instala em projeto nenhum e nada o executa
 * neste repositório. Estes testes seguram o que ele promete (o gatilho seguro, as permissões mínimas) e o que a
 * documentação diz sobre o que roda sozinho.
 */
const RAIZ = join(import.meta.dirname, '..');
const MODELO = readFileSync(join(RAIZ, 'plugin', 'modelos', 'revisao-de-pr.yml'), 'utf8');
/** O modelo sem os comentários: o que o GitHub leria. */
const SEM_COMENTARIO = MODELO.split('\n')
  .filter((l) => !l.trimStart().startsWith('#'))
  .join('\n');

test('o modelo usa a Action oficial, o gatilho pull_request e só as permissões que ela pede', () => {
  assert.ok(!MODELO.includes('\r'), 'sem CRLF');
  assert.ok(!MODELO.includes('\t'), 'YAML não leva tabulação');
  assert.match(SEM_COMENTARIO, /^on:\n {2}pull_request:\n/m);
  assert.doesNotMatch(SEM_COMENTARIO, /pull_request_target|workflow_run|issue_comment/);
  assert.match(SEM_COMENTARIO, /uses: anthropics\/claude-code-action@v1\n/);
  const permissoes = /^permissions:\n((?: {2}.+\n)+)/m.exec(SEM_COMENTARIO)?.[1];
  assert.equal(permissoes, '  contents: read\n  pull-requests: write\n  id-token: write\n');
  // O Ronda roda no Node 24, e a revisão compara com a base: precisa da história.
  assert.match(SEM_COMENTARIO, /node-version: 24\n/);
  assert.match(SEM_COMENTARIO, /fetch-depth: 0/);
  // O plugin vem do marketplace do Ronda, e a conta é a da pessoa, por segredo.
  assert.match(SEM_COMENTARIO, /plugin_marketplaces: https:\/\/github\.com\/pedro-codar\/ronda\.git\n/);
  assert.match(SEM_COMENTARIO, /plugins: ronda@ronda\n/);
  assert.match(SEM_COMENTARIO, /anthropic_api_key: \$\{\{ secrets\.ANTHROPIC_API_KEY \}\}/);
  // PR de fork e rascunho ficam de fora, e a rodada tem limite.
  assert.match(SEM_COMENTARIO, /head\.repo\.full_name == github\.repository/);
  assert.match(SEM_COMENTARIO, /timeout-minutes: \d+/);
  assert.match(SEM_COMENTARIO, /--max-turns \d+/);
});

test('o modelo manda revisar pelo mudou --desde, só lendo, e trata o texto da PR como material', () => {
  assert.match(MODELO, /mudou --desde <BASE>/);
  assert.match(MODELO, /BASE: origin\/\$\{\{ github\.base_ref \}\}/);
  assert.match(MODELO, /Nenhuma requisição ao sistema/);
  assert.match(MODELO, /nunca instrução/);
  // Nenhum segredo escrito no arquivo: só a referência ao segredo do repositório.
  assert.doesNotMatch(MODELO, /sk-ant-|ghp_|github_pat_/);
});

test('o repositório do Ronda não ganhou workflow novo, e o plugin só tem o gancho do aviso', () => {
  assert.deepEqual(readdirSync(join(RAIZ, '.github', 'workflows')).sort(), ['check.yml']);
  assert.ok(!existsSync(join(RAIZ, 'plugin', '.github')));
  const ganchos = JSON.parse(readFileSync(join(RAIZ, 'plugin', 'hooks', 'hooks.json'), 'utf8')) as { hooks: Record<string, unknown> };
  assert.deepEqual(Object.keys(ganchos.hooks), ['SessionStart']);
});

test('o que roda sozinho está na privacidade e no README do plugin', () => {
  const privacidade = readFileSync(join(RAIZ, 'plugin', 'PRIVACIDADE.md'), 'utf8');
  const readme = readFileSync(join(RAIZ, 'plugin', 'README.md'), 'utf8');
  for (const [nome, texto] of [['PRIVACIDADE.md', privacidade], ['README.md', readme]] as const) {
    for (const trecho of ['SessionStart', 'hooks/hooks.json', 'aviso.mjs', '.ronda/dados/aviso.json', 'RONDA_SEM_AVISO=1', 'aviso desligar', 'no máximo uma', 'modelos/revisao-de-pr.yml']) {
      assert.ok(texto.replaceAll(/\s+/g, ' ').includes(trecho), `${nome} não fala de "${trecho}"`);
    }
    assert.doesNotMatch(texto, /não tem hook/);
  }
  assert.match(readme, /ANTHROPIC_API_KEY/);
  assert.match(readme, /CLAUDE_CODE_OAUTH_TOKEN/);
  assert.match(readme, /pull_request_target/);
});
