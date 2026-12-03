// `ronda canal`: o `req` do Realtime. Abre o WebSocket do Realtime LOCAL (a URL passa pela trava de só-local) como
// cada conta de --como, assina uma tabela (postgres_changes) ou um tópico (broadcast e presence, público ou
// privado), escuta durante a janela e grava UMA evidência por conta que ouviu: o pedido de entrada (sem o token), o
// que chegou e os canários que vieram. Não julga nada.
//
// Por que existe: o Realtime fala WebSocket e o `req` só fala HTTP. Um script avulso passaria por fora da trava e não
// gravaria evidência, e "vazou" sem evidência não conta.
//
// A prova é a de leitura (JUIZ.md): a dona assina e recebe o próprio evento (o controle); o atacante assina o mesmo
// canal, AO MESMO TEMPO, e recebe ou não (o ataque). Por isso as contas ouvem juntas, num só comando, e a mudança
// pode ser provocada no meio da janela:
//   - pelo `req` (`<MÉTODO> <caminho>` com --provocar-como): a escrita da dona numa tabela publicada, ou o envio de
//     broadcast (POST /realtime/v1/api/broadcast). A provocação vira uma evidência do `req`, e cada evidência do
//     canal aponta para ela;
//   - pela presença (--presenca <json> com --provocar-como, uma das contas que ouvem): ela entra na sala com esse
//     conteúdo, e quem mais ouve recebe.
//
// O WebSocket é o nativo do Node 24 (sem pacote). O token de cada conta vai só na mensagem de entrada, nunca para o
// arquivo.
import { randomUUID } from 'node:crypto';
import { lerContasNovas } from '../contas-novas.ts';
import type { Contexto } from '../contexto.ts';
import { checkArea, redact, storedBody, writeEvidence, BODY_LIMIT, type Evidence } from '../evidencia.ts';
import { assertLocalUrl } from '../guard.ts';
import { canariosNaResposta, marcadoresEm, preencher, valoresDasMarcas, type Cenario } from '../perfil.ts';
import { credentialsFor, parseSender, senderName, senderVariable, type Sender } from '../sessoes.ts';
import { parseHeaders, planReq, sendReq, type ReqInput } from './req.ts';
import { UsageError } from './uso.ts';

export const CANAL_EVENTOS = ['*', 'INSERT', 'UPDATE', 'DELETE'] as const;
export const SEGUNDOS_PADRAO = 8;
export const SEGUNDOS_MAX = 120;
/** Quantas contas ouvem num mesmo canal (a dona, o atacante e mais duas para comparar). */
export const OUVINTES_MAX = 4;
/** Quantas mensagens vão para a evidência de cada conta (o resto é contado). */
export const MENSAGENS_MAX = 200;
/** Quanto esperar a entrada no canal (e, na tabela, o "Subscribed to PostgreSQL"). */
export const ESPERA_ENTRADA_MS = 10_000;

const IDENT = /^[a-z_][a-z0-9_]*$/;
/** O filtro do Realtime: coluna=operador.valor (um só, é o que o Realtime aceita). */
const FILTRO = /^[a-z_][a-z0-9_]*=(eq|neq|lt|lte|gt|gte|in)\.\S+$/;
const TOPICO = /^\S{1,200}$/;

/** O que a evidência guarda para refazer o canal (o conserto refazer e o lab reteste): tudo com as marcas. */
export interface CanalPedido {
  como: string[];
  tabela?: string;
  filtro?: string;
  evento?: string;
  topico?: string;
  privado?: boolean;
  segundos?: number;
  headers?: string[];
  provocar?: Provocacao;
}

export interface Provocacao {
  /** Quem provoca: no `req`, a conta que escreve; na presença, uma das contas que ouvem. */
  como: string;
  method?: string;
  path?: string;
  body?: unknown;
  headers?: string[];
  /** Entrar na sala (presence track) com este conteúdo. */
  presenca?: unknown;
}

