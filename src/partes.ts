// As partes do sistema: a lista do que existe para inspecionar, em qualquer stack (tabelas, coleções, rotas,
// funções, filas, buckets, telas). O Claude a monta lendo o código e a agrupa em áreas que a pessoa reconhece
// (as telas e módulos: Pedidos, Clientes, Administração), mais a área "projeto-inteiro" para o que vale para o
// sistema todo (login, chaves, configuração).
//
// A lista é o que fecha o buraco de "olhar só uma amostra": a rodada só fecha quando cada parte do escopo foi
// olhada ou tem o motivo escrito (src/cobertura.ts). E a própria lista é conferida contra o código: o `inventario`
// abaixo varre o repositório com regras genéricas (SQL, Prisma, regras do Firestore, rotas de frameworks comuns,
// pastas de funções) e cobra o candidato que nenhuma parte cita e que não está em "fora", com o motivo.
//
// Fica em .ronda/partes.json, no git do projeto.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { lerJsonSe } from './projeto.ts';

export const PROJETO_INTEIRO = 'projeto-inteiro';

export interface AreaDoSistema {
  /** Curto, minúsculo com hífen: é o --area. */
  nome: string;
  /** Como a pessoa chama: o nome da tela ou do módulo. */
  titulo: string;
  descricao?: string;
}

export interface Parte {
  /** Único na lista. Livre: "tabela pedidos", "POST /api/pedidos", "funcao fechar_pedido". */
  id: string;
  /** tabela, colecao, rota, funcao, fila, bucket, tela, config... (livre) */
  tipo: string;
  /** O nome como está no código (o que o inventário procura): "pedidos", "/api/pedidos", "fechar_pedido". */
  nome: string;
  area: string;
  /** Os arquivos ou pastas onde a parte está (relativos à raiz): ligam a mudança no ar à área. */
  onde?: string[];
  nota?: string;
}

export interface Fora {
  /** O nome do candidato (como o inventário o mostra). */
  nome: string;
  /** Por que não é parte do sistema: "tabela de teste", "rota morta, ninguém chama", "código de outro projeto". */
  motivo: string;
}

export interface Partes {
  versao: 1;
  atualizado_em?: string;
  areas: AreaDoSistema[];
  partes: Parte[];
  fora?: Fora[];
}

const SLUG = /^[a-z0-9][a-z0-9-]*$/;
const texto = (x: unknown): x is string => typeof x === 'string' && x.trim().length > 0;

