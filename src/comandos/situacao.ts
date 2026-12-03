// `ronda situacao [--abrir]`: grava a página da situação em .ronda/dados/situacao.html (src/painel/) e diz, numa
// linha, como está. Só lê o perfil e os dados; `--abrir` abre a página no navegador da máquina.
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import type { Contexto } from '../contexto.ts';
import { writeFileAtomic } from '../lock.ts';
import { fichasDoCatalogo } from '../painel/catalogo.ts';
import { lerSituacao } from '../painel/dados.ts';
import { paginaDaSituacao, resposta } from '../painel/pagina.ts';

export const PAGINA = 'situacao.html';

/** Abre um arquivo local no navegador padrão. Sem navegador (CI, terminal remoto), o caminho já foi impresso. */
export function abrirNoNavegador(arquivo: string): void {
  const [cmd, args] =
    process.platform === 'win32'
      ? ['cmd', ['/c', 'start', '""', `"${arquivo}"`]]
      : process.platform === 'darwin'
        ? ['open', [arquivo]]
        : ['xdg-open', [arquivo]];
  try {
    spawn(cmd, args, { detached: true, stdio: 'ignore', windowsVerbatimArguments: true }).unref();
  } catch {
    // sem navegador
  }
}

export interface OpcoesDaSituacao {
  abrir?: boolean;
  /** A pasta catalogo/ do Ronda (para o nome, o conserto e o link de cada classe). */
  catalogo: string;
  /** A pasta .ronda do projeto, para as classes do catálogo do projeto. */
  catalogoDoProjeto?: string;
  versao?: string;
  agora?: Date;
  /** Quem abre a página (troca nos testes). */
  abrirCom?: (arquivo: string) => void;
}

export function runSituacao(ctx: { projeto: Pick<Contexto['projeto'], 'raiz' | 'rondaDir' | 'dadosDir'> }, opcoes: OpcoesDaSituacao, escrever: (t: string) => void = console.log): number {
  const situacao = lerSituacao(ctx.projeto, fichasDoCatalogo(opcoes.catalogo, opcoes.catalogoDoProjeto), opcoes.agora);
  const arquivo = join(ctx.projeto.dadosDir, PAGINA);
  // Atômico: várias pistas podem gravar a página ao mesmo tempo, e ninguém abre uma página pela metade.
  writeFileAtomic(arquivo, paginaDaSituacao(situacao, opcoes.versao));
  const r = resposta(situacao);
  escrever(`${r.titulo} ${r.detalhe}`);
  escrever(`Página: ${arquivo}${opcoes.abrir ? ' (abrindo no navegador)' : ' (para abrir: situacao --abrir)'}`);
  if (opcoes.abrir) (opcoes.abrirCom ?? abrirNoNavegador)(arquivo);
  return 0;
}
