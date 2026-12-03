// `ronda conserto refazer [F-NNN ...]` e `ronda conserto provar [--dia AAAA-MM-DD]`: a prova depois do conserto.
//
// O roteiro (skills/ronda/CONSERTAR.md): o Claude conserta no código do projeto, aplica no Supabase local e
// commita na branch do conserto. Então:
//   1. `conserto refazer` refaz, pelo mesmo caminho do `req` (a mesma conta, a mesma requisição), o controle, o
//      ataque e o desfazer de cada achado, e toda prova `protegido` que já existia, e escreve o rascunho
//      .ronda/dados/consertos/<dia>/_conserto.json com as evidências de antes e de depois lado a lado;
//   2. o Claude julga cada uma pelo juiz (fechou, nao-fechou, quebrou; protegido, regrediu, inconclusivo) e
//      acrescenta os caminhos legítimos que o conserto tocou, provados pelo req;
//   3. `conserto provar` confere (src/conserto.ts) e, se passar, marca cada achado que fechou como corrigido,
//      com as evidências ligadas, e grava o registro da prova.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { loadFindingStates, loadInspections, saveFindingStates, STATE_LOCK, type FindingState } from '../achados.ts';
import {
  applyFixProof,
  checkFixCode,
  checkFixRound,
  EXIT_FIX_INCOMPLETE,
  FIX_FILE,
  notReplayable,
  originalProof,
  regressionCandidates,
  sameResponse,
  signal,
  type FixCodeFacts,
  type FixEntry,
  type FixRound,
  type RegressionEntry,
} from '../conserto.ts';
import type { Contexto } from '../contexto.ts';
import { passosDeAntes } from '../brief.ts';
import { pedidoNaPista } from '../pista.ts';
import { withReadOnly } from '../db.ts';
import { localDate, readEvidence, type Evidence } from '../evidencia.ts';
import { changedSince, currentBranch, headCommit, isRepo, refExists, uncommitted } from '../git.ts';
import { withLock } from '../lock.ts';
import { AUTOMACAO_PADRAO, carregarPerfil, temPerfil, type Perfil } from '../perfil-projeto.ts';
import { canalProvocadoPor, ehDoCanal, refazedorDoCanal, sendCanal, type CanalFeito, type CanalInput } from './canal.ts';
import { sendReq, type ReqInput } from './req.ts';
import { EXIT_ROUND_REFUSED } from './fechar.ts';
import { UsageError } from './uso.ts';

/** Manda uma requisição de prova e devolve a evidência gravada (nos testes, troca-se). */
export type Sender = (input: ReqInput) => Promise<{ id: string; ev: Omit<Evidence, 'id'> }>;

export interface ConsertoDeps {
  send?: Sender;
  /** Refaz um canal inteiro (o Realtime; nos testes, troca-se). */
  canal?: (input: CanalInput) => Promise<CanalFeito>;
  /** As versões das migrations aplicadas no banco local (undefined: não deu para ler). */
  applied?: () => Promise<string[] | undefined>;
  now?: () => Date;
}

type Ctx = Pick<Contexto, 'projeto' | 'dirs' | 'cenario'> & Partial<Pick<Contexto, 'anon'>>;

const stateFiles = (ctx: Ctx) => ({ findings: ctx.dirs.achados, inspections: ctx.dirs.inspecoes, locks: ctx.dirs.travas });
const DIA = /^\d{4}-\d{2}-\d{2}$/;

function perfilOuPadrao(ctx: Ctx): Pick<Perfil, 'automacao' | 'conserto'> {
  if (temPerfil(ctx.projeto)) {
    const p = carregarPerfil(ctx.projeto);
    return { automacao: p.automacao, conserto: p.conserto };
  }
  return { automacao: AUTOMACAO_PADRAO as Perfil['automacao'], conserto: { base: 'main', prefixo: 'ronda/', migrations: 'supabase/migrations' } };
}

/** O arquivo da prova do dia. */
export const fixFile = (ctx: Pick<Contexto, 'dirs'>, dia: string) => join(ctx.dirs.consertos, dia, FIX_FILE);

const headersOf = (ev: Evidence) => Object.entries(ev.request.headers ?? {}).map(([k, v]) => `${k}: ${v}`);

