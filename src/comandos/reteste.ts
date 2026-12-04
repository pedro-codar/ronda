// `ronda reteste [F-NNN ...]`: refaz a prova dos achados no Supabase de desenvolvimento, para fechar o que foi
// consertado FORA do roteiro do Ronda (por um card, pela sessão de um colega, numa PR, à mão), sem o
// `conserto refazer` antes.
//
// Para cada achado, o controle, o ataque e o desfazer da rodada em que ele vazou, pela mesma conta e a mesma
// requisição; e toda prova `protegido` que vale hoje (de todas as áreas: a regressão). Escreve o rascunho
// .ronda/dados/evidencias/<área>/<dia>/_reteste.json, um por área, com os resultados em branco para o Claude
// julgar pelo juiz (os da regressão com as respostas idênticas às de antes já vêm protegido). Depois: o
// relatório que o rascunho cita e `fechar --area <área> --reteste`, que faz o reteste de sempre (fecha o que
// agora é recusado; o vazou da regressão precisa de achado).
//
// O rascunho fica fora do _rodada.json da inspeção: o reteste no mesmo dia da inspeção não mistura o vazou de
// antes com o protegido de agora.
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { baseName, loadFindingStates, loadInspections, type FindingState, type InspectionResult } from '../achados.ts';
import { notReplayable, originalProof, sameResponse, signal } from '../conserto.ts';
import { passosDeAntes } from '../brief.ts';
import type { Contexto } from '../contexto.ts';
import { localDate, readEvidence, type Evidence } from '../evidencia.ts';
import { writeFileAtomic } from '../lock.ts';
import { OUTSIDE_CATALOG } from '../rodada.ts';
import { pedidoNaPista } from '../pista.ts';
import { sendReq, type ReqInput } from './req.ts';
import { UsageError } from './uso.ts';

/** O rascunho do reteste, na pasta das evidências do dia da área (o `fechar --reteste` lê). */
export const RETEST_FILE = '_reteste.json';

export type Enviar = (input: ReqInput) => Promise<{ id: string; ev: Omit<Evidence, 'id'> }>;

type Ctx = Pick<Contexto, 'projeto' | 'dirs' | 'cenario'>;

interface ResultadoDoReteste {
  /** O achado retestado; sem ele, é uma prova protegido refeita (a regressão). */
  achado?: string;
  regressao?: true;
  target: string;
  class: string;
  kind?: string;
  attacker: string;
  owner?: string;
  verdict: string;
  proof?: string;
  control?: string;
  attack?: string;
  undo?: string;
  why: string;
  sinais: string[];
  /** Os passos de antes do ataque (as escritas do atacante que a prova cita): refazer antes de julgar. */
  passos?: string[];
}

const headersOf = (ev: Evidence) => Object.entries(ev.request.headers ?? {}).map(([k, v]) => `${k}: ${v}`);

/** As provas protegido que valem hoje (o resultado mais novo de cada área, alvo e atacante), sem os pares dados. */
export function protegidosVigentes(inspections: ReturnType<typeof loadInspections>, fora: ReadonlyArray<Pick<FindingState, 'area' | 'target' | 'attacker'>>): Array<{ area: string; r: InspectionResult }> {
  const chave = (area: string, target: string, attacker: string) => `${area}\u0000${baseName(target)}\u0000${attacker}`;
  const ultimo = new Map<string, { area: string; r: InspectionResult }>();
  for (const i of [...inspections].sort((a, b) => a.date.localeCompare(b.date))) {
    if (i.live) continue;
    for (const r of i.results ?? []) if (r.verdict === 'vazou' || r.verdict === 'protegido') ultimo.set(chave(i.area, r.target, r.attacker), { area: i.area, r });
  }
  const pular = new Set(fora.map((f) => chave(f.area, f.target, f.attacker)));
  return [...ultimo.entries()].filter(([k, { r }]) => !pular.has(k) && r.verdict === 'protegido' && r.attack).map(([, v]) => v);
}

