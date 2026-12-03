import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { rodar } from '../src/cli.ts';
import {
  canalProvocadoPor,
  canariosDoCanal,
  entregas,
  planCanal,
  refazedorDoCanal,
  sendCanal,
  socketUrl,
  type AbrirSocket,
  type CanalFeito,
  type CanalDeps,
  type CanalInput,
  type SocketLike,
} from '../src/comandos/canal.ts';
import { recebeuNoCanal, signal } from '../src/conserto.ts';
import { canaisDoRealtime } from '../src/descoberta.ts';
import { readEvidence, type Evidence } from '../src/evidencia.ts';
import { NotLocalError } from '../src/guard.ts';
import { fatosDoRealtime } from '../src/mapa.ts';
import type { Cenario } from '../src/perfil.ts';
import { senderName } from '../src/sessoes.ts';
import { caminhos } from '../src/projeto.ts';
import { checkRound, problemasDoCanal, type RoundResult } from '../src/rodada.ts';

const raiz = mkdtempSync(join(tmpdir(), 'ronda-canal-'));
after(() => rmSync(raiz, { recursive: true, force: true }));

const EMPRESA_A = 'aaaa0000-0000-4000-a000-000000000010';
const CANARIO = 'CANARIO-RONDA-A-avisos';

const cenario: Cenario = {
  senha: 'x',
  vitima: 'dono-a',
  contas: {
    'dono-a': { apelido: 'dono-a', email: 'dono-a@exemplo.test', lado: 'A' },
    'dono-b': { apelido: 'dono-b', email: 'dono-b@exemplo.test', lado: 'B' },
  },
  marcas: { empresa_a: EMPRESA_A, aviso_a: 'aaaa0000-0000-4000-a000-000000000070', canario_a: 'CANARIO-RONDA-A' },
  canarios: [{ tabela: 'avisos', filtro: 'id=eq.{{aviso_a}}', texto: CANARIO, dono: 'dono-a' }],
  sql: { criar: 'c.sql', apagar: 'a.sql' },
};

let n = 0;
function contexto() {
  const dir = join(raiz, `p${++n}`);
  const p = { raiz: dir, rondaDir: join(dir, '.ronda'), dadosDir: join(dir, '.ronda', 'dados'), apiUrl: new URL('http://127.0.0.1:56621') };
  mkdirSync(p.dadosDir, { recursive: true });
  const dirs = caminhos(p);
  return { projeto: p as never, dirs, cenario: () => cenario, anon: () => 'chave-anon' } as never as Parameters<typeof sendCanal>[0];
}

/**
 * Um Realtime falso, em memória: cada socket entra no canal, e o que a provocação muda chega a quem a "policy"
 * deixa. `deixa(conta)` diz se a conta entra; `recebe(conta)` se recebe a mudança.
 */
