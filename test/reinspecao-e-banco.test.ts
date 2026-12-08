// A reinspeção só do que mudou no ar, o banco que publica por outro caminho e o olhei que só vale com a rodada aberta.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { addFinding, registrarCorrecao } from '../plugin/src/achados.ts';
import { faltamNaRodada, gravarInspecao, lerCobertura, lerRodada, partesHerdadas, registrarOlhadas } from '../plugin/src/cobertura.ts';
import { runProducao } from '../plugin/src/comandos/producao.ts';
import { runRodada } from '../plugin/src/comandos/rodada.ts';
import { lerSituacao } from '../plugin/src/painel/dados.ts';
import { paginaDaSituacao } from '../plugin/src/painel/pagina.ts';
import { correcaoNoAr, gitDe, lerCodigoLido, lerProducao, naoRodaNoAr, tocaAArea } from '../plugin/src/producao.ts';
import { abrirPasta } from '../plugin/src/projeto.ts';
import { evidenciaDeTeste } from './apoio.ts';

function git(dir: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=Teste', '-c', 'user.email=teste@exemplo.test', '-c', 'init.defaultBranch=main', '-c', 'core.autocrlf=false', '-C', dir, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function escrever(raiz: string, rel: string, texto: string): void {
  const f = join(raiz, ...rel.split('/'));
  mkdirSync(join(f, '..'), { recursive: true });
  writeFileSync(f, texto);
}

/** Um remoto local (bare), a pasta de trabalho (clone) e a cópia de quem publica. */
function repositorio(): { trabalho: string; outra: string } {
  const base = mkdtempSync(join(tmpdir(), 'ronda-reinspecao-'));
  const semente = join(base, 'semente');
  const remoto = join(base, 'remoto.git');
  mkdirSync(semente);
  git(base, 'init', '--quiet', '--bare', '-b', 'main', remoto);
  git(semente, 'init', '--quiet', '-b', 'main');
  escrever(semente, 'supabase/config.toml', 'project_id = "x"\n');
  escrever(semente, 'supabase/migrations/20260101000000_base.sql', 'create table public.contas (id uuid primary key);\n');
  escrever(semente, 'app/contas/lista.ts', "supabase.from('contas').select('*');\n");
  escrever(semente, 'app/painel/tela.ts', 'export const p = 1;\n');
  escrever(semente, 'app/avisos/tela.ts', 'export const a = 1;\n');
  git(semente, 'add', '-A');
  git(semente, 'commit', '--quiet', '-m', 'base');
  git(semente, 'remote', 'add', 'origin', remoto);
  git(semente, 'push', '--quiet', 'origin', 'main');
  const trabalho = join(base, 'trabalho');
  const outra = join(base, 'outra');
  git(base, 'clone', '--quiet', remoto, trabalho);
  git(base, 'clone', '--quiet', remoto, outra);
  return { trabalho, outra };
}

function publicar(outra: string, arquivos: Record<string, string>, branch = 'main'): string {
  git(outra, 'fetch', '--quiet', 'origin');
  git(outra, 'checkout', '--quiet', '-B', branch, 'origin/main');
  for (const [rel, texto] of Object.entries(arquivos)) escrever(outra, rel, texto);
  git(outra, 'add', '-A');
  git(outra, 'commit', '--quiet', '--allow-empty', '-m', 'publica');
  git(outra, 'push', '--quiet', '--force', 'origin', `${branch}:${branch}`);
  return git(outra, 'rev-parse', 'HEAD');
}

const NEGOCIO = { versao: 1, atores: [{ id: 'cliente', nome: 'Cliente', pode: [], nao_pode: [] }], valores: [], regras: [{ id: 'R-1', texto: 'Um cliente nunca vê a conta de outro.', areas: ['contas'], estado: 'nao-testada' }] };
const PARTES = {
  versao: 1 as const,
  areas: [
    { nome: 'contas', titulo: 'Contas', atores: ['cliente'] },
    { nome: 'avisos', titulo: 'Avisos', atores: ['cliente'] },
  ],
  partes: [
    { id: 'tabela contas', tipo: 'tabela', nome: 'contas', area: 'contas', onde: ['app/contas'] },
    { id: 'tela painel', tipo: 'tela', nome: 'painel', area: 'contas', onde: ['app/painel'] },
    { id: 'tabela avisos', tipo: 'tabela', nome: 'avisos', area: 'avisos', onde: ['app/avisos'] },
  ],
};

