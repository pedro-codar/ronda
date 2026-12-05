// `ronda lab subir|situacao|parar|reteste`: o laboratório do ar (src/laboratorio.ts).
//
//   subir     descobre o commit que está no ar (o perfil, ou --commit), tira o código dele para uma pasta
//             temporária, sobe um 2º Supabase local nela (project_id e portas próprios), cria o cenário de hoje
//             e confere. Depois disso, todo comando com --lab fala com ele.
//   situacao  o que está no laboratório, se está de pé, se o ar andou desde que ele subiu, e os achados no ar
//   parar     derruba só o Supabase da cópia (pelo project_id dela, nunca o do desenvolvimento), apaga a cópia e
//             o que era do laboratório (logins, contas novas, varredura); as evidências ficam
//   reteste   refaz contra o ar a prova de cada achado (o controle, o ataque e o desfazer da rodada em que ele
//             vazou) e escreve o rascunho da rodada do ar de cada área para o Claude julgar e fechar com
//             "fechar --lab"
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { baseName, loadFindingStates, loadInspections, type FindingState, type Inspection, type InspectionResult } from '../achados.ts';
import { notReplayable, signal } from '../conserto.ts';
import { abrirContexto, type Contexto } from '../contexto.ts';
import { pedidoNaPista } from '../pista.ts';
import { localDate, readEvidence, type Evidence } from '../evidencia.ts';
import {
  arquivoDoEstado,
  cauda,
  commitDoAr,
  ehCopiaDoLab,
  executar,
  gravarEstadoDoLab,
  labDePe,
  lerEstadoDoLab,
  pastaDaCopia,
  pastaDoLab,
  portaOcupada,
  prepararConfig,
  projectIdDoLab,
  restosNoDocker,
  SERVICOS_FORA_DO_LAB,
  tirarCodigo,
  type EstadoDoLab,
  type Executor,
} from '../laboratorio.ts';
import { writeFileAtomic } from '../lock.ts';
import { prepararCodigo, type CodigoLido } from '../producao.ts';
import { carregarPerfil, type Perfil } from '../perfil-projeto.ts';
import { abrirProjeto, ConfigError, type Projeto } from '../projeto.ts';
import { OUTSIDE_CATALOG, ROUND_FILE } from '../rodada.ts';
import { runCenarioCriar, conferir } from './cenario.ts';
import { canalProvocadoPor, ehDoCanal, refazedorDoCanal, sendCanal, type CanalFeito, type CanalInput } from './canal.ts';
import { sendReq, type ReqInput } from './req.ts';
import { UsageError } from './uso.ts';

export interface LabDeps {
  exec?: Executor;
  ocupada?: (porta: number) => Promise<boolean>;
  /** Cria e confere o cenário no laboratório (nos testes, troca-se). */
  cenario?: (raiz: string) => Promise<{ ok: boolean; nota: string }>;
  agora?: () => Date;
  /** O código da produção (nos testes, troca-se; sem isto, src/producao.ts com fetch). */
  producao?: (dev: Projeto) => CodigoLido;
}

/**
 * Quando o perfil não sabe o que está no ar (no_ar "desconhecido"), o laboratório sobe a branch de produção que o
 * Ronda descobriu sozinho (src/producao.ts), depois do fetch. Com o perfil dizendo, vale o perfil.
 */
function doAr(dev: Projeto, noAr: Perfil['no_ar'], deps: LabDeps): { commit?: string; origem?: string } {
  if (noAr.fonte !== 'desconhecido') return {};
  const c = (deps.producao ?? ((p: Projeto) => prepararCodigo(p)))(dev);
  if (c.origem !== 'producao' || !c.commit) return {};
  return { commit: c.commit, origem: `a branch de produção ${c.remoto}/${c.branch} (${c.evidencia})` };
}

/** Quanto o `supabase start` do laboratório pode demorar (a primeira vez baixa imagens). */
const TEMPO_DO_START = 20 * 60_000;

/** O que o laboratório grava em .ronda/dados/laboratorio e o `lab parar` apaga (as evidências ficam). */
const DO_LABORATORIO = ['sessoes.json', 'contas-novas.json', 'arquivos-enviados.json', 'exclusivo.json', 'descoberta.json', 'varredura', 'pistas'];

