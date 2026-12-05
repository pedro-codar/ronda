// O que o painel da situação lê, e só lê: o mapa das áreas (dados/areas/), o perfil (.ronda/perfil.json), os
// achados (dados/achados.json), os registros das rodadas (dados/inspecoes/), a leitura do código do modo rápido e
// as evidências da prova de cada vulnerabilidade, das quais sai só o pedido (com as chaves como variáveis) e a
// forma da resposta (o status, quantos registros, as colunas e uma amostra mascarada): nunca um valor lido.
// Daqui sai um retrato pronto para a página, sem HTML.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { baseName, DANGERS, loadFindingStates, loadInspections, nivelDe, type Danger, type FindingState, type Inspection, type InspectionResult, type Nivel } from '../achados.ts';
import { lerJson, pastasDoRapido, type Rodada as RodadaDeFora, type VereditoDeFora } from '../rapido/de-fora.ts';
import type { Leitura, Suspeita } from '../rapido/leitura.ts';
import { briefDoAchado } from '../brief.ts';
import { lerEmCurso, lerHistorico, MINUTOS_DA_RODADA, type Rodada } from '../agenda.ts';
import { exclusivoAtual, pistaDoExclusivo } from '../exclusivo.ts';
import { reservas } from '../pista.ts';
import { evidenceFile, readEvidence, redact, type Evidence } from '../evidencia.ts';
import { areaDoObjeto, contarPorPerigo, estadoDaArea, inspecoesDasAreas, lerMapa, pistasPorArea, type EstadoDaArea, type MapaDeAreas } from '../areas.ts';
import { amostraMascarada, type EvidenciaDeFora } from '../rapido/de-fora.ts';
import { SEM_LOGIN } from '../perfil.ts';
import { lerEstadoDoLab, type EstadoDoLab } from '../laboratorio.ts';
import { lerPendencias, naCaixa, type Pendencia } from '../pendencias.ts';
import { carregarPerfil, PerfilInvalido, temPerfil, type Area } from '../perfil-projeto.ts';
import type { Projeto } from '../projeto.ts';
import { ConfigError } from '../projeto.ts';
import { OUTSIDE_CATALOG } from '../rodada.ts';
import { areasDesatualizadas, correcaoPublicada, fraseDoAr, gitDe, lerCodigoLido, type CodigoLido } from '../producao.ts';
import type { FichaDaClasse } from './catalogo.ts';

export type EstadoDoPerfil =
  | { estado: 'ok'; empresa: string; areas: Area[]; automacao: number; agenda?: { via: string; intervalo: number } }
  | { estado: 'falta' }
  | { estado: 'invalido'; problemas: string[] };

export interface EvidenciaNoPainel {
  /** "<AAAA-MM-DD>/<NNN>" */
  id: string;
  /** controle, ataque, desfazer, ou "citada" (só na nota). */
  papel: string;
  /** O arquivo, relativo a .ronda/dados/ (com /). Undefined: não está mais na pasta. */
  caminho?: string;
}

export interface AchadoNoPainel {
  id: string;
  area: string;
  alvo: string;
  atacante: string;
  status: FindingState['status'];
  perigo?: Danger;
  /** O que é, na frase de quem registrou (a nota do registro, sem a parte do conserto). */
  oQueE: string;
  /** O conserto proposto para este achado (o que vem depois de "Conserto:" na nota), ou o padrão da classe. */
  conserto?: { texto: string; deOnde: 'achado' | 'classe' };
  classe?: { id: string; titulo?: string; arquivo?: string; fora?: string; camada?: 'ronda' | 'projeto' };
  /** Desde quando está no estado de agora. */
  desde: string;
  /** Aceito: o motivo. */
  motivo?: string;
  evidencias: EvidenciaNoPainel[];
  /** A pasta das evidências da área (relativa a .ronda/dados/, com /), se existe. */
  pasta?: string;
  /** A prova do conserto (corrigido, ou fechado depois dela): o antes e o depois, ligados. */
  prova?: ProvaNoPainel;
  /** O que a última rodada contra o laboratório do ar disse (sem isto, nunca testado no ar). */
  noAr?: { estado: 'vazou' | 'protegido'; commit: string; desde?: string; data: string };
  /** Onde o furo está, em palavras (no código, no ar, nos dois), quando o projeto usa o laboratório ou há rodada do ar. */
  onde?: string;
  /** Ainda expõe alguém: aberto ou corrigido no código, ou fechado no código mas ainda no ar. */
  exposto: boolean;
  /**
   * A correção (a prova do conserto, ou a registrada com `achado correcao`) já chegou à branch de produção? Só quando
   * o Ronda lê a produção e o achado tem o commit da correção.
   */
  publicacao?: { estado: 'aguardando' | 'publicada'; commit: string; branch?: string };
  /** Até onde foi provado: de fora (leitura sem login do projeto hospedado) ou completo (Supabase local). */
  nivel: Nivel;
  /** Só na suspeita forte: o que o código mostra e, se houve, por que a comprovação não pôde ser feita. */
  suspeita?: { mostra: string; semComprovacao?: string };
  /** O brief de conserto (relativo a .ronda/dados/, com /), no achado aberto ou corrigido que tem um. */
  brief?: string;
  /** A área em que o painel o mostra (a do mapa, quando o achado foi registrado com outro nome, como "de-fora"). */
  areaNoPainel: string;
  /** A camada de quem não é técnico. */
  titulo: string;
  descricao: string;
  risco: string;
  corrigir?: string;
  /** A camada técnica. */
  causa?: string;
  objetos: string[];
  comprovacao: string;
  /** O pedido para reproduzir (as chaves como variáveis, nunca o valor) e a resposta obtida, mascarada. */
  reproduzir?: { curl: string; resposta: string };
}

/** O modo rápido no painel: as suspeitas que ainda não viraram achado e a última leitura de fora. */
export interface RapidoNoPainel {
  host?: string;
  /** As suspeitas sem achado, com o que a última leitura de fora disse do objeto (quando leu). */
  suspeitas: Array<Suspeita & { deFora?: VereditoDeFora }>;
  /** Achados provados de fora ainda expostos. */
  provadas: number;
  ultimaRodada?: { data: string; pedidos: number; por: string };
}

