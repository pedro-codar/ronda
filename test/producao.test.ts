import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { addFinding, loadFindingStates, registrarCorrecao } from '../src/achados.ts';
import { gravarInspecaoDaArea, gravarMapa, type MapaDeAreas } from '../src/areas.ts';
import { runProducao } from '../src/comandos/producao.ts';
import { abrirRaiz, runRapidoLer } from '../src/comandos/rapido.ts';
import { lerSituacao } from '../src/painel/dados.ts';
import { paginaDaSituacao, resposta } from '../src/painel/pagina.ts';
import {
  areasDesatualizadas,
  branchesDoPush,
  correcaoPublicada,
  descobrirProducao,
  fraseDoAr,
  gitDe,
  lerCodigoLido,
  lerProducao,
  migrationsForaDoAr,
  pastasDaProducao,
  prepararCodigo,
  sinaisDoRepositorio,
  sinaisDoWorkflow,
  tocaAArea,
  versoesNoAr,
  type CodigoLido,
} from '../src/producao.ts';
import { pastasDoRapido } from '../src/rapido/de-fora.ts';
import type { Leitura } from '../src/rapido/leitura.ts';

const jwt = (payload: object) =>
  `${Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.${'a'.repeat(43)}`;
const ANON = jwt({ iss: 'supabase', ref: 'abcdefghijklmnop', role: 'anon' });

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
  escrever(trabalho, 'app/.env', `VITE_SUPABASE_URL=https://abcdefghijklmnop.supabase.co\nVITE_SUPABASE_ANON_KEY=${ANON}\n`);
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

test('a leitura lê o que está no ar: a mudança só na pasta (sem commit, ou commitada sem push) não entra; o .env vem da pasta', () => {
  const { trabalho } = repositorio();
  // Na pasta de trabalho: uma migration sem commit e outra commitada sem push, as duas com a tabela sem RLS.
  escrever(trabalho, 'supabase/migrations/20260201000000_local.sql', SEM_RLS);
  escrever(trabalho, 'supabase/migrations/20260202000000_commitada.sql', SEM_RLS.replaceAll('rascunhos', 'anotacoes'));
  git(trabalho, 'add', 'supabase/migrations/20260202000000_commitada.sql');
  git(trabalho, 'commit', '--quiet', '-m', 'só aqui');
  const linhas: string[] = [];
  runRapidoLer(trabalho, { ronda: 'x' }, (t) => linhas.push(t));
  const l = JSON.parse(readFileSync(pastasDoRapido(join(trabalho, '.ronda')).leitura, 'utf8')) as Leitura;
  assert.equal(l.codigo?.origem, 'producao');
  assert.equal(l.codigo?.branch, 'main');
  assert.equal(l.codigo?.commit, git(trabalho, 'rev-parse', 'origin/main'));
  assert.notEqual(l.codigo?.commit, git(trabalho, 'rev-parse', 'HEAD'));
  assert.equal(l.migrations, 1);
  assert.ok(!l.suspeitas.some((s) => /rascunhos|anotacoes/.test(s.objeto)), 'a mudança local entrou na leitura');
  assert.ok(linhas.some((x) => /^Código lido: o que está no ar, a branch main, versão [0-9a-f]{7}/.test(x)));
  // O projeto hospedado vem do .env da pasta (o .env não vai ao git).
  assert.ok('host' in l.projeto && l.projeto.host === 'abcdefghijklmnop.supabase.co');
  // A árvore fica em .ronda/dados/producao/codigo, fora do git do projeto.
  const c = lerCodigoLido(join(trabalho, '.ronda', 'dados'))!;
  assert.equal(c.pasta, pastasDaProducao(join(trabalho, '.ronda', 'dados')).codigo);
  assert.ok(existsSync(join(c.pasta, 'supabase', 'migrations', '20260101000000_base.sql')));
  assert.ok(!existsSync(join(c.pasta, 'supabase', 'migrations', '20260201000000_local.sql')));
  // No git do projeto, do .ronda só aparecem o perfil (a descoberta, que é do projeto) e o .gitignore dos dados.
  assert.deepEqual(git(trabalho, 'status', '--porcelain', '--untracked-files=all', '--', '.ronda').split(/\r?\n/).sort(), ['?? .ronda/.gitignore', '?? .ronda/producao.json']);
  // A descoberta ficou gravada, com a evidência, e não se pergunta nada.
  assert.equal(lerProducao(join(trabalho, '.ronda'))?.branch, 'main');
  assert.match(fraseDoAr(c), /^Reflete a branch principal do repositório, main \(versão [0-9a-f]{7}, de \d{2}\/\d{2}\/\d{4}\)/);
});

