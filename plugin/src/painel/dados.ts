// Os dados do painel: tudo o que a página mostra, lido do .ronda/ do projeto, sem rede e sem stack.
//
// O painel reflete o que está no ar: a versão vem de src/producao.ts, um conserto só conta como publicado quando
// o commit dele chega à branch de produção, e uma parte só conta como conferida se a olhada dela ainda vale para o
// código do ar. Nada aqui grava dado: o único arquivo que a leitura escreve é a memória do que o git respondeu
// (.ronda/dados/producao/leitura-do-git.json, src/producao.ts), para a montagem seguinte não perguntar de novo. Arquivo
// estragado vira aviso, nunca erro.
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DANGERS, ehSuspeita, estaAberto, loadFindingStates, loadInspections, nivelDe, type Danger, type FindingState, type Nivel } from '../achados.ts';
import { erroAtual, lerAtualizacao, type ErroDaAtualizacao } from '../atualizacao.ts';
import { lerAutorizacao } from '../autorizacao.ts';
import { PASTA_DOS_BRIEFS } from '../brief.ts';
import { lerCobertura, lerRodada, NAO_DEU_PARA_VER, olhadaQueVale, percentualConferido, proximaArea } from '../cobertura.ts';
import { achadosDaLeitura, definicaoDe, fatosDaLeitura, FONTES, lerConexoes, origemDosAchados, resumoDaLeitura, situacaoDasConexoes, soContados, type FonteDaConexao, type SituacaoDaConexao } from '../conexoes.ts';
import { lerContas, type EstadoDaConta } from '../contas.ts';
import { estimativaDaArea, minutosDe, tempoEmTexto } from '../estimativa.ts';
import { lerEvidencias, passoEmTexto, type Evidencia } from '../evidencia.ts';
import { areasAntigas, olhadasAntigas } from '../legado.ts';
import { estadoDaRegra, lerNegocio, type EstadoDaRegra } from '../negocio.ts';
import { lerPartesSe, partesAtivas, PROJETO_INTEIRO, type AreaDoSistema } from '../partes.ts';
import { lerPendencias, naCaixa } from '../pendencias.ts';
import { ConsultasAoGit, correcoesNoAr, desatualizadasNoAr, fraseDoAr, gitDe, LeituraDoQueMudou, lerCodigoLido, lerProducao, pastasDaProducao, type CodigoLido, type Git } from '../producao.ts';
import { caminhos, nomeDoProjeto, type Pasta } from '../projeto.ts';
import { areasParaConferir, versoesInspecionadas } from '../comandos/producao.ts';
import { fichasDoCatalogo } from './catalogo.ts';

/**
 * O estado da área vem da cobertura, não só da data da inspeção: sem nenhuma parte conferida, "Não inspecionada";
 * com parte sem conferir, "Inspeção incompleta"; "Nenhuma vulnerabilidade encontrada" só com todas conferidas.
 */
export type StatusDaArea = 'vulneravel' | 'suspeitas' | 'limpa' | 'incompleta' | 'ate-onde-deu' | 'em-inspecao' | 'nunca';
export const ROTULO_DO_STATUS: Record<StatusDaArea, string> = {
  vulneravel: 'Vulnerável',
  suspeitas: 'Com suspeitas',
  limpa: 'Nenhuma vulnerabilidade encontrada',
  incompleta: 'Inspeção incompleta',
  'ate-onde-deu': 'Conferida até onde deu para ver',
  'em-inspecao': 'Em inspeção',
  nunca: 'Não inspecionada',
};

/** O selo da área, com o nível pelo nome (comprovada ao vivo, confirmada pelo código) e a inspeção incompleta. */
export function seloDaArea(a: Pick<AreaNoPainel, 'status' | 'partes' | 'olhadas' | 'vulnerabilidades'> & { semVer?: readonly unknown[] }): string {
  const semVer = a.semVer?.length ?? 0;
  const incompleta = a.partes > 0 && a.olhadas + semVer < a.partes;
  // A parte que não deu para ver só pelo código não é inspeção incompleta: falta uma conexão, e o selo diz isso.
  const resto = incompleta ? ' · inspeção incompleta' : semVer ? ` · ${semVer === 1 ? '1 parte não deu para ver' : `${semVer} partes não deu para ver`}` : '';
  if (a.status === 'vulneravel') {
    const nivel = a.vulnerabilidades.some((f) => f.nivel === 'comprovada') ? 'comprovada ao vivo' : 'confirmada pelo código';
    return `Vulnerável · ${nivel}${resto}`;
  }
  if (a.status === 'suspeitas') return `Com suspeitas${resto}`;
  if (a.status === 'incompleta') return `Inspeção incompleta · ${a.olhadas} de ${a.partes}`;
  if (a.status === 'ate-onde-deu') return `${ROTULO_DO_STATUS['ate-onde-deu']} · ${semVer === 1 ? '1 parte depende' : `${semVer} partes dependem`} de uma conexão`;
  return ROTULO_DO_STATUS[a.status];
}

/**
 * A última leitura do ar: quando deu certo (ou, sem leitura nenhuma, quando o painel foi gerado) e, se a última
 * tentativa falhou, por quê.
 */
