// O req com o que sai da máquina (a trava do lote), os valores novos a cada envio ({{n}}, {{email_novo}}), o
// formulário multipart (--campo), o Authorization próprio do cenário e o limite do Auth. Contra um Supabase de
// mentira em 127.0.0.1, sem Docker.
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, before, beforeEach, test } from 'node:test';
import { aprovacaoDoDia, gravarAprovacao, lerAprovacoes, tituloDaPendenciaDoLote } from '../src/aprovacoes.ts';
import { rodar } from '../src/cli.ts';
import { runAprovarLote } from '../src/comandos/aprovar.ts';
import { curlOf, formaDaResposta, parseCampo, parseHeaders, planReq, runReq, sendReq } from '../src/comandos/req.ts';
import { UsageError } from '../src/comandos/uso.ts';
import { lerContasNovas } from '../src/contas-novas.ts';
import type { Contexto } from '../src/contexto.ts';
import { checarAutorizacaoPropria, RefusedError } from '../src/guard.ts';
import { chaveDoLimite, limiteDoAuth } from '../src/limites-do-auth.ts';
import { lerPendencias } from '../src/pendencias.ts';
import { lerCenario } from '../src/perfil.ts';
import { lerPerfil } from '../src/perfil-projeto.ts';
import { caminhos, type Projeto } from '../src/projeto.ts';
import { alvoDoCaminho, HOST_MONTADO, hostsDaEdge, hostsDoSql, hostsNoCodigo, juntarComOPerfil } from '../src/servicos-de-fora.ts';

const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c3VhcmlvIn0.assinatura-de-teste';
const jwt = (payload: object) => `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.assinatura`;
const TOKEN_PARCEIRO = 'Bearer tok-parceiro-de-teste-123456';

const CENARIO = {
  senha: 'senha-de-teste',
  vitima: 'dono-a',
  contas: { 'dono-a': { email: 'dono-a@exemplo.test', lado: 'A' }, 'dono-b': { email: 'dono-b@exemplo.test', lado: 'B' } },
  marcas: { empresa_a: 'aaaa0000-0000-4000-a000-000000000010' },
  canarios: [{ tabela: 'tarefas', filtro: 'id=eq.1', texto: 'CANARIO-A', dono: 'dono-a' }],
  sql: { criar: 'cenario/criar.sql', apagar: 'cenario/apagar.sql' },
  autorizacoes: { parceiro: { valor: TOKEN_PARCEIRO, descricao: 'token do parceiro, só do local' }, 'da-variavel': { variavel: 'RONDA_TESTE_AUTORIZACAO' } },
};
const cenario = lerCenario(JSON.stringify(CENARIO), '/tmp/.ronda');

/** O que o falso recebeu. */
const recebido: Array<{ metodo: string; caminho: string; authorization?: string; tipo?: string; corpo: Buffer }> = [];
/** Os convites gravados pelo falso, com o teto checado ANTES de esperar (a corrida do mundo real). */
const convites: string[] = [];
const TETO = 2;

async function corpo(req: IncomingMessage): Promise<Buffer> {
  const partes: Buffer[] = [];
  for await (const p of req) partes.push(p as Buffer);
  return Buffer.concat(partes);
}

let server: Server;
let base: URL;
let raiz: string;
let ctx: Contexto;

