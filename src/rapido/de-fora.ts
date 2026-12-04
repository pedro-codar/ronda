// A prova de fora: a leitura SEM LOGIN do projeto hospedado da própria pessoa, só com a chave pública, pela trava
// de fora (guard.ts, assertPedidoDeFora). Só leitura (GET em tabelas, views e funções de leitura, e a listagem de
// um bucket), com um teto pequeno de pedidos por rodada, um de cada vez, e só com a aprovação gravada para aquele
// host. A evidência guarda a contagem, os nomes das colunas e uma amostra MASCARADA: nunca um valor real.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertPedidoDeFora, checarChavePublica, RefusedError, type LeiturasPermitidas, type ProjetoDeFora } from '../guard.ts';
import { writeFileAtomic } from '../lock.ts';
import type { Leitura } from './leitura.ts';

/** O teto padrão de pedidos por rodada, e o maior que a aprovação aceita. */
export const TETO_PADRAO = 30;
export const TETO_MAXIMO = 60;
/** A pausa entre um pedido e o próximo: nada de rajada. */
export const PAUSA_MS = 250;

export type TipoDoAlvo = 'api' | 'tabela' | 'função' | 'bucket' | 'buckets';

export interface LeituraDeFora {
  tipo: TipoDoAlvo;
  /** O alvo como o achado o chama (a tabela, a função, "bucket:<id>"); "api" e "buckets" são o inventário. */
  objeto: string;
  metodo: 'GET' | 'POST';
  caminho: string;
  body?: unknown;
  /** Por que entra no plano: "suspeita", "tabela do repositório", "o app lê"... */
  porque: string;
}

export interface Plano {
  host: string;
  origem: string;
  leituras: LeituraDeFora[];
  /** O que ficou de fora pelo teto. */
  fora_do_teto: string[];
  /** O que a pessoa já disse que é público de propósito (não é lido). */
  publicos: string[];
  teto: number;
}

export interface Aprovacao {
  host: string;
  /** ISO, quando a pessoa disse sim. */
  data: string;
  por: string;
  teto: number;
  leituras: number;
}

export interface Publico {
  objeto: string;
  motivo: string;
  por: string;
  data: string;
}

// ---------------------------------------------------------------------------------------------------------
// Onde fica

export function pastasDoRapido(rondaDir: string) {
  const dados = join(rondaDir, 'dados', 'rapido');
  return {
    dados,
    leitura: join(dados, 'leitura.json'),
    plano: join(dados, 'plano.json'),
    aprovacao: join(dados, 'aprovacao.json'),
    rodadas: join(dados, 'rodadas'),
    evidencias: join(dados, 'evidencias'),
    /** No perfil (versionado com o projeto): o que é público de propósito. */
    publico: join(rondaDir, 'publico.json'),
  };
}

export function lerJson<T>(arquivo: string): T | undefined {
  if (!existsSync(arquivo)) return undefined;
  return JSON.parse(readFileSync(arquivo, 'utf8')) as T;
}

export function lerPublicos(arquivo: string): Publico[] {
  const j = lerJson<{ publico?: Publico[] }>(arquivo);
  return Array.isArray(j?.publico) ? j.publico : [];
}

export function gravarPublico(arquivo: string, p: Publico): Publico[] {
  const lista = lerPublicos(arquivo).filter((x) => x.objeto !== p.objeto);
  lista.push(p);
  lista.sort((a, b) => a.objeto.localeCompare(b.objeto));
  writeFileSync(
    arquivo,
    `${JSON.stringify({ sobre: 'O que é público de propósito: a leitura sem login do modo rápido não conta como furo. Só a pessoa decide (rapido publico).', publico: lista }, null, 2)}\n`,
    'utf8',
  );
  return lista;
}

// ---------------------------------------------------------------------------------------------------------
// O plano

