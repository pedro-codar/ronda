// `ronda areas ...`: o mapa por áreas, o primeiro passo do Ronda, e a inspeção área por área do modo rápido.
//
//   areas propor              lê o repositório e grava o rascunho do mapa (.ronda/dados/areas/rascunho.json)
//   areas gravar [--arquivo]  confere o rascunho que o Claude ajustou e grava o mapa (proposta, ainda sem o sim)
//   areas ver [--json]        o mapa em texto, na ordem sugerida pelo risco, com as pistas e o estado de cada área
//   areas aprovar --por       a pessoa aprovou o mapa
//   areas comecar <área> --por   o sim da pessoa para inspecionar AQUELA área (nunca todas de uma vez)
//   areas pistas <área>       as pistas da área que ainda esperam o julgamento do Claude
//   areas julgar <área> --arquivo <json>   o julgamento: cada pista vira suspeita forte (o código mostra)
//                             (um achado) ou é descartada com o motivo escrito
//   areas fechar <área>       todas as pistas julgadas: a área fica "olhada pelo código"
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { addFinding, changeFinding, DANGER_LABELS, DANGERS, DO_CODIGO, FindingError, juntarTexto, loadFindingStates, nivelDe, OUTRA_CONTA, today, type Danger, type FindingState, type TextoDoAchado } from '../achados.ts';
import {
  areaDoObjeto,
  conferirMapa,
  contarPorPerigo,
  estadoDaArea,
  fatosDoRepositorio,
  gravarInspecaoDaArea,
  gravarMapa,
  julgadas,
  lerInspecaoDaArea,
  lerMapa,
  mesmasAreas,
  ordemPeloRisco,
  pastasDasAreas,
  pistasPorArea,
  proporAreas,
  PROJETO_INTEIRO,
  ROTULO_DO_ESTADO,
  type AreaDoMapa,
  type InspecaoDaArea,
  type Julgamento,
  type Veredito,
  type MapaDeAreas,
} from '../areas.ts';
import { writeFileAtomic } from '../lock.ts';
import { loadInspections } from '../achados.ts';
import { reservas } from '../pista.ts';
import { SEM_LOGIN } from '../perfil.ts';
import { pastasDoRapido, lerJson, type Aprovacao } from '../rapido/de-fora.ts';
import type { Leitura, Suspeita } from '../rapido/leitura.ts';
import { pastaDaLeitura } from '../producao.ts';
import { abrirRaiz, lerEGravar, linhaDoCodigo, linhasDaAutorizacao, type Raiz } from './rapido.ts';
import { UsageError } from './uso.ts';


const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** A leitura do código (a gravada, ou uma nova se não há). */
function leituraDe(r: Raiz, ronda: string, nova = false, url?: string): Leitura {
  const arquivo = pastasDoRapido(r.rondaDir).leitura;
  if (!nova) {
    const l = lerJson<Leitura>(arquivo);
    if (l) return l;
  }
  return lerEGravar(r, ronda, url);
}

function exigirMapa(r: Raiz): MapaDeAreas {
  const m = lerMapa(r.dadosDir);
  if (!m) throw new UsageError('ainda não há mapa das áreas: rode areas propor, ajuste o rascunho e grave com areas gravar.');
  return m;
}

function exigirArea(m: MapaDeAreas, nome: string | undefined): AreaDoMapa {
  if (!nome) throw new UsageError(`diga a área. As áreas: ${m.areas.map((a) => a.nome).join(', ')}.`);
  const a = m.areas.find((x) => x.nome === nome);
  if (!a) throw new UsageError(`a área "${nome}" não está no mapa. As áreas: ${m.areas.map((x) => x.nome).join(', ')}.`);
  return a;
}

const resumoDaLista = (rotulo: string, xs: readonly string[], max = 12) => (xs.length ? `${rotulo} (${xs.length}): ${xs.slice(0, max).join(', ')}${xs.length > max ? ', ...' : ''}` : '');

function contagemEmTexto(c: readonly number[]): string {
  const partes = DANGERS.map((d, i) => (c[i] ? `${c[i]} ${DANGER_LABELS[d]}` : '')).filter(Boolean);
  return partes.length ? partes.join(', ') : 'nenhuma';
}

// ---------------------------------------------------------------------------------------------------------
// propor

