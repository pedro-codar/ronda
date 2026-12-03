// `ronda catalogo lista|ver|propor|aprender`: o catálogo nas duas camadas (src/catalogo.ts) e o que o projeto
// aprende (src/catalogo-do-projeto.ts). Só lê e escreve na máquina: o catálogo do projeto fica em
// <projeto>/.ronda/catalogo/, e a proposta espera a pessoa na caixa de pendências.
import { existsSync, readFileSync } from 'node:fs';
import { loadInspections } from '../achados.ts';
import { lerCatalogo, ROTULO_DA_CAMADA, type Catalogo, type ClasseDoCatalogo } from '../catalogo.ts';
import {
  aprender,
  avisoDePropor,
  caminhoNoProjeto,
  CatalogoError,
  conferirProposta,
  gravarClasseAprovada,
  proporClasse,
  respostaAprova,
  tiposDeFuro,
  tiposParaPropor,
  propostaDoTipo,
  type DirsDoCatalogo,
  type PedidoDeAprendizado,
} from '../catalogo-do-projeto.ts';
import type { Contexto } from '../contexto.ts';
import { lerPendencias, responderPendencia } from '../pendencias.ts';
import { UsageError } from './uso.ts';

type Ctx = Pick<Contexto, 'projeto' | 'dirs'>;

/** As pastas que o catálogo do projeto usa. O catálogo do projeto é sempre o do desenvolvimento (com --lab também). */
export function dirsDoCatalogo(ctx: Ctx, pluginDir: string, dev?: Pick<Contexto['projeto'], 'rondaDir'>): DirsDoCatalogo {
  return {
    pluginDir,
    rondaDir: (dev ?? ctx.projeto).rondaDir,
    dadosDir: ctx.projeto.dadosDir,
    locksDir: ctx.dirs.travas,
    findings: ctx.dirs.achados,
    inspections: ctx.dirs.inspecoes,
  };
}

function linhaDaClasse(c: ClasseDoCatalogo): string {
  const extra = [
    c.frente.kind ? `tipo ${c.frente.kind}` : '',
    c.frente.aprovada ? `aprovada em ${c.frente.aprovada.slice(0, 10)}${c.frente.pendencia ? ` (${c.frente.pendencia})` : ''}` : '',
    c.aprendizado?.linhas.length ? `${c.aprendizado.linhas.length} aprendizado(s) do projeto` : '',
  ].filter(Boolean);
  return `  ${c.id.padEnd(28)} ${c.titulo}${extra.length ? `  [${extra.join('; ')}]` : ''}`;
}

