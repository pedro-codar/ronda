import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { addFinding, loadFindingStates, registrarCorrecao } from '../plugin/src/achados.ts';
import { gravarInspecao, registrarOlhadas } from '../plugin/src/cobertura.ts';
import { runPartes } from '../plugin/src/comandos/mapa.ts';
import { runProducao } from '../plugin/src/comandos/producao.ts';
import { runSituacao } from '../plugin/src/comandos/situacao.ts';
import { lerSituacao } from '../plugin/src/painel/dados.ts';
import { paginaDaSituacao } from '../plugin/src/painel/pagina.ts';
import {
  areasDesatualizadas,
  branchesDoPush,
  correcaoPublicada,
  descobrirProducao,
  fraseDoAr,
  gitDe,
  lerCodigoLido,
  lerProducao,
  partesDesatualizadas,
  pastasDaProducao,
  prepararCodigo,
  pushesParaBranch,
  REGRAS_DA_DESCOBERTA,
  sinaisDoPushDeDeploy,
  sinaisDoRepositorio,
  sinaisDoWorkflow,
  valorDoShell,
  tocaAArea,
  type CodigoLido,
} from '../plugin/src/producao.ts';
import { abrirPasta } from '../plugin/src/projeto.ts';
import { evidenciaDeTeste } from './apoio.ts';

const BASE = `create table public.contas (id uuid primary key, dona uuid);
alter table public.contas enable row level security;
create policy contas_dona on public.contas for select to authenticated using (dona = auth.uid());
`;
const SEM_RLS = 'create table public.rascunhos (id uuid primary key, texto text);\ngrant select on public.rascunhos to anon;\n';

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

/**
 * Um projeto num repositório git com remoto local: o `remoto.git` (bare), a pasta de trabalho `trabalho` (clone,
 * com origin/HEAD) e uma segunda cópia `outra`, de quem publica (empurra para o remoto). O .env fica só na pasta de
 * trabalho, fora do git, como na vida real.
 */
function repositorio(arquivos: Record<string, string> = {}): { base: string; remoto: string; trabalho: string; outra: string } {
  const base = mkdtempSync(join(tmpdir(), 'ronda-producao-'));
  const semente = join(base, 'semente');
  const remoto = join(base, 'remoto.git');
  mkdirSync(semente);
  git(base, 'init', '--quiet', '--bare', '-b', 'main', remoto);
  git(semente, 'init', '--quiet', '-b', 'main');
  escrever(semente, 'supabase/config.toml', 'project_id = "x"\n');
  escrever(semente, 'supabase/migrations/20260101000000_base.sql', BASE);
  escrever(semente, 'app/contas/lista.ts', "supabase.from('contas').select('*');\n");
  escrever(semente, '.gitignore', '.env\napp/.env\n');
  for (const [rel, texto] of Object.entries(arquivos)) escrever(semente, rel, texto);
  git(semente, 'add', '-A');
  git(semente, 'commit', '--quiet', '-m', 'base');
  git(semente, 'remote', 'add', 'origin', remoto);
  git(semente, 'push', '--quiet', 'origin', 'main');
  const trabalho = join(base, 'trabalho');
  const outra = join(base, 'outra');
  git(base, 'clone', '--quiet', remoto, trabalho);
  git(base, 'clone', '--quiet', remoto, outra);
  return { base, remoto, trabalho, outra };
}

function publicar(outra: string, rel: string, texto: string, msg = 'publica'): string {
  git(outra, 'pull', '--quiet', 'origin', 'main');
  escrever(outra, rel, texto);
  git(outra, 'add', '-A');
  git(outra, 'commit', '--quiet', '-m', msg);
  git(outra, 'push', '--quiet', 'origin', 'main');
  return git(outra, 'rev-parse', 'HEAD');
}

// ---------------------------------------------------------------------------------------------------------
// A descoberta da branch de produção
test('o push do workflow: lista, em linha, fluxo, sem filtro, só tag', () => {
  assert.deepEqual(branchesDoPush('on:\n  push:\n    branches:\n      - main\n      - "release"\n'), ['main', 'release']);
  assert.deepEqual(branchesDoPush('on:\n  push:\n    branches: [ producao ]\n  workflow_dispatch:\n'), ['producao']);
  assert.deepEqual(branchesDoPush("on:\n  push:\n    branches:\n    - main # a de produção\n"), ['main']);
  assert.deepEqual(branchesDoPush('on: { push: { branches: [main] } }\n'), ['main']);
  assert.equal(branchesDoPush('on: push\n'), 'todas');
  assert.equal(branchesDoPush('on: [push, pull_request]\n'), 'todas');
  assert.equal(branchesDoPush('on:\n  push:\n  pull_request:\n'), 'todas');
  assert.deepEqual(branchesDoPush('on:\n  push:\n    tags: ["v*"]\n'), []);
  assert.deepEqual(branchesDoPush('on:\n  pull_request:\n    branches: [main]\n'), []);
  assert.deepEqual(branchesDoPush('name: x\njobs: {}\n'), []);
});

