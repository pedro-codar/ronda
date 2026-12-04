// `ronda descobrir`: junta os fatos que o Claude precisa para escrever o perfil do projeto. Só leitura: o banco
// abre numa transação READ ONLY (a trava de db.ts), e os arquivos do projeto só são lidos. Daqui sai FATO
// (o que existe, o que aponta para o quê, quem tem permissão de quê), nunca veredito: dizer se algo é furo é
// trabalho da inspeção, com prova.
//
// A coleta do banco devolve as linhas cruas; o resto (a empresa candidata, o vínculo, os papéis, as Edges e
// as pastas do app) é calculado por funções puras, testadas sem banco.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import type pg from 'pg';
import { hostsDaEdge, hostsNoCodigo } from './servicos-de-fora.ts';
import { parseToml, type TomlComListas, type TomlValue } from './toml.ts';

// ---------------------------------------------------------------------------------------------------------
// O formato

export interface Coluna {
  nome: string;
  tipo: string;
  obrigatoria: boolean;
  padrao: string | null;
  /** Coluna gerada pelo banco (identity ou generated): não se escreve nela. */
  gerada: boolean;
  /** Os valores aceitos, quando o tipo é um enum. */
  valores?: string[];
}

export interface ChaveEstrangeira {
  colunas: string[];
  /** "schema.tabela" */
  referencia: string;
  colunas_ref: string[];
  ao_apagar: string;
}

export interface Tabela {
  nome: string;
  schema: string;
  tipo: 'tabela' | 'view' | 'view materializada' | 'tabela particionada' | 'tabela estrangeira';
  rls: boolean;
  rls_forcado: boolean;
  /** Só em view: roda com a permissão de quem consulta (security_invoker). */
  security_invoker?: boolean;
  colunas: Coluna[];
  chave_primaria: string[];
  chaves_estrangeiras: ChaveEstrangeira[];
  unicos: string[][];
  checks: Array<{ nome: string; definicao: string }>;
  /** O que cada papel do Supabase pode fazer na tabela pelo GRANT (a policy decide as linhas). */
  grants: { anon: string[]; authenticated: string[] };
  policies: string[];
}

export interface Policy {
  schema: string;
  tabela: string;
  nome: string;
  comando: string;
  papeis: string[];
  permissiva: boolean;
  using: string | null;
  with_check: string | null;
}

export interface Funcao {
  nome: string;
  schema: string;
  argumentos: string;
  retorno: string;
  linguagem: string;
  tipo: 'função' | 'procedure';
  security_definer: boolean;
  volatilidade: 'immutable' | 'stable' | 'volatile';
  /** As linhas `set` da função (ex.: search_path=''). */
  config: string[];
  executa: { anon: boolean; authenticated: boolean };
  corpo: string;
  corpo_cortado: boolean;
}

export interface Gatilho {
  tabela: string;
  nome: string;
  funcao: string;
  definicao: string;
}

export interface Bucket {
  id: string;
  publico: boolean;
  limite_bytes: number | null;
  tipos_aceitos: string[] | null;
}

export interface Candidata {
  tabela: string;
  chave: string;
  /** O nome de coluna que mais aparece nas chaves estrangeiras que apontam para ela. */
  coluna: string;
  referenciada_por: Array<{ tabela: string; coluna: string }>;
  /** Tabelas que têm uma coluna com o mesmo nome, sem chave estrangeira declarada. */
  coluna_sem_fk: string[];
  /** Tabelas que chegam a ela por uma cadeia de chaves estrangeiras (ex.: c → b → empresa). */
  por_cadeia: Array<{ tabela: string; caminho: string[] }>;
  /** Tabelas (não views) que não chegam a ela de jeito nenhum. */
  sem_ligacao: string[];
  /** Ela mesma aponta para outra tabela do projeto (não é raiz). */
  aponta_para: string[];
  pontos: number;
}

export interface ColunaRestrita {
  coluna: string;
  valores: string[];
  /** De onde vieram os valores: o enum ou o CHECK. */
  fonte: string;
}

export interface Vinculo {
  tabela: string;
  /** A coluna que aponta para auth.users (ou para a tabela de perfis do usuário). */
  usuario: string;
  usuario_ref: string;
  /** A coluna que aponta para a empresa candidata. */
  empresa: string;
  /** Colunas com valores fechados (enum ou CHECK): a candidata a papel vem primeiro. */
  colunas_restritas: ColunaRestrita[];
  /** A chave do vínculo é o usuário sozinho: cada usuário fica em uma empresa só. */
  uma_empresa_por_usuario: boolean;
  /** A coluna que guarda o papel: a restrita com nome de papel, ou uma de texto livre chamada papel, role, cargo... */
  coluna_papel?: string;
  /** O par (usuário, empresa) é único: cada usuário tem uma linha por empresa, a forma de um vínculo de verdade. */
  par_unico: boolean;
}

export interface UsoDoJwt {
  objeto: string;
  tipo: 'policy' | 'função';
  /** ex.: user_metadata.org_id, app_metadata.role, jwt.role */
  campos: string[];
}

export interface Edge {
  nome: string;
  /** Pasta que começa com "_": código compartilhado, não é uma função publicada. */
  compartilhada: boolean;
  arquivos: string[];
  /** Os nomes das variáveis de ambiente que o código lê (nunca os valores). */
  variaveis: string[];
  /** Os hosts de fora que aparecem no código, fora os imports. */
  hosts: string[];
  /** Os pacotes importados (npm:, jsr:, esm.sh, deno.land). */
  pacotes: string[];
  tabelas: string[];
  rpcs: string[];
  /** O código lê a chave de serviço (variável com SERVICE_ROLE no nome). */
  usa_chave_de_servico: boolean;
  /** O código pergunta ao Auth quem chamou (getUser / getClaims). */
  pergunta_quem_chamou: boolean;
  /** Do config.toml ([functions.<nome>] verify_jwt); sem a linha, o padrão do Supabase é true. */
  verify_jwt: boolean;
  /** O código conta (select com count) e depois insere: o desenho que a corrida fura. Só quando é verdade. */
  conta_e_insere?: true;
}

export interface PastaDoApp {
  pasta: string;
  arquivos: number;
  exemplos: string[];
  tabelas: string[];
  rpcs: string[];
  edges: string[];
  buckets: string[];
  /** Nomes de variável de ambiente com SUPABASE ou SERVICE_ROLE (nunca os valores). */
  variaveis: string[];
  /** Os canais do Realtime que o código abre, como o nome é montado (ex.: "org:${orgId} (privado)"). */
  canais?: string[];
  /** As tabelas que o código assina pelo Realtime (postgres_changes). */
  tempo_real?: string[];
}

export interface Git {
  repositorio: boolean;
  branch_atual?: string;
  /** A branch para onde aponta origin/HEAD, quando o remoto foi clonado. */
  branch_padrao?: string;
  branches: string[];
  /** Host e caminho de cada remoto, sem usuário nem senha. */
  remotos: Array<{ nome: string; endereco: string }>;
  tags: { quantas: number; ultima?: string };
}

