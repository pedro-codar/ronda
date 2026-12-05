// O mapa por áreas: o sistema dividido nas partes que a pessoa reconhece (as telas e os módulos: Vendas, Clientes,
// Administração), cada uma com as tabelas, funções, Edges, buckets e arquivos do app dela, e a área "projeto
// inteiro" com o que vale para o sistema todo (login, chaves no site, armazenamento). É o primeiro passo do
// Ronda: o Ronda propõe um rascunho pela leitura do repositório, o Claude dá os nomes que a pessoa reconhece, a
// pessoa aprova (renomeia, junta, separa), e a inspeção vai área por área, sempre com o sim dela.
//
// Fica em .ronda/dados/areas/ (o mapa, o rascunho e, por área, o julgamento das pistas). O que é decisão do projeto
// (os nomes, o que entra em cada área) está no mapa; o código aqui só confere a forma e liga objeto a área.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { DANGERS, type Danger } from './achados.ts';
import { arquivosDeCodigo, canaisDoRealtime, chamadasDoSupabase, lerEdges } from './descoberta.ts';
import { writeFileAtomic } from './lock.ts';
import { arquivosSql, type Suspeita } from './rapido/leitura.ts';
import { lerSchema } from './rapido/sql.ts';

export const PROJETO_INTEIRO = 'projeto-inteiro';
export const TITULO_DO_PROJETO_INTEIRO = 'Projeto inteiro (login, chaves e armazenamento)';
const NOME_DE_AREA = /^[a-z][a-z0-9-]*$/;

export interface AreaDoMapa {
  /** O nome curto, minúsculo com hífen: o que vai no --area. */
  nome: string;
  /** Como a pessoa chama a área: o nome da tela ou do módulo no sistema. */
  titulo: string;
  descricao?: string;
  /** As telas, rotas ou menus que a pessoa reconhece nesta área (texto livre, para ela conferir). */
  telas: string[];
  tabelas: string[];
  funcoes: string[];
  edges: string[];
  buckets: string[];
  /** Pastas ou arquivos do app desta área (o achado de código cai na área pelo caminho). */
  app: string[];
}

export interface MapaDeAreas {
  versao: 1;
  gravado_em: string;
  areas: AreaDoMapa[];
  /** A ordem sugerida pelo risco: as pistas mais graves primeiro (os nomes das áreas). */
  ordem: string[];
  /** A pessoa aprovou o mapa (sem isto, é proposta: nenhuma área é inspecionada). */
  aprovado?: { por: string; data: string };
}

/** O rascunho que o Claude ajusta antes do `areas gravar`: as áreas e o que ficou sem área. */
export interface RascunhoDoMapa {
  areas: AreaDoMapa[];
  sem_area?: { tabelas: string[]; funcoes: string[]; edges: string[]; buckets: string[] };
  $comentario?: string;
}

// ---------------------------------------------------------------------------------------------------------
// Onde fica

export function pastasDasAreas(dadosDir: string) {
  const dir = join(dadosDir, 'areas');
  return {
    dir,
    mapa: join(dir, 'mapa.json'),
    rascunho: join(dir, 'rascunho.json'),
    julgamentos: join(dir, 'julgamentos'),
    daArea: (nome: string) => join(dir, 'julgamentos', `${nome}.json`),
  };
}

function lerJsonSe<T>(arquivo: string): T | undefined {
  if (!existsSync(arquivo)) return undefined;
  return JSON.parse(readFileSync(arquivo, 'utf8')) as T;
}

/** O mapa gravado (ou undefined). Mapa estragado vira erro com o caminho: ninguém grava por cima sem ver. */
export function lerMapa(dadosDir: string): MapaDeAreas | undefined {
  const arquivo = pastasDasAreas(dadosDir).mapa;
  let raw: unknown;
  try {
    raw = lerJsonSe<unknown>(arquivo);
  } catch (err) {
    throw new MapaInvalido([`${arquivo} não é um JSON válido: ${(err as Error).message}`]);
  }
  if (raw === undefined) return undefined;
  const { mapa, problemas } = conferirMapa(raw);
  if (!mapa || problemas.length) throw new MapaInvalido(problemas);
  const r = raw as Partial<MapaDeAreas>;
  return { ...mapa, ...(typeof r.gravado_em === 'string' ? { gravado_em: r.gravado_em } : {}), ...(r.aprovado ? { aprovado: r.aprovado } : {}) };
}

