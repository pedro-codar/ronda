// O Ronda se automelhora em duas camadas:
//
//   1. O que ele aprende DESTE projeto (um ator novo, uma regra, um lugar onde a vulnerabilidade costuma morar,
//      um falso alarme que não deve voltar) entra em .ronda/ sem pedir aprovação: o git do projeto desfaz.
//      A linha do tempo fica em .ronda/aprendizado.json; o conhecimento em si vai para negocio.json e partes.json.
//   2. O que é GERAL passa pelo teste "faria sentido num sistema de outro negócio e de outra tecnologia?". Se sim,
//      vira uma proposta anônima em .ronda/propostas-para-o-ronda/, só com o conceito: sem código, sem nome de
//      tabela, sem URL, sem dado (src/guard.ts recusa). A proposta só sai do computador com o sim da pessoa, que
//      vê o texto antes; nunca é automático. Quem publica versão nova do Ronda é só o mantenedor.
//
// E a autorização das comprovações: um sim só, gravado com a data e quem disse.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { mascarar, problemasDeAnonimato, RefusedError } from './guard.ts';
import { writeFileAtomic } from './lock.ts';
import { hoje, lerJsonSe } from './projeto.ts';

// ---------------------------------------------------------------------------------------------------------
// 1. O aprendizado do projeto

export const TIPOS_DE_APRENDIZADO = ['negocio', 'sistema', 'inspecao', 'falso-alarme'] as const;
export type TipoDeAprendizado = (typeof TIPOS_DE_APRENDIZADO)[number];

export interface Aprendizado {
  data: string;
  tipo: TipoDeAprendizado;
  texto: string;
}

export function lerAprendizado(arquivo: string): Aprendizado[] {
  const a = lerJsonSe<{ itens?: Aprendizado[] }>(arquivo);
  return Array.isArray(a?.itens) ? a.itens.filter((x) => typeof x?.texto === 'string' && typeof x.data === 'string') : [];
}

export function aprender(arquivo: string, tipo: string, texto: string, agora = new Date()): Aprendizado {
  if (!TIPOS_DE_APRENDIZADO.includes(tipo as TipoDeAprendizado)) throw new RefusedError(`o tipo é ${TIPOS_DE_APRENDIZADO.join(', ')}.`);
  if (!texto.trim()) throw new RefusedError('o aprendizado precisa do texto.');
  const item: Aprendizado = { data: hoje(agora), tipo: tipo as TipoDeAprendizado, texto: mascarar(texto.trim()) };
  const itens = lerAprendizado(arquivo);
  itens.push(item);
  writeFileAtomic(arquivo, `${JSON.stringify({ $comentario: 'O que o Ronda aprendeu deste projeto. Pode apagar uma linha: o git guarda o resto.', itens }, null, 2)}\n`);
  return item;
}

// ---------------------------------------------------------------------------------------------------------
// 2. As propostas para o Ronda

export interface Proposta {
  arquivo: string;
  titulo: string;
  texto: string;
  criada: string;
  /** Quando saiu do computador, e quem disse sim. */
  enviada?: { data: string; por: string };
}

const slug = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'proposta';

const CABECALHO = /^# (.+)\r?\n\r?\nCriada em (\d{4}-\d{2}-\d{2})\.(?: Enviada em (\d{4}-\d{2}-\d{2}), com o sim de (.+)\.)?\r?\n\r?\n/;

function montar(p: Omit<Proposta, 'arquivo'>): string {
  const enviada = p.enviada ? ` Enviada em ${p.enviada.data}, com o sim de ${p.enviada.por}.` : '';
  return `# ${p.titulo}\n\nCriada em ${p.criada}.${enviada}\n\n${p.texto.trim()}\n`;
}

export function lerPropostas(dir: string): Proposta[] {
  if (!existsSync(dir)) return [];
  const out: Proposta[] = [];
  for (const nome of readdirSync(dir).filter((x) => x.endsWith('.md')).sort()) {
    const t = readFileSync(join(dir, nome), 'utf8');
    const m = CABECALHO.exec(t);
    if (!m) continue;
    out.push({ arquivo: nome, titulo: m[1]!.trim(), criada: m[2]!, texto: t.slice(m[0].length).trim(), ...(m[3] ? { enviada: { data: m[3], por: m[4]!.trim() } } : {}) });
  }
  return out;
}

