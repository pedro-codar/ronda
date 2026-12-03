// O catálogo do projeto que aprende (`<projeto>/.ronda/catalogo/`, src/catalogo.ts lê as duas camadas).
//
// O Ronda não aprende: o plugin só muda pelos mantenedores. Quem aprende é o projeto, e o que ele aprende fica
// nele, versionado com o resto do perfil. Nada daqui é enviado a lugar nenhum nem volta para o plugin.
//
// Dois caminhos:
//   - APRENDIZADO de uma classe que já existe (do Ronda ou do projeto): uma linha datada no anexo
//     `<classe>.aprendizado.md` (o caso, onde apareceu, o que mudou no jeito de achar ou de provar). Entra
//     direto, sem aprovação, mas o `fechar` cobra que o relatório da rodada o cite.
//   - CLASSE NOVA, só com prova: um furo que VAZOU numa rodada fechada (controle e ataque gravados pelo `req`)
//     e que nenhuma classe cobre bem (veio da busca além do catálogo, com um `kind`). O Claude escreve a página
//     no formato do `_MODELO.md` e o `catalogo propor` a confere e a deixa na caixa de pendências, com as opções
//     aprovar, ajustar e recusar. Nada é gravado em `.ronda/catalogo/` sem a resposta "aprovar" da pessoa; a
//     classe aprovada vale a partir da próxima rodada. O mesmo `kind` provado em duas áreas sem proposta é a
//     proposta automática: o `fechar` e o `catalogo lista` avisam até ela existir.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { baseName, loadFindingStates, loadInspections, today, type Inspection } from './achados.ts';
import {
  classeDoCatalogo,
  frontmatter,
  KEBAB,
  lerCatalogo,
  lerPagina,
  LINHA_DE_APRENDIZADO,
  PASTA_DO_CATALOGO_DO_PROJETO,
  problemasDaPagina,
  ROTULO_DA_CAMADA,
  semFrontmatter,
  SUFIXO_DO_APRENDIZADO,
  type Catalogo,
} from './catalogo.ts';
import { withLock, writeFileAtomic } from './lock.ts';
import { lerPendencias, novaPendencia, resolverPendencia, type Pendencia } from './pendencias.ts';
import { OUTSIDE_CATALOG } from './rodada.ts';

/** As propostas esperando a pessoa, relativas à pasta dos dados (fora do git: só a aprovada vai para o projeto). */
export const PASTA_DAS_PROPOSTAS = 'catalogo/propostas';
const KIND = /^[a-z0-9]+(?:-[a-z0-9]+)+$/;
const ACHADO = /^F-\d{3,}$/;
const AREA = /^[a-z0-9][a-z0-9-]*$/;

export const OPCOES_DA_PROPOSTA = [
  'aprovar: grava a classe em .ronda/catalogo/ (versionada com o projeto) e ela vale a partir da próxima rodada',
  'ajustar: diga o que mudar; a próxima rodada reescreve a proposta e a deixa aqui de novo',
  'recusar: a classe não entra, e o mesmo tipo de furo não volta a ser proposto',
] as const;

export class CatalogoError extends Error {
  override name = 'CatalogoError';
}

export interface DirsDoCatalogo {
  /** A pasta catalogo/ do Ronda. */
  pluginDir: string;
  /** <projeto>/.ronda */
  rondaDir: string;
  /** <projeto>/.ronda/dados */
  dadosDir: string;
  locksDir: string;
  /** <dados>/achados.json */
  findings: string;
  /** <dados>/inspecoes */
  inspections: string;
}

export const pastaDoCatalogoDoProjeto = (rondaDir: string): string => join(rondaDir, PASTA_DO_CATALOGO_DO_PROJETO);

const texto = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const semPonto = (s: string) => s.trim().replace(/\s+/g, ' ').replace(/[.;]+$/, '');

// ---------------------------------------------------------------------------------------------------------
// Os tipos de furo fora do catálogo