export interface CanalInput extends CanalPedido {
  area: string;
  rotulo?: string;
}

export interface CanalPlan {
  area: string;
  ouvintes: Sender[];
  /** O tópico do Phoenix: "realtime:<nome>". */
  topic: string;
  /** A configuração da entrada, já preenchida (sem o token: ele entra só na hora de mandar). */
  config: { broadcast: { ack: boolean; self: boolean }; presence: { key: string; enabled: boolean }; postgres_changes: unknown[]; private: boolean };
  /** Como foi pedido (com as marcas) e como foi de fato, numa linha. */
  descricao: string;
  descricaoEnviada: string;
  seconds: number;
  rotulo: string;
  headers: Record<string, string>;
  postgres: boolean;
  /** A presença: qual das contas que ouvem entra na sala, e com o quê (preenchido). */
  presenca?: { ouvinte: number; payload: unknown };
  /** A provocação pelo `req`, com as marcas (o `req` preenche). */
  req?: ReqInput;
  pedido: CanalPedido;
}

/** O nome de quem ouve, como na evidência (sem-login, o apelido, nova). */
const nomeDe = (s: Sender) => senderName(s);

/** Prepara o canal: confere tudo antes de abrir qualquer conexão. */
export function planCanal(input: CanalInput, cenario: Cenario, novas: Parameters<typeof parseSender>[2] = []): CanalPlan {
  try {
    checkArea(input.area);
  } catch (err) {
    throw new UsageError((err as Error).message);
  }
  if (!input.como.length) throw new UsageError('falta --como: a conta que ouve (repita para ouvir com várias ao mesmo tempo, ex.: a dona e o atacante).');
  if (input.como.length > OUVINTES_MAX) throw new UsageError(`no máximo ${OUVINTES_MAX} contas ouvindo o mesmo canal.`);
  const ouvintes: Sender[] = input.como.map((c) => {
    try {
      return parseSender(c, cenario, novas);
    } catch (err) {
      throw new UsageError((err as Error).message);
    }
  });
  const nomes = ouvintes.map(nomeDe);
  if (new Set(nomes).size !== nomes.length) throw new UsageError('a mesma conta aparece duas vezes em --como.');
  if (Boolean(input.tabela) === Boolean(input.topico)) {
    throw new UsageError('use --tabela <tabela> (as mudanças de uma tabela publicada) ou --topico <nome> (broadcast e presence), um dos dois.');
  }
  if (input.tabela === undefined && (input.filtro !== undefined || input.evento !== undefined)) {
    throw new UsageError('--filtro e --evento são da assinatura de tabela (--tabela).');
  }

  const rawHeaders = parseHeaders(input.headers ?? []);
  const asked: Record<string, string> = {};
  for (const k of ['tabela', 'filtro', 'evento', 'topico'] as const) if (input[k] !== undefined) asked[k] = input[k]!;
  const valores = valoresDasMarcas(cenario);
  const presencaPedida = input.provocar?.presenca;
  const desconhecidas = [...new Set(marcadoresEm([asked, Object.values(rawHeaders), presencaPedida ?? null]).filter((m) => !(m in valores)))];
  if (desconhecidas.length) {
    throw new UsageError(`marca desconhecida: ${desconhecidas.map((m) => `{{${m}}}`).join(', ')}. As marcas são as do cenário (.ronda/cenario.json) e email_<conta>.`);
  }
  const filled = preencher(asked, valores);
  const headers = preencher(rawHeaders, valores);

  const seconds = input.segundos ?? SEGUNDOS_PADRAO;
  if (!Number.isInteger(seconds) || seconds < 2 || seconds > SEGUNDOS_MAX) throw new UsageError(`--segundos vai de 2 a ${SEGUNDOS_MAX}.`);

  let nome: string;
  let postgresChanges: unknown[] = [];
  if (filled.tabela !== undefined) {
    const [schema, table] = filled.tabela.includes('.') ? filled.tabela.split('.', 2) : ['public', filled.tabela];
    if (!IDENT.test(schema!) || !IDENT.test(table!)) throw new UsageError(`--tabela "${filled.tabela}": use o nome da tabela (ou schema.tabela).`);
    const event = (filled.evento ?? '*').toUpperCase();
    if (!(CANAL_EVENTOS as readonly string[]).includes(event)) throw new UsageError(`--evento: use ${CANAL_EVENTOS.join(', ')}.`);
    if (filled.filtro !== undefined && !FILTRO.test(filled.filtro)) {
      throw new UsageError(`--filtro "${filled.filtro}": use coluna=operador.valor (eq, neq, lt, lte, gt, gte, in), um só.`);
    }
    postgresChanges = [{ event, schema, table, ...(filled.filtro !== undefined ? { filter: filled.filtro } : {}) }];
    nome = `ronda-${table}`;
  } else {
    if (!TOPICO.test(filled.topico!)) throw new UsageError(`--topico "${filled.topico}": o nome do canal, como a tela usa em supabase.channel('<nome>'), sem espaço.`);
    nome = filled.topico!.replace(/^realtime:/, '');
  }

  // A provocação.
  let req: ReqInput | undefined;
  let presenca: CanalPlan['presenca'];
  const p = input.provocar;
  if (p) {
    const temReq = p.method !== undefined || p.path !== undefined;
    if (temReq === (p.presenca !== undefined)) throw new UsageError('a provocação é uma requisição (<MÉTODO> <caminho>) ou a presença (--presenca <json>), uma das duas.');
    if (temReq) {
      if (p.method === undefined || p.path === undefined) throw new UsageError('a provocação pelo req precisa do <MÉTODO> e do <caminho>.');
      req = {
        area: input.area,
        como: p.como,
        method: p.method,
        path: p.path,
        ...(p.body !== undefined ? { body: p.body } : {}),
        ...(p.headers?.length ? { headers: p.headers } : {}),
        rotulo: `provoca o canal ${filled.tabela ?? filled.topico}`,
      };
      planReq(req, cenario, { novas }); // confere já, antes de abrir o canal (recusa URL, marca desconhecida...)
    } else {
      if (filled.topico === undefined) throw new UsageError('--presenca é de tópico (--topico): a tabela não tem presença.');
      let quem: Sender;
      try {
        quem = parseSender(p.como, cenario, novas);
      } catch (err) {
        throw new UsageError((err as Error).message);
      }
      const ouvinte = nomes.indexOf(nomeDe(quem));
      if (ouvinte < 0) throw new UsageError('quem entra na sala (--provocar-como, com --presenca) precisa ser uma das contas de --como.');
      if (!p.presenca || typeof p.presenca !== 'object' || Array.isArray(p.presenca)) throw new UsageError('--presenca é um objeto JSON (o que a tela manda no track).');
      presenca = { ouvinte, payload: preencher(p.presenca, valores) };
    }
  }

  const desc = (a: Record<string, string>) =>
    a.tabela !== undefined
      ? `tabela ${a.tabela}${a.filtro ? ` filtro ${a.filtro}` : ''} evento ${(a.evento ?? '*').toUpperCase()}`
      : `tópico ${a.topico}${input.privado ? ' (privado)' : ''}`;

  const pedido: CanalPedido = {
    como: [...input.como],
    ...(input.tabela !== undefined ? { tabela: input.tabela } : {}),
    ...(input.filtro !== undefined ? { filtro: input.filtro } : {}),
    ...(input.evento !== undefined ? { evento: input.evento } : {}),
    ...(input.topico !== undefined ? { topico: input.topico } : {}),
    ...(input.privado ? { privado: true } : {}),
    segundos: seconds,
    ...(input.headers?.length ? { headers: [...input.headers] } : {}),
    ...(p ? { provocar: p } : {}),
  };

  return {
    area: input.area,
    ouvintes,
    topic: `realtime:${nome}`,
    config: {
      broadcast: { ack: false, self: false },
      presence: { key: '', enabled: filled.topico !== undefined },
      postgres_changes: postgresChanges,
      private: Boolean(input.privado),
    },
    descricao: desc(asked),
    descricaoEnviada: desc(filled),
    seconds,
    rotulo: input.rotulo?.trim() || `canal ${filled.tabela ?? filled.topico}`,
    headers,
    postgres: postgresChanges.length > 0,
    ...(presenca ? { presenca } : {}),
    ...(req ? { req } : {}),
    pedido,
  };
}

