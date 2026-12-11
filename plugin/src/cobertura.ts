// A cobertura: o que foi olhado, parte por parte, e o que faltou.
//
// Uma rodada é uma área (ou poucas, se forem pequenas), inspecionada até o fim: sem área pedida, abre a próxima da
// lista, que já vem na ordem do caminho de quem ataca (o cadastro e o login, a cobrança, o dinheiro e o dado pessoal). Cada parte do escopo precisa sair da
// rodada olhada (com o resultado) ou pulada (com um motivo real: fora do escopo, não se aplica; "não deu tempo" não
// é motivo). O `fechar` recusa enquanto faltar alguma: a parte que ninguém olhou não some calada, e "olhei uma
// amostra" não fecha rodada. É o mesmo mecanismo que fechou o
// buraco da amostra no projeto grande, agora sem depender de stack: as partes vêm de .ronda/partes.json.
//
//   .ronda/dados/rodada.json     a rodada aberta (escopo, quando abriu, a versão do que está no ar)
//   .ronda/dados/cobertura.json  a última olhada de cada parte (data, versão, resultado, nota, achados)
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Inspection } from './achados.ts';
import { IDS_CONHECIDOS } from './conexoes.ts';
import { mascarar } from './guard.ts';
import { estimativaDaArea, minutosDe, tempoEmTexto } from './estimativa.ts';
import { writeFileAtomic } from './lock.ts';
import { partesAtivas, type AreaDoSistema, type Partes } from './partes.ts';
import { lerJsonSe } from './projeto.ts';

/**
 * `nao-deu-para-ver`: a proteção da parte depende de algo que não está no repositório (a configuração no painel do
 * provedor) e não houve como vê-lo. Não é "sem vulnerabilidade" nem suspeita: a parte foi olhada até onde o código
 * mostra, e a olhada diz a conexão que resolveria. Não conta como conferida.
 */
export const RESULTADOS = ['sem-vulnerabilidade', 'vulneravel', 'suspeita', 'pulada', 'nao-deu-para-ver'] as const;
export const NAO_DEU_PARA_VER = 'nao-deu-para-ver';
export type Resultado = (typeof RESULTADOS)[number];

export interface Olhada {
  data: string;
  resultado: Resultado;
  /** O que foi olhado e como; na pulada, o motivo (obrigatório). */
  nota?: string;
  achados?: string[];
  /** A versão do que estava no ar (o commit curto), quando havia. */
  versao?: string;
  /** No "não deu para ver": a conexão que resolveria (uma receita conhecida de src/conexoes.ts, ou uma conexão aberta do projeto). */
  conexao?: string;
  /** Na parte que depende do provedor: como a configuração foi vista no ar (o conector, a resposta pública, a pessoa). */
  visto_no_ar?: string;
}

export interface Cobertura {
  versao: 1;
  olhadas: Record<string, Olhada>;
}

export interface RodadaAberta {
  versao: 1;
  aberta_em: string;
  /** As áreas do escopo. */
  areas: string[];
  por?: string;
  /** O commit do que está no ar quando a rodada abriu. */
  commit?: string;
  /**
   * As partes que a rodada herda da olhada anterior: na reinspeção de uma área que ficou desatualizada, as partes
   * cujo código não mudou no ar desde a última olhada ficam com o resultado de antes, e só as que mudaram se olham.
   */
  herdadas?: string[];
}

/**
 * A olhada como ela vale hoje. A parte que passou a depender do provedor (o campo `provedor` entrou no mapa depois) e
 * foi dada como limpa só pelo código, sem o `visto_no_ar`, conta como "não deu para ver": a regra não vale só na hora
 * de gravar, e a olhada antiga não deixa a área sair limpa.
 */
