// `ronda mudou [--desde <ref>]`: o que mudou, cruzado com as partes do sistema e com a cobertura.
//
// A revisão do que mudou olha só o diff das partes tocadas, e não a área inteira de novo. Este comando diz quais são:
// as partes do mapa (.ronda/partes.json) que o código mudado toca, na ordem do risco (a ordem das áreas no mapa; com
// vulnerabilidade aberta primeiro), cada uma com o que foi olhado antes e os arquivos que mudaram. Diz também o que o
// código mudado mostra e o mapa ainda não tem (as partes novas) e os arquivos que não são de parte nenhuma.
//
//   mudou                 o que mudou NO AR desde a última olhada de cada parte: as mesmas partes que o painel marca
//                         e que o "rodada abrir --area" reabre. A revisão é registrada pela rodada, do jeito normal.
//   mudou --desde <ref>   o que mudou na pasta de trabalho desde que ela saiu de <ref> (a branch de uma PR contra a
//                         base, o trabalho de hoje contra o que está no ar). Serve antes de publicar e no CI; não muda
//                         a cobertura (o painel reflete o que está no ar) e funciona sem .ronda/dados.
//
// Poucos processos do git, qualquer que seja o número de partes: as consultas em lote de sempre (no ar), ou três
// (--desde: a base, o diff e os arquivos novos). Nunca um por parte.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { estaAberto, loadFindingStates, type FindingState } from '../achados.ts';
import { lerCobertura, type Olhada } from '../cobertura.ts';
import { candidatosDoArquivo, candidatosSemParte, lerPartesSe, partesAtivas, type Candidato, type Parte, type Partes } from '../partes.ts';
import { areasDesatualizadas, ConsultasAoGit, gitDe, LeituraDoQueMudou, lerCodigoLido, partesDesatualizadas, type CodigoLido, type Git } from '../producao.ts';
import { naoRodaNoAr, tocaAArea } from '../toca.ts';
import { plural, projetoDe, UsageError, type Projeto, type Saida } from './comum.ts';
import { SAIDA_COM_PROBLEMA } from './mapa.ts';
import { areasParaConferir, versoesInspecionadas } from './producao.ts';

export interface OpcoesDoMudou {
  /** A ref de onde a pasta de trabalho saiu (a base da PR, a branch do ar). Sem ela: o que mudou no ar. */
  desde?: string;
  /** Nos testes: o git do projeto. */
  git?: Git;
}

export interface ParteTocada {
  parte: Parte;
  /** Os arquivos que mudaram e tocam a parte. */
  arquivos: string[];
  /** A última olhada da parte, quando esta máquina tem a cobertura. */
  olhada?: Olhada;
  /** As vulnerabilidades e suspeitas abertas da parte. */
  abertos: string[];
  /** Não deu para saber parte a parte (a parte sem "onde", a olhada sem versão): os arquivos são os da área. */
  pelaArea?: boolean;
}

export interface Mudanca {
  modo: 'ar' | 'desde';
  /** O commit de chegada (no ar) ou a base de onde a pasta saiu (--desde), curtos. */
  versao: string;
  partes: ParteTocada[];
  /** O que o código mudado mostra e nenhuma parte cita. */
  novas: Candidato[];
  /** Os arquivos que mudaram, rodam no ar e não são de parte nenhuma. */
  semParte: string[];
  /** Quantos arquivos mudaram (os que rodam no ar). */
  arquivos: number;
  /** As partes do mapa que nunca foram olhadas (no ar: a revisão do que mudou não as cobre). */
  nuncaOlhadas: string[];
}

const LIMITE_DE_LEITURA = 600_000;
const LIMITE_DE_ARQUIVOS_PARA_O_INVENTARIO = 400;

/** O texto de cada arquivo de uma pasta, lido uma vez só. */
function leitor(pasta: string): (arq: string) => string | undefined {
  const lidos = new Map<string, string | undefined>();
  return (f) => {
    if (!lidos.has(f)) {
      let t: string | undefined;
      try {
        const caminho = join(pasta, ...f.split('/'));
        if (statSync(caminho).size <= LIMITE_DE_LEITURA) t = readFileSync(caminho, 'utf8');
      } catch {
        // apagado, ou não é arquivo de texto: não há o que ler
      }
      lidos.set(f, t);
    }
    return lidos.get(f);
  };
}

