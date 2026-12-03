// A prova do conserto: o achado só vira "corrigido" quando, depois do conserto aplicado no Supabase local,
//   - o MESMO ataque (o mesmo atacante, a mesma requisição) é recusado,
//   - o MESMO controle (quem tem direito) continua conseguindo, e cada caminho legítimo que o conserto tocou
//     também,
//   - e toda prova `protegido` que já existia continua protegida, com o controle dela passando (sem regressão).
// Ataque fechado com o controle quebrado é conserto ruim ("quebrou"), não fechado.
//
// Quem julga é o Claude, pelo juiz da skill. O código: refaz as requisições (comandos/conserto.ts), escreve o
// rascunho com as evidências de antes e de depois lado a lado, e aqui CONFERE a forma, a mesma requisição, a
// ordem no tempo e as contradições que se veem sem julgar (o canário que ainda volta para o atacante, o controle
// que passou a ser recusado). Também confere o código do conserto no git: migration nova (nunca a que já existia
// mudada), commitada, aplicada no banco local, numa branch que não é a base, e sem apagar tabela nem abrir tudo.
//
// O arquivo da prova, em <projeto>/.ronda/dados/consertos/<AAAA-MM-DD>/_conserto.json:
//   {
//     "scope": "conserto de F-001 e F-002",
//     "fixes": [
//       { "finding": "F-001", "area": "<área>", "target": "<alvo>", "attacker": "<conta>", "proof": "leitura",
//         "before": { "control": "2026-12-02/003", "attack": "2026-12-02/004" },
//         "after":  { "control": "2026-12-03/010", "attack": "2026-12-03/011" },
//         "paths": [ { "what": "a tela da área lista o que é da empresa", "evidence": "2026-12-03/014" } ],
//         "signals": ["ataque: HTTP 200 → 200; canário ... → nenhum"],
//         "verdict": "fechou", "why": "o ataque voltou [] e a dona ainda lê o canário (regras 1 e 4)" }
//     ],
//     "regression": [
//       { "area": "<área>", "target": "<alvo>", "attacker": "<conta>", "proof": "leitura",
//         "before": { "control": "...", "attack": "..." }, "after": { "control": "...", "attack": "..." },
//         "verdict": "protegido" }
//     ]
//   }
import { baseName, isAttacker, type FindingState, type Inspection, type InspectionResult } from './achados.ts';
import type { Evidence } from './evidencia.ts';

export const FIX_FILE = '_conserto.json';
/** fechou: ataque recusado e quem tem direito continua conseguindo. nao-fechou: o ataque ainda passa. quebrou: o ataque fechou e o controle (ou um caminho legítimo) quebrou. */
export const FIX_VERDICTS = ['fechou', 'nao-fechou', 'quebrou'] as const;
export type FixVerdict = (typeof FIX_VERDICTS)[number];
export const REGRESSION_VERDICTS = ['protegido', 'regrediu', 'inconclusivo'] as const;

/** Código de saída quando a prova foi gravada mas nem todo conserto fechou (ou houve regressão). */
export const EXIT_FIX_INCOMPLETE = 8;

export interface ProofRefs {
  control?: string;
  attack: string;
  undo?: string;
}

export interface FixPath {
  /** O caminho legítimo, em palavras (a tela, a Edge, a função que chama). */
  what: string;
  evidence: string;
  /** A área da evidência, quando não é a do achado. */
  area?: string;
}

export interface FixEntry {
  finding: string;
  area: string;
  target?: string;
  attacker?: string;
  proof?: string;
  before: ProofRefs;
  after: { control?: string; attack?: string; undo?: string };
  paths: FixPath[];
  signals?: string[];
  verdict: string;
  why: string;
}

export interface RegressionEntry {
  area: string;
  target: string;
  attacker: string;
  class?: string;
  proof?: string;
  before: { control?: string; attack: string };
  after: { control?: string; attack?: string };
  signals?: string[];
  verdict: string;
  why?: string;
}

export interface FixRound {
  scope: string;
  /** Quando o `conserto refazer` escreveu o rascunho. */
  created?: string;
  fixes: FixEntry[];
  regression: RegressionEntry[];
  /** O que o motor não refez sozinho: o Claude refaz pelo req e põe o id no lugar. */
  manual?: string[];
}

