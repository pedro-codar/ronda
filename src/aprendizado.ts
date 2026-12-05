// O que o Ronda aprende DESTE projeto (um ator novo, uma regra, um lugar onde a vulnerabilidade costuma morar, um
// falso alarme que não deve voltar) entra em .ronda/ sem pedir aprovação: o git do projeto desfaz. A linha do tempo
// fica em .ronda/aprendizado.json; o conhecimento em si vai para negocio.json e partes.json. Nada disso sai do
// computador.
import { mascarar, RefusedError } from './guard.ts';
import { writeFileAtomic } from './lock.ts';
import { hoje, lerJsonSe } from './projeto.ts';

export const TIPOS_DE_APRENDIZADO = ['negocio', 'sistema', 'inspecao', 'falso-alarme'] as const;
export type TipoDeAprendizado = (typeof TIPOS_DE_APRENDIZADO)[number];

export interface Aprendizado {
  data: string;
  tipo: TipoDeAprendizado;
  texto: string;
}

export function lerAprendizado(arquivo: string): Aprendizado[] {
  const a = lerJsonSe<{ itens?: Aprendizado[] }>(arquivo);
  return Array.isArray(a?.itens) ? a.itens.filter((x) => typeof x?.texto === 'string' && typeof x.data === 'string') : [];
}

export function aprender(arquivo: string, tipo: string, texto: string, agora = new Date()): Aprendizado {
  if (!TIPOS_DE_APRENDIZADO.includes(tipo as TipoDeAprendizado)) throw new RefusedError(`o tipo é ${TIPOS_DE_APRENDIZADO.join(', ')}.`);
  if (!texto.trim()) throw new RefusedError('o aprendizado precisa do texto.');
  const item: Aprendizado = { data: hoje(agora), tipo: tipo as TipoDeAprendizado, texto: mascarar(texto.trim()) };
  const itens = lerAprendizado(arquivo);
  itens.push(item);
  writeFileAtomic(arquivo, `${JSON.stringify({ $comentario: 'O que o Ronda aprendeu deste projeto. Pode apagar uma linha: o git guarda o resto.', itens }, null, 2)}\n`);
  return item;
}
