// O laboratório do ar: um 2º Supabase local com o CÓDIGO do commit que está no ar, para provar o que está
// publicado sem nunca tocar na produção. Nada daqui fala com endereço fora da máquina: o código sai do git local
// (sem fetch), os dados são o cenário do perfil (as duas empresas de teste com os canários) e toda URL passa pela
// trava de só-local.
//
//   1. qual commit está no ar: o perfil diz (no_ar: a ponta de uma branch, a tag mais nova de um padrão ou um
//      comando local), ou a pessoa diz (`lab subir --commit <ref>`);
//   2. o código daquele commit sai do git para uma pasta temporária, fora do projeto (um índice próprio do git,
//      que não mexe no índice, na branch nem nos arquivos do projeto);
//   3. o config.toml da cópia ganha um project_id próprio e todas as portas andam o deslocamento do perfil, para
//      os dois Supabase ficarem de pé juntos;
//   4. `supabase start` na cópia aplica as migrations daquele commit; o cenário de hoje (`.ronda/cenario.json`)
//      é criado lá;
//   5. o estado fica em `<projeto>/.ronda/dados/laboratorio/estado.json`, e todo comando com `--lab` aponta para
//      ele (contexto.ts).
//
// Derrubar (`lab parar`) para só o Supabase da cópia, pelo project_id dela, depois de conferir que não é o do
// desenvolvimento.
import { execFileSync, execSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join, relative, resolve, isAbsolute } from 'node:path';
import { assertLocalUrl } from './guard.ts';
import { writeFileAtomic } from './lock.ts';
import type { Perfil } from './perfil-projeto.ts';
import { ConfigError, lerPortas, type Projeto } from './projeto.ts';

export const ESTADO_DO_LAB = 'estado.json';
/** Os serviços que o laboratório não sobe: não entram em nenhuma prova e pesam. */
export const SERVICOS_FORA_DO_LAB = ['vector', 'logflare', 'imgproxy', 'studio'] as const;
/** As chaves de porta do config.toml, em qualquer seção. */
const CHAVES_DE_PORTA = new Set(['port', 'shadow_port', 'smtp_port', 'pop3_port', 'inspector_port']);
/** As portas que o Supabase usa mesmo sem a linha no config.toml (o padrão do CLI). */
const PORTAS_SEM_LINHA: Array<{ secao: string; chave: string; padrao: number }> = [
  { secao: 'api', chave: 'port', padrao: 54321 },
  { secao: 'db', chave: 'port', padrao: 54322 },
  { secao: 'db', chave: 'shadow_port', padrao: 54320 },
  { secao: 'db.pooler', chave: 'port', padrao: 54329 },
  { secao: 'studio', chave: 'port', padrao: 54323 },
  { secao: 'inbucket', chave: 'port', padrao: 54324 },
  { secao: 'analytics', chave: 'port', padrao: 54327 },
  { secao: 'edge_runtime', chave: 'inspector_port', padrao: 8083 },
];
/** As seções que o laboratório precisa ter com porta, mesmo que o config.toml não as traga. */
const SECOES_OBRIGATORIAS = new Set(['api', 'db', 'inbucket']);

export interface EstadoDoLab {
  versao: 1;
  /** O commit completo que está no laboratório. */
  commit: string;
  curto: string;
  /** De onde veio o commit, em palavras: "a branch main", "a tag v1.2", "o comando ...", "--commit". */
  origem: string;
  /** A data do commit (ISO). */
  dataDoCommit: string;
  /** Quando o laboratório subiu (ISO). */
  subiuEm: string;
  projectId: string;
  /** O project_id do desenvolvimento, para o `lab parar` nunca derrubar o Supabase errado. */
  projectIdDoDev?: string;
  portas: { api: number; db: number; email: number };
  /** A raiz do projeto dentro da cópia (onde fica o supabase/). */
  codigo: string;
  /** A pasta da cópia inteira, que o `lab parar` apaga. */
  pasta: string;
  /** O cenário no laboratório: criado e conferido, ou o que deu errado. */
  cenario?: { ok: boolean; nota: string };
}

