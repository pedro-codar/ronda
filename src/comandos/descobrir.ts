// `ronda descobrir`: os fatos do projeto para o perfil (veja src/descoberta.ts). Só leitura: o banco numa
// transação READ ONLY, os arquivos do projeto só lidos. Grava o JSON em .ronda/dados/descoberta.json (fora do
// git do projeto) e imprime o resumo; com --json, imprime o JSON inteiro.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { withReadOnly } from '../db.ts';
import { coletarBanco, fatosDoConfig, lerGit, montarDescoberta, resumoDaDescoberta, schemasDoBanco, type Descoberta } from '../descoberta.ts';
import { writeFileAtomic } from '../lock.ts';
import type { Contexto } from '../contexto.ts';

export const ARQUIVO_DA_DESCOBERTA = 'descoberta.json';

export async function descobrir(ctx: Contexto, ronda: string): Promise<Descoberta> {
  const p = ctx.projeto;
  const configToml = readFileSync(join(p.raiz, 'supabase', 'config.toml'), 'utf8');
  const schemas = schemasDoBanco(fatosDoConfig(configToml).schemas);
  let banco;
  try {
    banco = await withReadOnly(p.dbUrl, (c) => coletarBanco(c, schemas));
  } catch (err) {
    const msg = (err as Error).message;
    throw new Error(`não consegui ler o banco local (${p.dbUrl.host}): ${msg}. O Supabase local do projeto está de pé?`);
  }
  return montarDescoberta({
    ronda,
    raiz: p.raiz,
    ...(p.projectId ? { projectId: p.projectId } : {}),
    portas: p.portas,
    configToml,
    banco,
    git: lerGit(p.raiz),
  });
}

export async function runDescobrir(ctx: Contexto, ronda: string, opts: { json?: boolean }, out: (t: string) => void = console.log): Promise<number> {
  const d = await descobrir(ctx, ronda);
  const arquivo = join(ctx.projeto.dadosDir, ARQUIVO_DA_DESCOBERTA);
  writeFileAtomic(arquivo, `${JSON.stringify(d, null, 2)}\n`);
  if (opts.json) out(JSON.stringify(d, null, 2));
  else for (const linha of resumoDaDescoberta(d, arquivo)) out(linha);
  return 0;
}