test('o workflow que roda supabase db push no push de uma branch é a pista forte; o deploy do site pesa menos', () => {
  const supa = sinaisDoWorkflow('.github/workflows/banco.yml', 'on:\n  push:\n    branches: [producao]\njobs:\n  d:\n    steps:\n      - run: supabase db push\n');
  assert.equal(supa.length, 1);
  assert.equal(supa[0]!.branch, 'producao');
  assert.match(supa[0]!.evidencia, /\.github\/workflows\/banco\.yml roda "supabase db push" no push da branch producao/);
  assert.match(supa[0]!.quem, /GitHub Actions publica no Supabase \(workflow banco\.yml\)/);
  const site = sinaisDoWorkflow('.github/workflows/site.yml', 'on:\n  push:\n    branches: [develop, main]\njobs:\n  d:\n    steps:\n      - run: npx vercel deploy --prod --token x\n');
  assert.equal(site[0]!.branch, 'main');
  assert.ok(supa[0]!.peso > site[0]!.peso);
  // Condição no job, push sem filtro.
  const cond = sinaisDoWorkflow('.github/workflows/x.yml', "on: push\njobs:\n  d:\n    if: github.ref == 'refs/heads/estavel'\n    steps:\n      - run: supabase functions deploy\n");
  assert.equal(cond[0]!.branch, 'estavel');
  // Sem deploy, nada; só no pull request, nada; só padrão (release/*), nada.
  assert.deepEqual(sinaisDoWorkflow('.github/workflows/t.yml', 'on: push\njobs:\n  t:\n    steps:\n      - run: npm test\n'), []);
  assert.deepEqual(sinaisDoWorkflow('.github/workflows/t.yml', 'on:\n  pull_request:\njobs:\n  t:\n    steps:\n      - run: supabase db push\n'), []);
  assert.deepEqual(sinaisDoWorkflow('.github/workflows/t.yml', "on:\n  push:\n    branches: ['release/*']\njobs:\n  t:\n    steps:\n      - run: supabase db push\n"), []);
});

test('as plataformas que publicam a branch principal: Vercel, Netlify, Lovable, e a Render com a branch no arquivo', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ronda-sinais-'));
  writeFileSync(join(dir, 'vercel.json'), '{}');
  writeFileSync(join(dir, 'package.json'), '{"devDependencies":{"lovable-tagger":"1.0.0"}}');
  writeFileSync(join(dir, 'render.yaml'), 'services:\n  - type: web\n    branch: estavel\n');
  const s = sinaisDoRepositorio(dir).sort((a, b) => b.peso - a.peso);
  assert.equal(s[0]!.branch, 'estavel');
  assert.ok(s.some((x) => /Vercel/.test(x.quem) && !x.branch));
  assert.ok(s.some((x) => /Lovable/.test(x.quem) && /lovable-tagger/.test(x.evidencia)));
});