export interface ProvaNoPainel {
  /** Data e hora ISO da prova. */
  data: string;
  branch?: string;
  commit?: string;
  base?: string;
  migrations: string[];
  /** A prova do furo: o controle, o ataque e o desfazer de antes do conserto. */
  antes: EvidenciaNoPainel[];
  /** O mesmo controle e o mesmo ataque, refeitos depois do conserto. */
  depois: EvidenciaNoPainel[];
  /** Os caminhos legítimos que o conserto tocou, provados depois dele. */
  caminhos: Array<EvidenciaNoPainel & { oQue: string }>;
  /** Quantas provas protegido foram refeitas sem regressão. */
  regressao: number;
  /** O registro da prova, relativo a .ronda/dados/. */
  registro?: string;
}

export interface AreaNoPainel {
  nome: string;
  /** Como a pessoa chama a área (o título do mapa; sem mapa, o nome). */
  titulo: string;
  descricao?: string;
  telas?: string[];
  /** A área não está no mapa nem no perfil (achado ou rodada de uma área que saiu ou de antes deles). */
  foraDoPerfil: boolean;
  estado: EstadoDaArea;
  /** As vulnerabilidades expostas (sem as suspeitas fortes), por gravidade: [crítica, alta, média, baixa]. */
  porPerigo: number[];
  /** As pistas da leitura do código ainda não julgadas nem provadas: só contagem, não vulnerabilidade. */
  pontosSuspeitos: number;
  /** As pistas descartadas no julgamento, com o motivo escrito. */
  descartadas: Array<{ objeto: string; motivo: string }>;
  /** A leitura do código: quando começou e quando fechou (olhada pelo código). */
  olhada?: { inicio: string; fim?: string };
  /** A posição na ordem sugerida pelo risco (o mapa), para desempatar. */
  ordem: number;
  abertos: number;
  fechados: number;
  aceitos: number;
  ultimaRodada?: { data: string; relatorio?: string; caminhoDoRelatorio?: string; escopo: string };
  /** A área está sendo inspecionada agora, nesta pista (uma pista aberta com ela). */
  emInspecao?: number;
  /** A produção andou depois que a área foi olhada, e o código dela mudou: os arquivos que mudaram. */
  desatualizada?: string[];
}

/** O que corre agora: as pistas abertas, quem está com o exclusivo e a rodada automática em curso. */
export interface AgoraNoPainel {
  pistas: Array<{ pista: number; para: string; areas: string[]; desde: string }>;
  exclusivo?: { para: string; pista: number; ate: string };
  rodadaAutomatica?: string;
}

export interface Situacao {
  geradoEm: Date;
  /** O laboratório do ar: se o perfil o usa e, de pé, com que commit. */
  laboratorio?: { usar: boolean; commit?: string; origem?: string };
  projeto: string;
  perfil: EstadoDoPerfil;
  areas: AreaNoPainel[];
  achados: AchadoNoPainel[];
  rodadas: number;
  /** A caixa de pendências: as abertas e as respondidas que a rodada ainda não leu. */
  pendencias: Pendencia[];
  /** A última rodada automática (do histórico da agenda), se houve. */
  ultimaAutomatica?: Rodada;
  /** O modo rápido, quando já rodou neste projeto. */
  rapido?: RapidoNoPainel;
  /** O brief de cada achado que tem um (relativo a .ronda/dados/, com /), para a caixa apontar. */
  briefs: Record<string, string>;
  /** O que corre agora (várias inspeções ao mesmo tempo, cada uma na sua pista). */
  agora?: AgoraNoPainel;
  /** O mapa das áreas: aprovado ou não, ou o erro de leitura. Sem mapa: undefined. */
  mapa?: { aprovado?: { por: string; data: string }; erro?: string };
  /**
   * O nível do Ronda neste projeto: 1, a leitura do código (só o plugin); 2, a comprovação (a autorização da leitura
   * sem login gravada, ou o perfil do completo, com as contas de teste, conferido). `desde`: a data da autorização.
   */
  nivel: { n: 1 | 2; desde?: string };
  /**
   * O que o painel reflete: a frase em palavras simples ("Reflete o que está no ar: a branch main, que ...") e, quando
   * a produção andou, de que versão para qual. As migrations da produção que o projeto no ar ainda não tem, se o
   * Supabase CLI ligado disse.
   */
  ar?: { frase: string; origem?: CodigoLido['origem']; branch?: string; curto?: string; anterior?: string; migrationsForaDoAr?: string[] };
}

/** O nível do Ronda, pelo que existe em .ronda/dados (a autorização do rápido, o perfil do completo). */
export function nivelDoProjeto(rondaDir: string, perfil: Pick<EstadoDoPerfil, 'estado'>): Situacao['nivel'] {
  let aprovacao: { data?: string } | undefined;
  try {
    aprovacao = lerJson<{ data?: string }>(pastasDoRapido(rondaDir).aprovacao);
  } catch {
    aprovacao = undefined;
  }
  if (aprovacao) return { n: 2, ...(aprovacao.data ? { desde: aprovacao.data } : {}) };
  return perfil.estado === 'ok' ? { n: 2 } : { n: 1 };
}

/** A suspeita forte não é vulnerabilidade confirmada: no painel, fica nas suspeitas da área. */
export const ehSuspeita = (a: Pick<AchadoNoPainel, 'nivel'>) => a.nivel === 'suspeita forte';

const ABERTO = (s: FindingState['status']) => s === 'aberto' || s === 'corrigido';

/** O commit da correção: a prova do conserto (corrigido ou fechado) ou a correção registrada à mão (aberto). */
export function commitDaCorrecao(f: Pick<FindingState, 'status' | 'fix' | 'correcao'>): string | undefined {
  if (f.status === 'aceito') return undefined;
  if (f.fix?.commit && (f.status === 'corrigido' || f.status === 'fechado')) return f.fix.commit;
  return f.correcao?.commit;
}

/**
 * Ainda expõe, olhando a produção: a correção que não chegou à branch de produção deixa o achado exposto (mesmo
 * fechado no código); a que chegou o tira, a não ser que o laboratório do ar tenha visto vazar.
 */
