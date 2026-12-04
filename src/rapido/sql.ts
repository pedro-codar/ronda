// A leitura do schema pelo repositório, sem banco: o modo rápido não tem o Supabase local, então lê as migrations
// (e os schemas declarativos) como texto e remonta o que elas deixam no fim: tabelas e views com o RLS, as
// policies, as funções (SECURITY DEFINER, STABLE, quem executa), os grants ao anon e os buckets do Storage.
//
// É uma leitura de triagem: o que ela não entende, ela ignora (nunca inventa). O veredito é da prova.

/** Um comando SQL do arquivo, sem comentários, com a linha onde começa. */
export interface Comando {
  texto: string;
  linha: number;
}

/**
 * Divide o SQL em comandos pelo `;` de fora das aspas, dos identificadores entre aspas duplas, dos blocos
 * `$tag$ ... $tag$` e dos comentários. Os comentários saem do texto (o corpo das funções fica como está).
 */
export function dividirSql(sql: string): Comando[] {
  const out: Comando[] = [];
  let atual = '';
  let linha = 1;
  let inicio = 1;
  let i = 0;
  const n = sql.length;
  const fechar = () => {
    if (atual.trim()) out.push({ texto: atual.trim(), linha: inicio });
    atual = '';
  };
  while (i < n) {
    const c = sql[i]!;
    if (!atual.trim() && c !== '\n' && !/\s/.test(c)) inicio = linha;
    if (c === '\n') linha++;
    if (c === '-' && sql[i + 1] === '-') {
      while (i < n && sql[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && sql[i + 1] === '*') {
      const fim = sql.indexOf('*/', i + 2);
      const bloco = sql.slice(i, fim < 0 ? n : fim + 2);
      linha += bloco.split('\n').length - 1;
      atual += ' ';
      i = fim < 0 ? n : fim + 2;
      continue;
    }
    if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < n) {
        if (sql[j] === c && sql[j + 1] === c) j += 2;
        else if (sql[j] === c) break;
        else j++;
      }
      const pedaco = sql.slice(i, j + 1);
      linha += pedaco.split('\n').length - 1;
      atual += pedaco;
      i = j + 1;
      continue;
    }
    if (c === '$') {
      const m = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i, i + 64));
      if (m) {
        const tag = m[0];
        const fim = sql.indexOf(tag, i + tag.length);
        const pedaco = sql.slice(i, fim < 0 ? n : fim + tag.length);
        linha += pedaco.split('\n').length - 1;
        atual += pedaco;
        i = fim < 0 ? n : fim + tag.length;
        continue;
      }
    }
    if (c === ';') {
      fechar();
      i++;
      continue;
    }
    atual += c;
    i++;
  }
  fechar();
  return out;
}

/** O nome sem aspas e em minúsculas (como o Postgres guarda o que não veio entre aspas). */
export function nomeSql(raw: string): string {
  const t = raw.trim();
  return t.startsWith('"') && t.endsWith('"') ? t.slice(1, -1).replace(/""/g, '"') : t.toLowerCase();
}

const PARTE = String.raw`(?:"(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_$]*)`;
/** schema.nome ou nome, com ou sem aspas. */
const QNOME = String.raw`(${PARTE}(?:\s*\.\s*${PARTE})?)`;

/** "public.tarefas" → { schema: "public", nome: "tarefas" }; sem schema, public. */
export function nomeQualificado(raw: string): { schema: string; nome: string } {
  const partes = raw.match(new RegExp(PARTE, 'g')) ?? [raw];
  if (partes.length >= 2) return { schema: nomeSql(partes[0]!), nome: nomeSql(partes[1]!) };
  return { schema: 'public', nome: nomeSql(partes[0]!) };
}

/** O texto entre o parêntese que abre em `aberto` e o que fecha com ele (fora de aspas). */
export function entreParenteses(texto: string, aberto: number): { dentro: string; fim: number } | undefined {
  if (texto[aberto] !== '(') return undefined;
  let nivel = 0;
  for (let i = aberto; i < texto.length; i++) {
    const c = texto[i]!;
    if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < texto.length && !(texto[j] === c && texto[j + 1] !== c)) j += texto[j] === c ? 2 : 1;
      i = j;
      continue;
    }
    if (c === '(') nivel++;
    if (c === ')') {
      nivel--;
      if (nivel === 0) return { dentro: texto.slice(aberto + 1, i), fim: i };
    }
  }
  return undefined;
}