export async function runConsertoRefazer(ctx: Ctx, ids: readonly string[], deps: ConsertoDeps = {}, out: (t: string) => void = console.log): Promise<number> {
  const send: Sender = deps.send ?? (async (input) => sendReq(ctx as Contexto, input));
  const now = deps.now ?? (() => new Date());
  const findings = loadFindingStates(ctx.dirs.achados);
  const inspections = loadInspections(ctx.dirs.inspecoes);
  for (const id of ids) if (!/^F-\d{3,}$/.test(id)) throw new UsageError(`"${id}" não é um achado (F-NNN).`);

  const chosen: FindingState[] = ids.length ? ids.map((id) => findings.find((f) => f.id === id)).filter((f): f is FindingState => Boolean(f)) : findings.filter((f) => f.status === 'aberto');
  const missing = ids.filter((id) => !findings.some((f) => f.id === id));
  if (missing.length) throw new UsageError(`não estão no achados.json: ${missing.join(', ')}.`);
  if (!chosen.length) throw new UsageError('nenhum achado aberto para provar o conserto (passe os F-NNN).');
  const problems: string[] = [];
  for (const f of chosen) {
    if (f.status !== 'aberto' && f.status !== 'corrigido') problems.push(`${f.id} está ${f.status}: só se prova o conserto de achado aberto (ou corrigido, para provar de novo).`);
    else if (!originalProof(f, inspections)) problems.push(`${f.id} não tem a prova original (um vazou de ${f.target} com ${f.attacker} numa rodada fechada da área ${f.area}).`);
  }
  if (problems.length) throw new UsageError(problems.join(' '));

  const manual: string[] = [];
  const warnings: string[] = [];
  const canal = refazedorDoCanal(deps.canal ?? ((input) => sendCanal(ctx as Contexto, input)));
  /** `outras`: as outras evidências da mesma prova (a requisição que provocou um canal se refaz com o canal). */
  const replay = async (area: string, id: string | undefined, rotulo: string, outras: readonly (string | undefined)[] = []): Promise<{ before?: Evidence; after?: Evidence }> => {
    if (!id) return {};
    const before = readEvidence(area, id, ctx.dirs.evidencias);
    if (!before) {
      manual.push(`${rotulo}: a evidência ${id} não está mais na área ${area}`);
      return {};
    }
    // O Realtime: o canal inteiro se refaz numa janela só (as contas ouvindo juntas, a mesma provocação).
    const provocou = canalProvocadoPor(id, outras.filter((x): x is string => Boolean(x)).map((x) => readEvidence(area, x, ctx.dirs.evidencias)));
    if (ehDoCanal(before) || provocou) {
      try {
        const { id: newId, ev } = provocou ? await canal.provocacao(area, provocou, rotulo) : await canal.ouvinte(area, before, rotulo);
        return { before, after: { id: newId, ...ev } as Evidence };
      } catch (err) {
        manual.push(`${rotulo}: não deu para refazer o canal de ${id} (${(err as Error).message}); refaça pelo canal`);
        return { before };
      }
    }
    const why = notReplayable(before);
    if (why) {
      manual.push(`${rotulo}: ${id} ${why}; refaça pelo req e ponha o id no rascunho`);
      return { before };
    }
    try {
      // A prova de outra pista é refeita aqui, na pista 1: os ids, os e-mails e os canários dela viram os da 1.
      const pedido = pedidoNaPista(ctx.projeto, before.pista, (ctx as Partial<Contexto>).pista ?? 1, before.request);
      const { id: newId, ev } = await send({
        area,
        como: before.como,
        method: before.request.method,
        path: pedido.path,
        ...(pedido.body !== undefined ? { body: pedido.body } : {}),
        ...(pedido.headers ? { headers: headersOf({ ...before, request: pedido }) } : {}),
        ...(before.repeat ? { repetir: before.repeat.times, ...(before.repeat.parallel ? { paralelo: true } : {}) } : {}),
        rotulo,
      });
      const after = { id: newId, ...ev } as Evidence;
      if (after.writes && after.response.status < 300 && /ataque/.test(rotulo)) warnings.push(`${rotulo} (${newId}) escreveu com HTTP ${after.response.status}: se a escrita passou, desfaça pelo req e confira`);
      return { before, after };
    } catch (err) {
      manual.push(`${rotulo}: não deu para refazer ${id} (${(err as Error).message}); refaça pelo req`);
      return { before };
    }
  };

  const fixes: FixEntry[] = [];
  for (const f of chosen) {
    const orig = originalProof(f, inspections)!;
    const label = (papel: string) => `reteste ${f.id} ${papel}`;
    // O ataque em cadeia (o atacante preparou o caminho antes): refeito sozinho, volta recusado mesmo sem conserto.
    const passos = passosDeAntes(f, orig, (area, id) => readEvidence(area, id, ctx.dirs.evidencias));
    if (passos.length) {
      manual.push(
        `${f.id}: o ataque dependia de passo(s) de antes do atacante (${passos.map((e) => `${e.id} ${e.request.method} ${e.request.path}`).join('; ')}); refaça-os pelo req, refaça o ataque e ponha o id novo em "after.attack" (e desfaça os passos depois): o ataque refeito sem eles não prova que fechou`,
      );
    }
    // Na escrita, o ataque primeiro, depois a leitura (o controle) e o desfazer de quem tem direito.
    const order: Array<['control' | 'attack' | 'undo', string]> =
      orig.proof === 'escrita' ? [['attack', 'ataque'], ['control', 'controle'], ['undo', 'desfazer']] : [['control', 'controle'], ['attack', 'ataque'], ['undo', 'desfazer']];
    const after: FixEntry['after'] = {};
    const signals: string[] = [];
    for (const [k, papel] of order) {
      const r = await replay(f.area, orig[k], label(papel), [orig.control, orig.attack, orig.undo]);
      if (r.after) after[k] = r.after.id;
      if (orig[k]) signals.push(signal(papel, r.before, r.after));
    }
    fixes.push({
      finding: f.id,
      area: f.area,
      target: f.target,
      attacker: f.attacker,
      ...(orig.proof ? { proof: orig.proof } : {}),
      before: { ...(orig.control ? { control: orig.control } : {}), attack: orig.attack!, ...(orig.undo ? { undo: orig.undo } : {}) },
      after,
      paths: [],
      signals,
      verdict: '',
      why: '',
    });
  }

  const regression: RegressionEntry[] = [];
  // O lote (a prova de limite) por último: as tentativas dele podem segurar o login das outras provas.
  const candidates = regressionCandidates(inspections, chosen).sort((x, y) => Number(x.proof === 'limite') - Number(y.proof === 'limite'));
  for (const c of candidates) {
    const label = (papel: string) => `regressao ${c.target} ${c.attacker} ${papel}`;
    const order: Array<['control' | 'attack', string]> = c.proof === 'escrita' ? [['attack', 'ataque'], ['control', 'controle']] : [['control', 'controle'], ['attack', 'ataque']];
    const after: RegressionEntry['after'] = {};
    const signals: string[] = [];
    let identical = true;
    for (const [k, papel] of order) {
      const r = await replay(c.area, c.before[k], label(papel), [c.before.control, c.before.attack]);
      if (r.after) after[k] = r.after.id;
      if (c.before[k]) signals.push(signal(papel, r.before, r.after));
      if (c.before[k] && !(r.before && r.after && sameResponse(r.before, r.after))) identical = false;
    }
    // As duas respostas idênticas às de quando foi julgado protegido: o mesmo veredito, já escrito (o Claude
    // pode mudar). Qualquer diferença fica em branco, para julgar.
    regression.push({ ...c, after, signals, ...(identical ? { verdict: 'protegido', why: 'as respostas refeitas são idênticas às de quando foi julgado protegido' } : {}) });
  }

  const dia = localDate(now());
  const file = fixFile(ctx, dia);
  const existed = existsSync(file);
  mkdirSync(join(file, '..'), { recursive: true });
  const round: FixRound = {
    scope: `conserto de ${chosen.map((f) => f.id).join(', ')}`,
    created: now().toISOString(),
    fixes,
    regression,
    ...(manual.length ? { manual } : {}),
  };
  writeFileSync(file, `${JSON.stringify(round, null, 2)}\n`, 'utf8');

  out(`Rascunho da prova: ${file}${existed ? ' (substituiu o do dia)' : ''}`);
  for (const fx of fixes) {
    out(`${fx.finding}  ${fx.target}  atacante ${fx.attacker}  prova ${fx.proof ?? '?'}  (área ${fx.area})`);
    for (const s of fx.signals ?? []) out(`  ${s}`);
  }
  const changed = regression.filter((r) => r.verdict !== 'protegido');
  out(`Regressão: ${regression.length} prova(s) protegido refeita(s)${regression.length ? `; ${regression.length - changed.length} com as respostas idênticas às de antes (já marcadas protegido); ${changed.length} para julgar` : ''}.`);
  for (const r of changed) {
    out(`  ${r.target}  atacante ${r.attacker}  (área ${r.area})`);
    for (const s of r.signals ?? []) out(`    ${s}`);
  }
  for (const w of warnings) out(`ATENÇÃO: ${w}.`);
  for (const m of manual) out(`À MÃO: ${m}.`);
  out(
    'Agora julgue pelo juiz (JUIZ.md), no rascunho: em cada conserto, "verdict" fechou | nao-fechou | quebrou e "why"; ' +
      'em cada regressão em branco, protegido | regrediu | inconclusivo. Prove pelo req os caminhos legítimos que o conserto tocou e ponha em "paths". Depois: conserto provar.',
  );
  return 0;
}