test('o que não roda no ar (testes, tipos gerados, documentação) não deixa área desatualizada', () => {
  for (const f of ['supabase/tests/contas.test.sql', 'src/__tests__/x.ts', 'app/contas/lista.spec.ts', 'src/integrations/supabase/types.d.ts', 'src/types/database.types.ts', 'lib/supabase-types.ts', 'docs/fluxos.md', 'README.md', 'api/gerado.generated.ts', 'tests/test_contas.py'])
    assert.equal(naoRodaNoAr(f), true, f);
  for (const f of ['supabase/migrations/20260101_x.sql', 'app/contas/lista.ts', 'src/tipos.ts', 'supabase/functions/aviso/index.ts', 'app/testemunhos/tela.ts'])
    assert.equal(naoRodaNoAr(f), false, f);
  const a = { nome: 'contas', caminhos: ['src/'], nomes: ['contas', 'avisos'] };
  const textos: Record<string, string> = { 'supabase/tests/x.test.sql': 'select * from public.contas;', 'supabase/migrations/1_a.sql': 'alter table public.contas add x int;' };
  assert.deepEqual(tocaAArea(a, ['src/types/database.types.ts', 'src/tela.ts', 'supabase/tests/x.test.sql', 'supabase/migrations/1_a.sql', 'src/LEIAME.md'], (f) => textos[f]), ['src/tela.ts', 'supabase/migrations/1_a.sql']);
});

test('as partes herdadas: só na área que mudou, só as que não mudaram, e nunca a área inteira', () => {
  const cob = { versao: 1 as const, olhadas: { 'tabela contas': { data: '2026-12-01T00:00:00Z', resultado: 'sem-vulnerabilidade' as const }, 'tela painel': { data: '2026-12-01T00:00:00Z', resultado: 'sem-vulnerabilidade' as const }, 'tabela avisos': { data: '2026-12-01T00:00:00Z', resultado: 'sem-vulnerabilidade' as const } } };
  assert.deepEqual(partesHerdadas(PARTES, ['contas'], cob, new Set(['tabela contas']), new Set(['contas'])), ['tela painel']);
  // A área que não mudou no ar: a pessoa pediu para olhar de novo, olha-se tudo.
  assert.deepEqual(partesHerdadas(PARTES, ['avisos'], cob, new Set(['tabela contas']), new Set(['contas'])), []);
  // Desatualizada sem nenhuma parte mudada: olha-se a área inteira.
  assert.deepEqual(partesHerdadas(PARTES, ['contas'], cob, new Set(), new Set(['contas'])), []);
  const r = { versao: 1 as const, aberta_em: '2026-12-05T00:00:00Z', areas: ['contas'], herdadas: ['tela painel'] };
  assert.deepEqual(faltamNaRodada(r, PARTES, cob).map((x) => x.id), ['tabela contas']);
});