test('a descoberta: com pista forte, com plataforma, sem pista (a branch padrão do remoto), sem remoto, sem git', () => {
  const forte = repositorio({ '.github/workflows/deploy.yml': 'on:\n  push:\n    branches: [main]\njobs:\n  d:\n    steps:\n      - run: supabase db push\n' });
  const d1 = descobrirProducao(forte.trabalho, { rede: false });
  assert.ok('producao' in d1);
  assert.equal(d1.producao.forca, 'forte');
  assert.equal(d1.producao.branch, 'main');
  assert.equal(d1.producao.remoto, 'origin');
  assert.match(d1.producao.evidencia, /deploy\.yml roda "supabase db push" no push da branch main/);

  const plataforma = repositorio({ 'netlify.toml': '[build]\ncommand = "npm run build"\n' });
  const d2 = descobrirProducao(plataforma.trabalho, { rede: false });
  assert.ok('producao' in d2);
  assert.equal(d2.producao.forca, 'media');
  assert.equal(d2.producao.branch, 'main');
  assert.equal(d2.producao.quem_publica, 'a Netlify publica');

  const nada = repositorio();
  const d3 = descobrirProducao(nada.trabalho, { rede: false });
  assert.ok('producao' in d3);
  assert.equal(d3.producao.forca, 'fraca');
  assert.equal(d3.producao.branch, 'main');
  assert.match(d3.producao.evidencia, /não achei como o sistema é publicado/);

  const semRemoto = mkdtempSync(join(tmpdir(), 'ronda-sem-remoto-'));
  git(semRemoto, 'init', '--quiet', '-b', 'main');
  const d4 = descobrirProducao(semRemoto, { rede: false });
  assert.ok('semProducao' in d4);
  assert.match(d4.semProducao, /não tem remoto/);

  const semGit = mkdtempSync(join(tmpdir(), 'ronda-sem-git-'));
  const d5 = descobrirProducao(semGit, { rede: false });
  assert.ok('semProducao' in d5);
  assert.match(d5.semProducao, /não é um repositório git/);
});

// ---------------------------------------------------------------------------------------------------------
// A leitura pela produção

// ---------------------------------------------------------------------------------------------------------
// A leitura pela produção

const pasta = (raiz: string) => abrirPasta(raiz);

test('o código lido é o que está no ar: a mudança só na pasta (sem commit, ou commitada sem push) não entra', () => {
  const { trabalho } = repositorio();
  escrever(trabalho, 'supabase/migrations/20260201000000_local.sql', SEM_RLS);
  escrever(trabalho, 'supabase/migrations/20260202000000_commitada.sql', SEM_RLS.replaceAll('rascunhos', 'anotacoes'));
  git(trabalho, 'add', 'supabase/migrations/20260202000000_commitada.sql');
  git(trabalho, 'commit', '--quiet', '-m', 'só aqui');
  const linhas: string[] = [];
  assert.equal(runProducao(trabalho, undefined, {}, (t) => linhas.push(t)), 0);
  const c = lerCodigoLido(join(trabalho, '.ronda', 'dados'))!;
  assert.equal(c.origem, 'producao');
  assert.equal(c.branch, 'main');
  assert.equal(c.commit, git(trabalho, 'rev-parse', 'origin/main'));
  assert.notEqual(c.commit, git(trabalho, 'rev-parse', 'HEAD'));
  assert.equal(c.pasta, pastasDaProducao(join(trabalho, '.ronda', 'dados')).codigo);
  assert.ok(existsSync(join(c.pasta, 'supabase', 'migrations', '20260101000000_base.sql')));
  assert.ok(!existsSync(join(c.pasta, 'supabase', 'migrations', '20260201000000_local.sql')));
  assert.ok(!existsSync(join(c.pasta, 'supabase', 'migrations', '20260202000000_commitada.sql')));
  assert.ok(linhas.some((x) => x.includes(`O código do que está no ar está em ${c.pasta}`)));
  // No git do projeto, do .ronda só aparecem a descoberta (que é do projeto) e o .gitignore dos dados.
  assert.deepEqual(git(trabalho, 'status', '--porcelain', '--untracked-files=all', '--', '.ronda').split(/\r?\n/).sort(), ['?? .ronda/.gitignore', '?? .ronda/producao.json']);
  assert.equal(lerProducao(join(trabalho, '.ronda'))?.branch, 'main');
  assert.match(fraseDoAr(c), /^Reflete a branch principal do repositório, main \(versão [0-9a-f]{7}, de \d{2}\/\d{2}\/\d{4}\)/);
  // O inventário das partes lê o que está no ar, não a pasta.
  const saida: string[] = [];
  runPartes(trabalho, 'ver', (t) => saida.push(t));
  assert.ok(saida.some((x) => /tabela: contas/.test(x)));
  assert.ok(!saida.some((x) => /rascunhos|anotacoes/.test(x)), 'a mudança local entrou no inventário');
});

test('sem git, o Ronda lê a pasta e diz isso', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ronda-pasta-'));
  escrever(dir, 'db/esquema.sql', SEM_RLS);
  runProducao(dir, undefined, {}, () => undefined);
  const c = lerCodigoLido(join(dir, '.ronda', 'dados'))!;
  assert.equal(c.origem, 'pasta');
  assert.match(fraseDoAr(c), /Reflete o código desta pasta, não necessariamente o que está no ar: a pasta não é um repositório git/);
});

