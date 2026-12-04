// O ruído do `rapido ler`: o que não é pista some, o que é pista continua. Casos sintéticos, um por regra.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { vaiParaONavegador } from '../src/rapido/fonte.ts';
import { funcoesComGuarda, lerProjeto } from '../src/rapido/leitura.ts';
import { comparaComSegredo } from '../src/rapido/quem-chama.ts';
import { lerSchema } from '../src/rapido/sql.ts';

const jwt = (payload: object) =>
  `${Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.${'a'.repeat(43)}`;
const ANON = jwt({ iss: 'supabase', ref: 'abcdefghijklmnop', role: 'anon' });
const SERVICO = jwt({ iss: 'supabase', ref: 'abcdefghijklmnop', role: 'service_role' });

function projeto(arquivos: Record<string, string>): string {
  const raiz = mkdtempSync(join(tmpdir(), 'ronda-ruido-'));
  for (const [rel, texto] of Object.entries(arquivos)) {
    mkdirSync(dirname(join(raiz, rel)), { recursive: true });
    writeFileSync(join(raiz, rel), texto);
  }
  return raiz;
}

const ids = (raiz: string) => lerProjeto(raiz, { ronda: 'teste' }).suspeitas.map((s) => s.id);
const migrations = (...sqls: string[]) => Object.fromEntries(sqls.map((s, i) => [`supabase/migrations/2026010${i}000000_m.sql`, s]));

// ---------------------------------------------------------------------------------------------------------
// 1. Segredo no navegador: só o que vai para o bundle do front

test('o que vai para o navegador: o front sim; scripts, testes, Edges e servidor não', () => {
  for (const sim of ['src/lib/supabase.ts', 'app/.env', '.env.production', 'apps/web/src/main.tsx', 'lib/main.dart', 'vite.config.ts']) assert.equal(vaiParaONavegador(sim), true, sim);
  for (const nao of [
    'scripts/semear.ts',
    'tests/ajuda.ts',
    'test/a.ts',
    'src/__tests__/a.tsx',
    'src/lib/admin.test.ts',
    'src/lib/admin.spec.tsx',
    'supabase/functions/x/index.ts',
    'apps/web/e2e/login.ts',
    'server/admin.ts',
    'src/lib/admin.server.ts',
    'pages/api/admin.ts',
    'src/app/api/usuarios/route.ts',
    'tools/backfill.py',
    '.env.test',
  ]) assert.equal(vaiParaONavegador(nao), false, nao);
});

test('o segredo de scripts/, tests/, *.test.* e da rota de servidor some; o do front continua', () => {
  const raiz = projeto({
    'app/.env': `VITE_SUPABASE_URL=https://abcdefghijklmnop.supabase.co\nVITE_SUPABASE_ANON_KEY=${ANON}\nVITE_SUPABASE_SERVICE_ROLE_KEY=${SERVICO}\n`,
    'scripts/.env': `VITE_SUPABASE_SERVICE_ROLE_KEY=${SERVICO}\n`,
    'scripts/semear.ts': `createClient('https://abcdefghijklmnop.supabase.co', '${SERVICO}')\n`,
    'tests/ajuda.ts': `const chave = '${SERVICO}';\n`,
    'src/lib/admin.test.ts': `const chave = '${SERVICO}';\n`,
    'pages/api/admin.ts': `const chave = '${SERVICO}';\n`,
    'src/lib/supabase.ts': `export const admin = createClient('https://abcdefghijklmnop.supabase.co', '${SERVICO}');\n`,
  });
  const segredos = ids(raiz).filter((i) => i.startsWith('segredo-no-navegador:'));
  assert.deepEqual(segredos.sort(), ['segredo-no-navegador:app/.env:VITE_SUPABASE_SERVICE_ROLE_KEY', 'segredo-no-navegador:src/lib/supabase.ts:código']);
});

// ---------------------------------------------------------------------------------------------------------
// 2. A guarda que mora numa função auxiliar

const AUXILIARES = `
create function public.eh_admin() returns boolean language sql stable as $$ select coalesce(("auth"."jwt"() ->> 'papel') = 'admin', false) $$;
create function public.exigir_admin() returns void language plpgsql as $$ begin if not public.eh_admin() then raise exception 'negado'; end if; end $$;
create function public.eh_membro(p_org uuid) returns boolean language sql stable as $$ select exists (select 1 from public.membros where org_id = p_org and user_id = (select auth.uid())) $$;
create function public.formatar(p text) returns text language sql immutable as $$ select upper(p) $$;
`;

test('a guarda por auxiliar (perform, if not ... raise, dois níveis, "auth"."jwt"()) some; a auxiliar sem sessão não guarda', () => {
  const raiz = projeto(
    migrations(
      AUXILIARES +
        `
create function public.apagar_tudo() returns void language plpgsql security definer as $$ begin perform exigir_admin(); delete from public.notas; end $$;
create function public.notas_da_org(p_org uuid) returns setof public.notas language plpgsql security definer as $$ begin if not eh_membro(p_org) then raise exception 'negado'; end if; return query select * from public.notas where org_id = p_org; end $$;
create function public.relatorio(p_org uuid) returns setof public.notas language plpgsql security definer as $$ begin return query select * from public.notas where org_id = p_org and formatar('x') = 'X'; end $$;
`,
    ),
  );
  const sem = ids(raiz).filter((i) => i.startsWith('definer-sem-guarda:'));
  assert.deepEqual(sem, ['definer-sem-guarda:relatorio']);
});

