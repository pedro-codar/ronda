// As classes do catálogo (a pasta `catalogo/` do Ronda, escrita à parte): o id de cada classe é o `id:` do
// frontmatter do arquivo .md, ou o nome do arquivo sem `.md`. README.md e arquivos que começam com "_" ficam
// de fora. Sem a pasta, a lista é vazia e o `fechar` aceita qualquer id em kebab-case.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';

export const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function arquivosMd(dir: string): string[] {
  const out: string[] = [];
  for (const nome of readdirSync(dir)) {
    const full = join(dir, nome);
    if (statSync(full).isDirectory()) out.push(...arquivosMd(full));
    else if (nome.endsWith('.md') && !nome.startsWith('_') && nome.toLowerCase() !== 'readme.md') out.push(full);
  }
  return out;
}

/** O id de uma classe a partir do texto do arquivo (frontmatter `id:`) ou do nome. */
export function idDaClasse(arquivo: string, texto: string): string {
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(texto)?.[1];
  const id = front && /^id:\s*["']?([a-z0-9-]+)["']?\s*$/m.exec(front)?.[1];
  return id || basename(arquivo, '.md');
}

/** As classes do catálogo da pasta `dir` (por padrão, `catalogo/` do Ronda). */
export function classesDoCatalogo(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const ids = arquivosMd(dir).map((f) => idDaClasse(f, readFileSync(f, 'utf8')));
  return [...new Set(ids.filter((id) => KEBAB.test(id)))].sort();
}