export interface TipoDeFuro {
  kind: string;
  areas: string[];
  /** Os casos provados (vazou), com a área, o alvo e o atacante. */
  vazou: Array<{ area: string; target: string; attacker: string }>;
  /** A classe do projeto que já cobre este tipo (frontmatter `kind:`), se há. */
  classe?: string;
}

/** Os `kind` que as rodadas fechadas registraram (no desenvolvimento, não no ar), com os vazou de cada um. */
export function tiposDeFuro(inspecoes: readonly Inspection[], catalogo?: Catalogo): TipoDeFuro[] {
  const porKind = new Map<string, TipoDeFuro>();
  for (const i of inspecoes) {
    if (i.live) continue;
    for (const r of i.results ?? []) {
      if (!r.kind) continue;
      const t = porKind.get(r.kind) ?? { kind: r.kind, areas: [], vazou: [] };
      if (!t.areas.includes(i.area)) t.areas.push(i.area);
      if (r.verdict === 'vazou' && !t.vazou.some((v) => v.area === i.area && v.target === r.target && v.attacker === r.attacker)) {
        t.vazou.push({ area: i.area, target: r.target, attacker: r.attacker });
      }
      porKind.set(r.kind, t);
    }
  }
  const classes = catalogo?.classes.filter((c) => c.camada === 'projeto' && c.frente.kind) ?? [];
  return [...porKind.values()]
    .map((t) => {
      const classe = classes.find((c) => c.frente.kind === t.kind)?.id;
      return { ...t, areas: t.areas.sort(), ...(classe ? { classe } : {}) };
    })
    .sort((a, b) => a.kind.localeCompare(b.kind));
}

/** A proposta (em qualquer estado) que já trata deste tipo de furo. */
export const propostaDoTipo = (pendencias: readonly Pendencia[], kind: string): Pendencia | undefined =>
  [...pendencias].reverse().find((p) => p.proposta?.kind === kind);

/**
 * A proposta automática: o mesmo tipo de furo PROVADO (vazou) em duas áreas ou mais, sem classe do projeto que
 * o cubra e sem proposta na caixa (aberta, respondida ou já resolvida: a recusa também conta).
 */
export function tiposParaPropor(inspecoes: readonly Inspection[], catalogo: Catalogo, pendencias: readonly Pendencia[]): TipoDeFuro[] {
  return tiposDeFuro(inspecoes, catalogo).filter((t) => !t.classe && new Set(t.vazou.map((v) => v.area)).size >= 2 && !propostaDoTipo(pendencias, t.kind));
}

/** As linhas do aviso da proposta automática (o `fechar` e o `catalogo lista` imprimem). */
export function avisoDePropor(tipos: readonly TipoDeFuro[]): string[] {
  return tipos.map((t) => {
    const casos = t.vazou.map((v) => `${v.target} em ${v.area} (${v.attacker})`).join('; ');
    return (
      `PROPOSTA DE CLASSE: o tipo de furo "${t.kind}" vazou em ${new Set(t.vazou.map((v) => v.area)).size} áreas (${casos}) e nenhuma classe o cobre. ` +
      `Escreva a página no formato do catalogo/_MODELO.md e rode: catalogo propor --id <id> --arquivo <página.md> --kind ${t.kind} --achado F-NNN... --por-que "<por que nenhuma classe cobre>". ` +
      'Ela vai para a caixa de pendências; nada é gravado sem a aprovação da pessoa.'
    );
  });
}

// ---------------------------------------------------------------------------------------------------------
// Propor uma classe

export interface PedidoDeProposta {
  id: string;
  /** O texto da página, no formato do _MODELO.md (o frontmatter `tipos:` e `sinal:` é opcional). */
  pagina: string;
  achados: string[];
  porQue: string;
  kind?: string;
  area?: string;
  origem?: string;
  /** A proposta anterior (P-NNN) que esta substitui: a pessoa pediu ajuste. */
  substitui?: string;
}

export interface PropostaFeita {
  pendencia: Pendencia;
  repetida: boolean;
  /** O rascunho, relativo à pasta dos dados. */
  arquivo: string;
  kind: string;
  /** A anterior que esta substituiu. */
  substituida?: string;
}

