// `ronda req`: toda requisição de PROVA passa por aqui. Ele não julga nada; GRAVA a evidência.
//
// No local, tudo é livre: ler, escrever, apagar, repetir, em qualquer tabela, função ou Edge Function. As travas:
//   - caminho, nunca URL: a base é sempre a API local do projeto (a porta do config.toml), conferida pela trava;
//   - quem manda é sem-login ou uma conta do cenário do perfil: nenhuma outra conta loga;
//   - antes de PATCH, PUT ou DELETE numa tabela filtrada por coluna=eq.valor, as linhas que o filtro pega são
//     lidas do banco (só leitura) e vão para a evidência, para dar para desfazer.
import { withReadOnly } from '../db.ts';
import { checkArea, keptHeaders, redact, storedBody, writeEvidence, BODY_LIMIT, type Before, type Evidence } from '../evidencia.ts';
import { RefusedError } from '../guard.ts';
import { apiRequest, type ApiRequest, type ApiResponse } from '../http.ts';
import { canariosNaResposta, marcadoresEm, preencher, valoresDasMarcas, type Cenario } from '../perfil.ts';
import { credentialsFor, forgetSession, parseSender, senderName, senderVariable, type Sender } from '../sessoes.ts';
import type { Contexto } from '../contexto.ts';
import { UsageError } from './uso.ts';

export const REQ_METHODS = ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'] as const;
export type ReqMethod = (typeof REQ_METHODS)[number];

/** Teto do --repetir (no local, só para não travar a máquina). */
export const MAX_REPEAT = 500;
/** Quantas linhas de "antes" vão para a evidência. */
export const MAX_BEFORE_ROWS = 200;

const IDENT = /^[a-z_][a-z0-9_]*$/;
/** Parâmetros de uma escrita no PostgREST que não são filtro. */
const NOT_FILTERS = new Set(['select', 'columns', 'order', 'limit', 'on_conflict']);
/** Os cabeçalhos que são do --como (a chave e o token) ou do destino: não se passam à mão. */
const SENDER_HEADERS = new Set(['apikey', 'authorization', 'host']);

export interface ReqInput {
  area: string;
  como: string;
  method: string;
  path: string;
  body?: unknown;
  /** Cada um "Nome: valor". */
  headers?: string[];
  repetir?: number;
  paralelo?: boolean;
  rotulo?: string;
  /** Esquece o login guardado de quem manda e entra de novo antes de mandar. */
  sessaoNova?: boolean;
}

export interface ReqPlan {
  area: string;
  sender: Sender;
  method: ReqMethod;
  path: string;
  body?: unknown;
  pathSent: string;
  bodySent?: unknown;
  headers: Record<string, string>;
  writes: boolean;
  /** Escrita numa tabela com filtros coluna=eq.valor: de onde ler as linhas antes. */
  rowFilter?: { table: string; filters: Array<[string, string]> };
  times: number;
  parallel: boolean;
  rotulo: string;
  sessaoNova?: boolean;
}

