// O cenário declarado no perfil do projeto (`<projeto>/.ronda/cenario.json`). O motor só executa o que o
// perfil declara: as contas de teste (com o lado de cada uma: a organização dona dos dados, ou a outra), as
// marcas que o `req` troca no caminho e no corpo ({{nome}}), os canários (a linha marcada de cada tabela) e os
// arquivos SQL que criam e apagam o cenário.
//
// Exemplo:
//   {
//     "senha": "<a senha das contas de teste, só do banco local>",
//     "vitima": "dono-a",
//     "contas": { "dono-a": { "email": "dono-a@exemplo.test", "lado": "A" }, ... },
//     "marcas": { "empresa_a": "<uuid>", ... },
//     "canarios": [ { "tabela": "tarefas", "filtro": "id=eq.{{tarefa_a}}", "texto": "CANARIO-...", "dono": "dono-a" } ],
//     "sql": { "criar": "cenario/criar.sql", "apagar": "cenario/apagar.sql" },
//     "autorizacoes": { "parceiro": { "variavel": "PARCEIRO_TOKEN_LOCAL", "descricao": "token do parceiro, só do local" } }
//   }
//
// `autorizacoes` (opcional): o Authorization próprio que o projeto aceita além do login (token de parceiro, chave de
// API do próprio projeto), só os de teste do local. O `req --autorizacao <nome>` manda com ele, no lugar do login;
// o valor ("Bearer ..." inteiro) vem de "valor" ou de uma variável de ambiente ("variavel") e nunca vai para a
// evidência. A trava recusa chave de produção e a service_role (src/guard.ts, checarAutorizacaoPropria).
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join, normalize, relative } from 'node:path';
import { CONTA_NOVA, MARCAS_DA_CONTA_NOVA } from './contas-novas.ts';
import { ConfigError, type Projeto } from './projeto.ts';

export const PERFIL_CENARIO = 'cenario.json';
/** Quem manda sem login (a chave pública): sempre existe, não se declara. */
export const SEM_LOGIN = 'sem-login';

export interface Conta {
  apelido: string;
  email: string;
  /** "A": do lado que é dono dos canários; "B": o outro lado. */
  lado: 'A' | 'B';
  papel?: string;
}

export interface Canario {
  tabela: string;
  /** O filtro do PostgREST que acha a linha (com marcas), ex.: id=eq.{{tarefa_a}}. */
  filtro: string;
  /** O texto que marca a linha; voltar numa resposta a quem não devia é a prova. */
  texto: string;
  /** A conta que lê o canário por direito (o controle positivo). */
  dono: string;
}

export interface Cenario {
  senha: string;
  /** A conta dona dos dados: o controle da prova de leitura, quando o resultado não diz outro dono. */
  vitima: string;
  contas: Record<string, Conta>;
  marcas: Record<string, string>;
  canarios: Canario[];
  sql: { criar: string; apagar: string };
  /** A pista deste cenário (src/pista.ts): o número que trocou o marcador {{pista}}. Sem pista, a 1. */
  pista?: number;
  /** O Authorization próprio declarado (token de parceiro, chave de API do projeto), pelo nome. */
  autorizacoes?: Record<string, Autorizacao>;
}

export interface Autorizacao {
  nome: string;
  /** O valor inteiro do cabeçalho (ex.: "Bearer tok-..."), quando escrito no cenário. */
  valor?: string;
  /** Ou a variável de ambiente que o guarda. */
  variavel?: string;
  descricao?: string;
}

/** As marcas que o req preenche sozinho: a conta nova e o número do envio ({{n}}, 1 a N no --repetir). */
export const MARCA_DO_ENVIO = 'n';

const APELIDO = /^[a-z][a-z0-9-]*$/;
const MARCA = /^[a-z][a-z0-9_]*$/;
const EMAIL = /^[a-z0-9._+-]+@[a-z0-9.-]+\.test$/;
const IDENT = /^[a-z_][a-z0-9_]*$/;

const texto = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

/** O caminho do SQL, dentro de .ronda/ (nada fora do perfil roda). */
function sqlDentro(rondaDir: string, rel: unknown, campo: string): string {
  if (!texto(rel)) throw new ConfigError(`${PERFIL_CENARIO}: falta "sql.${campo}".`);
  if (isAbsolute(rel)) throw new ConfigError(`${PERFIL_CENARIO}: "sql.${campo}" é relativo à pasta .ronda/.`);
  const full = normalize(join(rondaDir, rel));
  const dentro = relative(rondaDir, full);
  if (dentro.startsWith('..') || isAbsolute(dentro)) throw new ConfigError(`${PERFIL_CENARIO}: "sql.${campo}" sai da pasta .ronda/.`);
  return rel;
}