/** O que fica no achado quando a prova passa: as evidências de antes e de depois, ligadas, e onde está o conserto. */
export interface FixProof {
  /** Data e hora ISO da prova. */
  date: string;
  branch?: string;
  commit?: string;
  base?: string;
  migrations?: string[];
  before: ProofRefs;
  after: { control?: string; attack: string; undo?: string };
  paths: FixPath[];
  /** Quantas provas `protegido` foram refeitas sem regressão. */
  regression: number;
  /** O registro da prova, relativo a .ronda/dados/ (com /). */
  record?: string;
}

const text = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const ok2xx = (s: number) => s >= 200 && s < 300;

/** A prova original do achado: o vazou mais novo com o mesmo alvo e o mesmo atacante, na área do achado. */
export function originalProof(f: Pick<FindingState, 'area' | 'target' | 'attacker'>, inspections: readonly Inspection[]): InspectionResult | undefined {
  for (const i of [...inspections].sort((a, b) => b.date.localeCompare(a.date))) {
    // A rodada do ar tem as evidências na pasta do laboratório: o conserto se prova no desenvolvimento.
    if (i.area !== f.area || i.live) continue;
    const found = [...(i.results ?? [])].reverse().find((r) => r.verdict === 'vazou' && baseName(r.target) === f.target && r.attacker === f.attacker && r.attack);
    if (found) return found;
  }
  return undefined;
}

const pairKey = (area: string, target: string, attacker: string) => `${area}\u0000${baseName(target)}\u0000${attacker}`;

/**
 * As provas `protegido` que existem hoje, em todas as áreas: para cada alvo e atacante, o resultado mais novo; se
 * ele é protegido (com ataque), entra. Ficam de fora os pares dos achados que estão sendo consertados.
 */
export function regressionCandidates(inspections: readonly Inspection[], exclude: ReadonlyArray<Pick<FindingState, 'area' | 'target' | 'attacker'>> = []): Array<RegressionEntry & { before: { control?: string; attack: string } }> {
  const latest = new Map<string, { r: InspectionResult; area: string }>();
  for (const i of [...inspections].sort((a, b) => a.date.localeCompare(b.date))) {
    if (i.live) continue;
    for (const r of i.results ?? []) latest.set(pairKey(i.area, r.target, r.attacker), { r, area: i.area });
  }
  const skip = new Set(exclude.map((f) => pairKey(f.area, f.target, f.attacker)));
  const out: Array<RegressionEntry & { before: { control?: string; attack: string } }> = [];
  for (const [key, { r, area }] of latest) {
    if (skip.has(key) || r.verdict !== 'protegido' || !r.attack) continue;
    out.push({
      area,
      target: r.target,
      attacker: r.attacker,
      ...(r.class ? { class: r.class } : {}),
      ...(r.proof ? { proof: r.proof } : {}),
      before: { ...(r.control ? { control: r.control } : {}), attack: r.attack },
      after: {},
      verdict: '',
    });
  }
  return out.sort((a, b) => a.area.localeCompare(b.area) || a.target.localeCompare(b.target) || a.attacker.localeCompare(b.attacker));
}

/** Os campos do pedido que o motor sabe refazer. Outro campo (um arquivo subido, por exemplo): refaz à mão. */
const REPLAYABLE_REQUEST = new Set(['method', 'path', 'body', 'pathSent', 'bodySent', 'headers']);

