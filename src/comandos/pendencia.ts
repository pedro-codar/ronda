// `ronda pendencia nova|lista|responder|resolver`: a caixa de pendências (src/pendencias.ts). A rodada guarda a
// pergunta e segue; a pessoa responde quando puder; a rodada seguinte lê a resposta, age e resolve.
import type { Contexto } from '../contexto.ts';
import { lerPendencias, naCaixa, novaPendencia, pendenciaEmTexto, resolverPendencia, responderPendencia, type NovaPendencia } from '../pendencias.ts';

type Ctx = Pick<Contexto, 'projeto' | 'dirs'>;

export function runPendenciaNova(ctx: Ctx, nova: NovaPendencia, escrever: (t: string) => void = console.log): number {
  const { pendencia, repetida } = novaPendencia(ctx.projeto.dadosDir, ctx.dirs.travas, nova);
  escrever(repetida ? `A mesma pergunta já está na caixa: ${pendencia.id} (${pendencia.estado}). Nada novo foi guardado.` : `Guardada na caixa: ${pendencia.id}.`);
  return 0;
}

export function runPendenciaLista(ctx: Ctx, opcoes: { todas?: boolean; json?: boolean }, escrever: (t: string) => void = console.log): number {
  const todas = lerPendencias(ctx.projeto.dadosDir);
  const lista = opcoes.todas ? todas : naCaixa(todas);
  if (opcoes.json) {
    escrever(JSON.stringify(lista, null, 2));
    return 0;
  }
  if (!lista.length) {
    escrever(opcoes.todas ? 'A caixa nunca teve pendência.' : 'A caixa está vazia: nada esperando a pessoa.');
    return 0;
  }
  const respondidas = lista.filter((p) => p.estado === 'respondida').length;
  const abertas = lista.filter((p) => p.estado === 'aberta').length;
  if (!opcoes.todas) escrever(`Na caixa: ${abertas} esperando resposta, ${respondidas} respondida(s) para a rodada ler.`);
  for (const p of lista) {
    escrever('');
    pendenciaEmTexto(p).forEach((l) => escrever(l));
  }
  return 0;
}

export function runPendenciaResponder(ctx: Ctx, id: string, resposta: string, escrever: (t: string) => void = console.log): number {
  const p = responderPendencia(ctx.projeto.dadosDir, ctx.dirs.travas, id, resposta);
  escrever(`${p.id} respondida (${p.resposta!.texto}). A próxima rodada lê a resposta.`);
  return 0;
}

export function runPendenciaResolver(ctx: Ctx, id: string, nota: string, escrever: (t: string) => void = console.log): number {
  const p = resolverPendencia(ctx.projeto.dadosDir, ctx.dirs.travas, id, nota);
  escrever(`${p.id} resolvida: ${p.resolucao!.texto}`);
  return 0;
}
