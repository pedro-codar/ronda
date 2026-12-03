// A caixa de pendências: o que uma rodada (sobretudo a automática, pela agenda) precisa que a pessoa decida,
// confira ou revise. A rodada nunca para esperando resposta: faz o que pode, deixa a pergunta aqui e segue. A
// pessoa responde quando puder (pelo Claude ou pelo `pendencia responder`), e a rodada seguinte lê a resposta,
// age e marca a pendência como resolvida, dizendo o que fez. O painel `situacao` mostra a caixa no topo.
//
// Fica em <dados>/pendencias.json, gravada com a trava "pendencias" (várias sessões podem escrever ao mesmo
// tempo). O ciclo: aberta → respondida (a pessoa) → resolvida (a rodada). Uma pendência aberta com o mesmo
// título não se repete: a rodada que acha de novo a mesma dúvida devolve a que já existe.
import { join } from 'node:path';
import { readFileSettled, withLock, writeFileAtomic } from './lock.ts';

export const ARQUIVO_DAS_PENDENCIAS = 'pendencias.json';

/** decisao: escolher entre opções; duvida: conferir uma regra que o projeto não diz; revisar: uma branch ou PR esperando a pessoa; aviso: algo impediu a rodada. */
export const TIPOS_DE_PENDENCIA = ['decisao', 'duvida', 'revisar', 'aviso'] as const;
export type TipoDePendencia = (typeof TIPOS_DE_PENDENCIA)[number];
export const ESTADOS_DE_PENDENCIA = ['aberta', 'respondida', 'resolvida'] as const;
export type EstadoDePendencia = (typeof ESTADOS_DE_PENDENCIA)[number];

export const ROTULO_DO_TIPO: Record<TipoDePendencia, string> = {
  decisao: 'decisão',
  duvida: 'dúvida',
  revisar: 'revisar',
  aviso: 'aviso',
};

export interface Pendencia {
  id: string;
  tipo: TipoDePendencia;
  /** A pergunta (ou o pedido), numa frase que se entende sozinha. */
  titulo: string;
  detalhe?: string;
  opcoes?: string[];
  /** O que a rodada faz (ou fez) enquanto ninguém responde. */
  padrao?: string;
  area?: string;
  achados?: string[];
  /** A branch ou a PR que espera a pessoa (tipo revisar). */
  onde?: string;
  /** Quem deixou: "rodada automática", "inspeção", "conserto"... */
  origem?: string;
  /** Proposta de classe para o catálogo do projeto: o id, o rascunho (relativo à pasta dos dados) e o tipo de furo. */
  proposta?: PropostaDeClasse;
  criada: string;
  estado: EstadoDePendencia;
  resposta?: { texto: string; quando: string };
  resolucao?: { texto: string; quando: string };
}

export interface PropostaDeClasse {
  classe: string;
  arquivo: string;
  kind?: string;
}

export class PendenciaError extends Error {
  override name = 'PendenciaError';
}

const ID = /^P-\d{3,}$/;
const AREA = /^[a-z0-9][a-z0-9-]*$/;
const ACHADO = /^F-\d{3,}$/;

export const arquivoDasPendencias = (dadosDir: string): string => join(dadosDir, ARQUIVO_DAS_PENDENCIAS);

const texto = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

/** Lê a caixa (sem arquivo: vazia). Entrada estragada não some calada: é erro. */
export function lerPendencias(dadosDir: string): Pendencia[] {
  const arquivo = arquivoDasPendencias(dadosDir);
  const fonte = readFileSettled(arquivo);
  if (fonte === undefined) return [];
  let raw: unknown;
  try {
    raw = JSON.parse(fonte);
  } catch (err) {
    throw new PendenciaError(`${arquivo} não é JSON válido: ${(err as Error).message}`);
  }
  const lista = (raw as { pendencias?: unknown })?.pendencias;
  if (!Array.isArray(lista)) throw new PendenciaError(`${arquivo} precisa ser { "pendencias": [...] }.`);
  return lista.map((p, n) => {
    const x = p as Partial<Pendencia>;
    if (!texto(x.id) || !ID.test(x.id) || !texto(x.titulo) || !TIPOS_DE_PENDENCIA.includes(x.tipo as TipoDePendencia) || !ESTADOS_DE_PENDENCIA.includes(x.estado as EstadoDePendencia)) {
      throw new PendenciaError(`${arquivo}: a pendência ${n + 1} está estragada (precisa de id P-NNN, tipo, título e estado). Nunca edite a caixa à mão.`);
    }
    return x as Pendencia;
  });
}

