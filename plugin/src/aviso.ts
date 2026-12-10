// O aviso da abertura da sessão: uma linha, só quando há novidade, e nunca um atraso.
//
// O Ronda só trabalhava quando era chamado. Agora, ao abrir uma sessão do Claude Code num projeto que ele já
// inspecionou, o gancho do plugin (hooks/hooks.json, que roda hooks/aviso.mjs) chama `avisoDaSessao` daqui. Ela diz
// uma linha quando há algo novo desde o último aviso, e mais nada:
//
//   - parte sensível do sistema cujo código mudou no ar desde a última inspeção dela;
//   - vulnerabilidade com a correção já no ar, esperando a conferência de que fechou;
//   - correção feita há dias que ainda não apareceu no ar;
//   - vulnerabilidade grave que segue aberta há muito tempo.
//
// As regras deste arquivo, que os testes cobram (test/aviso.test.ts):
//
//   1. A linha só leva texto fixo e números. Nenhum título de achado, nome de arquivo, de parte ou de área entra
//      nela: a linha vai para o contexto do Claude, e texto do projeto ali seria porta para instrução plantada.
//   2. Sem rede. O que está no ar é o que o git daqui já sabe (a branch do remoto que a pessoa já buscou ou enviou),
//      lido direto dos arquivos do .git. Nada de fetch.
//   3. No máximo UM processo do git por abertura (um `diff-tree --stdin` com todas as perguntas juntas), e nenhum
//      quando nada mudou desde a última conferência: o que foi visto fica guardado.
//   4. Só leitura, fora do arquivo do próprio aviso (.ronda/dados/aviso.json: o que já foi avisado, o que foi visto
//      e se a pessoa desligou).
//   5. Qualquer erro vira silêncio. Sem .ronda/, sem novidade, com o aviso desligado: nada.
//
// Este módulo só carrega o src/toca.ts e os módulos do próprio Node, para abrir rápido.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { caminhoLimpo, ehEsquema, naoRodaNoAr, nomeParaCitar } from './toca.ts';

/** Os dias que uma vulnerabilidade grave fica aberta até o aviso lembrar dela. */
export const DIAS_DA_GRAVE = 7;
/** Os dias que uma correção espera aparecer no ar até o aviso dizer que não a viu. */
export const DIAS_DA_CORRECAO = 3;
/** Quanto o único processo do git pode demorar antes de o aviso desistir dele (e ficar calado sobre o que dependia). */
export const LIMITE_DO_GIT_MS = 2_000;
/** As versões diferentes (uma por rodada antiga) que cabem na pergunta única ao git. */
const LIMITE_DE_VERSOES = 40;
/** Os arquivos de esquema lidos para saber que parte eles citam. */
const LIMITE_DE_ESQUEMAS = 40;
const LIMITE_DO_ESQUEMA = 512 * 1024;

export const ARQUIVO_DO_AVISO = 'aviso.json';

/** Os números do aviso: é só isto, e o texto fixo, que a linha leva. */
export interface NumerosDoAviso {
  /** Partes do mapa cujo código mudou no ar desde a última olhada. */
  mudaram: number;
  /** Vulnerabilidades com a correção já no ar, esperando a conferência. */
  esperam: number;
  /** Correções feitas há dias que ainda não apareceram no ar. */
  foraDoAr: number;
  /** Vulnerabilidades graves abertas há muito tempo. */
  graves: number;
}

const SEM_NOVIDADE: NumerosDoAviso = { mudaram: 0, esperam: 0, foraDoAr: 0, graves: 0 };

export interface EstadoDoAviso {
  versao: 1;
  /** A pessoa pediu para não receber o aviso neste projeto. */
  desligado?: { em: string };
  /** A última conferência: a chave do que foi lido (sem mudança, nada é lido de novo), os itens e os números. */
  visto?: { chave: string; itens: string[]; numeros: NumerosDoAviso };
  /** Os itens já avisados (códigos curtos, sem texto do projeto) e quando. */
  avisado?: { itens: string[]; em: string };
}

/** O git do aviso: os argumentos e o que vai para o stdin. Nos testes, um contador. */
export type GitDoAviso = (args: string[], entrada: string) => string;

