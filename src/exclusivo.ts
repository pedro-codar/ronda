// O exclusivo: a janela em que UMA pista faz o que é do projeto inteiro, e as outras esperam.
//
// As pistas (src/pista.ts) separam o cenário de cada inspeção: empresas, contas e canários próprios. A inspeção
// de uma área roda na sua pista sem travar ninguém. Mas há o que mexe com todas as pistas ao mesmo tempo:
//   - a configuração do Auth e do projeto (as URLs de retorno, o cadastro aberto, a confirmação do e-mail);
//   - a escrita que muda o estado de todos (o conserto aplicado no banco, a função global, o `db reset`);
//   - o lote (`req --repetir`): o limite de tentativas do Auth é por endereço, e todas as pistas mandam do
//     mesmo 127.0.0.1; dezenas de requisições de uma vez cansam o banco de todas;
//   - o reteste do projeto inteiro e a rodada `projeto-inteiro`.
// Para isso, a pista pega o exclusivo: enquanto ela está com ele, os comandos das OUTRAS pistas que falam com o
// banco ou a API (req, varredura, cenario, token, pista abrir e fechar) esperam até ele soltar (até 90 s; depois
// desistem com a saída 7, e a sessão repete o comando). Os da própria pista passam.
//
// A reserva fica em <dados>/exclusivo.json, gravada com a trava "exclusivo" (um processo de cada vez):
//   - à mão: `exclusivo pegar --para "<o quê>" [--pista N]` e `exclusivo soltar`, para uma sequência de passos.
//     Vence sozinha (60 min por padrão); pegar de novo com o mesmo "para" renova. Outro "para" em vigor: recusa;
//   - sozinha: o `req --repetir` pega a janela enquanto manda e solta no fim. Essa leva o número do processo:
//     se ele morrer no meio, a janela se desfaz.
// Sem --pista, quem pega é a pista 1 (o cenário de sempre), como antes das pistas.
import { rmSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { readFileSettled, withLock, writeFileAtomic } from './lock.ts';

export const EXCLUSIVO_MIN = 60;
/** Quanto um comando de outra pista espera a janela abrir antes de desistir (cabe numa chamada do Bash). */
export const esperaDoExclusivoMs = (): number => Number(process.env.RONDA_EXCLUSIVO_ESPERA_MS ?? 90_000);

export interface Exclusivo {
  para: string;
  desde: string;
  ate: string;
  /** A pista que está com a janela (sem ela, o registro é de antes das pistas: a 1). */
  pista?: number;
  /** Só na janela que o próprio comando pegou (o req --repetir): ela morre com o processo. */
  pid?: number;
  host?: string;
}

export class ExclusivoOcupado extends Error {}

export const arquivoDoExclusivo = (dadosDir: string): string => join(dadosDir, 'exclusivo.json');
export const pistaDoExclusivo = (ex: Exclusivo): number => ex.pista ?? 1;

function vivo(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** A reserva em vigor, ou nada (a vencida e a de um processo que morreu não contam). */
export function exclusivoAtual(dadosDir: string, agora = Date.now()): Exclusivo | undefined {
  let ex: Exclusivo;
  try {
    const texto = readFileSettled(arquivoDoExclusivo(dadosDir));
    if (texto === undefined) return undefined;
    ex = JSON.parse(texto) as Exclusivo;
  } catch {
    return undefined;
  }
  if (Date.parse(ex.ate) <= agora) return undefined;
  if (ex.pid !== undefined && ex.host === hostname() && ex.pid !== process.pid && !vivo(ex.pid)) return undefined;
  return ex;
}

export const descreverExclusivo = (ex: Exclusivo): string =>
  `o exclusivo está com "${ex.para}" (pista ${pistaDoExclusivo(ex)}) desde ${new Date(ex.desde).toLocaleTimeString('pt-BR')}, até ${new Date(ex.ate).toLocaleTimeString('pt-BR')} no máximo`;

/**
 * Pega (ou renova, com o mesmo `para` e a mesma pista) o exclusivo. Outro em vigor: recusa dizendo quem está.
 * Com `auto` (o req --repetir), a janela é do processo; se a mesma pista já está com a janela à mão, não a troca
 * (devolve `pegou: false`, e no fim não solta nada).
 */
export function pegarExclusivo(
  dadosDir: string,
  locksDir: string,
  para: string,
  opts: { minutos?: number; agora?: Date; pista?: number; auto?: boolean } = {},
): Exclusivo & { pegou?: boolean } {
  return withLock(
    'exclusivo',
    () => {
      const agora = opts.agora ?? new Date();
      const pista = opts.pista ?? 1;
      const atual = exclusivoAtual(dadosDir, agora.getTime());
      if (atual && opts.auto && pistaDoExclusivo(atual) === pista && atual.pid === undefined) return { ...atual, pegou: false };
      if (atual && (atual.para !== para || pistaDoExclusivo(atual) !== pista)) {
        throw new ExclusivoOcupado(`${descreverExclusivo(atual)}. Espere soltar (exclusivo ver), ou, se aquela sessão acabou, exclusivo soltar.`);
      }
      const ex: Exclusivo = {
        para,
        desde: atual?.desde ?? agora.toISOString(),
        ate: new Date(agora.getTime() + (opts.minutos ?? EXCLUSIVO_MIN) * 60_000).toISOString(),
        pista,
        ...(opts.auto ? { pid: process.pid, host: hostname() } : {}),
      };
      writeFileAtomic(arquivoDoExclusivo(dadosDir), JSON.stringify(ex, null, 2));
      return { ...ex, pegou: true };
    },
    { dir: locksDir, what: 'pegar o exclusivo' },
  );
}

/** Solta o exclusivo (com `pista`, só se é dela). Devolve o que estava em vigor e foi solto (ou nada). */
export function soltarExclusivo(dadosDir: string, locksDir: string, opts: { pista?: number } = {}): Exclusivo | undefined {
  return withLock(
    'exclusivo',
    () => {
      const atual = exclusivoAtual(dadosDir);
      if (atual && opts.pista !== undefined && pistaDoExclusivo(atual) !== opts.pista) return undefined;
      rmSync(arquivoDoExclusivo(dadosDir), { force: true });
      return atual;
    },
    { dir: locksDir, what: 'soltar o exclusivo' },
  );
}

const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Espera a janela de OUTRA pista fechar. A pista que está com ela passa direto. Passado o tempo de espera,
 * desiste (saída 7) dizendo quem está com a janela: a sessão repete o comando depois.
 */
export async function esperarExclusivo(dadosDir: string, pista: number, opts: { maxMs?: number; avisar?: (t: string) => void } = {}): Promise<void> {
  const maxMs = opts.maxMs ?? esperaDoExclusivoMs();
  const inicio = Date.now();
  let avisou = false;
  for (;;) {
    const ex = exclusivoAtual(dadosDir);
    if (!ex || pistaDoExclusivo(ex) === pista) return;
    if (Date.now() - inicio >= maxMs) {
      throw new ExclusivoOcupado(`${descreverExclusivo(ex)}. Esperei ${Math.round(maxMs / 1000)} s; repita o comando depois (a pista ${pista} não fala com o banco nem com a API enquanto outra pista está com o exclusivo).`);
    }
    if (!avisou) {
      (opts.avisar ?? ((t) => console.error(t)))(`Esperando: ${descreverExclusivo(ex)}.`);
      avisou = true;
    }
    await dormir(Math.min(1000, Math.max(50, maxMs / 10)));
  }
}

/** Roda `trabalho` com a janela da pista (o req --repetir): espera a de outra fechar, pega, e solta no fim. */
export async function comExclusivo<T>(dadosDir: string, locksDir: string, pista: number, para: string, trabalho: () => Promise<T>): Promise<T> {
  for (;;) {
    await esperarExclusivo(dadosDir, pista);
    let pegou: boolean | undefined;
    try {
      ({ pegou } = pegarExclusivo(dadosDir, locksDir, para, { pista, auto: true, minutos: 30 }));
    } catch (err) {
      // Outra pista pegou a janela entre a espera e o pegar: espera de novo. O trabalho nunca se repete.
      if (err instanceof ExclusivoOcupado) continue;
      throw err;
    }
    try {
      return await trabalho();
    } finally {
      if (pegou) soltarExclusivo(dadosDir, locksDir, { pista });
    }
  }
}