function perfilComLab(dev: Projeto): Perfil {
  const perfil = carregarPerfil(dev);
  if (!perfil.laboratorio.usar) {
    throw new ConfigError(
      'o perfil diz que este projeto não usa o laboratório do ar ("laboratorio.usar" é false ou não está no perfil). ' +
        'Para usar, ponha no perfil.json "laboratorio": { "usar": true, "deslocamento": 1000 } (o "iniciar" pergunta isso) e rode "perfil conferir".',
    );
  }
  return perfil;
}

async function cenarioNoLab(raiz: string): Promise<{ ok: boolean; nota: string }> {
  const ctx = abrirContexto(raiz, undefined, { lab: true });
  const linhas: string[] = [];
  try {
    await runCenarioCriar(ctx, (t) => linhas.push(t));
  } catch (err) {
    return { ok: false, nota: `o cenário não foi criado no laboratório: ${(err as Error).message.split('\n')[0]} (o código do ar pode não ter uma tabela que o cenário de hoje usa)` };
  }
  const r = await conferir(ctx);
  const contas = r.contas.filter((c) => !c.ok).map((c) => c.apelido);
  const canarios = r.canarios.filter((k) => !k.ok).map((k) => k.tabela);
  if (!contas.length && !canarios.length) return { ok: true, nota: `cenário criado e conferido: ${r.contas.length} contas entram, ${r.canarios.length} canários lidos pela dona` };
  return {
    ok: false,
    nota: `cenário criado, mas a conferência falhou${contas.length ? `; não entram: ${contas.join(', ')}` : ''}${canarios.length ? `; a dona não lê o canário de: ${canarios.join(', ')}` : ''} (sem o controle positivo, nada no ar prova "protegido" nessas tabelas)`,
  };
}

const descreverPortas = (p: EstadoDoLab['portas']) => `API ${p.api}, banco ${p.db}, e-mail ${p.email}`;

export async function runLabSubir(raiz: string | undefined, opts: { commit?: string }, deps: LabDeps = {}, out: (t: string) => void = console.log): Promise<number> {
  const exec = deps.exec ?? executar;
  const ocupada = deps.ocupada ?? portaOcupada;
  const agora = deps.agora ?? (() => new Date());
  const dev = abrirProjeto(raiz);
  const perfil = perfilComLab(dev);
  const ar = commitDoAr(dev.raiz, perfil.no_ar, opts.commit ? { commit: opts.commit } : doAr(dev, perfil.no_ar, deps));
  const projectId = projectIdDoLab(dev, perfil.laboratorio);

  const antes = lerEstadoDoLab(dev);
  if (antes && antes.commit !== ar.commit) {
    throw new UsageError(`o laboratório está com o commit ${antes.curto} (${antes.origem}), e o ar agora é ${ar.curto} (${ar.origem}). Rode "lab parar" e "lab subir" de novo.`);
  }
  if (antes && labDePe(antes, exec)) {
    out(`O laboratório já está de pé com o commit ${antes.curto} (${antes.origem}), em ${descreverPortas(antes.portas)}.`);
    out(`Use --lab nos comandos (req, varredura, mapa, cenario, token, fechar). Para derrubar: lab parar.`);
    return 0;
  }

  // A cópia do código: sempre nova (a de antes, se sobrou, é apagada).
  const pasta = antes?.pasta ?? pastaDaCopia(dev, projectId);
  if (!ehCopiaDoLab(pasta)) throw new ConfigError(`a pasta da cópia (${pasta}) não está no temporário do laboratório: recusado.`);
  rmSync(pasta, { recursive: true, force: true });
  const codigo = join(pasta, 'codigo');
  tirarCodigo(dev.raiz, ar.commit, codigo, join(pasta, 'indice-git'));
  const { portas, todas } = prepararConfig(codigo, { projectId, deslocamento: perfil.laboratorio.deslocamento });
  const doDev = new Set(Object.values(dev.portas));
  const repetidas = todas.filter((p) => doDev.has(p));
  if (repetidas.length) throw new ConfigError(`o laboratório cairia em porta do desenvolvimento (${repetidas.join(', ')}): mude "laboratorio.deslocamento" no perfil.`);
  const ocupadas: number[] = [];
  for (const p of todas) if (await ocupada(p)) ocupadas.push(p);
  if (ocupadas.length) {
    rmSync(pasta, { recursive: true, force: true });
    throw new ConfigError(`as portas ${ocupadas.join(', ')} já estão em uso nesta máquina: mude "laboratorio.deslocamento" no perfil (hoje ${perfil.laboratorio.deslocamento}) ou derrube o que está nelas.`);
  }

  const estado: EstadoDoLab = {
    versao: 1,
    commit: ar.commit,
    curto: ar.curto,
    origem: ar.origem,
    dataDoCommit: ar.data,
    subiuEm: agora().toISOString(),
    projectId,
    ...(dev.projectId ? { projectIdDoDev: dev.projectId } : {}),
    portas,
    codigo,
    pasta,
  };
  // Gravado antes do start: se ele falhar no meio, o "lab parar" ainda sabe o que limpar.
  gravarEstadoDoLab(dev, estado);
  out(`O ar é o commit ${ar.curto} (${ar.origem}${ar.data ? `, de ${ar.data.slice(0, 10)}` : ''}). Código tirado para ${codigo}.`);
  out(`Subindo o laboratório (project_id ${projectId}; ${descreverPortas(portas)}). Pode levar alguns minutos.`);
  const start = exec('supabase', ['start', '--workdir', codigo, '-x', SERVICOS_FORA_DO_LAB.join(',')], TEMPO_DO_START);
  if (!start.ok) {
    out(`O supabase start do laboratório falhou:\n${cauda(start.texto)}`);
    out('Para limpar o que ficou: lab parar.');
    return 1;
  }
  const cenario = await (deps.cenario ?? cenarioNoLab)(dev.raiz);
  gravarEstadoDoLab(dev, { ...estado, cenario });
  out(`Laboratório de pé com o código do ar (${ar.curto}). As migrations são as daquele commit; os dados, só o cenário de teste.`);
  out(`${cenario.ok ? 'Cenário' : 'ATENÇÃO, cenário'}: ${cenario.nota}.`);
  out('Agora, com --lab: mapa, varredura, req, achado, fechar (e "lab reteste" para refazer contra o ar a prova dos achados). Para derrubar: lab parar.');
  return cenario.ok ? 0 : 1;
}

