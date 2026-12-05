// `ronda autorizar [ver|retirar]`: o sim único para as comprovações.
import { autorizar, lerAutorizacao, PERGUNTA_DA_AUTORIZACAO, retirarAutorizacao } from '../autorizacao.ts';
import { projetoDe, UsageError, type Saida } from './comum.ts';

export function runAutorizar(pasta: string | undefined, sub: string | undefined, o: { por?: string }, out: Saida): number {
  const p = projetoDe(pasta, { criarDados: true });
  if (sub === 'ver') {
    const a = lerAutorizacao(p.dadosDir);
    out(a ? `Autorizado em ${a.data}, por ${a.por}: "${a.pergunta}".` : `Ainda sem autorização. A pergunta, uma vez só: "${PERGUNTA_DA_AUTORIZACAO}"`);
    return 0;
  }
  if (sub === 'retirar') {
    out(retirarAutorizacao(p.dadosDir) ? 'Autorização retirada: nenhuma comprovação até um novo sim.' : 'Não havia autorização gravada.');
    return 0;
  }
  if (sub !== undefined) throw new UsageError('use: autorizar --por "<quem disse sim>" | autorizar ver | autorizar retirar.');
  if (!o.por) throw new UsageError(`use: autorizar --por "<quem disse sim>", só depois do sim da pessoa à pergunta: "${PERGUNTA_DA_AUTORIZACAO}"`);
  const a = autorizar(p.dadosDir, o.por);
  out(`Autorização gravada (${a.data}, ${a.por}). Vale para as próximas rodadas: não pergunte de novo.`);
  return 0;
}
