// A agenda da rodada automática (nível 4 do perfil): o gatilho que decide se a rodada trabalha.
//
// A rodada só trabalha se algo mudou desde a última que terminou: o código andou (o commit do HEAD ou o da
// base do conserto), as migrations mudaram (mesmo antes do commit: o banco local pode já estar com elas), a
// configuração do Supabase mudou, um conserto entrou na base e espera o reteste, ou a pessoa respondeu uma
// pendência da caixa. Sem mudança, a rodada termina em segundos, sem chamar o banco nem a API.
//
// O retrato do que a rodada viu fica em <dados>/agenda/visto.json; o da rodada em curso, em em-curso.json (só
// vira "visto" quando a rodada termina bem: a que parou no meio é refeita); o histórico das rodadas, em
// historico.json. Daqui sai também a lista de áreas para olhar: cada arquivo que mudou vai para a área cujas
// tabelas, funções, Edges, buckets ou pastas do app ele cita; o que é do Supabase e nenhuma área cobre vai para
// a rodada projeto-inteiro.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { FindingState } from './achados.ts';
import { changedBetween, currentBranch, isMergedInto, isRepo, revParse } from './git.ts';
import { readFileSettled, writeFileAtomic } from './lock.ts';
import type { Pendencia } from './pendencias.ts';
import type { Perfil } from './perfil-projeto.ts';

export const PROJETO_INTEIRO = 'projeto-inteiro';
/** O `--para` do exclusivo da rodada automática: os roteiros dentro dela usam o mesmo. */
export const PARA_DA_RODADA = 'rodada automática';
export const MINUTOS_DA_RODADA = 180;
const MAX_HISTORICO = 100;

export const pastaDaAgenda = (dadosDir: string): string => join(dadosDir, 'agenda');
const arquivo = (dadosDir: string, nome: 'visto' | 'em-curso' | 'historico') => join(pastaDaAgenda(dadosDir), `${nome}.json`);

export interface Retrato {
  quando: string;
  /** O commit do HEAD (inteiro) e a branch. Na branch de um conserto do Ronda, o HEAD não conta. */
  head?: string;
  branch?: string;
  naBranchDoRonda?: boolean;
  base?: { ref: string; commit?: string };
  /** Cada migration da pasta do perfil (o nome e o hash do conteúdo), como está no disco. */
  migrations: Record<string, string>;
  /** O hash do supabase/config.toml. */
  config?: string;
  /** Os achados corrigidos cujo conserto já entrou na base (o reteste os fecha). */
  retestar: string[];
}

export interface Mudancas {
  primeira: boolean;
  codigo?: { de?: string; para: string; arquivos: string[] | undefined };
  base?: { ref: string; de?: string; para: string; arquivos: string[] | undefined };
  migrations: { novas: string[]; mudaram: string[]; sairam: string[] };
  config: boolean;
  retestar: Array<{ id: string; area: string }>;
  respostas: Array<{ id: string; area?: string }>;
  /** As áreas para olhar, com o porquê (projeto-inteiro entra quando vale). */
  areas: Array<{ area: string; porque: string[] }>;
  /** Arquivos fora do Supabase que nenhuma área cobre (vale procurar segredo neles, não inspecionar tudo). */
  outros: string[];
  /** Não deu para saber o que o código mudou (o commit de antes sumiu): todas as áreas. */
  tudo: boolean;
}

export interface Rodada {
  inicio: string;
  fim?: string;
  resultado: 'sem-mudanca' | 'trabalhou' | 'parou' | 'ocupado';
  motivo?: string;
  areas?: string[];
  resumo?: string;
}

const hash = (texto: string | Buffer) => createHash('sha256').update(texto).digest('hex').slice(0, 16);

function lerJson<T>(file: string): T | undefined {
  const t = readFileSettled(file);
  if (t === undefined) return undefined;
  try {
    return JSON.parse(t) as T;
  } catch {
    return undefined;
  }
}

/** As migrations no disco: nome → hash do conteúdo. */
export function migrationsNoDisco(raiz: string, pasta: string): Record<string, string> {
  const dir = join(raiz, pasta);
  if (!existsSync(dir)) return {};
  const out: Record<string, string> = {};
  for (const nome of readdirSync(dir).sort()) {
    const f = join(dir, nome);
    if (statSync(f).isFile() && nome.endsWith('.sql')) out[nome] = hash(readFileSync(f));
  }
  return out;
}