before(async () => {
  server = createServer(async (req, res) => {
    const url = new URL(req.url!, 'http://127.0.0.1');
    const dados = await corpo(req);
    recebido.push({ metodo: req.method!, caminho: url.pathname + url.search, authorization: req.headers.authorization, tipo: req.headers['content-type'], corpo: dados });
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.method === 'POST' && url.pathname === '/auth/v1/token') return json(200, { access_token: JWT, expires_at: Math.floor(Date.now() / 1000) + 3600 });
    if (url.pathname === '/functions/v1/convidar') {
      const { email } = JSON.parse(dados.toString()) as { email: string };
      if (convites.length >= TETO) return json(403, { erro: 'limite de convites do plano' });
      await new Promise((r) => setTimeout(r, 30)); // o e-mail "saindo" entre a conferência e a gravação
      convites.push(email);
      return json(201, { convidado: email });
    }
    if (url.pathname === '/functions/v1/eco') return json(200, { recebi: req.headers.authorization, numero: JSON.parse(dados.toString() || '{}').n });
    if (url.pathname === '/functions/v1/so-local') return json(200, { ok: true });
    if (url.pathname.startsWith('/storage/v1/object/')) {
      const form = await new Response(new Uint8Array(dados), { headers: { 'content-type': String(req.headers['content-type']) } }).formData();
      const campos: Record<string, string> = {};
      for (const [k, v] of form) campos[k] = typeof v === 'string' ? v : `arquivo ${v.name} ${v.type} ${(await v.arrayBuffer()).byteLength}`;
      return json(200, { Key: url.pathname, campos });
    }
    if (url.pathname === '/auth/v1/signup') return json(200, { id: 'u1', confirmation_sent_at: 'agora' });
    return json(404, { erro: 'não existe no falso' });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
});

after(() => server.close());

afterEach(() => rmSync(raiz, { recursive: true, force: true }));

const PERFIL = (servicos: unknown[] = []) => ({
  versao: 1,
  empresa: { nome: 'organização', tabela: 'organizacoes', chave: 'id', coluna: 'org_id', vinculo: { tabela: 'membros', usuario: 'user_id', empresa: 'org_id', papel: 'papel' } },
  papeis: [{ nome: 'dono', tipo: 'equipe' }],
  areas: [{ nome: 'convites', tabelas: ['convites'], edges: ['convidar'] }],
  no_ar: { fonte: 'branch', ref: 'main' },
  automacao: 2,
  conserto: { base: 'main', prefixo: 'ronda/', migrations: 'supabase/migrations' },
  dados: { schemas: ['public'], buckets: [] },
  servicos_de_fora: servicos,
  origem: {},
});

function escrever(rel: string, texto: string) {
  const f = join(raiz, rel);
  mkdirSync(join(f, '..'), { recursive: true });
  writeFileSync(f, texto);
}

beforeEach(() => {
  recebido.length = 0;
  convites.length = 0;
  raiz = mkdtempSync(join(tmpdir(), 'ronda-req-lote-'));
  // Uma Edge que fala com fora (pelo código compartilhado), uma que só fala com a máquina.
  escrever('supabase/functions/convidar/index.ts', "import { enviar } from '../_shared/correio.ts';\nDeno.serve(async (req) => { await enviar(); return new Response('ok'); });\n");
  escrever('supabase/functions/_shared/correio.ts', "const API = Deno.env.get('CORREIO_URL') ?? 'https://api.correio.example/v1/envios';\nexport async function enviar() { await fetch(API); }\n");
  escrever('supabase/functions/eco/index.ts', "import { x } from 'https://esm.sh/pacote@1';\nDeno.serve(() => fetch('https://api.parceiro.example/eco'));\n");
  escrever('supabase/functions/so-local/index.ts', "Deno.serve(() => fetch('http://host.docker.internal:9999/x'));\n");
  escrever('supabase/config.toml', '[auth.rate_limit]\nsign_in_sign_ups = 7\n');
  const rondaDir = join(raiz, '.ronda');
  const projeto: Projeto = {
    raiz,
    rondaDir,
    dadosDir: join(rondaDir, 'dados'),
    portas: { api: Number(base.port), db: 1, email: Number(base.port) },
    apiUrl: base,
    dbUrl: new URL('postgresql://postgres:postgres@127.0.0.1:1/postgres'),
    emailUrl: base,
  };
  mkdirSync(projeto.dadosDir, { recursive: true });
  ctx = { projeto, pista: 1, dirs: caminhos(projeto), cenario: () => cenario, anon: () => 'anon-de-teste' };
});

/** Todo o texto das evidências gravadas. */
function evidencias(): string {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const f of readdirSync(dir, { withFileTypes: true })) {
      if (f.isDirectory()) walk(join(dir, f.name));
      else out.push(readFileSync(join(dir, f.name), 'utf8'));
    }
  };
  walk(ctx.dirs.evidencias);
  return out.join('\n');
}

