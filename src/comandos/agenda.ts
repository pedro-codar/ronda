// `ronda atualizar` e `ronda agenda ligar|desligar|ver`: o painel acompanhando o que está no ar sozinho.
//
//   atualizar  o git fetch da branch de produção (o mesmo do `ronda producao`) e o painel de novo, com as áreas e as
//              partes que mudaram no ar, as correções que chegaram ao ar e o sistema conferido recalculados. Nada de
//              IA, nada de inspeção, nada fora de .ronda/dados. Calado quando dá certo; quando o fetch falha, não
//              apaga nada: anota o erro em agenda.json e o painel mostra.
//   agenda     a tarefa do sistema operacional que roda o `atualizar` (src/agenda.ts). Só quando a pessoa pede.
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import {
  A_CADA_MAX,
  A_CADA_MIN,
  A_CADA_PADRAO,
  acharNoPath,
  apagarArquivos,
  arquivosDoLancador,
  copiarLancador,
  executar,
  FalhaNaAgenda,
  fraseDoErro,
  gravarAgenda,
  gravarArquivos,
  gravarConfigDoLancador,
  lerAgenda,
  nodeDaTarefa,
  nomesDaTarefa,
  ondeDoRemoto,
  pastaDaAgenda,
  pastaDoClaude,
  pathDaTarefa,
  planoDaTarefa,
  rodarPassos,
  sistemaDaMaquina,
  tarefaExiste,
  tipoDoErro,
  type ConfigDaTarefa,
  type ErroDaAtualizacao,
  type EstadoDaAgenda,
  type Executor,
  type PlanoDaTarefa,
  type SistemaDaAgenda,
} from '../agenda.ts';
import { chaveDoPlugin } from '../lancador.mts';
import { LockTimeoutError, withLock } from '../lock.ts';
import { dataBr } from '../painel/pagina.ts';
import { gitDe, gravarCodigoLido, lerCodigoLido, lerProducao, prepararCodigo, type CodigoLido, type OpcoesDoCodigo } from '../producao.ts';
import { ConfigError, nomeDoProjeto } from '../projeto.ts';
import { negocioDe, projetoDe, UsageError, type Projeto, type Saida } from './comum.ts';
import { gravarPainel } from './situacao.ts';

/** O projeto precisa ter sido inspecionado: sem .ronda/, não há painel para acompanhar. */
function projetoInspecionado(pasta: string | undefined): Projeto {
  const p = projetoDe(pasta);
  if (!existsSync(p.rondaDir)) throw new ConfigError('O Ronda ainda não inspecionou este projeto (não há .ronda/): não há painel para atualizar.');
  mkdirSync(p.dadosDir, { recursive: true });
  return p;
}

