// `ambiente`: o que esta máquina tem, e qual modo vale. O RÁPIDO não precisa de nada além do Node; o COMPLETO
// precisa do Docker e do Supabase CLI (o Supabase local do projeto). A detecção só roda comandos de leitura
// (`docker info`, `supabase --version`, `supabase status`) e nunca instala nada.
//
// RONDA_SEM_DOCKER=1 força "não tem Docker" (o ensaio do primeiro uso numa máquina que tem).
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export interface Ambiente {
  node: { versao: string; ok: boolean };
  docker: { tem: boolean; forcado?: boolean; versao?: string };
  supabase_cli: { tem: boolean; versao?: string };
  /** O projeto tem supabase/config.toml (o completo sobe o Supabase local a partir dele). */
  config_toml: boolean;
  /** O Supabase local DESTE projeto está de pé. */
  supabase_local: boolean;
  /** O modo que dá para rodar já. */
  modo: 'completo' | 'rapido';
  /** O completo dá para configurar agora (Docker e CLI), mesmo que o Supabase local ainda não esteja de pé. */
  completo_possivel: boolean;
}

export type Rodar = (cmd: string, args: string[], timeoutMs: number) => string;

const rodarDeVerdade: Rodar = (cmd, args, timeoutMs) =>
  execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: timeoutMs, windowsHide: true });

function tenta(rodar: Rodar, cmd: string, args: string[], timeoutMs: number): string | undefined {
  try {
    return rodar(cmd, args, timeoutMs).trim();
  } catch {
    return undefined;
  }
}

export function detectarAmbiente(raiz: string, opcoes: { env?: NodeJS.ProcessEnv; rodar?: Rodar; nodeVersao?: string } = {}): Ambiente {
  const env = opcoes.env ?? process.env;
  const rodar = opcoes.rodar ?? rodarDeVerdade;
  const versao = opcoes.nodeVersao ?? process.versions.node;
  const nodeOk = Number(versao.split('.')[0]) >= 24;
  const forcado = env.RONDA_SEM_DOCKER === '1';
  const dockerVersao = forcado ? undefined : tenta(rodar, 'docker', ['info', '--format', '{{.ServerVersion}}'], 15_000);
  const temDocker = Boolean(dockerVersao);
  const cli = forcado ? undefined : tenta(rodar, 'supabase', ['--version'], 15_000);
  const configToml = existsSync(join(raiz, 'supabase', 'config.toml'));
  const local = temDocker && Boolean(cli) && configToml && Boolean(tenta(rodar, 'supabase', ['status', '-o', 'env', '--workdir', raiz], 60_000)?.includes('API_URL'));
  return {
    node: { versao, ok: nodeOk },
    docker: { tem: temDocker, ...(forcado ? { forcado: true } : {}), ...(dockerVersao ? { versao: dockerVersao } : {}) },
    supabase_cli: { tem: Boolean(cli), ...(cli ? { versao: cli.split(/\s+/).pop()! } : {}) },
    config_toml: configToml,
    supabase_local: local,
    modo: local ? 'completo' : 'rapido',
    completo_possivel: temDocker && Boolean(cli),
  };
}

/** O que dizer à pessoa sobre o completo, numa frase. */
export function fraseDoCompleto(a: Ambiente): string {
  if (a.supabase_local) return 'O Supabase local deste projeto está de pé: o modo completo pode rodar agora.';
  if (a.completo_possivel) {
    return a.config_toml
      ? 'Esta máquina tem Docker e o Supabase CLI: eu configuro o completo agora (sobe o Supabase local do projeto e cria as contas de teste).'
      : 'Esta máquina tem Docker e o Supabase CLI, mas o projeto não tem supabase/config.toml: o completo começa com "supabase init" e as migrations do projeto.';
  }
  const falta = [!a.docker.tem && 'o Docker', !a.supabase_cli.tem && 'o Supabase CLI'].filter(Boolean).join(' e ');
  return `O completo prova o resto (com login, escrita e as Edges) num Supabase local, sem tocar na produção; ele precisa de ${falta} nesta máquina.`;
}