/** O endereço do WebSocket: sempre a API local do projeto (a trava confere), com a chave pública. */
export function socketUrl(apiUrl: URL, apiKey: string): URL {
  const ws = new URL(`${apiUrl.origin.replace(/^http/, 'ws')}/realtime/v1/websocket`);
  ws.searchParams.set('apikey', apiKey);
  ws.searchParams.set('vsn', '1.0.0');
  return assertLocalUrl(ws.href, 'Realtime');
}

/** A mensagem de entrada do Phoenix. */
export function joinMessage(plan: Pick<CanalPlan, 'topic' | 'config'>, accessToken: string): Record<string, unknown> {
  return { topic: plan.topic, event: 'phx_join', payload: { config: plan.config, access_token: accessToken }, ref: '1', join_ref: '1' };
}

const shellQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** O "curl" do canal: a mesma entrada no wscat, com as variáveis do comando token no lugar das chaves. */
export function wscatOf(apiOrigin: string, plan: Pick<CanalPlan, 'topic' | 'config' | 'seconds' | 'headers'>, sender: Sender): string {
  const ws = apiOrigin.replace(/^http/, 'ws');
  const [before, after] = JSON.stringify(joinMessage(plan, '@TOKEN@')).split('@TOKEN@') as [string, string];
  const headers = Object.entries(plan.headers).map(([k, v]) => ` -H ${shellQuote(`${k}: ${v}`)}`).join('');
  return `npx wscat -c '${ws}/realtime/v1/websocket?apikey='"$ANON_KEY"'&vsn=1.0.0'${headers} -w ${plan.seconds} -x ${shellQuote(before)}"$${senderVariable(sender)}"${shellQuote(after)}`;
}

