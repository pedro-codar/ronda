import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { applyRoundRetest, loadFindingStates, type FindingState, type Inspection } from '../src/achados.ts';
import { agrupar, briefDoAchado, chaveDaCausa, ondeBate, secao } from '../src/brief.ts';
import { classesDoCatalogo } from '../src/catalogo.ts';
import { RONDA_DIR } from '../src/cli.ts';
import { runConsertoBrief } from '../src/comandos/brief.ts';
import { runFechar } from '../src/comandos/fechar.ts';
import { RETEST_FILE, runReteste, type Enviar } from '../src/comandos/reteste.ts';
import { readEvidence, writeEvidence } from '../src/evidencia.ts';
import { lerSituacao } from '../src/painel/dados.ts';
import { fichasDoCatalogo } from '../src/painel/catalogo.ts';
import { paginaDaSituacao } from '../src/painel/pagina.ts';
import { novaPendencia, responderPendencia } from '../src/pendencias.ts';
import { caminhos } from '../src/projeto.ts';
import { REPORT_SECTIONS } from '../src/rodada.ts';

const raiz = mkdtempSync(join(tmpdir(), 'ronda-brief-'));
after(() => rmSync(raiz, { recursive: true, force: true }));

const CATALOGO = join(RONDA_DIR, 'catalogo');
const CLI = join(RONDA_DIR, 'src', 'cli.ts');
const CANARIO = 'CANARIO-RONDA-A-itens';
const CANARIO_2 = 'CANARIO-RONDA-A-pedidos';
const ANTES = '2026-12-02T12:00:00.000Z';
const lista = (...t: string[]) => JSON.stringify(t.map((titulo) => ({ titulo })));
let n = 0;

const cenario = {
  senha: 'x',
  vitima: 'dono-a',
  contas: {
    'dono-a': { apelido: 'dono-a', email: 'dono-a@ronda.test', lado: 'A', papel: 'dono' },
    'dono-b': { apelido: 'dono-b', email: 'dono-b@ronda.test', lado: 'B', papel: 'dono' },
  },
  marcas: {},
  canarios: [
    { tabela: 'itens', filtro: 'id=eq.{{item_a}}', texto: CANARIO, dono: 'dono-a' },
    { tabela: 'pedidos', filtro: 'id=eq.{{pedido_a}}', texto: CANARIO_2, dono: 'dono-a' },
  ],
  sql: { criar: 'c.sql', apagar: 'a.sql' },
};

function projeto() {
  const dir = join(raiz, `p${++n}`);
  mkdirSync(join(dir, 'supabase', 'migrations'), { recursive: true });
  writeFileSync(join(dir, 'supabase', 'config.toml'), 'project_id = "teste"\n');
  writeFileSync(join(dir, 'supabase', 'migrations', '20260101000000_base.sql'), 'create table public.itens (id uuid primary key);\ncreate table public.pedidos (id uuid);\n');
  const p = { raiz: dir, rondaDir: join(dir, '.ronda'), dadosDir: join(dir, '.ronda', 'dados') };
  mkdirSync(p.dadosDir, { recursive: true });
  const perfil = JSON.parse(readFileSync(join(RONDA_DIR, 'exemplo', '.ronda', 'perfil.json'), 'utf8')) as Record<string, unknown>;
  perfil.areas = [{ nome: 'vendas', descricao: 'os itens e os pedidos', tabelas: ['itens', 'pedidos'] }];
  perfil.automacao = 1;
  writeFileSync(join(p.rondaDir, 'perfil.json'), JSON.stringify(perfil));
  writeFileSync(join(p.rondaDir, 'PERFIL.md'), '# Perfil\n\nUma loja com várias empresas no mesmo banco.\n\n## Regras da casa\n\n- Migration compatível com o app no ar: nada de renomear coluna.\n');
  const dirs = caminhos(p);
  return { ctx: { projeto: p as never, dirs, cenario: () => cenario as never }, dir, dirs };
}