export function conferirPartes(raw: unknown): { partes?: Partes; problemas: string[] } {
  const p: string[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { problemas: ['a lista das partes precisa ser um objeto JSON.'] };
  const r = raw as Record<string, unknown>;
  if (r.versao !== 1) p.push('"versao" precisa ser 1.');
  if (!Array.isArray(r.areas) || !r.areas.length) p.push('falta a lista "areas" (pelo menos uma).');
  if (!Array.isArray(r.partes)) p.push('falta a lista "partes".');
  if (p.length) return { problemas: p };
  const areas = new Set<string>();
  (r.areas as Array<Record<string, unknown>>).forEach((a, i) => {
    if (!texto(a.nome) || !SLUG.test(a.nome)) p.push(`areas[${i}]: "nome" curto, minúsculo com hífen.`);
    else if (areas.has(a.nome)) p.push(`areas[${i}]: "${a.nome}" repetida.`);
    else areas.add(a.nome);
    if (!texto(a.titulo)) p.push(`areas[${i}]: falta "titulo" (como a pessoa chama a área).`);
  });
  const ids = new Set<string>();
  (r.partes as Array<Record<string, unknown>>).forEach((x, i) => {
    const onde = `partes[${i}]${texto(x.id) ? ` (${x.id})` : ''}`;
    if (!texto(x.id)) p.push(`${onde}: falta "id".`);
    else if (ids.has(x.id)) p.push(`${onde}: id repetido.`);
    else ids.add(x.id);
    if (!texto(x.tipo)) p.push(`${onde}: falta "tipo" (tabela, rota, funcao, tela...).`);
    if (!texto(x.nome)) p.push(`${onde}: falta "nome" (como está no código).`);
    if (!texto(x.area) || !areas.has(x.area)) p.push(`${onde}: "area" precisa ser uma das "areas".`);
    if (x.onde !== undefined && (!Array.isArray(x.onde) || x.onde.some((o) => typeof o !== 'string'))) p.push(`${onde}: "onde" é uma lista de caminhos.`);
  });
  if (r.fora !== undefined && (!Array.isArray(r.fora) || (r.fora as Array<Record<string, unknown>>).some((f) => !texto(f.nome) || !texto(f.motivo)))) {
    p.push('"fora" é uma lista de { nome, motivo }: o motivo é obrigatório.');
  }
  for (const a of areas) if (!(r.partes as Array<Record<string, unknown>>).some((x) => x.area === a)) p.push(`a área "${a}" não tem nenhuma parte.`);
  return p.length ? { problemas: p } : { partes: raw as Partes, problemas: [] };
}

export class PartesInvalidas extends Error {
  override name = 'PartesInvalidas';
  readonly problemas: string[];
  constructor(arquivo: string, problemas: string[]) {
    super(`${arquivo} tem problemas:\n${problemas.map((x) => `  - ${x}`).join('\n')}`);
    this.problemas = problemas;
  }
}

export function lerPartes(arquivo: string): Partes | undefined {
  const raw = lerJsonSe<unknown>(arquivo);
  if (raw === undefined) return undefined;
  const { partes, problemas } = conferirPartes(raw);
  if (!partes) throw new PartesInvalidas(arquivo, problemas);
  return partes;
}

// ---------------------------------------------------------------------------------------------------------
// O inventário: o que o código mostra, com regras que servem a qualquer stack

export interface Candidato {
  tipo: string;
  nome: string;
  arquivo: string;
}

const PULA = new Set(['node_modules', '.git', '.ronda', 'dist', 'build', 'out', 'coverage', 'vendor', '.next', '.nuxt', '.svelte-kit', '.turbo', '.vercel', '.netlify', '.cache', '.venv', 'venv', '__pycache__', 'target', '.claude', '.idea', '.vscode', 'tmp', '.expo']);
const TESTE = /(^|[\\/])(tests?|__tests__|spec|e2e|fixtures?|mocks?|seed|seeds)([\\/]|$)|\.(test|spec)\.[a-z]+$/i;
const LIMITE_DE_ARQUIVOS = 20_000;
const LIMITE_DO_ARQUIVO = 600_000;

/** Os arquivos de texto do projeto (sem dependências, saídas de build, testes e pastas de worktree). */
export function arquivosDoProjeto(raiz: string): string[] {
  const out: string[] = [];
  const anda = (dir: string) => {
    if (out.length >= LIMITE_DE_ARQUIVOS) return;
    let entradas;
    try {
      entradas = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entradas) {
      if (e.name.startsWith('wt-') || PULA.has(e.name)) continue;
      const p = join(dir, e.name);
      if (e.isDirectory()) anda(p);
      else if (e.isFile() && /\.(sql|prisma|rules|ts|tsx|js|jsx|mjs|cjs|py|rb|go|php|java|kt|cs|ex|exs|graphql|gql|ya?ml)$/i.test(e.name)) {
        const rel = relative(raiz, p).split(sep).join('/');
        if (!TESTE.test(rel)) out.push(rel);
      }
    }
  };
  anda(raiz);
  return out.sort();
}

const limpa = (n: string) => n.replace(/["'`[\]]/g, '').replace(/^(public|dbo|main)\./i, '').trim();

/** Os candidatos de um arquivo. Puro: recebe o caminho e o texto. */
export function candidatosDoArquivo(arquivo: string, t: string): Candidato[] {
  const out: Candidato[] = [];
  const add = (tipo: string, nome: string) => {
    const n = limpa(nome);
    if (n) out.push({ tipo, nome: n, arquivo });
  };
  let m: RegExpExecArray | null;
  if (/\.sql$/i.test(arquivo)) {
    for (m of t.matchAll(/\bcreate\s+(?:unlogged\s+)?table\s+(?:if\s+not\s+exists\s+)?([\w."[\]]+)/gi)) add('tabela', m[1]!);
    for (m of t.matchAll(/\bcreate\s+(?:or\s+replace\s+)?(?:materialized\s+)?view\s+(?:if\s+not\s+exists\s+)?([\w."[\]]+)/gi)) add('view', m[1]!);
    for (m of t.matchAll(/\bcreate\s+(?:or\s+replace\s+)?(?:function|procedure)\s+([\w."[\]]+)\s*\(/gi)) add('funcao', m[1]!);
    for (m of t.matchAll(/insert\s+into\s+storage\.buckets\s*\([^)]*\)\s*values\s*\(\s*'([^']+)'/gi)) add('bucket', m[1]!);
  }
  if (/\.prisma$/i.test(arquivo)) for (m of t.matchAll(/^\s*model\s+(\w+)\s*\{/gm)) add('tabela', m[1]!);
  if (/\.rules$/i.test(arquivo)) for (m of t.matchAll(/match\s+\/(\w+)\/\{/g)) if (m[1] !== 'databases' && m[1] !== 'documents') add('colecao', m[1]!);
  if (/\.(ts|tsx|js|jsx|mjs|cjs)$/i.test(arquivo)) {
    // Express, Fastify, Hono, Koa: app.get('/x', ...), router.post("/x"
    for (m of t.matchAll(/\b(?:app|router|server|api|fastify|route[rs]?)\s*\.\s*(get|post|put|patch|delete|all)\s*\(\s*['"`](\/[^'"`]*)['"`]/gi)) add('rota', `${m[1]!.toUpperCase()} ${m[2]!}`);
    // Tabelas de rotas escritas como texto: 'POST /api/x' (roteadores feitos à mão, serverless) e { method: 'GET', url: '/x' }
    for (m of t.matchAll(/['"`](GET|POST|PUT|PATCH|DELETE)\s+(\/[^'"`\s]*)['"`]/g)) add('rota', `${m[1]} ${m[2]}`);
    for (m of t.matchAll(/\bmethod\s*:\s*['"`](GET|POST|PUT|PATCH|DELETE)['"`]\s*,\s*(?:url|path)\s*:\s*['"`](\/[^'"`]*)['"`]/gi)) add('rota', `${m[1]!.toUpperCase()} ${m[2]}`);
    // Next (app router): app/**/route.ts exporta GET/POST...
    if (/(^|\/)app\/(.+\/)?route\.(ts|js|mjs)$/.test(arquivo)) {
      const caminho = `/${arquivo.replace(/^(.*\/)?app\//, '').replace(/\/?route\.(ts|js|mjs)$/, '')}`;
      for (m of t.matchAll(/export\s+(?:async\s+)?(?:function|const)\s+(GET|POST|PUT|PATCH|DELETE)\b/g)) add('rota', `${m[1]} ${caminho}`);
    }
    // Next (pages router) e Vercel: pages/api/** e api/**
    const api = /(?:^|\/)(?:pages\/)?(api\/.+)\.(ts|js|mjs)$/.exec(arquivo);
    if (api && !/(^|\/)app\//.test(arquivo) && /export\s+default|module\.exports|export\s+(?:async\s+)?function\s+(?:GET|POST|handler)/.test(t)) add('rota', `/${api[1]!.replace(/\/index$/, '')}`);
    // Funções servidoras em pastas: supabase/functions/<nome>/, netlify/functions/<nome>, functions/<nome>
    const fn = /(?:^|\/)functions\/([^/_][^/]*)\/(?:index|main|handler)\.(ts|js|mjs)$/.exec(arquivo) ?? /(?:^|\/)netlify\/functions\/([^/]+)\.(ts|js|mjs)$/.exec(arquivo);
    if (fn) add('funcao', fn[1]!);
    // Firebase Functions: exports.nome = functions.https... / export const nome = onCall(
    for (m of t.matchAll(/\bexport\s+const\s+(\w+)\s*=\s*(?:functions\.|onCall|onRequest|https\.on)/g)) add('funcao', m[1]!);
    for (m of t.matchAll(/\bexports\.(\w+)\s*=\s*functions\./g)) add('funcao', m[1]!);
  }
  if (/\.py$/i.test(arquivo)) {
    for (m of t.matchAll(/@\w+\.(get|post|put|patch|delete|route)\(\s*['"](\/[^'"]*)['"]/gi)) add('rota', `${m[1]!.toLowerCase() === 'route' ? '' : `${m[1]!.toUpperCase()} `}${m[2]!}`);
    for (m of t.matchAll(/\bpath\(\s*['"]([^'"]+)['"]/g)) add('rota', `/${m[1]!}`);
    for (m of t.matchAll(/^class\s+(\w+)\((?:models\.Model|db\.Model|Base)\)/gm)) add('tabela', m[1]!);
  }
  if (/\.rb$/i.test(arquivo) && /routes\.rb$/.test(arquivo)) for (m of t.matchAll(/^\s*(?:resources?|get|post|put|patch|delete)\s+:?['"]?([\w/]+)/gm)) add('rota', m[1]!);
  if (/\.php$/i.test(arquivo)) for (m of t.matchAll(/Route::(get|post|put|patch|delete)\(\s*['"]([^'"]+)['"]/gi)) add('rota', `${m[1]!.toUpperCase()} ${m[2]!}`);
  return out;
}

/** O inventário do projeto inteiro (cada nome uma vez, com o primeiro arquivo onde aparece). */
export function inventario(raiz: string): Candidato[] {
  const vistos = new Map<string, Candidato>();
  for (const arq of arquivosDoProjeto(raiz)) {
    let t: string;
    try {
      const f = join(raiz, ...arq.split('/'));
      if (statSync(f).size > LIMITE_DO_ARQUIVO) continue;
      t = readFileSync(f, 'utf8');
    } catch {
      continue;
    }
    for (const c of candidatosDoArquivo(arq, t)) {
      const chave = `${c.tipo}\u0000${c.nome.toLowerCase()}`;
      if (!vistos.has(chave)) vistos.set(chave, c);
    }
  }
  return [...vistos.values()];
}

const norm = (s: string) => s.toLowerCase().replace(/^(public|dbo|main)\./, '').replace(/\s+/g, ' ').trim();

/**
 * Os candidatos que nenhuma parte cita (pelo nome, pelo id ou pela nota) e que não estão em "fora". Uma rota cita
 * pelo caminho com ou sem o método ("POST /api/x" e "/api/x" se cobrem).
 */
export function candidatosSemParte(cands: readonly Candidato[], partes: Pick<Partes, 'partes' | 'fora'>): Candidato[] {
  const citados = new Set<string>();
  for (const x of [...partes.partes.flatMap((p) => [p.nome, p.id]), ...(partes.fora ?? []).map((f) => f.nome)]) {
    // A rota citada com o método cobre só aquele método; sem o método, cobre todos.
    citados.add(norm(x));
  }
  const notas = partes.partes.map((p) => norm(p.nota ?? '')).join('\n');
  return cands.filter((c) => {
    const n = norm(c.nome);
    if (citados.has(n)) return false;
    const rota = /^(?:get|post|put|patch|delete|all)\s+(\/.*)$/.exec(n);
    if (rota && citados.has(rota[1]!)) return false;
    if ([...citados].some((x) => x === n || x.endsWith(` ${n}`) || x.endsWith(`:${n}`) || x.endsWith(`.${n}`))) return false;
    return !new RegExp(`(^|[^a-z0-9_])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9_])`).test(notas);
  });
}

/** Os nomes próprios das partes e das áreas (para a proposta anônima). */
export function nomesDasPartes(p: Partes | undefined): string[] {
  if (!p) return [];
  return [...p.partes.map((x) => x.nome), ...p.areas.map((a) => a.titulo), ...p.areas.map((a) => a.nome)];
}

/** Lê a lista, se existir e estiver boa (o painel não quebra por ela). */
export function lerPartesSe(arquivo: string): { partes?: Partes; erro?: string } {
  if (!existsSync(arquivo)) return {};
  try {
    const partes = lerPartes(arquivo);
    return partes ? { partes } : {};
  } catch (err) {
    return { erro: (err as Error).message };
  }
}