test('sem git, a leitura cai na pasta e diz isso', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ronda-pasta-'));
  escrever(dir, 'supabase/migrations/20260101000000_base.sql', SEM_RLS);
  const linhas: string[] = [];
  runRapidoLer(dir, { ronda: 'x' }, (t) => linhas.push(t));
  const c = lerCodigoLido(join(dir, '.ronda', 'dados'))!;
  assert.equal(c.origem, 'pasta');
  assert.match(fraseDoAr(c), /Reflete o código desta pasta, não necessariamente o que está no ar: a pasta não é um repositório git/);
  assert.ok(linhas.some((x) => /Código lido: o da pasta do projeto/.test(x)));
});

test('a produção andou: o producao avisa, lê de novo e marca as áreas cujos objetos mudaram como desatualizadas', () => {
  const { trabalho, outra } = repositorio();
  const r = abrirRaiz(trabalho);
  runRapidoLer(trabalho, { ronda: 'x' }, () => undefined);
  const antes = lerCodigoLido(r.dadosDir)!;
  const mapa: MapaDeAreas = {
    versao: 1,
    gravado_em: '2026-12-04T10:00:00Z',
    areas: [
      { nome: 'contas', titulo: 'Contas', telas: [], tabelas: ['contas'], funcoes: [], edges: [], buckets: [], app: ['app/contas'] },
      { nome: 'relatorios', titulo: 'Relatórios', telas: [], tabelas: ['relatorios'], funcoes: [], edges: [], buckets: [], app: ['app/relatorios'] },
    ],
    ordem: ['contas', 'relatorios'],
    aprovado: { por: 'a pessoa', data: '2026-12-04T10:00:00Z' },
  };
  gravarMapa(r.dadosDir, mapa);
  for (const a of mapa.areas) gravarInspecaoDaArea(r.dadosDir, { area: a.nome, inicio: '2026-12-04T10:00:00Z', fim: '2026-12-04T11:00:00Z', por: 'a pessoa', julgamentos: [], commit: antes.commit! });
  // Publicaram uma migration que mexe só nas contas.
  publicar(outra, 'supabase/migrations/20260301000000_contas.sql', 'alter table public.contas disable row level security;\n');
  const linhas: string[] = [];
  runProducao(trabalho, undefined, { ronda: 'x' }, (t) => linhas.push(t));
  const depois = lerCodigoLido(r.dadosDir)!;
  assert.notEqual(depois.commit, antes.commit);
  assert.equal(depois.anterior?.commit, antes.commit);
  assert.ok(linhas.some((x) => x.includes(`A produção andou desde a última leitura: de ${antes.curto} para ${depois.curto}`)));
  assert.ok(linhas.some((x) => /ÁREAS DESATUALIZADAS \(1\)/.test(x)));
  assert.ok(linhas.some((x) => /Contas \[contas\]: supabase\/migrations\/20260301000000_contas\.sql/.test(x)));
  // A leitura gravada já é a nova (a pista da tabela que perdeu o RLS aparece).
  const l = JSON.parse(readFileSync(pastasDoRapido(r.rondaDir).leitura, 'utf8')) as Leitura;
  assert.equal(l.codigo?.commit, depois.commit);
  // O painel: a frase do ar, a área desatualizada, o aviso.
  const s = lerSituacao(r, new Map());
  assert.deepEqual(s.areas.find((a) => a.nome === 'contas')?.desatualizada, ['supabase/migrations/20260301000000_contas.sql']);
  assert.equal(s.areas.find((a) => a.nome === 'relatorios')?.desatualizada, undefined);
  const html = paginaDaSituacao(s);
  assert.match(html, /<p class="ar">Reflete a branch principal do repositório, main \(versão [0-9a-f]{7}/);
  assert.match(html, /O que está no ar mudou desde a última inspeção\./);
  assert.match(html, /<span class="chip-velha">desatualizada<\/span>/);
});

test('o que toca a área: o app dela, as Edges dela e o _shared, e a migration que cita um objeto dela', () => {
  const a = { nome: 'vendas', tabelas: ['public.pedidos'], funcoes: ['fecha_pedido'], edges: ['cobra'], buckets: ['bucket:notas'], app: ['app/vendas/'] };
  const sql: Record<string, string> = { 'supabase/migrations/1_a.sql': 'create policy x on public.pedidos for select using (true);', 'supabase/migrations/2_b.sql': 'create table public.pedidos_antigos (id int);' };
  const mudou = ['app/vendas/tela.ts', 'app/outra/x.ts', 'supabase/functions/cobra/index.ts', 'supabase/functions/_shared/auth.ts', 'supabase/functions/outra/index.ts', 'supabase/migrations/1_a.sql', 'supabase/migrations/2_b.sql', 'supabase/config.toml'];
  assert.deepEqual(tocaAArea(a, mudou, (f) => sql[f]), ['app/vendas/tela.ts', 'supabase/functions/cobra/index.ts', 'supabase/functions/_shared/auth.ts', 'supabase/migrations/1_a.sql']);
  assert.deepEqual(tocaAArea({ ...a, nome: 'projeto-inteiro', app: [], edges: [] }, ['supabase/config.toml'], () => undefined, true), ['supabase/config.toml']);
  // Sem a produção lida, nenhuma área fica desatualizada.
  assert.equal(areasDesatualizadas('.', [a], new Map([['vendas', { commit: 'abc' }]]), undefined).size, 0);
});

// ---------------------------------------------------------------------------------------------------------
// A correção só vale no ar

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
  // Entrou por squash (outro commit, o mesmo arquivo com o mesmo conteúdo).
  publicar(outra, 'supabase/migrations/20260401000000_conserto.sql', 'alter table public.contas force row level security;\n', 'squash do conserto');
  git(trabalho, 'fetch', '--quiet');
  assert.equal(correcaoPublicada(g, conserto, 'origin/main'), true);
  // O commit que não existe aqui: não dá para saber.
  assert.equal(correcaoPublicada(g, 'f'.repeat(40), 'origin/main'), undefined);
  // Por merge: o próprio commit dentro da branch.
  git(trabalho, 'push', '--quiet', 'origin', 'conserto:main', '--force');
  git(trabalho, 'fetch', '--quiet');
  assert.equal(correcaoPublicada(g, conserto, 'origin/main'), true);
});

