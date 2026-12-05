// O registro dos achados do projeto, em <projeto>/.ronda/dados/achados.json.
//
// Um achado é uma vulnerabilidade (com prova) ou uma suspeita forte (com o motivo), escrita em linguagem de
// negócio ("Um cliente consegue ver o pedido de outro cliente"), com o detalhe técnico guardado dentro. Quem lê,
// muda e grava segura a trava do estado: duas sessões ao mesmo tempo recebem números diferentes e nenhuma apaga a
// entrada da outra. Número que saiu nunca volta.
//
// Os estados: aberto; corrigido (o conserto está no código: o painel diz "aguardando publicação" até o commit
// chegar ao que está no ar); fechado (a comprovação refeita mostrou que fechou); aceito (aberto de propósito, com
// o motivo); descartado (era suspeita e não se confirmou: sem alarme falso, com o porquê).
//
// O achados.json da 0.x continua legível: os níveis antigos ("provado de fora", "provado completo") contam como
// comprovados, e os campos que só o modo completo gravava (fix, live) ficam como estão.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { mascarar } from './guard.ts';
import { readFileSettled, withLock, writeFileAtomic } from './lock.ts';
import { hoje } from './projeto.ts';

export const FINDING_STATUSES = ['aberto', 'corrigido', 'fechado', 'aceito', 'descartado'] as const;
export type FindingStatus = (typeof FINDING_STATUSES)[number];

export const DANGERS = ['critico', 'alto', 'medio', 'baixo'] as const;
export type Danger = (typeof DANGERS)[number];
export const DANGER_LABELS: Record<Danger, string> = { critico: 'crítico', alto: 'alto', medio: 'médio', baixo: 'baixo' };

/**
 * Até onde o achado foi provado. "comprovada": uma comprovação no sistema da pessoa mostrou a vulnerabilidade.
 * "confirmada pelo código": o código sozinho já prova, sem depender de como o sistema roda (a chave secreta no
 * código que vai ao navegador, o arquivo criado público). "suspeita forte": o código indica, falta a comprovação,
 * e o motivo diz por quê. Os dois primeiros são vulnerabilidade; o terceiro não entra na contagem.
 */
export const NIVEIS = ['suspeita forte', 'confirmada pelo código', 'comprovada'] as const;
export type Nivel = (typeof NIVEIS)[number];
/** Os níveis da 0.x, lidos como comprovada. */
const NIVEIS_ANTIGOS = ['provado de fora', 'provado completo'] as const;

export const nivelDe = (f: Pick<FindingState, 'nivel'>): Nivel => (f.nivel && (NIVEIS as readonly string[]).includes(f.nivel) ? (f.nivel as Nivel) : 'comprovada');
export const ehSuspeita = (f: Pick<FindingState, 'nivel'>): boolean => nivelDe(f) === 'suspeita forte';
export const estaAberto = (f: Pick<FindingState, 'status'>): boolean => f.status === 'aberto' || f.status === 'corrigido';

/** O motivo padrão da suspeita forte quando o próprio Claude recusou a comprovação. */
export const MOTIVO_DO_BLOQUEIO = 'o Claude bloqueou a comprovação';

/** A trava do achados.json. */
export const STATE_LOCK = 'estado';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SLUG = /^[a-z0-9][a-z0-9-]*$/;

export interface FindingEvent {
  date: string;
  status: FindingStatus;
  note: string;
}

/** O que o painel mostra: a camada de quem não é técnico (título, descrição, risco, como corrigir) e a técnica. */
export interface TextoDoAchado {
  titulo?: string;
  descricao?: string;
  risco?: string;
  corrigir?: string;
  causa?: string;
  objetos?: string[];
}
export const CAMPOS_DO_TEXTO = ['titulo', 'descricao', 'risco', 'corrigir', 'causa'] as const;

