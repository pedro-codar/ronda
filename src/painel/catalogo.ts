// O que o painel tira de cada página do catálogo: o nome da classe (o título `#`), o conserto numa frase (o
// começo do parágrafo "**O conserto mínimo**" de "## Como consertar") e o arquivo, para o link. O resto da
// página fica lá: quem quer o passo a passo abre o link.
import { readFileSync } from 'node:fs';
import { lerCatalogo, type Camada } from '../catalogo.ts';

export interface FichaDaClasse {
  id: string;
  titulo: string;
  /** O conserto mínimo, numa frase. Vazio quando a página não traz o parágrafo. */
  conserto: string;
  /** O caminho absoluto da página .md. */
  arquivo: string;
  /** De qual catálogo: o do Ronda ou o do projeto. */
  camada: Camada;
}

/** O começo do parágrafo do conserto mínimo, até o fim da primeira frase (ou os dois-pontos que abrem o código). */
export function consertoEmUmaLinha(pagina: string): string {
  const secao = pagina.split(/^## Como consertar\s*$/m)[1]?.split(/^## /m)[0] ?? '';
  const linhas = secao.split(/\r?\n/);
  const inicio = linhas.findIndex((l) => /^\*\*O conserto m[ií]nimo/i.test(l.trim()));
  if (inicio < 0) return '';
  const paragrafo: string[] = [];
  for (const l of linhas.slice(inicio)) {
    if (!l.trim() || l.startsWith('```')) break;
    paragrafo.push(l.trim());
  }
  let texto = paragrafo
    .join(' ')
    .replace(/^\*\*O conserto m[ií]nimo\.?\*\*[.,:]?\s*/i, '')
    .trim();
  // A primeira frase: termina no ponto seguido de espaço (fora de `código`), ou nos dois-pontos que abrem o código.
  const fim = /\.(\s|$)/.exec(texto.replace(/`[^`]*`/g, (c) => 'x'.repeat(c.length)));
  if (fim) texto = texto.slice(0, fim.index);
  texto = texto.replace(/[,;:]\s*$/, '').trim();
  if (!texto) return '';
  return `${texto[0]!.toUpperCase()}${texto.slice(1)}.`;
}

/**
 * As fichas das classes, pelo id: as do catálogo do Ronda (`dir`) e, com `rondaDir`, as do catálogo do projeto
 * (`<rondaDir>/catalogo/`). Sem a pasta, vazio.
 */
export function fichasDoCatalogo(dir: string, rondaDir?: string): Map<string, FichaDaClasse> {
  const fichas = new Map<string, FichaDaClasse>();
  for (const c of lerCatalogo(dir, rondaDir).classes) {
    fichas.set(c.id, { id: c.id, titulo: c.titulo, conserto: consertoEmUmaLinha(readFileSync(c.arquivo, 'utf8')), arquivo: c.arquivo, camada: c.camada });
  }
  return fichas;
}