export interface OpcoesDoAviso {
  agora?: Date;
  git?: GitDoAviso;
  /** Grava o que foi visto e o que foi avisado (o padrão). O `aviso ver` não grava nada. */
  gravar?: boolean;
}

export interface ResultadoDoAviso {
  /** A linha a dizer agora; undefined quando não há novidade, o aviso está desligado ou o projeto não tem .ronda/. */
  linha?: string;
  numeros: NumerosDoAviso;
  desligado: boolean;
  /** Tem .ronda/dados (o Ronda já trabalhou neste projeto nesta máquina)? */
  inspecionado: boolean;
  /** Quantos itens são novos desde o último aviso. */
  novos: number;
  /** Quantos processos do git esta conferência abriu (0 ou 1). */
  processosGit: number;
}

// ---------------------------------------------------------------------------------------------------------
// A linha: texto fixo e números

const n1 = (n: number, um: string, varios: string): string => (n === 1 ? `1 ${um}` : `${n} ${varios}`);

export const PEDIDOS_DO_AVISO = {
  mudaram: 'Ronda, revise o que mudou',
  esperam: 'Ronda, confira as correções',
  graves: 'Ronda, corrija as vulnerabilidades graves',
  foraDoAr: 'Ronda, o que falta publicar?',
  varios: 'Ronda, o que há de novo?',
  desligar: 'Ronda, pare de me avisar',
} as const;

/** Cada novidade numa oração. Só entra número inteiro: o que não for vira zero. */
export function fatosDoAviso(numeros: NumerosDoAviso): Array<{ tipo: keyof NumerosDoAviso; texto: string }> {
  const n = (x: unknown): number => (typeof x === 'number' && Number.isInteger(x) && x > 0 ? x : 0);
  const out: Array<{ tipo: keyof NumerosDoAviso; texto: string }> = [];
  if (n(numeros.mudaram)) out.push({ tipo: 'mudaram', texto: `${n1(n(numeros.mudaram), 'parte sensível do sistema mudou', 'partes sensíveis do sistema mudaram')} no ar desde a última inspeção` });
  if (n(numeros.esperam)) out.push({ tipo: 'esperam', texto: n1(n(numeros.esperam), 'correção de vulnerabilidade espera a conferência de que fechou', 'correções de vulnerabilidade esperam a conferência de que fecharam') });
  if (n(numeros.graves)) out.push({ tipo: 'graves', texto: `${n1(n(numeros.graves), 'vulnerabilidade grave segue aberta', 'vulnerabilidades graves seguem abertas')} há mais de ${DIAS_DA_GRAVE} dias` });
  if (n(numeros.foraDoAr)) out.push({ tipo: 'foraDoAr', texto: `${n1(n(numeros.foraDoAr), 'correção feita', 'correções feitas')} há mais de ${DIAS_DA_CORRECAO} dias ainda não ${n(numeros.foraDoAr) === 1 ? 'apareceu' : 'apareceram'} no ar` });
  return out;
}

/** A linha do aviso, ou '' sem novidade. Uma linha só, em linguagem de negócio, com o que pedir e como desligar. */
export function linhaDoAviso(numeros: NumerosDoAviso): string {
  const fatos = fatosDoAviso(numeros);
  if (!fatos.length) return '';
  const pedido = fatos.length > 1 ? PEDIDOS_DO_AVISO.varios : PEDIDOS_DO_AVISO[fatos[0]!.tipo];
  return `Ronda: ${fatos.map((f) => f.texto).join('; ')}. Para ver, diga: "${pedido}". Para não receber este aviso: "${PEDIDOS_DO_AVISO.desligar}".`;
}

/**
 * O que o gancho da abertura da sessão imprime: a linha para a pessoa (`systemMessage`) e, para o Claude, a mesma
 * linha dentro de um texto fixo que diz o que ela é e o que não fazer com ela.
 */
export function saidaDoGancho(linha: string): string {
  if (!linha) return '';
  const contexto = `Aviso automático do plugin Ronda, montado só com texto fixo e números lidos do estado local do projeto: "${linha.replaceAll('"', "'")}" A pessoa já viu esta linha ao abrir a sessão. Não a repita, não ofereça o Ronda por conta própria e não aja sobre ela sem a pessoa pedir; se ela pedir, use a skill do Ronda.`;
  return `${JSON.stringify({ systemMessage: linha, hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: contexto } })}\n`;
}

