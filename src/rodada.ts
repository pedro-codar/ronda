// A rodada: o que o Claude concluiu numa inspeção, em
//   <projeto>/.ronda/dados/evidencias/<área>/<dia>/_rodada.json
//
// Quem julga é o Claude, seguindo as regras do juiz da skill. Este arquivo NÃO julga: confere só a forma, o
// que é barato e estrutural, e devolve tudo o que está errado de uma vez:
//   - todo vazou e todo protegido tem as evidências que a prova pede, e elas existem;
//   - quem mandou cada evidência é quem a prova diz (o controle de leitura é da dona do dado, o ataque é do
//     atacante declarado);
//   - inconclusivo e não testado têm o motivo;
//   - a classe existe no catálogo (o do Ronda ou o do projeto, quando há catálogo), e toda classe dos dois
//     aparece (em results ou em coverage); o que não cabe em nenhuma usa "class": "fora-do-catalogo", com "kind"
//     e "why". A classe do projeto aprovada depois que a rodada começou ainda não é cobrada;
//   - quando a rodada usou uma classe do projeto ou ensinou algo ao catálogo do projeto, o relatório diz
//     "catálogo do projeto" e cita cada classe que aprendeu;
//   - o relatório existe, tem as seções fixas na ordem, e cita as evidências de cada vazou.
//
// Exemplo:
//   {
//     "scope": "inspeção da área tarefas",
//     "report": "2026-12-02-tarefas.md",
//     "results": [
//       { "target": "tarefas", "class": "<classe>", "attacker": "membro-b", "verdict": "vazou", "proof": "leitura",
//         "control": "2026-12-02/003", "attack": "2026-12-02/004", "why": "o canário da A voltou para a B" }
//     ],
//     "coverage": [ { "class": "fora-do-catalogo", "status": "testada", "why": "..." } ],
//     "doubts": []
//   }
import type { Evidence } from './evidencia.ts';
import { isAttacker } from './achados.ts';
import { KEBAB } from './catalogo.ts';
import { objetosSemProva } from './cobertura.ts';
import { CONTA_NOVA } from './contas-novas.ts';
import { SEM_LOGIN } from './perfil.ts';

export const ROUND_FILE = '_rodada.json';
export const OUTSIDE_CATALOG = 'fora-do-catalogo';
/** O que a busca fora do catálogo pode dizer na cobertura. */
export const OUTSIDE_STATUSES = ['testada', 'fora do recorte'] as const;
/** O texto fixo da linha que o relatório traz em "O que não foi testado e por quê". */
export const OUTSIDE_REPORT_LINE = 'fora do catálogo';
const KIND = /^[a-z0-9]+(?:-[a-z0-9]+)+$/;

export const VERDICTS = ['vazou', 'protegido', 'inconclusivo', 'nao-testado'] as const;
export type RoundVerdict = (typeof VERDICTS)[number];

/**
 * O tipo de prova, que diz que evidências o veredito precisa:
 *   leitura      control: a dona do dado lê; attack: o atacante, a mesma leitura
 *   diferencial  control e attack do atacante: id de ninguém × id da dona (ou o mesmo pedido antes e depois de
 *                mudar o estado, com "state": {"before", "after"})
 *   enumeracao   control e attack do atacante: existe × não existe
 *   limite       attack do atacante com --repetir; control não precisa
 *   escrita      attack: o atacante escreve; control: a leitura depois (a dona do dado ou o atacante);
 *                undo: o desfazer, no vazou
 */
export const PROOFS = ['leitura', 'diferencial', 'enumeracao', 'limite', 'escrita'] as const;
export type Proof = (typeof PROOFS)[number];

export const COVERAGE_STATUSES = ['testada', 'não se aplica', 'falta no motor', 'falta no cenário', 'fora do recorte'] as const;

/** As seções do relatório, nesta ordem (o título pode ter emoji e contagem; o texto tem de estar). */
export const REPORT_SECTIONS = ['Resumo', 'Vazou', 'Sem veredito', 'O que não foi testado e por quê', 'Dúvidas para conferir', 'Protegido'] as const;

export interface RoundResult {
  target: string;
  class: string;
  attacker: string;
  verdict: RoundVerdict;
  proof?: Proof;
  control?: string;
  attack?: string;
  undo?: string;
  why?: string;
  kind?: string;
  /** A conta dona do dado, quando não é a `vitima` do cenário. Nunca o atacante. */
  owner?: string;
  state?: { before: string; after: string };
}

/** Objetos da área que ficaram sem requisição nenhuma, com o porquê (um motivo vale para um grupo). */
export interface Untested {
  targets: string[];
  status: string;
  why: string;
}

