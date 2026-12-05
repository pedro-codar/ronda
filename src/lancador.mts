// O lançador da atualização automática. A tarefa do sistema (Agendador de Tarefas, launchd, systemd, cron) roda
// este arquivo, copiado para <projeto>/.ronda/dados/agenda/atualizar.mts, e ele roda `ronda atualizar` com o Ronda
// instalado MAIS NOVO da mesma origem de quem ligou (o mesmo marketplace, ou o mesmo clone). A tarefa não aponta para a pasta do plugin porque ela tem a versão no caminho e muda a cada
// atualização do plugin.
//
// Ele só lê: acha o Ronda, acerta o PATH (a tarefa roda sem terminal) e chama o comando. Não fala com a rede (quem
// faz o `git fetch` é o `ronda atualizar`) e só grava em .ronda/dados/agenda.json, quando não acha o Ronda.
//
// Sem dependência de nada do Ronda: precisa rodar mesmo quando a versão que o copiou já foi apagada.
import { existsSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { delimiter, join, relative, resolve, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';

export interface ConfigDoLancador {
  versao: 1;
  /** A pasta do projeto. */
  projeto: string;
  /** A pasta do Ronda que ligou a agenda (a do plugin, ou um clone do repositório). */
  ronda: string;
  /**
   * Quem ligou foi o plugin: a chave dele ("ronda@<marketplace>"). O lançador só roda o Ronda dessa chave. Sem ela,
   * quem ligou foi um clone, e só ele roda.
   */
  plugin?: string;
  /** A pasta do Claude Code (CLAUDE_CONFIG_DIR, ou ~/.claude): os plugins ficam em <claude>/plugins. */
  claude: string;
  /** As pastas do node e do git, que vão na frente do PATH. */
  path: string[];
}

/** A versão do Ronda numa pasta (o plugin.json com o nome ronda e o src/cli.ts), ou undefined. */
export function versaoDoRonda(dir: string): string | undefined {
  try {
    if (!existsSync(join(dir, 'src', 'cli.ts'))) return undefined;
    const p = JSON.parse(readFileSync(join(dir, '.claude-plugin', 'plugin.json'), 'utf8')) as { name?: unknown; version?: unknown };
    return p.name === 'ronda' && typeof p.version === 'string' ? p.version : undefined;
  } catch {
    return undefined;
  }
}

/** Compara duas versões x.y.z (o que não for número conta como 0). */
export function compararVersoes(a: string, b: string): number {
  const pa = a.split(/[.+-]/).map((x) => Number.parseInt(x, 10) || 0);
  const pb = b.split(/[.+-]/).map((x) => Number.parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  return 0;
}

const pastas = (dir: string): string[] => {
  try {
    // Um link para uma pasta (symlink, junção do Windows) também conta.
    return readdirSync(dir)
      .map((nome) => join(dir, nome))
      .filter((p) => {
        try {
          return statSync(p).isDirectory();
        } catch {
          return false;
        }
      });
  } catch {
    return [];
  }
};

const dentroDe = (filho: string, pai: string): boolean => {
  const r = relative(resolve(pai), resolve(filho));
  return r === '' || (!r.startsWith('..') && !isAbsolute(r));
};

type Instalados = { plugins?: Record<string, Array<{ installPath?: unknown }>> };

/** As pastas que o installed_plugins.json dá para uma chave ("ronda@<marketplace>"); undefined se ela não está lá. */
function instaladosDaChave(plugins: string, chave: string): string[] | undefined {
  try {
    const lista = (JSON.parse(readFileSync(join(plugins, 'installed_plugins.json'), 'utf8')) as Instalados).plugins?.[chave];
    if (!Array.isArray(lista)) return undefined;
    return lista.flatMap((e) => (typeof e.installPath === 'string' ? [e.installPath] : []));
  } catch {
    return undefined;
  }
}

/**
 * A chave do plugin ("ronda@<marketplace>") de uma pasta do cache dos plugins
 * (<claude>/plugins/cache/<marketplace>/ronda/<versão>), confirmada no installed_plugins.json. Fora do cache, ou sem a
 * confirmação, undefined.
 */
export function chaveDoPlugin(dir: string, claude: string): string | undefined {
  const plugins = join(claude, 'plugins');
  const rel = relative(resolve(join(plugins, 'cache')), resolve(dir));
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return undefined;
  const [marketplace, nome] = rel.split(/[\\/]/);
  if (!marketplace || nome !== 'ronda') return undefined;
  const chave = `ronda@${marketplace}`;
  return instaladosDaChave(plugins, chave) ? chave : undefined;
}

/**
 * O Ronda que a tarefa deve rodar, e só da MESMA origem de quem ligou a agenda: nunca um "ronda" de outro marketplace,
 * que rodaria código de outra pessoa em segundo plano.
 *   - Quem ligou foi um clone do repositório (fora dos plugins do Claude Code): é ele, e só ele.
 *   - Foi o plugin (`cfg.plugin`, "ronda@<marketplace>"): o mais novo entre o que o installed_plugins.json dá para essa
 *     chave e o cache desse marketplace (<claude>/plugins/cache/<marketplace>/ronda/<versão>), porque a pasta de quem
 *     ligou some quando o plugin atualiza. A chave não está mais instalada: nenhum.
 */
export function acharRonda(cfg: Pick<ConfigDoLancador, 'ronda' | 'claude' | 'plugin'>): string | undefined {
  const plugins = join(cfg.claude, 'plugins');
  const chave = cfg.plugin;
  if (!chave) return !dentroDe(cfg.ronda, plugins) && versaoDoRonda(cfg.ronda) ? cfg.ronda : undefined;
  const marketplace = /^ronda@([^\\/]+)$/.exec(chave)?.[1];
  if (!marketplace || marketplace === '.' || marketplace === '..') return undefined;
  const instalados = instaladosDaChave(plugins, chave);
  if (!instalados) return undefined;
  const doMarketplace = join(plugins, 'cache', marketplace, 'ronda');
  const candidatos = new Set<string>([...instalados.filter((d) => dentroDe(d, doMarketplace)), ...pastas(doMarketplace)]);
  let melhor: { dir: string; versao: string } | undefined;
  for (const dir of candidatos) {
    const versao = versaoDoRonda(dir);
    if (versao && (!melhor || compararVersoes(versao, melhor.versao) > 0)) melhor = { dir, versao };
  }
  return melhor?.dir;
}

/** Anota em agenda.json que a tarefa rodou e não achou o Ronda (o painel não tem como mudar sem ele). */
function anotarSemRonda(projeto: string, agora = new Date()): void {
  const arq = join(projeto, '.ronda', 'dados', 'agenda.json');
  try {
    const a = JSON.parse(readFileSync(arq, 'utf8')) as Record<string, unknown> & { ultimo_erro?: { desde?: string } };
    const desde = a.ultimo_erro?.desde ?? (typeof a.ultimo_sucesso === 'string' ? a.ultimo_sucesso : agora.toISOString());
    const novo = { ...a, ultima_execucao: agora.toISOString(), ultimo_erro: { quando: agora.toISOString(), desde, tipo: 'ronda', detalhe: 'o Ronda que ligou a atualização não está mais instalado' } };
    const tmp = `${arq}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(novo, null, 2)}\n`, 'utf8');
    renameSync(tmp, arq);
  } catch {
    // sem agenda.json: nada a anotar
  }
}

export async function lancar(cfg: ConfigDoLancador): Promise<number> {
  process.env.PATH = [...cfg.path, process.env.PATH ?? ''].filter(Boolean).join(delimiter);
  const ronda = acharRonda(cfg);
  if (!ronda) {
    anotarSemRonda(cfg.projeto);
    return 1;
  }
  process.chdir(cfg.projeto);
  const cli = (await import(pathToFileURL(join(ronda, 'src', 'cli.ts')).href)) as { rodar: (argv: string[]) => number };
  return cli.rodar(['atualizar', '--projeto', cfg.projeto]);
}

if (import.meta.main) {
  const cfg = JSON.parse(readFileSync(join(import.meta.dirname, 'lancador.json'), 'utf8')) as ConfigDoLancador;
  process.exitCode = await lancar(cfg);
}