export interface AtualizacaoNoPainel {
  em: string;
  erro?: ErroDaAtualizacao;
}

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
  /** O nome da classe no catálogo e o conserto dela numa frase. */
  classeTitulo?: string;
  classeConserto?: string;
  /** A prova gravada: o controle (quem tem direito) e a tentativa (o outro ator), sem segredo. */
  evidencias: Array<{ id: string; prova: string; veredito: string; controle?: string; tentativa: string; conclusao: string }>;
  /** Como foi provado que fechou (a evidência "protegido"). */
  fechamento?: string;
  /**
   * O conserto no código: aguardando (ainda não está no ar), aguardando-banco (chegou ao resto, mas o banco publica
   * por outro caminho e ainda não chegou lá) ou publicada.
   */
  publicacao?: 'aguardando' | 'aguardando-banco' | 'publicada';
  /**
   * O brief do conserto saiu há dias (`briefEm`, ISO) e nenhuma correção foi ligada: "conserto em andamento?", para
   * alguém conferir (o commit sem a marca "Ronda: F-NNN", ou o conserto que parou).
   */
  consertoEmAndamento?: { briefEm: string };
  /** O teste de regressão que o conserto deixou no projeto (o caminho). */
  teste?: string;
  /** A última linha do histórico. */
  ultimo: { data: string; nota: string };
  /** A frase pronta para pedir ao Claude Code. */
  pedido: string;
  /**
   * De que conexão o achado veio (a leitura dela o cita). O cartão dele fica na aba Conexões, dentro dessa conexão, e
   * não na lista da área; a área guarda só uma linha que leva até lá.
   */
  conexao?: { id: string; nome: string; fonte: FonteDaConexao };
}

/** Uma vulnerabilidade fechada, para a lista do painel: está protegida por um teste de regressão ou não. */
export interface FechadaNoPainel {
  id: string;
  titulo: string;
  /** O título da área. */
  area: string;
  /** Quando fechou (AAAA-MM-DD). */
  fechadaEm: string;
  /** O teste de regressão: o caminho, e se o arquivo ainda existe no projeto. */
  teste?: { caminho: string; existe: boolean };
  /** Por que ficou sem teste (o projeto não tem framework de teste, a pessoa não quis). */
  semTeste?: string;
  /** De que conexão ela veio, enquanto a leitura da conexão ainda a cita. */
  conexao?: { id: string; nome: string };
}

export interface AreaNoPainel {
  nome: string;
  titulo: string;
  descricao?: string;
  /** O app, quando o sistema tem mais de um. */
  app?: string;
  /** Quem usa a área (os nomes dos atores do mapa do negócio). */
  atores: string[];
  /** As regras do negócio que valem nesta área. */
  regras: Array<{ id: string; texto: string; estado: EstadoDaRegra }>;
  status: StatusDaArea;
  /** O que o selo diz: o estado, o nível da vulnerabilidade e a inspeção incompleta (seloDaArea). */
  selo: string;
  /** Partes da área e quantas estão conferidas na versão do ar (sem a pulada e sem a que mudou depois da olhada). */
  partes: number;
  olhadas: number;
  /** Última inspeção (ISO). */
  ultima?: string;
  desatualizada?: string[];
  /** O código da área mudou no ar depois da inspeção (pela área ou por uma parte): falta conferir. */
  mudouNoAr: boolean;
  /**
   * Todas as vulnerabilidades e suspeitas em aberto da área, venham de onde vierem: é o que decide o status dela. As
   * que vieram de uma conexão (`conexao`) têm o cartão na aba Conexões; a página mostra, na área, só uma linha.
   */
  vulnerabilidades: AchadoNoPainel[];
  suspeitas: AchadoNoPainel[];
  /** A área só aparece nos achados (não está na lista das partes). */
  foraDaLista?: boolean;
  /** A próxima área que o /ronda inspeciona: a primeira da lista (a ordem do risco) ainda não inspecionada. */
  proxima?: boolean;
  /** Quanto tempo a inspeção leva (a nunca olhada: "média, cerca de 25 min"; a incompleta: "falta cerca de 10 min"). */
  tempo?: string;
  /**
   * As partes que não deu para ver só pelo código (a proteção depende do que está ligado fora do repositório), com a
   * conexão que resolveria e a frase para pedir.
   */
  /** `lida`: a conexão que resolveria já foi lida depois da olhada, e não mostrou esta parte. */
  semVer: Array<{ parte: string; nota?: string; conexao?: string; conexaoId?: string; pedido?: string; lida?: boolean }>;
}

/**
 * Uma vulnerabilidade que veio de uma conexão: onde ela está no painel e o que a fonte disse dela. Em aberto
 * (`conexoes`), o cartão completo dela fica na própria aba Conexões, uma vez só: na conexão de origem (`cartao`); as
 * outras conexões que citam o mesmo achado só apontam para ele (`cartaoEm`). Fechada (`fechadas`), é a linha dela
 * na aba Fechadas. Sem `onde`, ela não está mais em nenhuma das duas.
 */
export interface VulnerabilidadeDaConexao {
  id: string;
  titulo?: string;
  onde?: 'conexoes' | 'fechadas';
  /** O cartão completo, o mesmo das áreas: só na conexão de origem. */
  cartao?: AchadoNoPainel;
  /** Nas outras conexões que citam o achado: a conexão em que o cartão está. */
  cartaoEm?: { id: string; nome: string };
  origem: string[];
}