export function olhadaQueVale(parte: { provedor?: string }, o: Olhada | undefined): Olhada | undefined {
  if (!o) return undefined;
  if (o.resultado === 'sem-vulnerabilidade' && parte.provedor?.trim() && !o.visto_no_ar?.trim()) {
    return { ...o, resultado: NAO_DEU_PARA_VER, conexao: 'provedor', nota: `Conferida só pelo código. A proteção depende do que está ligado no provedor: ${parte.provedor.trim()}` };
  }
  return o;
}

export class RodadaError extends Error {
  override name = 'RodadaError';
}

export function lerCobertura(arquivo: string): Cobertura {
  const c = lerJsonSe<Cobertura>(arquivo);
  return c && typeof c.olhadas === 'object' && c.olhadas ? c : { versao: 1, olhadas: {} };
}

export function lerRodada(arquivo: string): RodadaAberta | undefined {
  const r = lerJsonSe<RodadaAberta>(arquivo);
  return r && Array.isArray(r.areas) && typeof r.aberta_em === 'string' ? r : undefined;
}

/** As partes do escopo (as das áreas dadas). */
export function partesDoEscopo(partes: Pick<Partes, 'partes'> & { areas?: readonly AreaDoSistema[] }, areas: readonly string[]) {
  return partesAtivas(partes).filter((p) => areas.includes(p.area));
}

export interface ItemOlhado {
  parte: string;
  resultado: string;
  nota?: string;
  achados?: string[];
  /** O singular também é aceito (um id ou uma lista): vira `achados`. */
  achado?: string | string[];
  conexao?: string;
  visto_no_ar?: string;
}

/** O item do lote como ele chega: `achado` (singular, um id ou uma lista) vira `achados`. */
export function normalizarItem(it: ItemOlhado): ItemOlhado {
  if (it.achados !== undefined || it.achado === undefined) return it;
  const { achado, ...resto } = it;
  return { ...resto, achados: Array.isArray(achado) ? achado : [achado] };
}

/**
 * O motivo de pulada que é falta de tempo ou de vontade, e não um motivo real. A rodada é uma área até o fim: o que
 * não coube nela não se pula, se olha (ou a área fica menor, com --area).
 */
const PULADA_SEM_MOTIVO_REAL = /(nesta rodada|não deu tempo|nao deu tempo|sem tempo|falta de tempo|por tempo|por brevidade|fica(?:m)? para (?:a )?(?:próxima|proxima|depois|outra)|próxima rodada|proxima rodada|outra rodada|depois eu|não priorizad[ao]|nao priorizad[ao]|baixa prioridade)/i;