/** Lê e confere o cenário. `rondaDir` só para conferir os caminhos do SQL. */
export function lerCenario(source: string, rondaDir: string): Cenario {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(source) as Record<string, unknown>;
  } catch (err) {
    throw new ConfigError(`${PERFIL_CENARIO} não é JSON válido: ${(err as Error).message}`);
  }
  const p = (msg: string): never => {
    throw new ConfigError(`${PERFIL_CENARIO}: ${msg}`);
  };
  if (!texto(raw.senha)) p('falta "senha" (a das contas de teste, só do banco local).');
  const contasRaw = raw.contas as Record<string, Record<string, unknown>> | undefined;
  if (!contasRaw || typeof contasRaw !== 'object' || !Object.keys(contasRaw).length) p('falta "contas".');
  const contas: Record<string, Conta> = {};
  for (const [apelido, c] of Object.entries(contasRaw!)) {
    if (!APELIDO.test(apelido) || apelido === SEM_LOGIN || apelido === CONTA_NOVA) {
      p(`o apelido "${apelido}" precisa ser minúsculo com hífen (e não pode ser ${SEM_LOGIN} nem ${CONTA_NOVA}).`);
    }
    if (!c || typeof c !== 'object') p(`a conta ${apelido} não é um objeto.`);
    if (!texto(c.email) || !EMAIL.test(c.email)) p(`a conta ${apelido} precisa de "email" num domínio .test (só conta de teste loga).`);
    if (c.lado !== 'A' && c.lado !== 'B') p(`a conta ${apelido} precisa de "lado": "A" (dona dos canários) ou "B".`);
    contas[apelido] = { apelido, email: String(c.email), lado: c.lado as 'A' | 'B', ...(texto(c.papel) ? { papel: c.papel } : {}) };
  }
  const emails = Object.values(contas).map((c) => c.email);
  if (new Set(emails).size !== emails.length) p('duas contas com o mesmo e-mail.');
  if (!texto(raw.vitima) || !contas[raw.vitima]) p('"vitima" precisa ser o apelido de uma conta.');
  if (contas[raw.vitima as string]!.lado !== 'A') p('"vitima" é uma conta do lado A (a dona dos canários).');

  const marcas: Record<string, string> = {};
  const marcasRaw = (raw.marcas ?? {}) as Record<string, unknown>;
  if (typeof marcasRaw !== 'object') p('"marcas" precisa ser um objeto { "nome": "valor" }.');
  for (const [nome, valor] of Object.entries(marcasRaw)) {
    if (!MARCA.test(nome)) p(`a marca "${nome}" precisa ser minúscula com sublinhado.`);
    if ((MARCAS_DA_CONTA_NOVA as readonly string[]).includes(nome)) p(`a marca "${nome}" é do req (a conta nova): escolha outro nome.`);
    if (nome === 'pista') p('a marca "pista" é do motor (o número da pista, src/pista.ts): escolha outro nome.');
    if (nome === MARCA_DO_ENVIO) p(`a marca "${nome}" é do req (o número do envio no --repetir): escolha outro nome.`);
    if (typeof valor !== 'string') p(`a marca "${nome}" precisa ser texto.`);
    marcas[nome] = valor as string;
  }

  if (!Array.isArray(raw.canarios) || !raw.canarios.length) p('falta "canarios" (uma linha marcada em cada tabela que importa).');
  const canarios = (raw.canarios as Array<Record<string, unknown>>).map((c, n) => {
    const where = `canarios[${n}]`;
    if (!texto(c.tabela) || !IDENT.test(c.tabela)) p(`${where}: "tabela" é o nome da tabela.`);
    if (!texto(c.filtro)) p(`${where}: falta "filtro" (ex.: id=eq.{{tarefa_a}}).`);
    if (!texto(c.texto)) p(`${where}: falta "texto" (a marca da linha).`);
    if (!texto(c.dono) || !contas[c.dono]) p(`${where}: "dono" é o apelido da conta que lê a linha por direito.`);
    return { tabela: String(c.tabela), filtro: String(c.filtro), texto: String(c.texto), dono: String(c.dono) };
  });

  let autorizacoes: Record<string, Autorizacao> | undefined;
  if (raw.autorizacoes !== undefined) {
    const a = raw.autorizacoes as Record<string, Record<string, unknown>>;
    if (!a || typeof a !== 'object' || Array.isArray(a)) p('"autorizacoes" é { "<nome>": { "valor" | "variavel", "descricao" } }.');
    autorizacoes = {};
    for (const [nome, x] of Object.entries(a)) {
      if (!APELIDO.test(nome)) p(`a autorização "${nome}" precisa de nome minúsculo com hífen.`);
      if (!x || typeof x !== 'object') p(`a autorização ${nome} não é um objeto.`);
      if (texto(x.valor) === texto(x.variavel)) p(`a autorização ${nome} tem "valor" (o cabeçalho inteiro, ex.: "Bearer tok-...") ou "variavel" (o nome da variável de ambiente), um dos dois.`);
      if (texto(x.variavel) && !/^[A-Z][A-Z0-9_]*$/.test(x.variavel)) p(`a autorização ${nome}: "variavel" é o nome da variável de ambiente, em maiúsculas.`);
      autorizacoes[nome] = {
        nome,
        ...(texto(x.valor) ? { valor: x.valor.trim() } : {}),
        ...(texto(x.variavel) ? { variavel: x.variavel } : {}),
        ...(texto(x.descricao) ? { descricao: x.descricao } : {}),
      };
    }
  }

  const sql = (raw.sql ?? {}) as Record<string, unknown>;
  return {
    senha: String(raw.senha),
    vitima: String(raw.vitima),
    contas,
    marcas,
    canarios,
    sql: { criar: sqlDentro(rondaDir, sql.criar, 'criar'), apagar: sqlDentro(rondaDir, sql.apagar, 'apagar') },
    ...(autorizacoes ? { autorizacoes } : {}),
  };
}

