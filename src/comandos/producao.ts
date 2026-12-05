// `ronda producao [atualizar|ver|descobrir]`: o que está no ar. É o primeiro passo de todo /ronda.
//
//   atualizar (o padrão) descobre a branch de produção na primeira vez (sem perguntar nada), faz o fetch dela, tira
//             o código de <remoto>/<branch> para .ronda/dados/producao/codigo e, se a produção andou desde a última
//             leitura, lê o código de novo e diz quais áreas ficaram desatualizadas. Com o Supabase CLI já ligado ao
//             projeto, diz também as migrations da produção que o projeto no ar ainda não tem.
//   ver       o que foi lido da última vez, sem buscar nada
//   descobrir refaz a descoberta da branch de produção (o deploy mudou) e atualiza
import { existsSync } from 'node:fs';
import { inspecoesDasAreas, lerMapa } from '../areas.ts';
import { areasDesatualizadas, fraseDoAr, gravarCodigoLido, lerCodigoLido, lerProducao, migrationsForaDoAr, prepararCodigo, type CodigoLido, type OpcoesDoCodigo } from '../producao.ts';
import { lerJson, pastasDoRapido } from '../rapido/de-fora.ts';
import type { Leitura } from '../rapido/leitura.ts';
import { abrirRaiz, lerEGravar } from './rapido.ts';
import { UsageError } from './uso.ts';

export interface OpcoesDaProducao {
  ronda: string;
  agora?: Date;
  /** Nos testes: o git e o fetch. */
  codigo?: Pick<OpcoesDoCodigo, 'git' | 'fetch'>;
  /** Nos testes: o `supabase migration list --linked`. */
  supabase?: (args: string[]) => string;
}

function linhasDoCodigo(c: CodigoLido, rondaDir: string): string[] {
  const out = [fraseDoAr(c)];
  if (c.origem === 'producao') {
    out.push(`Como o Ronda sabe: ${c.evidencia}.`);
    const p = lerProducao(rondaDir);
    if (p?.outras?.length) out.push(`Outras pistas de deploy: ${p.outras.join('; ')}.`);
    out.push(`O código lido está em ${c.pasta} (a pasta de trabalho não entra: mudança não enviada não é o que está no ar).`);
  }
  return out;
}

export function runProducao(projeto: string | undefined, sub: string | undefined, opcoes: OpcoesDaProducao, out: (t: string) => void): number {
  const r = abrirRaiz(projeto);
  if (sub === 'ver') {
    const c = lerCodigoLido(r.dadosDir);
    if (!c) {
      out('O Ronda ainda não leu o que está no ar: rode "producao".');
      return 0;
    }
    for (const l of linhasDoCodigo(c, r.rondaDir)) out(l);
    out(`Lido em ${c.lido_em}.`);
    return 0;
  }
  if (sub !== undefined && sub !== 'atualizar' && sub !== 'descobrir') throw new UsageError('use: producao [atualizar] | producao ver | producao descobrir.');

  const c = prepararCodigo(r, { ...(opcoes.codigo ?? {}), fetch: opcoes.codigo?.fetch ?? 'sempre', ...(opcoes.agora ? { agora: opcoes.agora } : {}), descobrirDeNovo: sub === 'descobrir' });
  for (const l of linhasDoCodigo(c, r.rondaDir)) out(l);

  // A leitura do código gravada é de outra versão: lê de novo (as pistas passam a ser as do que está no ar).
  const gravada = lerJson<Leitura>(pastasDoRapido(r.rondaDir).leitura);
  if (gravada && (gravada.codigo?.commit ?? '') !== (c.commit ?? '')) {
    const l = lerEGravar(r, opcoes.ronda, undefined, opcoes.agora, c);
    out(`${c.anterior ? `A produção andou desde a última leitura: de ${c.anterior.curto} para ${c.curto}.` : 'A leitura do código foi refeita com o que está no ar.'} Li de novo: ${l.suspeitas.length} pistas no código.`);
  }

  const mapa = lerMapa(r.dadosDir);
  if (mapa && c.origem === 'producao') {
    const velhas = areasDesatualizadas(r.raiz, mapa.areas, inspecoesDasAreas(r.dadosDir), c, opcoes.codigo?.git ? { git: opcoes.codigo.git } : {});
    if (velhas.size) {
      out(`ÁREAS DESATUALIZADAS (${velhas.size}): o código delas mudou no que está no ar depois que foram olhadas. O painel as marca; diga à pessoa e ofereça olhar de novo.`);
      for (const [nome, arquivos] of velhas) out(`  ${mapa.areas.find((a) => a.nome === nome)?.titulo ?? nome} [${nome}]: ${arquivos.slice(0, 6).join(', ')}${arquivos.length > 6 ? ', ...' : ''}`);
    }
  }

  if (c.origem === 'producao' && existsSync(c.pasta)) {
    const faltam = migrationsForaDoAr(r.raiz, c.pasta, opcoes.supabase);
    if (faltam !== undefined) {
      gravarCodigoLido(r.dadosDir, { ...c, migrations_fora_do_ar: { conferido_em: (opcoes.agora ?? new Date()).toISOString(), faltam } });
      out(faltam.length ? `MIGRATIONS FORA DO AR (${faltam.length}): a branch ${c.branch} tem ${faltam.join(', ')}, que o projeto no ar ainda não aplicou (o Supabase CLI ligado disse). Diga à pessoa.` : 'O Supabase CLI ligado diz que o projeto no ar tem todas as migrations da branch de produção.');
    }
  }
  return 0;
}