/** Confere e grava as olhadas (uma ou muitas de uma vez). Devolve os problemas; com problema, nada é gravado. */
export function registrarOlhadas(itens: readonly ItemOlhado[], partes: Pick<Partes, 'partes'>, arquivo: string, opcoes: { agora?: Date; versao?: string; /** Os ids das conexões abertas deste projeto: também resolvem o que não deu para ver. */ conexoes?: readonly string[] } = {}): string[] {
  const conexoes = [...IDS_CONHECIDOS, ...(opcoes.conexoes ?? [])];
  const ids = new Map(partes.partes.map((p) => [p.id, p]));
  const porNome = new Map(partes.partes.map((p) => [p.nome.toLowerCase(), p]));
  const problemas: string[] = [];
  const validos: Array<[string, Olhada]> = [];
  const data = (opcoes.agora ?? new Date()).toISOString();
  itens.map(normalizarItem).forEach((it, i) => {
    const onde = `item ${i + 1}${it.parte ? ` (${it.parte})` : ''}`;
    const p = ids.get(it.parte) ?? porNome.get(String(it.parte ?? '').toLowerCase());
    if (!p) {
      problemas.push(`${onde}: não é uma parte de partes.json (use o id ou o nome).`);
      return;
    }
    if (!RESULTADOS.includes(it.resultado as Resultado)) {
      problemas.push(`${onde}: "resultado" é ${RESULTADOS.join(', ')}.`);
      return;
    }
    const naoEhTexto = (['nota', 'conexao', 'visto_no_ar'] as const).find((k) => it[k] !== undefined && it[k] !== null && typeof it[k] !== 'string');
    if (naoEhTexto) {
      problemas.push(`${onde}: "${naoEhTexto}" é um texto.`);
      return;
    }
    if ((it.resultado === 'pulada' || it.resultado === 'sem-vulnerabilidade') && !it.nota?.trim()) {
      problemas.push(`${onde}: ${it.resultado === 'pulada' ? 'pulada precisa do motivo' : '"sem vulnerabilidade" precisa dizer o que foi olhado'} (nota).`);
      return;
    }
    if (it.resultado === NAO_DEU_PARA_VER) {
      if (!it.nota?.trim()) {
        problemas.push(`${onde}: "nao-deu-para-ver" precisa dizer o que o código mostra e o que não deu para ver (nota).`);
        return;
      }
      if (!it.conexao || !conexoes.includes(it.conexao)) {
        problemas.push(`${onde}: "nao-deu-para-ver" precisa da conexão que resolveria ("conexao": ${conexoes.join(', ')}).`);
        return;
      }
    }
    // A parte cuja proteção depende do provedor não sai limpa só pela leitura do código (regra 13 do juiz).
    if (it.resultado === 'sem-vulnerabilidade' && p.provedor?.trim() && !/\p{L}{3,}/u.test(it.visto_no_ar ?? '')) {
      problemas.push(
        `${onde}: a proteção desta parte depende do que está ligado no provedor ("${p.provedor.trim()}"), e o repositório não prova o que está no ar. Para "sem-vulnerabilidade", diga como a configuração foi vista no ar ("visto_no_ar": o conector só de leitura, a resposta pública do sistema publicado, ou o que a pessoa disse ver no painel). Sem como ver: "resultado": "nao-deu-para-ver", com "conexao": "provedor".`,
      );
      return;
    }
    if (it.resultado === 'pulada' && PULADA_SEM_MOTIVO_REAL.test(it.nota ?? '')) {
      problemas.push(`${onde}: "${it.nota!.trim()}" não é motivo para pular. Pulada é só o que está fora do escopo ou não se aplica; o resto se olha nesta área, até o fim.`);
      return;
    }
    // "Não deu para ver" é o que o repositório não mostra, não o que faltou tempo para olhar.
    if (it.resultado === NAO_DEU_PARA_VER && PULADA_SEM_MOTIVO_REAL.test(it.nota ?? '')) {
      problemas.push(`${onde}: "nao-deu-para-ver" é só a proteção que depende do que está ligado fora do repositório. O que cabe ler no código se olha nesta área, até o fim.`);
      return;
    }
    if ((it.resultado === 'vulneravel' || it.resultado === 'suspeita') && !it.achados?.some((a) => /^F-\d{3,}$/.test(a))) {
      problemas.push(`${onde}: "${it.resultado}" precisa do campo "achados", a lista dos achados que a parte tem (por exemplo "achados": ["F-012"]); registre o achado antes com "achado novo".`);
      return;
    }
    validos.push([
      p.id,
      {
        data,
        resultado: it.resultado as Resultado,
        ...(it.nota?.trim() ? { nota: mascarar(it.nota.trim()) } : {}),
        ...(it.achados?.length ? { achados: it.achados } : {}),
        ...(opcoes.versao ? { versao: opcoes.versao } : {}),
        ...(it.resultado === NAO_DEU_PARA_VER && it.conexao ? { conexao: it.conexao } : {}),
        ...(it.visto_no_ar?.trim() ? { visto_no_ar: mascarar(it.visto_no_ar.trim()) } : {}),
      },
    ]);
  });
  if (problemas.length) return problemas;
  const c = lerCobertura(arquivo);
  for (const [id, o] of validos) c.olhadas[id] = o;
  writeFileAtomic(arquivo, `${JSON.stringify(c, null, 2)}\n`);
  return [];
}

