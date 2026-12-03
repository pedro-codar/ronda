// O que sai da máquina: os serviços de fora (e-mail, mensagem, cobrança, IA) que um alvo do `req` alcança.
//
// "Só local" não basta conferir no endereço da requisição: a Edge Function, rodando aqui, chama o serviço de
// verdade com a chave que estiver no ambiente local. Por isso o `req` olha o alvo antes de mandar:
//   - Edge Function: os hosts de fora que aparecem no código dela, no que ela importa por caminho relativo
//     (../_shared/) e nas Edges que ela chama por /functions/v1/<outra>;
//   - função do banco (RPC) e escrita numa tabela: o corpo da função e o dos gatilhos da tabela, quando chamam
//     HTTP (pg_net, http, o webhook do Supabase), com os hosts que aparecem neles e nos argumentos do gatilho;
//   - o perfil: os `servicos_de_fora` que citam a Edge contam mesmo sem host no código (a URL que vem de uma
//     variável de ambiente), e os marcados com `teste` (chave de teste, host local) passam sem trava.
// Um envio só passa com aviso; o lote (`--repetir`) só com a aprovação do dia (src/aprovacoes.ts).
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { withReadOnly } from './db.ts';
import type { Perfil } from './perfil-projeto.ts';

/** Hosts de onde o código só IMPORTA pacote: não é chamada em tempo de execução. */
export const HOSTS_DE_IMPORT = /^(esm\.sh|deno\.land|jsr\.io|cdn\.jsdelivr\.net|unpkg\.com|cdn\.skypack\.dev|raw\.githubusercontent\.com|npmjs\.com|www\.npmjs\.com)$/;
/** Hosts que são a própria máquina (ou a rede do Docker do Supabase local). */
export const HOSTS_LOCAIS = /^(localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|kong|host\.docker\.internal|\[::1\]|[a-z0-9_-]+\.supabase\.internal)$/;

