// As pistas: o mesmo cenário montado várias vezes no banco local, uma por inspeção que corre ao mesmo tempo.
//
// O cenário do perfil (`.ronda/cenario.json` e `cenario/*.sql`) é escrito UMA vez, com o marcador {{pista}} em
// tudo o que precisa ser único no banco: os ids marcados (aaaa000{{pista}}-…), os e-mails das contas
// (dono-a-p{{pista}}@…), os textos dos canários (CANARIO-RONDA-P{{pista}}-A-…) e as chaves de texto ou número.
// O motor troca o marcador pelo número da pista (de 1 a 9) antes de ler o JSON e antes de rodar o SQL: a pista 2
// tem as empresas, as contas e os canários dela, e o apagar dela só alcança o que é dela. Ninguém reescreve SQL
// por pista.
//
// A pista 1 é o cenário de sempre: o que o "iniciar" cria, o que fica de pé para o reteste e o que todo comando
// sem --pista usa. As pistas 2 a 9 são de uma inspeção: `pista abrir` reserva a menor livre (com as áreas dela,
// que nenhuma outra pista pode ter), monta e confere o cenário dela; `pista fechar` apaga só o que é dela. O
// perfil antigo, sem o marcador, continua funcionando com a pista 1 só.
//
// Por pista ficam também os logins guardados, as contas novas que o req cadastrou, os arquivos que ele subiu, a
// varredura e uma pasta de rascunho (em `.ronda/dados/pistas/<N>/`): o `cenario criar` de uma pista não esquece
// os logins de outra, e o script de um subagente não fica onde o outro escreve. As evidências, os achados, as
// rodadas e os relatórios são um só: a evidência diz de que pista veio, e o achado guarda o apelido da conta,
// que é o mesmo em toda pista.
import { availableParallelism } from 'node:os';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { readFileSettled, withLock, writeFileAtomic } from './lock.ts';
import { lerCenario, PERFIL_CENARIO, type Cenario } from './perfil.ts';
import { ConfigError, type Projeto } from './projeto.ts';

export const MAX_PISTA = 9;
/** O marcador que o cenário escreve onde o valor muda de pista para pista. */
export const MARCADOR_DA_PISTA = '{{pista}}';
/** A reserva de mais de tanto tempo é dada como esquecida (a sessão que a abriu acabou sem fechar). */
export const PISTA_VENCE_MIN = 6 * 60;

export function parsePista(valor: string | undefined): number | undefined {
  if (valor === undefined || valor.trim() === '') return undefined;
  const n = Number(valor);
  return Number.isInteger(n) && n >= 1 && n <= MAX_PISTA ? n : undefined;
}

/** O texto do cenário com o marcador trocado pelo número da pista. */
export const instanciar = (texto: string, pista: number): string => texto.replaceAll(MARCADOR_DA_PISTA, String(pista));

const fonteDoCenario = (p: Pick<Projeto, 'rondaDir'>): string => {
  const file = join(p.rondaDir, PERFIL_CENARIO);
  if (!existsSync(file)) {
    throw new ConfigError(`o projeto não tem o cenário: falta ${file}. O perfil do projeto (etapa "iniciar") declara as contas e as marcas.`);
  }
  return readFileSync(file, 'utf8');
};

/** O cenário da pista: o cenario.json com o marcador trocado. Sem marcador, é o mesmo em toda pista. */
export function cenarioDaPista(p: Pick<Projeto, 'rondaDir'>, pista: number): Cenario {
  return { ...lerCenario(instanciar(fonteDoCenario(p), pista), p.rondaDir), pista };
}

/** O SQL do cenário (criar ou apagar) da pista. */
export function sqlDaPista(p: Pick<Projeto, 'rondaDir'>, rel: string, pista: number): string {
  return instanciar(readFileSync(join(p.rondaDir, rel), 'utf8'), pista);
}

export interface ProntoParaPistas {
  /** O cenário tem o marcador e as pistas não se cruzam: dá para abrir pistas. */
  pronto: boolean;
  /** Sem marcador nenhum: o perfil de antes das pistas (só a pista 1). */
  semMarcador: boolean;
  problemas: string[];
}

/**
 * O cenário está pronto para pistas? Confere, comparando a pista 1 com a 2, que o marcador está no
 * cenario.json e nos dois SQL, que nenhuma conta tem o mesmo e-mail nas duas, que nenhum canário tem o mesmo
 * texto e que nenhuma marca usada no SQL de criar tem o mesmo valor (a mesma empresa nas duas pistas seria a
 * mesma linha no banco). Marca que não está no SQL (o id de ninguém, o e-mail que não existe) pode ser igual.
 */