export interface Descoberta {
  ronda: string;
  gerada_em: string;
  projeto: {
    raiz: string;
    project_id?: string;
    portas: { api: number; db: number; email: number; studio?: number };
    servicos: Record<string, boolean>;
    schemas_da_api: string[];
    auth: Record<string, TomlValue | TomlValue[]>;
    buckets_no_config: string[];
    migrations: { pasta: string; quantas: number; primeira?: string; ultima?: string };
    seed: boolean;
  };
  git: Git;
  banco: {
    schemas: string[];
    tabelas: Tabela[];
    policies: Policy[];
    funcoes: Funcao[];
    gatilhos: Gatilho[];
    /** null: o projeto não tem o Storage. */
    buckets: Bucket[] | null;
    realtime: string[];
    agendador: Array<{ nome: string; agenda: string; comando: string }> | null;
    /** As colunas de auth.users e auth.identities (para o SQL do cenário criar as contas de teste). */
    auth: { users: Coluna[]; identities: Coluna[] };
    extensoes: Array<{ nome: string; schema: string }>;
  };
  empresa: { candidatas: Candidata[] };
  vinculo: { candidatos: Vinculo[] };
  jwt: UsoDoJwt[];
  edges: Edge[];
  app: PastaDoApp[];
  avisos: string[];
}

// ---------------------------------------------------------------------------------------------------------
// O banco (só leitura)

const CORPO_MAX = 4000;

const TIPO_REL: Record<string, Tabela['tipo']> = {
  r: 'tabela',
  v: 'view',
  m: 'view materializada',
  p: 'tabela particionada',
  f: 'tabela estrangeira',
};

const VOLATILIDADE: Record<string, Funcao['volatilidade']> = { i: 'immutable', s: 'stable', v: 'volatile' };
const AO_APAGAR: Record<string, string> = { a: 'no action', r: 'restrict', c: 'cascade', n: 'set null', d: 'set default' };

type Linha = Record<string, unknown>;

const SQL = {
  papeis: `select rolname from pg_roles where rolname in ('anon', 'authenticated')`,
  tabelas: (comPapeis: boolean) => `
    select n.nspname as schema, c.relname as nome, c.relkind as kind, c.relrowsecurity as rls, c.relforcerowsecurity as rls_forcado,
      coalesce((select bool_or(o in ('security_invoker=true', 'security_invoker=on', 'security_invoker=1')) from unnest(c.reloptions) o), false) as security_invoker
      ${
        comPapeis
          ? `, array_remove(array[
            case when has_table_privilege('anon', c.oid, 'SELECT') then 'select' end,
            case when has_table_privilege('anon', c.oid, 'INSERT') then 'insert' end,
            case when has_table_privilege('anon', c.oid, 'UPDATE') then 'update' end,
            case when has_table_privilege('anon', c.oid, 'DELETE') then 'delete' end], null)::text[] as grants_anon,
          array_remove(array[
            case when has_table_privilege('authenticated', c.oid, 'SELECT') then 'select' end,
            case when has_table_privilege('authenticated', c.oid, 'INSERT') then 'insert' end,
            case when has_table_privilege('authenticated', c.oid, 'UPDATE') then 'update' end,
            case when has_table_privilege('authenticated', c.oid, 'DELETE') then 'delete' end], null)::text[] as grants_authenticated`
          : ''
      }
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = any($1::text[]) and c.relkind in ('r', 'v', 'm', 'p', 'f') and not c.relispartition
      and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')
    order by n.nspname, c.relname`,
  colunas: `
    select n.nspname as schema, c.relname as tabela, a.attname as nome, format_type(a.atttypid, a.atttypmod) as tipo,
      a.attnotnull as obrigatoria, pg_get_expr(d.adbin, d.adrelid) as padrao,
      (a.attidentity <> '' or a.attgenerated <> '') as gerada,
      (select array_agg(e.enumlabel::text order by e.enumsortorder) from pg_enum e where e.enumtypid = a.atttypid) as valores
    from pg_attribute a
      join pg_class c on c.oid = a.attrelid
      join pg_namespace n on n.oid = c.relnamespace
      left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
    where n.nspname = any($1::text[]) and c.relkind in ('r', 'v', 'm', 'p', 'f') and a.attnum > 0 and not a.attisdropped
    order by n.nspname, c.relname, a.attnum`,
  restricoes: `
    select n.nspname as schema, c.relname as tabela, k.conname as nome, k.contype as tipo, pg_get_constraintdef(k.oid) as definicao,
      (select array_agg(a.attname::text order by x.ord) from unnest(k.conkey) with ordinality x(attnum, ord)
         join pg_attribute a on a.attrelid = k.conrelid and a.attnum = x.attnum) as colunas,
      fn.nspname || '.' || fc.relname as referencia,
      (select array_agg(a.attname::text order by x.ord) from unnest(k.confkey) with ordinality x(attnum, ord)
         join pg_attribute a on a.attrelid = k.confrelid and a.attnum = x.attnum) as colunas_ref,
      k.confdeltype as ao_apagar
    from pg_constraint k
      join pg_class c on c.oid = k.conrelid
      join pg_namespace n on n.oid = c.relnamespace
      left join pg_class fc on fc.oid = k.confrelid
      left join pg_namespace fn on fn.oid = fc.relnamespace
    where n.nspname = any($1::text[]) and k.contype in ('p', 'f', 'u', 'c')
    order by n.nspname, c.relname, k.conname`,
  policies: `
    select schemaname as schema, tablename as tabela, policyname as nome, cmd as comando, roles::text[] as papeis,
      permissive = 'PERMISSIVE' as permissiva, qual as using, with_check
    from pg_policies
    where schemaname = any($1::text[]) or schemaname = 'storage' or (schemaname = 'realtime' and tablename = 'messages')
    order by schemaname, tablename, policyname`,
  funcoes: (comPapeis: boolean) => `
    select n.nspname as schema, p.proname as nome, pg_get_function_identity_arguments(p.oid) as argumentos,
      pg_get_function_result(p.oid) as retorno, l.lanname as linguagem, p.prokind as kind, p.prosecdef as security_definer,
      p.provolatile as volatilidade, coalesce(p.proconfig, array[]::text[])::text[] as config,
      ${comPapeis ? `has_function_privilege('anon', p.oid, 'EXECUTE')` : 'false'} as executa_anon,
      ${comPapeis ? `has_function_privilege('authenticated', p.oid, 'EXECUTE')` : 'false'} as executa_authenticated,
      p.prosrc as corpo
    from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      join pg_language l on l.oid = p.prolang
    where n.nspname = any($1::text[]) and p.prokind in ('f', 'p')
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
    order by n.nspname, p.proname, 3`,
  gatilhos: `
    select n.nspname || '.' || c.relname as tabela, t.tgname as nome, pn.nspname || '.' || p.proname as funcao,
      pg_get_triggerdef(t.oid) as definicao
    from pg_trigger t
      join pg_class c on c.oid = t.tgrelid
      join pg_namespace n on n.oid = c.relnamespace
      join pg_proc p on p.oid = t.tgfoid
      join pg_namespace pn on pn.oid = p.pronamespace
    where not t.tgisinternal
      and (n.nspname = any($1::text[]) or (n.nspname = 'auth' and c.relname in ('users', 'identities')) or (n.nspname = 'storage' and c.relname = 'objects'))
      and pn.nspname not in ('storage', 'auth', 'realtime')
    order by 1, 2`,
  temStorage: `select to_regclass('storage.buckets') is not null as tem`,
  buckets: `select id, public as publico, file_size_limit as limite_bytes, allowed_mime_types::text[] as tipos_aceitos from storage.buckets order by id`,
  realtime: `select schemaname || '.' || tablename as tabela from pg_publication_tables where pubname = 'supabase_realtime' order by 1`,
  colunasDoAuth: `
    select c.relname as tabela, a.attname as nome, format_type(a.atttypid, a.atttypmod) as tipo, a.attnotnull as obrigatoria,
      pg_get_expr(d.adbin, d.adrelid) as padrao, (a.attidentity <> '' or a.attgenerated <> '') as gerada
    from pg_attribute a
      join pg_class c on c.oid = a.attrelid
      join pg_namespace n on n.oid = c.relnamespace
      left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
    where n.nspname = 'auth' and c.relname in ('users', 'identities') and a.attnum > 0 and not a.attisdropped
    order by c.relname, a.attnum`,
  extensoes: `select e.extname as nome, n.nspname as schema from pg_extension e join pg_namespace n on n.oid = e.extnamespace order by 1`,
  temAgendador: `select to_regclass('cron.job') is not null as tem`,
  agendador: `select jobname as nome, schedule as agenda, command as comando from cron.job order by jobname`,
};

