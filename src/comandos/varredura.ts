// `ronda varredura --area <área> | --sem-area | --sem-login`: a listagem em massa, só por GET (veja
// src/varredura.ts). Saem CANDIDATOS, nunca veredito, e nada vale como evidência: cada candidato o Claude prova
// com o `req` (controle e ataque). A lista vai para a tela e para .ronda/dados/varredura/ (desta máquina).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describeTarget } from '../guard.ts';
import { apiRequest } from '../http.ts';
import { fatos, mapaDaArea, mapaDoProjeto, type ItemDoMapa } from '../mapa.ts';
import { carregarPerfil, type Area, type Perfil } from '../perfil-projeto.ts';
import { SEM_LOGIN, type Cenario } from '../perfil.ts';
import { credentialsFor, parseSender } from '../sessoes.ts';
import {
  caminhoDeNinguem,
  diferente,
  empresasNoCorpo,
  marcasDaA,
  marcasNoCorpo,
  planoDaFuncao,
  planoDaTabela,
  vereditoCruzado,
  vereditoSemLogin,
  itensNaResposta,
  type Pedido,
  type Plano,
  type Sonda,
  type VereditoDaVarredura,
  type VereditoSemLogin,
} from '../varredura.ts';
import type { Descoberta } from '../descoberta.ts';
import type { Contexto } from '../contexto.ts';
import { descobertaAtual } from './mapa.ts';
import { UsageError } from './uso.ts';

/**
 * Quem ataca na leitura cruzada: sem login, toda conta da empresa B e as contas de papel externo da A. Na área
 * que diz os papéis que a usam (`papeis` no perfil), também as contas da equipe da A de papel que não está ali.
 */
export function atacantes(cenario: Cenario, perfil: Perfil, area?: Pick<Area, 'papeis'>): string[] {
  const externos = new Set(perfil.papeis.filter((p) => p.tipo === 'externo').map((p) => p.nome));
  const usam = area?.papeis;
  const equipeDeFora = new Set(usam ? perfil.papeis.filter((p) => p.tipo === 'equipe' && !usam.includes(p.nome)).map((p) => p.nome) : []);
  const contas = Object.values(cenario.contas);
  return [
    SEM_LOGIN,
    ...contas.filter((c) => c.lado === 'B').map((c) => c.apelido),
    ...contas.filter((c) => c.lado === 'A' && c.papel && externos.has(c.papel)).map((c) => c.apelido),
    ...contas.filter((c) => c.lado === 'A' && c.papel && equipeDeFora.has(c.papel) && c.apelido !== cenario.vitima).map((c) => c.apelido),
  ];
}

/** O controle de um objeto: a dona do canário da tabela, ou a vítima do cenário. */
export function controleDe(item: ItemDoMapa, cenario: Cenario): string {
  return cenario.canarios.find((c) => c.tabela === item.nome)?.dono ?? cenario.vitima;
}

/** O que o atacante tem por direito (não conta como marca para ele): para quem é da A, a empresa A e o próprio e-mail. */
export function deleDe(como: string, cenario: Cenario): string[] {
  const c = cenario.contas[como];
  if (!c || c.lado !== 'A') return [];
  return [c.email, ...(cenario.marcas.empresa_a ? [cenario.marcas.empresa_a] : [])];
}

/** O plano de GET de um item do mapa, com os fatos da descoberta. */
export function planoDoItem(item: ItemDoMapa, d: Descoberta, perfil: Perfil, cenario: Cenario): Plano | null {
  if (item.risco === 'fora') return null;
  if (item.tipo === 'função') {
    const nome = item.nome.slice(0, item.nome.indexOf('('));
    const args = item.nome.slice(item.nome.indexOf('(') + 1, -1);
    return planoDaFuncao({ nome, argumentos: args }, perfil, cenario);
  }
  if (item.tipo === 'edge' || item.tipo === 'bucket' || item.tipo === 'gatilho') return null;
  const t = d.banco.tabelas.find((x) => x.nome === item.nome && perfil.dados.schemas.includes(x.schema));
  if (!t) return null;
  return { ok: true, pedido: planoDaTabela(t.nome, t.colunas.map((c) => c.nome), perfil, cenario) };
}

interface ResultadoCruzado {
  item: ItemDoMapa;
  pedido?: Pedido;
  veredito: VereditoDaVarredura;
  motivo?: string;
  controle?: Sonda;
  ataques: Sonda[];
  diferenciais: string[];
}