/** `<projeto>/.ronda/dados/laboratorio`: o estado e o que o Ronda grava quando roda contra o laboratório. */
export const pastaDoLab = (dev: Pick<Projeto, 'dadosDir'>): string => join(dev.dadosDir, 'laboratorio');
export const arquivoDoEstado = (dev: Pick<Projeto, 'dadosDir'>): string => join(pastaDoLab(dev), ESTADO_DO_LAB);

/** A raiz das cópias do laboratório, no temporário da máquina. Só o que está aqui dentro o `lab parar` apaga. */
export const RAIZ_DAS_COPIAS = (): string => join(tmpdir(), 'ronda-laboratorio');

export function lerEstadoDoLab(dev: Pick<Projeto, 'dadosDir'>): EstadoDoLab | undefined {
  const arquivo = arquivoDoEstado(dev);
  if (!existsSync(arquivo)) return undefined;
  try {
    const e = JSON.parse(readFileSync(arquivo, 'utf8')) as EstadoDoLab;
    if (typeof e.commit !== 'string' || typeof e.projectId !== 'string' || typeof e.codigo !== 'string' || typeof e.pasta !== 'string') {
      throw new Error('forma errada');
    }
    return e;
  } catch (err) {
    throw new ConfigError(`${arquivo} está estragado (${(err as Error).message}): rode "lab parar" e "lab subir" de novo.`);
  }
}

export function gravarEstadoDoLab(dev: Pick<Projeto, 'dadosDir'>, e: EstadoDoLab): void {
  mkdirSync(pastaDoLab(dev), { recursive: true });
  writeFileAtomic(arquivoDoEstado(dev), `${JSON.stringify(e, null, 2)}\n`);
}

/** O project_id do laboratório: o do perfil, ou o do config.toml com "-lab". */
export function projectIdDoLab(dev: Pick<Projeto, 'raiz' | 'projectId'>, lab: Perfil['laboratorio']): string {
  const id = lab.project_id ?? `${(dev.projectId ?? basename(dev.raiz)).replace(/[^A-Za-z0-9_.-]/g, '-')}-lab`;
  if (dev.projectId && id === dev.projectId) {
    throw new ConfigError(`o project_id do laboratório (${id}) é o mesmo do desenvolvimento: mude "laboratorio.project_id" no perfil.`);
  }
  return id;
}

/**
 * O config.toml do laboratório: o mesmo do commit, com o project_id trocado e cada porta andando o deslocamento
 * (as que não têm linha recebem o padrão do CLI andado). Devolve o texto e todas as portas do laboratório.
 */
