// `ronda token`: as chaves do Supabase local e os logins das contas do cenário, prontos para `eval`, para
// refazer no terminal os curls das evidências (ANON_KEY, TOKEN_<CONTA> e AUTORIZACAO_<NOME>, o Authorization
// próprio que o cenário declara). O token vale por uma hora. A inspeção
// em si não usa isto: toda requisição dela passa pelo `req`.
import { CONTA_NOVA, lerContasNovas, ultimaContaNova } from '../contas-novas.ts';
import { loginSession } from '../http.ts';
import { autorizacaoDoCenario, autorizacaoVariable } from './req.ts';
import { credentialsFor, tokenVariable } from '../sessoes.ts';
import type { Contexto } from '../contexto.ts';

const shellQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** As linhas `export NOME='valor'`. */
export function tokenLines(anon: string, tokens: Array<[apelido: string, token: string]>): string[] {
  return [`export ANON_KEY=${shellQuote(anon)}`, ...tokens.map(([apelido, t]) => `export ${tokenVariable(apelido)}=${shellQuote(t)}`)];
}

export async function runToken(ctx: Contexto, out: (t: string) => void = console.log, err: (t: string) => void = console.error): Promise<number> {
  const cenario = ctx.cenario();
  const anon = ctx.anon();
  const tokens: Array<[string, string]> = [];
  for (const c of Object.values(cenario.contas)) {
    try {
      // O login guardado vale (o mesmo que o req usa): com várias pistas, o limite de entradas do Auth é de todas.
      tokens.push([c.apelido, (await credentialsFor(ctx.projeto.apiUrl, anon, { kind: 'user', conta: c }, cenario.senha, { file: ctx.dirs.sessoes, locksDir: ctx.dirs.travas })).token]);
    } catch (e) {
      throw new Error(`${(e as Error).message}. As contas do cenário existem? Rode "cenario conferir" (ou "cenario criar").`);
    }
  }
  // A última conta nova, se houver (o curl das evidências dela usa $TOKEN_NOVA).
  const nova = ultimaContaNova(lerContasNovas(ctx.dirs.contasNovas));
  if (nova) {
    try {
      tokens.push([CONTA_NOVA, (await loginSession(ctx.projeto.apiUrl, anon, nova.email, nova.senha)).access_token]);
    } catch (e) {
      err(`(a conta nova ${nova.email} não entrou: ${(e as Error).message.split('\n')[0]})`);
    }
  }
  for (const line of tokenLines(anon, tokens)) out(line);
  for (const nome of Object.keys(cenario.autorizacoes ?? {})) {
    try {
      out(`export ${autorizacaoVariable(nome)}=${shellQuote(autorizacaoDoCenario(nome, cenario).valor)}`);
    } catch (e) {
      err(`(a autorização ${nome} ficou de fora: ${(e as Error).message})`);
    }
  }
  err('(vale por uma hora; carregue no shell com: eval "$(node <pasta do Ronda>/src/cli.ts token --projeto <pasta>)")');
  return 0;
}