/** O que a prova de um achado diz: o vazou numa rodada fechada e o kind dele. */
function provaDoAchado(id: string, dirs: DirsDoCatalogo, inspecoes: readonly Inspection[]): { area: string; target: string; kinds: string[]; classes: string[] } {
  const f = loadFindingStates(dirs.findings).find((x) => x.id === id);
  if (!f) throw new CatalogoError(`não há o achado ${id} (achado ver lista os achados).`);
  const casos = inspecoes
    .filter((i) => !i.live)
    .flatMap((i) => (i.results ?? []).map((r) => ({ i, r })))
    .filter(({ r }) => r.verdict === 'vazou' && baseName(r.target) === f.target && r.attacker === f.attacker && texto(r.attack));
  if (!casos.length) {
    throw new CatalogoError(
      `${id} (${f.target}, ${f.attacker}) não tem vazou numa rodada fechada: classe nova só com prova (controle e ataque gravados pelo req e a rodada fechada pelo "fechar").`,
    );
  }
  return {
    area: f.area,
    target: f.target,
    kinds: [...new Set(casos.map(({ r }) => r.kind).filter((k): k is string => texto(k)))],
    classes: [...new Set(casos.map(({ r }) => r.class))],
  };
}

/** Monta o frontmatter de uma página do catálogo do projeto. */
function comFrontmatter(pagina: string, campos: Record<string, string | undefined>): string {
  const antes = frontmatter(pagina);
  const todos = { ...antes, ...Object.fromEntries(Object.entries(campos).filter(([, v]) => v !== undefined)) } as Record<string, string>;
  const ordem = ['id', 'kind', 'aprovada', 'pendencia', 'achados', 'tipos', 'sinal'];
  const chaves = [...ordem.filter((k) => k in todos), ...Object.keys(todos).filter((k) => !ordem.includes(k))];
  return `---\n${chaves.map((k) => `${k}: ${todos[k]}`).join('\n')}\n---\n\n${semFrontmatter(pagina).replace(/^\s+/, '')}`;
}

/**
 * Confere a proposta e a deixa na caixa de pendências, com o rascunho em <dados>/catalogo/propostas/. Recusa
 * (CatalogoError) o que não é classe nova com prova: id que já existe, página fora da forma, achado sem vazou
 * numa rodada fechada, furo que não veio da busca além do catálogo (sem `kind`: é aprendizado de uma classe).
 */