export interface ResumoNoAr {
  vazou: FindingState[];
  protegido: FindingState[];
  semTeste: FindingState[];
}

/** Os achados (menos os aceitos) pelo que a última rodada do ar disse. */
export function resumoNoAr(findings: readonly FindingState[]): ResumoNoAr {
  const vivos = findings.filter((f) => f.status !== 'aceito');
  return {
    vazou: vivos.filter((f) => f.live?.verdict === 'vazou'),
    protegido: vivos.filter((f) => f.live?.verdict === 'protegido'),
    semTeste: vivos.filter((f) => !f.live),
  };
}

export function runLabSituacao(raiz: string | undefined, deps: LabDeps = {}, out: (t: string) => void = console.log): number {
  const exec = deps.exec ?? executar;
  const dev = abrirProjeto(raiz);
  const estado = lerEstadoDoLab(dev);
  const perfil = carregarPerfil(dev);
  if (!perfil.laboratorio.usar) out('O perfil diz que este projeto não usa o laboratório do ar ("laboratorio.usar": false).');
  let arAgora: string | undefined;
  try {
    const ar = commitDoAr(dev.raiz, perfil.no_ar);
    arAgora = `${ar.curto} (${ar.origem})`;
    if (estado && ar.commit !== estado.commit) out(`O AR ANDOU: o perfil diz que o ar agora é ${ar.curto} (${ar.origem}), e o laboratório está com ${estado.curto}. Rode "lab parar" e "lab subir".`);
  } catch (err) {
    out(`O que está no ar agora: não sei (${(err as Error).message}).`);
  }
  if (!estado) {
    out(`O laboratório não está de pé.${arAgora ? ` O ar é ${arAgora}.` : ''} Para subir: lab subir.`);
  } else {
    const dePe = labDePe(estado, exec);
    out(`Laboratório: commit ${estado.curto} (${estado.origem}${estado.dataDoCommit ? `, de ${estado.dataDoCommit.slice(0, 10)}` : ''}), subiu em ${estado.subiuEm.slice(0, 16).replace('T', ' ')}.`);
    out(`  ${dePe ? 'De pé' : 'PARADO (o Supabase da cópia não responde: "lab subir" sobe de novo, "lab parar" limpa)'}: project_id ${estado.projectId}; ${descreverPortas(estado.portas)}.`);
    out(`  Cópia do código: ${estado.codigo}`);
    if (estado.cenario) out(`  Cenário: ${estado.cenario.nota}.`);
  }
  const r = resumoNoAr(loadFindingStates(join(dev.dadosDir, 'achados.json')));
  const lista = (fs: FindingState[]) => fs.map((f) => `${f.id} ${f.target} (${f.status}${f.live ? `, ${f.live.commit}` : ''})`).join('; ');
  out(`Achados no ar: ${r.vazou.length} vazam, ${r.protegido.length} o ar recusa, ${r.semTeste.length} nunca testados no ar.`);
  if (r.vazou.length) out(`  No ar: ${lista(r.vazou)}`);
  if (r.protegido.length) out(`  Fora do ar: ${lista(r.protegido)}`);
  if (r.semTeste.length) out(`  Sem teste no ar: ${lista(r.semTeste)}${estado ? ' (lab reteste refaz a prova deles contra o ar)' : ''}`);
  return 0;
}

