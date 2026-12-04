// O projeto inspecionado: nada fixo no código. A raiz vem de `--projeto <pasta>` ou da pasta atual; as
// portas do banco, da API e do e-mail, do `supabase/config.toml` do projeto; as chaves do Supabase local, do
// próprio CLI (`supabase status`). O estado e os dados do Ronda ficam em `<projeto>/.ronda/`.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { assertLocalUrl } from './guard.ts';
import { parseToml, portOf } from './toml.ts';

/** Falta algo no projeto (o config.toml, o Supabase de pé, o perfil). Não é erro de uso do comando. */
export class ConfigError extends Error {
  override name = 'ConfigError';
}

/** As portas padrão do Supabase local, quando o config.toml não diz. */
export const PORTAS_PADRAO = { api: 54321, db: 54322, email: 54324 } as const;

export interface Projeto {
  raiz: string;
  /** <raiz>/.ronda: o perfil do projeto (o que vai para o git do projeto). */
  rondaDir: string;
  /** <raiz>/.ronda/dados: evidências, achados, registros, logins guardados. Fora do git por padrão. */
  dadosDir: string;
  projectId?: string;
  portas: { api: number; db: number; email: number };
  apiUrl: URL;
  dbUrl: URL;
  emailUrl: URL;
}

/** As portas do config.toml (só leitura). */
export function lerPortas(configToml: string): { projectId?: string; portas: Projeto['portas'] } {
  const toml = parseToml(configToml);
  const projectId = toml['']?.project_id;
  return {
    ...(typeof projectId === 'string' ? { projectId } : {}),
    portas: {
      api: portOf(toml, 'api', PORTAS_PADRAO.api),
      db: portOf(toml, 'db', PORTAS_PADRAO.db),
      email: portOf(toml, 'inbucket', PORTAS_PADRAO.email),
    },
  };
}

/** Abre o projeto da pasta `raiz`: confere o supabase/config.toml e monta os endereços, todos pela trava. */
export function abrirProjeto(raiz: string = process.cwd()): Projeto {
  const root = resolve(raiz);
  const toml = join(root, 'supabase', 'config.toml');
  if (!existsSync(toml)) {
    throw new ConfigError(`não achei ${toml}. Rode o Ronda na pasta do projeto Supabase ou passe --projeto <pasta>.`);
  }
  const { projectId, portas } = lerPortas(readFileSync(toml, 'utf8'));
  const rondaDir = join(root, '.ronda');
  return {
    raiz: root,
    rondaDir,
    dadosDir: join(rondaDir, 'dados'),
    ...(projectId ? { projectId } : {}),
    portas,
    apiUrl: assertLocalUrl(`http://127.0.0.1:${portas.api}`, 'API local'),
    // A senha do banco local do Supabase é a mesma em toda máquina.
    dbUrl: assertLocalUrl(`postgresql://postgres:postgres@127.0.0.1:${portas.db}/postgres`, 'banco local'),
    emailUrl: assertLocalUrl(`http://127.0.0.1:${portas.email}`, 'e-mail local'),
  };
}

/** Os caminhos dentro de <projeto>/.ronda/dados. */
export function caminhos(p: Pick<Projeto, 'dadosDir'>) {
  return {
    evidencias: join(p.dadosDir, 'evidencias'),
    relatorios: join(p.dadosDir, 'relatorios'),
    inspecoes: join(p.dadosDir, 'inspecoes'),
    consertos: join(p.dadosDir, 'consertos'),
    achados: join(p.dadosDir, 'achados.json'),
    sessoes: join(p.dadosDir, 'sessoes.json'),
    contasNovas: join(p.dadosDir, 'contas-novas.json'),
    enviados: join(p.dadosDir, 'arquivos-enviados.json'),
    varredura: join(p.dadosDir, 'varredura'),
    aprovacoes: join(p.dadosDir, 'aprovacoes.json'),
    travas: join(p.dadosDir, 'travas'),
  };
}

const LINHA_IGNORA = 'dados/';

/**
 * Cria `.ronda/dados/` e garante que ele fique fora do git do projeto: o `.ronda/.gitignore` ganha a linha
 * `dados/` se ainda não a tiver. Quem quiser versionar os dados tira a linha de propósito.
 */
export function garantirDados(p: Pick<Projeto, 'rondaDir' | 'dadosDir'>): void {
  mkdirSync(p.dadosDir, { recursive: true });
  const ignore = join(p.rondaDir, '.gitignore');
  if (!existsSync(ignore)) {
    writeFileSync(ignore, `# Os dados do Ronda são desta máquina (evidências, achados, logins guardados).\n${LINHA_IGNORA}\n`, 'utf8');
    return;
  }
  const linhas = readFileSync(ignore, 'utf8').split(/\r?\n/).map((l) => l.trim());
  if (!linhas.some((l) => l === LINHA_IGNORA || l === '/dados/' || l === 'dados' || l === '/dados')) {
    const texto = readFileSync(ignore, 'utf8');
    appendFileSync(ignore, `${texto.endsWith('\n') || !texto ? '' : '\n'}${LINHA_IGNORA}\n`, 'utf8');
  }
}

/** As linhas KEY="valor" do `supabase status -o env`. */
export function lerStatusEnv(texto: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const linha of texto.split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(?:"(.*)"|(.*))$/.exec(linha.trim());
    if (m) out[m[1]!] = (m[2] ?? m[3] ?? '').trim();
  }
  return out;
}

export interface Chaves {
  /** A chave pública (anon): a que todo visitante do app recebe. */
  anon: string;
}

/** Roda o `supabase status -o env` do projeto. */
export function supabaseStatus(raiz: string): string {
  return execFileSync('supabase', ['status', '-o', 'env', '--workdir', raiz], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 60_000,
  });
}

/**
 * As chaves do Supabase local, lidas do próprio CLI. Confere que a API que o CLI diz é a mesma do
 * config.toml e que é local: chave de outro lugar nunca entra. Só a chave pública é usada; a de serviço
 * fica de fora de propósito (a inspeção prova o que um visitante e um usuário conseguem).
 */
export function chavesLocais(p: Pick<Projeto, 'raiz' | 'apiUrl'>, status: (raiz: string) => string = supabaseStatus): Chaves {
  let texto: string;
  try {
    texto = status(p.raiz);
  } catch {
    throw new ConfigError(`não consegui ler as chaves com "supabase status --workdir ${p.raiz}". O Supabase local do projeto está de pé?`);
  }
  const env = lerStatusEnv(texto);
  if (env.API_URL) {
    const api = assertLocalUrl(env.API_URL, 'API do supabase status');
    if (api.port !== p.apiUrl.port) {
      throw new ConfigError(`o supabase status diz a API na porta ${api.port}, e o config.toml diz ${p.apiUrl.port}. Confira qual Supabase está de pé.`);
    }
  }
  const anon = env.ANON_KEY || env.PUBLISHABLE_KEY;
  if (!anon) throw new ConfigError('o supabase status não trouxe a chave anon (ANON_KEY ou PUBLISHABLE_KEY).');
  return { anon };
}
