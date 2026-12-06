import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';

/**
 * O Ronda nasceu de uma ferramenta feita para um sistema só. Nada daquele sistema pode chegar aqui: nem nome,
 * nem tabela, nem dado de teste, nem gente. Os termos ficam em base64 para este arquivo também não carregar
 * nenhum deles por escrito.
 */
const PROIBIDOS = [
  'Z2VzdGFvam9pYQ==',
  'Z2VzdMOjbyBqb2lh',
  'Z2VzdGFvIGpvaWE=',
  'YmVsbGEgbHV6',
  'Y2FuYXJpby1hLTkx',
  'NWUwMDAwMDAtMDAwMC00MDAwLWEwMDA=',
  'cmV2ZW5kZWRvcmE=',
  'bWFsZXRh',
  'c2VudGluZWxh',
  'a2tpeHl2dGlkaWtqanVkY3NsZnE=',
  'am9pYQ==',
  'cmFtb24=',
].map((b) => Buffer.from(b, 'base64').toString('utf8'));

/** A convenção de nome de tabela daquele sistema (`<nome>_tb`). */
const TABELA_COM_SUFIXO = /\b[a-z0-9_]+_tb\b/i;

/** A raiz do repositório: o teste confere tudo, o plugin e o que fica fora dele (exemplos, testes, CI). */
const RAIZ = join(import.meta.dirname, '..');

const ESTE_ARQUIVO = relative(RAIZ, import.meta.filename).replaceAll('\\', '/');

function git(args: string[]): string {
  return execFileSync('git', args, { cwd: RAIZ, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
}

function rastros(texto: string): string[] {
  const minusculo = texto.toLowerCase();
  const achados = PROIBIDOS.filter((termo) => minusculo.includes(termo));
  const tabela = TABELA_COM_SUFIXO.exec(texto);
  if (tabela) achados.push(tabela[0]);
  return achados;
}

test('nenhum arquivo do repositório carrega rastro do sistema de origem', () => {
  const arquivos = git(['ls-files', '--cached', '--others', '--exclude-standard', '-z'])
    .split('\0')
    .filter((caminho) => caminho && caminho !== ESTE_ARQUIVO);
  const problemas: string[] = [];
  for (const caminho of arquivos) {
    let texto: string;
    try {
      texto = readFileSync(join(RAIZ, caminho), 'utf8');
    } catch {
      continue; // apagado no disco e ainda no índice
    }
    const achados = rastros(`${caminho}\n${texto}`);
    if (achados.length) problemas.push(`${caminho}: ${achados.length} termo(s) proibido(s)`);
  }
  assert.deepEqual(problemas, []);
});

test('nenhuma mensagem de commit carrega rastro do sistema de origem', () => {
  let log = '';
  try {
    log = git(['log', '--format=%H%n%B%x00']);
  } catch {
    return; // repositório ainda sem commit
  }
  const problemas = log
    .split('\0')
    .filter((commit) => rastros(commit.split('\n').slice(1).join('\n')).length)
    .map((commit) => commit.trim().slice(0, 12));
  assert.deepEqual(problemas, []);
});

test('o detector acha o que deve achar', () => {
  assert.ok(rastros(`select * from public.${'clientes'}_tb`).length);
  assert.ok(rastros(PROIBIDOS.at(0) ?? '').length);
  assert.deepEqual(rastros('organizacoes, membros, projetos, tarefas'), []);
});
