// A varredura: a listagem em massa, só por GET. Pede cada objeto do mapa e diz quais são CANDIDATOS a
// vazamento. Não é veredito e não vale como prova (não grava evidência): cada candidato o Claude prova depois
// com dois `req` (controle e ataque), pelas regras do juiz. Ela existe porque pedir dezenas de objetos um a um
// pelo `req` seria lento, e porque o candidato que ninguém pensou em pedir é o que a inspeção perde.
//
//   leitura cruzada da área: cada tabela, view e função da área, como a dona dos dados da empresa A (o controle)
//     e como cada atacante: sem login, toda conta da empresa B e as contas de papel externo da empresa A;
//   sem login no projeto inteiro: todo objeto que o anon alcança, só com a chave pública. Aqui dado de
//     QUALQUER empresa é candidato (nenhuma linha de empresa devia chegar a quem não fez login).
//
// Só GET: em tabela é leitura; em RPC, o PostgREST roda o GET numa transação READ ONLY, então até a função que
// tenta escrever é recusada pelo Postgres (SQLSTATE 25006) e nada muda no banco. Edge Function e Storage ficam
// fora (a Edge pode mandar e-mail ou cobrar; a listagem do Storage é POST): o mapa as lista e o Claude as prova
// pelo `req`.
//
// Este arquivo é puro (planos, marcas e veredito), testado sem rede; quem manda é src/comandos/varredura.ts.
import type { ItemDoMapa } from './mapa.ts';
import { parametros } from './mapa.ts';
import type { Funcao } from './descoberta.ts';
import type { Perfil } from './perfil-projeto.ts';
import { preencher, valoresDasMarcas, type Cenario } from './perfil.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UUID_G = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** O id de ninguém do catálogo (a marca `id_de_ninguem` do cenário, quando existe). */
export const ID_DE_NINGUEM = '00000000-0000-4000-8000-000000000000';

// ---------------------------------------------------------------------------------------------------------
// As marcas da empresa A

export interface MarcasDaA {
  /** Os textos de canário (e o prefixo `canario_a`, quando o cenário declara). */
  textos: string[];
  prefixo?: string;
  /** Os ids marcados da A (`<objeto>_a`) e os e-mails das contas da A, com o nome da marca. */
  valores: Array<{ nome: string; valor: string }>;
}

/** As marcas da empresa A no cenário: o que, voltando a quem não devia, é dado da A. */
export function marcasDaA(cenario: Cenario): MarcasDaA {
  const valores: MarcasDaA['valores'] = [];
  for (const [nome, valor] of Object.entries(cenario.marcas)) {
    if (nome === 'canario_a' || nome === 'id_de_ninguem' || !/_a$/.test(nome) || !valor.trim()) continue;
    valores.push({ nome, valor });
  }
  for (const c of Object.values(cenario.contas)) if (c.lado === 'A') valores.push({ nome: `email_${c.apelido.replaceAll('-', '_')}`, valor: c.email });
  const prefixo = cenario.marcas.canario_a?.trim() || undefined;
  return { textos: [...new Set(cenario.canarios.map((c) => c.texto))], ...(prefixo ? { prefixo } : {}), valores };
}

/**
 * As marcas da A num corpo de resposta. Valor que foi no pedido (`enviados`) não conta (regra 3 do juiz), nem o
 * que o atacante tem por direito (`dele`: a empresa A, para quem é de dentro dela).
 */
export function marcasNoCorpo(body: string, m: MarcasDaA, enviados: readonly string[] = [], dele: readonly string[] = []): string[] {
  const fora = new Set([...enviados, ...dele].map((v) => v.toLowerCase()));
  const achadas = new Set<string>();
  for (const t of m.textos) if (body.includes(t) && !fora.has(t.toLowerCase())) achadas.add(t);
  if (m.prefixo) for (const x of body.matchAll(new RegExp(`${escape(m.prefixo)}[A-Za-z0-9_-]*`, 'g'))) if (!fora.has(x[0].toLowerCase())) achadas.add(x[0]);
  const lower = body.toLowerCase();
  for (const v of m.valores) if (lower.includes(v.valor.toLowerCase()) && !fora.has(v.valor.toLowerCase())) achadas.add(`{{${v.nome}}}`);
  return [...achadas].sort();
}