// ---------------------------------------------------------------------------------------------------------
// O que sai da máquina

test('os hosts de fora: o código da Edge, o que ela importa por caminho relativo e as Edges que ela chama; nunca import nem host local', () => {
  assert.deepEqual(hostsDaEdge(raiz, 'convidar'), ['api.correio.example']);
  assert.deepEqual(hostsDaEdge(raiz, 'eco'), ['api.parceiro.example']);
  assert.deepEqual(hostsDaEdge(raiz, 'so-local'), []);
  assert.deepEqual(hostsDaEdge(raiz, '..'), []);
  escrever('supabase/functions/encadeada/index.ts', "await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/convidar`);\n");
  assert.deepEqual(hostsDaEdge(raiz, 'encadeada'), ['api.correio.example']);
  assert.deepEqual(hostsNoCodigo("import x from 'https://deno.land/x/y.ts';\nfetch('http://127.0.0.2:1/a'); fetch('https://kong/x'); fetch('https://API.Fora.example/b')"), ['api.fora.example']);
});

test('o banco que chama HTTP: pg_net, o webhook do Supabase e a Edge chamada pela API local; sem URL, o endereço montado', () => {
  assert.deepEqual(hostsDoSql(["perform net.http_post(url := 'https://hooks.fora.example/x', body := '{}')"], raiz), ['hooks.fora.example']);
  assert.deepEqual(hostsDoSql(["perform net.http_post(url := 'http://kong:8000/functions/v1/convidar')"], raiz), ['api.correio.example']);
  assert.deepEqual(hostsDoSql(['perform net.http_post(url := (select url from config))'], raiz), [HOST_MONTADO]);
  assert.deepEqual(hostsDoSql(["select 'https://so.um.texto.example' as nada"], raiz), []);
  assert.deepEqual(hostsDoSql(["begin perform supabase_functions.http_request('https://webhook.fora.example/a', 'POST'); end"], raiz), ['webhook.fora.example']);
  assert.deepEqual(alvoDoCaminho('POST', '/rest/v1/rpc/avisar?x=1'), { tipo: 'rpc', nome: 'avisar' });
  assert.deepEqual(alvoDoCaminho('POST', '/rest/v1/pedidos'), { tipo: 'tabela', nome: 'pedidos' });
  assert.equal(alvoDoCaminho('GET', '/rest/v1/pedidos'), undefined);
  assert.deepEqual(alvoDoCaminho('POST', '/functions/v1/convidar/sub'), { tipo: 'edge', nome: 'convidar' });
});

test('o perfil: o serviço que cita a Edge conta mesmo sem host no código; o marcado como teste sai da trava', () => {
  const alvo = { tipo: 'edge' as const, nome: 'convidar' };
  const serv = (extra: object) => ({ nome: 'e-mail', edges: ['convidar'], hosts: [], variaveis: [], no_local: 'chama de verdade', ...extra });
  assert.deepEqual(juntarComOPerfil(alvo, [], [serv({})]).deVerdade, ['(e-mail, pelo perfil)']);
  assert.deepEqual(juntarComOPerfil(alvo, ['api.correio.example'], [serv({ teste: 'host local falso' })]).deVerdade, []);
  const parcial = juntarComOPerfil(alvo, ['api.correio.example', 'api.sms.example'], [serv({ hosts: ['api.sms.example'], teste: 'chave de teste' })]);
  assert.deepEqual(parcial.deTeste, ['api.sms.example']);
  assert.deepEqual(parcial.deVerdade, ['api.correio.example']);
  assert.throws(() => lerPerfil(JSON.stringify(PERFIL([serv({ teste: '' })]))), /"teste" diz por que/);
  assert.equal(lerPerfil(JSON.stringify(PERFIL([serv({ teste: 'chave de teste do provedor' })]))).servicos_de_fora[0]!.teste, 'chave de teste do provedor');
});

