// O catálogo tem duas camadas:
//
//   - o do Ronda (`catalogo/` do plugin): fixo, o mesmo para todo projeto, melhorado só pelos mantenedores;
//   - o do projeto (`<projeto>/.ronda/catalogo/`): versionado no repositório da pessoa, como o resto do perfil.
//     Tem as classes novas que a pessoa aprovou (`<id>.md`, no formato do `_MODELO.md`) e os anexos de
//     aprendizado (`<classe>.aprendizado.md`: linhas datadas sobre uma classe que já existe, do Ronda ou do
//     projeto). Nada dele sai da máquina nem volta para o plugin.
//
// O id de cada classe é o `id:` do frontmatter do arquivo .md, ou o nome do arquivo sem `.md`. README.md e
// arquivos que começam com "_" ficam de fora. Sem a pasta, a lista é vazia e o `fechar` aceita qualquer id em
// kebab-case.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';

export const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** A pasta do catálogo do projeto, dentro de `.ronda/`. */
export const PASTA_DO_CATALOGO_DO_PROJETO = 'catalogo';
/** O sufixo do anexo de aprendizado de uma classe que já existe. */
export const SUFIXO_DO_APRENDIZADO = '.aprendizado.md';

/** As seções fixas de toda página, nesta ordem (as do `_MODELO.md`). */
export const SECOES_DA_PAGINA = ['O que é', 'Onde achar', 'Como provar', 'Como consertar', 'Como provar que fechou'] as const;
export const PROVAS_DA_PAGINA = ['leitura', 'diferencial', 'enumeracao', 'limite', 'escrita'] as const;

export type Camada = 'ronda' | 'projeto';
export const ROTULO_DA_CAMADA: Record<Camada, string> = { ronda: 'catálogo do Ronda', projeto: 'catálogo do projeto' };

/**
 * A pasta da camada de plataforma (`catalogo/plataformas/<plataforma>.md`): o saber de uma plataforma (o
 * Supabase, o Firebase) que aponta para as classes. Não são classes, e ficam fora da lista.
 */
export const PASTA_DAS_PLATAFORMAS = 'plataformas';

function arquivosMd(dir: string): string[] {
  const out: string[] = [];
  for (const nome of readdirSync(dir)) {
    const full = join(dir, nome);
    if (statSync(full).isDirectory()) {
      if (nome !== PASTA_DAS_PLATAFORMAS) out.push(...arquivosMd(full));
    } else if (nome.endsWith('.md') && !nome.startsWith('_') && nome.toLowerCase() !== 'readme.md') out.push(full);
  }
  return out;
}