/** Grava a proposta, se ela for anônima. `nomes` são os nomes próprios do projeto. */
export function proporAoRonda(dir: string, titulo: string, texto: string, nomes: readonly string[], agora = new Date()): Proposta {
  if (!titulo.trim() || !texto.trim()) throw new RefusedError('a proposta precisa do título e do texto.');
  const problemas = problemasDeAnonimato(`${titulo}\n${texto}`, nomes);
  if (problemas.length) throw new RefusedError(`a proposta não é anônima, e nada foi gravado:\n${problemas.map((p) => `  - ${p}`).join('\n')}\nEscreva só o conceito, de um jeito que sirva a um sistema de outro negócio e de outra tecnologia.`);
  mkdirSync(dir, { recursive: true });
  let nome = `${hoje(agora)}-${slug(titulo)}.md`;
  for (let n = 2; existsSync(join(dir, nome)); n++) nome = `${hoje(agora)}-${slug(titulo)}-${n}.md`;
  const p: Proposta = { arquivo: nome, titulo: titulo.trim(), texto: texto.trim(), criada: hoje(agora) };
  writeFileSync(join(dir, nome), montar(p), 'utf8');
  return p;
}

/** Marca a proposta como enviada (depois que a pessoa viu o texto e disse sim). Confere o anonimato de novo. */
export function marcarEnviada(dir: string, arquivo: string, por: string, nomes: readonly string[], agora = new Date()): Proposta {
  const p = lerPropostas(dir).find((x) => x.arquivo === arquivo || x.arquivo === `${arquivo}.md`);
  if (!p) throw new RefusedError(`não achei a proposta ${arquivo} em ${dir}.`);
  if (p.enviada) throw new RefusedError(`${p.arquivo} já foi enviada em ${p.enviada.data}.`);
  if (!por.trim()) throw new RefusedError('diga quem disse sim (--por).');
  const problemas = problemasDeAnonimato(`${p.titulo}\n${p.texto}`, nomes);
  if (problemas.length) throw new RefusedError(`a proposta foi mudada e não é mais anônima:\n${problemas.map((x) => `  - ${x}`).join('\n')}`);
  const nova: Proposta = { ...p, enviada: { data: hoje(agora), por: por.trim() } };
  writeFileSync(join(dir, p.arquivo), montar(nova), 'utf8');
  return nova;
}

// ---------------------------------------------------------------------------------------------------------
// 3. A autorização das comprovações: um sim só

export const PERGUNTA_DA_AUTORIZACAO = 'Posso fazer requisições no seu sistema, com contas que eu mesmo criar, para comprovar o que encontrei?';

export interface Autorizacao {
  data: string;
  por: string;
  /** A pergunta que a pessoa respondeu. */
  pergunta: string;
}

/** O sim gravado; o da 0.x (a leitura sem login do modo rápido) também vale. */
export function lerAutorizacao(dadosDir: string): Autorizacao | undefined {
  const nova = lerJsonSe<Autorizacao>(join(dadosDir, 'autorizacao.json'));
  if (nova?.data && nova.por) return nova;
  try {
    const antiga = lerJsonSe<{ data?: string; por?: string }>(join(dadosDir, 'rapido', 'aprovacao.json'));
    if (antiga?.data && antiga.por) return { data: antiga.data, por: antiga.por, pergunta: 'a leitura sem login do projeto (Ronda 0.x)' };
  } catch {
    // estragada: não vale
  }
  return undefined;
}

export function autorizar(dadosDir: string, por: string, agora = new Date()): Autorizacao {
  if (!por.trim()) throw new RefusedError('diga quem disse sim (--por), nas palavras da conversa.');
  const a: Autorizacao = { data: agora.toISOString(), por: por.trim(), pergunta: PERGUNTA_DA_AUTORIZACAO };
  writeFileAtomic(join(dadosDir, 'autorizacao.json'), `${JSON.stringify(a, null, 2)}\n`);
  return a;
}

export function retirarAutorizacao(dadosDir: string): boolean {
  let tinha = false;
  for (const f of [join(dadosDir, 'autorizacao.json'), join(dadosDir, 'rapido', 'aprovacao.json')]) {
    if (existsSync(f)) {
      rmSync(f);
      tinha = true;
    }
  }
  return tinha;
}
