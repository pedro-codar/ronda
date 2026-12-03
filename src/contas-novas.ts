// As contas novas: as que o `req` cadastra na hora, como qualquer visitante pelo cadastro público.
//
// Um envio com {{email_novo}} gera um e-mail e uma senha que ninguém usou ({{senha_nova}} é a senha dele) e
// guarda o par em <projeto>/.ronda/dados/contas-novas.json (fora do git, só desta máquina), como as contas do
// cenário: a senha fica no arquivo de dados, nunca na evidência. Depois, `--como nova` manda como a última conta
// nova (ou `--como <e-mail>` como uma delas), e {{email_nova}} e {{senha_nova}} são as dela.
//
// Para o reteste, quem explora é sempre "nova": o achado de "qualquer um que se cadastra" fecha com outra conta
// nova, porque o atacante é o cadastro público, não aquele e-mail. O `cenario apagar` tira todas do banco local.
import { existsSync, readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { withLock, writeFileAtomic } from './lock.ts';

/** O `--como` (e o atacante da rodada) de quem se cadastrou na hora. */
export const CONTA_NOVA = 'nova';
/** O domínio dos e-mails gerados: só conta deste domínio é apagada pelo `cenario apagar`. */
export const DOMINIO_CONTA_NOVA = 'nova.ronda.test';
const EMAIL_NOVO = /^nova-[a-z0-9]+-[a-f0-9]{6}@nova\.ronda\.test$/;

/** As marcas da conta nova: {{email_novo}} gera; {{email_nova}} e {{senha_nova}} são da gerada ou da última. */
export const MARCAS_DA_CONTA_NOVA = ['email_novo', 'email_nova', 'senha_nova'] as const;

export interface ContaNova {
  email: string;
  /** Senha gerada, só do banco local. Fica no arquivo de dados; nunca vai para a evidência. */
  senha: string;
  /** Data e hora ISO em que o envio com {{email_novo}} saiu. */
  criada: string;
  area: string;
  /** A evidência do envio que a criou. */
  evidencia: string;
  /** O HTTP do envio que a criou (o cadastro pode ter sido recusado). */
  status: number;
  /** O envio foi o cadastro do Auth (/auth/v1/signup)? Só essa conta tem a senha gerada e serve ao --como. */
  peloCadastro: boolean;
  /**
   * O req pode confirmá-la pela caixa local? Só quando o e-mail foi gerado no próprio cadastro (é do atacante).
   * O cadastro com o e-mail que veio de outro envio (o convite que a empresa mandou) nunca é confirmado.
   */
  confirmavel?: boolean;
  /** "não exigida" (o cadastro já devolveu sessão), "pendente" ou "pelo e-mail local (evidência <id>)". */
  confirmacao: string;
}

export interface ArquivoContasNovas {
  file: string;
  locksDir: string;
}

/** Um e-mail e uma senha que ninguém usou. A senha cumpre as regras comuns do Auth (letras, número, símbolo). */
export function gerarContaNova(agora = Date.now()): { email: string; senha: string } {
  const email = `nova-${agora.toString(36)}-${randomBytes(3).toString('hex')}@${DOMINIO_CONTA_NOVA}`;
  const senha = `Rn-${randomBytes(12).toString('base64url').replace(/[^A-Za-z0-9]/g, 'x')}-9a!`;
  return { email, senha };
}

/** O e-mail é de uma conta que o `req` gerou? (Só essas o `cenario apagar` remove.) */
export function ehEmailDeContaNova(email: string): boolean {
  return EMAIL_NOVO.test(email);
}

export function lerContasNovas(file: string): ContaNova[] {
  try {
    if (!existsSync(file)) return [];
    const raw = JSON.parse(readFileSync(file, 'utf8')) as { contas?: ContaNova[] };
    return Array.isArray(raw.contas) ? raw.contas.filter((c) => c && ehEmailDeContaNova(c.email) && typeof c.senha === 'string') : [];
  } catch {
    return [];
  }
}

function mudar(f: ArquivoContasNovas, change: (contas: ContaNova[]) => ContaNova[]): void {
  withLock(
    'contas-novas',
    () => {
      const contas = change(lerContasNovas(f.file));
      writeFileAtomic(f.file, `${JSON.stringify({ contas }, null, 2)}\n`);
    },
    { dir: f.locksDir, what: 'gravar as contas novas' },
  );
}

export function guardarContaNova(conta: ContaNova, f: ArquivoContasNovas): void {
  mudar(f, (contas) => [...contas.filter((c) => c.email !== conta.email), conta]);
}

export function marcarConfirmacao(email: string, confirmacao: string, f: ArquivoContasNovas): void {
  mudar(f, (contas) => contas.map((c) => (c.email === email ? { ...c, confirmacao } : c)));
}

export function esquecerContasNovas(emails: readonly string[], f: ArquivoContasNovas): void {
  mudar(f, (contas) => contas.filter((c) => !emails.includes(c.email)));
}

/** A última conta nova que o cadastro do Auth aceitou (HTTP 2xx no /auth/v1/signup). */
export function ultimaContaNova(contas: readonly ContaNova[]): ContaNova | undefined {
  return [...contas].reverse().find((c) => c.peloCadastro && c.status >= 200 && c.status < 300);
}

/** O `--como` que é de conta nova: "nova" (a última) ou o e-mail de uma delas. */
export function contaNovaDoComo(como: string, contas: readonly ContaNova[]): ContaNova | undefined {
  const c = como.trim().toLowerCase();
  if (c === CONTA_NOVA) return ultimaContaNova(contas);
  return contas.find((x) => x.email === c && x.peloCadastro);
}

/** O `--como` pede uma conta nova (mesmo que ainda não exista nenhuma)? */
export function pedeContaNova(como: string): boolean {
  const c = como.trim().toLowerCase();
  return c === CONTA_NOVA || ehEmailDeContaNova(c);
}

/** O que o Auth respondeu ao cadastro diz que ele já entrou (a confirmação de e-mail não é exigida)? */
export function cadastroJaEntrou(text: string): boolean {
  try {
    const body = JSON.parse(text) as { access_token?: unknown; session?: { access_token?: unknown } };
    return typeof body.access_token === 'string' || typeof body.session?.access_token === 'string';
  } catch {
    return false;
  }
}

/**
 * O SQL que tira as contas novas do banco local (o `cenario apagar` roda, numa transação). Antes de apagar o
 * usuário, apaga as linhas que apontam para ele sem cascata (o que a conta criou e o banco não leva junto).
 */
export const SQL_REFERENCIAS_A_USUARIOS = `
select n.nspname as schema, cl.relname as tabela, a.attname as coluna
  from pg_constraint c
  join pg_class cl on cl.oid = c.conrelid
  join pg_namespace n on n.oid = cl.relnamespace
  join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
 where c.contype = 'f' and c.confrelid = 'auth.users'::regclass and array_length(c.conkey, 1) = 1
   and c.confdeltype <> 'c'
   and n.nspname not in ('auth', 'storage', 'realtime', 'supabase_functions', 'extensions', 'graphql', 'graphql_public', 'vault', 'pgsodium', 'net', 'cron')
 order by 1, 2, 3`;

const quoteIdent = (name: string) => `"${name.replaceAll('"', '""')}"`;

export function sqlApagarReferencia(ref: { schema: string; tabela: string; coluna: string }): string {
  return `delete from ${quoteIdent(ref.schema)}.${quoteIdent(ref.tabela)} where ${quoteIdent(ref.coluna)} = any($1::uuid[])`;
}