export interface FindingState {
  id: string;
  /** A parte do sistema (o id ou o nome dela em partes.json). */
  target: string;
  area: string;
  /** Quem consegue o que não devia: o id de um ator do mapa do negócio, ou sem-login. */
  attacker: string;
  status: FindingStatus;
  danger?: Danger;
  nivel?: Nivel | (typeof NIVEIS_ANTIGOS)[number];
  /** A regra do negócio que o achado quebra (R-N). */
  regra?: string;
  /** A classe do catálogo (o nome do arquivo, sem .md). */
  classe?: string;
  /** A prova: o que foi feito e o que voltou, mascarado. Vulnerabilidade sempre tem. */
  prova?: string;
  /** Suspeita forte: por que ainda não foi comprovada. Descartado e aceito: por quê. */
  motivo?: string;
  /** 0.x: o motivo do aceito. */
  reason?: string;
  texto?: TextoDoAchado;
  /** O commit do conserto no código: vale quando chegar ao que está no ar. */
  correcao?: { commit: string; date: string };
  history: FindingEvent[];
  /** 0.x (o modo completo): a prova do conserto e o que o laboratório do ar viu. Só leitura. */
  fix?: unknown;
  live?: unknown;
}

export class FindingError extends Error {
  override name = 'FindingError';
}

export interface StateFiles {
  /** <dados>/achados.json */
  findings: string;
  /** <dados>/travas */
  locks: string;
}

/** "fn(uuid)" vira "fn". */
export const baseName = (name: string): string => name.trim().replace(/^([^\s(]+)\([^)]*\)$/, '$1');

export function parseFindingStates(source: string, file: string): FindingState[] {
  let raw: { findings?: unknown };
  try {
    raw = JSON.parse(source.replace(/^﻿/, '')) as { findings?: unknown };
  } catch (err) {
    throw new FindingError(`${file} não é um JSON válido: ${(err as Error).message}`);
  }
  if (!Array.isArray(raw.findings)) throw new FindingError(`${file}: falta a lista "findings".`);
  const seen = new Set<string>();
  return raw.findings.map((f: Record<string, unknown>) => {
    const where = `${file}, ${String(f.id ?? '?')}`;
    if (typeof f.id !== 'string' || !/^F-\d{3,}$/.test(f.id)) throw new FindingError(`${where}: id precisa ser F-NNN.`);
    if (seen.has(f.id)) throw new FindingError(`${where}: id repetido.`);
    seen.add(f.id);
    if (typeof f.target !== 'string' || !f.target) throw new FindingError(`${where}: falta "target".`);
    if (typeof f.area !== 'string' || !SLUG.test(f.area)) throw new FindingError(`${where}: "area" inválida.`);
    if (typeof f.attacker !== 'string' || !SLUG.test(f.attacker)) throw new FindingError(`${where}: "attacker" precisa ser o id de um ator.`);
    if (!FINDING_STATUSES.includes(f.status as FindingStatus)) throw new FindingError(`${where}: "status" precisa ser ${FINDING_STATUSES.join(', ')}.`);
    if (f.danger !== undefined && !DANGERS.includes(f.danger as Danger)) throw new FindingError(`${where}: "danger" precisa ser ${DANGERS.join(', ')}.`);
    if (f.nivel !== undefined && ![...NIVEIS, ...NIVEIS_ANTIGOS].includes(f.nivel as Nivel)) throw new FindingError(`${where}: "nivel" precisa ser ${NIVEIS.join(', ')}.`);
    for (const c of ['regra', 'classe', 'prova', 'motivo', 'reason'] as const) if (f[c] !== undefined && typeof f[c] !== 'string') throw new FindingError(`${where}: "${c}" é texto.`);
    if (f.correcao !== undefined) {
      const c = f.correcao as Partial<{ commit: string; date: string }>;
      if (!c || typeof c !== 'object' || typeof c.commit !== 'string' || !/^[0-9a-f]{7,64}$/.test(c.commit) || typeof c.date !== 'string' || !DATE.test(c.date)) {
        throw new FindingError(`${where}: "correcao" é { commit, date }.`);
      }
    }
    if (f.texto !== undefined) {
      const t = f.texto as Record<string, unknown>;
      const ruim = !t || typeof t !== 'object' || Array.isArray(t) || CAMPOS_DO_TEXTO.some((c) => t[c] !== undefined && typeof t[c] !== 'string') || (t.objetos !== undefined && (!Array.isArray(t.objetos) || t.objetos.some((o) => typeof o !== 'string')));
      if (ruim) throw new FindingError(`${where}: "texto" é { titulo, descricao, risco, corrigir, causa, objetos[] }, todos texto.`);
    }
    if (!Array.isArray(f.history) || f.history.length === 0) throw new FindingError(`${where}: falta "history".`);
    for (const e of f.history as FindingEvent[]) {
      if (!DATE.test(e.date) || !FINDING_STATUSES.includes(e.status)) throw new FindingError(`${where}: evento do histórico com data (AAAA-MM-DD) ou status inválido.`);
    }
    return f as unknown as FindingState;
  });
}