/** As linhas cruas do banco, como as consultas devolvem. */
export interface BancoCru {
  schemas: string[];
  temPapeis: boolean;
  tabelas: Linha[];
  colunas: Linha[];
  restricoes: Linha[];
  policies: Linha[];
  funcoes: Linha[];
  gatilhos: Linha[];
  buckets: Linha[] | null;
  realtime: Linha[];
  agendador: Linha[] | null;
  colunasDoAuth: Linha[];
  extensoes: Linha[];
}

/** Lê o banco com um cliente que já está numa transação só de leitura. */
export async function coletarBanco(client: pg.Client, schemas: string[]): Promise<BancoCru> {
  const q = async (sql: string, params: unknown[] = []) => (await client.query(sql, params)).rows as Linha[];
  const papeis = await q(SQL.papeis);
  const temPapeis = papeis.length === 2;
  const temStorage = (await q(SQL.temStorage))[0]?.tem === true;
  const temAgendador = (await q(SQL.temAgendador))[0]?.tem === true;
  return {
    schemas,
    temPapeis,
    tabelas: await q(SQL.tabelas(temPapeis), [schemas]),
    colunas: await q(SQL.colunas, [schemas]),
    restricoes: await q(SQL.restricoes, [schemas]),
    policies: await q(SQL.policies, [schemas]),
    funcoes: await q(SQL.funcoes(temPapeis), [schemas]),
    gatilhos: await q(SQL.gatilhos, [schemas]),
    buckets: temStorage ? await q(SQL.buckets) : null,
    realtime: await q(SQL.realtime),
    agendador: temAgendador ? await q(SQL.agendador) : null,
    colunasDoAuth: await q(SQL.colunasDoAuth),
    extensoes: await q(SQL.extensoes),
  };
}

const str = (v: unknown): string => (v === null || v === undefined ? '' : String(v));
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.map(str) : []);
const chaveDe = (schema: string, nome: string) => `${schema}.${nome}`;

/** Monta as tabelas, policies, funções etc. a partir das linhas cruas. */
export function montarBanco(cru: BancoCru): Descoberta['banco'] {
  const tabelas = new Map<string, Tabela>();
  for (const t of cru.tabelas) {
    const schema = str(t.schema);
    const nome = str(t.nome);
    const tipo = TIPO_REL[str(t.kind)] ?? 'tabela';
    tabelas.set(chaveDe(schema, nome), {
      nome,
      schema,
      tipo,
      rls: t.rls === true,
      rls_forcado: t.rls_forcado === true,
      ...(tipo === 'view' ? { security_invoker: t.security_invoker === true } : {}),
      colunas: [],
      chave_primaria: [],
      chaves_estrangeiras: [],
      unicos: [],
      checks: [],
      grants: { anon: strs(t.grants_anon), authenticated: strs(t.grants_authenticated) },
      policies: [],
    });
  }
  for (const c of cru.colunas) {
    const t = tabelas.get(chaveDe(str(c.schema), str(c.tabela)));
    if (!t) continue;
    const valores = strs(c.valores);
    t.colunas.push({
      nome: str(c.nome),
      tipo: str(c.tipo),
      obrigatoria: c.obrigatoria === true,
      padrao: c.padrao === null || c.padrao === undefined ? null : str(c.padrao),
      gerada: c.gerada === true,
      ...(valores.length ? { valores } : {}),
    });
  }
  for (const r of cru.restricoes) {
    const t = tabelas.get(chaveDe(str(r.schema), str(r.tabela)));
    if (!t) continue;
    const colunas = strs(r.colunas);
    switch (str(r.tipo)) {
      case 'p':
        t.chave_primaria = colunas;
        break;
      case 'u':
        t.unicos.push(colunas);
        break;
      case 'c':
        t.checks.push({ nome: str(r.nome), definicao: str(r.definicao) });
        break;
      case 'f':
        t.chaves_estrangeiras.push({
          colunas,
          referencia: str(r.referencia),
          colunas_ref: strs(r.colunas_ref),
          ao_apagar: AO_APAGAR[str(r.ao_apagar)] ?? str(r.ao_apagar),
        });
        break;
    }
  }
  const policies: Policy[] = cru.policies.map((p) => ({
    schema: str(p.schema),
    tabela: str(p.tabela),
    nome: str(p.nome),
    comando: str(p.comando),
    papeis: strs(p.papeis),
    permissiva: p.permissiva === true,
    using: p.using === null || p.using === undefined ? null : str(p.using),
    with_check: p.with_check === null || p.with_check === undefined ? null : str(p.with_check),
  }));
  for (const p of policies) tabelas.get(chaveDe(p.schema, p.tabela))?.policies.push(p.nome);

  const funcoes: Funcao[] = cru.funcoes.map((f) => {
    const corpo = str(f.corpo);
    return {
      nome: str(f.nome),
      schema: str(f.schema),
      argumentos: str(f.argumentos),
      retorno: str(f.retorno),
      linguagem: str(f.linguagem),
      tipo: str(f.kind) === 'p' ? 'procedure' : 'função',
      security_definer: f.security_definer === true,
      volatilidade: VOLATILIDADE[str(f.volatilidade)] ?? 'volatile',
      config: strs(f.config),
      executa: { anon: f.executa_anon === true, authenticated: f.executa_authenticated === true },
      corpo: corpo.length > CORPO_MAX ? corpo.slice(0, CORPO_MAX) : corpo,
      corpo_cortado: corpo.length > CORPO_MAX,
    };
  });

  return {
    schemas: cru.schemas,
    tabelas: [...tabelas.values()],
    policies,
    funcoes,
    gatilhos: cru.gatilhos.map((g) => ({ tabela: str(g.tabela), nome: str(g.nome), funcao: str(g.funcao), definicao: str(g.definicao) })),
    buckets:
      cru.buckets === null
        ? null
        : cru.buckets.map((b) => ({
            id: str(b.id),
            publico: b.publico === true,
            limite_bytes: b.limite_bytes === null || b.limite_bytes === undefined ? null : Number(b.limite_bytes),
            tipos_aceitos: Array.isArray(b.tipos_aceitos) ? strs(b.tipos_aceitos) : null,
          })),
    realtime: cru.realtime.map((r) => str(r.tabela)),
    agendador: cru.agendador === null ? null : cru.agendador.map((j) => ({ nome: str(j.nome), agenda: str(j.agenda), comando: str(j.comando) })),
    auth: {
      users: colunasDoAuth(cru.colunasDoAuth, 'users'),
      identities: colunasDoAuth(cru.colunasDoAuth, 'identities'),
    },
    extensoes: cru.extensoes.map((x) => ({ nome: str(x.nome), schema: str(x.schema) })),
  };
}

