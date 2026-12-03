// A trava de exclusivo: uma inspeção por projeto de cada vez.
//
// O cenário é um só por projeto (as empresas A e B, as contas e os canários do `.ronda/cenario.json`). Duas
// inspeções ao mesmo tempo no mesmo banco local se sujam: a escrita que uma prova (e desfaz) muda o que o
// controle da outra lê, o `cenario apagar` de uma apaga as contas da outra. Separar em pistas (um cenário por
// sessão) só caberia com o perfil declarando N cenários, e isso não é genérico hoje. Então a trava: quem vai
// inspecionar pega o exclusivo, e a outra sessão que tentar pegar é recusada dizendo quem está e para quê.
// Ler (mapa, a varredura por GET, o código) não suja nada e pode correr em paralelo: subagentes de uma mesma
// inspeção leem à vontade, e só a sessão que segura o exclusivo escreve.
//
// A reserva fica em <dados>/exclusivo.json, gravada com a trava "exclusivo" (um processo de cada vez). Vence
// sozinha (60 min por padrão); pegar de novo com o mesmo "para" renova.
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { readFileSettled, withLock, writeFileAtomic } from './lock.ts';

export const EXCLUSIVO_MIN = 60;

export interface Exclusivo {
  para: string;
  desde: string;
  ate: string;
}

export class ExclusivoOcupado extends Error {}

export const arquivoDoExclusivo = (dadosDir: string): string => join(dadosDir, 'exclusivo.json');

/** A reserva em vigor, ou nada (a vencida não conta). */
export function exclusivoAtual(dadosDir: string, agora = Date.now()): Exclusivo | undefined {
  let ex: Exclusivo;
  try {
    const texto = readFileSettled(arquivoDoExclusivo(dadosDir));
    if (texto === undefined) return undefined;
    ex = JSON.parse(texto) as Exclusivo;
  } catch {
    return undefined;
  }
  return Date.parse(ex.ate) > agora ? ex : undefined;
}

export const descreverExclusivo = (ex: Exclusivo): string =>
  `o exclusivo está com "${ex.para}" desde ${new Date(ex.desde).toLocaleTimeString('pt-BR')}, até ${new Date(ex.ate).toLocaleTimeString('pt-BR')} no máximo`;

/** Pega (ou renova, com o mesmo `para`) o exclusivo. Outro `para` em vigor: recusa dizendo quem está. */
export function pegarExclusivo(dadosDir: string, locksDir: string, para: string, opts: { minutos?: number; agora?: Date } = {}): Exclusivo {
  return withLock(
    'exclusivo',
    () => {
      const agora = opts.agora ?? new Date();
      const atual = exclusivoAtual(dadosDir, agora.getTime());
      if (atual && atual.para !== para) throw new ExclusivoOcupado(`${descreverExclusivo(atual)}. Espere soltar (exclusivo ver), ou, se aquela sessão acabou, exclusivo soltar.`);
      const ex: Exclusivo = { para, desde: atual?.desde ?? agora.toISOString(), ate: new Date(agora.getTime() + (opts.minutos ?? EXCLUSIVO_MIN) * 60_000).toISOString() };
      writeFileAtomic(arquivoDoExclusivo(dadosDir), JSON.stringify(ex, null, 2));
      return ex;
    },
    { dir: locksDir, what: 'pegar o exclusivo' },
  );
}

/** Solta o exclusivo. Devolve o que estava em vigor (ou nada). */
export function soltarExclusivo(dadosDir: string, locksDir: string): Exclusivo | undefined {
  return withLock(
    'exclusivo',
    () => {
      const atual = exclusivoAtual(dadosDir);
      rmSync(arquivoDoExclusivo(dadosDir), { force: true });
      return atual;
    },
    { dir: locksDir, what: 'soltar o exclusivo' },
  );
}