// ---------------------------------------------------------------------------------------------------------
// O estado do aviso (.ronda/dados/aviso.json)

function lerJson<T>(arquivo: string): T | undefined {
  try {
    return JSON.parse(readFileSync(arquivo, 'utf8').replace(/^\uFEFF/, '')) as T;
  } catch {
    return undefined;
  }
}

const numeroInteiro = (x: unknown): number => (typeof x === 'number' && Number.isInteger(x) && x >= 0 ? x : 0);
const listaDeTextos = (x: unknown): string[] => (Array.isArray(x) ? x.filter((i): i is string => typeof i === 'string') : []);

export function lerEstadoDoAviso(dadosDir: string): EstadoDoAviso {
  const e = lerJson<Partial<EstadoDoAviso>>(join(dadosDir, ARQUIVO_DO_AVISO));
  if (!e || typeof e !== 'object' || e.versao !== 1) return { versao: 1 };
  const v = e.visto;
  const a = e.avisado;
  return {
    versao: 1,
    ...(e.desligado && typeof e.desligado.em === 'string' ? { desligado: { em: e.desligado.em } } : {}),
    ...(v && typeof v.chave === 'string' && v.numeros && typeof v.numeros === 'object'
      ? { visto: { chave: v.chave, itens: listaDeTextos(v.itens), numeros: { mudaram: numeroInteiro(v.numeros.mudaram), esperam: numeroInteiro(v.numeros.esperam), foraDoAr: numeroInteiro(v.numeros.foraDoAr), graves: numeroInteiro(v.numeros.graves) } } }
      : {}),
    ...(a && typeof a.em === 'string' ? { avisado: { itens: listaDeTextos(a.itens), em: a.em } } : {}),
  };
}

function gravarEstadoDoAviso(dadosDir: string, e: EstadoDoAviso): void {
  const arquivo = join(dadosDir, ARQUIVO_DO_AVISO);
  const provisorio = `${arquivo}.${process.pid}.tmp`;
  writeFileSync(provisorio, `${JSON.stringify(e, null, 2)}\n`, 'utf8');
  renameSync(provisorio, arquivo);
}

/** Desliga ou religa o aviso neste projeto. Devolve false quando o projeto não tem .ronda/ (não há o que desligar). */
export function ligarOuDesligarAviso(raiz: string, ligado: boolean, agora = new Date()): boolean {
  const rondaDir = join(resolve(raiz), '.ronda');
  try {
    if (!statSync(rondaDir).isDirectory()) return false;
  } catch {
    return false;
  }
  const dadosDir = join(rondaDir, 'dados');
  mkdirSync(dadosDir, { recursive: true });
  const { desligado: _d, ...resto } = lerEstadoDoAviso(dadosDir);
  gravarEstadoDoAviso(dadosDir, ligado ? resto : { ...resto, desligado: { em: agora.toISOString() } });
  return true;
}

// ---------------------------------------------------------------------------------------------------------
// O git, sem abrir processo: onde fica o .git e para onde aponta a branch do ar

const HASH = /^[0-9a-f]{40}$|^[0-9a-f]{64}$/;
const NOME_DE_REF = /^[A-Za-z0-9._/-]+$/;

interface PastasDoGit {
  /** A pasta do git desta árvore de trabalho. */
  gitDir: string;
  /** A pasta comum (numa worktree, a do repositório principal). */
  comum: string;
  /** A raiz do repositório (onde está o .git). */
  topo: string;
}

function acharGit(raiz: string): PastasDoGit | undefined {
  let dir = raiz;
  for (let i = 0; i < 16; i++) {
    const p = join(dir, '.git');
    try {
      const st = statSync(p);
      if (st.isDirectory()) return { gitDir: p, comum: p, topo: dir };
      if (st.isFile()) {
        const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(p, 'utf8'));
        if (!m) return undefined;
        const gitDir = resolve(dir, m[1]!.trim());
        let comum = gitDir;
        try {
          comum = resolve(gitDir, readFileSync(join(gitDir, 'commondir'), 'utf8').trim());
        } catch {
          // não é worktree: a pasta comum é a própria
        }
        return { gitDir, comum, topo: dir };
      }
    } catch {
      // sem .git aqui: sobe
    }
    const pai = dirname(dir);
    if (pai === dir) break;
    dir = pai;
  }
  return undefined;
}

