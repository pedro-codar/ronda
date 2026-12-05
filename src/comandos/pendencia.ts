// `ronda pendencia nova|lista|responder|resolver`: a caixa de pendências (src/pendencias.ts). A rodada guarda a
// pergunta de negócio e segue; a pessoa responde quando puder; a rodada seguinte lê a resposta, age e resolve.
import { lerPendencias, naCaixa, novaPendencia, PendenciaError, pendenciaEmTexto, resolverPendencia, responderPendencia, type NovaPendencia } from '../pendencias.ts';
import { projetoDe, UsageError, type Saida } from './comum.ts';

export interface OpcoesDaPendencia extends Partial<NovaPendencia> {
  resposta?: string;
  nota?: string;
  todas?: boolean;
}

export function runPendencia(pasta: string | undefined, sub: string | undefined, ids: string[], o: OpcoesDaPendencia, out: Saida): number {
  const p = projetoDe(pasta, { criarDados: true });
  const travas = p.arquivos.travas;
  try {
    switch (sub) {
      case 'nova': {
        if (!o.titulo) throw new UsageError('use: pendencia nova --titulo "<a pergunta, numa frase de negócio>" [--tipo decisao|duvida|revisar|aviso] [--detalhe] [--opcao ...] [--padrao] [--area] [--achado F-NNN].');
        const { pendencia, repetida } = novaPendencia(p.dadosDir, travas, { ...o, titulo: o.titulo });
        out(repetida ? `A mesma pergunta já está na caixa: ${pendencia.id} (${pendencia.estado}). Nada novo foi guardado.` : `Guardada na caixa: ${pendencia.id}.`);
        return 0;
      }
      case 'lista':
      case undefined: {
        const todas = lerPendencias(p.dadosDir);
        const lista = o.todas ? todas : naCaixa(todas);
        if (!lista.length) {
          out(o.todas ? 'A caixa nunca teve pendência.' : 'A caixa está vazia: nada esperando a pessoa.');
          return 0;
        }
        if (!o.todas) out(`Na caixa: ${lista.filter((x) => x.estado === 'aberta').length} esperando resposta, ${lista.filter((x) => x.estado === 'respondida').length} respondida(s) para a rodada ler.`);
        for (const x of lista) {
          out('');
          pendenciaEmTexto(x).forEach((l) => out(l));
        }
        return 0;
      }
      case 'responder': {
        if (!ids[0] || !o.resposta) throw new UsageError('use: pendencia responder P-NNN --resposta "<o que a pessoa disse, ou o número da opção>".');
        const x = responderPendencia(p.dadosDir, travas, ids[0], o.resposta);
        out(`${x.id} respondida (${x.resposta!.texto}). A próxima rodada lê a resposta.`);
        return 0;
      }
      case 'resolver': {
        if (!ids[0] || !o.nota) throw new UsageError('use: pendencia resolver P-NNN --nota "<o que a rodada fez com a resposta>".');
        const x = resolverPendencia(p.dadosDir, travas, ids[0], o.nota);
        out(`${x.id} resolvida: ${x.resolucao!.texto}`);
        return 0;
      }
      default:
        throw new UsageError('use: pendencia nova | lista [--todas] | responder P-NNN --resposta | resolver P-NNN --nota.');
    }
  } catch (e) {
    if (e instanceof PendenciaError) throw new UsageError(e.message);
    throw e;
  }
}