/** Sem o arquivo, lista vazia; erro de leitura nunca vira lista vazia (gravaria por cima dos achados de todos). */
export function loadFindingStates(file: string): FindingState[] {
  const text = readFileSettled(file);
  return text === undefined ? [] : parseFindingStates(text, file);
}

function checkedSave(findings: FindingState[], file: string): void {
  parseFindingStates(JSON.stringify({ findings }), file);
  writeFileAtomic(file, `${JSON.stringify({ findings }, null, 2)}\n`);
}

export function nextFindingId(findings: readonly FindingState[]): string {
  const max = Math.max(0, ...findings.map((f) => Number(/^F-(\d+)$/.exec(f.id)?.[1] ?? 0)));
  return `F-${String(max + 1).padStart(3, '0')}`;
}

/** Junta o texto novo no velho (campo vazio não apaga), mascarado. */
export function juntarTexto(velho: TextoDoAchado | undefined, novo: TextoDoAchado | undefined): TextoDoAchado | undefined {
  if (!novo) return velho;
  const out: TextoDoAchado = { ...(velho ?? {}) };
  for (const c of CAMPOS_DO_TEXTO) {
    const v = novo[c];
    if (typeof v === 'string' && v.trim()) out[c] = mascarar(v.trim());
  }
  if (novo.objetos?.length) out.objetos = [...new Set(novo.objetos.map((o) => o.trim()).filter(Boolean))];
  return Object.keys(out).length ? out : undefined;
}

export interface NewFinding {
  /** A parte do sistema. */
  target: string;
  area: string;
  /** O ator que consegue o que não devia. */
  attacker: string;
  danger: string;
  nivel: Nivel;
  /** Comprovada e confirmada: a prova. */
  prova?: string;
  /** Suspeita forte: por que ainda não foi comprovada. */
  motivo?: string;
  regra?: string;
  classe?: string;
  /** O título (obrigatório) e o resto do texto do painel. */
  texto: TextoDoAchado;
  date?: string;
}

/** Os atores aceitos (o mapa do negócio); sem o mapa, qualquer id. */
function conferirAtor(attacker: string, atores?: readonly string[]): void {
  if (!SLUG.test(attacker)) throw new FindingError(`"${attacker}": o ator é o id curto do mapa do negócio (minúsculo com hífen), ou sem-login.`);
  if (atores && attacker !== 'sem-login' && !atores.includes(attacker)) {
    throw new FindingError(`"${attacker}" não é um ator do mapa do negócio (${['sem-login', ...atores].join(', ')}). Acrescente o ator ao negocio.json antes, ou use um que existe.`);
  }
}

function conferirProva(nivel: Nivel, prova: string | undefined, motivo: string | undefined): void {
  if (nivel === 'suspeita forte' && !motivo?.trim()) throw new FindingError('suspeita forte sempre com o motivo (--motivo): por que ainda não foi comprovada.');
  if (nivel !== 'suspeita forte' && !prova?.trim()) throw new FindingError(`"${nivel}" só com prova (--prova): o que foi feito e o que voltou, ou o trecho do código que prova sozinho. Sem prova, é suspeita forte.`);
}

