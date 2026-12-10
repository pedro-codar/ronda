// A evidência: o que torna "comprovada" verificável, e não só a palavra do Claude.
//
// Quem faz a requisição é o Claude da pessoa, do jeito que servir ao projeto dela (HTTP para uma API própria, a
// API do banco, a SDK do provedor, um WebSocket). O Ronda é o lugar único onde a prova fica, no mesmo formato
// para qualquer stack:
//
//   - o controle: o que quem tem direito vê ou consegue, pela mesma via;
//   - a tentativa: o que quem não devia conseguiu (ou não conseguiu);
//   - na escrita, o desfazer;
//   - de cada passo, o pedido (a via, o método, o endereço, o corpo) e a resposta (o status e o corpo).
//
// Fica em <projeto>/.ronda/dados/evidencias/E-NNN.json (fora do git do projeto), numerada com a trava. Nada de
// segredo vai para o arquivo: os cabeçalhos não vão (só os que ajudam a julgar), todo campo com nome de
// segredo vira <apagado> e todo texto passa por `mascarar`. O juiz (skills/ronda/JUIZ.md) decide
// "comprovada" só a partir de uma evidência gravada assim.
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mascarar } from './guard.ts';
import { withLock, writeFileAtomic } from './lock.ts';

export const PROVAS = ['leitura', 'diferencial', 'enumeracao', 'limite', 'escrita'] as const;
export type Prova = (typeof PROVAS)[number];
export const VEREDITOS = ['vazou', 'protegido', 'inconclusivo'] as const;
export type Veredito = (typeof VEREDITOS)[number];

/** Até onde um corpo vai para o arquivo; o resto é cortado, e a evidência diz que cortou. */
export const LIMITE_DO_CORPO = 20_000;
/** Os cabeçalhos da resposta que ajudam a julgar; o resto não vai. */
export const CABECALHOS_GUARDADOS = [
  'content-type',
  'content-range',
  'content-length',
  'location',
  'retry-after',
  'www-authenticate',
  'x-ratelimit-limit',
  'x-ratelimit-remaining',
  // Os de proteção do navegador e os que dizem o que roda por trás: a visão de fora julga por eles.
  'content-security-policy',
  'strict-transport-security',
  'x-frame-options',
  'x-content-type-options',
  'referrer-policy',
  'permissions-policy',
  'access-control-allow-origin',
  'access-control-allow-credentials',
  'server',
  'x-powered-by',
];
const CAMPO_DE_SEGREDO = /^(access_?token|refresh_?token|id_?token|token|api_?key|apikey|secret|client_secret|password|senha|passwd|authorization|cookie|set-cookie|session|sessao|jwt|private_?key)$/i;

export interface Pedido {
  /** Por onde: http, sdk, sql, websocket, outro. */
  via?: string;
  metodo?: string;
  /** O endereço, a rota, a coleção ou a função chamada. */
  endereco: string;
  corpo?: unknown;
}

export interface Resposta {
  status: number | string;
  cabecalhos?: Record<string, string>;
  corpo?: unknown;
  /** O corpo foi cortado no limite. */
  cortado?: boolean;
}

export interface Passo {
  /** O ator do mapa do negócio (ou sem-login). */
  ator: string;
  /** A conta de teste que o Claude criou (o e-mail de domínio de teste), nunca a senha. */
  conta?: string;
  pedido: Pedido;
  resposta: Resposta;
  /** Na prova de limite: quantas vezes, em paralelo ou não, e quantas respostas de cada status. */
  repeticoes?: { vezes: number; paralelo?: boolean; status: Record<string, number> };
  /** O que este passo mostrou, numa frase ("a resposta trouxe o pedido da conta A"). */
  observado: string;
}

export interface Evidencia {
  versao: 1;
  id: string;
  data: string;
  /** A parte do sistema (o id ou o nome de partes.json) e a área. */
  parte: string;
  area?: string;
  prova: Prova;
  veredito: Veredito;
  /** O controle: quem tem direito, pela mesma via. Na escrita, a leitura depois por quem tem direito. */
  controle?: Passo;
  tentativa: Passo;
  /** Na escrita que vazou: o que foi desfeito, e a leitura que mostra que voltou. */
  desfazer?: Passo;
  /** O veredito em uma ou duas frases (no inconclusivo, o que faltou para decidir). */
  conclusao: string;
  /** O achado que esta evidência sustenta (ou fecha). */
  achado?: string;
}

export class EvidenciaInvalida extends Error {
  override name = 'EvidenciaInvalida';
}

const ID = /^E-\d{3,}$/;
const texto = (x: unknown): x is string => typeof x === 'string' && x.trim().length > 0;

/** Tira do valor (JSON ou texto) todo segredo: o campo com nome de segredo inteiro, e o resto por `mascarar`. */
export function limpar(v: unknown): unknown {
  if (typeof v === 'string') return mascarar(v);
  if (Array.isArray(v)) return v.map(limpar);
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[k] = CAMPO_DE_SEGREDO.test(k) ? '<apagado>' : limpar(x);
    return out;
  }
  return v;
}