/** Monta o plano da rodada pela leitura do repositório, com o teto. As suspeitas que se provam de fora vêm primeiro. */
export function montarPlano(l: Leitura, publicos: readonly string[], teto = TETO_PADRAO, so?: ReadonlySet<string>): Plano {
  if ('erro' in l.projeto) throw new RefusedError(`sem o projeto hospedado não há leitura de fora: ${l.projeto.erro}`);
  const suspeitos = new Set(l.suspeitas.filter((s) => s.de_fora).map((s) => s.objeto));
  const todas: LeituraDeFora[] = [];
  if (!so) todas.push({ tipo: 'api', objeto: 'api', metodo: 'GET', caminho: '/rest/v1/', porque: 'a lista do que a API expõe (o que existe no projeto hospedado)' });
  const tabela = (t: string, porque: string): LeituraDeFora => ({ tipo: 'tabela', objeto: t, metodo: 'GET', caminho: `/rest/v1/${t}?select=*&limit=1`, porque });
  for (const t of l.alvos.tabelas) todas.push(tabela(t, suspeitos.has(t) ? 'suspeita' : 'tabela ou view do repositório'));
  for (const t of l.alvos.so_no_app) todas.push(tabela(t, 'o app lê; o schema não está no repositório'));
  for (const f of l.alvos.rpcs) todas.push({ tipo: 'função', objeto: f, metodo: 'GET', caminho: `/rest/v1/rpc/${f}`, porque: suspeitos.has(f) ? 'suspeita' : 'função de leitura sem argumento' });
  for (const b of l.alvos.buckets) {
    const objeto = `bucket:${b}`;
    todas.push({ tipo: 'bucket', objeto, metodo: 'POST', caminho: `/storage/v1/object/list/${b}`, body: { prefix: '', limit: 5, offset: 0 }, porque: suspeitos.has(objeto) ? 'suspeita' : 'bucket do repositório' });
  }
  const pub = new Set(publicos);
  const candidatas = todas.filter((x) => !pub.has(x.objeto) && (!so || so.has(x.objeto)));
  const ordem = (x: LeituraDeFora) => (x.tipo === 'api' ? 0 : x.porque === 'suspeita' ? 1 : x.tipo === 'tabela' ? 2 : 3);
  candidatas.sort((a, b) => ordem(a) - ordem(b));
  const t = Math.max(1, Math.min(teto, TETO_MAXIMO));
  return {
    host: l.projeto.host,
    origem: l.projeto.url,
    leituras: candidatas.slice(0, t),
    fora_do_teto: candidatas.slice(t).map((x) => x.objeto),
    publicos: todas.filter((x) => pub.has(x.objeto)).map((x) => x.objeto),
    teto: t,
  };
}

/**
 * O reteste é a MESMA leitura que provou o achado: o pedido gravado na última evidência que vazou daquele objeto,
 * não o que o código de hoje aponta (depois do conserto, o código já não aponta nada, e é justamente o projeto
 * hospedado que precisa responder). Sem evidência, refaz a leitura padrão do tipo do alvo.
 */
export function leituraDoReteste(pastaEvidencias: string, objeto: string, host: string, porque: string): LeituraDeFora {
  let ultima: EvidenciaDeFora | undefined;
  const dias = existsSync(pastaEvidencias) ? readdirSync(pastaEvidencias).sort() : [];
  for (const dia of dias) {
    const pasta = join(pastaEvidencias, dia);
    let nomes: string[];
    try {
      nomes = readdirSync(pasta).filter((n) => n.endsWith('.json')).sort();
    } catch {
      continue;
    }
    for (const n of nomes) {
      const ev = lerJson<EvidenciaDeFora>(join(pasta, n));
      if (ev && ev.objeto === objeto && ev.veredito === 'vazou') ultima = ev;
    }
  }
  if (ultima) {
    if (ultima.host !== host) throw new RefusedError(`a evidência de ${objeto} é de ${ultima.host}, e o projeto declarado agora é ${host}: o reteste só refaz a leitura no mesmo host. Rode rapido provar para o host novo.`);
    const metodo = ultima.pedido.metodo === 'POST' ? 'POST' : 'GET';
    return { tipo: ultima.tipo, objeto, metodo, caminho: ultima.pedido.caminho, ...(ultima.pedido.body !== undefined ? { body: ultima.pedido.body } : {}), porque };
  }
  if (objeto.startsWith('bucket:')) {
    const b = objeto.slice('bucket:'.length);
    return { tipo: 'bucket', objeto, metodo: 'POST', caminho: `/storage/v1/object/list/${b}`, body: { prefix: '', limit: 5, offset: 0 }, porque };
  }
  return { tipo: 'tabela', objeto, metodo: 'GET', caminho: `/rest/v1/${objeto}?select=*&limit=1`, porque };
}

