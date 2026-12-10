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
import { dirname, join } from 'node:path';
import { lerEvidencia, type Evidencia } from './evidencia.ts';
import { mascarar } from './guard.ts';
import { readFileSettled, withLock, writeFileAtomic } from './lock.ts';
import { hoje } from './projeto.ts';

export const FINDING_STATUSES = ['aberto', 'corrigido', 'fechado', 'aceito', 'descartado'] as const;
export type FindingStatus = (typeof FINDING_STATUSES)[number];

export const DANGERS = ['critico', 'alto', 'medio', 'baixo'] as const;
export type Danger = (typeof DANGERS)[number];
export const DANGER_LABELS: Record<Danger, string> = { critico: 'crítico', alto: 'alto', medio: 'médio', baixo: 'baixo' };
/**
 * O que define cada gravidade, em linguagem de negócio. É a fonte única: o balão do placar do painel mostra esta
 * frase, e a skill (skills/ronda/SKILL.md, "A gravidade") cita a mesma, palavra por palavra (um teste confere).
 */
export const O_QUE_DEFINE_A_GRAVIDADE: Record<Danger, string> = {
  critico: 'Qualquer pessoa, ou qualquer cliente do sistema, mexe em dinheiro ou vê dados pessoais de todos.',
  alto: 'Um usuário alcança dados ou dinheiro de outro usuário.',
  medio: 'O estrago é limitado ou depende de condições raras.',
  baixo: 'Sozinha, não causa estrago, mas ajuda outra vulnerabilidade.',
};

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
  /** A prova em uma frase, mascarada. Na confirmada pelo código, o trecho que prova sozinho. */
  prova?: string;
  /** As evidências gravadas (E-NNN) que comprovam: a comprovada sempre tem, com o veredito "vazou". */
  evidencias?: string[];
  /** A evidência (E-NNN) que fechou: a mesma tentativa recusada e o controle ainda conseguindo. */
  fechamento?: string;
  /** Suspeita forte: por que ainda não foi comprovada. Descartado e aceito: por quê. */
  motivo?: string;
  /** 0.x: o motivo do aceito. */
  reason?: string;
  texto?: TextoDoAchado;
  /** O commit do conserto no código: vale quando chegar ao que está no ar. */
  correcao?: { commit: string; date: string };
  /** O teste de regressão que o conserto deixou no projeto: o caminho dele (relativo à raiz) e quando foi anotado. */
  teste?: { caminho: string; em: string };
  /** O conserto ficou sem teste de regressão: por quê (o projeto não tem framework de teste, a pessoa não quis). */
  semTeste?: { motivo: string; em: string };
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

/**
 * O caminho do teste de regressão, relativo à raiz do projeto, com "/": nada de caminho absoluto, de ".." nem de
 * caractere de controle (o caminho vai para o painel e para o registro).
 */