/** As versões aplicadas no banco local, só leitura. */
async function appliedVersions(ctx: Ctx): Promise<string[] | undefined> {
  try {
    return await withReadOnly(ctx.projeto.dbUrl, async (c) => (await c.query<{ version: string }>('select version from supabase_migrations.schema_migrations')).rows.map((r) => String(r.version)));
  } catch {
    return undefined;
  }
}

/** Os fatos do código do conserto: o git do projeto e o banco local. */
export async function fixCodeFacts(ctx: Ctx, perfil: Pick<Perfil, 'automacao' | 'conserto'>, applied: () => Promise<string[] | undefined>): Promise<FixCodeFacts> {
  const raiz = ctx.projeto.raiz;
  const dir = perfil.conserto.migrations.replace(/\\/g, '/').replace(/\/+$/, '');
  const repo = isRepo(raiz);
  const baseExists = repo && refExists(raiz, perfil.conserto.base);
  const migrationChanges = baseExists ? changedSince(raiz, perfil.conserto.base, dir) : undefined;
  const all = baseExists ? changedSince(raiz, perfil.conserto.base, '.') : undefined;
  const branch = repo ? currentBranch(raiz) : undefined;
  const head = repo ? headCommit(raiz) : undefined;
  const migDir = join(raiz, dir);
  const migrationFiles = existsSync(migDir) ? readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort() : [];
  const newMigrationSql: Record<string, string> = {};
  for (const c of migrationChanges ?? []) {
    if (c.status === 'A' && existsSync(join(raiz, c.path))) newMigrationSql[c.path] = readFileSync(join(raiz, c.path), 'utf8');
  }
  const pending = repo ? uncommitted(raiz, '.').filter((c) => !c.path.startsWith('.ronda/') && (c.status !== '??' || c.path.startsWith('supabase/'))) : [];
  const ap = await applied();
  return {
    level: perfil.automacao,
    base: perfil.conserto.base,
    prefix: perfil.conserto.prefixo,
    migrationsDir: dir,
    isRepo: repo,
    ...(branch ? { branch } : {}),
    ...(head ? { head } : {}),
    baseExists,
    ...(migrationChanges ? { migrationChanges } : {}),
    ...(all ? { branchChanges: all.filter((c) => !c.path.startsWith('.ronda/')).length } : {}),
    uncommitted: pending,
    migrationFiles,
    ...(ap ? { applied: ap } : {}),
    newMigrationSql,
  };
}