export async function runReteste(ctx: Ctx, ids: readonly string[], opts: { classIds: readonly string[]; enviar?: Enviar; agora?: () => Date; semRegressao?: boolean }, out: (t: string) => void = console.log): Promise<number> {
  const enviar: Enviar = opts.enviar ?? (async (input) => sendReq(ctx as Contexto, input));
  const dia = localDate((opts.agora ?? (() => new Date()))());
  for (const id of ids) if (!/^F-\d{3,}$/.test(id)) throw new UsageError(`"${id}" não é um achado (F-NNN).`);
  const findings = loadFindingStates(ctx.dirs.achados);
  const faltam = ids.filter((id) => !findings.some((f) => f.id === id));
  if (faltam.length) throw new UsageError(`não estão no achados.json: ${faltam.join(', ')}.`);
  const escolhidos = ids.length ? findings.filter((f) => ids.includes(f.id)) : findings.filter((f) => f.status === 'aberto' || f.status === 'corrigido');
  if (!escolhidos.length) throw new UsageError('nenhum achado aberto para retestar (passe os F-NNN).');
  const aceitos = escolhidos.filter((f) => f.status === 'aceito');
  if (aceitos.length) throw new UsageError(`${aceitos.map((f) => f.id).join(', ')} está aceito: o reteste não muda achado aceito.`);
  const inspections = loadInspections(ctx.dirs.inspecoes);
  const manual: string[] = [];
  const atencao: string[] = [];
  const auth: string[] = [];
  const porArea = new Map<string, ResultadoDoReteste[]>();

  const refazer = async (area: string, rotulo: string, id: string): Promise<{ antes?: Evidence; depois?: Evidence }> => {
    const antes = readEvidence(area, id, ctx.dirs.evidencias);
    if (!antes) {
      manual.push(`${rotulo}: a evidência ${id} não está mais na área ${area}; refaça pelo req e ponha o id no rascunho`);
      return {};
    }
    const porque = notReplayable(antes);
    if (porque) {
      manual.push(`${rotulo}: ${id} ${porque}; refaça pelo req e ponha o id no rascunho`);
      return { antes };
    }
    try {
      // A prova de outra pista é refeita na pista 1, como no conserto: os ids, os e-mails e os canários viram os da 1.
      const pedido = pedidoNaPista(ctx.projeto, antes.pista, 1, antes.request);
      const { id: novo, ev } = await enviar({
        area,
        como: antes.como,
        method: antes.request.method,
        path: pedido.path,
        ...(pedido.body !== undefined ? { body: pedido.body } : {}),
        ...(pedido.headers ? { headers: headersOf({ ...antes, request: pedido }) } : {}),
        ...(antes.repeat ? { repetir: antes.repeat.times, ...(antes.repeat.parallel ? { paralelo: true } : {}) } : {}),
        rotulo,
      });
      const depois = { id: novo, ...ev } as Evidence;
      if (depois.writes && depois.response.status < 300 && / ataque$/.test(rotulo)) atencao.push(`${rotulo} (${novo}) escreveu com HTTP ${depois.response.status}: se a escrita passou, o furo continua; desfaça pelo req como quem tem direito e confira`);
      return { antes, depois };
    } catch (err) {
      manual.push(`${rotulo}: não deu para refazer ${id} (${(err as Error).message.split('\n')[0]}); refaça pelo req`);
      return { antes };
    }
  };

  const base = (r: InspectionResult): Omit<ResultadoDoReteste, 'sinais' | 'verdict' | 'why'> => {
    const owner = (r as InspectionResult & { owner?: string }).owner;
    return { target: r.target, class: r.class || OUTSIDE_CATALOG, ...(r.kind ? { kind: r.kind } : {}), attacker: r.attacker, ...(owner ? { owner } : {}), ...(r.proof ? { proof: r.proof } : {}) };
  };

  // O lote (a prova de limite) por último, aqui e na regressão: as tentativas dele podem segurar o login das outras.
  const provas = escolhidos.map((f) => ({ f, r: originalProof(f, inspections) })).sort((x, y) => Number(x.r?.proof === 'limite') - Number(y.r?.proof === 'limite'));
  for (const { f, r } of provas) {
    if (!r) {
      manual.push(`${f.id} (${f.target}): sem a prova original numa rodada fechada; prove pelo req e ponha no rascunho`);
      continue;
    }
    const ordem: Array<['control' | 'attack' | 'undo', string]> =
      r.proof === 'escrita' ? [['attack', 'ataque'], ['control', 'controle'], ['undo', 'desfazer']] : [['control', 'controle'], ['attack', 'ataque'], ['undo', 'desfazer']];
    const novo: ResultadoDoReteste = { achado: f.id, ...base(r), verdict: '', why: '', sinais: [] };
    // O ataque em cadeia: sem os passos de antes (o atacante troca o próprio metadado, cadastra a conta), o
    // ataque refeito sozinho volta recusado mesmo sem conserto. O motor não os refaz: avisa e põe no rascunho.
    const passos = passosDeAntes(f, r, (area, id) => readEvidence(area, id, ctx.dirs.evidencias));
    if (passos.length) {
      novo.passos = passos.map((e) => e.id);
      manual.push(
        `${f.id}: o ataque dependia de passo(s) de antes do atacante (${passos.map((e) => `${e.id} ${e.request.method} ${e.request.path}`).join('; ')}). ` +
          'Refaça-os pelo req, refaça o ataque e ponha o id novo em "attack" (e desfaça os passos depois); o ataque refeito sem eles não prova que fechou',
      );
    }
    for (const [k, papel] of ordem) {
      const id = r[k];
      if (!id) continue;
      const { antes, depois } = await refazer(f.area, `reteste ${f.id} ${papel}`, id);
      if (depois) novo[k] = depois.id;
      if (antes) novo.sinais.push(signal(papel, antes, depois));
      // A prova do Auth refeita depende do estado da conta, que muda depois da inspeção (confirmada, senha fora da
      // política nova, tentativas contadas): a resposta diferente pode ser de outro caso, não do conserto.
      if (k === 'attack' && antes && antes.request.path.startsWith('/auth/v1/')) {
        auth.push(`${f.id} (${antes.request.method} ${antes.request.path.split('?')[0]})`);
      }
    }
    if (novo.attack) porArea.set(f.area, [...(porArea.get(f.area) ?? []), novo]);
    out(`${f.id} ${f.target} (${f.attacker}, área ${f.area}): ${novo.sinais.join(' · ') || 'nada refeito'}`);
  }

  let regressao = 0;
  let iguais = 0;
  if (!opts.semRegressao) {
    // O lote (a prova de limite) por último: as tentativas dele podem segurar o login das outras provas.
    const vigentes = protegidosVigentes(inspections, escolhidos).sort((x, y) => Number(x.r.proof === 'limite') - Number(y.r.proof === 'limite'));
    for (const { area, r } of vigentes) {
      const ordem: Array<['control' | 'attack', string]> = r.proof === 'escrita' ? [['attack', 'ataque'], ['control', 'controle']] : [['control', 'controle'], ['attack', 'ataque']];
      const novo: ResultadoDoReteste = { regressao: true, ...base(r), verdict: '', why: '', sinais: [] };
      let identico = true;
      for (const [k, papel] of ordem) {
        const id = r[k];
        if (!id) continue;
        const { antes, depois } = await refazer(area, `regressao ${baseName(r.target)} ${r.attacker} ${papel}`, id);
        if (depois) novo[k] = depois.id;
        if (antes) novo.sinais.push(signal(papel, antes, depois));
        if (!(antes && depois && sameResponse(antes, depois))) identico = false;
      }
      if (!novo.attack) continue;
      regressao++;
      if (identico) {
        iguais++;
        novo.verdict = 'protegido';
        novo.why = 'as respostas refeitas são idênticas às de quando foi julgado protegido';
      } else {
        out(`  regressão para julgar: ${baseName(r.target)} (${r.attacker}, área ${area}): ${novo.sinais.join(' · ')}`);
      }
      porArea.set(area, [...(porArea.get(area) ?? []), novo]);
    }
  }

  const arquivos: string[] = [];
  for (const [area, resultados] of porArea) {
    const arquivo = join(ctx.dirs.evidencias, area, dia, RETEST_FILE);
    const nova = rascunhoDoReteste(arquivo, area, dia, resultados, opts.classIds);
    if (nova === undefined) {
      out(`  ${arquivo} já existe e não é JSON válido: acrescente à mão os resultados acima.`);
      continue;
    }
    mkdirSync(join(ctx.dirs.evidencias, area, dia), { recursive: true });
    writeFileAtomic(arquivo, `${JSON.stringify(nova, null, 2)}\n`);
    arquivos.push(area);
    out(`Rascunho do reteste (${area}): ${arquivo}`);
  }
  if (!opts.semRegressao) out(`Regressão: ${regressao} prova(s) protegido refeita(s); ${iguais} com as respostas idênticas às de antes (já marcadas protegido); ${regressao - iguais} para julgar.`);
  for (const a of atencao) out(`ATENÇÃO: ${a}.`);
  if (auth.length) {
    out(
      `ATENÇÃO: a prova de ${auth.join(', ')} é do Auth, e a conta do pedido refeito pode não estar mais no mesmo caso ` +
        '(já confirmada, com a senha que a política nova recusa, com tentativas contadas). Antes de julgar, confira na ' +
        'resposta que o pedido chegou ao mesmo caso da inspeção; se não chegou, refaça pelo req com uma conta nova.',
    );
  }
  if (manual.length) {
    out('Refaça à mão (req) e ponha o id no rascunho:');
    for (const m of manual) out(`  - ${m}`);
  }
  if (arquivos.length) {
    out(
      `Agora julgue pelo juiz (JUIZ.md) cada resultado em branco (verdict vazou ou protegido, e o why), escreva o relatório que o rascunho cita em .ronda/dados/relatorios/ e rode, para cada área: ${arquivos.map((a) => `fechar --area ${a} --reteste`).join('; ')}. ` +
        'O fechar fecha o achado cujo ataque agora é recusado, se o código testado já está na base; o vazou na regressão precisa de achado.',
    );
  }
  return manual.length ? 1 : 0;
}