export function expostoNoAr(f: Pick<FindingState, 'status' | 'live'>, publicacao?: AchadoNoPainel['publicacao']): boolean {
  if (f.status === 'aceito') return false;
  if (publicacao?.estado === 'aguardando') return true;
  if (publicacao?.estado === 'publicada') return f.live?.verdict === 'vazou';
  return EXPOSTO(f.status, f.live);
}
/** Ainda expõe: aberto ou corrigido no código, ou fechado no código e ainda no ar. Aceito fica de fora. */
const EXPOSTO = (s: FindingState['status'], live?: FindingState['live']) => ABERTO(s) || (s === 'fechado' && live?.verdict === 'vazou');

/**
 * Onde está o furo, em palavras: o estado do código e o que o laboratório do ar disse. `testadoNoCodigo` é falso
 * quando o achado nasceu numa rodada do ar e nenhuma rodada do desenvolvimento passou pelo mesmo alvo e atacante.
 */
export function ondeEsta(f: Pick<FindingState, 'status' | 'live'>, testadoNoCodigo: boolean, usaLab: boolean): string | undefined {
  const l = f.live;
  if (!l) return usaLab && f.status !== 'aceito' ? 'No ar: ainda não testado no laboratório.' : undefined;
  if (l.verdict === 'vazou') {
    const desde = `no ar desde ${l.since ?? l.commit}`;
    if (f.status === 'aberto') return testadoNoCodigo ? `No código e ${desde}.` : `Está ${desde}; no código de desenvolvimento ainda não foi testado.`;
    if (f.status === 'corrigido') return `Corrigido numa branch, mas ainda ${desde} (o ar está no commit ${l.commit}).`;
    if (f.status === 'fechado') return `Fechado no código, mas ainda ${desde} (o ar está no commit ${l.commit}): falta publicar.`;
    return `Aceito, e ${desde}.`;
  }
  if (f.status === 'aberto') return `Só no código de desenvolvimento: o que está no ar (commit ${l.commit}) recusa.`;
  if (f.status === 'corrigido') return `Corrigido numa branch; o que está no ar (commit ${l.commit}) também já recusa.`;
  if (f.status === 'fechado') return `Fechado no código e fora do ar (o commit ${l.commit} recusa).`;
  return `Aceito; o que está no ar (commit ${l.commit}) recusa.`;
}
const ID_DE_EVIDENCIA = /\b\d{4}-\d{2}-\d{2}\/\d{3,}\b/g;
const PREFIXO_DO_REGISTRO = /^(?:Registrado na inspeção\.|Provado de fora \([^)]*\)\.|Suspeita forte \([^)]*\)\.|Confirmada pela leitura do código \([^)]*\)\.|Suspeita forte, sem comprovação: [^)]*\)\.)\s*/;
const CONSERTO = /\bconserto(?: proposto)?\s*:\s*/i;

/**
 * Por que a suspeita forte é suspeita: o que o código mostra (o motivo do julgamento, o mais novo quando o Claude
 * julgou de novo) e, na que não pôde ser comprovada, o motivo (o Claude bloqueou, o modelo trocou).
 */
export function motivoDaSuspeita(f: Pick<FindingState, 'history'>): { mostra: string; semComprovacao?: string } {
  const primeira = f.history[0]?.note ?? '';
  const sem = /^Suspeita forte, sem comprovação: não foi possível comprovar \(([^)]*)\)\./.exec(primeira)?.[1];
  const refeito = [...f.history].reverse().map((e) => /^Julgamento refeito na leitura da área \([^)]*\): ([\s\S]*)$/.exec(e.note)?.[1]).find(Boolean);
  const corte = (t: string) => t.split(/\s+(?:Pistas: |Sem pista automática|Conserto(?: proposto)?\s*:)/i)[0]!.trim();
  const mostra = corte(refeito ?? primeira.replace(PREFIXO_DO_REGISTRO, ''));
  return { mostra: mostra.replace(/[.;,\s]+$/, ''), ...(sem ? { semComprovacao: sem } : {}) };
}

/** Caminho relativo a .ronda/dados/, com barras para a frente (é o href da página). */
const rel = (dados: string, caminho: string) => relative(dados, caminho).split(/[\\/]/).join('/');

/** Separa a nota em "o que é" e o conserto (o que vem depois de "Conserto:"). */
export function separarNota(nota: string): { oQueE: string; conserto?: string } {
  const limpa = nota.replace(PREFIXO_DO_REGISTRO, '').trim();
  const m = CONSERTO.exec(limpa);
  if (!m) return { oQueE: limpa };
  const antes = limpa.slice(0, m.index).trim().replace(/[\s.;,]+$/, '');
  const conserto = limpa.slice(m.index + m[0].length).trim();
  return { oQueE: antes ? `${antes}.` : '', ...(conserto ? { conserto } : {}) };
}

/** O conserto padrão da classe só entra quando a frase se sustenta sozinha (e não só abre uma lista ou um código). */
function consertoDaClasse(ficha: FichaDaClasse | undefined): string | undefined {
  const t = ficha?.conserto;
  if (!t || t.length < 40 || /^\S+ (partes|formas|passos)\b/i.test(t)) return undefined;
  return t;
}