/** Divide por vírgula de fora dos parênteses e das aspas. */
export function dividirVirgulas(texto: string): string[] {
  const out: string[] = [];
  let nivel = 0;
  let atual = '';
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i]!;
    if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < texto.length && !(texto[j] === c && texto[j + 1] !== c)) j += texto[j] === c ? 2 : 1;
      atual += texto.slice(i, j + 1);
      i = j;
      continue;
    }
    if (c === '(') nivel++;
    if (c === ')') nivel--;
    if (c === ',' && nivel === 0) {
      out.push(atual.trim());
      atual = '';
      continue;
    }
    atual += c;
  }
  if (atual.trim()) out.push(atual.trim());
  return out;
}

// ---------------------------------------------------------------------------------------------------------
// O schema que as migrations deixam

export interface Onde {
  arquivo: string;
  linha: number;
}

export interface PolicyLida {
  nome: string;
  comando: 'all' | 'select' | 'insert' | 'update' | 'delete';
  /** Os papéis do `to`; sem `to`, ["public"] (todo mundo, inclusive o anon). */
  papeis: string[];
  permissiva: boolean;
  using?: string;
  with_check?: string;
  onde: Onde;
}

export interface TabelaLida {
  schema: string;
  nome: string;
  tipo: 'tabela' | 'view' | 'view materializada';
  rls: boolean;
  /** Só em view: security_invoker ligado. */
  security_invoker?: boolean;
  /** O anon tem SELECT pela permissão da tabela (o padrão do Supabase é sim; um revoke tira). */
  anon_le: boolean;
  colunas: string[];
  policies: PolicyLida[];
  onde: Onde;
}

export interface FuncaoLida {
  schema: string;
  nome: string;
  argumentos: string;
  /** Quantos argumentos de entrada não têm valor padrão. */
  obrigatorios: number;
  retorno: string;
  security_definer: boolean;
  volatilidade: 'immutable' | 'stable' | 'volatile';
  /**
   * O anon executa: pelo grant ao anon ou pelo do PUBLIC. O padrão é sim pelos dois (o Postgres dá EXECUTE ao
   * PUBLIC e o Supabase dá ao anon e ao authenticated); só um revoke dos dois tira.
   */
  anon_executa: boolean;
  /** A conta logada (authenticated) executa: pelo grant a ela ou pelo do PUBLIC. */
  logado_executa: boolean;
  corpo: string;
  onde: Onde;
}

export interface BucketLido {
  id: string;
  publico: boolean;
  onde: Onde;
}

export interface SchemaLido {
  tabelas: TabelaLida[];
  funcoes: FuncaoLida[];
  buckets: BucketLido[];
  /** As policies de storage.objects (quem lê e grava arquivos). */
  policies_do_storage: PolicyLida[];
  arquivos: string[];
}

const CREATE_TABLE = new RegExp(String.raw`^create\s+(?:(?:global\s+|local\s+)?(?:temp|temporary|unlogged)\s+)?table\s+(?:if\s+not\s+exists\s+)?${QNOME}`, 'i');
const CREATE_VIEW = new RegExp(String.raw`^create\s+(?:or\s+replace\s+)?(?:(?:temp|temporary)\s+)?(?:recursive\s+)?(materialized\s+)?view\s+(?:if\s+not\s+exists\s+)?${QNOME}`, 'i');
const ALTER_TABLE = new RegExp(String.raw`^alter\s+(?:table|view|materialized\s+view)\s+(?:if\s+exists\s+)?(?:only\s+)?${QNOME}\s+(.*)$`, 'is');
const DROP = new RegExp(String.raw`^drop\s+(table|view|materialized\s+view|function|policy)\s+(?:if\s+exists\s+)?(.*)$`, 'is');
const CREATE_FUNCTION = new RegExp(String.raw`^create\s+(?:or\s+replace\s+)?function\s+${QNOME}\s*\(`, 'i');
const CREATE_POLICY = new RegExp(String.raw`^create\s+policy\s+(${PARTE})\s+on\s+${QNOME}(.*)$`, 'is');
const GRANT = /^(grant|revoke)\s+(.*?)\s+on\s+(.*?)\s+(?:to|from)\s+(.*)$/is;
/** alter default privileges [for role r] [in schema s] grant|revoke ... on functions to|from ... */
const DEFAULT_PRIVILEGES = /^alter\s+default\s+privileges\s+(?:for\s+(?:role|user)\s+(.+?)\s+)?(?:in\s+schema\s+(.+?)\s+)?(grant|revoke)\s+(.*?)\s+on\s+(functions|routines)\s+(?:to|from)\s+(.*)$/is;
const INSERT_BUCKET = /^insert\s+into\s+storage\s*\.\s*buckets\s*\(([^)]*)\)\s*values\s*(.*)$/is;

