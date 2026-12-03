// `ronda pista abrir|lista|fechar`: as pistas (src/pista.ts), um cenário por inspeção que corre ao mesmo tempo.
//
//   abrir   reserva a menor pista livre (de 2 a 9), com o "para quê" e as áreas dela; monta o cenário da pista
//           (o SQL do perfil com o marcador {{pista}} trocado) e o confere pela API; confere também que o
//           cenário das outras pistas continua no banco (as contas e as linhas dos canários)
//   lista   quem está em cada pista, o exclusivo, o teto da máquina e o padrão do perfil
//   fechar  apaga o cenário da pista (as contas, as linhas, as contas novas e os arquivos que o req subiu nela),
//           confere que nada dela ficou e que nada das outras saiu, solta o exclusivo se era dela e a reserva
import { existsSync } from 'node:fs';
import { withReadOnly } from '../db.ts';
import { abrirContexto, type Contexto } from '../contexto.ts';
import { descreverExclusivo, esperarExclusivo, exclusivoAtual, pistaDoExclusivo, soltarExclusivo } from '../exclusivo.ts';
import { carregarPerfil, temPerfil } from '../perfil-projeto.ts';
import {
  cenarioDaPista,
  conferirPistas,
  descreverReserva,
  linhaDasPistas,
  MAX_PISTA,
  pistasNoBanco,
  relatorioDaPista,
  reservarPista,
  reservas,
  soltarPista,
  tetoDaMaquina,
} from '../pista.ts';
import { ConfigError } from '../projeto.ts';
import { conferir, runCenarioApagar, runCenarioCriar } from './cenario.ts';
import { UsageError } from './uso.ts';

/** O que de uma pista está no banco: as contas (pelo e-mail) e as linhas dos canários (pelo texto). */
export interface NoBanco {
  pista: number;
  contas: { tem: number; de: number };
  canarios: { tem: number; de: number };
}

/** Lê do banco (só leitura) o que de cada pista está lá. */
export async function oQueEstaNoBanco(ctx: Pick<Contexto, 'projeto'>, pistas: readonly number[], rondaDe = ctx.projeto): Promise<NoBanco[]> {
  const out: NoBanco[] = [];
  await withReadOnly(ctx.projeto.dbUrl, async (c) => {
    for (const n of pistas) {
      const cen = cenarioDaPista(rondaDe, n);
      const emails = Object.values(cen.contas).map((x) => x.email);
      const tem = (await c.query<{ n: string }>('select count(*)::text as n from auth.users where email = any($1::text[])', [emails])).rows[0]!.n;
      let canarios = 0;
      for (const k of cen.canarios) {
        const t = (
          await c.query<{ esquema: string }>(
            `select n.nspname as esquema from pg_class r join pg_namespace n on n.oid = r.relnamespace
              where r.relname = $1 and r.relkind in ('r', 'p', 'v', 'm') and n.nspname not in ('pg_catalog', 'information_schema')
              order by (n.nspname = 'public') desc limit 1`,
            [k.tabela],
          )
        ).rows[0];
        if (!t) continue;
        await c.query('savepoint canario');
        try {
          const q = `select exists (select 1 from ${ident(t.esquema)}.${ident(k.tabela)} as linha where linha::text like '%' || $1 || '%') as ha`;
          if ((await c.query<{ ha: boolean }>(q, [k.texto])).rows[0]!.ha) canarios++;
          await c.query('release savepoint canario');
        } catch {
          await c.query('rollback to savepoint canario');
        }
      }
      out.push({ pista: n, contas: { tem: Number(tem), de: emails.length }, canarios: { tem: canarios, de: cen.canarios.length } });
    }
  });
  return out;
}

const ident = (s: string): string => `"${s.replaceAll('"', '""')}"`;

/** O que sumiu das outras pistas entre os dois retratos (a colisão). */
export function oQueSumiu(antes: readonly NoBanco[], depois: readonly NoBanco[]): string[] {
  const out: string[] = [];
  for (const a of antes) {
    const d = depois.find((x) => x.pista === a.pista);
    if (!d) continue;
    if (d.contas.tem < a.contas.tem) out.push(`pista ${a.pista}: ${a.contas.tem - d.contas.tem} conta(s) sumiram`);
    if (d.canarios.tem < a.canarios.tem) out.push(`pista ${a.pista}: ${a.canarios.tem - d.canarios.tem} linha(s) de canário sumiram`);
  }
  return out;
}

const linhaDoBanco = (b: NoBanco): string => `pista ${b.pista}: ${b.contas.tem}/${b.contas.de} contas e ${b.canarios.tem}/${b.canarios.de} canários no banco`;

function areasDoPerfil(ctx: Pick<Contexto, 'projeto' | 'lab'>, areas: readonly string[]): void {
  const dev = ctx.lab?.dev ?? ctx.projeto;
  if (!areas.length || !temPerfil(dev)) return;
  const nomes = [...carregarPerfil(dev).areas.map((a) => a.nome), 'projeto-inteiro'];
  const fora = areas.filter((a) => !nomes.includes(a));
  if (fora.length) throw new UsageError(`--area: ${fora.join(', ')} não é área do perfil (as áreas: ${nomes.join(', ')}).`);
}

