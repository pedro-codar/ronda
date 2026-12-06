// `ronda situacao`: grava a foto do painel (.ronda/dados/situacao.html) e diz o placar. Com --abrir, o CLI abre o
// painel ao vivo (src/painel/servidor.ts).
import { writeFileAtomic } from '../lock.ts';
import { lerSituacao, type Situacao } from '../painel/dados.ts';
import { fraseDasCorrecoes, paginaDaSituacao } from '../painel/pagina.ts';
import { plural, projetoDe, type Projeto, type Saida } from './comum.ts';

export interface OpcoesDaSituacao {
  /** O painel ao vivo vai abrir em seguida (a última linha diz isso em vez de "situacao --abrir"). */
  abrir?: boolean;
  versao?: string;
  agora?: Date;
  semGit?: boolean;
}

/** Lê tudo e grava o painel (.ronda/dados/situacao.html). */
export function gravarPainel(p: Projeto, o: Pick<OpcoesDaSituacao, 'agora' | 'semGit' | 'versao'> = {}): Situacao {
  const s = lerSituacao(p, { ...(o.agora ? { agora: o.agora } : {}), ...(o.semGit ? { semGit: true } : {}) });
  writeFileAtomic(p.arquivos.situacao, paginaDaSituacao(s, o.versao));
  return s;
}

export function runSituacao(pasta: string | undefined, o: OpcoesDaSituacao, out: Saida): number {
  const p = projetoDe(pasta, { criarDados: true });
  const s = gravarPainel(p, o);
  const n = s.numeros;
  out(
    `${n.vulnerabilidades ? `${plural(n.vulnerabilidades, 'vulnerabilidade aberta', 'vulnerabilidades abertas')} (${n.comprovadas} comprovada${n.comprovadas === 1 ? '' : 's'} ao vivo, ${n.confirmadas} confirmada${n.confirmadas === 1 ? '' : 's'} pelo código)` : 'Nenhuma vulnerabilidade aberta'}, ${plural(n.suspeitas, 'suspeita', 'suspeitas')}.${n.aguardandoPublicacao ? ` ${fraseDasCorrecoes(n.aguardandoPublicacao)}.` : ''} ${s.conferido.pct}% do sistema conferido.`,
  );
  for (const a of s.avisos) out(`Aviso: ${a}`);
  out(`Foto do painel: ${p.arquivos.situacao}${o.abrir ? '' : ' (ao vivo: painel)'}`);
  return 0;
}