export function configDoLab(toml: string, opts: { projectId: string; deslocamento: number }): { texto: string; portas: number[] } {
  const linhas = toml.split(/\r?\n/);
  const vistas = new Set<string>();
  const secoes = new Map<string, number>();
  const portas: number[] = [];
  let secao = '';
  let temProjectId = false;
  const anda = (n: number, onde: string) => {
    const nova = n + opts.deslocamento;
    if (nova > 65535) throw new ConfigError(`a porta ${onde} (${n}) passa de 65535 com o deslocamento ${opts.deslocamento}: diminua "laboratorio.deslocamento" no perfil.`);
    portas.push(nova);
    return nova;
  };
  const saida = linhas.map((linha, i) => {
    const cab = /^\s*\[([A-Za-z0-9_.-]+)\]\s*(#.*)?$/.exec(linha);
    if (cab) {
      secao = cab[1]!;
      secoes.set(secao, i);
      return linha;
    }
    if (secao === '' && /^\s*project_id\s*=/.test(linha)) {
      temProjectId = true;
      return `project_id = "${opts.projectId}"`;
    }
    const m = /^(\s*)([A-Za-z_]+)(\s*=\s*)(\d+)(.*)$/.exec(linha);
    if (m && CHAVES_DE_PORTA.has(m[2]!)) {
      vistas.add(`${secao}.${m[2]}`);
      return `${m[1]}${m[2]}${m[3]}${anda(Number(m[4]), `[${secao}] ${m[2]}`)}${m[5]}`;
    }
    return linha;
  });
  // As portas sem linha: a linha nova entra logo depois do cabeçalho da seção (ou numa seção nova no fim).
  const depoisDe = new Map<number, string[]>();
  const noFim: string[] = [];
  for (const p of PORTAS_SEM_LINHA) {
    if (vistas.has(`${p.secao}.${p.chave}`)) continue;
    const at = secoes.get(p.secao);
    if (at === undefined && !SECOES_OBRIGATORIAS.has(p.secao)) continue;
    const linha = `${p.chave} = ${anda(p.padrao, `[${p.secao}] ${p.chave} (padrão do CLI)`)}`;
    if (at !== undefined) depoisDe.set(at, [...(depoisDe.get(at) ?? []), linha]);
    else noFim.push('', `[${p.secao}]`, linha);
  }
  const final: string[] = [];
  if (!temProjectId) final.push(`project_id = "${opts.projectId}"`);
  saida.forEach((l, i) => {
    final.push(l);
    final.push(...(depoisDe.get(i) ?? []));
  });
  final.push(...noFim);
  return { texto: `# Laboratório do Ronda: cópia do config.toml do commit no ar, com project_id e portas próprios.\n${final.join('\n')}\n`, portas };
}

// ---------------------------------------------------------------------------------------------------------
// O git: só leitura e sem rede.

type Git = (args: string[], env?: Record<string, string>) => string;

const gitDe =
  (raiz: string): Git =>
  (args, env) =>
    execFileSync('git', ['-C', raiz, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 120_000,
      maxBuffer: 64 * 1024 * 1024,
      ...(env ? { env: { ...process.env, ...env } } : {}),
    }).trim();

function tenta(git: Git, args: string[]): string | undefined {
  try {
    return git(args) || undefined;
  } catch {
    return undefined;
  }
}

export interface CommitDoAr {
  commit: string;
  curto: string;
  data: string;
  origem: string;
}

/** O commit de uma referência (commit, tag ou branch), ou undefined. */
export function commitDe(raiz: string, ref: string, git: Git = gitDe(raiz)): Omit<CommitDoAr, 'origem'> | undefined {
  if (!/^[^\s-][^\s]*$/.test(ref)) return undefined;
  const commit = tenta(git, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  if (!commit) return undefined;
  const info = tenta(git, ['log', '-1', '--format=%h%x09%cI', commit]);
  const [curto, data] = (info ?? '').split('\t');
  return { commit, curto: curto || commit.slice(0, 7), data: data ?? '' };
}

/**
 * Qual commit está no ar, pelo perfil (ou o `--commit` dado). Só lê o git local: uma branch remota só vale como
 * estava no último fetch da pessoa.
 */
export function commitDoAr(
  raiz: string,
  noAr: Perfil['no_ar'],
  opts: { commit?: string; origem?: string; rodar?: (comando: string) => string; git?: Git } = {},
): CommitDoAr {
  const git = opts.git ?? gitDe(raiz);
  if (tenta(git, ['rev-parse', '--is-inside-work-tree']) !== 'true') {
    throw new ConfigError('o projeto não é um repositório git: o laboratório tira o código do ar do git local.');
  }
  const achou = (ref: string, origem: string): CommitDoAr => {
    const c = commitDe(raiz, ref, git);
    if (!c) throw new ConfigError(`não achei o commit de "${ref}" no git local (${origem}). Se o ar está num remoto, a pessoa faz o fetch antes.`);
    return { ...c, origem };
  };
  if (opts.commit) return achou(opts.commit, opts.origem ?? '--commit');
  switch (noAr.fonte) {
    case 'branch':
      return achou(noAr.ref!, `a branch ${noAr.ref}`);
    case 'tag': {
      const padrao = noAr.ref!;
      const tag = tenta(git, ['for-each-ref', '--sort=-version:refname', '--sort=-creatordate', '--count=1', '--format=%(refname:short)', `refs/tags/${padrao}`]);
      if (!tag) throw new ConfigError(`nenhuma tag do padrão "${padrao}" no git local.`);
      return achou(`refs/tags/${tag}`, `a tag ${tag}`);
    }
    case 'comando': {
      const rodar = opts.rodar ?? ((c: string) => execSync(c, { cwd: raiz, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 }));
      let saida: string;
      try {
        saida = rodar(noAr.comando!);
      } catch (err) {
        throw new ConfigError(`o comando do no_ar ("${noAr.comando}") falhou: ${(err as Error).message.split('\n')[0]}`);
      }
      const ref = saida.split(/\r?\n/).map((l) => l.trim()).find(Boolean);
      if (!ref) throw new ConfigError(`o comando do no_ar ("${noAr.comando}") não escreveu nada.`);
      return achou(ref, `o comando ${noAr.comando}`);
    }
    default:
      throw new ConfigError(
        noAr.fonte === 'manual'
          ? `o perfil diz que o ar se sabe à mão (${noAr.nota ?? 'sem nota'}): passe o commit, "lab subir --commit <commit|tag|branch>".`
          : 'o perfil não sabe o que está no ar (no_ar "desconhecido"): passe o commit, "lab subir --commit <commit|tag|branch>", ou diga no perfil como saber.',
      );
  }
}

/**
 * Tira o código do commit para `destino`, sem tocar no projeto: o git escreve num índice próprio (um arquivo ao
 * lado da cópia) e faz o checkout dele na pasta nova. Só a pasta do projeto (o que está abaixo da raiz, num
 * monorepo) sai. O LFS não baixa nada.
 */
export function tirarCodigo(raiz: string, commit: string, destino: string, indice: string, git: Git = gitDe(raiz)): void {
  const prefixo = (tenta(git, ['rev-parse', '--show-prefix']) ?? '').replace(/\\/g, '/');
  const config = `${commit}:${prefixo}supabase/config.toml`;
  if (tenta(git, ['cat-file', '-t', config]) !== 'blob') {
    throw new ConfigError(`o commit ${commit.slice(0, 7)} não tem ${prefixo}supabase/config.toml: o que está no ar não é um projeto Supabase daquela pasta?`);
  }
  const arvore = prefixo ? `${commit}:${prefixo.replace(/\/$/, '')}` : `${commit}^{tree}`;
  mkdirSync(destino, { recursive: true });
  const env = { GIT_INDEX_FILE: indice, GIT_LFS_SKIP_SMUDGE: '1' };
  try {
    git(['read-tree', arvore], env);
    git([`--work-tree=${destino}`, 'checkout-index', '--all', '--force'], env);
  } finally {
    rmSync(indice, { force: true });
  }
}

// ---------------------------------------------------------------------------------------------------------
// As pastas e o projeto do laboratório.

/** A pasta da cópia deste projeto: no temporário, com o project_id e um pedaço do caminho do projeto. */
export function pastaDaCopia(dev: Pick<Projeto, 'raiz'>, projectId: string): string {
  const h = createHash('sha256').update(resolve(dev.raiz).toLowerCase()).digest('hex').slice(0, 8);
  return join(RAIZ_DAS_COPIAS(), `${projectId}-${h}`);
}

/** A pasta está dentro da raiz das cópias (e não é ela)? Só então o Ronda a apaga. */
export function ehCopiaDoLab(pasta: string): boolean {
  const rel = relative(RAIZ_DAS_COPIAS(), resolve(pasta));
  return Boolean(rel) && !rel.startsWith('..') && !isAbsolute(rel);
}

/** O projeto do laboratório: o config.toml da cópia, com o perfil e os dados do projeto de desenvolvimento. */
export function projetoDoLab(dev: Projeto, estado: EstadoDoLab): Projeto {
  const toml = join(estado.codigo, 'supabase', 'config.toml');
  if (!existsSync(toml)) throw new ConfigError(`a cópia do laboratório sumiu (${toml}): rode "lab parar" e "lab subir".`);
  const { projectId, portas } = lerPortas(readFileSync(toml, 'utf8'));
  if (projectId !== estado.projectId) throw new ConfigError(`o config.toml da cópia diz project_id ${projectId ?? '(nenhum)'}, e o estado diz ${estado.projectId}: rode "lab parar" e "lab subir".`);
  if (dev.projectId && projectId === dev.projectId) throw new ConfigError('o laboratório tem o mesmo project_id do desenvolvimento: recusado.');
  for (const k of ['api', 'db', 'email'] as const) {
    if (portas[k] === dev.portas[k]) throw new ConfigError(`o laboratório usa a porta ${portas[k]} (${k}), a mesma do desenvolvimento: recusado.`);
  }
  return {
    raiz: estado.codigo,
    rondaDir: dev.rondaDir,
    dadosDir: pastaDoLab(dev),
    projectId,
    portas,
    apiUrl: assertLocalUrl(`http://127.0.0.1:${portas.api}`, 'API do laboratório'),
    dbUrl: assertLocalUrl(`postgresql://postgres:postgres@127.0.0.1:${portas.db}/postgres`, 'banco do laboratório'),
    emailUrl: assertLocalUrl(`http://127.0.0.1:${portas.email}`, 'e-mail do laboratório'),
  };
}

/** Alguém já atende nesta porta, nesta máquina? */
export function portaOcupada(porta: number, timeoutMs = 800): Promise<boolean> {
  return new Promise((ok) => {
    const s = connect({ host: '127.0.0.1', port: porta });
    const fim = (v: boolean) => {
      s.destroy();
      ok(v);
    };
    s.setTimeout(timeoutMs, () => fim(false));
    s.once('connect', () => fim(true));
    s.once('error', () => fim(false));
  });
}

// ---------------------------------------------------------------------------------------------------------
// O Supabase CLI e o Docker.

export interface Saida {
  ok: boolean;
  texto: string;
}

export type Executor = (cmd: string, args: string[], timeoutMs: number) => Saida;

export const executar: Executor = (cmd, args, timeoutMs) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024, windowsHide: true });
  const texto = `${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? `\n${r.error.message}` : ''}`;
  return { ok: r.status === 0 && !r.error, texto };
};

