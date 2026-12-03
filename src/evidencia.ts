// A evidência: cada requisição que o `req` manda vira um arquivo em
//   <projeto>/.ronda/dados/evidencias/<área>/<AAAA-MM-DD>/<NNN>-<rotulo>.json
// com quem mandou, o pedido (com as marcas e já preenchido), a resposta, as linhas de antes de cada escrita e
// o curl pronto para refazer no terminal. O id dela é "<AAAA-MM-DD>/<NNN>", e é por ele que a rodada e o
// relatório a citam. Sem evidência gravada, nada vira vazou nem protegido.
//
// Token nunca vai para o arquivo: nem o do pedido (o curl usa $ANON_KEY e $TOKEN_<CONTA>), nem o que vier na
// resposta (um login devolve access_token e refresh_token), nem senha num campo JSON.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { withLock } from './lock.ts';

/** Até onde o corpo da resposta vai para o arquivo (o resto é cortado, e a evidência diz que cortou). */
export const BODY_LIMIT = 20_000;
/** Os cabeçalhos da resposta que ajudam a julgar; o resto (cookies, servidor...) não vai. */
export const KEPT_HEADERS = ['content-type', 'content-range', 'location', 'preference-applied', 'retry-after', 'x-ratelimit-limit', 'x-ratelimit-remaining', 'www-authenticate'];

export interface ArquivoEnviado {
  nome: string;
  /** O caminho como foi passado no --arquivo. */
  caminho: string;
  tipo: string;
  bytes: number;
  sha256: string;
  /** Só quando é texto de até ARQUIVO_TEXTO_LIMITE bytes; arquivo maior ou binário nunca vai inteiro. */
  conteudo?: string;
}

/** Um campo do formulário multipart: o texto que foi, ou o resumo do arquivo. */
export type CampoEnviado = { nome: string; valor: string } | { nome: string; arquivo: ArquivoEnviado };

/** Um envio do lote, quando cada um leva valores novos. */
export interface EnvioDoLote {
  /** O número do envio ({{n}}), de 1 a N. */
  n: number;
  status: number;
  pathSent: string;
  bodySent?: unknown;
  headers?: Record<string, string>;
  campos?: CampoEnviado[];
  /** O e-mail que o {{email_novo}} gerou para este envio. */
  contaNova?: string;
}

/** Até quantos bytes um arquivo de texto vai inteiro para a evidência. */
export const ARQUIVO_TEXTO_LIMITE = 2_000;

export interface Before {
  table: string;
  rows: unknown[];
  /** O filtro pegava mais linhas que o limite: só as primeiras foram guardadas. */
  cut?: boolean;
  /** Não deu para ler: o motivo. */
  note?: string;
}

