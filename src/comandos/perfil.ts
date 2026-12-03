// `ronda perfil conferir|ver`: o perfil do projeto (.ronda/perfil.json e .ronda/PERFIL.md).
//
//   conferir  a forma do perfil, o PERFIL.md, a coerência com o cenário e, no banco local (só leitura), que as
//             tabelas, colunas e funções que o perfil cita existem; e nas pastas, que as Edges existem
//   ver       o perfil em texto, para a pessoa aprovar
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { withReadOnly } from '../db.ts';
import { carregarPerfil, PERFIL_JSON, PERFIL_MD, PerfilInvalido, perfilComCenario, perfilEmTexto, problemasDoPerfilMd, type Perfil } from '../perfil-projeto.ts';
import { ConfigError } from '../projeto.ts';
import type { Contexto } from '../contexto.ts';

/** O que o banco tem, para conferir os nomes do perfil. */
export interface NomesDoBanco {
  /** "schema.tabela" → colunas */
  tabelas: Map<string, Set<string>>;
  /** "schema.funcao" */
  funcoes: Set<string>;
  buckets: Set<string> | null;
}

async function nomesDoBanco(ctx: Contexto, schemas: string[]): Promise<NomesDoBanco> {
  return withReadOnly(ctx.projeto.dbUrl, async (c) => {
    const cols = await c.query(
      `select n.nspname as s, cl.relname as t, a.attname as c
         from pg_class cl join pg_namespace n on n.oid = cl.relnamespace
         left join pg_attribute a on a.attrelid = cl.oid and a.attnum > 0 and not a.attisdropped
        where n.nspname = any($1::text[]) and cl.relkind in ('r', 'v', 'm', 'p', 'f') and not cl.relispartition
          and not exists (select 1 from pg_depend d where d.objid = cl.oid and d.deptype = 'e')`,
      [schemas],
    );
    const tabelas = new Map<string, Set<string>>();
    for (const r of cols.rows as Array<{ s: string; t: string; c: string | null }>) {
      const k = `${r.s}.${r.t}`;
      if (!tabelas.has(k)) tabelas.set(k, new Set());
      if (r.c) tabelas.get(k)!.add(r.c);
    }
    const fns = await c.query(`select n.nspname || '.' || p.proname as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = any($1::text[])`, [schemas]);
    const temStorage = (await c.query(`select to_regclass('storage.buckets') is not null as tem`)).rows[0]?.tem === true;
    const buckets = temStorage ? new Set((await c.query('select id from storage.buckets')).rows.map((r: { id: string }) => r.id)) : null;
    return { tabelas, funcoes: new Set(fns.rows.map((r: { f: string }) => r.f)), buckets };
  });
}

