// O que o painel tira de cada página do catálogo: o nome da classe (o título `#`), o conserto numa frase (o
// começo do parágrafo "**O conserto mínimo**" de "## Como consertar") e o arquivo, para o link. O resto da
// página fica lá: quem quer o passo a passo abre o link.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { idDaClasse, KEBAB } from '../catalogo.ts';

export interface FichaDaClasse {
  id: string;
  titulo: string;
  /** O conserto mínimo, numa frase. Vazio quando a página não traz o parágrafo. */
  conserto: string;
  /** O caminho absoluto da página .md. */
  arquivo: string;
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

function arquivosMd(dir: string): string[] {
  const out: string[] = [];
  for (const nome of readdirSync(dir)) {
    const full = join(dir, nome);
    if (statSync(full).isDirectory()) out.push(...arquivosMd(full));
    else if (nome.endsWith('.md') && !nome.startsWith('_') && nome.toLowerCase() !== 'readme.md') out.push(full);
  }
  return out;
}

/** As fichas das classes da pasta do catálogo, pelo id. Sem a pasta, vazio. */
export function fichasDoCatalogo(dir: string): Map<string, FichaDaClasse> {
  const fichas = new Map<string, FichaDaClasse>();
  if (!existsSync(dir)) return fichas;
  for (const arquivo of arquivosMd(dir)) {
    const texto = readFileSync(arquivo, 'utf8');
    const id = idDaClasse(arquivo, texto);
    if (!KEBAB.test(id) || fichas.has(id)) continue;
    const titulo = /^# (.+)$/m.exec(texto)?.[1]?.trim() ?? id;
    fichas.set(id, { id, titulo, conserto: consertoEmUmaLinha(texto), arquivo });
  }
  return fichas;
}