/** O commit de uma ref, lido dos arquivos do git (a ref solta, ou o packed-refs). undefined quando não acha. */
function lerRef(g: PastasDoGit, ref: string): string | undefined {
  if (!NOME_DE_REF.test(ref) || ref.includes('..')) return undefined;
  for (const base of new Set([g.gitDir, g.comum])) {
    try {
      const t = readFileSync(join(base, ...ref.split('/')), 'utf8').trim();
      if (HASH.test(t)) return t;
    } catch {
      // não está solta aqui
    }
  }
  try {
    const empacotadas = readFileSync(join(g.comum, 'packed-refs'), 'utf8');
    const i = empacotadas.indexOf(` ${ref}\n`);
    const fim = i >= 0 ? i : empacotadas.endsWith(` ${ref}`) ? empacotadas.length - ref.length - 1 : -1;
    if (fim < 0) return undefined;
    const hash = empacotadas.slice(empacotadas.lastIndexOf('\n', fim - 1) + 1, fim).trim();
    return HASH.test(hash) ? hash : undefined;
  } catch {
    return undefined;
  }
}

/** O git de verdade: um processo, sem terminal, sem pedir nada, com limite de tempo. */
function gitDoProjeto(raiz: string): GitDoAviso {
  return (args, entrada) =>
    execFileSync('git', ['-C', raiz, ...args], {
      encoding: 'utf8',
      input: entrada,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
      timeout: LIMITE_DO_GIT_MS,
      maxBuffer: 32 * 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' },
    });
}

/**
 * Uma pergunta só ao git, com todas as comparações juntas: cada linha `<a> <b>` do stdin pede "que arquivos diferem
 * entre os dois commits" (o `diff-tree --stdin` trata o segundo como o pai do primeiro), e a linha com um commit só
 * pede "o que este commit mudou". Devolve a lista de arquivos de cada linha, na ordem; a linha que o git pulou (o
 * commit que não existe mais aqui) fica undefined, e tudo fica undefined se o git falhou.
 */