export function runLabParar(raiz: string | undefined, deps: LabDeps = {}, out: (t: string) => void = console.log): number {
  const exec = deps.exec ?? executar;
  const dev = abrirProjeto(raiz);
  const estado = lerEstadoDoLab(dev);
  if (!estado) {
    out('Não há laboratório de pé neste projeto (nada em .ronda/dados/laboratorio/estado.json).');
    return 0;
  }
  // As travas: nunca o project_id do desenvolvimento, e a pasta só se for uma cópia do laboratório.
  if (estado.projectId === dev.projectId || (estado.projectIdDoDev && estado.projectId === estado.projectIdDoDev)) {
    throw new ConfigError(`o estado do laboratório aponta para o project_id do desenvolvimento (${estado.projectId}): recusado. Apague ${arquivoDoEstado(dev)} à mão.`);
  }
  if (!ehCopiaDoLab(estado.pasta)) throw new ConfigError(`a pasta do laboratório (${estado.pasta}) não está no temporário do Ronda: recusado.`);
  const config = join(estado.codigo, 'supabase', 'config.toml');
  if (existsSync(config) && !readFileSync(config, 'utf8').includes(`project_id = "${estado.projectId}"`)) {
    throw new ConfigError(`o config.toml da cópia não diz project_id "${estado.projectId}": recusado (confira a pasta ${estado.codigo}).`);
  }
  const stop = existsSync(config)
    ? exec('supabase', ['stop', '--workdir', estado.codigo, '--no-backup'], 10 * 60_000)
    : exec('supabase', ['stop', '--project-id', estado.projectId, '--no-backup'], 10 * 60_000);
  const restos = restosNoDocker(estado.projectId, exec);
  if (!stop.ok && (!restos || restos.conteineres.length || restos.volumes.length)) {
    out(`O supabase stop do laboratório falhou:\n${cauda(stop.texto)}`);
    out('Nada foi apagado. Confira o Docker e rode "lab parar" de novo.');
    return 1;
  }
  if (restos && (restos.conteineres.length || restos.volumes.length)) {
    out(`Ficou no Docker do laboratório (${estado.projectId}): ${[...restos.conteineres, ...restos.volumes].join(', ')}. Rode "lab parar" de novo.`);
    return 1;
  }
  rmSync(estado.pasta, { recursive: true, force: true });
  const pasta = pastaDoLab(dev);
  for (const nome of DO_LABORATORIO) rmSync(join(pasta, nome), { recursive: true, force: true });
  rmSync(arquivoDoEstado(dev), { force: true });
  out(`Laboratório derrubado: o Supabase ${estado.projectId} parou${restos ? ', sem contêiner nem volume no Docker' : ' (sem Docker para conferir os restos)'}; a cópia do código (${estado.pasta}) e os logins dele foram apagados.`);
  out(`O Supabase de desenvolvimento (${dev.projectId ?? dev.raiz}) não foi tocado. As evidências do ar ficam em ${join(pasta, 'evidencias')}.`);
  return 0;
}

// ---------------------------------------------------------------------------------------------------------
// O reteste contra o ar.

/** A prova do achado: o vazou mais novo com o mesmo alvo e o mesmo atacante, e de onde são as evidências. */
export function provaDoAchado(f: Pick<FindingState, 'area' | 'target' | 'attacker'>, inspections: readonly Inspection[]): { r: InspectionResult; live: boolean } | undefined {
  for (const i of [...inspections].sort((a, b) => b.date.localeCompare(a.date))) {
    if (i.area !== f.area) continue;
    const r = [...(i.results ?? [])].reverse().find((x) => x.verdict === 'vazou' && baseName(x.target) === f.target && x.attacker === f.attacker && x.attack);
    if (r) return { r, live: Boolean(i.live) };
  }
  return undefined;
}

export type Enviar = (input: ReqInput) => Promise<{ id: string; ev: Omit<Evidence, 'id'> }>;

