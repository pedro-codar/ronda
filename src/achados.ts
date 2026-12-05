// O registro dos achados e das inspeções do projeto, em <projeto>/.ronda/dados/:
//   achados.json     a situação de cada F-NNN
//   inspecoes/*.json um arquivo por rodada, gravado pelo `fechar`
//
// Regra principal: achado só FECHA quando uma rodada do `fechar` traz o mesmo alvo, com o mesmo atacante,
// protegido (controle e ataque gravados pelo `req`). Achado fechado que volta a vazar REABRE sozinho.
// "Corrigido" é o conserto provado pelo `conserto provar` (o mesmo ataque recusado, quem tem direito ainda
// consegue, nenhuma regressão), numa branch que ainda não entrou na base; ele leva as evidências de antes e de
// depois (src/conserto.ts). "Aceito" (aberto de propósito, com o motivo) se marca à mão.
//
// O estado é o do CÓDIGO (o desenvolvimento e a base). O que está NO AR é outro eixo, em `live`: a última
// rodada contra o laboratório do ar (`fechar --lab`, src/laboratorio.ts) diz se o mesmo alvo, com o mesmo
// atacante, vazou ou foi recusado no commit que está publicado. O reteste contra o ar nunca muda o estado: um
// achado pode estar fechado no código e ainda no ar (falta publicar), ou aberto só no código (ainda não foi ao
// ar). Quem lê, muda e grava segura a trava do estado: duas sessões ao mesmo tempo recebem números
// diferentes e nenhuma apaga a entrada da outra.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { readFileSettled, withLock, writeFileAtomic } from './lock.ts';
import type { FixProof } from './conserto.ts';
import { CONTA_NOVA } from './contas-novas.ts';
import { SEM_LOGIN } from './perfil.ts';

export const FINDING_STATUSES = ['aberto', 'corrigido', 'fechado', 'aceito'] as const;
export type FindingStatus = (typeof FINDING_STATUSES)[number];
/** Os estados que se marcam à mão. "Corrigido" só a prova do conserto marca; "fechado", só o reteste do `fechar`. */
export const MANUAL_STATUSES = ['aberto', 'aceito'] as const;

/** O perigo do achado, pela régua do juiz. O código só confere que veio. */
export const DANGERS = ['critico', 'alto', 'medio', 'baixo'] as const;
export type Danger = (typeof DANGERS)[number];
export const DANGER_LABELS: Record<Danger, string> = { critico: 'crítico', alto: 'alto', medio: 'médio', baixo: 'baixo' };

/**
 * Até onde o achado foi provado. A suspeita (o que a leitura do código aponta, sem prova) não é achado: fica na
 * leitura do modo rápido. "suspeita forte": o código mostra a vulnerabilidade (a tabela sem RLS, a função que não
 * confere quem chama), ainda sem comprovação por requisição: o Claude a julgou forte lendo a área, ou a comprovação
 * não pôde ser feita (o Claude a bloqueou, o modelo trocou; o motivo fica na nota). Sobe de nível quando a leitura
 * de fora ou a rodada completa a comprova. "confirmada pelo código": o código sozinho já prova a vulnerabilidade, sem
 * depender de como o sistema está no ar (o bucket criado público, a view que devolve a coluna de custo a qualquer
 * papel); é vulnerabilidade, não suspeita, e sobe de nível do mesmo jeito. "provado de fora": a leitura sem login do
 * projeto hospedado leu o que não devia. "provado completo": controle e comprovação no Supabase local, com as contas
 * de teste. Sem o campo, completo.
 */
export const NIVEIS = ['suspeita forte', 'confirmada pelo código', 'provado de fora', 'provado completo'] as const;

/** Os níveis que vêm só da leitura do código (sobem quando uma comprovação vier). */
export const DO_CODIGO: readonly Nivel[] = ['suspeita forte', 'confirmada pelo código'];

/** O motivo padrão da suspeita forte que não pôde ser comprovada: a comprovação foi recusada pelo próprio Claude. */
export const MOTIVO_DO_BLOQUEIO = 'o Claude bloqueou a comprovação';
export type Nivel = (typeof NIVEIS)[number];
export const nivelDe = (f: Pick<FindingState, 'nivel'>): Nivel => f.nivel ?? 'provado completo';

/** A trava do achados.json e dos registros. */
export const STATE_LOCK = 'estado';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const AREA = /^[a-z0-9][a-z0-9-]*$/;
const ATTACKER = /^[a-z][a-z0-9-]*$/;