/** A pasta está dentro dos plugins do Claude Code (<claude>/plugins)? */
function dentroDosPlugins(dir: string, claude: string): boolean {
  const rel = relative(resolve(join(claude, 'plugins')), resolve(dir));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

const estadoBase = (a: EstadoDaAgenda | undefined): EstadoDaAgenda => a ?? { versao: 1, ligada: false, a_cada_min: A_CADA_PADRAO };

// ---------------------------------------------------------------------------------------------------------
// ronda atualizar

export interface OpcoesDaAtualizacao {
  agora?: Date;
  versao?: string;
  /** Nos testes: o git e o fetch. */
  codigo?: Pick<OpcoesDoCodigo, 'git' | 'fetch'>;
  semGit?: boolean;
  /** Quanto esperar pela trava (outra atualização ou `ronda producao` rodando). */
  esperaMs?: number;
}

/** O que deu errado na leitura do ar, ou nada. */
function erroDaLeitura(p: Projeto, c: CodigoLido, anterior: EstadoDaAgenda | undefined, agora: Date, git: OpcoesDoCodigo['git']): ErroDaAtualizacao | undefined {
  const desde = anterior?.ultimo_erro?.desde ?? anterior?.ultimo_sucesso ?? agora.toISOString();
  if (c.fetch === 'falhou') {
    const remoto = c.remoto ?? lerProducao(p.rondaDir)?.remoto ?? 'origin';
    let url: string | undefined;
    try {
      url = (git ?? gitDe(p.raiz))(['remote', 'get-url', remoto]);
    } catch {
      // sem o endereço: "o repositório"
    }
    const detalhe = c.fetch_erro ?? 'o git fetch falhou';
    return { quando: agora.toISOString(), desde, tipo: tipoDoErro(detalhe), onde: ondeDoRemoto(url), detalhe };
  }
  if (c.origem === 'pasta') return { quando: agora.toISOString(), desde, tipo: 'sem-producao', detalhe: c.motivo ?? 'não achei o repositório remoto' };
  return undefined;
}

export function runAtualizar(pasta: string | undefined, o: OpcoesDaAtualizacao, out: Saida, err: Saida = out): number {
  const p = projetoInspecionado(pasta);
  const agora = o.agora ?? new Date();
  let erro: ErroDaAtualizacao | undefined;
  try {
    withLock(
      'producao',
      () => {
        const antes = lerCodigoLido(p.dadosDir);
        const c = prepararCodigo(p, { ...(o.codigo ?? {}), fetch: o.codigo?.fetch ?? 'sempre', agora, gravarDescoberta: false });
        // O fetch falhou e nem a versão de antes ficou à mão: volta o que se tinha lido (nada se apaga).
        if (c.origem === 'pasta' && antes?.origem === 'producao') gravarCodigoLido(p.dadosDir, { ...antes, fetch: 'falhou', ...(c.fetch_erro ? { fetch_erro: c.fetch_erro } : {}) });
        const anterior = lerAgenda(p.dadosDir);
        erro = erroDaLeitura(p, c, anterior, agora, o.codigo?.git);
        const { ultimo_erro: _velho, ...resto } = estadoBase(anterior);
        gravarAgenda(p.dadosDir, { ...resto, ultima_execucao: agora.toISOString(), ...(erro ? { ultimo_erro: erro } : { ultimo_sucesso: agora.toISOString() }) });
        // O Ronda novo traz o lançador novo: a tarefa passa a usá-lo na próxima vez.
        if (existsSync(arquivosDoLancador(p.dadosDir).lancador)) copiarLancador(p.dadosDir);
        gravarPainel(p, { agora, ...(o.versao ? { versao: o.versao } : {}), ...(o.semGit ? { semGit: true } : {}) });
      },
      { dir: p.arquivos.travas, what: 'ronda atualizar', ...(o.esperaMs !== undefined ? { waitMs: o.esperaMs } : {}) },
    );
  } catch (e) {
    // Outra atualização (ou um `ronda producao`) está lendo o ar agora: ela atualiza o painel.
    if (e instanceof LockTimeoutError) return 0;
    throw e;
  }
  if (!erro) return 0;
  err(fraseDoErro(erro, (iso) => dataBr(iso)));
  return 1;
}

// ---------------------------------------------------------------------------------------------------------
// ronda agenda ligar | desligar | ver

export interface OpcoesDaAgenda {
  aCada?: string;
  /** A pasta do Ronda que liga (o lançador procura a mais nova a partir dela). */
  ronda: string;
  versao?: string;
  agora?: Date;
  /** Nos testes: o sistema, quem roda os comandos, o ambiente e a casa do usuário. */
  sistema?: SistemaDaAgenda;
  executor?: Executor;
  env?: NodeJS.ProcessEnv;
  home?: string;
  uid?: number;
  /** A primeira atualização, logo depois de ligar (nos testes, sem rede). */
  atualizar?: (p: Projeto, err: Saida) => number;
}

function intervalo(t: string | undefined): number {
  if (t === undefined) return A_CADA_PADRAO;
  const n = Number(t);
  if (!Number.isInteger(n) || n < A_CADA_MIN || n > A_CADA_MAX) throw new UsageError(`--a-cada é em minutos, de ${A_CADA_MIN} a ${A_CADA_MAX} (o padrão é ${A_CADA_PADRAO}).`);
  return n;
}

/** A configuração da tarefa a partir do projeto e do ambiente. */
function configDaTarefa(p: Projeto, nomes: { nome: string; rotulo: string }, aCada: number, o: OpcoesDaAgenda): ConfigDaTarefa {
  const env = o.env ?? process.env;
  const node = nodeDaTarefa(env);
  return {
    ...nomes,
    node,
    lancador: arquivosDoLancador(p.dadosDir).lancador,
    projeto: p.raiz,
    aCada,
    path: pathDaTarefa(node, acharNoPath('git', env)),
    home: o.home ?? homedir(),
    agora: o.agora ?? new Date(),
    ...(o.uid !== undefined ? { uid: o.uid } : process.getuid ? { uid: process.getuid() } : {}),
    ...(env.SystemRoot ? { systemRoot: env.SystemRoot } : {}),
    ...(env.XDG_CONFIG_HOME ? { configHome: env.XDG_CONFIG_HOME } : {}),
  };
}

/** O plano da tarefa que está ligada (pelo nome gravado), para tirar ou conferir. */
function planoGravado(p: Projeto, a: EstadoDaAgenda, sistema: SistemaDaAgenda, o: OpcoesDaAgenda): PlanoDaTarefa {
  const nomes = a.tarefa && a.rotulo ? { nome: a.tarefa, rotulo: a.rotulo } : nomesDaTarefa(p.raiz, nomeDoProjeto(p.raiz, negocioDe(p)));
  return planoDaTarefa(sistema, configDaTarefa(p, nomes, a.a_cada_min, o));
}

const quando = (iso: string | undefined) => (iso ? dataBr(iso) : 'nunca');

function ligar(p: Projeto, o: OpcoesDaAgenda, out: Saida, err: Saida): number {
  const ex = o.executor ?? executar;
  const aCada = intervalo(o.aCada);
  const sistema = o.sistema ?? sistemaDaMaquina(process.platform, ex);
  if (!sistema) throw new FalhaNaAgenda('não achei como agendar neste sistema (nem o systemd do usuário nem o crontab).');
  const agora = o.agora ?? new Date();
  const plano = withLock(
    'agenda',
    () => {
      const anterior = lerAgenda(p.dadosDir);
      // Já ligada com outro nome (o projeto mudou de nome) ou noutro sistema: tira a antiga antes.
      const nomes = nomesDaTarefa(p.raiz, nomeDoProjeto(p.raiz, negocioDe(p)));
      if (anterior?.ligada && anterior.sistema && (anterior.rotulo !== nomes.rotulo || anterior.sistema !== sistema)) {
        const velho = planoGravado(p, anterior, anterior.sistema, o);
        rodarPassos(velho.desligar, ex);
        apagarArquivos(velho);
      }
      const cfg = configDaTarefa(p, nomes, aCada, o);
      // Quem liga: o plugin (a chave "ronda@<marketplace>", confirmada no installed_plugins.json) ou um clone. A tarefa
      // só roda o Ronda dessa mesma origem.
      const claude = pastaDoClaude(o.env ?? process.env);
      const plugin = chaveDoPlugin(o.ronda, claude);
      if (!plugin && dentroDosPlugins(o.ronda, claude)) throw new FalhaNaAgenda('não consegui confirmar de onde este Ronda foi instalado (o installed_plugins.json não o lista).');
      copiarLancador(p.dadosDir);
      gravarConfigDoLancador(p.dadosDir, { versao: 1, projeto: p.raiz, ronda: o.ronda, ...(plugin ? { plugin } : {}), claude, path: cfg.path });
      const novo = planoDaTarefa(sistema, cfg);
      try {
        gravarArquivos(novo);
        rodarPassos(novo.ligar, ex);
      } catch (e) {
        apagarArquivos(novo);
        rmSync(pastaDaAgenda(p.dadosDir), { recursive: true, force: true });
        throw e;
      }
      const { desligada_em: _d, ...resto } = estadoBase(anterior);
      gravarAgenda(p.dadosDir, { ...resto, versao: 1, ligada: true, a_cada_min: aCada, tarefa: novo.nome, rotulo: nomes.rotulo, sistema, ligada_em: agora.toISOString() });
      return novo;
    },
    { dir: p.arquivos.travas, what: 'ronda agenda ligar' },
  );
  out(`Atualização automática ligada: a cada ${aCada} min o Ronda lê o que está no ar (só o git fetch) e atualiza o painel, sem inspecionar nem gastar o plano.`);
  out(`A tarefa fica ${plano.onde}. Para desligar: "agenda desligar".`);
  // A primeira atualização agora: o painel já mostra que está acompanhando (ou o erro, se o git não lê).
  const r = (o.atualizar ?? ((pp, e) => runAtualizar(pp.raiz, { ...(o.versao ? { versao: o.versao } : {}), agora }, () => {}, e)))(p, err);
  if (r !== 0) out('A tarefa está ligada, mas a primeira leitura falhou (acima): o painel mostra o erro até a leitura voltar.');
  return 0;
}

function desligar(p: Projeto, o: OpcoesDaAgenda, out: Saida): number {
  const ex = o.executor ?? executar;
  const agora = o.agora ?? new Date();
  const plano = withLock(
    'agenda',
    () => {
      const a = estadoBase(lerAgenda(p.dadosDir));
      const sistema = a.sistema ?? o.sistema ?? sistemaDaMaquina(process.platform, ex);
      if (!sistema) throw new FalhaNaAgenda('não achei como agendar neste sistema (nem o systemd do usuário nem o crontab).');
      const plano = planoGravado(p, a, sistema, o);
      rodarPassos(plano.desligar, ex);
      apagarArquivos(plano);
      rmSync(pastaDaAgenda(p.dadosDir), { recursive: true, force: true });
      if (tarefaExiste(plano, ex)) throw new FalhaNaAgenda(`a tarefa continua ${plano.onde}: tire-a por lá.`);
      gravarAgenda(p.dadosDir, { ...a, ligada: false, desligada_em: agora.toISOString() });
      return plano;
    },
    { dir: p.arquivos.travas, what: 'ronda agenda desligar' },
  );
  gravarPainel(p, { agora, ...(o.versao ? { versao: o.versao } : {}) });
  out(`Atualização automática desligada: tirei a tarefa "${plano.nome}" e o painel fica na foto de agora.`);
  return 0;
}

function ver(p: Projeto, o: OpcoesDaAgenda, out: Saida): number {
  const a = lerAgenda(p.dadosDir);
  if (!a?.ligada) {
    out(`A atualização automática está desligada${a?.ultimo_sucesso ? `; a última leitura do ar foi em ${dataBr(a.ultimo_sucesso)}` : ''}. Para ligar: "agenda ligar".`);
    return 0;
  }
  const sistema = a.sistema ?? o.sistema ?? sistemaDaMaquina(process.platform, o.executor ?? executar);
  const plano = sistema ? planoGravado(p, a, sistema, o) : undefined;
  out(`Ligada: a cada ${a.a_cada_min} min${plano ? `, ${plano.onde}` : ''}.`);
  out(`Última execução: ${quando(a.ultima_execucao)}. Último sucesso: ${quando(a.ultimo_sucesso)}.`);
  if (a.ultimo_erro) out(`Último erro: ${fraseDoErro(a.ultimo_erro, (iso) => dataBr(iso))}${a.ultimo_erro.detalhe ? ` (${a.ultimo_erro.detalhe})` : ''}`);
  if (plano && !tarefaExiste(plano, o.executor ?? executar)) out('Aviso: a tarefa não está mais no sistema. Para voltar: "agenda ligar".');
  return 0;
}

export function runAgenda(pasta: string | undefined, sub: string | undefined, o: OpcoesDaAgenda, out: Saida, err: Saida = out): number {
  const p = projetoInspecionado(pasta);
  switch (sub) {
    case 'ligar':
      return ligar(p, o, out, err);
    case 'desligar':
      return desligar(p, o, out);
    case 'ver':
    case undefined:
      return ver(p, o, out);
    default:
      throw new UsageError('use: agenda ligar [--a-cada <min>] | agenda desligar | agenda ver.');
  }
}