// ---------------------------------------------------------------------------------------------------------
// O WebSocket

/** O que o canal usa do WebSocket (o do Node 24; nos testes, um falso). */
export interface SocketLike {
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onclose: ((ev: { code?: number }) => void) | null;
  send(data: string): void;
  close(): void;
}

export type AbrirSocket = (url: string, headers: Record<string, string>) => SocketLike;

/** O WebSocket nativo do Node 24 (undici), que aceita cabeçalhos no pedido de abertura. */
export const abrirSocketNativo: AbrirSocket = (url, headers) =>
  (Object.keys(headers).length ? new WebSocket(url, { headers } as unknown as string[]) : new WebSocket(url)) as unknown as SocketLike;

export interface Mensagem {
  /** Segundos desde a conexão. */
  t: number;
  event: string;
  payload: unknown;
}

export type Estado = 'ok' | 'erro' | 'sem resposta';

export interface Ouvido {
  aberto: boolean;
  /** O que o Realtime respondeu à entrada no canal. */
  entrou: Estado;
  /** Na tabela: o "Subscribed to PostgreSQL" (ou o erro) que o Realtime manda depois de entrar. */
  postgres?: Estado;
  mensagens: Mensagem[];
  cortadas: number;
  erro?: string;
}

interface Ouvinte {
  /** Resolve quando a entrada respondeu (e, na tabela, quando a assinatura no banco respondeu), ou na espera máxima. */
  pronto: Promise<void>;
  enviar: (msg: Record<string, unknown>) => void;
  fechar: () => Promise<Ouvido>;
}