test('a produção andou: o producao marca as áreas cujas partes mudaram no ar depois da inspeção', () => {
  const { trabalho, outra } = repositorio();
  const p = pasta(trabalho);
  runProducao(trabalho, undefined, {}, () => undefined);
  const antes = lerCodigoLido(p.dadosDir)!;
  writeFileSync(
    join(p.rondaDir, 'partes.json'),
    JSON.stringify({
      versao: 1,
      areas: [{ nome: 'contas', titulo: 'Contas' }, { nome: 'relatorios', titulo: 'Relatórios' }],
      partes: [
        { id: 'tabela contas', tipo: 'tabela', nome: 'contas', area: 'contas', onde: ['app/contas'] },
        { id: 'tela relatorios', tipo: 'tela', nome: 'relatorios', area: 'relatorios', onde: ['app/relatorios/'] },
      ],
    }),
  );
  for (const area of ['contas', 'relatorios']) gravarInspecao(join(p.dadosDir, 'inspecoes'), { date: '2026-12-04T11:00:00.000Z', area, scope: 'x', who: 'a', commit: antes.commit! });
  // Publicaram uma migration que mexe só nas contas.
  publicar(outra, 'supabase/migrations/20260301000000_contas.sql', 'alter table public.contas disable row level security;\n');
  const linhas: string[] = [];
  runProducao(trabalho, undefined, {}, (t) => linhas.push(t));
  const depois = lerCodigoLido(p.dadosDir)!;
  assert.notEqual(depois.commit, antes.commit);
  assert.equal(depois.anterior?.commit, antes.commit);
  assert.ok(linhas.some((x) => /ÁREAS DESATUALIZADAS \(1\)/.test(x)), linhas.join('\n'));
  assert.ok(linhas.some((x) => /Contas \[contas\]: supabase\/migrations\/20260301000000_contas\.sql/.test(x)));
  // O painel marca a mesma área.
  const s = lerSituacao(p);
  assert.deepEqual(s.areas.find((a) => a.nome === 'contas')?.desatualizada, ['supabase/migrations/20260301000000_contas.sql']);
  assert.equal(s.areas.find((a) => a.nome === 'relatorios')?.desatualizada, undefined);
});