/** O cenário do projeto, de <projeto>/.ronda/cenario.json, na pista 1 (as outras pistas: src/pista.ts). */
export function carregarCenario(p: Pick<Projeto, 'rondaDir'>): Cenario {
  const file = join(p.rondaDir, PERFIL_CENARIO);
  if (!existsSync(file)) {
    throw new ConfigError(`o projeto não tem o cenário: falta ${file}. O perfil do projeto (etapa "iniciar") declara as contas e as marcas.`);
  }
  return lerCenario(readFileSync(file, 'utf8').replaceAll('{{pista}}', '1'), p.rondaDir);
}

/** A conta pelo apelido ou pelo e-mail. */
export function contaDe(cenario: Cenario, como: string): Conta | undefined {
  const c = como.trim().toLowerCase();
  return cenario.contas[c] ?? Object.values(cenario.contas).find((x) => x.email === c);
}

/** Os valores das marcas: as do perfil, mais o e-mail de cada conta (email_<apelido com _>) e o número da pista. */
export function valoresDasMarcas(cenario: Cenario): Record<string, string> {
  const out: Record<string, string> = { pista: String(cenario.pista ?? 1) };
  for (const c of Object.values(cenario.contas)) out[`email_${c.apelido.replaceAll('-', '_')}`] = c.email;
  return { ...out, ...cenario.marcas };
}

export const MARCADOR = /\{\{([^{}]*)\}\}/g;

/** Os nomes de marcador que aparecem em qualquer texto dentro de `value`. */
export function marcadoresEm(value: unknown, found: string[] = []): string[] {
  if (typeof value === 'string') for (const m of value.matchAll(MARCADOR)) found.push(m[1]!);
  else if (Array.isArray(value)) value.forEach((v) => marcadoresEm(v, found));
  else if (value && typeof value === 'object') Object.values(value).forEach((v) => marcadoresEm(v, found));
  return found;
}

/** Troca as marcas em `value` (texto, ou objeto/lista com textos dentro). */
export function preencher<T>(value: T, valores: Record<string, string>): T {
  const troca = (s: string) => s.replace(MARCADOR, (all, nome: string) => valores[nome] ?? all);
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return troca(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(value) as T;
}

/** Os textos de canário que aparecem numa resposta (ajuda a ler; quem julga é o Claude). */
export function canariosNaResposta(cenario: Cenario, body: string): string[] {
  return [...new Set(cenario.canarios.map((c) => c.texto).filter((t) => body.includes(t)))];
}
