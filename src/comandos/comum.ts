// O que os comandos dividem: a saída, o erro de uso e a leitura do que o projeto já tem.
import { loadFindingStates, type FindingState } from '../achados.ts';
import { lerNegocio, type Negocio } from '../negocio.ts';
import { lerPartes, type Partes } from '../partes.ts';
import { abrirPasta, caminhos, garantirDados, type Pasta } from '../projeto.ts';

export type Saida = (linha: string) => void;

/** O comando foi chamado do jeito errado. Sai com o código 2. */
export class UsageError extends Error {
  override name = 'UsageError';
}

export interface Projeto extends Pasta {
  arquivos: ReturnType<typeof caminhos>;
}

export function projetoDe(pasta?: string, opcoes: { criarDados?: boolean } = {}): Projeto {
  const p = abrirPasta(pasta);
  if (opcoes.criarDados) garantirDados(p);
  return { ...p, arquivos: caminhos(p) };
}

export const arquivosDoEstado = (p: Projeto) => ({ findings: p.arquivos.achados, locks: p.arquivos.travas });

export function negocioDe(p: Projeto): Negocio | undefined {
  return lerNegocio(p.arquivos.negocio);
}

export function partesDe(p: Projeto): Partes | undefined {
  return lerPartes(p.arquivos.partes);
}

export function achadosDe(p: Projeto): FindingState[] {
  return loadFindingStates(p.arquivos.achados);
}

/** "1 parte" / "3 partes". */
export const plural = (n: number, um: string, varios: string): string => `${n} ${n === 1 ? um : varios}`;
