// Os limites de tentativas do Auth do Supabase, para o `req` (como o `mapa` mostra): repetir menos vezes que o
// limite não prova "sem limite", o Auth deixaria passar de qualquer jeito. O limite vem da seção [auth.rate_limit]
// do supabase/config.toml do projeto (o que vale no local); sem a seção ou sem a chave, vale o padrão do Supabase.
// A produção usa o do painel, que o local não enxerga: o veredito do local pede conferir o painel.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseToml } from './toml.ts';

/** O padrão do Supabase quando o config.toml não diz nada (o mesmo do `supabase init`). */
export const LIMITES_PADRAO: Readonly<Record<string, number>> = {
  email_sent: 2,
  sms_sent: 30,
  anonymous_users: 30,
  token_refresh: 150,
  sign_in_sign_ups: 30,
  token_verifications: 30,
};

const JANELAS: Record<string, string> = {
  email_sent: 'por hora',
  sms_sent: 'por hora',
  anonymous_users: 'por hora, por IP',
  token_refresh: 'a cada 5 minutos, por IP',
  sign_in_sign_ups: 'a cada 5 minutos, por IP',
  token_verifications: 'a cada 5 minutos, por IP',
};

export interface LimiteDoAuth {
  chave: string;
  max: number;
  janela: string;
  /** De onde veio: o config.toml, ou o padrão do Supabase. */
  fonte: string;
}

/** Qual chave do [auth.rate_limit] vale para um caminho do Auth (undefined: fora do Auth, ou sem limite conhecido). */
export function chaveDoLimite(path: string, body?: unknown): string | undefined {
  const url = new URL(path, 'http://local');
  const rota = url.pathname.replace(/^\/auth\/v1\//, '');
  if (rota === url.pathname) return undefined;
  const temTelefone = !!body && typeof body === 'object' && typeof (body as { phone?: unknown }).phone === 'string';
  if (rota === 'token') return url.searchParams.get('grant_type') === 'refresh_token' ? 'token_refresh' : 'sign_in_sign_ups';
  if (rota === 'signup') {
    const anonimo = !!body && typeof body === 'object' && !('email' in (body as object)) && !temTelefone;
    return anonimo ? 'anonymous_users' : 'sign_in_sign_ups';
  }
  if (rota === 'verify') return 'token_verifications';
  if (['otp', 'magiclink', 'recover', 'resend'].includes(rota)) return temTelefone ? 'sms_sent' : 'email_sent';
  return undefined;
}

/** O limite do Auth para o caminho, lido do texto do config.toml (undefined: o arquivo não existe). */
export function limiteDoAuth(path: string, configToml: string | undefined, body?: unknown, arquivo = 'supabase/config.toml'): LimiteDoAuth | undefined {
  const chave = chaveDoLimite(path, body);
  if (!chave) return undefined;
  const secao = configToml === undefined ? undefined : parseToml(configToml)['auth.rate_limit'];
  const doArquivo = secao?.[chave];
  if (typeof doArquivo === 'number') return { chave, max: doArquivo, janela: JANELAS[chave] ?? '', fonte: `${arquivo}, [auth.rate_limit]` };
  const porque = configToml === undefined ? 'sem o config.toml' : secao ? `o [auth.rate_limit] do ${arquivo} não tem ${chave}` : `o ${arquivo} não tem [auth.rate_limit]`;
  return { chave, max: LIMITES_PADRAO[chave]!, janela: JANELAS[chave] ?? '', fonte: `padrão do Supabase (${porque})` };
}

/** O mesmo, lendo o config.toml do projeto. */
export function limiteDoAuthNoProjeto(raiz: string, path: string, body?: unknown): LimiteDoAuth | undefined {
  const file = join(raiz, 'supabase', 'config.toml');
  return limiteDoAuth(path, existsSync(file) ? readFileSync(file, 'utf8') : undefined, body);
}

export const limiteEmTexto = (l: LimiteDoAuth): string => `${l.chave} = ${l.max} ${l.janela} (${l.fonte})`;
