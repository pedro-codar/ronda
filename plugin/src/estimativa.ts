// O tempo de uma área, para a pessoa saber o que esperar antes de digitar /ronda.
//
// A conta é simples de propósito: minutos por parte, com a leitura do código, o registro e a comprovação ao vivo
// juntos. O número vem de inspeções reais de ponta a ponta (cerca de 2,4 minutos por parte, de área pequena a
// grande); a estimativa é para dizer "pequena, cerca de 10 min", não para cronometrar. O tempo de verdade muda com
// o tamanho do código de cada parte e com o que a comprovação pede.

/** Os minutos de uma parte, com a comprovação. */
export const MINUTOS_POR_PARTE = 2.5;

export type Porte = 'pequena' | 'média' | 'grande';

/** Até quantas partes uma área é pequena, e até quantas é média. */
export const LIMITES_DO_PORTE = { pequena: 5, media: 15 } as const;

export function porteDaArea(partes: number): Porte {
  return partes <= LIMITES_DO_PORTE.pequena ? 'pequena' : partes <= LIMITES_DO_PORTE.media ? 'média' : 'grande';
}

/** Os minutos de N partes, arredondados de 5 em 5 (no mínimo 5). */
export function minutosDe(partes: number): number {
  if (partes <= 0) return 0;
  return Math.max(5, Math.round((partes * MINUTOS_POR_PARTE) / 5) * 5);
}

/** "cerca de 25 min", "cerca de 1 h 30", "cerca de 4 h". */
export function tempoEmTexto(minutos: number): string {
  if (minutos < 60) return `cerca de ${minutos} min`;
  const h = Math.floor(minutos / 60);
  const m = Math.round((minutos % 60) / 15) * 15;
  if (m === 60) return `cerca de ${h + 1} h`;
  return `cerca de ${h} h${m ? ` ${String(m).padStart(2, '0')}` : ''}`;
}

/** "média, cerca de 25 min" */
export function estimativaDaArea(partes: number): { porte: Porte; minutos: number; frase: string } {
  const porte = porteDaArea(partes);
  const minutos = minutosDe(partes);
  return { porte, minutos, frase: `${porte}, ${tempoEmTexto(minutos)}` };
}
