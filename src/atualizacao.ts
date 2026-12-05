// A última leitura do ar (`ronda atualizar`, que o painel ao vivo roda por dentro): quando deu certo e, se a última
// tentativa falhou, por quê. Fica em .ronda/dados/atualizacao.json. O agenda.json da 1.6 não é lido.
import { join } from 'node:path';
import { readFileSettled, writeFileAtomic } from './lock.ts';

export type TipoDoErro = 'rede' | 'credencial' | 'sem-producao' | 'outro';

export interface ErroDaAtualizacao {
  /** A falha mais recente (ISO). */
  quando: string;
  tipo: TipoDoErro;
  /** Onde o git tentou ler ("GitHub", "GitLab"...), para a frase. */
  onde?: string;
  /** A linha do erro, sem segredo (para quem é técnico). */
  detalhe?: string;
}

export interface EstadoDaAtualizacao {
  versao: 1;
  ultima_execucao?: string;
  ultimo_sucesso?: string;
  /** Só enquanto a última tentativa falhou. */
  ultimo_erro?: ErroDaAtualizacao;
}

export const arquivoDaAtualizacao = (dadosDir: string): string => join(dadosDir, 'atualizacao.json');

export function lerAtualizacao(dadosDir: string): EstadoDaAtualizacao | undefined {
  try {
    const t = readFileSettled(arquivoDaAtualizacao(dadosDir));
    if (t === undefined) return undefined;
    const a = JSON.parse(t) as EstadoDaAtualizacao;
    return a && a.versao === 1 ? a : undefined;
  } catch {
    return undefined;
  }
}

export function gravarAtualizacao(dadosDir: string, a: EstadoDaAtualizacao): void {
  writeFileAtomic(arquivoDaAtualizacao(dadosDir), `${JSON.stringify(a, null, 2)}\n`);
}

/** O erro do git, em um tipo: o acesso pede login, não há conexão, ou outro. */
export function tipoDoErro(detalhe: string): Exclude<TipoDoErro, 'sem-producao'> {
  if (/authentication failed|could not read (username|password)|terminal prompts disabled|permission denied \(publickey|access denied|invalid username or password|repository not found|returned error: 40[13]|host key verification failed|could not read from remote repository/i.test(detalhe)) return 'credencial';
  if (/could not resolve|failed to connect|connection (timed out|refused|reset|closed)|network is unreachable|timed out|não respondeu|unable to access|ssl|tls|proxy|no route to host|temporary failure in name resolution/i.test(detalhe)) return 'rede';
  return 'outro';
}

/** "GitHub", "GitLab", "Bitbucket", "Azure DevOps", ou "repositório" (para "Não consegui ler o GitHub"). */
export function ondeDoRemoto(url: string | undefined): string {
  const u = (url ?? '').toLowerCase();
  if (u.includes('github')) return 'GitHub';
  if (u.includes('gitlab')) return 'GitLab';
  if (u.includes('bitbucket')) return 'Bitbucket';
  if (u.includes('dev.azure') || u.includes('visualstudio.com')) return 'Azure DevOps';
  return 'repositório';
}

/** A frase curta do erro, para o painel e para o terminal: uma frase só, e o que fazer quando há o que fazer. */
export function fraseDoErro(e: Pick<ErroDaAtualizacao, 'tipo' | 'onde' | 'detalhe'>): string {
  const onde = e.onde ?? 'repositório';
  switch (e.tipo) {
    case 'credencial':
      return `Não consegui ler o ${onde}: o acesso pede login. Peça ao Claude “confere o acesso do git ao repositório”.`;
    case 'rede':
      return `Não consegui ler o ${onde}: sem conexão.`;
    case 'sem-producao':
      return `Não acompanha o que está no ar: ${e.detalhe ?? 'não achei o repositório remoto'}.`;
    default:
      return `Não consegui ler o ${onde}.`;
  }
}

/** O erro que vale agora: o da última tentativa, se ela veio depois do último sucesso. */
export function erroAtual(a: EstadoDaAtualizacao | undefined): ErroDaAtualizacao | undefined {
  const e = a?.ultimo_erro;
  if (!e) return undefined;
  return !a.ultimo_sucesso || e.quando >= a.ultimo_sucesso ? e : undefined;
}