export function conferirPistas(p: Pick<Projeto, 'rondaDir'>): ProntoParaPistas {
  const fonte = fonteDoCenario(p);
  const c1 = lerCenario(instanciar(fonte, 1), p.rondaDir);
  const c2 = lerCenario(instanciar(fonte, 2), p.rondaDir);
  const brutoCriar = readFileSync(join(p.rondaDir, c1.sql.criar), 'utf8');
  const brutoApagar = readFileSync(join(p.rondaDir, c1.sql.apagar), 'utf8');
  const onde = [
    [PERFIL_CENARIO, fonte],
    [c1.sql.criar, brutoCriar],
    [c1.sql.apagar, brutoApagar],
  ] as const;
  const sem = onde.filter(([, t]) => !t.includes(MARCADOR_DA_PISTA)).map(([n]) => n);
  if (sem.length === onde.length) return { pronto: false, semMarcador: true, problemas: [] };
  const problemas: string[] = [];
  for (const n of sem) problemas.push(`${n} não tem o marcador ${MARCADOR_DA_PISTA}: o que ele cria ou apaga seria o mesmo em toda pista.`);
  for (const [apelido, conta] of Object.entries(c1.contas)) {
    if (conta.email === c2.contas[apelido]?.email) problemas.push(`a conta ${apelido} tem o mesmo e-mail em toda pista (${conta.email}): ponha ${MARCADOR_DA_PISTA} no e-mail (ex.: ${apelido}-p${MARCADOR_DA_PISTA}@ronda.test).`);
  }
  c1.canarios.forEach((k, i) => {
    if (k.texto === c2.canarios[i]?.texto) problemas.push(`o canário de ${k.tabela} tem o mesmo texto em toda pista (${k.texto}): ponha ${MARCADOR_DA_PISTA} no texto, no cenario.json e no SQL.`);
  });
  const criar1 = instanciar(brutoCriar, 1);
  for (const [nome, valor] of Object.entries(c1.marcas)) {
    if (valor.length < 4 || c2.marcas[nome] !== valor || !criar1.includes(valor)) continue;
    problemas.push(`a marca ${nome} vale ${valor} em toda pista, e o SQL de criar a usa: as pistas gravariam a mesma linha. Ponha ${MARCADOR_DA_PISTA} no valor (no cenario.json e no SQL).`);
  }
  return { pronto: problemas.length === 0, semMarcador: false, problemas };
}

/** O que está pronto, em uma linha (o `cenario conferir` e o `pista lista` mostram). */
export function linhaDasPistas(r: ProntoParaPistas): string {
  if (r.semMarcador) return `Pistas: o cenário não tem o marcador ${MARCADOR_DA_PISTA}, então existe uma vez só (a pista 1): a inspeção roda uma área de cada vez. Para inspecionar áreas ao mesmo tempo, o cenário ganha o marcador (skills/ronda/INICIAR.md, seção 4).`;
  if (r.pronto) return `Pistas: o cenário está pronto para até ${MAX_PISTA} pistas (o marcador ${MARCADOR_DA_PISTA} separa os ids, os e-mails e os canários de cada uma).`;
  return `Pistas: o cenário tem o marcador, mas as pistas se cruzariam:\n${r.problemas.map((x) => `  - ${x}`).join('\n')}`;
}

// ---------------------------------------------------------------------------------------------------------
// As reservas.

export interface Reserva {
  pista: number;
  para: string;
  /** As áreas desta pista: o req dela só vai a elas, e nenhuma outra pista as pega. */
  areas: string[];
  desde: string;
}

export const pastaDasPistas = (dadosDir: string): string => join(dadosDir, 'pistas');
const arquivoDaReserva = (dadosDir: string, n: number): string => join(pastaDasPistas(dadosDir), `${n}.json`);
/** A pasta dos arquivos desta pista (logins, contas novas, enviados, varredura, rascunho). */
export const pastaDaPista = (dadosDir: string, n: number): string => join(pastaDasPistas(dadosDir), String(n));
/**
 * O relatório que quem inspeciona na pista grava ao terminar (no rascunho dela). É o sinal de pronto que o
 * `pista esperar` olha: quem disparou os subagentes espera por ele, lê e só então fecha a pista (o fechar apaga a
 * pasta). Um arquivo, e não a volta do subagente, porque sem ninguém olhando (`claude -p`) o subagente corre em
 * segundo plano e a volta dele pode nunca chegar a quem o disparou.
 */
export const relatorioDaPista = (dadosDir: string, n: number): string => join(pastaDaPista(dadosDir, n), 'rascunho', 'relatorio.md');