function colunasDoAuth(linhas: Linha[], tabela: string): Coluna[] {
  return linhas
    .filter((l) => str(l.tabela) === tabela)
    .map((l) => ({
      nome: str(l.nome),
      tipo: str(l.tipo),
      obrigatoria: l.obrigatoria === true,
      padrao: l.padrao === null || l.padrao === undefined ? null : str(l.padrao),
      gerada: l.gerada === true,
    }));
}

// ---------------------------------------------------------------------------------------------------------
// A empresa candidata, o vínculo e os papéis (puro)

const AUTH_USERS = 'auth.users';

/**
 * As tabelas candidatas a empresa (a raiz dos dados de cada cliente): as que mais tabelas apontam com chave
 * estrangeira. Desempate: a que não aponta para outra tabela do projeto (a raiz), e depois a que tem um
 * vínculo com os usuários. A evidência vai junto; quem decide é o Claude, com a pessoa.
 */
export function candidatasAEmpresa(tabelas: Tabela[], max = 3): Candidata[] {
  const doProjeto = new Map(tabelas.map((t) => [chaveDe(t.schema, t.nome), t]));
  const base = tabelas.filter((t) => t.tipo !== 'view' && t.tipo !== 'view materializada');
  const out: Candidata[] = [];
  for (const alvo of base) {
    const chave = chaveDe(alvo.schema, alvo.nome);
    const diretas: Array<{ tabela: string; coluna: string }> = [];
    for (const t of base) {
      if (t === alvo) continue;
      for (const fk of t.chaves_estrangeiras) {
        if (fk.referencia === chave && fk.colunas.length === 1) diretas.push({ tabela: t.nome, coluna: fk.colunas[0]! });
      }
    }
    const tabelasDiretas = new Set(diretas.map((d) => d.tabela));
    if (!tabelasDiretas.size) continue;
    const contagem = new Map<string, number>();
    for (const d of diretas) contagem.set(d.coluna, (contagem.get(d.coluna) ?? 0) + 1);
    const coluna = [...contagem.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]![0];
    const colunaSemFk = base
      .filter((t) => t !== alvo && !tabelasDiretas.has(t.nome) && t.colunas.some((c) => c.nome === coluna))
      .map((t) => t.nome);
    // Cadeia: quem aponta para uma tabela que já chega à candidata.
    const caminhos = new Map<string, string[]>([...tabelasDiretas].map((n) => [n, [n, alvo.nome]]));
    let mudou = true;
    while (mudou) {
      mudou = false;
      for (const t of base) {
        if (t === alvo || caminhos.has(t.nome)) continue;
        for (const fk of t.chaves_estrangeiras) {
          const ref = doProjeto.get(fk.referencia);
          const via = ref && caminhos.get(ref.nome);
          if (via && ref.schema === t.schema) {
            caminhos.set(t.nome, [t.nome, ...via]);
            mudou = true;
            break;
          }
        }
      }
    }
    const porCadeia = [...caminhos.entries()].filter(([n]) => !tabelasDiretas.has(n)).map(([tabela, caminho]) => ({ tabela, caminho }));
    const semLigacao = base.filter((t) => t !== alvo && !caminhos.has(t.nome) && !colunaSemFk.includes(t.nome)).map((t) => t.nome);
    const apontaPara = alvo.chaves_estrangeiras.filter((fk) => doProjeto.has(fk.referencia) && fk.referencia !== chave).map((fk) => fk.referencia);
    const temVinculo = base.some(
      (t) => t.chaves_estrangeiras.some((fk) => fk.referencia === chave) && t.chaves_estrangeiras.some((fk) => fk.referencia === AUTH_USERS),
    );
    const pontos = tabelasDiretas.size * 10 + porCadeia.length * 3 + colunaSemFk.length * 2 + (apontaPara.length ? 0 : 5) + (temVinculo ? 5 : 0);
    out.push({
      tabela: alvo.nome,
      chave: alvo.chave_primaria.length === 1 ? alvo.chave_primaria[0]! : alvo.chave_primaria.join(','),
      coluna,
      referenciada_por: diretas,
      coluna_sem_fk: colunaSemFk,
      por_cadeia: porCadeia,
      sem_ligacao: semLigacao,
      aponta_para: apontaPara,
      pontos,
    });
  }
  return out.sort((a, b) => b.pontos - a.pontos || a.tabela.localeCompare(b.tabela)).slice(0, max);
}