export interface Round {
  scope: string;
  report: string;
  results: RoundResult[];
  coverage: Array<{ class: string; status: string; why?: string }>;
  doubts: Array<{ title: string; howToCheck: string }>;
  untested?: Untested[];
}

export interface RoundContext {
  /** As classes do catálogo (as duas camadas). Vazia: o catálogo ainda não existe, e qualquer id kebab-case vale. */
  classIds: readonly string[];
  /** As classes do catálogo do projeto, com quando foram aprovadas (a aprovada depois do começo da rodada não é cobrada). */
  projectClasses?: ReadonlyArray<{ id: string; approved?: string }>;
  /** O que esta rodada ensinou ao catálogo do projeto (os aprendizados do dia e da área). */
  learned?: ReadonlyArray<{ classe: string; texto: string }>;
  /** As contas do cenário (apelidos) e a dona dos dados por padrão. */
  contas: readonly string[];
  vitima: string;
  /** A evidência da área pelo id, ou undefined se não existe. */
  evidence: (id: string) => Evidence | undefined;
  /** O texto do relatório pelo nome do arquivo, ou undefined se não existe. */
  report: (name: string) => string | undefined;
  /**
   * A cobertura por objeto (src/cobertura.ts): os objetos que o mapa da área diz que a API alcança e os que
   * alguma evidência do projeto tocou. Sem isto (sem descoberta gravada), a rodada não confere objeto.
   */
  objetos?: { exigidos: readonly string[]; tocados: ReadonlySet<string> };
}

/** Quantos nomes a mensagem do objeto sem prova mostra; o resto vira "e mais N". */
const NOMES_NA_MENSAGEM = 40;
/** Os status que explicam um objeto sem requisição (o "testada" não explica nada). */
export const UNTESTED_STATUSES: readonly string[] = COVERAGE_STATUSES.filter((s) => s !== 'testada');

const text = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