/** O resultado de rodada mais novo para o alvo e o atacante do achado (vazou primeiro, para as evidências da prova). */
function resultadosDoAchado(f: FindingState, inspecoes: readonly Inspection[]): Array<{ i: Inspection; r: InspectionResult }> {
  // Mais novo primeiro; a rodada do ar entra também (as evidências dela estão na pasta do laboratório).
  const out: Array<{ i: Inspection; r: InspectionResult }> = [];
  for (const i of [...inspecoes].sort((a, b) => b.date.localeCompare(a.date))) {
    if (i.area !== f.area) continue;
    for (const r of i.results ?? []) if (baseName(r.target) === f.target && r.attacker === f.attacker) out.push({ i, r });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------
// A reprodução: o pedido (com as chaves como variáveis) e a forma da resposta, nunca um valor lido

/** O curl com o endereço e as chaves como variáveis ($SUPABASE_URL, $ANON_KEY, $TOKEN_...). */
export function curlComVariaveis(curl: string): string {
  return redact(curl)
    .replace(/\$CHAVE_PUBLICA\b/g, '$ANON_KEY')
    .replace(/(["'])https?:\/\/[^/"'\s]+/g, '$1$SUPABASE_URL')
    .replace(/ (-H |-X |-d |-F |--data-binary )/g, ' \\\n  $1');
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

function amostraEmTexto(a: Record<string, string> | string | undefined): string {
  if (a === undefined) return '';
  if (typeof a === 'string') return a;
  const campos = Object.entries(a).slice(0, 8).map(([k, v]) => `${k}: ${v}`);
  return campos.length ? `{ ${campos.join(', ')}${Object.keys(a).length > 8 ? ', ...' : ''} }` : '';
}

/** A forma da resposta de uma evidência do completo: o status, quantos registros, as colunas e a amostra mascarada. */
export function respostaMascarada(r: Evidence['response']): string {
  const partes = [`HTTP ${r.status}`];
  const total = /\/(\d+)$/.exec(r.headers?.['content-range'] ?? '')?.[1];
  let corpo: unknown;
  try {
    corpo = r.body ? JSON.parse(r.body) : undefined;
  } catch {
    corpo = undefined;
  }
  if (Array.isArray(corpo)) {
    partes.push(total !== undefined ? plural(Number(total), 'registro', 'registros') : `${plural(corpo.length, 'registro', 'registros')}${r.cut ? ' (ou mais)' : ''}`);
    const primeiro = corpo[0];
    if (primeiro && typeof primeiro === 'object' && !Array.isArray(primeiro)) {
      partes.push(`colunas ${Object.keys(primeiro).slice(0, 10).join(', ')}`);
      partes.push(`amostra mascarada ${amostraEmTexto(amostraMascarada(primeiro))}`);
    }
  } else if (corpo && typeof corpo === 'object') {
    const campos = Object.keys(corpo as object);
    partes.push(campos.length ? `objeto com os campos ${campos.slice(0, 10).join(', ')}` : 'objeto vazio');
  } else if (corpo !== undefined) partes.push(`valor ${amostraEmTexto(amostraMascarada(corpo))}`);
  else if (r.bodyLength) partes.push(`${r.bodyLength} bytes de resposta`);
  else partes.push('sem corpo');
  return partes.join(', ');
}

const quem = (como: string) => (como === SEM_LOGIN ? 'sem login' : `a conta de teste ${como}`);

/** A reprodução de um achado provado de fora: a evidência da leitura sem login. */
function reproducaoDeFora(dados: string, id: string): { curl: string; resposta: string; comprovacao: string } | undefined {
  const [dia, n] = id.split('/');
  const arquivo = join(dados, 'rapido', 'evidencias', dia!, `${n}.json`);
  let ev: EvidenciaDeFora;
  try {
    ev = JSON.parse(readFileSync(arquivo, 'utf8')) as EvidenciaDeFora;
  } catch {
    return undefined;
  }
  const partes = [`HTTP ${ev.status}`];
  if (ev.contagem !== null) partes.push(plural(ev.contagem, ev.tipo === 'bucket' ? 'arquivo' : 'registro', ev.tipo === 'bucket' ? 'arquivos' : 'registros'));
  if (ev.colunas.length) partes.push(`colunas ${ev.colunas.slice(0, 10).join(', ')}`);
  const amostra = amostraEmTexto(ev.amostra);
  if (amostra) partes.push(`amostra mascarada ${amostra}`);
  return {
    curl: curlComVariaveis(ev.curl),
    resposta: partes.join(', '),
    comprovacao: `Em ${dataCurta(ev.data)}, sem login e apenas com a chave pública que está no site, a leitura de ${ev.objeto.replace(/^bucket:/, 'bucket ')} no projeto hospedado ${ev.explicacao.replace(/\.$/, '')}.`,
  };
}

/** A reprodução de um achado do completo: o controle e o ataque da prova. */
function reproducaoDoCompleto(area: string, controle: string | undefined, ataque: string | undefined, raiz: string): { curl: string; resposta: string; comprovacao: string } | undefined {
  // Evidência velha ou incompleta (sem o curl ou sem a resposta) não derruba o painel: fica sem a reprodução.
  const completa = (e: Evidence | undefined) => (e && typeof e.curl === 'string' && e.response && typeof e.response.status === 'number' ? e : undefined);
  const at = completa(ataque ? readEvidence(area, ataque, raiz) : undefined);
  if (!at) return undefined;
  const ct = completa(controle ? readEvidence(area, controle, raiz) : undefined);
  const r = respostaMascarada(at.response);
  const comprovacao = ct
    ? `${quem(ct.como).replace(/^./, (c) => c.toUpperCase())}, que tem direito ao dado, fez o pedido e obteve ${respostaMascarada(ct.response).split(', ').slice(0, 2).join(', ')}. ${quem(at.como).replace(/^./, (c) => c.toUpperCase())}, que não devia ter acesso, fez o mesmo pedido e obteve ${r.split(', ').slice(0, 2).join(', ')}.`
    : `${quem(at.como).replace(/^./, (c) => c.toUpperCase())}, que não devia ter acesso, fez o pedido e obteve ${r.split(', ').slice(0, 2).join(', ')}.`;
  return { curl: curlComVariaveis(at.curl), resposta: r, comprovacao };
}

const dataCurta = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
};

/** A primeira frase (o título quando quem registrou não escreveu um). */
function primeiraFrase(s: string): string {
  const t = s.replace(/\s+/g, ' ').trim();
  const m = /^(.{20,180}?[.;:])(\s|$)/.exec(t);
  const f = (m ? m[1]! : t.slice(0, 180)).replace(/[.;:]$/, '');
  return f.charAt(0).toUpperCase() + f.slice(1);
}

const RISCO_DO_PERIGO: Record<Danger, string> = {
  critico: 'A gravidade é crítica: a exploração é simples e expõe ou altera dados de outras pessoas ou empresas.',
  alto: 'A gravidade é alta: a exploração expõe ou altera dados que deviam ser restritos.',
  medio: 'A gravidade é média: a exposição é limitada, mas revela informação que devia ser restrita.',
  baixo: 'A gravidade é baixa: hoje expõe pouco, mas enfraquece a proteção do sistema.',
};

function riscoPadrao(f: Pick<FindingState, 'attacker' | 'danger'>): string {
  const quemExplora =
    f.attacker === SEM_LOGIN
      ? 'Qualquer pessoa na internet, sem login, consegue explorar esta vulnerabilidade.'
      : 'Uma conta do sistema, sem a permissão devida, consegue explorar esta vulnerabilidade.';
  return `${quemExplora}${f.danger ? ` ${RISCO_DO_PERIGO[f.danger]}` : ''}`;
}

function montarAchado(
  f: FindingState,
  inspecoes: readonly Inspection[],
  catalogo: ReadonlyMap<string, FichaDaClasse>,
  dados: string,
  evidencias: string,
  usaLab: boolean,
  publicada?: (commit: string) => boolean | undefined,
  branch?: string,
): AchadoNoPainel {
  const evidenciasDoAr = join(dados, 'laboratorio', 'evidencias');
  const registro = separarNota(f.history[0]?.note ?? '');
  // Conserto: o mais novo da história que diz "Conserto:" (um `achado muda` pode ter ajustado).
  const consertoDoAchado = [...f.history].reverse().map((e) => separarNota(e.note).conserto).find(Boolean);
  const resultados = resultadosDoAchado(f, inspecoes);
  const comClasse = resultados.find(({ r }) => r.class)?.r;
  let classe: AchadoNoPainel['classe'];
  if (comClasse?.class === OUTSIDE_CATALOG) classe = { id: OUTSIDE_CATALOG, fora: comClasse.kind ?? '' };
  else if (comClasse) {
    const ficha = catalogo.get(comClasse.class);
    const camada = comClasse.layer === 'projeto' ? 'projeto' : ficha?.camada;
    classe = { id: comClasse.class, ...(ficha ? { titulo: ficha.titulo, arquivo: ficha.arquivo } : {}), ...(camada ? { camada } : {}) };
  }
  if (!classe && f.nivel === 'provado de fora') {
    // A primeira nota que diz a classe (a suspeita forte comprovada depois a diz na nota da comprovação).
    const id = f.history.map((e) => /\bClasse ([a-z0-9-]+):/.exec(e.note)?.[1]).find(Boolean);
    const ficha = id ? catalogo.get(id) : undefined;
    if (id) classe = { id, ...(ficha ? { titulo: ficha.titulo, arquivo: ficha.arquivo, camada: ficha.camada } : {}) };
  }
  const daClasse = classe && !classe.fora ? consertoDaClasse(catalogo.get(classe.id)) : undefined;

  // As evidências: a prova (o vazou mais novo) e, no fechado, o reteste (o protegido mais novo). Sem rodada, as
  // citadas nas notas do histórico.
  const evs: EvidenciaNoPainel[] = [];
  const add = (id: string | undefined, papel: string, doAr = false) => {
    if (!id || evs.some((e) => e.id === id && e.papel.endsWith('no ar') === doAr)) return;
    const arquivo = evidenceFile(f.area, id, doAr ? evidenciasDoAr : evidencias);
    evs.push({ id, papel: doAr ? `${papel} no ar` : papel, ...(arquivo ? { caminho: rel(dados, arquivo) } : {}) });
  };
  const doCodigo = resultados.filter(({ i }) => !i.live);
  const doAr = resultados.filter(({ i }) => i.live);
  const prova = (doCodigo.find(({ r }) => r.verdict === 'vazou') ?? doAr.find(({ r }) => r.verdict === 'vazou'))?.r;
  const provaDoAr = prova !== undefined && !doCodigo.some(({ r }) => r === prova);
  if (prova) {
    add(prova.control, 'controle', provaDoAr);
    add(prova.attack, 'ataque', provaDoAr);
    add(prova.undo, 'desfazer', provaDoAr);
  }
  if (f.status === 'fechado') {
    const reteste = doCodigo.find(({ r }) => r.verdict === 'protegido')?.r;
    if (reteste) {
      add(reteste.control, 'controle do reteste');
      add(reteste.attack, 'ataque do reteste');
    }
  }
  // A rodada do ar mais nova (a que gravou o "no ar"), quando não é a própria prova.
  const ultimaDoAr = doAr.find(({ r }) => r.verdict === 'vazou' || r.verdict === 'protegido')?.r;
  if (ultimaDoAr && ultimaDoAr !== prova) {
    add(ultimaDoAr.control, 'controle', true);
    add(ultimaDoAr.attack, 'ataque', true);
  }
  // As evidências da leitura de fora (rapido/evidencias/<dia>/<hora>-<n>.json): a prova e os retestes.
  if (f.nivel === 'provado de fora') {
    for (const e of f.history) {
      for (const m of e.note.matchAll(/\b(\d{4}-\d{2}-\d{2})\/(\d{6}-\d{3})\b/g)) {
        const id = `${m[1]}/${m[2]}`;
        if (evs.some((x) => x.id === id)) continue;
        const arquivo = join(dados, 'rapido', 'evidencias', m[1]!, `${m[2]}.json`);
        evs.push({ id, papel: evs.length === 0 ? 'leitura sem login' : 'reteste de fora', ...(existsSync(arquivo) ? { caminho: rel(dados, arquivo) } : {}) });
      }
    }
  }
  if (!evs.length) for (const e of f.history) for (const id of e.note.match(ID_DE_EVIDENCIA) ?? []) add(id, 'citada');

  let provaDoConserto: ProvaNoPainel | undefined;
  if (f.fix && (f.status === 'corrigido' || f.status === 'fechado')) {
    const ev = (area: string, id: string | undefined, papel: string): EvidenciaNoPainel[] => {
      if (!id) return [];
      const arquivo = evidenceFile(area, id, evidencias);
      return [{ id, papel, ...(arquivo ? { caminho: rel(dados, arquivo) } : {}) }];
    };
    const fx = f.fix;
    provaDoConserto = {
      data: fx.date,
      ...(fx.branch ? { branch: fx.branch } : {}),
      ...(fx.commit ? { commit: fx.commit } : {}),
      ...(fx.base ? { base: fx.base } : {}),
      migrations: fx.migrations ?? [],
      antes: [...ev(f.area, fx.before.control, 'controle'), ...ev(f.area, fx.before.attack, 'ataque'), ...ev(f.area, fx.before.undo, 'desfazer')],
      depois: [...ev(f.area, fx.after.control, 'controle'), ...ev(f.area, fx.after.attack, 'ataque'), ...ev(f.area, fx.after.undo, 'desfazer')],
      caminhos: (fx.paths ?? []).flatMap((pt) => ev(pt.area ?? f.area, pt.evidence, 'caminho legítimo').map((e) => ({ ...e, oQue: pt.what }))),
      regressao: fx.regression,
      ...(fx.record && existsSync(join(dados, fx.record)) ? { registro: fx.record } : {}),
    };
  }

  const onde = ondeEsta(f, f.status !== 'aberto' || doCodigo.length > 0, usaLab);
  const suspeita = nivelDe(f) === 'suspeita forte' ? motivoDaSuspeita(f) : undefined;
  const pastaDaArea = join(evidencias, f.area);
  // A reprodução: a evidência que provou (a leitura de fora, ou o controle e o ataque do completo).
  const nivel = nivelDe(f);
  const idDeFora = nivel === 'provado de fora' ? evs.find((e) => e.papel === 'leitura sem login')?.id : undefined;
  const repro = idDeFora ? reproducaoDeFora(dados, idDeFora) : prova ? reproducaoDoCompleto(f.area, prova.control, prova.attack, provaDoAr ? evidenciasDoAr : evidencias) : undefined;
  const t = f.texto ?? {};
  const comprovacao =
    repro?.comprovacao ??
    (nivel === 'suspeita forte'
      ? `Suspeita forte: a leitura do código em ${dataCurta(f.history[0]?.date ?? '')} mostra a vulnerabilidade, mas ela ainda não foi comprovada com uma requisição. ${f.attacker === SEM_LOGIN ? 'A leitura sem login do projeto hospedado prova, com o sim da pessoa.' : 'O modo completo prova, com as contas de teste no Supabase local.'}`
      : nivel === 'confirmada pelo código'
        ? `Confirmada pela leitura do código em ${dataCurta(f.history[0]?.date ?? '')}: o código sozinho prova a vulnerabilidade, sem depender de como o sistema está no ar. A comprovação por requisição confirma também que a correção funcionou.`
        : nivel === 'provado de fora'
        ? 'Provada de fora, pela leitura sem login do projeto hospedado (a evidência está nos arquivos abaixo).'
        : 'Provada no ambiente local, com uma conta que tem direito (o controle) e uma que não tem (o ataque); as evidências estão nos arquivos abaixo.');
  const conserto = consertoDoAchado ?? daClasse;
  const brief = ABERTO(f.status) ? briefDoAchado(dados, f.id) : undefined;
  const cc = commitDaCorrecao(f);
  const noAr = cc && publicada ? publicada(cc) : undefined;
  const publicacao: AchadoNoPainel['publicacao'] = cc && noAr !== undefined ? { estado: noAr ? 'publicada' : 'aguardando', commit: cc.slice(0, 7), ...(branch ? { branch } : {}) } : undefined;
  const desde = [...f.history].reverse().find((e) => e.status === f.status)?.date ?? f.history[0]?.date ?? '';
  return {
    id: f.id,
    area: f.area,
    alvo: f.target,
    atacante: f.attacker,
    status: f.status,
    ...(f.danger ? { perigo: f.danger } : {}),
    oQueE: registro.oQueE,
    ...(consertoDoAchado ? { conserto: { texto: consertoDoAchado, deOnde: 'achado' as const } } : daClasse ? { conserto: { texto: daClasse, deOnde: 'classe' as const } } : {}),
    ...(classe ? { classe } : {}),
    desde,
    ...(f.status === 'aceito' && f.reason ? { motivo: f.reason } : {}),
    evidencias: evs,
    ...(existsSync(pastaDaArea) ? { pasta: rel(dados, pastaDaArea) } : {}),
    ...(provaDoConserto ? { prova: provaDoConserto } : {}),
    ...(f.live ? { noAr: { estado: f.live.verdict, commit: f.live.commit, ...(f.live.since ? { desde: f.live.since } : {}), data: f.live.date } } : {}),
    ...(onde ? { onde } : {}),
    exposto: expostoNoAr(f, publicacao),
    ...(publicacao ? { publicacao } : {}),
    nivel,
    ...(suspeita ? { suspeita } : {}),
    ...(brief ? { brief: rel(dados, brief) } : {}),
    areaNoPainel: f.area,
    titulo: t.titulo ?? (registro.oQueE ? primeiraFrase(registro.oQueE) : f.target),
    descricao: t.descricao ?? (registro.oQueE || `Vulnerabilidade em ${f.target}.`),
    risco: t.risco ?? riscoPadrao(f),
    ...(t.corrigir ?? conserto ? { corrigir: t.corrigir ?? conserto! } : {}),
    ...(t.causa ?? classe?.titulo ? { causa: t.causa ?? classe!.titulo! } : {}),
    objetos: t.objetos?.length ? t.objetos : [f.target],
    comprovacao,
    ...(repro ? { reproduzir: { curl: repro.curl, resposta: repro.resposta } } : {}),
  };
}

/** O que o modo rápido deixou em .ronda/dados/rapido/ (a leitura e a última rodada de fora), para o painel. */
export function lerRapido(rondaDir: string, achados: readonly FindingState[]): RapidoNoPainel | undefined {
  const pastas = pastasDoRapido(rondaDir);
  let leitura: Leitura | undefined;
  let rodada: RodadaDeFora | undefined;
  try {
    leitura = lerJson<Leitura>(pastas.leitura);
    const ultima = existsSync(pastas.rodadas) ? readdirSync(pastas.rodadas).filter((n) => n.endsWith('.json')).sort().at(-1) : undefined;
    rodada = ultima ? lerJson<RodadaDeFora>(join(pastas.rodadas, ultima)) : undefined;
  } catch {
    return undefined;
  }
  if (!leitura) return undefined;
  const comAchado = new Set(achados.map((f) => f.target));
  const suspeitas = (leitura.suspeitas ?? [])
    .filter((x) => !comAchado.has(x.objeto))
    .map((x) => {
      const ev = rodada?.evidencias.find((e) => e.objeto === x.objeto);
      return { ...x, ...(ev ? { deFora: ev.veredito } : {}) };
    })
    .sort((a, b) => ordemDoPerigo(a.perigo) - ordemDoPerigo(b.perigo) || Number(b.de_fora) - Number(a.de_fora));
  const host = 'host' in leitura.projeto ? leitura.projeto.host : undefined;
  return {
    ...(host ? { host } : {}),
    suspeitas,
    provadas: achados.filter((f) => f.nivel === 'provado de fora' && EXPOSTO(f.status, f.live)).length,
    ...(rodada ? { ultimaRodada: { data: rodada.data, pedidos: rodada.pedidos, por: rodada.aprovacao.por } } : {}),
  };
}

function lerEstadoDoPerfil(p: Pick<Projeto, 'rondaDir'>): EstadoDoPerfil & { usaLab?: boolean } {
  if (!temPerfil(p)) return { estado: 'falta' };
  try {
    const perfil = carregarPerfil(p);
    return { estado: 'ok', empresa: perfil.empresa.nome, areas: perfil.areas, usaLab: perfil.laboratorio.usar, automacao: perfil.automacao, ...(perfil.agenda ? { agenda: perfil.agenda } : {}) };
  } catch (err) {
    if (err instanceof PerfilInvalido) return { estado: 'invalido', problemas: err.problemas };
    if (err instanceof ConfigError) return { estado: 'invalido', problemas: [err.message] };
    throw err;
  }
}

const ordemDoPerigo = (p?: Danger) => (p ? DANGERS.indexOf(p) : DANGERS.length);

/** Junta o perfil e os dados num retrato para a página. Só lê. */
export function lerSituacao(
  p: Pick<Projeto, 'raiz' | 'rondaDir' | 'dadosDir'>,
  catalogo: ReadonlyMap<string, FichaDaClasse>,
  geradoEm = new Date(),
): Situacao {
  const dados = p.dadosDir;
  const evidencias = join(dados, 'evidencias');
  const relatorios = join(dados, 'relatorios');
  const { usaLab, ...perfil } = lerEstadoDoPerfil(p);
  const estados = loadFindingStates(join(dados, 'achados.json'));
  const inspecoes = loadInspections(join(dados, 'inspecoes'));
  let lab: EstadoDoLab | undefined;
  try {
    lab = lerEstadoDoLab(p);
  } catch {
    lab = undefined;
  }
  const usa = Boolean(usaLab) || inspecoes.some((i) => i.live);

  // A produção: o que o Ronda leu da última vez e, com ela, se cada correção já foi publicada.
  const codigo = lerCodigoLido(dados);
  const gitDoProjeto = codigo?.origem === 'producao' && codigo.commit ? gitDe(p.raiz) : undefined;
  const publicada = gitDoProjeto && codigo?.commit ? (c: string) => correcaoPublicada(gitDoProjeto, c, codigo.commit!) : undefined;
  const achados = estados
    .map((f) => montarAchado(f, inspecoes, catalogo, dados, evidencias, usa, publicada, codigo?.branch))
    .sort((a, b) => ordemDoPerigo(a.perigo) - ordemDoPerigo(b.perigo) || a.id.localeCompare(b.id, 'pt-BR', { numeric: true }));

  // O mapa das áreas (o primeiro passo do Ronda); sem ele, as áreas do perfil e as que aparecem nos dados.
  let mapa: MapaDeAreas | undefined;
  let erroDoMapa: string | undefined;
  try {
    mapa = lerMapa(dados);
  } catch (err) {
    erroDoMapa = (err as Error).message;
  }
  if (mapa) for (const a of achados) if (!mapa.areas.some((x) => x.nome === a.area)) a.areaNoPainel = areaDoObjeto(mapa, a.alvo) ?? a.area;

  const rapido = lerRapido(p.rondaDir, estados);
  const julgamentos = inspecoesDasAreas(dados);
  const julgadas = new Set([...julgamentos.values()].flatMap((i) => i.julgamentos.flatMap((j) => j.pistas)));
  const pendentes = (rapido?.suspeitas ?? []).filter((x) => !julgadas.has(x.id));
  const SEM_MAPA = 'sistema';
  const pistasDe = mapa ? pistasPorArea(mapa, pendentes) : new Map([[SEM_MAPA, pendentes]]);
  const todasAsSuspeitas = new Map((lerTodasAsSuspeitas(p.rondaDir) ?? []).map((x) => [x.id, x]));

  const doPerfil = perfil.estado === 'ok' ? perfil.areas : [];
  const nomes = [...(mapa?.ordem ?? []), ...doPerfil.map((a) => a.nome).filter((n) => !mapa?.ordem.includes(n))];
  const deFora = [...new Set([...achados.map((a) => a.areaNoPainel), ...inspecoes.map((i) => i.area)])].filter((n) => !nomes.includes(n)).sort();
  const extras: string[] = [];
  if (mapa && (pistasDe.get('')?.length ?? 0) > 0) extras.push('');
  if (!mapa && pendentes.length) extras.push(SEM_MAPA);
  const pistas = reservas(dados, geradoEm.getTime());
  // As áreas olhadas numa versão da produção que não é a de agora e cujo código mudou depois.
  let desatualizadas = new Map<string, string[]>();
  if (mapa && gitDoProjeto) {
    try {
      desatualizadas = areasDesatualizadas(p.raiz, mapa.areas, julgamentos, codigo, { git: gitDoProjeto });
    } catch {
      desatualizadas = new Map();
    }
  }
  const areas: AreaNoPainel[] = [...nomes, ...deFora, ...extras.filter((x) => !deFora.includes(x))].map((nome, ordem) => {
    const emInspecao = pistas.find((r) => r.areas.includes(nome))?.pista;
    const daArea = estados.filter((f) => achados.find((a) => a.id === f.id)?.areaNoPainel === nome);
    const ultima = inspecoes.filter((i) => i.area === nome && !i.live).at(-1);
    const doMapa = mapa?.areas.find((a) => a.nome === nome);
    const descricao = doMapa?.descricao ?? doPerfil.find((a) => a.nome === nome)?.descricao;
    const relatorio = ultima?.report && /^[^/\\]+\.md$/.test(ultima.report) ? ultima.report : undefined;
    const leitura = julgamentos.get(nome);
    const pendentesDaArea = pistasDe.get(nome) ?? [];
    const titulo =
      doMapa?.titulo ?? (nome === '' ? 'Fora do mapa das áreas' : nome === SEM_MAPA && !mapa && !nomes.includes(nome) ? 'O sistema (ainda sem o mapa das áreas)' : nome === 'de-fora' ? 'Lido de fora, sem login' : nome.charAt(0).toUpperCase() + nome.slice(1).replace(/-/g, ' '));
    // As vulnerabilidades (sem as suspeitas fortes, que ficam nas suspeitas da área).
    const expostos = daArea.filter((f) => EXPOSTO(f.status, f.live) && nivelDe(f) !== 'suspeita forte');
    return {
      nome,
      titulo,
      ...(descricao ? { descricao } : {}),
      ...(doMapa?.telas.length ? { telas: doMapa.telas } : {}),
      foraDoPerfil: !nomes.includes(nome),
      estado: estadoDaArea({ inspecaoCompleta: Boolean(ultima), pistaAberta: emInspecao !== undefined, ...(leitura ? { rapido: leitura } : {}) }),
      porPerigo: contarPorPerigo(expostos.map((f) => ({ ...(f.danger ? { perigo: f.danger } : {}) }))),
      pontosSuspeitos: pendentesDaArea.length,
      descartadas: (leitura?.julgamentos ?? [])
        .filter((j) => j.veredito === 'descartada')
        .map((j) => ({ objeto: [...new Set(j.pistas.map((id) => todasAsSuspeitas.get(id)?.objeto ?? id))].join(', '), motivo: j.motivo })),
      ...(leitura ? { olhada: { inicio: leitura.inicio, ...(leitura.fim ? { fim: leitura.fim } : {}) } } : {}),
      ordem,
      abertos: expostos.length,
      fechados: daArea.filter((f) => f.status === 'fechado' && !EXPOSTO(f.status, f.live)).length,
      aceitos: daArea.filter((f) => f.status === 'aceito').length,
      ...(emInspecao !== undefined ? { emInspecao } : {}),
      ...(desatualizadas.has(nome) ? { desatualizada: desatualizadas.get(nome)! } : {}),
      ...(ultima
        ? {
            ultimaRodada: {
              data: ultima.date,
              escopo: ultima.scope,
              ...(relatorio ? { relatorio, ...(existsSync(join(relatorios, relatorio)) ? { caminhoDoRelatorio: rel(dados, join(relatorios, relatorio)) } : {}) } : {}),
            },
          }
        : {}),
    };
  });

  // A caixa estragada não derruba a página: o painel mostra o resto, e o `pendencia lista` diz o erro.
  let pendencias: Pendencia[] = [];
  try {
    pendencias = naCaixa(lerPendencias(dados));
  } catch {
    pendencias = [];
  }
  const ultimaAutomatica = lerHistorico(dados).at(-1);
  const briefs: Record<string, string> = {};
  for (const id of new Set([...pendencias.flatMap((x) => x.achados ?? []), ...achados.map((a) => a.id)])) {
    const b = briefDoAchado(dados, id);
    if (b) briefs[id] = rel(dados, b);
  }
  const ex = exclusivoAtual(dados, geradoEm.getTime());
  const emCurso = lerEmCurso(dados);
  const rodadaAutomatica = emCurso && geradoEm.getTime() - Date.parse(emCurso.inicio) < MINUTOS_DA_RODADA * 60_000 ? emCurso.inicio : undefined;
  const agora: AgoraNoPainel | undefined =
    pistas.length || ex || rodadaAutomatica
      ? {
          pistas: pistas.map((r) => ({ pista: r.pista, para: r.para, areas: r.areas, desde: r.desde })),
          ...(ex ? { exclusivo: { para: ex.para, pista: pistaDoExclusivo(ex), ate: ex.ate } } : {}),
          ...(rodadaAutomatica ? { rodadaAutomatica } : {}),
        }
      : undefined;

  return {
    geradoEm,
    ...(usa || lab ? { laboratorio: { usar: Boolean(usaLab), ...(lab ? { commit: lab.curto, origem: lab.origem } : {}) } } : {}),
    projeto: p.raiz,
    perfil,
    areas,
    achados,
    rodadas: inspecoes.length,
    pendencias,
    ...(ultimaAutomatica ? { ultimaAutomatica } : {}),
    ...(rapido ? { rapido } : {}),
    briefs,
    ...(agora ? { agora } : {}),
    ...(mapa ? { mapa: { ...(mapa.aprovado ? { aprovado: mapa.aprovado } : {}) } } : erroDoMapa ? { mapa: { erro: erroDoMapa } } : {}),
    nivel: nivelDoProjeto(p.rondaDir, perfil),
    ar: {
      frase: fraseDoAr(codigo),
      ...(codigo ? { origem: codigo.origem } : {}),
      ...(codigo?.branch ? { branch: codigo.branch } : {}),
      ...(codigo?.curto ? { curto: codigo.curto } : {}),
      ...(codigo?.anterior ? { anterior: codigo.anterior.curto } : {}),
      ...(codigo?.migrations_fora_do_ar?.faltam.length ? { migrationsForaDoAr: codigo.migrations_fora_do_ar.faltam } : {}),
    },
  };
}

/** Todas as suspeitas da leitura do código (para dizer o objeto de uma pista descartada). */
function lerTodasAsSuspeitas(rondaDir: string): Suspeita[] | undefined {
  try {
    return lerJson<Leitura>(pastasDoRapido(rondaDir).leitura)?.suspeitas;
  } catch {
    return undefined;
  }
}

/** Há alguma coisa em .ronda/dados/ que o painel mostra? */
export const temDados = (s: Situacao) => s.achados.length > 0 || s.rodadas > 0;

/** As vulnerabilidades abertas (aberto e corrigido) por perigo, na ordem da régua; sem as suspeitas fortes. */
export function abertosPorPerigo(s: Pick<Situacao, 'achados'>): Array<{ perigo: Danger | 'sem'; n: number }> {
  const abertos = s.achados.filter((a) => a.exposto && !ehSuspeita(a));
  return [...DANGERS, 'sem' as const]
    .map((perigo) => ({ perigo, n: abertos.filter((a) => (a.perigo ?? 'sem') === perigo).length }))
    .filter((x) => x.n > 0);
}

export const estaAberto = (a: Pick<AchadoNoPainel, 'status'>) => ABERTO(a.status);
/** Fechado no código, mas o laboratório do ar ainda o vê vazar: falta publicar o conserto. */
export const aindaNoAr = (a: Pick<AchadoNoPainel, 'status' | 'noAr'>) => a.status === 'fechado' && a.noAr?.estado === 'vazou';