async function leituraCruzada(ctx: Contexto, itens: ItemDoMapa[], d: Descoberta, perfil: Perfil, quem: string[]): Promise<ResultadoCruzado[]> {
  const cenario = ctx.cenario();
  const anon = ctx.anon();
  const arquivos = { file: ctx.dirs.sessoes, locksDir: ctx.dirs.travas };
  const tokens = new Map<string, string>();
  const token = async (como: string) => {
    if (!tokens.has(como)) tokens.set(como, (await credentialsFor(ctx.projeto.apiUrl, anon, parseSender(como, cenario), cenario.senha, arquivos)).token);
    return tokens.get(como)!;
  };
  const marcas = marcasDaA(cenario);
  const get = async (como: string, caminho: string) => apiRequest(ctx.projeto.apiUrl, { method: 'GET', path: caminho, apiKey: anon, token: await token(como) });
  const sonda = async (como: string, p: Pedido): Promise<Sonda> => {
    const r = await get(como, p.caminho);
    const ok = r.status >= 200 && r.status < 300;
    return { como, status: r.status, body: r.text, marcas: ok ? marcasNoCorpo(r.text, marcas, p.enviados, deleDe(como, cenario)) : [] };
  };

  const out: ResultadoCruzado[] = [];
  for (const item of itens) {
    const plano = planoDoItem(item, d, perfil, cenario);
    if (plano === null) continue;
    if (!plano.ok) {
      out.push({ item, veredito: 'nao-testado', motivo: plano.motivo, ataques: [], diferenciais: [] });
      continue;
    }
    const controle = await sonda(controleDe(item, cenario), plano.pedido);
    const ataques: Sonda[] = [];
    const diferenciais: string[] = [];
    for (const como of quem) {
      const a = await sonda(como, plano.pedido);
      ataques.push(a);
      // O diferencial só na função que recebeu id da A e respondeu com conteúdo sem marca.
      if (item.tipo === 'função' && plano.pedido.enviados.length && !a.marcas.length && a.status >= 200 && a.status < 300 && itensNaResposta(a.body) > 0) {
        const repetida = await get(como, plano.pedido.caminho);
        const ninguem = await get(como, caminhoDeNinguem(plano.pedido));
        const cmp = diferente(plano.pedido.enviados, { status: a.status, body: a.body }, { status: repetida.status, body: repetida.text }, { status: ninguem.status, body: ninguem.text });
        if (cmp.difere) diferenciais.push(como);
      }
    }
    out.push({ item, pedido: plano.pedido, ...vereditoCruzado(controle, ataques, diferenciais), controle, ataques, diferenciais });
  }
  return out;
}

const trecho = (s: string, n = 160) => (s.length > n ? `${s.slice(0, n)}…` : s).replace(/\s+/g, ' ');

function linhasCruzadas(nome: string, area: string, quem: string[], rs: ResultadoCruzado[]): string[] {
  const de = (v: VereditoDaVarredura) => rs.filter((r) => r.veredito === v);
  const out: string[] = [];
  out.push(`# Ronda: leitura cruzada de ${nome} (candidatos, não veredito)`, '');
  out.push(`- Só GET, nada gravado no banco nem como evidência. Atacantes: ${quem.join(', ')}. O controle é a dona do canário da tabela, ou a vítima do cenário.`);
  out.push(`- ${de('candidato').length} candidato(s) · ${de('protegido').length} protegido · ${de('inconclusivo').length} inconclusivo · ${de('nao-testado').length} não testado`);
  out.push('', 'Cada candidato só entra no relatório depois dos dois `req` (regras 1, 11 e 12 do juiz). Protegido aqui também precisa do `req` para entrar como protegido.', '');
  out.push(`## Candidatos (${de('candidato').length})`, '');
  if (!de('candidato').length) out.push('Nenhum.');
  for (const r of de('candidato')) {
    const quemRecebeu = r.ataques.filter((a) => a.marcas.length || r.diferenciais.includes(a.como));
    out.push(`- ${r.item.tipo} \`${r.item.nome}\` (risco ${r.item.risco}; ${r.item.motivos.join('; ')})`);
    for (const a of quemRecebeu) {
      out.push(`    ${a.como}: HTTP ${a.status}, ${a.marcas.length ? `marcas da A: ${a.marcas.slice(0, 4).join(', ')}` : 'pelo diferencial (a resposta muda com o id da A e com o id de ninguém)'}; ${trecho(a.body)}`);
    }
    out.push(`    controle ${r.controle!.como}: HTTP ${r.controle!.status}, ${r.controle!.marcas.length} marca(s)`);
    out.push(`    classes: ${r.item.classes.join(', ')}`);
    out.push(`    req --area ${area} --como ${r.controle!.como} GET '${r.pedido!.comMarcas}'`);
    for (const a of quemRecebeu) out.push(`    req --area ${area} --como ${a.como} GET '${r.pedido!.comMarcas}'`);
  }
  out.push('', `## Inconclusivo (${de('inconclusivo').length}): o controle não recebe marca da A por este GET; ajuste o pedido no req`, '');
  for (const r of de('inconclusivo')) out.push(`- \`${r.item.nome}\`: ${r.motivo} — GET ${r.pedido!.comMarcas}${r.controle ? ` → ${trecho(r.controle.body, 100)}` : ''}`);
  out.push('', `## Não testado (${de('nao-testado').length})`, '');
  for (const r of de('nao-testado')) out.push(`- \`${r.item.nome}\`: ${r.motivo}`);
  out.push('', `## Protegido na varredura (${de('protegido').length})`, '', de('protegido').map((r) => `\`${r.item.nome}\``).join(', ') || 'Nenhum.', '');
  out.push('Fora da varredura (prove pelo req): a escrita, as Edges, o Storage e o que o mapa lista como sinal.');
  return out;
}