export function runAreasPropor(projeto: string | undefined, opcoes: { ronda: string; url?: string }, out: (t: string) => void): number {
  const r = abrirRaiz(projeto);
  const l = leituraDe(r, opcoes.ronda, true, opcoes.url);
  const fatos = fatosDoRepositorio(pastaDaLeitura(r), l.schemas);
  const rascunho = proporAreas(fatos);
  const pastas = pastasDasAreas(r.dadosDir);
  writeFileAtomic(pastas.rascunho, `${JSON.stringify(rascunho, null, 2)}\n`);
  out(linhaDoCodigo(l));
  out(`Li o repositório: ${plural(fatos.tabelas.length, 'tabela ou view', 'tabelas e views')}, ${plural(fatos.funcoes.length, 'função', 'funções')}, ${plural(fatos.edges.length, 'Edge', 'Edges')}, ${plural(fatos.buckets.length, 'bucket', 'buckets')} e ${plural(fatos.modulos.length, 'módulo do app que chama o banco', 'módulos do app que chamam o banco')}; ${plural(l.suspeitas.length, 'pista', 'pistas')} no código.`);
  if ('host' in l.projeto) {
    out(`Projeto hospedado: ${l.projeto.host} (a URL de ${l.projeto.url_de}, a chave pública de ${l.projeto.chave_de}). Em cada área, a comprovação de fora é rapido plano --area <área> e rapido provar --area <área>.`);
    for (const x of linhasDaAutorizacao(l.projeto.host, lerJson<Aprovacao>(pastasDoRapido(r.rondaDir).aprovacao))) out(x);
  } else {
    out(`Projeto hospedado: não achei (${l.projeto.erro}). As áreas ficam só com o julgamento do código.`);
  }
  out('');
  out(`RASCUNHO do mapa (${plural(rascunho.areas.length, 'área', 'áreas')}), pelos módulos do app:`);
  const por = pistasPorArea({ areas: rascunho.areas }, l.suspeitas);
  for (const a of rascunho.areas) {
    out(`  ${a.nome}: ${a.titulo}`);
    for (const linha of [resumoDaLista('tabelas', a.tabelas), resumoDaLista('funções', a.funcoes), resumoDaLista('Edges', a.edges), resumoDaLista('buckets', a.buckets), resumoDaLista('app', a.app, 6)].filter(Boolean)) out(`      ${linha}`);
    out(`      pistas: ${contagemEmTexto(contarPorPerigo(por.get(a.nome) ?? []))}`);
  }
  const sem = rascunho.sem_area!;
  const semTudo = [...sem.tabelas, ...sem.funcoes, ...sem.edges];
  if (semTudo.length) {
    out('');
    out(`SEM ÁREA (${semTudo.length}): nenhum módulo do app chama; ponha cada um na área certa (ou no ${PROJETO_INTEIRO}).`);
    for (const linha of [resumoDaLista('tabelas', sem.tabelas, 40), resumoDaLista('funções', sem.funcoes, 40), resumoDaLista('Edges', sem.edges, 40)].filter(Boolean)) out(`  ${linha}`);
  }
  out('');
  out(`Gravado em ${pastas.rascunho}.`);
  out(
    'Próximo passo (o Claude): ler as telas e o menu do app e ajustar o rascunho: o "titulo" de cada área é o nome que a pessoa vê no sistema (Vendas, Clientes, Administração), "telas" diz as telas dela, junte módulos da mesma tela, separe o que é de telas diferentes, ponha o que está "sem_area" numa área. Depois: areas gravar.',
  );
  return 0;
}

// ---------------------------------------------------------------------------------------------------------
// gravar / ver / aprovar