test('a trava do lote: um envio passa com aviso; o lote sem aprovação é recusado e vira pendência; com a aprovação do dia, roda', async () => {
  // um envio: passa, e a evidência diz o que o alvo alcança
  const um = await sendReq(ctx, { area: 'convites', como: 'dono-a', method: 'POST', path: '/functions/v1/convidar', body: { email: 'a@exemplo.test' } });
  assert.deepEqual(um.ev.servicosDeFora?.hosts, ['api.correio.example']);
  assert.equal(um.ev.aprovacao, undefined);
  const linhas: string[] = [];
  await runReq(ctx, { area: 'convites', como: 'dono-a', method: 'POST', path: '/functions/v1/convidar', body: { email: 'b@exemplo.test' } }, (t) => linhas.push(t));
  assert.match(linhas.join('\n'), /AVISO: convidar fala com serviço de fora \(api\.correio\.example\)/);

  // o lote sem aprovação: recusado antes de mandar qualquer coisa, e a pendência fica na caixa (uma só)
  recebido.length = 0;
  const lote = { area: 'convites', como: 'dono-a', method: 'POST', path: '/functions/v1/convidar', body: { email: '{{email_novo}}' }, repetir: 5, paralelo: true };
  await assert.rejects(sendReq(ctx, lote), (e: Error) => e instanceof RefusedError && /aprovar lote convidar --vezes 5/.test(e.message) && /P-001/.test(e.message));
  await assert.rejects(sendReq(ctx, lote), /já estava P-001/);
  assert.equal(recebido.filter((r) => r.caminho.startsWith('/functions')).length, 0);
  const caixa = lerPendencias(ctx.projeto.dadosDir);
  assert.equal(caixa.length, 1);
  assert.equal(caixa[0]!.titulo, tituloDaPendenciaDoLote('convidar'));
  assert.equal(caixa[0]!.tipo, 'decisao');

  // aprovação para menos envios, ou de outro dia, não vale
  gravarAprovacao({ file: ctx.dirs.aprovacoes, locksDir: ctx.dirs.travas }, { alvo: 'convidar', vezes: 3, por: 'a pessoa' });
  await assert.rejects(sendReq(ctx, lote), RefusedError);
  const ontem = new Date(Date.now() - 36 * 3600_000);
  assert.equal(aprovacaoDoDia([{ alvo: 'convidar', vezes: 9, por: 'x', dia: '2000-01-01', quando: ontem.toISOString() }], 'convidar', 5), undefined);

  // o aprovar lote grava e resolve a pendência daquele alvo
  const saida: string[] = [];
  runAprovarLote(ctx, 'convidar', { vezes: 5, por: 'a pessoa, na conversa' }, (t) => saida.push(t));
  assert.match(saida.join('\n'), /P-001 resolvida/);
  assert.match(saida.join('\n'), /chama: api\.correio\.example/);
  assert.equal(lerPendencias(ctx.projeto.dadosDir)[0]!.estado, 'resolvida');
  assert.equal(lerAprovacoes(ctx.dirs.aprovacoes).length, 2);

  const ok = await sendReq(ctx, lote);
  assert.deepEqual(ok.ev.aprovacao && { por: ok.ev.aprovacao.por, vezes: ok.ev.aprovacao.vezes }, { por: 'a pessoa, na conversa', vezes: 5 });
  assert.equal(ok.ev.repeat?.times, 5);
});

