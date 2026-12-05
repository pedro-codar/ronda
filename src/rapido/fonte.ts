// Onde está o projeto hospedado: a URL e a chave PÚBLICA que o próprio repositório entrega ao site (o `.env` do
// front, a config do cliente). A chave pública já está no site de qualquer visitante; mesmo assim, o Ronda não
// a grava: grava só de onde ela veio, e a lê de novo a cada rodada. Variável com a chave secreta é ignorada
// (nunca lida para uso, nunca impressa), e, se ela está num lugar que vai para o navegador, vira suspeita.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { arquivosDeCodigo } from '../descoberta.ts';
import { checarChavePublica, isLoopbackHost, NotLocalError, projetoDeFora, RefusedError, type ChavePublica, type ProjetoDeFora } from '../guard.ts';

/** Prefixos que o empacotador do front põe no código do navegador. */
export const PREFIXOS_DO_NAVEGADOR = /^(VITE_|NEXT_PUBLIC_|EXPO_PUBLIC_|REACT_APP_|PUBLIC_|NUXT_PUBLIC_|GATSBY_|VUE_APP_|NG_APP_)/;

const NOME_DA_URL = /(^|_)SUPABASE_URL$|^SUPABASE_API_URL$/;
const NOME_DA_CHAVE = /(^|_)SUPABASE_(ANON|PUBLISHABLE)(_KEY)?$|(^|_)SUPABASE_KEY$|^SUPABASE_PUBLISHABLE_DEFAULT_KEY$/;
const PASTAS_FORA = new Set(['node_modules', '.git', '.ronda', 'dist', 'build', '.next', '.nuxt', '.expo', '.turbo', 'coverage', 'vendor', '.claude', '.vercel', '.netlify']);

/** Pastas cujo código nunca vai para o navegador: scripts, testes, as Edges (supabase/), o servidor. */
const PASTAS_SEM_NAVEGADOR = new Set(['scripts', 'script', 'tests', 'test', '__tests__', '__mocks__', 'e2e', 'cypress', 'playwright', 'supabase', 'server', '.github']);

/**
 * O arquivo (caminho relativo, com "/") vai para o navegador? Não vão: o que mora em PASTAS_SEM_NAVEGADOR, os
 * testes (*.test.*, *.spec.*), o código de servidor (*.server.*, pages/api/, app/api/, as rotas route.ts do
 * Next), as linguagens só de servidor (Python, Ruby, Go, PHP) e o .env.test. O resto conta como do front.
 */
export function vaiParaONavegador(rel: string): boolean {
  const partes = rel.split('/');
  const nome = partes.pop() ?? '';
  if (partes.some((p) => PASTAS_SEM_NAVEGADOR.has(p.toLowerCase()))) return false;
  if (/\.(test|spec)\.[A-Za-z0-9]+$|\.server\.[A-Za-z0-9]+$|\.(py|rb|go|php)$/i.test(nome)) return false;
  if (/^\.env\.test(\..+)?$/.test(nome)) return false;
  const pasta = partes.join('/');
  if (/(^|\/)(pages|app)\/api(\/|$)/.test(pasta)) return false;
  if (/^route\.(ts|js|mjs)$/.test(nome) && /(^|\/)app(\/|$)/.test(pasta)) return false;
  return true;
}

export interface Candidato {
  url: string;
  /** De onde veio a URL: "app/.env: VITE_SUPABASE_URL". */
  de: string;
  /** De onde vem a chave pública (sem o valor). */
  chave_de?: string;
}

export interface SegredoExposto {
  onde: string;
  /** O nome da variável, ou "código". Nunca o valor. */
  nome: string;
  tipo: string;
}

export interface Fonte {
  candidatos: Candidato[];
  segredos: SegredoExposto[];
  avisos: string[];
}

/** Os arquivos .env* do projeto (a raiz e as pastas do app, até 3 níveis). */
export function arquivosEnv(raiz: string, dir = raiz, prof = 0, acc: string[] = []): string[] {
  if (prof > 3) return acc;
  let nomes: string[];
  try {
    nomes = readdirSync(dir);
  } catch {
    return acc;
  }
  for (const nome of nomes.sort()) {
    const full = join(dir, nome);
    let st;
    try {
      st = statSync(full);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      if (!PASTAS_FORA.has(nome) && !nome.startsWith('.')) arquivosEnv(raiz, full, prof + 1, acc);
    } else if (/^\.env(\..+)?$/.test(nome) && st.size < 64 * 1024) acc.push(full);
  }
  return acc;
}