test('o sistema conferido é o do ar: a parte que mudou no ar depois da olhada volta a contar como não conferida', () => {
  const { trabalho, outra } = repositorio({ 'app/relatorios/tela.ts': 'export const t = 1;\n', 'app/painel/tela.ts': 'export const p = 1;\n' });
  const p = pasta(trabalho);
  runProducao(trabalho, undefined, {}, () => undefined);
  const antes = lerCodigoLido(p.dadosDir)!;
  const partes = {
    versao: 1 as const,
    areas: [{ nome: 'contas', titulo: 'Contas' }, { nome: 'relatorios', titulo: 'Relatórios' }, { nome: 'avisos', titulo: 'Avisos' }],
    partes: [
      { id: 'tabela contas', tipo: 'tabela', nome: 'contas', area: 'contas', onde: ['app/contas'] },
      { id: 'tela painel', tipo: 'tela', nome: 'painel', area: 'contas', onde: ['app/painel'] },
      { id: 'config contas', tipo: 'config', nome: 'config', area: 'contas' },
      { id: 'tela relatorios', tipo: 'tela', nome: 'relatorios', area: 'relatorios', onde: ['app/relatorios/'] },
      { id: 'tela ajuda', tipo: 'tela', nome: 'ajuda', area: 'relatorios' },
      { id: 'tabela avisos', tipo: 'tabela', nome: 'avisos', area: 'avisos' },
    ],
  };
  writeFileSync(join(p.rondaDir, 'partes.json'), JSON.stringify(partes));
  for (const area of ['contas', 'relatorios', 'avisos']) gravarInspecao(join(p.dadosDir, 'inspecoes'), { date: '2026-12-04T11:00:00.000Z', area, scope: 'x', who: 'a', commit: antes.commit! });
  const cobertura = join(p.dadosDir, 'cobertura.json');
  const olhou = (ids: string[], versao?: string) =>
    assert.deepEqual(registrarOlhadas(ids.map((parte) => ({ parte, resultado: 'sem-vulnerabilidade', nota: 'olhada' })), partes, cobertura, versao ? { versao } : {}), []);
  olhou(['tabela contas', 'tela relatorios', 'tabela avisos'], antes.curto);
  // A olhada sem versão (de antes de o Ronda ler a produção): vale a área.
  olhou(['tela painel', 'tela ajuda']);
  assert.deepEqual(registrarOlhadas([{ parte: 'config contas', resultado: 'pulada', nota: 'sem acesso ao painel do provedor' }], partes, cobertura, { versao: antes.curto! }), []);

  // Antes de a produção andar, tudo o que foi olhado conta.
  let s = lerSituacao(p);
  assert.deepEqual(s.conferido, { total: 6, conferidas: 5, puladas: 1, mudaram: 0, semVer: 0, pct: 83 });

  // Publicaram uma mudança nas contas e uma migration que cita os avisos; os relatórios não mudaram.
  publicar(outra, 'app/contas/lista.ts', "supabase.from('contas').select('id');\n");
  publicar(outra, 'supabase/migrations/20260601000000_avisos.sql', 'create table public.avisos (id uuid primary key);\n');
  runProducao(trabalho, undefined, {}, () => undefined);
  const depois = lerCodigoLido(p.dadosDir)!;
  assert.deepEqual(
    [...partesDesatualizadas(trabalho, partes.partes, JSON.parse(readFileSync(cobertura, 'utf8')).olhadas, depois, new Map([['contas', []], ['avisos', []]]))].sort(),
    ['tabela avisos', 'tabela contas', 'tela painel'],
  );
  s = lerSituacao(p);
  // tabela contas: o caminho dela mudou; tabela avisos: o esquema que a cita; tela painel: sem versão, numa área que
  // mudou. tela relatorios (o caminho não mudou) e tela ajuda (sem versão, numa área que não mudou) seguem valendo.
  assert.deepEqual(s.conferido, { total: 6, conferidas: 2, puladas: 1, mudaram: 3, semVer: 0, pct: 33 });
  assert.deepEqual(Object.fromEntries(s.areas.map((a) => [a.nome, a.olhadas])), { contas: 0, relatorios: 2, avisos: 0 });
  const html = paginaDaSituacao(s);
  assert.match(html, /<span>2 de 6 partes do sistema<\/span><span class="extra">3 mudaram no ar depois de conferidas · 1 ficou de fora, com o motivo anotado<\/span>/);

  // Olhada de novo na versão do ar, a parte volta a contar.
  olhou(['tabela contas'], depois.curto);
  assert.deepEqual(lerSituacao(p).conferido, { total: 6, conferidas: 3, puladas: 1, mudaram: 2, semVer: 0, pct: 50 });
});

test('o que toca a área: os caminhos das partes dela e o arquivo de esquema que cita uma parte dela', () => {
  const a = { nome: 'vendas', caminhos: ['src/vendas/', './api/cobranca.ts'], nomes: ['public.pedidos', 'fecha_pedido', 'POST /api/x'] };
  const textos: Record<string, string> = {
    'db/1_a.sql': 'create policy x on public.pedidos for select using (true);',
    'db/2_b.sql': 'create table public.pedidos_antigos (id int);',
    'prisma/schema.prisma': 'model Outro { id Int @id }',
  };
  const mudou = ['src/vendas/tela.ts', 'src/outra/x.ts', 'api/cobranca.ts', 'api/cobranca.ts.bak', 'db/1_a.sql', 'db/2_b.sql', 'prisma/schema.prisma'];
  assert.deepEqual(tocaAArea(a, mudou, (f) => textos[f]), ['src/vendas/tela.ts', 'api/cobranca.ts', 'db/1_a.sql']);
  // Sem a produção lida, nenhuma área fica desatualizada.
  assert.equal(areasDesatualizadas('.', [a], new Map([['vendas', { commit: 'abc' }]]), undefined).size, 0);
});

// ---------------------------------------------------------------------------------------------------------
// O conserto só vale no ar

test('a correção vale quando chega à branch de produção: merge, squash; numa branch que não entrou, não', () => {
  const { trabalho, outra } = repositorio();
  const g = gitDe(trabalho);
  git(trabalho, 'checkout', '--quiet', '-b', 'conserto');
  escrever(trabalho, 'supabase/migrations/20260401000000_conserto.sql', 'alter table public.contas force row level security;\n');
  git(trabalho, 'add', '-A');
  git(trabalho, 'commit', '--quiet', '-m', 'conserto');
  const conserto = git(trabalho, 'rev-parse', 'HEAD');
  git(trabalho, 'fetch', '--quiet');
  assert.equal(correcaoPublicada(g, conserto, 'origin/main'), false);
  publicar(outra, 'supabase/migrations/20260401000000_conserto.sql', 'alter table public.contas force row level security;\n', 'squash do conserto');
  git(trabalho, 'fetch', '--quiet');
  assert.equal(correcaoPublicada(g, conserto, 'origin/main'), true);
  assert.equal(correcaoPublicada(g, 'f'.repeat(40), 'origin/main'), undefined);
  git(trabalho, 'push', '--quiet', 'origin', 'conserto:main', '--force');
  git(trabalho, 'fetch', '--quiet');
  assert.equal(correcaoPublicada(g, conserto, 'origin/main'), true);
});

