import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { applyRoundRetest, loadFindingStates } from '../src/achados.ts';
import { agrupar, textoDoBrief } from '../src/brief.ts';
import { runAchadoSuspeita } from '../src/comandos/achado.ts';
import { aplicarRodada, linhasDaAutorizacao, runRapidoAprovar, runRapidoLer, runRapidoPlano, runRapidoProvar, runRapidoPublico, objetosDoReteste } from '../src/comandos/rapido.ts';
import { assertLocalUrl, assertPedidoDeFora, checarChavePublica, NotLocalError, projetoDeFora, RefusedError } from '../src/guard.ts';
import { lerSituacao } from '../src/painel/dados.ts';
import { paginaDaSituacao, resposta } from '../src/painel/pagina.ts';
import { detectarAmbiente } from '../src/rapido/ambiente.ts';
import { conferirAprovacao, julgar, mascarar, montarPlano, pastasDoRapido, rodarPlano, type Aprovacao, type Rede } from '../src/rapido/de-fora.ts';
import { acharFonte } from '../src/rapido/fonte.ts';
import { funcoesComGuarda, funcoesDoMetadado, lerProjeto, suspeitasDoSchema } from '../src/rapido/leitura.ts';
import { dividirSql, lerSchema } from '../src/rapido/sql.ts';

const jwt = (payload: object) =>
  `${Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.${'a'.repeat(43)}`;
const ANON = jwt({ iss: 'supabase', ref: 'abcdefghijklmnop', role: 'anon' });
const SERVICO = jwt({ iss: 'supabase', ref: 'abcdefghijklmnop', role: 'service_role' });
const PROJETO = projetoDeFora('https://abcdefghijklmnop.supabase.co');
const PERMITIDAS = { rpcs: new Set(['resumo']), buckets: new Set(['fotos']) };

// ---------------------------------------------------------------------------------------------------------
// A trava de fora

test('o projeto de fora: https, só a origem, sem usuário; http só desta máquina', () => {
  assert.equal(PROJETO.host, 'abcdefghijklmnop.supabase.co');
  assert.equal(projetoDeFora('http://127.0.0.1:56921').host, '127.0.0.1:56921');
  for (const ruim of ['http://abcdefghijklmnop.supabase.co', 'https://u:s@x.supabase.co', 'https://x.supabase.co/rest/v1', 'https://x.supabase.co?a=1', 'ftp://x.supabase.co', 'nada']) {
    assert.throws(() => projetoDeFora(ruim), NotLocalError, ruim);
  }
});

test('a chave: só a pública (anon ou publishable); a service_role e a secreta são recusadas sem repetir o valor', () => {
  assert.equal(checarChavePublica(ANON), 'anon');
  assert.equal(checarChavePublica('sb_publishable_abc123DEF'), 'publishable');
  for (const ruim of [SERVICO, 'sb_secret_abc123DEF456', jwt({ role: 'authenticated' }), jwt({ role: 'supabase_admin' }), 'qualquer', '']) {
    try {
      checarChavePublica(ruim);
      assert.fail(`devia recusar ${ruim.slice(0, 12)}`);
    } catch (err) {
      assert.ok(err instanceof RefusedError);
      if (ruim) assert.ok(!(err as Error).message.includes(ruim));
    }
  }
});

test('a trava de fora aceita só leitura no host declarado', () => {
  const o = PROJETO.origem;
  for (const [url, metodo] of [
    [`${o}/rest/v1/`, 'GET'],
    [`${o}/rest/v1/tarefas?select=*&limit=1`, 'GET'],
    [`${o}/rest/v1/rpc/resumo`, 'GET'],
    [`${o}/storage/v1/object/list/fotos`, 'POST'],
    [`${o}/storage/v1/bucket`, 'GET'],
  ] as const) {
    assert.doesNotThrow(() => assertPedidoDeFora(url, metodo, PROJETO, PERMITIDAS), `${metodo} ${url}`);
  }
  const recusados: Array<[string, string, string]> = [
    ['https://outro.supabase.co/rest/v1/tarefas', 'GET', 'outro projeto'],
    ['https://abcdefghijklmnop.supabase.co.fora.exemplo/rest/v1/x', 'GET', 'sufixo de outro domínio'],
    ['http://abcdefghijklmnop.supabase.co/rest/v1/x', 'GET', 'http no lugar de https'],
    [`${o}/rest/v1/tarefas`, 'PATCH', 'escrita'],
    [`${o}/rest/v1/tarefas`, 'POST', 'inserção'],
    [`${o}/rest/v1/tarefas`, 'DELETE', 'apagar'],
    [`${o}/rest/v1/rpc/resumo`, 'POST', 'RPC por POST roda função volátil'],
    [`${o}/rest/v1/rpc/apaga_tudo`, 'GET', 'função que o repositório não mostra como de leitura'],
    [`${o}/auth/v1/signup`, 'POST', 'cadastro'],
    [`${o}/auth/v1/token?grant_type=password`, 'POST', 'login'],
    [`${o}/functions/v1/envia`, 'GET', 'Edge'],
    [`${o}/storage/v1/object/list/outro`, 'POST', 'bucket fora do repositório'],
    [`${o}/storage/v1/object/fotos/a.png`, 'DELETE', 'apagar arquivo'],
    [`${o}/rest/v1/tarefas?id=eq.1`, 'GET', 'filtro que não é leitura simples'],
    [`${o}/graphql/v1`, 'POST', 'graphql'],
  ];
  for (const [url, metodo, porque] of recusados) assert.throws(() => assertPedidoDeFora(url, metodo, PROJETO, PERMITIDAS), NotLocalError, porque);
});