/** A ref que pode ir para a linha de comando do git: um nome de branch, de tag ou um commit, sem começar por "-". */
export function refSegura(ref: string): boolean {
  return ref.length <= 200 && /^[A-Za-z0-9_][A-Za-z0-9_./@^~{}-]*$/.test(ref) && !ref.includes('..');
}

const achadosDaParte = (achados: readonly FindingState[], p: Parte): string[] => {
  const nomes = new Set([p.id.toLowerCase(), p.nome.toLowerCase()]);
  return achados.filter((f) => estaAberto(f) && nomes.has(f.target.toLowerCase())).map((f) => f.id);
};

/** A ordem do risco: a das áreas no mapa; dentro da área, a parte com vulnerabilidade aberta, a que já foi vulnerável ou suspeita, a nunca olhada. */
function ordenar(partes: Partes, tocadas: ParteTocada[]): ParteTocada[] {
  const ordemDaArea = new Map(partes.areas.map((a, i) => [a.nome, i]));
  const peso = (t: ParteTocada) => (t.abertos.length ? 0 : t.olhada?.resultado === 'vulneravel' || t.olhada?.resultado === 'suspeita' ? 1 : !t.olhada ? 2 : 3);
  return [...tocadas].sort((a, b) => (ordemDaArea.get(a.parte.area) ?? 1e9) - (ordemDaArea.get(b.parte.area) ?? 1e9) || peso(a) - peso(b) || a.parte.id.localeCompare(b.parte.id));
}

/** O que os arquivos mudados mostram e o mapa não tem, e os que não são de parte nenhuma. */
function foraDoMapa(partes: Partes | undefined, mudados: readonly string[], ler: (arq: string) => string | undefined): { novas: Candidato[]; semParte: string[] } {
  const rodam = mudados.filter((f) => !naoRodaNoAr(f) && !f.startsWith('.ronda/')); // o mapa do próprio Ronda não é código do sistema
  const vistos = new Map<string, Candidato>();
  for (const f of rodam.slice(0, LIMITE_DE_ARQUIVOS_PARA_O_INVENTARIO)) {
    const t = ler(f);
    if (t === undefined) continue;
    for (const c of candidatosDoArquivo(f, t)) {
      const chave = `${c.tipo}\u0000${c.nome.toLowerCase()}`;
      if (!vistos.has(chave)) vistos.set(chave, c);
    }
  }
  const cands = [...vistos.values()];
  if (!partes) return { novas: cands, semParte: rodam };
  const tocados = new Set(areasParaConferir(partes).flatMap((a) => tocaAArea(a, rodam, ler)));
  return { novas: candidatosSemParte(cands, partes), semParte: rodam.filter((f) => !tocados.has(f)) };
}