function literal(v: string): string | boolean | null {
  const t = v.trim();
  if (/^'.*'$/s.test(t)) return t.slice(1, -1).replace(/''/g, "'");
  if (/^true$/i.test(t)) return true;
  if (/^false$/i.test(t)) return false;
  if (/^null$/i.test(t)) return null;
  return t;
}

/** O texto do `using (...)` ou do `with check (...)` da policy. */
function expressao(resto: string, palavra: RegExp): string | undefined {
  const m = palavra.exec(resto);
  if (!m) return undefined;
  const abre = resto.indexOf('(', m.index + m[0].length - 1);
  return entreParenteses(resto, abre)?.dentro.trim();
}

export function lerPolicy(texto: string, onde: Onde): { tabela: { schema: string; nome: string }; policy: PolicyLida } | undefined {
  const m = CREATE_POLICY.exec(texto);
  if (!m) return undefined;
  const resto = m[3]!;
  // O que vem antes do using/with check: as, for, to.
  const cabeca = resto.split(/\busing\s*\(|\bwith\s+check\s*\(/i)[0]!;
  const comando = (/\bfor\s+(all|select|insert|update|delete)\b/i.exec(cabeca)?.[1]?.toLowerCase() ?? 'all') as PolicyLida['comando'];
  const to = /\bto\s+(.+)$/is.exec(cabeca)?.[1];
  const papeis = to ? to.split(',').map((p) => nomeSql(p)).filter(Boolean) : ['public'];
  const using = expressao(resto, /\busing\s*\(/i);
  const withCheck = expressao(resto, /\bwith\s+check\s*\(/i);
  return {
    tabela: nomeQualificado(m[2]!),
    policy: {
      nome: nomeSql(m[1]!),
      comando,
      papeis,
      permissiva: !/\bas\s+restrictive\b/i.test(cabeca),
      ...(using !== undefined ? { using } : {}),
      ...(withCheck !== undefined ? { with_check: withCheck } : {}),
      onde,
    },
  };
}

export function lerFuncao(texto: string, onde: Onde): FuncaoLida | undefined {
  const m = CREATE_FUNCTION.exec(texto);
  if (!m) return undefined;
  const abre = m.index + m[0].length - 1;
  const args = entreParenteses(texto, abre);
  if (!args) return undefined;
  const depois = texto.slice(args.fim + 1);
  // O corpo: o primeiro bloco $tag$...$tag$, ou a string entre aspas depois do "as".
  const dolar = /\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(depois);
  let corpo = '';
  let atributos = depois;
  if (dolar) {
    const fim = depois.indexOf(dolar[0], dolar.index + dolar[0].length);
    corpo = depois.slice(dolar.index + dolar[0].length, fim < 0 ? undefined : fim);
    atributos = depois.slice(0, dolar.index) + ' ' + (fim < 0 ? '' : depois.slice(fim + dolar[0].length));
  } else {
    const q = /\bas\s+'((?:[^']|'')*)'/is.exec(depois);
    if (q) {
      corpo = q[1]!.replace(/''/g, "'");
      atributos = depois.replace(q[0], ' ');
    } else {
      // corpo SQL padrão (begin atomic ... end / return ...)
      const ba = /\b(begin\s+atomic\b.*|return\s+.*)$/is.exec(depois);
      if (ba) {
        corpo = ba[1]!;
        atributos = depois.slice(0, ba.index);
      }
    }
  }
  const argumentos = args.dentro.replace(/\s+/g, ' ').trim();
  const entradas = argumentos ? dividirVirgulas(argumentos).filter((a) => !/^(out|inout)\s/i.test(a) || /^inout\s/i.test(a)) : [];
  const obrigatorios = entradas.filter((a) => !/\bdefault\b|=/i.test(a) && !/^variadic\s/i.test(a)).length;
  const vol = /\b(immutable|stable|volatile)\b/i.exec(atributos)?.[1]?.toLowerCase() as FuncaoLida['volatilidade'] | undefined;
  return {
    ...nomeQualificado(m[1]!),
    argumentos,
    obrigatorios,
    retorno: (/\breturns\s+(setof\s+\S+|table\s*\([^)]*\)|\S+)/i.exec(atributos)?.[1] ?? '').trim(),
    security_definer: /\bsecurity\s+definer\b/i.test(atributos),
    volatilidade: vol ?? 'volatile',
    anon_executa: true,
    logado_executa: true,
    corpo,
    onde,
  };
}

