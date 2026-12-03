// `ronda cenario criar|conferir|apagar`: o cenário que o perfil do projeto declara.
//
//   criar     roda o SQL de apagar e depois o de criar, numa transação só (rodar de novo não estraga nada), e
//             esquece os logins guardados (as contas foram refeitas)
//   conferir  o controle positivo, pela API: cada conta entra, e a dona de cada canário o lê; com o perfil
//             (.ronda/perfil.json), confere também o perfil e a coerência dele com o cenário
//   apagar    tira os arquivos que o req subiu ao Storage (pela API, como quem subiu), as contas novas que o req
//             cadastrou (e as linhas que apontam para elas sem cascata) e roda o SQL de apagar
//
// Só aqui o Ronda escreve no banco. A inspeção (o `req`) só lê o banco, e escreve só pela API, como o app.
import { withWrite } from '../db.ts';
import { conferirPistas, linhaDasPistas, sqlDaPista } from '../pista.ts';
import { apiRequest } from '../http.ts';
import { preencher, valoresDasMarcas, type Cenario } from '../perfil.ts';
import { PERFIL_JSON, temPerfil } from '../perfil-projeto.ts';
import { conferirPerfil, linhasDaConferencia } from './perfil.ts';
import { ehEmailDeContaNova, esquecerContasNovas, lerContasNovas, sqlApagarReferencia, SQL_REFERENCIAS_A_USUARIOS } from '../contas-novas.ts';
import { esquecerEnviados, lerEnviados } from '../enviados.ts';
import { credentialsFor, forgetAllSessions, parseSender } from '../sessoes.ts';
import type { Contexto } from '../contexto.ts';

/** O SQL do cenário, na pista do comando (o marcador {{pista}} trocado pelo número dela). */
function sql(ctx: Contexto, rel: string): string {
  return sqlDaPista(ctx.projeto, rel, ctx.pista);
}

const naPista = (ctx: Contexto): string => (ctx.pista === 1 ? '' : ` da pista ${ctx.pista}`);

export async function runCenarioCriar(ctx: Contexto, out: (t: string) => void = console.log): Promise<number> {
  const cenario = ctx.cenario();
  await withWrite(ctx.projeto.dbUrl, async (c) => {
    await c.query(sql(ctx, cenario.sql.apagar));
    await c.query(sql(ctx, cenario.sql.criar));
  });
  forgetAllSessions({ file: ctx.dirs.sessoes, locksDir: ctx.dirs.travas });
  out(`Cenário${naPista(ctx)} criado no banco local (${ctx.projeto.dbUrl.host}): ${Object.keys(cenario.contas).length} contas, ${cenario.canarios.length} canários.`);
  out(`Confira com: cenario conferir${ctx.pista === 1 ? '' : ` --pista ${ctx.pista}`}`);
  return 0;
}

/** Tira do Storage local os arquivos que o req subiu, como quem subiu. Devolve os que ficaram. */
async function apagarEnviados(ctx: Contexto, out: (t: string) => void): Promise<string[]> {
  const enviados = lerEnviados(ctx.dirs.enviados);
  if (!enviados.length) return [];
  const cenario = ctx.cenario();
  const novas = lerContasNovas(ctx.dirs.contasNovas);
  const sessions = { file: ctx.dirs.sessoes, locksDir: ctx.dirs.travas };
  const anon = ctx.anon();
  const tirados: string[] = [];
  const ficaram: string[] = [];
  for (const a of enviados) {
    try {
      const { token } = await credentialsFor(ctx.projeto.apiUrl, anon, parseSender(a.como, cenario, novas), cenario.senha, sessions);
      const res = await apiRequest(ctx.projeto.apiUrl, { method: 'DELETE', path: a.caminho, apiKey: anon, token });
      if (res.status >= 200 && res.status < 300) tirados.push(a.caminho);
      else ficaram.push(`${a.caminho} (HTTP ${res.status} como ${a.como})`);
    } catch (err) {
      ficaram.push(`${a.caminho} (${(err as Error).message.split('\n')[0]})`);
    }
  }
  esquecerEnviados(tirados, { file: ctx.dirs.enviados, locksDir: ctx.dirs.travas });
  out(`Arquivos que o req subiu ao Storage: ${tirados.length} tirado(s)${ficaram.length ? `, ${ficaram.length} ficaram` : ''}.`);
  return ficaram;
}