/** O que mudou no ar desde a última olhada de cada parte: as partes que o painel marca e que a rodada reabre. */
export function mudouNoAr(p: Projeto, partes: Partes, c: CodigoLido & { commit: string }, git: Git): Mudanca {
  const consultas = new ConsultasAoGit(git);
  const ativas = partesAtivas(partes);
  const olhadas = lerCobertura(p.arquivos.cobertura).olhadas;
  const inspecionadas = versoesInspecionadas(p.arquivos.inspecoes);
  const leitura = new LeituraDoQueMudou(c.pasta);
  const velhas = areasDesatualizadas(p.raiz, areasParaConferir(partes), inspecionadas, c, { git: consultas, leitura });
  const ids = partesDesatualizadas(p.raiz, ativas, olhadas, c, velhas, { git: consultas, leitura });
  const achados = existsSync(p.arquivos.achados) ? loadFindingStates(p.arquivos.achados) : [];
  const ler = leitor(c.pasta);
  // As mudanças de cada versão já foram perguntadas ao git (ficam guardadas nas consultas): aqui é só leitura.
  const desde = (v: string | undefined) => (v ? consultas.mudancas([[v, c.commit]]).get(`${v} ${c.commit}`) : undefined);
  const tocadas: ParteTocada[] = [];
  for (const parte of ativas) {
    if (!ids.has(parte.id)) continue;
    const olhada = olhadas[parte.id];
    const daParte = tocaAArea({ nome: parte.id, caminhos: parte.onde ?? [], nomes: [parte.nome] }, desde(olhada?.versao) ?? [], ler);
    // Quando não dá para saber parte a parte (a olhada sem versão, a parte sem "onde"), valem os arquivos da área.
    tocadas.push({ parte, arquivos: daParte.length ? daParte : (velhas.get(parte.area) ?? []), ...(olhada ? { olhada } : {}), abertos: achadosDaParte(achados, parte), ...(daParte.length ? {} : { pelaArea: true }) });
  }
  const versoes = new Set<string>();
  for (const v of inspecionadas.values()) if (v.commit && v.commit !== c.commit) versoes.add(v.commit);
  for (const o of Object.values(olhadas)) if (o.versao && !c.commit.startsWith(o.versao)) versoes.add(o.versao);
  const mudados = new Set<string>();
  for (const lista of consultas.mudancas([...versoes].map((v) => [v, c.commit] as const)).values()) for (const f of lista ?? []) mudados.add(f);
  const rodam = [...mudados].filter((f) => !naoRodaNoAr(f));
  return {
    modo: 'ar',
    versao: c.curto ?? c.commit.slice(0, 7),
    partes: ordenar(partes, tocadas),
    ...foraDoMapa(partes, rodam, ler),
    arquivos: rodam.length,
    nuncaOlhadas: ativas.filter((x) => !olhadas[x.id]).map((x) => x.id),
  };
}

