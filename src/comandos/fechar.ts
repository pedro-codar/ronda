// `ronda fechar --area <área> [--dia AAAA-MM-DD]`: fecha a inspeção que o Claude fez.
//
// No fim da inspeção o Claude escreve o relatório (.ronda/dados/relatorios/) e o _rodada.json (na pasta das
// evidências do dia) e roda isto. O `fechar` NÃO julga: confere a forma (src/rodada.ts) e recusa dizendo tudo o
// que está errado, inclusive o vazou que não virou achado. Passou: faz o reteste dos achados (fecha o que agora
// é recusado, reabre o que voltou a vazar) e grava o registro em .ronda/dados/inspecoes/. Fechar de novo a
// mesma rodada substitui o registro anterior dela.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DANGERS,
  leaksWithoutFinding,
  loadFindingStates,
  openWithoutDanger,
  recordInspection,
  STATE_LOCK,
  type RecordedInspection,
  type RoundOutcome,
  type StateFiles,
} from '../achados.ts';
import { checkArea, localDate, readEvidence } from '../evidencia.ts';
import { withLock } from '../lock.ts';
import { checkRound, ROUND_FILE, VERDICTS, type Round, type RoundContext } from '../rodada.ts';
import { RETEST_FILE } from './reteste.ts';
import { UsageError } from './uso.ts';

export interface CloseInput {
  area: string;
  day: string;
  classIds: readonly string[];
  contas: readonly string[];
  vitima: string;
  evidenceRoot: string;
  reportsDir: string;
  files: StateFiles;
  repo?: string;
  date?: Date;
  /** O commit do conserto já entrou na base? Sem isto, o reteste fecha o corrigido como antes. */
  merged?: (commit: string) => boolean;
  /** A rodada foi contra o laboratório do ar, neste commit (fechar --lab): o reteste vai para o "no ar". */
  live?: { commit: string };
  /**
   * A cobertura por objeto (src/cobertura.ts): os objetos que a API alcança na área e os que alguma evidência
   * tocou. Só se pede quando a rodada já passou na forma, porque montar o mapa de um projeto grande demora.
   */
  objetos?: () => { exigidos: readonly string[]; tocados: ReadonlySet<string> } | undefined;
  /** O rascunho do `reteste` (_reteste.json) em vez do _rodada.json da inspeção. */
  retest?: boolean;
  /**
   * O código testado está na base do conserto (o HEAD entrou nela e nada do supabase/ ficou sem commit)? false: o
   * achado aberto que o reteste recusa não fecha (o conserto ainda não entrou). undefined: não dá para saber.
   */
  headInBase?: boolean;
  /** A pista em que a rodada correu (vai para o registro). */
  pista?: number;
  /** O catálogo do projeto: as classes (com quando foram aprovadas) e o que cada rodada (dia e área) ensinou. */
  projectCatalog?: {
    classes: ReadonlyArray<{ id: string; approved?: string }>;
    learned: (day: string, area: string) => Array<{ classe: string; texto: string }>;
  };
}

export type CloseResult = { ok: false; problems: string[] } | { ok: true; round: Round; record: RecordedInspection };

/** O que o reteste leva de cada resultado: vazou é vazou; protegido é recusa; o resto não conclui nada. */
export function roundOutcomes(round: Round): RoundOutcome[] {
  return round.results
    .filter((r) => r.verdict === 'vazou' || r.verdict === 'protegido')
    .map((r) => ({
      target: r.target,
      attacker: r.attacker,
      outcome: r.verdict === 'vazou' ? ('vazou' as const) : ('recusado' as const),
      evidence: [r.control, r.attack, r.undo].filter((x): x is string => typeof x === 'string'),
    }));
}