/** Os nomes de uma lista de objetos de um grant: "table a, b" ou "function f(uuid), g()". */
function objetosDoGrant(alvo: string): { tipo: 'tabela' | 'funcao' | 'todas-tabelas' | 'todas-funcoes' | 'outro'; nomes: Array<{ schema: string; nome: string }> } {
  const t = alvo.trim();
  if (/^all\s+tables\s+in\s+schema\b/i.test(t)) return { tipo: 'todas-tabelas', nomes: t.replace(/^all\s+tables\s+in\s+schema\s+/i, '').split(',').map((s) => ({ schema: nomeSql(s), nome: '*' })) };
  if (/^all\s+(functions|routines)\s+in\s+schema\b/i.test(t)) return { tipo: 'todas-funcoes', nomes: t.replace(/^all\s+(functions|routines)\s+in\s+schema\s+/i, '').split(',').map((s) => ({ schema: nomeSql(s), nome: '*' })) };
  const fn = /^(?:function|routine|procedure)\s+(.*)$/is.exec(t);
  if (fn) return { tipo: 'funcao', nomes: dividirVirgulas(fn[1]!).map((x) => nomeQualificado(x.replace(/\(.*$/s, ''))) };
  if (/^(schema|sequence|all\s+sequences|type|domain|database|language|foreign)\b/i.test(t)) return { tipo: 'outro', nomes: [] };
  return { tipo: 'tabela', nomes: dividirVirgulas(t.replace(/^table\s+/i, '')).map((x) => nomeQualificado(x)) };
}

const chave = (o: { schema: string; nome: string }) => `${o.schema}.${o.nome}`;

/** Os papéis de fora que podem chamar uma função pela API: PUBLIC (todo mundo), o anon e a conta logada. */
const PAPEIS_DE_FORA = ['public', 'anon', 'authenticated'] as const;
type Execucao = Record<(typeof PAPEIS_DE_FORA)[number], boolean>;

/** Os papéis do "to"/"from" de um grant, sem o "with grant option", o "granted by" e o "cascade". */
function papeisDoGrant(texto: string): string[] {
  return texto.replace(/\b(with\s+grant\s+option|granted\s+by\s+\S+|cascade|restrict)\b/gi, '').split(',').map((p) => nomeSql(p)).filter(Boolean);
}

/**
 * Remonta o schema a partir dos arquivos SQL, na ordem dada (a das migrations). `arquivos` é a lista de
 * [nome relativo, conteúdo].
 */
export function lerSchema(arquivos: Array<[string, string]>): SchemaLido {
  const tabelas = new Map<string, TabelaLida>();
  const funcoes = new Map<string, FuncaoLida>();
  const buckets = new Map<string, BucketLido>();
  const doStorage: PolicyLida[] = [];
  // Quem executa cada função (PUBLIC, anon, authenticated), e o padrão das funções novas por schema ("*": todos).
  const execucao = new Map<string, Execucao>();
  const padrao = new Map<string, Execucao>();
  const padraoDe = (schema: string): Execucao => ({ ...(padrao.get(schema) ?? padrao.get('*') ?? { public: true, anon: true, authenticated: true }) });
  for (const [arquivo, sql] of arquivos) {
    for (const cmd of dividirSql(sql)) {
      const texto = cmd.texto;
      const onde = { arquivo, linha: cmd.linha };
      let m: RegExpExecArray | null;
      if ((m = CREATE_TABLE.exec(texto))) {
        const q = nomeQualificado(m[1]!);
        const abre = texto.indexOf('(', m.index + m[0].length);
        const corpo = abre >= 0 && !/\bas\s+select\b/i.test(texto.slice(m[0].length, abre)) ? entreParenteses(texto, abre)?.dentro ?? '' : '';
        const colunas = dividirVirgulas(corpo)
          .filter((c) => !/^(constraint|primary|unique|foreign|check|exclude|like)\b/i.test(c))
          .map((c) => nomeSql(c.split(/\s+/)[0] ?? ''))
          .filter(Boolean);
        const antes = tabelas.get(chave(q));
        tabelas.set(chave(q), { ...q, tipo: 'tabela', rls: antes?.rls ?? false, anon_le: antes?.anon_le ?? true, colunas, policies: antes?.policies ?? [], onde });
        continue;
      }
      if ((m = CREATE_VIEW.exec(texto))) {
        const q = nomeQualificado(m[2]!);
        const opcoes = /\bwith\s*\(([^)]*)\)\s*as\b/i.exec(texto)?.[1] ?? '';
        const invoker = /security_invoker\s*(?:=\s*(true|on|1|yes))?(?:\s*,|\s*$)/i.test(opcoes) && !/security_invoker\s*=\s*(false|off|0|no)/i.test(opcoes);
        tabelas.set(chave(q), { ...q, tipo: m[1] ? 'view materializada' : 'view', rls: false, security_invoker: invoker, anon_le: tabelas.get(chave(q))?.anon_le ?? true, colunas: [], policies: [], onde });
        continue;
      }
      if ((m = ALTER_TABLE.exec(texto))) {
        const t = tabelas.get(chave(nomeQualificado(m[1]!)));
        const acao = m[2]!;
        if (t) {
          if (/\benable\s+row\s+level\s+security\b/i.test(acao)) t.rls = true;
          if (/\bdisable\s+row\s+level\s+security\b/i.test(acao)) t.rls = false;
          const inv = /security_invoker\s*=\s*(true|on|1|yes|false|off|0|no)/i.exec(acao);
          if (inv && t.tipo === 'view') t.security_invoker = /^(true|on|1|yes)$/i.test(inv[1]!);
          for (const add of acao.matchAll(/\badd\s+(?:column\s+)?(?:if\s+not\s+exists\s+)?("?[A-Za-z_][A-Za-z0-9_$]*"?)/gi)) {
            const c = nomeSql(add[1]!);
            if (!/^(constraint|primary|unique|foreign|check)$/.test(c) && !t.colunas.includes(c)) t.colunas.push(c);
          }
        }
        continue;
      }
      if ((m = DROP.exec(texto))) {
        const tipo = m[1]!.toLowerCase();
        if (tipo === 'policy') {
          const p = /^("(?:[^"]|"")+"|\S+)\s+on\s+(.+?)(?:\s+(?:cascade|restrict))?$/is.exec(m[2]!.trim());
          if (p) {
            const t = tabelas.get(chave(nomeQualificado(p[2]!)));
            const nome = nomeSql(p[1]!);
            if (t) t.policies = t.policies.filter((x) => x.nome !== nome);
            if (/^storage\s*\.\s*objects$/i.test(p[2]!.trim())) {
              const i = doStorage.findIndex((x) => x.nome === nome);
              if (i >= 0) doStorage.splice(i, 1);
            }
          }
        } else if (tipo === 'function') {
          for (const x of dividirVirgulas(m[2]!.replace(/\s+(cascade|restrict)\s*$/i, ''))) {
            const k = chave(nomeQualificado(x.replace(/\(.*$/s, '')));
            funcoes.delete(k);
            execucao.delete(k);
          }
        } else {
          for (const x of dividirVirgulas(m[2]!.replace(/\s+(cascade|restrict)\s*$/i, ''))) tabelas.delete(chave(nomeQualificado(x)));
        }
        continue;
      }
      if (CREATE_FUNCTION.test(texto)) {
        const f = lerFuncao(texto, onde);
        if (f) {
          // Redefinida (create or replace): vale o corpo novo, e os grants de antes ficam (o Postgres os guarda).
          funcoes.set(chave(f), f);
          if (!execucao.has(chave(f))) execucao.set(chave(f), padraoDe(f.schema));
        }
        continue;
      }
      if ((m = DEFAULT_PRIVILEGES.exec(texto))) {
        // Só o que vale para as migrations (que rodam como postgres): sem "for role", ou com o postgres nele.
        const papeisDono = m[1] ? m[1].split(',').map((p) => nomeSql(p)) : undefined;
        if (papeisDono && !papeisDono.includes('postgres')) continue;
        if (!/\b(all|execute)\b/i.test(m[4]!)) continue;
        const concede = m[3]!.toLowerCase() === 'grant';
        const papeis = papeisDoGrant(m[6]!);
        for (const s of m[2] ? m[2].split(',').map((x) => nomeSql(x)) : ['*']) {
          const p = padraoDe(s);
          for (const r of PAPEIS_DE_FORA) if (papeis.includes(r)) p[r] = concede;
          padrao.set(s, p);
        }
        continue;
      }
      if (CREATE_POLICY.test(texto)) {
        const p = lerPolicy(texto, onde);
        if (!p) continue;
        if (p.tabela.schema === 'storage' && p.tabela.nome === 'objects') doStorage.push(p.policy);
        else tabelas.get(chave(p.tabela))?.policies.push(p.policy);
        continue;
      }
      if ((m = GRANT.exec(texto))) {
        const concede = m[1]!.toLowerCase() === 'grant';
        const privilegios = m[2]!.toLowerCase();
        const papeis = papeisDoGrant(m[4]!);
        const alvo = objetosDoGrant(m[3]!);
        const leitura = /\b(all|select)\b/.test(privilegios);
        const executa = /\b(all|execute)\b/.test(privilegios);
        // Funções: o grant ou o revoke vale por papel (PUBLIC, anon, authenticated); o último de cada um vence.
        const mudar = (k: string) => {
          const e = execucao.get(k);
          if (e) for (const r of PAPEIS_DE_FORA) if (papeis.includes(r)) e[r] = concede;
        };
        if (alvo.tipo === 'funcao' && executa) for (const o of alvo.nomes) mudar(chave(o));
        if (alvo.tipo === 'todas-funcoes' && executa) for (const f of funcoes.values()) if (alvo.nomes.some((s) => s.schema === f.schema)) mudar(chave(f));
        if (!papeis.includes('anon')) continue;
        if (alvo.tipo === 'tabela' && leitura) for (const o of alvo.nomes) { const t = tabelas.get(chave(o)); if (t) t.anon_le = concede; }
        if (alvo.tipo === 'todas-tabelas' && leitura) for (const t of tabelas.values()) if (alvo.nomes.some((s) => s.schema === t.schema)) t.anon_le = concede;
        continue;
      }
      if ((m = INSERT_BUCKET.exec(texto))) {
        const cols = m[1]!.split(',').map((c) => nomeSql(c));
        let resto = m[2]!;
        let abre = resto.indexOf('(');
        while (abre >= 0) {
          const tupla = entreParenteses(resto, abre);
          if (!tupla) break;
          const vals = dividirVirgulas(tupla.dentro).map(literal);
          const id = vals[cols.indexOf('id')] ?? vals[cols.indexOf('name')];
          if (typeof id === 'string') buckets.set(id, { id, publico: vals[cols.indexOf('public')] === true, onde });
          resto = resto.slice(tupla.fim + 1);
          if (!/^\s*,/.test(resto)) break;
          abre = resto.indexOf('(');
        }
        continue;
      }
    }
  }
  for (const [k, f] of funcoes) {
    const e = execucao.get(k) ?? padraoDe(f.schema);
    f.anon_executa = e.anon || e.public;
    f.logado_executa = e.authenticated || e.public;
  }
  return {
    tabelas: [...tabelas.values()],
    funcoes: [...funcoes.values()],
    buckets: [...buckets.values()],
    policies_do_storage: doStorage,
    arquivos: arquivos.map(([a]) => a),
  };
}