/** Os nomes do perfil que não existem no banco local nem nas pastas do projeto. */
export function perfilComOBanco(perfil: Perfil, banco: NomesDoBanco, edgeExiste: (nome: string) => boolean): string[] {
  const problemas: string[] = [];
  const schemas = perfil.dados.schemas;
  const acha = (tabela: string) => schemas.map((s) => banco.tabelas.get(`${s}.${tabela}`)).find(Boolean);
  const exigeTabela = (tabela: string, onde: string): Set<string> | undefined => {
    const cols = acha(tabela);
    if (!cols) problemas.push(`${onde}: a tabela ${tabela} não existe no banco local (schemas ${schemas.join(', ')}).`);
    return cols;
  };
  const exigeColuna = (cols: Set<string> | undefined, tabela: string, coluna: string, onde: string) => {
    if (cols && !cols.has(coluna)) problemas.push(`${onde}: a tabela ${tabela} não tem a coluna ${coluna}.`);
  };
  const e = perfil.empresa;
  const colsEmpresa = exigeTabela(e.tabela, 'empresa');
  exigeColuna(colsEmpresa, e.tabela, e.chave, 'empresa.chave');
  if (e.vinculo) {
    const v = e.vinculo;
    const cols = exigeTabela(v.tabela, 'empresa.vinculo');
    exigeColuna(cols, v.tabela, v.usuario, 'empresa.vinculo.usuario');
    exigeColuna(cols, v.tabela, v.empresa, 'empresa.vinculo.empresa');
    if (v.papel) exigeColuna(cols, v.tabela, v.papel, 'empresa.vinculo.papel');
  }
  for (const a of perfil.areas) {
    for (const t of a.tabelas) exigeTabela(t, `área ${a.nome}`);
    for (const f of a.funcoes) {
      if (!schemas.some((s) => banco.funcoes.has(`${s}.${f}`))) problemas.push(`área ${a.nome}: a função ${f} não existe no banco local.`);
    }
    for (const ed of a.edges) if (!edgeExiste(ed)) problemas.push(`área ${a.nome}: a Edge ${ed} não existe em supabase/functions/.`);
    for (const b of a.buckets) if (banco.buckets && !banco.buckets.has(b)) problemas.push(`área ${a.nome}: o bucket ${b} não existe no Storage local.`);
  }
  for (const s of perfil.sem_canario) exigeTabela(s.tabela, 'sem_canario');
  const nasAreas = new Set(perfil.areas.flatMap((a) => a.tabelas));
  for (const k of [...banco.tabelas.keys()].sort()) {
    const [schema, tabela] = k.split('.') as [string, string];
    if (schemas.includes(schema) && !nasAreas.has(tabela)) {
      problemas.push(`a tabela ${tabela} do banco não está em nenhuma área: toda tabela e view dos schemas do perfil entra numa área (a que não leva canário vai também para "sem_canario", com o motivo).`);
    }
  }
  for (const b of perfil.dados.buckets) if (banco.buckets && !banco.buckets.has(b)) problemas.push(`dados.buckets: o bucket ${b} não existe no Storage local.`);
  return problemas;
}

export interface ConferenciaDoPerfil {
  perfil?: Perfil;
  problemas: string[];
}

/** Confere tudo o que dá para conferir do perfil; nunca lança por problema do perfil, devolve a lista. */
export async function conferirPerfil(ctx: Contexto): Promise<ConferenciaDoPerfil> {
  const rondaDir = ctx.projeto.rondaDir;
  let perfil: Perfil;
  try {
    perfil = carregarPerfil(ctx.projeto);
  } catch (err) {
    if (err instanceof PerfilInvalido) return { problemas: err.problemas.map((p) => `${PERFIL_JSON}: ${p}`) };
    throw err;
  }
  const md = join(rondaDir, PERFIL_MD);
  const problemas = problemasDoPerfilMd(existsSync(md) ? readFileSync(md, 'utf8') : undefined);
  try {
    problemas.push(...perfilComCenario(perfil, ctx.cenario()));
  } catch (err) {
    if (!(err instanceof ConfigError)) throw err;
    problemas.push(err.message);
  }
  const banco = await nomesDoBanco(ctx, perfil.dados.schemas);
  const edges = join(ctx.projeto.raiz, 'supabase', 'functions');
  problemas.push(
    ...perfilComOBanco(perfil, banco, (nome) => {
      try {
        return statSync(join(edges, nome)).isDirectory();
      } catch {
        return false;
      }
    }),
  );
  return { perfil, problemas };
}

/** As linhas do resultado da conferência do perfil. */
export function linhasDaConferencia(r: ConferenciaDoPerfil): string[] {
  if (!r.problemas.length) return [`Perfil (${PERFIL_JSON} e ${PERFIL_MD}): ok.`];
  return [`Perfil com ${r.problemas.length} problema(s):`, ...r.problemas.map((p) => `  - ${p}`)];
}

export async function runPerfilConferir(ctx: Contexto, out: (t: string) => void = console.log): Promise<number> {
  const r = await conferirPerfil(ctx);
  for (const l of linhasDaConferencia(r)) out(l);
  return r.problemas.length ? 1 : 0;
}

export function runPerfilVer(ctx: Contexto, out: (t: string) => void = console.log): number {
  const perfil = carregarPerfil(ctx.projeto);
  const md = join(ctx.projeto.rondaDir, PERFIL_MD);
  out(`Perfil do projeto (${join(ctx.projeto.rondaDir, PERFIL_JSON)}):`);
  for (const l of perfilEmTexto(perfil, existsSync(md) ? readFileSync(md, 'utf8') : undefined)) out(l);
  return 0;
}
