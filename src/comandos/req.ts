// `ronda req`: toda requisição de PROVA passa por aqui. Ele não julga nada; GRAVA a evidência.
//
// No local, tudo é livre: ler, escrever, apagar, repetir, em qualquer tabela, função ou Edge Function. As travas:
//   - caminho, nunca URL: a base é sempre a API local do projeto (a porta do config.toml), conferida pela trava;
//   - quem manda é sem-login ou uma conta do cenário do perfil: nenhuma outra conta loga;
//   - antes de PATCH, PUT ou DELETE numa tabela filtrada por coluna=eq.valor, as linhas que o filtro pega são
//     lidas do banco (só leitura) e vão para a evidência, para dar para desfazer.
//
// A conta nova (o "qualquer um se cadastra"): {{email_novo}} gera um e-mail e uma senha que ninguém usou, e o
// envio que a cadastra a guarda em .ronda/dados/contas-novas.json; `--como nova` manda como ela (e a cadastra,
// se ainda não houver nenhuma). Se o Auth local pedir a confirmação do e-mail, o req a confirma pelo link da
// caixa local e grava isso numa evidência própria. A senha nunca vai para a evidência.
//
// O --arquivo sobe um arquivo como corpo binário (o Storage aceita assim), e a evidência guarda o nome, o
// tamanho, o tipo e o sha256; o conteúdo só se for texto curto.
import { createHash } from 'node:crypto';
import { basename, extname } from 'node:path';
import { CONTA_NOVA, cadastroJaEntrou, guardarContaNova, lerContasNovas, marcarConfirmacao, gerarContaNova, ultimaContaNova, type ContaNova } from '../contas-novas.ts';
import { esperarLinkDeConfirmacao } from '../correio.ts';
import { withReadOnly } from '../db.ts';
import { guardarEnviado, objetoDoStorage } from '../enviados.ts';
import { ARQUIVO_TEXTO_LIMITE, checkArea, keptHeaders, redact, storedBody, writeEvidence, BODY_LIMIT, type ArquivoEnviado, type Before, type Evidence } from '../evidencia.ts';
import { RefusedError } from '../guard.ts';
import { comExclusivo, esperarExclusivo } from '../exclusivo.ts';
import { canariosDeOutrasPistas, pistasNoBanco } from '../pista.ts';
import { apiRequest, type ApiRequest, type ApiResponse } from '../http.ts';
import { canariosNaResposta, marcadoresEm, preencher, valoresDasMarcas, type Cenario } from '../perfil.ts';
import { ContaNaoConfirmada, credentialsFor, forgetSession, parseSender, senderName, senderVariable, type Sender } from '../sessoes.ts';
import type { Contexto } from '../contexto.ts';
import { UsageError } from './uso.ts';

export const REQ_METHODS = ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'] as const;
export type ReqMethod = (typeof REQ_METHODS)[number];

/** Teto do --repetir (no local, só para não travar a máquina). */
export const MAX_REPEAT = 500;
/** Quantas linhas de "antes" vão para a evidência. */
export const MAX_BEFORE_ROWS = 200;
/** O maior --arquivo (o limite padrão do Storage local). */
export const MAX_ARQUIVO = 50 * 1024 * 1024;

/** O tipo pelo nome do arquivo, quando não vem um --header 'Content-Type: ...'. */
const TIPOS: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain',
  '.csv': 'text/csv',
  '.json': 'application/json',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.xml': 'application/xml',
  '.zip': 'application/zip',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

export function tipoDoArquivo(nome: string): string {
  return TIPOS[extname(nome).toLowerCase()] ?? 'application/octet-stream';
}