function evidencia(dirs: ReturnType<typeof caminhos>, como: string, method: string, path: string, r: { status: number; body: string }, date: string, body?: unknown): string {
  const canarios = [CANARIO, CANARIO_2].filter((c) => r.body.includes(c));
  return writeEvidence(
    {
      area: 'vendas',
      date,
      como,
      rotulo: `${como} ${method}`,
      writes: method !== 'GET',
      request: { method, path, pathSent: path, ...(body !== undefined ? { body, bodySent: body } : {}) },
      response: { status: r.status, headers: {}, body: r.body, bodyLength: r.body.length, cut: false },
      ...(canarios.length ? { canarios } : {}),
      curl: `curl -H "apikey: $ANON_KEY" -H "Authorization: Bearer $TOKEN_${como.toUpperCase().replace(/-/g, '_')}" http://127.0.0.1:54321${path}`,
    },
    dirs.evidencias,
    dirs.travas,
  ).id;
}

/** A inspeção de antes: itens vaza para a B e para o sem login (dois achados, um alvo), e pedidos é protegido. */
function inspecaoDeAntes(dirs: ReturnType<typeof caminhos>, extra: Partial<FindingState>[] = []) {
  const c1 = evidencia(dirs, 'dono-a', 'GET', '/rest/v1/itens?select=*', { status: 200, body: lista(CANARIO) }, ANTES);
  const a1 = evidencia(dirs, 'dono-b', 'GET', '/rest/v1/itens?select=*', { status: 200, body: lista(CANARIO, 'da B') }, ANTES);
  const a3 = evidencia(dirs, 'sem-login', 'GET', '/rest/v1/itens?select=*', { status: 200, body: lista(CANARIO, 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4eHh4eHh4eCJ9.abcdefghijkl') }, ANTES);
  const c2 = evidencia(dirs, 'dono-a', 'GET', '/rest/v1/pedidos?select=*', { status: 200, body: lista(CANARIO_2) }, ANTES);
  const a2 = evidencia(dirs, 'dono-b', 'GET', '/rest/v1/pedidos?select=*', { status: 200, body: '[]' }, ANTES);
  const inspecao: Inspection = {
    date: ANTES,
    area: 'vendas',
    scope: 'inspeção de vendas',
    attackers: ['dono-b', 'sem-login'],
    who: 'teste',
    counts: { vazou: 2, protegido: 1 },
    leaked: ['itens'],
    closed: [],
    reopened: [],
    results: [
      { target: 'itens', class: 'rls-ausente-ou-frouxo', attacker: 'dono-b', verdict: 'vazou', proof: 'leitura', control: c1, attack: a1, why: 'o canário da A voltou para a B (regra 3)' },
      { target: 'itens', class: 'rls-ausente-ou-frouxo', attacker: 'sem-login', verdict: 'vazou', proof: 'leitura', control: c1, attack: a3, why: 'o canário da A voltou sem login' },
      { target: 'pedidos', class: 'rls-ausente-ou-frouxo', attacker: 'dono-b', verdict: 'protegido', proof: 'leitura', control: c2, attack: a2 },
    ],
  };
  mkdirSync(dirs.inspecoes, { recursive: true });
  writeFileSync(join(dirs.inspecoes, '2026-12-02-12-00-00-vendas.json'), JSON.stringify(inspecao));
  const achado = (id: string, attacker: string, ev: string): FindingState => ({
    id,
    target: 'itens',
    area: 'vendas',
    attacker,
    status: 'aberto',
    danger: 'critico',
    history: [{ date: '2026-12-02', status: 'aberto', note: `Registrado na inspeção. Quem não é da loja A lê os itens dela. Evidências ${c1}, ${ev}. Conserto: policy por empresa em itens.` }],
  });
  const findings = [achado('F-001', 'dono-b', a1), achado('F-002', 'sem-login', a3), ...extra.map((e) => e as FindingState)];
  writeFileSync(dirs.achados, JSON.stringify({ findings }));
  return { c1, a1, a3, c2, a2 };
}

test('o brief traz o furo, onde está, a prova, quem continua conseguindo, o conserto, as regras e o fim, sem token', () => {
  const { ctx, dir, dirs } = projeto();
  const ev = inspecaoDeAntes(dirs);
  const out: string[] = [];
  assert.equal(runConsertoBrief(ctx, ['F-001'], { catalogo: CATALOGO, cli: CLI }, (t) => out.push(t)), 0);
  const arquivo = join(dirs.evidencias, '..', 'briefs', 'F-001.md');
  assert.ok(existsSync(arquivo));
  const t = readFileSync(arquivo, 'utf8');
  for (const s of ['O furo', 'Onde está', 'A prova', 'Quem precisa continuar conseguindo', 'O conserto proposto', 'As regras', 'No fim: aplicar e conferir']) assert.match(t, new RegExp(`^## ${s}`, 'm'), s);
  assert.match(t, /F-001\*\* \(perigo crítico\): Quem não é da loja A lê os itens dela\./);
  assert.match(t, /a tabela ou view `itens` \(pela API REST\)/);
  assert.match(t, /migrations que citam `itens`: `supabase\/migrations\/20260101000000_base\.sql`/);
  assert.match(t, /`dono-b`: conta de teste da organização B/);
  assert.match(t, /O ataque: `GET \/rest\/v1\/itens\?select=\*` → HTTP 200; trouxe o canário `CANARIO-RONDA-A-itens`/);
  assert.match(t, /Por que é furo: o canário da A voltou para a B/);
  // A evidência vai pelo caminho, não colada.
  assert.ok(t.includes(readEvidence('vendas', ev.a1, dirs.evidencias) ? 'evidencias/vendas/2026-12-02/' : '?'));
  assert.doesNotMatch(t, /curl -H/);
  // Quem continua conseguindo: o controle, a prova protegido da área e o canário da dona.
  assert.match(t, /`dono-a`: conta de teste da organização A.*continua com HTTP 200/);
  assert.match(t, /`pedidos` contra `dono-b`/);
  assert.match(t, /`dono-a` lê `itens` \(`id=eq\.\{\{item_a\}\}`\)/);
  // O conserto: o do achado e as duas seções da classe.
  assert.match(t, /quem inspecionou propôs: policy por empresa em itens\./);
  assert.match(t, /### Como consertar: A regra de acesso não separa um cliente do outro/);
  assert.match(t, /### Como provar que fechou/);
  // As regras da casa e o fim.
  assert.match(t, /Migration compatível com o app no ar/);
  assert.match(t, /migration nova\*\* em `supabase\/migrations`/);
  assert.ok(t.includes(`reteste F-001 --projeto "${dir.replace(/\\/g, '/')}"`));
  assert.match(t, /\/ronda fechar F-001/);
  assert.match(t, /\/ronda consertar F-001/);
  assert.ok(t.includes(CLI.replace(/\\/g, '/')));
  // Nada de token, nem o que veio na resposta.
  assert.doesNotMatch(t, /eyJ[A-Za-z0-9_-]{8,}\./);
  assert.deepEqual(JSON.parse(readFileSync(join(dirs.evidencias, '..', 'briefs', '_indice.json'), 'utf8')), { 'F-001': 'F-001.md' });
  assert.match(out.join('\n'), /1 brief\(s\) gravado\(s\)/);
});

test('--causa junta os achados do mesmo alvo; "Causa:" na nota junta alvos diferentes; o sozinho fica com o nome dele', () => {
  const { ctx, dirs } = projeto();
  inspecaoDeAntes(dirs, [
    { id: 'F-003', target: 'resumo', area: 'vendas', attacker: 'dono-b', status: 'aberto', danger: 'alto', history: [{ date: '2026-12-02', status: 'aberto', note: 'A B lê o resumo. Causa: eh_membro frouxa' }] },
    { id: 'F-004', target: 'detalhe', area: 'vendas', attacker: 'dono-b', status: 'aberto', danger: 'alto', history: [{ date: '2026-12-02', status: 'aberto', note: 'A B lê o detalhe.' }, { date: '2026-12-02', status: 'aberto', note: 'Causa: eh_membro frouxa' }] },
    { id: 'F-005', target: 'notas', area: 'vendas', attacker: 'dono-b', status: 'aberto', danger: 'medio', history: [{ date: '2026-12-02', status: 'aberto', note: 'A B lê as notas.' }] },
  ]);
  const achados = loadFindingStates(dirs.achados);
  assert.equal(chaveDaCausa(achados[2]!), 'eh-membro-frouxa');
  const grupos = agrupar(achados, true);
  assert.deepEqual(
    grupos.map((g) => [g.nome, g.achados.map((f) => f.id)]),
    [
      ['causa-itens', ['F-001', 'F-002']],
      ['causa-eh-membro-frouxa', ['F-003', 'F-004']],
      ['F-005', ['F-005']],
    ],
  );
  assert.equal(runConsertoBrief(ctx, [], { causa: true, catalogo: CATALOGO, cli: CLI }, () => {}), 0);
  const t = readFileSync(join(dirs.evidencias, '..', 'briefs', 'causa-itens.md'), 'utf8');
  assert.match(t, /^# Conserto de segurança: F-001, F-002: itens/m);
  assert.match(t, /Os 2 achados têm a mesma causa/);
  assert.match(t, /`sem-login`: ninguém logado/);
  assert.match(t, /reteste F-001 F-002 --projeto/);
  assert.match(t, /\/ronda fechar F-001 F-002`/);
  // A ficha da classe uma vez só, e o controle comum aos dois achados numa linha.
  assert.equal(t.match(/O tipo de furo: /g)?.length, 1);
  assert.match(t, /o controle de F-001, F-002\)/);
  assert.equal(briefDoAchado(join(dirs.evidencias, '..'), 'F-002'), join(dirs.evidencias, '..', 'briefs', 'causa-itens.md'));
  assert.equal(briefDoAchado(join(dirs.evidencias, '..'), 'F-005'), join(dirs.evidencias, '..', 'briefs', 'F-005.md'));
});

test('o brief recusa achado fechado e sai sem nada quando não há aberto', () => {
  const { ctx, dirs } = projeto();
  inspecaoDeAntes(dirs);
  const f = loadFindingStates(dirs.achados);
  writeFileSync(dirs.achados, JSON.stringify({ findings: f.map((x) => ({ ...x, status: 'fechado' })) }));
  assert.throws(() => runConsertoBrief(ctx, ['F-001'], { catalogo: CATALOGO, cli: CLI }, () => {}), /F-001 está fechado/);
  const out: string[] = [];
  assert.equal(runConsertoBrief(ctx, [], { catalogo: CATALOGO, cli: CLI }, (t) => out.push(t)), 0);
  assert.match(out.join('\n'), /Nenhum achado aberto/);
});

test('ondeBate e secao: o caminho da API diz o tipo do alvo; a seção vai até a próxima', () => {
  assert.match(ondeBate('/rest/v1/rpc/fatura_detalhe'), /função do banco `fatura_detalhe`/);
  assert.match(ondeBate('/functions/v1/convite?x=1'), /Edge Function `convite` \(supabase\/functions\/convite\/\)/);
  assert.match(ondeBate('/storage/v1/object/exames/a.pdf'), /bucket `exames`/);
  assert.match(ondeBate('/auth/v1/signup'), /Auth/);
  assert.equal(secao('# T\n\n## A\n\num\n\n## B\n\ndois\n', 'a'), 'um');
});

/** O envio falso: responde como o projeto responderia, e grava a evidência agora. */
function enviarCom(dirs: ReturnType<typeof caminhos>, responde: (como: string, path: string) => { status: number; body: string }): Enviar {
  return async (input) => {
    const r = responde(input.como, input.path);
    const id = evidencia(dirs, input.como, input.method, input.path, r, new Date().toISOString(), input.body);
    return { id, ev: readEvidence('vendas', id, dirs.evidencias)! };
  };
}

function relatorio(dirs: ReturnType<typeof caminhos>, nome: string, citar: string[] = []) {
  mkdirSync(dirs.relatorios, { recursive: true });
  const secoes = REPORT_SECTIONS.map((s) => `## ${s}\n\n${s === 'O que não foi testado e por quê' ? '- fora do catálogo: reteste, não se aplica.' : `- ${citar.join(', ') || 'nada'}`}\n`);
  writeFileSync(join(dirs.relatorios, nome), `# Reteste\n\n${secoes.join('\n')}`);
}

const julgar = (arquivo: string, veredito: (r: Record<string, unknown>) => string) => {
  const rodada = JSON.parse(readFileSync(arquivo, 'utf8')) as { results: Array<Record<string, unknown>>; report: string };
  for (const r of rodada.results) if (!r.verdict) Object.assign(r, { verdict: veredito(r), why: 'julgado no teste' });
  writeFileSync(arquivo, JSON.stringify(rodada, null, 2));
  return rodada;
};

test('o conserto feito fora fecha pelo reteste, mesmo no dia da inspeção, e só quando o código está na base', async () => {
  const { ctx, dirs } = projeto();
  inspecaoDeAntes(dirs);
  // A inspeção do mesmo dia deixou o _rodada.json com o vazou: o reteste não pode se misturar com ele.
  const dia = new Date();
  const hoje = `${dia.getFullYear()}-${String(dia.getMonth() + 1).padStart(2, '0')}-${String(dia.getDate()).padStart(2, '0')}`;
  mkdirSync(join(dirs.evidencias, 'vendas', hoje), { recursive: true });
  writeFileSync(join(dirs.evidencias, 'vendas', hoje, '_rodada.json'), '{"scope":"inspeção","report":"x.md","results":[],"coverage":[]}');

  const out: string[] = [];
  const enviar = enviarCom(dirs, (como, path) => (path.includes('itens') ? (como === 'dono-a' ? { status: 200, body: lista(CANARIO) } : { status: 200, body: '[]' }) : como === 'dono-a' ? { status: 200, body: lista(CANARIO_2) } : { status: 200, body: '[]' }));
  assert.equal(await runReteste(ctx, [], { classIds: classesDoCatalogo(CATALOGO), enviar }, (t) => out.push(t)), 0, out.join('\n'));
  const texto = out.join('\n');
  assert.match(texto, /F-001 itens \(dono-b, área vendas\): controle .*canário mantido.* · ataque .*canário sumiu/);
  assert.match(texto, /Regressão: 1 prova\(s\) protegido refeita\(s\); 1 com as respostas idênticas/);
  assert.match(texto, /fechar --area vendas --reteste/);
  const arquivo = join(dirs.evidencias, 'vendas', hoje, RETEST_FILE);
  const rodada = julgar(arquivo, () => 'protegido');
  assert.equal(rodada.results.length, 3);
  assert.equal(rodada.results.find((r) => r.regressao)?.verdict, 'protegido');
  relatorio(dirs, rodada.report);

  const fechar = (headInBase?: boolean) => {
    const linhas: string[] = [];
    const codigo = runFechar(
      {
        area: 'vendas',
        classIds: classesDoCatalogo(CATALOGO),
        contas: ['dono-a', 'dono-b'],
        vitima: 'dono-a',
        evidenceRoot: dirs.evidencias,
        reportsDir: dirs.relatorios,
        files: { findings: dirs.achados, inspections: dirs.inspecoes, locks: dirs.travas },
        retest: true,
        ...(headInBase !== undefined ? { headInBase } : {}),
        // A inspeção do dia ensinou algo ao catálogo do projeto: isso se cobra no relatório dela, não no do reteste.
        projectCatalog: { classes: [], learned: () => [{ classe: 'rls-ausente-ou-frouxo', texto: 'uma lição da inspeção' }] },
      },
      (t) => linhas.push(t),
      (t) => linhas.push(t),
    );
    return { codigo, texto: linhas.join('\n') };
  };
  // O conserto ainda não está na base: os abertos esperam.
  const espera = fechar(false);
  assert.equal(espera.codigo, 0, espera.texto);
  assert.match(espera.texto, /F-001, F-002 seguem abertos/);
  assert.deepEqual(loadFindingStates(dirs.achados).map((f) => f.status), ['aberto', 'aberto']);
  // Entrou na base: a mesma rodada fechada de novo fecha os dois.
  const fecha = fechar(true);
  assert.equal(fecha.codigo, 0, fecha.texto);
  assert.match(fecha.texto, /Reteste FECHOU: F-001, F-002/);
  assert.deepEqual(loadFindingStates(dirs.achados).map((f) => f.status), ['fechado', 'fechado']);
  // O registro da inspeção de antes continua: a prova original não some.
  assert.ok(existsSync(join(dirs.inspecoes, '2026-12-02-12-00-00-vendas.json')));
});

test('o conserto que não fechou: o vazou do reteste deixa o achado aberto', async () => {
  const { ctx, dirs } = projeto();
  inspecaoDeAntes(dirs);
  const enviar = enviarCom(dirs, (como, path) => (path.includes('itens') ? { status: 200, body: lista(CANARIO) } : como === 'dono-a' ? { status: 200, body: lista(CANARIO_2) } : { status: 200, body: '[]' }));
  const out: string[] = [];
  await runReteste(ctx, ['F-001'], { classIds: classesDoCatalogo(CATALOGO), enviar }, (t) => out.push(t));
  assert.match(out.join('\n'), /ataque .*canário mantido/);
  const dia = new Date();
  const hoje = `${dia.getFullYear()}-${String(dia.getMonth() + 1).padStart(2, '0')}-${String(dia.getDate()).padStart(2, '0')}`;
  const arquivo = join(dirs.evidencias, 'vendas', hoje, RETEST_FILE);
  const rodada = julgar(arquivo, (r) => (r.achado ? 'vazou' : 'protegido'));
  const vazou = rodada.results.find((r) => r.achado === 'F-001')!;
  relatorio(dirs, rodada.report, [String(vazou.control), String(vazou.attack)]);
  const linhas: string[] = [];
  const codigo = runFechar(
    { area: 'vendas', classIds: classesDoCatalogo(CATALOGO), contas: ['dono-a', 'dono-b'], vitima: 'dono-a', evidenceRoot: dirs.evidencias, reportsDir: dirs.relatorios, files: { findings: dirs.achados, inspections: dirs.inspecoes, locks: dirs.travas }, retest: true, headInBase: true },
    (t) => linhas.push(t),
    (t) => linhas.push(t),
  );
  assert.equal(codigo, 0, linhas.join('\n'));
  assert.equal(loadFindingStates(dirs.achados)[0]!.status, 'aberto');
});

test('fechar --reteste sem o rascunho diz para rodar o reteste', () => {
  const { dirs } = projeto();
  const linhas: string[] = [];
  const codigo = runFechar(
    { area: 'vendas', classIds: [], contas: ['dono-a', 'dono-b'], vitima: 'dono-a', evidenceRoot: dirs.evidencias, reportsDir: dirs.relatorios, files: { findings: dirs.achados, inspections: dirs.inspecoes, locks: dirs.travas }, retest: true },
    (t) => linhas.push(t),
    (t) => linhas.push(t),
  );
  assert.equal(codigo, 6);
  assert.match(linhas.join('\n'), /Rode antes "reteste/);
});

test('applyRoundRetest: o aberto recusado com o código fora da base espera; o corrigido segue a regra do merge', () => {
  const f: FindingState = { id: 'F-001', target: 'itens', area: 'vendas', attacker: 'dono-b', status: 'aberto', history: [{ date: '2026-12-02', status: 'aberto', note: 'x' }] };
  const recusado = [{ target: 'itens', attacker: 'dono-b', outcome: 'recusado' as const, evidence: ['2026-12-03/001'] }];
  assert.deepEqual(applyRoundRetest([f], recusado, '2026-12-03T10:00:00Z', 'r', undefined, false).waitingOpen, ['F-001']);
  assert.deepEqual(applyRoundRetest([f], recusado, '2026-12-03T10:00:00Z', 'r', undefined, true).closed, ['F-001']);
  assert.deepEqual(applyRoundRetest([f], recusado, '2026-12-03T10:00:00Z', 'r').closed, ['F-001']);
});

test('o painel mostra o brief de cada achado aberto, e a caixa aponta para ele', () => {
  const { ctx, dirs } = projeto();
  inspecaoDeAntes(dirs);
  runConsertoBrief(ctx, ['F-001'], { catalogo: CATALOGO, cli: CLI }, () => {});
  writeFileSync(
    join(dirs.evidencias, '..', 'pendencias.json'),
    JSON.stringify({ pendencias: [{ id: 'P-001', tipo: 'revisar', titulo: 'Consertar F-001 fora', achados: ['F-001'], criada: '2026-12-03T10:00:00Z', estado: 'aberta' }] }),
  );
  const s = lerSituacao((ctx as { projeto: never }).projeto, fichasDoCatalogo(CATALOGO), new Date('2026-12-03T12:00:00Z'));
  const a1 = s.achados.find((a) => a.id === 'F-001')!;
  const a2 = s.achados.find((a) => a.id === 'F-002')!;
  assert.equal(a1.brief, 'briefs/F-001.md');
  assert.equal(a2.brief, undefined);
  const html = paginaDaSituacao(s);
  assert.match(html, /href="briefs\/F-001\.md">o brief<\/a>/);
  assert.match(html, /<code>conserto brief F-002<\/code> gera o brief/);
  assert.match(html, /<code>F-001<\/code> \(<a href="briefs\/F-001\.md">brief<\/a>\)/);
});

test('o ataque em cadeia: o brief mostra o passo de antes e o reteste manda refazê-lo, em vez de fechar sozinho', async () => {
  const { ctx, dirs } = projeto();
  inspecaoDeAntes(dirs);
  // A B troca o próprio metadado (o passo), depois lê; o desfazer devolve o metadado.
  const passo = evidencia(dirs, 'dono-b', 'PUT', '/auth/v1/user', { status: 200, body: '{}' }, '2026-12-02T11:59:00.000Z', { data: { org: 'a' } });
  const achados = loadFindingStates(dirs.achados);
  achados[0]!.history[0]!.note += ` A B gravou o org da A no próprio metadado (${passo}).`;
  writeFileSync(dirs.achados, JSON.stringify({ findings: achados }));
  runConsertoBrief(ctx, ['F-001'], { catalogo: CATALOGO, cli: CLI }, () => {});
  const t = readFileSync(join(dirs.evidencias, '..', 'briefs', 'F-001.md'), 'utf8');
  assert.match(t, /Antes do ataque, o atacante preparou o caminho: `PUT \/auth\/v1\/user`/);
  const out: string[] = [];
  const enviar = enviarCom(dirs, () => ({ status: 200, body: '[]' }));
  assert.equal(await runReteste(ctx, ['F-001'], { classIds: classesDoCatalogo(CATALOGO), enviar, semRegressao: true }, (x) => out.push(x)), 1);
  assert.ok(out.join('\n').includes(`F-001: o ataque dependia de passo(s) de antes do atacante (${passo} PUT`), out.join('\n'));
});

test('o reteste refaz a prova de limite por último e avisa que a prova do Auth pode ter mudado de caso', async () => {
  const { ctx, dirs } = projeto();
  const login = '/auth/v1/token?grant_type=password';
  const c1 = evidencia(dirs, 'sem-login', 'POST', login, { status: 400, body: '{"error_code":"invalid_credentials"}' }, ANTES, { email: 'dono-a@ronda.test', password: 'errada' });
  const a1 = evidencia(dirs, 'sem-login', 'POST', login, { status: 400, body: '{"error_code":"invalid_credentials"}' }, ANTES, { email: 'dono-a@ronda.test', password: 'errada' });
  const c2 = evidencia(dirs, 'dono-a', 'GET', '/rest/v1/itens?select=*', { status: 200, body: lista(CANARIO) }, ANTES);
  const a2 = evidencia(dirs, 'dono-b', 'GET', '/rest/v1/itens?select=*', { status: 200, body: lista(CANARIO) }, ANTES);
  const inspecao: Inspection = {
    date: ANTES,
    area: 'vendas',
    scope: 'inspeção de vendas',
    attackers: ['dono-b', 'sem-login'],
    who: 'teste',
    counts: { vazou: 2 },
    leaked: ['auth/v1/token', 'itens'],
    closed: [],
    reopened: [],
    results: [
      { target: 'auth/v1/token', class: 'sem-limite-de-repeticao', attacker: 'sem-login', verdict: 'vazou', proof: 'limite', control: c1, attack: a1, why: 'nenhuma recusa no lote' },
      { target: 'itens', class: 'rls-ausente-ou-frouxo', attacker: 'dono-b', verdict: 'vazou', proof: 'leitura', control: c2, attack: a2, why: 'o canário da A voltou para a B' },
    ],
  };
  mkdirSync(dirs.inspecoes, { recursive: true });
  writeFileSync(join(dirs.inspecoes, '2026-12-02-12-00-00-vendas.json'), JSON.stringify(inspecao));
  const achado = (id: string, target: string, attacker: string): FindingState => ({ id, target, area: 'vendas', attacker, status: 'aberto', danger: 'alto', history: [{ date: '2026-12-02', status: 'aberto', note: 'Registrado na inspeção.' }] });
  writeFileSync(dirs.achados, JSON.stringify({ findings: [achado('F-001', 'auth/v1/token', 'sem-login'), achado('F-002', 'itens', 'dono-b')] }));

  const ordem: string[] = [];
  const responde = enviarCom(dirs, (como, path) => (path.startsWith('/auth/') ? { status: 400, body: '{"error_code":"invalid_credentials"}' } : como === 'dono-a' ? { status: 200, body: lista(CANARIO) } : { status: 200, body: '[]' }));
  const enviar: Enviar = async (input) => {
    ordem.push(input.rotulo ?? '');
    return responde(input);
  };
  const out: string[] = [];
  await runReteste(ctx, [], { classIds: classesDoCatalogo(CATALOGO), enviar, semRegressao: true }, (t) => out.push(t));
  assert.deepEqual(ordem, ['reteste F-002 controle', 'reteste F-002 ataque', 'reteste F-001 controle', 'reteste F-001 ataque']);
  const texto = out.join('\n');
  assert.match(texto, /ATENÇÃO: a prova de F-001 \(POST \/auth\/v1\/token\) é do Auth/);
  assert.doesNotMatch(texto, /F-002 \(GET/);
});

test('a decisão que é da pessoa: a pendência aberta do achado vai no brief, e a sessão que conserta não escolhe por ela', () => {
  const { ctx, dirs } = projeto();
  inspecaoDeAntes(dirs);
  const aberta = novaPendencia(join(dirs.evidencias, ".."), dirs.travas, { tipo: 'decisao', titulo: 'A lista pública de itens pode sumir?', detalhe: 'A vitrine sem login lê itens.', opcoes: ['Fecha para o anon', 'Mantém só os públicos'], achados: ['F-002'] }).pendencia;
  const respondida = novaPendencia(join(dirs.evidencias, ".."), dirs.travas, { tipo: 'decisao', titulo: 'A B pode ver os itens marcados como vitrine?', achados: ['F-001'] }).pendencia;
  responderPendencia(join(dirs.evidencias, ".."), dirs.travas, respondida.id, 'não, só a própria loja');
  const outra = novaPendencia(join(dirs.evidencias, ".."), dirs.travas, { tipo: 'decisao', titulo: 'Uma decisão de outro achado', achados: ['F-009'] }).pendencia;
  assert.equal(runConsertoBrief(ctx, [], { causa: true, catalogo: CATALOGO, cli: CLI }, () => {}), 0);
  const t = readFileSync(join(dirs.evidencias, '..', 'briefs', 'causa-itens.md'), 'utf8');
  assert.match(t, /^## A decisão que é da pessoa/m);
  assert.ok(t.includes(`### ${aberta.id}: A lista pública de itens pode sumir?`));
  assert.match(t, /1\. Fecha para o anon\n2\. Mantém só os públicos/);
  assert.match(t, /Ainda sem resposta\.\*\* .*não escolha uma opção por ele/);
  assert.match(t, /\*\*A pessoa respondeu\*\* \(\d{4}-\d{2}-\d{2}\): não, só a própria loja\. Siga a resposta\./);
  assert.ok(!t.includes(outra.titulo));
});

test('o achado provado numa pista: o brief diz a pista e que o reteste refaz na pista 1', () => {
  const { ctx, dirs } = projeto();
  inspecaoDeAntes(dirs);
  const arq = join(dirs.inspecoes, '2026-12-02-12-00-00-vendas.json');
  writeFileSync(arq, JSON.stringify({ ...JSON.parse(readFileSync(arq, 'utf8')), pista: 2 }));
  assert.equal(runConsertoBrief(ctx, ['F-001'], { catalogo: CATALOGO, cli: CLI }, () => {}), 0);
  const t = readFileSync(join(dirs.evidencias, '..', 'briefs', 'F-001.md'), 'utf8');
  assert.match(t, /### F-001 \(2026-12-02, área `vendas`, pista 2, prova de leitura\)/);
  assert.match(t, /Provado na pista 2: .*o `reteste` refaz a prova na pista 1/);
  // Sem pista (a 1), nada muda.
  writeFileSync(arq, JSON.stringify({ ...JSON.parse(readFileSync(arq, 'utf8')), pista: undefined }));
  assert.equal(runConsertoBrief(ctx, ['F-001'], { catalogo: CATALOGO, cli: CLI }, () => {}), 0);
  assert.doesNotMatch(readFileSync(join(dirs.evidencias, '..', 'briefs', 'F-001.md'), 'utf8'), /pista/);
});