function realtimeFalso(opts: { deixa?: (conta: string) => boolean; recebe?: (conta: string) => boolean } = {}) {
  const sockets: Array<{ conta: string; s: SocketLike; topic: string; joined: boolean }> = [];
  const enviados: string[] = [];
  const abrir: AbrirSocket = (url) => {
    assert.match(url, /^ws:\/\/127\.0\.0\.1:56621\/realtime\/v1\/websocket\?apikey=chave-anon&vsn=1\.0\.0$/);
    const reg = { conta: '', s: undefined as never as SocketLike, topic: '', joined: false };
    const s: SocketLike = {
      onopen: null,
      onmessage: null,
      onerror: null,
      onclose: null,
      send: (data) => {
        enviados.push(data);
        const m = JSON.parse(data) as { topic: string; event: string; payload: { access_token?: string; config?: { postgres_changes: unknown[] }; payload?: unknown } };
        const fala = (msg: object) => queueMicrotask(() => s.onmessage?.({ data: JSON.stringify(msg) }));
        if (m.event === 'phx_join') {
          reg.conta = m.payload.access_token!.replace('token-', '');
          reg.topic = m.topic;
          const ok = opts.deixa ? opts.deixa(reg.conta) : true;
          reg.joined = ok;
          fala({ topic: m.topic, event: 'phx_reply', ref: '1', payload: ok ? { status: 'ok', response: {} } : { status: 'error', response: { reason: 'Unauthorized' } } });
          if (ok && m.payload.config?.postgres_changes.length) fala({ topic: m.topic, event: 'system', ref: null, payload: { status: 'ok', extension: 'postgres_changes', message: 'Subscribed to PostgreSQL' } });
          if (ok) fala({ topic: m.topic, event: 'presence_state', ref: null, payload: {} });
        }
        if (m.event === 'presence') {
          for (const o of sockets.filter((x) => x.joined && x.topic === m.topic && (opts.recebe ? opts.recebe(x.conta) : true))) {
            queueMicrotask(() => o.s.onmessage?.({ data: JSON.stringify({ topic: m.topic, event: 'presence_diff', payload: { joins: { k: { metas: [m.payload.payload] } }, leaves: {} } }) }));
          }
        }
      },
      close: () => queueMicrotask(() => s.onclose?.({ code: 1000 })),
    };
    reg.s = s;
    sockets.push(reg);
    queueMicrotask(() => s.onopen?.({}));
    return s;
  };
  const mudar = (record: object) => {
    for (const o of sockets.filter((x) => x.joined && (opts.recebe ? opts.recebe(x.conta) : true))) {
      o.s.onmessage?.({ data: JSON.stringify({ topic: o.topic, event: 'postgres_changes', payload: { data: { type: 'UPDATE', table: 'avisos', record } } }) });
    }
  };
  return { abrir, mudar, enviados };
}

const deps = (rt: ReturnType<typeof realtimeFalso>, enviar?: CanalDeps['enviar']): CanalDeps => ({
  abrir: rt.abrir,
  credenciais: async (s) => `token-${senderName(s)}`,
  dormir: async () => undefined,
  esperaMs: 500,
  ...(enviar ? { enviar } : {}),
});

const base: CanalInput = { area: 'tempo-real', como: ['dono-a', 'dono-b'], tabela: 'avisos', filtro: 'org_id=eq.{{empresa_a}}' };

test('planCanal: tabela ou tópico, um dos dois; filtro e evento só na tabela; as marcas preenchidas', () => {
  const p = planCanal(base, cenario);
  assert.equal(p.topic, 'realtime:ronda-avisos');
  assert.deepEqual(p.config.postgres_changes, [{ event: '*', schema: 'public', table: 'avisos', filter: `org_id=eq.${EMPRESA_A}` }]);
  assert.equal(p.descricao, 'tabela avisos filtro org_id=eq.{{empresa_a}} evento *');
  assert.equal(p.postgres, true);
  assert.throws(() => planCanal({ ...base, topico: 'x' }, cenario), /um dos dois/);
  assert.throws(() => planCanal({ area: 'a', como: ['dono-a'], topico: 'org:1', filtro: 'a=eq.1' }, cenario), /são da assinatura de tabela/);
  assert.throws(() => planCanal({ ...base, filtro: 'org_id=like.x' }, cenario), /coluna=operador/);
  assert.throws(() => planCanal({ ...base, evento: 'TRUNCATE' }, cenario), /--evento/);
  assert.throws(() => planCanal({ ...base, como: [] }, cenario), /falta --como/);
  assert.throws(() => planCanal({ ...base, como: ['dono-a', 'dono-a'] }, cenario), /duas vezes/);
  assert.throws(() => planCanal({ ...base, como: ['quem'] }, cenario), /--como inválido/);
  assert.throws(() => planCanal({ ...base, filtro: 'org_id=eq.{{nao_existe}}' }, cenario), /marca desconhecida/);
  assert.throws(() => planCanal({ ...base, segundos: 500 }, cenario), /--segundos/);
  assert.throws(() => planCanal({ ...base, headers: ['Authorization: Bearer x'] }, cenario), /é do --como/);
  const t = planCanal({ area: 'a', como: ['dono-a'], topico: 'org:{{empresa_a}}', privado: true }, cenario);
  assert.equal(t.topic, `realtime:org:${EMPRESA_A}`);
  assert.equal(t.config.private, true);
  assert.equal(t.config.presence.enabled, true);
});