test('o painel: "aguardando publicação" até o conserto ir ao ar; depois, sai da contagem', () => {
  const { trabalho, outra } = repositorio();
  const p = pasta(trabalho);
  const files = { findings: join(p.dadosDir, 'achados.json'), locks: join(p.dadosDir, 'travas') };
  const f = addFinding({ area: 'contas', target: 'contas', attacker: 'cliente', danger: 'alto', nivel: 'comprovada', evidencias: [evidenciaDeTeste(files, { parte: 'contas' })], texto: { titulo: 'Um cliente vê a conta de outro cliente' } }, files);
  escrever(trabalho, 'supabase/migrations/20260501000000_corrige.sql', 'drop policy contas_dona on public.contas;\n');
  git(trabalho, 'add', 'supabase/migrations/20260501000000_corrige.sql');
  git(trabalho, 'commit', '--quiet', '-m', 'corrige');
  registrarCorrecao(f.id, git(trabalho, 'rev-parse', 'HEAD'), files, '2026-12-04');
  assert.equal(loadFindingStates(files.findings)[0]!.status, 'corrigido');
  prepararCodigo(p, { fetch: 'sempre' });
  let s = lerSituacao(p);
  assert.deepEqual(s.numeros, { vulnerabilidades: 0, comprovadas: 0, confirmadas: 0, suspeitas: 0, aguardandoPublicacao: 1, porGravidade: { critico: 0, alto: 0, medio: 0, baixo: 0 }, semGravidade: 0 });
  assert.match(paginaDaSituacao(s), /corrigida no código, aguardando publicação/);
  const resumo: string[] = [];
  runSituacao(trabalho, {}, (linha) => resumo.push(linha));
  assert.match(resumo[0] ?? '', /^Nenhuma vulnerabilidade aberta, 0 suspeitas\. 1 correção ainda não está no ar\. \d+% do sistema conferido\.$/);
  publicar(outra, 'supabase/migrations/20260501000000_corrige.sql', 'drop policy contas_dona on public.contas;\n');
  prepararCodigo(p, { fetch: 'sempre' });
  s = lerSituacao(p);
  assert.deepEqual(s.numeros, { vulnerabilidades: 0, comprovadas: 0, confirmadas: 0, suspeitas: 0, aguardandoPublicacao: 0, porGravidade: { critico: 0, alto: 0, medio: 0, baixo: 0 }, semGravidade: 0 });
  assert.match(paginaDaSituacao(s), /corrigida no ar, falta refazer a comprovação/);
});

test('o fetch que falha não derruba: lê a versão do último fetch e o painel diz', () => {
  const { trabalho, remoto } = repositorio();
  const r = pasta(trabalho);
  const ok = prepararCodigo(r, { fetch: 'sempre', agora: new Date('2026-12-04T10:00:00Z') });
  assert.equal(ok.fetch, 'ok');
  // Comandos seguidos não buscam de novo.
  assert.equal(prepararCodigo(r, { agora: new Date('2026-12-04T10:02:00Z') }).fetch, 'pulado');
  git(trabalho, 'remote', 'set-url', 'origin', join(remoto, 'nao-existe'));
  const c: CodigoLido = prepararCodigo(r, { fetch: 'sempre', agora: new Date('2026-12-04T11:00:00Z') });
  assert.equal(c.fetch, 'falhou');
  assert.equal(c.commit, ok.commit);
  assert.match(fraseDoAr(c), /Não consegui atualizar com o repositório agora; é a versão da última atualização, de 04\/12\/2026\./);
});


// ---------------------------------------------------------------------------------------------------------
// O deploy manual que empurra um commit de release para a branch de produção