function corpoGuardado(corpo: unknown): { corpo?: unknown; cortado?: boolean } {
  if (corpo === undefined) return {};
  const limpo = limpar(corpo);
  const t = typeof limpo === 'string' ? limpo : JSON.stringify(limpo);
  if (t.length <= LIMITE_DO_CORPO) return { corpo: limpo };
  return { corpo: t.slice(0, LIMITE_DO_CORPO), cortado: true };
}

function conferirPasso(nome: string, raw: unknown, problemas: string[], prova: Prova | undefined): Passo | undefined {
  if (raw === undefined) return undefined;
  const p = raw as Partial<Passo> & { pedido?: Partial<Pedido>; resposta?: Partial<Resposta> };
  if (!p || typeof p !== 'object') {
    problemas.push(`"${nome}" precisa ser um objeto.`);
    return undefined;
  }
  if (!texto(p.ator)) problemas.push(`${nome}: falta "ator" (o id do ator no mapa do negócio, ou sem-login).`);
  if (!p.pedido || !texto(p.pedido.endereco)) problemas.push(`${nome}: falta "pedido.endereco" (a rota, o endereço, a coleção ou a função).`);
  if (!p.resposta || (typeof p.resposta.status !== 'number' && !texto(p.resposta.status))) problemas.push(`${nome}: falta "resposta.status" (o status HTTP, ou o resultado da SDK: "ok", "permission-denied").`);
  if (!texto(p.observado)) problemas.push(`${nome}: falta "observado" (o que este passo mostrou, numa frase).`);
  if (nome === 'tentativa' && prova === 'limite' && !(p.repeticoes && Number.isInteger(p.repeticoes.vezes) && p.repeticoes.vezes >= 2)) {
    problemas.push('na prova de limite, a tentativa leva "repeticoes" (vezes, paralelo, e quantas respostas de cada status).');
  }
  if (problemas.length) return undefined;
  const cab = Object.fromEntries(Object.entries(p.resposta!.cabecalhos ?? {}).filter(([k]) => CABECALHOS_GUARDADOS.includes(k.toLowerCase())).map(([k, v]) => [k.toLowerCase(), mascarar(String(v))]));
  return {
    ator: p.ator!.trim(),
    ...(texto(p.conta) ? { conta: mascarar(p.conta.trim()) } : {}),
    pedido: {
      ...(texto(p.pedido!.via) ? { via: p.pedido!.via!.trim() } : {}),
      ...(texto(p.pedido!.metodo) ? { metodo: p.pedido!.metodo!.trim().toUpperCase() } : {}),
      endereco: mascarar(p.pedido!.endereco!.trim()),
      ...(p.pedido!.corpo !== undefined ? { corpo: limpar(p.pedido!.corpo) } : {}),
    },
    resposta: { status: p.resposta!.status!, ...(Object.keys(cab).length ? { cabecalhos: cab } : {}), ...corpoGuardado(p.resposta!.corpo) },
    ...(p.repeticoes ? { repeticoes: { vezes: p.repeticoes.vezes, ...(p.repeticoes.paralelo ? { paralelo: true } : {}), status: p.repeticoes.status ?? {} } } : {}),
    observado: mascarar(p.observado!.trim()),
  };
}

/**
 * Confere a forma e devolve a evidência limpa (sem segredo), ou os problemas. As regras do juiz que a forma
 * alcança: a tentativa sempre; o controle sempre, menos na prova de limite (regra 8); na escrita que vazou, o
 * desfazer (regra 9); e o inconclusivo diz o que faltou.
 */
