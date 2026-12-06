// `ronda autorizar [ver|retirar]`: o sim único para as comprovações (e o não, que também fica gravado).
import { autorizar, lerAutorizacao, lerRecusa, PERGUNTA_DA_AUTORIZACAO, recusar, retirarAutorizacao } from '../autorizacao.ts';
import { projetoDe, UsageError, type Saida } from './comum.ts';

export function runAutorizar(pasta: string | undefined, sub: string | undefined, o: { por?: string; nao?: boolean }, out: Saida): number {
  const p = projetoDe(pasta, { criarDados: true });
  if (sub === 'ver') {
    const a = lerAutorizacao(p.dadosDir);
    const n = a ? undefined : lerRecusa(p.dadosDir);
    out(
      a
        ? `Autorizado em ${a.data}, por ${a.por}: "${a.pergunta}".`
        : n
          ? `A pessoa disse não em ${n.data} (${n.por}). Não pergunte de novo; os achados ficam como estão, com o motivo. Se ela pedir para comprovar, grave o sim.`
          : `Ainda sem resposta. A pergunta, uma vez só: "${PERGUNTA_DA_AUTORIZACAO}"`,
    );
    return 0;
  }
  if (sub === 'retirar') {
    out(retirarAutorizacao(p.dadosDir) ? 'Autorização retirada: nenhuma comprovação até um novo sim.' : 'Não havia autorização gravada.');
    return 0;
  }
  if (sub !== undefined) throw new UsageError('use: autorizar --por "<quem disse sim>" | autorizar --nao --por "<quem disse não>" | autorizar ver | autorizar retirar.');
  if (!o.por) throw new UsageError(`use: autorizar --por "<quem disse sim>" (ou --nao --por "<quem disse não>"), só depois da resposta da pessoa à pergunta: "${PERGUNTA_DA_AUTORIZACAO}"`);
  if (o.nao) {
    const n = recusar(p.dadosDir, o.por);
    out(`Resposta gravada: não (${n.data}, ${n.por}). Os achados ficam como estão, com o motivo "a pessoa não autorizou as comprovações"; não pergunte de novo.`);
    return 0;
  }
  const a = autorizar(p.dadosDir, o.por);
  out(`Autorização gravada (${a.data}, ${a.por}). Vale para as próximas rodadas: não pergunte de novo.`);
  return 0;
}