/** Confere a rodada e, se passar, grava o registro e faz o reteste. Quem chama segura a trava do estado. */
export function closeRound(input: CloseInput): CloseResult {
  try {
    checkArea(input.area);
  } catch (err) {
    throw new UsageError((err as Error).message);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.day)) throw new UsageError(`--dia "${input.day}": use AAAA-MM-DD.`);
  const nome = input.retest ? RETEST_FILE : ROUND_FILE;
  const rodada = `${input.live ? 'laboratorio/' : ''}${input.area}/${input.day}/${nome}`;
  const file = join(input.evidenceRoot, input.area, input.day, nome);
  if (!existsSync(file)) {
    const onde = file.replace(/\\/g, '/');
    return {
      ok: false,
      problems: [
        input.retest
          ? `não achei o rascunho do reteste: ${onde}. Rode antes "reteste [F-NNN ...]" (ou passe --dia).`
          : `não achei a rodada: ${onde}. Escreva o ${ROUND_FILE} na pasta das evidências do dia (ou passe --dia).`,
      ],
    };
  }
  // O que a inspeção do dia ensinou ao catálogo é cobrado no relatório da inspeção, não no do reteste.
  const learned = input.retest ? [] : (input.projectCatalog?.learned(input.day, input.area) ?? []);
  const source = readFileSync(file, 'utf8');
  const ctx: RoundContext = {
    classIds: input.classIds,
    ...(input.projectCatalog ? { projectClasses: input.projectCatalog.classes, learned } : {}),
    contas: input.contas,
    vitima: input.vitima,
    evidence: (id) => readEvidence(input.area, id, input.evidenceRoot),
    report: (name) => {
      // Só o nome do arquivo, dentro de .ronda/dados/relatorios/.
      if (!/^[^/\\]+\.md$/.test(name) || name.includes('..')) return undefined;
      const path = join(input.reportsDir, name);
      return existsSync(path) ? readFileSync(path, 'utf8') : undefined;
    },
  };
  let checked = checkRound(source, ctx);
  // A forma passou: agora a cobertura por objeto (só na inspeção: o reteste, aqui ou contra o ar, só refaz os achados).
  const objetos = checked.round && !input.live && !input.retest ? input.objetos?.() : undefined;
  if (objetos) checked = checkRound(source, { ...ctx, objetos });
  if (!checked.round) return { ok: false, problems: checked.problems };
  const round = checked.round;
  const findings = loadFindingStates(input.files.findings);
  const orphans = leaksWithoutFinding(roundOutcomes(round), findings);
  if (orphans.length) {
    return {
      ok: false,
      problems: orphans.map(
        (o) =>
          `o vazou em ${o.target} (quem explora: ${o.attacker}) não tem achado. Todo vazou vira achado na própria inspeção: ` +
          `achado novo --area ${input.area} --alvo "${o.target}" --atacante ${o.attacker} --perigo <${DANGERS.join('|')}> --nota "...". Um achado por alvo e atacante.`,
      ),
    };
  }
  const noDanger = openWithoutDanger(input.area, findings);
  if (noDanger.length) {
    return { ok: false, problems: noDanger.map((f) => `${f.id} (${f.target}) não diz o perigo: achado muda ${f.id} --perigo <${DANGERS.join('|')}> --nota "...".`) };
  }
  const counts: Record<string, number> = Object.fromEntries(VERDICTS.map((v) => [v, round.results.filter((r) => r.verdict === v).length]));
  const record = recordInspection({
    area: input.area,
    scope: round.scope,
    attackers: [...new Set(round.results.map((r) => r.attacker))].sort(),
    counts,
    roundOutcomes: roundOutcomes(round),
    results: round.results.map((r) => ({ ...r, ...(input.projectCatalog?.classes.some((c) => c.id === r.class) ? { layer: 'projeto' as const } : {}) })),
    learned: learned.map((l) => ({ class: l.classe, line: l.texto })),
    rodada,
    coverage: round.coverage.map((c) => ({ class: c.class, status: c.status, ...(c.why ? { why: c.why } : {}) })),
    report: round.report,
    files: input.files,
    ...(input.repo ? { repo: input.repo } : {}),
    ...(input.date ? { date: input.date } : {}),
    ...(input.merged ? { merged: input.merged } : {}),
    ...(input.live ? { live: input.live } : {}),
    ...(input.headInBase !== undefined ? { headInBase: input.headInBase } : {}),
    ...(input.pista ? { pista: input.pista } : {}),
  });
  return { ok: true, round, record };
}

/** Saída quando a rodada está fora da forma. */
export const EXIT_ROUND_REFUSED = 6;

export function recordLines(r: RecordedInspection): string[] {
  const lines = [`Registro da inspeção${r.inspection.live ? ` do ar (laboratório no commit ${r.inspection.commit})` : ''}: ${r.file}`];
  if (r.replaced?.length) lines.push(`  Mesma rodada fechada de novo: substituiu ${r.replaced.join(', ')}.`);
  if (r.inspection.closed.length) lines.push(`  Reteste FECHOU: ${r.inspection.closed.join(', ')} (a requisição agora é recusada).`);
  if (r.inspection.reopened.length) lines.push(`  ATENÇÃO, REABRIU: ${r.inspection.reopened.join(', ')} (voltou a vazar).`);
  if (r.inspection.liveLeaking?.length) lines.push(`  NO AR: ${r.inspection.liveLeaking.join(', ')} vazou no commit que está no ar.`);
  if (r.inspection.liveRefused?.length) lines.push(`  Fora do ar: ${r.inspection.liveRefused.join(', ')} (o commit que está no ar recusa).`);
  if (r.waitingOpen?.length) lines.push(`  Recusado agora, mas o código testado ainda não está na base (o HEAD fora dela, ou o conserto sem commit em supabase/): ${r.waitingOpen.join(', ')} seguem abertos; fecham no reteste depois que o conserto entrar na base.`);
  if (r.waiting?.length) lines.push(`  Recusado de novo, mas o conserto ainda não entrou na base: ${r.waiting.join(', ')} seguem corrigidos até a branch ser mesclada.`);
  const doProjeto = (r.inspection.results ?? []).filter((x) => x.layer === 'projeto');
  if (doProjeto.length) lines.push(`  Classes do catálogo do projeto nesta rodada: ${[...new Set(doProjeto.map((x) => x.class))].join(', ')}.`);
  for (const l of r.inspection.learned ?? []) lines.push(`  O catálogo do projeto aprendeu (${l.class}): ${l.line}`);
  return lines;
}

export function runFechar(input: Omit<CloseInput, 'day'> & { day?: string }, out: (t: string) => void = console.log, err: (t: string) => void = console.error): number {
  const result = withLock(STATE_LOCK, () => closeRound({ ...input, day: input.day ?? localDate() }), {
    dir: input.files.locks,
    what: `fechar a área ${input.area}`,
  });
  if (!result.ok) {
    err(`Rodada recusada (${result.problems.length} problema(s)); nada foi gravado:`);
    for (const p of result.problems) err(`  - ${p}`);
    return EXIT_ROUND_REFUSED;
  }
  const c = result.record.inspection.counts;
  out(`Rodada ${input.live ? 'do ar ' : ''}da área ${input.area} fechada: ${c.vazou} vazou, ${c.protegido} protegido, ${c.inconclusivo} inconclusivo, ${c['nao-testado']} não testado.`);
  for (const line of recordLines(result.record)) out(line);
  return 0;
}