test('planCanal: a provocação é o req (confere o caminho já) ou a presença de uma das contas que ouvem', () => {
  const r = planCanal({ ...base, provocar: { como: 'dono-a', method: 'PATCH', path: '/rest/v1/avisos?id=eq.{{aviso_a}}', body: { lido: true } } }, cenario);
  assert.equal(r.req?.como, 'dono-a');
  assert.throws(() => planCanal({ ...base, provocar: { como: 'dono-a', method: 'GET', path: 'http://fora.exemplo/x' } }, cenario), /caminho, nunca a URL/);
  assert.throws(() => planCanal({ ...base, provocar: { como: 'dono-a', presenca: { a: 1 } } }, cenario), /é de tópico/);
  const topico = { area: 'a', como: ['dono-a', 'dono-b'], topico: 'org:{{empresa_a}}', privado: true };
  const p = planCanal({ ...topico, provocar: { como: 'dono-a', presenca: { nome: '{{canario_a}}' } } }, cenario);
  assert.deepEqual(p.presenca, { ouvinte: 0, payload: { nome: 'CANARIO-RONDA-A' } });
  assert.throws(() => planCanal({ ...topico, como: ['dono-b'], provocar: { como: 'dono-a', presenca: { a: 1 } } }, cenario), /uma das contas de --como/);
  assert.throws(() => planCanal({ ...topico, provocar: { como: 'dono-a', method: 'POST', path: '/x', presenca: { a: 1 } } }, cenario), /uma das duas/);
});

test('socketUrl: o WebSocket passa pela trava de só-local', () => {
  assert.equal(socketUrl(new URL('http://127.0.0.1:56621'), 'k').href, 'ws://127.0.0.1:56621/realtime/v1/websocket?apikey=k&vsn=1.0.0');
  assert.throws(() => socketUrl(new URL('http://fora.exemplo:443'), 'k'), NotLocalError);
});

test('entregas e canários: o presence_state vazio não conta; o canário da marca canario_* aparece no broadcast', () => {
  const m = [
    { t: 0, event: 'phx_reply', payload: { status: 'ok' } },
    { t: 0, event: 'presence_state', payload: {} },
    { t: 1, event: 'broadcast', payload: { texto: 'CANARIO-RONDA-A-recado' } },
  ];
  assert.deepEqual(entregas(m).map((x) => x.event), ['broadcast']);
  assert.deepEqual(canariosDoCanal(cenario, JSON.stringify(entregas(m))), ['CANARIO-RONDA-A']);
  assert.deepEqual(canariosDoCanal(cenario, JSON.stringify({ texto: CANARIO })), [CANARIO], 'sem repetir o prefixo de um canário já achado');
  assert.deepEqual(canariosDoCanal(cenario, JSON.stringify({ a: CANARIO, b: 'CANARIO-RONDA-A-outro' })), [CANARIO, 'CANARIO-RONDA-A']);
});