const LINHA_DE_IMPORT = /^\s*(?:import|export)\b.*?from\s*['"]([^'"]+)['"]|^\s*import\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/;
const IMPORT_RELATIVO = /(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g;
/** Uma Edge chamando outra pelo próprio Supabase: `${base}/functions/v1/outra` ou functions.invoke('outra'). */
const CHAMA_EDGE = /\/functions\/v1\/([A-Za-z0-9_-]+)|functions\s*\.\s*invoke\(\s*['"`]([A-Za-z0-9_-]+)['"`]/g;

/** O host é desta máquina? */
export const hostLocal = (host: string): boolean => HOSTS_LOCAIS.test(host.toLowerCase());

/** Os hosts de fora que aparecem num texto de código (fora as linhas de import e os hosts locais). */
export function hostsNoCodigo(texto: string): string[] {
  const hosts = new Set<string>();
  for (const linha of texto.split(/\r?\n/)) {
    if (LINHA_DE_IMPORT.test(linha)) continue;
    for (const m of linha.matchAll(/https?:\/\/([A-Za-z0-9.-]+)/g)) {
      const host = m[1]!.toLowerCase();
      if (!HOSTS_DE_IMPORT.test(host) && !hostLocal(host)) hosts.add(host);
    }
  }
  return [...hosts].sort();
}

const NOME_DE_EDGE = /^[A-Za-z0-9_-]+$/;

/**
 * Os hosts de fora que uma Edge Function alcança: o código dela, o que ela importa por caminho relativo e as
 * Edges que ela chama. Nome que não é de Edge ("..", "%2F") não é lido.
 */
export function hostsDaEdge(raiz: string, nome: string, vistos = new Set<string>(), hosts = new Set<string>()): string[] {
  if (!NOME_DE_EDGE.test(nome)) return [...hosts].sort();
  const pasta = join(raiz, 'supabase', 'functions', nome);
  if (!existsSync(pasta) || !statSync(pasta).isDirectory() || vistos.has(pasta)) return [...hosts].sort();
  vistos.add(pasta);
  const visitar = (arquivo: string) => {
    if (vistos.has(arquivo) || !existsSync(arquivo) || !statSync(arquivo).isFile()) return;
    vistos.add(arquivo);
    const texto = readFileSync(arquivo, 'utf8');
    for (const h of hostsNoCodigo(texto)) hosts.add(h);
    for (const m of texto.matchAll(IMPORT_RELATIVO)) visitar(resolve(dirname(arquivo), m[1]!));
    for (const m of texto.matchAll(CHAMA_EDGE)) hostsDaEdge(raiz, (m[1] ?? m[2])!, vistos, hosts);
  };
  const andar = (dir: string, profundidade: number) => {
    for (const f of readdirSync(dir)) {
      const p = join(dir, f);
      if (statSync(p).isDirectory()) {
        if (f !== 'node_modules' && !f.startsWith('.') && profundidade < 4) andar(p, profundidade + 1);
      } else if (/\.(ts|tsx|js|mjs|jsx)$/.test(f)) visitar(p);
    }
  };
  andar(pasta, 0);
  return [...hosts].sort();
}

/** O corpo SQL chama HTTP? (pg_net, a extensão http, o webhook do Supabase.) */
export const CHAMA_HTTP = /\bnet\s*\.\s*http_(?:post|get|delete)\b|\bsupabase_functions\s*\.\s*http_request\b|\bhttp_(?:post|get|put|patch|delete)\s*\(|\bextensions\s*\.\s*http\s*\(|\bhttp\s*\(\s*\(/i;
/** Quando o corpo chama HTTP e não dá para ver o host (a URL vem de uma variável, de uma tabela). */
export const HOST_MONTADO = '(endereço que o banco monta na hora)';

/** Os hosts de fora que corpos de função do banco alcançam (com as Edges que eles chamam pela API local). */
export function hostsDoSql(corpos: readonly string[], raiz: string): string[] {
  const hosts = new Set<string>();
  for (const corpo of corpos) {
    if (!CHAMA_HTTP.test(corpo)) continue;
    const doCorpo = hostsNoCodigo(corpo);
    doCorpo.forEach((h) => hosts.add(h));
    const edges = [...corpo.matchAll(/\/functions\/v1\/([A-Za-z0-9_-]+)/g)].map((m) => m[1]!);
    for (const e of edges) hostsDaEdge(raiz, e).forEach((h) => hosts.add(h));
    if (!doCorpo.length && !edges.length && !/https?:\/\//i.test(corpo)) hosts.add(HOST_MONTADO);
  }
  return [...hosts].sort();
}

/** O alvo do caminho, como o `req` o enxerga para a trava. */
export type AlvoDoReq = { tipo: 'edge' | 'rpc' | 'tabela'; nome: string };

export function alvoDoCaminho(method: string, pathSent: string): AlvoDoReq | undefined {
  const semQuery = pathSent.split(/[?#]/)[0]!;
  let m: RegExpExecArray | null;
  if ((m = /^\/functions\/v1\/([^/]+)/.exec(semQuery))) return { tipo: 'edge', nome: decodeURIComponent(m[1]!) };
  if ((m = /^\/rest\/v1\/rpc\/([^/]+)$/.exec(semQuery))) return { tipo: 'rpc', nome: decodeURIComponent(m[1]!) };
  if (method !== 'GET' && (m = /^\/rest\/v1\/([^/]+)$/.exec(semQuery))) return { tipo: 'tabela', nome: decodeURIComponent(m[1]!) };
  return undefined;
}

const IDENT = /^[a-z_][a-z0-9_]*$/;

/** Os corpos que uma RPC ou uma escrita na tabela executa: a função, ou as funções dos gatilhos (com os argumentos). */
export async function corposNoBanco(dbUrl: URL, alvo: AlvoDoReq, schemas: readonly string[]): Promise<string[]> {
  if (alvo.tipo === 'edge' || !IDENT.test(alvo.nome)) return [];
  const sql =
    alvo.tipo === 'rpc'
      ? `select p.prosrc as corpo from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = any($1::text[]) and p.proname = $2`
      : `select p.prosrc || ' ' || coalesce(encode(t.tgargs, 'escape'), '') as corpo
         from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
         join pg_proc p on p.oid = t.tgfoid
         where not t.tgisinternal and n.nspname = any($1::text[]) and c.relname = $2`;
  return withReadOnly(dbUrl, async (c) => (await c.query<{ corpo: string }>(sql, [schemas, alvo.nome])).rows.map((r) => r.corpo ?? ''));
}

export interface ServicosDoAlvo {
  alvo: AlvoDoReq;
  /** Os hosts de fora que o alvo alcança (pelo código, pelo banco e pelo perfil). */
  hosts: string[];
  /** Os serviços do perfil que citam o alvo (o nome de cada um). */
  doPerfil: string[];
  /** Os hosts (ou serviços) que o perfil marca como de teste: passam sem trava. */
  deTeste: string[];
  /** O que fica de fato fora da máquina, sem os de teste. Vazio: nada a travar. */
  deVerdade: string[];
  /** Não deu para ler o banco: o motivo (a trava não vê os gatilhos). */
  nota?: string;
}

type ServicoDoPerfil = Perfil['servicos_de_fora'][number];

/**
 * Junta o que o código e o banco mostram com o que o perfil declara. Um serviço do perfil que cita a Edge conta
 * mesmo sem host no código; um marcado com `teste` tira da trava os hosts dele (ou, sem hosts, tudo o que a Edge
 * citada alcança).
 */
export function juntarComOPerfil(alvo: AlvoDoReq, hosts: readonly string[], servicos: readonly ServicoDoPerfil[]): Omit<ServicosDoAlvo, 'nota'> {
  const todos = new Set(hosts);
  const doPerfil: string[] = [];
  const hostsDeTeste = new Set<string>();
  let edgeDeTeste = false;
  for (const s of servicos) {
    const citaAlvo = alvo.tipo === 'edge' && s.edges.includes(alvo.nome);
    const tocaHost = s.hosts.some((h) => todos.has(h));
    if (!citaAlvo && !tocaHost) continue;
    doPerfil.push(s.nome);
    if (s.teste) {
      s.hosts.forEach((h) => hostsDeTeste.add(h));
      if (citaAlvo && !s.hosts.length) edgeDeTeste = true;
    } else if (citaAlvo) {
      if (s.hosts.length) s.hosts.forEach((h) => todos.add(h));
      else todos.add(`(${s.nome}, pelo perfil)`);
    }
  }
  const lista = [...todos].sort();
  const deTeste = lista.filter((h) => edgeDeTeste || hostsDeTeste.has(h));
  return { alvo, hosts: lista, doPerfil, deTeste, deVerdade: lista.filter((h) => !deTeste.includes(h)) };
}

/** Os serviços de fora que o alvo do caminho alcança. Undefined: o caminho não chega a nada que fale com fora. */
export async function servicosDoAlvo(
  proj: { raiz: string; dbUrl: URL },
  method: string,
  pathSent: string,
  perfil: Pick<Perfil, 'servicos_de_fora' | 'dados'> | undefined,
): Promise<ServicosDoAlvo | undefined> {
  const alvo = alvoDoCaminho(method, pathSent);
  if (!alvo) return undefined;
  let hosts: string[] = [];
  let nota: string | undefined;
  if (alvo.tipo === 'edge') hosts = hostsDaEdge(proj.raiz, alvo.nome);
  else {
    try {
      hosts = hostsDoSql(await corposNoBanco(proj.dbUrl, alvo, perfil?.dados.schemas.length ? perfil.dados.schemas : ['public']), proj.raiz);
    } catch (err) {
      nota = `não deu para ler o banco (${(err as Error).message.split('\n')[0]})`;
    }
  }
  const junto = juntarComOPerfil(alvo, hosts, perfil?.servicos_de_fora ?? []);
  if (!junto.hosts.length) return nota ? { ...junto, nota } : undefined;
  return { ...junto, ...(nota ? { nota } : {}) };
}