export interface OpcoesDeAbrir {
  para: string;
  areas: string[];
  pista?: number;
  lab?: boolean;
}

export async function runPistaAbrir(raiz: string | undefined, o: OpcoesDeAbrir, out: (t: string) => void = console.log, status?: (raiz: string) => string): Promise<number> {
  const base = abrirContexto(raiz, status, { ...(o.lab ? { lab: true } : {}) });
  if (o.pista === 1) throw new UsageError('a pista 1 é o cenário de sempre (cenario criar): ela não se abre nem se fecha. Abra de 2 a 9, ou sem --pista (a menor livre).');
  areasDoPerfil(base, o.areas);
  const pronto = conferirPistas(base.lab?.dev ?? base.projeto);
  if (!pronto.pronto) throw new ConfigError(linhaDasPistas(pronto));
  const dados = base.projeto.dadosDir;
  const r = reservarPista(dados, base.dirs.travas, o.para, { areas: o.areas, ...(o.pista !== undefined ? { pista: o.pista } : {}) });
  const n = r.pista;
  const ctx = abrirContexto(raiz, status, { pista: n, ...(o.lab ? { lab: true } : {}) });
  try {
    await esperarExclusivo(dados, n);
    const outras = pistasNoBanco(dados).filter((x) => x !== n);
    const antes = await oQueEstaNoBanco(ctx, outras, ctx.lab?.dev ?? ctx.projeto);
    await runCenarioCriar(ctx, () => {});
    const c = await conferir(ctx);
    const depois = await oQueEstaNoBanco(ctx, outras, ctx.lab?.dev ?? ctx.projeto);
    const falhas = [
      ...c.contas.filter((x) => !x.ok).map((x) => `a conta ${x.apelido} não entra (${x.erro ?? '?'})`),
      ...c.canarios.filter((k) => !k.ok).map((k) => `${k.dono} não lê o canário de ${k.tabela} (HTTP ${k.status}, ${k.linhas} linha(s))`),
    ];
    const sumiu = oQueSumiu(antes, depois);
    if (falhas.length || sumiu.length) {
      out(`A pista ${n} não ficou de pé:`);
      for (const f of [...falhas, ...sumiu.map((s) => `${s} ao montar a pista ${n}: o SQL do cenário alcança o que não é da pista (confira o ${'{{pista}}'} nos ids, nos e-mails e no apagar)`)]) out(`  - ${f}`);
      await runCenarioApagar(ctx, () => {});
      soltarPista(dados, base.dirs.travas, n);
      out(`O cenário da pista ${n} foi apagado e a reserva solta. Corrija o cenário (skills/ronda/INICIAR.md, seções 4 e 5) e abra de novo.`);
      return 1;
    }
    out(`Pista ${n} aberta para: ${o.para}${o.areas.length ? ` (áreas ${o.areas.join(', ')}: o req desta pista só vai a elas)` : ''}.`);
    out(`Cenário da pista ${n} de pé: ${c.contas.length} contas entram, ${c.canarios.length} canários lidos pela dona; o das outras pistas continua no banco (${depois.map(linhaDoBanco).join('; ') || 'nenhuma outra'}).`);
    out(`Em todo comando desta inspeção: --pista ${n} (req, varredura, token, fechar, cenario conferir; também nos subagentes).`);
    out(`Rascunho desta pista (scripts e arquivos de trabalho, nunca no scratchpad, que é de todos): ${ctx.dirs.rascunho}`);
    out(`Quem inspeciona nesta pista termina gravando o relatório em ${relatorioDaPista(dados, n)} (é o sinal de pronto do pista esperar).`);
    out(`No fim: pista esperar, ler o relatório, pista fechar ${n}.`);
    return 0;
  } catch (err) {
    soltarPista(dados, base.dirs.travas, n);
    throw err;
  }
}