test('a área desatualizada reabre só com o que mudou no ar; --tudo olha tudo; os tipos gerados e os testes não contam', () => {
  const { trabalho, outra } = repositorio();
  const p = abrirPasta(trabalho);
  runProducao(trabalho, undefined, {}, () => undefined);
  const antes = lerCodigoLido(p.dadosDir)!;
  writeFileSync(join(p.rondaDir, 'partes.json'), JSON.stringify(PARTES));
  writeFileSync(join(p.rondaDir, 'negocio.json'), JSON.stringify(NEGOCIO));
  for (const area of ['contas', 'avisos']) gravarInspecao(join(p.dadosDir, 'inspecoes'), { date: '2026-12-04T11:00:00.000Z', area, scope: 'x', who: 'a', commit: antes.commit! });
  const cobertura = join(p.dadosDir, 'cobertura.json');
  assert.deepEqual(registrarOlhadas(PARTES.partes.map((x) => ({ parte: x.id, resultado: 'sem-vulnerabilidade', nota: 'olhada' })), PARTES, cobertura, { versao: antes.curto!, agora: new Date('2026-12-04T10:00:00Z') }), []);
  // No ar: as contas mudaram; os tipos gerados e um teste SQL citam os avisos, mas não rodam no ar.
  publicar(outra, { 'app/contas/lista.ts': "supabase.from('contas').select('id');\n", 'app/avisos/database.types.ts': 'export type avisos = {};\n', 'supabase/tests/avisos.test.sql': 'select * from public.avisos;\n' });
  const linhas: string[] = [];
  runProducao(trabalho, undefined, {}, (t) => linhas.push(t));
  assert.ok(linhas.some((x) => /ÁREAS DESATUALIZADAS \(1\)/.test(x)), linhas.join('\n'));
  assert.ok(!linhas.some((x) => /Avisos \[avisos\]/.test(x)), linhas.join('\n'));

  const saida: string[] = [];
  const out = (t: string) => saida.push(t);
  assert.equal(runRodada(trabalho, 'abrir', { area: 'contas', candidatos: [], agora: new Date('2026-12-06T10:00:00Z') }, out), 0);
  assert.match(saida[0]!, /Rodada aberta: 1 área \(Contas \[contas\]\), 1 parte para olhar até o fim/);
  assert.ok(saida.some((x) => /Reinspeção do que mudou no ar: 1 parte não mudou .*\(tela painel\).*--tudo/.test(x)), saida.join('\n'));
  assert.deepEqual(lerRodada(join(p.dadosDir, 'rodada.json'))?.herdadas, ['tela painel']);
  assert.deepEqual(faltamNaRodada(lerRodada(join(p.dadosDir, 'rodada.json'))!, PARTES, lerCobertura(cobertura)).map((x) => x.id), ['tabela contas']);
  assert.equal(runRodada(trabalho, 'olhei', { parte: 'tabela contas', resultado: 'sem-vulnerabilidade', nota: 'filtra pela dona', agora: new Date('2026-12-06T10:10:00Z') }, out), 0);
  assert.equal(runRodada(trabalho, 'fechar', { por: 'teste', agora: new Date('2026-12-06T10:20:00Z') }, out), 0);

  // --tudo: a área inteira de novo, mesmo desatualizada.
  publicar(outra, { 'app/contas/lista.ts': "supabase.from('contas').select('id, dona');\n" });
  runProducao(trabalho, undefined, {}, () => undefined);
  saida.length = 0;
  assert.equal(runRodada(trabalho, 'abrir', { area: 'contas', tudo: true, candidatos: [], agora: new Date('2026-12-07T10:00:00Z') }, out), 0);
  assert.match(saida[0]!, /2 partes para olhar até o fim/);
  assert.equal(lerRodada(join(p.dadosDir, 'rodada.json'))?.herdadas, undefined);
});

test('o olhei só vale com a rodada aberta, aceita "achado" no singular e avisa a parte de fora da rodada', () => {
  const raiz = mkdtempSync(join(tmpdir(), 'ronda-olhei-'));
  mkdirSync(join(raiz, '.ronda', 'dados'), { recursive: true });
  writeFileSync(join(raiz, '.ronda', 'partes.json'), JSON.stringify(PARTES));
  writeFileSync(join(raiz, '.ronda', 'negocio.json'), JSON.stringify(NEGOCIO));
  const saida: string[] = [];
  const out = (t: string) => saida.push(t);
  assert.equal(runRodada(raiz, 'olhei', { parte: 'tabela contas', resultado: 'sem-vulnerabilidade', nota: 'filtra pela dona' }, out), 6);
  assert.match(saida[0]!, /Nada foi gravado: não há rodada aberta/);
  assert.equal(existsSync(join(raiz, '.ronda', 'dados', 'cobertura.json')), false);
  // O abrir recusado diz que a rodada não abriu, e termina com o código 6.
  saida.length = 0;
  assert.equal(runRodada(raiz, 'abrir', { area: 'contas', candidatos: [{ tipo: 'tabela', nome: 'clientes', arquivo: 'db.sql' }] }, out), 6);
  assert.match(saida[0]!, /^RODADA NÃO ABERTA/);

  assert.equal(runRodada(raiz, 'abrir', { area: 'contas', candidatos: [], agora: new Date('2026-12-06T10:00:00Z') }, out), 0);
  const files = { findings: join(raiz, '.ronda', 'dados', 'achados.json'), locks: join(raiz, '.ronda', 'dados', 'travas') };
  const f = addFinding({ target: 'tabela contas', area: 'contas', attacker: 'cliente', danger: 'alto', nivel: 'confirmada pelo código', prova: 'a policy não filtra pela dona', texto: { titulo: 'Um cliente vê a conta de outro' } }, files);
  const lote = join(raiz, 'lote.json');
  writeFileSync(lote, JSON.stringify([{ parte: 'tabela contas', resultado: 'vulneravel', achado: f.id }, { parte: 'tabela avisos', resultado: 'sem-vulnerabilidade', nota: 'lida' }]));
  saida.length = 0;
  assert.equal(runRodada(raiz, 'olhei', { arquivo: lote, agora: new Date('2026-12-06T10:10:00Z') }, out), 0);
  assert.deepEqual(lerCobertura(join(raiz, '.ronda', 'dados', 'cobertura.json')).olhadas['tabela contas']?.achados, [f.id]);
  assert.ok(saida.some((x) => /Fora das áreas desta rodada \(contas\): tabela avisos/.test(x)), saida.join('\n'));
  // Sem nenhum dos dois campos, a recusa diz o nome do campo.
  writeFileSync(lote, JSON.stringify([{ parte: 'tabela contas', resultado: 'vulneravel' }]));
  saida.length = 0;
  assert.equal(runRodada(raiz, 'olhei', { arquivo: lote }, out), 6);
  assert.ok(saida.some((x) => /precisa do campo "achados".*"achados": \["F-012"\]/.test(x)), saida.join('\n'));
});