/** O objeto do caminho: a função, a tabela, a Edge Function ou o endpoint do Auth. */
export function targetOf(path: string): string {
  const auth = path.match(/^\/auth\/v1\/([^?#]+)/);
  if (auth) return `auth-${auth[1]}`;
  const m = path.match(/^\/(?:rest\/v1\/(?:rpc\/)?|functions\/v1\/|storage\/v1\/|realtime\/v1\/)([^?#]+)/);
  return m ? decodeURIComponent(m[1]!) : path;
}

/** A requisição escreve? Todo método que não é GET, todo o Auth e toda Edge Function. */
export function requestWrites(method: string, path: string): boolean {
  return method !== 'GET' || /^\/(auth|functions)\/v1\//.test(path);
}

/** O --header: "Nome: valor", sem a chave, o token nem o host (são do --como). */
export function parseHeaders(raw: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const h of raw) {
    const m = /^([A-Za-z0-9-]+)\s*:\s*(.*)$/.exec(h.trim());
    if (!m) throw new UsageError(`--header "${h}": use "Nome: valor".`);
    const name = m[1]!.toLowerCase();
    if (SENDER_HEADERS.has(name)) throw new UsageError(`o cabeçalho ${m[1]} é do --como (a chave e o login): use --como.`);
    out[name] = m[2]!.trim();
  }
  return out;
}

/** Para PATCH, PUT e DELETE numa tabela, filtrada só por "coluna=eq.valor": de onde ler o "antes". */
export function writeFilter(method: ReqMethod, pathSent: string): ReqPlan['rowFilter'] {
  if (!['PATCH', 'PUT', 'DELETE'].includes(method)) return undefined;
  const url = new URL(pathSent, 'http://local');
  const table = url.pathname.match(/^\/rest\/v1\/([^/]+)$/)?.[1];
  if (!table || table === 'rpc' || !IDENT.test(table)) return undefined;
  const filters: Array<[string, string]> = [];
  for (const [key, value] of url.searchParams) {
    if (NOT_FILTERS.has(key)) continue;
    const eq = /^eq\.(.+)$/.exec(value);
    if (!IDENT.test(key) || !eq) return undefined; // filtro que não dá para repetir em SQL simples: sem "antes"
    filters.push([key, eq[1]!]);
  }
  return { table, filters };
}

/** Prepara o envio: marcas, caminho, cabeçalhos. Recusa URL no lugar do caminho e marca desconhecida. */
export function planReq(input: ReqInput, cenario: Cenario): ReqPlan {
  try {
    checkArea(input.area);
  } catch (err) {
    throw new UsageError((err as Error).message);
  }
  const method = input.method.toUpperCase() as ReqMethod;
  if (!REQ_METHODS.includes(method)) throw new UsageError(`método "${input.method}": use ${REQ_METHODS.join(', ')}.`);
  let sender: Sender;
  try {
    sender = parseSender(input.como, cenario);
  } catch (err) {
    throw new UsageError((err as Error).message);
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(input.path) || input.path.startsWith('//') || input.path.startsWith('/\\')) {
    throw new RefusedError('o req recebe o caminho, nunca a URL (ex.: /rest/v1/tarefas?select=*). A base é sempre a API local do projeto.');
  }
  if (!input.path.startsWith('/')) throw new UsageError(`o caminho precisa começar com "/": ${input.path}`);
  const rawHeaders = parseHeaders(input.headers ?? []);
  const valores = valoresDasMarcas(cenario);
  const usados = marcadoresEm([input.path, input.body, Object.values(rawHeaders)]);
  const desconhecidas = [...new Set(usados.filter((m) => !(m in valores)))];
  if (desconhecidas.length) {
    throw new UsageError(`marca desconhecida: ${desconhecidas.map((m) => `{{${m}}}`).join(', ')}. As marcas são as do cenário (.ronda/cenario.json) e email_<conta>.`);
  }
  const url = new URL(preencher(input.path, valores), 'http://127.0.0.1');
  const pathSent = url.pathname + url.search;
  const bodySent = input.body === undefined ? undefined : preencher(input.body, valores);

  let times = 1;
  if (input.repetir !== undefined) {
    if (!Number.isInteger(input.repetir) || input.repetir < 2 || input.repetir > MAX_REPEAT) throw new UsageError(`--repetir vai de 2 a ${MAX_REPEAT}.`);
    times = input.repetir;
  }
  if (input.paralelo && times === 1) throw new UsageError('--paralelo precisa de --repetir N.');
  const rowFilter = writeFilter(method, pathSent);
  return {
    area: input.area,
    sender,
    method,
    path: input.path,
    ...(input.body !== undefined ? { body: input.body, bodySent } : {}),
    pathSent,
    headers: preencher(rawHeaders, valores),
    writes: requestWrites(method, pathSent),
    ...(rowFilter ? { rowFilter } : {}),
    times,
    parallel: Boolean(input.paralelo),
    rotulo: input.rotulo?.trim() || `${senderName(sender)} ${method} ${targetOf(pathSent)}`,
    ...(input.sessaoNova ? { sessaoNova: true } : {}),
  };
}

const shellQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** O curl da evidência, com as variáveis no lugar das chaves (ANON_KEY e TOKEN_<CONTA>, do comando token). */
export function curlOf(apiOrigin: string, plan: Pick<ReqPlan, 'method' | 'pathSent' | 'bodySent' | 'headers' | 'sender'>): string {
  const parts = ['curl -s -i'];
  if (plan.method !== 'GET') parts.push(`-X ${plan.method}`);
  parts.push(shellQuote(`${apiOrigin}${plan.pathSent}`));
  parts.push(`-H "apikey: $ANON_KEY"`, `-H "Authorization: Bearer $${senderVariable(plan.sender)}"`);
  for (const [k, v] of Object.entries(plan.headers)) parts.push(`-H ${shellQuote(`${k}: ${v}`)}`);
  if (plan.bodySent !== undefined) {
    if (!plan.headers['content-type']) parts.push(`-H 'content-type: application/json'`);
    parts.push(`-d ${shellQuote(JSON.stringify(plan.bodySent))}`);
  }
  return parts.join(' ');
}

const quoteIdent = (name: string) => `"${name}"`;

/** As linhas que a escrita vai pegar, lidas do banco (só leitura), para dar para desfazer. Nunca recusa. */
export async function rowsBefore(dbUrl: URL, filter: NonNullable<ReqPlan['rowFilter']>): Promise<Before> {
  const where = filter.filters.length ? `where ${filter.filters.map(([col], i) => `${quoteIdent(col)}::text = $${i + 1}`).join(' and ')}` : '';
  const sql = `select * from public.${quoteIdent(filter.table)} ${where} limit ${MAX_BEFORE_ROWS + 1}`;
  try {
    const rows = await withReadOnly(dbUrl, async (c) => (await c.query(sql, filter.filters.map(([, v]) => v))).rows);
    return { table: filter.table, rows: rows.slice(0, MAX_BEFORE_ROWS), ...(rows.length > MAX_BEFORE_ROWS ? { cut: true } : {}) };
  } catch (err) {
    return { table: filter.table, rows: [], note: `não deu para ler o "antes" (${(err as Error).message})` };
  }
}

/** O que o `req` mandou e gravou. */
export interface SentReq {
  plan: ReqPlan;
  id: string;
  file: string;
  ev: Omit<Evidence, 'id'>;
  first: ApiResponse;
}

/** Manda e grava a evidência, sem imprimir nada. */
export async function sendReq(ctx: Contexto, input: ReqInput): Promise<SentReq> {
  const cenario = ctx.cenario();
  const plan = planReq(input, cenario);
  const { projeto, dirs } = ctx;
  const sessions = { file: dirs.sessoes, locksDir: dirs.travas };
  const before = plan.rowFilter ? await rowsBefore(projeto.dbUrl, plan.rowFilter) : undefined;
  if (plan.sessaoNova && plan.sender.kind === 'user') forgetSession(plan.sender.conta.email, sessions);
  const anon = ctx.anon();
  const { token } = await credentialsFor(projeto.apiUrl, anon, plan.sender, cenario.senha, sessions);

  const date = new Date().toISOString();
  const req: ApiRequest = { method: plan.method, path: plan.pathSent, apiKey: anon, token, body: plan.bodySent, headers: plan.headers };
  const responses: ApiResponse[] = [];
  if (plan.parallel) responses.push(...(await Promise.all(Array.from({ length: plan.times }, () => apiRequest(projeto.apiUrl, req)))));
  else for (let i = 0; i < plan.times; i++) responses.push(await apiRequest(projeto.apiUrl, req));
  const first = responses[0]!;

  let repeat: Evidence['repeat'];
  if (plan.times > 1) {
    const statuses = responses.map((r) => r.status);
    const counts: Record<string, number> = {};
    for (const s of statuses) counts[s] = (counts[s] ?? 0) + 1;
    repeat = { times: plan.times, parallel: plan.parallel, statuses, counts, distinctBodies: new Set(responses.map((r) => redact(r.text))).size };
  }
  const canarios = canariosNaResposta(cenario, first.text);
  const ev: Omit<Evidence, 'id'> = {
    area: plan.area,
    date,
    como: senderName(plan.sender),
    rotulo: plan.rotulo,
    writes: plan.writes,
    request: {
      method: plan.method,
      path: plan.path,
      ...(plan.body !== undefined ? { body: plan.body } : {}),
      pathSent: plan.pathSent,
      ...(plan.bodySent !== undefined ? { bodySent: plan.bodySent } : {}),
      ...(Object.keys(plan.headers).length ? { headers: plan.headers } : {}),
    },
    ...(before ? { before } : {}),
    response: {
      status: first.status,
      headers: keptHeaders(first.headers),
      body: storedBody(first.text),
      bodyLength: first.text.length,
      cut: redact(first.text).length > BODY_LIMIT,
    },
    ...(canarios.length ? { canarios } : {}),
    ...(repeat ? { repeat } : {}),
    curl: curlOf(projeto.apiUrl.origin, plan),
  };
  const { id, file } = writeEvidence(ev, dirs.evidencias, dirs.travas);
  return { plan, id, file, ev, first };
}

/** Quanto do corpo da resposta aparece na tela (o arquivo guarda até BODY_LIMIT). */
const PRINT_LIMIT = 4000;

export async function runReq(ctx: Contexto, input: ReqInput, out: (t: string) => void = console.log): Promise<number> {
  const { plan, id, file, ev, first } = await sendReq(ctx, input);
  out(`evidência ${id}  →  ${ctx.projeto.apiUrl.host}  (${file})`);
  out(`${ev.como}  ${plan.method} ${plan.pathSent}  →  HTTP ${first.status}`);
  if (ev.canarios) out(`  canário(s) na resposta: ${ev.canarios.join(', ')}`);
  if (ev.before?.note) out(`  antes: ${ev.before.note}`);
  else if (ev.before) out(`  antes: ${ev.before.rows.length}${ev.before.cut ? '+' : ''} linha(s) de ${ev.before.table} guardadas na evidência (para desfazer)`);
  else if (['PATCH', 'PUT', 'DELETE'].includes(plan.method) && plan.pathSent.startsWith('/rest/v1/')) {
    out('  antes: não guardado (o filtro não é só coluna=eq.valor); para desfazer, leia antes pelo req');
  }
  if (ev.repeat) {
    out(`  ${ev.repeat.times} envios${ev.repeat.parallel ? ' em paralelo' : ''}: ${Object.entries(ev.repeat.counts).map(([s, n]) => `${n}× HTTP ${s}`).join(', ')}; ${ev.repeat.distinctBodies} corpo(s) diferente(s)`);
  }
  const shown = redact(first.text);
  out(shown.length > PRINT_LIMIT ? `${shown.slice(0, PRINT_LIMIT)}\n…(na tela, ${PRINT_LIMIT} de ${shown.length} caracteres; o arquivo tem mais)` : shown);
  return 0;
}

/**
 * No Windows, o Git Bash troca um argumento que começa com "/" por um caminho de disco:
 * "/auth/v1/user" chega como "C:/Program Files/Git/auth/v1/user". Desfaz só esse caso (o caminho continua
 * passando por todas as travas de planReq).
 */
export function undoGitBashPath(path: string, platform = process.platform): string {
  if (platform !== 'win32') return path;
  const m = /^[A-Za-z]:[\\/](?:.*[\\/])?((?:rest|auth|functions|storage|realtime)\/v1\/.*)$/.exec(path);
  return m ? `/${m[1]}` : path;
}

/** O corpo do --body (texto JSON). */
export function parseBody(text: string | undefined, origem = '--body'): unknown {
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    throw new UsageError(`o corpo (${origem}) não é JSON válido.`);
  }
}

