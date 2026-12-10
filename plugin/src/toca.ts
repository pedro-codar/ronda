// O que, entre os arquivos que mudaram, toca uma área ou uma parte do sistema. Fica num módulo só, sem depender de
// nada do resto do Ronda: o aviso da abertura da sessão (src/aviso.ts) carrega este arquivo e mais nenhum, para não
// atrasar a sessão de ninguém. O resto do Ronda usa pelas mesmas funções (src/producao.ts as reexporta).

export interface AreaParaConferir {
  nome: string;
  /** Os arquivos ou pastas das partes da área (o "onde" de partes.json). */
  caminhos: readonly string[];
  /** Os nomes das partes como estão no código: um arquivo de esquema (SQL, Prisma, regras) que cita um deles toca a área. */
  nomes: readonly string[];
}

const escapar = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * O arquivo que não roda no ar: os testes (a pasta de testes, o `.test.`/`.spec.`, os testes SQL), os tipos gerados
 * a partir do banco (que citam todas as tabelas de uma vez) e a documentação. Ele muda o tempo todo sem mudar nada do
 * que está publicado, então não deixa uma área (nem uma parte) desatualizada.
 */
export function naoRodaNoAr(arquivo: string): boolean {
  const f = arquivo.replace(/\\/g, '/').toLowerCase();
  const nome = f.split('/').pop() ?? f;
  if (/(^|\/)(tests?|__tests__|__mocks__|specs?|e2e|cypress|playwright|fixtures?)\//.test(f)) return true;
  if (/[._-](test|spec)\.[a-z0-9]+$/.test(nome) || /^test_.*\.py$/.test(nome)) return true;
  if (/\.d\.ts$/.test(nome) || /(^|[._-])(database|supabase|db)[._-]types?\.[a-z]+$/.test(nome) || /\.(generated|gen)\.[a-z]+$/.test(nome)) return true;
  if (/(^|\/)(generated|__generated__)\//.test(f)) return true;
  if (/\.(md|mdx|markdown|txt|rst|adoc)$/.test(nome) || /(^|\/)docs?\//.test(f)) return true;
  return false;
}

/** O caminho de uma parte (o "onde"), sem o "./" do começo nem a barra do fim. */
export const caminhoLimpo = (p: string): string => p.replace(/^\.\//, '').replace(/\/+$/, '');

/** O arquivo de esquema (SQL, Prisma, regras do banco, GraphQL): o que cita uma parte pelo nome. */
export const ehEsquema = (arquivo: string): boolean => /\.(sql|prisma|rules|graphql|gql)$/i.test(arquivo);

/** O nome de uma parte como um esquema o citaria ("public.pedidos" vira "pedidos"); undefined quando não dá para procurar. */
export function nomeParaCitar(nome: string): string | undefined {
  const n = nome.replace(/^[a-z_]+\./i, '').trim();
  return n.length >= 3 && /^[\w-]+$/.test(n) ? n : undefined;
}

/**
 * O que, entre os arquivos que mudaram, toca a área: o que está nos caminhos das partes dela, e o arquivo de esquema
 * (SQL, Prisma, regras do banco) que cita o nome de uma parte dela. `lerTexto` lê o arquivo na versão nova. O que não
 * roda no ar (os testes, os tipos gerados, a documentação: `naoRodaNoAr`) nunca toca.
 */
export function tocaAArea(a: AreaParaConferir, arquivos: readonly string[], lerTexto: (arq: string) => string | undefined): string[] {
  const nomes = a.nomes.map(nomeParaCitar).filter((n): n is string => n !== undefined);
  const re = nomes.length ? new RegExp(`(^|[^A-Za-z0-9_])(${nomes.map(escapar).join('|')})(?![A-Za-z0-9_])`, 'i') : undefined;
  return arquivos.filter((f) => {
    if (naoRodaNoAr(f)) return false;
    const noCaminho = a.caminhos.some((p) => {
      const x = caminhoLimpo(p);
      return x !== '' && (f === x || f.startsWith(`${x}/`));
    });
    if (noCaminho) return true;
    if (ehEsquema(f) && re) {
      const t = lerTexto(f);
      return t !== undefined && re.test(t);
    }
    return false;
  });
}