export function linhasDoMapa(m: MapaDeAreas, suspeitas: readonly Suspeita[], estados: ReadonlyMap<string, string> = new Map()): string[] {
  const por = pistasPorArea(m, suspeitas);
  const linhas: string[] = [];
  const out = (t: string) => linhas.push(t);
  out(`Mapa das áreas (${plural(m.areas.length, 'área', 'áreas')})${m.aprovado ? `, aprovado por ${m.aprovado.por} em ${m.aprovado.data.slice(0, 10)}` : ', AINDA NÃO APROVADO'}. Na ordem sugerida pelo risco (as pistas mais graves primeiro):`);
  m.ordem.forEach((nome, i) => {
    const a = m.areas.find((x) => x.nome === nome)!;
    const pistas = por.get(nome) ?? [];
    out(`${String(i + 1).padStart(2)}. ${a.titulo} [${a.nome}]${estados.get(nome) ? ` · ${estados.get(nome)}` : ''}`);
    if (a.descricao) out(`      ${a.descricao}`);
    if (a.telas.length) out(`      telas: ${a.telas.join(', ')}`);
    for (const linha of [resumoDaLista('tabelas', a.tabelas), resumoDaLista('funções', a.funcoes), resumoDaLista('Edges', a.edges), resumoDaLista('buckets', a.buckets), resumoDaLista('app', a.app, 6)].filter(Boolean)) out(`      ${linha}`);
    out(`      pontos suspeitos no código: ${pistas.length} (${contagemEmTexto(contarPorPerigo(pistas))})`);
  });
  const fora = por.get('') ?? [];
  if (fora.length) out(`Fora do mapa: ${plural(fora.length, 'pista', 'pistas')} em objetos que nenhuma área cita (${[...new Set(fora.map((s) => s.objeto))].slice(0, 15).join(', ')}${fora.length > 15 ? ', ...' : ''}).`);
  return linhas;
}

export function runAreasGravar(projeto: string | undefined, opcoes: { ronda: string; arquivo?: string; agora?: Date }, out: (t: string) => void): number {
  const r = abrirRaiz(projeto);
  const pastas = pastasDasAreas(r.dadosDir);
  const arquivo = opcoes.arquivo ? resolve(opcoes.arquivo) : pastas.rascunho;
  if (!existsSync(arquivo)) throw new UsageError(`não achei ${arquivo}: rode areas propor primeiro.`);
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(arquivo, 'utf8'));
  } catch (err) {
    throw new UsageError(`${arquivo} não é um JSON válido: ${(err as Error).message}`);
  }
  const l = leituraDe(r, opcoes.ronda);
  const { mapa, problemas, avisos } = conferirMapa(raw, fatosDoRepositorio(pastaDaLeitura(r), l.schemas));
  if (!mapa) throw new UsageError(`o mapa não foi gravado:\n${problemas.map((p) => `  - ${p}`).join('\n')}`);
  mapa.gravado_em = (opcoes.agora ?? new Date()).toISOString();
  mapa.ordem = ordemPeloRisco(mapa, l.suspeitas);
  let antes: MapaDeAreas | undefined;
  try {
    antes = lerMapa(r.dadosDir);
  } catch {
    antes = undefined;
  }
  if (antes?.aprovado && mesmasAreas(antes.areas, mapa.areas)) mapa.aprovado = antes.aprovado;
  const gravado = gravarMapa(r.dadosDir, mapa);
  for (const l2 of linhasDoMapa(mapa, l.suspeitas)) out(l2);
  for (const a of avisos) out(`Aviso: ${a}`);
  out('');
  out(`Gravado em ${gravado}.`);
  out(
    mapa.aprovado
      ? 'As áreas não mudaram: a aprovação continua valendo.'
      : 'Próximo passo: mostre o mapa à pessoa (o nome de cada área, as telas e o que tem dentro) e pergunte se aprova, ou se quer renomear, juntar ou separar alguma. Com o sim: areas aprovar --por "<quem>".',
  );
  return 0;
}

/** O estado de cada área, para o `ver` (o mesmo que o painel mostra). */
function estados(r: Raiz, m: MapaDeAreas): Map<string, string> {
  const inspecoes = loadInspections(join(r.dadosDir, 'inspecoes'));
  const abertas = reservas(r.dadosDir);
  return new Map(
    m.areas.map((a) => [
      a.nome,
      ROTULO_DO_ESTADO[
        estadoDaArea({
          inspecaoCompleta: inspecoes.some((i) => i.area === a.nome && !i.live),
          pistaAberta: abertas.some((x) => x.areas.includes(a.nome)),
          ...(lerInspecaoDaArea(r.dadosDir, a.nome) ? { rapido: lerInspecaoDaArea(r.dadosDir, a.nome)! } : {}),
        })
      ].toLowerCase(),
    ]),
  );
}