export function proporClasse(dirs: DirsDoCatalogo, pedido: PedidoDeProposta, agora = new Date()): PropostaFeita {
  const problemas: string[] = [];
  if (!KEBAB.test(pedido.id)) problemas.push(`--id "${pedido.id}" não é kebab-case (minúsculas e hífen).`);
  if (pedido.id === OUTSIDE_CATALOG) problemas.push(`"${OUTSIDE_CATALOG}" não é nome de classe.`);
  if (pedido.kind !== undefined && !KIND.test(pedido.kind)) problemas.push(`--kind "${pedido.kind}" não é um tipo (palavras com hífen).`);
  if (pedido.area !== undefined && !AREA.test(pedido.area)) problemas.push(`--area "${pedido.area}" não é nome de área.`);
  if (!pedido.achados.length) problemas.push('falta --achado F-NNN: classe nova só com um furo provado.');
  for (const a of pedido.achados) if (!ACHADO.test(a)) problemas.push(`--achado "${a}" não é F-NNN.`);
  if (!texto(pedido.porQue) || pedido.porQue.trim().length < 20) problemas.push('falta --por-que: por que nenhuma classe do Ronda nem do projeto cobre bem este furo (uma ou duas frases).');
  problemas.push(...problemasDaPagina(pedido.pagina).map((p) => `a página: ${p}`));
  const catalogo = lerCatalogo(dirs.pluginDir, dirs.rondaDir);
  const existe = classeDoCatalogo(catalogo, pedido.id);
  if (existe) problemas.push(`"${pedido.id}" já é uma classe do ${ROTULO_DA_CAMADA[existe.camada]}: o que mudou nela é aprendizado (catalogo aprender --classe ${pedido.id}).`);
  if (problemas.length) throw new CatalogoError(`proposta recusada:\n  - ${problemas.join('\n  - ')}`);

  const inspecoes = loadInspections(dirs.inspections);
  const provas = pedido.achados.map((a) => ({ id: a, ...provaDoAchado(a, dirs, inspecoes) }));
  const kinds = [...new Set(provas.flatMap((p) => p.kinds))];
  const kind = pedido.kind ?? (kinds.length === 1 ? kinds[0] : undefined);
  if (!kinds.length) {
    throw new CatalogoError(
      `os achados ${pedido.achados.join(', ')} foram provados em ${[...new Set(provas.flatMap((p) => p.classes))].join(', ')} sem "kind": o furo coube numa classe que existe. ` +
        'Se a classe o acharia com um ajuste, é aprendizado dela (catalogo aprender). Classe nova é para o furo que veio da busca além do catálogo ("class": "fora-do-catalogo", ou a classe com o "kind" de quando ela não o acharia).',
    );
  }
  if (!kind) throw new CatalogoError(`os achados têm tipos diferentes (${kinds.join(', ')}): diga qual com --kind.`);
  if (!kinds.includes(kind)) throw new CatalogoError(`--kind ${kind} não é o tipo que as rodadas registraram para esses achados (${kinds.join(', ')}).`);

  const pendencias = lerPendencias(dirs.dadosDir);
  const anterior = pedido.substitui ? pendencias.find((p) => p.id === pedido.substitui) : undefined;
  if (pedido.substitui) {
    if (!anterior?.proposta) throw new CatalogoError(`${pedido.substitui} não é uma proposta de classe.`);
    if (anterior.estado === 'resolvida') throw new CatalogoError(`${pedido.substitui} já foi resolvida.`);
  }
  const outra = pendencias.find((p) => p.estado !== 'resolvida' && p.proposta && (p.proposta.classe === pedido.id || p.proposta.kind === kind) && p.id !== pedido.substitui);
  if (outra) throw new CatalogoError(`${outra.id} já propõe esta classe (ou este tipo de furo) e ainda espera a pessoa. Para mudar o texto: --substitui ${outra.id}.`);

  const rascunho = comFrontmatter(pedido.pagina, { id: pedido.id, kind, achados: pedido.achados.join(', ') });
  const arquivo = `${PASTA_DAS_PROPOSTAS}/${pedido.id}.md`;
  mkdirSync(join(dirs.dadosDir, PASTA_DAS_PROPOSTAS), { recursive: true });
  writeFileAtomic(join(dirs.dadosDir, arquivo), rascunho);

  if (anterior) resolverPendencia(dirs.dadosDir, dirs.locksDir, anterior.id, `a proposta foi ajustada${anterior.resposta ? ` (${anterior.resposta.texto})` : ''} e voltou à caixa numa pendência nova`, agora);
  const pagina = lerPagina(pedido.pagina);
  const areas = [...new Set(provas.map((p) => p.area))];
  const provadoEm = provas.map((p) => `${p.id} (${p.target}, área ${p.area})`).join(', ');
  const { pendencia, repetida } = novaPendencia(
    dirs.dadosDir,
    dirs.locksDir,
    {
      tipo: 'decisao',
      titulo: `Aprovar a classe nova "${pagina.titulo}" (${pedido.id}) no catálogo do projeto?`,
      detalhe:
        `${semPonto(pagina.abertura)}. Provada em ${provadoEm}: o tipo de furo "${kind}". Por que nenhuma classe cobre: ${semPonto(pedido.porQue)}. ` +
        `O texto da classe está em .ronda/dados/${arquivo} (pode editar antes de aprovar). Aprovada, vai para .ronda/catalogo/${pedido.id}.md, junto com o resto do perfil; nada sai da máquina.`,
      opcoes: [...OPCOES_DA_PROPOSTA],
      padrao: 'a classe fica fora do catálogo: nada é gravado sem a sua aprovação',
      ...(pedido.area ? { area: pedido.area } : areas.length === 1 ? { area: areas[0]! } : {}),
      achados: pedido.achados,
      origem: pedido.origem ?? 'inspeção',
      proposta: { classe: pedido.id, arquivo, kind },
    },
    agora,
  );
  return { pendencia, repetida, arquivo, kind, ...(anterior ? { substituida: anterior.id } : {}) };
}