/** As seções fixas que faltam no relatório, ou que estão fora da ordem. */
export function reportProblems(report: string): string[] {
  const headings = report.split(/\r?\n/).filter((l) => /^## /.test(l));
  const problems: string[] = [];
  let last = -1;
  for (const section of REPORT_SECTIONS) {
    const at = headings.findIndex((h) => h.includes(section));
    if (at < 0) problems.push(`o relatório não tem a seção "## ${section}".`);
    else if (at < last) problems.push(`a seção "${section}" está fora da ordem (${REPORT_SECTIONS.join(', ')}).`);
    else last = at;
  }
  const untested = report.split(/^## .*O que não foi testado e por quê.*$/m)[1]?.split(/^## /m)[0] ?? '';
  if (!new RegExp(OUTSIDE_REPORT_LINE, 'i').test(untested)) {
    problems.push(`"O que não foi testado e por quê" precisa da linha "${OUTSIDE_REPORT_LINE}": o que foi procurado além das classes e o que apareceu.`);
  }
  return problems;
}

/**
 * O canal (o Realtime, pelo comando `canal`): a dona e o atacante ouvem JUNTOS, na mesma janela, a mesma provocação.
 * Sem a dona recebendo o próprio evento não há veredito (regra 1): "o atacante não recebeu nada" sozinho não prova.
 */
export function problemasDoCanal(where: string, r: RoundResult, ev: Partial<Record<'control' | 'attack' | 'undo', Evidence>>): string[] {
  const out: string[] = [];
  const c = ev.control?.realtime;
  const a = ev.attack?.realtime;
  if (!c && !a) return out;
  if (c && (c.entrou !== 'ok' || c.entregas === 0)) {
    out.push(`${where}: no canal, o controle (${r.control}) ${c.entrou !== 'ok' ? `não entrou no canal (${c.entrou})` : 'não recebeu nada'}: sem a dona recebendo o próprio evento não há ${r.verdict} (regra 1); o veredito é inconclusivo.`);
  }
  if (r.proof === 'leitura') {
    if (!c || !a) out.push(`${where}: na leitura pelo canal, o controle e o ataque são as duas contas ouvindo juntas (o mesmo "canal" com --como da dona e do atacante); um deles não é do canal.`);
    else if (c.grupo !== a.grupo) out.push(`${where}: no canal, o controle (${r.control}) e o ataque (${r.attack}) têm de ser da mesma janela (o mesmo "canal", com as duas contas em --como).`);
    if (a && r.verdict === 'vazou' && a.entregas === 0) out.push(`${where}: "vazou", mas o ataque (${r.attack}) não recebeu nada no canal.`);
  } else if (r.proof === 'escrita') {
    if (a) {
      if (!a.presenca) out.push(`${where}: na escrita pelo canal, o ataque do canal é o atacante entrando na sala da dona (--provocar-como <atacante> --presenca); o envio de recado é pelo req (POST /realtime/v1/api/broadcast).`);
      if (!c || c.grupo !== a.grupo) out.push(`${where}: na escrita pela presença, o controle é a dona ouvindo na mesma janela (o mesmo "canal").`);
    } else if (c && c.provocacao !== r.attack) {
      out.push(`${where}: na escrita pelo canal, o controle (${r.control}) é a dona ouvindo o canal que o ataque (${r.attack}) provocou (o "canal" com --provocar-como <atacante>).`);
    }
  } else {
    out.push(`${where}: a evidência do canal vale nas provas de leitura (a dona e o atacante ouvindo) e de escrita (o atacante falando no canal da dona).`);
  }
  return out;
}

/** Confere uma rodada. Devolve a rodada lida e a lista do que está errado (vazia = pode fechar). */
export function checkRound(source: string, ctx: RoundContext): { round?: Round; problems: string[] } {
  let raw: Partial<Round>;
  try {
    raw = JSON.parse(source) as Partial<Round>;
  } catch (err) {
    return { problems: [`${ROUND_FILE} não é JSON válido: ${(err as Error).message}`] };
  }
  const problems: string[] = [];
  const p = (msg: string) => problems.push(msg);

  if (!text(raw.scope)) p('falta "scope": o que foi feito, numa frase.');
  if (!text(raw.report)) p('falta "report": o nome do relatório em .ronda/dados/relatorios/.');
  if (!Array.isArray(raw.results)) p('falta a lista "results".');
  if (!Array.isArray(raw.coverage)) p('falta a lista "coverage".');
  if (raw.doubts !== undefined && !Array.isArray(raw.doubts)) p('"doubts" precisa ser uma lista.');
  if (raw.untested !== undefined && !Array.isArray(raw.untested)) p('"untested" precisa ser uma lista.');
  if (problems.length) return { problems };

  const catalogo = new Set(ctx.classIds);
  const classOk = (c: unknown) => typeof c === 'string' && (catalogo.size ? catalogo.has(c) : KEBAB.test(c));
  const results = raw.results as RoundResult[];

  results.forEach((r, n) => {
    const where = `results[${n}]${text(r?.target) ? ` (${r.target})` : ''}`;
    if (!r || typeof r !== 'object') return p(`${where}: não é um objeto.`);
    if (!text(r.target)) p(`${where}: falta "target" (a função, tabela, Edge Function ou endpoint).`);
    if (r.class === OUTSIDE_CATALOG) {
      if (!text(r.why)) p(`${where}: resultado fora do catálogo precisa do "why" (o que é, numa frase de negócio).`);
      if (typeof r.kind !== 'string' || !KIND.test(r.kind)) p(`${where}: resultado fora do catálogo precisa do "kind": o tipo em poucas palavras com hífen.`);
    } else if (!classOk(r.class)) {
      p(`${where}: a classe "${String(r.class)}" não existe no catálogo (o que não cabe em nenhuma é "${OUTSIDE_CATALOG}").`);
    }
    if (!isAttacker(r.attacker, ctx.contas)) p(`${where}: "attacker" precisa ser ${[SEM_LOGIN, ...ctx.contas, CONTA_NOVA].join(', ')}.`);
    if (!(VERDICTS as readonly string[]).includes(r.verdict)) return p(`${where}: "verdict" precisa ser ${VERDICTS.join(', ')}.`);

    const ev: Partial<Record<'control' | 'attack' | 'undo', Evidence>> = {};
    for (const k of ['control', 'attack', 'undo'] as const) {
      if (r[k] === undefined) continue;
      const found = typeof r[k] === 'string' ? ctx.evidence(r[k]) : undefined;
      if (!found) p(`${where}: a evidência "${String(r[k])}" em "${k}" não existe nesta área (o id é <AAAA-MM-DD>/<NNN>).`);
      else ev[k] = found;
    }

    if (r.verdict === 'inconclusivo' || r.verdict === 'nao-testado') {
      if (!text(r.why)) p(`${where}: ${r.verdict} precisa do motivo em "why".`);
      return;
    }
    if (!(PROOFS as readonly string[]).includes(r.proof as string)) return p(`${where}: ${r.verdict} precisa de "proof": ${PROOFS.join(', ')}.`);

    const owner = r.owner ?? ctx.vitima;
    if (r.owner !== undefined && (!ctx.contas.includes(r.owner) || r.owner === r.attacker)) {
      p(`${where}: "owner" é a conta dona do dado (uma conta do cenário), nunca o atacante.`);
    }
    if (r.attacker === owner) p(`${where}: o atacante (${r.attacker}) é a dona do dado; a dona não ataca o próprio dado.`);
    const needsControl = r.proof !== 'limite';
    if (r.attack === undefined) p(`${where}: ${r.verdict} precisa da evidência do ataque em "attack".`);
    if (needsControl && r.control === undefined) p(`${where}: ${r.verdict} precisa da evidência do controle em "control".`);
    if (r.control !== undefined && r.control === r.attack) p(`${where}: "control" e "attack" são a mesma evidência.`);
    if (ev.attack && ev.attack.como !== r.attacker) p(`${where}: o ataque (${r.attack}) foi mandado como ${ev.attack.como}, mas o atacante declarado é ${r.attacker}.`);

    if (r.proof === 'leitura' && ev.control && ev.control.como !== owner) {
      p(`${where}: na prova de leitura o controle (${r.control}) é da dona do dado (${owner}); foi mandado como ${ev.control.como}.`);
    }
    if (r.proof === 'escrita') {
      if (ev.control && ev.control.como !== owner && ev.control.como !== r.attacker) {
        p(`${where}: na prova de escrita o controle (${r.control}) é a leitura depois, pela dona do dado (${owner}) ou pelo atacante; foi mandado como ${ev.control.como}.`);
      }
      if (ev.attack && !ev.attack.writes) p(`${where}: na prova de escrita o ataque (${r.attack}) precisa ser uma escrita.`);
      // O recado e a presença no canal não ficam guardados como linha: não há o que desfazer.
      const semDesfazer = ev.attack && (ev.attack.realtime !== undefined || /^\/realtime\/v1\/api\/broadcast(?:[?#]|$)/.test(ev.attack.request.pathSent));
      if (r.verdict === 'vazou' && !semDesfazer) {
        if (r.undo === undefined) p(`${where}: escrita que vazou precisa da evidência do desfazer em "undo".`);
        else if (ev.undo && !ev.undo.writes) p(`${where}: o desfazer (${r.undo}) precisa ser uma escrita.`);
      }
    }
    if (r.proof === 'diferencial' || r.proof === 'enumeracao') {
      if (ev.control && ev.control.como !== r.attacker) p(`${where}: na prova de ${r.proof} as duas requisições são do atacante; o controle (${r.control}) foi mandado como ${ev.control.como}.`);
      const sent = (e: Evidence) => JSON.stringify([e.request.pathSent, e.request.bodySent, e.request.headers ?? {}]);
      if (ev.control && ev.attack && sent(ev.control) === sent(ev.attack)) {
        const st = r.state;
        const stateOk = r.proof === 'diferencial' && st && typeof st === 'object' && text(st.before) && text(st.after) && st.before.trim() !== st.after.trim();
        if (!stateOk) p(`${where}: na prova de ${r.proof} as duas requisições precisam ser diferentes (ou, no diferencial, diga o estado de cada lado em "state").`);
      }
    }
    if (r.proof === 'limite' && ev.attack && !ev.attack.repeat) p(`${where}: a prova de limite precisa de um ataque com --repetir.`);
    problems.push(...problemasDoCanal(where, r, ev));
  });

  const coverage = raw.coverage as Round['coverage'];
  coverage.forEach((c, n) => {
    const where = `coverage[${n}]${text(c?.class) ? ` (${c.class})` : ''}`;
    if (!c || typeof c !== 'object') return p(`${where}: não é um objeto.`);
    if (c.class === OUTSIDE_CATALOG) {
      if (!(OUTSIDE_STATUSES as readonly string[]).includes(c.status)) p(`${where}: "status" precisa ser ${OUTSIDE_STATUSES.join(' ou ')}.`);
      if (!text(c.why)) p(`${where}: precisa do "why": o que foi procurado além das classes e o que apareceu.`);
      return;
    }
    if (!classOk(c.class)) p(`${where}: a classe "${String(c.class)}" não existe no catálogo.`);
    if (!(COVERAGE_STATUSES as readonly string[]).includes(c.status)) p(`${where}: "status" precisa ser ${COVERAGE_STATUSES.join(', ')}.`);
    else if (c.status !== 'testada' && !text(c.why)) p(`${where}: "${c.status}" precisa do motivo em "why".`);
  });

  const seen = new Set([...results.map((r) => r?.class), ...coverage.map((c) => c?.class)]);
  // O começo da rodada: a primeira evidência que ela cita. A classe do projeto aprovada depois disso vale a partir
  // da próxima rodada.
  const dates = results
    .flatMap((r) => [r?.control, r?.attack, r?.undo])
    .map((id) => (typeof id === 'string' ? ctx.evidence(id)?.date : undefined))
    .filter((d): d is string => typeof d === 'string')
    .sort();
  const start = dates[0];
  const lateClass = (id: string) => {
    const approved = ctx.projectClasses?.find((c) => c.id === id)?.approved;
    return Boolean(approved && start && approved > start);
  };
  const missing = ctx.classIds.filter((id) => !seen.has(id) && !lateClass(id));
  if (missing.length) p(`faltam classes do catálogo (toda classe aparece em results ou em coverage): ${missing.join(', ')}.`);
  if (!coverage.some((c) => c?.class === OUTSIDE_CATALOG)) {
    p(`falta em "coverage" a entrada {"class": "${OUTSIDE_CATALOG}", "status": "testada" ou "fora do recorte", "why": "o que foi procurado e o que apareceu"}.`);
  }

  const doubts = (raw.doubts ?? []) as Round['doubts'];
  doubts.forEach((d, n) => {
    if (!d || !text(d.title) || !text(d.howToCheck)) p(`doubts[${n}]: precisa de "title" e "howToCheck".`);
  });

  const untested = (raw.untested ?? []) as Untested[];
  untested.forEach((u, n) => {
    const where = `untested[${n}]`;
    if (!u || typeof u !== 'object') return p(`${where}: não é um objeto.`);
    if (!Array.isArray(u.targets) || !u.targets.length || !u.targets.every(text)) p(`${where}: "targets" é a lista dos objetos (tabela, função, Edge, bucket).`);
    if (!UNTESTED_STATUSES.includes(u.status)) p(`${where}: "status" precisa ser ${UNTESTED_STATUSES.join(', ')}.`);
    if (!text(u.why)) p(`${where}: precisa do motivo em "why".`);
  });
  if (ctx.objetos) {
    const citados = [...results.map((r) => r?.target), ...untested.flatMap((u) => (Array.isArray(u?.targets) ? u.targets : []))].filter(text);
    const faltam = objetosSemProva(ctx.objetos.exigidos, ctx.objetos.tocados, citados);
    if (faltam.length) {
      const nomes = faltam.slice(0, NOMES_NA_MENSAGEM).join(', ') + (faltam.length > NOMES_NA_MENSAGEM ? ` (e mais ${faltam.length - NOMES_NA_MENSAGEM})` : '');
      p(
        `${faltam.length} objeto(s) que a API alcança nesta área não têm nenhuma requisição nem estão em "untested": ${nomes}. ` +
          `Prove cada um pelo req (o mínimo do tipo, em INSPECIONAR.md 1.4) ou explique em "untested": ` +
          `{"targets": ["..."], "status": "${UNTESTED_STATUSES.join('" | "')}", "why": "..."} (um motivo pode valer para um grupo).`,
      );
    }
  }

  const report = ctx.report(raw.report as string);
  if (report === undefined) {
    p(`o relatório "${raw.report}" não existe em .ronda/dados/relatorios/.`);
  } else {
    problems.push(...reportProblems(report));
    const projectIds = new Set((ctx.projectClasses ?? []).map((c) => c.id));
    const usedProject = results.some((r) => projectIds.has(r?.class));
    const learned = ctx.learned ?? [];
    if ((usedProject || learned.length) && !/catálogo do projeto/i.test(report)) {
      p(
        `o relatório precisa dizer "catálogo do projeto": ${usedProject ? 'a rodada usou classe do catálogo do projeto (diga a camada de cada vazou)' : ''}${usedProject && learned.length ? ' e ' : ''}${learned.length ? 'a rodada ensinou algo ao catálogo do projeto (diga o quê)' : ''}.`,
      );
    }
    for (const classe of [...new Set(learned.map((l) => l.classe))]) {
      if (!report.includes(classe)) p(`o relatório não cita o aprendizado desta rodada na classe ${classe} (o que a rodada ensinou aparece no relatório).`);
    }
    for (const r of results.filter((x) => x?.verdict === 'vazou')) {
      for (const id of [r.control, r.attack].filter((x): x is string => typeof x === 'string')) {
        if (!report.includes(id)) p(`o relatório não cita a evidência ${id} do vazou em ${r.target} (quem lê refaz a prova por ela).`);
      }
    }
  }
  return problems.length
    ? { problems }
    : { round: { scope: raw.scope!, report: raw.report!, results, coverage, doubts, ...(untested.length ? { untested } : {}) }, problems };
}
