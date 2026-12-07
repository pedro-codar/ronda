// `ronda producao [atualizar|ver|descobrir]`: o que está no ar. É o primeiro passo de toda rodada.
//
//   atualizar (o padrão) descobre a branch de produção na primeira vez (sem perguntar nada), faz o fetch dela, tira
//             o código de <remoto>/<branch> para .ronda/dados/producao/codigo e, se a produção andou desde a última
//             inspeção de uma área, diz quais áreas ficaram desatualizadas (pelas partes de cada uma). Liga a
//             correção dos achados abertos que um commit marca com "Ronda: F-NNN" (src/marca.ts).
//   ver       o que foi lido da última vez, sem buscar nada
//   descobrir refaz a descoberta da branch de produção (o deploy mudou) e atualiza
import { loadInspections } from '../achados.ts';
import { fraseDaRetomada, lerCobertura, lerRodada } from '../cobertura.ts';
import { withLock } from '../lock.ts';
import { fraseDaLigacao, ligarCorrecoesPelaMarca } from '../marca.ts';
import { areasDesatualizadas, fraseDoAr, lerCodigoLido, lerProducao, prepararCodigo, type AreaParaConferir, type CodigoLido, type OpcoesDoCodigo } from '../producao.ts';
import type { Partes } from '../partes.ts';
import { lerPartesSe } from '../partes.ts';
import { arquivosDoEstado, projetoDe, UsageError, type Saida } from './comum.ts';

export interface OpcoesDaProducao {
  agora?: Date;
  /** Nos testes: o git e o fetch. */
  codigo?: Pick<OpcoesDoCodigo, 'git' | 'fetch'>;
}

function linhasDoCodigo(c: CodigoLido, rondaDir: string): string[] {
  const out = [fraseDoAr(c)];
  if (c.origem === 'producao') {
    out.push(`Como o Ronda sabe: ${c.evidencia}.`);
    const p = lerProducao(rondaDir);
    if (p?.outras?.length) out.push(`Outras pistas de deploy: ${p.outras.join('; ')}.`);
    out.push(`O código do que está no ar está em ${c.pasta}: leia dali, não da pasta de trabalho (mudança não enviada não está no ar).`);
  }
  return out;
}

/** As áreas, com os caminhos e os nomes das partes de cada uma. */
export function areasParaConferir(partes: Partes): AreaParaConferir[] {
  return partes.areas.map((a) => {
    const minhas = partes.partes.filter((p) => p.area === a.nome);
    return { nome: a.nome, caminhos: minhas.flatMap((p) => p.onde ?? []), nomes: minhas.map((p) => p.nome) };
  });
}

/** A versão (commit inteiro) em que cada área foi inspecionada pela última vez. */
export function versoesInspecionadas(inspecoesDir: string): Map<string, { commit?: string }> {
  const out = new Map<string, { commit?: string }>();
  for (const i of loadInspections(inspecoesDir)) out.set(i.area, i.commit ? { commit: i.commit } : {});
  return out;
}

export function runProducao(pasta: string | undefined, sub: string | undefined, opcoes: OpcoesDaProducao, out: Saida): number {
  const p = projetoDe(pasta, { criarDados: true });
  if (sub === 'ver') {
    const c = lerCodigoLido(p.dadosDir);
    if (!c) {
      out('O Ronda ainda não leu o que está no ar: rode "producao".');
      return 0;
    }
    for (const l of linhasDoCodigo(c, p.rondaDir)) out(l);
    out(`Lido em ${c.lido_em}.`);
    return 0;
  }
  if (sub !== undefined && sub !== 'atualizar' && sub !== 'descobrir') throw new UsageError('use: producao [atualizar] | producao ver | producao descobrir.');

  // A mesma trava da atualização automática: as duas tiram o código do ar para a mesma pasta.
  const c = withLock('producao', () => prepararCodigo(p, { ...(opcoes.codigo ?? {}), fetch: opcoes.codigo?.fetch ?? 'sempre', ...(opcoes.agora ? { agora: opcoes.agora } : {}), descobrirDeNovo: sub === 'descobrir' }), { dir: p.arquivos.travas, what: 'ronda producao' });
  for (const l of linhasDoCodigo(c, p.rondaDir)) out(l);

  // O conserto feito em outra sessão: o commit com a marca "Ronda: F-NNN" liga a correção sozinho.
  const ligadas = ligarCorrecoesPelaMarca({ raiz: p.raiz, files: arquivosDoEstado(p) }, { ...(opcoes.agora ? { agora: opcoes.agora } : {}), ...(opcoes.codigo?.git ? { git: opcoes.codigo.git } : {}) });
  for (const l of ligadas) out(fraseDaLigacao(l));

  const { partes } = lerPartesSe(p.arquivos.partes);
  // O /ronda que começa com uma rodada aberta pela metade retoma aquela área.
  const aberta = lerRodada(p.arquivos.rodada);
  if (partes && aberta) out(fraseDaRetomada(aberta, partes, lerCobertura(p.arquivos.cobertura)).linha);
  if (partes && c.origem === 'producao') {
    const velhas = areasDesatualizadas(p.raiz, areasParaConferir(partes), versoesInspecionadas(p.arquivos.inspecoes), c, opcoes.codigo?.git ? { git: opcoes.codigo.git } : {});
    if (velhas.size) {
      out(`ÁREAS DESATUALIZADAS (${velhas.size}): o código delas mudou no que está no ar depois da última inspeção. O painel as marca; diga à pessoa numa linha e ofereça olhar de novo.`);
      for (const [nome, arquivos] of velhas) out(`  ${partes.areas.find((a) => a.nome === nome)?.titulo ?? nome} [${nome}]: ${arquivos.slice(0, 6).join(', ')}${arquivos.length > 6 ? ', ...' : ''}`);
    }
  }
  return 0;
}