// ---------------------------------------------------------------------------------------------------------
// Aprovar (a resposta da pessoa)

/** A resposta aprova a proposta: a opção 1, ou um texto que começa com "aprov". */
export const respostaAprova = (resposta: string): boolean => /^(opção 1\b|1$|aprov)/i.test(resposta.trim());

const LEIA = `# O catálogo deste projeto

O que o Ronda aprendeu NESTE projeto: as classes novas que a pessoa aprovou (\`<id>.md\`, no formato do
\`_MODELO.md\` do Ronda) e os anexos de aprendizado das classes que já existem (\`<classe>.aprendizado.md\`, uma
linha datada por caso). A inspeção lê esta pasta junto com o catálogo do Ronda.

É do projeto: fica no repositório dele, versionado com o resto do perfil, e nada daqui é enviado a lugar
nenhum. O catálogo do Ronda só muda pelos mantenedores do plugin.
`;

/** Confere a página da proposta como ela está agora (a pessoa pode tê-la editado). Devolve o texto. */
export function conferirProposta(p: Pendencia, dirs: Pick<DirsDoCatalogo, 'pluginDir' | 'rondaDir' | 'dadosDir'>): string {
  if (!p.proposta) throw new CatalogoError(`${p.id} não é uma proposta de classe.`);
  const arquivo = join(dirs.dadosDir, p.proposta.arquivo);
  if (!existsSync(arquivo)) throw new CatalogoError(`o texto da proposta sumiu (${arquivo}); peça ao Claude para propor de novo.`);
  const pagina = readFileSync(arquivo, 'utf8');
  const forma = problemasDaPagina(pagina);
  if (forma.length) throw new CatalogoError(`o texto da proposta está fora da forma do _MODELO.md, nada foi gravado:\n  - ${forma.join('\n  - ')}`);
  const existe = classeDoCatalogo(lerCatalogo(dirs.pluginDir, dirs.rondaDir), p.proposta.classe);
  if (existe && !(existe.camada === 'projeto' && existe.frente.pendencia === p.id)) {
    throw new CatalogoError(`"${p.proposta.classe}" já é uma classe do ${ROTULO_DA_CAMADA[existe.camada]}; nada foi gravado.`);
  }
  return pagina;
}

/** Grava a classe aprovada em .ronda/catalogo/<id>.md. Gravar de novo a mesma aprovação não muda nada. */
export function gravarClasseAprovada(p: Pendencia, dirs: Pick<DirsDoCatalogo, 'pluginDir' | 'rondaDir' | 'dadosDir'>, agora = new Date()): string {
  const pagina = conferirProposta(p, dirs);
  const pasta = pastaDoCatalogoDoProjeto(dirs.rondaDir);
  mkdirSync(pasta, { recursive: true });
  if (!existsSync(join(pasta, '_LEIA.md'))) writeFileSync(join(pasta, '_LEIA.md'), LEIA, 'utf8');
  const destino = join(pasta, `${p.proposta!.classe}.md`);
  if (existsSync(destino) && frontmatter(readFileSync(destino, 'utf8')).pendencia === p.id) return destino;
  writeFileAtomic(destino, comFrontmatter(pagina, { id: p.proposta!.classe, aprovada: agora.toISOString(), pendencia: p.id }));
  return destino;
}

// ---------------------------------------------------------------------------------------------------------
// Aprender (anexo de uma classe que já existe)

export interface PedidoDeAprendizado {
  classe: string;
  area: string;
  /** O caso: o que a rodada viu. */
  caso: string;
  /** Onde apareceu: o objeto, a tela, a função. */
  onde: string;
  /** O que mudou no jeito de achar ou de provar. */
  muda: string;
}