/** O frontmatter (`---` ... `---`) em pares chave: valor. Sem frontmatter, vazio. */
export function frontmatter(texto: string): Record<string, string> {
  const bloco = /^---\r?\n([\s\S]*?)\r?\n---/.exec(texto)?.[1];
  const out: Record<string, string> = {};
  for (const linha of bloco?.split(/\r?\n/) ?? []) {
    const m = /^([a-z_]+):\s*(.*)$/.exec(linha.trim());
    if (m) out[m[1]!] = m[2]!.trim().replace(/^["'](.*)["']$/, '$1');
  }
  return out;
}

/** O texto sem o frontmatter. */
export const semFrontmatter = (texto: string): string => texto.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');

/** O id de uma classe a partir do texto do arquivo (frontmatter `id:`) ou do nome. */
export function idDaClasse(arquivo: string, texto: string): string {
  const id = frontmatter(texto).id;
  return id && KEBAB.test(id) ? id : basename(arquivo, '.md');
}

/** As classes do catálogo da pasta `dir` (por padrão, `catalogo/` do Ronda). Os anexos de aprendizado ficam de fora. */
export function classesDoCatalogo(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const ids = arquivosMd(dir)
    .filter((f) => !f.endsWith(SUFIXO_DO_APRENDIZADO))
    .map((f) => idDaClasse(f, readFileSync(f, 'utf8')));
  return [...new Set(ids.filter((id) => KEBAB.test(id)))].sort();
}

export interface PaginaLida {
  titulo: string;
  /** O parágrafo antes da primeira seção: o que é e quando vale testar. */
  abertura: string;
  ordem: string[];
  secoes: Map<string, string>;
}

/** Lê uma página: o título, a abertura e as seções `##` (fora dos blocos de código). */
export function lerPagina(texto: string): PaginaLida {
  const linhas = semFrontmatter(texto).replaceAll('\r\n', '\n').split('\n');
  let titulo = '';
  const abertura: string[] = [];
  const secoes = new Map<string, string>();
  const ordem: string[] = [];
  let atual: string | undefined;
  let corpo: string[] = [];
  let emCodigo = false;
  const fechar = () => {
    if (atual !== undefined) secoes.set(atual, corpo.join('\n'));
  };
  for (const linha of linhas) {
    if (linha.startsWith('```')) emCodigo = !emCodigo;
    if (!emCodigo && !titulo && linha.startsWith('# ')) {
      titulo = linha.slice(2).trim();
      continue;
    }
    if (!emCodigo && linha.startsWith('## ')) {
      fechar();
      atual = linha.slice(3).trim();
      ordem.push(atual);
      corpo = [];
      continue;
    }
    if (atual === undefined) abertura.push(linha);
    else corpo.push(linha);
  }
  fechar();
  return { titulo, abertura: abertura.join('\n').trim(), ordem, secoes };
}

/**
 * O que falta para uma página ter a forma do `_MODELO.md`: o título, a abertura, as cinco seções na ordem (e só
 * elas), nenhuma vazia, a prova e o "vazou quando" com a sequência de `req`, e o ataque e o controle do reteste.
 * Vale para a classe nova do projeto; as do Ronda têm ainda o teste `test/catalogo.test.ts`.
 */
export function problemasDaPagina(texto: string): string[] {
  const p = lerPagina(texto);
  const out: string[] = [];
  if (!p.titulo) out.push('falta o título (# ...) na primeira linha.');
  if (!p.abertura) out.push('falta a linha de abertura (o que é e quando vale testar) antes das seções.');
  if (JSON.stringify(p.ordem) !== JSON.stringify(SECOES_DA_PAGINA)) {
    out.push(`as seções ## precisam ser ${SECOES_DA_PAGINA.map((s) => `"${s}"`).join(', ')}, nesta ordem, e só elas (tem: ${p.ordem.map((s) => `"${s}"`).join(', ') || 'nenhuma'}).`);
  }
  for (const [secao, corpo] of p.secoes) if (!corpo.trim()) out.push(`a seção "${secao}" está vazia.`);
  if (/<!--/.test(texto)) out.push('sobrou comentário do modelo (<!-- -->).');
  const provar = p.secoes.get('Como provar') ?? '';
  const prova = /^- \*\*Prova:\*\*(.*)$/m.exec(provar);
  const citadas = [...(prova?.[1] ?? '').matchAll(/`([a-z]+)`/g)].map((m) => m[1]);
  if (!citadas.some((c) => (PROVAS_DA_PAGINA as readonly string[]).includes(c ?? ''))) {
    out.push(`"Como provar" precisa da linha "- **Prova:**" com uma de: ${PROVAS_DA_PAGINA.map((x) => `\`${x}\``).join(', ')}.`);
  }
  if (!/^- \*\*Vazou quando:\*\*/m.test(provar)) out.push('"Como provar" precisa da linha "- **Vazou quando:**".');
  if (!/\breq --area /.test(provar)) out.push('"Como provar" precisa da sequência de `req --area ...` (o controle e a tentativa, na notação dos exemplos).');
  const fechou = p.secoes.get('Como provar que fechou') ?? '';
  if (!/^- \*\*A tentativa recusada:\*\*/m.test(fechou)) out.push('"Como provar que fechou" precisa da linha "- **A tentativa recusada:**".');
  if (!/^- \*\*O controle ainda passa:\*\*/m.test(fechou)) out.push('"Como provar que fechou" precisa da linha "- **O controle ainda passa:**".');
  return out;
}

/** Uma linha de aprendizado: `- (AAAA-MM-DD, <área>) <o que se aprendeu>`. */
export const LINHA_DE_APRENDIZADO = /^- \((\d{4}-\d{2}-\d{2}), ([a-z0-9][a-z0-9-]*)\) (\S.*)$/;

export interface Aprendizado {
  dia: string;
  area: string;
  texto: string;
}

export interface ClasseDoCatalogo {
  id: string;
  camada: Camada;
  /** O caminho absoluto da página .md. */
  arquivo: string;
  titulo: string;
  abertura: string;
  /** O frontmatter (só nas classes do projeto: kind, aprovada, pendencia, achados, tipos, sinal). */
  frente: Record<string, string>;
  /** O anexo de aprendizado do projeto sobre esta classe, se existe. */
  aprendizado?: { arquivo: string; linhas: Aprendizado[] };
}

export interface Catalogo {
  classes: ClasseDoCatalogo[];
  /** O que está errado no catálogo do projeto (a classe fora da forma fica de fora da lista). */
  problemas: string[];
}

/** Os ids, na ordem do catálogo. */
export const idsDoCatalogo = (c: Catalogo): string[] => c.classes.map((x) => x.id);
export const classeDoCatalogo = (c: Catalogo, id: string): ClasseDoCatalogo | undefined => c.classes.find((x) => x.id === id);

/** As linhas de um anexo de aprendizado, e o que está fora do formato. */
export function lerAprendizado(texto: string): { linhas: Aprendizado[]; problemas: string[] } {
  const linhas: Aprendizado[] = [];
  const problemas: string[] = [];
  let emCodigo = false;
  for (const linha of semFrontmatter(texto).split(/\r?\n/)) {
    if (linha.startsWith('```')) emCodigo = !emCodigo;
    if (emCodigo || !linha.startsWith('- ')) continue;
    const m = LINHA_DE_APRENDIZADO.exec(linha.trim());
    if (m) linhas.push({ dia: m[1]!, area: m[2]!, texto: m[3]! });
    else problemas.push(`linha fora do formato "- (AAAA-MM-DD, <área>) <o que se aprendeu>": ${linha.slice(0, 80)}`);
  }
  return { linhas, problemas };
}

function classesDaPasta(dir: string, camada: Camada): { classes: ClasseDoCatalogo[]; anexos: string[]; problemas: string[] } {
  const classes: ClasseDoCatalogo[] = [];
  const anexos: string[] = [];
  const problemas: string[] = [];
  if (!existsSync(dir)) return { classes, anexos, problemas };
  for (const arquivo of arquivosMd(dir).sort()) {
    if (arquivo.endsWith(SUFIXO_DO_APRENDIZADO)) {
      anexos.push(arquivo);
      continue;
    }
    const texto = readFileSync(arquivo, 'utf8');
    const id = idDaClasse(arquivo, texto);
    if (!KEBAB.test(id)) {
      problemas.push(`${basename(arquivo)}: o id "${id}" não é kebab-case.`);
      continue;
    }
    if (camada === 'projeto') {
      const forma = problemasDaPagina(texto);
      if (forma.length) {
        problemas.push(`${basename(arquivo)} fora da forma do _MODELO.md, ficou de fora: ${forma.join(' ')}`);
        continue;
      }
    }
    const p = lerPagina(texto);
    classes.push({ id, camada, arquivo, titulo: p.titulo || id, abertura: p.abertura, frente: camada === 'projeto' ? frontmatter(texto) : {} });
  }
  return { classes, anexos, problemas };
}

/**
 * As duas camadas juntas: as classes do Ronda (`pluginDir`) e as do projeto (`<rondaDir>/catalogo/`), cada uma
 * com o seu anexo de aprendizado. A classe do projeto com o id de uma do Ronda fica de fora (o que o projeto
 * aprende de uma classe do Ronda vai no anexo dela).
 */
export function lerCatalogo(pluginDir: string, rondaDir?: string): Catalogo {
  const ronda = classesDaPasta(pluginDir, 'ronda');
  const classes = [...ronda.classes];
  const problemas: string[] = [];
  if (!rondaDir) return { classes, problemas };
  const dir = join(rondaDir, PASTA_DO_CATALOGO_DO_PROJETO);
  const projeto = classesDaPasta(dir, 'projeto');
  problemas.push(...projeto.problemas);
  for (const c of projeto.classes) {
    if (classes.some((x) => x.id === c.id)) {
      problemas.push(`${basename(c.arquivo)}: "${c.id}" já é uma classe do catálogo do Ronda; o que o projeto aprendeu dela vai em ${c.id}${SUFIXO_DO_APRENDIZADO}. Ficou de fora.`);
      continue;
    }
    classes.push(c);
  }
  for (const anexo of projeto.anexos) {
    const id = basename(anexo).slice(0, -SUFIXO_DO_APRENDIZADO.length);
    const classe = classes.find((x) => x.id === id);
    const { linhas, problemas: ruins } = lerAprendizado(readFileSync(anexo, 'utf8'));
    problemas.push(...ruins.map((r) => `${basename(anexo)}: ${r}`));
    if (!classe) {
      problemas.push(`${basename(anexo)}: não há a classe "${id}" em nenhum dos dois catálogos.`);
      continue;
    }
    classe.aprendizado = { arquivo: anexo, linhas };
  }
  return { classes, problemas };
}