export interface FindingEvent {
  date: string;
  status: FindingStatus;
  note: string;
}

/** O que a última rodada contra o laboratório do ar disse do achado. */
export interface LiveState {
  verdict: 'vazou' | 'protegido';
  /** O commit (curto) que estava no laboratório. */
  commit: string;
  /** Vazou: o primeiro commit do ar em que o Ronda o viu vazar, sem recusa no meio. */
  since?: string;
  /** O dia da rodada (AAAA-MM-DD). */
  date: string;
  /** As evidências da rodada (na pasta das evidências do laboratório). */
  evidence: string[];
}

export interface FindingState {
  id: string;
  /** O objeto atacado: função, tabela, view ou endpoint (sem a assinatura). */
  target: string;
  area: string;
  /** Quem explora: sem-login ou o apelido da conta do cenário. O reteste só vale com esse mesmo atacante. */
  attacker: string;
  status: FindingStatus;
  danger?: Danger;
  /** Obrigatório quando aceito: por que fica aberto de propósito. */
  reason?: string;
  /** A prova do conserto (corrigido, e o fechado que passou por ela): as evidências de antes e de depois. */
  fix?: FixProof;
  /** No ar: a última rodada contra o laboratório (fechar --lab). Sem isto, nunca foi testado no ar. */
  live?: LiveState;
  /** Até onde foi provado (sem o campo: provado completo). */
  nivel?: Nivel;
  /** O texto do painel, em duas camadas (quem registrou escreve; sem ele, o painel usa a nota). */
  texto?: TextoDoAchado;
  /**
   * A correção feita no código, fora do conserto provado (o modo rápido): o commit dela. Não muda o estado; o
   * painel diz "corrigida no código, aguardando publicação" até o commit chegar à branch de produção, e
   * "corrigida" depois (src/producao.ts). Grava-se com `achado correcao`.
   */
  correcao?: { commit: string; date: string };
  history: FindingEvent[];
}

/**
 * O que o painel mostra do achado. A camada de quem não é técnico: o título, a descrição, o risco e como corrigir
 * (o que precisa ser feito, não o pedido ao Claude). A técnica: a causa e os objetos envolvidos.
 */
export interface TextoDoAchado {
  titulo?: string;
  descricao?: string;
  risco?: string;
  corrigir?: string;
  causa?: string;
  objetos?: string[];
}

export const CAMPOS_DO_TEXTO = ['titulo', 'descricao', 'risco', 'corrigir', 'causa'] as const;

/** Junta o texto novo no velho (campo vazio não apaga) e confere a forma. */
export function juntarTexto(velho: TextoDoAchado | undefined, novo: TextoDoAchado | undefined): TextoDoAchado | undefined {
  if (!novo) return velho;
  const out: TextoDoAchado = { ...(velho ?? {}) };
  for (const c of CAMPOS_DO_TEXTO) {
    const v = novo[c];
    if (typeof v === 'string' && v.trim()) out[c] = v.trim();
  }
  if (novo.objetos?.length) out.objetos = [...new Set(novo.objetos.map((o) => o.trim()).filter(Boolean))];
  return Object.keys(out).length ? out : undefined;
}

/** Pedido de achado recusado (número, par repetido, perigo inválido): sai com o código 2. */
export class FindingError extends Error {
  override name = 'FindingError';
}

export interface StateFiles {
  /** <dados>/achados.json */
  findings: string;
  /** <dados>/inspecoes */
  inspections: string;
  /** <dados>/travas */
  locks: string;
}

/**
 * O nome do objeto sem a assinatura: "fn(uuid)" vira "fn". A nota depois de um espaço é parte do alvo:
 * "tabela (escrita)" é outro alvo que "tabela", porque é outro achado com o mesmo atacante.
 */
export const baseName = (name: string): string => name.trim().replace(/^([^\s(]+)\([^)]*\)$/, '$1');

export const today = (d = new Date()): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** O atacante é sem-login, uma conta nova (o cadastro público) ou uma conta do cenário (quando a lista é dada). */
export function isAttacker(s: unknown, contas?: readonly string[]): s is string {
  if (typeof s !== 'string' || !ATTACKER.test(s)) return false;
  return s === SEM_LOGIN || s === CONTA_NOVA || s === OUTRA_CONTA || !contas || contas.includes(s);
}

