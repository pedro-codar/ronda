// `rapido ler`: o que o repositório mostra, sem banco e sem rede. Junta o schema das migrations (src/rapido/sql.ts),
// as Edges, o que o app chama e o projeto hospedado declarado, e tira daí as SUSPEITAS: cada uma com a classe do
// catálogo, o motivo, onde está e como provar. Suspeita não é furo: é o que vale provar (de fora, ou no completo).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Danger } from '../achados.ts';
import { arquivosDeCodigo, chamadasDoSupabase, fatosDoConfig, lerEdges, schemasDoBanco, type Edge } from '../descoberta.ts';
import type { ResumoDoCodigo } from '../producao.ts';
import { acharFonte, escolherProjeto, type Candidato, type SegredoExposto } from './fonte.ts';
import { confereQuemChama } from './quem-chama.ts';
import { lerSchema, type FuncaoLida, type PolicyLida, type SchemaLido, type TabelaLida } from './sql.ts';

export type TipoDoObjeto = 'tabela' | 'view' | 'função' | 'bucket' | 'edge' | 'código';

export interface Suspeita {
  /** classe:objeto, estável entre leituras. */
  id: string;
  classe: string;
  /** O alvo como o achado o chama: a tabela, a função, "bucket:<id>", "edge:<nome>", o arquivo. */
  objeto: string;
  tipo: TipoDoObjeto;
  motivo: string;
  como_provar: string;
  /** A leitura sem login, de fora, prova (ou derruba) esta suspeita. */
  de_fora: boolean;
  perigo: Danger;
  onde: string;
}

export interface ProjetoDeclarado {
  url: string;
  host: string;
  url_de: string;
  chave_de: string;
  tipo_da_chave: string;
}

export interface Leitura {
  ronda: string;
  gerada_em: string;
  /** O projeto hospedado que o repositório declara (ou por que não deu). */
  projeto: ProjetoDeclarado | { erro: string };
  candidatos: Array<Pick<Candidato, 'url' | 'de'>>;
  schemas: string[];
  migrations: number;
  /** O que a leitura de fora pode ler: tabelas e views da API, funções de leitura sem argumento, buckets. */
  alvos: { tabelas: string[]; rpcs: string[]; buckets: string[]; so_no_app: string[] };
  /** Os alvos que são view (o conserto é outro). */
  views: string[];
  /** Quantos objetos o repositório mostra, para o resumo. */
  contagem: { tabelas: number; views: number; funcoes: number; buckets: number; edges: number };
  /** As funções que o repositório mostra como STABLE ou IMMUTABLE (a trava de fora só deixa estas). */
  rpcs_de_leitura: string[];
  suspeitas: Suspeita[];
  avisos: string[];
  /** De onde veio o código lido: a branch e a versão da produção, ou a pasta (sem git ou sem remoto). */
  codigo?: ResumoDoCodigo;
}

// ---------------------------------------------------------------------------------------------------------
// Os arquivos