test('a trava não pega o que não sai da máquina, nem o serviço que o perfil marca como de teste', async () => {
  const soLocal = await sendReq(ctx, { area: 'convites', como: 'dono-a', method: 'POST', path: '/functions/v1/so-local', body: {}, repetir: 3 });
  assert.equal(soLocal.ev.servicosDeFora, undefined);
  assert.equal(soLocal.ev.repeat?.times, 3);

  mkdirSync(ctx.projeto.rondaDir, { recursive: true });
  writeFileSync(join(ctx.projeto.rondaDir, 'perfil.json'), JSON.stringify(PERFIL([{ nome: 'e-mail', edges: ['convidar'], hosts: ['api.correio.example'], variaveis: ['CORREIO_URL'], no_local: 'host local falso', teste: 'o local aponta para um host falso desta máquina' }])));
  const deTeste = await sendReq(ctx, { area: 'convites', como: 'dono-a', method: 'POST', path: '/functions/v1/convidar', body: { email: '{{email_novo}}' }, repetir: 3 });
  assert.deepEqual(deTeste.ev.servicosDeFora?.deTeste, ['api.correio.example']);
  assert.equal(deTeste.ev.aprovacao, undefined);
  assert.equal(lerPendencias(ctx.projeto.dadosDir).length, 0);

  // a RPC com o banco fora do ar: não trava, e a evidência diz que não leu
  const rpc = await sendReq(ctx, { area: 'convites', como: 'dono-a', method: 'POST', path: '/rest/v1/rpc/avisar', body: {}, repetir: 2 }).catch((e: Error) => e);
  assert.ok(!(rpc instanceof RefusedError), String(rpc));
});

test('o aprovar lote confere o alvo, as vezes e quem aprovou', async () => {
  assert.equal(await rodar(['aprovar', 'lote', 'convidar', '--vezes', '1', '--por', 'x', '--projeto', raiz], () => undefined), 2);
  assert.equal(await rodar(['aprovar', 'lote', '../fora', '--vezes', '5', '--por', 'x', '--projeto', raiz], () => undefined), 2);
  assert.equal(await rodar(['aprovar', 'lote', 'convidar', '--vezes', '5', '--projeto', raiz], () => undefined), 2);
});

// ---------------------------------------------------------------------------------------------------------
// Valores novos a cada envio