export function runCatalogoLista(ctx: Ctx, pluginDir: string, opts: { json?: boolean }, escrever: (t: string) => void = console.log, dev?: Pick<Contexto['projeto'], 'rondaDir'>): number {
  const dirs = dirsDoCatalogo(ctx, pluginDir, dev);
  const catalogo = lerCatalogo(pluginDir, dirs.rondaDir);
  const inspecoes = loadInspections(dirs.inspections);
  const pendencias = lerPendencias(dirs.dadosDir);
  const tipos = tiposDeFuro(inspecoes, catalogo);
  const propor = tiposParaPropor(inspecoes, catalogo, pendencias);
  const propostas = pendencias.filter((p) => p.proposta);
  if (opts.json) {
    escrever(
      JSON.stringify(
        {
          classes: catalogo.classes.map((c) => ({ id: c.id, camada: c.camada, titulo: c.titulo, arquivo: c.arquivo, ...(Object.keys(c.frente).length ? { frente: c.frente } : {}), ...(c.aprendizado ? { aprendizado: c.aprendizado } : {}) })),
          propostas: propostas.map((p) => ({ id: p.id, estado: p.estado, ...p.proposta, ...(p.resposta ? { resposta: p.resposta.texto } : {}) })),
          tipos,
          propor: propor.map((t) => t.kind),
          problemas: catalogo.problemas,
        },
        null,
        2,
      ),
    );
    return 0;
  }
  const doRonda = catalogo.classes.filter((c) => c.camada === 'ronda');
  const doProjeto = catalogo.classes.filter((c) => c.camada === 'projeto');
  escrever(`Catálogo do Ronda: ${doRonda.length} classes (fixo; muda só pelos mantenedores do Ronda)`);
  for (const c of doRonda) escrever(linhaDaClasse(c));
  escrever('');
  escrever(`Catálogo do projeto: ${doProjeto.length} classe(s) em ${caminhoNoProjeto(ctx.projeto.raiz, `${dirs.rondaDir}/catalogo`) || '.ronda/catalogo'} (versionado com o projeto; nada sai da máquina)`);
  for (const c of doProjeto) escrever(linhaDaClasse(c));
  const anexos = catalogo.classes.filter((c) => c.aprendizado?.linhas.length);
  if (anexos.length) escrever(`  aprendizados: ${anexos.map((c) => `${c.id} (${c.aprendizado!.linhas.length})`).join(', ')}; "catalogo ver <classe>" mostra a página com eles`);
  if (propostas.length) {
    escrever(''); escrever('Propostas de classe nova:');
    for (const p of propostas) escrever(`  ${p.id} [${p.estado}] ${p.proposta!.classe} (tipo ${p.proposta!.kind ?? '?'})${p.resposta ? `: ${p.resposta.texto}` : ''}${p.resolucao ? ` → ${p.resolucao.texto}` : ''}`);
  }
  if (tipos.length) {
    escrever(''); escrever('Tipos de furo vistos fora do catálogo (use o mesmo "kind" quando o furo for do mesmo tipo):');
    for (const t of tipos) {
      const p = propostaDoTipo(pendencias, t.kind);
      const onde = t.classe ? `coberto pela classe ${t.classe}` : p ? `proposta ${p.id} (${p.estado})` : `${t.vazou.length} vazou`;
      escrever(`  ${t.kind.padEnd(28)} áreas ${t.areas.join(', ')}: ${onde}`);
    }
  }
  if (propor.length) {
    escrever('');
    for (const l of avisoDePropor(propor)) escrever(l);
  }
  if (catalogo.problemas.length) {
    escrever(''); escrever('Problemas no catálogo do projeto (o que está fora da forma não vale na inspeção):');
    for (const p of catalogo.problemas) escrever(`  - ${p}`);
  }
  return 0;
}

export function runCatalogoVer(ctx: Ctx, pluginDir: string, id: string, escrever: (t: string) => void = console.log, dev?: Pick<Contexto['projeto'], 'rondaDir'>): number {
  const dirs = dirsDoCatalogo(ctx, pluginDir, dev);
  const catalogo = lerCatalogo(pluginDir, dirs.rondaDir);
  const c = catalogo.classes.find((x) => x.id === id);
  if (!c) {
    const proposta = lerPendencias(dirs.dadosDir).find((p) => p.proposta?.classe === id && p.estado !== 'resolvida');
    if (proposta) {
      escrever(`${id}: proposta ${proposta.id} (${proposta.estado}), ainda fora do catálogo. O texto (.ronda/dados/${proposta.proposta!.arquivo}):\n`);
      escrever(readFileSync(`${dirs.dadosDir}/${proposta.proposta!.arquivo}`, 'utf8'));
      return 0;
    }
    throw new UsageError(`não há a classe "${id}" (catalogo lista mostra as classes das duas camadas).`);
  }
  escrever(`${c.id}, do ${ROTULO_DA_CAMADA[c.camada]}: ${c.arquivo}\n`);
  escrever(readFileSync(c.arquivo, 'utf8').trimEnd());
  if (c.aprendizado) {
    escrever(`\n\n## O que este projeto aprendeu (${caminhoNoProjeto(ctx.projeto.raiz, c.aprendizado.arquivo)})\n`);
    for (const l of c.aprendizado.linhas) escrever(`- (${l.dia}, ${l.area}) ${l.texto}`);
  }
  return 0;
}

export interface OpcoesDaProposta {
  id: string;
  arquivo: string;
  achados: string[];
  porQue: string;
  kind?: string;
  area?: string;
  origem?: string;
  substitui?: string;
}