async function semLogin(ctx: Contexto, d: Descoberta, perfil: Perfil): Promise<string[]> {
  const cenario = ctx.cenario();
  const anon = ctx.anon();
  const marcas = marcasDaA(cenario);
  const p = mapaDoProjeto(d, perfil);
  const vistos = new Set<string>();
  const comArea = [...p.areas.flatMap((a) => a.itens.map((i) => ({ ...i, de_onde: [`área ${a.area}`] }))), ...p.sem_area];
  const itens = comArea.filter((i) => {
    if (vistos.has(`${i.tipo}:${i.nome}`)) return false;
    vistos.add(`${i.tipo}:${i.nome}`);
    if (i.tipo === 'função') return i.motivos.includes('anon executa');
    const t = d.banco.tabelas.find((x) => x.nome === i.nome);
    return !!t?.grants.anon.includes('select');
  });
  const rs: Array<{ item: ItemDoMapa; v: VereditoSemLogin; pedido?: Pedido; status?: number; linhas?: number; empresas?: string[]; marcas?: string[]; motivo?: string; body?: string }> = [];
  for (const item of itens) {
    const plano = planoDoItem(item, d, perfil, cenario);
    if (!plano) continue;
    if (!plano.ok) {
      rs.push({ item, v: 'nao-testado', motivo: plano.motivo });
      continue;
    }
    const r = await apiRequest(ctx.projeto.apiUrl, { method: 'GET', path: plano.pedido.caminho, apiKey: anon, headers: { prefer: 'count=exact' } });
    const ok = r.status >= 200 && r.status < 300;
    const empresas = ok ? empresasNoCorpo(r.text, perfil, plano.pedido.enviados) : [];
    const m = ok ? marcasNoCorpo(r.text, marcas, plano.pedido.enviados) : [];
    let difere = false;
    if (ok && item.tipo === 'função' && plano.pedido.enviados.length) {
      const rep = await apiRequest(ctx.projeto.apiUrl, { method: 'GET', path: plano.pedido.caminho, apiKey: anon });
      const nin = await apiRequest(ctx.projeto.apiUrl, { method: 'GET', path: caminhoDeNinguem(plano.pedido), apiKey: anon });
      difere = diferente(plano.pedido.enviados, { status: r.status, body: r.text }, { status: rep.status, body: rep.text }, { status: nin.status, body: nin.text }).difere;
    }
    rs.push({ item, v: vereditoSemLogin(item, r.status, r.text, empresas, m, difere), pedido: plano.pedido, status: r.status, linhas: ok ? itensNaResposta(r.text) : 0, empresas, marcas: m, body: r.text });
  }
  const out: string[] = [];
  const de = (v: VereditoSemLogin) => rs.filter((r) => r.v === v);
  out.push('# Ronda: varredura sem login no projeto inteiro (candidatos, não veredito)', '');
  out.push(`- Só GET, só a chave pública, ${rs.length} objeto(s) que o anon alcança. Aqui dado de qualquer ${perfil.empresa.nome} é candidato.`);
  out.push(`- ${de('candidato').length} candidato(s) · ${de('aberto').length} aberto (passa por cima do RLS, vazio aqui) · ${de('exposto').length} exposto (linhas sem ${perfil.empresa.coluna}: público de propósito?) · ${de('fechado').length} fechado · ${de('nao-testado').length} não testado`);
  out.push('', 'Cada candidato só entra no relatório depois dos dois `req` (o controle com a dona dos dados, o ataque sem login). Use a área do objeto no mapa.', '');
  for (const v of ['candidato', 'aberto', 'exposto', 'nao-testado'] as const) {
    const lista = de(v);
    if (!lista.length) continue;
    out.push(`## ${v} (${lista.length})`, '');
    for (const r of lista) {
      if (v === 'nao-testado') {
        out.push(`- ${r.item.tipo} \`${r.item.nome}\`: ${r.motivo ?? `HTTP ${r.status}: a função tenta escrever`}`);
        continue;
      }
      const fatos = [`HTTP ${r.status}`, `${r.linhas} item(ns)`];
      if (r.empresas!.length) fatos.push(`${r.empresas!.length} ${perfil.empresa.nome}(s) diferentes`);
      if (r.marcas!.length) fatos.push(`marcas da A: ${r.marcas!.slice(0, 4).join(', ')}`);
      out.push(`- ${r.item.tipo} \`${r.item.nome}\` (${r.item.de_onde.join('; ')}): ${fatos.join('; ')}; ${trecho(r.body ?? '', 120)}`);
      if (v === 'candidato') {
        const area = r.item.de_onde[0]?.startsWith('área ') ? r.item.de_onde[0].slice(5) : '<área>';
        out.push(`    req --area ${area} --como ${controleDe(r.item, cenario)} GET '${r.pedido!.comMarcas}'`);
        out.push(`    req --area ${area} --como ${SEM_LOGIN} GET '${r.pedido!.comMarcas}'`);
      }
    }
    out.push('');
  }
  return out;
}

