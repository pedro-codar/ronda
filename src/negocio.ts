// O mapa do negócio: o centro do Ronda. Cada sistema tem gente que usa (os atores), o que cada um pode e não
// pode fazer, o que vale dinheiro, e regras que nunca podem quebrar ("um cliente nunca vê o pedido de outro
// cliente", "o preço nunca vem de quem compra"). Cada rodada testa essas regras.
//
// O Claude monta o mapa lendo o código, sem perguntar nada, e o deixa mais fino a cada rodada. Fica em
// .ronda/negocio.json, no git do projeto: a pessoa pode corrigir em linguagem de negócio (pedindo ao Claude), e
// nada depende dessa correção. O código aqui só confere a forma e liga regra a achado; o conteúdo é do projeto.
import { lerJsonSe } from './projeto.ts';

export const ESTADOS_DA_REGRA = ['de-pe', 'quebrada', 'nao-testada'] as const;
export type EstadoDaRegra = (typeof ESTADOS_DA_REGRA)[number];
export const ROTULO_DA_REGRA: Record<EstadoDaRegra, string> = { 'de-pe': 'testada e de pé', quebrada: 'quebrada', 'nao-testada': 'ainda não testada' };

/** Quem não fez login: vale em todo sistema que tem alguma coisa na internet. */
export const SEM_LOGIN = 'sem-login';

export interface Ator {
  /** Curto, minúsculo com hífen: é o "quem" dos achados (--ator). */
  id: string;
  /** Como o negócio chama: "Cliente", "Atendente", "Visitante sem login". */
  nome: string;
  descricao?: string;
  pode: string[];
  nao_pode: string[];
}

export interface Valor {
  /** O que vale dinheiro, em palavras do negócio: "o saldo de créditos", "o preço do pedido". */
  nome: string;
  porque?: string;
}

export interface Regra {
  /** R-1, R-2... */
  id: string;
  /** A regra em linguagem de negócio: "Um cliente nunca vê o pedido de outro cliente." */
  texto: string;
  /** Os atores que a regra protege ou limita. */
  atores?: string[];
  /** As áreas do sistema (partes.json) onde ela vale. */
  areas?: string[];
  estado: EstadoDaRegra;
  /** Quando foi testada pela última vez (AAAA-MM-DD). */
  testada_em?: string;
  /** Os achados que a quebram (ou que a quebraram e foram fechados). */
  achados?: string[];
  /** Como foi testada, ou por que ainda não foi (texto curto). */
  nota?: string;
}

export interface CorrecaoDaPessoa {
  data: string;
  /** O que a pessoa disse, nas palavras dela. */
  texto: string;
}

export interface Negocio {
  versao: 1;
  /** O nome do sistema, como a pessoa chama. */
  sistema?: string;
  /** O que o sistema faz, numa frase. */
  resumo?: string;
  atualizado_em?: string;
  atores: Ator[];
  valores: Valor[];
  regras: Regra[];
  /** O que a pessoa corrigiu (o Claude ajusta o mapa e guarda aqui o que ela disse). */
  correcoes?: CorrecaoDaPessoa[];
}

const SLUG = /^[a-z0-9][a-z0-9-]*$/;
const DATA = /^\d{4}-\d{2}-\d{2}$/;
const ACHADO = /^F-\d{3,}$/;

const lista = (x: unknown): x is string[] => Array.isArray(x) && x.every((s) => typeof s === 'string');
const texto = (x: unknown): x is string => typeof x === 'string' && x.trim().length > 0;

