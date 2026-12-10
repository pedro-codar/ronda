import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { COMANDOS, OPCOES } from '../plugin/src/cli.ts';

/**
 * O catálogo, a SKILL e o README ensinam o Claude da pessoa. Se citarem um comando que o CLI não tem, o Claude perde
 * tempo procurando (o teste cego da 1.15.0 achou `canal --provocar-como`, `cenario apagar` e `conserto refazer`, que
 * saíram no núcleo 1.0). Este teste lê os trechos de código dessas páginas e recusa o subcomando que não existe.
 */
const RAIZ = join(import.meta.dirname, '..');
const PLUGIN = join(RAIZ, 'plugin');

/** Os comandos do CLI de antes do núcleo 1.0 que não voltaram. `req` fica de fora: é a notação dos exemplos (`_COMO-USAR.md`). */
const SAIRAM = ['agenda', 'ambiente', 'aprovar', 'areas', 'canal', 'catalogo', 'cenario', 'conserto', 'exclusivo', 'lab', 'mapa', 'perfil', 'pista', 'rapido', 'reteste', 'token', 'varredura'];

/** As opções que o CLI aceita (`--projeto`, `--sem-comprovar`...), mais as de sempre. */
const FLAGS = new Set([...Object.keys(OPCOES), 'help', 'version']);

function paginas(): string[] {
  const md = (pasta: string): string[] =>
    readdirSync(pasta, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? md(join(pasta, e.name)) : e.name.endsWith('.md') ? [join(pasta, e.name)] : []));
  return [...md(join(PLUGIN, 'catalogo')), ...md(join(PLUGIN, 'skills')), join(PLUGIN, 'README.md'), join(RAIZ, 'README.md')];
}

/** Os trechos de código de uma página: cada linha de bloco ``` e cada `trecho` em linha. */
export function trechos(texto: string): string[] {
  const out: string[] = [];
  let emBloco = false;
  for (const linha of texto.replaceAll('\r\n', '\n').split('\n')) {
    if (linha.trimStart().startsWith('```')) {
      emBloco = !emBloco;
      continue;
    }
    if (emBloco) out.push(linha.trim());
    else for (const m of linha.matchAll(/`([^`]+)`/g)) out.push(m[1]!.trim());
  }
  return out;
}

/** O que está errado num trecho: comando que saiu, subcomando ou opção que o CLI não tem. */
export function problemasDo(trecho: string): string[] {
  const problemas: string[] = [];
  // `ronda <comando> ...` em qualquer ponto do trecho, ou o trecho que começa por um comando.
  const citacoes: string[] = [];
  for (const m of trecho.matchAll(/(?:^|[\s(;|&])ronda ([a-z][a-z-]*.*)$/g)) citacoes.push(m[1]!);
  const primeira = /^([a-z][a-z-]*)\b/.exec(trecho)?.[1];
  if (primeira && (primeira in COMANDOS || SAIRAM.includes(primeira))) citacoes.push(trecho);
  for (const c of citacoes) {
    const [comando, ...resto] = c.split(/\s+/);
    const seguinte = resto[0];
    if (SAIRAM.includes(comando!) && !(comando! in COMANDOS)) {
      // Sozinha, a palavra pode ser outra coisa (a coluna `token`); com subcomando ou opção, é o comando que saiu.
      if (seguinte !== undefined && /^(--?[a-z]|[a-z])/.test(seguinte)) problemas.push(`"${comando}" saiu do CLI no núcleo 1.0`);
      continue;
    }
    if (!(comando! in COMANDOS)) {
      if (c !== trecho) problemas.push(`"ronda ${comando}" não é comando do CLI`);
      continue;
    }
    const subs = COMANDOS[comando!]!;
    if (subs.length > 0 && seguinte !== undefined && /^[a-z][a-z-]*$/.test(seguinte) && !subs.includes(seguinte)) problemas.push(`"${comando} ${seguinte}" não existe (o ${comando} aceita: ${subs.join(', ')})`);
    for (const f of c.matchAll(/(?:^|\s)--([a-z][a-z-]*)/g)) if (!FLAGS.has(f[1]!)) problemas.push(`a opção --${f[1]} não existe no CLI`);
  }
  return problemas;
}

test('o catálogo, a SKILL e o README só citam comandos, subcomandos e opções que o CLI tem', () => {
  const erros: string[] = [];
  for (const arquivo of paginas()) {
    const nome = relative(RAIZ, arquivo).replaceAll('\\', '/');
    for (const t of trechos(readFileSync(arquivo, 'utf8'))) for (const p of problemasDo(t)) erros.push(`${nome}: \`${t}\`: ${p}`);
  }
  assert.deepEqual(erros, []);
});

test('o detector recusa o que saiu e aceita o que existe', () => {
  assert.deepEqual(problemasDo('cenario apagar'), ['"cenario" saiu do CLI no núcleo 1.0']);
  assert.deepEqual(problemasDo('conserto refazer'), ['"conserto" saiu do CLI no núcleo 1.0']);
  assert.match(problemasDo("canal --area x --como empresa-a --provocar-como empresa-a PATCH '/x'").join(), /canal/);
  assert.deepEqual(problemasDo('ronda rodada encerrar'), ['"rodada encerrar" não existe (o rodada aceita: abrir, olhei, falta, fechar, ver)']);
  assert.deepEqual(problemasDo('ronda painel --provocar'), ['a opção --provocar não existe no CLI']);
  assert.deepEqual(problemasDo('ronda inventa'), ['"ronda inventa" não é comando do CLI']);
  assert.deepEqual(problemasDo('ronda rodada fechar --sem-comprovar "<motivo>"'), []);
  assert.deepEqual(problemasDo('achado muda F-003 --estado fechado --evidencia E-002'), []);
  assert.deepEqual(problemasDo("req --area <área> --como empresa-a GET '/x'"), []);
  assert.deepEqual(problemasDo('token'), []);
  assert.deepEqual(problemasDo('node ${CLAUDE_PLUGIN_ROOT}/src/cli.ts'), []);
});

test('a lista de comandos acompanha o CLI', () => {
  const cli = readFileSync(join(PLUGIN, 'src', 'cli.ts'), 'utf8');
  const rodar = cli.slice(cli.indexOf('export function rodar('));
  const casos = new Set([...rodar.matchAll(/case '([a-z][a-z-]*)':/g)].map((m) => m[1]!));
  casos.add('proposta-interna');
  assert.deepEqual([...casos].sort(), Object.keys(COMANDOS).sort());
  const fontes = [cli, ...readdirSync(join(PLUGIN, 'src', 'comandos')).map((f) => readFileSync(join(PLUGIN, 'src', 'comandos', f), 'utf8'))].join('\n');
  for (const [comando, subs] of Object.entries(COMANDOS)) for (const s of subs) assert.ok(fontes.includes(`'${s}'`), `${comando} ${s} não aparece no código dos comandos`);
});