test('sendCanal: as duas contas ouvem juntas, a dona provoca pelo req, e sai uma evidência por conta, sem token', async () => {
  const ctx = contexto();
  const rt = realtimeFalso();
  const feito = await sendCanal(
    ctx,
    { ...base, provocar: { como: 'dono-a', method: 'PATCH', path: '/rest/v1/avisos?id=eq.{{aviso_a}}', body: { lido: true } } },
    deps(rt, async (input) => {
      rt.mudar({ id: 'aaaa0000-0000-4000-a000-000000000070', texto: CANARIO, lido: true });
      return { id: '2026-12-03/900', ev: { como: input.como, request: { method: input.method, pathSent: input.path }, response: { status: 204 } } as never };
    }),
  );
  assert.equal(feito.provocacao?.id, '2026-12-03/900');
  assert.deepEqual(feito.ouvintes.map((o) => o.como), ['dono-a', 'dono-b']);
  for (const o of feito.ouvintes) {
    const ev = readEvidence('tempo-real', o.id, (ctx as never as { dirs: { evidencias: string } }).dirs.evidencias)!;
    assert.equal(ev.request.method, 'WS');
    assert.equal(ev.request.path, '/realtime/v1/websocket tabela avisos filtro org_id=eq.{{empresa_a}} evento *');
    assert.deepEqual(ev.canarios, [CANARIO]);
    assert.equal(ev.realtime?.entrou, 'ok');
    assert.equal(ev.realtime?.postgres, 'ok');
    assert.equal(ev.realtime?.entregas, 1);
    assert.equal(ev.realtime?.provocacao, '2026-12-03/900');
    assert.equal(ev.realtime?.grupo, feito.grupo);
    assert.deepEqual(ev.realtime?.pedido.como, ['dono-a', 'dono-b']);
    assert.match(ev.curl, /wscat -c 'ws:\/\/127\.0\.0\.1:56621\/realtime\/v1\/websocket\?apikey='"\$ANON_KEY"/);
    assert.doesNotMatch(readFileSync(o.file, 'utf8'), /token-dono|chave-anon/, 'nem o token nem a chave vão para o arquivo');
  }
  const join = rt.enviados.map((x) => JSON.parse(x)).find((m) => m.event === 'phx_join');
  assert.equal(join.payload.access_token, 'token-dono-a');
});

test('sendCanal: o atacante recusado na entrada não recebe; a dona recebe (o par do protegido)', async () => {
  const ctx = contexto();
  const rt = realtimeFalso({ deixa: (c) => c === 'dono-a' });
  const feito = await sendCanal(ctx, { area: 'tempo-real', como: ['dono-a', 'dono-b'], topico: 'projeto:1', privado: true, provocar: { como: 'dono-a', presenca: { nome: '{{canario_a}}' } } }, deps(rt));
  const [a, b] = feito.ouvintes;
  assert.equal(a!.ev.realtime?.entrou, 'ok');
  assert.equal(a!.ev.realtime?.entregas, 1);
  assert.equal(a!.ev.realtime?.presenca, true);
  assert.equal(a!.ev.writes, true, 'quem entra na sala escreve no canal');
  assert.equal(b!.ev.realtime?.entrou, 'erro');
  assert.equal(b!.ev.realtime?.entregas, 0);
  assert.equal(b!.ev.writes, false);
});

/** Uma evidência do canal, como o sendCanal grava. */
function evCanal(id: string, como: string, grupo: string, entregasN: number, extra: Partial<NonNullable<Evidence['realtime']>> = {}): Evidence {
  return {
    id,
    area: 'tempo-real',
    date: '2026-12-03T12:00:00.000Z',
    como,
    rotulo: 'canal',
    writes: Boolean(extra.presenca),
    request: { method: 'WS', path: '/realtime/v1/websocket tópico org:x', pathSent: '/realtime/v1/websocket tópico org:x' },
    response: { status: 101, headers: {}, body: '{}', bodyLength: 2, cut: false },
    realtime: { grupo, canal: 'realtime:org:x', privado: true, entrou: 'ok', segundos: 8, entregas: entregasN, ouvintes: ['dono-a', 'dono-b'], pedido: { como: ['dono-a', 'dono-b'], topico: 'org:x' }, ...extra },
    curl: '',
  };
}

const res = (r: Partial<RoundResult>): RoundResult => ({ target: 'avisos', class: 'realtime-sem-autorizacao', attacker: 'dono-b', verdict: 'vazou', proof: 'leitura', control: '2026-12-03/001', attack: '2026-12-03/002', ...r });

