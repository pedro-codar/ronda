// O banco local do projeto. A inspeção só lê (withReadOnly); quem escreve é o cenário (withWrite).
// O pacote pg é carregado só quando o banco é usado: o modo rápido roda sem `npm install` (o plugin recém-instalado
// não traz node_modules), e só o completo precisa dele.
import type pg from 'pg';
import { join } from 'node:path';
import { assertLocalUrl } from './guard.ts';
import { ConfigError } from './projeto.ts';

let pgCarregado: typeof pg | undefined;

async function carregarPg(): Promise<typeof pg> {
  if (pgCarregado) return pgCarregado;
  try {
    pgCarregado = (await import('pg')).default;
    return pgCarregado;
  } catch {
    const pasta = join(import.meta.dirname, '..');
    throw new ConfigError(`o modo completo precisa do pacote pg, que ainda não está instalado no Ronda. Rode uma vez: npm install --omit=dev --prefix "${pasta}"`);
  }
}

/**
 * Monta a configuração do cliente pg campo a campo, a partir de uma URL já validada. Nunca se entrega
 * uma connection string ao pg: o parser dele aceita ?host=, ?hostaddr=, truques de sslmode e as
 * variáveis de ambiente PG*, e a trava tem de ser a única coisa que decide onde se conecta.
 */
export function clientConfig(dbUrl: URL): pg.ClientConfig {
  assertLocalUrl(dbUrl.href, 'banco local');
  return {
    host: dbUrl.hostname.replace(/^\[|\]$/g, ''),
    port: dbUrl.port ? Number(dbUrl.port) : 5432,
    user: decodeURIComponent(dbUrl.username) || 'postgres',
    password: decodeURIComponent(dbUrl.password),
    database: decodeURIComponent(dbUrl.pathname.replace(/^\//, '')) || 'postgres',
    ssl: false,
    application_name: 'ronda',
    connectionTimeoutMillis: 5_000,
    // Segunda trava, do lado do servidor: toda transação desta sessão é só leitura.
    options: '-c default_transaction_read_only=on -c statement_timeout=30000',
  };
}

/**
 * Roda `work` dentro de uma transação READ ONLY que é sempre desfeita. Mesmo que uma consulta tentasse
 * escrever, o Postgres recusaria (SQLSTATE 25006).
 */
export async function withReadOnly<T>(dbUrl: URL, work: (client: pg.Client) => Promise<T>): Promise<T> {
  const { Client } = await carregarPg();
  const client = new Client(clientConfig(dbUrl));
  await client.connect();
  try {
    await client.query('BEGIN TRANSACTION READ ONLY');
    try {
      return await work(client);
    } finally {
      // Um rollback que falha nunca pode esconder o erro original.
      await client.query('ROLLBACK').catch(() => undefined);
    }
  } finally {
    await client.end();
  }
}

/**
 * O único jeito de o Ronda escrever no banco: uma transação, confirmada só se `work` terminar, desfeita
 * em qualquer erro. Só o cenário (criar e apagar) usa; a inspeção nunca.
 */
export async function withWrite<T>(dbUrl: URL, work: (client: pg.Client) => Promise<T>): Promise<T> {
  const config = clientConfig(dbUrl);
  config.options = '-c statement_timeout=60000';
  const { Client } = await carregarPg();
  const client = new Client(config);
  await client.connect();
  try {
    await client.query('BEGIN');
    try {
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    }
  } finally {
    await client.end();
  }
}