/** Acrescenta a linha datada ao anexo da classe. A mesma lição já escrita (em outro dia) não se repete. */
export function aprender(dirs: Pick<DirsDoCatalogo, 'pluginDir' | 'rondaDir' | 'locksDir'>, a: PedidoDeAprendizado, agora = new Date()): { arquivo: string; linha: string; repetida: boolean } {
  const problemas: string[] = [];
  if (!AREA.test(a.area)) problemas.push(`--area "${a.area}" não é nome de área.`);
  for (const [nome, v] of [['caso', a.caso], ['onde', a.onde], ['muda', a.muda]] as const) if (!texto(v)) problemas.push(`falta --${nome}.`);
  const catalogo = lerCatalogo(dirs.pluginDir, dirs.rondaDir);
  const classe = classeDoCatalogo(catalogo, a.classe);
  if (!classe) problemas.push(`não há a classe "${a.classe}" em nenhum dos dois catálogos (catalogo lista mostra as classes). Furo que nenhuma classe cobre é proposta de classe nova (catalogo propor).`);
  if (problemas.length) throw new CatalogoError(`aprendizado recusado:\n  - ${problemas.join('\n  - ')}`);
  const corpo = `${semPonto(a.caso)}. Onde apareceu: ${semPonto(a.onde)}. Muda: ${semPonto(a.muda)}.`.replace(/\r?\n/g, ' ');
  const linha = `- (${today(agora)}, ${a.area}) ${corpo}`;
  if (!LINHA_DE_APRENDIZADO.test(linha)) throw new CatalogoError('a linha saiu fora do formato; tire as quebras de linha do texto.');
  const pasta = pastaDoCatalogoDoProjeto(dirs.rondaDir);
  const arquivo = join(pasta, `${a.classe}${SUFIXO_DO_APRENDIZADO}`);
  return withLock(
    'catalogo',
    () => {
      mkdirSync(pasta, { recursive: true });
      if (!existsSync(join(pasta, '_LEIA.md'))) writeFileSync(join(pasta, '_LEIA.md'), LEIA, 'utf8');
      const atual = existsSync(arquivo)
        ? readFileSync(arquivo, 'utf8')
        : `# O que o projeto aprendeu: ${classe!.titulo} (\`${a.classe}\`)\n\nAnexo do catálogo do projeto à classe \`${a.classe}\` do ${ROTULO_DA_CAMADA[classe!.camada]}. Cada linha é de uma rodada: o caso, onde apareceu e o que mudou no jeito de achar ou de provar. Ninguém apaga nem reescreve a linha de outra rodada; a que envelheceu ganha no fim " (superado em AAAA-MM-DD: <motivo>)".\n\n`;
      const jaTem = atual.split(/\r?\n/).some((l) => LINHA_DE_APRENDIZADO.exec(l.trim())?.[3] === corpo);
      if (jaTem) return { arquivo, linha, repetida: true };
      writeFileAtomic(arquivo, `${atual.replace(/\s*$/, '\n')}${linha}\n`);
      return { arquivo, linha, repetida: false };
    },
    { dir: dirs.locksDir, what: 'escrever no catálogo do projeto' },
  );
}

/** Os aprendizados de um dia e uma área (o que a rodada ensinou), com a classe de cada um. */
export function aprendizadosDaRodada(catalogo: Catalogo, dia: string, area: string, inspecoes: readonly Inspection[] = []): Array<{ classe: string; texto: string }> {
  // A linha só diz o dia e a área: a lição que uma rodada anterior do mesmo dia já registrou não é desta rodada.
  const jaRegistradas = new Set(inspecoes.flatMap((i) => (i.learned ?? []).map((l) => `${l.class}\n${l.line}`)));
  return catalogo.classes.flatMap((c) =>
    (c.aprendizado?.linhas ?? [])
      .filter((l) => l.dia === dia && l.area === area && !jaRegistradas.has(`${c.id}\n${l.texto}`))
      .map((l) => ({ classe: c.id, texto: l.texto })),
  );
}

/** O caminho para mostrar (relativo à raiz do projeto, com /). */
export const caminhoNoProjeto = (raiz: string, arquivo: string): string => relative(raiz, arquivo).replace(/\\/g, '/');