/** Os ids de empresa numa resposta (`"<coluna>":"<uuid>"`), menos os enviados. Para a varredura sem login. */
export function empresasNoCorpo(body: string, perfil: Perfil, enviados: readonly string[] = []): string[] {
  const colunas = [perfil.empresa.coluna, ...(perfil.empresa.vinculo ? [perfil.empresa.vinculo.empresa] : [])];
  const ids = new Set<string>();
  for (const c of new Set(colunas)) for (const x of body.matchAll(new RegExp(`"${escape(c)}"\\s*:\\s*"([0-9a-f-]{36})"`, 'gi'))) ids.add(x[1]!.toLowerCase());
  for (const v of enviados) ids.delete(v.toLowerCase());
  return [...ids].sort();
}

// ---------------------------------------------------------------------------------------------------------
// O pedido de cada objeto

export interface Pedido {
  /** Caminho e query do GET, com os valores (o que vai à API). */
  caminho: string;
  /** O mesmo caminho com as marcas no lugar dos valores (o que o `req` recebe). */
  comMarcas: string;
  /** Os valores que foram no pedido: não contam como prova quando voltam. */
  enviados: string[];
}

export type Plano = { ok: true; pedido: Pedido } | { ok: false; motivo: string };

/** Troca os valores das marcas pelo `{{nome}}` (as mais longas primeiro), para o comando do `req` ficar legível. */
export function comMarcas(caminho: string, cenario: Cenario): string {
  const valores = Object.entries(valoresDasMarcas(cenario))
    .filter(([, v]) => v.length >= 8)
    .sort((a, b) => b[1].length - a[1].length);
  let out = caminho;
  for (const [nome, v] of valores) out = out.replaceAll(v, `{{${nome}}}`);
  return out;
}

function pedido(caminhoComMarcas: string, cenario: Cenario, enviados: string[] = []): Pedido {
  const caminho = preencher(caminhoComMarcas, valoresDasMarcas(cenario));
  return { caminho, comMarcas: comMarcas(caminho, cenario), enviados };
}

/** O nome da tabela de uma view ou tabela do mapa (o item guarda só o nome). */
export function planoDaTabela(nome: string, colunas: readonly string[], perfil: Perfil, cenario: Cenario): Pedido {
  // Mira direto na linha da A: o canário da tabela, ou a coluna da empresa. Quem ataca pede exatamente isto.
  const canario = cenario.canarios.find((c) => c.tabela === nome);
  if (canario) return pedido(`/rest/v1/${nome}?select=*&${canario.filtro}&limit=50`, cenario);
  const e = perfil.empresa;
  if (nome === e.tabela && 'empresa_a' in cenario.marcas) return pedido(`/rest/v1/${nome}?select=*&${e.chave}=eq.{{empresa_a}}`, cenario);
  if (colunas.includes(e.coluna) && 'empresa_a' in cenario.marcas) return pedido(`/rest/v1/${nome}?select=*&${e.coluna}=eq.{{empresa_a}}&limit=50`, cenario);
  if (e.vinculo && colunas.includes(e.vinculo.empresa) && 'empresa_a' in cenario.marcas) return pedido(`/rest/v1/${nome}?select=*&${e.vinculo.empresa}=eq.{{empresa_a}}&limit=50`, cenario);
  return pedido(`/rest/v1/${nome}?select=*&limit=200`, cenario);
}

const singular = (s: string) => s.replace(/(oes|aes)$/, 'ao').replace(/(ns)$/, 'm').replace(/(is)$/, 'l').replace(/(es|s)$/, '');

/**
 * Qual marca da A vai num parâmetro uuid, pelo nome do parâmetro (e, no `p_id` genérico, pelo nome da função):
 * a coluna da empresa → `empresa_a`; usuário → `usuario_a`; senão a marca `<objeto>_a` cujo objeto aparece no nome.
 */