const WORKFLOW_MANUAL = [
  'name: Publicar',
  'on:',
  '  workflow_dispatch:',
  '    inputs:',
  '      motivo:',
  '        description: por que publicar',
  '        required: false',
  'jobs:',
  '  publicar:',
  '    runs-on: ubuntu-latest',
  '    steps:',
  '      - uses: actions/checkout@v4',
  '      - run: supabase db push',
  '      - run: supabase functions deploy',
  '      - name: Empurra a release',
  '        run: bash scripts/publicar-release.sh',
  '',
].join('\n');

const SCRIPT_DA_RELEASE = [
  '#!/usr/bin/env bash',
  'set -euo pipefail',
  'REMOTE="${REMOTE:-origin}"',
  'ALVO="${BRANCH_DO_DEPLOY:-production}"',
  'ARVORE=$(git rev-parse "HEAD^{tree}")',
  'VERSAO=$(git commit-tree "$ARVORE" -m "release")',
  'git push --force "$REMOTE" \\',
  '  "${VERSAO}:refs/heads/${ALVO}"',
  'git tag -f no-ar-agora HEAD',
  'git push --force "$REMOTE" refs/tags/no-ar-agora',
  '',
].join('\n');

/** O que o script faz: um commit de release com a árvore da main, fora da história dela, empurrado para production. */
function soltarRelease(outra: string): string {
  git(outra, 'pull', '--quiet', 'origin', 'main');
  const arvore = git(outra, 'rev-parse', 'HEAD^{tree}');
  const release = git(outra, 'commit-tree', arvore, '-m', 'release');
  git(outra, 'push', '--quiet', '--force', 'origin', `${release}:refs/heads/production`);
  return release;
}

test('o workflow manual que chama um script com "git push --force ... :refs/heads/production" acha a branch de produção, acima da Vercel', () => {
  const { trabalho } = repositorio({ 'vercel.json': '{}\n', '.github/workflows/publicar.yml': WORKFLOW_MANUAL, 'scripts/publicar-release.sh': SCRIPT_DA_RELEASE });
  const d = descobrirProducao(trabalho, { rede: false });
  assert.ok('producao' in d);
  assert.equal(d.producao.branch, 'production');
  assert.equal(d.producao.forca, 'forte');
  assert.match(d.producao.evidencia, /\.github\/workflows\/publicar\.yml, rodado à mão, chama scripts\/publicar-release\.sh, que empurra o commit de produção para a branch production/);
  assert.match(d.producao.quem_publica ?? '', /empurrando o código para a branch production/);
  // A Vercel e a tag movida ficam como outras pistas.
  assert.ok(d.producao.outras?.some((x) => /vercel\.json/.test(x)));
  assert.ok(d.producao.outras?.some((x) => /move a tag no-ar-agora/.test(x)));
});

test('o push para uma branch: a variável com padrão, a do env do workflow, o HEAD:x, e o que não é deploy', () => {
  assert.deepEqual(pushesParaBranch('B="${BRANCH_DO_DEPLOY:-production}"\ngit push --force origin "${SHA}:refs/heads/${B}"\n').map((p) => [p.branch, p.forcado]), [['production', true]]);
  assert.deepEqual(pushesParaBranch('git push origin HEAD:estavel\n').map((p) => p.branch), ['estavel']);
  assert.deepEqual(pushesParaBranch('git push origin +abc123:deploy-site\n').map((p) => [p.branch, p.forcado]), [['deploy-site', true]]);
  // O env do workflow vence o padrão do script.
  assert.deepEqual(pushesParaBranch('git push -f origin "$SHA:refs/heads/${ALVO:-production}"\n', new Map([['ALVO', 'live']])).map((p) => p.branch), ['live']);
  // A tag, o endereço com usuário e o push sem destino não são branch.
  assert.deepEqual(pushesParaBranch('git push origin refs/tags/v1:refs/tags/v1\ngit push git@exemplo.test:org/repo.git main\ngit push origin main\n'), []);
  assert.equal(valorDoShell('${{ inputs.alvo }}', new Map([['inputs.alvo', 'production']])), 'production');
  // O workflow que só sincroniza a main com a develop não é deploy.
  const dir = mkdtempSync(join(tmpdir(), 'ronda-push-'));
  assert.deepEqual(sinaisDoPushDeDeploy(dir, '.github/workflows/sync.yml', 'on:\n  push:\n    branches: [main]\njobs:\n  s:\n    steps:\n      - run: git push origin HEAD:develop\n'), []);
  // O site já montado (gh-pages) não é o código.
  assert.deepEqual(sinaisDoPushDeDeploy(dir, '.github/workflows/pages.yml', 'on: workflow_dispatch\njobs:\n  s:\n    steps:\n      - run: git push --force origin HEAD:gh-pages # deploy\n'), []);
});