test('fora do modo rápido, a trava de só-local continua recusando o host do projeto', () => {
  assert.throws(() => assertLocalUrl(`${PROJETO.origem}/rest/v1/x`, 'TESTE'), NotLocalError);
});

// ---------------------------------------------------------------------------------------------------------
// A leitura do SQL

const MIGRATION = `
-- comentário; com ponto e vírgula
create table public.empresas (id uuid primary key, nome text not null);
create table public.notas (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid references public.empresas(id),
  texto text,
  constraint texto_nao_vazio check (texto <> '')
);
create table public.catalogo (id int primary key, titulo text);
create table public.segredos (id int primary key, valor text);
create table public."Pedidos" (id int);
alter table public.empresas enable row level security;
alter table public.catalogo enable row level security;
alter table public.segredos enable row level security;
alter table public."Pedidos" enable row level security;
revoke select on public.segredos from anon;
create policy "le o catalogo" on public.catalogo for select using (true);
create policy empresas_logado on public.empresas for select to authenticated using (auth.uid() is not null);
create policy pedidos_meus on public."Pedidos" for select to authenticated using (dono = (select auth.uid()));
create view public.resumo_notas as select empresa_id, count(*) from public.notas group by 1;
create view public.notas_seguras with (security_invoker = true) as select * from public.notas;
create or replace function public.resumo() returns setof public.notas
language sql stable security definer set search_path = '' as $$
  select * from public.notas; -- ponto e vírgula dentro do corpo
$$;
create function public.minhas(p_id uuid) returns setof public.notas language plpgsql stable security definer as $fn$
begin
  return query select * from public.notas where empresa_id = p_id and auth.uid() is not null;
end $fn$;
create function public.apaga(p_id uuid) returns void language sql security definer as $$ delete from public.notas where id = p_id $$;
revoke execute on function public.apaga(uuid) from public, anon;
insert into storage.buckets (id, name, public) values ('fotos', 'fotos', true), ('contratos', 'contratos', false) on conflict do nothing;
create policy "contratos de todos" on storage.objects for select to authenticated using (bucket_id = 'contratos');
`;

test('o SQL se divide pelo ponto e vírgula de fora das aspas, dos comentários e dos blocos $$', () => {
  const cmds = dividirSql(MIGRATION);
  assert.ok(cmds.some((c) => c.texto.includes('ponto e vírgula dentro do corpo')));
  assert.ok(!cmds.some((c) => c.texto.startsWith('-- comentário')));
  assert.equal(cmds.find((c) => c.texto.startsWith('create table public.notas'))?.linha, 4);
});

test('o schema das migrations: tabelas, RLS, grants, policies, views, funções e buckets', () => {
  const s = lerSchema([['supabase/migrations/1_base.sql', MIGRATION], ['supabase/migrations/2_mais.sql', 'drop policy "le o catalogo" on public.catalogo; alter table public.notas add column autor uuid;']]);
  const t = (n: string) => s.tabelas.find((x) => x.nome === n)!;
  assert.equal(t('notas').rls, false);
  assert.deepEqual(t('notas').colunas, ['id', 'empresa_id', 'texto', 'autor']);
  assert.equal(t('empresas').rls, true);
  assert.equal(t('segredos').anon_le, false);
  assert.equal(t('Pedidos').rls, true);
  assert.equal(t('catalogo').policies.length, 0, 'o drop policy da 2ª migration tira a policy');
  assert.deepEqual(t('empresas').policies[0]!.papeis, ['authenticated']);
  assert.equal(t('resumo_notas').tipo, 'view');
  assert.equal(t('resumo_notas').security_invoker, false);
  assert.equal(t('notas_seguras').security_invoker, true);
  const f = (n: string) => s.funcoes.find((x) => x.nome === n)!;
  assert.equal(f('resumo').volatilidade, 'stable');
  assert.equal(f('resumo').security_definer, true);
  assert.equal(f('resumo').obrigatorios, 0);
  assert.equal(f('minhas').obrigatorios, 1);
  assert.equal(f('apaga').volatilidade, 'volatile');
  assert.equal(f('apaga').anon_executa, false);
  assert.deepEqual(s.buckets.map((b) => [b.id, b.publico]), [['fotos', true], ['contratos', false]]);
  assert.equal(s.policies_do_storage.length, 1);
});

// ---------------------------------------------------------------------------------------------------------
// O projeto de exemplo, numa pasta temporária

function projetoTemporario(env = `VITE_SUPABASE_URL=https://abcdefghijklmnop.supabase.co\nVITE_SUPABASE_ANON_KEY=${ANON}\n`): string {
  const raiz = mkdtempSync(join(tmpdir(), 'ronda-rapido-'));
  mkdirSync(join(raiz, 'supabase', 'migrations'), { recursive: true });
  mkdirSync(join(raiz, 'supabase', 'functions', 'avisa'), { recursive: true });
  mkdirSync(join(raiz, 'app'), { recursive: true });
  writeFileSync(join(raiz, 'supabase', 'migrations', '20260101000000_base.sql'), MIGRATION);
  writeFileSync(join(raiz, 'supabase', 'config.toml'), 'project_id = "x"\n[functions.avisa]\nverify_jwt = false\n');
  writeFileSync(join(raiz, 'supabase', 'functions', 'avisa', 'index.ts'), 'Deno.serve(async (req) => new Response("ok"));\n');
  writeFileSync(join(raiz, 'app', '.env'), env);
  writeFileSync(join(raiz, 'app', 'tela.ts'), "supabase.from('notas').select('*'); supabase.from('fora_do_repo').select('*');\n");
  return raiz;
}

