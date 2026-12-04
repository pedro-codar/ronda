// `ronda conserto brief [F-NNN ...] [--causa]`: o brief de conserto (src/brief.ts), gravado em
// .ronda/dados/briefs/ e impresso, para colar numa sessão do Claude Code que não conhece o Ronda.
//
// Sem F-NNN, um brief para cada achado aberto (e o corrigido, que ainda espera entrar na base). Com --causa, os
// achados da mesma causa (o mesmo alvo, ou a mesma "Causa:" dita na nota) vão num brief só. Só lê: o perfil, o
// cenário, os achados, os registros das rodadas, as evidências, a descoberta e o catálogo.
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadFindingStates, loadInspections, type FindingState } from '../achados.ts';
import { agrupar, INDICE_DOS_BRIEFS, lerIndice, migracoesQueCitam, paginasDoCatalogo, PASTA_DOS_BRIEFS, textoDoBrief, type EntradaDoBrief } from '../brief.ts';
import type { Contexto } from '../contexto.ts';
import type { Descoberta } from '../descoberta.ts';
import { evidenceFile } from '../evidencia.ts';
import { writeFileAtomic } from '../lock.ts';
import { carregarPerfil, PERFIL_MD, temPerfil, type Perfil } from '../perfil-projeto.ts';
import type { Cenario } from '../perfil.ts';
import { ARQUIVO_DA_DESCOBERTA } from './descobrir.ts';
import { PASTA_DO_CATALOGO_DO_PROJETO } from '../catalogo.ts';
import { lerPendencias } from '../pendencias.ts';
import { UsageError } from './uso.ts';

type Ctx = Pick<Contexto, 'projeto' | 'dirs' | 'cenario'>;

export interface OpcoesDoBrief {
  causa?: boolean;
  /** A pasta catalogo/ do Ronda (a do projeto, em .ronda/catalogo/, entra junto). */
  catalogo: string;
  /** O caminho do src/cli.ts do Ronda (vai no comando de conferir). */
  cli: string;
  agora?: Date;
}

/** A proposta do nível 1 mais nova que cita o achado (consertos/<dia>/proposta.md). */
function propostaQueCita(consertos: string, ids: readonly string[]): string | undefined {
  if (!existsSync(consertos)) return undefined;
  for (const dia of readdirSync(consertos).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().reverse()) {
    const arquivo = join(consertos, dia, 'proposta.md');
    if (existsSync(arquivo) && ids.some((id) => readFileSync(arquivo, 'utf8').includes(id))) return arquivo;
  }
  return undefined;
}

export function runConsertoBrief(ctx: Ctx, ids: readonly string[], opts: OpcoesDoBrief, out: (t: string) => void = console.log): number {
  for (const id of ids) if (!/^F-\d{3,}$/.test(id)) throw new UsageError(`"${id}" não é um achado (F-NNN).`);
  const achados = loadFindingStates(ctx.dirs.achados);
  const faltam = ids.filter((id) => !achados.some((f) => f.id === id));
  if (faltam.length) throw new UsageError(`não estão no achados.json: ${faltam.join(', ')}.`);
  const escolhidos: FindingState[] = ids.length ? achados.filter((f) => ids.includes(f.id)) : achados.filter((f) => f.status === 'aberto' || f.status === 'corrigido');
  if (!escolhidos.length) {
    out('Nenhum achado aberto: não há brief a gerar.');
    return 0;
  }
  const naoAbertos = escolhidos.filter((f) => f.status === 'fechado' || f.status === 'aceito');
  if (naoAbertos.length) throw new UsageError(`${naoAbertos.map((f) => `${f.id} está ${f.status}`).join(', ')}: o brief é de achado aberto (ou corrigido).`);

  let perfil: Perfil | undefined;
  if (temPerfil(ctx.projeto)) perfil = carregarPerfil(ctx.projeto);
  let cenario: Cenario | undefined;
  try {
    cenario = ctx.cenario();
  } catch {
    cenario = undefined;
  }
  const perfilMdArq = join(ctx.projeto.rondaDir, PERFIL_MD);
  const descArq = join(ctx.projeto.dadosDir, ARQUIVO_DA_DESCOBERTA);
  let descoberta: Partial<Descoberta> | undefined;
  try {
    descoberta = existsSync(descArq) ? (JSON.parse(readFileSync(descArq, 'utf8')) as Partial<Descoberta>) : undefined;
  } catch {
    descoberta = undefined;
  }
  const entrada: Omit<EntradaDoBrief, 'proposta'> = {
    raiz: ctx.projeto.raiz,
    cli: opts.cli,
    achados,
    inspecoes: loadInspections(ctx.dirs.inspecoes),
    pendencias: lerPendencias(ctx.projeto.dadosDir),
    paginas: paginasDoCatalogo(opts.catalogo, join(ctx.projeto.rondaDir, PASTA_DO_CATALOGO_DO_PROJETO)),
    evidencia: (area, id) => {
      const arquivo = evidenceFile(area, id, ctx.dirs.evidencias);
      return arquivo ? { arquivo, ev: JSON.parse(readFileSync(arquivo, 'utf8')) } : undefined;
    },
    ...(cenario ? { cenario } : {}),
    ...(perfil ? { perfil } : {}),
    ...(existsSync(perfilMdArq) ? { perfilMd: readFileSync(perfilMdArq, 'utf8') } : {}),
    ...(descoberta ? { descoberta } : {}),
    migracoesQueCitam: migracoesQueCitam(ctx.projeto.raiz, perfil?.conserto.migrations ?? 'supabase/migrations'),
    ...(opts.agora ? { agora: opts.agora } : {}),
  };

  const pasta = join(ctx.projeto.dadosDir, PASTA_DOS_BRIEFS);
  mkdirSync(pasta, { recursive: true });
  const indice = lerIndice(pasta);
  const grupos = agrupar(escolhidos, opts.causa === true);
  const gravados: Array<{ arquivo: string; ids: string[] }> = [];
  for (const g of grupos) {
    const gids = g.achados.map((f) => f.id);
    const proposta = propostaQueCita(ctx.dirs.consertos, gids);
    const texto = textoDoBrief(g, { ...entrada, ...(proposta ? { proposta } : {}) });
    const arquivo = join(pasta, `${g.nome}.md`);
    writeFileAtomic(arquivo, texto);
    for (const id of gids) indice[id] = `${g.nome}.md`;
    gravados.push({ arquivo, ids: gids });
    if (grupos.length > 1) out(`\n===== ${g.nome}.md (${gids.join(', ')}) =====\n`);
    out(texto);
  }
  writeFileAtomic(join(pasta, INDICE_DOS_BRIEFS), `${JSON.stringify(indice, null, 2)}\n`);
  out(`\n${gravados.length} brief(s) gravado(s):`);
  for (const g of gravados) out(`  ${g.ids.join(', ')}: ${g.arquivo}`);
  const deFora = escolhidos.filter((f) => f.nivel === 'provado de fora');
  out(
    deFora.length === escolhidos.length
      ? 'Cole o texto numa sessão nova do Claude Code (um card, a sessão de um colega). Na volta, depois que a pessoa publicar: rapido reteste <F-NNN>, a mesma leitura sem login, que fecha o que não lê mais nada.'
      : `Cole o texto numa sessão nova do Claude Code (um card, a sessão de um colega). Na volta: /ronda fechar <F-NNN>, que roda o reteste e o fechar --reteste${deFora.length ? `; os provados de fora (${deFora.map((f) => f.id).join(', ')}) fecham com rapido reteste, depois de publicado` : ''}.`,
  );
  return 0;
}