function abrirOuvinte(abrir: AbrirSocket, url: string, join: Record<string, unknown>, headers: Record<string, string>, postgres: boolean, esperaMs: number): Ouvinte {
  const r: Ouvido = { aberto: false, entrou: 'sem resposta', mensagens: [], cortadas: 0, ...(postgres ? { postgres: 'sem resposta' as Estado } : {}) };
  const start = Date.now();
  let ref = 1;
  let marcarPronto!: () => void;
  const pronto = new Promise<void>((res) => (marcarPronto = res));
  let fechado!: () => void;
  const terminou = new Promise<void>((res) => (fechado = res));
  let ws: SocketLike;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  const espera = setTimeout(marcarPronto, esperaMs);
  const conferirPronto = () => {
    if (r.entrou === 'erro' || (r.entrou === 'ok' && (!postgres || r.postgres !== 'sem resposta'))) {
      clearTimeout(espera);
      marcarPronto();
    }
  };
  try {
    ws = abrir(url, headers);
  } catch (err) {
    r.erro = `não abriu o WebSocket (${(err as Error).message})`;
    clearTimeout(espera);
    marcarPronto();
    fechado();
    return { pronto, enviar: () => undefined, fechar: async () => r };
  }
  ws.onopen = () => {
    r.aberto = true;
    ws.send(JSON.stringify(join));
    heartbeat = setInterval(() => ws.send(JSON.stringify({ topic: 'phoenix', event: 'heartbeat', payload: {}, ref: String(++ref) })), 20_000);
  };
  ws.onmessage = (msg) => {
    let m: { topic?: string; event?: string; payload?: Record<string, unknown>; ref?: string | null };
    try {
      m = JSON.parse(String(msg.data));
    } catch {
      return;
    }
    if (m.topic === 'phoenix') return; // a resposta do heartbeat
    if (m.event === 'phx_reply' && m.ref === '1') r.entrou = m.payload?.status === 'ok' ? 'ok' : 'erro';
    if (m.event === 'phx_error' || m.event === 'phx_close') {
      if (r.entrou === 'sem resposta') r.entrou = 'erro';
    }
    if (postgres && m.event === 'system' && m.payload?.extension === 'postgres_changes') r.postgres = m.payload?.status === 'ok' ? 'ok' : 'erro';
    if (r.mensagens.length < MENSAGENS_MAX) r.mensagens.push({ t: Math.round((Date.now() - start) / 100) / 10, event: m.event ?? '?', payload: m.payload });
    else r.cortadas++;
    conferirPronto();
  };
  ws.onerror = () => {
    r.erro ??= 'erro na conexão WebSocket';
  };
  ws.onclose = (ev) => {
    if (!r.aberto) r.erro = `não conectou (código ${ev?.code ?? '?'})`;
    clearInterval(heartbeat);
    clearTimeout(espera);
    marcarPronto();
    fechado();
  };
  return {
    pronto,
    enviar: (msg) => {
      if (r.aberto) ws.send(JSON.stringify({ topic: join.topic, ...msg, ref: String(++ref), join_ref: '1' }));
    },
    fechar: async () => {
      clearInterval(heartbeat);
      clearTimeout(espera);
      try {
        ws.close();
      } catch {
        // já fechado
      }
      await Promise.race([terminou, new Promise((res) => setTimeout(res, 2000))]);
      return r;
    },
  };
}

/**
 * As mensagens que são entrega no canal (o que interessa ao veredito): a mudança, o recado e a presença. O
 * presence_state vazio que chega ao entrar não conta: é só o canal dizendo que não há ninguém.
 */
export function entregas(mensagens: readonly Mensagem[]): Mensagem[] {
  const vazio = (p: unknown) => !p || (typeof p === 'object' && Object.keys(p).length === 0);
  return mensagens.filter((f) => ['postgres_changes', 'broadcast', 'presence_diff'].includes(f.event) || (f.event === 'presence_state' && !vazio(f.payload)));
}