/** O retrato de agora: só lê o disco e o git do projeto. */
export function retratoAgora(raiz: string, perfil: Pick<Perfil, 'conserto'>, achados: readonly FindingState[], agora = new Date()): Retrato {
  const git = isRepo(raiz);
  const branch = git ? currentBranch(raiz) : undefined;
  const prefixo = perfil.conserto.prefixo;
  const naBranchDoRonda = Boolean(branch && prefixo && branch.startsWith(prefixo));
  const head = git ? revParse(raiz, 'HEAD') : undefined;
  const baseRef = perfil.conserto.base;
  const baseCommit = git ? revParse(raiz, baseRef) : undefined;
  const config = join(raiz, 'supabase', 'config.toml');
  const retestar = git
    ? achados
        .filter((f) => f.status === 'corrigido' && f.fix?.commit && isMergedInto(raiz, f.fix.commit, baseRef) === true)
        .map((f) => f.id)
        .sort()
    : [];
  return {
    quando: agora.toISOString(),
    ...(head ? { head } : {}),
    ...(branch ? { branch } : {}),
    ...(naBranchDoRonda ? { naBranchDoRonda } : {}),
    ...(git ? { base: { ref: baseRef, ...(baseCommit ? { commit: baseCommit } : {}) } } : {}),
    migrations: migrationsNoDisco(raiz, perfil.conserto.migrations),
    ...(existsSync(config) ? { config: hash(readFileSync(config)) } : {}),
    retestar,
  };
}

const norm = (p: string) => p.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
const palavra = (nome: string) => new RegExp(`(^|[^A-Za-z0-9_])${nome.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')}([^A-Za-z0-9_]|$)`, 'i');

/**
 * Para cada arquivo que mudou, as áreas que ele toca: pelas pastas do app da área, pela pasta da Edge, ou pelo
 * conteúdo (o nome de uma tabela, função, Edge ou bucket da área). Arquivo do Supabase que nenhuma área cobre
 * vai para projeto-inteiro; arquivo de fora do Supabase que nenhuma área cobre vai para "outros".
 */
export function areasDosArquivos(
  perfil: Pick<Perfil, 'areas' | 'conserto'>,
  arquivos: readonly string[],
  ler: (caminho: string) => string | undefined,
): { porArea: Map<string, string[]>; outros: string[] } {
  const porArea = new Map<string, string[]>();
  const outros: string[] = [];
  const marca = (area: string, arq: string) => {
    const l = porArea.get(area) ?? [];
    if (!l.includes(arq)) l.push(arq);
    porArea.set(area, l);
  };
  for (const cru of arquivos) {
    const arq = norm(cru);
    if (arq.startsWith('.ronda/') || arq === '.ronda' || /\.md$/i.test(arq) || /(^|\/)\.gitignore$/.test(arq)) continue;
    const doSupabase = arq.startsWith('supabase/') || arq.startsWith(`${norm(perfil.conserto.migrations)}/`);
    let achou = false;
    const edge = /^supabase\/functions\/([^/]+)\//.exec(arq)?.[1];
    const conteudo = /\.(sql|ts|tsx|js|jsx|mjs|cjs|vue|svelte|py|go|rb|kt|swift|dart|json)$/i.test(arq) ? ler(arq) : undefined;
    for (const a of perfil.areas) {
      const porPasta = a.app.some((p) => arq === norm(p) || arq.startsWith(`${norm(p)}/`));
      const porEdge = edge !== undefined && a.edges.includes(edge);
      const porNome =
        doSupabase &&
        conteudo !== undefined &&
        ([...a.tabelas, ...a.funcoes, ...a.edges].some((n) => palavra(n).test(conteudo)) || a.buckets.some((b) => conteudo.includes(`'${b}'`) || conteudo.includes(`"${b}"`)));
      if (porPasta || porEdge || porNome) {
        marca(a.nome, arq);
        achou = true;
      }
    }
    if (!achou) {
      if (doSupabase) marca(PROJETO_INTEIRO, arq);
      else outros.push(arq);
    }
  }
  return { porArea, outros };
}