/** As últimas linhas que dizem alguma coisa (sem o aviso de versão nova do CLI). */
export function cauda(texto: string, n = 12): string {
  return texto
    .split(/\r?\n/)
    .filter((l) => l.trim() && !/new version of Supabase CLI|recommend updating regularly/i.test(l))
    .slice(-n)
    .join('\n');
}

/** Os contêineres e volumes do Docker com o project_id (o rótulo que o CLI põe). undefined: sem Docker. */
export function restosNoDocker(projectId: string, exec: Executor = executar): { conteineres: string[]; volumes: string[] } | undefined {
  const filtro = `label=com.supabase.cli.project=${projectId}`;
  const c = exec('docker', ['ps', '-a', '--filter', filtro, '--format', '{{.Names}}'], 30_000);
  const v = exec('docker', ['volume', 'ls', '--filter', filtro, '--format', '{{.Name}}'], 30_000);
  if (!c.ok || !v.ok) return undefined;
  const lista = (t: string) => t.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  return { conteineres: lista(c.texto), volumes: lista(v.texto) };
}

/** O laboratório está de pé? (o `supabase status` da cópia responde, na porta da API da cópia) */
export function labDePe(estado: EstadoDoLab, exec: Executor = executar): boolean {
  if (!existsSync(join(estado.codigo, 'supabase', 'config.toml'))) return false;
  const r = exec('supabase', ['status', '-o', 'env', '--workdir', estado.codigo], 60_000);
  return r.ok && new RegExp(`API_URL="?http://127\\.0\\.0\\.1:${estado.portas.api}`).test(r.texto);
}

/** Escreve o config.toml do laboratório na cópia e devolve as portas dele. */
export function prepararConfig(codigo: string, opts: { projectId: string; deslocamento: number }): { portas: Projeto['portas']; todas: number[] } {
  const arquivo = join(codigo, 'supabase', 'config.toml');
  const { texto, portas } = configDoLab(readFileSync(arquivo, 'utf8'), opts);
  writeFileSync(arquivo, texto, 'utf8');
  return { portas: lerPortas(texto).portas, todas: portas };
}