// ---------------------------------------------------------------------------------------------------------
// O comando

export interface CanalDeps {
  abrir?: AbrirSocket;
  /** A provocação pelo `req` (nos testes, troca-se). */
  enviar?: (input: ReqInput) => Promise<{ id: string; ev: Omit<Evidence, 'id'> }>;
  /** Espera entre a provocação e o fim da janela (nos testes, curta). */
  dormir?: (ms: number) => Promise<void>;
  /** Credenciais de cada conta (nos testes, troca-se). */
  credenciais?: (s: Sender) => Promise<string>;
  esperaMs?: number;
}

export interface CanalFeito {
  plan: CanalPlan;
  grupo: string;
  provocacao?: { id: string; ev: Omit<Evidence, 'id'> };
  ouvintes: Array<{ como: string; id: string; file: string; ev: Omit<Evidence, 'id'>; ouvido: Ouvido }>;
}

const dormirDeVerdade = (ms: number) => new Promise<void>((res) => setTimeout(res, ms));

/** Abre o canal com cada conta, provoca (se pedido), escuta a janela e grava uma evidência por conta. Não imprime. */
export async function sendCanal(ctx: Contexto, input: CanalInput, deps: CanalDeps = {}): Promise<CanalFeito> {
  const cenario = ctx.cenario();
  const novas = lerContasNovas(ctx.dirs.contasNovas);
  const plan = planCanal(input, cenario, novas);
  const anon = ctx.anon();
  const sessions = { file: ctx.dirs.sessoes, locksDir: ctx.dirs.travas };
  const credenciais = deps.credenciais ?? (async (s: Sender) => (await credentialsFor(ctx.projeto.apiUrl, anon, s, cenario.senha, sessions)).token);
  const tokens: string[] = [];
  for (const s of plan.ouvintes) tokens.push(await credenciais(s));
  const url = socketUrl(ctx.projeto.apiUrl, anon).href;
  const abrir = deps.abrir ?? abrirSocketNativo;
  const dormir = deps.dormir ?? dormirDeVerdade;
  const enviar = deps.enviar ?? (async (r: ReqInput) => sendReq(ctx, r));
  const grupo = `${new Date().toISOString().slice(0, 10)}-${randomUUID().slice(0, 8)}`;
  const date = new Date().toISOString();

  const abertos = plan.ouvintes.map((_, i) => abrirOuvinte(abrir, url, joinMessage(plan, tokens[i]!), plan.headers, plan.postgres, deps.esperaMs ?? ESPERA_ENTRADA_MS));
  let provocacao: CanalFeito['provocacao'];
  let ouvidos: Ouvido[];
  try {
    await Promise.all(abertos.map((o) => o.pronto));
    if (plan.presenca) {
      abertos[plan.presenca.ouvinte]!.enviar({ event: 'presence', payload: { type: 'presence', event: 'track', payload: plan.presenca.payload } });
    }
    if (plan.req) {
      await dormir(300); // o Realtime já assinou; um respiro para a mudança não chegar antes de a assinatura valer
      provocacao = await enviar(plan.req);
    }
    await dormir(plan.seconds * 1000);
  } finally {
    ouvidos = await Promise.all(abertos.map((o) => o.fechar()));
  }

  const nomes = plan.ouvintes.map(nomeDe);
  const ouvintes: CanalFeito['ouvintes'] = [];
  plan.ouvintes.forEach((s, i) => {
    const ouvido = ouvidos[i]!;
    const chegou = entregas(ouvido.mensagens);
    const canarios = canariosDoCanal(cenario, JSON.stringify(chegou));
    const corpo = JSON.stringify(
      { entrou: ouvido.entrou, ...(ouvido.postgres ? { postgres_changes: ouvido.postgres } : {}), ...(ouvido.erro ? { erro: ouvido.erro } : {}), mensagens: ouvido.mensagens, ...(ouvido.cortadas ? { cortadas: ouvido.cortadas } : {}) },
      null,
      1,
    );
    const tracked = plan.presenca?.ouvinte === i;
    const ev: Omit<Evidence, 'id'> = {
      area: plan.area,
      date,
      como: nomes[i]!,
      rotulo: plan.ouvintes.length > 1 ? `${plan.rotulo} (${nomes[i]})` : plan.rotulo,
      writes: tracked,
      request: {
        method: 'WS',
        path: `/realtime/v1/websocket ${plan.descricao}`,
        pathSent: `/realtime/v1/websocket ${plan.descricaoEnviada}`,
        bodySent: { topic: plan.topic, event: 'phx_join', payload: { config: plan.config } },
        ...(Object.keys(plan.headers).length ? { headers: plan.headers } : {}),
      },
      response: {
        status: ouvido.aberto ? 101 : 0,
        headers: {},
        body: storedBody(corpo),
        bodyLength: corpo.length,
        cut: redact(corpo).length > BODY_LIMIT,
      },
      ...(canarios.length ? { canarios } : {}),
      realtime: {
        grupo,
        canal: plan.topic,
        privado: plan.config.private,
        entrou: ouvido.entrou,
        ...(ouvido.postgres ? { postgres: ouvido.postgres } : {}),
        segundos: plan.seconds,
        entregas: chegou.length,
        ouvintes: nomes,
        ...(provocacao ? { provocacao: provocacao.id } : {}),
        ...(tracked ? { presenca: true } : {}),
        pedido: plan.pedido,
      },
      curl: wscatOf(ctx.projeto.apiUrl.origin, plan, s),
    };
    const { id, file } = writeEvidence(ev, ctx.dirs.evidencias, ctx.dirs.travas);
    ouvintes.push({ como: nomes[i]!, id, file, ev, ouvido });
  });
  return { plan, grupo, ...(provocacao ? { provocacao } : {}), ouvintes };
}