function gravar(dadosDir: string, lista: Pendencia[]): void {
  writeFileAtomic(arquivoDasPendencias(dadosDir), `${JSON.stringify({ pendencias: lista }, null, 2)}\n`);
}

function proximoId(lista: readonly Pendencia[]): string {
  const max = lista.reduce((m, p) => Math.max(m, Number(p.id.slice(2))), 0);
  return `P-${String(max + 1).padStart(3, '0')}`;
}

export interface NovaPendencia {
  tipo?: TipoDePendencia | string;
  titulo: string;
  detalhe?: string;
  opcoes?: string[];
  padrao?: string;
  area?: string;
  achados?: string[];
  onde?: string;
  origem?: string;
  proposta?: PropostaDeClasse;
}

const normal = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

/** Guarda uma pendência. A mesma pergunta ainda aberta (ou respondida e não resolvida) não se repete: volta a que existe. */
export function novaPendencia(dadosDir: string, locksDir: string, nova: NovaPendencia, agora = new Date()): { pendencia: Pendencia; repetida: boolean } {
  const tipo = (nova.tipo ?? 'duvida') as TipoDePendencia;
  if (!TIPOS_DE_PENDENCIA.includes(tipo)) throw new PendenciaError(`--tipo é um de: ${TIPOS_DE_PENDENCIA.join(', ')}.`);
  if (!texto(nova.titulo)) throw new PendenciaError('falta o título: a pergunta, numa frase que se entende sozinha.');
  if (nova.titulo.length > 300) throw new PendenciaError('o título passa de 300 caracteres: o resto vai em --detalhe.');
  if (nova.area !== undefined && !AREA.test(nova.area)) throw new PendenciaError(`--area "${nova.area}" não é nome de área (minúsculo, com hífen).`);
  for (const a of nova.achados ?? []) if (!ACHADO.test(a)) throw new PendenciaError(`--achado "${a}" não é F-NNN.`);
  if (nova.opcoes && nova.opcoes.length === 1) throw new PendenciaError('uma opção só não é escolha: dê duas ou mais, ou nenhuma.');
  return withLock(
    'pendencias',
    () => {
      const lista = lerPendencias(dadosDir);
      const igual = lista.find((p) => p.estado !== 'resolvida' && normal(p.titulo) === normal(nova.titulo));
      if (igual) return { pendencia: igual, repetida: true };
      const p: Pendencia = {
        id: proximoId(lista),
        tipo,
        titulo: nova.titulo.trim(),
        ...(texto(nova.detalhe) ? { detalhe: nova.detalhe.trim() } : {}),
        ...(nova.opcoes?.length ? { opcoes: nova.opcoes.map((o) => o.trim()) } : {}),
        ...(texto(nova.padrao) ? { padrao: nova.padrao.trim() } : {}),
        ...(nova.area ? { area: nova.area } : {}),
        ...(nova.achados?.length ? { achados: [...new Set(nova.achados)] } : {}),
        ...(texto(nova.onde) ? { onde: nova.onde.trim() } : {}),
        ...(texto(nova.origem) ? { origem: nova.origem.trim() } : {}),
        ...(nova.proposta ? { proposta: nova.proposta } : {}),
        criada: agora.toISOString(),
        estado: 'aberta',
      };
      lista.push(p);
      gravar(dadosDir, lista);
      return { pendencia: p, repetida: false };
    },
    { dir: locksDir, what: 'guardar uma pendência' },
  );
}