interface ResultadoDoRascunho {
  achado: string;
  target: string;
  class: string;
  kind?: string;
  attacker: string;
  owner?: string;
  verdict: '';
  proof?: string;
  control?: string;
  attack?: string;
  undo?: string;
  why: '';
  sinais: string[];
}

const headersOf = (ev: Evidence) => Object.entries(ev.request.headers ?? {}).map(([k, v]) => `${k}: ${v}`);

export async function runLabReteste(
  ctx: Contexto,
  ids: readonly string[],
  opts: { classIds: readonly string[]; enviar?: Enviar; canal?: (input: CanalInput) => Promise<CanalFeito>; agora?: () => Date },
  out: (t: string) => void = console.log,
): Promise<number> {
  if (!ctx.lab) throw new UsageError('o reteste é contra o laboratório: lab reteste [F-NNN ...].');
  const enviar: Enviar = opts.enviar ?? (async (input) => sendReq(ctx, input));
  const canal = refazedorDoCanal(opts.canal ?? ((input) => sendCanal(ctx, input)));
  const dia = localDate((opts.agora ?? (() => new Date()))());
  for (const id of ids) if (!/^F-\d{3,}$/.test(id)) throw new UsageError(`"${id}" não é um achado (F-NNN).`);
  const findings = loadFindingStates(ctx.dirs.achados);
  const faltam = ids.filter((id) => !findings.some((f) => f.id === id));
  if (faltam.length) throw new UsageError(`não estão no achados.json: ${faltam.join(', ')}.`);
  const escolhidos = ids.length ? findings.filter((f) => ids.includes(f.id)) : findings.filter((f) => f.status !== 'aceito');
  if (!escolhidos.length) throw new UsageError('nenhum achado para refazer contra o ar.');
  const inspections = loadInspections(ctx.dirs.inspecoes);
  const devEvid = join(ctx.lab.dev.dadosDir, 'evidencias');
  const manual: string[] = [];
  const porArea = new Map<string, ResultadoDoRascunho[]>();

  for (const f of escolhidos) {
    const prova = provaDoAchado(f, inspections);
    if (!prova) {
      manual.push(`${f.id} (${f.target}): sem a prova original numa rodada fechada; prove contra o ar pelo req --lab`);
      continue;
    }
    const { r } = prova;
    const raizDaProva = prova.live ? ctx.dirs.evidencias : devEvid;
    const ordem: Array<['control' | 'attack' | 'undo', string]> =
      r.proof === 'escrita' ? [['attack', 'ataque'], ['control', 'controle'], ['undo', 'desfazer']] : [['control', 'controle'], ['attack', 'ataque'], ['undo', 'desfazer']];
    const novo: ResultadoDoRascunho = {
      achado: f.id,
      target: r.target,
      class: r.class,
      ...(r.kind ? { kind: r.kind } : {}),
      attacker: r.attacker,
      verdict: '',
      ...(r.proof ? { proof: r.proof } : {}),
      why: '',
      sinais: [],
    };
    const owner = (r as InspectionResult & { owner?: string }).owner;
    if (owner) novo.owner = owner;
    let falhou = false;
    for (const [k, papel] of ordem) {
      const id = r[k];
      if (!id) continue;
      const antes = readEvidence(f.area, id, raizDaProva);
      if (!antes) {
        manual.push(`${f.id} ${papel}: a evidência ${id} não está mais na pasta; refaça pelo req --lab e ponha o id no rascunho`);
        falhou = true;
        continue;
      }
      // O Realtime: o canal inteiro se refaz numa janela só; a requisição que o provocou sai dele.
      const provocou = canalProvocadoPor(id, [r.control, r.attack, r.undo].filter((x): x is string => Boolean(x)).map((x) => readEvidence(f.area, x, raizDaProva)));
      if (ehDoCanal(antes) || provocou) {
        try {
          const { id: novoId, ev } = provocou ? await canal.provocacao(f.area, provocou, `ar ${f.id} ${papel}`) : await canal.ouvinte(f.area, antes, `ar ${f.id} ${papel}`);
          novo[k] = novoId;
          novo.sinais.push(signal(papel, antes, { id: novoId, ...ev } as Evidence));
        } catch (err) {
          manual.push(`${f.id} ${papel}: não deu para refazer o canal de ${id} contra o ar (${(err as Error).message.split(/\r?\n/)[0]}); refaça pelo canal --lab`);
          falhou = true;
        }
        continue;
      }
      const porque = notReplayable(antes);
      if (porque) {
        manual.push(`${f.id} ${papel}: ${id} ${porque}; refaça pelo req --lab e ponha o id no rascunho`);
        falhou = true;
        continue;
      }
      try {
        const pedido = pedidoNaPista(ctx.lab?.dev ?? ctx.projeto, antes.pista, ctx.pista ?? 1, antes.request);
        const { id: novoId, ev } = await enviar({
          area: f.area,
          como: antes.como,
          method: antes.request.method,
          path: pedido.path,
          ...(pedido.body !== undefined ? { body: pedido.body } : {}),
          ...(pedido.headers ? { headers: headersOf({ ...antes, request: pedido }) } : {}),
          ...(antes.repeat ? { repetir: antes.repeat.times, ...(antes.repeat.parallel ? { paralelo: true } : {}) } : {}),
          rotulo: `ar ${f.id} ${papel}`,
        });
        novo[k] = novoId;
        novo.sinais.push(signal(papel, antes, { id: novoId, ...ev } as Evidence));
      } catch (err) {
        manual.push(`${f.id} ${papel}: não deu para refazer ${id} contra o ar (${(err as Error).message.split('\n')[0]})`);
        falhou = true;
      }
    }
    if (!falhou || novo.attack) porArea.set(f.area, [...(porArea.get(f.area) ?? []), novo]);
    out(`${f.id} ${f.target} (${f.attacker}): ${novo.sinais.join(' · ') || 'nada refeito'}`);
  }

  for (const [area, resultados] of porArea) {
    const arquivo = join(ctx.dirs.evidencias, area, dia, ROUND_FILE);
    const nova = rascunhoDaRodada(arquivo, area, dia, ctx.lab.estado.curto, resultados, opts.classIds);
    if (nova === undefined) {
      out(`  ${arquivo} já existe e não é JSON válido: acrescente à mão os resultados acima.`);
      continue;
    }
    mkdirSync(join(ctx.dirs.evidencias, area, dia), { recursive: true });
    writeFileAtomic(arquivo, `${JSON.stringify(nova, null, 2)}\n`);
    out(`Rascunho da rodada do ar (${area}): ${arquivo}`);
  }
  if (manual.length) {
    out('Refaça à mão (req --lab) e ponha o id no rascunho:');
    for (const m of manual) out(`  - ${m}`);
  }
  out(
    'Agora julgue cada resultado pelo juiz (verdict vazou ou protegido, e o why), escreva o relatório que o rascunho cita ' +
      'em .ronda/dados/relatorios/ e rode "fechar --lab --area <área>". O fechar grava o "no ar" de cada achado; o estado do código não muda.',
  );
  return manual.length ? 1 : 0;
}