export function caminhoDoTeste(caminho: string): string {
  const c = caminho.trim().replace(/\\/g, '/').replace(/^\.\//, '');
  if (!c || c.length > 300 || /[\0-\x1f]/.test(c)) throw new FindingError('o teste de regressão é o caminho do arquivo do teste, relativo à raiz do projeto (--teste test/pedidos.test.ts).');
  if (c.startsWith('/') || /^[A-Za-z]:/.test(c) || c.split('/').includes('..')) throw new FindingError(`o teste de regressão fica dentro do projeto: mande o caminho relativo à raiz, sem ".." (recebi "${c}").`);
  return c;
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
    if (f.evidencias !== undefined && !(Array.isArray(f.evidencias) && f.evidencias.every((x) => typeof x === 'string'))) throw new FindingError(`${where}: "evidencias" é uma lista de E-NNN.`);
    for (const c of ['regra', 'classe', 'prova', 'motivo', 'reason', 'fechamento'] as const) if (f[c] !== undefined && typeof f[c] !== 'string') throw new FindingError(`${where}: "${c}" é texto.`);
    if (f.correcao !== undefined) {
      const c = f.correcao as Partial<{ commit: string; date: string }>;
      if (!c || typeof c !== 'object' || typeof c.commit !== 'string' || !/^[0-9a-f]{7,64}$/.test(c.commit) || typeof c.date !== 'string' || !DATE.test(c.date)) {
        throw new FindingError(`${where}: "correcao" é { commit, date }.`);
      }
    }
    if (f.teste !== undefined) {
      const t = f.teste as Partial<{ caminho: string; em: string }>;
      if (!t || typeof t !== 'object' || typeof t.caminho !== 'string' || !t.caminho || typeof t.em !== 'string' || !DATE.test(t.em)) throw new FindingError(`${where}: "teste" é { caminho, em }.`);
      caminhoDoTeste(t.caminho);
    }
    if (f.semTeste !== undefined) {
      const t = f.semTeste as Partial<{ motivo: string; em: string }>;
      if (!t || typeof t !== 'object' || typeof t.motivo !== 'string' || !t.motivo.trim() || typeof t.em !== 'string' || !DATE.test(t.em)) throw new FindingError(`${where}: "semTeste" é { motivo, em }.`);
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
  /** Confirmada pelo código: o trecho que prova. Comprovada: um resumo (a prova está nas evidências). */
  prova?: string;
  /** Comprovada: as evidências gravadas (E-NNN), com pelo menos uma "vazou". */
  evidencias?: string[];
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

/** As evidências citadas existem; devolve-as. */
function evidenciasDe(ids: readonly string[], files: StateFiles): Evidencia[] {
  const dados = dirname(files.findings);
  return ids.map((id) => {
    const e = lerEvidencia(dados, id);
    if (!e) throw new FindingError(`a evidência ${id} não existe (grave antes com "evidencia grava").`);
    return e;
  });
}

/**
 * O juiz no código: "comprovada" só com evidência gravada que deu "vazou" (controle e tentativa, pelo formato de
 * src/evidencia.ts); "confirmada pelo código" com o trecho que prova sozinho; "suspeita forte" sempre com o motivo.
 */
function conferirProva(nivel: Nivel, prova: string | undefined, motivo: string | undefined, evidencias: readonly string[] | undefined, files: StateFiles): void {
  if (nivel === 'suspeita forte' && !motivo?.trim()) throw new FindingError('suspeita forte sempre com o motivo (--motivo): por que ainda não foi comprovada.');
  if (nivel === 'confirmada pelo código' && !prova?.trim()) throw new FindingError('"confirmada pelo código" só com o trecho que prova sozinho (--prova: o arquivo e o que ele diz). Sem isso, é suspeita forte.');
  if (nivel === 'comprovada') {
    if (!evidencias?.length) throw new FindingError('"comprovada" só com a evidência gravada (--evidencia E-NNN): o controle e a tentativa, gravados com "evidencia grava". Sem ela, é suspeita forte com o motivo.');
    if (!evidenciasDe(evidencias, files).some((e) => e.veredito === 'vazou')) throw new FindingError(`nenhuma das evidências (${evidencias.join(', ')}) deu "vazou": não comprova.`);
  }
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
  conferirProva(input.nivel, input.prova, input.motivo, input.evidencias, files);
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
        ...(input.evidencias?.length ? { evidencias: [...new Set(input.evidencias)] } : {}),
        texto: juntarTexto(undefined, input.texto)!,
        history: [{ date, status: 'aberto', note: input.nivel === 'suspeita forte' ? `Suspeita forte: ${mascarar(input.motivo!.trim())}` : input.nivel === 'comprovada' ? `Comprovada (${[...new Set(input.evidencias)].join(', ')}).` : 'Confirmada pelo código.' }],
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
  /** Subir a comprovada, ou fechar uma comprovada: as evidências (E-NNN). */
  evidencias?: string[];
  motivo?: string;
  danger?: string;
  target?: string;
  attacker?: string;
  area?: string;
  regra?: string;
  classe?: string;
  texto?: TextoDoAchado;
  /** O teste de regressão que o conserto deixou (o caminho, relativo à raiz do projeto). */
  teste?: string;
  /** O conserto ficou sem teste de regressão: o motivo. */
  semTeste?: string;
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
  if (change.teste !== undefined && change.semTeste !== undefined) throw new FindingError('ou o teste de regressão (--teste <caminho>) ou o motivo de não ter (--sem-teste "..."), não os dois.');
  if (change.semTeste !== undefined && !change.semTeste.trim()) throw new FindingError('--sem-teste precisa do motivo ("o projeto não tem framework de teste", "a pessoa não quis").');
  const teste = change.teste !== undefined ? caminhoDoTeste(change.teste) : undefined;
  const novas = change.evidencias?.length ? evidenciasDe(change.evidencias, files) : [];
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
        if (depois === 'comprovada' && antes !== 'comprovada') {
          if (!novas.some((e) => e.veredito === 'vazou')) throw new FindingError(`para subir ${f.id} a comprovada, mande a evidência gravada que deu "vazou" (--evidencia E-NNN).`);
          f.evidencias = [...new Set([...(f.evidencias ?? []), ...novas.filter((e) => e.veredito === 'vazou').map((e) => e.id)])];
        }
        if (depois === 'confirmada pelo código' && antes === 'suspeita forte' && !change.prova?.trim()) throw new FindingError(`para subir ${f.id} a confirmada pelo código, mande o trecho que prova (--prova).`);
        f.nivel = depois;
      }
      let fecho = '';
      if (change.status === 'fechado') {
        if (nivelDe(f) === 'comprovada') {
          // Fechado é a mesma comprovação refeita: a tentativa recusada e o controle ainda conseguindo (regra 1).
          const e = novas.find((x) => x.veredito === 'protegido' && x.controle);
          if (!e) throw new FindingError(`${f.id} é comprovada: "fechado" só com a evidência gravada da comprovação refeita, com o veredito "protegido" e o controle ainda conseguindo (--evidencia E-NNN).`);
          f.fechamento = e.id;
          fecho = ` Prova de que fechou: ${e.id} (${e.conclusao})`;
        } else {
          const e = novas.find((x) => x.veredito === 'protegido');
          if (!e && !change.prova?.trim()) throw new FindingError('"fechado" só com a prova de que fechou: a evidência (--evidencia) ou, no que o código sozinho provava, o trecho que mudou (--prova).');
          if (e) f.fechamento = e.id;
          fecho = ` Prova de que fechou: ${e ? `${e.id} (${e.conclusao})` : mascarar(change.prova!.trim())}`;
        }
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
      const data = change.date ?? hoje();
      let doTeste = '';
      if (teste !== undefined) {
        if (ehSuspeita(f)) throw new FindingError(`${f.id} é suspeita forte: o teste de regressão é do conserto de uma vulnerabilidade provada.`);
        f.teste = { caminho: mascarar(teste), em: data };
        delete f.semTeste;
        doTeste = ` Teste de regressão: ${f.teste.caminho}.`;
      } else if (change.semTeste !== undefined) {
        f.semTeste = { motivo: mascarar(change.semTeste.trim()), em: data };
        delete f.teste;
        doTeste = ` Sem teste de regressão: ${f.semTeste.motivo}`;
      }
      const porque = change.status === 'aceito' || change.status === 'descartado' ? ` Motivo: ${mascarar(change.motivo!.trim())}` : '';
      f.history.push({ date: data, status: f.status, note: `${mascarar(change.note.trim())}${fecho}${porque}${doTeste}` });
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

/**
 * A correção achada pela marca no commit (src/marca.ts): como o `registrarCorrecao`, mas só no achado aberto e sem
 * correção ligada, conferido dentro da trava (outra sessão pode ter mudado o achado). undefined quando não mexeu.
 */
export function ligarCorrecao(id: string, commit: string, files: StateFiles, data = hoje()): FindingState | undefined {
  if (!/^[0-9a-f]{7,64}$/.test(commit)) return undefined;
  return withLock(
    STATE_LOCK,
    () => {
      const findings = loadFindingStates(files.findings);
      const f = findings.find((x) => x.id === id);
      if (!f || f.status !== 'aberto' || f.correcao) return undefined;
      f.correcao = { commit, date: data };
      f.status = 'corrigido';
      f.history.push({ date: data, status: 'corrigido', note: `Conserto no código, no commit ${commit.slice(0, 7)}, achado pela marca "Ronda: ${id}" na mensagem: vale quando chegar ao que está no ar.` });
      checkedSave(findings, files.findings);
      return f;
    },
    { dir: files.locks, what: `ligar o conserto de ${id}` },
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
  /** Por que a rodada fechou sem comprovação ao vivo (a pessoa disse não, o sistema não estava no ar). */
  comprovacao?: string;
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