export function conferirEvidencia(raw: unknown): { evidencia?: Omit<Evidencia, 'id' | 'data' | 'versao'>; problemas: string[] } {
  const problemas: string[] = [];
  const e = raw as Partial<Evidencia>;
  if (!e || typeof e !== 'object' || Array.isArray(e)) return { problemas: ['a evidência é um objeto JSON (veja skills/ronda/FORMATOS.md).'] };
  if (!texto(e.parte)) problemas.push('falta "parte" (o id ou o nome da parte em partes.json).');
  if (!PROVAS.includes(e.prova as Prova)) problemas.push(`"prova" é ${PROVAS.join(', ')}.`);
  if (!VEREDITOS.includes(e.veredito as Veredito)) problemas.push(`"veredito" é ${VEREDITOS.join(', ')}.`);
  if (!texto(e.conclusao)) problemas.push('falta "conclusao" (o veredito em uma ou duas frases; no inconclusivo, o que faltou para decidir).');
  // A tentativa que não achou nada também é evidência: sem achado, o campo fica de fora (ou vem null, ou vazio).
  const semAchado = e.achado === undefined || e.achado === null || (typeof e.achado === 'string' && e.achado.trim() === '');
  if (!semAchado && !/^F-\d{3,}$/.test(String(e.achado).trim())) problemas.push(`"achado" é o id de um achado (F-NNN), ou fica de fora (ou null) quando a evidência não sustenta achado nenhum; veio ${JSON.stringify(e.achado)}.`);
  if (e.tentativa === undefined) problemas.push('falta "tentativa": o pedido de quem não devia conseguir e a resposta.');
  if (e.controle === undefined && e.prova !== 'limite' && e.veredito !== 'inconclusivo') problemas.push('falta "controle": sem quem tem direito conseguindo pela mesma via, o veredito é inconclusivo (regra 1 do juiz).');
  if (e.prova === 'escrita' && e.veredito === 'vazou' && e.desfazer === undefined) problemas.push('a escrita que vazou leva "desfazer": o que foi desfeito e a leitura que mostra que voltou (regra 9 do juiz).');
  const prova = PROVAS.includes(e.prova as Prova) ? (e.prova as Prova) : undefined;
  const ps: string[] = [];
  const tentativa = conferirPasso('tentativa', e.tentativa, ps, prova);
  const controle = conferirPasso('controle', e.controle, ps, prova);
  const desfazer = conferirPasso('desfazer', e.desfazer, ps, prova);
  problemas.push(...ps);
  if (problemas.length) return { problemas };
  return {
    evidencia: {
      parte: e.parte!.trim(),
      ...(texto(e.area) ? { area: e.area.trim() } : {}),
      prova: prova!,
      veredito: e.veredito as Veredito,
      ...(controle ? { controle } : {}),
      tentativa: tentativa!,
      ...(desfazer ? { desfazer } : {}),
      conclusao: mascarar(e.conclusao!.trim()),
      ...(semAchado ? {} : { achado: String(e.achado).trim() }),
    },
    problemas: [],
  };
}

/** A pasta das evidências, ao lado de achados.json. */
export const pastaDasEvidencias = (dadosDir: string): string => join(dadosDir, 'evidencias');

/** As evidências do 1.0 (E-NNN.json). As da 0.x ficam nas subpastas por área e continuam lá, só para leitura. */
export function lerEvidencias(dadosDir: string): Evidencia[] {
  const dir = pastaDasEvidencias(dadosDir);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /^E-\d{3,}\.json$/.test(f))
    .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as Evidencia)
    .sort((a, b) => a.id.localeCompare(b.id, 'pt-BR', { numeric: true }));
}

export function lerEvidencia(dadosDir: string, id: string): Evidencia | undefined {
  if (!ID.test(id)) return undefined;
  const f = join(pastaDasEvidencias(dadosDir), `${id}.json`);
  return existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as Evidencia) : undefined;
}

/** Grava a evidência com o próximo número. Recusa a que não passa na conferência. */
export function gravarEvidencia(dadosDir: string, locksDir: string, raw: unknown, agora = new Date()): Evidencia {
  const { evidencia, problemas } = conferirEvidencia(raw);
  if (!evidencia) throw new EvidenciaInvalida(`a evidência não foi gravada:\n  - ${problemas.join('\n  - ')}`);
  const dir = pastaDasEvidencias(dadosDir);
  return withLock(
    'evidencias',
    () => {
      mkdirSync(dir, { recursive: true });
      const max = readdirSync(dir)
        .map((f) => /^E-(\d{3,})\.json$/.exec(f)?.[1])
        .reduce((m, n) => Math.max(m, n ? Number(n) : 0), 0);
      const e: Evidencia = { versao: 1, id: `E-${String(max + 1).padStart(3, '0')}`, data: agora.toISOString(), ...evidencia };
      writeFileAtomic(join(dir, `${e.id}.json`), `${JSON.stringify(e, null, 2)}\n`);
      return e;
    },
    { dir: locksDir, what: 'gravar uma evidência' },
  );
}

/** Uma linha de um passo: quem, o pedido e o que voltou. */
export function passoEmTexto(p: Passo): string {
  const rep = p.repeticoes ? ` (${p.repeticoes.vezes} vezes${p.repeticoes.paralelo ? ', em paralelo' : ''}: ${Object.entries(p.repeticoes.status).map(([s, n]) => `${n}× ${s}`).join(', ')})` : '';
  return `${p.ator}${p.conta ? ` (${p.conta})` : ''}: ${[p.pedido.via, p.pedido.metodo, p.pedido.endereco].filter(Boolean).join(' ')} → ${p.resposta.status}${rep}. ${p.observado}`;
}

export function evidenciaEmTexto(e: Evidencia): string[] {
  return [
    `${e.id} [${e.prova}, ${e.veredito}] ${e.parte}${e.achado ? ` (${e.achado})` : ''} · ${e.data.slice(0, 16).replace('T', ' ')}`,
    ...(e.controle ? [`  controle: ${passoEmTexto(e.controle)}`] : []),
    `  tentativa: ${passoEmTexto(e.tentativa)}`,
    ...(e.desfazer ? [`  desfazer: ${passoEmTexto(e.desfazer)}`] : []),
    `  ${e.conclusao}`,
  ];
}