/** Junta os resultados novos ao `_rodada.json` do ar do dia (cria, se não existe). undefined: o que existe está estragado. */
export function rascunhoDaRodada(
  arquivo: string,
  area: string,
  dia: string,
  commit: string,
  resultados: readonly ResultadoDoRascunho[],
  classIds: readonly string[],
): Record<string, unknown> | undefined {
  let atual: { results?: Array<Record<string, unknown>>; coverage?: Array<Record<string, unknown>> } & Record<string, unknown>;
  if (existsSync(arquivo)) {
    try {
      atual = JSON.parse(readFileSync(arquivo, 'utf8')) as typeof atual;
    } catch {
      return undefined;
    }
  } else {
    atual = { scope: `reteste dos achados da área ${area} contra o ar (commit ${commit})`, report: `${dia}-ar-${area}.md`, results: [], coverage: [], doubts: [] };
  }
  const results = Array.isArray(atual.results) ? atual.results : [];
  for (const r of resultados) {
    const i = results.findIndex((x) => x.achado === r.achado || (x.target === r.target && x.attacker === r.attacker && x.verdict === ''));
    if (i >= 0) results[i] = { ...r };
    else results.push({ ...r });
  }
  const coverage = Array.isArray(atual.coverage) ? atual.coverage : [];
  const vistas = new Set([...results.map((r) => r.class), ...coverage.map((c) => c.class)]);
  for (const id of classIds) if (!vistas.has(id)) coverage.push({ class: id, status: 'fora do recorte', why: 'reteste dos achados contra o ar; a classe não tem achado nesta área' });
  if (!coverage.some((c) => c.class === OUTSIDE_CATALOG)) coverage.push({ class: OUTSIDE_CATALOG, status: 'fora do recorte', why: 'reteste dos achados contra o ar: a busca fora do catálogo é da inspeção' });
  return { ...atual, results, coverage };
}