/** KEY=valor de um .env (aspas tiradas, comentário do fim de linha tirado). */
export function lerEnv(texto: string): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const linha of texto.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(linha);
    if (!m) continue;
    let v = m[2]!.trim();
    if (/^(['"`]).*\1$/.test(v)) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, '');
    out.push([m[1]!, v.trim()]);
  }
  return out;
}

function tipoDoSegredo(valor: string): string | undefined {
  if (/^sb_secret_/i.test(valor)) return 'chave secreta (sb_secret_)';
  try {
    checarChavePublica(valor);
    return undefined;
  } catch (err) {
    if (err instanceof RefusedError && /service_role|supabase_admin|postgres/.test(err.message)) return 'chave service_role';
    return undefined;
  }
}

const ehPlaceholder = (v: string) => !v || /^<|your[-_]|seu[-_]|example|exemplo|xxx|\$\{|changeme/i.test(v);

/**
 * Lê o repositório atrás do projeto hospedado. A ordem de preferência: o .env de produção, o .env, os outros
 * .env, a chamada `createClient("<url>", "<chave>")` no código. Endereço desta máquina fica por último (é o do
 * desenvolvimento), a não ser que seja o único.
 */
export function acharFonte(raiz: string, pastaDoEnv?: string): Fonte {
  const candidatos: Candidato[] = [];
  const segredos: SegredoExposto[] = [];
  const avisos: string[] = [];
  const rel = (f: string) => relative(raiz, f).replaceAll('\\', '/');
  // O código lido pode ser a árvore da produção, que não traz o .env (ele quase nunca vai para o git): os .env da
  // pasta do projeto entram também, depois dos da árvore e sem repetir o mesmo caminho.
  const daArvore = arquivosEnv(raiz).map((f) => ({ f, onde: rel(f) }));
  const ja = new Set(daArvore.map((x) => x.onde));
  const daPasta =
    pastaDoEnv && resolve(pastaDoEnv) !== resolve(raiz)
      ? arquivosEnv(pastaDoEnv)
          .map((f) => ({ f, onde: relative(pastaDoEnv, f).replaceAll('\\', '/') }))
          .filter((x) => !ja.has(x.onde))
      : [];
  const envs = [...daArvore, ...daPasta].sort((a, b) => pesoDoEnv(a.f) - pesoDoEnv(b.f));
  for (const { f: arq, onde: ondeArq } of envs) {
    const vars = lerEnv(readFileSync(arq, 'utf8'));
    let url: [string, string] | undefined;
    let chave: string | undefined;
    for (const [nome, valor] of vars) {
      if (ehPlaceholder(valor)) continue;
      const segredo = tipoDoSegredo(valor);
      if (segredo) {
        // O segredo só é problema quando vai para o navegador (prefixo do empacotador) ou está versionado.
        if (PREFIXOS_DO_NAVEGADOR.test(nome) && vaiParaONavegador(ondeArq)) segredos.push({ onde: ondeArq, nome, tipo: segredo });
        continue;
      }
      if (NOME_DA_URL.test(nome) && /^https?:\/\//i.test(valor)) url = [nome, valor];
      if (NOME_DA_CHAVE.test(nome)) {
        try {
          checarChavePublica(valor);
          chave = nome;
        } catch {
          // não é a pública: fica de fora
        }
      }
    }
    if (url) candidatos.push({ url: url[1], de: `${ondeArq}: ${url[0]}`, ...(chave ? { chave_de: `${ondeArq}: ${chave}` } : {}) });
  }
  // A config do cliente no código: createClient('https://...', 'eyJ...').
  for (const arq of arquivosDeCodigo(raiz)) {
    let texto: string;
    try {
      texto = readFileSync(arq, 'utf8');
    } catch {
      continue;
    }
    for (const m of texto.matchAll(/createClient\s*(?:<[^>]*>)?\(\s*(['"`])(https?:\/\/[^'"`\s]+)\1\s*,\s*(['"`])([A-Za-z0-9_.-]{20,})\3/g)) {
      const valor = m[4]!;
      const segredo = tipoDoSegredo(valor);
      if (segredo) {
        if (vaiParaONavegador(rel(arq))) segredos.push({ onde: rel(arq), nome: 'código', tipo: segredo });
        continue;
      }
      try {
        checarChavePublica(valor);
        candidatos.push({ url: m[2]!, de: `${rel(arq)}: createClient`, chave_de: `${rel(arq)}: createClient` });
      } catch {
        // não é chave do Supabase
      }
    }
    for (const m of texto.matchAll(/\b(sb_secret_[A-Za-z0-9_-]{10,}|eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/g)) {
      const segredo = tipoDoSegredo(m[1]!);
      if (segredo && vaiParaONavegador(rel(arq)) && !segredos.some((s) => s.onde === rel(arq))) segredos.push({ onde: rel(arq), nome: 'código', tipo: segredo });
    }
  }
  // Sem repetir o mesmo endereço; o de fora antes do desta máquina.
  const vistos = new Set<string>();
  const unicos = candidatos.filter((c) => {
    const k = c.url.replace(/\/+$/, '');
    if (vistos.has(k)) return false;
    vistos.add(k);
    return true;
  });
  unicos.sort((a, b) => Number(ehLocal(a.url)) - Number(ehLocal(b.url)));
  return { candidatos: unicos, segredos, avisos };
}

function pesoDoEnv(arq: string): number {
  const nome = arq.split(/[\\/]/).pop()!;
  if (/\.production(\.local)?$/.test(nome)) return 0;
  if (nome === '.env') return 1;
  if (/\.example$|\.sample$|\.template$/.test(nome)) return 9;
  if (/\.local$/.test(nome)) return 3;
  return 2;
}

function ehLocal(url: string): boolean {
  try {
    return isLoopbackHost(new URL(url).hostname);
  } catch {
    return false;
  }
}

export interface ProjetoEscolhido {
  projeto: ProjetoDeFora;
  url_de: string;
  chave_de: string;
  tipo_da_chave: ChavePublica;
  /** A chave pública (lida agora do lugar de onde veio; nunca gravada). */
  chave: string;
}

/** Lê de novo a chave pública do lugar de onde ela veio ("arquivo: VARIAVEL" ou "arquivo: createClient"). */
export function lerChave(raiz: string | readonly string[], chaveDe: string): string {
  const [arquivo, nome] = chaveDe.split(/:\s(?=[^:]*$)/);
  // Na ordem: a árvore lida (a produção) e, para o .env que não vai ao git, a pasta do projeto.
  const full = arquivo ? (typeof raiz === 'string' ? [raiz] : raiz).map((r) => join(r, arquivo)).find((f) => existsSync(f)) : undefined;
  if (!arquivo || !nome || !full) throw new NotLocalError(`não achei mais a chave pública em ${chaveDe}.`);
  const texto = readFileSync(full, 'utf8');
  if (nome === 'createClient') {
    const m = /createClient\s*(?:<[^>]*>)?\(\s*(['"`])https?:\/\/[^'"`\s]+\1\s*,\s*(['"`])([A-Za-z0-9_.-]{20,})\2/.exec(texto);
    if (!m) throw new NotLocalError(`não achei mais a chave pública em ${chaveDe}.`);
    return m[3]!;
  }
  const v = lerEnv(texto).find(([k]) => k === nome)?.[1];
  if (!v) throw new NotLocalError(`não achei mais a chave pública em ${chaveDe}.`);
  return v;
}

/**
 * Escolhe o projeto: o `--url` da pessoa (tem de ser um dos que o repositório declara) ou o primeiro candidato.
 * Confere a URL pela trava de fora e a chave como pública.
 */
export function escolherProjeto(raiz: string | readonly string[], fonte: Fonte, url?: string): ProjetoEscolhido {
  if (!fonte.candidatos.length) {
    throw new NotLocalError('não achei a URL do projeto Supabase no repositório (um .env com SUPABASE_URL, ou createClient("https://...") no código).');
  }
  const alvo = url ? fonte.candidatos.find((c) => c.url.replace(/\/+$/, '') === url.replace(/\/+$/, '')) : fonte.candidatos[0];
  if (!alvo) throw new NotLocalError(`o endereço ${url} não é um dos que o repositório declara: ${fonte.candidatos.map((c) => c.url).join(', ')}.`);
  if (!alvo.chave_de) throw new NotLocalError(`achei a URL em ${alvo.de}, mas não a chave pública (SUPABASE_ANON_KEY ou SUPABASE_PUBLISHABLE_KEY) junto dela.`);
  const projeto = projetoDeFora(new URL(alvo.url).origin);
  const chave = lerChave(raiz, alvo.chave_de);
  const tipo = checarChavePublica(chave, `a chave de ${alvo.chave_de}`);
  return { projeto, url_de: alvo.de, chave_de: alvo.chave_de, tipo_da_chave: tipo, chave };
}
