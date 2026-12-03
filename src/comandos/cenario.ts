// `ronda cenario criar|conferir|apagar`: o cenário que o perfil do projeto declara.
//
//   criar     roda o SQL de apagar e depois o de criar, numa transação só (rodar de novo não estraga nada), e
//             esquece os logins guardados (as contas foram refeitas)
//   conferir  o controle positivo, pela API: cada conta entra, e a dona de cada canário o lê; com o perfil
//             (.ronda/perfil.json), confere também o perfil e a coerência dele com o cenário
//   apagar    roda o SQL de apagar
//
// Só aqui o Ronda escreve no banco. A inspeção (o `req`) só lê o banco, e escreve só pela API, como o app.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { withWrite } from '../db.ts';
import { apiRequest, loginSession } from '../http.ts';
import { preencher, valoresDasMarcas, type Cenario } from '../perfil.ts';
import { PERFIL_JSON, temPerfil } from '../perfil-projeto.ts';
import { conferirPerfil, linhasDaConferencia } from './perfil.ts';
import { forgetAllSessions } from '../sessoes.ts';
import type { Contexto } from '../contexto.ts';

function sql(ctx: Contexto, rel: string): string {
  return readFileSync(join(ctx.projeto.rondaDir, rel), 'utf8');
}

export async function runCenarioCriar(ctx: Contexto, out: (t: string) => void = console.log): Promise<number> {
  const cenario = ctx.cenario();
  await withWrite(ctx.projeto.dbUrl, async (c) => {
    await c.query(sql(ctx, cenario.sql.apagar));
    await c.query(sql(ctx, cenario.sql.criar));
  });
  forgetAllSessions({ file: ctx.dirs.sessoes, locksDir: ctx.dirs.travas });
  out(`Cenário criado no banco local (${ctx.projeto.dbUrl.host}): ${Object.keys(cenario.contas).length} contas, ${cenario.canarios.length} canários.`);
  out('Confira com: cenario conferir');
  return 0;
}

export async function runCenarioApagar(ctx: Contexto, out: (t: string) => void = console.log): Promise<number> {
  const cenario = ctx.cenario();
  await withWrite(ctx.projeto.dbUrl, async (c) => {
    await c.query(sql(ctx, cenario.sql.apagar));
  });
  forgetAllSessions({ file: ctx.dirs.sessoes, locksDir: ctx.dirs.travas });
  out(`Cenário apagado do banco local (${ctx.projeto.dbUrl.host}).`);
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
      tokens[c.apelido] = (await loginSession(ctx.projeto.apiUrl, anon, c.email, cenario.senha)).access_token;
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
  out(ok ? 'Cenário de pé: toda conta entra e toda dona lê o próprio canário.' : 'Cenário com problema: sem o controle positivo, nenhum "protegido" prova nada. Rode "cenario criar".');
  if (ok && !perfilOk) out('O cenário está de pé, mas o perfil tem problema: corrija o perfil e confira de novo.');
  return ok && perfilOk ? 0 : 1;
}