/** O que mudou na pasta de trabalho desde que ela saiu de `ref`: três processos do git. */
export function mudouDesde(p: Projeto, partes: Partes | undefined, ref: string, git: Git): Mudanca {
  if (!refSegura(ref)) throw new UsageError(`--desde é o nome de uma branch, de uma tag ou um commit (ex.: origin/main). Recebi: "${ref.slice(0, 60)}".`);
  const tenta = (args: string[]): string | undefined => {
    try {
      return git(args);
    } catch {
      return undefined;
    }
  };
  // A base comum: o que mudou DEPOIS de a pasta sair da ref (o que a ref ganhou nesse tempo não é desta revisão).
  const base = tenta(['merge-base', ref, 'HEAD']) || tenta(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  if (!base || !/^[0-9a-f]{40,64}$/.test(base)) throw new UsageError(`o git daqui não conhece "${ref}". Numa PR, o checkout precisa trazer a história da base (no GitHub Actions: fetch-depth: 0) e a ref é origin/<branch de destino>.`);
  const lista = (s: string | undefined) => (s ?? '').split('\0').map((x) => x.trim().replace(/\\/g, '/')).filter(Boolean);
  const mudados = [...new Set([...lista(tenta(['diff', '--name-only', '-z', '--no-renames', '--relative', base])), ...lista(tenta(['ls-files', '--others', '--exclude-standard', '-z']))])].filter((f) => !f.startsWith('.ronda/'));
  const rodam = mudados.filter((f) => !naoRodaNoAr(f));
  const ler = leitor(p.raiz);
  const olhadas = lerCobertura(p.arquivos.cobertura).olhadas;
  const achados = existsSync(p.arquivos.achados) ? loadFindingStates(p.arquivos.achados) : [];
  const tocadas: ParteTocada[] = [];
  for (const parte of partes ? partesAtivas(partes) : []) {
    const arquivos = tocaAArea({ nome: parte.id, caminhos: parte.onde ?? [], nomes: [parte.nome] }, rodam, ler);
    if (!arquivos.length) continue;
    const olhada = olhadas[parte.id];
    tocadas.push({ parte, arquivos, ...(olhada ? { olhada } : {}), abertos: achadosDaParte(achados, parte) });
  }
  return { modo: 'desde', versao: base.slice(0, 7), partes: partes ? ordenar(partes, tocadas) : [], ...foraDoMapa(partes, rodam, ler), arquivos: rodam.length, nuncaOlhadas: [] };
}

const RESULTADO_EM_TEXTO: Record<string, string> = { 'sem-vulnerabilidade': 'sem vulnerabilidade', vulneravel: 'vulnerável', suspeita: 'suspeita', pulada: 'pulada', 'nao-deu-para-ver': 'não deu para ver só pelo código' };
const dataBr = (iso: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
};
const alguns = (xs: readonly string[], n: number) => `${xs.slice(0, n).join(', ')}${xs.length > n ? `, e mais ${xs.length - n}` : ''}`;
const entreAspas = (f: string) => (/^[\w./@-]+$/.test(f) ? f : `"${f.replaceAll('"', '\\"')}"`);

/** A mudança em texto, para o Claude da pessoa ler. */
export function linhasDaMudanca(m: Mudanca, partes: Partes | undefined, ref?: string): string[] {
  const out: string[] = [];
  const noAr = m.modo === 'ar';
  const areasTocadas = [...new Set(m.partes.map((t) => t.parte.area))];
  out.push(
    noAr
      ? `O QUE MUDOU NO AR desde a última olhada (versão do ar: ${m.versao}): ${plural(m.partes.length, 'parte do mapa mudou', 'partes do mapa mudaram')}${areasTocadas.length ? `, em ${plural(areasTocadas.length, 'área', 'áreas')}` : ''}.`
      : `O QUE MUDOU NA PASTA DE TRABALHO desde ${ref} (a base comum é ${m.versao}): ${plural(m.arquivos, 'arquivo que roda no ar', 'arquivos que rodam no ar')}, ${plural(m.partes.length, 'parte do mapa tocada', 'partes do mapa tocadas')}${areasTocadas.length ? `, em ${plural(areasTocadas.length, 'área', 'áreas')}` : ''}.`,
  );
  if (!partes) out.push('Este projeto ainda não tem o mapa das partes (.ronda/partes.json): não dá para cruzar a mudança com o que já foi inspecionado. A revisão olha os arquivos abaixo como o diff inteiro, e o mapa nasce na primeira inspeção.');
  for (const area of areasTocadas) {
    const a = partes?.areas.find((x) => x.nome === area);
    out.push(`Área ${a?.titulo ?? area} [${area}]`);
    for (const t of m.partes.filter((x) => x.parte.area === area)) {
      out.push(`  - ${t.parte.id} (${t.parte.tipo})${t.abertos.length ? `: ABERTO ${t.abertos.join(', ')}` : ''}`);
      out.push(t.pelaArea ? `      mudou a área dela (a parte não diz onde está no código, então vale a área): ${alguns(t.arquivos, 8)}` : `      mudou: ${alguns(t.arquivos, 8)}`);
      const o = t.olhada;
      if (o) out.push(`      olhada antes: ${dataBr(o.data)}${o.versao ? `, na versão ${o.versao}` : ''}, ${RESULTADO_EM_TEXTO[o.resultado] ?? o.resultado}${o.achados?.length ? ` (${o.achados.join(', ')})` : ''}${o.nota ? `: ${o.nota.length > 220 ? `${o.nota.slice(0, 220)}…` : o.nota}` : ''}`);
      else out.push(noAr ? '      olhada antes: nunca' : '      olhada antes: nunca, ou esta máquina não tem a cobertura (no CI é assim): leia a parte inteira, não só o diff');
      if (t.arquivos.length) out.push(`      o diff: git diff ${noAr ? `${o?.versao ?? '<versão da inspeção da área>'} ${m.versao}` : m.versao} -- ${t.arquivos.slice(0, 8).map(entreAspas).join(' ')}`);
    }
  }
  if (m.novas.length) {
    out.push(`PARTES NOVAS (${m.novas.length}): o código que mudou mostra o que o mapa ainda não tem. O diff não basta para elas: cada uma entra no partes.json antes do rodada abrir e é inspecionada inteira, nesta mesma rodada.`);
    for (const c of m.novas.slice(0, 20)) out.push(`  ${c.tipo}: ${c.nome}   (${c.arquivo})`);
    if (m.novas.length > 20) out.push(`  ... e mais ${m.novas.length - 20}`);
  }
  if (m.semParte.length) out.push(`FORA DO MAPA: ${plural(m.semParte.length, 'arquivo que mudou não é', 'arquivos que mudaram não são')} de nenhuma parte (${alguns(m.semParte, 10)}). Passe os olhos: configuração, permissão, cabeçalho e dependência também abrem porta.`);
  if (noAr && m.nuncaOlhadas.length) out.push(`NUNCA OLHADAS: ${plural(m.nuncaOlhadas.length, 'parte do mapa nunca foi olhada', 'partes do mapa nunca foram olhadas')} (${alguns(m.nuncaOlhadas, 6)}). A revisão do que mudou não as cobre: elas pedem a inspeção da área.`);
  if (!m.partes.length && !m.novas.length && !m.semParte.length) {
    out.push(noAr ? 'Nada do que foi inspecionado mudou no ar: não há o que revisar agora.' : 'Nada que rode no ar mudou desde a base: não há o que revisar.');
    return out;
  }
  out.push('');
  out.push('A REVISÃO DO QUE MUDOU: para cada parte acima, leia o diff dela com a olhada de antes do lado e as fichas do catálogo que valem para a parte; pergunte o que a mudança abriu (a conferência que saiu, o campo novo que o cliente manda, a rota nova sem a regra das vizinhas) e passe o que achar pelo juiz.');
  if (noAr) {
    if (areasTocadas.length) out.push(`Para registrar do jeito normal: rodada abrir --area ${areasTocadas.join(',')}   (reabre só com as partes que mudaram; as outras ficam com a olhada de antes). Depois: rodada olhei, a comprovação e rodada fechar.`);
    out.push('O que ela cobre: a parte já inspecionada cujo código mudou. O que continua pedindo a inspeção da parte inteira: a parte nunca olhada, a parte nova, a mudança que troca o jeito de a parte decidir quem pode (rodada abrir --area <área> --tudo) e o que não está no código (configuração do provedor, permissão no painel dele).');
  } else {
    out.push('Esta revisão é do que ainda não foi publicado: ela não muda a cobertura (o painel reflete o que está no ar). O que achar, diga com o arquivo e a linha e conserte antes de publicar; publicado, o "mudou" sem --desde e a rodada registram.');
    out.push('O que ela cobre: o diff das partes tocadas. O que ela não cobre: a parte nunca olhada, a parte nova e a mudança que troca o jeito de a parte decidir quem pode, que pedem a inspeção da parte inteira, e a comprovação ao vivo.');
  }
  return out;
}

export function runMudou(pasta: string | undefined, o: OpcoesDoMudou, out: Saida): number {
  const p = projetoDe(pasta);
  const { partes, erro } = lerPartesSe(p.arquivos.partes);
  const git = o.git ?? gitDe(p.raiz);
  if (o.desde !== undefined) {
    if (erro) out(`Aviso: ${erro}`);
    const m = mudouDesde(p, partes, o.desde, git);
    for (const l of linhasDaMudanca(m, partes, o.desde)) out(l);
    return 0;
  }
  if (!partes) {
    out(erro ?? `Falta a lista das partes (${p.arquivos.partes}): o Ronda ainda não inspecionou este projeto, então não há "o que mudou desde a inspeção". Comece pela inspeção, ou revise um trabalho em andamento com "mudou --desde <ref>".`);
    return SAIDA_COM_PROBLEMA;
  }
  const c = lerCodigoLido(p.dadosDir);
  if (!c) {
    out('O Ronda ainda não leu o que está no ar neste projeto nesta máquina: rode "producao" antes. Para revisar o trabalho em andamento: "mudou --desde <ref>".');
    return SAIDA_COM_PROBLEMA;
  }
  if (c.origem !== 'producao' || !c.commit) {
    out('Neste projeto o Ronda lê a própria pasta (não há branch de produção para comparar): não dá para dizer o que mudou no ar. Para revisar o que mudou desde um ponto do git: "mudou --desde <ref>".');
    return SAIDA_COM_PROBLEMA;
  }
  const m = mudouNoAr(p, partes, { ...c, commit: c.commit }, git);
  out(`Versão do ar lida em ${dataBr(c.lido_em)} (para buscar a de agora: producao).`);
  for (const l of linhasDaMudanca(m, partes)) out(l);
  return 0;
}