/** O resumo do arquivo para a evidência: nunca o conteúdo inteiro, a não ser texto curto. */
export function resumoDoArquivo(caminho: string, dados: Uint8Array, tipo: string): ArquivoEnviado {
  const resumo: ArquivoEnviado = {
    nome: basename(caminho),
    caminho,
    tipo,
    bytes: dados.byteLength,
    sha256: createHash('sha256').update(dados).digest('hex'),
  };
  if (dados.byteLength <= ARQUIVO_TEXTO_LIMITE) {
    try {
      const texto = new TextDecoder('utf-8', { fatal: true }).decode(dados);
      if (!/[\u0000-\u0008\u000e-\u001f]/.test(texto)) resumo.conteudo = texto;
    } catch {
      // binário: só o resumo
    }
  }
  return resumo;
}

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
  /** O --arquivo: o caminho como foi passado e os bytes. */
  arquivo?: { caminho: string; dados: Uint8Array };
}

/** O que o planReq precisa saber das contas novas: as que existem e como gerar outra (nos testes, fixo). */
export interface ContasNovasDoPlano {
  novas?: readonly ContaNova[];
  gerar?: () => { email: string; senha: string };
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
  /** {{email_novo}} no envio: a conta que ele cadastra. */
  contaNovaGerada?: { email: string; senha: string; /** O cadastro reusa uma conta nova gerada noutro envio. */ de?: ContaNova };
  /** A senha de conta nova que entrou no envio ({{senha_nova}} ou --como nova): sai da evidência. */
  senhaNova?: string;
  arquivo?: ArquivoEnviado;
  arquivoDados?: Uint8Array;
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
export function planReq(input: ReqInput, cenario: Cenario, contas: ContasNovasDoPlano = {}): ReqPlan {
  const novas = contas.novas ?? [];
  try {
    checkArea(input.area);
  } catch (err) {
    throw new UsageError((err as Error).message);
  }
  const method = input.method.toUpperCase() as ReqMethod;
  if (!REQ_METHODS.includes(method)) throw new UsageError(`método "${input.method}": use ${REQ_METHODS.join(', ')}.`);
  let sender: Sender;
  try {
    sender = parseSender(input.como, cenario, novas);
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
  // A conta nova: {{email_novo}} gera uma; {{email_nova}} e {{senha_nova}} são dela, ou da que manda, ou da última.
  let contaNovaGerada: ReqPlan['contaNovaGerada'];
  let senhaNova: string | undefined = sender.kind === 'nova' ? sender.conta.senha : undefined;
  if (usados.includes('email_novo')) {
    contaNovaGerada = (contas.gerar ?? gerarContaNova)();
    valores.email_novo = valores.email_nova = contaNovaGerada.email;
    valores.senha_nova = senhaNova = contaNovaGerada.senha;
  } else if (usados.includes('email_nova') || usados.includes('senha_nova')) {
    const base = sender.kind === 'nova' ? sender.conta : [...novas].reverse().find((c) => c.status >= 200 && c.status < 300);
    if (!base) throw new UsageError('ainda não há conta nova: {{email_nova}} e {{senha_nova}} são da última que o req gerou com {{email_novo}}.');
    valores.email_nova = base.email;
    valores.senha_nova = senhaNova = base.senha;
  }
  const desconhecidas = [...new Set(usados.filter((m) => !(m in valores)))];
  if (desconhecidas.length) {
    throw new UsageError(`marca desconhecida: ${desconhecidas.map((m) => `{{${m}}}`).join(', ')}. As marcas são as do cenário (.ronda/cenario.json), email_<conta> e as da conta nova (email_novo, email_nova, senha_nova).`);
  }
  let arquivo: ArquivoEnviado | undefined;
  if (input.arquivo) {
    if (input.body !== undefined) throw new UsageError('use --body ou --arquivo, não os dois.');
    if (!['POST', 'PUT', 'PATCH'].includes(method)) throw new UsageError('--arquivo vai com POST, PUT ou PATCH (subir ou trocar o arquivo).');
    if (input.arquivo.dados.byteLength > MAX_ARQUIVO) throw new UsageError(`--arquivo: ${input.arquivo.dados.byteLength} bytes passa do limite de ${MAX_ARQUIVO}.`);
    rawHeaders['content-type'] ??= tipoDoArquivo(input.arquivo.caminho);
    arquivo = resumoDoArquivo(input.arquivo.caminho, input.arquivo.dados, rawHeaders['content-type']);
  }
  const url = new URL(preencher(input.path, valores), 'http://127.0.0.1');
  const pathSent = url.pathname + url.search;
  const bodySent = input.body === undefined ? undefined : preencher(input.body, valores);
  // O cadastro com o e-mail de uma conta nova gerada noutro envio (o convite): passa a ser uma conta nova que
  // entra, mas o e-mail não é do atacante, e o req nunca o confirma pela caixa.
  if (!contaNovaGerada && method === 'POST' && /^\/auth\/v1\/signup(?:[?#]|$)/.test(pathSent) && bodySent && typeof bodySent === 'object') {
    const { email, password } = bodySent as { email?: unknown; password?: unknown };
    const conhecida = typeof email === 'string' ? novas.find((c) => c.email === email.toLowerCase()) : undefined;
    if (conhecida) contaNovaGerada = { email: conhecida.email, senha: typeof password === 'string' ? password : conhecida.senha, de: conhecida };
  }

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
    ...(contaNovaGerada ? { contaNovaGerada } : {}),
    ...(senhaNova ? { senhaNova } : {}),
    ...(arquivo && input.arquivo ? { arquivo, arquivoDados: input.arquivo.dados } : {}),
  };
}

const shellQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** O curl da evidência, com as variáveis no lugar das chaves (ANON_KEY e TOKEN_<CONTA>, do comando token). */
export function curlOf(apiOrigin: string, plan: Pick<ReqPlan, 'method' | 'pathSent' | 'bodySent' | 'headers' | 'sender' | 'arquivo'>): string {
  const parts = ['curl -s -i'];
  if (plan.method !== 'GET') parts.push(`-X ${plan.method}`);
  parts.push(shellQuote(`${apiOrigin}${plan.pathSent}`));
  parts.push(`-H "apikey: $ANON_KEY"`, `-H "Authorization: Bearer $${senderVariable(plan.sender)}"`);
  for (const [k, v] of Object.entries(plan.headers)) parts.push(`-H ${shellQuote(`${k}: ${v}`)}`);
  if (plan.arquivo) parts.push(`--data-binary ${shellQuote(`@${plan.arquivo.caminho}`)}`);
  else if (plan.bodySent !== undefined) {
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
  /** O que o req mandou antes, sozinho, para este envio sair: o cadastro e a confirmação da conta nova. */
  antes?: SentReq[];
}

/** Tira a senha da conta nova de todo lugar da evidência (o corpo, o curl, a resposta). */
function semSenha<T>(value: T, senha: string | undefined): T {
  if (!senha) return value;
  return JSON.parse(JSON.stringify(value).split(senha).join('<senha apagada>')) as T;
}

/** Cadastra uma conta nova pelo /auth/v1/signup local, numa evidência própria. */
async function cadastrarContaNova(ctx: Contexto, area: string): Promise<SentReq> {
  return sendReq(ctx, {
    area,
    como: 'sem-login',
    method: 'POST',
    path: '/auth/v1/signup',
    body: { email: '{{email_novo}}', password: '{{senha_nova}}' },
    rotulo: 'cadastro da conta nova',
  });
}

/**
 * A conta nova não entra porque o Auth local pede a confirmação: segue o link que chegou à caixa local (o atacante
 * do cadastro público é dono do e-mail), numa evidência própria. Sem o e-mail, recusa dizendo isso.
 */
async function confirmarContaNova(ctx: Contexto, area: string, conta: ContaNova): Promise<SentReq> {
  if (conta.confirmavel === false) {
    throw new Error(
      `a conta nova ${conta.email} ficou sem confirmar, e o req não a confirma: o e-mail dela veio de outro envio (o convite), ` +
        'não é do atacante. Ela não entra enquanto o Auth local pedir a confirmação: isso já é a resposta do ataque.',
    );
  }
  const link = await esperarLinkDeConfirmacao(ctx.projeto.emailUrl, conta.email);
  if (!link) {
    throw new Error(
      `a conta nova ${conta.email} ficou sem confirmar: o Auth local pede confirmação e o e-mail não chegou à caixa local ` +
        `(${ctx.projeto.emailUrl.host}). Para provar o que a conta sem confirmar faz, use o login dela sem-login com {{email_nova}} e {{senha_nova}} (veja email-sem-confirmacao).`,
    );
  }
  const sent = await sendReq(ctx, { area, como: 'sem-login', method: 'GET', path: link, rotulo: 'confirmação da conta nova pelo e-mail local' });
  const location = sent.first.headers.get('location') ?? '';
  if (sent.first.status >= 400 || /[#?&]error/.test(location)) {
    throw new Error(`a confirmação da conta nova ${conta.email} pelo link da caixa local foi recusada (evidência ${sent.id}, HTTP ${sent.first.status}).`);
  }
  marcarConfirmacao(conta.email, `pelo e-mail local (evidência ${sent.id})`, { file: ctx.dirs.contasNovas, locksDir: ctx.dirs.travas });
  return sent;
}

/** Manda e grava a evidência, sem imprimir nada. */
export async function sendReq(ctx: Contexto, input: ReqInput): Promise<SentReq> {
  // Outra pista com o exclusivo (a configuração do Auth, o lote, o conserto): espera ela soltar.
  await esperarExclusivo(ctx.projeto.dadosDir, ctx.pista);
  const cenario = ctx.cenario();
  const { projeto, dirs } = ctx;
  const antes: SentReq[] = [];
  const contasNovas = { file: dirs.contasNovas, locksDir: dirs.travas };
  // --como nova sem conta nova nenhuma: cadastra uma antes, numa evidência própria.
  if (input.como.trim().toLowerCase() === CONTA_NOVA && !ultimaContaNova(lerContasNovas(dirs.contasNovas))) {
    const cadastro = await cadastrarContaNova(ctx, input.area);
    antes.push(cadastro);
    if (cadastro.first.status >= 300) {
      throw new Error(`o cadastro da conta nova foi recusado (evidência ${cadastro.id}, HTTP ${cadastro.first.status}): o projeto deixa se cadastrar pelo /auth/v1/signup?`);
    }
  }
  let plan = planReq(input, cenario, { novas: lerContasNovas(dirs.contasNovas) });
  const sessions = { file: dirs.sessoes, locksDir: dirs.travas };
  const before = plan.rowFilter ? await rowsBefore(projeto.dbUrl, plan.rowFilter) : undefined;
  if (plan.sessaoNova && plan.sender.kind !== 'anon') forgetSession(plan.sender.conta.email, sessions);
  const anon = ctx.anon();
  let token: string;
  try {
    ({ token } = await credentialsFor(projeto.apiUrl, anon, plan.sender, cenario.senha, sessions));
  } catch (err) {
    if (!(err instanceof ContaNaoConfirmada) || plan.sender.kind !== 'nova') throw err;
    antes.push(await confirmarContaNova(ctx, input.area, plan.sender.conta));
    plan = planReq(input, cenario, { novas: lerContasNovas(dirs.contasNovas) });
    ({ token } = await credentialsFor(projeto.apiUrl, anon, plan.sender, cenario.senha, sessions));
  }

  const date = new Date().toISOString();
  const req: ApiRequest = {
    method: plan.method,
    path: plan.pathSent,
    apiKey: anon,
    token,
    headers: plan.headers,
    ...(plan.arquivoDados ? { rawBody: plan.arquivoDados } : { body: plan.bodySent }),
  };
  const responses: ApiResponse[] = [];
  const mandar = async () => {
    if (plan.parallel) responses.push(...(await Promise.all(Array.from({ length: plan.times }, () => apiRequest(projeto.apiUrl, req)))));
    else for (let i = 0; i < plan.times; i++) responses.push(await apiRequest(projeto.apiUrl, req));
  };
  // O lote é do projeto inteiro: o limite de tentativas do Auth é por endereço, e todas as pistas mandam do mesmo
  // 127.0.0.1. Enquanto ele manda, a pista fica com o exclusivo e as outras esperam.
  if (plan.times > 1) await comExclusivo(ctx.projeto.dadosDir, dirs.travas, ctx.pista, `req --repetir (pista ${ctx.pista})`, mandar);
  else await mandar();
  const first = responses[0]!;

  let repeat: Evidence['repeat'];
  if (plan.times > 1) {
    const statuses = responses.map((r) => r.status);
    const counts: Record<string, number> = {};
    for (const s of statuses) counts[s] = (counts[s] ?? 0) + 1;
    repeat = { times: plan.times, parallel: plan.parallel, statuses, counts, distinctBodies: new Set(responses.map((r) => redact(r.text))).size };
  }
  const canarios = canariosNaResposta(cenario, first.text);
  const outrasPistas = canariosDeOutrasPistas(ctx.lab?.dev ?? projeto, ctx.pista, first.text, pistasNoBanco(ctx.projeto.dadosDir));
  let contaNova: Evidence['contaNova'];
  if (plan.contaNovaGerada) contaNova = { email: plan.contaNovaGerada.email, uso: 'cadastrada neste envio' };
  else if (plan.sender.kind === 'nova') contaNova = { email: plan.sender.conta.email, uso: 'mandou', confirmacao: plan.sender.conta.confirmacao };
  const ev: Omit<Evidence, 'id'> = semSenha(
    {
      area: plan.area,
      date,
      como: senderName(plan.sender),
      pista: ctx.pista,
      rotulo: plan.rotulo,
      writes: plan.writes,
      request: {
        method: plan.method,
        path: plan.path,
        ...(plan.body !== undefined ? { body: plan.body } : {}),
        pathSent: plan.pathSent,
        ...(plan.bodySent !== undefined ? { bodySent: plan.bodySent } : {}),
        ...(Object.keys(plan.headers).length ? { headers: plan.headers } : {}),
        ...(plan.arquivo ? { arquivo: plan.arquivo } : {}),
      },
      ...(contaNova ? { contaNova } : {}),
      ...(before ? { before } : {}),
      response: {
        status: first.status,
        headers: keptHeaders(first.headers),
        body: storedBody(first.text),
        bodyLength: first.text.length,
        cut: redact(first.text).length > BODY_LIMIT,
      },
      ...(canarios.length ? { canarios } : {}),
      ...(outrasPistas.length ? { outrasPistas } : {}),
      ...(repeat ? { repeat } : {}),
      curl: curlOf(projeto.apiUrl.origin, plan),
    },
    plan.senhaNova,
  );
  const { id, file } = writeEvidence(ev, dirs.evidencias, dirs.travas);

  if (plan.contaNovaGerada) {
    const peloCadastro = /^\/auth\/v1\/signup(?:[?#]|$)/.test(plan.pathSent);
    const ok = first.status >= 200 && first.status < 300;
    const { email, senha, de } = plan.contaNovaGerada;
    guardarContaNova(
      {
        email,
        senha,
        criada: date,
        area: plan.area,
        evidencia: id,
        status: first.status,
        peloCadastro,
        // Só o e-mail gerado no próprio cadastro é do atacante; o que veio de outro envio (o convite), não.
        confirmavel: de ? de.peloCadastro && de.confirmavel !== false : peloCadastro,
        confirmacao: !ok ? 'cadastro recusado' : !peloCadastro ? 'não se sabe (não foi pelo /auth/v1/signup)' : cadastroJaEntrou(first.text) ? 'não exigida' : 'pendente',
      },
      contasNovas,
    );
  }
  const objeto = plan.arquivo && first.status >= 200 && first.status < 300 ? objetoDoStorage(plan.pathSent) : undefined;
  if (objeto && plan.sender.kind !== 'anon') {
    guardarEnviado(
      { caminho: objeto, como: plan.sender.kind === 'nova' ? plan.sender.conta.email : plan.sender.conta.apelido, area: plan.area, evidencia: id },
      { file: dirs.enviados, locksDir: dirs.travas },
    );
  }
  return { plan, id, file, ev, first, ...(antes.length ? { antes } : {}) };
}

/** Quanto do corpo da resposta aparece na tela (o arquivo guarda até BODY_LIMIT). */
const PRINT_LIMIT = 4000;

export async function runReq(ctx: Contexto, input: ReqInput, out: (t: string) => void = console.log): Promise<number> {
  const { plan, id, file, ev, first, antes } = await sendReq(ctx, input);
  for (const a of antes ?? []) {
    out(`evidência ${a.id}  (${a.ev.rotulo}, antes deste envio)  →  ${a.ev.como}  ${a.plan.method} ${redact(a.ev.request.pathSent)}  →  HTTP ${a.first.status}`);
    if (a.ev.contaNova) out(`  conta nova: ${a.ev.contaNova.email}`);
  }
  out(`evidência ${id}  →  ${ctx.projeto.apiUrl.host}${ctx.lab ? ` (laboratório do ar, commit ${ctx.lab.estado.curto})` : ''}${ctx.pista === 1 ? '' : `  [pista ${ctx.pista}]`}  (${file})`);
  out(`${ev.como}  ${plan.method} ${redact(ev.request.pathSent)}  →  HTTP ${first.status}`);
  if (ev.contaNova?.uso === 'cadastrada neste envio') {
    const nova = lerContasNovas(ctx.dirs.contasNovas).find((c) => c.email === ev.contaNova!.email);
    out(`  conta nova: ${ev.contaNova.email} (confirmação: ${nova?.confirmacao ?? '?'}); a senha fica em .ronda/dados/contas-novas.json.`);
    if (nova?.peloCadastro && first.status < 300) out('  Mande como ela com --como nova; {{email_nova}} e {{senha_nova}} são dela.');
  } else if (ev.contaNova) {
    out(`  conta nova: ${ev.contaNova.email} (confirmação: ${ev.contaNova.confirmacao ?? '?'})`);
  }
  if (ev.request.arquivo) out(`  arquivo: ${ev.request.arquivo.nome}, ${ev.request.arquivo.bytes} bytes, ${ev.request.arquivo.tipo}`);
  if (ev.canarios) out(`  canário(s) na resposta: ${ev.canarios.join(', ')}`);
  for (const o of ev.outrasPistas ?? []) {
    out(`  canário(s) da pista ${o.pista} na resposta: ${o.textos.join(', ')} (a leitura alcança o cenário de outra pista; quem prova é o canário desta pista, a ${ctx.pista}. Se é a dona lendo o próprio dado, as pistas se cruzaram: diga no relatório)`);
  }
  if (ev.before?.note) out(`  antes: ${ev.before.note}`);
  else if (ev.before) out(`  antes: ${ev.before.rows.length}${ev.before.cut ? '+' : ''} linha(s) de ${ev.before.table} guardadas na evidência (para desfazer)`);
  else if (['PATCH', 'PUT', 'DELETE'].includes(plan.method) && plan.pathSent.startsWith('/rest/v1/')) {
    out('  antes: não guardado (o filtro não é só coluna=eq.valor); para desfazer, leia antes pelo req');
  }
  if (ev.repeat) {
    out(`  ${ev.repeat.times} envios${ev.repeat.parallel ? ' em paralelo' : ''}: ${Object.entries(ev.repeat.counts).map(([s, n]) => `${n}× HTTP ${s}`).join(', ')}; ${ev.repeat.distinctBodies} corpo(s) diferente(s)`);
  }
  const shown = semSenha(redact(first.text), plan.senhaNova);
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

