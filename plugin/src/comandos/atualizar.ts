// `ronda atualizar`: o painel acompanhando o que está no ar, sem IA. O git fetch da branch de produção (o mesmo do
// `ronda producao`) e o painel de novo, com as áreas e as partes que mudaram no ar, as correções que chegaram ao ar
// e o sistema conferido recalculados. Nada de inspeção, nada fora de .ronda/dados. Liga a correção dos achados
// abertos que um commit marca com "Ronda: F-NNN" (src/marca.ts) e diz o que ligou; fora isso, calado quando dá
// certo. Quando o fetch falha, não apaga nada: anota o erro em atualizacao.json, e o painel mostra. O painel ao vivo roda este
// comando por dentro.
import { existsSync, mkdirSync } from 'node:fs';
import { erroAtual, fraseDoErro, gravarAtualizacao, lerAtualizacao, ondeDoRemoto, tipoDoErro, type ErroDaAtualizacao } from '../atualizacao.ts';
import { LockTimeoutError, withLock } from '../lock.ts';
import { fraseDaLigacao, ligarCorrecoesPelaMarca, type Ligacao } from '../marca.ts';
import { gitDe, gravarCodigoLido, lerCodigoLido, lerProducao, prepararCodigo, type CodigoLido, type OpcoesDoCodigo } from '../producao.ts';
import { ConfigError } from '../projeto.ts';
import { gravarPainel } from '../painel/arquivo.ts';
import { arquivosDoEstado, projetoDe, type Projeto, type Saida } from './comum.ts';

/** O projeto precisa ter sido inspecionado: sem .ronda/, não há painel para acompanhar. */
export function projetoInspecionado(pasta: string | undefined): Projeto {
  const p = projetoDe(pasta);
  if (!existsSync(p.rondaDir)) throw new ConfigError('O Ronda ainda não inspecionou este projeto (não há .ronda/): não há painel para atualizar.');
  mkdirSync(p.dadosDir, { recursive: true });
  return p;
}

export interface OpcoesDaAtualizacao {
  agora?: Date;
  versao?: string;
  /** Nos testes: o git e o fetch. */
  codigo?: Pick<OpcoesDoCodigo, 'git' | 'fetch'>;
  semGit?: boolean;
  /** Quanto esperar pela trava (outra atualização ou `ronda producao` rodando). */
  esperaMs?: number;
}

/** O que deu errado na leitura do ar, ou nada. */
function erroDaLeitura(p: Projeto, c: CodigoLido, agora: Date, git: OpcoesDoCodigo['git']): ErroDaAtualizacao | undefined {
  if (c.fetch === 'falhou') {
    const remoto = c.remoto ?? lerProducao(p.rondaDir)?.remoto ?? 'origin';
    let url: string | undefined;
    try {
      url = (git ?? gitDe(p.raiz))(['remote', 'get-url', remoto]);
    } catch {
      // sem o endereço: "o repositório"
    }
    const detalhe = c.fetch_erro ?? 'o git fetch falhou';
    return { quando: agora.toISOString(), tipo: tipoDoErro(detalhe), onde: ondeDoRemoto(url), detalhe };
  }
  if (c.origem === 'pasta') return { quando: agora.toISOString(), tipo: 'sem-producao', detalhe: c.motivo ?? 'não achei o repositório remoto' };
  return undefined;
}

export function runAtualizar(pasta: string | undefined, o: OpcoesDaAtualizacao, out: Saida, err: Saida = out): number {
  const p = projetoInspecionado(pasta);
  const agora = o.agora ?? new Date();
  let erro: ErroDaAtualizacao | undefined;
  let ligadas: Ligacao[] = [];
  try {
    withLock(
      'producao',
      () => {
        const antes = lerCodigoLido(p.dadosDir);
        const c = prepararCodigo(p, { ...(o.codigo ?? {}), fetch: o.codigo?.fetch ?? 'sempre', agora, gravarDescoberta: false });
        // O fetch falhou e nem a versão de antes ficou à mão: volta o que se tinha lido (nada se apaga).
        if (c.origem === 'pasta' && antes?.origem === 'producao') gravarCodigoLido(p.dadosDir, { ...antes, fetch: 'falhou', ...(c.fetch_erro ? { fetch_erro: c.fetch_erro } : {}) });
        erro = erroDaLeitura(p, c, agora, o.codigo?.git);
        // O conserto feito em outra sessão: o commit com a marca "Ronda: F-NNN" liga a correção sozinho.
        ligadas = ligarCorrecoesPelaMarca({ raiz: p.raiz, files: arquivosDoEstado(p) }, { agora, ...(o.codigo?.git ? { git: o.codigo.git } : {}) });
        const { ultimo_erro: _velho, ...resto } = lerAtualizacao(p.dadosDir) ?? { versao: 1 as const };
        gravarAtualizacao(p.dadosDir, { ...resto, versao: 1, ultima_execucao: agora.toISOString(), ...(erro ? { ultimo_erro: erro } : { ultimo_sucesso: agora.toISOString() }) });
        gravarPainel(p, { agora, ...(o.versao ? { versao: o.versao } : {}), ...(o.semGit ? { semGit: true } : {}) });
      },
      { dir: p.arquivos.travas, what: 'ronda atualizar', ...(o.esperaMs !== undefined ? { waitMs: o.esperaMs } : {}) },
    );
  } catch (e) {
    // Outra atualização (ou um `ronda producao`) está lendo o ar agora: ela atualiza o painel. Vale o que ela deixar.
    if (e instanceof LockTimeoutError) erro = erroAtual(lerAtualizacao(p.dadosDir));
    else throw e;
  }
  for (const l of ligadas) out(fraseDaLigacao(l));
  if (!erro) return 0;
  err(fraseDoErro(erro));
  return 1;
}