test('a guarda transitiva com milhares de funções: uma cadeia longa resolve rápido, e o fim sem sessão continua sem guarda', () => {
  const n = 3000;
  const sql = [`create function public.f0() returns boolean language sql stable as $$ select auth.uid() is not null $$;`];
  for (let i = 1; i < n; i++) sql.push(`create function public.f${i}() returns void language plpgsql security definer as $$ begin perform public.f${i - 1}(); end $$;`);
  sql.push('create function public.solta() returns void language plpgsql security definer as $$ begin perform outro.f1(); end $$;');
  const inicio = Date.now();
  // Na ordem do pior caso: quem chama vem antes de quem é chamado.
  const s = lerSchema([['m.sql', sql.reverse().join('\n')]]);
  const guardadas = funcoesComGuarda(s.funcoes);
  assert.ok(Date.now() - inicio < 5000, `levou ${Date.now() - inicio} ms`);
  assert.equal(guardadas.size, n);
  assert.equal([...guardadas].some((f) => f.nome === 'solta'), false);
});

// ---------------------------------------------------------------------------------------------------------
// 3. Quem pode chamar: sem grant ao anon nem à conta logada, não é pista

const DEFINER = (nome: string) => `create or replace function public.${nome}(p_org uuid) returns setof public.notas language sql security definer as $$ select * from public.notas where org_id = p_org $$;\n`;

test('a função fechada para anon e authenticated (com o revoke do PUBLIC) some; meio fechada continua', () => {
  const raiz = projeto(
    migrations(
      DEFINER('fechada') +
        'revoke execute on function public.fechada(uuid) from public, anon, authenticated;\ngrant execute on function public.fechada(uuid) to service_role;\n' +
        DEFINER('so_public') +
        'revoke all on function public.so_public(uuid) from public;\n' +
        DEFINER('so_logado') +
        'revoke execute on function public.so_logado(uuid) from public, anon;\ngrant execute on function public.so_logado(uuid) to authenticated;\n' +
        DEFINER('sem_public') +
        'revoke execute on function public.sem_public(uuid) from anon, authenticated;\n' +
        DEFINER('reaberta') +
        'revoke execute on function public.reaberta(uuid) from public, anon, authenticated;\ngrant execute on function public.reaberta(uuid) to authenticated;\n' +
        'create function public.ao_criar() returns trigger language plpgsql security definer as $$ begin insert into public.log values (new.id); return new; end $$;\n',
    ),
  );
  const sem = ids(raiz).filter((i) => i.startsWith('definer-sem-guarda:')).sort();
  assert.deepEqual(sem, ['definer-sem-guarda:reaberta', 'definer-sem-guarda:sem_public', 'definer-sem-guarda:so_logado', 'definer-sem-guarda:so_public']);
});

test('o padrão do schema (alter default privileges) fecha as funções criadas depois dele, não as de antes', () => {
  const s = lerSchema([
    [
      'm.sql',
      DEFINER('antes') +
        'alter default privileges in schema public revoke execute on functions from public, anon, authenticated;\n' +
        DEFINER('depois') +
        'alter default privileges for role supabase_admin in schema public grant execute on functions to anon;\n' +
        DEFINER('depois_2'),
    ],
  ]);
  const f = (n: string) => s.funcoes.find((x) => x.nome === n)!;
  assert.deepEqual([f('antes').anon_executa, f('antes').logado_executa], [true, true]);
  assert.deepEqual([f('depois').anon_executa, f('depois').logado_executa], [false, false]);
  assert.deepEqual([f('depois_2').anon_executa, f('depois_2').logado_executa], [false, false]);
});

// ---------------------------------------------------------------------------------------------------------
// 4. A mesma função redefinida: vale a última definição e o último grant/revoke

test('redefinida: uma pista só, na última definição; a guarda nova fecha, a guarda tirada abre', () => {
  const guardada = (nome: string) => `create or replace function public.${nome}(p_org uuid) returns setof public.notas language sql security definer as $$ select * from public.notas where org_id = p_org and user_id = auth.uid() $$;\n`;
  const raiz = projeto(
    migrations(
      DEFINER('tres_vezes') + DEFINER('ganhou_guarda') + guardada('perdeu_guarda'),
      DEFINER('tres_vezes') + guardada('ganhou_guarda'),
      DEFINER('tres_vezes') + DEFINER('perdeu_guarda'),
    ),
  );
  const l = lerProjeto(raiz, { ronda: 'teste' });
  const sem = l.suspeitas.filter((s) => s.classe === 'definer-sem-guarda');
  assert.deepEqual(sem.map((s) => s.id).sort(), ['definer-sem-guarda:perdeu_guarda', 'definer-sem-guarda:tres_vezes']);
  assert.match(sem.find((s) => s.objeto === 'tres_vezes')!.onde, /^supabase\/migrations\/20260102000000_m\.sql:/);
});