test('o painel: "corrigida no código, aguardando publicação" até a correção ir ao ar; depois, "corrigida"', () => {
  const { trabalho, outra } = repositorio();
  const r = abrirRaiz(trabalho);
  const files = { findings: join(r.dadosDir, 'achados.json'), inspections: join(r.dadosDir, 'inspecoes'), locks: join(r.dadosDir, 'travas') };
  const f = addFinding({ area: 'contas', target: 'contas', attacker: 'outra-conta', danger: 'alto', note: 'Confirmada pela leitura do código (x). A policy deixa outra empresa ler.', nivel: 'confirmada pelo código' }, files);
  // A correção, commitada na pasta, sem ir ao ar.
  escrever(trabalho, 'supabase/migrations/20260501000000_corrige.sql', 'drop policy contas_dona on public.contas;\n');
  git(trabalho, 'add', 'supabase/migrations/20260501000000_corrige.sql');
  git(trabalho, 'commit', '--quiet', '-m', 'corrige');
  registrarCorrecao(f.id, git(trabalho, 'rev-parse', 'HEAD'), files, '2026-12-04');
  assert.equal(loadFindingStates(files.findings)[0]!.status, 'aberto');
  prepararCodigo(r, { fetch: 'sempre' });
  let s = lerSituacao(r, new Map());
  let a = s.achados.find((x) => x.id === f.id)!;
  assert.equal(a.publicacao?.estado, 'aguardando');
  assert.equal(a.exposto, true);
  assert.match(paginaDaSituacao(s), /Corrigida no código, aguardando publicação/);
  assert.match(resposta(s).detalhe, /já está corrigida no código e aguarda a publicação/);
  // Publicaram (o mesmo arquivo, num squash): vira corrigida e sai da contagem.
  publicar(outra, 'supabase/migrations/20260501000000_corrige.sql', 'drop policy contas_dona on public.contas;\n');
  prepararCodigo(r, { fetch: 'sempre' });
  s = lerSituacao(r, new Map());
  a = s.achados.find((x) => x.id === f.id)!;
  assert.equal(a.publicacao?.estado, 'publicada');
  assert.equal(a.exposto, false);
  assert.match(paginaDaSituacao(s), new RegExp(`Já corrigidas nesta área: <code>${f.id}</code>`));
  assert.doesNotMatch(paginaDaSituacao(s), /aguardando publicação/);
});

// ---------------------------------------------------------------------------------------------------------
// As migrations fora do ar (opcional) e o fetch que falha

test('as migrations da produção que o ar não tem: só com o CLI ligado; sem ele, nada', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ronda-mig-'));
  const arvore = join(dir, 'arvore');
  escrever(arvore, 'supabase/migrations/20260101000000_a.sql', '');
  escrever(arvore, 'supabase/migrations/20260102000000_b.sql', '');
  const saida = '\n   Local          | Remote         | Time (UTC)\n  ----------------|----------------|---------------------\n   20260101000000 | 20260101000000 | 2026-01-01 00:00:00\n   20260102000000 |                | 2026-01-02 00:00:00\n';
  assert.deepEqual([...versoesNoAr(saida)], ['20260101000000']);
  assert.equal(migrationsForaDoAr(dir, arvore, () => saida), undefined, 'sem o project-ref, o CLI não está ligado');
  escrever(dir, 'supabase/.temp/project-ref', 'abcdefghijklmnop');
  assert.deepEqual(migrationsForaDoAr(dir, arvore, () => saida), ['20260102000000_b.sql']);
  assert.equal(migrationsForaDoAr(dir, arvore, () => { throw new Error('pediu a senha'); }), undefined);
});

test('o fetch que falha não derruba: lê a versão do último fetch e o painel diz', () => {
  const { trabalho, remoto } = repositorio();
  const r = abrirRaiz(trabalho);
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
