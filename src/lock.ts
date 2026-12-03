// As travas entre processos. Várias sessões do Claude podem rodar o Ronda ao mesmo tempo no mesmo projeto,
// e o que é de todas (o número da evidência do dia, o achados.json, os logins guardados) não pode sair
// repetido nem ser apagado por quem grava por cima. A trava é um arquivo em <dados>/travas/<nome>.trava,
// criado com "só se não existir" (o sistema garante que só um processo consegue). Quem não consegue espera
// e tenta de novo; a trava de um processo que morreu (ou esquecida há mais de 10 minutos) é desfeita.
//
// A trava velha só se desfaz pela GERAÇÃO: cada arquivo de trava é uma geração (a identidade do arquivo
// no disco e o conteúdo). Quem desfaz a trava velha segura antes a guarda <nome>.trava.quebra, confere de
// novo, com ela, que a geração morta ainda está no lugar, e a tira do lugar renomeando (só apaga se pegou
// a MESMA geração que viu). Sem isso, entre ler o dono morto e apagar o arquivo pelo nome, outro processo
// podia ter pegado a trava, e era a trava VIVA dele que saía: duas sessões dentro da trava ao mesmo tempo.
//
// Tudo síncrono de propósito: quem grava (evidência, achados) é síncrono, e a espera é curta.
import { closeSync, existsSync, fstatSync, linkSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { hostname } from 'node:os';
import { dirname, join } from 'node:path';

/** Quanto se espera por uma trava antes de desistir dizendo quem a segura. */
export const LOCK_WAIT_MS = 60_000;
/** Trava mais velha que isto é de alguém que travou (o processo pode ter morrido em outra máquina). */
export const LOCK_STALE_MS = 10 * 60_000;
/** A guarda de quem desfaz uma trava velha dura milissegundos; mais velha que isto, quem a pegou morreu. */
const BREAK_GUARD_STALE_MS = 30_000;
/** Quanto se insiste num erro passageiro do Windows (ler, renomear) antes de desistir. */
const TRANSIENT_RETRY_MS = 5_000;

export class LockTimeoutError extends Error {}

interface Holder {
  pid: number;
  host: string;
  since: string;
  what: string;
}

/** Uma geração da trava: o arquivo como foi visto e quem o criou. */
export interface Generation {
  /** Volume, número do arquivo no disco e o texto: outro arquivo com o mesmo nome é outra geração. */
  id: string;
  mtimeMs: number;
  holder?: Holder;
}

/** As travas que este processo já segura: pedir de novo a mesma não espera por si mesmo. */
const held = new Map<string, number>();

/** No Windows, o arquivo que outro processo renomeia ou apaga no mesmo instante dá um destes por um instante. */
const TRANSIENT = new Set(['EPERM', 'EACCES', 'EBUSY']);
const codeOf = (err: unknown): string => (err as NodeJS.ErrnoException).code ?? '';

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return codeOf(err) === 'EPERM';
  }
}

const generationOf = (st: { dev: bigint; ino: bigint; mtimeMs: bigint }, text: string, holder?: Holder): Generation => ({
  id: `${st.dev}:${st.ino}:${text}`,
  mtimeMs: Number(st.mtimeMs),
  ...(holder ? { holder } : {}),
});

/** A geração que está no lugar agora: identidade e conteúdo lidos do MESMO arquivo aberto. */
export function observe(file: string, settle = false): Generation | undefined {
  let fd: number;
  const start = Date.now();
  for (;;) {
    try {
      fd = openSync(file, 'r');
      break;
    } catch (err) {
      if (!settle || !TRANSIENT.has(codeOf(err)) || Date.now() - start > TRANSIENT_RETRY_MS) return undefined;
      sleepSync(10);
    }
  }
  try {
    const st = fstatSync(fd, { bigint: true });
    const text = readFileSync(fd, 'utf8');
    let holder: Holder | undefined;
    try {
      holder = JSON.parse(text) as Holder;
    } catch {
      // Arquivo ainda sem conteúdo: o dono acabou de criar e está escrevendo.
    }
    return generationOf(st, text, holder);
  } catch {
    return undefined;
  } finally {
    closeSync(fd);
  }
}

/** A geração ficou para trás: passou do prazo, o processo dela morreu, ou é deste processo sem que ele a segure. */
function staleGeneration(file: string, g: Generation, now = Date.now()): boolean {
  if (now - g.mtimeMs > LOCK_STALE_MS) return true;
  if (!g.holder || g.holder.host !== hostname()) return false;
  if (g.holder.pid === process.pid) return !held.has(file);
  return !isAlive(g.holder.pid);
}

/** A trava que está no lugar ficou para trás. */
export function isStale(file: string, now = Date.now()): boolean {
  const g = observe(file);
  return g !== undefined && staleGeneration(file, g, now);
}

/** Tira do lugar a geração `id` e a apaga, se for ela que está lá. Veio outra geração: devolve ao lugar. */
function removeGeneration(file: string, id: string): boolean {
  const aside = `${file}.${process.pid}-${Date.now()}-${Math.floor(Math.random() * 1e9)}.fora`;
  const start = Date.now();
  for (;;) {
    try {
      renameSync(file, aside);
      break;
    } catch (err) {
      if (!TRANSIENT.has(codeOf(err)) || Date.now() - start > TRANSIENT_RETRY_MS) return false;
      sleepSync(10);
    }
  }
  const got = observe(aside, true);
  if (got?.id !== id) {
    try {
      linkSync(aside, file);
    } catch {
      // o lugar já tem outra geração
    }
  }
  rmSync(aside, { force: true });
  return got?.id === id;
}