/** Junta os resultados novos ao `_reteste.json` do dia (cria, se não existe). undefined: o que existe está estragado. */
export function rascunhoDoReteste(arquivo: string, area: string, dia: string, resultados: readonly ResultadoDoReteste[], classIds: readonly string[]): Record<string, unknown> | undefined {
  let atual: { results?: Array<Record<string, unknown>>; coverage?: Array<Record<string, unknown>> } & Record<string, unknown>;
  if (existsSync(arquivo)) {
    try {
      atual = JSON.parse(readFileSync(arquivo, 'utf8')) as typeof atual;
    } catch {
      return undefined;
    }
  } else {
    atual = { scope: `reteste dos achados da área ${area} depois do conserto`, report: `${dia}-reteste-${area}.md`, results: [], coverage: [], doubts: [] };
  }
  const results = Array.isArray(atual.results) ? atual.results : [];
  for (const r of resultados) {
    const i = results.findIndex((x) => (r.achado ? x.achado === r.achado : !x.achado && x.target === r.target && x.attacker === r.attacker));
    if (i >= 0) results[i] = { ...r };
    else results.push({ ...r });
  }
  const coverage = Array.isArray(atual.coverage) ? atual.coverage : [];
  const vistas = new Set([...results.map((r) => r.class), ...coverage.map((c) => c.class)]);
  for (const id of classIds) if (!vistas.has(id)) coverage.push({ class: id, status: 'fora do recorte', why: 'reteste dos achados depois do conserto; a classe não tem achado retestado nesta área' });
  if (!coverage.some((c) => c.class === OUTSIDE_CATALOG)) coverage.push({ class: OUTSIDE_CATALOG, status: 'fora do recorte', why: 'reteste dos achados depois do conserto: a busca fora do catálogo é da inspeção' });
  return { ...atual, results, coverage };
}