/** Confere a forma do mapa. `achados` (id → nível e estado) liga as regras quebradas a uma prova. */
export function conferirNegocio(raw: unknown, achados?: ReadonlyMap<string, { comprovada: boolean }>): { negocio?: Negocio; problemas: string[] } {
  const p: string[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { problemas: ['o mapa do negócio precisa ser um objeto JSON.'] };
  const r = raw as Record<string, unknown>;
  if (r.versao !== 1) p.push('"versao" precisa ser 1.');
  for (const c of ['sistema', 'resumo', 'atualizado_em'] as const) if (r[c] !== undefined && typeof r[c] !== 'string') p.push(`"${c}" precisa ser texto.`);
  if (!Array.isArray(r.atores)) p.push('falta a lista "atores".');
  if (!Array.isArray(r.valores)) p.push('falta a lista "valores" (o que vale dinheiro; pode ser vazia).');
  if (!Array.isArray(r.regras)) p.push('falta a lista "regras".');
  if (p.length) return { problemas: p };

  const atores = r.atores as Array<Record<string, unknown>>;
  const ids = new Set<string>();
  atores.forEach((a, i) => {
    const onde = `atores[${i}]`;
    if (!texto(a.id) || !SLUG.test(a.id)) p.push(`${onde}: "id" curto, minúsculo com hífen (ex.: "cliente", "${SEM_LOGIN}").`);
    else if (ids.has(a.id)) p.push(`${onde}: id "${a.id}" repetido.`);
    else ids.add(a.id);
    if (!texto(a.nome)) p.push(`${onde}: falta "nome" (como o negócio chama esse ator).`);
    if (!lista(a.pode)) p.push(`${onde}: "pode" é uma lista de frases.`);
    if (!lista(a.nao_pode)) p.push(`${onde}: "nao_pode" é uma lista de frases.`);
  });
  (r.valores as Array<Record<string, unknown>>).forEach((v, i) => {
    if (!texto(v.nome)) p.push(`valores[${i}]: falta "nome".`);
  });
  const regras = r.regras as Array<Record<string, unknown>>;
  const rids = new Set<string>();
  regras.forEach((g, i) => {
    const onde = `regras[${i}]${texto(g.id) ? ` (${g.id})` : ''}`;
    if (!texto(g.id) || !/^R-\d+$/.test(g.id)) p.push(`${onde}: "id" é R-1, R-2...`);
    else if (rids.has(g.id)) p.push(`${onde}: id repetido.`);
    else rids.add(g.id);
    if (!texto(g.texto)) p.push(`${onde}: falta "texto", a regra em linguagem de negócio.`);
    if (!ESTADOS_DA_REGRA.includes(g.estado as EstadoDaRegra)) p.push(`${onde}: "estado" é ${ESTADOS_DA_REGRA.join(', ')}.`);
    if (g.atores !== undefined && (!lista(g.atores) || g.atores.some((x) => !ids.has(x)))) p.push(`${onde}: "atores" cita um ator que não está em "atores".`);
    if (g.areas !== undefined && !lista(g.areas)) p.push(`${onde}: "areas" é uma lista de nomes de área.`);
    if (g.testada_em !== undefined && (typeof g.testada_em !== 'string' || !DATA.test(g.testada_em))) p.push(`${onde}: "testada_em" é AAAA-MM-DD.`);
    if (g.achados !== undefined && (!lista(g.achados) || g.achados.some((x) => !ACHADO.test(x)))) p.push(`${onde}: "achados" é uma lista de F-NNN.`);
    if (g.estado === 'de-pe' && !g.testada_em) p.push(`${onde}: "de pé" só depois de testada: falta "testada_em".`);
    if (g.estado === 'quebrada') {
      const fs = lista(g.achados) ? g.achados : [];
      if (!fs.length) p.push(`${onde}: regra quebrada precisa do achado que prova (achados: ["F-NNN"]).`);
      else if (achados) {
        const faltam = fs.filter((x) => !achados.has(x));
        if (faltam.length) p.push(`${onde}: ${faltam.join(', ')} não está no registro de achados.`);
        else if (!fs.some((x) => achados.get(x)?.comprovada)) p.push(`${onde}: "quebrada" só com prova; os achados dela são suspeita forte. Deixe "nao-testada" e cite a suspeita na nota.`);
      }
    }
  });
  if (r.correcoes !== undefined && (!Array.isArray(r.correcoes) || (r.correcoes as Array<Record<string, unknown>>).some((c) => !texto(c.texto) || typeof c.data !== 'string'))) {
    p.push('"correcoes" é uma lista de { data, texto }.');
  }
  if (!atores.length) p.push('nenhum ator: todo sistema tem pelo menos quem usa e quem não fez login.');
  if (!regras.length) p.push('nenhuma regra: escreva as que nunca podem quebrar (quem não vê o quê, quem não muda o quê, o que vale dinheiro).');
  return p.length ? { problemas: p } : { negocio: raw as Negocio, problemas: [] };
}

export function lerNegocio(arquivo: string): Negocio | undefined {
  const raw = lerJsonSe<unknown>(arquivo);
  if (raw === undefined) return undefined;
  const { negocio, problemas } = conferirNegocio(raw);
  if (!negocio) throw new NegocioInvalido(arquivo, problemas);
  return negocio;
}

export class NegocioInvalido extends Error {
  override name = 'NegocioInvalido';
  readonly problemas: string[];
  constructor(arquivo: string, problemas: string[]) {
    super(`${arquivo} tem problemas:\n${problemas.map((x) => `  - ${x}`).join('\n')}`);
    this.problemas = problemas;
  }
}

/**
 * O estado que vale para a regra, com os achados: um achado comprovado e ainda aberto que a cita a deixa quebrada,
 * mesmo que o mapa diga outra coisa (o mapa pode estar atrasado).
 */
export function estadoDaRegra(r: Regra, achado: (id: string) => { aberto: boolean; comprovada: boolean } | undefined): EstadoDaRegra {
  const meus = (r.achados ?? []).map(achado).filter((x) => x !== undefined);
  if (meus.some((a) => a.aberto && a.comprovada)) return 'quebrada';
  // Estava quebrada e todo achado dela foi fechado (o reteste provou): de pé.
  if (r.estado === 'quebrada' && meus.length && meus.every((a) => !a.aberto)) return 'de-pe';
  return r.estado;
}

/** Os nomes próprios do negócio (para a proposta anônima não os carregar). */
export function nomesDoNegocio(n: Negocio | undefined): string[] {
  if (!n) return [];
  return [n.sistema ?? '', ...n.atores.map((a) => a.nome), ...n.atores.map((a) => a.id)].filter(Boolean);
}