test('a fonte: a URL e a chave pública do .env do front; a service_role no front vira segredo, sem o valor', () => {
  const raiz = projetoTemporario(`VITE_SUPABASE_URL=http://127.0.0.1:54321\nVITE_SUPABASE_ANON_KEY=${ANON}\nVITE_SUPABASE_SERVICE_KEY=${SERVICO}\nSUPABASE_SERVICE_ROLE_KEY=${SERVICO}\n`);
  writeFileSync(join(raiz, '.env.production'), `NEXT_PUBLIC_SUPABASE_URL=https://abcdefghijklmnop.supabase.co\nNEXT_PUBLIC_SUPABASE_ANON_KEY=${ANON}\n`);
  const f = acharFonte(raiz);
  assert.equal(f.candidatos[0]!.url, 'https://abcdefghijklmnop.supabase.co', 'o de fora vem antes do desta máquina');
  assert.equal(f.candidatos[0]!.chave_de, '.env.production: NEXT_PUBLIC_SUPABASE_ANON_KEY');
  assert.deepEqual(f.segredos.map((s) => s.nome), ['VITE_SUPABASE_SERVICE_KEY'], 'a service_role sem prefixo do navegador não é problema do front');
  assert.ok(!JSON.stringify(f).includes(SERVICO) && !JSON.stringify(f).includes(ANON));
});

test('as suspeitas: cada uma com a classe, o motivo, como provar e se a leitura de fora prova', () => {
  const raiz = projetoTemporario();
  const l = lerProjeto(raiz, { ronda: 'ronda teste' });
  assert.ok(!('erro' in l.projeto));
  const por = (id: string) => l.suspeitas.find((s) => s.id === id);
  assert.equal(por('rls-ausente-ou-frouxo:notas')?.de_fora, true);
  assert.equal(por('rls-ausente-ou-frouxo:notas')?.perigo, 'critico');
  assert.equal(por('rls-ausente-ou-frouxo:resumo_notas')?.de_fora, true, 'view sem security_invoker');
  assert.equal(por('rls-ausente-ou-frouxo:notas_seguras'), undefined);
  assert.equal(por('rls-ausente-ou-frouxo:empresas:empresas_logado')?.de_fora, false, 'só logado: o completo prova');
  assert.equal(por('definer-sem-guarda:resumo')?.de_fora, true);
  assert.equal(por('definer-sem-guarda:minhas'), undefined, 'confere auth.uid()');
  assert.equal(por('definer-sem-guarda:apaga')?.de_fora, false, 'volátil e sem anon');
  assert.equal(por('storage-sem-separacao:bucket:fotos')?.de_fora, true);
  assert.equal(por('storage-sem-separacao:bucket:contratos:contratos de todos')?.de_fora, false);
  assert.equal(por('sem-autenticacao:edge:avisa')?.de_fora, false);
  for (const s of l.suspeitas) assert.ok(s.motivo && s.como_provar && s.classe && s.onde, s.id);
  assert.deepEqual(l.alvos.so_no_app, ['fora_do_repo']);
  assert.deepEqual(l.alvos.rpcs, ['resumo'], 'só STABLE/IMMUTABLE, sem argumento obrigatório, que o anon executa');
  assert.ok(!l.alvos.tabelas.includes('segredos'), 'o anon perdeu o select');
  assert.ok(!JSON.stringify(l).includes(ANON), 'a chave não é gravada');
});

// ---------------------------------------------------------------------------------------------------------
// O plano, a aprovação e a evidência

test('o plano: as suspeitas primeiro, o teto corta, o público de propósito fica de fora', () => {
  const l = lerProjeto(projetoTemporario(), { ronda: 'x' });
  const p = montarPlano(l, ['catalogo'], 4);
  assert.equal(p.leituras.length, 4);
  assert.equal(p.leituras[0]!.objeto, 'api');
  assert.ok(p.leituras.slice(1).every((x) => x.porque === 'suspeita'));
  assert.ok(p.fora_do_teto.length > 0);
  assert.deepEqual(p.publicos, ['catalogo']);
  assert.ok(p.leituras.every((x) => x.metodo === 'GET' || x.caminho.startsWith('/storage/v1/object/list/')));
  assert.ok(montarPlano(l, [], 999).teto <= 60);
});

test('sem a aprovação, ou com a de outro host, nada sai', () => {
  const plano = { host: PROJETO.host, leituras: [{}, {}] as never[] };
  assert.throws(() => conferirAprovacao(undefined, plano), /falta a aprovação/);
  assert.throws(() => conferirAprovacao({ host: 'outro.supabase.co', data: '', por: 'x', teto: 30, leituras: 2 }, plano), /host mudou/);
  assert.throws(() => conferirAprovacao({ host: PROJETO.host, data: '', por: 'x', teto: 1, leituras: 1 }, plano), /teto/);
});