/** Compara o retrato de agora com o visto e diz o que mudou e quais áreas olhar. */
export function compararRetratos(
  raiz: string,
  perfil: Pick<Perfil, 'areas' | 'conserto'>,
  visto: Retrato | undefined,
  agora: Retrato,
  achados: readonly FindingState[],
  pendencias: readonly Pendencia[],
  ler: (caminho: string) => string | undefined = (c) => (existsSync(join(raiz, c)) ? readFileSync(join(raiz, c), 'utf8') : undefined),
): Mudancas {
  const respostas = pendencias.filter((p) => p.estado === 'respondida').map((p) => ({ id: p.id, ...(p.area ? { area: p.area } : {}) }));
  const novosRetestes = agora.retestar.filter((id) => !(visto?.retestar ?? []).includes(id));
  const retestar = novosRetestes.map((id) => ({ id, area: achados.find((f) => f.id === id)?.area ?? PROJETO_INTEIRO }));
  const vazio = { novas: [], mudaram: [], sairam: [] };

  if (!visto) {
    return {
      primeira: true,
      migrations: vazio,
      config: false,
      retestar,
      respostas,
      areas: [...perfil.areas.map((a) => ({ area: a.nome, porque: ['primeira rodada'] })), { area: PROJETO_INTEIRO, porque: ['primeira rodada'] }],
      outros: [],
      tudo: true,
    };
  }

  const arquivos = new Set<string>();
  let tudo = false;
  let codigo: Mudancas['codigo'];
  // Na branch de um conserto do Ronda, o HEAD e as migrations do disco são do conserto: só a base conta.
  const contaOHead = !agora.naBranchDoRonda;
  if (contaOHead && agora.head && agora.head !== visto.head) {
    const lista = visto.head ? changedBetween(raiz, visto.head, agora.head) : undefined;
    if (lista) lista.forEach((a) => arquivos.add(a));
    else tudo = true;
    codigo = { ...(visto.head ? { de: visto.head } : {}), para: agora.head, arquivos: lista };
  }
  let base: Mudancas['base'];
  if (agora.base?.commit && agora.base.commit !== visto.base?.commit && agora.base.commit !== agora.head) {
    const lista = visto.base?.commit ? changedBetween(raiz, visto.base.commit, agora.base.commit) : undefined;
    if (lista) lista.forEach((a) => arquivos.add(a));
    else if (!codigo) tudo = true;
    base = { ref: agora.base.ref, ...(visto.base?.commit ? { de: visto.base.commit } : {}), para: agora.base.commit, arquivos: lista };
  }
  const migrations = { novas: [] as string[], mudaram: [] as string[], sairam: [] as string[] };
  if (contaOHead) {
    for (const [nome, h] of Object.entries(agora.migrations)) {
      if (!(nome in visto.migrations)) migrations.novas.push(nome);
      else if (visto.migrations[nome] !== h) migrations.mudaram.push(nome);
    }
    for (const nome of Object.keys(visto.migrations)) if (!(nome in agora.migrations)) migrations.sairam.push(nome);
    for (const nome of [...migrations.novas, ...migrations.mudaram]) arquivos.add(`${norm(perfil.conserto.migrations)}/${nome}`);
  }
  const config = contaOHead && agora.config !== visto.config;

  const { porArea, outros } = areasDosArquivos(perfil, [...arquivos], ler);
  const porque = new Map<string, string[]>();
  const add = (area: string, motivo: string) => porque.set(area, [...(porque.get(area) ?? []), motivo]);
  if (tudo) for (const a of [...perfil.areas.map((x) => x.nome), PROJETO_INTEIRO]) add(a, 'o código mudou e não dá para saber o quê (o commit de antes sumiu)');
  for (const [area, arqs] of porArea) add(area, `mudou: ${arqs.slice(0, 5).join(', ')}${arqs.length > 5 ? ` e mais ${arqs.length - 5}` : ''}`);
  if (migrations.sairam.length) add(PROJETO_INTEIRO, `migration que saiu: ${migrations.sairam.join(', ')}`);
  if (config) add(PROJETO_INTEIRO, 'o supabase/config.toml mudou (o Auth, os limites, a API)');
  for (const r of retestar) add(r.area, `reteste de ${r.id} (o conserto entrou na base)`);
  const ordem = [...perfil.areas.map((a) => a.nome), PROJETO_INTEIRO];
  const areas = [...porque.entries()]
    .sort(([a], [b]) => (ordem.indexOf(a) + 1 || 999) - (ordem.indexOf(b) + 1 || 999))
    .map(([area, p]) => ({ area, porque: p }));

  return {
    primeira: false,
    ...(codigo ? { codigo } : {}),
    ...(base ? { base } : {}),
    migrations,
    config,
    retestar,
    respostas,
    areas,
    outros: outros.sort(),
    tudo,
  };
}

/** Mudou alguma coisa que dá trabalho à rodada? */
export const haTrabalho = (m: Mudancas): boolean => m.primeira || m.areas.length > 0 || m.respostas.length > 0 || m.outros.length > 0;

export const lerVisto = (dadosDir: string) => lerJson<Retrato>(arquivo(dadosDir, 'visto'));
export const lerEmCurso = (dadosDir: string) => lerJson<{ inicio: string; retrato: Retrato; mudancas: Mudancas }>(arquivo(dadosDir, 'em-curso'));
export function lerHistorico(dadosDir: string): Rodada[] {
  return lerJson<{ rodadas?: Rodada[] }>(arquivo(dadosDir, 'historico'))?.rodadas ?? [];
}