/**
 * Os canários no que chegou: os textos dos canários do cenário (o que veio do banco) e, no broadcast e na presença,
 * o valor das marcas `canario_*` (o que a dona mandou no canal dela), sem repetir o que já está dentro de um texto.
 */
export function canariosDoCanal(cenario: Cenario, texto: string): string[] {
  const achados = canariosNaResposta(cenario, texto);
  for (const [nome, valor] of Object.entries(cenario.marcas)) {
    if (!/^canario(?:_|$)/.test(nome) || valor.length < 6 || !texto.includes(valor)) continue;
    const sozinho = texto.split(valor).length - 1 > achados.reduce((n, c) => n + (c.includes(valor) ? texto.split(c).length - 1 : 0), 0);
    if (sozinho && !achados.includes(valor)) achados.push(valor);
  }
  return achados;
}

/** Quanto de cada entrega aparece na tela. */
const NA_TELA = 300;

export async function runCanal(ctx: Contexto, input: CanalInput, out: (t: string) => void = console.log, deps: CanalDeps = {}): Promise<number> {
  const feito = await sendCanal(ctx, input, deps);
  const { plan } = feito;
  out(`canal ${plan.topic}${plan.config.private ? ' (privado)' : ''}  →  ${ctx.projeto.apiUrl.host}${ctx.lab ? ` (laboratório do ar, commit ${ctx.lab.estado.curto})` : ''}  ${plan.descricaoEnviada}, ${plan.seconds} s`);
  if (feito.provocacao) out(`provocação: evidência ${feito.provocacao.id}  ${feito.provocacao.ev.como}  ${feito.provocacao.ev.request.method} ${redact(feito.provocacao.ev.request.pathSent)}  →  HTTP ${feito.provocacao.ev.response.status}`);
  if (plan.presenca) out(`provocação: ${feito.ouvintes[plan.presenca.ouvinte]!.como} entrou na sala (presence track)`);
  let ruim = false;
  for (const o of feito.ouvintes) {
    const chegou = entregas(o.ouvido.mensagens);
    out(`evidência ${o.id}  ${o.como}  entrada: ${o.ouvido.entrou}${o.ouvido.postgres ? `, assinatura no banco: ${o.ouvido.postgres}` : ''}  →  ${chegou.length} entrega(s)  (${o.file})`);
    if (o.ouvido.erro) out(`  ${o.ouvido.erro}`);
    if (o.ev.canarios) out(`  canário(s) no que chegou: ${o.ev.canarios.join(', ')}`);
    for (const f of chegou.slice(0, 10)) out(`  ${f.t}s ${f.event} ${redact(JSON.stringify(f.payload)).slice(0, NA_TELA)}`);
    if (chegou.length > 10) out(`  … mais ${chegou.length - 10} (no arquivo)`);
    if (o.ouvido.entrou !== 'ok') {
      const motivo = o.ouvido.mensagens.find((m) => m.event === 'phx_reply' || m.event === 'system');
      if (motivo) out(`  resposta: ${redact(JSON.stringify(motivo.payload)).slice(0, NA_TELA)}`);
    }
    if (!o.ouvido.aberto) ruim = true;
  }
  if (!feito.provocacao && !plan.presenca) out('Sem provocação: só chegou o que mudou por conta própria na janela. Para a prova, provoque com --provocar-como (o req da dona, ou --presenca).');
  return ruim ? 1 : 0;
}

