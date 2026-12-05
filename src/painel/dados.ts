// Os dados do painel: tudo o que a página mostra, lido do .ronda/ do projeto, sem rede e sem stack.
//
// O painel reflete o que está no ar: a versão vem de src/producao.ts, e um conserto só conta como publicado quando
// o commit dele chega à branch de produção. Nada aqui grava; arquivo estragado vira aviso, nunca erro.
import { existsSync } from 'node:fs';
import { DANGERS, ehSuspeita, estaAberto, loadFindingStates, loadInspections, nivelDe, type Danger, type FindingState, type Nivel } from '../achados.ts';
import { lerAprendizado, lerAutorizacao, lerPropostas, type Aprendizado, type Proposta } from '../automelhoria.ts';
import { lerCobertura, lerRodada, percentualConferido } from '../cobertura.ts';
import { areasAntigas, olhadasAntigas } from '../legado.ts';
import { estadoDaRegra, lerNegocio, type EstadoDaRegra, type Negocio } from '../negocio.ts';
import { lerPartesSe, PROJETO_INTEIRO, type AreaDoSistema } from '../partes.ts';
import { areasDesatualizadas, correcaoPublicada, fraseDoAr, gitDe, lerCodigoLido, type CodigoLido } from '../producao.ts';
import { caminhos, nomeDoProjeto, type Pasta } from '../projeto.ts';
import { areasParaConferir, versoesInspecionadas } from '../comandos/producao.ts';

export type StatusDaArea = 'vulneravel' | 'suspeitas' | 'limpa' | 'em-inspecao' | 'nunca';
export const ROTULO_DO_STATUS: Record<StatusDaArea, string> = {
  vulneravel: 'Vulnerável',
  suspeitas: 'Com suspeitas',
  limpa: 'Sem vulnerabilidades',
  'em-inspecao': 'Em inspeção',
  nunca: 'Não inspecionada',
};

export interface AchadoNoPainel {
  id: string;
  titulo: string;
  descricao?: string;
  risco?: string;
  corrigir?: string;
  causa?: string;
  objetos: string[];
  parte: string;
  area: string;
  ator: string;
  /** O nome do ator, do mapa do negócio. */
  atorNome?: string;
  perigo?: Danger;
  nivel: Nivel;
  status: FindingState['status'];
  prova?: string;
  motivo?: string;
  regra?: string;
  classe?: string;
  /** O conserto no código: aguardando (ainda não está no ar) ou publicada. */
  publicacao?: 'aguardando' | 'publicada';
  /** A última linha do histórico. */
  ultimo: { data: string; nota: string };
  /** A frase pronta para pedir ao Claude Code. */
  pedido: string;
}

export interface AreaNoPainel {
  nome: string;
  titulo: string;
  descricao?: string;
  status: StatusDaArea;
  /** Partes da área e quantas já foram olhadas. */
  partes: number;
  olhadas: number;
  /** Última inspeção (ISO). */
  ultima?: string;
  desatualizada?: string[];
  vulnerabilidades: AchadoNoPainel[];
  suspeitas: AchadoNoPainel[];
  /** A área só aparece nos achados (não está na lista das partes). */
  foraDaLista?: boolean;
}

export interface RegraNoPainel {
  id: string;
  texto: string;
  estado: EstadoDaRegra;
  testadaEm?: string;
  achados: string[];
  nota?: string;
}

export interface Situacao {
  projeto: string;
  geradoEm: string;
  /** A data da última inspeção (ISO). */
  ultimaInspecao?: string;
  ar: { frase: string; codigo?: CodigoLido; publicadoEm?: string };
  autorizacao?: { data: string; por: string };
  numeros: { vulnerabilidades: number; suspeitas: number; aguardandoPublicacao: number };
  evolucao: {
    conferido: { pct: number; conferidas: number; total: number; puladas: number };
    negocio: { atores: number; regras: number; testadas: number };
    fechadas: { fechadas: number; total: number };
  };
  areas: AreaNoPainel[];
  negocio?: Negocio;
  regras: RegraNoPainel[];
  aprendizado: Aprendizado[];
  propostas: Proposta[];
  rodadaAberta?: { areas: string[]; aberta_em: string };
  avisos: string[];
}

const PEDIDO_VULN = (f: Pick<AchadoNoPainel, 'id' | 'titulo'>) => `Ronda, corrija a vulnerabilidade ${f.id} (${f.titulo}).`;
const PEDIDO_SUSP = (f: Pick<AchadoNoPainel, 'id' | 'titulo'>) => `Ronda, comprove a suspeita ${f.id} (${f.titulo}).`;

