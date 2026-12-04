// `ronda achado novo|muda|ver`: o registro dos achados (F-NNN) com a trava do estado. O Claude não edita o
// achados.json à mão: duas sessões ao mesmo tempo escolheriam o mesmo número ou uma apagaria a entrada da outra.
import { addFinding, changeFinding, DANGER_LABELS, loadFindingStates, MOTIVO_DO_BLOQUEIO, type FindingState, type StateFiles, type TextoDoAchado } from '../achados.ts';

export interface NewFindingArgs {
  area: string;
  target: string;
  attacker: string;
  danger: string;
  note: string;
  /** O texto do painel (--titulo, --descricao, --risco, --corrigir, --causa, --objeto). */
  texto?: TextoDoAchado;
}

export function describeFinding(f: FindingState): string {
  const noAr = f.live ? `, no ar: ${f.live.verdict === 'vazou' ? `vaza (commit ${f.live.commit}, desde ${f.live.since ?? f.live.commit})` : `recusado (commit ${f.live.commit})`}` : '';
  return `${f.id} (${f.area}, ${f.target}, quem explora: ${f.attacker}, ${f.status}${f.nivel ? `, ${f.nivel}` : ''}${f.danger ? `, perigo ${DANGER_LABELS[f.danger]}` : ''}${noAr})`;
}

export function runAchadoNovo(args: NewFindingArgs, files: StateFiles, contas: readonly string[], out: (t: string) => void = console.log): number {
  const f = addFinding({ area: args.area, target: args.target, attacker: args.attacker, danger: args.danger, note: args.note, ...(args.texto ? { texto: args.texto } : {}) }, files, contas);
  if (!f.texto?.titulo) out('Sem --titulo: o painel mostra a nota como título. Para o painel ficar claro a quem não é técnico, complete com achado muda ' + f.id + ' --nota "texto do painel" --titulo ... --descricao ... --risco ... --corrigir ...');
  out(`Registrado: ${describeFinding(f)}.`);
  return 0;
}

export interface SuspeitaArgs extends NewFindingArgs {
  /** Por que a comprovação não foi feita (sem ele: o Claude bloqueou a comprovação). */
  motivo?: string;
}

/**
 * A suspeita forte: o código mostra a vulnerabilidade, e a comprovação não pôde ser feita (o Claude a bloqueou, o
 * modelo trocou). Vira achado com o motivo, para não sumir do painel nem do brief; uma comprovação depois (a leitura
 * de fora ou a rodada completa) a sobe de nível. Funciona sem o perfil e sem o Supabase local.
 */
export function runAchadoSuspeita(args: SuspeitaArgs, files: StateFiles, contas: readonly string[] | undefined, out: (t: string) => void = console.log): number {
  const f = addFinding(
    { area: args.area, target: args.target, attacker: args.attacker, danger: args.danger, note: args.note, nivel: 'suspeita forte', motivo: args.motivo ?? MOTIVO_DO_BLOQUEIO, ...(args.texto ? { texto: args.texto } : {}) },
    files,
    contas,
  );
  out(`Registrado: ${describeFinding(f)}. Fica como suspeita forte, com o motivo: "${f.history[0]!.note}".`);
  out('Siga o resto do trabalho. Não tente comprovar de outro jeito; diga à pessoa as saídas (o nível Defesa do Cyber Verification Program, ou o laboratório local, se ela tiver Docker).');
  return 0;
}

export interface ChangeArgs {
  id: string;
  note: string;
  status?: string;
  reason?: string;
  danger?: string;
  target?: string;
  attacker?: string;
  texto?: TextoDoAchado;
}

export function runAchadoMuda(args: ChangeArgs, files: StateFiles, contas: readonly string[] | undefined, out: (t: string) => void = console.log): number {
  const f = changeFinding(args, files, contas);
  out(`Mudado: ${describeFinding(f)}. Histórico: "${f.history.at(-1)!.note}".`);
  if (args.target !== undefined || args.attacker !== undefined) out('O alvo ou o atacante mudou: rode o fechar da rodada de novo, para o reteste casar o par novo.');
  return 0;
}

export function runAchadoVer(id: string | undefined, files: StateFiles, out: (t: string) => void = console.log): number {
  const findings = loadFindingStates(files.findings);
  if (id) {
    const f = findings.find((x) => x.id === id);
    if (!f) {
      out(`${id} não está no achados.json.`);
      return 1;
    }
    out(describeFinding(f));
    for (const e of f.history) out(`  ${e.date} ${e.status}: ${e.note}`);
    return 0;
  }
  if (!findings.length) {
    out('Nenhum achado registrado neste projeto.');
    return 0;
  }
  for (const f of findings) out(describeFinding(f));
  return 0;
}
