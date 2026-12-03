// Quem manda a requisição (`--como`) e o login dela.
//
// O login é um POST no Auth, e o Auth tem limite de tentativas. Se cada `req` logasse de novo, uma inspeção
// gastaria esse limite e estragaria justamente a prova de "sem limite". Por isso o token fica guardado em
// <projeto>/.ronda/dados/sessoes.json (fora do git, só desta máquina) até faltar um minuto para vencer.
import { existsSync, readFileSync } from 'node:fs';
import { loginSession, LoginError } from './http.ts';
import { withLock, writeFileAtomic } from './lock.ts';
import { CONTA_NOVA, contaNovaDoComo, pedeContaNova, type ContaNova } from './contas-novas.ts';
import { contaDe, SEM_LOGIN, type Cenario, type Conta } from './perfil.ts';

export type Sender = { kind: 'anon' } | { kind: 'user'; conta: Conta } | { kind: 'nova'; conta: ContaNova };

/**
 * Lê o `--como`: sem-login, o apelido (ou e-mail) de uma conta do cenário, ou uma conta nova (`nova`, a última
 * que o `req` cadastrou, ou o e-mail de uma delas). Fora delas, nada loga.
 */
export function parseSender(como: string, cenario: Cenario, novas: readonly ContaNova[] = []): Sender {
  const c = como.trim().toLowerCase();
  if (c === SEM_LOGIN) return { kind: 'anon' };
  const conta = contaDe(cenario, c);
  if (conta) return { kind: 'user', conta };
  if (pedeContaNova(c)) {
    const nova = contaNovaDoComo(c, novas);
    if (nova) return { kind: 'nova', conta: nova };
    throw new Error(
      c === CONTA_NOVA
        ? 'ainda não há conta nova cadastrada: o req cadastra uma com {{email_novo}} (veja o _COMO-USAR.md do catálogo).'
        : `a conta nova ${c} não está em .ronda/dados/contas-novas.json (o cenario apagar a tirou?).`,
    );
  }
  throw new Error(`--como inválido: "${como}". Use ${[SEM_LOGIN, ...Object.keys(cenario.contas), CONTA_NOVA].join(', ')}.`);
}

/** O nome com que a evidência guarda quem mandou: sem-login, o apelido, ou "nova" (o e-mail vai à parte). */
export function senderName(s: Sender): string {
  if (s.kind === 'anon') return SEM_LOGIN;
  return s.kind === 'nova' ? CONTA_NOVA : s.conta.apelido;
}

/** A variável que o curl da evidência usa no Authorization (o token nunca vai para o arquivo). */
export function senderVariable(s: Sender): string {
  return s.kind === 'anon' ? 'ANON_KEY' : tokenVariable(senderName(s));
}

export const tokenVariable = (apelido: string): string => `TOKEN_${apelido.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`;

/** A conta nova não entra porque o Auth local pede a confirmação do e-mail. */
export class ContaNaoConfirmada extends Error {
  override name = 'ContaNaoConfirmada';
  readonly email: string;
  constructor(email: string) {
    super(`a conta nova ${email} ainda não confirmou o e-mail (o Auth local pede confirmação)`);
    this.email = email;
  }
}

interface Cached {
  token: string;
  /** Segundos desde 1970, como o Auth devolve. */
  expiresAt: number;
}

function readCache(file: string): Record<string, Cached> {
  try {
    return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, Cached>) : {};
  } catch {
    return {};
  }
}

export interface SessionFiles {
  file: string;
  locksDir: string;
}

function updateCache(f: SessionFiles, change: (cache: Record<string, Cached>) => boolean): void {
  withLock(
    'sessoes',
    () => {
      const cache = readCache(f.file);
      if (change(cache)) writeFileAtomic(f.file, JSON.stringify(cache, null, 2));
    },
    { dir: f.locksDir, what: 'gravar os logins guardados' },
  );
}

/** Esquece o login guardado de uma conta: o próximo `credentialsFor` entra de novo. */
export function forgetSession(email: string, f: SessionFiles): void {
  updateCache(f, (cache) => {
    if (!(email in cache)) return false;
    delete cache[email];
    return true;
  });
}

/** Esquece todos os logins guardados: o cenário foi refeito e nenhuma conta antiga vale. */
export function forgetAllSessions(f: SessionFiles): void {
  updateCache(f, (cache) => {
    const had = Object.keys(cache).length > 0;
    for (const email of Object.keys(cache)) delete cache[email];
    return had;
  });
}

/** A chave anon e o token de quem manda (sem login, o token é a própria chave anon). */
export async function credentialsFor(
  apiUrl: URL,
  anon: string,
  sender: Sender,
  senha: string,
  f: SessionFiles,
): Promise<{ token: string; cached: boolean }> {
  if (sender.kind === 'anon') return { token: anon, cached: false };
  const email = sender.conta.email;
  const hit = readCache(f.file)[email];
  if (hit && hit.expiresAt - 60 > Date.now() / 1000) return { token: hit.token, cached: true };
  let session;
  try {
    session = await loginSession(apiUrl, anon, email, sender.kind === 'nova' ? sender.conta.senha : senha);
  } catch (err) {
    if (sender.kind === 'nova') {
      if (err instanceof LoginError && /email_not_confirmed|not confirmed/i.test(err.message)) throw new ContaNaoConfirmada(email);
      throw err;
    }
    throw new Error(`${(err as Error).message}. As contas do cenário existem? Rode "cenario conferir" (ou "cenario criar").`);
  }
  const expiresAt = typeof session.expires_at === 'number' ? session.expires_at : Math.floor(Date.now() / 1000) + 3000;
  updateCache(f, (latest) => {
    latest[email] = { token: session.access_token, expiresAt };
    return true;
  });
  return { token: session.access_token, cached: false };
}