/** As partes do escopo que ainda não foram olhadas nem puladas desde que a rodada abriu. */
export function faltamNaRodada(rodada: RodadaAberta, partes: Pick<Partes, 'partes'> & { areas?: readonly AreaDoSistema[] }, cobertura: Cobertura) {
  const herdadas = new Set(rodada.herdadas ?? []);
  return partesDoEscopo(partes, rodada.areas).filter((p) => {
    const o = cobertura.olhadas[p.id];
    return !o || (o.data < rodada.aberta_em && !herdadas.has(p.id));
  });
}

/**
 * Na reinspeção de uma área desatualizada (o código dela mudou no ar depois da última inspeção), as partes que a
 * rodada herda: as que já têm olhada e cujo código não mudou desde ela. A área que não mudou no ar não herda nada (a
 * pessoa pediu para olhar de novo: olha-se tudo), a que mudou sem dar para saber parte a parte também não (todas as
 * partes dela estão em `mudaram`), e a que sobraria sem nenhuma parte para olhar também não.
 *   mudaram       as partes cujo código mudou depois da olhada (partesDesatualizadas)
 *   areasVelhas   as áreas cujo código mudou depois da última inspeção (areasDesatualizadas)
 */
export function partesHerdadas(
  partes: Pick<Partes, 'partes'> & { areas?: readonly AreaDoSistema[] },
  areas: readonly string[],
  cobertura: Cobertura,
  mudaram: ReadonlySet<string>,
  areasVelhas: ReadonlySet<string>,
): string[] {
  const out: string[] = [];
  for (const area of areas) {
    const minhas = partesDoEscopo(partes, [area]);
    const mudou = areasVelhas.has(area) || minhas.some((p) => mudaram.has(p.id));
    if (!mudou) continue;
    const ficam = minhas.filter((p) => cobertura.olhadas[p.id] && !mudaram.has(p.id)).map((p) => p.id);
    // Nada a olhar de novo não é reinspeção: sem parte que mudou, olha-se a área inteira.
    if (ficam.length < minhas.length) out.push(...ficam);
  }
  return out;
}

/**
 * A conta do painel: quantas partes têm olhada que ainda vale no ar. A pulada não conta como conferida, nem a que não
 * deu para ver só pelo código (`semVer`: falta uma conexão); a que mudou no
 * ar depois da olhada (`mudaram`, de partesDesatualizadas) também não, e volta a contar quando for olhada de novo. As
 * partes das áreas arquivadas saem da conta.
 */
export function percentualConferido(
  partes: (Pick<Partes, 'partes'> & { areas?: readonly AreaDoSistema[] }) | undefined,
  cobertura: Cobertura,
  mudaram: ReadonlySet<string> = new Set(),
): { total: number; conferidas: number; puladas: number; mudaram: number; semVer: number; pct: number } {
  const valem = partes ? partesAtivas(partes) : [];
  const total = valem.length;
  let conferidas = 0;
  let puladas = 0;
  let velhas = 0;
  let semVer = 0;
  for (const p of valem) {
    const o = olhadaQueVale(p, cobertura.olhadas[p.id]);
    if (!o) continue;
    if (o.resultado === 'pulada') puladas++;
    else if (mudaram.has(p.id)) velhas++;
    else if (o.resultado === NAO_DEU_PARA_VER) semVer++;
    else conferidas++;
  }
  return { total, conferidas, puladas, mudaram: velhas, semVer, pct: total ? Math.round((conferidas / total) * 100) : 0 };
}

/**
 * A próxima área a inspecionar: a primeira da lista (a ordem é a do risco) que nunca foi inspecionada ou, com a
 * cobertura, que tem parte que nunca foi olhada (a área inspecionada pela metade, a parte nova). As da rodada aberta
 * e as pedidas em `menos` ficam de fora. Sem nenhuma, undefined: todas já foram inspecionadas, e o que falta é a
 * desatualizada (o `producao` diz qual).
 */
