import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { NotLocalError } from '../src/guard.ts';
import { abrirProjeto, chavesLocais, ConfigError, garantirDados, lerPortas, lerStatusEnv, PORTAS_PADRAO } from '../src/projeto.ts';
import { RONDA_DIR } from '../src/cli.ts';
import { parseToml } from '../src/toml.ts';

const dir = mkdtempSync(join(tmpdir(), 'ronda-projeto-'));
after(() => rmSync(dir, { recursive: true, force: true }));

test('as portas vêm do config.toml do projeto (o do exemplo usa as 563xx)', () => {
  const { projectId, portas } = lerPortas(readFileSync(join(RONDA_DIR, 'exemplo', 'supabase', 'config.toml'), 'utf8'));
  assert.equal(projectId, 'ronda-exemplo');
  assert.deepEqual(portas, { api: 56321, db: 56322, email: 56324 });
});

test('sem a linha da porta, vale a padrão do Supabase', () => {
  assert.deepEqual(lerPortas('project_id = "x"\n[api]\nenabled = true\n').portas, PORTAS_PADRAO);
});

test('o leitor de toml ignora comentário, lista e "#" dentro de aspas', () => {
  const t = parseToml('# topo\nproject_id = "a#b" # fim\n[api]\nport = 1234 # comentário\nschemas = ["public"]\n[db.pooler]\nport = 99\n');
  assert.equal(t['']?.project_id, 'a#b');
  assert.equal(t.api?.port, 1234);
  assert.equal(t.api?.schemas, undefined);
  assert.equal(t['db.pooler']?.port, 99);
  assert.throws(() => lerPortas('[api]\nport = "não"\n'), /porta válida/);
});

test('abrir o projeto monta os endereços locais pelas portas; sem config.toml, diz o que falta', () => {
  const raiz = join(dir, 'proj');
  mkdirSync(join(raiz, 'supabase'), { recursive: true });
  writeFileSync(join(raiz, 'supabase', 'config.toml'), '[api]\nport = 50001\n[db]\nport = 50002\n[inbucket]\nport = 50004\n');
  const p = abrirProjeto(raiz);
  assert.equal(p.apiUrl.host, '127.0.0.1:50001');
  assert.equal(p.dbUrl.port, '50002');
  assert.equal(p.emailUrl.port, '50004');
  assert.equal(p.dadosDir, join(raiz, '.ronda', 'dados'));
  assert.throws(() => abrirProjeto(join(dir, 'sem-supabase')), ConfigError);
});

test('.ronda/dados é criado e fica fora do git do projeto', () => {
  const rondaDir = join(dir, 'g', '.ronda');
  const p = { rondaDir, dadosDir: join(rondaDir, 'dados') };
  garantirDados(p);
  assert.match(readFileSync(join(rondaDir, '.gitignore'), 'utf8'), /^dados\/$/m);
  // Um .gitignore que o projeto já tinha ganha a linha, uma vez só.
  writeFileSync(join(rondaDir, '.gitignore'), 'outra-coisa');
  garantirDados(p);
  garantirDados(p);
  assert.equal(readFileSync(join(rondaDir, '.gitignore'), 'utf8'), 'outra-coisa\ndados/\n');
});

test('as chaves vêm do supabase status, e a API dele tem de ser a do config.toml e local', () => {
  const p = { raiz: dir, apiUrl: new URL('http://127.0.0.1:56321') };
  const status = (env: string) => () => env;
  assert.deepEqual(lerStatusEnv('ANON_KEY="abc"\nAPI_URL="http://127.0.0.1:56321"\nlixo'), { ANON_KEY: 'abc', API_URL: 'http://127.0.0.1:56321' });
  assert.equal(chavesLocais(p, status('API_URL="http://127.0.0.1:56321"\nANON_KEY="chave"')).anon, 'chave');
  assert.equal(chavesLocais(p, status('API_URL="http://127.0.0.1:56321"\nPUBLISHABLE_KEY="pub"')).anon, 'pub');
  assert.throws(() => chavesLocais(p, status('API_URL="http://127.0.0.1:54321"\nANON_KEY="x"')), /porta 54321/);
  assert.throws(() => chavesLocais(p, status('API_URL="https://fora.exemplo"\nANON_KEY="x"')), NotLocalError);
  assert.throws(() => chavesLocais(p, () => { throw new Error('não está de pé'); }), /está de pé/);
});