/** A aprovação vale para o host do plano, e o plano não passa do teto aprovado. */
export function conferirAprovacao(a: Aprovacao | undefined, plano: Pick<Plano, 'host' | 'leituras'>): Aprovacao {
  if (!a) throw new RefusedError(`falta a aprovação da pessoa para ler ${plano.host} sem login. Mostre o plano (rapido plano) e, com o sim dela, rode: rapido aprovar --por "<quem>".`);
  if (a.host !== plano.host) throw new RefusedError(`a aprovação gravada é para ${a.host}, e o plano é para ${plano.host}: o host mudou, peça o sim de novo (rapido aprovar).`);
  if (plano.leituras.length > a.teto) throw new RefusedError(`o plano tem ${plano.leituras.length} leituras, e a aprovação vai até ${a.teto}: peça o sim para o teto novo (rapido aprovar --teto N).`);
  return a;
}

// ---------------------------------------------------------------------------------------------------------
// A amostra mascarada

/** O formato do valor, sem o valor: "texto(12)", "e-mail", "uuid", "número", "data", "sim/não", "json", "vazio". */
export function mascarar(v: unknown): string {
  if (v === null || v === undefined) return 'vazio';
  if (typeof v === 'boolean') return 'sim/não';
  if (typeof v === 'number' || typeof v === 'bigint') return 'número';
  if (typeof v === 'object') return Array.isArray(v) ? `lista(${v.length})` : 'json';
  const s = String(v);
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) return 'uuid';
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return 'e-mail';
  if (/^\d{4}-\d{2}-\d{2}([T ][\d:.]+([+-]\d{2}(:?\d{2})?|Z)?)?$/.test(s)) return 'data';
  if (/^[+\d\s().-]{8,}$/.test(s) && /\d{6,}/.test(s.replace(/\D/g, ''))) return 'número em texto';
  return `texto(${s.length})`;
}

export function amostraMascarada(linha: unknown): Record<string, string> | string {
  if (linha && typeof linha === 'object' && !Array.isArray(linha)) {
    return Object.fromEntries(Object.entries(linha as Record<string, unknown>).map(([k, v]) => [k, mascarar(v)]));
  }
  return mascarar(linha);
}

// ---------------------------------------------------------------------------------------------------------
// O veredito (a regra "provado de fora" do juiz, a parte que é conta)

export type VereditoDeFora = 'vazou' | 'nada-lido' | 'recusado' | 'nao-existe' | 'inconclusivo';

export interface EvidenciaDeFora {
  id: string;
  data: string;
  host: string;
  objeto: string;
  tipo: TipoDoAlvo;
  pedido: { metodo: string; caminho: string; body?: unknown; sem_login: true; chave: string };
  status: number;
  /** Quantas linhas (ou arquivos) a chave pública leu: o total do Content-Range, ou o tamanho da resposta. */
  contagem: number | null;
  colunas: string[];
  amostra?: Record<string, string> | string;
  /** O código de erro do PostgREST ou do Storage, quando veio. */
  codigo?: string;
  veredito: VereditoDeFora;
  explicacao: string;
  /** Para a pessoa refazer no terminal (a chave vem da variável, nunca escrita aqui). */
  curl: string;
}

const totalDoRange = (h: string | null) => {
  const m = h ? /\/(\d+)$/.exec(h) : null;
  return m ? Number(m[1]) : undefined;
};

