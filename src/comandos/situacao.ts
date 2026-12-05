// `ronda situacao [--abrir]`: grava e abre o painel (.ronda/dados/situacao.html).
import { spawn } from 'node:child_process';
import { writeFileAtomic } from '../lock.ts';
import { lerSituacao, type Situacao } from '../painel/dados.ts';
import { paginaDaSituacao } from '../painel/pagina.ts';
import { plural, projetoDe, type Projeto, type Saida } from './comum.ts';

/** Abre um arquivo local no navegador padrão. Sem navegador (CI, terminal remoto), o caminho já foi impresso. */
export function abrirNoNavegador(arquivo: string): void {
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', `"${arquivo}"`]] : process.platform === 'darwin' ? ['open', [arquivo]] : ['xdg-open', [arquivo]];
  try {
    spawn(cmd, args, { detached: true, stdio: 'ignore', windowsVerbatimArguments: true }).unref();
  } catch {
    // sem navegador
  }
}

export interface OpcoesDaSituacao {
  abrir?: boolean;
  versao?: string;
  agora?: Date;
  semGit?: boolean;
  abrirCom?: (arquivo: string) => void;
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
    `${n.vulnerabilidades ? plural(n.vulnerabilidades, 'vulnerabilidade comprovada', 'vulnerabilidades comprovadas') : 'Nenhuma vulnerabilidade comprovada aberta'}, ${plural(n.suspeitas, 'suspeita', 'suspeitas')}, ${plural(n.aguardandoPublicacao, 'corrigida aguardando', 'corrigidas aguardando')} publicação. ${s.conferido.pct}% do sistema conferido.`,
  );
  for (const a of s.avisos) out(`Aviso: ${a}`);
  out(`Painel: ${p.arquivos.situacao}${o.abrir ? ' (abrindo no navegador)' : ' (para abrir: situacao --abrir)'}`);
  if (o.abrir) (o.abrirCom ?? abrirNoNavegador)(p.arquivos.situacao);
  return 0;
}