test('--repetir com {{n}} e {{email_novo}}: cada envio com os valores dele, e a evidência guarda o que foi em cada um', async () => {
  let k = 0;
  const plan = planReq(
    { area: 'convites', como: 'dono-a', method: 'POST', path: '/functions/v1/eco?envio={{n}}', body: { n: '{{n}}', email: '{{email_novo}}', senha: '{{senha_nova}}' }, headers: ['X-Forwarded-For: 10.0.0.{{n}}'], repetir: 3 },
    cenario,
    { gerar: () => ({ email: `nova-x-${String(++k).padStart(6, '0')}@nova.ronda.test`, senha: `Rn-senha-${k}-9a!` }) },
  );
  assert.deepEqual(plan.envios?.map((e) => [e.n, e.pathSent, e.headers['x-forwarded-for'], (e.bodySent as { email: string }).email]), [
    [1, '/functions/v1/eco?envio=1', '10.0.0.1', 'nova-x-000001@nova.ronda.test'],
    [2, '/functions/v1/eco?envio=2', '10.0.0.2', 'nova-x-000002@nova.ronda.test'],
    [3, '/functions/v1/eco?envio=3', '10.0.0.3', 'nova-x-000003@nova.ronda.test'],
  ]);
  assert.deepEqual(plan.segredos.map(([s]) => s).sort(), ['Rn-senha-1-9a!', 'Rn-senha-2-9a!', 'Rn-senha-3-9a!']);
  // sem as marcas que mudam, os envios são iguais; e {{n}} sem --repetir é 1
  assert.equal(planReq({ area: 'convites', como: 'dono-a', method: 'POST', path: '/functions/v1/eco', body: {}, repetir: 3 }, cenario).envios, undefined);
  assert.equal(planReq({ area: 'convites', como: 'dono-a', method: 'GET', path: '/rest/v1/x?id=eq.{{n}}' }, cenario).pathSent, '/rest/v1/x?id=eq.1');
  assert.throws(() => lerCenario(JSON.stringify({ ...CENARIO, marcas: { n: 'x' } }), '/tmp/.ronda'), /é do req \(o número do envio/);
});

test('a corrida: N cadastros simultâneos, cada um com um e-mail novo, passam do teto que o alvo confere antes de gravar', async () => {
  gravarAprovacao({ file: ctx.dirs.aprovacoes, locksDir: ctx.dirs.travas }, { alvo: 'convidar', vezes: 6, por: 'a pessoa' });
  const sent = await sendReq(ctx, { area: 'convites', como: 'dono-a', method: 'POST', path: '/functions/v1/convidar', body: { email: '{{email_novo}}', ordem: '{{n}}' }, repetir: 6, paralelo: true, rotulo: 'corrida no teto de convites' });
  assert.ok(convites.length > TETO, `o teto é ${TETO} e entraram ${convites.length}`);
  assert.equal(new Set(convites).size, convites.length, 'cada envio levou um e-mail diferente');
  const envios = sent.ev.repeat!.envios!;
  assert.equal(envios.length, 6);
  assert.deepEqual(envios.map((e) => e.n), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(envios.map((e) => (e.bodySent as { ordem: string }).ordem), ['1', '2', '3', '4', '5', '6']);
  assert.deepEqual(new Set(envios.map((e) => e.contaNova)).size, 6);
  assert.equal(envios.filter((e) => e.status === 201).length, convites.length);
  // as contas novas de cada envio ficam guardadas com o status de cada uma; nenhuma senha na evidência
  const novas = lerContasNovas(ctx.dirs.contasNovas);
  assert.equal(novas.length, 6);
  for (const n of novas) assert.ok(!evidencias().includes(n.senha));
  // as respostas se agrupam pela forma: o convite gravado (cada um com o seu e-mail) e a recusa do teto
  const variantes = sent.ev.repeat!.variantes!;
  assert.deepEqual(variantes.map((v) => [v.status, v.vezes]).sort(), [[201, convites.length], [403, 6 - convites.length]].filter(([, n]) => n).sort());
  assert.equal(formaDaResposta('{"id":"aaaa0000-0000-4000-a000-000000000010","em":"2026-12-03T18:20:41.04+00:00","email":"nova-mx7v-d2fa88@nova.ronda.test"}'), '{"id":"<id>","em":"<data>","email":"<e-mail novo>"}');
});

// ---------------------------------------------------------------------------------------------------------
// Multipart

test('--campo: o formulário multipart vai com os campos e o arquivo, e a evidência guarda o sha256', async () => {
  const pasta = join(raiz, 'arquivos');
  mkdirSync(pasta);
  const arquivo = join(pasta, 'canario-a.pdf');
  writeFileSync(arquivo, Buffer.from('%PDF-1.4 CANARIO-A'));
  const ler = (c: string) => readFileSync(c);
  const campos = [parseCampo('descricao=exame da {{empresa_a}}', ler), parseCampo(`file=@${arquivo}`, ler), parseCampo('literal=\\@nao-e-arquivo', ler)];
  const sent = await sendReq(ctx, { area: 'convites', como: 'dono-a', method: 'POST', path: '/storage/v1/object/exames/{{empresa_a}}/a.pdf', campos });
  const r = recebido.find((x) => x.caminho.startsWith('/storage'))!;
  assert.match(r.tipo!, /^multipart\/form-data; boundary=/);
  const resposta = JSON.parse(sent.first.text) as { campos: Record<string, string> };
  assert.deepEqual(resposta.campos, { descricao: 'exame da aaaa0000-0000-4000-a000-000000000010', file: 'arquivo canario-a.pdf application/pdf 18', literal: '@nao-e-arquivo' });
  const ev = sent.ev.request.campos!;
  assert.deepEqual(ev[0], { nome: 'descricao', valor: 'exame da aaaa0000-0000-4000-a000-000000000010' });
  const f = ev[1] as { nome: string; arquivo: { sha256: string; bytes: number; tipo: string } };
  assert.match(f.arquivo.sha256, /^[a-f0-9]{64}$/);
  assert.equal(f.arquivo.bytes, 18);
  assert.match(sent.ev.curl, /-F 'file=@.*canario-a\.pdf;type=application\/pdf'/);
  assert.match(sent.ev.curl, /-F 'descricao=exame da aaaa/);

  assert.throws(() => parseCampo('semigual', ler), /nome=valor/);
  assert.throws(() => parseCampo('f=@/nao/existe.pdf', ler), /não deu para ler/);
  assert.equal((parseCampo(`f=@${arquivo};type=image/png`, ler) as { arquivo: { tipo?: string } }).arquivo.tipo, 'image/png');
  const base = { area: 'convites', como: 'dono-a', path: '/storage/v1/object/b/a' };
  assert.throws(() => planReq({ ...base, method: 'GET', campos }, cenario), /POST, PUT ou PATCH/);
  assert.throws(() => planReq({ ...base, method: 'POST', campos, body: {} }, cenario), /no lugar do --body/);
  assert.throws(() => planReq({ ...base, method: 'POST', campos, headers: ['Content-Type: text/plain'] }, cenario), /montado pelo req/);
});

// ---------------------------------------------------------------------------------------------------------
// Authorization próprio

test('--autorizacao: o token do parceiro que o cenário declara vai no lugar do login, e nunca fica na evidência', async () => {
  const sent = await sendReq(ctx, { area: 'convites', como: 'sem-login', method: 'POST', path: '/functions/v1/eco', body: { n: 1 }, autorizacao: 'parceiro' });
  assert.equal(recebido.find((r) => r.caminho === '/functions/v1/eco')!.authorization, TOKEN_PARCEIRO);
  // o falso devolve o token no corpo: nem assim ele fica no arquivo
  assert.ok(!evidencias().includes('tok-parceiro-de-teste-123456'));
  assert.equal(sent.ev.request.autorizacao, 'parceiro');
  assert.match(sent.ev.curl, /"Authorization: \$AUTORIZACAO_PARCEIRO"/);
  assert.match(sent.ev.response.body, /<autorização parceiro apagada>/);
  const linhas: string[] = [];
  await runReq(ctx, { area: 'convites', como: 'sem-login', method: 'POST', path: '/functions/v1/eco', body: {}, autorizacao: 'parceiro' }, (t) => linhas.push(t));
  assert.ok(!linhas.join('\n').includes('tok-parceiro-de-teste-123456'));

  // da variável de ambiente
  const plan = planReq({ area: 'convites', como: 'sem-login', method: 'GET', path: '/functions/v1/eco', autorizacao: 'da-variavel' }, cenario, { env: { RONDA_TESTE_AUTORIZACAO: 'Token chave-de-api-local-987' } });
  assert.equal(plan.autorizacao?.valor, 'Token chave-de-api-local-987');
  assert.match(curlOf('http://127.0.0.1:1', plan), /\$AUTORIZACAO_DA_VARIAVEL/);
  assert.throws(() => planReq({ area: 'convites', como: 'sem-login', method: 'GET', path: '/x', autorizacao: 'da-variavel' }, cenario, { env: {} }), /não está no ambiente/);
});

test('--autorizacao só declarada, só sem login; o --header Authorization continua recusado', () => {
  const base = { area: 'convites', method: 'GET', path: '/functions/v1/eco' };
  assert.throws(() => planReq({ ...base, como: 'sem-login', autorizacao: 'outro' }, cenario), (e: Error) => e instanceof UsageError && /não declara/.test(e.message));
  assert.throws(() => planReq({ ...base, como: 'dono-a', autorizacao: 'parceiro' }, cenario), /--como sem-login/);
  assert.throws(() => parseHeaders(['Authorization: Bearer x']), /é do --como/);
});

test('a trava do Authorization próprio: nunca a service_role, a chave secreta, a chave live nem o JWT de um Supabase de fora', () => {
  const recusa = (v: string, re: RegExp) => assert.throws(() => checarAutorizacaoPropria(v, 'x'), (e: Error) => e instanceof RefusedError && re.test(e.message) && !e.message.includes(v));
  recusa(`Bearer ${jwt({ role: 'service_role', iss: 'supabase-demo' })}`, /service_role/);
  recusa(`Bearer ${jwt({ role: 'anon', ref: 'abcdefghij' })}`, /de fora/);
  recusa(`Bearer ${jwt({ role: 'authenticated', iss: 'https://abcdefghij.supabase.co/auth/v1' })}`, /fora desta máquina/);
  recusa('sb_secret_abcdefghijklmnop', /chave secreta/);
  recusa('Bearer sk_live_abcdefghijklmnop', /live/);
  assert.equal(checarAutorizacaoPropria(`Bearer ${jwt({ role: 'authenticated', iss: 'http://127.0.0.1:54321/auth/v1' })}`, 'x').startsWith('Bearer'), true);
  assert.equal(checarAutorizacaoPropria('Bearer sk_test_abcdefghijklmnop', 'x'), 'Bearer sk_test_abcdefghijklmnop');
  assert.throws(() => lerCenario(JSON.stringify({ ...CENARIO, autorizacoes: { p: { valor: 'a', variavel: 'B' } } }), '/tmp/.ronda'), /um dos dois/);
  assert.throws(() => planReq({ area: 'convites', como: 'sem-login', method: 'GET', path: '/x', autorizacao: 'curta' }, lerCenario(JSON.stringify({ ...CENARIO, autorizacoes: { curta: { valor: 'Bearer abc' } } }), '/tmp/.ronda')), /menos de 8/);
});

// ---------------------------------------------------------------------------------------------------------
// O limite do Auth

test('o limite do Auth: do [auth.rate_limit] do config.toml, ou o padrão do Supabase; a evidência e a tela mostram', async () => {
  assert.equal(chaveDoLimite('/auth/v1/token?grant_type=password'), 'sign_in_sign_ups');
  assert.equal(chaveDoLimite('/auth/v1/token?grant_type=refresh_token'), 'token_refresh');
  assert.equal(chaveDoLimite('/auth/v1/otp', { email: 'a@b.test' }), 'email_sent');
  assert.equal(chaveDoLimite('/auth/v1/otp', { phone: '+5500' }), 'sms_sent');
  assert.equal(chaveDoLimite('/auth/v1/signup', {}), 'anonymous_users');
  assert.equal(chaveDoLimite('/rest/v1/x'), undefined);
  assert.deepEqual(limiteDoAuth('/auth/v1/recover', '[auth.rate_limit]\nemail_sent = 4\n'), { chave: 'email_sent', max: 4, janela: 'por hora', fonte: 'supabase/config.toml, [auth.rate_limit]' });
  assert.match(limiteDoAuth('/auth/v1/recover', '[auth]\nenabled = true\n')!.fonte, /padrão do Supabase \(o supabase\/config\.toml não tem \[auth\.rate_limit\]\)/);

  const sent = await sendReq(ctx, { area: 'convites', como: 'sem-login', method: 'POST', path: '/auth/v1/signup', body: { email: 'x@exemplo.test', password: 'senha-qualquer-1' } });
  assert.equal(sent.ev.limiteDoAuth, 'sign_in_sign_ups = 7 a cada 5 minutos, por IP (supabase/config.toml, [auth.rate_limit])');
  const linhas: string[] = [];
  await runReq(ctx, { area: 'convites', como: 'sem-login', method: 'POST', path: '/auth/v1/signup', body: { email: 'y@exemplo.test', password: 'senha-qualquer-1' } }, (t) => linhas.push(t));
  assert.match(linhas.join('\n'), /limite do Auth no local: sign_in_sign_ups = 7/);
});