export function runAreasVer(projeto: string | undefined, opcoes: { ronda: string; json?: boolean }, out: (t: string) => void): number {
  const r = abrirRaiz(projeto);
  const m = exigirMapa(r);
  if (opcoes.json) {
    out(JSON.stringify(m, null, 2));
    return 0;
  }
  const l = leituraDe(r, opcoes.ronda);
  for (const x of linhasDoMapa(m, l.suspeitas, estados(r, m))) out(x);
  return 0;
}

export function runAreasAprovar(projeto: string | undefined, opcoes: { por?: string; agora?: Date }, out: (t: string) => void): number {
  const r = abrirRaiz(projeto);
  const m = exigirMapa(r);
  if (!opcoes.por?.trim()) throw new UsageError('falta --por: quem aprovou o mapa (o nome da pessoa ou "a pessoa, na conversa").');
  m.aprovado = { por: opcoes.por.trim(), data: (opcoes.agora ?? new Date()).toISOString() };
  gravarMapa(r.dadosDir, m);
  const primeira = m.areas.find((a) => a.nome === m.ordem[0]);
  out(`Mapa aprovado por ${m.aprovado.por}: ${plural(m.areas.length, 'área', 'áreas')}, todas ainda não inspecionadas.`);
  out(`Próximo passo: situacao (o painel nasce com as áreas) e a primeira área pelo risco: ${primeira ? `${primeira.titulo} [${primeira.nome}]` : '-'}. Pergunte à pessoa se pode olhar esta área; com o sim: areas comecar ${primeira?.nome ?? '<área>'} --por "<quem>".`);
  return 0;
}

// ---------------------------------------------------------------------------------------------------------
// comecar / pistas / julgar / fechar

export function runAreasComecar(projeto: string | undefined, opcoes: { ronda: string; area?: string; por?: string; agora?: Date }, out: (t: string) => void): number {
  const r = abrirRaiz(projeto);
  const m = exigirMapa(r);
  if (!m.aprovado) throw new UsageError('o mapa ainda não foi aprovado: mostre-o à pessoa (areas ver) e grave o sim com areas aprovar --por "<quem>".');
  const a = exigirArea(m, opcoes.area);
  if (!opcoes.por?.trim()) throw new UsageError('falta --por: quem disse sim para inspecionar esta área. A inspeção vai área por área, sempre com o sim da pessoa.');
  const agora = (opcoes.agora ?? new Date()).toISOString();
  const antes = lerInspecaoDaArea(r.dadosDir, a.nome);
  const l = leituraDe(r, opcoes.ronda);
  const i: InspecaoDaArea = { area: a.nome, inicio: agora, por: opcoes.por.trim(), julgamentos: antes?.julgamentos ?? [], ...(l.codigo?.commit ? { commit: l.codigo.commit } : {}) };
  gravarInspecaoDaArea(r.dadosDir, i);
  const pistas = pistasPorArea(m, l.suspeitas).get(a.nome) ?? [];
  const ja = julgadas(i);
  const faltam = pistas.filter((p) => !ja.has(p.id));
  out(`Inspeção da área ${a.titulo} [${a.nome}] começada (sim de ${i.por}). ${plural(pistas.length, 'pista', 'pistas')} no código, ${plural(faltam.length, 'esperando julgamento', 'esperando julgamento')}.`);
  out(`Próximo passo: areas pistas ${a.nome} (a lista) e, lendo o código de cada uma, areas julgar ${a.nome} --arquivo <julgamento.json>.`);
  return 0;
}

function linhaDaPista(s: Suspeita): string[] {
  return [`  ${s.id}`, `      [${DANGER_LABELS[s.perigo]}] ${s.objeto} · ${s.classe} (${s.onde})${s.de_fora ? ' · a leitura sem login prova' : ''}`, `      ${s.motivo}`];
}