/** Os textos entre aspas simples de uma definição de CHECK (ex.: papel = ANY (ARRAY['dono'::text, ...])). */
export function valoresDoCheck(definicao: string, coluna: string): string[] | undefined {
  const nome = coluna.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (!new RegExp(`(^|[^a-z0-9_])"?${nome}"?([^a-z0-9_]|$)`, 'i').test(definicao)) return undefined;
  // Só CHECK de lista de valores: "= ANY (ARRAY[...])" ou "IN (...)", com a coluna.
  if (!/=\s*any\s*\(\s*\(?\s*array\s*\[|\bin\s*\(/i.test(definicao)) return undefined;
  const valores = [...definicao.matchAll(/'((?:[^']|'')*)'/g)].map((m) => m[1]!.replaceAll("''", "'"));
  return valores.length ? [...new Set(valores)] : undefined;
}

const NOME_DE_PAPEL = /papel|role|cargo|perfil|funcao|função|nivel|nível|permiss|tipo|acesso/i;

/** As colunas de valores fechados de uma tabela (enum ou CHECK de lista), a que parece papel primeiro. */
export function colunasRestritas(t: Tabela): ColunaRestrita[] {
  const out: ColunaRestrita[] = [];
  for (const c of t.colunas) {
    if (c.valores?.length) {
      out.push({ coluna: c.nome, valores: c.valores, fonte: `enum ${c.tipo}` });
      continue;
    }
    for (const k of t.checks) {
      const valores = valoresDoCheck(k.definicao, c.nome);
      if (valores) {
        out.push({ coluna: c.nome, valores, fonte: `check ${k.nome}` });
        break;
      }
    }
  }
  return out.sort((a, b) => Number(NOME_DE_PAPEL.test(b.coluna)) - Number(NOME_DE_PAPEL.test(a.coluna)));
}

/**
 * Os candidatos a vínculo usuário↔empresa: tabela que aponta para a empresa candidata e para os usuários
 * (auth.users, ou uma tabela do projeto cuja chave é o próprio usuário, a de perfis).
 */
export function candidatosAVinculo(tabelas: Tabela[], empresa: Candidata | undefined): Vinculo[] {
  if (!empresa) return [];
  const alvo = tabelas.find((t) => t.nome === empresa.tabela);
  if (!alvo) return [];
  const chaveEmpresa = chaveDe(alvo.schema, alvo.nome);
  // Tabelas de perfil: a chave primária é uma chave estrangeira para auth.users.
  const perfis = new Set(
    tabelas
      .filter((t) => t.chave_primaria.length === 1 && t.chaves_estrangeiras.some((fk) => fk.referencia === AUTH_USERS && fk.colunas[0] === t.chave_primaria[0]))
      .map((t) => chaveDe(t.schema, t.nome)),
  );
  const out: Vinculo[] = [];
  for (const t of tabelas) {
    if (t.tipo === 'view' || t === alvo) continue;
    const paraEmpresa = t.chaves_estrangeiras.find((fk) => fk.referencia === chaveEmpresa && fk.colunas.length === 1);
    if (!paraEmpresa) continue;
    const empresa = paraEmpresa.colunas[0]!;
    const paraUsuarios = t.chaves_estrangeiras.filter(
      (fk) => fk.colunas.length === 1 && (fk.referencia === AUTH_USERS || (perfis.has(fk.referencia) && fk.referencia !== chaveDe(t.schema, t.nome))),
    );
    if (!paraUsuarios.length) continue;
    // Uma tabela pode apontar para o usuário por várias colunas (quem é o membro, quem criou, quem mudou). O
    // usuário do vínculo é a que forma o par único com a empresa; senão, a que não é de autoria; e, entre
    // iguais, a que vai direto para auth.users.
    const parUnico = (col: string) =>
      [t.chave_primaria, ...t.unicos].some((u) => u.length === 2 && u.includes(col) && u.includes(empresa));
    const pesoDoUsuario = (fk: (typeof paraUsuarios)[number]) => {
      const col = fk.colunas[0]!;
      return (parUnico(col) ? 4 : 0) + (AUTORIA.test(col) ? -2 : 0) + (fk.referencia === AUTH_USERS ? 1 : 0);
    };
    const paraUsuario = [...paraUsuarios].sort((a, b) => pesoDoUsuario(b) - pesoDoUsuario(a))[0]!;
    const usuario = paraUsuario.colunas[0]!;
    const umaSo =
      (t.chave_primaria.length === 1 && t.chave_primaria[0] === usuario) || t.unicos.some((u) => u.length === 1 && u[0] === usuario);
    const restritas = colunasRestritas(t);
    const colunaPapel =
      restritas.find((c) => NOME_DE_PAPEL.test(c.coluna))?.coluna ??
      t.colunas.find((c) => PAPEL_LIVRE.test(c.nome) && /^(text|character varying|varchar|citext)$/i.test(c.tipo))?.nome;
    out.push({
      tabela: t.nome,
      usuario,
      usuario_ref: paraUsuario.referencia,
      empresa,
      colunas_restritas: restritas,
      uma_empresa_por_usuario: umaSo,
      ...(colunaPapel ? { coluna_papel: colunaPapel } : {}),
      par_unico: parUnico(usuario),
    });
  }
  // Primeiro o que tem coluna de papel e o par (usuário, empresa) único, com o usuário que não é de autoria;
  // depois o que tem colunas de valores fechados. Projeto grande tem dezenas de tabelas com quem criou e a
  // empresa: sem isto, a de vínculo de verdade fica no meio delas.
  const nota = (v: Vinculo) =>
    (v.coluna_papel ? 2 : 0) + (v.par_unico ? 3 : 0) + (AUTORIA.test(v.usuario) ? -3 : 0) + (v.colunas_restritas.length ? 1 : 0);
  return out.sort((a, b) => nota(b) - nota(a) || a.tabela.localeCompare(b.tabela));
}

/** Coluna de autoria (quem criou, mudou, aprovou a linha): aponta para o usuário, mas não é o vínculo. */
const AUTORIA = /^(created|updated|deleted|approved|reviewed|requested|assigned|invited|changed|modified)_by(_.*)?$|_by$|^(criado|atualizado|alterado|apagado|aprovado|convidado)_por|^autor|^author/i;
/** Coluna de papel de texto livre (sem CHECK nem enum): o valor vem do app ou de uma tabela de papéis. */
const PAPEL_LIVRE = /^(papel|role|cargo|funcao|função|perfil|nivel_de_acesso|access_level|user_role)$/i;

/** Onde as policies e as funções leem o JWT (user_metadata, app_metadata ou um claim direto). */
export function usosDoJwt(policies: Policy[], funcoes: Funcao[]): UsoDoJwt[] {
  const campos = (texto: string): string[] => {
    const out = new Set<string>();
    for (const m of texto.matchAll(/(user_metadata|app_metadata|raw_user_meta_data|raw_app_meta_data)['"]?(?:::text)?\s*\)?\s*->>?\s*'([^']+)'/gi)) {
      const base = m[1]!.toLowerCase().includes('user') ? 'user_metadata' : 'app_metadata';
      out.add(`${base}.${m[2]}`);
    }
    for (const m of texto.matchAll(/auth\.jwt\(\)\s*->>?\s*'([^']+)'/gi)) {
      if (!/^(user_metadata|app_metadata)$/i.test(m[1]!)) out.add(`jwt.${m[1]}`);
    }
    for (const m of texto.matchAll(/current_setting\(\s*'request\.jwt\.claims?(?:\.([a-z_]+))?'/gi)) out.add(`jwt.${m[1] ?? '*'}`);
    if (!out.size && /auth\.jwt\(\)/i.test(texto)) out.add('jwt.*');
    return [...out].sort();
  };
  const out: UsoDoJwt[] = [];
  for (const p of policies) {
    const c = campos(`${p.using ?? ''}\n${p.with_check ?? ''}`);
    if (c.length) out.push({ objeto: `${p.schema}.${p.tabela}: ${p.nome}`, tipo: 'policy', campos: c });
  }
  for (const f of funcoes) {
    const c = campos(f.corpo);
    if (c.length) out.push({ objeto: `${f.schema}.${f.nome}(${f.argumentos})`, tipo: 'função', campos: c });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------
// Os arquivos: config.toml, Edges, app, git

/** Os fatos do config.toml que o perfil usa (portas, serviços ligados, Auth, buckets, verify_jwt). */
export function fatosDoConfig(source: string): {
  toml: TomlComListas;
  servicos: Record<string, boolean>;
  schemas: string[];
  auth: Record<string, TomlValue | TomlValue[]>;
  buckets: string[];
  verifyJwt: Record<string, boolean>;
  studio?: number;
} {
  const toml = parseToml(source, { listas: true });
  const ligado = (secao: string, padrao = true) => {
    const v = toml[secao]?.enabled;
    return typeof v === 'boolean' ? v : padrao;
  };
  const servicos = {
    api: ligado('api'),
    realtime: ligado('realtime'),
    storage: ligado('storage'),
    auth: ligado('auth'),
    edge_runtime: ligado('edge_runtime'),
    studio: ligado('studio'),
    email_local: ligado('inbucket'),
    analytics: ligado('analytics', false),
  };
  const schemasRaw = toml.api?.schemas;
  const schemas = Array.isArray(schemasRaw) ? schemasRaw.map(String) : ['public', 'graphql_public'];
  const auth: Record<string, TomlValue | TomlValue[]> = {};
  const copiar = (secao: string, chaves: string[], prefixo = '') => {
    for (const k of chaves) {
      const v = toml[secao]?.[k];
      if (v !== undefined) auth[`${prefixo}${k}`] = v;
    }
  };
  copiar('auth', ['site_url', 'additional_redirect_urls', 'enable_signup', 'enable_anonymous_sign_ins', 'minimum_password_length', 'password_requirements', 'jwt_expiry']);
  copiar('auth.email', ['enable_signup', 'enable_confirmations', 'secure_password_change', 'double_confirm_changes'], 'email.');
  copiar('auth.sms', ['enable_signup'], 'sms.');
  copiar('auth.rate_limit', ['email_sent', 'sign_in_sign_ups', 'token_verifications', 'token_refresh'], 'rate_limit.');
  const hooks: string[] = [];
  const provedores: string[] = [];
  const buckets: string[] = [];
  const verifyJwt: Record<string, boolean> = {};
  for (const [secao, valores] of Object.entries(toml)) {
    let m: RegExpExecArray | null;
    if ((m = /^auth\.hook\.([a-z0-9_]+)$/.exec(secao)) && valores.enabled === true) hooks.push(m[1]!);
    else if ((m = /^auth\.external\.([a-z0-9_]+)$/.exec(secao)) && valores.enabled === true) provedores.push(m[1]!);
    else if ((m = /^storage\.buckets\.([A-Za-z0-9_.-]+)$/.exec(secao))) buckets.push(m[1]!);
    else if ((m = /^functions\.([A-Za-z0-9_-]+)$/.exec(secao)) && typeof valores.verify_jwt === 'boolean') verifyJwt[m[1]!] = valores.verify_jwt;
  }
  auth.hooks = hooks;
  auth.provedores_externos = provedores;
  const studio = toml.studio?.port;
  return { toml, servicos, schemas, auth, buckets, verifyJwt, ...(typeof studio === 'number' ? { studio } : {}) };
}

const EXT_CODIGO = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte', '.astro', '.dart', '.py', '.kt', '.swift', '.rb', '.go', '.php']);
const PASTAS_FORA = new Set([
  'node_modules', '.git', '.ronda', 'supabase', 'dist', 'build', 'out', '.next', '.nuxt', '.svelte-kit', '.expo', '.turbo',
  'coverage', 'vendor', 'Pods', '.gradle', '.dart_tool', '.venv', 'venv', '__pycache__', '.claude', '.vercel', '.netlify', 'tmp', '.cache',
]);
const ARQUIVO_MAX = 512 * 1024;
const ARQUIVOS_MAX = 20_000;

/** Os arquivos de código de uma pasta, sem as pastas de dependência e de build. */
export function arquivosDeCodigo(raiz: string, dir: string = raiz, fora: Set<string> = PASTAS_FORA, acc: string[] = [], profundidade = 0): string[] {
  if (profundidade > 12 || acc.length >= ARQUIVOS_MAX) return acc;
  let nomes: string[];
  try {
    nomes = readdirSync(dir);
  } catch {
    return acc;
  }
  for (const nome of nomes.sort()) {
    if (acc.length >= ARQUIVOS_MAX) break;
    const full = join(dir, nome);
    let st;
    try {
      st = statSync(full);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      // Uma pasta com o próprio .git é outro repositório ou outro worktree (uma cópia de trabalho de outra
      // branch dentro do projeto): o código dela não é o do projeto.
      if (!fora.has(nome) && !(nome.startsWith('.') && nome !== '.github') && !existsSync(join(full, '.git'))) arquivosDeCodigo(raiz, full, fora, acc, profundidade + 1);
    } else if (EXT_CODIGO.has(extname(nome).toLowerCase()) && st.size <= ARQUIVO_MAX && !/\.d\.ts$|\.min\.js$/.test(nome)) {
      acc.push(full);
    }
  }
  return acc;
}

const unicos = (xs: Iterable<string>) => [...new Set(xs)].sort();
const todos = (texto: string, re: RegExp, grupo = 1) => [...texto.matchAll(re)].map((m) => m[grupo]!).filter(Boolean);

/** O que um arquivo chama do Supabase: tabelas, RPCs, Edges, buckets e variáveis. */
/** Os canais do Realtime de um arquivo: o nome como o código o monta, e "(privado)" quando a chamada diz private: true. */
export function canaisDoRealtime(texto: string): { canais: string[]; tempo_real: string[] } {
  const canais = [...texto.matchAll(/\.\s*channel\(\s*(['"`])([^'"`\n]{1,120})\1\s*(,\s*\{[^;]{0,200}?private\s*:\s*true)?/g)].map((m) => `${m[2]}${m[3] ? ' (privado)' : ''}`);
  const tempoReal = todos(texto, /['"`]postgres_changes['"`]\s*,\s*\{[^}]{0,300}?\btable\s*:\s*['"`]([A-Za-z_][A-Za-z0-9_]*)['"`]/g);
  return { canais: unicos(canais), tempo_real: unicos(tempoReal) };
}

export function chamadasDoSupabase(texto: string): { tabelas: string[]; rpcs: string[]; edges: string[]; buckets: string[]; variaveis: string[] } {
  const buckets = todos(texto, /storage\s*\.\s*from\(\s*['"`]([A-Za-z0-9_.-]+)['"`]/g);
  const semStorage = texto.replace(/storage\s*\.\s*from\(/g, 'storage_from(');
  return {
    tabelas: unicos(todos(semStorage, /\.\s*from\(\s*['"`]([A-Za-z_][A-Za-z0-9_]*)['"`]\s*\)/g)),
    rpcs: unicos(todos(texto, /\.\s*rpc\(\s*['"`]([A-Za-z_][A-Za-z0-9_]*)['"`]/g)),
    edges: unicos([
      ...todos(texto, /functions\s*\.\s*invoke\(\s*['"`]([A-Za-z0-9_-]+)['"`]/g),
      ...todos(texto, /\/functions\/v1\/([A-Za-z0-9_-]+)/g),
    ]),
    buckets: unicos(buckets),
    variaveis: unicos(todos(texto, /\b([A-Z][A-Z0-9_]*(?:SUPABASE|SERVICE_ROLE)[A-Z0-9_]*)\b/g)),
  };
}

/** As Edge Functions de supabase/functions/: o que cada uma lê, chama e importa. */
export function lerEdges(raiz: string, verifyJwt: Record<string, boolean>): Edge[] {
  const dir = join(raiz, 'supabase', 'functions');
  if (!existsSync(dir)) return [];
  const out: Edge[] = [];
  for (const nome of readdirSync(dir).sort()) {
    const pasta = join(dir, nome);
    if (nome.startsWith('.') || !statSync(pasta).isDirectory()) continue;
    const arquivos = arquivosDeCodigo(pasta, pasta, new Set(['node_modules']));
    const variaveis = new Set<string>();
    const hosts = new Set<string>();
    const pacotes = new Set<string>();
    const tabelas = new Set<string>();
    const rpcs = new Set<string>();
    let servico = false;
    let quem = false;
    let contaEInsere = false;
    for (const arq of arquivos) {
      const texto = readFileSync(arq, 'utf8');
      for (const v of todos(texto, /Deno\.env\.get\(\s*['"`]([A-Za-z0-9_]+)['"`]/g)) variaveis.add(v);
      for (const v of todos(texto, /process\.env\.([A-Za-z0-9_]+)/g)) variaveis.add(v);
      const linhas = texto.split(/\r?\n/);
      for (const linha of linhas) {
        const imp = /^\s*(?:import|export)\b.*?from\s*['"]([^'"]+)['"]|^\s*import\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/.exec(linha);
        const espec = imp && (imp[1] ?? imp[2] ?? imp[3]);
        if (espec) {
          const pac = /^(?:npm:|jsr:)(@?[^@/]+(?:\/[^@/]+)?)|^https?:\/\/(?:esm\.sh|cdn\.skypack\.dev|unpkg\.com|cdn\.jsdelivr\.net\/npm)\/(@?[^@/]+(?:\/[^@/?]+)?)|^https?:\/\/deno\.land\/(?:x\/)?([^@/]+)/.exec(espec);
          if (pac) pacotes.add((pac[1] ?? pac[2] ?? pac[3])!);
          continue;
        }
        for (const h of hostsNoCodigo(linha)) hosts.add(h);
      }
      const ch = chamadasDoSupabase(texto);
      ch.tabelas.forEach((t) => tabelas.add(t));
      ch.rpcs.forEach((r) => rpcs.add(r));
      if (/SERVICE_ROLE/.test(texto)) servico = true;
      if (/auth\s*\.\s*getUser\(|auth\s*\.\s*getClaims\(/.test(texto)) quem = true;
      const conta = /\{\s*count\s*:/.exec(texto);
      if (conta && /\.\s*(?:insert|upsert)\s*\(/.test(texto.slice(conta.index))) contaEInsere = true;
    }
    // O que ela alcança pelo código compartilhado (../_shared/) e pelas Edges que chama: o mesmo leitor do req.
    for (const h of hostsDaEdge(raiz, nome)) hosts.add(h);
    out.push({
      nome,
      compartilhada: nome.startsWith('_'),
      arquivos: arquivos.map((a) => relative(raiz, a).replaceAll('\\', '/')),
      variaveis: unicos(variaveis),
      hosts: unicos(hosts),
      pacotes: unicos(pacotes),
      tabelas: unicos(tabelas),
      rpcs: unicos(rpcs),
      usa_chave_de_servico: servico,
      pergunta_quem_chamou: quem,
      verify_jwt: verifyJwt[nome] ?? true,
      ...(contaEInsere ? { conta_e_insere: true as const } : {}),
    });
  }
  return out;
}

/** As pastas que só juntam as partes do app (um módulo por subpasta): o agrupamento desce um nível nelas. */
const PASTAS_DE_MODULOS = new Set(['modules', 'modulos', 'features', 'domains', 'dominios', 'areas', 'slices']);

/**
 * A pasta de agrupamento de um arquivo do app: os dois primeiros níveis (ex.: src/pages), ou três quando o
 * segundo é a pasta dos módulos (src/modules/vendas): é por módulo que as áreas do perfil se montam.
 */
export function pastaDeAgrupamento(rel: string): string {
  const partes = rel.split('/');
  if (partes.length <= 1) return '.';
  if (partes.length === 2) return partes[0]!;
  if (partes.length >= 4 && PASTAS_DE_MODULOS.has(partes[1]!.toLowerCase())) return `${partes[0]}/${partes[1]}/${partes[2]}`;
  return `${partes[0]}/${partes[1]}`;
}

/** As pastas do app (fora de supabase/) que chamam o banco, a API ou as Edges. */
export function lerApp(raiz: string): { pastas: PastaDoApp[]; avisos: string[] } {
  const arquivos = arquivosDeCodigo(raiz);
  const avisos = arquivos.length >= ARQUIVOS_MAX ? [`o app tem mais de ${ARQUIVOS_MAX} arquivos de código; a leitura parou aí.`] : [];
  const pastas = new Map<string, PastaDoApp>();
  for (const arq of arquivos) {
    let texto: string;
    try {
      texto = readFileSync(arq, 'utf8');
    } catch {
      continue;
    }
    if (!/supabase|createClient|\/rest\/v1\/|\/functions\/v1\//i.test(texto)) continue;
    const ch = chamadasDoSupabase(texto);
    const rt = canaisDoRealtime(texto);
    if (!ch.tabelas.length && !ch.rpcs.length && !ch.edges.length && !ch.buckets.length && !ch.variaveis.length && !rt.canais.length) continue;
    const rel = relative(raiz, arq).replaceAll('\\', '/');
    const nome = pastaDeAgrupamento(rel);
    const p = pastas.get(nome) ?? { pasta: nome, arquivos: 0, exemplos: [], tabelas: [], rpcs: [], edges: [], buckets: [], variaveis: [] };
    p.arquivos++;
    if (p.exemplos.length < 5) p.exemplos.push(rel);
    p.tabelas = unicos([...p.tabelas, ...ch.tabelas]);
    p.rpcs = unicos([...p.rpcs, ...ch.rpcs]);
    p.edges = unicos([...p.edges, ...ch.edges]);
    p.buckets = unicos([...p.buckets, ...ch.buckets]);
    p.variaveis = unicos([...p.variaveis, ...ch.variaveis]);
    if (rt.canais.length) {
      p.canais = unicos([...(p.canais ?? []), ...rt.canais]);
      p.tempo_real = unicos([...(p.tempo_real ?? []), ...rt.tempo_real]);
    }
    pastas.set(nome, p);
  }
  return { pastas: [...pastas.values()].sort((a, b) => b.arquivos - a.arquivos || a.pasta.localeCompare(b.pasta)), avisos };
}

/** O endereço de um remoto sem usuário nem senha (só host e caminho). */
export function enderecoSemSegredo(url: string): string {
  const scp = /^[^@/]+@([^:]+):(.+)$/.exec(url);
  if (scp) return `${scp[1]}:${scp[2]}`;
  try {
    const u = new URL(url);
    return `${u.host}${u.pathname}`;
  } catch {
    return url.replace(/\/\/[^@/]*@/, '//');
  }
}

/** Os fatos do git do projeto, sem rede (nada de fetch). */
export function lerGit(raiz: string, git: (args: string[]) => string = (args) => execFileSync('git', args, { cwd: raiz, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 15_000 })): Git {
  const tenta = (args: string[]): string | undefined => {
    try {
      return git(args).trim();
    } catch {
      return undefined;
    }
  };
  if (tenta(['rev-parse', '--is-inside-work-tree']) !== 'true') return { repositorio: false, branches: [], remotos: [], tags: { quantas: 0 } };
  const branchAtual = tenta(['branch', '--show-current']) || undefined;
  const padrao = tenta(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])?.replace(/^origin\//, '') || undefined;
  const branches = (tenta(['branch', '--format=%(refname:short)']) ?? '').split(/\r?\n/).filter(Boolean);
  const remotos = new Map<string, string>();
  for (const linha of (tenta(['remote', '-v']) ?? '').split(/\r?\n/)) {
    const m = /^(\S+)\s+(\S+)/.exec(linha);
    if (m && !remotos.has(m[1]!)) remotos.set(m[1]!, enderecoSemSegredo(m[2]!));
  }
  const tags = (tenta(['tag', '--sort=-creatordate']) ?? '').split(/\r?\n/).filter(Boolean);
  return {
    repositorio: true,
    ...(branchAtual ? { branch_atual: branchAtual } : {}),
    ...(padrao ? { branch_padrao: padrao } : {}),
    branches,
    remotos: [...remotos.entries()].map(([nome, endereco]) => ({ nome, endereco })),
    tags: { quantas: tags.length, ...(tags[0] ? { ultima: tags[0] } : {}) },
  };
}

/** As migrations do projeto: quantas, a primeira e a última. */
export function lerMigrations(raiz: string): Descoberta['projeto']['migrations'] {
  const pasta = join(raiz, 'supabase', 'migrations');
  const arquivos = existsSync(pasta) ? readdirSync(pasta).filter((n) => n.endsWith('.sql')).sort() : [];
  return {
    pasta: 'supabase/migrations',
    quantas: arquivos.length,
    ...(arquivos[0] ? { primeira: arquivos[0] } : {}),
    ...(arquivos.length ? { ultima: arquivos.at(-1)! } : {}),
  };
}

/** Os schemas do banco que o perfil olha: os da API, sem o graphql_public. */
export function schemasDoBanco(schemasDaApi: string[]): string[] {
  const s = schemasDaApi.filter((x) => x !== 'graphql_public');
  return s.length ? s : ['public'];
}

// ---------------------------------------------------------------------------------------------------------
// Juntando

export interface Entrada {
  ronda: string;
  raiz: string;
  projectId?: string;
  portas: { api: number; db: number; email: number };
  configToml: string;
  banco: BancoCru;
  git: Git;
  agora?: Date;
}

export function montarDescoberta(e: Entrada): Descoberta {
  const cfg = fatosDoConfig(e.configToml);
  const banco = montarBanco(e.banco);
  const candidatas = candidatasAEmpresa(banco.tabelas);
  const edges = lerEdges(e.raiz, cfg.verifyJwt);
  const app = lerApp(e.raiz);
  const avisos = [...app.avisos];
  if (!e.banco.temPapeis) avisos.push('o banco não tem os papéis anon e authenticated do Supabase: os grants não foram lidos.');
  if (!banco.tabelas.length) avisos.push(`nenhuma tabela nos schemas ${banco.schemas.join(', ')}. As migrations foram aplicadas no banco local?`);
  if (!candidatas.length && banco.tabelas.length) avisos.push('nenhuma tabela é apontada por chave estrangeira: a empresa não sai das chaves; leia as colunas.');
  return {
    ronda: e.ronda,
    gerada_em: (e.agora ?? new Date()).toISOString(),
    projeto: {
      raiz: e.raiz,
      ...(e.projectId ? { project_id: e.projectId } : {}),
      portas: { ...e.portas, ...(cfg.studio ? { studio: cfg.studio } : {}) },
      servicos: cfg.servicos,
      schemas_da_api: cfg.schemas,
      auth: cfg.auth,
      buckets_no_config: cfg.buckets,
      migrations: lerMigrations(e.raiz),
      seed: existsSync(join(e.raiz, 'supabase', 'seed.sql')),
    },
    git: e.git,
    banco,
    empresa: { candidatas },
    vinculo: { candidatos: candidatosAVinculo(banco.tabelas, candidatas[0]) },
    jwt: usosDoJwt(banco.policies, banco.funcoes),
    edges,
    app: app.pastas,
    avisos,
  };
}

/** O resumo que o comando imprime; o arquivo inteiro fica em .ronda/dados/descoberta.json. */
export function resumoDaDescoberta(d: Descoberta, arquivo: string): string[] {
  const out: string[] = [];
  const b = d.banco;
  out.push(
    `Descoberta gravada em ${arquivo}: ${b.tabelas.length} tabela(s) e view(s), ${b.policies.length} policy(s), ` +
      `${b.funcoes.length} função(ões), ${b.gatilhos.length} gatilho(s), ${b.buckets?.length ?? 0} bucket(s), ` +
      `${d.edges.filter((x) => !x.compartilhada).length} Edge(s), ${d.app.length} pasta(s) do app.`,
  );
  const [c, ...outras] = d.empresa.candidatas;
  if (c) {
    out.push(`Empresa candidata: ${c.tabela} (chave ${c.chave}); a coluna nas outras tabelas: ${c.coluna}, em ${c.referenciada_por.length} chave(s) estrangeira(s).`);
    if (c.por_cadeia.length) out.push(`  chegam a ela por cadeia: ${c.por_cadeia.map((x) => x.caminho.join(' → ')).join('; ')}`);
    if (c.coluna_sem_fk.length) out.push(`  têm a coluna ${c.coluna} sem chave estrangeira: ${c.coluna_sem_fk.join(', ')}`);
    if (c.sem_ligacao.length) out.push(`  não chegam a ela: ${c.sem_ligacao.join(', ')}`);
    if (outras.length) out.push(`  outras candidatas: ${outras.map((o) => `${o.tabela} (${o.referenciada_por.length} chave(s))`).join(', ')}`);
  } else {
    out.push('Empresa candidata: nenhuma pelas chaves estrangeiras.');
  }
  const [v] = d.vinculo.candidatos;
  if (v) {
    const papel = v.colunas_restritas.find((c) => c.coluna === v.coluna_papel) ?? v.colunas_restritas[0];
    out.push(
      `Vínculo candidato: ${v.tabela} (${v.usuario} → ${v.usuario_ref}, ${v.empresa} → empresa)` +
        (papel
          ? `; ${papel.coluna} aceita: ${papel.valores.join(', ')} (${papel.fonte})`
          : v.coluna_papel
            ? `; o papel em ${v.coluna_papel}, texto livre (os valores vêm do app ou de outra tabela: leia as policies e funções que o comparam)`
            : '; sem coluna de papel') +
        (v.par_unico ? '; um vínculo por usuário e empresa' : '') +
        (v.uma_empresa_por_usuario ? '; uma empresa por usuário' : ''),
    );
    const outros = d.vinculo.candidatos.slice(1, 4).map((x) => `${x.tabela} (${x.usuario})`);
    if (outros.length) out.push(`  outros candidatos: ${outros.join(', ')}`);
  } else {
    out.push('Vínculo candidato: nenhuma tabela liga os usuários à empresa candidata por chave estrangeira.');
  }
  if (d.jwt.length) out.push(`Leem o JWT: ${d.jwt.map((j) => `${j.objeto} (${j.campos.join(', ')})`).join('; ')}`);
  const gatAuth = b.gatilhos.filter((g) => g.tabela.startsWith('auth.'));
  if (gatAuth.length) out.push(`Gatilhos no Auth: ${gatAuth.map((g) => `${g.tabela} → ${g.funcao}`).join('; ')}`);
  for (const a of d.avisos) out.push(`Aviso: ${a}`);
  out.push(`Leia o arquivo inteiro (${arquivo}) antes de propor o perfil.`);
  return out;
}