test('a produção num commit de release fora da história da main: a main que anda não muda o ar, e a correção vale quando a release sai', () => {
  const { trabalho, outra } = repositorio({ 'vercel.json': '{}\n', '.github/workflows/publicar.yml': WORKFLOW_MANUAL, 'scripts/publicar-release.sh': SCRIPT_DA_RELEASE });
  const primeira = soltarRelease(outra);
  const p = pasta(trabalho);
  runProducao(trabalho, undefined, {}, () => undefined);
  const antes = lerCodigoLido(p.dadosDir)!;
  assert.equal(antes.branch, 'production');
  assert.equal(antes.commit, primeira);
  writeFileSync(join(p.rondaDir, 'partes.json'), JSON.stringify({ versao: 1, areas: [{ nome: 'contas', titulo: 'Contas' }], partes: [{ id: 'tabela contas', tipo: 'tabela', nome: 'contas', area: 'contas', onde: ['app/contas'] }] }));
  gravarInspecao(join(p.dadosDir, 'inspecoes'), { date: '2026-12-09T10:00:00.000Z', area: 'contas', scope: 'x', who: 'a', commit: antes.commit! });
  // O conserto entra na main, mas a release ainda não saiu: nada mudou no ar.
  const conserto = publicar(outra, 'app/contas/lista.ts', "supabase.from('contas').select('id').eq('dona', uid);\n", 'conserto');
  const linhas: string[] = [];
  runProducao(trabalho, undefined, {}, (t) => linhas.push(t));
  assert.ok(!linhas.some((x) => /ÁREAS DESATUALIZADAS/.test(x)), linhas.join('\n'));
  const g = gitDe(trabalho);
  git(trabalho, 'fetch', '--quiet', 'origin', 'main');
  assert.equal(correcaoPublicada(g, conserto, lerCodigoLido(p.dadosDir)!.commit!), false);
  // A release sai: outro commit fora da história da main, com a mesma árvore. A correção vale, e a área mudou no ar.
  const segunda = soltarRelease(outra);
  const depois: string[] = [];
  runProducao(trabalho, undefined, {}, (t) => depois.push(t));
  assert.equal(lerCodigoLido(p.dadosDir)!.commit, segunda);
  assert.equal(correcaoPublicada(g, conserto, segunda), true);
  assert.ok(depois.some((x) => /ÁREAS DESATUALIZADAS \(1\)/.test(x)), depois.join('\n'));
});

test('a descoberta antiga que gravou a main pela Vercel é refeita uma vez: a branch de produção passa a valer', () => {
  const { trabalho, outra } = repositorio({ 'vercel.json': '{}\n', '.github/workflows/publicar.yml': WORKFLOW_MANUAL, 'scripts/publicar-release.sh': SCRIPT_DA_RELEASE });
  const release = soltarRelease(outra);
  const p = pasta(trabalho);
  mkdirSync(p.rondaDir, { recursive: true });
  // O que a versão anterior do Ronda gravou: a main, força média, sem as regras.
  writeFileSync(join(p.rondaDir, 'producao.json'), JSON.stringify({ versao: 1, remoto: 'origin', branch: 'main', forca: 'media', quem_publica: 'a Vercel publica', evidencia: 'o vercel.json mostra que a Vercel publica o sistema', descoberta_em: '2026-12-01T10:00:00.000Z', banco: { caminhos: ['supabase/migrations'], branch: 'main' } }));
  const c = prepararCodigo(p, { fetch: 'sempre' });
  assert.equal(c.branch, 'production');
  assert.equal(c.commit, release);
  const gravada = lerProducao(p.rondaDir)!;
  assert.equal(gravada.branch, 'production');
  assert.equal(gravada.forca, 'forte');
  assert.equal(gravada.regras, REGRAS_DA_DESCOBERTA);
  assert.deepEqual(gravada.banco, { caminhos: ['supabase/migrations'], branch: 'main' });
  // A correção à mão de quem já tem as regras novas não é desfeita.
  writeFileSync(join(p.rondaDir, 'producao.json'), JSON.stringify({ ...gravada, branch: 'main', forca: 'media' }));
  assert.equal(prepararCodigo(p, { fetch: 'nunca' }).branch, 'main');
});