/** As migrations (em ordem) e os schemas declarativos (supabase/schemas), como [caminho relativo, texto]. */
export function arquivosSql(raiz: string): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const pasta of ['supabase/schemas', 'supabase/migrations']) {
    const dir = join(raiz, ...pasta.split('/'));
    if (!existsSync(dir)) continue;
    for (const nome of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) out.push([`${pasta}/${nome}`, readFileSync(join(dir, nome), 'utf8')]);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------
// As regras de suspeita (o fixo: o que se lê no SQL de qualquer projeto Supabase)

/** auth.uid(), auth.jwt() (também como o pg_dump escreve: "auth"."uid"()) ou as claims do pedido. */
const OLHA_A_SESSAO = /"?\bauth"?\s*\.\s*"?(uid|jwt)"?\s*\(|current_setting\s*\(\s*'request\.jwt/i;
const OLHA_O_PAPEL = /"?\bauth"?\s*\.\s*"?role"?\s*\(/i;
/** Expressão que só confere que há alguém logado (ou nada). */
const SO_LOGADO = /^(true|auth\s*\.\s*uid\s*\(\s*\)\s+is\s+not\s+null|auth\s*\.\s*role\s*\(\s*\)\s*=\s*'authenticated'|\(\s*select\s+auth\s*\.\s*uid\s*\(\s*\)\s*\)\s+is\s+not\s+null)$/i;
const limpar = (e: string) => e.replace(/\s+/g, ' ').trim().replace(/^\((.*)\)$/, '$1').trim();
const chamaFuncao = (e: string) => /\b[a-z_][a-z0-9_]*\s*\.\s*[a-z_][a-z0-9_]*\s*\(|\b(?!(?:auth|coalesce|lower|upper|now|current_date)\b)[a-z_][a-z0-9_]*\s*\(/i.test(e.replace(/auth\s*\.\s*(uid|jwt|role)\s*\(\s*\)/gi, ''));
const valeParaAnon = (p: PolicyLida) => p.papeis.some((r) => r === 'public' || r === 'anon');
const valeParaLogado = (p: PolicyLida) => p.papeis.some((r) => r === 'public' || r === 'authenticated');
const le = (p: PolicyLida) => p.comando === 'select' || p.comando === 'all';
const onde = (o: { arquivo: string; linha: number }) => `${o.arquivo}:${o.linha}`;

function provarLeitura(t: string): string {
  return `leitura sem login: GET /rest/v1/${t}?select=*&limit=1 (o modo rápido faz, com a sua aprovação)`;
}
const PROVAR_NO_COMPLETO = 'precisa de login de outra empresa: o modo completo prova (contas de teste no Supabase local)';

function suspeitasDaTabela(t: TabelaLida, doMetadado: readonly FuncaoLida[] = []): Suspeita[] {
  const out: Suspeita[] = [];
  const nome = t.nome;
  const base = { objeto: nome, tipo: (t.tipo === 'tabela' ? 'tabela' : 'view') as TipoDoObjeto, onde: onde(t.onde) };
  if (t.tipo !== 'tabela') {
    if (t.tipo === 'view materializada' || !t.security_invoker) {
      out.push({
        ...base,
        id: `rls-ausente-ou-frouxo:${nome}`,
        classe: 'rls-ausente-ou-frouxo',
        motivo:
          t.tipo === 'view materializada'
            ? 'view materializada nunca tem RLS: quem tem SELECT nela lê todas as linhas, de todas as empresas.'
            : 'view sem security_invoker roda com os direitos de quem a criou e passa por cima do RLS das tabelas de baixo.',
        como_provar: t.anon_le ? provarLeitura(nome) : PROVAR_NO_COMPLETO,
        de_fora: t.anon_le,
        perigo: 'alto',
      });
    }
    return out;
  }
  if (!t.rls) {
    out.push({
      ...base,
      id: `rls-ausente-ou-frouxo:${nome}`,
      classe: 'rls-ausente-ou-frouxo',
      motivo: t.anon_le
        ? 'a tabela não liga o RLS (falta "enable row level security"): pela API, a chave pública lê e grava todas as linhas.'
        : 'a tabela não liga o RLS; o anon perdeu o SELECT, mas toda conta logada lê e grava todas as linhas, de todas as empresas.',
      como_provar: t.anon_le ? provarLeitura(nome) : PROVAR_NO_COMPLETO,
      de_fora: t.anon_le,
      perigo: 'critico',
    });
    return out;
  }
  for (const p of t.policies.filter((x) => x.permissiva)) {
    const exprs = [p.using, p.with_check].filter((e): e is string => e !== undefined).map(limpar);
    if (!exprs.length) continue;
    const aberta = exprs.every((e) => /^true$/i.test(e) || (!OLHA_A_SESSAO.test(e) && !chamaFuncao(e) && !/\bauth\s*\.\s*role\s*\(/i.test(e)));
    const soLogado = exprs.every((e) => SO_LOGADO.test(e));
    if (le(p) && valeParaAnon(p) && aberta && t.anon_le) {
      out.push({
        ...base,
        id: `rls-ausente-ou-frouxo:${nome}`,
        classe: 'rls-ausente-ou-frouxo',
        motivo: `a policy "${p.nome}" deixa o anon (sem login) ler linhas sem olhar quem pede (using (${exprs[0]})). Se a tabela é pública de propósito, tudo bem; senão, qualquer um lê.`,
        como_provar: provarLeitura(nome),
        de_fora: true,
        perigo: 'alto',
        onde: onde(p.onde),
      });
    } else if (valeParaLogado(p) && (soLogado || aberta)) {
      out.push({
        ...base,
        id: `rls-ausente-ou-frouxo:${nome}:${p.nome}`,
        classe: 'rls-ausente-ou-frouxo',
        motivo: `a policy "${p.nome}" (${p.comando}) só confere que há alguém logado (${exprs[0]}): uma conta de outra empresa ${le(p) ? 'lê' : 'grava'} as linhas desta.`,
        como_provar: PROVAR_NO_COMPLETO,
        de_fora: false,
        perigo: 'alto',
        onde: onde(p.onde),
      });
    }
    const viaFuncao = doMetadado.find((f) => exprs.some((e) => chama(e, f)));
    if (exprs.some((e) => METADADO.test(e)) || viaFuncao) {
      out.push({
        ...base,
        id: `metadados-do-usuario:${nome}:${p.nome}`,
        classe: 'metadados-do-usuario',
        motivo: `a policy "${p.nome}" decide pelo user_metadata${viaFuncao ? ` (pela função ${viaFuncao.nome}())` : ''}, que o próprio usuário muda pelo Auth.`,
        como_provar: PROVAR_NO_COMPLETO,
        de_fora: false,
        perigo: 'alto',
        onde: onde(p.onde),
      });
    }
  }
  return out;
}

const METADADO = /user_metadata|raw_user_meta_data/i;

const escapar = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** O corpo chama esta função? (com ou sem o schema, com ou sem aspas) */
function chama(corpo: string, g: FuncaoLida): boolean {
  const nome = `"?${escapar(g.nome)}"?`;
  return new RegExp(`(?:^|[^a-z0-9_."])(?:"?${escapar(g.schema)}"?\\s*\\.\\s*)?${nome}\\s*\\(`, 'i').test(corpo);
}

const PARTE_DO_NOME = '(?:"(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_$]*)';
const CHAMADA = new RegExp(`(?<![A-Za-z0-9_."$])(${PARTE_DO_NOME})(?:\\s*\\.\\s*(${PARTE_DO_NOME}))?\\s*\\(`, 'g');
const semAspas = (p: string) => (p.startsWith('"') ? p.slice(1, -1).replace(/""/g, '"') : p).toLowerCase();

/** O que o corpo chama: "nome" (sem schema) e "schema.nome" (com), como o `chama` acima casa. */
function chamadas(corpo: string): Set<string> {
  const out = new Set<string>();
  for (const m of corpo.matchAll(CHAMADA)) out.add(m[2] ? `${semAspas(m[1]!)}.${semAspas(m[2])}` : semAspas(m[1]!));
  return out;
}

/**
 * O fecho por chamada: as funções da semente e as que chamam uma delas, em qualquer nível. Cada corpo é lido uma
 * vez só (com milhares de funções, comparar cada par com uma regex levava horas).
 */
function fechoPorChamada(funcoes: readonly FuncaoLida[], semente: (f: FuncaoLida) => boolean): Set<FuncaoLida> {
  const chaves = (g: FuncaoLida) => [g.nome.toLowerCase(), `${g.schema.toLowerCase()}.${g.nome.toLowerCase()}`];
  // Quem chama cada nome ("nome" e "schema.nome"); a função não conta como quem chama a si mesma.
  const quemChama = new Map<string, FuncaoLida[]>();
  for (const f of funcoes) {
    const proprio = new Set(chaves(f));
    for (const c of chamadas(f.corpo)) if (!proprio.has(c)) {
      const lista = quemChama.get(c);
      if (lista) lista.push(f);
      else quemChama.set(c, [f]);
    }
  }
  const com = new Set(funcoes.filter(semente));
  const fila = [...com];
  while (fila.length) {
    const g = fila.pop()!;
    for (const c of chaves(g)) {
      for (const f of quemChama.get(c) ?? []) {
        if (!com.has(f)) {
          com.add(f);
          fila.push(f);
        }
      }
    }
  }
  return com;
}

/**
 * As funções que conferem quem chama: as que olham a sessão (auth.uid(), auth.jwt(), auth.role()) e, por tabela,
 * as que chamam uma delas (a guarda que mora num helper, como "é membro desta empresa?").
 */
export function funcoesComGuarda(funcoes: readonly FuncaoLida[]): Set<FuncaoLida> {
  return fechoPorChamada(funcoes, (f) => OLHA_A_SESSAO.test(f.corpo) || OLHA_O_PAPEL.test(f.corpo));
}

/** As funções que leem o user_metadata, direto ou chamando outra que lê (quem decide por elas confia no usuário). */
export function funcoesDoMetadado(funcoes: readonly FuncaoLida[]): FuncaoLida[] {
  const com = fechoPorChamada(funcoes, (f) => METADADO.test(f.corpo));
  return funcoes.filter((f) => com.has(f));
}

/** Função de gatilho: o PostgREST não a expõe, e ela só roda pelo gatilho. */
const ehGatilho = (f: FuncaoLida) => /^(trigger|event_trigger)$/i.test(f.retorno);

function suspeitasDaFuncao(f: FuncaoLida, comGuarda: ReadonlySet<FuncaoLida>): Suspeita[] {
  if (!f.security_definer) return [];
  const out: Suspeita[] = [];
  // Sem guarda só importa se alguém de fora chama: o anon ou a conta logada, pela API (gatilho não se chama).
  const guarda = comGuarda.has(f) || ehGatilho(f) || (!f.anon_executa && !f.logado_executa);
  const leitura = f.volatilidade !== 'volatile';
  const deFora = f.anon_executa && leitura && f.obrigatorios === 0;
  if (!guarda) {
    out.push({
      id: `definer-sem-guarda:${f.nome}`,
      classe: 'definer-sem-guarda',
      objeto: f.nome,
      tipo: 'função',
      motivo: `função SECURITY DEFINER (roda com os direitos do dono, por cima do RLS) que não confere quem chama (nem auth.uid() nem auth.jwt())${f.anon_executa ? ', e o anon pode chamá-la' : ', e toda conta logada pode chamá-la'}.`,
      como_provar: deFora
        ? `leitura sem login: GET /rest/v1/rpc/${f.nome} (o modo rápido faz, com a sua aprovação)`
        : f.anon_executa && leitura
          ? `chamar sem login com o id de outra empresa (${f.argumentos}): o modo completo prova, com as contas e os ids de teste`
          : PROVAR_NO_COMPLETO,
      de_fora: deFora,
      perigo: 'alto',
      onde: onde(f.onde),
    });
  }
  if (/user_metadata|raw_user_meta_data/i.test(f.corpo)) {
    out.push({
      id: `metadados-do-usuario:${f.nome}`,
      classe: 'metadados-do-usuario',
      objeto: f.nome,
      tipo: 'função',
      motivo: 'função SECURITY DEFINER que decide pelo user_metadata, que o próprio usuário muda pelo Auth.',
      como_provar: PROVAR_NO_COMPLETO,
      de_fora: false,
      perigo: 'alto',
      onde: onde(f.onde),
    });
  }
  return out;
}

function suspeitasDoStorage(s: SchemaLido): Suspeita[] {
  const out: Suspeita[] = [];
  for (const b of s.buckets.filter((x) => x.publico)) {
    out.push({
      id: `storage-sem-separacao:bucket:${b.id}`,
      classe: 'storage-sem-separacao',
      objeto: `bucket:${b.id}`,
      tipo: 'bucket',
      motivo: 'bucket público: qualquer um com o link baixa qualquer arquivo dele, sem login. Se é de propósito (fotos do site), tudo bem.',
      como_provar: `listagem sem login: POST /storage/v1/object/list/${b.id} (o modo rápido faz, com a sua aprovação)`,
      de_fora: true,
      perigo: 'medio',
      onde: onde(b.onde),
    });
  }
  for (const p of s.policies_do_storage.filter((x) => x.permissiva)) {
    const exprs = [p.using, p.with_check].filter((e): e is string => e !== undefined).map(limpar);
    const semDono = exprs.length > 0 && exprs.every((e) => !OLHA_A_SESSAO.test(e) && !/\bowner\b|foldername/i.test(e));
    if (!semDono) continue;
    const buckets = [...new Set(exprs.flatMap((e) => [...e.matchAll(/bucket_id\s*=\s*'([^']+)'/gi)].map((m) => m[1]!)))];
    const deFora = le(p) && valeParaAnon(p) && buckets.length > 0;
    for (const b of buckets.length ? buckets : ['*']) {
      out.push({
        id: `storage-sem-separacao:bucket:${b}:${p.nome}`,
        classe: 'storage-sem-separacao',
        objeto: `bucket:${b}`,
        tipo: 'bucket',
        motivo: `a policy "${p.nome}" (${p.comando}, para ${p.papeis.join(', ')}) libera os arquivos sem conferir o dono nem a pasta da empresa.`,
        como_provar: deFora ? `listagem sem login: POST /storage/v1/object/list/${b} (o modo rápido faz, com a sua aprovação)` : PROVAR_NO_COMPLETO,
        de_fora: deFora,
        perigo: 'alto',
        onde: onde(p.onde),
      });
    }
  }
  return out;
}

function suspeitasDaEdge(e: Edge): Suspeita[] {
  if (e.compartilhada) return [];
  const out: Suspeita[] = [];
  const base = { objeto: `edge:${e.nome}`, tipo: 'edge' as const, onde: e.arquivos[0] ?? `supabase/functions/${e.nome}` };
  if (!e.verify_jwt && !e.pergunta_quem_chamou) {
    out.push({
      ...base,
      id: `sem-autenticacao:edge:${e.nome}`,
      classe: 'sem-autenticacao',
      motivo: 'a Edge aceita chamada sem login (verify_jwt = false no config.toml) e não pergunta ao Auth quem chamou.',
      como_provar: 'chamar a Edge sem login: pode escrever ou mandar e-mail, então o modo rápido não chama; o completo prova no local',
      de_fora: false,
      perigo: 'alto',
    });
  }
  // A chave de serviço sozinha não é pista: é pista quando a Edge não confere quem chama antes de ler ou gravar.
  if (e.usa_chave_de_servico && !e.pergunta_quem_chamou) {
    out.push({
      ...base,
      id: `edge-confia-no-pedido:edge:${e.nome}`,
      classe: 'edge-confia-no-pedido',
      motivo: 'a Edge usa a chave de serviço (passa por cima do RLS) e não confere quem chama (nem o Auth, nem um segredo, nem a assinatura do webhook): ela confia no que o pedido diz.',
      como_provar: 'chamar a Edge com a empresa de outro no corpo: o completo prova no local',
      de_fora: false,
      perigo: 'alto',
    });
  }
  if (e.conta_e_insere) {
    out.push({
      ...base,
      id: `corrida:edge:${e.nome}`,
      classe: 'corrida',
      motivo: 'a Edge conta (select com count) e só depois insere, sem trava: pedidos ao mesmo tempo passam todos pela conta e furam o limite.',
      como_provar: 'mandar o mesmo pedido várias vezes ao mesmo tempo e contar o que foi gravado: escreve, então o modo rápido não faz; o completo prova no local',
      de_fora: false,
      perigo: 'medio',
    });
  }
  return out;
}

function suspeitasDeSegredo(segredos: SegredoExposto[]): Suspeita[] {
  return segredos.map((s) => ({
    id: `segredo-no-navegador:${s.onde}:${s.nome}`,
    classe: 'segredo-no-navegador',
    objeto: s.onde,
    tipo: 'código' as const,
    motivo: `${s.tipo} em ${s.nome === 'código' ? 'código do app' : `variável que vai para o navegador (${s.nome})`}: quem abre o site leva a chave que passa por cima de todo RLS. O valor não foi lido nem impresso.`,
    como_provar: 'abrir o site e procurar a chave no JavaScript que o navegador baixa; troque a chave no painel do Supabase de qualquer jeito',
    de_fora: false,
    perigo: 'critico' as const,
    onde: s.onde,
  }));
}

/** Junta as suspeitas de tudo, sem repetir o mesmo id (a primeira vence). */
export function suspeitasDoSchema(s: SchemaLido, edges: Edge[], segredos: SegredoExposto[], schemas: string[]): Suspeita[] {
  const daApi = (x: { schema: string }) => schemas.includes(x.schema);
  const comGuarda = funcoesComGuarda(s.funcoes);
  const doMetadado = funcoesDoMetadado(s.funcoes);
  const todas = [
    ...suspeitasDeSegredo(segredos),
    ...s.tabelas.filter(daApi).flatMap((t) => suspeitasDaTabela(t, doMetadado)),
    ...s.funcoes.filter(daApi).flatMap((f) => suspeitasDaFuncao(f, comGuarda)),
    ...suspeitasDoStorage(s),
    ...edges.flatMap(suspeitasDaEdge),
  ];
  const vistos = new Set<string>();
  return todas.filter((x) => (vistos.has(x.id) ? false : (vistos.add(x.id), true)));
}

// ---------------------------------------------------------------------------------------------------------
// Juntando

export interface OpcoesDaLeitura {
  ronda: string;
  url?: string;
  agora?: Date;
  /**
   * A pasta do projeto, quando `raiz` é a árvore da produção: o .env (que não vai ao git) vem dela. A chave pública
   * é lida de novo na hora de usar, na árvore e depois na pasta.
   */
  pastaDoEnv?: string;
  /** De onde veio o código lido (a branch e a versão da produção, ou a pasta). */
  codigo?: ResumoDoCodigo;
}

export function lerProjeto(raiz: string, opcoes: OpcoesDaLeitura): Leitura {
  const avisos: string[] = [];
  const config = join(raiz, 'supabase', 'config.toml');
  const cfg = existsSync(config) ? fatosDoConfig(readFileSync(config, 'utf8')) : undefined;
  const schemas = schemasDoBanco(cfg?.schemas ?? ['public']);
  const sql = arquivosSql(raiz);
  if (!sql.length) avisos.push('o repositório não tem migrations (supabase/migrations) nem schemas (supabase/schemas): a leitura do código fica só no app e nas Edges.');
  const schema = lerSchema(sql);
  // "Pergunta quem chamou", para a leitura, é também a guarda no ../_shared/, o JWT validado, o webhook assinado.
  const edges = lerEdges(raiz, cfg?.verifyJwt ?? {}).map((e) => (e.pergunta_quem_chamou || e.compartilhada ? e : { ...e, pergunta_quem_chamou: confereQuemChama(raiz, e.arquivos) }));
  const fonte = acharFonte(raiz, opcoes.pastaDoEnv);
  let projeto: Leitura['projeto'];
  try {
    const p = escolherProjeto(opcoes.pastaDoEnv ? [raiz, opcoes.pastaDoEnv] : raiz, fonte, opcoes.url);
    projeto = { url: p.projeto.origem, host: p.projeto.host, url_de: p.url_de, chave_de: p.chave_de, tipo_da_chave: p.tipo_da_chave };
  } catch (err) {
    projeto = { erro: (err as Error).message };
  }
  // O que o app chama e o repositório não cria (o schema que só está no projeto hospedado).
  const doApp = new Set<string>();
  for (const arq of arquivosDeCodigo(raiz)) {
    try {
      for (const t of chamadasDoSupabase(readFileSync(arq, 'utf8')).tabelas) doApp.add(t);
    } catch {
      // arquivo que sumiu no meio
    }
  }
  const daApi = schema.tabelas.filter((t) => schemas.includes(t.schema));
  const nomes = new Set(daApi.map((t) => t.nome));
  const rpcsDeLeitura = schema.funcoes.filter((f) => schemas.includes(f.schema) && f.volatilidade !== 'volatile').map((f) => f.nome);
  const suspeitas = suspeitasDoSchema(schema, edges, fonte.segredos, schemas);
  return {
    ronda: opcoes.ronda,
    gerada_em: (opcoes.agora ?? new Date()).toISOString(),
    projeto,
    candidatos: fonte.candidatos.map((c) => ({ url: c.url, de: c.de })),
    schemas,
    migrations: sql.filter(([a]) => a.startsWith('supabase/migrations/')).length,
    alvos: {
      tabelas: daApi.filter((t) => t.anon_le).map((t) => t.nome).sort(),
      rpcs: schema.funcoes.filter((f) => schemas.includes(f.schema) && f.volatilidade !== 'volatile' && f.obrigatorios === 0 && f.anon_executa).map((f) => f.nome).sort(),
      buckets: [...new Set([...schema.buckets.map((b) => b.id), ...suspeitas.filter((s) => s.tipo === 'bucket' && s.de_fora).map((s) => s.objeto.slice('bucket:'.length))])].filter((b) => b !== '*').sort(),
      so_no_app: [...doApp].filter((t) => !nomes.has(t)).sort(),
    },
    views: daApi.filter((t) => t.tipo !== 'tabela').map((t) => t.nome).sort(),
    contagem: {
      tabelas: daApi.filter((t) => t.tipo === 'tabela').length,
      views: daApi.filter((t) => t.tipo !== 'tabela').length,
      funcoes: schema.funcoes.filter((f) => schemas.includes(f.schema)).length,
      buckets: schema.buckets.length,
      edges: edges.filter((e) => !e.compartilhada).length,
    },
    rpcs_de_leitura: [...new Set(rpcsDeLeitura)].sort(),
    suspeitas,
    avisos: [...avisos, ...fonte.avisos],
    ...(opcoes.codigo ? { codigo: opcoes.codigo } : {}),
  };
}

export const relativo = (raiz: string, f: string) => relative(raiz, f).replaceAll('\\', '/');