function gravar(ctx: Contexto, nome: string, linhas: string[]): string {
  const dir = ctx.dirs.varredura;
  mkdirSync(dir, { recursive: true });
  const carimbo = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const arquivo = join(dir, `${carimbo}-${nome}.md`);
  writeFileSync(arquivo, `${linhas.join('\n')}\n`, 'utf8');
  return arquivo;
}

export async function runVarredura(
  ctx: Contexto,
  ronda: string,
  opts: { area?: string; semArea?: boolean; semLogin?: boolean; como?: string[] },
  out: (t: string) => void = console.log,
): Promise<number> {
  const escolhas = [opts.area !== undefined, opts.semArea === true, opts.semLogin === true].filter(Boolean).length;
  if (escolhas !== 1) throw new UsageError('use: varredura --area <área> | varredura --sem-area | varredura --sem-login.');
  const perfil = carregarPerfil(ctx.projeto);
  const cenario = ctx.cenario();
  const d = await descobertaAtual(ctx, ronda, out);
  out(`API: ${describeTarget(ctx.projeto.apiUrl)} (local)\n`);

  if (opts.semLogin) {
    const linhas = await semLogin(ctx, d, perfil);
    for (const l of linhas) out(l);
    out(`\nLista: ${gravar(ctx, 'sem-login', linhas)}`);
    return 0;
  }

  let quem = atacantes(cenario, perfil, opts.area !== undefined ? perfil.areas.find((a) => a.nome === opts.area) : undefined);
  if (opts.como?.length) {
    const fora = opts.como.filter((c) => c !== SEM_LOGIN && !cenario.contas[c]);
    if (fora.length) throw new UsageError(`--como ${fora.join(', ')}: não é conta do cenário nem ${SEM_LOGIN}.`);
    quem = opts.como;
  }
  const f = fatos(d, perfil);
  let itens: ItemDoMapa[];
  let nome: string;
  let areaDoReq: string;
  if (opts.area !== undefined) {
    const area = perfil.areas.find((a) => a.nome === opts.area);
    if (!area) throw new UsageError(`a área "${opts.area}" não está no perfil. As áreas: ${perfil.areas.map((a) => a.nome).join(', ')}.`);
    itens = mapaDaArea(area, d, perfil, f).itens;
    nome = `a área ${area.nome}`;
    areaDoReq = area.nome;
  } else {
    itens = mapaDoProjeto(d, perfil).sem_area;
    nome = 'o que nenhuma área do perfil cobre';
    areaDoReq = '<área>';
  }
  const linhas = linhasCruzadas(nome, areaDoReq, quem, await leituraCruzada(ctx, itens, d, perfil, quem));
  for (const l of linhas) out(l);
  out(`\nLista: ${gravar(ctx, opts.area ?? 'sem-area', linhas)}`);
  return 0;
}