/** Registra um achado novo com o próximo número. A mesma parte com o mesmo ator já registrada é recusada. */
export function addFinding(input: NewFinding, files: StateFiles, atores?: readonly string[]): FindingState {
  const target = baseName(input.target);
  if (!target) throw new FindingError('o achado precisa da parte do sistema (--parte).');
  if (!input.texto.titulo?.trim()) throw new FindingError('o achado precisa do título em linguagem de negócio (--titulo), ex.: "Um cliente consegue ver o pedido de outro cliente".');
  if (!DANGERS.includes(input.danger as Danger)) throw new FindingError(`o perigo precisa ser ${DANGERS.join(', ')}.`);
  if (!SLUG.test(input.area)) throw new FindingError(`a área "${input.area}": use minúsculas, números e hífen.`);
  if (!NIVEIS.includes(input.nivel)) throw new FindingError(`o nível precisa ser ${NIVEIS.join(', ')}.`);
  if (input.regra !== undefined && !/^R-\d+$/.test(input.regra)) throw new FindingError('a regra é R-N, do mapa do negócio.');
  conferirAtor(input.attacker, atores);
  conferirProva(input.nivel, input.prova, input.motivo);
  return withLock(
    STATE_LOCK,
    () => {
      const findings = loadFindingStates(files.findings);
      const same = findings.find((f) => f.target === target && f.attacker === input.attacker && f.status !== 'descartado');
      if (same) throw new FindingError(`${same.id} já é o achado de ${target} com o ator ${input.attacker} (${same.status}): mude ${same.id} em vez de criar outro.`);
      const date = input.date ?? hoje();
      const finding: FindingState = {
        id: nextFindingId(findings),
        target,
        area: input.area,
        attacker: input.attacker,
        status: 'aberto',
        danger: input.danger as Danger,
        nivel: input.nivel,
        ...(input.regra ? { regra: input.regra } : {}),
        ...(input.classe ? { classe: input.classe } : {}),
        ...(input.prova?.trim() ? { prova: mascarar(input.prova.trim()) } : {}),
        ...(input.motivo?.trim() ? { motivo: mascarar(input.motivo.trim()) } : {}),
        texto: juntarTexto(undefined, input.texto)!,
        history: [{ date, status: 'aberto', note: input.nivel === 'suspeita forte' ? `Suspeita forte: ${mascarar(input.motivo!.trim())}` : `${input.nivel === 'comprovada' ? 'Comprovada' : 'Confirmada pelo código'}.` }],
      };
      checkedSave([...findings, finding], files.findings);
      return finding;
    },
    { dir: files.locks, what: `registrar achado em ${input.area}` },
  );
}

export interface FindingChange {
  id: string;
  /** O que mudou e por quê: vira a linha nova do histórico. */
  note: string;
  status?: string;
  nivel?: string;
  prova?: string;
  motivo?: string;
  danger?: string;
  target?: string;
  attacker?: string;
  area?: string;
  regra?: string;
  classe?: string;
  texto?: TextoDoAchado;
  date?: string;
}

/**
 * Muda um achado e acrescenta a linha no histórico. A comprovação nunca desce de nível; a suspeita sobe com a
 * prova. "fechado" pede a prova de que fechou (a comprovação refeita); "aceito" e "descartado", o motivo.
 */
export function changeFinding(change: FindingChange, files: StateFiles, atores?: readonly string[]): FindingState {
  if (!change.note.trim()) throw new FindingError('a mudança precisa da nota (--nota): o que mudou e por quê.');
  if (change.status !== undefined && !FINDING_STATUSES.includes(change.status as FindingStatus)) throw new FindingError(`o estado precisa ser ${FINDING_STATUSES.join(', ')}.`);
  if (change.nivel !== undefined && !NIVEIS.includes(change.nivel as Nivel)) throw new FindingError(`o nível precisa ser ${NIVEIS.join(', ')}.`);
  if (change.danger !== undefined && !DANGERS.includes(change.danger as Danger)) throw new FindingError(`o perigo precisa ser ${DANGERS.join(', ')}.`);
  if (change.attacker !== undefined) conferirAtor(change.attacker, atores);
  if (change.area !== undefined && !SLUG.test(change.area)) throw new FindingError('a área: minúsculas, números e hífen.');
  if (change.regra !== undefined && !/^R-\d+$/.test(change.regra)) throw new FindingError('a regra é R-N, do mapa do negócio.');
  if ((change.status === 'aceito' || change.status === 'descartado') && !change.motivo?.trim()) throw new FindingError(`"${change.status}" precisa do motivo (--motivo).`);
  if (change.status === 'fechado' && !change.prova?.trim()) throw new FindingError('"fechado" só com a prova de que fechou (--prova): a mesma comprovação refeita, agora recusada, e quem tem direito ainda conseguindo.');
  return withLock(
    STATE_LOCK,
    () => {
      const findings = loadFindingStates(files.findings);
      const f = findings.find((x) => x.id === change.id);
      if (!f) throw new FindingError(`${change.id} não está no achados.json.`);
      if (change.nivel !== undefined) {
        const antes = nivelDe(f);
        const depois = change.nivel as Nivel;
        if (antes !== 'suspeita forte' && depois === 'suspeita forte') throw new FindingError(`${f.id} já é ${antes}: a comprovação não desce. Se era alarme falso, use --estado descartado com o motivo.`);
        if (depois !== 'suspeita forte' && !change.prova?.trim() && !f.prova) throw new FindingError(`para subir ${f.id} a ${depois}, mande a prova (--prova).`);
        f.nivel = depois;
      }
      if (change.status === 'descartado' && nivelDe(f) !== 'suspeita forte') throw new FindingError(`${f.id} é ${nivelDe(f)}: vulnerabilidade comprovada não se descarta. Se foi consertada, feche com a prova; se fica aberta de propósito, aceite com o motivo.`);
      if (change.target !== undefined) f.target = baseName(change.target);
      if (change.attacker !== undefined) f.attacker = change.attacker;
      if (change.area !== undefined) f.area = change.area;
      if (change.danger !== undefined) f.danger = change.danger as Danger;
      if (change.regra !== undefined) f.regra = change.regra;
      if (change.classe !== undefined) f.classe = change.classe;
      if (change.status !== undefined) f.status = change.status as FindingStatus;
      if (change.motivo?.trim()) f.motivo = mascarar(change.motivo.trim());
      if (change.prova?.trim() && change.status !== 'fechado') f.prova = mascarar(change.prova.trim());
      const texto = juntarTexto(f.texto, change.texto);
      if (texto) f.texto = texto;
      const fecho = change.status === 'fechado' ? ` Prova de que fechou: ${mascarar(change.prova!.trim())}` : '';
      const porque = change.status === 'aceito' || change.status === 'descartado' ? ` Motivo: ${mascarar(change.motivo!.trim())}` : '';
      f.history.push({ date: change.date ?? hoje(), status: f.status, note: `${mascarar(change.note.trim())}${fecho}${porque}` });
      checkedSave(findings, files.findings);
      return f;
    },
    { dir: files.locks, what: `mudar ${change.id}` },
  );
}