test('o banco que publica por outro caminho: a correção de banco espera chegar lá; a do resto, não', () => {
  const { trabalho, outra } = repositorio();
  const p = abrirPasta(trabalho);
  const g = gitDe(trabalho);
  runProducao(trabalho, undefined, {}, () => undefined);
  // Sem nada anotado, o producao sugere (o deploy não fala do banco e o código tem as migrations).
  const linhas: string[] = [];
  runProducao(trabalho, 'ver', {}, (t) => linhas.push(t));
  runProducao(trabalho, undefined, {}, (t) => linhas.push(t));
  assert.ok(linhas.some((x) => /producao banco --caminho supabase\/migrations/.test(x)), linhas.join('\n'));

  const doBanco = publicar(outra, { 'supabase/migrations/20260301000000_corrige.sql': 'alter table public.contas enable row level security;\n' });
  const doSite = publicar(outra, { 'app/contas/lista.ts': "supabase.from('contas').select('id');\n" });
  runProducao(trabalho, undefined, {}, () => undefined);
  const ref = lerCodigoLido(p.dadosDir)!.commit!;
  assert.equal(correcaoNoAr(g, doBanco, ref, lerProducao(p.rondaDir)), 'publicada');

  const saida: string[] = [];
  assert.equal(runProducao(trabalho, 'banco', { caminhos: ['supabase/migrations', './supabase/functions/'] }, (t) => saida.push(t)), 0);
  assert.deepEqual(lerProducao(p.rondaDir)?.banco, { caminhos: ['supabase/migrations', 'supabase/functions'] });
  assert.match(saida[0]!, /espera até a pessoa dizer que publicou o banco/);
  assert.equal(correcaoNoAr(g, doBanco, ref, lerProducao(p.rondaDir)), 'aguardando-banco');
  assert.equal(correcaoNoAr(g, doSite, ref, lerProducao(p.rondaDir)), 'publicada');

  // O painel: corrigida no código e no site, aguardando o banco.
  const files = { findings: join(p.dadosDir, 'achados.json'), locks: join(p.dadosDir, 'travas') };
  const f = addFinding({ area: 'contas', target: 'contas', attacker: 'cliente', danger: 'alto', nivel: 'comprovada', evidencias: [evidenciaDeTeste(files, { parte: 'contas' })], texto: { titulo: 'Um cliente vê a conta de outro cliente' } }, files);
  registrarCorrecao(f.id, doBanco, files, '2026-12-04');
  let s = lerSituacao(p);
  assert.equal(s.numeros.aguardandoPublicacao, 1);
  assert.match(paginaDaSituacao(s), /corrigida no código e no site, aguardando a publicação do banco/);

  // A pessoa disse que publicou o banco até ali.
  assert.equal(runProducao(trabalho, 'banco', { commit: doBanco.slice(0, 10) }, () => undefined), 0);
  assert.equal(lerProducao(p.rondaDir)?.banco?.publicado_ate, doBanco);
  assert.equal(correcaoNoAr(g, doBanco, ref, lerProducao(p.rondaDir)), 'publicada');
  s = lerSituacao(p);
  assert.equal(s.numeros.aguardandoPublicacao, 0);

  // Com a branch do banco: só quando o commit chega a ela.
  runProducao(trabalho, 'banco', { branch: 'banco' }, () => undefined);
  runProducao(trabalho, undefined, {}, () => undefined);
  assert.equal(correcaoNoAr(g, doBanco, ref, lerProducao(p.rondaDir)), 'aguardando-banco');
  publicar(outra, {}, 'banco');
  runProducao(trabalho, undefined, {}, () => undefined);
  assert.equal(correcaoNoAr(g, doBanco, ref, lerProducao(p.rondaDir)), 'publicada');

  // --nao: o banco volta a publicar junto.
  runProducao(trabalho, 'banco', { nao: true }, () => undefined);
  assert.equal(lerProducao(p.rondaDir)?.banco, undefined);
  assert.ok(JSON.parse(readFileSync(join(p.rondaDir, 'producao.json'), 'utf8')).branch);
});