export function gravarMapa(dadosDir: string, m: MapaDeAreas): string {
  const arquivo = pastasDasAreas(dadosDir).mapa;
  writeFileAtomic(arquivo, `${JSON.stringify(m, null, 2)}\n`);
  return arquivo;
}

export class MapaInvalido extends Error {
  readonly problemas: string[];
  constructor(problemas: string[]) {
    super(`o mapa das áreas tem problemas:\n${problemas.map((p) => `  - ${p}`).join('\n')}`);
    this.problemas = problemas;
  }
}

// ---------------------------------------------------------------------------------------------------------
// Os fatos do repositório para o rascunho

export interface ModuloDoApp {
  modulo: string;
  arquivos: string[];
  tabelas: string[];
  rpcs: string[];
  edges: string[];
  buckets: string[];
}

export interface FatosDoRepositorio {
  tabelas: string[];
  funcoes: string[];
  edges: string[];
  buckets: string[];
  modulos: ModuloDoApp[];
  /** O corpo de cada função (para ligar a função às tabelas que toca). */
  corpos: Record<string, string>;
  /** As tabelas que cada Edge toca. */
  tabelasDaEdge: Record<string, string[]>;
  /** A migration que cria cada tabela e função (sem a data): o agrupamento quando o app não diz nada. */
  migracaoDe: Record<string, string>;
}

// As pastas que só organizam o código (não dizem a tela): o módulo é a primeira pasta depois delas.
const PASTAS_QUE_ORGANIZAM = new Set([
  'src', 'app', 'apps', 'lib', 'libs', 'packages', 'pages', 'screens', 'views', 'routes', 'features', 'modules', 'components',
  'hooks', 'services', 'service', 'api', 'store', 'stores', 'context', 'contexts', 'utils', 'helpers', 'integrations', 'client',
  'frontend', 'web', 'mobile', 'shared', 'common', 'domain', 'domains', 'data', 'queries', 'mutations', 'core', 'ui', 'layouts',
  'providers', 'repositories', 'repository', 'models', 'types', 'actions', 'server', 'backend', 'main', 'containers',
  'telas', 'tela', 'paginas', 'pagina', 'modulos', 'componentes', 'servicos', 'rotas', 'funcionalidades',
]);

/** camelCase, PascalCase e espaço viram minúsculo com hífen, sem acento. */
export function emNomeDeArea(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/^(\d)/, 'a-$1');
}

function limparModulo(s: string): string {
  const semExt = s.replace(/\.[A-Za-z]+$/, '').replace(/\.(page|screen|view|service|hook|api|store|test|spec)$/i, '');
  const semUse = semExt.replace(/^use(?=[A-Z])/, '');
  const semSufixo = semUse.replace(/(Page|Screen|View|Service|Hook|Api|Store|Context|Provider|Modal|Form|List|Table|Card|Dialog|Section|Tab|Container)$/, '') || semUse;
  return emNomeDeArea(semSufixo);
}

/** O módulo de um arquivo do app: a primeira pasta que não só organiza o código (ou o nome do arquivo). */
export function moduloDoArquivo(rel: string): string {
  const partes = rel.split('/').filter(Boolean);
  const arquivo = partes.pop() ?? '';
  for (const p of partes) {
    if (/^[([].*[)\]]$/.test(p) || PASTAS_QUE_ORGANIZAM.has(p.toLowerCase())) continue;
    const n = limparModulo(p);
    if (n && n !== 'index') return n;
  }
  const n = limparModulo(arquivo);
  return n && n !== 'index' ? n : 'raiz';
}