test('a máscara nunca devolve o valor', () => {
  for (const v of ['maria@empresa.com.br', 'CANARIO-SECRETO-123', '11 98765-4321', '2026-12-03T10:00:00Z', 'aaaa0000-0000-4000-a000-000000000001', 42, true, { a: 'segredo' }]) {
    const m = mascarar(v);
    assert.ok(!m.includes(String(v)) || typeof v === 'boolean', `${String(v)} → ${m}`);
    assert.ok(!m.includes('segredo') && !m.includes('maria') && !m.includes('CANARIO'));
  }
});

test('o veredito: linhas sem login vazou; vazio é nada lido; 401 recusado; 404 não existe', () => {
  assert.equal(julgar('tabela', 200, '[{"id":1,"texto":"CANARIO"}]', '0-0/7').veredito, 'vazou');
  assert.equal(julgar('tabela', 200, '[{"id":1,"texto":"CANARIO"}]', '0-0/7').contagem, 7);
  assert.equal(julgar('tabela', 200, '[]', '*/0').veredito, 'nada-lido');
  assert.equal(julgar('tabela', 401, '{"code":"42501","message":"permission denied"}', null).veredito, 'recusado');
  assert.equal(julgar('tabela', 404, '{"code":"PGRST205"}', null).veredito, 'nao-existe');
  assert.equal(julgar('função', 200, 'true', null).veredito, 'nada-lido', 'um valor solto não é linha de dado');
  assert.equal(julgar('bucket', 200, '[{"name":"a.pdf","id":"1"}]', null).veredito, 'vazou');
  assert.ok(!JSON.stringify(julgar('tabela', 200, '[{"id":1,"texto":"CANARIO"}]', null)).includes('CANARIO'));
});

/** Uma rede falsa: responde como um projeto com a tabela notas aberta e conta os pedidos. */
function redeFalsa(aberta = true): Rede & { pedidos: Array<{ url: string; metodo: string; auth?: string }> } {
  const pedidos: Array<{ url: string; metodo: string; auth?: string }> = [];
  return {
    pedidos,
    pausa: async () => {},
    fetch: async (url, init) => {
      const h = init.headers as Record<string, string>;
      pedidos.push({ url: url.href, metodo: String(init.method), ...(h.authorization ? { auth: h.authorization } : {}) });
      const json = (corpo: unknown, status = 200, range?: string) =>
        new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json', ...(range ? { 'content-range': range } : {}) } });
      if (url.pathname === '/rest/v1/') return json({ paths: { '/': {}, '/notas': {}, '/so_no_projeto': {} } });
      if (url.pathname === '/rest/v1/notas') return aberta ? json([{ id: 'aaaa0000-0000-4000-a000-000000000001', texto: 'CANARIO-RONDA-A-notas', email: 'maria@empresa.com.br' }], 200, '0-0/3') : json([], 200, '*/0');
      if (url.pathname.startsWith('/rest/v1/rpc/')) return json({ code: '42501' }, 401);
      if (url.pathname.startsWith('/storage/')) return json([]);
      return json([], 200, '*/0');
    },
  };
}

test('a rodada: um pedido de cada vez, até o teto, só leitura, sem gravar valor nenhum', async () => {
  const l = lerProjeto(projetoTemporario(), { ronda: 'x' });
  const plano = montarPlano(l, [], 5);
  const aprovacao: Aprovacao = { host: plano.host, data: '2026-12-03T10:00:00Z', por: 'a pessoa', teto: 5, leituras: 5 };
  const rede = redeFalsa();
  const r = await rodarPlano(plano, ANON, { rpcs: new Set(l.rpcs_de_leitura), buckets: new Set(l.alvos.buckets) }, aprovacao, { rede, tabelasDoRepositorio: new Set(l.alvos.tabelas) });
  assert.equal(rede.pedidos.length, 5);
  assert.ok(rede.pedidos.every((p) => p.metodo === 'GET' || p.url.includes('/storage/v1/object/list/')));
  assert.ok(rede.pedidos.every((p) => p.url.startsWith(PROJETO.origem)));
  const notas = r.evidencias.find((e) => e.objeto === 'notas')!;
  assert.equal(notas.veredito, 'vazou');
  assert.deepEqual(notas.colunas, ['id', 'texto', 'email']);
  assert.deepEqual(notas.amostra, { id: 'uuid', texto: 'texto(21)', email: 'e-mail' });
  const tudo = JSON.stringify(r);
  for (const real of ['CANARIO-RONDA-A-notas', 'maria@empresa.com.br', 'aaaa0000-0000-4000-a000-000000000001', ANON]) assert.ok(!tudo.includes(real), real);
  assert.deepEqual(r.so_no_projeto, ['so_no_projeto']);
  await assert.rejects(rodarPlano(plano, SERVICO, { rpcs: new Set(), buckets: new Set() }, aprovacao, { rede }), RefusedError);
});

// ---------------------------------------------------------------------------------------------------------
// Os comandos, de ponta a ponta (com a rede falsa)