// ---------------------------------------------------------------------------------------------------------
// Refazer (o conserto refazer e o lab reteste)

/** A evidência é do canal? */
export const ehDoCanal = (ev: Pick<Evidence, 'request'> & { realtime?: unknown }): boolean => ev.request.method === 'WS' && Boolean(ev.realtime);

/**
 * Refaz o canal de uma evidência: o mesmo pedido (as mesmas contas ouvindo, a mesma provocação), uma vez só por
 * grupo. `ouvinte` devolve a evidência nova da mesma conta; `provocacao`, a evidência nova da provocação (na escrita
 * pelo canal, o ataque é a provocação). Controle e ataque do mesmo canal saem da mesma janela.
 */
export function refazedorDoCanal(fazer: (input: CanalInput) => Promise<CanalFeito>) {
  const feitos = new Map<string, Promise<CanalFeito>>();
  const rodar = (area: string, antes: Evidence, rotulo: string): Promise<CanalFeito> => {
    const rt = antes.realtime;
    if (!rt) return Promise.reject(new Error(`${antes.id} não é do canal`));
    const chave = `${area} ${rt.grupo}`;
    let feito = feitos.get(chave);
    if (!feito) {
      feito = fazer({ area, ...rt.pedido, rotulo });
      feitos.set(chave, feito);
    }
    return feito;
  };
  return {
    ouvinte: async (area: string, antes: Evidence, rotulo: string): Promise<{ id: string; ev: Omit<Evidence, 'id'> }> => {
      const f = await rodar(area, antes, rotulo);
      const meu = f.ouvintes.find((o) => o.como === antes.como);
      if (!meu) throw new Error(`o canal refeito não teve ${antes.como} ouvindo`);
      return { id: meu.id, ev: meu.ev };
    },
    provocacao: async (area: string, canalAntes: Evidence, rotulo: string): Promise<{ id: string; ev: Omit<Evidence, 'id'> }> => {
      const f = await rodar(area, canalAntes, rotulo);
      if (!f.provocacao) throw new Error('o canal refeito não teve provocação pelo req');
      return f.provocacao;
    },
  };
}

/** A evidência do canal que esta requisição provocou (na escrita pelo canal, o ataque é a provocação), entre as dadas. */
export function canalProvocadoPor(id: string, candidatas: ReadonlyArray<Evidence | undefined>): Evidence | undefined {
  return candidatas.find((e): e is Evidence => Boolean(e?.realtime && e.realtime.provocacao === id));
}