const unicos = (xs: Iterable<string>) => [...new Set(xs)].sort();
const palavra = (nome: string) => new RegExp(`(^|[^a-z0-9_])${nome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9_]|$)`, 'i');

/** Os fatos do repositório (sem banco e sem rede): o schema das migrations, as Edges e o que cada módulo do app chama. */
export function fatosDoRepositorio(raiz: string, schemas: readonly string[] = ['public']): FatosDoRepositorio {
  const schema = lerSchema(arquivosSql(raiz));
  const edges = lerEdges(raiz, {}).filter((e) => !e.compartilhada);
  const modulos = new Map<string, ModuloDoApp>();
  for (const arq of arquivosDeCodigo(raiz)) {
    let texto: string;
    try {
      texto = readFileSync(arq, 'utf8');
    } catch {
      continue;
    }
    if (!/supabase|createClient|\/rest\/v1\/|\/functions\/v1\//i.test(texto)) continue;
    const ch = chamadasDoSupabase(texto);
    ch.tabelas = unicos([...ch.tabelas, ...canaisDoRealtime(texto).tempo_real]);
    if (!ch.tabelas.length && !ch.rpcs.length && !ch.edges.length && !ch.buckets.length) continue;
    const rel = relative(raiz, arq).replaceAll('\\', '/');
    const nome = moduloDoArquivo(rel);
    const m = modulos.get(nome) ?? { modulo: nome, arquivos: [], tabelas: [], rpcs: [], edges: [], buckets: [] };
    m.arquivos.push(rel);
    m.tabelas = unicos([...m.tabelas, ...ch.tabelas]);
    m.rpcs = unicos([...m.rpcs, ...ch.rpcs]);
    m.edges = unicos([...m.edges, ...ch.edges]);
    m.buckets = unicos([...m.buckets, ...ch.buckets]);
    modulos.set(nome, m);
  }
  const daApi = schema.tabelas.filter((t) => schemas.includes(t.schema));
  const funcoes = schema.funcoes.filter((f) => schemas.includes(f.schema));
  return {
    tabelas: unicos(daApi.map((t) => t.nome)),
    funcoes: unicos(funcoes.map((f) => f.nome)),
    edges: unicos(edges.map((e) => e.nome)),
    buckets: unicos(schema.buckets.map((b) => b.id).filter((b) => b !== '*')),
    modulos: [...modulos.values()].sort((a, b) => a.modulo.localeCompare(b.modulo)),
    corpos: Object.fromEntries(funcoes.map((f) => [f.nome, f.corpo])),
    tabelasDaEdge: Object.fromEntries(edges.map((e) => [e.nome, e.tabelas])),
    migracaoDe: Object.fromEntries([...daApi, ...funcoes].map((x) => [x.nome, emNomeDeArea((x.onde.arquivo.split('/').pop() ?? '').replace(/\.sql$/, '').replace(/^\d+[_-]?/, '')) || 'banco'])),
  };
}

// ---------------------------------------------------------------------------------------------------------
// O rascunho

/** Quem mais chama: a chave com a maior contagem (empate: a primeira em ordem alfabética). */
function maisVotado(votos: Map<string, number>): string | undefined {
  return [...votos.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
}

const singular = (s: string) => s.replace(/(oes|aes|ais|eis|res|ses|zes)$/, (m) => m.slice(0, -2)).replace(/s$/, '');

/**
 * O rascunho do mapa pelo repositório: cada módulo do app que chama o banco vira uma área com as tabelas que mais
 * chama; as funções vão com o módulo que as chama ou com as tabelas que tocam; as Edges, com quem as chama ou com
 * as tabelas delas. O que não casou fica em `sem_area`, para o Claude decidir. É ponto de partida: os nomes que a
 * pessoa reconhece vêm do Claude, lendo as telas.
 */
export function proporAreas(f: FatosDoRepositorio): RascunhoDoMapa {
  // Sem app que chame o banco, a migration que cria o objeto é o melhor sinal da parte do sistema.
  if (!f.modulos.length && Object.keys(f.migracaoDe).length) {
    const porMigracao = new Map<string, ModuloDoApp>();
    for (const [obj, mig] of Object.entries(f.migracaoDe)) {
      const m = porMigracao.get(mig) ?? { modulo: mig, arquivos: [`supabase/migrations/${mig}`], tabelas: [], rpcs: [], edges: [], buckets: [] };
      if (f.tabelas.includes(obj)) m.tabelas.push(obj);
      else m.rpcs.push(obj);
      porMigracao.set(mig, m);
    }
    return proporAreas({ ...f, modulos: [...porMigracao.values()].map((m) => ({ ...m, arquivos: [] })), migracaoDe: {} });
  }
  const tabelas = new Set(f.tabelas);
  const funcoes = new Set(f.funcoes);
  const edges = new Set(f.edges);
  const buckets = new Set(f.buckets);
  const dona = { tabela: new Map<string, string>(), funcao: new Map<string, string>(), edge: new Map<string, string>(), bucket: new Map<string, string>() };

  // As tabelas: o módulo que a chama em mais arquivos.
  for (const t of tabelas) {
    const votos = new Map<string, number>();
    for (const m of f.modulos) if (m.tabelas.includes(t)) votos.set(m.modulo, m.arquivos.length);
    const v = maisVotado(votos) ?? f.modulos.find((m) => singular(t).startsWith(singular(m.modulo)) || singular(m.modulo).startsWith(singular(t)))?.modulo;
    if (v) dona.tabela.set(t, v);
  }
  // As funções: o módulo que a chama pelo rpc; senão, o dono das tabelas que o corpo toca.
  for (const fn of funcoes) {
    const votos = new Map<string, number>();
    for (const m of f.modulos) if (m.rpcs.includes(fn)) votos.set(m.modulo, (votos.get(m.modulo) ?? 0) + 10);
    if (!votos.size) {
      for (const [t, m] of dona.tabela) if (palavra(t).test(f.corpos[fn] ?? '')) votos.set(m, (votos.get(m) ?? 0) + 1);
    }
    const v = maisVotado(votos);
    if (v) dona.funcao.set(fn, v);
  }
  for (const e of edges) {
    const votos = new Map<string, number>();
    for (const m of f.modulos) if (m.edges.includes(e)) votos.set(m.modulo, (votos.get(m.modulo) ?? 0) + 10);
    if (!votos.size) for (const t of f.tabelasDaEdge[e] ?? []) { const m = dona.tabela.get(t); if (m) votos.set(m, (votos.get(m) ?? 0) + 1); }
    const v = maisVotado(votos);
    if (v) dona.edge.set(e, v);
  }
  for (const b of buckets) {
    const votos = new Map<string, number>();
    for (const m of f.modulos) if (m.buckets.includes(b)) votos.set(m.modulo, m.arquivos.length);
    const v = maisVotado(votos);
    if (v) dona.bucket.set(b, v);
  }

  const areas: AreaDoMapa[] = [];
  for (const m of f.modulos) {
    const doMod = (mapa: Map<string, string>) => [...mapa.entries()].filter(([, x]) => x === m.modulo).map(([k]) => k).sort();
    const area: AreaDoMapa = {
      nome: m.modulo,
      titulo: m.modulo.charAt(0).toUpperCase() + m.modulo.slice(1).replace(/-/g, ' '),
      telas: [],
      tabelas: doMod(dona.tabela),
      funcoes: doMod(dona.funcao),
      edges: doMod(dona.edge),
      buckets: doMod(dona.bucket),
      // A pasta, quando ela é do módulo (app/telas/cobranca); senão o arquivo (app/tempo-real.ts), para a pasta
      // de organização não engolir o app inteiro.
      app: unicos(m.arquivos.map((a) => {
        const pasta = a.split('/').slice(0, -1);
        return pasta.length && limparModulo(pasta.at(-1)!) === m.modulo ? pasta.join('/') : a;
      })),
    };
    if (area.tabelas.length || area.funcoes.length || area.edges.length || area.buckets.length) areas.push(area);
  }
  // O projeto inteiro: os buckets que nenhum módulo chama (o login e as chaves não são objeto do banco).
  areas.push({
    nome: PROJETO_INTEIRO,
    titulo: TITULO_DO_PROJETO_INTEIRO,
    descricao: 'O que vale para o sistema todo: a configuração do login e do cadastro, as chaves que vão ao site e o armazenamento de arquivos.',
    telas: ['login', 'cadastro', 'recuperação de senha'],
    tabelas: [],
    funcoes: [],
    edges: [],
    buckets: [...buckets].filter((b) => !dona.bucket.has(b)).sort(),
    app: [],
  });
  return {
    $comentario:
      'Rascunho do Ronda. O Claude troca o "titulo" pelo nome que a pessoa reconhece (a tela ou o módulo), junta e separa áreas, põe cada objeto de "sem_area" numa área e grava com "areas gravar".',
    areas,
    sem_area: {
      tabelas: [...tabelas].filter((t) => !dona.tabela.has(t)).sort(),
      funcoes: [...funcoes].filter((x) => !dona.funcao.has(x)).sort(),
      edges: [...edges].filter((x) => !dona.edge.has(x)).sort(),
      buckets: [],
    },
  };
}

// ---------------------------------------------------------------------------------------------------------
// A forma do mapa

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);

function lista(v: unknown, onde: string, problemas: string[]): string[] {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string' || !x.trim())) {
    problemas.push(`${onde} precisa ser uma lista de textos.`);
    return [];
  }
  return unicos(v.map((x: string) => x.trim()));
}