/** Dá para o motor refazer esta evidência sozinho? Devolve o motivo quando não dá. */
export function notReplayable(ev: Evidence): string | undefined {
  const extra = Object.keys(ev.request).filter((k) => !REPLAYABLE_REQUEST.has(k));
  if (extra.length) return `o pedido tem ${extra.join(', ')}, que o motor não refaz sozinho`;
  if (ev.repeat && /^\/functions\/v1\//.test(ev.request.pathSent)) return 'é um lote numa Edge Function, que pode sair da máquina: refaça só com a aprovação da pessoa';
  return undefined;
}

/** O mesmo pedido: a mesma conta, o mesmo método, o mesmo caminho e corpo (com as marcas, ou já preenchidos), os mesmos cabeçalhos e a mesma repetição. */
export function sameRequest(a: Evidence, b: Evidence): boolean {
  const j = (v: unknown) => JSON.stringify(v ?? null);
  return (
    a.como === b.como &&
    a.request.method === b.request.method &&
    (a.request.path === b.request.path || a.request.pathSent === b.request.pathSent) &&
    (j(a.request.body) === j(b.request.body) || j(a.request.bodySent) === j(b.request.bodySent)) &&
    j(a.request.headers ?? {}) === j(b.request.headers ?? {}) &&
    (a.repeat?.times ?? 1) === (b.repeat?.times ?? 1) &&
    Boolean(a.repeat?.parallel) === Boolean(b.repeat?.parallel)
  );
}

/** A mesma resposta: o mesmo status, o mesmo corpo e, no lote, a mesma contagem de status. */
export function sameResponse(a: Evidence, b: Evidence): boolean {
  return a.response.status === b.response.status && a.response.body === b.response.body && JSON.stringify(a.repeat?.counts ?? null) === JSON.stringify(b.repeat?.counts ?? null);
}

/** No canal (o Realtime): a conta entrou e recebeu alguma coisa na janela. */
export const recebeuNoCanal = (e: Evidence): boolean => Boolean(e.realtime && e.realtime.entrou === 'ok' && e.realtime.entregas > 0);

/** O que muda entre a evidência de antes e a de depois, em uma linha (ajuda a ler; não é veredito). */
export function signal(papel: string, before: Evidence | undefined, after: Evidence | undefined): string {
  if (!before || !after) return `${papel}: falta ${!before ? 'a de antes' : 'a de depois'}`;
  const parts = [
    before.realtime || after.realtime
      ? `canal: entrada ${before.realtime?.entrou ?? '-'} → ${after.realtime?.entrou ?? '-'}, ${before.realtime?.entregas ?? 0} → ${after.realtime?.entregas ?? 0} entrega(s)`
      : `HTTP ${before.response.status} → ${after.response.status}`,
  ];
  if (before.repeat || after.repeat) {
    const c = (e: Evidence) => Object.entries(e.repeat?.counts ?? {}).map(([s, n]) => `${n}×${s}`).join(' ') || '-';
    parts.push(`lote ${c(before)} → ${c(after)}`);
  }
  const cb = before.canarios ?? [];
  const ca = after.canarios ?? [];
  if (cb.length || ca.length) {
    const lost = cb.filter((x) => !ca.includes(x));
    const kept = cb.filter((x) => ca.includes(x));
    const gained = ca.filter((x) => !cb.includes(x));
    if (kept.length) parts.push(`canário mantido (${kept.join(', ')})`);
    if (lost.length) parts.push(`canário sumiu (${lost.join(', ')})`);
    if (gained.length) parts.push(`canário NOVO (${gained.join(', ')})`);
  }
  if (sameResponse(before, after)) parts.push('resposta igual à de antes');
  return `${papel} ${before.id} → ${after.id}: ${parts.join('; ')}`;
}

export interface FixCheckContext {
  findings: readonly FindingState[];
  inspections: readonly Inspection[];
  contas: readonly string[];
  /** A evidência pela área e pelo id. */
  evidence: (area: string, id: string) => Evidence | undefined;
  /** Data ISO antes da qual nenhuma evidência "de depois" vale (o commit do conserto). */
  notBefore?: string;
}

export interface FixCheck {
  problems: string[];
  /** Os achados que fecharam (só quando não houve regressão). */
  fixed: FixEntry[];
  /** Os que não fecharam ou quebraram. */
  failed: FixEntry[];
  /** As regressões (tudo o que não voltou protegido). */
  regressed: RegressionEntry[];
  regressionCount: number;
}

/** Confere a prova do conserto. Não julga: recusa a forma errada e as contradições que se veem sem julgar. */
export function checkFixRound(source: string, ctx: FixCheckContext): FixCheck & { round?: FixRound } {
  const empty: FixCheck = { problems: [], fixed: [], failed: [], regressed: [], regressionCount: 0 };
  let raw: Partial<FixRound>;
  try {
    raw = JSON.parse(source) as Partial<FixRound>;
  } catch (err) {
    return { ...empty, problems: [`${FIX_FILE} não é JSON válido: ${(err as Error).message}`] };
  }
  const problems: string[] = [];
  const p = (m: string) => problems.push(m);
  if (!text(raw.scope)) p('falta "scope": o que foi consertado, numa frase.');
  if (!Array.isArray(raw.fixes) || raw.fixes.length === 0) p('falta a lista "fixes" (um item por achado consertado).');
  if (!Array.isArray(raw.regression)) p('falta a lista "regression" (as provas protegido refeitas; o conserto refazer a monta).');
  if (problems.length) return { ...empty, problems };
  const fixes = raw.fixes as FixEntry[];
  const regression = raw.regression as RegressionEntry[];

  // Toda evidência "de depois" é nova: depois da de antes e depois do commit do conserto.
  const fresh = (where: string, papel: string, before: Evidence | undefined, after: Evidence) => {
    if (before && after.date <= before.date) p(`${where}: ${papel} ${after.id} não é posterior à de antes (${before.id}); refaça depois do conserto.`);
    if (ctx.notBefore && after.date < ctx.notBefore) p(`${where}: ${papel} ${after.id} é de antes do commit do conserto (${ctx.notBefore}): o que se prova é o código de agora. Rode o conserto refazer de novo.`);
  };
  const get = (where: string, area: string, id: unknown, papel: string): Evidence | undefined => {
    if (!text(id)) return undefined;
    const ev = ctx.evidence(area, id);
    if (!ev) p(`${where}: a evidência ${id} (${papel}) não existe na área ${area}.`);
    return ev;
  };
  const replayOf = (where: string, area: string, papel: string, beforeId: string | undefined, afterId: string | undefined, required: boolean) => {
    const before = beforeId ? get(where, area, beforeId, `${papel} de antes`) : undefined;
    if (!text(afterId)) {
      if (required) p(`${where}: falta "after.${papel === 'ataque' ? 'attack' : papel === 'controle' ? 'control' : 'undo'}", a mesma requisição de ${beforeId} refeita depois do conserto.`);
      return { before, after: undefined };
    }
    const after = get(where, area, afterId, `${papel} de depois`);
    if (before && after) {
      if (!sameRequest(before, after)) p(`${where}: ${papel} ${after.id} não é a mesma requisição de ${before.id} (a mesma conta, método, caminho, corpo, cabeçalhos e repetição).`);
      fresh(where, papel, before, after);
    }
    return { before, after };
  };

  const fixed: FixEntry[] = [];
  const failed: FixEntry[] = [];
  const seenFindings = new Set<string>();
  fixes.forEach((fx, n) => {
    const where = `fixes[${n}]${text(fx?.finding) ? ` (${fx.finding})` : ''}`;
    if (!fx || typeof fx !== 'object') return p(`${where}: não é um objeto.`);
    const f = ctx.findings.find((x) => x.id === fx.finding);
    if (!f) return p(`${where}: o achado "${String(fx.finding)}" não está no achados.json.`);
    if (seenFindings.has(f.id)) return p(`${where}: ${f.id} aparece duas vezes.`);
    seenFindings.add(f.id);
    if (f.status !== 'aberto' && f.status !== 'corrigido') return p(`${where}: ${f.id} está ${f.status}; só se prova o conserto de achado aberto (ou corrigido, para provar de novo).`);
    if (fx.area !== f.area) p(`${where}: "area" é a do achado (${f.area}).`);
    const orig = originalProof(f, ctx.inspections);
    if (!orig) return p(`${where}: ${f.id} não tem a prova original (um vazou numa rodada fechada da área ${f.area}); sem o antes não há depois.`);
    const b = fx.before ?? ({} as ProofRefs);
    if (b.attack !== orig.attack || b.control !== orig.control || b.undo !== orig.undo) {
      p(`${where}: "before" tem de ser a prova original do achado (controle ${orig.control ?? '-'}, ataque ${orig.attack}, desfazer ${orig.undo ?? '-'}).`);
    }
    if (!(FIX_VERDICTS as readonly string[]).includes(fx.verdict)) p(`${where}: "verdict" precisa ser ${FIX_VERDICTS.join(', ')} (o seu julgamento, pelo juiz).`);
    if (!text(fx.why)) p(`${where}: falta "why": por que, com as evidências e a regra do juiz.`);

    const after = fx.after ?? {};
    const atk = replayOf(where, f.area, 'ataque', orig.attack, after.attack, true);
    const ctl = replayOf(where, f.area, 'controle', orig.control, after.control, Boolean(orig.control));
    const und = after.undo ? replayOf(where, f.area, 'desfazer', orig.undo, after.undo, false) : { before: undefined, after: undefined };
    if (atk.after && atk.after.como !== f.attacker) p(`${where}: o ataque refeito foi mandado como ${atk.after.como}; o atacante do achado é ${f.attacker}.`);

    // Quem tem direito continua conseguindo: o controle (quando não é do atacante), o desfazer de quem tem direito
    // e os caminhos legítimos que o conserto tocou.
    const paths = Array.isArray(fx.paths) ? fx.paths : [];
    if (fx.paths !== undefined && !Array.isArray(fx.paths)) p(`${where}: "paths" precisa ser uma lista.`);
    const pathEvs: Evidence[] = [];
    paths.forEach((pt, k) => {
      const w = `${where}, paths[${k}]`;
      if (!pt || !text(pt.what) || !text(pt.evidence)) return p(`${w}: precisa de "what" (o caminho legítimo, em palavras) e "evidence".`);
      const ev = get(w, pt.area ?? f.area, pt.evidence, 'caminho legítimo');
      if (!ev) return;
      fresh(w, 'o caminho', atk.before, ev);
      if (!isAttacker(ev.como, ctx.contas)) p(`${w}: a evidência foi mandada como ${ev.como}, que não é conta do cenário.`);
      pathEvs.push(ev);
    });
    const rightful = [
      ...(ctl.after && ctl.after.como !== f.attacker ? [ctl.after] : []),
      ...(und.after && und.after.como !== f.attacker ? [und.after] : []),
      ...pathEvs,
    ];
    if (!rightful.length) {
      p(`${where}: falta provar que quem tem direito continua conseguindo: o controle refeito é do próprio atacante (ou não há), então prove pelo req o caminho legítimo (a dona do dado fazendo o mesmo) e ponha em "paths".`);
    } else if (atk.before?.writes && !rightful.some((e) => e.writes)) {
      p(`${where}: o furo era uma escrita; prove que quem tem direito ainda escreve (o desfazer refeito, ou um caminho legítimo que escreve, em "paths"). Um conserto que fecha a escrita para todos não é conserto.`);
    }

    // As contradições que se veem sem julgar: "fechou" com o canário ainda no ataque, com a resposta igual à de
    // quando vazou, ou com quem tem direito sendo recusado.
    if (fx.verdict === 'fechou') {
      if (atk.before && atk.after) {
        const still = (atk.after.canarios ?? []).filter((c) => (atk.before!.canarios ?? []).includes(c));
        if (still.length) p(`${where}: "fechou", mas o ataque refeito ainda recebe o canário (${still.join(', ')}).`);
        if (orig.proof !== 'escrita' && sameResponse(atk.before, atk.after)) p(`${where}: "fechou", mas o ataque refeito (${atk.after.id}) respondeu igual a quando vazou (${atk.before.id}).`);
      }
      if (orig.proof === 'escrita' && ctl.before && ctl.after && sameResponse(ctl.before, ctl.after)) {
        p(`${where}: "fechou", mas a leitura depois do ataque (${ctl.after.id}) mostra o mesmo que quando a escrita passou (${ctl.before.id}).`);
      }
      if (ctl.before && ctl.after && ctl.after.como !== f.attacker) {
        if (ok2xx(ctl.before.response.status) && !ok2xx(ctl.after.response.status)) {
          p(`${where}: "fechou", mas o controle passou a ser recusado (HTTP ${ctl.before.response.status} → ${ctl.after.response.status}): o conserto quebrou quem tem direito; o veredito é "quebrou".`);
        }
        const lost = (ctl.before.canarios ?? []).filter((c) => !(ctl.after!.canarios ?? []).includes(c));
        if (lost.length) p(`${where}: "fechou", mas o controle não lê mais o canário (${lost.join(', ')}): o veredito é "quebrou".`);
        if (recebeuNoCanal(ctl.before) && !recebeuNoCanal(ctl.after)) p(`${where}: "fechou", mas a dona deixou de receber no canal (${ctl.after.id}): o conserto quebrou quem tem direito; o veredito é "quebrou".`);
      }
      for (const e of [...(und.after && und.after.como !== f.attacker ? [und.after] : []), ...pathEvs]) {
        if (e.response.status >= 400) p(`${where}: "fechou", mas ${e.id} (de quem tem direito) foi recusado com HTTP ${e.response.status}: o veredito é "quebrou".`);
      }
    }
    if ((FIX_VERDICTS as readonly string[]).includes(fx.verdict)) (fx.verdict === 'fechou' ? fixed : failed).push(fx);
  });

  // A regressão: toda prova protegido que existia, refeita, e ainda protegida.
  const candidates = regressionCandidates(ctx.inspections, ctx.findings.filter((f) => seenFindings.has(f.id)));
  const byKey = new Map(regression.map((r, n) => [r && typeof r === 'object' ? pairKey(r.area, r.target, r.attacker) : `?${n}`, { r, n }]));
  for (const c of candidates) {
    if (!byKey.has(pairKey(c.area, c.target, c.attacker))) p(`regression: falta refazer a prova protegido de ${c.target} (área ${c.area}, atacante ${c.attacker}); o conserto refazer monta a lista inteira.`);
  }
  const candKeys = new Map(candidates.map((c) => [pairKey(c.area, c.target, c.attacker), c]));
  const regressed: RegressionEntry[] = [];
  regression.forEach((r, n) => {
    const where = `regression[${n}]${r && text(r.target) ? ` (${r.target}, ${r.attacker})` : ''}`;
    if (!r || typeof r !== 'object') return p(`${where}: não é um objeto.`);
    const c = candKeys.get(pairKey(r.area, r.target, r.attacker));
    if (!c) return p(`${where}: não é uma prova protegido registrada (área, alvo e atacante de um resultado protegido numa rodada fechada).`);
    if (r.before?.attack !== c.before.attack || r.before?.control !== c.before.control) p(`${where}: "before" tem de ser a prova registrada (controle ${c.before.control ?? '-'}, ataque ${c.before.attack}).`);
    if (!(REGRESSION_VERDICTS as readonly string[]).includes(r.verdict)) p(`${where}: "verdict" precisa ser ${REGRESSION_VERDICTS.join(', ')}.`);
    else if (r.verdict !== 'protegido' && !text(r.why)) p(`${where}: ${r.verdict} precisa do motivo em "why".`);
    const atk = replayOf(where, r.area, 'ataque', c.before.attack, r.after?.attack, true);
    const ctl = replayOf(where, r.area, 'controle', c.before.control, r.after?.control, Boolean(c.before.control));
    if (r.verdict === 'protegido') {
      if (atk.before && atk.after) {
        const gained = (atk.after.canarios ?? []).filter((x) => !(atk.before!.canarios ?? []).includes(x));
        if (gained.length) p(`${where}: "protegido", mas o ataque refeito agora recebe o canário (${gained.join(', ')}): é regressão.`);
      }
      if (ctl.before && ctl.after && ctl.after.como !== r.attacker) {
        if (ok2xx(ctl.before.response.status) && !ok2xx(ctl.after.response.status)) {
          p(`${where}: "protegido", mas o controle passou a ser recusado (HTTP ${ctl.before.response.status} → ${ctl.after.response.status}): sem controle não há protegido (regra 1); é regressão.`);
        }
        const lost = (ctl.before.canarios ?? []).filter((x) => !(ctl.after!.canarios ?? []).includes(x));
        if (lost.length) p(`${where}: "protegido", mas o controle não lê mais o canário (${lost.join(', ')}): é regressão.`);
        if (recebeuNoCanal(ctl.before) && !recebeuNoCanal(ctl.after)) p(`${where}: "protegido", mas a dona deixou de receber no canal (${ctl.after.id}): sem controle não há protegido (regra 1); é regressão.`);
      }
    } else if ((REGRESSION_VERDICTS as readonly string[]).includes(r.verdict)) {
      regressed.push(r);
    }
  });

  if (problems.length) return { ...empty, problems };
  const round: FixRound = { scope: raw.scope!, fixes, regression, ...(raw.created ? { created: raw.created } : {}) };
  return regressed.length
    ? { round, problems: [], fixed: [], failed: fixes, regressed, regressionCount: regression.length }
    : { round, problems: [], fixed, failed, regressed: [], regressionCount: regression.length };
}

// O código do conserto, no git e no banco local.

export interface FixCodeFacts {
  level: number;
  base: string;
  prefix: string;
  migrationsDir: string;
  isRepo: boolean;
  branch?: string;
  head?: { commit: string; date: string };
  baseExists: boolean;
  /** O que a branch mudou na pasta das migrations desde a base (undefined: não deu para ler). */
  migrationChanges?: Array<{ status: string; path: string }>;
  /** Quantos arquivos a branch mudou no projeto inteiro desde a base. */
  branchChanges?: number;
  /** O que está mexido e não commitado (sem o .ronda/). */
  uncommitted: Array<{ status: string; path: string }>;
  /** As migrations da pasta, pelo nome do arquivo. */
  migrationFiles: string[];
  /** As versões aplicadas no banco local (undefined: não deu para ler). */
  applied?: string[];
  /** O conteúdo de cada migration nova (caminho → SQL). */
  newMigrationSql: Record<string, string>;
}

/** O que nenhum conserto faz: apagar tabela, desligar o RLS, abrir para todo mundo. */
export const FORBIDDEN_IN_FIX: Array<[RegExp, string]> = [
  [/\bdrop\s+table\b/i, 'apaga uma tabela'],
  [/\bdrop\s+schema\b/i, 'apaga um schema'],
  [/\btruncate\b/i, 'apaga todas as linhas (truncate)'],
  [/\bdelete\s+from\s+[\w."]+\s*;/i, 'apaga todas as linhas (delete sem where)'],
  [/\bdisable\s+row\s+level\s+security\b/i, 'desliga o RLS'],
  [/\b(?:using|with\s+check)\s*\(\s*true\s*\)/i, 'cria policy que deixa todo mundo (true)'],
  [/\bgrant\s+all\b[^;]*\bto\s+(?:anon|public)\b/i, 'dá tudo a quem não fez login'],
];

/** O SQL sem os comentários (o que roda). */
export const sqlWithoutComments = (sql: string): string => sql.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ');

/** A versão de uma migration pelo nome do arquivo (os dígitos antes do primeiro "_"). */
export const migrationVersion = (file: string): string | undefined => /^(\d+)_/.exec(file.split('/').at(-1) ?? '')?.[1];

/** Confere o código do conserto. Devolve os problemas e o que vai para o registro. */
export function checkFixCode(f: FixCodeFacts): { problems: string[]; notes: string[]; meta: Pick<FixProof, 'branch' | 'commit' | 'base' | 'migrations'> & { commitDate?: string } } {
  const problems: string[] = [];
  const notes: string[] = [];
  const p = (m: string) => problems.push(m);
  if (!f.isRepo) {
    if (f.level >= 2) p(`o nível de automação é ${f.level} (conserto numa branch), mas o projeto não é um repositório git.`);
    else notes.push('o projeto não é um repositório git: a prova não registra branch nem commit.');
    return { problems, notes, meta: {} };
  }
  const meta: Pick<FixProof, 'branch' | 'commit' | 'base' | 'migrations'> & { commitDate?: string } = {
    ...(f.branch ? { branch: f.branch } : {}),
    ...(f.head ? { commit: f.head.commit, commitDate: f.head.date } : {}),
    base: f.base,
  };
  if (f.level >= 2) {
    if (!f.branch) p('o HEAD está solto: o conserto vive numa branch (git switch -c <prefixo>...).');
    else if (f.branch === f.base) p(`o conserto está na própria base (${f.base}); ele vai numa branch nova, ${f.prefix || ''}<nome>, a partir dela. Nenhum nível mescla.`);
    else if (f.prefix && !f.branch.startsWith(f.prefix)) p(`a branch do conserto (${f.branch}) não começa com o prefixo do perfil (${f.prefix}).`);
  }
  if (!f.baseExists) {
    p(`a base do conserto (${f.base}, em "conserto.base" do perfil) não existe neste repositório.`);
  } else {
    for (const c of f.migrationChanges ?? []) {
      if (c.status !== 'A') p(`a migration ${c.path} já existia na ${f.base} e foi ${c.status === 'D' ? 'apagada' : 'mudada'}: nunca edite migration já aplicada; o conserto vai numa migration nova.`);
    }
    if (f.migrationChanges === undefined) notes.push(`não deu para comparar ${f.migrationsDir} com a ${f.base}.`);
    if (f.level >= 2 && f.branchChanges === 0) p(`a branch ${f.branch ?? ''} não tem nenhuma mudança em relação à ${f.base}: o conserto não foi commitado.`);
  }
  const added = (f.migrationChanges ?? []).filter((c) => c.status === 'A').map((c) => c.path);
  if (added.length) meta.migrations = added;
  if (f.uncommitted.length) {
    p(`há mudança sem commit (${f.uncommitted.slice(0, 6).map((c) => `${c.status} ${c.path}`).join(', ')}${f.uncommitted.length > 6 ? ', ...' : ''}): commite o conserto antes de provar; o que se prova é o commit.`);
  }
  for (const [path, sql] of Object.entries(f.newMigrationSql)) {
    const clean = sqlWithoutComments(sql);
    for (const [re, what] of FORBIDDEN_IN_FIX) if (re.test(clean)) p(`a migration ${path} ${what}: isso não é conserto (feche o caminho do atacante e só ele).`);
  }
  if (f.applied === undefined) {
    notes.push('não deu para ler as migrations aplicadas no banco local (supabase_migrations.schema_migrations): confira que o conserto foi aplicado.');
  } else {
    const applied = new Set(f.applied);
    const inDir = f.migrationFiles.map((m) => ({ m, v: migrationVersion(m) })).filter((x): x is { m: string; v: string } => Boolean(x.v));
    for (const { m, v } of inDir) if (!applied.has(v)) p(`a migration ${m} não está aplicada no Supabase local: aplique (supabase migration up) e refaça a prova.`);
    const known = new Set(inDir.map((x) => x.v));
    const extra = f.applied.filter((v) => !known.has(v));
    if (extra.length) p(`o banco local tem migration que não está nesta branch (${extra.join(', ')}): ele não é o código desta branch. Volte o banco (supabase db reset, e cenario criar) e aplique de novo.`);
  }
  return { problems, notes, meta };
}

/** Marca como corrigidos os achados que fecharam, com as evidências de antes e de depois e onde está o conserto. */
export function applyFixProof(
  findings: readonly FindingState[],
  check: FixCheck,
  meta: Pick<FixProof, 'branch' | 'commit' | 'base' | 'migrations' | 'record'>,
  date: string,
): { findings: FindingState[]; corrected: string[]; notFixed: string[] } {
  const day = date.slice(0, 10);
  const corrected: string[] = [];
  const notFixed: string[] = [];
  const where = [meta.branch ? `branch ${meta.branch}` : '', meta.commit ? `commit ${meta.commit}` : ''].filter(Boolean).join(', ');
  const next = findings.map((f) => {
    const ok = check.fixed.find((x) => x.finding === f.id);
    if (ok) {
      corrected.push(f.id);
      const fix: FixProof = {
        date,
        ...meta,
        before: ok.before,
        after: { ...(ok.after.control ? { control: ok.after.control } : {}), attack: ok.after.attack!, ...(ok.after.undo ? { undo: ok.after.undo } : {}) },
        paths: ok.paths ?? [],
        regression: check.regressionCount,
      };
      const ids = [ok.after.attack, ok.after.control, ok.after.undo, ...(ok.paths ?? []).map((x) => x.evidence)].filter(Boolean).join(', ');
      return {
        ...f,
        status: 'corrigido' as const,
        fix,
        history: [
          ...f.history,
          {
            date: day,
            status: 'corrigido' as const,
            note: `conserto provado${where ? ` (${where})` : ''}: o mesmo ataque recusado e quem tem direito continua conseguindo (evidências ${ids}); ${check.regressionCount} prova(s) protegido refeita(s) sem regressão. Falta entrar no ar.`,
          },
        ],
      };
    }
    const bad = check.failed.find((x) => x.finding === f.id);
    if (bad) {
      notFixed.push(f.id);
      const reason = check.regressed.length
        ? `o conserto provocou regressão em ${check.regressed.map((r) => `${r.target} (${r.attacker})`).join(', ')}`
        : bad.verdict === 'quebrou'
          ? `o ataque fechou, mas quem tem direito deixou de conseguir: ${bad.why}`
          : `o ataque ainda passa: ${bad.why}`;
      // Não fechou: volta (ou fica) aberto, e uma prova antiga deixa de valer.
      const { fix: _old, ...rest } = f;
      return { ...rest, status: 'aberto' as const, history: [...f.history, { date: day, status: 'aberto' as const, note: `conserto tentado${where ? ` (${where})` : ''} não fechou: ${reason}` }] };
    }
    return f;
  });
  return { findings: next, corrected, notFixed };
}