export function proximaArea(partes: Pick<Partes, 'areas'> & Partial<Pick<Partes, 'partes'>>, inspecoes: readonly Pick<Inspection, 'area' | 'live'>[], menos: readonly string[] = [], cobertura?: Cobertura): AreaDoSistema | undefined {
  const feitas = new Set(inspecoes.filter((i) => !i.live).map((i) => i.area));
  const faltaOlhar = (area: string) => Boolean(cobertura && partes.partes?.some((p) => p.area === area && !cobertura.olhadas[p.id]));
  return partes.areas.find((a) => !a.arquivada && !menos.includes(a.nome) && (!feitas.has(a.nome) || faltaOlhar(a.nome)));
}

/** 06/12 19:03, na hora local. */
const quando = (iso: string): string => {
  const t = new Date(iso);
  const d = (n: number) => String(n).padStart(2, '0');
  return Number.isNaN(t.getTime()) ? iso : `${d(t.getDate())}/${d(t.getMonth() + 1)} ${d(t.getHours())}:${d(t.getMinutes())}`;
};

/**
 * A rodada aberta pela metade (a sessão parou, o limite de uso acabou): o que já foi olhado e o que falta, numa frase
 * para o Claude dizer à pessoa que está retomando aquela área de onde parou. Nada se perde: o que foi olhado está na
 * cobertura.
 */
export function fraseDaRetomada(r: RodadaAberta, partes: Pick<Partes, 'partes'> & { areas: readonly AreaDoSistema[] }, cobertura: Cobertura): { titulos: string; total: number; faltam: number; linha: string } {
  const titulos = r.areas.map((a) => partes.areas.find((x) => x.nome === a)?.titulo ?? a).join(', ');
  const total = partesDoEscopo(partes, r.areas).length;
  const faltam = faltamNaRodada(r, partes, cobertura).length;
  const resto = faltam ? `faltam ${faltam} (${tempoEmTexto(minutosDe(faltam))})` : 'nenhuma falta: só a comprovação e o fechar';
  const frase = faltam ? `Retomando a área ${titulos}, de onde parou: faltam ${faltam} de ${total} partes.` : `Retomando a área ${titulos}, de onde parou: as partes já foram olhadas, falta fechar.`;
  return {
    titulos,
    total,
    faltam,
    linha: `RODADA ABERTA desde ${quando(r.aberta_em)}: ${titulos}, ${total - faltam} de ${total} partes já olhadas, ${resto}. Este /ronda retoma essa área: diga à pessoa numa linha "${frase}" e siga ("rodada falta" diz quais).`,
  };
}

/** As áreas que valem, com o tamanho de cada uma: o que o primeiro /ronda diz à pessoa antes de começar. */
export function tempoDasAreas(partes: Pick<Partes, 'partes'> & { areas: readonly AreaDoSistema[] }): { linhas: string[]; total: string } {
  const valem = partesAtivas(partes);
  const linhas = partes.areas
    .filter((a) => !a.arquivada)
    .map((a) => {
      const n = valem.filter((x) => x.area === a.nome).length;
      return `  ${a.titulo} [${a.nome}]: ${n} ${n === 1 ? 'parte' : 'partes'}, ${estimativaDaArea(n).frase}`;
    });
  return { linhas, total: tempoEmTexto(minutosDe(valem.length)) };
}

/** Grava o registro de uma área (o painel lê daqui a data e a versão da última inspeção). */
export function gravarInspecao(dir: string, i: Inspection): string {
  mkdirSync(dir, { recursive: true });
  const arquivo = join(dir, `${i.date.slice(0, 19).replace(/[:T]/g, '-')}-${i.area}.json`);
  writeFileSync(arquivo, `${JSON.stringify(i, null, 2)}\n`, 'utf8');
  return arquivo;
}