test('do ler ao provar: o vazou vira achado provado de fora; o reteste fecha; o público vira aceito; o painel é honesto', async () => {
  const raiz = projetoTemporario();
  const out: string[] = [];
  const escrever = (t: string) => out.push(t);
  const env = { RONDA_SEM_DOCKER: '1' };
  runRapidoLer(raiz, { ronda: 'x' }, escrever);
  assert.ok(out.some((l) => /SUSPEITAS \(\d+\)/.test(l)));
  assert.ok(!out.join('\n').includes(ANON));
  runRapidoPlano(raiz, { ronda: 'x' }, escrever);
  assert.ok(out.some((l) => /^Vou fazer \d+ leituras sem login em abcdefghijklmnop\.supabase\.co/.test(l)));
  await assert.rejects(runRapidoProvar(raiz, { ronda: 'x', rede: redeFalsa(), env }, escrever), /falta a aprovação/);
  runRapidoAprovar(raiz, { por: 'a pessoa, na conversa', agora: new Date('2026-12-03T10:00:00Z') }, escrever);
  const aprovacao = JSON.parse(readFileSync(pastasDoRapido(join(raiz, '.ronda')).aprovacao, 'utf8')) as Aprovacao;
  assert.equal(aprovacao.host, 'abcdefghijklmnop.supabase.co');
  assert.equal(aprovacao.data, '2026-12-03T10:00:00.000Z');

  const rede = redeFalsa();
  await runRapidoProvar(raiz, { ronda: 'x', rede, env, agora: new Date('2026-12-03T10:05:00Z') }, escrever);
  assert.ok(rede.pedidos.length <= 30);
  const arquivo = join(raiz, '.ronda', 'dados', 'achados.json');
  const [f] = loadFindingStates(arquivo);
  assert.equal(f!.target, 'notas');
  assert.equal(f!.nivel, 'provado de fora');
  assert.equal(f!.attacker, 'sem-login');
  assert.match(f!.history[0]!.note, /Conserto: ligar o RLS/);
  const evidencias = readdirSync(join(raiz, '.ronda', 'dados', 'rapido', 'evidencias', '2026-12-03'));
  const todas = evidencias.map((n) => readFileSync(join(raiz, '.ronda', 'dados', 'rapido', 'evidencias', '2026-12-03', n), 'utf8')).join('\n');
  for (const real of ['CANARIO-RONDA-A-notas', 'maria@empresa.com.br', ANON]) assert.ok(!todas.includes(real), real);

  const s = lerSituacao({ raiz, rondaDir: join(raiz, '.ronda'), dadosDir: join(raiz, '.ronda', 'dados') }, new Map());
  const r = resposta(s);
  assert.match(r.titulo, /^Não\. Há 1 vulnerabilidade aberta/);
  assert.match(r.detalhe, /pontos? suspeitos? no código, ainda não verificados?/);
  assert.doesNotMatch(`${r.titulo} ${r.detalhe}`, /tudo certo\.|^Sim/);
  const html = paginaDaSituacao(s);
  assert.match(html, /<b>Comprovação:<\/b> Em 03\/12\/2026, sem login e apenas com a chave pública que está no site, a leitura de notas/);
  assert.match(html, /<pre>curl [^<]*\$SUPABASE_URL\/rest\/v1\/notas[^<]*apikey: \$ANON_KEY/);
  assert.match(html, /Ainda não há o mapa das áreas/);
  assert.match(html, /\d+ pontos? para analisar/, 'as pistas sem prova só aparecem como contagem');
  // A autorização da leitura sem login gravada: nível 2.
  assert.match(html, /Nível 2 de 2<\/span><span class="selo-nome">Comprovação<\/span>/);
  assert.match(html, /Nível ativo desde \d\d\/\d\d\/\d{4}\. Você está no nível máximo\./);
  assert.doesNotMatch(html, /abcdefghijklmnop/, 'o endereço do projeto vira $SUPABASE_URL');
  assert.ok(!html.includes('CANARIO-RONDA-A-notas'));

  // O conserto entra no código (o anon perde a tabela): o plano de hoje já não lê "notas", mas o reteste refaz a
  // mesma leitura que provou o achado, e é o projeto hospedado que responde.
  writeFileSync(join(raiz, 'supabase', 'migrations', '20260102000000_conserto.sql'), 'alter table public.notas enable row level security;\nrevoke all on public.notas from anon;\n');
  assert.ok(!montarPlano(lerProjeto(raiz, { ronda: 'x' }), []).leituras.some((x) => x.objeto === 'notas'));
  const so = objetosDoReteste(arquivo, []);
  assert.deepEqual([...so], ['notas']);
  const reteste = redeFalsa(false);
  await runRapidoProvar(raiz, { ronda: 'x', rede: reteste, env, so, agora: new Date('2026-12-03T11:00:00Z') }, escrever);
  assert.deepEqual(reteste.pedidos.map((x) => new URL(x.url).pathname), ['/rest/v1/notas'], 'só a leitura do achado');
  assert.equal(loadFindingStates(arquivo)[0]!.status, 'fechado');

  // Voltou a vazar, e a pessoa diz que é público de propósito.
  await runRapidoProvar(raiz, { ronda: 'x', rede: redeFalsa(), env, so, agora: new Date('2026-12-03T12:00:00Z') }, escrever);
  assert.equal(loadFindingStates(arquivo)[0]!.status, 'aberto');
  runRapidoPublico(raiz, { objeto: 'notas', motivo: 'é a vitrine do site', por: 'a pessoa' }, escrever);
  assert.equal(loadFindingStates(arquivo)[0]!.status, 'aceito');
  assert.ok(!montarPlano(lerProjeto(raiz, { ronda: 'x' }), ['notas']).leituras.some((x) => x.objeto === 'notas'));
});