export function runAreasPistas(projeto: string | undefined, opcoes: { ronda: string; area?: string; json?: boolean; todas?: boolean }, out: (t: string) => void): number {
  const r = abrirRaiz(projeto);
  const m = exigirMapa(r);
  const a = exigirArea(m, opcoes.area);
  const l = leituraDe(r, opcoes.ronda);
  const pistas = pistasPorArea(m, l.suspeitas).get(a.nome) ?? [];
  const ja = julgadas(lerInspecaoDaArea(r.dadosDir, a.nome));
  const escolhidas = opcoes.todas ? pistas : pistas.filter((p) => !ja.has(p.id));
  if (opcoes.json) {
    out(JSON.stringify(escolhidas.map((p) => ({ ...p, ...(ja.has(p.id) ? { julgamento: ja.get(p.id) } : {}) })), null, 2));
    return 0;
  }
  out(`Área ${a.titulo} [${a.nome}]: ${plural(pistas.length, 'pista', 'pistas')}, ${plural(pistas.length - pistas.filter((p) => !ja.has(p.id)).length, 'julgada', 'julgadas')}.${opcoes.todas ? '' : ' Esperando julgamento:'}`);
  const pasta = pastaDaLeitura(r);
  out(linhaDoCodigo(l, pasta === r.raiz ? undefined : pasta));
  if (pasta !== r.raiz) out(`Abra os arquivos que as pistas citam nesta pasta (${pasta}), não na pasta de trabalho: é o código que está no ar.`);
  for (const p of escolhidas) for (const x of linhaDaPista(p)) out(x);
  if (!escolhidas.length) out('  nenhuma: todas julgadas. Próximo passo: areas fechar ' + a.nome + '.');
  else {
    out('');
    out('Julgue cada pista lendo o código (o arquivo e a linha que ela cita): CONFIRMADA quando o código sozinho prova a vulnerabilidade, FORTE quando o código a mostra mas só um teste confirma (vira suspeita), DESCARTADA com o motivo escrito quando não é. O arquivo do julgamento é uma lista:');
    out('  [{ "pistas": ["<id>", ...], "veredito": "forte", "motivo": "<o que o código mostra>", "perigo": "critico|alto|medio|baixo",');
    out('     "titulo": "<frase para quem não é técnico>", "descricao": "...", "risco": "...", "corrigir": "<o que precisa ser feito>", "causa": "<técnico>" },');
    out('   { "pistas": ["<id>"], "veredito": "descartada", "motivo": "<por que não é vulnerabilidade>" }]');
    out('Várias pistas da mesma causa entram num julgamento só (uma vulnerabilidade). Depois: areas julgar ' + a.nome + ' --arquivo <arquivo>.');
  }
  return 0;
}

interface EntradaDoJulgamento {
  pistas?: unknown;
  pista?: unknown;
  veredito?: unknown;
  motivo?: unknown;
  perigo?: unknown;
  titulo?: unknown;
  descricao?: unknown;
  risco?: unknown;
  corrigir?: unknown;
  causa?: unknown;
  objetos?: unknown;
  alvo?: unknown;
  atacante?: unknown;
}

const txt = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