/** As reservas em vigor (a esquecida não conta), pela pista. */
export function reservas(dadosDir: string, agora = Date.now()): Reserva[] {
  const dir = pastaDasPistas(dadosDir);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /^[0-9]\.json$/.test(f))
    .map((f) => {
      try {
        const texto = readFileSettled(join(dir, f));
        return texto === undefined ? undefined : (JSON.parse(texto) as Reserva);
      } catch {
        return undefined;
      }
    })
    .filter((r): r is Reserva => r !== undefined && agora - Date.parse(r.desde) < PISTA_VENCE_MIN * 60_000)
    .sort((a, b) => a.pista - b.pista);
}

export const reservaDa = (dadosDir: string, n: number, agora = Date.now()): Reserva | undefined => reservas(dadosDir, agora).find((r) => r.pista === n);

const descrever = (r: Reserva): string => `pista ${r.pista}: ${r.para}${r.areas.length ? ` [${r.areas.join(', ')}]` : ''} (desde ${new Date(r.desde).toLocaleTimeString('pt-BR')})`;
export const descreverReserva = descrever;

/**
 * Reserva uma pista (a dada, ou a menor livre de 2 a 9: a 1 é o cenário de sempre). Recusa a área que outra
 * pista já tem: a mesma área em duas pistas faria duas rodadas da mesma área ao mesmo tempo.
 */
export function reservarPista(dadosDir: string, locksDir: string, para: string, opts: { areas?: readonly string[]; pista?: number; agora?: Date } = {}): Reserva {
  return withLock(
    'pistas',
    () => {
      const agora = opts.agora ?? new Date();
      const todas = reservas(dadosDir, agora.getTime());
      const areas = [...new Set(opts.areas ?? [])];
      for (const r of todas) {
        const comuns = r.areas.filter((a) => areas.includes(a));
        if (comuns.length) throw new ConfigError(`a área ${comuns.join(', ')} já está na ${descrever(r)}. Uma área fica numa pista só: espere ela fechar, ou abra esta pista com outra área.`);
      }
      let n = opts.pista;
      if (n !== undefined) {
        const ocupada = todas.find((r) => r.pista === n);
        if (ocupada) throw new ConfigError(`a pista ${n} já está reservada (${descrever(ocupada)}). Feche-a (pista fechar ${n}) ou abra outra.`);
      } else {
        const usadas = new Set(todas.map((r) => r.pista));
        for (let i = 2; i <= MAX_PISTA && n === undefined; i++) if (!usadas.has(i)) n = i;
        if (n === undefined) throw new ConfigError(`as pistas 2 a ${MAX_PISTA} estão todas abertas: ${todas.map(descrever).join('; ')}. Feche uma antes.`);
      }
      const r: Reserva = { pista: n, para, areas, desde: agora.toISOString() };
      mkdirSync(pastaDasPistas(dadosDir), { recursive: true });
      // A pasta da pista começa vazia: logins, contas novas e rascunho de quem a usou antes saem.
      rmSync(pastaDaPista(dadosDir, n), { recursive: true, force: true });
      mkdirSync(join(pastaDaPista(dadosDir, n), 'rascunho'), { recursive: true });
      writeFileAtomic(arquivoDaReserva(dadosDir, n), JSON.stringify(r, null, 2));
      return r;
    },
    { dir: locksDir, what: `reservar uma pista para ${para}` },
  );
}

/** Solta a reserva e apaga a pasta da pista. Devolve a reserva que estava (ou nada). */
export function soltarPista(dadosDir: string, locksDir: string, n: number): Reserva | undefined {
  return withLock(
    'pistas',
    () => {
      const r = reservaDa(dadosDir, n);
      rmSync(arquivoDaReserva(dadosDir, n), { force: true });
      if (n !== 1) rmSync(pastaDaPista(dadosDir, n), { recursive: true, force: true });
      return r;
    },
    { dir: locksDir, what: `soltar a pista ${n}` },
  );
}

export class PistaNaoReservada extends Error {}

/**
 * O comando na pista N (de 2 a 9) só roda se a pista está reservada; com `area`, só numa área da reserva. A
 * pista 1 (o cenário de sempre) não se confere. Recusa antes de mandar qualquer coisa.
 */
