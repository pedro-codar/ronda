// O que um .ronda/ da 0.x deixou e o 1.0 ainda lê, só para o painel não perder nada: as áreas do mapa antigo
// (.ronda/dados/areas/mapa.json) e o fim da olhada de cada área (.ronda/dados/areas/julgamentos/<área>.json).
// Nada aqui grava; quando a rodada nova monta o partes.json, o mapa antigo deixa de ser lido.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AreaDoSistema } from './partes.ts';

function json<T>(arquivo: string): T | undefined {
  try {
    return existsSync(arquivo) ? (JSON.parse(readFileSync(arquivo, 'utf8')) as T) : undefined;
  } catch {
    return undefined;
  }
}

/** As áreas do mapa antigo (nome, título e as telas que ele anotou). O nome continua sendo o id da área no 1.0. */
export function areasAntigas(dadosDir: string): AreaDoSistema[] {
  const m = json<{ areas?: Array<{ nome?: unknown; titulo?: unknown; descricao?: unknown; telas?: unknown }> }>(join(dadosDir, 'areas', 'mapa.json'));
  return (m?.areas ?? [])
    .filter((a) => typeof a.nome === 'string' && typeof a.titulo === 'string')
    .map((a) => {
      const telas = Array.isArray(a.telas) ? a.telas.filter((x): x is string => typeof x === 'string' && x.trim().length > 0) : [];
      return { nome: a.nome as string, titulo: a.titulo as string, ...(typeof a.descricao === 'string' ? { descricao: a.descricao } : {}), ...(telas.length ? { telas } : {}) };
    });
}

/** As áreas que a 0.x olhou até o fim: área → quando terminou e a versão. */
export function olhadasAntigas(dadosDir: string): Map<string, { fim: string; commit?: string }> {
  const out = new Map<string, { fim: string; commit?: string }>();
  const dir = join(dadosDir, 'areas', 'julgamentos');
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    const i = json<{ area?: unknown; fim?: unknown; commit?: unknown }>(join(dir, f));
    if (typeof i?.area === 'string' && typeof i.fim === 'string') out.set(i.area, { fim: i.fim, ...(typeof i.commit === 'string' ? { commit: i.commit } : {}) });
  }
  return out;
}