/** Uma conexão (uma fonte de fora), para a aba Conexões do painel. */
export interface ConexaoNoPainel {
  id: string;
  nome: string;
  /** De onde ela vem: o grupo da aba (GitHub, este computador, provedor, site publicado). */
  fonte: FonteDaConexao;
  situacao: SituacaoDaConexao;
  /** O que ela destrava, numa frase de negócio. */
  destrava: string;
  /** O que a pessoa faz para ligar. */
  ligar: string;
  /** A frase pronta para pedir ao Claude Code. */
  pedido: string;
  /** Na desligada e na que não se aplica: por quê. */
  motivo?: string;
  /** Quando foi lida pela última vez (ISO). */
  lidaEm?: string;
  /** O que a leitura disse, numa frase. */
  resumo?: string;
  /** O que a leitura disse, em frases curtas e sem id de achado (os achados vão em `vulnerabilidades`). */
  fatos: string[];
  /** As vulnerabilidades que vieram desta conexão, com onde cada uma está no painel. */
  vulnerabilidades: VulnerabilidadeDaConexao[];
  /** O que ficou só contado, com o porquê (nunca como vulnerabilidade). */
  contados: string[];
  /** Na leitura do provedor: o conector da sessão também escreve (o Ronda usou só as leituras). */
  podeEscrever?: boolean;
}

/** Um grupo da aba Conexões: a fonte, o que ela é e as conexões dela. */
export interface FonteNoPainel {
  id: FonteDaConexao;
  nome: string;
  oQueE: string;
  conexoes: ConexaoNoPainel[];
  /** Todas as conexões da fonte estão desligadas pelo mesmo motivo: um "como ligar" só para o grupo. */
  ligarJunto?: { motivo: string; ligar: string; pedido: string };
  /** A frase pronta para pedir o conserto de todas as vulnerabilidades em aberto do grupo: só quando há alguma. */
  pedidoDeConserto?: string;
}

/**
 * As vulnerabilidades em aberto cujo cartão está na aba Conexões: as mesmas que o placar do topo conta (provadas e
 * sem conserto), com as críticas e as altas à parte, para o rótulo da aba sinalizar. As suspeitas vão em separado.
 */
export interface AbertasNasConexoes {
  vulnerabilidades: number;
  criticas: number;
  altas: number;
  suspeitas: number;
}

/** Uma conta de teste que o Ronda criou no sistema da pessoa, para a lista do painel. */
export interface ContaNoPainel {
  id: string;
  conta: string;
  /** O título da área em que nasceu. */
  area: string;
  criada: string;
  estado: EstadoDaConta;
  /** Na apagada, como; na mantida, o motivo. */
  detalhe?: string;
  /** Na apagada, quando. */
  apagadaEm?: string;
}

export interface Situacao {
  projeto: string;
  geradoEm: string;
  /** A data da última inspeção (ISO). */
  ultimaInspecao?: string;
  ar: { frase: string; codigo?: CodigoLido; publicadoEm?: string };
  autorizacao?: { data: string; por: string };
  /**
   * vulnerabilidades: as abertas, que são as comprovadas ao vivo (com a requisição gravada) mais as confirmadas pelo
   * código (o trecho prova sozinho); o topo mostra cada nível pelo nome.
   * aguardandoPublicacao: as vulnerabilidades corrigidas no código que ainda não estão no ar (o aviso do topo).
   * porGravidade: as mesmas vulnerabilidades comprovadas em aberto do primeiro cartão, por gravidade (o placar);
   * semGravidade: as que não têm gravidade anotada (achado antigo), para a soma bater com o cartão.
   */
  numeros: { vulnerabilidades: number; comprovadas: number; confirmadas: number; suspeitas: number; aguardandoPublicacao: number; porGravidade: Record<Danger, number>; semGravidade: number };
  /** O sistema conferido na versão do ar: `mudaram` são as partes olhadas cujo código mudou no ar depois da olhada. */
  conferido: { pct: number; conferidas: number; total: number; puladas: number; mudaram: number; semVer: number };
  areas: AreaNoPainel[];
  atualizacao: AtualizacaoNoPainel;
  rodadaAberta?: { areas: string[]; aberta_em: string };
  /** As áreas cuja tela saiu do sistema: fora do painel, com o histórico guardado. */
  arquivadas: Array<{ nome: string; titulo: string; em: string; motivo: string; achados: number }>;
  /** As perguntas de negócio esperando a pessoa (ronda pendencia lista). */
  pendencias: number;
  /** As contas de teste que o Ronda criou no sistema da pessoa (as apagadas também, com quando). */
  contasDeTeste: ContaNoPainel[];
  /**
   * As conexões: cada fonte de fora, ligada ou não, quando foi lida e o que destrava. `verificadas` é false antes da
   * primeira conferência. `fontes` são as mesmas conexões de `lista`, agrupadas por de onde vêm; `ligadas` de
   * `aplicaveis` (as que se aplicam a este projeto) e `abertas` (as vulnerabilidades em aberto que vieram delas) são
   * os números do rótulo da aba.
   */
  conexoes: { verificadas: boolean; lista: ConexaoNoPainel[]; fontes: FonteNoPainel[]; ligadas: number; aplicaveis: number; abertas: AbertasNasConexoes };
  /**
   * As vulnerabilidades fechadas (as provadas; a suspeita descartada não entra): `protegidas` são as que deixaram um
   * teste de regressão cujo arquivo ainda existe no projeto.
   */
  fechadas: { total: number; protegidas: number; lista: FechadaNoPainel[] };
  avisos: string[];
}