test('a rodada de fora não mexe no achado do completo (o reteste dele é o fechar)', () => {
  const raiz = projetoTemporario();
  const arquivo = join(raiz, '.ronda', 'dados', 'achados.json');
  mkdirSync(join(raiz, '.ronda', 'dados'), { recursive: true });
  writeFileSync(arquivo, JSON.stringify({ findings: [{ id: 'F-001', target: 'notas', area: 'notas', attacker: 'sem-login', status: 'aberto', danger: 'alto', history: [{ date: '2026-12-01', status: 'aberto', note: 'x' }] }] }));
  const ev = { id: '001', tipo: 'tabela', objeto: 'notas', veredito: 'nada-lido' } as never;
  const res = aplicarRodada(arquivo, join(raiz, '.ronda', 'dados', 'travas'), { data: '2026-12-03T10:00:00Z', evidencias: [ev] } as never, new Map(), [], new Set());
  assert.deepEqual(res.fechados, []);
  assert.equal(loadFindingStates(arquivo)[0]!.status, 'aberto');
});

test('o ambiente: RONDA_SEM_DOCKER força o rápido sem rodar o docker; com Docker e o Supabase de pé, o completo', () => {
  const chamados: string[] = [];
  const rodar = (cmd: string, args: string[]) => {
    chamados.push(cmd);
    if (cmd === 'docker') return '27.0.1';
    if (cmd === 'supabase' && args[0] === '--version') return '2.84.2';
    if (cmd === 'supabase') return 'API_URL="http://127.0.0.1:54321"';
    return '';
  };
  const raiz = projetoTemporario();
  const forcado = detectarAmbiente(raiz, { env: { RONDA_SEM_DOCKER: '1' }, rodar, nodeVersao: '24.1.0' });
  assert.equal(forcado.modo, 'rapido');
  assert.equal(forcado.docker.forcado, true);
  assert.deepEqual(chamados, []);
  const tem = detectarAmbiente(raiz, { env: {}, rodar, nodeVersao: '24.1.0' });
  assert.equal(tem.modo, 'completo');
  assert.equal(detectarAmbiente(raiz, { env: {}, rodar: () => { throw new Error('não tem'); }, nodeVersao: '22.0.0' }).node.ok, false);
});

test('a guarda que mora num helper: a função que chama quem olha a sessão não é definer sem guarda', () => {
  const sql = `
create function public.eh_membro(p_org uuid) returns boolean language sql stable security definer as $$
  select exists (select 1 from public.membros m where m.org_id = p_org and m.usuario = auth.uid());
$$;
create function public.resumo() returns setof public.notas language sql stable security definer as $$
  select * from public.notas n where public.eh_membro(n.org_id);
$$;
create function public.indireta() returns setof public.notas language sql stable security definer as $$
  select * from public.resumo();
$$;
create function public.aberta() returns setof public.notas language sql stable security definer as $$
  select * from public.notas;
$$;`;
  const s = lerSchema([['m.sql', sql]]);
  const com = funcoesComGuarda(s.funcoes);
  assert.deepEqual(s.funcoes.filter((f) => com.has(f)).map((f) => f.nome).sort(), ['eh_membro', 'indireta', 'resumo']);
  const ids = suspeitasDoSchema(s, [], [], ['public']).map((x) => x.id);
  assert.ok(ids.includes('definer-sem-guarda:aberta'));
  assert.ok(!ids.some((i) => /definer-sem-guarda:(resumo|indireta|eh_membro)$/.test(i)));
});

test('o user_metadata por uma função de apoio: a policy que decide por ela é suspeita', () => {
  const sql = `
create table public.itens (id uuid primary key, org_id uuid);
alter table public.itens enable row level security;
create function public.org_do_token() returns uuid language sql stable as $$
  select (auth.jwt() -> 'user_metadata' ->> 'org_id')::uuid;
$$;
create function public.minha_org() returns uuid language sql stable as $$ select public.org_do_token(); $$;
create policy itens_da_org on public.itens for all to authenticated using (org_id = public.minha_org());
create table public.outros (id uuid primary key, dono uuid);
alter table public.outros enable row level security;
create policy outros_do_dono on public.outros for all to authenticated using (dono = auth.uid());`;
  const s = lerSchema([['m.sql', sql]]);
  assert.deepEqual(funcoesDoMetadado(s.funcoes).map((f) => f.nome).sort(), ['minha_org', 'org_do_token']);
  const sus = suspeitasDoSchema(s, [], [], ['public']).filter((x) => x.classe === 'metadados-do-usuario');
  assert.deepEqual(sus.map((x) => x.objeto), ['itens']);
  assert.match(sus[0]!.motivo, /pela função minha_org\(\)/);
});

test('a Edge que conta e depois insere vira suspeita de corrida; a que só insere, não', () => {
  const raiz = projetoTemporario();
  mkdirSync(join(raiz, 'supabase', 'functions', 'cota'), { recursive: true });
  writeFileSync(
    join(raiz, 'supabase', 'functions', 'cota', 'index.ts'),
    "const { count } = await banco.from('pedidos').select('id', { count: 'exact', head: true });\nif ((count ?? 0) >= 5) throw new Error('cheio');\nawait banco.from('pedidos').insert({ x: 1 });\n",
  );
  const ids = lerProjeto(raiz, { ronda: 'x' }).suspeitas.map((s) => s.id);
  assert.ok(ids.includes('corrida:edge:cota'));
  assert.ok(!ids.includes('corrida:edge:avisa'));
});