test('o fechar confere o canal: a dona recebeu, controle e ataque da mesma janela', () => {
  const ok = { control: evCanal('2026-12-03/001', 'dono-a', 'g1', 1), attack: evCanal('2026-12-03/002', 'dono-b', 'g1', 1) };
  assert.deepEqual(problemasDoCanal('r', res({}), ok), []);
  assert.match(problemasDoCanal('r', res({}), { ...ok, control: evCanal('2026-12-03/001', 'dono-a', 'g1', 0) }).join(), /não recebeu nada.*inconclusivo/);
  assert.match(problemasDoCanal('r', res({ verdict: 'protegido' }), { ...ok, control: evCanal('2026-12-03/001', 'dono-a', 'g1', 1, { entrou: 'erro' }) }).join(), /não entrou no canal/);
  assert.match(problemasDoCanal('r', res({}), { ...ok, attack: evCanal('2026-12-03/002', 'dono-b', 'g2', 1) }).join(), /mesma janela/);
  assert.match(problemasDoCanal('r', res({}), { ...ok, attack: evCanal('2026-12-03/002', 'dono-b', 'g1', 0) }).join(), /não recebeu nada no canal/);
  assert.deepEqual(problemasDoCanal('r', res({ verdict: 'protegido' }), { ...ok, attack: evCanal('2026-12-03/002', 'dono-b', 'g1', 0, { entrou: 'erro' }) }), []);
  // a escrita: o atacante manda o recado pelo req; a dona ouve o canal que ele provocou
  const recado = { ...evCanal('2026-12-03/003', 'dono-b', 'g9', 0), realtime: undefined, writes: true, request: { method: 'POST', path: '/realtime/v1/api/broadcast', pathSent: '/realtime/v1/api/broadcast' } } as Evidence;
  const escrita = res({ proof: 'escrita', control: '2026-12-03/004', attack: '2026-12-03/003' });
  assert.deepEqual(problemasDoCanal('r', escrita, { control: evCanal('2026-12-03/004', 'dono-a', 'g3', 1, { provocacao: '2026-12-03/003' }), attack: recado }), []);
  assert.match(problemasDoCanal('r', escrita, { control: evCanal('2026-12-03/004', 'dono-a', 'g3', 1, { provocacao: '2026-12-03/777' }), attack: recado }).join(), /que o ataque .* provocou/);
  assert.match(problemasDoCanal('r', res({ proof: 'diferencial' }), ok).join(), /provas de leitura .* e de escrita/);
});

test('checkRound: a escrita pelo canal que vazou não pede desfazer (o recado não fica guardado)', () => {
  const evs: Record<string, Evidence> = {
    '2026-12-03/003': { ...evCanal('2026-12-03/003', 'dono-b', 'g9', 0), realtime: undefined, writes: true, request: { method: 'POST', path: '/realtime/v1/api/broadcast', pathSent: '/realtime/v1/api/broadcast' } } as Evidence,
    '2026-12-03/004': evCanal('2026-12-03/004', 'dono-a', 'g3', 1, { provocacao: '2026-12-03/003' }),
  };
  const round = {
    scope: 's',
    report: 'r.md',
    results: [res({ proof: 'escrita', control: '2026-12-03/004', attack: '2026-12-03/003' })],
    coverage: [{ class: 'fora-do-catalogo', status: 'testada', why: 'nada' }],
    doubts: [],
  };
  const relatorio = '## Resumo\n## Vazou\n2026-12-03/004 2026-12-03/003\n## Sem veredito\n## O que não foi testado e por quê\nfora do catálogo\n## Dúvidas para conferir\n## Protegido\n';
  const { problems } = checkRound(JSON.stringify(round), { classIds: [], contas: ['dono-a', 'dono-b'], vitima: 'dono-a', evidence: (id) => evs[id], report: () => relatorio });
  assert.deepEqual(problems, []);
});

test('refazer: o canal inteiro se refaz uma vez por grupo; a provocação sai do mesmo canal', async () => {
  const pedidos: CanalInput[] = [];
  const fazer = async (input: CanalInput): Promise<CanalFeito> => {
    pedidos.push(input);
    const ev = (como: string) => ({ como }) as never;
    return { plan: {} as never, grupo: 'novo', provocacao: { id: 'P', ev: ev('dono-b') }, ouvintes: [{ como: 'dono-a', id: 'A', file: '', ev: ev('dono-a'), ouvido: {} as never }, { como: 'dono-b', id: 'B', file: '', ev: ev('dono-b'), ouvido: {} as never }] };
  };
  const r = refazedorDoCanal(fazer);
  const ctl = evCanal('1', 'dono-a', 'g1', 1, { provocacao: '9' });
  const atk = evCanal('2', 'dono-b', 'g1', 1);
  assert.equal((await r.ouvinte('tempo-real', ctl, 'reteste controle')).id, 'A');
  assert.equal((await r.ouvinte('tempo-real', atk, 'reteste ataque')).id, 'B');
  assert.equal((await r.provocacao('tempo-real', ctl, 'reteste')).id, 'P');
  assert.equal(pedidos.length, 1, 'uma janela só para o controle, o ataque e a provocação');
  assert.deepEqual(pedidos[0]!.como, ['dono-a', 'dono-b']);
  assert.equal(canalProvocadoPor('9', [atk, ctl])?.id, '1');
  assert.equal(canalProvocadoPor('8', [atk, ctl]), undefined);
});

