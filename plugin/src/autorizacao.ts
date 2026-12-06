// A autorização das comprovações: um sim só, gravado com a data e quem disse.
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { RefusedError } from './guard.ts';
import { writeFileAtomic } from './lock.ts';
import { lerJsonSe } from './projeto.ts';

export const PERGUNTA_DA_AUTORIZACAO = 'Posso fazer requisições no seu sistema, com contas que eu mesmo criar, para comprovar o que encontrei?';

export interface Autorizacao {
  data: string;
  por: string;
  /** A pergunta que a pessoa respondeu. */
  pergunta: string;
}

/** O sim gravado; o da 0.x (a leitura sem login do modo rápido) também vale. */
export function lerAutorizacao(dadosDir: string): Autorizacao | undefined {
  const nova = lerJsonSe<Autorizacao>(join(dadosDir, 'autorizacao.json'));
  if (nova?.data && nova.por) return nova;
  try {
    const antiga = lerJsonSe<{ data?: string; por?: string }>(join(dadosDir, 'rapido', 'aprovacao.json'));
    if (antiga?.data && antiga.por) return { data: antiga.data, por: antiga.por, pergunta: 'a leitura sem login do projeto (Ronda 0.x)' };
  } catch {
    // estragada: não vale
  }
  return undefined;
}

export function autorizar(dadosDir: string, por: string, agora = new Date()): Autorizacao {
  if (!por.trim()) throw new RefusedError('diga quem disse sim (--por), nas palavras da conversa.');
  const a: Autorizacao = { data: agora.toISOString(), por: por.trim(), pergunta: PERGUNTA_DA_AUTORIZACAO };
  writeFileAtomic(join(dadosDir, 'autorizacao.json'), `${JSON.stringify(a, null, 2)}\n`);
  return a;
}

export function retirarAutorizacao(dadosDir: string): boolean {
  let tinha = false;
  for (const f of [join(dadosDir, 'autorizacao.json'), join(dadosDir, 'rapido', 'aprovacao.json')]) {
    if (existsSync(f)) {
      rmSync(f);
      tinha = true;
    }
  }
  return tinha;
}