export async function runConsertoProvar(ctx: Ctx, opts: { dia?: string }, deps: ConsertoDeps = {}, out: (t: string) => void = console.log, err: (t: string) => void = console.error): Promise<number> {
  const now = deps.now ?? (() => new Date());
  const dia = opts.dia ?? localDate(now());
  if (!DIA.test(dia)) throw new UsageError(`--dia "${dia}": use AAAA-MM-DD.`);
  const file = fixFile(ctx, dia);
  if (!existsSync(file)) {
    err(`Não achei a prova do conserto: ${file}. Rode antes: conserto refazer [F-NNN ...].`);
    return EXIT_ROUND_REFUSED;
  }
  const perfil = perfilOuPadrao(ctx);
  const facts = await fixCodeFacts(ctx, perfil, deps.applied ?? (() => appliedVersions(ctx)));
  const code = checkFixCode(facts);
  const contas = Object.keys(ctx.cenario().contas);
  const notBefore = code.meta.commitDate ? new Date(code.meta.commitDate).toISOString() : undefined;

  return withLock(
    STATE_LOCK,
    () => {
      const findings = loadFindingStates(ctx.dirs.achados);
      const check = checkFixRound(readFileSync(file, 'utf8'), {
        findings,
        inspections: loadInspections(ctx.dirs.inspecoes),
        contas,
        evidence: (area, id) => readEvidence(area, id, ctx.dirs.evidencias),
        ...(notBefore ? { notBefore } : {}),
      });
      const problems = [...code.problems, ...check.problems];
      if (problems.length || !check.round) {
        err(`Prova do conserto recusada (${problems.length} problema(s)); nada foi gravado:`);
        for (const p of problems) err(`  - ${p}`);
        return EXIT_ROUND_REFUSED;
      }
      const date = now().toISOString();
      const recordFile = join(ctx.dirs.consertos, dia, `${date.slice(0, 19).replace(/[:T]/g, '-')}-prova.json`);
      const record = relative(ctx.projeto.dadosDir, recordFile).split(/[\\/]/).join('/');
      const { commitDate: _c, ...meta } = code.meta;
      const applied = applyFixProof(findings, check, { ...meta, record }, date);
      saveFindingStates(applied.findings, ctx.dirs.achados);
      writeFileSync(
        recordFile,
        `${JSON.stringify(
          {
            date,
            level: perfil.automacao,
            ...meta,
            scope: check.round.scope,
            corrected: applied.corrected,
            notFixed: applied.notFixed,
            regressed: check.regressed.map((r) => ({ area: r.area, target: r.target, attacker: r.attacker, verdict: r.verdict, why: r.why })),
            notes: code.notes,
            fixes: check.round.fixes,
            regression: check.round.regression,
          },
          null,
          2,
        )}\n`,
        'utf8',
      );

      const onde = [meta.branch ? `branch ${meta.branch}` : '', meta.commit ? `commit ${meta.commit}` : ''].filter(Boolean).join(', ');
      out(`Prova do conserto gravada: ${recordFile}${onde ? ` (${onde})` : ''}`);
      for (const n of code.notes) out(`  Nota: ${n}`);
      if (check.regressed.length) {
        out(`  REGRESSÃO: ${check.regressed.map((r) => `${r.target} (${r.attacker}, ${r.verdict})`).join(', ')}. Nenhum achado virou corrigido: o conserto quebrou o que já estava protegido.`);
      }
      if (applied.corrected.length) out(`  Corrigido (provado, falta entrar no ar): ${applied.corrected.join(', ')}. ${check.regressionCount} prova(s) protegido refeita(s) sem regressão.`);
      for (const id of applied.notFixed) {
        const fx = check.round.fixes.find((x) => x.finding === id);
        if (!check.regressed.length) out(`  NÃO FECHOU: ${id} (${fx?.verdict}): ${fx?.why}`);
      }
      if (applied.notFixed.length) return EXIT_FIX_INCOMPLETE;
      const nivel = perfil.automacao;
      out(
        nivel >= 3
          ? `  Nível ${nivel}: suba a branch e abra a PR em rascunho contra a ${perfil.conserto.base} (nunca mescle).`
          : nivel === 2
            ? `  Nível 2: a branch fica local; a pessoa revisa, sobe e mescla. O achado fecha no reteste depois que o conserto entrar na ${perfil.conserto.base}.`
            : '  Nível 1: o conserto foi aplicado pela pessoa; o Ronda só provou.',
      );
      return 0;
    },
    { dir: ctx.dirs.travas, what: 'provar o conserto' },
  ) as number;
}

export type { FixRound };