export async function runCenarioApagar(ctx: Contexto, out: (t: string) => void = console.log): Promise<number> {
  const cenario = ctx.cenario();
  const ficaram = await apagarEnviados(ctx, out);
  const novas = lerContasNovas(ctx.dirs.contasNovas).map((c) => c.email).filter(ehEmailDeContaNova);
  const r = await withWrite(ctx.projeto.dbUrl, async (c) => {
    let contas = 0;
    let linhas = 0;
    if (novas.length) {
      const ids = (await c.query<{ id: string }>('select id from auth.users where email = any($1::text[])', [novas])).rows.map((x) => x.id);
      if (ids.length) {
        const refs = (await c.query<{ schema: string; tabela: string; coluna: string }>(SQL_REFERENCIAS_A_USUARIOS)).rows;
        for (const ref of refs) linhas += (await c.query(sqlApagarReferencia(ref), [ids])).rowCount ?? 0;
        contas = (await c.query('delete from auth.users where id = any($1::uuid[])', [ids])).rowCount ?? 0;
      }
    }
    await c.query(sql(ctx, cenario.sql.apagar));
    return { contas, linhas };
  });
  esquecerContasNovas(novas, { file: ctx.dirs.contasNovas, locksDir: ctx.dirs.travas });
  forgetAllSessions({ file: ctx.dirs.sessoes, locksDir: ctx.dirs.travas });
  if (novas.length) {
    out(`Contas novas que o req cadastrou: ${r.contas} apagada(s) do Auth local${r.linhas ? `, com ${r.linhas} linha(s) que apontavam para elas sem cascata` : ''}.`);
  }
  out(`Cenário${naPista(ctx)} apagado do banco local (${ctx.projeto.dbUrl.host}).`);
  if (ficaram.length) {
    out(`Ficaram no Storage (apague pelo req, com DELETE, como quem pode): ${ficaram.join('; ')}`);
    return 1;
  }
  return 0;
}

export interface Conferencia {
  contas: Array<{ apelido: string; ok: boolean; erro?: string }>;
  canarios: Array<{ tabela: string; dono: string; status: number; linhas: number; marca: boolean; ok: boolean }>;
}

/** O controle positivo: cada conta entra e a dona de cada canário lê a linha dele pela API. */
export async function conferir(ctx: Contexto, cenario: Cenario = ctx.cenario()): Promise<Conferencia> {
  const anon = ctx.anon();
  const tokens: Record<string, string> = {};
  const contas: Conferencia['contas'] = [];
  for (const c of Object.values(cenario.contas)) {
    try {
      // O login fica guardado (o req o reaproveita): com várias pistas, o limite de entradas do Auth por endereço
      // é de todas juntas.
      tokens[c.apelido] = (await credentialsFor(ctx.projeto.apiUrl, anon, { kind: 'user', conta: c }, cenario.senha, { file: ctx.dirs.sessoes, locksDir: ctx.dirs.travas })).token;
      contas.push({ apelido: c.apelido, ok: true });
    } catch (err) {
      contas.push({ apelido: c.apelido, ok: false, erro: (err as Error).message.split('\n')[0]! });
    }
  }
  const valores = valoresDasMarcas(cenario);
  const canarios: Conferencia['canarios'] = [];
  for (const k of cenario.canarios) {
    const token = tokens[k.dono];
    if (!token) {
      canarios.push({ tabela: k.tabela, dono: k.dono, status: 0, linhas: 0, marca: false, ok: false });
      continue;
    }
    const res = await apiRequest(ctx.projeto.apiUrl, { method: 'GET', path: `/rest/v1/${k.tabela}?${preencher(k.filtro, valores)}`, apiKey: anon, token });
    let linhas = 0;
    try {
      const body = JSON.parse(res.text) as unknown;
      linhas = Array.isArray(body) ? body.length : 0;
    } catch {
      // resposta que não é JSON: zero linhas
    }
    const marca = res.text.includes(k.texto);
    canarios.push({ tabela: k.tabela, dono: k.dono, status: res.status, linhas, marca, ok: res.status === 200 && linhas > 0 && marca });
  }
  return { contas, canarios };
}

export async function runCenarioConferir(ctx: Contexto, out: (t: string) => void = console.log): Promise<number> {
  let perfilOk = true;
  if (temPerfil(ctx.projeto)) {
    const p = await conferirPerfil(ctx);
    for (const l of linhasDaConferencia(p)) out(l);
    perfilOk = p.problemas.length === 0;
  } else {
    out(`Perfil: o projeto ainda não tem ${PERFIL_JSON} (quem o escreve é o "iniciar"); conferindo só o cenário.`);
  }
  const r = await conferir(ctx);
  out('Contas do cenário:');
  for (const c of r.contas) out(`  ${c.ok ? 'entra   ' : 'NÃO ENTRA'} ${c.apelido}${c.erro ? ` (${c.erro})` : ''}`);
  out('Controle positivo (a dona lê o próprio canário pela API):');
  for (const k of r.canarios) {
    out(`  ${k.ok ? 'lê      ' : 'NÃO LÊ  '} ${k.tabela} como ${k.dono}: HTTP ${k.status}, ${k.linhas} linha(s)${k.marca ? ', com a marca' : ', sem a marca'}`);
  }
  const ok = r.contas.every((c) => c.ok) && r.canarios.every((k) => k.ok);
  try {
    out(linhaDasPistas(conferirPistas(ctx.lab?.dev ?? ctx.projeto)));
  } catch {
    // sem o cenário em disco, o conferir já disse
  }
  out(ok ? 'Cenário de pé: toda conta entra e toda dona lê o próprio canário.' : 'Cenário com problema: sem o controle positivo, nenhum "protegido" prova nada. Rode "cenario criar".');
  if (ok && !perfilOk) out('O cenário está de pé, mas o perfil tem problema: corrija o perfil e confira de novo.');
  return ok && perfilOk ? 0 : 1;
}