export function parseFindingStates(source: string, file: string): FindingState[] {
  let raw: { findings?: unknown };
  try {
    raw = JSON.parse(source) as { findings?: unknown };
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
    if (typeof f.area !== 'string' || !AREA.test(f.area)) throw new FindingError(`${where}: "area" inválida.`);
    if (!isAttacker(f.attacker)) throw new FindingError(`${where}: "attacker" precisa ser sem-login ou o apelido de uma conta.`);
    if (!FINDING_STATUSES.includes(f.status as FindingStatus)) throw new FindingError(`${where}: "status" precisa ser ${FINDING_STATUSES.join(', ')}.`);
    if (f.danger !== undefined && !DANGERS.includes(f.danger as Danger)) throw new FindingError(`${where}: "danger" precisa ser ${DANGERS.join(', ')}.`);
    if (f.status === 'aceito' && (typeof f.reason !== 'string' || !f.reason.trim())) throw new FindingError(`${where}: achado aceito precisa do motivo em "reason".`);
    if (f.fix !== undefined) {
      const fx = f.fix as Partial<FixProof>;
      if (!fx || typeof fx !== 'object' || typeof fx.date !== 'string' || typeof fx.before?.attack !== 'string' || typeof fx.after?.attack !== 'string') {
        throw new FindingError(`${where}: "fix" é a prova do conserto (date, before.attack, after.attack): só o conserto provar a grava.`);
      }
    }
    if (f.live !== undefined) {
      const l = f.live as Partial<LiveState>;
      if (!l || typeof l !== 'object' || (l.verdict !== 'vazou' && l.verdict !== 'protegido') || typeof l.commit !== 'string' || typeof l.date !== 'string' || !Array.isArray(l.evidence)) {
        throw new FindingError(`${where}: "live" é o que a rodada contra o laboratório do ar disse (verdict, commit, date, evidence): só o fechar --lab o grava.`);
      }
    }
    if (f.correcao !== undefined) {
      const c = f.correcao as Partial<{ commit: string; date: string }>;
      if (!c || typeof c !== 'object' || typeof c.commit !== 'string' || !/^[0-9a-f]{7,64}$/.test(c.commit) || typeof c.date !== 'string' || !DATE.test(c.date)) {
        throw new FindingError(`${where}: "correcao" é { commit, date }: só o achado correcao a grava.`);
      }
    }
    if (f.nivel !== undefined && !NIVEIS.includes(f.nivel as Nivel)) throw new FindingError(`${where}: "nivel" precisa ser ${NIVEIS.join(' ou ')}.`);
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

/**
 * Registra o commit da correção de um achado aberto (o modo rápido: a migration da correção, commitada). O estado
 * não muda: quem diz se ela já está no ar é o painel, pela branch de produção.
 */
export function registrarCorrecao(id: string, commit: string, files: StateFiles, data = today()): FindingState {
  if (!/^[0-9a-f]{7,64}$/.test(commit)) throw new FindingError('o commit da correção precisa ser o hash do git.');
  return withLock(
    STATE_LOCK,
    () => {
      const findings = loadFindingStates(files.findings);
      const f = findings.find((x) => x.id === id);
      if (!f) throw new FindingError(`${id} não está no achados.json.`);
      if (f.status === 'aceito') throw new FindingError(`${id} está aceito de propósito: não há correção a registrar.`);
      f.correcao = { commit, date: data };
      f.history.push({ date: data, status: f.status, note: `Correção no código, no commit ${commit.slice(0, 7)}: vale quando chegar à branch de produção.` });
      checkedSave(findings, files.findings);
      return f;
    },
    { dir: files.locks, what: `registrar a correção de ${id}` },
  );
}

/** Grava o achados.json depois de conferir a forma. Quem chama segura a trava do estado. */
export function saveFindingStates(findings: FindingState[], file: string): void {
  checkedSave(findings, file);
}

function checkedSave(findings: FindingState[], file: string): void {
  parseFindingStates(JSON.stringify({ findings }), file);
  writeFileAtomic(file, `${JSON.stringify({ findings }, null, 2)}\n`);
}

/** O número seguinte ao maior já usado. Número que saiu nunca volta. */
export function nextFindingId(findings: readonly FindingState[]): string {
  const max = Math.max(0, ...findings.map((f) => Number(/^F-(\d+)$/.exec(f.id)?.[1] ?? 0)));
  return `F-${String(max + 1).padStart(3, '0')}`;
}

const PREFIXO_DO_NIVEL: Record<Nivel, string> = {
  'suspeita forte': 'Suspeita forte (o código da área mostra a vulnerabilidade; ainda sem comprovação).',
  'confirmada pelo código': 'Confirmada pela leitura do código (o código sozinho prova a vulnerabilidade).',
  'provado de fora': 'Provado de fora (leitura sem login do projeto hospedado).',
  'provado completo': 'Registrado na inspeção.',
};

/** A abertura da nota: o nível, e o motivo quando a suspeita forte é a comprovação que não pôde ser feita. */
function aberturaDaNota(input: Pick<NewFinding, 'nivel' | 'motivo'>): string {
  if (input.nivel === 'suspeita forte' && input.motivo?.trim()) return `Suspeita forte, sem comprovação: não foi possível comprovar (${input.motivo.trim()}).`;
  return PREFIXO_DO_NIVEL[input.nivel ?? 'provado completo'];
}

export interface NewFinding {
  target: string;
  area: string;
  attacker: string;
  danger: string;
  /** O que é, numa frase de negócio, e as evidências. */
  note: string;
  date?: string;
  /** Sem o campo: provado completo. */
  nivel?: Nivel;
  /** O texto do painel (título, descrição, risco, como corrigir, causa, objetos). */
  texto?: TextoDoAchado;
  /** Só na suspeita forte que não pôde ser comprovada: por que a comprovação não foi feita. */
  motivo?: string;
}

/** Registra um achado novo com o próximo número. O mesmo alvo com o mesmo atacante já registrado é recusado. */
export function addFinding(input: NewFinding, files: StateFiles, contas?: readonly string[]): FindingState {
  const target = baseName(input.target);
  if (!target) throw new FindingError('o achado precisa do alvo (a função, tabela, view ou endpoint atacado).');
  if (!input.note.trim()) throw new FindingError('o achado precisa da nota: o que é, numa frase, e as evidências.');
  if (!DANGERS.includes(input.danger as Danger)) throw new FindingError(`o perigo precisa ser ${DANGERS.join(', ')}.`);
  if (!AREA.test(input.area)) throw new FindingError(`a área "${input.area}": use minúsculas, números e hífen.`);
  if (!isAttacker(input.attacker, contas)) {
    throw new FindingError(`quem explora precisa ser ${[SEM_LOGIN, ...(contas ?? ['o apelido de uma conta do cenário']), CONTA_NOVA, OUTRA_CONTA].join(', ')}.`);
  }
  return withLock(
    STATE_LOCK,
    () => {
      const findings = loadFindingStates(files.findings);
      const same = findings.find((f) => f.target === target && f.attacker === input.attacker);
      if (same) throw new FindingError(`${same.id} já é o achado de ${target} com o atacante ${input.attacker} (${same.status}): cite ${same.id} em vez de criar outro.`);
      const finding: FindingState = {
        id: nextFindingId(findings),
        target,
        area: input.area,
        attacker: input.attacker,
        status: 'aberto',
        danger: input.danger as Danger,
        ...(input.nivel && input.nivel !== 'provado completo' ? { nivel: input.nivel } : {}),
        ...(juntarTexto(undefined, input.texto) ? { texto: juntarTexto(undefined, input.texto)! } : {}),
        history: [{ date: input.date ?? today(), status: 'aberto', note: `${aberturaDaNota(input)} ${input.note.trim()}` }],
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
  reason?: string;
  danger?: string;
  target?: string;
  attacker?: string;
  date?: string;
  /** O texto do painel: os campos dados substituem os de antes. */
  texto?: TextoDoAchado;
  /** Só entre os níveis da leitura do código (o julgamento refeito); o comprovado não desce. */
  nivel?: Nivel;
}

/** Muda um achado e acrescenta a linha no histórico, segurando a trava. */
export function changeFinding(change: FindingChange, files: StateFiles, contas?: readonly string[]): FindingState {
  if (!change.note.trim()) throw new FindingError('a mudança precisa da nota: o que mudou e por quê (vira linha do histórico).');
  if (change.status !== undefined && !(MANUAL_STATUSES as readonly string[]).includes(change.status)) {
    throw new FindingError(`o estado à mão precisa ser ${MANUAL_STATUSES.join(', ')}: "corrigido" só a prova do conserto marca (conserto provar), e "fechado" só o reteste do fechar.`);
  }
  if (change.danger !== undefined && !DANGERS.includes(change.danger as Danger)) throw new FindingError(`o perigo precisa ser ${DANGERS.join(', ')}.`);
  if (change.attacker !== undefined && !isAttacker(change.attacker, contas)) throw new FindingError('quem explora precisa ser sem-login, outra-conta (qualquer conta logada de outra empresa) ou o apelido de uma conta do cenário.');
  if (change.status === 'aceito' && !change.reason?.trim()) throw new FindingError('achado aceito precisa do motivo (--motivo), nas palavras de quem decidiu.');
  return withLock(
    STATE_LOCK,
    () => {
      const findings = loadFindingStates(files.findings);
      const f = findings.find((x) => x.id === change.id);
      if (!f) throw new FindingError(`${change.id} não está no achados.json.`);
      if (change.target !== undefined) f.target = baseName(change.target);
      if (change.attacker !== undefined) f.attacker = change.attacker;
      if (change.danger !== undefined) f.danger = change.danger as Danger;
      if (change.status !== undefined) f.status = change.status as FindingStatus;
      if (change.reason !== undefined) f.reason = change.reason;
      if (change.nivel !== undefined && DO_CODIGO.includes(change.nivel) && DO_CODIGO.includes(nivelDe(f))) f.nivel = change.nivel;
      const texto = juntarTexto(f.texto, change.texto);
      if (texto) f.texto = texto;
      // Reaberto à mão (a branch do conserto foi descartada, por exemplo): a prova antiga deixa de valer.
      if (change.status === 'aberto') delete f.fix;
      if (f.status !== 'aceito') delete f.reason;
      f.history.push({ date: change.date ?? today(), status: f.status, note: change.note.trim() });
      checkedSave(findings, files.findings);
      return f;
    },
    { dir: files.locks, what: `mudar ${change.id}` },
  );
}

/**
 * O atacante genérico do que o código afirma e só o login prova ("uma conta sem a permissão devida"): a rodada
 * completa o troca pela conta do cenário que provou (ou que foi recusada).
 */
export const OUTRA_CONTA = 'outra-conta';

/** O resultado da rodada vale para o achado: o mesmo atacante, ou a conta do cenário no lugar da genérica. */
const mesmoAtacante = (achado: string, daRodada: string) => achado === daRodada || (achado === OUTRA_CONTA && daRodada !== 'sem-login');

/** O que uma rodada do `fechar` concluiu sobre um alvo, com um atacante, e com que evidências. */
export interface RoundOutcome {
  target: string;
  attacker: string;
  outcome: 'vazou' | 'recusado';
  evidence: string[];
}

/** Os `vazou` da rodada que não têm achado com o mesmo alvo e o MESMO atacante (o par que o reteste usa). */
export function leaksWithoutFinding(outcomes: readonly RoundOutcome[], findings: readonly FindingState[]): Array<{ target: string; attacker: string }> {
  const seen = new Set<string>();
  const missing: Array<{ target: string; attacker: string }> = [];
  for (const o of outcomes) {
    if (o.outcome !== 'vazou') continue;
    const target = baseName(o.target);
    const key = `${target}\u0000${o.attacker}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!findings.some((f) => f.target === target && mesmoAtacante(f.attacker, o.attacker))) missing.push({ target, attacker: o.attacker });
  }
  return missing;
}

/** Os achados ainda abertos (aberto ou corrigido) da área que não dizem o perigo: o `fechar` recusa. */
export function openWithoutDanger(area: string, findings: readonly FindingState[]): FindingState[] {
  return findings.filter((f) => f.area === area && (f.status === 'aberto' || f.status === 'corrigido') && !f.danger);
}

/**
 * O reteste, no `fechar`. Para cada achado, os resultados da rodada no mesmo alvo e com o MESMO atacante (se
 * algum vazou, conta vazou; senão, protegido conta como recusa): aberto ou corrigido e recusado FECHA;
 * fechado e vazou REABRE. Aceito não muda. O histórico guarda os ids das evidências.
 *
 * O corrigido cujo conserto ainda não entrou na base (`merged` diz false para o commit da prova) não fecha: o
 * banco local tem o conserto, mas o código que vai ao ar ainda não. Fica corrigido, em `waiting`.
 */
export function applyRoundRetest(
  findings: readonly FindingState[],
  outcomes: readonly RoundOutcome[],
  date: string,
  scope: string,
  merged?: (commit: string) => boolean,
  headInBase?: boolean,
): { findings: FindingState[]; closed: string[]; reopened: string[]; waiting: string[]; waitingOpen: string[] } {
  const closed: string[] = [];
  const reopened: string[] = [];
  const waiting: string[] = [];
  const waitingOpen: string[] = [];
  const day = date.slice(0, 10);
  const ids = (list: readonly RoundOutcome[]) => [...new Set(list.flatMap((o) => o.evidence))].join(', ');
  const next = findings.map((f) => {
    const mine = outcomes.filter((o) => baseName(o.target) === f.target && mesmoAtacante(f.attacker, o.attacker));
    if (!mine.length || f.status === 'aceito') return f;
    const leaked = mine.filter((o) => o.outcome === 'vazou');
    if (leaked.length) {
      // O que veio da leitura do código e a rodada completa provou: sobe de nível, com a conta que provou no lugar
      // da genérica.
      if (f.nivel && DO_CODIGO.includes(f.nivel) && f.status !== 'fechado') {
        const conta = f.attacker === OUTRA_CONTA ? leaked[0]!.attacker : f.attacker;
        return { ...f, attacker: conta, nivel: 'provado completo' as const, history: [...f.history, { date: day, status: f.status, note: `provado completo (${scope}; evidências ${ids(leaked)})` }] };
      }
      // O furo provado de fora que a rodada completa também provou sobe de nível.
      if (f.nivel === 'provado de fora' && f.status !== 'fechado') {
        return { ...f, nivel: 'provado completo' as const, history: [...f.history, { date: day, status: f.status, note: `provado completo (${scope}; evidências ${ids(leaked)})` }] };
      }
      if (f.status !== 'fechado') return f;
      reopened.push(f.id);
      return { ...f, status: 'aberto' as const, history: [...f.history, { date: day, status: 'aberto' as const, note: `voltou a vazar (${scope}; evidências ${ids(leaked)})` }] };
    }
    if (f.status === 'corrigido' && f.fix?.commit && merged && !merged(f.fix.commit)) {
      waiting.push(f.id);
      return f;
    }
    // O aberto consertado fora do roteiro (sem a prova do conserto): o reteste recusou no código que está na
    // máquina, mas esse código ainda não entrou na base. Fecha quando entrar.
    if (f.status === 'aberto' && headInBase === false) {
      waitingOpen.push(f.id);
      return f;
    }
    if (f.status === 'aberto' || f.status === 'corrigido') {
      closed.push(f.id);
      return { ...f, status: 'fechado' as const, history: [...f.history, { date: day, status: 'fechado' as const, note: `reteste recusou (${scope}; evidências ${ids(mine)})` }] };
    }
    return f;
  });
  return { findings: next, closed, reopened, waiting, waitingOpen };
}

/**
 * O reteste contra o ar, no `fechar --lab`. Para cada achado com resultado na rodada (o mesmo alvo e o MESMO
 * atacante): algum vazou, o achado está no ar; senão, o ar recusa. Grava em `live` e acrescenta a linha no
 * histórico; o estado do achado (o do código) não muda.
 */
export function applyLiveRetest(
  findings: readonly FindingState[],
  outcomes: readonly RoundOutcome[],
  date: string,
  scope: string,
  commit: string,
): { findings: FindingState[]; leaking: string[]; refused: string[] } {
  const leaking: string[] = [];
  const refused: string[] = [];
  const day = date.slice(0, 10);
  const next = findings.map((f) => {
    const mine = outcomes.filter((o) => baseName(o.target) === f.target && o.attacker === f.attacker);
    if (!mine.length) return f;
    const leaked = mine.filter((o) => o.outcome === 'vazou');
    const list = leaked.length ? leaked : mine;
    const evidence = [...new Set(list.flatMap((o) => o.evidence))];
    const live: LiveState = leaked.length
      ? { verdict: 'vazou', commit, since: f.live?.verdict === 'vazou' ? (f.live.since ?? f.live.commit) : commit, date: day, evidence }
      : { verdict: 'protegido', commit, date: day, evidence };
    (leaked.length ? leaking : refused).push(f.id);
    const note = `no ar (${commit}): ${leaked.length ? 'vazou' : 'recusado'} (${scope}; evidências do laboratório ${evidence.join(', ')})`;
    return { ...f, live, history: [...f.history, { date: day, status: f.status, note }] };
  });
  return { findings: next, leaking, refused };
}

export interface InspectionResult {
  target: string;
  class: string;
  kind?: string;
  attacker: string;
  verdict: string;
  proof?: string;
  control?: string;
  attack?: string;
  undo?: string;
  why?: string;
  /** A classe é do catálogo do projeto (sem isto, do Ronda ou fora do catálogo). */
  layer?: 'projeto';
}

export interface Inspection {
  /** Data e hora ISO de quando a rodada terminou. */
  date: string;
  area: string;
  scope: string;
  attackers: string[];
  who: string;
  /** O commit do projeto inspecionado, quando é um repositório git (na rodada do ar, o commit do laboratório). */
  commit?: string;
  /** A rodada foi contra o laboratório do ar (fechar --lab): as evidências estão na pasta do laboratório. */
  live?: boolean;
  /** A pista em que a rodada correu (src/pista.ts), quando não é a 1. */
  pista?: number;
  /** Na rodada do ar: os achados que vazaram no ar e os que o ar recusou. */
  liveLeaking?: string[];
  liveRefused?: string[];
  counts: Record<string, number>;
  leaked: string[];
  closed: string[];
  reopened: string[];
  report?: string;
  results?: InspectionResult[];
  /** O _rodada.json, relativo à pasta das evidências. */
  rodada?: string;
  coverage?: Array<{ class: string; status: string; why?: string }>;
  /** O que a rodada ensinou ao catálogo do projeto (as linhas de aprendizado do dia e da área). */
  learned?: Array<{ class: string; line: string }>;
}

/** Quem rodou: o nome do git no projeto, senão o usuário da máquina. */
export function whoIsRunning(repo?: string): string {
  try {
    const name = execFileSync('git', [...(repo ? ['-C', repo] : []), 'config', 'user.name'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (name) return name;
  } catch {
    // sem git: cai para o usuário da máquina
  }
  return userInfo().username;
}

/** O commit do projeto inspecionado (só lê). */
export function commitOf(repo: string | undefined): string | undefined {
  if (!repo) return undefined;
  try {
    return execFileSync('git', ['-C', repo, 'log', '-1', '--format=%h (%ad)', '--date=short'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || undefined;
  } catch {
    return undefined;
  }
}

/** Até o segundo: duas rodadas da mesma área podem fechar no mesmo minuto. */
export function inspectionFileName(i: Pick<Inspection, 'date' | 'area'>): string {
  return `${i.date.slice(0, 19).replace(/[:T]/g, '-')}-${i.area}.json`;
}

export function loadInspections(dir: string): Inspection[] {
  if (!existsSync(dir)) return [];
  const out: Inspection[] = [];
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    try {
      out.push(JSON.parse(readFileSync(join(dir, f), 'utf8')) as Inspection);
    } catch {
      // estragado: fica fora
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

export interface RecordInput {
  area: string;
  scope: string;
  attackers: string[];
  counts: Record<string, number>;
  roundOutcomes: readonly RoundOutcome[];
  results?: InspectionResult[];
  rodada?: string;
  coverage?: Inspection['coverage'];
  learned?: Inspection['learned'];
  repo?: string;
  report?: string;
  date?: Date;
  files: StateFiles;
  /** O commit do conserto já entrou na base? (o reteste só fecha o corrigido que entrou) */
  merged?: (commit: string) => boolean;
  /** A rodada foi contra o laboratório do ar, neste commit: o reteste vai para `live`, e o estado não muda. */
  live?: { commit: string };
  /** O código testado está na base? false: o aberto recusado espera (não fecha). */
  headInBase?: boolean;
  /** A pista em que a rodada correu, quando não é a 1. */
  pista?: number;
}

export interface RecordedInspection {
  inspection: Inspection;
  file: string;
  /** Os corrigidos que o reteste recusou de novo, mas cujo conserto ainda não entrou na base. */
  waiting?: string[];
  /** Os abertos que o reteste recusou, mas o código testado ainda não está na base. */
  waitingOpen?: string[];
  /** Os registros da mesma rodada que este substituiu (nome do arquivo). */
  replaced?: string[];
}

/** Fecha uma rodada: aplica o reteste, salva a situação dos achados e grava o registro da inspeção. */
export function recordInspection(input: RecordInput): RecordedInspection {
  const date = (input.date ?? new Date()).toISOString();
  const findings = loadFindingStates(input.files.findings);
  let retest: { closed: string[]; reopened: string[]; waiting: string[]; waitingOpen: string[] };
  let live: { leaking: string[]; refused: string[] } | undefined;
  if (input.live) {
    const r = applyLiveRetest(findings, input.roundOutcomes, date, input.scope, input.live.commit);
    if (r.leaking.length || r.refused.length) checkedSave(r.findings, input.files.findings);
    retest = { closed: [], reopened: [], waiting: [], waitingOpen: [] };
    live = r;
  } else {
    const r = applyRoundRetest(findings, input.roundOutcomes, date, input.scope, input.merged, input.headInBase);
    if (r.closed.length || r.reopened.length) checkedSave(r.findings, input.files.findings);
    retest = r;
  }
  const leaked = [...new Set(input.roundOutcomes.filter((o) => o.outcome === 'vazou').map((o) => baseName(o.target)))].sort();
  const commit = input.live ? input.live.commit : commitOf(input.repo);
  const inspection: Inspection = {
    date,
    area: input.area,
    scope: input.scope,
    attackers: input.attackers,
    who: whoIsRunning(input.repo),
    ...(commit ? { commit } : {}),
    ...(live ? { live: true, liveLeaking: live.leaking, liveRefused: live.refused } : {}),
    ...(input.pista && input.pista !== 1 ? { pista: input.pista } : {}),
    counts: input.counts,
    leaked,
    closed: retest.closed,
    reopened: retest.reopened,
    ...(input.report ? { report: input.report } : {}),
    ...(input.results ? { results: input.results } : {}),
    ...(input.rodada ? { rodada: input.rodada } : {}),
    ...(input.coverage ? { coverage: input.coverage } : {}),
    ...(input.learned?.length ? { learned: input.learned } : {}),
  };
  const dir = input.files.inspections;
  mkdirSync(dir, { recursive: true });
  const replaced = replaceSameRound(dir, inspection);
  const file = join(dir, inspectionFileName(inspection));
  writeFileSync(file, `${JSON.stringify(inspection, null, 2)}\n`, 'utf8');
  return { inspection, file, ...(replaced.length ? { replaced } : {}), ...(retest.waiting.length ? { waiting: retest.waiting } : {}), ...(retest.waitingOpen.length ? { waitingOpen: retest.waitingOpen } : {}) };
}

/** As evidências que os resultados citam (controle, ataque, desfazer). */
const evidenceIds = (results: readonly InspectionResult[] | undefined): Set<string> =>
  new Set((results ?? []).flatMap((r) => [r.control, r.attack, r.undo]).filter((x): x is string => Boolean(x)));

/**
 * Fechar de novo a MESMA rodada (o mesmo _rodada.json, depois de ajustar o relatório) substitui o registro
 * anterior em vez de somar outro. O que o anterior fechou ou reabriu passa para o novo, porque o reteste não
 * repete o que já mudou.
 *
 * O _rodada.json fica na pasta do dia da área, e a rodada automática pode olhar a mesma área duas vezes no mesmo
 * dia: a segunda grava o _rodada.json no mesmo lugar, mas com evidências novas. Só é a mesma rodada quando os
 * dois registros têm alguma evidência em comum; sem evidência em comum, é outra rodada, e as duas ficam.
 */
function replaceSameRound(dir: string, inspection: Inspection): string[] {
  if (!inspection.rodada) return [];
  const mine = evidenceIds(inspection.results);
  const replaced: string[] = [];
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    let old: Partial<Inspection>;
    try {
      old = JSON.parse(readFileSync(join(dir, f), 'utf8')) as Partial<Inspection>;
    } catch {
      continue;
    }
    if (old.area !== inspection.area || old.rodada !== inspection.rodada || Boolean(old.live) !== Boolean(inspection.live)) continue;
    const theirs = evidenceIds(old.results);
    if (mine.size && theirs.size && ![...mine].some((id) => theirs.has(id))) continue;
    const closed = new Set([...(old.closed ?? []), ...inspection.closed]);
    const reopened = new Set([...(old.reopened ?? []), ...inspection.reopened]);
    for (const id of inspection.closed) reopened.delete(id);
    for (const id of inspection.reopened) closed.delete(id);
    inspection.closed = [...closed].sort();
    inspection.reopened = [...reopened].sort();
    if (inspection.live) {
      inspection.liveLeaking = [...new Set([...(old.liveLeaking ?? []).filter((id) => !inspection.liveRefused?.includes(id)), ...(inspection.liveLeaking ?? [])])].sort();
      inspection.liveRefused = [...new Set([...(old.liveRefused ?? []).filter((id) => !inspection.liveLeaking?.includes(id)), ...(inspection.liveRefused ?? [])])].sort();
    }
    unlinkSync(join(dir, f));
    replaced.push(f);
  }
  return replaced;
}