export function gravarEmCurso(dadosDir: string, retrato: Retrato, mudancas: Mudancas): void {
  writeFileAtomic(arquivo(dadosDir, 'em-curso'), `${JSON.stringify({ inicio: retrato.quando, retrato, mudancas }, null, 2)}\n`);
}

export function anotarRodada(dadosDir: string, r: Rodada): void {
  const lista = [...lerHistorico(dadosDir), r].slice(-MAX_HISTORICO);
  writeFileAtomic(arquivo(dadosDir, 'historico'), `${JSON.stringify({ rodadas: lista }, null, 2)}\n`);
}

/**
 * Fecha a rodada em curso. Terminou bem: o retrato do começo vira o visto (o que mudou durante a rodada fica
 * para a próxima). Parou: o visto fica como estava, e a próxima refaz.
 */
export function fecharRodada(dadosDir: string, fim: { resumo: string; parou?: string }, agora = new Date()): Rodada {
  const emCurso = lerEmCurso(dadosDir);
  if (!emCurso) throw new Error('nenhuma rodada automática em curso: ela começa com "agenda gatilho".');
  const visto = lerVisto(dadosDir);
  if (!fim.parou) {
    // Na branch do Ronda o HEAD não conta: guarda o de antes, para não ver mudança que não houve.
    const r = emCurso.retrato;
    const novo: Retrato = r.naBranchDoRonda && visto ? { ...r, ...(visto.head ? { head: visto.head } : {}), migrations: visto.migrations, ...(visto.config ? { config: visto.config } : {}) } : r;
    writeFileAtomic(arquivo(dadosDir, 'visto'), `${JSON.stringify(novo, null, 2)}\n`);
  }
  const rodada: Rodada = {
    inicio: emCurso.inicio,
    fim: agora.toISOString(),
    resultado: fim.parou ? 'parou' : 'trabalhou',
    ...(fim.parou ? { motivo: fim.parou } : {}),
    areas: emCurso.mudancas.areas.map((a) => a.area),
    resumo: fim.resumo,
  };
  anotarRodada(dadosDir, rodada);
  rmSync(arquivo(dadosDir, 'em-curso'), { force: true });
  return rodada;
}

/** As mudanças em texto, para o terminal e para a rodada. */
export function mudancasEmTexto(m: Mudancas): string[] {
  const out: string[] = [];
  const curto = (c?: string) => (c ? c.slice(0, 7) : '?');
  if (m.primeira) out.push('Primeira rodada automática neste projeto: todas as áreas e o projeto inteiro.');
  if (m.codigo) out.push(`O código andou: ${curto(m.codigo.de)} → ${curto(m.codigo.para)}${m.codigo.arquivos ? ` (${m.codigo.arquivos.length} arquivo(s))` : ''}.`);
  if (m.base) out.push(`A base (${m.base.ref}) andou: ${curto(m.base.de)} → ${curto(m.base.para)}${m.base.arquivos ? ` (${m.base.arquivos.length} arquivo(s))` : ''}.`);
  const mg = m.migrations;
  if (mg.novas.length || mg.mudaram.length || mg.sairam.length) {
    out.push(`Migrations: ${[mg.novas.length ? `novas ${mg.novas.join(', ')}` : '', mg.mudaram.length ? `mudaram ${mg.mudaram.join(', ')}` : '', mg.sairam.length ? `saíram ${mg.sairam.join(', ')}` : ''].filter(Boolean).join('; ')}.`);
  }
  if (m.config) out.push('O supabase/config.toml mudou.');
  if (m.retestar.length) out.push(`Conserto na base, para o reteste: ${m.retestar.map((r) => `${r.id} (${r.area})`).join(', ')}.`);
  if (m.respostas.length) out.push(`Respostas na caixa: ${m.respostas.map((r) => r.id).join(', ')} (leia com "pendencia lista").`);
  if (m.areas.length) {
    out.push('Áreas para olhar:');
    for (const a of m.areas) out.push(`  ${a.area}: ${a.porque.join('; ')}`);
  } else if (!m.primeira) out.push('Nenhuma área para reinspecionar.');
  if (m.outros.length) out.push(`Outros arquivos que mudaram, fora das áreas (procure segredo neles): ${m.outros.slice(0, 10).join(', ')}${m.outros.length > 10 ? ` e mais ${m.outros.length - 10}` : ''}.`);
  return out;
}