/** Registra o commit do conserto: o achado fica "corrigido", aguardando chegar ao que está no ar. */
export function registrarCorrecao(id: string, commit: string, files: StateFiles, data = hoje()): FindingState {
  if (!/^[0-9a-f]{7,64}$/.test(commit)) throw new FindingError('o commit do conserto precisa ser o hash do git.');
  return withLock(
    STATE_LOCK,
    () => {
      const findings = loadFindingStates(files.findings);
      const f = findings.find((x) => x.id === id);
      if (!f) throw new FindingError(`${id} não está no achados.json.`);
      if (!estaAberto(f)) throw new FindingError(`${id} está ${f.status}: não há conserto a registrar.`);
      f.correcao = { commit, date: data };
      f.status = 'corrigido';
      f.history.push({ date: data, status: 'corrigido', note: `Conserto no código, no commit ${commit.slice(0, 7)}: vale quando chegar ao que está no ar.` });
      checkedSave(findings, files.findings);
      return f;
    },
    { dir: files.locks, what: `registrar o conserto de ${id}` },
  );
}

// ---------------------------------------------------------------------------------------------------------
// As inspeções (uma por área, por rodada fechada)

export interface Inspection {
  /** ISO de quando a rodada fechou. */
  date: string;
  area: string;
  scope: string;
  who: string;
  /** O commit do que estava no ar (ou da pasta). */
  commit?: string;
  /** 1.0: quantas partes a rodada cobriu e os achados que cita. */
  partes?: number;
  achados?: string[];
  /** 0.x */
  attackers?: string[];
  counts?: Record<string, number>;
  leaked?: string[];
  closed?: string[];
  reopened?: string[];
  live?: boolean;
}

export function loadInspections(dir: string): Inspection[] {
  if (!existsSync(dir)) return [];
  const out: Inspection[] = [];
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    try {
      const i = JSON.parse(readFileSync(join(dir, f), 'utf8')) as Inspection;
      if (typeof i.date === 'string' && typeof i.area === 'string') out.push(i);
    } catch {
      // estragado: fica fora
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** Quem rodou: o nome do git no projeto, senão o usuário da máquina. */
export function whoIsRunning(repo?: string): string {
  try {
    const name = execFileSync('git', [...(repo ? ['-C', repo] : []), 'config', 'user.name'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (name) return name;
  } catch {
    // sem git
  }
  return userInfo().username;
}