export interface Evidence {
  /** "<AAAA-MM-DD>/<NNN>" */
  id: string;
  area: string;
  /** Data e hora ISO do envio. */
  date: string;
  /** Quem mandou: sem-login ou o apelido da conta do cenário. */
  como: string;
  /** A pista do cenário em que foi mandada (src/pista.ts): as contas e as marcas são as dela. Sem ela, a 1. */
  pista?: number;
  rotulo: string;
  /** O pedido escreve (não é GET, ou é Auth ou Edge Function)? */
  writes: boolean;
  request: {
    method: string;
    /** Como foi escrito, com as marcas. */
    path: string;
    body?: unknown;
    /** O que foi de fato. */
    pathSent: string;
    bodySent?: unknown;
    headers?: Record<string, string>;
    /** Com --arquivo: o que subiu (o conteúdo só se for texto curto). */
    arquivo?: ArquivoEnviado;
    /** Com --campo: o formulário multipart que foi, campo a campo (o arquivo, pelo resumo com o sha256). */
    campos?: CampoEnviado[];
    /** Com --autorizacao: o nome do Authorization próprio do cenário (o valor nunca vai para o arquivo). */
    autorizacao?: string;
  };
  /** O alvo fala com serviço de fora (a Edge, a função do banco ou o gatilho da tabela): os hosts. */
  servicosDeFora?: { hosts: string[]; deTeste?: string[]; doPerfil?: string[]; nota?: string };
  /** O lote para um alvo que fala com fora: a aprovação do dia que o deixou rodar. */
  aprovacao?: { por: string; dia: string; vezes: number };
  /** O alvo é do Auth: o limite de tentativas que vale no local (do config.toml, ou o padrão do Supabase). */
  limiteDoAuth?: string;
  /** A conta nova do envio: a que ele cadastrou ({{email_novo}}) ou a que mandou (--como nova). */
  contaNova?: { email: string; uso: 'cadastrada neste envio' | 'mandou'; confirmacao?: string };
  /** Antes de escrever: as linhas que o filtro pegava, lidas do banco (só leitura), para desfazer. */
  before?: Before;
  response: {
    status: number;
    headers: Record<string, string>;
    body: string;
    /** Tamanho do corpo inteiro, antes do corte. */
    bodyLength: number;
    cut: boolean;
  };
  /** Os canários do cenário que vieram na resposta (ajuda a ler; não é veredito). */
  canarios?: string[];
  /** Os canários de OUTRAS pistas na resposta: a leitura alcança o cenário de outra pista (no controle, é colisão). */
  outrasPistas?: Array<{ pista: number; textos: string[] }>;
  /** Só com --repetir: o status de cada tentativa e a contagem. */
  repeat?: {
    times: number;
    parallel: boolean;
    statuses: number[];
    counts: Record<string, number>;
    distinctBodies: number;
    /** Com {{n}} ou {{email_novo}}: o que foi de fato em cada envio (o número, o status e o que mudou). */
    envios?: EnvioDoLote[];
    /** As respostas diferentes (status e corpo, fora id, data e e-mail gerado), com os envios de cada uma: a recusa também é prova. */
    variantes?: Array<{ status: number; vezes: number; envios: number[]; body: string }>;
  };
  /** Só no `canal` (o Realtime, por WebSocket): a entrada, o que chegou e o pedido para refazer. */
  realtime?: EvidenciaDoCanal;
  curl: string;
}

/** O que a evidência do `canal` guarda além do pedido e da resposta. */
export interface EvidenciaDoCanal {
  /** As contas que ouviram juntas, na mesma janela, têm o mesmo grupo. */
  grupo: string;
  /** O tópico do Phoenix: "realtime:<nome>". */
  canal: string;
  privado: boolean;
  /** O que o Realtime respondeu à entrada no canal. */
  entrou: 'ok' | 'erro' | 'sem resposta';
  /** Na tabela: a assinatura no banco (o "Subscribed to PostgreSQL"). */
  postgres?: 'ok' | 'erro' | 'sem resposta';
  segundos: number;
  /** Quantas mudanças, recados ou presenças chegaram a esta conta. */
  entregas: number;
  /** Todas as contas que ouviram juntas. */
  ouvintes: string[];
  /** A evidência do `req` que provocou a mudança no meio da janela. */
  provocacao?: string;
  /** Esta conta entrou na sala (presence track) para provocar. */
  presenca?: boolean;
  /** O pedido, com as marcas, para refazer o canal inteiro (as mesmas contas, a mesma provocação). */
  pedido: import('./comandos/canal.ts').CanalPedido;
}