const PEDIDO_VULN = (f: Pick<AchadoNoPainel, 'id' | 'titulo'>) => `Ronda, corrija a vulnerabilidade ${f.id} (${f.titulo}).`;
const PEDIDO_SUSP = (f: Pick<AchadoNoPainel, 'id' | 'titulo'>) => `Ronda, comprove a suspeita ${f.id} (${f.titulo}).`;

/** Os dias desde o brief do conserto sem correção ligada até o painel perguntar "conserto em andamento?". */
export const DIAS_DO_BRIEF_SEM_CORRECAO = 3;

const ordemDoPerigo = (p?: Danger) => (p ? DANGERS.indexOf(p) : DANGERS.length);

export interface OpcoesDoPainel {
  agora?: Date;
  /** Nos testes: sem git. */
  semGit?: boolean;
  /** Nos testes: o git do projeto (para contar os processos). */
  git?: Git;
  /** Sem a memória do que o git já respondeu (.ronda/dados/producao/leitura-do-git.json): pergunta tudo e não grava. */
  semMemoria?: boolean;
  /** Nos testes e no perfil: recebe as consultas ao git desta montagem, depois de pronta. */
  aoConsultar?: (consultas: ConsultasAoGit) => void;
  /** A pasta do catálogo do Ronda (por padrão, a do plugin). */
  catalogo?: string;
}

const CATALOGO_DO_PLUGIN = join(import.meta.dirname, '..', '..', 'catalogo');

const evidenciaNoPainel = (e: Evidencia): AchadoNoPainel['evidencias'][number] => ({
  id: e.id,
  prova: e.prova,
  veredito: e.veredito,
  ...(e.controle ? { controle: passoEmTexto(e.controle) } : {}),
  tentativa: passoEmTexto(e.tentativa),
  conclusao: e.conclusao,
});

/** A última leitura do ar, para a linha do painel. */
export function atualizacaoNoPainel(estado: ReturnType<typeof lerAtualizacao>, codigo: CodigoLido | undefined, geradoEm: string): AtualizacaoNoPainel {
  const erro = erroAtual(estado);
  return { em: codigo?.fetch_ok_em ?? estado?.ultimo_sucesso ?? codigo?.lido_em ?? geradoEm, ...(erro ? { erro } : {}) };
}

/** A vulnerabilidade que o placar do topo conta: provada (não é suspeita) e ainda sem conserto. */
export const ehVulnerabilidadeAberta = (f: Pick<AchadoNoPainel, 'nivel' | 'status'>): boolean => f.nivel !== 'suspeita forte' && f.status === 'aberto';

/** O mesmo motivo, escrito com outra caixa, outro espaço ou sem o ponto final. */
const mesmoMotivo = (a: string, b: string): boolean => {
  const n = (x: string) => x.trim().toLowerCase().replace(/\s+/g, ' ').replace(/[.!]+$/, '');
  return n(a) === n(b);
};

/** O que o painel sabe de um achado citado por uma conexão: o título, o cartão (em aberto) ou que já fechou. */
export type AchadoCitado = { titulo: string; cartao?: AchadoNoPainel; fechada?: boolean };

/**
 * As conexões, para a aba do painel: a ligada com o que disse e as vulnerabilidades que vieram dela, a desligada com
 * o que destrava e como ligar, e todas agrupadas por de onde vêm. `achados` diz, de cada achado, o título e o cartão
 * dele (o em aberto) ou que já fechou. O cartão do achado em aberto entra uma vez só, na conexão de origem.
 */
