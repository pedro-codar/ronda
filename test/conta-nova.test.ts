// A conta nova e o --arquivo do req, contra um Supabase de mentira em 127.0.0.1 (Auth, API, Storage e a caixa
// de e-mail local), para não precisar do Docker.
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { isAttacker } from '../src/achados.ts';
import { cadastroJaEntrou, ehEmailDeContaNova, gerarContaNova, lerContasNovas, sqlApagarReferencia, ultimaContaNova, type ContaNova } from '../src/contas-novas.ts';
import type { Contexto } from '../src/contexto.ts';
import { linkDeVerificacao } from '../src/correio.ts';
import { lerEnviados, objetoDoStorage } from '../src/enviados.ts';
import { curlOf, planReq, sendReq, tipoDoArquivo } from '../src/comandos/req.ts';
import { UsageError } from '../src/comandos/uso.ts';
import { lerCenario } from '../src/perfil.ts';
import { caminhos, type Projeto } from '../src/projeto.ts';

const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJub3ZhLWNvbnRhIn0.assinatura-de-teste';
const CENARIO = JSON.stringify({
  senha: 'senha-de-teste',
  vitima: 'dono-a',
  contas: { 'dono-a': { email: 'dono-a@exemplo.test', lado: 'A' }, 'dono-b': { email: 'dono-b@exemplo.test', lado: 'B' } },
  marcas: { empresa_a: 'aaaa0000-0000-4000-a000-000000000010' },
  canarios: [{ tabela: 'tarefas', filtro: 'id=eq.1', texto: 'CANARIO-A', dono: 'dono-a' }],
  sql: { criar: 'cenario/criar.sql', apagar: 'cenario/apagar.sql' },
});
const cenario = lerCenario(CENARIO, '/tmp/.ronda');

/** O Supabase de mentira: o que ele recebeu e como ele se comporta. */
const falso = {
  pedeConfirmacao: false,
  mandaEmail: true,
  confirmados: new Set<string>(),
  senhas: new Map<string, string>(),
  emails: [] as Array<{ id: string; para: string; html: string }>,
  uploads: [] as Array<{ path: string; tipo: string; dados: Buffer }>,
  deletes: [] as string[],
};

async function corpo(req: IncomingMessage): Promise<Buffer> {
  const partes: Buffer[] = [];
  for await (const p of req) partes.push(p as Buffer);
  return Buffer.concat(partes);
}

let server: Server;
let base: URL;
let raiz: string;

before(async () => {
  server = createServer(async (req, res) => {
    const url = new URL(req.url!, 'http://127.0.0.1');
    const dados = await corpo(req);
    const json = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers });
      res.end(JSON.stringify(body));
    };
    if (req.method === 'POST' && url.pathname === '/auth/v1/signup') {
      const { email, password } = JSON.parse(dados.toString()) as { email: string; password: string };
      falso.senhas.set(email, password);
      if (!falso.pedeConfirmacao) return json(200, { access_token: JWT, refresh_token: 'r-123', user: { email } });
      if (falso.mandaEmail) {
        falso.emails.push({ id: `m${falso.emails.length}`, para: email, html: `<a href="http://127.0.0.1:9/auth/v1/verify?token=tk-${encodeURIComponent(email)}&amp;type=signup&amp;redirect_to=http://127.0.0.1:3000">Confirme</a>` });
      }
      return json(200, { id: 'u1', email, confirmation_sent_at: 'agora' });
    }
    if (req.method === 'POST' && url.pathname === '/auth/v1/token') {
      const { email, password } = JSON.parse(dados.toString()) as { email: string; password: string };
      const cenarioOk = email.endsWith('@exemplo.test') && password === 'senha-de-teste';
      if (!cenarioOk && falso.senhas.get(email) !== password) return json(400, { error_code: 'invalid_credentials' });
      if (!cenarioOk && falso.pedeConfirmacao && !falso.confirmados.has(email)) return json(400, { error_code: 'email_not_confirmed', msg: 'Email not confirmed' });
      return json(200, { access_token: JWT, expires_at: Math.floor(Date.now() / 1000) + 3600 });
    }
    if (req.method === 'GET' && url.pathname === '/auth/v1/verify') {
      falso.confirmados.add(decodeURIComponent(url.searchParams.get('token')!.slice(3)));
      res.writeHead(303, { location: `http://127.0.0.1:3000#access_token=${JWT}&type=signup` });
      return res.end();
    }
    if (url.pathname === '/api/v1/search') {
      const para = /to:"(.+)"/.exec(url.searchParams.get('query') ?? '')?.[1];
      return json(200, { messages: falso.emails.filter((e) => e.para === para).map((e) => ({ ID: e.id })) });
    }
    if (url.pathname.startsWith('/api/v1/message/')) {
      const e = falso.emails.find((x) => x.id === url.pathname.split('/').pop());
      return json(200, { HTML: e?.html ?? '', Text: '' });
    }
    if (url.pathname.startsWith('/storage/v1/object/')) {
      if (req.method === 'DELETE') {
        falso.deletes.push(url.pathname);
        return json(200, {});
      }
      falso.uploads.push({ path: url.pathname, tipo: String(req.headers['content-type']), dados });
      return json(200, { Key: url.pathname.slice('/storage/v1/object/'.length) });
    }
    if (url.pathname === '/rest/v1/tarefas') return json(200, [{ id: 1, titulo: 'CANARIO-A' }]);
    if (url.pathname === '/rest/v1/convites') return json(201, [JSON.parse(dados.toString())]);
    return json(404, { erro: 'não existe no falso' });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
});

