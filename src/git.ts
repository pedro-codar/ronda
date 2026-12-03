// O git do projeto, só leitura: em que branch está, o commit de agora e quando foi feito, o que a branch mudou
// nas migrations desde a base e se um commit já entrou na base. O Ronda nunca cria branch, commita nem sobe
// nada por aqui: quem faz isso é o Claude, pelo roteiro do conserto (skills/ronda/CONSERTAR.md).
import { execFileSync } from 'node:child_process';

function git(repo: string, args: string[]): string | undefined {
  try {
    return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return undefined;
  }
}

/** A pasta é um repositório git? */
export const isRepo = (repo: string): boolean => git(repo, ['rev-parse', '--is-inside-work-tree']) === 'true';

/** A branch atual, ou undefined (sem git, ou HEAD solto). */
export function currentBranch(repo: string): string | undefined {
  const b = git(repo, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
  return b || undefined;
}

/** O commit de agora (curto) e a data dele (ISO), ou undefined sem commit. */
export function headCommit(repo: string): { commit: string; date: string } | undefined {
  const out = git(repo, ['log', '-1', '--format=%h%x09%cI']);
  if (!out) return undefined;
  const [commit, date] = out.split('\t');
  return commit && date ? { commit, date } : undefined;
}

/** A referência existe (branch local ou remota)? */
export const refExists = (repo: string, ref: string): boolean => git(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]) !== undefined;

/** O commit já está dentro de `ref` (foi mesclado)? undefined quando não dá para saber. */
export function isMergedInto(repo: string, commit: string, ref: string): boolean | undefined {
  if (!refExists(repo, ref) || !refExists(repo, commit)) return undefined;
  try {
    execFileSync('git', ['-C', repo, 'merge-base', '--is-ancestor', commit, ref], { stdio: 'ignore' });
    return true;
  } catch (err) {
    return (err as { status?: number }).status === 1 ? false : undefined;
  }
}

export interface PathChange {
  /** A, M, D, R... (a primeira letra do --name-status). */
  status: string;
  path: string;
}

/** O que mudou numa pasta entre a base e o HEAD (o que a branch trouxe), com / nos caminhos. */
export function changedSince(repo: string, base: string, dir: string): PathChange[] | undefined {
  const out = git(repo, ['diff', '--name-status', '--no-renames', `${base}...HEAD`, '--', dir]);
  if (out === undefined) return undefined;
  return out
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => {
      const [status, ...rest] = l.split('\t');
      return { status: (status ?? '?').slice(0, 1), path: rest.join('\t').replace(/\\/g, '/') };
    });
}

/** O que está mexido e ainda não commitado numa pasta (git status --porcelain), com / nos caminhos. */
export function uncommitted(repo: string, dir: string): PathChange[] {
  const out = git(repo, ['status', '--porcelain', '--untracked-files=all', '--', dir]) ?? '';
  return out
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => ({ status: l.slice(0, 2).trim() || '?', path: l.slice(3).replace(/\\/g, '/') }));
}

/** O commit inteiro de uma referência (branch, tag, HEAD), ou undefined. */
export const revParse = (repo: string, ref: string): string | undefined => git(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]) || undefined;

/** Os arquivos que mudaram entre dois commits (com / nos caminhos), ou undefined quando não dá para saber. */
export function changedBetween(repo: string, from: string, to: string): string[] | undefined {
  const out = git(repo, ['diff', '--name-only', '--no-renames', from, to]);
  if (out === undefined) return undefined;
  return out.split(/\r?\n/).filter(Boolean).map((l) => l.replace(/\\/g, '/'));
}

/** O que está mexido e não commitado fora de uma pasta (o .ronda/, por exemplo), com / nos caminhos. */
export function uncommittedOutside(repo: string, dir: string): PathChange[] {
  const out = git(repo, ['status', '--porcelain', '--untracked-files=all', '--', '.', `:(exclude)${dir}`]) ?? '';
  return out
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => ({ status: l.slice(0, 2).trim() || '?', path: l.slice(3).replace(/\\/g, '/') }));
}

/**
 * O código que está na máquina é o da base? O HEAD já entrou em `base` e nada em supabase/ ficou sem commit (o
 * arquivo do git mexido, ou o arquivo novo numa das pastas dadas: as migrations, as Edges). undefined quando não
 * dá para saber (sem git, sem a base). É o que o reteste pergunta antes de fechar um achado aberto.
 */
export function codigoNaBase(repo: string, base: string, pastas: readonly string[]): boolean | undefined {
  if (!isRepo(repo)) return undefined;
  const dentro = isMergedInto(repo, 'HEAD', base);
  if (dentro !== true) return dentro;
  const limpas = pastas.map((p) => p.replace(/\\/g, '/').replace(/\/+$/, ''));
  const solto = uncommitted(repo, '.').filter(
    (c) => !c.path.startsWith('.ronda/') && ((c.status !== '??' && c.path.startsWith('supabase/')) || (c.status === '??' && limpas.some((p) => c.path.startsWith(`${p}/`)))),
  );
  return solto.length === 0;
}
