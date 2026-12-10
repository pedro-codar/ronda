// `ronda situacao` e `ronda painel`: o painel em arquivo (.ronda/dados/situacao.html, src/painel/arquivo.ts). Os dois
// gravam o arquivo e dizem o placar; o `painel` (e o `situacao --abrir`) também o abre no navegador desta máquina. O
// painel ao vivo (`painel --ao-vivo`, src/painel/servidor.ts) é outro caminho, para acompanhar uma inspeção.
import { gravarCopiaParaEnviar, gravarPainel } from '../painel/arquivo.ts';
import { fraseDasCorrecoes, RECARGA_DO_ARQUIVO_S } from '../painel/pagina.ts';
import { plural, projetoDe, type Saida } from './comum.ts';

export interface OpcoesDaSituacao {
  /** Abrir o arquivo no navegador desta máquina, depois de gravar (o `painel` e o `situacao --abrir`). */
  abrir?: boolean;
  /** Não abrir o navegador (--sem-abrir ou RONDA_SEM_ABRIR=1): grava e diz onde está. */
  semAbrir?: boolean;
  /** Gravar também a cópia para enviar: um arquivo só, com as três abas dentro, para quem não está nesta máquina. */
  paraEnviar?: boolean;
  /** Como abrir (nos testes; por padrão, o navegador padrão da máquina). */
  abridor?: (arquivo: string) => void;
  versao?: string;
  agora?: Date;
  semGit?: boolean;
}

export function runSituacao(pasta: string | undefined, o: OpcoesDaSituacao, out: Saida): number {
  const p = projetoDe(pasta, { criarDados: true });
  const s = gravarPainel(p, { ...(o.versao ? { versao: o.versao } : {}), ...(o.agora ? { agora: o.agora } : {}), ...(o.semGit ? { semGit: true } : {}) });
  const n = s.numeros;
  out(
    `${n.vulnerabilidades ? `${plural(n.vulnerabilidades, 'vulnerabilidade aberta', 'vulnerabilidades abertas')} (${n.comprovadas} comprovada${n.comprovadas === 1 ? '' : 's'} ao vivo, ${n.confirmadas} confirmada${n.confirmadas === 1 ? '' : 's'} pelo código)` : 'Nenhuma vulnerabilidade aberta'}, ${plural(n.suspeitas, 'suspeita', 'suspeitas')}.${n.aguardandoPublicacao ? ` ${fraseDasCorrecoes(n.aguardandoPublicacao)}.` : ''} ${s.conferido.pct}% do sistema conferido.`,
  );
  for (const a of s.avisos) out(`Aviso: ${a}`);
  const minutos = RECARGA_DO_ARQUIVO_S / 60;
  if (o.paraEnviar) out(`Cópia para enviar (um arquivo só, com as três abas; não se atualiza sozinha): ${gravarCopiaParaEnviar(p, s, o.versao)}`);
  if (!o.abrir) {
    out(`Painel gravado: ${p.arquivos.situacao} (para abrir no navegador: painel)`);
    if (!o.paraEnviar) out('Cada aba do painel é um arquivo desta pasta, e os três andam juntos. Para entregar a quem não está nesta máquina: situacao --para-enviar.');
    return 0;
  }
  out(`Painel: ${p.arquivos.situacao}`);
  if (o.semAbrir) out('Gravei o painel e não abri o navegador nesta máquina (--sem-abrir).');
  else {
    o.abridor?.(p.arquivos.situacao);
    out('Abri o painel no navegador desta máquina.');
  }
  out(`${o.semAbrir ? 'Quem abrir o arquivo pode deixar a aba aberta' : 'Pode deixar a aba aberta'}: a página se recarrega sozinha a cada ${minutos} minutos, e o Ronda regrava o arquivo no fim de cada comando que muda o que ela mostra. Para acompanhar uma inspeção ao vivo: painel --ao-vivo.`);
  return 0;
}