const JWT = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+/g;
/** As chaves novas do Supabase (sb_publishable_…, sb_secret_…): nem a pública vai para o arquivo. */
const SB_KEY = /\bsb_(?:publishable|secret)_[A-Za-z0-9_-]{8,}/g;
const SECRET_FIELDS = /("(?:access_token|refresh_token|provider_token|provider_refresh_token|token_hash|confirmation_token|recovery_token|email_change_token_new|email_change_token_current|reauthentication_token)"\s*:\s*)"[^"]*"/g;
/** O mesmo token no formato de endereço (o link do e-mail, o Location do Auth), também dentro de HTML. */
const SECRET_PARAMS = /((?:^|[?&#;\s"'])(?:access_token|refresh_token|provider_token|provider_refresh_token|token_hash|token)=)[^&#\s"'<>]+/g;
/** A senha num campo JSON, no JSON comum e no escapado dentro de outra string (o -d do curl). */
const PASSWORD_FIELDS =
  /((\\?)"(?:p_)?(?:(?:new|old|current|confirm|nova)_)?(?:password|senha|passwd)(?:_(?:nova|atual|confirmation|confirmacao|confirm|new|again))?\2"\s*:\s*)\2"(?!\{\{)(?:[^"\\]|\\.)*?\2"/gi;

/** Tira de um texto todo token (JWT, chave sb_…, os campos de token do Auth e os mesmos em endereço) e toda senha em campo JSON. */
export function redact(text: string): string {
  return text
    .replace(JWT, '<token apagado>')
    .replace(SB_KEY, '<chave apagada>')
    .replace(SECRET_FIELDS, '$1"<apagado>"')
    .replace(SECRET_PARAMS, '$1<apagado>')
    .replace(PASSWORD_FIELDS, '$1$2"<senha apagada>$2"');
}

/** O texto ainda carrega um token? (A última conferência antes de gravar.) */
export function hasToken(text: string): boolean {
  return new RegExp(JWT.source).test(text) || new RegExp(SB_KEY.source).test(text);
}

/** A data local AAAA-MM-DD (é a da pasta da evidência). */
export function localDate(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** O rótulo vira nome de arquivo: sem acento, minúsculo, só letras, números e hífen. */
export function slug(text: string): string {
  return (
    text
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60)
      .replace(/-+$/, '') || 'req'
  );
}

/** O próximo número do dia na área: 001, 002... 999, 1000 (o de quatro dígitos conta também). */
export function nextNumber(dayDir: string): string {
  const used = existsSync(dayDir)
    ? readdirSync(dayDir)
        .map((f) => /^(\d{3,})-.*\.json$/.exec(f)?.[1])
        .filter((n): n is string => n !== undefined)
        .map(Number)
    : [];
  return String((used.length ? Math.max(...used) : 0) + 1).padStart(3, '0');
}

/** O corpo da resposta como vai para o arquivo: sem token e cortado no limite. */
export function storedBody(body: string, limit = BODY_LIMIT): string {
  const clean = redact(body);
  return clean.length > limit ? `${clean.slice(0, limit)}\n…(cortado: ${limit} de ${clean.length} caracteres)` : clean;
}

export function keptHeaders(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of KEPT_HEADERS) {
    const v = headers.get(name);
    if (v !== null) out[name] = redact(v);
  }
  return out;
}

const AREA = /^[a-z0-9][a-z0-9-]*$/;

/** A área vira pasta: só minúsculas, números e hífen. */
export function checkArea(area: string): string {
  if (!AREA.test(area)) throw new Error(`área "${area}": use minúsculas, números e hífen (ex.: tarefas).`);
  return area;
}

/** Grava a evidência na pasta do dia e devolve o id e o arquivo. O número é escolhido segurando a trava do dia. */
export function writeEvidence(ev: Omit<Evidence, 'id'>, root: string, locksDir: string): { id: string; file: string } {
  checkArea(ev.area);
  const day = localDate(new Date(ev.date));
  const dayDir = join(root, ev.area, day);
  mkdirSync(dayDir, { recursive: true });
  return withLock(
    `evidencias-${ev.area}-${day}`,
    () => {
      const number = nextNumber(dayDir);
      const id = `${day}/${number}`;
      const file = join(dayDir, `${number}-${slug(ev.rotulo)}.json`);
      // Última passada antes de gravar: nenhum token sai daqui, venha de onde vier.
      const text = redact(JSON.stringify({ id, ...ev }, null, 2));
      if (hasToken(text)) throw new Error('a evidência ainda tinha um token; não foi gravada.');
      writeFileSync(file, `${text}\n`, { encoding: 'utf8', flag: 'wx' });
      return { id, file };
    },
    { dir: locksDir, what: `gravar evidência em ${ev.area}` },
  );
}

/** Acha o arquivo de uma evidência pelo id ("<AAAA-MM-DD>/<NNN>"). */
export function evidenceFile(area: string, id: string, root: string): string | undefined {
  const m = /^(\d{4}-\d{2}-\d{2})\/(\d{3,})$/.exec(id);
  if (!m || !AREA.test(area)) return undefined;
  const dayDir = join(root, area, m[1]!);
  if (!existsSync(dayDir)) return undefined;
  const f = readdirSync(dayDir).find((x) => x.startsWith(`${m[2]}-`) && x.endsWith('.json'));
  return f ? join(dayDir, f) : undefined;
}

export function readEvidence(area: string, id: string, root: string): Evidence | undefined {
  const file = evidenceFile(area, id, root);
  return file ? (JSON.parse(readFileSync(file, 'utf8')) as Evidence) : undefined;
}