export function conexoesNoPainel(registros: ReturnType<typeof lerConexoes>, agora: Date, commitDoAr?: string, achados: ReadonlyMap<string, AchadoCitado> = new Map()): Situacao['conexoes'] {
  const situacoes = situacaoDasConexoes(registros, agora, commitDoAr);
  const origem = origemDosAchados(situacoes);
  const lista = situacoes.map((c): ConexaoNoPainel => {
    const l = c.registro?.leitura;
    // A leitura só aparece na conexão que segue ligada: a que desligou depois mostra o motivo, não o resumo antigo.
    const lida = c.situacao === 'ligada' ? l : undefined;
    return {
      id: c.def.id,
      nome: c.def.nome,
      fonte: c.def.fonte,
      situacao: c.situacao,
      destrava: c.def.destrava,
      ligar: c.def.ligar,
      pedido: c.def.pedido,
      ...(c.registro?.motivo && c.situacao !== 'ligada' ? { motivo: c.registro.motivo } : {}),
      ...(lida ? { lidaEm: lida.em, resumo: resumoDaLeitura(lida) } : {}),
      fatos: lida ? fatosDaLeitura(lida) : [],
      vulnerabilidades: (lida ? achadosDaLeitura(lida) : []).map((x): VulnerabilidadeDaConexao => {
        const a = achados.get(x.achado);
        const de = origem.get(x.achado);
        const onde = a?.cartao ? { onde: 'conexoes' as const, ...(de && de.id !== c.def.id ? { cartaoEm: { id: de.id, nome: de.nome } } : { cartao: a.cartao }) } : a?.fechada ? { onde: 'fechadas' as const } : {};
        return { id: x.achado, ...(a ? { titulo: a.titulo } : {}), ...onde, origem: x.origem };
      }),
      contados: lida ? soContados(lida) : [],
      ...(lida?.tipo === 'ar' && lida.pode_escrever ? { podeEscrever: true } : {}),
    };
  });
  const fontes = FONTES.map((f): FonteNoPainel => {
    const conexoes = lista.filter((c) => c.fonte === f.id);
    const motivo = conexoes[0]?.motivo;
    // Um "como ligar" só: a fonte tem mais de uma conexão, todas desligadas, e o motivo é o mesmo.
    const juntas = f.ligarJunto && conexoes.length > 1 && motivo && conexoes.every((c) => c.situacao === 'desligada' && c.motivo && mesmoMotivo(c.motivo, motivo));
    const temAberta = conexoes.some((c) => c.vulnerabilidades.some((v) => v.cartao && ehVulnerabilidadeAberta(v.cartao)));
    return { id: f.id, nome: f.nome, oQueE: f.oQueE, conexoes, ...(juntas ? { ligarJunto: { motivo, ...f.ligarJunto! } } : {}), ...(temAberta ? { pedidoDeConserto: f.pedidoDeConserto } : {}) };
  });
  const cartoes = lista.flatMap((c) => c.vulnerabilidades.flatMap((v) => (v.cartao ? [v.cartao] : [])));
  const abertas = cartoes.filter(ehVulnerabilidadeAberta);
  return {
    verificadas: Object.keys(registros).length > 0,
    lista,
    fontes,
    ligadas: lista.filter((c) => c.situacao === 'ligada').length,
    aplicaveis: lista.filter((c) => c.situacao !== 'nao-se-aplica').length,
    abertas: {
      vulnerabilidades: abertas.length,
      criticas: abertas.filter((f) => f.perigo === 'critico').length,
      altas: abertas.filter((f) => f.perigo === 'alto').length,
      suspeitas: cartoes.filter((f) => f.nivel === 'suspeita forte').length,
    },
  };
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
  const evidencias = new Map((tenta('As evidências', () => lerEvidencias(p.dadosDir)) ?? []).map((e) => [e.id, e]));
  const fichas = tenta('O catálogo', () => fichasDoCatalogo(opcoes.catalogo ?? CATALOGO_DO_PLUGIN, p.rondaDir)) ?? new Map();
  const registros = tenta('As conexões', () => lerConexoes(arq.conexoes)) ?? {};
  const pendencias = naCaixa(tenta('A caixa de pendências', () => lerPendencias(p.dadosDir)) ?? []).filter((x) => x.estado === 'aberta').length;
  // O achado de uma área arquivada cuja parte continua no ar (e foi para outra área) aparece na área nova.
  const arquivadasNomes = new Set((partes?.areas ?? []).filter((a) => a.arquivada).map((a) => a.nome));
  const areaDaParte = new Map((partes ? partesAtivas(partes) : []).flatMap((x) => [[x.id, x.area] as const, [x.nome, x.area] as const]));
  const areaDe = (f: FindingState): string => (arquivadasNomes.has(f.area) ? (areaDaParte.get(f.target) ?? f.area) : f.area);

  // As consultas ao git desta montagem: todas em lote, uma vez só (num projeto grande, um processo por achado ou por
  // versão olhada levava segundos), e com a memória do que o git já respondeu a uma montagem anterior: enquanto o
  // commit de produção e o HEAD forem os mesmos, a montagem abre um processo do git (o que confere o HEAD) e mais nenhum.
  const oGit = opcoes.git ?? gitDe(p.raiz);
  const git = !opcoes.semGit && codigo?.origem === 'producao' && codigo.commit ? (opcoes.semMemoria ? new ConsultasAoGit(oGit) : ConsultasAoGit.comMemoria(oGit, { arquivo: pastasDaProducao(p.dadosDir).leituraDoGit, raiz: p.raiz, producao: codigo.commit })) : undefined;
  const producao = lerProducao(p.rondaDir);
  // A publicação do conserto: o commit dele chegou à branch de produção? Todos os consertos de uma vez.
  const consertos = [...new Set(achados.flatMap((f) => (f.status === 'corrigido' && f.correcao ? [f.correcao.commit] : [])))];
  const noAr = git && codigo?.commit && consertos.length ? correcoesNoAr(git, consertos, codigo.commit, producao) : new Map<string, string | undefined>();
  const publicacao = (f: FindingState): AchadoNoPainel['publicacao'] => {
    if (f.status !== 'corrigido' || !f.correcao) return undefined;
    return (noAr.get(f.correcao.commit) as AchadoNoPainel['publicacao']) ?? 'aguardando';
  };
  // O brief saiu há dias e nenhum commit do conserto foi ligado: alguém confere.
  const agoraMs = (opcoes.agora ?? new Date()).getTime();
  const emAndamento = (f: FindingState): AchadoNoPainel['consertoEmAndamento'] => {
    if (f.status !== 'aberto' || f.correcao) return undefined;
    let briefEm: Date;
    try {
      briefEm = statSync(join(p.dadosDir, PASTA_DOS_BRIEFS, `${f.id}.md`)).mtime;
    } catch {
      return undefined;
    }
    return agoraMs - briefEm.getTime() >= DIAS_DO_BRIEF_SEM_CORRECAO * 86_400_000 ? { briefEm: briefEm.toISOString() } : undefined;
  };
  const atorNome = new Map((negocio?.atores ?? []).map((a) => [a.id, a.nome]));
  // De que conexão veio cada achado: o que a leitura dela cita. O cartão desses fica na aba Conexões.
  const origem = origemDosAchados(situacaoDasConexoes(registros, opcoes.agora ?? new Date(), codigo?.curto));
  const noPainel = (f: FindingState): AchadoNoPainel => {
    const de = origem.get(f.id);
    const titulo = f.texto?.titulo ?? f.history[0]?.note ?? f.target;
    const ult = f.history.at(-1)!;
    const base = { id: f.id, titulo };
    const pub = publicacao(f);
    const andamento = emAndamento(f);
    return {
      ...base,
      ...(f.texto?.descricao ? { descricao: f.texto.descricao } : {}),
      ...(f.texto?.risco ? { risco: f.texto.risco } : {}),
      ...(f.texto?.corrigir ? { corrigir: f.texto.corrigir } : {}),
      ...(f.texto?.causa ? { causa: f.texto.causa } : {}),
      objetos: f.texto?.objetos ?? [f.target],
      parte: f.target,
      area: areaDe(f),
      ator: f.attacker,
      ...(atorNome.has(f.attacker) ? { atorNome: atorNome.get(f.attacker)! } : {}),
      ...(f.danger ? { perigo: f.danger } : {}),
      nivel: nivelDe(f),
      status: f.status,
      ...(f.prova ? { prova: f.prova } : {}),
      ...(f.motivo ?? f.reason ? { motivo: (f.motivo ?? f.reason)! } : {}),
      ...(f.regra ? { regra: f.regra } : {}),
      ...(f.classe ? { classe: f.classe } : {}),
      ...(f.classe && fichas.get(f.classe) ? { classeTitulo: fichas.get(f.classe)!.titulo, ...(fichas.get(f.classe)!.conserto ? { classeConserto: fichas.get(f.classe)!.conserto } : {}) } : {}),
      evidencias: (f.evidencias ?? []).flatMap((id) => (evidencias.get(id) ? [evidenciaNoPainel(evidencias.get(id)!)] : [])),
      ...(f.fechamento ? { fechamento: f.fechamento } : {}),
      ...(pub ? { publicacao: pub } : {}),
      ...(andamento ? { consertoEmAndamento: andamento } : {}),
      ...(f.teste ? { teste: f.teste.caminho } : {}),
      ultimo: { data: ult.date, nota: ult.note },
      pedido: ehSuspeita(f) ? PEDIDO_SUSP(base) : PEDIDO_VULN(base),
      ...(de ? { conexao: { id: de.id, nome: de.nome, fonte: de.fonte } } : {}),
    };
  };
  // Aberto é o que ainda vale no ar: o corrigido cujo conserto já foi publicado espera só o reteste. O de uma área
  // arquivada cuja parte saiu do ar fica no histórico dela.
  const abertos = achados.filter((f) => estaAberto(f) && !arquivadasNomes.has(areaDe(f))).map(noPainel);

  const porId = new Map(achados.map((f) => [f.id, { aberto: estaAberto(f), comprovada: !ehSuspeita(f) }]));
  // As áreas: as da lista das partes; sem ela, as do mapa da 0.x; mais as que só aparecem nos achados.
  const base: AreaDoSistema[] = (partes?.areas ?? areasAntigas(p.dadosDir)).filter((a) => !a.arquivada);
  const nomes = new Set([...base.map((a) => a.nome), ...arquivadasNomes]);
  const extras = [...new Set(achados.map(areaDe))].filter((a) => !nomes.has(a));
  const comProducao = partes && codigo?.origem === 'producao' && !opcoes.semGit;
  // O que mudou no ar depois das olhadas: os arquivos que mudaram são pedidos ao git numa pergunta só e os esquemas são
  // lidos uma vez, para as áreas e para as partes. A parte olhada numa versão anterior cujo código mudou no ar volta a
  // contar como não conferida.
  const leitura = comProducao ? new LeituraDoQueMudou(codigo.pasta, git) : undefined;
  const mudouNoAr = comProducao ? desatualizadasNoAr(p.raiz, areasParaConferir(partes), versoesInspecionadas(arq.inspecoes), partesAtivas(partes), cob.olhadas, codigo, { ...(git ? { git } : {}), ...(leitura ? { leitura } : {}) }) : undefined;
  const desatualizadas = mudouNoAr?.areas ?? new Map<string, string[]>();
  const partesVelhas = mudouNoAr?.partes ?? new Set<string>();
  // O git não é mais consultado daqui para baixo: o que ele respondeu de novo fica para a próxima montagem.
  if (git) {
    leitura?.guardar();
    git.guardar();
    opcoes.aoConsultar?.(git);
  }
  const todas: Array<AreaDoSistema & { fora: boolean }> = [...base.map((a) => ({ ...a, fora: false })), ...extras.map((nome) => ({ nome, titulo: nome === PROJETO_INTEIRO ? 'Projeto inteiro' : nome, fora: true }))];
  const areas: AreaNoPainel[] = todas.map((a): AreaNoPainel => {
    const minhas = abertos.filter((f) => f.area === a.nome);
    const vulnerabilidades = minhas.filter((f) => f.nivel !== 'suspeita forte').sort((x, y) => ordemDoPerigo(x.perigo) - ordemDoPerigo(y.perigo));
    const suspeitas = minhas.filter((f) => f.nivel === 'suspeita forte').sort((x, y) => ordemDoPerigo(x.perigo) - ordemDoPerigo(y.perigo));
    const partesDaArea = partes?.partes.filter((x) => x.area === a.nome) ?? [];
    const daArea = (negocio?.regras ?? []).filter((r) => r.areas?.includes(a.nome));
    const vale = (x: (typeof partesDaArea)[number]) => olhadaQueVale(x, cob.olhadas[x.id]);
    const olhadas = partesDaArea.filter((x) => vale(x) && vale(x)!.resultado !== 'pulada' && vale(x)!.resultado !== NAO_DEU_PARA_VER && !partesVelhas.has(x.id)).length;
    // A que mudou no ar depois da olhada volta a faltar conferir, mesmo a que não tinha dado para ver.
    const semVer = partesDaArea
      .filter((x) => vale(x)?.resultado === NAO_DEU_PARA_VER && !partesVelhas.has(x.id))
      .map((x) => {
        const o = vale(x)!;
        const d = o.conexao ? definicaoDe(o.conexao) : undefined;
        const lidaEm = o.conexao ? registros[o.conexao]?.leitura?.em : undefined;
        const lida = Boolean(lidaEm && registros[o.conexao!]!.estado === 'ligada');
        return { parte: x.id, ...(o.nota ? { nota: o.nota } : {}), ...(d ? { conexao: d.nome, conexaoId: d.id, ...(lida ? { lida } : { pedido: d.pedido }) } : {}) };
      });
    const ultima = [...inspecoes.filter((i) => i.area === a.nome && !i.live).map((i) => i.date), ...(antigas.get(a.nome) ? [antigas.get(a.nome)!.fim] : [])].sort().at(-1);
    const emRodada = rodada?.areas.includes(a.nome) ?? false;
    const mudou = Boolean(desatualizadas.get(a.nome)) || partesDaArea.some((x) => partesVelhas.has(x.id));
    // Com a lista das partes, a cobertura decide: a data da inspeção sozinha não diz que a área foi olhada.
    const semConferir = partesDaArea.length > 0 && olhadas < partesDaArea.length;
    // Nunca olhada: nenhuma parte tem olhada (a pulada não conta). A que mudou no ar depois da olhada foi olhada antes.
    const nuncaOlhada = partesDaArea.length > 0 && partesDaArea.every((x) => !cob.olhadas[x.id] || cob.olhadas[x.id]!.resultado === 'pulada');
    const status: StatusDaArea = vulnerabilidades.length
      ? 'vulneravel'
      : emRodada
        ? 'em-inspecao'
        : suspeitas.length
          ? 'suspeitas'
          : nuncaOlhada
            ? 'nunca'
            : semConferir && olhadas + semVer.length >= partesDaArea.length
              ? ultima
                ? 'ate-onde-deu'
                : 'nunca'
              : semConferir
                ? 'incompleta'
              : ultima
                ? 'limpa'
                : 'nunca';
    const base = { status, partes: partesDaArea.length, olhadas, vulnerabilidades, semVer };
    const faltam = partesDaArea.length - olhadas - semVer.length;
    const tempo = status === 'nunca' && partesDaArea.length ? estimativaDaArea(partesDaArea.length).frase : faltam > 0 && status !== 'em-inspecao' ? `falta ${tempoEmTexto(minutosDe(faltam))}` : undefined;
    return {
      nome: a.nome,
      titulo: a.titulo,
      ...(a.descricao ? { descricao: a.descricao } : {}),
      ...(a.app ? { app: a.app } : {}),
      atores: (a.atores ?? []).map((x) => atorNome.get(x) ?? x),
      regras: daArea.map((r) => ({ id: r.id, texto: r.texto, estado: estadoDaRegra(r, (id) => porId.get(id)) })),
      status,
      selo: seloDaArea(base),
      partes: partesDaArea.length,
      olhadas,
      ...(ultima && !nuncaOlhada ? { ultima } : {}),
      ...(desatualizadas.get(a.nome) ? { desatualizada: desatualizadas.get(a.nome)! } : {}),
      mudouNoAr: Boolean(ultima) && mudou,
      vulnerabilidades,
      suspeitas,
      ...(a.fora ? { foraDaLista: true } : {}),
      ...(tempo ? { tempo } : {}),
      semVer,
    };
  });
  // A próxima do /ronda: a primeira da lista, na ordem do risco, ainda não inspecionada (sem rodada aberta).
  const nomeDaProxima = rodada || !partes ? undefined : proximaArea(partes, inspecoes, [], cob)?.nome;
  const proxima = nomeDaProxima ? areas.find((x) => x.nome === nomeDaProxima) : !partes && !rodada ? areas.find((x) => x.status === 'nunca' && !x.foraDaLista) : undefined;
  if (proxima) proxima.proxima = true;
  const peso = (a: AreaNoPainel) => ['vulneravel', 'em-inspecao', 'suspeitas', 'incompleta', 'ate-onde-deu', 'nunca', 'limpa'].indexOf(a.status) * 10 + Math.min(...[...a.vulnerabilidades, ...a.suspeitas].map((f) => ordemDoPerigo(f.perigo)), 9);
  areas.sort((x, y) => peso(x) - peso(y));

  // As fechadas: cada uma com o teste de regressão que ficou no projeto, ou sem. O arquivo que sumiu (da pasta de
  // trabalho e do que está no ar) não protege mais.
  const tituloDaArea = new Map((partes?.areas ?? []).map((a) => [a.nome, a.titulo]));
  const existeNoProjeto = (caminho: string) => [p.raiz, ...(codigo?.origem === 'producao' ? [codigo.pasta] : [])].some((pasta) => existsSync(join(pasta, ...caminho.split('/'))));
  const listaDeFechadas: FechadaNoPainel[] = achados
    .filter((f) => f.status === 'fechado' && !ehSuspeita(f))
    .map((f) => ({
      id: f.id,
      titulo: f.texto?.titulo ?? f.target,
      area: tituloDaArea.get(areaDe(f)) ?? areaDe(f),
      fechadaEm: f.history.findLast((h) => h.status === 'fechado')?.date ?? f.history.at(-1)!.date,
      ...(f.teste ? { teste: { caminho: f.teste.caminho, existe: existeNoProjeto(f.teste.caminho) } } : {}),
      ...(f.semTeste && !f.teste ? { semTeste: f.semTeste.motivo } : {}),
      ...(origem.get(f.id) ? { conexao: { id: origem.get(f.id)!.id, nome: origem.get(f.id)!.nome } } : {}),
    }))
    .sort((x, y) => y.fechadaEm.localeCompare(x.fechadaEm) || x.id.localeCompare(y.id));

  // O que a aba Conexões precisa de cada achado citado por uma leitura: o cartão dele (em aberto) ou que já fechou.
  const achadosCitados = new Map<string, AchadoCitado>(achados.map((f) => [f.id, { titulo: f.texto?.titulo ?? f.target }]));
  for (const f of abertos) achadosCitados.set(f.id, { titulo: f.titulo, cartao: f });
  for (const f of listaDeFechadas) achadosCitados.set(f.id, { titulo: f.titulo, fechada: true });

  const vulns = abertos.filter((f) => f.nivel !== 'suspeita forte');
  // Vulnerabilidade aberta: provada e sem conserto. A corrigida que espera a publicação tem o número dela.
  const emAberto = vulns.filter((f) => f.status === 'aberto');
  const datas = [...inspecoes.map((i) => i.date), ...[...antigas.values()].map((x) => x.fim)].sort();
  const geradoEm = (opcoes.agora ?? new Date()).toISOString();

  return {
    projeto: nomeDoProjeto(p.raiz, negocio),
    geradoEm,
    ...(datas.length ? { ultimaInspecao: datas.at(-1)! } : {}),
    ar: { frase: fraseDoAr(codigo), ...(codigo ? { codigo } : {}), ...(codigo?.data ? { publicadoEm: codigo.data } : {}) },
    ...(autorizacao ? { autorizacao: { data: autorizacao.data, por: autorizacao.por } } : {}),
    numeros: {
      vulnerabilidades: emAberto.length,
      comprovadas: emAberto.filter((f) => f.nivel === 'comprovada').length,
      confirmadas: emAberto.filter((f) => f.nivel === 'confirmada pelo código').length,
      suspeitas: abertos.filter((f) => f.nivel === 'suspeita forte').length,
      aguardandoPublicacao: vulns.filter((f) => f.publicacao === 'aguardando' || f.publicacao === 'aguardando-banco').length,
      porGravidade: Object.fromEntries(DANGERS.map((g) => [g, emAberto.filter((f) => f.perigo === g).length])) as Record<Danger, number>,
      semGravidade: emAberto.filter((f) => !f.perigo).length,
    },
    conferido: percentualConferido(partes, cob, partesVelhas),
    areas,
    atualizacao: atualizacaoNoPainel(lerAtualizacao(p.dadosDir), codigo, geradoEm),
    ...(rodada ? { rodadaAberta: { areas: rodada.areas, aberta_em: rodada.aberta_em } } : {}),
    arquivadas: (partes?.areas ?? [])
      .filter((a) => a.arquivada)
      .map((a) => ({ nome: a.nome, titulo: a.titulo, em: a.arquivada!.em, motivo: a.arquivada!.motivo, achados: achados.filter((f) => f.area === a.nome).length })),
    pendencias,
    contasDeTeste: (tenta('As contas de teste', () => lerContas(arq.contas)) ?? []).map((c) => ({
      id: c.id,
      conta: c.conta,
      area: (partes?.areas ?? []).find((a) => a.nome === c.area)?.titulo ?? c.area,
      criada: c.criada_em,
      estado: c.estado,
      ...(c.estado === 'apagada' && c.apagada ? { detalhe: c.apagada.como, apagadaEm: c.apagada.em } : {}),
      ...(c.estado === 'mantida' && c.mantida ? { detalhe: c.mantida.motivo } : {}),
    })),
    conexoes: conexoesNoPainel(registros, opcoes.agora ?? new Date(), codigo?.curto, achadosCitados),
    fechadas: { total: listaDeFechadas.length, protegidas: listaDeFechadas.filter((f) => f.teste?.existe).length, lista: listaDeFechadas },
    avisos,
  };
}