/** Decide o veredito de uma resposta. Corpo JSON lido só aqui; nada dele sai além da contagem, das colunas e da máscara. */
export function julgar(tipo: TipoDoAlvo, status: number, corpo: string, contentRange: string | null): Pick<EvidenciaDeFora, 'contagem' | 'colunas' | 'amostra' | 'codigo' | 'veredito' | 'explicacao'> {
  let json: unknown;
  try {
    json = corpo ? JSON.parse(corpo) : undefined;
  } catch {
    json = undefined;
  }
  const codigo = json && typeof json === 'object' && !Array.isArray(json) ? String((json as Record<string, unknown>).code ?? (json as Record<string, unknown>).statusCode ?? '') || undefined : undefined;
  const base = { colunas: [] as string[], ...(codigo ? { codigo } : {}) };
  if (status === 401 || status === 403 || codigo === '42501') {
    return { ...base, contagem: null, veredito: 'recusado', explicacao: `a API recusou a chave pública sem login (HTTP ${status}${codigo ? `, ${codigo}` : ''}).` };
  }
  if (status === 404 || codigo === 'PGRST205' || codigo === 'PGRST202' || codigo === '42P01' || codigo === '42883') {
    return { ...base, contagem: null, veredito: 'nao-existe', explicacao: `não existe no projeto hospedado (HTTP ${status}${codigo ? `, ${codigo}` : ''}): o repositório está à frente do que foi publicado, ou o nome é outro.` };
  }
  if (status < 200 || status >= 300) {
    return { ...base, contagem: null, veredito: 'inconclusivo', explicacao: `a API respondeu HTTP ${status}${codigo ? ` (${codigo})` : ''}: não dá para concluir.` };
  }
  if (tipo === 'api' || tipo === 'buckets') {
    const n = tipo === 'api' && json && typeof json === 'object' && 'paths' in (json as object) ? Object.keys((json as { paths: object }).paths).length : Array.isArray(json) ? json.length : 0;
    return { ...base, contagem: n, veredito: 'nada-lido', explicacao: tipo === 'api' ? `a API lista ${n} caminhos para a chave pública.` : `a chave pública vê ${n} buckets.` };
  }
  const linhas = Array.isArray(json) ? json : json !== undefined && json !== null && typeof json === 'object' ? [json] : [];
  const objetos = linhas.filter((x) => x && typeof x === 'object');
  const total = totalDoRange(contentRange) ?? linhas.length;
  if (!objetos.length) {
    if (json !== undefined && json !== null && !Array.isArray(json) && typeof json !== 'object') {
      return { ...base, contagem: 0, veredito: 'nada-lido', explicacao: `a função devolveu um valor solto (${mascarar(json)}), não linhas de dados.` };
    }
    return {
      ...base,
      contagem: 0,
      veredito: 'nada-lido',
      explicacao: tipo === 'bucket' ? 'a listagem sem login não mostrou arquivo nenhum (protegido, ou o bucket está vazio).' : 'nenhuma linha para a chave pública sem login (protegido, ou está vazia).',
    };
  }
  const colunas = Object.keys(objetos[0] as object);
  const onde = tipo === 'bucket' ? `${total === 1 ? 'arquivo' : 'arquivos'} do bucket` : tipo === 'função' ? (total === 1 ? 'linha da função' : 'linhas da função') : total === 1 ? 'linha' : 'linhas';
  return {
    colunas,
    ...(codigo ? { codigo } : {}),
    contagem: total,
    amostra: amostraMascarada(objetos[0]),
    veredito: 'vazou',
    explicacao: `sem login, só com a chave pública do site, leu ${total} ${onde} (colunas: ${colunas.join(', ')}).`,
  };
}

// ---------------------------------------------------------------------------------------------------------
// A rodada

export interface Rede {
  fetch: (url: URL, init: RequestInit) => Promise<Response>;
  pausa: (ms: number) => Promise<void>;
}

export const REDE_DE_VERDADE: Rede = {
  fetch: (url, init) => fetch(url, init),
  pausa: (ms) => new Promise((r) => setTimeout(r, ms)),
};

export interface Rodada {
  data: string;
  host: string;
  aprovacao: Pick<Aprovacao, 'data' | 'por' | 'teto'>;
  pedidos: number;
  evidencias: EvidenciaDeFora[];
  /** Tabelas e views que a API mostra e o repositório não (só nomes). */
  so_no_projeto: string[];
}

function curlDe(origem: string, l: LeituraDeFora): string {
  const body = l.body !== undefined ? ` -H "content-type: application/json" -d '${JSON.stringify(l.body)}'` : '';
  return `curl -s ${l.metodo === 'POST' ? '-X POST ' : ''}"${origem}${l.caminho}" -H "apikey: $CHAVE_PUBLICA" -H "Authorization: Bearer $CHAVE_PUBLICA" -H "Prefer: count=exact"${body}`;
}

/**
 * Roda o plano: um pedido de cada vez, pela trava de fora, com a chave pública e sem login, até o teto. Cada
 * resposta vira evidência mascarada. O corpo da resposta nunca é gravado.
 */