after(() => {
  server.close();
  if (raiz) rmSync(raiz, { recursive: true, force: true });
});

let ctx: Contexto;

beforeEach(() => {
  falso.pedeConfirmacao = false;
  falso.mandaEmail = true;
  falso.confirmados.clear();
  falso.senhas.clear();
  falso.emails.length = 0;
  falso.uploads.length = 0;
  raiz = mkdtempSync(join(tmpdir(), 'ronda-conta-nova-'));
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
  ctx = { projeto, dirs: caminhos(projeto), pista: 1, cenario: () => cenario, anon: () => 'anon-de-teste' };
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

const nova = (extra: Partial<ContaNova> = {}): ContaNova => ({
  email: 'nova-abc-123456@nova.ronda.test',
  senha: 'Rn-senha-gerada-9a!',
  criada: '2026-12-03T10:00:00Z',
  area: 'geral',
  evidencia: '2026-12-03/001',
  status: 200,
  peloCadastro: true,
  confirmacao: 'não exigida',
  ...extra,
});

test('a conta gerada é de teste, nunca repete e tem senha que cumpre as regras comuns do Auth', () => {
  const a = gerarContaNova();
  const b = gerarContaNova();
  assert.notEqual(a.email, b.email);
  assert.ok(ehEmailDeContaNova(a.email), a.email);
  assert.match(a.senha, /[a-z]/);
  assert.match(a.senha, /[A-Z]/);
  assert.match(a.senha, /\d/);
  assert.match(a.senha, /[^A-Za-z0-9]/);
  assert.ok(!ehEmailDeContaNova('dono-a@exemplo.test'));
  assert.ok(!ehEmailDeContaNova('nova-abc-123456@nova.ronda.test.fora.exemplo'));
});

test('{{email_novo}} gera a conta do envio; {{email_nova}} e {{senha_nova}} são da última; sem conta nova, recusa', () => {
  const gerada = { email: 'nova-x-aaaaaa@nova.ronda.test', senha: 'Rn-gerada-9a!' };
  const plan = planReq(
    { area: 'geral', como: 'sem-login', method: 'POST', path: '/auth/v1/signup', body: { email: '{{email_novo}}', password: '{{senha_nova}}' } },
    cenario,
    { gerar: () => gerada },
  );
  assert.deepEqual(plan.bodySent, { email: gerada.email, password: gerada.senha });
  assert.deepEqual(plan.contaNovaGerada, gerada);
  assert.equal(plan.senhaNova, gerada.senha);

  assert.throws(() => planReq({ area: 'geral', como: 'sem-login', method: 'POST', path: '/auth/v1/token', body: { password: '{{senha_nova}}' } }, cenario), UsageError);
  assert.throws(() => planReq({ area: 'geral', como: 'nova', method: 'GET', path: '/rest/v1/tarefas' }, cenario), /ainda não há conta nova/);

  const novas = [nova({ email: 'nova-velha-111111@nova.ronda.test' }), nova(), nova({ email: 'nova-recusada-222222@nova.ronda.test', status: 422 })];
  const login = planReq(
    { area: 'geral', como: 'sem-login', method: 'POST', path: '/auth/v1/token?grant_type=password', body: { email: '{{email_nova}}', password: '{{senha_nova}}' } },
    cenario,
    { novas },
  );
  assert.deepEqual(login.bodySent, { email: 'nova-abc-123456@nova.ronda.test', password: 'Rn-senha-gerada-9a!' });
  const como = planReq({ area: 'geral', como: 'nova', method: 'GET', path: '/rest/v1/tarefas' }, cenario, { novas });
  assert.equal(como.sender.kind, 'nova');
  assert.match(curlOf('http://127.0.0.1:56321', como), /\$TOKEN_NOVA/);
  const porEmail = planReq({ area: 'geral', como: 'nova-velha-111111@nova.ronda.test', method: 'GET', path: '/rest/v1/tarefas' }, cenario, { novas });
  assert.equal(porEmail.sender.kind === 'nova' && porEmail.sender.conta.email, 'nova-velha-111111@nova.ronda.test');
  assert.equal(ultimaContaNova(novas)?.email, 'nova-abc-123456@nova.ronda.test');
});

test('"nova" é atacante da rodada e do achado, e não pode ser apelido nem marca do cenário', () => {
  assert.ok(isAttacker('nova', ['dono-a']));
  const comApelido = JSON.parse(CENARIO) as { contas: Record<string, unknown>; marcas: Record<string, string> };
  comApelido.contas.nova = { email: 'x@exemplo.test', lado: 'B' };
  assert.throws(() => lerCenario(JSON.stringify(comApelido), '/tmp/.ronda'), /nova/);
  const comMarca = JSON.parse(CENARIO) as { marcas: Record<string, string> };
  comMarca.marcas.email_novo = 'x@exemplo.test';
  assert.throws(() => lerCenario(JSON.stringify(comMarca), '/tmp/.ronda'), /é do req/);
});

test('o cadastro com {{email_novo}} guarda a conta, e --como nova manda como ela; nenhuma senha nem token na evidência', async () => {
  const cadastro = await sendReq(ctx, {
    area: 'geral',
    como: 'sem-login',
    method: 'POST',
    path: '/auth/v1/signup',
    body: { email: '{{email_novo}}', password: '{{senha_nova}}' },
  });
  assert.equal(cadastro.first.status, 200);
  const [conta] = lerContasNovas(ctx.dirs.contasNovas);
  assert.ok(conta && ehEmailDeContaNova(conta.email));
  assert.equal(conta.confirmacao, 'não exigida');
  assert.equal(conta.peloCadastro, true);
  assert.equal(conta.evidencia, cadastro.id);
  assert.deepEqual(cadastro.ev.contaNova, { email: conta.email, uso: 'cadastrada neste envio' });

  const leitura = await sendReq(ctx, { area: 'geral', como: 'nova', method: 'GET', path: '/rest/v1/tarefas?select=*' });
  assert.equal(leitura.ev.como, 'nova');
  assert.equal(leitura.ev.contaNova?.email, conta.email);
  assert.equal(leitura.ev.contaNova?.uso, 'mandou');

  const texto = evidencias();
  assert.ok(!texto.includes(conta.senha), 'a senha gerada foi para a evidência');
  assert.ok(!texto.includes(JWT), 'o token foi para a evidência');
  assert.ok(texto.includes(conta.email));
});

test('com a confirmação ligada, --como nova cadastra, confirma pelo e-mail local e grava cada passo', async () => {
  falso.pedeConfirmacao = true;
  const sent = await sendReq(ctx, { area: 'geral', como: 'nova', method: 'GET', path: '/rest/v1/tarefas?select=*' });
  assert.equal(sent.first.status, 200);
  assert.deepEqual(sent.antes?.map((a) => a.ev.rotulo), ['cadastro da conta nova', 'confirmação da conta nova pelo e-mail local']);
  const confirmacao = sent.antes![1]!;
  assert.equal(confirmacao.first.status, 303);
  const gravada = JSON.parse(readFileSync(confirmacao.file, 'utf8')) as { request: { pathSent: string } };
  assert.match(gravada.request.pathSent, /^\/auth\/v1\/verify\?token=<apagado>&type=signup/);
  const [conta] = lerContasNovas(ctx.dirs.contasNovas);
  assert.equal(conta?.confirmacao, `pelo e-mail local (evidência ${confirmacao.id})`);
  assert.equal(sent.ev.contaNova?.confirmacao, conta?.confirmacao);
  assert.ok(!evidencias().includes(`tk-`), 'o token do link de confirmação foi para a evidência');
});

test('sem o e-mail na caixa local, a conta nova fica sem confirmar e o req diz isso', async () => {
  falso.pedeConfirmacao = true;
  falso.mandaEmail = false;
  await assert.rejects(sendReq(ctx, { area: 'geral', como: 'nova', method: 'GET', path: '/rest/v1/tarefas' }), /ficou sem confirmar/);
  assert.equal(lerContasNovas(ctx.dirs.contasNovas)[0]?.confirmacao, 'pendente');
});

test('o convite: o cadastro com o e-mail que a empresa convidou vira conta nova, mas o req nunca o confirma', async () => {
  falso.pedeConfirmacao = true;
  await sendReq(ctx, { area: 'geral', como: 'dono-a', method: 'POST', path: '/rest/v1/convites', body: { email: '{{email_novo}}', org_id: '{{empresa_a}}' } });
  const [convite] = lerContasNovas(ctx.dirs.contasNovas);
  assert.equal(convite?.peloCadastro, false);
  assert.equal(ultimaContaNova(lerContasNovas(ctx.dirs.contasNovas)), undefined);

  const cadastro = await sendReq(ctx, { area: 'geral', como: 'sem-login', method: 'POST', path: '/auth/v1/signup', body: { email: '{{email_nova}}', password: '{{senha_nova}}' } });
  assert.equal(cadastro.ev.contaNova?.email, convite!.email);
  const [conta] = lerContasNovas(ctx.dirs.contasNovas);
  assert.equal(conta?.peloCadastro, true);
  assert.equal(conta?.confirmavel, false);
  assert.equal(conta?.senha, convite!.senha);
  await assert.rejects(sendReq(ctx, { area: 'geral', como: 'nova', method: 'GET', path: '/rest/v1/tarefas' }), /não a confirma/);
  assert.ok(!falso.confirmados.has(convite!.email));
});

test('o link de confirmação vale só como caminho: a base é sempre a API local', () => {
  assert.equal(
    linkDeVerificacao('<a href="http://fora.exemplo/auth/v1/verify?token=abc&amp;type=signup&amp;redirect_to=http://127.0.0.1:3000">x</a>'),
    '/auth/v1/verify?token=abc&type=signup&redirect_to=http://127.0.0.1:3000',
  );
  assert.equal(linkDeVerificacao('sem link nenhum'), undefined);
  assert.ok(cadastroJaEntrou(JSON.stringify({ access_token: 'x' })));
  assert.ok(!cadastroJaEntrou(JSON.stringify({ id: 'u', confirmation_sent_at: 'x' })));
});

test('--arquivo sobe os bytes como estão, com o tipo da extensão, e a evidência guarda o resumo', async () => {
  const pasta = join(raiz, 'arquivos');
  mkdirSync(pasta);
  const texto = join(pasta, 'canario-a.txt');
  writeFileSync(texto, 'CANARIO-A dentro do arquivo');
  const sent = await sendReq(ctx, {
    area: 'geral',
    como: 'dono-a',
    method: 'POST',
    path: '/storage/v1/object/exames/{{empresa_a}}/canario-a.txt',
    arquivo: { caminho: texto, dados: readFileSync(texto) },
  });
  const up = falso.uploads.at(-1)!;
  assert.equal(up.tipo, 'text/plain');
  assert.equal(up.dados.toString(), 'CANARIO-A dentro do arquivo');
  assert.equal(up.path, '/storage/v1/object/exames/aaaa0000-0000-4000-a000-000000000010/canario-a.txt');
  const arq = sent.ev.request.arquivo!;
  assert.equal(arq.nome, 'canario-a.txt');
  assert.equal(arq.bytes, 27);
  assert.match(arq.sha256, /^[a-f0-9]{64}$/);
  assert.equal(arq.conteudo, 'CANARIO-A dentro do arquivo');
  assert.match(sent.ev.curl, /--data-binary '@.*canario-a\.txt'/);
  assert.deepEqual(
    lerEnviados(ctx.dirs.enviados).map((a) => [a.caminho, a.como]),
    [['/storage/v1/object/exames/aaaa0000-0000-4000-a000-000000000010/canario-a.txt', 'dono-a']],
  );

  // grande ou binário: só o resumo, nunca o conteúdo; o Content-Type do --header vale mais que a extensão
  const grande = join(pasta, 'grande.pdf');
  writeFileSync(grande, Buffer.alloc(5_000, 7));
  const big = await sendReq(ctx, {
    area: 'geral',
    como: 'dono-a',
    method: 'PUT',
    path: '/storage/v1/object/exames/x/grande.pdf',
    headers: ['Content-Type: application/x-teste'],
    arquivo: { caminho: grande, dados: readFileSync(grande) },
  });
  assert.equal(big.ev.request.arquivo?.conteudo, undefined);
  assert.equal(big.ev.request.arquivo?.bytes, 5_000);
  assert.equal(falso.uploads.at(-1)!.tipo, 'application/x-teste');
  assert.ok(!evidencias().includes('\\u0007'));
});

test('--arquivo só com POST, PUT ou PATCH, e nunca junto do --body', () => {
  const arquivo = { caminho: 'a.pdf', dados: new Uint8Array([1, 2, 3]) };
  assert.throws(() => planReq({ area: 'geral', como: 'dono-a', method: 'GET', path: '/storage/v1/object/b/a.pdf', arquivo }, cenario), /POST, PUT ou PATCH/);
  assert.throws(() => planReq({ area: 'geral', como: 'dono-a', method: 'POST', path: '/storage/v1/object/b/a.pdf', body: {}, arquivo }, cenario), /não os dois/);
  assert.equal(planReq({ area: 'geral', como: 'dono-a', method: 'POST', path: '/storage/v1/object/b/a.pdf', arquivo }, cenario).headers['content-type'], 'application/pdf');
  assert.equal(tipoDoArquivo('x.sem-tipo'), 'application/octet-stream');
});

test('o que o cenario apagar tira: só objeto do Storage, só e-mail gerado, e o SQL com o nome entre aspas', () => {
  assert.equal(objetoDoStorage('/storage/v1/object/exames/a/b.pdf?x=1'), '/storage/v1/object/exames/a/b.pdf');
  assert.equal(objetoDoStorage('/storage/v1/object/list/exames'), undefined);
  assert.equal(objetoDoStorage('/storage/v1/object/sign/exames/a.pdf'), undefined);
  assert.equal(objetoDoStorage('/rest/v1/tarefas'), undefined);
  assert.equal(sqlApagarReferencia({ schema: 'public', tabela: 'comentarios', coluna: 'autor' }), 'delete from "public"."comentarios" where "autor" = any($1::uuid[])');
  assert.equal(sqlApagarReferencia({ schema: 'public', tabela: 'a"b', coluna: 'c' }), 'delete from "public"."a""b" where "c" = any($1::uuid[])');
});