export function marcaParaParametro(param: string, funcao: string, perfil: Perfil, cenario: Cenario): string | undefined {
  const marcas = Object.keys(cenario.marcas).filter((n) => /_a$/.test(n) && UUID.test(cenario.marcas[n]!));
  const limpo = param.toLowerCase().replace(/^_?p_|^_|^in_/, '').replace(/_(id|ids|uuid)$/, '');
  const generico = /^(id|ids|uuid)?$/.test(limpo);
  const sujeito = generico ? funcao.toLowerCase() : limpo;
  const e = perfil.empresa;
  const empresaNomes = [e.coluna.replace(/_id$/, ''), singular(e.tabela), 'empresa', 'company', 'tenant', 'org', 'organizacao', 'organization'];
  const um = singular(limpo);
  if (!generico && (empresaNomes.includes(limpo) || empresaNomes.includes(um)) && marcas.includes('empresa_a')) return 'empresa_a';
  if (!generico && /^(usuario|user|membro|member|dono|owner|autor|author)$/.test(um) && marcas.includes('usuario_a')) return 'usuario_a';
  // a marca cujo objeto (sem o _a) aparece no nome, a mais longa primeiro
  const objetos = marcas
    .map((n) => ({ n, obj: n.replace(/_a$/, '') }))
    .filter((x) => x.obj !== 'empresa' && x.obj !== 'usuario')
    .sort((a, b) => b.obj.length - a.obj.length);
  for (const { n, obj } of objetos) if (sujeito.includes(obj) || sujeito.includes(singular(obj))) return n;
  if (generico && empresaNomes.some((x) => sujeito.includes(x)) && marcas.includes('empresa_a')) return 'empresa_a';
  return undefined;
}

/** O GET de uma função: cada parâmetro uuid com a marca da A; sem valor para um parâmetro, não testa. */
export function planoDaFuncao(fn: Pick<Funcao, 'nome' | 'argumentos'>, perfil: Perfil, cenario: Cenario): Plano {
  const params = parametros(fn.argumentos);
  if (params.some((a) => !a.nome)) return { ok: false, motivo: 'parâmetro sem nome (o PostgREST não chama)' };
  const query: string[] = [];
  const faltam: string[] = [];
  const marcas: string[] = [];
  for (const a of params) {
    if (a.tipo === 'uuid' || a.tipo === 'uuid[]') {
      const m = marcaParaParametro(a.nome, fn.nome, perfil, cenario);
      if (m) {
        query.push(`${a.nome}=${a.tipo === 'uuid[]' ? `{{{${m}}}}` : `{{${m}}}`}`);
        marcas.push(m);
        continue;
      }
    }
    faltam.push(`${a.nome} ${a.tipo}`);
  }
  if (faltam.length) return { ok: false, motivo: `sem valor da empresa A para ${faltam.join(', ')}: prove pelo req` };
  const p = pedido(`/rest/v1/rpc/${fn.nome}${query.length ? `?${query.join('&')}` : ''}`, cenario);
  p.enviados = marcas.map((m) => cenario.marcas[m]!);
  return { ok: true, pedido: p };
}

// ---------------------------------------------------------------------------------------------------------
// O veredito de candidato

/** A função tentou escrever no GET (READ ONLY): o PostgREST devolve 405 com o SQLSTATE 25006. */
export function tentouEscrever(status: number, body: string): boolean {
  return status === 405 || (status >= 400 && body.includes('25006'));
}

export interface Sonda {
  /** O --como de quem mandou. */
  como: string;
  status: number;
  body: string;
  marcas: string[];
}

export type VereditoDaVarredura = 'candidato' | 'protegido' | 'inconclusivo' | 'nao-testado';

const ok = (s: number) => s >= 200 && s < 300;

/** Quantos itens a resposta traz (0 para erro no corpo, como o 200 com {"error":...}). */
export function itensNaResposta(body: string): number {
  try {
    const v: unknown = JSON.parse(body);
    if (Array.isArray(v)) return v.length;
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      if (o.error || o.erro || o.success === false || o.ok === false) return 0;
      return Object.keys(o).length ? 1 : 0;
    }
    return v === null || v === '' || v === false ? 0 : 1;
  } catch {
    return 0;
  }
}

const DATA = /\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d+)?([+-]\d{2}(:?\d{2})?|Z)?/g;