export function conferirReserva(dadosDir: string, n: number, area?: string): Reserva | undefined {
  if (n === 1) return undefined;
  const todas = reservas(dadosDir);
  const r = todas.find((x) => x.pista === n);
  if (!r) {
    const abertas = todas.length ? ` Abertas agora: ${todas.map(descrever).join('; ')}.` : ' Nenhuma pista está aberta.';
    throw new PistaNaoReservada(`a pista ${n} não está aberta: o comando só roda na pista que esta sessão abriu (o número que o "pista abrir" disse).${abertas}`);
  }
  if (area !== undefined && r.areas.length && !r.areas.includes(area)) {
    throw new PistaNaoReservada(
      `a pista ${n} é de ${r.para} (áreas ${r.areas.join(', ')}), e este comando é da área ${area}. É o script de outra pista? Confira o --pista. ` +
        `Se esta sessão precisa mesmo de outra área, feche e abra a pista de novo com --area ${[...r.areas, area].join(',')}.`,
    );
  }
  return r;
}

/** As pistas que já foram abertas e cujo cenário pode estar no banco: as reservadas e a 1. */
export const pistasNoBanco = (dadosDir: string): number[] => [...new Set([1, ...reservas(dadosDir).map((r) => r.pista)])].sort((a, b) => a - b);

/**
 * Quantas pistas esta máquina aguenta ao mesmo tempo: metade dos núcleos (cada pista é uma sessão do Claude
 * mandando requisições ao mesmo Supabase local), entre 1 e 8.
 */
export const tetoDaMaquina = (nucleos = availableParallelism()): number => Math.max(1, Math.min(MAX_PISTA - 1, Math.floor(nucleos / 2)));

// ---------------------------------------------------------------------------------------------------------
// Entre pistas.

/**
 * Os valores de uma pista trocados pelos de outra (as marcas, os e-mails das contas e os textos dos canários):
 * a prova gravada na pista 3 refeita na pista 1 (o reteste do conserto, o do ar) manda o id da empresa A da
 * pista 1, não o da 3, mesmo quando o caminho foi escrito com o id em vez da marca.
 */
export function traduzirEntrePistas<T>(valor: T, de: Cenario, para: Cenario): T {
  const pares = new Map<string, string>();
  const par = (a: string | undefined, b: string | undefined) => {
    if (a && b && a !== b && a.length >= 4) pares.set(a, b);
  };
  for (const [nome, v] of Object.entries(de.marcas)) par(v, para.marcas[nome]);
  for (const [apelido, c] of Object.entries(de.contas)) par(c.email, para.contas[apelido]?.email);
  de.canarios.forEach((k, i) => par(k.texto, para.canarios[i]?.texto));
  if (!pares.size) return valor;
  const ordem = [...pares.keys()].sort((a, b) => b.length - a.length);
  const troca = (s: string): string => {
    let out = s;
    for (const a of ordem) out = out.split(a).join(pares.get(a)!);
    return out;
  };
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return troca(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(valor) as T;
}

/**
 * Os canários das OUTRAS pistas que aparecem numa resposta. Numa leitura que vaza sem filtro, o atacante de
 * uma pista vê a linha da A de todas: é o mesmo furo, mas quem prova é o canário da pista dele. No controle
 * (a dona lendo o próprio dado), o canário de outra pista é colisão: as pistas se cruzaram.
 */
export function canariosDeOutrasPistas(p: Pick<Projeto, 'rondaDir'>, pista: number, body: string, pistas: readonly number[]): Array<{ pista: number; textos: string[] }> {
  const out: Array<{ pista: number; textos: string[] }> = [];
  let fonte: string;
  try {
    fonte = fonteDoCenario(p);
  } catch {
    return out;
  }
  if (!fonte.includes(MARCADOR_DA_PISTA)) return out;
  const meus = new Set(lerCenario(instanciar(fonte, pista), p.rondaDir).canarios.map((k) => k.texto));
  for (const n of pistas) {
    if (n === pista) continue;
    // O texto da outra pista que contém o desta (ou o contrário) não separa nada: fica de fora.
    const textos = lerCenario(instanciar(fonte, n), p.rondaDir)
      .canarios.map((k) => k.texto)
      .filter((t) => !meus.has(t) && ![...meus].some((m) => m.includes(t)) && body.includes(t));
    if (textos.length) out.push({ pista: n, textos: [...new Set(textos)] });
  }
  return out;
}

/**
 * O pedido de uma evidência gravada em outra pista, com os valores trocados para a pista `alvo` (o reteste do
 * conserto e o do ar refazem na pista 1). Na mesma pista, ou sem o marcador no cenário, volta como está.
 */
export function pedidoNaPista<T extends { path: string; body?: unknown; headers?: Record<string, string> }>(
  p: Pick<Projeto, 'rondaDir'>,
  de: number | undefined,
  alvo: number,
  pedido: T,
): T {
  if (de === undefined || de === alvo) return pedido;
  try {
    return traduzirEntrePistas(pedido, cenarioDaPista(p, de), cenarioDaPista(p, alvo));
  } catch {
    return pedido;
  }
}