test('o brief de um achado provado de fora diz isso: sem cenário, a pessoa publica, o reteste é a mesma leitura', () => {
  const f = {
    id: 'F-001',
    target: 'notas',
    area: 'de-fora',
    attacker: 'sem-login',
    status: 'aberto' as const,
    danger: 'critico' as const,
    nivel: 'provado de fora' as const,
    history: [{ date: '2026-12-03', status: 'aberto' as const, note: 'Provado de fora (leitura sem login do projeto hospedado). Qualquer pessoa na internet, leu 3 linhas. Evidência 2026-12-03/100500-002. Conserto: ligar o RLS.' }],
  };
  const [g] = agrupar([f], false);
  const texto = textoDoBrief(g!, { raiz: '/p', cli: '/r/src/cli.ts', achados: [f], inspecoes: [], pendencias: [], paginas: new Map(), evidencia: () => undefined });
  assert.match(texto, /Provado de fora: a leitura SEM LOGIN/);
  assert.match(texto, /rapido\/evidencias\/2026-12-03\/100500-002\.json/);
  assert.match(texto, /rapido reteste F-001/);
  assert.match(texto, /Quem publica é a pessoa/);
  assert.match(texto, /\$CHAVE_PUBLICA/);
  assert.doesNotMatch(texto, /fechar --reteste|\$TOKEN_/);
});

// ---------------------------------------------------------------------------------------------------------
// A autorização uma vez só, e a suspeita forte quando a comprovação não pode ser feita