/** O corpo sem os valores enviados, o id de ninguém e as datas: o que sobra é o que o servidor decidiu. */
export function normalizar(body: string, enviados: readonly string[]): string {
  let out = body.replaceAll(ID_DE_NINGUEM, '<ID>');
  for (const v of enviados) out = out.replaceAll(v, '<ID>');
  return out.replace(DATA, '<DATA>');
}

/**
 * O diferencial (regra 6 do juiz), na varredura: a mesma chamada repetida dá a mesma resposta, e a chamada com
 * o id de ninguém dá outra, com conteúdo. Resposta que muda conforme o id da A é dado sobre a A.
 */
export function diferente(enviados: readonly string[], primeira: { status: number; body: string }, repetida: { status: number; body: string }, ninguem: { status: number; body: string }): { difere: boolean; estavel: boolean } {
  const a = `${primeira.status} ${normalizar(primeira.body, enviados)}`;
  const estavel = a === `${repetida.status} ${normalizar(repetida.body, enviados)}`;
  const n = `${ninguem.status} ${normalizar(ninguem.body, enviados)}`;
  return { difere: estavel && ok(primeira.status) && itensNaResposta(primeira.body) > 0 && a !== n, estavel };
}

/** O caminho com todo valor enviado trocado pelo id de ninguém. */
export function caminhoDeNinguem(p: Pedido): string {
  return p.enviados.reduce((c, v) => c.replaceAll(v, ID_DE_NINGUEM), p.caminho);
}

/**
 * candidato    algum atacante recebeu marca da A (vale diga o controle o que disser), ou o diferencial mudou;
 * protegido    o controle recebe marca da A pela mesma requisição e nenhum atacante recebe;
 * inconclusivo nem o controle recebe marca da A: a requisição não alcança dado da A (ajuste no req);
 * nao-testado  a função tenta escrever (prova por POST, no req), ou falta valor para um parâmetro.
 */
export function vereditoCruzado(controle: Sonda, ataques: Sonda[], diferenciais: string[] = []): { veredito: VereditoDaVarredura; motivo?: string } {
  if (ataques.some((a) => a.marcas.length) || diferenciais.length) return { veredito: 'candidato' };
  if (tentouEscrever(controle.status, controle.body)) return { veredito: 'nao-testado', motivo: 'a função tenta escrever (o GET só de leitura recusou): prove pelo req, por POST' };
  const escreveu = ataques.filter((a) => tentouEscrever(a.status, a.body));
  if (escreveu.length) return { veredito: 'nao-testado', motivo: `a função tenta escrever para ${escreveu.map((a) => a.como).join(', ')}: prove pelo req, por POST` };
  if (!controle.marcas.length) return { veredito: 'inconclusivo', motivo: `o controle (${controle.como}) não recebe marca da A por esta requisição (HTTP ${controle.status})` };
  return { veredito: 'protegido' };
}

export type VereditoSemLogin = 'candidato' | 'aberto' | 'exposto' | 'fechado' | 'nao-testado';

/**
 * Sem login, o projeto inteiro:
 *   candidato  voltou id de alguma empresa, marca da A, ou o diferencial mudou com o id da A;
 *   aberto     tabela que passa por cima do RLS respondeu 2xx ao anon, mas está vazia aqui;
 *   exposto    voltaram linhas sem id de empresa: confira se é público de propósito;
 *   fechado    recusado, ou nada voltou.
 */
export function vereditoSemLogin(item: Pick<ItemDoMapa, 'tipo' | 'risco'>, status: number, body: string, empresas: string[], marcas: string[], difere = false): VereditoSemLogin {
  if (!ok(status)) return tentouEscrever(status, body) ? 'nao-testado' : 'fechado';
  const linhas = itensNaResposta(body);
  if (empresas.length || marcas.length) return 'candidato';
  if (difere && linhas > 0) return 'candidato';
  if (linhas > 0) return 'exposto';
  if (item.tipo !== 'função' && item.risco === 1) return 'aberto';
  return 'fechado';
}

/** Os uuids que aparecem numa resposta (ajuda o Claude a ler; quem julga é ele). */
export function uuidsNoCorpo(body: string): string[] {
  return [...new Set([...body.matchAll(UUID_G)].map((m) => m[0].toLowerCase()))];
}