export interface MapaConferido {
  mapa?: MapaDeAreas;
  problemas: string[];
  /** O que vale olhar e não impede gravar: objeto que não existe, objeto em duas áreas, objeto sem área. */
  avisos: string[];
}

/**
 * Confere a forma do mapa (ou do rascunho) e, com os fatos do repositório, os nomes. A área "projeto inteiro"
 * entra sozinha se faltar.
 */
export function conferirMapa(raw: unknown, fatos?: FatosDoRepositorio): MapaConferido {
  const problemas: string[] = [];
  const avisos: string[] = [];
  if (!isObj(raw) || !Array.isArray(raw.areas) || !raw.areas.length) return { problemas: ['falta "areas": a lista das áreas do sistema, [{ "nome", "titulo", "tabelas", "funcoes", "edges", "buckets", "app", "telas" }].'], avisos };
  const areas: AreaDoMapa[] = [];
  raw.areas.forEach((a: unknown, n: number) => {
    const onde = `areas[${n}]`;
    if (!isObj(a)) return problemas.push(`${onde} precisa ser um objeto { "nome", "titulo", ... }.`);
    const nome = typeof a.nome === 'string' ? a.nome.trim() : '';
    if (!NOME_DE_AREA.test(nome)) problemas.push(`${onde}: "nome" é minúsculo com hífen, começando por letra (é o que vai no --area): "${String(a.nome ?? '')}".`);
    const titulo = typeof a.titulo === 'string' ? a.titulo.trim() : '';
    if (!titulo) problemas.push(`${onde} (${nome}): falta "titulo", o nome que a pessoa reconhece (a tela ou o módulo).`);
    const area: AreaDoMapa = {
      nome,
      titulo,
      ...(typeof a.descricao === 'string' && a.descricao.trim() ? { descricao: a.descricao.trim() } : {}),
      telas: lista(a.telas, `${onde}.telas`, problemas),
      tabelas: lista(a.tabelas, `${onde}.tabelas`, problemas),
      funcoes: lista(a.funcoes, `${onde}.funcoes`, problemas),
      edges: lista(a.edges, `${onde}.edges`, problemas),
      buckets: lista(a.buckets, `${onde}.buckets`, problemas),
      app: lista(a.app, `${onde}.app`, problemas).map((x) => x.replaceAll('\\', '/').replace(/\/+$/, '')),
    };
    if (nome !== PROJETO_INTEIRO && !area.tabelas.length && !area.funcoes.length && !area.edges.length && !area.buckets.length && !area.app.length) {
      problemas.push(`${onde} (${nome}) não tem nada: ponha as tabelas, funções, Edges, buckets ou as pastas do app dela.`);
    }
    areas.push(area);
  });
  const nomes = areas.map((a) => a.nome);
  for (const n of new Set(nomes.filter((x, i) => nomes.indexOf(x) !== i))) problemas.push(`a área "${n}" aparece duas vezes.`);
  if (!areas.some((a) => a.nome === PROJETO_INTEIRO)) {
    areas.push({ nome: PROJETO_INTEIRO, titulo: TITULO_DO_PROJETO_INTEIRO, telas: [], tabelas: [], funcoes: [], edges: [], buckets: [], app: [] });
  }
  if (fatos) {
    const confere = (tipo: string, chave: 'tabelas' | 'funcoes' | 'edges' | 'buckets', existe: readonly string[]) => {
      const onde = new Map<string, string[]>();
      for (const a of areas) for (const x of a[chave]) onde.set(x, [...(onde.get(x) ?? []), a.nome]);
      for (const [x, as] of onde) {
        if (!existe.includes(x)) avisos.push(`${tipo} "${x}" (área ${as.join(', ')}) não está no repositório: nome errado, ou só existe no projeto hospedado.`);
        if (as.length > 1) avisos.push(`${tipo} "${x}" está em ${as.length} áreas (${as.join(', ')}): as pistas dela contam na primeira.`);
      }
      const sem = existe.filter((x) => !onde.has(x));
      if (sem.length) avisos.push(`${sem.length} ${tipo === 'tabela' ? 'tabela(s) ou view(s)' : `${tipo}(s)`} sem área: ${sem.slice(0, 30).join(', ')}${sem.length > 30 ? ', ...' : ''}.`);
    };
    confere('tabela', 'tabelas', fatos.tabelas);
    confere('função', 'funcoes', fatos.funcoes);
    confere('Edge', 'edges', fatos.edges);
    confere('bucket', 'buckets', fatos.buckets);
  }
  if (problemas.length) return { problemas, avisos };
  const ordem = Array.isArray((raw as { ordem?: unknown }).ordem) ? ((raw as { ordem: unknown[] }).ordem.filter((x) => typeof x === 'string' && nomes.includes(x)) as string[]) : [];
  return { mapa: { versao: 1, gravado_em: new Date().toISOString(), areas, ordem: [...ordem, ...areas.map((a) => a.nome).filter((n) => !ordem.includes(n))] }, problemas, avisos };
}

