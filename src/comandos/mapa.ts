// `ronda mapa [--area <área>] [--json]`: o que cada área do perfil expõe, por risco (src/mapa.ts). Só leitura:
// roda o `descobrir` de novo (o banco muda a cada conserto) e, se o banco local não responde, usa a última
// descoberta gravada, avisando. Sem --area: todas as áreas, o que nenhuma área cobre e as classes do projeto.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mapaDaArea, mapaDoProjeto, mapaEmTexto, projetoEmTexto, fatos } from '../mapa.ts';
import { carregarPerfil } from '../perfil-projeto.ts';
import { writeFileAtomic } from '../lock.ts';
import type { Descoberta } from '../descoberta.ts';
import type { Contexto } from '../contexto.ts';
import { ARQUIVO_DA_DESCOBERTA, descobrir } from './descobrir.ts';
import { UsageError } from './uso.ts';

/** A descoberta de agora (e grava); sem banco, a última gravada, com o aviso. */
export async function descobertaAtual(ctx: Contexto, ronda: string, avisar: (t: string) => void): Promise<Descoberta> {
  const arquivo = join(ctx.projeto.dadosDir, ARQUIVO_DA_DESCOBERTA);
  try {
    const d = await descobrir(ctx, ronda);
    writeFileAtomic(arquivo, `${JSON.stringify(d, null, 2)}\n`);
    return d;
  } catch (err) {
    if (!existsSync(arquivo)) throw err;
    const d = JSON.parse(readFileSync(arquivo, 'utf8')) as Descoberta;
    avisar(`AVISO: ${(err as Error).message}\nUsando a descoberta gravada em ${d.gerada_em} (${arquivo}).\n`);
    return d;
  }
}

export async function runMapa(ctx: Contexto, ronda: string, opts: { area?: string; json?: boolean }, out: (t: string) => void = console.log): Promise<number> {
  const perfil = carregarPerfil(ctx.projeto);
  const d = await descobertaAtual(ctx, ronda, out);
  if (opts.area) {
    const area = perfil.areas.find((a) => a.nome === opts.area);
    if (!area) throw new UsageError(`a área "${opts.area}" não está no perfil. As áreas: ${perfil.areas.map((a) => a.nome).join(', ')}.`);
    const m = mapaDaArea(area, d, perfil, fatos(d, perfil));
    if (opts.json) out(JSON.stringify(m, null, 2));
    else {
      out('Ronda: mapa (só leitura, triagem: o risco diz por onde começar, nunca o veredito)\n');
      for (const l of mapaEmTexto(m)) out(l);
    }
    return 0;
  }
  const p = mapaDoProjeto(d, perfil);
  if (opts.json) {
    out(JSON.stringify(p, null, 2));
    return 0;
  }
  out('Ronda: mapa do projeto inteiro (só leitura, triagem: o risco diz por onde começar, nunca o veredito)\n');
  for (const m of p.areas) {
    for (const l of mapaEmTexto(m)) out(l);
    out('');
  }
  for (const l of projetoEmTexto(p)) out(l);
  return 0;
}