test('redefinida: o revoke de antes vale para o create or replace; o drop e o create de novo abrem', () => {
  const raiz = projeto(
    migrations(
      DEFINER('mantida') + DEFINER('recriada') + 'revoke execute on function public.mantida(uuid), public.recriada(uuid) from public, anon, authenticated;\n',
      DEFINER('mantida') + 'drop function public.recriada(uuid);\n' + DEFINER('recriada'),
    ),
  );
  assert.deepEqual(ids(raiz).filter((i) => i.startsWith('definer-sem-guarda:')), ['definer-sem-guarda:recriada']);
});

// ---------------------------------------------------------------------------------------------------------
// 5. Edge com a chave de serviço: só é pista se não confere quem chama

const SERVICO_NA_EDGE = "const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);\n";

test('a Edge com a chave de serviço que confere quem chama (getUser, _shared, segredo, assinatura) some; a que não confere continua', () => {
  const raiz = projeto({
    'supabase/config.toml': '[functions.cron_aberto]\nverify_jwt = false\n[functions.cron_com_segredo]\nverify_jwt = false\n',
    'supabase/functions/confia/index.ts': `${SERVICO_NA_EDGE}Deno.serve(async (req) => { const { org } = await req.json(); await admin.from('notas').delete().eq('org_id', org); return new Response('ok'); });\n`,
    'supabase/functions/com_usuario/index.ts': `${SERVICO_NA_EDGE}Deno.serve(async (req) => { const { data } = await admin.auth.getUser(req.headers.get('Authorization')!.replace('Bearer ', '')); return new Response(data.user?.id); });\n`,
    'supabase/functions/_shared/guarda.ts': "export async function exigirUsuario(c, req) { const { data, error } = await c.auth.getUser(); if (error) throw new Error('negado'); return data.user; }\n",
    'supabase/functions/pela_guarda/index.ts': `import { exigirUsuario } from '../_shared/guarda.ts';\n${SERVICO_NA_EDGE}Deno.serve(async (req) => { await exigirUsuario(admin, req); return new Response('ok'); });\n`,
    'supabase/functions/cron_com_segredo/index.ts': `${SERVICO_NA_EDGE}const segredo = Deno.env.get('CRON_SECRET');\nDeno.serve(async (req) => { if (req.headers.get('Authorization') !== \`Bearer \${segredo}\`) return new Response('negado', { status: 401 }); await admin.from('notas').delete(); return new Response('ok'); });\n`,
    'supabase/functions/cron_aberto/index.ts': `${SERVICO_NA_EDGE}const segredo = Deno.env.get('CRON_SECRET');\nDeno.serve(async (req) => { if (segredo === undefined) console.log(req.headers.get('x')); await admin.from('notas').delete(); return new Response('ok'); });\n`,
    'supabase/functions/webhook/index.ts': `import Stripe from 'npm:stripe';\n${SERVICO_NA_EDGE}Deno.serve(async (req) => { const ev = await stripe.webhooks.constructEventAsync(await req.text(), req.headers.get('stripe-signature')!, Deno.env.get('STRIPE_WEBHOOK_SECRET')!); await admin.from('pagamentos').insert(ev); return new Response('ok'); });\n`,
    'supabase/functions/sem_servico/index.ts': "Deno.serve(() => new Response('ok'));\n",
  });
  const daEdge = ids(raiz).filter((i) => i.includes(':edge:')).sort();
  assert.deepEqual(daEdge, ['edge-confia-no-pedido:edge:confia', 'edge-confia-no-pedido:edge:cron_aberto', 'sem-autenticacao:edge:cron_aberto']);
});

test('comparar o cabeçalho com um segredo do ambiente é conferir; comparar o segredo com nada, não', () => {
  assert.equal(comparaComSegredo("if (req.headers.get('x-chave') !== Deno.env.get('INTERNAL_API_KEY')) throw 1;"), true);
  assert.equal(comparaComSegredo("const s = Deno.env.get('HOOK_SECRET') ?? '';\nconst esperado = `Bearer ${s}`;\nif (req.headers.get('authorization') != esperado) throw 1;"), true);
  assert.equal(comparaComSegredo("const t = new URL(req.url).searchParams.get('token');\nif (t !== Deno.env.get('HOOK_SECRET')) return negar();"), true);
  assert.equal(comparaComSegredo("const s = Deno.env.get('HOOK_SECRET');\nif (s === undefined) throw 1;\nreq.headers.get('a');"), false);
  assert.equal(comparaComSegredo("const url = Deno.env.get('SUPABASE_URL');\nif (req.headers.get('origin') === url) ok();"), false);
  assert.equal(comparaComSegredo("const s = Deno.env.get('HOOK_SECRET');\nif (body.chave === s) ok();"), false);
});