/** As áreas são as mesmas (nome, título e o que tem dentro)? Mudou: a aprovação deixa de valer. */
export function mesmasAreas(a: readonly AreaDoMapa[], b: readonly AreaDoMapa[]): boolean {
  const chave = (x: readonly AreaDoMapa[]) => JSON.stringify([...x].sort((p, q) => p.nome.localeCompare(q.nome)).map((y) => [y.nome, y.titulo, y.tabelas, y.funcoes, y.edges, y.buckets, y.app]));
  return chave(a) === chave(b);
}

// ---------------------------------------------------------------------------------------------------------
// Objeto → área

const norm = (s: string) => s.replaceAll('\\', '/').replace(/:\d+$/, '').replace(/\/+$/, '');

/** O caminho do arquivo está na pasta (ou é o arquivo) que a área cita. */
const noApp = (caminho: string, app: readonly string[]) => app.some((p) => caminho === p || caminho.startsWith(`${p}/`));

/**
 * A área de um objeto: a tabela, a função, "bucket:<id>", "edge:<nome>", um arquivo do app (com ":linha" ou não),
 * ou um alvo do achado ("tabela (escrita)", "fn(uuid)", "/auth/v1/signup"). O que é do login, do cadastro ou de um
 * arquivo que nenhuma área cita cai no projeto inteiro. Sem área: undefined.
 */