/** Desfaz a geração velha `seen`, segurando a guarda. Diz se desfez. */
export function breakStale(file: string, seen: Generation): boolean {
  const guard = `${file}.quebra`;
  let fd: number;
  try {
    fd = openSync(guard, 'wx');
  } catch {
    try {
      if (Date.now() - statSync(guard).mtimeMs > BREAK_GUARD_STALE_MS) rmSync(guard, { force: true });
    } catch {
      // a guarda já saiu
    }
    return false;
  }
  closeSync(fd);
  try {
    const now = observe(file);
    if (!now || now.id !== seen.id || !staleGeneration(file, now)) return false;
    return removeGeneration(file, seen.id);
  } finally {
    try {
      rmSync(guard, { force: true });
    } catch {
      // esquecida, ela sai pelo prazo
    }
  }
}

function create(file: string, holder: Holder): Generation | 'exists' | 'busy' {
  let fd: number;
  try {
    fd = openSync(file, 'wx');
  } catch (err) {
    const code = codeOf(err);
    if (code === 'EEXIST') return 'exists';
    if (TRANSIENT.has(code)) return 'busy';
    throw err;
  }
  let made: Generation | undefined;
  try {
    const text = JSON.stringify(holder);
    writeSync(fd, text);
    made = generationOf(fstatSync(fd, { bigint: true }), text, holder);
    return made;
  } finally {
    closeSync(fd);
    if (!made) rmSync(file, { force: true });
  }
}

function holderText(file: string): string {
  for (let attempt = 0; attempt < 10; attempt++) {
    const h = observe(file)?.holder;
    if (h) return `o processo ${h.pid} (${h.what}, desde ${h.since})`;
    sleepSync(10);
  }
  return 'outro processo';
}

const fileOf = (name: string, dir: string): string => join(dir, `${name.replace(/[^a-z0-9._-]+/gi, '-')}.trava`);

export interface LockOptions {
  /** A pasta das travas (<dados>/travas do projeto). */
  dir: string;
  what?: string;
  waitMs?: number;
}

/** Roda `fn` segurando a trava `name`: nenhum outro processo roda nada com a mesma trava ao mesmo tempo. */
export function withLock<T>(name: string, fn: () => T, opts: LockOptions): T {
  const file = fileOf(name, opts.dir);
  const mine = held.get(file) ?? 0;
  if (mine > 0) {
    held.set(file, mine + 1);
    try {
      return fn();
    } finally {
      held.set(file, held.get(file)! - 1);
    }
  }
  mkdirSync(opts.dir, { recursive: true });
  const waitMs = opts.waitMs ?? LOCK_WAIT_MS;
  const start = Date.now();
  let generation: Generation;
  for (;;) {
    const got = create(file, { pid: process.pid, host: hostname(), since: new Date().toISOString(), what: opts.what ?? name });
    if (typeof got === 'object') {
      generation = got;
      break;
    }
    if (got === 'exists') {
      const seen = observe(file);
      if (seen && staleGeneration(file, seen) && breakStale(file, seen)) continue;
    }
    if (Date.now() - start > waitMs) {
      throw new LockTimeoutError(
        `a trava "${name}" está com ${holderText(file)} há mais de ${Math.round(waitMs / 1000)} s. ` +
          `Se ninguém mais está rodando o Ronda neste projeto, apague ${file}.`,
      );
    }
    sleepSync(got === 'busy' ? 5 + Math.floor(Math.random() * 20) : 20 + Math.floor(Math.random() * 60));
  }
  held.set(file, 1);
  try {
    return fn();
  } finally {
    held.delete(file);
    release(file, generation);
  }
}

/** Solta só a própria geração (passado o prazo, outra sessão pode tê-la desfeito e pegado a trava). */
export function release(file: string, generation: Generation): void {
  if (Date.now() - generation.mtimeMs >= LOCK_STALE_MS - 60_000) {
    removeGeneration(file, generation.id);
    return;
  }
  const start = Date.now();
  for (;;) {
    try {
      rmSync(file, { force: true });
      return;
    } catch (err) {
      if (!TRANSIENT.has(codeOf(err)) || Date.now() - start > TRANSIENT_RETRY_MS) return;
      sleepSync(10);
    }
  }
}

/**
 * Lê o arquivo inteiro; sem ele, `undefined`. Nunca devolve "vazio" por um erro de leitura: quem lê para
 * gravar em cima (o achados.json) apagaria o que as outras sessões gravaram.
 */
export function readFileSettled(file: string): string | undefined {
  const start = Date.now();
  for (;;) {
    try {
      return readFileSync(file, 'utf8');
    } catch (err) {
      const code = codeOf(err);
      if (code === 'ENOENT') return undefined;
      if (!TRANSIENT.has(code) || Date.now() - start > TRANSIENT_RETRY_MS) throw err;
      sleepSync(20);
    }
  }
}

/** Grava o arquivo inteiro de uma vez: escreve ao lado e troca pelo nome certo. */
export function writeFileAtomic(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, text, 'utf8');
  const start = Date.now();
  for (;;) {
    try {
      renameSync(tmp, file);
      return;
    } catch (err) {
      if (!TRANSIENT.has(codeOf(err)) || Date.now() - start > TRANSIENT_RETRY_MS) {
        if (existsSync(tmp)) rmSync(tmp, { force: true });
        throw err;
      }
      sleepSync(20);
    }
  }
}