export async function runPistaFechar(raiz: string | undefined, n: number, o: { lab?: boolean } = {}, out: (t: string) => void = console.log, status?: (raiz: string) => string): Promise<number> {
  if (n === 1) throw new UsageError('a pista 1 é o cenário de sempre, que fica de pé para o reteste: para tirá-lo, cenario apagar.');
  const ctx = abrirContexto(raiz, status, { pista: n, ...(o.lab ? { lab: true } : {}) });
  const dados = ctx.projeto.dadosDir;
  const ex = exclusivoAtual(dados);
  if (ex && pistaDoExclusivo(ex) === n) {
    soltarExclusivo(dados, ctx.dirs.travas, { pista: n });
    out(`Exclusivo da pista ${n} solto junto (${ex.para}).`);
  }
  await esperarExclusivo(dados, n);
  const rondaDe = ctx.lab?.dev ?? ctx.projeto;
  const outras = pistasNoBanco(dados).filter((x) => x !== n);
  const antes = await oQueEstaNoBanco(ctx, outras, rondaDe);
  const apagou = await runCenarioApagar(ctx, out);
  const [dela] = await oQueEstaNoBanco(ctx, [n], rondaDe);
  const depois = await oQueEstaNoBanco(ctx, outras, rondaDe);
  const sumiu = oQueSumiu(antes, depois);
  const r = soltarPista(dados, ctx.dirs.travas, n);
  out(r ? `Pista ${n} fechada (${descreverReserva(r)}); a pasta dela (logins, contas novas, varredura, rascunho) foi apagada.` : `A pista ${n} não estava aberta; o cenário dela foi apagado mesmo assim.`);
  const ficou = dela && (dela.contas.tem > 0 || dela.canarios.tem > 0);
  if (ficou) out(`Ficou no banco da pista ${n}: ${linhaDoBanco(dela!)}. O apagar.sql do cenário não alcança tudo o que o criar cria.`);
  if (sumiu.length) out(`COLISÃO: ao fechar a pista ${n}, sumiu o que era de outra: ${sumiu.join('; ')}. O apagar.sql alcança o que não é da pista (confira o {{pista}}).`);
  else if (outras.length) out(`As outras pistas não foram tocadas (${depois.map(linhaDoBanco).join('; ')}).`);
  return apagou !== 0 || ficou || sumiu.length ? 1 : 0;
}

/** Até quando o `pista esperar` segura, por chamada: abaixo dos 10 minutos que uma ferramenta de shell aguenta. */
export const ESPERA_PADRAO_MIN = 9;

export interface OpcoesDeEsperar {
  maxMs?: number;
  intervaloMs?: number;
  /** Para os testes: o relógio e o sono. */
  agora?: () => number;
  dormir?: (ms: number) => Promise<void>;
}

/**
 * Espera o relatório das pistas abertas (src/pista.ts, relatorioDaPista) e volta assim que ao menos uma tem o
 * dela: quem coordena lê, fecha a pronta, abre a próxima área se sobrar e chama de novo. Sai 0 com alguma pronta,
 * ou sem pista aberta; sai "ocupado" quando o tempo acaba com todas ainda correndo (chame de novo).
 */
export async function runPistaEsperar(ctx: Pick<Contexto, 'projeto'>, o: OpcoesDeEsperar = {}, out: (t: string) => void = console.log): Promise<number> {
  const dados = ctx.projeto.dadosDir;
  const agora = o.agora ?? Date.now;
  const dormir = o.dormir ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const ate = agora() + (o.maxMs ?? ESPERA_PADRAO_MIN * 60_000);
  const intervalo = o.intervaloMs ?? 5_000;
  for (;;) {
    const abertas = reservas(dados, agora());
    if (!abertas.length) {
      out('Nenhuma pista aberta: nada a esperar.');
      return 0;
    }
    const prontas = abertas.filter((r) => existsSync(relatorioDaPista(dados, r.pista)));
    const correndo = abertas.filter((r) => !prontas.includes(r));
    if (prontas.length) {
      for (const r of prontas) out(`Pronta: ${descreverReserva(r)}. Relatório: ${relatorioDaPista(dados, r.pista)}`);
      if (correndo.length) out(`Ainda correndo: ${correndo.map(descreverReserva).join('; ')}.`);
      out('Leia cada relatório pronto e só então feche a pista dele (o fechar apaga a pasta da pista); sobrando área, abra a próxima e dispare; com pista correndo, chame pista esperar de novo.');
      return 0;
    }
    if (agora() >= ate) {
      out(`Ainda correndo: ${correndo.map(descreverReserva).join('; ')}.`);
      out('Chame pista esperar de novo (cada chamada segura no máximo alguns minutos). Pista que não anda: pista lista mostra desde quando ela está aberta.');
      return 7;
    }
    await dormir(Math.min(intervalo, Math.max(0, ate - agora())));
  }
}

export function runPistaLista(ctx: Pick<Contexto, 'projeto' | 'lab'>, out: (t: string) => void = console.log, agora = Date.now()): number {
  const lista = reservas(ctx.projeto.dadosDir, agora);
  if (!lista.length) out('Nenhuma pista aberta (a 1 é o cenário de sempre, sem reserva).');
  for (const r of lista) out(descreverReserva(r));
  const ex = exclusivoAtual(ctx.projeto.dadosDir, agora);
  out(ex ? `Exclusivo: ${descreverExclusivo(ex)}.` : 'Exclusivo: livre.');
  const teto = tetoDaMaquina();
  const dev = ctx.lab?.dev ?? ctx.projeto;
  const padrao = temPerfil(dev) ? carregarPerfil(dev).pistas : undefined;
  out(`Quantas ao mesmo tempo: ${padrao !== undefined ? `o perfil pede ${padrao}, ` : ''}esta máquina aguenta ${teto} (metade dos núcleos); abra no máximo ${Math.min(padrao ?? teto, teto)} além da 1, e nunca mais de ${MAX_PISTA - 1}.`);
  try {
    out(linhaDasPistas(conferirPistas(dev)));
  } catch (err) {
    out(`Pistas: ${(err as Error).message}`);
  }
  return 0;
}