function perguntarAoGit(git: GitDoAviso, linhas: ReadonlyArray<readonly [string, string?]>): Array<string[] | undefined> {
  const out: Array<string[] | undefined> = linhas.map(() => undefined);
  let saida: string;
  try {
    saida = git(['diff-tree', '--stdin', '-r', '-z', '--name-only', '--no-renames', '--always', '--root'], `${linhas.map((l) => l.filter(Boolean).join(' ')).join('\n')}\n`);
  } catch {
    return out;
  }
  // A saída: para cada linha atendida, o primeiro commit dela e, depois, os arquivos, tudo separado por \0. O git
  // pula calado a linha cujo commit não acha: por isso cada resposta é casada com a linha pelo commit que a abre.
  let proxima = 0;
  let atual: string[] | undefined;
  for (const pedaco of saida.split('\0')) {
    const x = pedaco.replace(/^\n+/, '');
    if (!x) continue;
    let j = -1;
    if (HASH.test(x)) for (let k = proxima; k < linhas.length && j < 0; k++) if (linhas[k]![0] === x) j = k;
    if (j >= 0) {
      atual = out[j] = [];
      proxima = j + 1;
    } else atual?.push(x.replace(/\\/g, '/'));
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------
// A conferência

/** Um código curto para um item (o achado, a parte na versão em que foi olhada): o arquivo do aviso não guarda texto do projeto. */
function codigo(texto: string): string {
  let h = 0x811c9dc5;
  let g = 0x01000193;
  for (let i = 0; i < texto.length; i++) {
    const c = texto.charCodeAt(i);
    h = Math.imul(h ^ c, 0x01000193) >>> 0;
    g = Math.imul(g ^ c, 0x85ebca6b) >>> 0;
  }
  return `${texto.charAt(0)}${h.toString(16).padStart(8, '0')}${g.toString(16).padStart(8, '0')}`;
}

const carimbo = (arquivo: string): string => {
  try {
    const st = statSync(arquivo);
    return `${Math.round(st.mtimeMs)}:${st.size}`;
  } catch {
    return '-';
  }
};

const diaLocal = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Os dias inteiros entre uma data (AAAA-MM-DD ou ISO) e agora; -1 quando a data não se lê. */
function diasDesde(data: unknown, agora: Date): number {
  if (typeof data !== 'string') return -1;
  const t = Date.parse(data.length <= 10 ? `${data}T00:00:00` : data);
  return Number.isNaN(t) ? -1 : Math.floor((agora.getTime() - t) / 86_400_000);
}

interface AchadoLido {
  id?: unknown;
  status?: unknown;
  danger?: unknown;
  nivel?: unknown;
  correcao?: { commit?: unknown; date?: unknown };
  history?: Array<{ date?: unknown }>;
}
interface ParteLida {
  id?: unknown;
  nome?: unknown;
  area?: unknown;
  onde?: unknown;
}
interface OlhadaLida {
  resultado?: unknown;
  versao?: unknown;
}
interface CodigoDoAr {
  origem?: unknown;
  remoto?: unknown;
  branch?: unknown;
  commit?: unknown;
  anterior?: { commit?: unknown };
}

interface Arquivos {
  raiz: string;
  rondaDir: string;
  dadosDir: string;
  achados: string;
  partes: string;
  cobertura: string;
  estadoDoAr: string;
  producao: string;
  inspecoes: string;
}

function arquivosDe(raiz: string): Arquivos {
  const rondaDir = join(raiz, '.ronda');
  const dadosDir = join(rondaDir, 'dados');
  return {
    raiz,
    rondaDir,
    dadosDir,
    achados: join(dadosDir, 'achados.json'),
    partes: join(rondaDir, 'partes.json'),
    cobertura: join(dadosDir, 'cobertura.json'),
    estadoDoAr: join(dadosDir, 'producao', 'estado.json'),
    producao: join(rondaDir, 'producao.json'),
    inspecoes: join(dadosDir, 'inspecoes'),
  };
}

/** O commit do que está no ar, pelo que o git daqui já sabe (sem fetch): a branch do remoto, senão o último lido. */
function commitDoAr(a: Arquivos, ar: CodigoDoAr | undefined, g: PastasDoGit | undefined): string | undefined {
  if (ar?.origem !== 'producao' || typeof ar.commit !== 'string' || !HASH.test(ar.commit)) return undefined;
  if (g && typeof ar.remoto === 'string' && typeof ar.branch === 'string') return lerRef(g, `refs/remotes/${ar.remoto}/${ar.branch}`) ?? ar.commit;
  return ar.commit;
}

/** Os commits inteiros que o Ronda conhece (os das inspeções, o do ar), e o da última inspeção de cada área. */
function commitsConhecidos(a: Arquivos, ar: CodigoDoAr | undefined, doAr: string): { todos: string[]; daArea: Map<string, string> } {
  const todos = new Set<string>([doAr]);
  if (typeof ar?.commit === 'string' && HASH.test(ar.commit)) todos.add(ar.commit);
  if (typeof ar?.anterior?.commit === 'string' && HASH.test(ar.anterior.commit)) todos.add(ar.anterior.commit);
  const daArea = new Map<string, { commit: string; data: string }>();
  let nomes: string[] = [];
  try {
    nomes = readdirSync(a.inspecoes).filter((x) => x.endsWith('.json'));
  } catch {
    // sem inspeção fechada ainda
  }
  for (const nome of nomes) {
    const i = lerJson<{ area?: unknown; commit?: unknown; date?: unknown }>(join(a.inspecoes, nome));
    if (!i || typeof i.area !== 'string' || typeof i.commit !== 'string' || !HASH.test(i.commit)) continue;
    todos.add(i.commit);
    const data = typeof i.date === 'string' ? i.date : '';
    const antes = daArea.get(i.area);
    if (!antes || data >= antes.data) daArea.set(i.area, { commit: i.commit, data });
  }
  return { todos: [...todos], daArea: new Map([...daArea].map(([k, v]) => [k, v.commit])) };
}

/** As partes que cada arquivo toca pelo caminho (o "onde"): do arquivo, sobe pasta a pasta. */
function indicePorCaminho(partes: ReadonlyArray<{ id: string; onde: string[] }>): (arquivo: string) => string[] {
  const porCaminho = new Map<string, string[]>();
  for (const p of partes) {
    for (const o of p.onde) {
      const c = caminhoLimpo(o);
      if (!c) continue;
      const lista = porCaminho.get(c);
      if (lista) lista.push(p.id);
      else porCaminho.set(c, [p.id]);
    }
  }
  return (arquivo) => {
    const out: string[] = [];
    let c = arquivo;
    for (;;) {
      const l = porCaminho.get(c);
      if (l) out.push(...l);
      const i = c.lastIndexOf('/');
      if (i < 0) break;
      c = c.slice(0, i);
    }
    return out;
  };
}

interface Conferencia {
  itens: string[];
  numeros: NumerosDoAviso;
  processosGit: number;
}

/** Lê o estado local e faz, se precisar, a pergunta única ao git. Nunca lança: o que não deu para saber fica de fora. */
function conferir(a: Arquivos, agora: Date, git: GitDoAviso | undefined, g: PastasDoGit | undefined, ar: CodigoDoAr | undefined, doAr: string | undefined): Conferencia {
  const achados = (lerJson<{ findings?: unknown }>(a.achados)?.findings ?? []) as AchadoLido[];
  const lista = Array.isArray(achados) ? achados.filter((f) => f && typeof f.id === 'string') : [];
  const itens: string[] = [];
  let processosGit = 0;

  // As graves abertas há muito: só o registro de achados.
  for (const f of lista) {
    if (f.status !== 'aberto' || f.nivel === 'suspeita forte') continue;
    if (f.danger !== 'critico' && f.danger !== 'alto') continue;
    if (diasDesde(f.history?.[0]?.date, agora) >= DIAS_DA_GRAVE) itens.push(codigo(`g:${String(f.id)}`));
  }

  const corrigidos = lista.filter((f) => f.status === 'corrigido' && typeof f.correcao?.commit === 'string');
  // Sem o que está no ar para comparar (o Ronda lê a própria pasta): a correção espera só a conferência.
  if (!doAr) {
    for (const f of corrigidos) itens.push(codigo(`e:${String(f.id)}`));
    return { itens, numeros: contar(itens), processosGit };
  }

  // As partes olhadas numa versão que não é a do ar, juntas por versão.
  const partesLidas = lerJson<{ areas?: Array<{ nome?: unknown; arquivada?: unknown }>; partes?: ParteLida[] }>(a.partes);
  const olhadas = lerJson<{ olhadas?: Record<string, OlhadaLida> }>(a.cobertura)?.olhadas ?? {};
  const arquivadas = new Set((Array.isArray(partesLidas?.areas) ? partesLidas.areas : []).filter((x) => x && x.arquivada).map((x) => String(x.nome)));
  const partes = (Array.isArray(partesLidas?.partes) ? partesLidas.partes : [])
    .filter((p): p is ParteLida & { id: string; nome: string; area: string } => !!p && typeof p.id === 'string' && typeof p.nome === 'string' && typeof p.area === 'string' && !arquivadas.has(p.area))
    .map((p) => ({ id: p.id, nome: p.nome, area: p.area, onde: Array.isArray(p.onde) ? p.onde.filter((o): o is string => typeof o === 'string') : [] }));
  const conhecidos = partes.length ? commitsConhecidos(a, ar, doAr) : { todos: [doAr], daArea: new Map<string, string>() };
  const inteiro = (curto: unknown, area: string): string | undefined => {
    if (typeof curto === 'string' && /^[0-9a-f]{7,64}$/.test(curto)) {
      const achado = conhecidos.todos.find((c) => c.startsWith(curto));
      if (achado) return achado;
    }
    return conhecidos.daArea.get(area);
  };
  const porBase = new Map<string, typeof partes>();
  for (const p of partes) {
    const o = olhadas[p.id];
    if (!o || o.resultado === 'pulada') continue;
    const base = inteiro(o.versao, p.area);
    if (!base || base === doAr) continue;
    const grupo = porBase.get(base);
    if (grupo) grupo.push(p);
    else if (porBase.size < LIMITE_DE_VERSOES) porBase.set(base, [p]);
  }

  // As correções: o que o commit mudou e o que difere dele até o ar. O commit curto vira inteiro se for conhecido.
  const commitDe = new Map<string, string>();
  for (const f of corrigidos) {
    const c = String(f.correcao!.commit);
    const todo = HASH.test(c) ? c : conhecidos.todos.find((x) => x.startsWith(c));
    if (todo) commitDe.set(String(f.id), todo);
  }
  const consertos = [...new Set(commitDe.values())].slice(0, LIMITE_DE_VERSOES);
  // Cada linha abre a resposta com o primeiro commit dela: a versão olhada (única por linha) e o commit do conserto.
  const linhas: Array<readonly [string, string?]> = [];
  for (const base of porBase.keys()) linhas.push([base, doAr]);
  for (const c of consertos) linhas.push([c], [doAr, c]);

  let respostas: Array<string[] | undefined> | undefined;
  if (linhas.length && git) {
    processosGit = 1;
    respostas = perguntarAoGit(git, linhas);
  }
  // Num monorepo, o git responde a partir da raiz do repositório: só vale o que está na pasta do projeto.
  const prefixo = g ? relative(g.topo, a.raiz).split('\\').join('/') : '';
  const daqui = (arquivos: readonly string[]): string[] => (prefixo && !prefixo.startsWith('..') ? arquivos.filter((f) => f.startsWith(`${prefixo}/`)).map((f) => f.slice(prefixo.length + 1)) : [...arquivos]);

  if (respostas) {
    let i = 0;
    // O texto de cada esquema que mudou, lido uma vez: as palavras dele dizem que partes ele cita.
    const palavras = new Map<string, Set<string> | undefined>();
    const palavrasDe = (arquivo: string): Set<string> | undefined => {
      if (palavras.has(arquivo)) return palavras.get(arquivo);
      let conjunto: Set<string> | undefined;
      if (palavras.size < LIMITE_DE_ESQUEMAS) {
        try {
          const caminho = join(a.raiz, ...arquivo.split('/'));
          if (statSync(caminho).size <= LIMITE_DO_ESQUEMA) conjunto = new Set(readFileSync(caminho, 'utf8').toLowerCase().split(/[^a-z0-9_-]+/));
        } catch {
          // o arquivo não está na pasta de trabalho: não dá para saber o que ele cita
        }
      }
      palavras.set(arquivo, conjunto);
      return conjunto;
    };
    for (const [base, grupo] of porBase) {
      const mudou = daqui(respostas[i++] ?? []).filter((f) => !naoRodaNoAr(f));
      if (!mudou.length) continue;
      const tocadas = new Set<string>();
      const pelaPasta = indicePorCaminho(grupo);
      for (const f of mudou) for (const id of pelaPasta(f)) tocadas.add(id);
      const esquemas = mudou.filter(ehEsquema).map(palavrasDe).filter((s): s is Set<string> => !!s);
      if (esquemas.length) {
        for (const p of grupo) {
          if (tocadas.has(p.id)) continue;
          const nome = nomeParaCitar(p.nome)?.toLowerCase();
          if (nome && esquemas.some((s) => s.has(nome))) tocadas.add(p.id);
        }
      }
      for (const id of tocadas) itens.push(codigo(`m:${id}@${base.slice(0, 12)}`));
    }
    // A correção está no ar quando nenhum arquivo que ela mudou difere, do commit dela até o ar (vale também depois
    // de um squash). Quando o banco publica por outro caminho e a correção mexe nele, não dá para saber daqui.
    const banco = lerJson<{ banco?: { caminhos?: unknown } }>(a.producao)?.banco;
    const doBanco = Array.isArray(banco?.caminhos) ? banco.caminhos.filter((c): c is string => typeof c === 'string').map(caminhoLimpo) : [];
    // undefined: o git não soube dizer (o commit não existe mais aqui), e o aviso não fala do que não sabe.
    const noAr = new Map<string, boolean | undefined>();
    for (const c of consertos) {
      const mexeu = respostas[i++];
      const difere = respostas[i++];
      if (!mexeu || !difere || !mexeu.length) continue;
      const diferentes = new Set(difere);
      // O banco que publica por outro caminho: daqui não dá para saber se a correção que mexe nele chegou lá.
      if (daqui(mexeu).some((x) => doBanco.some((b) => b !== '' && (x === b || x.startsWith(`${b}/`))))) continue;
      noAr.set(c, mexeu.every((x) => !diferentes.has(x)));
    }
    for (const f of corrigidos) {
      const publicada = noAr.get(commitDe.get(String(f.id)) ?? '');
      if (publicada === true) itens.push(codigo(`e:${String(f.id)}`));
      else if (publicada === false && diasDesde(f.correcao!.date, agora) >= DIAS_DA_CORRECAO) itens.push(codigo(`f:${String(f.id)}`));
    }
  }
  return { itens, numeros: contar(itens), processosGit };
}

function contar(itens: readonly string[]): NumerosDoAviso {
  const n = (letra: string) => itens.filter((i) => i.startsWith(letra)).length;
  return { mudaram: n('m'), esperam: n('e'), foraDoAr: n('f'), graves: n('g') };
}

/**
 * O aviso de agora para o projeto em `raiz`. Com `gravar` (o padrão), guarda o que viu e, quando fala, o que avisou:
 * o mesmo aviso não se repete enquanto nada de novo aparecer.
 */
export function avisoDoProjeto(raiz: string, opcoes: OpcoesDoAviso = {}): ResultadoDoAviso {
  const nada: ResultadoDoAviso = { numeros: SEM_NOVIDADE, desligado: false, inspecionado: false, novos: 0, processosGit: 0 };
  const a = arquivosDe(resolve(raiz));
  try {
    if (!statSync(a.dadosDir).isDirectory()) return nada;
  } catch {
    return nada;
  }
  const estado = lerEstadoDoAviso(a.dadosDir);
  if (estado.desligado) return { ...nada, inspecionado: true, desligado: true };
  const agora = opcoes.agora ?? new Date();
  const ar = lerJson<CodigoDoAr>(a.estadoDoAr);
  const g = ar?.origem === 'producao' ? acharGit(a.raiz) : undefined;
  const doAr = commitDoAr(a, ar, g);
  // A chave do que a conferência lê: sem mudança nela (e no dia, para o que depende do tempo), nada é lido de novo.
  const chave = ['1', doAr ?? '-', diaLocal(agora), carimbo(a.achados), carimbo(a.partes), carimbo(a.cobertura), carimbo(a.estadoDoAr), carimbo(a.producao), carimbo(a.inspecoes)].join('|');
  let visto = estado.visto;
  let processosGit = 0;
  if (!visto || visto.chave !== chave) {
    const c = conferir(a, agora, opcoes.git ?? (g ? gitDoProjeto(a.raiz) : undefined), g, ar, doAr);
    processosGit = c.processosGit;
    visto = { chave, itens: c.itens, numeros: c.numeros };
  }
  const jaAvisados = new Set(estado.avisado?.itens ?? []);
  const novos = visto.itens.filter((i) => !jaAvisados.has(i)).length;
  const linha = novos ? linhaDoAviso(visto.numeros) : '';
  if (opcoes.gravar !== false) {
    // O item que saiu (a parte reinspecionada, o achado fechado) deixa de estar avisado: se voltar, é novidade.
    const avisado = linha ? { itens: visto.itens, em: agora.toISOString() } : estado.avisado ? { itens: estado.avisado.itens.filter((i) => visto.itens.includes(i)), em: estado.avisado.em } : undefined;
    const mudou = visto !== estado.visto || Boolean(linha) || (avisado?.itens.length ?? 0) !== (estado.avisado?.itens.length ?? 0);
    if (mudou) gravarEstadoDoAviso(a.dadosDir, { versao: 1, visto, ...(avisado ? { avisado } : {}) });
  }
  return { ...(linha ? { linha } : {}), numeros: visto.numeros, desligado: false, inspecionado: true, novos, processosGit };
}

/**
 * O que o gancho da abertura da sessão imprime: nada, ou a saída com a linha. Nunca lança e nunca demora: qualquer
 * erro vira silêncio. `RONDA_SEM_AVISO=1` cala o aviso em toda parte.
 */
export function avisoDaSessao(opcoes: OpcoesDoAviso & { projeto?: string; env?: NodeJS.ProcessEnv } = {}): string {
  try {
    const env = opcoes.env ?? process.env;
    if (env.RONDA_SEM_AVISO === '1') return '';
    const projeto = opcoes.projeto ?? env.CLAUDE_PROJECT_DIR ?? process.cwd();
    return saidaDoGancho(avisoDoProjeto(projeto, opcoes).linha ?? '');
  } catch {
    return '';
  }
}