test('descoberta: os canais que o app abre e as tabelas que ele assina', () => {
  const codigo = [
    "supabase.channel(`org:${orgId}`, { config: { private: true, presence: { key: id } } })",
    ".on('postgres_changes', { event: '*', schema: 'public', table: 'avisos', filter: `org_id=eq.${orgId}` }, f)",
    "supabase.channel('geral').on('broadcast', { event: 'x' }, f)",
  ].join('\n');
  assert.deepEqual(canaisDoRealtime(codigo), { canais: ['geral', 'org:${orgId} (privado)'], tempo_real: ['avisos'] });
});

test('mapa: o Realtime do projeto traz as tabelas, as policies dos canais privados e os canais do app', () => {
  const d = {
    banco: {
      realtime: ['public.avisos'],
      policies: [{ schema: 'realtime', tabela: 'messages', nome: 'sala', comando: 'SELECT', papeis: ['authenticated'], permissiva: true, using: "split_part(realtime.topic(), ':', 1) = 'org'", with_check: null }],
    },
    app: [{ pasta: 'app', canais: ['org:${orgId} (privado)'], tempo_real: ['avisos'] }],
  } as never;
  const f = fatosDoRealtime(d);
  assert.match(f[0]!, /public\.avisos/);
  assert.match(f[1]!, /realtime\.messages\) sala: SELECT para authenticated/);
  assert.match(f[2]!, /app abre os canais: org:\$\{orgId\} \(privado\); assina as tabelas avisos/);
  assert.match(f.at(-1)!, /prove pelo canal/);
  assert.deepEqual(fatosDoRealtime({ banco: { realtime: [], policies: [] }, app: [] } as never), []);
});

test('cli: o canal recusa a provocação sem quem provoca e as opções da provocação sem ela', async () => {
  const saida: string[] = [];
  const dir = join(raiz, 'cli');
  assert.equal(await rodar(['canal', '--projeto', dir, '--area', 'a', '--como', 'dono-a', '--tabela', 't', 'PATCH', '/rest/v1/t'], (t) => saida.push(t)), 2);
  assert.match(saida.at(-1)!, /--provocar-como/);
  assert.equal(await rodar(['canal', '--projeto', dir, '--area', 'a', '--como', 'dono-a', '--tabela', 't', '--body', '{}'], (t) => saida.push(t)), 2);
  assert.match(saida.at(-1)!, /são da provocação pelo req/);
  assert.equal(await rodar(['canal', '--projeto', dir, '--area', 'a', '--como', 'dono-a', '--tabela', 't', '--provocar-como', 'dono-a'], (t) => saida.push(t)), 2);
  assert.match(saida.at(-1)!, /sem provocação/);
});

test('conserto: o sinal do canal diz a entrada e as entregas; a dona que deixou de receber é "quebrou"', () => {
  const antes = evCanal('1', 'dono-a', 'g1', 1);
  const depois = evCanal('5', 'dono-a', 'g2', 0, { entrou: 'erro' });
  assert.match(signal('controle', antes, depois), /canal: entrada ok → erro, 1 → 0 entrega\(s\)/);
  assert.equal(recebeuNoCanal(antes), true);
  assert.equal(recebeuNoCanal(depois), false);
  assert.equal(recebeuNoCanal({ ...antes, realtime: undefined } as Evidence), false);
});
