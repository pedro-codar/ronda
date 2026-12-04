// `ronda mapa [--area <área>] [--json]`: o que cada área do perfil expõe, por risco (src/mapa.ts). Só leitura:
// roda o `descobrir` de novo (o banco muda a cada conserto) e, se o banco local não responde, usa a última
// descoberta gravada, avisando. Sem --area: todas as áreas, o que nenhuma área cobre e as classes do projeto.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { lerCatalogo } from '../catalogo.ts';
import { classesDoProjetoNoMapa, mapaDaArea, mapaDoProjeto, mapaEmTexto, marcarClassesDoProjeto, projetoEmTexto, fatos, type ClasseDoProjetoNoMapa } from '../mapa.ts';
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

/** As linhas do catálogo do projeto no fim do mapa: cada classe e onde ela vale. */
function catalogoEmTexto(classes: readonly ClasseDoProjetoNoMapa[], problemas: readonly string[]): string[] {
  if (!classes.length && !problemas.length) return [];
  const out = ['', `O catálogo do projeto (.ronda/catalogo/, ${classes.length} classe(s); leia com "catalogo ver <classe>" e teste junto com as do Ronda):`];
  for (const c of classes) out.push(`   ${c.id}: ${c.titulo}${c.tipos.length ? ` (marcada nos objetos: ${[...new Set(c.tipos)].join(', ')}${c.sinal ? `, com o sinal /${c.sinal.source}/` : ''})` : ' (sem "tipos:": vale olhar em toda área)'}`);
  for (const p of problemas) out.push(`   AVISO: ${p}`);
  return out;
}

export async function runMapa(ctx: Contexto, ronda: string, opts: { area?: string; json?: boolean; catalogo?: string }, out: (t: string) => void = console.log): Promise<number> {
  const perfil = carregarPerfil(ctx.projeto);
  const d = await descobertaAtual(ctx, ronda, out);
  const catalogo = opts.catalogo ? lerCatalogo(opts.catalogo, (ctx.lab?.dev ?? ctx.projeto).rondaDir) : undefined;
  const doCatalogo = classesDoProjetoNoMapa(catalogo?.classes.filter((c) => c.camada === 'projeto') ?? []);
  const problemas = [...(catalogo?.problemas ?? []), ...doCatalogo.problemas];
  const doProjeto = new Set(doCatalogo.classes.map((c) => c.id));
  if (opts.area) {
    const area = perfil.areas.find((a) => a.nome === opts.area);
    if (!area) throw new UsageError(`a área "${opts.area}" não está no perfil. As áreas: ${perfil.areas.map((a) => a.nome).join(', ')}.`);
    const m = mapaDaArea(area, d, perfil, fatos(d, perfil));
    marcarClassesDoProjeto(m.itens, doCatalogo.classes, d);
    if (opts.json) out(JSON.stringify(m, null, 2));
    else {
      out('Ronda: mapa (só leitura, triagem: o risco diz por onde começar, nunca o veredito)\n');
      for (const l of mapaEmTexto(m, doProjeto)) out(l);
      for (const l of catalogoEmTexto(doCatalogo.classes, problemas)) out(l);
    }
    return 0;
  }
  const p = mapaDoProjeto(d, perfil);
  for (const m of p.areas) marcarClassesDoProjeto(m.itens, doCatalogo.classes, d);
  marcarClassesDoProjeto(p.sem_area, doCatalogo.classes, d);
  if (opts.json) {
    out(JSON.stringify(p, null, 2));
    return 0;
  }
  out('Ronda: mapa do projeto inteiro (só leitura, triagem: o risco diz por onde começar, nunca o veredito)\n');
  for (const m of p.areas) {
    for (const l of mapaEmTexto(m, doProjeto)) out(l);
    out('');
  }
  for (const l of projetoEmTexto(p, doProjeto)) out(l);
  for (const l of catalogoEmTexto(doCatalogo.classes, problemas)) out(l);
  return 0;
}