function mudar(dadosDir: string, locksDir: string, id: string, oQue: string, fn: (p: Pendencia) => void): Pendencia {
  if (!ID.test(id)) throw new PendenciaError(`"${id}" não é P-NNN.`);
  return withLock(
    'pendencias',
    () => {
      const lista = lerPendencias(dadosDir);
      const p = lista.find((x) => x.id === id);
      if (!p) throw new PendenciaError(`não há ${id} na caixa (pendencia lista --todas mostra todas).`);
      fn(p);
      gravar(dadosDir, lista);
      return p;
    },
    { dir: locksDir, what: oQue },
  );
}

/**
 * A resposta da pessoa. Com opções, a resposta pode ser o número da opção ("2") ou o texto. Responder de novo
 * uma respondida troca a resposta; a resolvida não se responde (abra outra).
 */
export function responderPendencia(dadosDir: string, locksDir: string, id: string, resposta: string, agora = new Date()): Pendencia {
  if (!texto(resposta)) throw new PendenciaError('falta a resposta.');
  return mudar(dadosDir, locksDir, id, 'responder uma pendência', (p) => {
    if (p.estado === 'resolvida') throw new PendenciaError(`${id} já foi resolvida pela rodada (${p.resolucao?.texto ?? ''}). Se ainda falta algo, abra outra.`);
    const n = /^\d+$/.test(resposta.trim()) ? Number(resposta.trim()) : undefined;
    let final = resposta.trim();
    if (n !== undefined && p.opcoes) {
      const opcao = p.opcoes[n - 1];
      if (!opcao) throw new PendenciaError(`${id} tem ${p.opcoes.length} opções; não há a ${n}.`);
      final = `opção ${n}: ${opcao}`;
    }
    p.estado = 'respondida';
    p.resposta = { texto: final, quando: agora.toISOString() };
  });
}

/** A rodada leu a resposta (ou o motivo sumiu) e diz o que fez: a pendência sai da caixa. */
export function resolverPendencia(dadosDir: string, locksDir: string, id: string, nota: string, agora = new Date()): Pendencia {
  if (!texto(nota)) throw new PendenciaError('falta --nota: o que a rodada fez com a resposta (ou por que a pendência acabou).');
  return mudar(dadosDir, locksDir, id, 'resolver uma pendência', (p) => {
    if (p.estado === 'resolvida') throw new PendenciaError(`${id} já está resolvida.`);
    p.estado = 'resolvida';
    p.resolucao = { texto: nota.trim(), quando: agora.toISOString() };
  });
}

/** As que estão na caixa (aberta ou respondida), a respondida primeiro: é a que a rodada tem de ler. */
export function naCaixa(lista: readonly Pendencia[]): Pendencia[] {
  const ordem: Record<EstadoDePendencia, number> = { respondida: 0, aberta: 1, resolvida: 2 };
  return lista.filter((p) => p.estado !== 'resolvida').sort((a, b) => ordem[a.estado] - ordem[b.estado] || a.id.localeCompare(b.id, 'pt-BR', { numeric: true }));
}

/** Uma pendência em texto, para o terminal. */
export function pendenciaEmTexto(p: Pendencia): string[] {
  const out = [`${p.id} [${ROTULO_DO_TIPO[p.tipo]}, ${p.estado}] ${p.titulo}`];
  const meta = [p.area ? `área ${p.area}` : '', p.achados?.length ? p.achados.join(', ') : '', p.onde ? `em ${p.onde}` : '', p.origem ? `de: ${p.origem}` : '', `desde ${p.criada.slice(0, 16).replace('T', ' ')}`].filter(Boolean);
  out.push(`  ${meta.join(' · ')}`);
  if (p.detalhe) out.push(`  ${p.detalhe}`);
  if (p.proposta) out.push(`  O texto da classe: .ronda/dados/${p.proposta.arquivo}`);
  p.opcoes?.forEach((o, n) => out.push(`  ${n + 1}. ${o}`));
  if (p.padrao) out.push(`  Sem resposta: ${p.padrao}`);
  if (p.resposta) out.push(`  Resposta (${p.resposta.quando.slice(0, 16).replace('T', ' ')}): ${p.resposta.texto}`);
  if (p.resolucao) out.push(`  Resolvida (${p.resolucao.quando.slice(0, 16).replace('T', ' ')}): ${p.resolucao.texto}`);
  return out;
}