const ordemDoPerigo = (p?: Danger) => (p ? DANGERS.indexOf(p) : DANGERS.length);

export interface OpcoesDoPainel {
  agora?: Date;
  /** Nos testes: sem git. */
  semGit?: boolean;
}

export function lerSituacao(p: Pasta, opcoes: OpcoesDoPainel = {}): Situacao {
  const arq = caminhos(p);
  const avisos: string[] = [];
  const tenta = <T>(o: string, f: () => T): T | undefined => {
    try {
      return f();
    } catch (err) {
      avisos.push(`${o}: ${(err as Error).message}`);
      return undefined;
    }
  };
  const negocio = tenta('O mapa do negócio', () => lerNegocio(arq.negocio));
  const { partes, erro } = lerPartesSe(arq.partes);
  if (erro) avisos.push(`A lista das partes: ${erro}`);
  const achados = tenta('O registro de achados', () => loadFindingStates(arq.achados)) ?? [];
  const inspecoes = loadInspections(arq.inspecoes);
  const antigas = olhadasAntigas(p.dadosDir);
  const cob = lerCobertura(arq.cobertura);
  const rodada = lerRodada(arq.rodada);
  const codigo = lerCodigoLido(p.dadosDir);
  const autorizacao = lerAutorizacao(p.dadosDir);

  // A publicação do conserto: o commit dele chegou à branch de produção?
  const git = !opcoes.semGit && codigo?.origem === 'producao' && codigo.commit ? gitDe(p.raiz) : undefined;
  const publicacao = (f: FindingState): AchadoNoPainel['publicacao'] => {
    if (f.status !== 'corrigido' || !f.correcao) return undefined;
    if (!git || !codigo?.commit) return 'aguardando';
    return correcaoPublicada(git, f.correcao.commit, codigo.commit) ? 'publicada' : 'aguardando';
  };
  const atorNome = new Map((negocio?.atores ?? []).map((a) => [a.id, a.nome]));
  const noPainel = (f: FindingState): AchadoNoPainel => {
    const titulo = f.texto?.titulo ?? f.history[0]?.note ?? f.target;
    const ult = f.history.at(-1)!;
    const base = { id: f.id, titulo };
    return {
      ...base,
      ...(f.texto?.descricao ? { descricao: f.texto.descricao } : {}),
      ...(f.texto?.risco ? { risco: f.texto.risco } : {}),
      ...(f.texto?.corrigir ? { corrigir: f.texto.corrigir } : {}),
      ...(f.texto?.causa ? { causa: f.texto.causa } : {}),
      objetos: f.texto?.objetos ?? [f.target],
      parte: f.target,
      area: f.area,
      ator: f.attacker,
      ...(atorNome.has(f.attacker) ? { atorNome: atorNome.get(f.attacker)! } : {}),
      ...(f.danger ? { perigo: f.danger } : {}),
      nivel: nivelDe(f),
      status: f.status,
      ...(f.prova ? { prova: f.prova } : {}),
      ...(f.motivo ?? f.reason ? { motivo: (f.motivo ?? f.reason)! } : {}),
      ...(f.regra ? { regra: f.regra } : {}),
      ...(f.classe ? { classe: f.classe } : {}),
      ...(publicacao(f) ? { publicacao: publicacao(f)! } : {}),
      ultimo: { data: ult.date, nota: ult.note },
      pedido: ehSuspeita(f) ? PEDIDO_SUSP(base) : PEDIDO_VULN(base),
    };
  };
  // Aberto é o que ainda vale no ar: o corrigido cujo conserto já foi publicado espera só o reteste.
  const abertos = achados.filter((f) => estaAberto(f)).map(noPainel);

  // As áreas: as da lista das partes; sem ela, as do mapa da 0.x; mais as que só aparecem nos achados.
  const base: AreaDoSistema[] = partes?.areas ?? areasAntigas(p.dadosDir);
  const nomes = new Set(base.map((a) => a.nome));
  const extras = [...new Set(achados.map((f) => f.area))].filter((a) => !nomes.has(a));
  const desatualizadas =
    partes && codigo?.origem === 'producao' && !opcoes.semGit ? areasDesatualizadas(p.raiz, areasParaConferir(partes), versoesInspecionadas(arq.inspecoes), codigo) : new Map<string, string[]>();
  const todas: Array<AreaDoSistema & { fora: boolean }> = [...base.map((a) => ({ ...a, fora: false })), ...extras.map((nome) => ({ nome, titulo: nome === PROJETO_INTEIRO ? 'Projeto inteiro' : nome, fora: true }))];
  const areas: AreaNoPainel[] = todas.map((a): AreaNoPainel => {
    const minhas = abertos.filter((f) => f.area === a.nome);
    const vulnerabilidades = minhas.filter((f) => f.nivel !== 'suspeita forte').sort((x, y) => ordemDoPerigo(x.perigo) - ordemDoPerigo(y.perigo));
    const suspeitas = minhas.filter((f) => f.nivel === 'suspeita forte').sort((x, y) => ordemDoPerigo(x.perigo) - ordemDoPerigo(y.perigo));
    const partesDaArea = partes?.partes.filter((x) => x.area === a.nome) ?? [];
    const olhadas = partesDaArea.filter((x) => cob.olhadas[x.id]).length;
    const ultima = [...inspecoes.filter((i) => i.area === a.nome && !i.live).map((i) => i.date), ...(antigas.get(a.nome) ? [antigas.get(a.nome)!.fim] : [])].sort().at(-1);
    const emRodada = rodada?.areas.includes(a.nome) ?? false;
    const status: StatusDaArea = vulnerabilidades.length ? 'vulneravel' : emRodada ? 'em-inspecao' : suspeitas.length ? 'suspeitas' : ultima ? 'limpa' : 'nunca';
    return {
      nome: a.nome,
      titulo: a.titulo,
      ...(a.descricao ? { descricao: a.descricao } : {}),
      status,
      partes: partesDaArea.length,
      olhadas,
      ...(ultima ? { ultima } : {}),
      ...(desatualizadas.get(a.nome) ? { desatualizada: desatualizadas.get(a.nome)! } : {}),
      vulnerabilidades,
      suspeitas,
      ...(a.fora ? { foraDaLista: true } : {}),
    };
  });
  const peso = (a: AreaNoPainel) => ['vulneravel', 'em-inspecao', 'suspeitas', 'nunca', 'limpa'].indexOf(a.status) * 10 + Math.min(...[...a.vulnerabilidades, ...a.suspeitas].map((f) => ordemDoPerigo(f.perigo)), 9);
  areas.sort((x, y) => peso(x) - peso(y));

  const porId = new Map(achados.map((f) => [f.id, { aberto: estaAberto(f), comprovada: !ehSuspeita(f) }]));
  const regras: RegraNoPainel[] = (negocio?.regras ?? []).map((r) => ({
    id: r.id,
    texto: r.texto,
    estado: estadoDaRegra(r, (id) => porId.get(id)),
    ...(r.testada_em ? { testadaEm: r.testada_em } : {}),
    achados: r.achados ?? [],
    ...(r.nota ? { nota: r.nota } : {}),
  }));

  const vulns = abertos.filter((f) => f.nivel !== 'suspeita forte');
  const comprovaveis = achados.filter((f) => f.status !== 'descartado' && !(f.status === 'aceito'));
  const fechadas = comprovaveis.filter((f) => f.status === 'fechado' && !ehSuspeita(f)).length;
  const totalVulns = comprovaveis.filter((f) => !ehSuspeita(f)).length;
  const datas = [...inspecoes.map((i) => i.date), ...[...antigas.values()].map((x) => x.fim)].sort();

  return {
    projeto: nomeDoProjeto(p.raiz, negocio),
    geradoEm: (opcoes.agora ?? new Date()).toISOString(),
    ...(datas.length ? { ultimaInspecao: datas.at(-1)! } : {}),
    ar: { frase: fraseDoAr(codigo), ...(codigo ? { codigo } : {}), ...(codigo?.data ? { publicadoEm: codigo.data } : {}) },
    ...(autorizacao ? { autorizacao: { data: autorizacao.data, por: autorizacao.por } } : {}),
    numeros: {
      // Vulnerabilidade aberta: provada e sem conserto. A corrigida que espera a publicação tem o número dela.
      vulnerabilidades: vulns.filter((f) => f.status === 'aberto').length,
      suspeitas: abertos.filter((f) => f.nivel === 'suspeita forte').length,
      aguardandoPublicacao: vulns.filter((f) => f.publicacao === 'aguardando').length,
    },
    evolucao: {
      conferido: percentualConferido(partes, cob),
      negocio: { atores: negocio?.atores.length ?? 0, regras: regras.length, testadas: regras.filter((r) => r.estado !== 'nao-testada').length },
      fechadas: { fechadas, total: totalVulns },
    },
    areas,
    ...(negocio ? { negocio } : {}),
    regras,
    aprendizado: lerAprendizado(arq.aprendizado),
    propostas: existsSync(arq.propostas) ? lerPropostas(arq.propostas) : [],
    ...(rodada ? { rodadaAberta: { areas: rodada.areas, aberta_em: rodada.aberta_em } } : {}),
    avisos,
  };
}