export function areaDoObjeto(mapa: Pick<MapaDeAreas, 'areas'>, objeto: string): string | undefined {
  const alvo = objeto.trim().split(/\s/)[0]!.replace(/\(.*\)$/, '');
  const achou = (f: (a: AreaDoMapa) => boolean) => mapa.areas.find(f)?.nome;
  if (alvo.startsWith('bucket:')) return achou((a) => a.buckets.includes(alvo.slice(7))) ?? achou((a) => a.nome === PROJETO_INTEIRO);
  if (alvo.startsWith('edge:')) return achou((a) => a.edges.includes(alvo.slice(5)));
  if (/^\/?auth\/v1\//.test(alvo) || /^(auth|login|cadastro|signup)$/i.test(alvo)) return achou((a) => a.nome === PROJETO_INTEIRO);
  const porNome = achou((a) => a.tabelas.includes(alvo)) ?? achou((a) => a.funcoes.includes(alvo)) ?? achou((a) => a.edges.includes(alvo)) ?? achou((a) => a.buckets.includes(alvo));
  if (porNome) return porNome;
  const rest = /^\/rest\/v1\/(?:rpc\/)?([A-Za-z_][A-Za-z0-9_]*)/.exec(alvo);
  if (rest) return achou((a) => a.tabelas.includes(rest[1]!) || a.funcoes.includes(rest[1]!));
  const fn = /^\/functions\/v1\/([A-Za-z0-9_-]+)/.exec(alvo);
  if (fn) return achou((a) => a.edges.includes(fn[1]!));
  if (/[/.]/.test(alvo)) {
    const caminho = norm(alvo);
    // A pasta mais específica ganha (src/vendas/relatorios ganha de src/vendas).
    const comApp = mapa.areas.filter((a) => noApp(caminho, a.app)).sort((x, y) => Math.max(...y.app.map((p) => (noApp(caminho, [p]) ? p.length : 0))) - Math.max(...x.app.map((p) => (noApp(caminho, [p]) ? p.length : 0))));
    if (comApp[0]) return comApp[0].nome;
    if (caminho.startsWith('supabase/functions/')) return achou((a) => a.edges.includes(caminho.split('/')[2]!));
    if (!caminho.startsWith('supabase/')) return achou((a) => a.nome === PROJETO_INTEIRO);
  }
  return undefined;
}

/** O objeto de uma pista, para achar a área (a pista de código diz o arquivo em "onde"). */
const objetoDaPista = (s: Pick<Suspeita, 'objeto' | 'tipo' | 'onde'>) => (s.tipo === 'código' ? s.onde : s.objeto);

/** As pistas de cada área (as suspeitas da leitura do código). As que não caem em área nenhuma vão em "". */
export function pistasPorArea<T extends Pick<Suspeita, 'objeto' | 'tipo' | 'onde'>>(mapa: Pick<MapaDeAreas, 'areas'>, suspeitas: readonly T[]): Map<string, T[]> {
  const out = new Map<string, T[]>(mapa.areas.map((a) => [a.nome, []]));
  for (const s of suspeitas) {
    const a = areaDoObjeto(mapa, objetoDaPista(s)) ?? '';
    out.set(a, [...(out.get(a) ?? []), s]);
  }
  return out;
}

/** Pistas por gravidade, na ordem da régua: [crítica, alta, média, baixa]. */
export function contarPorPerigo(xs: ReadonlyArray<{ perigo?: Danger }>): number[] {
  return DANGERS.map((d) => xs.filter((x) => x.perigo === d).length);
}

/** A ordem sugerida pelo risco: mais pistas críticas, depois altas, médias e baixas; empate fica na ordem do mapa. */
export function ordemPeloRisco(mapa: Pick<MapaDeAreas, 'areas'>, suspeitas: ReadonlyArray<Pick<Suspeita, 'objeto' | 'tipo' | 'onde' | 'perigo'>>): string[] {
  const por = pistasPorArea(mapa, suspeitas);
  const peso = (n: string) => contarPorPerigo(por.get(n) ?? []);
  return mapa.areas
    .map((a, i) => ({ nome: a.nome, i, p: peso(a.nome) }))
    .sort((x, y) => {
      for (let k = 0; k < 4; k++) if (x.p[k] !== y.p[k]) return y.p[k]! - x.p[k]!;
      return x.i - y.i;
    })
    .map((x) => x.nome);
}

// ---------------------------------------------------------------------------------------------------------
// A inspeção de cada área: o sim, o julgamento das pistas e o fim

/** confirmada: o código sozinho prova; forte: o código mostra, falta a comprovação; descartada: não é vulnerabilidade. */
export type Veredito = 'confirmada' | 'forte' | 'descartada';

export interface Julgamento {
  /** As pistas (o id de cada suspeita) que este julgamento cobre. */
  pistas: string[];
  veredito: Veredito;
  /** Por que: o que o código mostra (na descartada, por que não é vulnerabilidade). */
  motivo: string;
  /** Forte: o achado que ela virou. */
  achado?: string;
  /** Sem pista (o que o Claude achou lendo o código da área): o alvo do achado. */
  alvo?: string;
  data: string;
}

export interface InspecaoDaArea {
  area: string;
  /** Quando a pessoa disse sim, e quem. */
  inicio: string;
  por: string;
  /** Todas as pistas julgadas e a área fechada: "olhada pelo código". */
  fim?: string;
  /** A versão do código da produção que foi julgada (o commit inteiro); sem isto, a pasta (sem git ou sem remoto). */
  commit?: string;
  julgamentos: Julgamento[];
}

export function lerInspecaoDaArea(dadosDir: string, nome: string): InspecaoDaArea | undefined {
  try {
    return lerJsonSe<InspecaoDaArea>(pastasDasAreas(dadosDir).daArea(nome));
  } catch {
    return undefined;
  }
}

export function gravarInspecaoDaArea(dadosDir: string, i: InspecaoDaArea): string {
  const arquivo = pastasDasAreas(dadosDir).daArea(i.area);
  writeFileAtomic(arquivo, `${JSON.stringify(i, null, 2)}\n`);
  return arquivo;
}

/** As inspeções gravadas, por área. */
export function inspecoesDasAreas(dadosDir: string): Map<string, InspecaoDaArea> {
  const dir = pastasDasAreas(dadosDir).julgamentos;
  const out = new Map<string, InspecaoDaArea>();
  if (!existsSync(dir)) return out;
  for (const n of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    const i = lerInspecaoDaArea(dadosDir, n.slice(0, -5));
    if (i) out.set(i.area, i);
  }
  return out;
}

/** As pistas já julgadas (o id de cada uma, com o julgamento). */
export function julgadas(i: InspecaoDaArea | undefined): Map<string, Julgamento> {
  const out = new Map<string, Julgamento>();
  for (const j of i?.julgamentos ?? []) for (const p of j.pistas) out.set(p, j);
  return out;
}

export type EstadoDaArea = 'nao-inspecionada' | 'em-inspecao' | 'olhada-pelo-codigo' | 'inspecionada';

export const ROTULO_DO_ESTADO: Record<EstadoDaArea, string> = {
  'nao-inspecionada': 'Não inspecionada',
  'em-inspecao': 'Em inspeção',
  'olhada-pelo-codigo': 'Olhada pelo código',
  inspecionada: 'Inspecionada',
};

/**
 * O estado da área: inspecionada (uma rodada do completo fechada, com prova), em inspeção (uma pista aberta para
 * ela, ou a leitura do código começada e não fechada), olhada pelo código (o modo rápido julgou todas as pistas)
 * ou não inspecionada.
 */
export function estadoDaArea(entrada: { inspecaoCompleta?: boolean; pistaAberta?: boolean; rapido?: InspecaoDaArea }): EstadoDaArea {
  if (entrada.pistaAberta) return 'em-inspecao';
  if (entrada.inspecaoCompleta) return 'inspecionada';
  if (entrada.rapido && !entrada.rapido.fim) return 'em-inspecao';
  if (entrada.rapido?.fim) return 'olhada-pelo-codigo';
  return 'nao-inspecionada';
}
