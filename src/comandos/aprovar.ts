// `ronda aprovar lote <alvo> --vezes N --por <quem>` e `aprovar ver`: a aprovação do dia para o lote do `req` num
// alvo que fala com serviço de fora (src/aprovacoes.ts). Quem aprova é a pessoa: o Claude só grava o sim que ela
// deu na conversa (ou na caixa de pendências), dizendo quem e quantas vezes.
import { AprovacaoError, aprovacoesDeHoje, gravarAprovacao, lerAprovacoes, tituloDaPendenciaDoLote } from '../aprovacoes.ts';
import { lerPendencias, resolverPendencia } from '../pendencias.ts';
import { hostsDaEdge } from '../servicos-de-fora.ts';
import type { Contexto } from '../contexto.ts';
import { UsageError } from './uso.ts';

export function runAprovarLote(ctx: Contexto, alvo: string, opts: { vezes: number; por: string; motivo?: string }, out: (t: string) => void = console.log): number {
  let a;
  try {
    a = gravarAprovacao({ file: ctx.dirs.aprovacoes, locksDir: ctx.dirs.travas }, { alvo, vezes: opts.vezes, por: opts.por, ...(opts.motivo ? { motivo: opts.motivo } : {}) });
  } catch (err) {
    if (err instanceof AprovacaoError) throw new UsageError(err.message);
    throw err;
  }
  out(`Aprovado: lote de até ${a.vezes} envios para ${a.alvo}, hoje (${a.dia}), por ${a.por}.`);
  const hosts = hostsDaEdge(ctx.projeto.raiz, a.alvo);
  if (hosts.length) out(`  ${a.alvo} chama: ${hosts.join(', ')}. Mande o mínimo que prova, e nunca para endereço de gente de verdade.`);
  const titulo = tituloDaPendenciaDoLote(a.alvo);
  for (const p of lerPendencias(ctx.projeto.dadosDir).filter((x) => x.estado !== 'resolvida' && x.titulo === titulo)) {
    resolverPendencia(ctx.projeto.dadosDir, ctx.dirs.travas, p.id, `lote aprovado por ${a.por} em ${a.dia}, até ${a.vezes} envios (aprovar lote)`);
    out(`  ${p.id} resolvida (a pendência do lote para ${a.alvo}).`);
  }
  return 0;
}

export function runAprovarVer(ctx: Contexto, out: (t: string) => void = console.log): number {
  const hoje = aprovacoesDeHoje(lerAprovacoes(ctx.dirs.aprovacoes));
  if (!hoje.length) {
    out('Nenhum lote aprovado hoje. O lote para um alvo que fala com fora pede: aprovar lote <alvo> --vezes N --por "<quem aprovou>".');
    return 0;
  }
  out(`Lotes aprovados hoje (${hoje[0]!.dia}):`);
  for (const a of hoje) out(`  ${a.alvo}: até ${a.vezes} envios, por ${a.por}${a.motivo ? ` (${a.motivo})` : ''}`);
  return 0;
}
