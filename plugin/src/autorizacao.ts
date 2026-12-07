// A autorização das comprovações: um sim só, gravado com a data e quem disse. O não também fica gravado: a
// pergunta não se repete a cada rodada, e o achado fica como está, com o motivo.
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { RefusedError } from './guard.ts';
import { writeFileAtomic } from './lock.ts';
import { lerJsonSe } from './projeto.ts';

/** A pergunta única: o sistema é da pessoa (ou ela tem autorização do dono), e o sim para as requisições. */
export const PERGUNTA_DA_AUTORIZACAO = 'Este sistema é seu, ou você tem autorização do dono para testá-lo? Se for, posso fazer requisições nele, com contas que eu mesmo criar, para comprovar o que encontrei?';

export interface Autorizacao {
  data: string;
  por: string;
  /** A pergunta que a pessoa respondeu. */
  pergunta: string;
  /** "nao" quando a pessoa disse não; sem o campo, é o sim. */
  resposta?: 'sim' | 'nao';
}

/** O sim gravado; o da 0.x (a leitura sem login do modo rápido) também vale. */
export function lerAutorizacao(dadosDir: string): Autorizacao | undefined {
  const nova = lerJsonSe<Autorizacao>(join(dadosDir, 'autorizacao.json'));
  if (nova?.data && nova.por) return nova.resposta === 'nao' ? undefined : nova;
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

/** O não gravado (a pessoa respondeu que não quer as comprovações), se houver. */
export function lerRecusa(dadosDir: string): Autorizacao | undefined {
  const a = lerJsonSe<Autorizacao>(join(dadosDir, 'autorizacao.json'));
  return a?.data && a.por && a.resposta === 'nao' ? a : undefined;
}

export function recusar(dadosDir: string, por: string, agora = new Date()): Autorizacao {
  if (!por.trim()) throw new RefusedError('diga quem disse não (--por), nas palavras da conversa.');
  const a: Autorizacao = { data: agora.toISOString(), por: por.trim(), pergunta: PERGUNTA_DA_AUTORIZACAO, resposta: 'nao' };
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