export function runAreasJulgar(projeto: string | undefined, opcoes: { ronda: string; area?: string; arquivo?: string; agora?: Date }, out: (t: string) => void): number {
  const r = abrirRaiz(projeto);
  const m = exigirMapa(r);
  const a = exigirArea(m, opcoes.area);
  const i = lerInspecaoDaArea(r.dadosDir, a.nome);
  if (!i) throw new UsageError(`a área ${a.nome} ainda não foi começada: pergunte à pessoa se pode olhar esta área e, com o sim, areas comecar ${a.nome} --por "<quem>".`);
  if (!opcoes.arquivo) throw new UsageError('falta --arquivo: o JSON do julgamento (areas pistas mostra a forma).');
  let entradas: EntradaDoJulgamento[];
  try {
    const raw = JSON.parse(readFileSync(resolve(opcoes.arquivo), 'utf8')) as unknown;
    entradas = (Array.isArray(raw) ? raw : (raw as { julgamentos?: unknown })?.julgamentos) as EntradaDoJulgamento[];
    if (!Array.isArray(entradas)) throw new Error('precisa ser uma lista de julgamentos.');
  } catch (err) {
    throw new UsageError(`${opcoes.arquivo}: ${(err as Error).message}`);
  }
  const l = leituraDe(r, opcoes.ronda);
  const pistas = pistasPorArea(m, l.suspeitas).get(a.nome) ?? [];
  const porId = new Map(pistas.map((p) => [p.id, p]));
  const problemas: string[] = [];
  const validas: Array<{ e: EntradaDoJulgamento; ids: string[]; veredito: Veredito; motivo: string }> = [];
  entradas.forEach((e, n) => {
    const onde = `julgamento ${n + 1}`;
    const ids = (Array.isArray(e.pistas) ? e.pistas : e.pista !== undefined ? [e.pista] : []).filter((x): x is string => typeof x === 'string');
    // Sem pista: o que o Claude achou lendo o código da área e nenhuma pista automática apontou (o catálogo é
    // piso, não teto). Só como confirmada ou forte, com o alvo e o perigo ditos.
    if (!ids.length && ((e.veredito !== 'forte' && e.veredito !== 'confirmada') || !txt(e.alvo) || e.perigo === undefined)) {
      return problemas.push(`${onde}: falta "pistas" (os ids que areas pistas mostra). O que você achou na área sem pista entra como "confirmada" ou "forte", com "alvo" (a tabela, a função, o canal) e "perigo".`);
    }
    if (!ids.length && txt(e.alvo) && m.areas.some((x) => x.nome !== a.nome && areaDoObjeto(m, txt(e.alvo)!) === x.nome)) {
      return problemas.push(`${onde}: "${txt(e.alvo)}" é da área ${areaDoObjeto(m, txt(e.alvo)!)} no mapa; julgue-o quando aquela área for olhada.`);
    }
    const fora = ids.filter((x) => !porId.has(x));
    if (fora.length) return problemas.push(`${onde}: ${fora.join(', ')} não ${fora.length === 1 ? 'é pista' : 'são pistas'} da área ${a.nome}.`);
    const veredito = e.veredito;
    if (veredito !== 'confirmada' && veredito !== 'forte' && veredito !== 'descartada') {
      return problemas.push(`${onde}: "veredito" é "confirmada" (o código sozinho prova), "forte" (o código mostra, falta comprovar) ou "descartada".`);
    }
    const motivo = txt(e.motivo);
    if (!motivo) return problemas.push(`${onde}: falta "motivo" (o que o código mostra; na descartada, por que não é vulnerabilidade).`);
    if (veredito !== 'descartada') {
      const faltam = (['titulo', 'descricao', 'risco', 'corrigir'] as const).filter((c) => !txt(e[c]));
      if (faltam.length) return problemas.push(`${onde}: a vulnerabilidade precisa de ${faltam.join(', ')} (é o que o painel mostra a quem não é técnico).`);
      if (e.perigo !== undefined && !DANGERS.includes(e.perigo as Danger)) return problemas.push(`${onde}: "perigo" é ${DANGERS.join(', ')}.`);
    }
    validas.push({ e, ids, veredito, motivo });
  });
  if (problemas.length) throw new UsageError(`o julgamento não foi gravado:\n${problemas.map((p) => `  - ${p}`).join('\n')}`);

  const dia = today(opcoes.agora);
  const arquivoDosAchados = join(r.dadosDir, 'achados.json');
  const files = { findings: arquivoDosAchados, inspections: join(r.dadosDir, 'inspecoes'), locks: join(r.dadosDir, 'travas') };
  const novos: string[] = [];
  const ja: string[] = [];
  const atualizados: string[] = [];
  const seguemAbertos: string[] = [];
  const descartadas: string[] = [];
  const julgamentos = new Map<string, Julgamento>([...julgadas(i)].map(([k, v]) => [k, v]));
  // Os achados sem pista (o que o Claude achou lendo a área), um por alvo.
  const extras = new Map<string, Julgamento>(i.julgamentos.filter((j) => !j.pistas.length && j.alvo).map((j) => [j.alvo!, j]));
  const semPista: string[] = [];
  for (const v of validas) {
    const ps = v.ids.map((x) => porId.get(x)!);
    let achado: string | undefined;
    if (v.veredito !== 'descartada') {
      const nivel = v.veredito === 'confirmada' ? ('confirmada pelo código' as const) : ('suspeita forte' as const);
      const perigo = (v.e.perigo as Danger | undefined) ?? DANGERS.find((d) => ps.some((p) => p.perigo === d))!;
      const alvo = txt(v.e.alvo) ?? ps[0]!.objeto;
      if (!v.ids.length) semPista.push(alvo);
      const atacante = txt(v.e.atacante) ?? (ps.some((p) => p.de_fora) ? SEM_LOGIN : OUTRA_CONTA);
      const corrigir = txt(v.e.corrigir)!;
      const objetos = Array.isArray(v.e.objetos) ? v.e.objetos.filter((x): x is string => typeof x === 'string') : ps.length ? [...new Set(ps.map((p) => `${p.tipo} ${p.objeto.replace(/^(bucket|edge):/, '')}`))] : [alvo];
      const texto: TextoDoAchado = {
        titulo: txt(v.e.titulo)!,
        descricao: txt(v.e.descricao)!,
        risco: txt(v.e.risco)!,
        corrigir,
        ...(txt(v.e.causa) ? { causa: txt(v.e.causa)! } : { causa: v.motivo }),
        objetos,
      };
      // Julgar de novo as mesmas pistas atualiza o achado delas (o texto, quem explora, o perigo), nunca duplica.
      const todos = loadFindingStates(arquivoDosAchados);
      const anterior = [...julgadas(i).values()].find((j) => j.achado && v.ids.some((x) => j.pistas.includes(x)))?.achado ?? (v.ids.length ? undefined : i.julgamentos.find((j) => !j.pistas.length && j.alvo === alvo)?.achado);
      const existente = todos.find((f: FindingState) => f.id === anterior) ?? todos.find((f: FindingState) => f.target === alvo && f.attacker === atacante);
      if (existente) {
        achado = existente.id;
        const mudaAtacante = txt(v.e.atacante) !== undefined && atacante !== existente.attacker;
        const mudaPerigo = v.e.perigo !== undefined && perigo !== existente.danger;
        const mudaTexto = JSON.stringify(juntarTexto(existente.texto, texto)) !== JSON.stringify(existente.texto);
        const mudaNivel = existente.nivel !== nivel && DO_CODIGO.includes(nivelDe(existente));
        if (mudaAtacante || mudaPerigo || mudaTexto || mudaNivel) {
          try {
            changeFinding(
              {
                id: existente.id,
                date: dia,
                note: `Julgamento refeito na leitura da área (${v.ids.join(', ') || alvo}): ${v.motivo}`,
                texto,
                ...(mudaAtacante ? { attacker: atacante } : {}),
                ...(mudaPerigo ? { danger: perigo } : {}),
                ...(mudaNivel ? { nivel } : {}),
              },
              files,
            );
          } catch (err) {
            if (err instanceof FindingError) throw new UsageError(`${v.ids.join(', ')}: ${err.message}`);
            throw err;
          }
          atualizados.push(existente.id);
        } else ja.push(existente.id);
      } else {
        try {
          const f = addFinding(
            {
              area: a.nome,
              target: alvo,
              attacker: atacante,
              danger: perigo,
              nivel,
              date: dia,
              note: `${v.motivo} ${v.ids.length ? `Pistas: ${v.ids.join(', ')}` : 'Sem pista automática: achado lendo o código da área'}. Conserto: ${corrigir}`,
              texto,
            },
            files,
          );
          achado = f.id;
          novos.push(f.id);
        } catch (err) {
          if (err instanceof FindingError) throw new UsageError(`${v.ids.join(', ')}: ${err.message}`);
          throw err;
        }
      }
    } else {
      descartadas.push(...v.ids);
      const antes = [...julgadas(i).values()].find((j) => j.achado && v.ids.some((x) => j.pistas.includes(x)))?.achado;
      if (antes) seguemAbertos.push(antes);
    }
    const j: Julgamento = { pistas: v.ids, veredito: v.veredito, motivo: v.motivo, ...(achado ? { achado } : {}), ...(v.ids.length ? {} : { alvo: txt(v.e.alvo)! }), data: dia };
    for (const id of v.ids) julgamentos.set(id, j);
    if (!v.ids.length) extras.set(j.alvo!, j);
  }
  // Um julgamento por grupo de pistas (o mesmo objeto j, sem repetir).
  i.julgamentos = [...new Set(julgamentos.values()), ...extras.values()];
  if (l.codigo?.commit) i.commit = l.codigo.commit;
  gravarInspecaoDaArea(r.dadosDir, i);
  const faltam = pistas.filter((p) => !julgamentos.has(p.id));
  const novosDe = (n: string) => novos.filter((id) => loadFindingStates(arquivoDosAchados).find((f) => f.id === id)?.nivel === n);
  if (novosDe('confirmada pelo código').length) out(`Vulnerabilidades confirmadas pela leitura do código: ${novosDe('confirmada pelo código').join(', ')}.`);
  if (novosDe('suspeita forte').length) out(`Suspeitas fortes (o código mostra, falta comprovar): ${novosDe('suspeita forte').join(', ')}.`);
  if (semPista.length) out(`Sem pista automática, achadas lendo a área: ${semPista.join(', ')}.`);
  if (atualizados.length) out(`Atualizadas com o julgamento novo (o texto do painel, quem explora ou o perigo): ${[...new Set(atualizados)].join(', ')}.`);
  if (ja.length) out(`Já registradas antes, sem mudança: ${[...new Set(ja)].join(', ')}.`);
  if (seguemAbertos.length) out(`Atenção: ${[...new Set(seguemAbertos)].join(', ')} ${seguemAbertos.length === 1 ? 'vinha' : 'vinham'} de pista agora descartada e ${seguemAbertos.length === 1 ? 'continua aberto' : 'continuam abertos'}: diga à pessoa; quem decide fechar ou aceitar é ela.`);
  if (descartadas.length) out(`${plural(descartadas.length, 'pista descartada', 'pistas descartadas')}, com o motivo escrito.`);
  out(`Área ${a.titulo} [${a.nome}]: ${plural(pistas.length - faltam.length, 'pista julgada', 'pistas julgadas')} de ${pistas.length}.`);
  out(faltam.length ? `Faltam ${faltam.length}: areas pistas ${a.nome}.` : `Todas julgadas. Se o projeto hospedado foi achado, a prova de fora desta área: rapido plano --area ${a.nome}. Depois: areas fechar ${a.nome}.`);
  return 0;
}

