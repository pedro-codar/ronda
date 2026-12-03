// Leitor mínimo do supabase/config.toml: só o que o Ronda precisa (as portas e os fatos do `descobrir`).
// Seções [a] e [a.b], linhas `chave = valor` com número, texto entre aspas ou booleano. Listas numa linha só
// (`schemas = ["public"]`) só com `{ listas: true }`; o resto (tabelas em linha, listas de várias linhas) é
// ignorado.

export type TomlValue = string | number | boolean;
export type Toml = Record<string, Record<string, TomlValue>>;
export type TomlComListas = Record<string, Record<string, TomlValue | TomlValue[]>>;

function parseValue(raw: string): TomlValue | undefined {
  const v = raw.trim();
  if (/^-?\d+$/.test(v)) return Number(v);
  if (v === 'true' || v === 'false') return v === 'true';
  const quoted = /^"((?:[^"\\]|\\.)*)"$/.exec(v) ?? /^'([^']*)'$/.exec(v);
  if (quoted) return quoted[1]!;
  return undefined;
}

/** `["a", "b"]` numa linha só; um item que não é valor simples desfaz a lista. */
function parseList(raw: string): TomlValue[] | undefined {
  const m = /^\[(.*)\]$/.exec(raw.trim());
  if (!m) return undefined;
  const corpo = m[1]!.trim();
  if (!corpo) return [];
  const itens = corpo.match(/"(?:[^"\\]|\\.)*"|'[^']*'|[^,\s]+/g) ?? [];
  const out: TomlValue[] = [];
  for (const item of itens) {
    const v = parseValue(item);
    if (v === undefined) return undefined;
    out.push(v);
  }
  return out;
}

/** Tira o comentário do fim da linha, sem cortar um "#" dentro de aspas. */
function stripComment(line: string): string {
  let quote: string | undefined;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quote) {
      if (c === '\\' && quote === '"') i++;
      else if (c === quote) quote = undefined;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '#') return line.slice(0, i);
  }
  return line;
}

/** As seções com as chaves simples. As chaves de fora de seção ficam na seção "". */
export function parseToml(source: string): Toml;
export function parseToml(source: string, opts: { listas: true }): TomlComListas;
export function parseToml(source: string, opts: { listas?: boolean } = {}): TomlComListas {
  const out: TomlComListas = { '': {} };
  let section = '';
  for (const rawLine of source.split(/\r?\n/)) {
    const line = stripComment(rawLine).trim();
    if (!line) continue;
    const header = /^\[([A-Za-z0-9_.-]+)\]$/.exec(line);
    if (header) {
      section = header[1]!;
      out[section] ??= {};
      continue;
    }
    const kv = /^([A-Za-z0-9_-]+)\s*=\s*(.+)$/.exec(line);
    if (!kv) continue;
    const value = parseValue(kv[2]!) ?? (opts.listas ? parseList(kv[2]!) : undefined);
    if (value !== undefined) out[section]![kv[1]!] = value;
  }
  return out;
}

/** Um número de porta da seção, ou o padrão do Supabase quando a linha não está lá. */
export function portOf(toml: Toml, section: string, fallback: number, key = 'port'): number {
  const v = toml[section]?.[key];
  if (v === undefined) return fallback;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 65535) {
    throw new Error(`[${section}] ${key} no config.toml não é uma porta válida.`);
  }
  return v;
}
