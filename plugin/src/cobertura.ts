// A cobertura: o que foi olhado, parte por parte, e o que faltou.
//
// Uma rodada abre com um escopo (uma ou mais áreas, ou o sistema inteiro). Cada parte do escopo precisa sair da
// rodada olhada (com o resultado) ou pulada (com o motivo). O `fechar` recusa enquanto faltar alguma: a parte
// que ninguém olhou não some calada, e "olhei uma amostra" não fecha rodada. É o mesmo mecanismo que fechou o
// buraco da amostra no projeto grande, agora sem depender de stack: as partes vêm de .ronda/partes.json.
//
//   .ronda/dados/rodada.json     a rodada aberta (escopo, quando abriu, a versão do que está no ar)
//   .ronda/dados/cobertura.json  a última olhada de cada parte (data, versão, resultado, nota, achados)
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Inspection } from './achados.ts';
import { mascarar } from './guard.ts';
import { writeFileAtomic } from './lock.ts';
import { partesAtivas, type AreaDoSistema, type Partes } from './partes.ts';
import { lerJsonSe } from './projeto.ts';

export const RESULTADOS = ['sem-vulnerabilidade', 'vulneravel', 'suspeita', 'pulada'] as const;
export type Resultado = (typeof RESULTADOS)[number];

export interface Olhada {
  data: string;
  resultado: Resultado;
  /** O que foi olhado e como; na pulada, o motivo (obrigatório). */
  nota?: string;
  achados?: string[];
  /** A versão do que estava no ar (o commit curto), quando havia. */
  versao?: string;
}

export interface Cobertura {
  versao: 1;
  olhadas: Record<string, Olhada>;
}

export interface RodadaAberta {
  versao: 1;
  aberta_em: string;
  /** As áreas do escopo. */
  areas: string[];
  por?: string;
  /** O commit do que está no ar quando a rodada abriu. */
  commit?: string;
}

export class RodadaError extends Error {
  override name = 'RodadaError';
}

export function lerCobertura(arquivo: string): Cobertura {
  const c = lerJsonSe<Cobertura>(arquivo);
  return c && typeof c.olhadas === 'object' && c.olhadas ? c : { versao: 1, olhadas: {} };
}

export function lerRodada(arquivo: string): RodadaAberta | undefined {
  const r = lerJsonSe<RodadaAberta>(arquivo);
  return r && Array.isArray(r.areas) && typeof r.aberta_em === 'string' ? r : undefined;
}

/** As partes do escopo (as das áreas dadas). */
export function partesDoEscopo(partes: Pick<Partes, 'partes'> & { areas?: readonly AreaDoSistema[] }, areas: readonly string[]) {
  return partesAtivas(partes).filter((p) => areas.includes(p.area));
}

export interface ItemOlhado {
  parte: string;
  resultado: string;
  nota?: string;
  achados?: string[];
}

/** Confere e grava as olhadas (uma ou muitas de uma vez). Devolve os problemas; com problema, nada é gravado. */
export function registrarOlhadas(itens: readonly ItemOlhado[], partes: Pick<Partes, 'partes'>, arquivo: string, opcoes: { agora?: Date; versao?: string } = {}): string[] {
  const ids = new Map(partes.partes.map((p) => [p.id, p]));
  const porNome = new Map(partes.partes.map((p) => [p.nome.toLowerCase(), p]));
  const problemas: string[] = [];
  const validos: Array<[string, Olhada]> = [];
  const data = (opcoes.agora ?? new Date()).toISOString();
  itens.forEach((it, i) => {
    const onde = `item ${i + 1}${it.parte ? ` (${it.parte})` : ''}`;
    const p = ids.get(it.parte) ?? porNome.get(String(it.parte ?? '').toLowerCase());
    if (!p) {
      problemas.push(`${onde}: não é uma parte de partes.json (use o id ou o nome).`);
      return;
    }
    if (!RESULTADOS.includes(it.resultado as Resultado)) {
      problemas.push(`${onde}: "resultado" é ${RESULTADOS.join(', ')}.`);
      return;
    }
    if ((it.resultado === 'pulada' || it.resultado === 'sem-vulnerabilidade') && !it.nota?.trim()) {
      problemas.push(`${onde}: ${it.resultado === 'pulada' ? 'pulada precisa do motivo' : '"sem vulnerabilidade" precisa dizer o que foi olhado'} (nota).`);
      return;
    }
    if ((it.resultado === 'vulneravel' || it.resultado === 'suspeita') && !it.achados?.some((a) => /^F-\d{3,}$/.test(a))) {
      problemas.push(`${onde}: "${it.resultado}" cita o achado (achados: ["F-NNN"]); registre o achado antes.`);
      return;
    }
    validos.push([
      p.id,
      {
        data,
        resultado: it.resultado as Resultado,
        ...(it.nota?.trim() ? { nota: mascarar(it.nota.trim()) } : {}),
        ...(it.achados?.length ? { achados: it.achados } : {}),
        ...(opcoes.versao ? { versao: opcoes.versao } : {}),
      },
    ]);
  });
  if (problemas.length) return problemas;
  const c = lerCobertura(arquivo);
  for (const [id, o] of validos) c.olhadas[id] = o;
  writeFileAtomic(arquivo, `${JSON.stringify(c, null, 2)}\n`);
  return [];
}

/** As partes do escopo que ainda não foram olhadas nem puladas desde que a rodada abriu. */
export function faltamNaRodada(rodada: RodadaAberta, partes: Pick<Partes, 'partes'> & { areas?: readonly AreaDoSistema[] }, cobertura: Cobertura) {
  return partesDoEscopo(partes, rodada.areas).filter((p) => {
    const o = cobertura.olhadas[p.id];
    return !o || o.data < rodada.aberta_em;
  });
}

/**
 * A conta do painel: quantas partes têm olhada que ainda vale no ar. A pulada não conta como conferida; a que mudou no
 * ar depois da olhada (`mudaram`, de partesDesatualizadas) também não, e volta a contar quando for olhada de novo. As
 * partes das áreas arquivadas saem da conta.
 */
export function percentualConferido(
  partes: (Pick<Partes, 'partes'> & { areas?: readonly AreaDoSistema[] }) | undefined,
  cobertura: Cobertura,
  mudaram: ReadonlySet<string> = new Set(),
): { total: number; conferidas: number; puladas: number; mudaram: number; pct: number } {
  const valem = partes ? partesAtivas(partes) : [];
  const total = valem.length;
  let conferidas = 0;
  let puladas = 0;
  let velhas = 0;
  for (const p of valem) {
    const o = cobertura.olhadas[p.id];
    if (!o) continue;
    if (o.resultado === 'pulada') puladas++;
    else if (mudaram.has(p.id)) velhas++;
    else conferidas++;
  }
  return { total, conferidas, puladas, mudaram: velhas, pct: total ? Math.round((conferidas / total) * 100) : 0 };
}

/** Grava o registro de uma área (o painel lê daqui a data e a versão da última inspeção). */
export function gravarInspecao(dir: string, i: Inspection): string {
  mkdirSync(dir, { recursive: true });
  const arquivo = join(dir, `${i.date.slice(0, 19).replace(/[:T]/g, '-')}-${i.area}.json`);
  writeFileSync(arquivo, `${JSON.stringify(i, null, 2)}\n`, 'utf8');
  return arquivo;
}