export function runAreasFechar(projeto: string | undefined, opcoes: { ronda: string; area?: string; agora?: Date }, out: (t: string) => void): number {
  const r = abrirRaiz(projeto);
  const m = exigirMapa(r);
  const a = exigirArea(m, opcoes.area);
  const i = lerInspecaoDaArea(r.dadosDir, a.nome);
  if (!i) throw new UsageError(`a área ${a.nome} não foi começada (areas comecar).`);
  const l = leituraDe(r, opcoes.ronda);
  const pistas = pistasPorArea(m, l.suspeitas).get(a.nome) ?? [];
  const ja = julgadas(i);
  const faltam = pistas.filter((p) => !ja.has(p.id));
  if (faltam.length) throw new UsageError(`faltam ${plural(faltam.length, 'pista', 'pistas')} sem julgamento na área ${a.nome}: ${faltam.slice(0, 10).map((p) => p.id).join(', ')}${faltam.length > 10 ? ', ...' : ''} (areas pistas ${a.nome}).`);
  i.fim = (opcoes.agora ?? new Date()).toISOString();
  if (l.codigo?.commit) i.commit = l.codigo.commit;
  gravarInspecaoDaArea(r.dadosDir, i);
  const fortes = new Set(i.julgamentos.filter((j) => j.veredito === 'forte').map((j) => j.achado));
  const confirmadas = new Set(i.julgamentos.filter((j) => j.veredito === 'confirmada').map((j) => j.achado));
  const desc = i.julgamentos.filter((j) => j.veredito === 'descartada').flatMap((j) => j.pistas).length;
  out(`A área ${a.titulo} [${a.nome}] fica OLHADA PELO CÓDIGO: ${plural(confirmadas.size, 'vulnerabilidade confirmada pelo código', 'vulnerabilidades confirmadas pelo código')}${confirmadas.size ? ` (${[...confirmadas].join(', ')})` : ''}, ${plural(fortes.size, 'suspeita forte', 'suspeitas fortes')}${fortes.size ? ` (${[...fortes].join(', ')})` : ''}, ${plural(desc, 'pista descartada', 'pistas descartadas')} com o motivo.`);
  const proxima = m.ordem.map((n) => m.areas.find((x) => x.nome === n)!).find((x) => x.nome !== a.nome && !lerInspecaoDaArea(r.dadosDir, x.nome)?.fim);
  out(`Próximo passo: situacao --abrir (o painel). ${proxima ? `A próxima área pelo risco é ${proxima.titulo} [${proxima.nome}]: pergunte à pessoa antes de começar.` : 'Todas as áreas foram olhadas pelo código.'} O que precisa de login só o completo prova.`);
  return 0;
}