export async function rodarPlano(
  plano: Plano,
  chave: string,
  permitidas: LeiturasPermitidas,
  aprovacao: Aprovacao,
  opcoes: { agora?: Date; rede?: Rede; tabelasDoRepositorio?: ReadonlySet<string> } = {},
): Promise<Rodada> {
  const tipoDaChave = checarChavePublica(chave);
  conferirAprovacao(aprovacao, plano);
  const rede = opcoes.rede ?? REDE_DE_VERDADE;
  const agora = opcoes.agora ?? new Date();
  const projeto: ProjetoDeFora = { origem: plano.origem, host: plano.host };
  const evidencias: EvidenciaDeFora[] = [];
  const soNoProjeto: string[] = [];
  let pedidos = 0;
  for (const l of plano.leituras) {
    if (pedidos >= Math.min(plano.teto, aprovacao.teto)) break;
    const url = assertPedidoDeFora(`${plano.origem}${l.caminho}`, l.metodo, projeto, permitidas);
    const headers: Record<string, string> = { apikey: chave, accept: 'application/json' };
    // A chave publishable não é JWT: vai só no apikey. A anon vai também no Authorization, como o app manda sem login.
    if (tipoDaChave === 'anon') headers.authorization = `Bearer ${chave}`;
    if (l.tipo === 'tabela') headers.prefer = 'count=exact';
    if (l.body !== undefined) headers['content-type'] = 'application/json';
    if (pedidos > 0) await rede.pausa(PAUSA_MS);
    pedidos++;
    let status = 0;
    let corpo = '';
    let range: string | null = null;
    try {
      const res = await rede.fetch(url, {
        method: l.metodo,
        headers,
        ...(l.body !== undefined ? { body: JSON.stringify(l.body) } : {}),
        redirect: 'manual',
        signal: AbortSignal.timeout(15_000),
      });
      status = res.status;
      range = res.headers.get('content-range');
      corpo = await res.text();
    } catch (err) {
      corpo = '';
      status = 0;
      void err;
    }
    const j =
      status === 0
        ? { contagem: null, colunas: [], veredito: 'inconclusivo' as const, explicacao: 'o pedido não teve resposta (rede ou tempo esgotado).' }
        : julgar(l.tipo, status, corpo, range);
    if (l.tipo === 'api' && j.veredito !== 'recusado' && status === 200) {
      try {
        const paths = Object.keys((JSON.parse(corpo) as { paths?: object }).paths ?? {});
        for (const p of paths) {
          const m = /^\/([A-Za-z_][A-Za-z0-9_]*)$/.exec(p);
          if (m && !opcoes.tabelasDoRepositorio?.has(m[1]!)) soNoProjeto.push(m[1]!);
        }
      } catch {
        // a lista não veio em JSON
      }
    }
    corpo = '';
    evidencias.push({
      id: String(evidencias.length + 1).padStart(3, '0'),
      data: agora.toISOString(),
      host: plano.host,
      objeto: l.objeto,
      tipo: l.tipo,
      pedido: { metodo: l.metodo, caminho: l.caminho, ...(l.body !== undefined ? { body: l.body } : {}), sem_login: true, chave: tipoDaChave === 'anon' ? 'pública (anon)' : 'pública (publishable)' },
      status,
      ...j,
      curl: curlDe(plano.origem, l),
    });
  }
  return { data: agora.toISOString(), host: plano.host, aprovacao: { data: aprovacao.data, por: aprovacao.por, teto: aprovacao.teto }, pedidos, evidencias, so_no_projeto: [...new Set(soNoProjeto)].sort() };
}

/** Grava a rodada: uma evidência por arquivo em evidencias/<dia>/<hora>-NNN.json e o resumo em rodadas/. */
export function gravarRodada(pastas: ReturnType<typeof pastasDoRapido>, r: Rodada): { dia: string; arquivo: string; ids: Map<string, string> } {
  const dia = r.data.slice(0, 10);
  const hora = r.data.slice(11, 19).replaceAll(':', '');
  const dir = join(pastas.evidencias, dia);
  mkdirSync(dir, { recursive: true });
  mkdirSync(pastas.rodadas, { recursive: true });
  const ids = new Map<string, string>();
  for (const ev of r.evidencias) {
    const id = `${dia}/${hora}-${ev.id}`;
    ids.set(ev.objeto, id);
    writeFileAtomic(join(dir, `${hora}-${ev.id}.json`), `${JSON.stringify({ ...ev, id }, null, 2)}\n`);
  }
  const arquivo = join(pastas.rodadas, `${dia}-${hora}.json`);
  writeFileAtomic(arquivo, `${JSON.stringify({ ...r, evidencias: r.evidencias.map((e) => ({ ...e, id: ids.get(e.objeto) })) }, null, 2)}\n`);
  return { dia, arquivo, ids };
}