test('a autorização: pedida junto com o projeto achado, gravada uma vez, e as rodadas seguintes não perguntam de novo', async () => {
  const raiz = projetoTemporario();
  const out: string[] = [];
  const escrever = (t: string) => out.push(t);
  const env = { RONDA_SEM_DOCKER: '1' };
  runRapidoLer(raiz, { ronda: 'x' }, escrever);
  const pedido = out.join('\n');
  assert.match(pedido, /AUTORIZAÇÃO \(pergunte uma vez, agora, junto com a confirmação de que abcdefghijklmnop\.supabase\.co é o projeto/);
  assert.match(pedido, /até 60 por rodada/);
  assert.match(pedido, /Nenhum dado real/);
  assert.match(pedido, /não escreve, não cadastra, não faz login/);

  // O sim vem antes do plano: não precisa dele.
  out.length = 0;
  runRapidoAprovar(raiz, { por: 'a pessoa, na conversa', agora: new Date('2026-12-04T10:00:00Z') }, escrever);
  const a = JSON.parse(readFileSync(pastasDoRapido(join(raiz, '.ronda')).aprovacao, 'utf8')) as Aprovacao;
  assert.equal(a.host, 'abcdefghijklmnop.supabase.co');
  assert.equal(a.teto, 60);
  assert.match(out.join('\n'), /não pergunte de novo/);

  // A rodada seguinte: o ler e o plano dizem que já está autorizado; o provar anda sem novo sim, duas vezes.
  out.length = 0;
  runRapidoLer(raiz, { ronda: 'x' }, escrever);
  runRapidoPlano(raiz, { ronda: 'x' }, escrever);
  assert.doesNotMatch(out.join('\n'), /AUTORIZAÇÃO/);
  assert.ok(out.some((l) => /^Comprovação autorizada por a pessoa, na conversa em 2026-12-04/.test(l)));
  assert.ok(out.some((l) => /^Comprovação já autorizada .* sem perguntar de novo/.test(l)));
  for (const hora of ['11', '12']) {
    const rede = redeFalsa();
    await runRapidoProvar(raiz, { ronda: 'x', rede, env, agora: new Date(`2026-12-04T${hora}:00:00Z`) }, escrever);
    assert.ok(rede.pedidos.length > 0 && rede.pedidos.length <= 30, 'poucas leituras: o teto do plano, não o da autorização');
  }

  // Outro endereço: a autorização não vale, e o pedido volta.
  assert.match(linhasDaAutorizacao('outroprojeto.supabase.co', a).join('\n'), /^AUTORIZAÇÃO/);
});

test('a autorização sem o projeto achado é recusada: primeiro o ler', () => {
  const raiz = projetoTemporario('');
  runRapidoLer(raiz, { ronda: 'x' }, () => {});
  assert.throws(() => runRapidoAprovar(raiz, { por: 'a pessoa' }, () => {}), /rode rapido ler/);
});

test('a suspeita forte: o Claude bloqueou a comprovação; vira achado com o motivo, a leitura de fora a comprova, e nada lido não a derruba', () => {
  const raiz = projetoTemporario();
  const dados = join(raiz, '.ronda', 'dados');
  mkdirSync(dados, { recursive: true });
  const files = { findings: join(dados, 'achados.json'), inspections: join(dados, 'inspecoes'), locks: join(dados, 'travas') };
  const out: string[] = [];
  runAchadoSuspeita({ area: 'de-fora', target: 'notas', attacker: 'sem-login', danger: 'critico', note: 'a tabela não tem RLS e o anon tem select' }, files, undefined, (t) => out.push(t));
  let [f] = loadFindingStates(files.findings);
  assert.equal(f!.nivel, 'suspeita forte');
  assert.equal(f!.status, 'aberto');
  assert.match(f!.history[0]!.note, /não foi possível comprovar \(o Claude bloqueou a comprovação\)/);
  assert.match(out.join('\n'), /Não tente comprovar de outro jeito/);
  assert.match(out.join('\n'), /Cyber Verification Program/);

  // Outro motivo, dito pela sessão.
  runAchadoSuspeita({ area: 'de-fora', target: 'resumo', attacker: 'sem-login', danger: 'alto', note: 'x', motivo: 'o modelo trocou no meio' }, files, undefined, () => {});
  assert.match(loadFindingStates(files.findings)[1]!.history[0]!.note, /\(o modelo trocou no meio\)/);

  const ev = (veredito: string) => ({ id: '001', tipo: 'tabela', objeto: 'notas', veredito, explicacao: 'leu 3 linhas.' }) as never;
  const rodada = (veredito: string) => ({ data: '2026-12-04T10:00:00Z', evidencias: [ev(veredito)] }) as never;
  const travas = join(dados, 'travas');
  let res = aplicarRodada(files.findings, travas, rodada('nada-lido'), new Map([['notas', '2026-12-04/100000-001']]), [], new Set());
  [f] = loadFindingStates(files.findings);
  assert.equal(f!.nivel, 'suspeita forte', 'nada lido não derruba a suspeita (sem controle não se sabe)');
  assert.deepEqual(res.fechados, []);
  res = aplicarRodada(files.findings, travas, rodada('vazou'), new Map([['notas', '2026-12-04/100000-001']]), [], new Set());
  [f] = loadFindingStates(files.findings);
  assert.deepEqual(res.comprovados, ['F-001']);
  assert.deepEqual(res.novos, [], 'o mesmo achado, não um novo');
  assert.equal(f!.nivel, 'provado de fora');
  assert.match(f!.history.at(-1)!.note, /^Provado de fora .* Evidência 2026-12-04\/100000-001\. Conserto: ligar o RLS/);
});

test('a suspeita forte no completo sobe para provado completo quando a rodada a comprova', () => {
  const f = { id: 'F-001', target: 'notas', area: 'notas', attacker: 'empresa-b', status: 'aberto' as const, danger: 'alto' as const, nivel: 'suspeita forte' as const, history: [{ date: '2026-12-04', status: 'aberto' as const, note: 'Suspeita forte, sem comprovação: x' }] };
  const r = applyRoundRetest([f], [{ target: 'notas', attacker: 'empresa-b', outcome: 'vazou', evidence: ['2026-12-04/002'] }] as never, '2026-12-04', 'inspeção da área notas');
  assert.equal(r.findings[0]!.nivel, 'provado completo');
});

test('o brief e o painel da suspeita forte: sem prova, com o motivo, e o painel não chama de comprovado', () => {
  const f = {
    id: 'F-001',
    target: 'notas',
    area: 'de-fora',
    attacker: 'sem-login',
    status: 'aberto' as const,
    danger: 'critico' as const,
    nivel: 'suspeita forte' as const,
    history: [{ date: '2026-12-04', status: 'aberto' as const, note: 'Suspeita forte, sem comprovação: não foi possível comprovar (o Claude bloqueou a comprovação). A tabela não tem RLS. Conserto: ligar o RLS.' }],
  };
  const [g] = agrupar([f], false);
  const texto = textoDoBrief(g!, { raiz: '/p', cli: '/r/src/cli.ts', achados: [f], inspecoes: [], pendencias: [], paginas: new Map(), evidencia: () => undefined });
  assert.match(texto, /F-001 \(suspeita forte, sem comprovação\)/);
  assert.match(texto, /o Claude bloqueou a comprovação/);

  const raiz = projetoTemporario();
  mkdirSync(join(raiz, '.ronda', 'dados'), { recursive: true });
  writeFileSync(join(raiz, '.ronda', 'dados', 'achados.json'), JSON.stringify({ findings: [f] }));
  const s = lerSituacao({ raiz, rondaDir: join(raiz, '.ronda'), dadosDir: join(raiz, '.ronda', 'dados') }, new Map());
  assert.equal(resposta(s).titulo, 'Ainda não dá para dizer que está tudo certo.');
  assert.match(resposta(s).detalhe, /Nenhuma vulnerabilidade confirmada\. Há 1 suspeita que o código indica e que espera a comprovação/);
  const html = paginaDaSituacao(s);
  assert.match(html, /<details class="susp">/);
  assert.match(html, /<span class="req">requer nível 2<\/span>/, 'no nível 1, a suspeita pede o nível 2');
  assert.match(html, /<b>O que o código mostra:<\/b> A tabela não tem RLS\./);
  assert.match(html, /A comprovação foi tentada e não pôde ser feita \(o Claude bloqueou a comprovação\)\./);
  assert.match(html, /<b>0<\/b><span>vulnerabilidades abertas<\/span>/, 'a suspeita não entra na contagem');

  // No nível 2 (a autorização gravada), a suspeita pede o teste, não o nível que a pessoa já tem.
  mkdirSync(join(raiz, '.ronda', 'dados', 'rapido'), { recursive: true });
  writeFileSync(join(raiz, '.ronda', 'dados', 'rapido', 'aprovacao.json'), JSON.stringify({ host: 'exemplo.supabase.co', por: 'a pessoa', data: '2026-12-04T10:00:00.000Z', teto: 60 }));
  const html2 = paginaDaSituacao(lerSituacao({ raiz, rondaDir: join(raiz, '.ronda'), dadosDir: join(raiz, '.ronda', 'dados') }, new Map()));
  assert.match(html2, /<span class="req">requer teste sem login<\/span>/);
  assert.match(html2, /“Ronda, comprove a suspeita F-001 da área /);
  assert.doesNotMatch(html2, /requer nível 2/);
});