export function runCatalogoPropor(ctx: Ctx, pluginDir: string, o: OpcoesDaProposta, escrever: (t: string) => void = console.log): number {
  if (!existsSync(o.arquivo)) throw new UsageError(`não achei a página da classe: ${o.arquivo}.`);
  const feita = proporClasse(dirsDoCatalogo(ctx, pluginDir), {
    id: o.id,
    pagina: readFileSync(o.arquivo, 'utf8'),
    achados: o.achados,
    porQue: o.porQue,
    ...(o.kind ? { kind: o.kind } : {}),
    ...(o.area ? { area: o.area } : {}),
    ...(o.origem ? { origem: o.origem } : {}),
    ...(o.substitui ? { substitui: o.substitui } : {}),
  });
  if (feita.substituida) escrever(`${feita.substituida} resolvida: a proposta foi ajustada.`);
  escrever(
    feita.repetida
      ? `A mesma proposta já está na caixa: ${feita.pendencia.id} (${feita.pendencia.estado}). Nada novo foi guardado.`
      : `Proposta guardada na caixa: ${feita.pendencia.id} (classe ${o.id}, tipo ${feita.kind}). O texto: .ronda/dados/${feita.arquivo}. Nada vai para o catálogo do projeto sem a pessoa responder "aprovar".`,
  );
  return 0;
}

export function runCatalogoAprender(ctx: Ctx, pluginDir: string, a: PedidoDeAprendizado, escrever: (t: string) => void = console.log): number {
  const r = aprender(dirsDoCatalogo(ctx, pluginDir), a);
  const onde = caminhoNoProjeto(ctx.projeto.raiz, r.arquivo);
  escrever(r.repetida ? `A mesma lição já está em ${onde}; nada novo.` : `Aprendido em ${onde}: ${r.linha}\nCite no relatório desta rodada (o fechar cobra).`);
  return 0;
}

/**
 * A resposta a uma pendência. Na proposta de classe, "aprovar" (a opção 1) grava a classe no catálogo do projeto
 * na hora, depois de conferir o texto; a pendência fica respondida para a próxima rodada usá-la e resolvê-la.
 */
export function responderComCatalogo(ctx: Ctx, pluginDir: string, id: string, resposta: string, escrever: (t: string) => void = console.log): number {
  const dirs = dirsDoCatalogo(ctx, pluginDir);
  const antes = lerPendencias(dirs.dadosDir).find((p) => p.id === id);
  const aprova = Boolean(antes?.proposta && antes.estado !== 'resolvida');
  // Confere o texto antes de gravar a resposta: a aprovação de um texto fora da forma não fica pela metade.
  if (aprova && respostaAprova(numeroDaOpcao(resposta, antes!.opcoes))) conferirProposta(antes!, dirs);
  const p = responderPendencia(dirs.dadosDir, dirs.locksDir, id, resposta);
  escrever(`${p.id} respondida (${p.resposta!.texto}). A próxima rodada lê a resposta.`);
  if (aprova && respostaAprova(p.resposta!.texto)) {
    const destino = gravarClasseAprovada(p, dirs);
    escrever(`A classe ${p.proposta!.classe} foi gravada em ${caminhoNoProjeto(ctx.projeto.raiz, destino)} (versione junto com o projeto) e vale a partir da próxima rodada.`);
  }
  return 0;
}

const numeroDaOpcao = (resposta: string, opcoes?: string[]): string => {
  const n = /^\d+$/.test(resposta.trim()) ? Number(resposta.trim()) : undefined;
  return n !== undefined && opcoes?.[n - 1] ? `opção ${n}: ${opcoes[n - 1]}` : resposta;
};

/** O que o `fechar` avisa depois de gravar: os tipos de furo repetidos que pedem proposta, e o catálogo fora da forma. */
export function avisosDoCatalogo(catalogo: Catalogo, ctx: Ctx): string[] {
  const out = avisoDePropor(tiposParaPropor(loadInspections(ctx.dirs.inspecoes), catalogo, lerPendencias(ctx.projeto.dadosDir)));
  if (catalogo.problemas.length) out.push(`AVISO: o catálogo do projeto tem problemas (catalogo lista): ${catalogo.problemas.join(' | ')}`);
  return out;
}

export { CatalogoError };
