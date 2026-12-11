// Os sinais: os números que uma conexão traz, além das vulnerabilidades.
//
// Um sinal é uma contagem, um percentual ou um estado, com nome em linguagem de negócio: "Espaço usado do banco: 62%",
// "Tentativas de entrada recusadas: 14 por dia", "Proteção contra robôs: ligado". Nunca uma lista (de endereços, de
// e-mails, de usuários): o valor é um número ou um estado de um conjunto pequeno e fixo, e é só isso que o código aceita.
//
// Quem lê o sinal é o Claude da pessoa, com o que ela já tem ligado. Este arquivo guarda duas coisas e decide uma:
//   - a receita de cada sinal (o nome, o tipo, a unidade, a instrução de como ler e a faixa normal), aprovada pela
//     pessoa uma vez, junto da conexão (src/conexoes.ts);
//   - as últimas leituras de cada sinal, em .ronda/dados/sinais.json (até TETO_DO_HISTORICO por sinal, uma por dia);
//   - se o valor está fora do normal. Quem decide é o código, com o que está guardado, nunca a opinião de quem leu:
//       1. limite fixo, aprovado com a receita ("até 85", "a partir de 99"): fora quando passa do limite;
//       2. estado esperado ("ligado"): fora quando o estado lido é outro;
//       3. histórico: o valor típico é a mediana das até JANELA_DA_COMPARACAO leituras anteriores; fora quando passa do
//          dobro dele (sentido "sobe"), cai abaixo da metade ("desce") ou qualquer um dos dois ("muda"), com folga
//          mínima de 1. Com menos de MINIMO_PARA_COMPARAR leituras anteriores, "ainda sem base de comparação".
//
// Sinal fora do normal não é vulnerabilidade: é um aviso. O que ele vira é decisão do juiz (skills/ronda/JUIZ.md).
// O código daqui não usa a rede.
import { mascarar, RefusedError } from './guard.ts';
import { writeFileAtomic } from './lock.ts';
import { lerJsonSe } from './projeto.ts';

export const TIPOS_DE_SINAL = ['seguranca', 'saude'] as const;
export type TipoDeSinal = (typeof TIPOS_DE_SINAL)[number];
/** Como a pessoa lê cada tipo: os dois blocos de uma conexão aberta no painel. */
export const NOME_DO_TIPO: Record<TipoDeSinal, string> = { seguranca: 'Segurança e abuso', saude: 'Saúde do sistema' };

/** Os estados que um sinal de estado pode ter. Conjunto pequeno e fixo: nada de texto livre no valor. */
export const ESTADOS_DE_SINAL = ['ligado', 'desligado', 'ok', 'com-falha'] as const;
export type EstadoDeSinal = (typeof ESTADOS_DE_SINAL)[number];
export const NOME_DO_ESTADO: Record<EstadoDeSinal, string> = { ligado: 'ligado', desligado: 'desligado', ok: 'ok', 'com-falha': 'com falha' };

export const SENTIDOS = ['sobe', 'desce', 'muda'] as const;
export type Sentido = (typeof SENTIDOS)[number];

/** Quantos sinais de uma conexão ficam à vista no painel; o resto vai atrás de "ver todos". */
export const SINAIS_A_VISTA = 8;
/** Quantos sinais uma conexão pode ter: a receita com mais do que isso é recusada. */
export const TETO_DE_SINAIS = 24;
/** Quantas leituras de cada sinal ficam guardadas. */
export const TETO_DO_HISTORICO = 30;
/** Com quantas leituras anteriores o valor é comparado. */
export const JANELA_DA_COMPARACAO = 12;
/** Com menos leituras anteriores do que isso, o sinal fica "ainda sem base de comparação". */
export const MINIMO_PARA_COMPARAR = 4;

/** A faixa normal de um sinal: limite fixo, estados esperados ou comparação com o histórico. */
export type Normal = { ate?: number; desde?: number } | { estados: EstadoDeSinal[] } | { historico: Sentido };

export interface SinalDaReceita {
  /** O id do sinal dentro da conexão (palavras minúsculas com hífen). */
  id: string;
  /** O nome em linguagem de negócio, como aparece no painel. */
  nome: string;
  tipo: TipoDeSinal;
  /** A unidade do número ("%", "por dia", "ms"). O sinal de estado não tem. */
  unidade?: string;
  /** Para a sessão: qual leitura fazer para obter o valor. Nunca uma chave, um token ou uma senha. */
  como_ler: string;
  normal: Normal;
}

export class SinalError extends RefusedError {
  override name = 'SinalError';
}

const ehEstado = (n: Normal): n is { estados: EstadoDeSinal[] } => 'estados' in n;
const ehHistorico = (n: Normal): n is { historico: Sentido } => 'historico' in n;
/** O sinal é de estado (ligado, desligado...) ou de número. */
export const sinalDeEstado = (s: Pick<SinalDaReceita, 'normal'>): boolean => ehEstado(s.normal);

export const ID_DE_SINAL = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** Um e-mail ou um endereço de rede dentro de um texto: o sinal é contagem, percentual ou estado, nunca quem ou de onde. */
export const EMAIL_OU_ENDERECO = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|\b\d{1,3}(?:\.\d{1,3}){3}\b|\b(?:[0-9a-f]{1,4}:){3,7}[0-9a-f]{1,4}\b|\b(?=[0-9a-f:]*\d)(?:[0-9a-f]{1,4}:){1,6}:[0-9a-f]{1,4}\b/i;
/** O id que é nome de coisa que todo objeto já tem ("constructor"): não vira chave de arquivo. */
export const idReservado = (id: string): boolean => id in Object.prototype;

const texto = (x: unknown): x is string => typeof x === 'string' && x.trim().length > 0;
const curto = (x: string, limite: number): string => {
  const t = mascarar(x.trim().replace(/\s+/g, ' '));
  return t.length > limite ? `${t.slice(0, limite)}…` : t;
};
const numero = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) <= 1e15;

/**
 * Confere os sinais de uma receita e devolve a lista limpa, ou os problemas. `temSegredo` vem de quem chama
 * (src/conexoes.ts): o texto com cara de chave recusa a receita inteira, em vez de ficar guardado pela metade.
 */
export function conferirSinaisDaReceita(raw: unknown, temSegredo: (x: string) => boolean): { sinais: SinalDaReceita[]; problemas: string[] } {
  const p: string[] = [];
  if (!Array.isArray(raw) || !raw.length) return { sinais: [], problemas: ['falta a lista "sinais": os sinais que a pessoa aprovou, pelo menos um.'] };
  if (raw.length > TETO_DE_SINAIS) p.push(`a receita tem ${raw.length} sinais, e uma conexão guarda até ${TETO_DE_SINAIS}: escolha os que a pessoa de fato vai olhar (no painel, ${SINAIS_A_VISTA} ficam à vista).`);
  const vistos = new Set<string>();
  const sinais = raw.slice(0, TETO_DE_SINAIS).flatMap((x, i): SinalDaReceita[] => {
    const onde = `sinais[${i}]`;
    if (!x || typeof x !== 'object' || Array.isArray(x)) {
      p.push(`${onde}: cada sinal é um objeto ({ "id", "nome", "tipo", "unidade", "como_ler", "normal" }).`);
      return [];
    }
    const s = x as Record<string, unknown>;
    const antes = p.length;
    const id = typeof s.id === 'string' ? s.id.trim() : '';
    if (!ID_DE_SINAL.test(id) || id.length > 40) p.push(`${onde}: "id" é o nome curto do sinal, em minúsculas com hífen ("espaco-do-banco").`);
    else if (temSegredo(id) || idReservado(id)) p.push(`${onde}: esse "id" não pode ser usado (parece uma chave, ou é uma palavra reservada). Use o nome curto do sinal ("espaco-do-banco").`);
    else if (vistos.has(id)) p.push(`${onde}: o id "${id}" está repetido.`);
    vistos.add(id);
    for (const campo of ['nome', 'como_ler'] as const) if (!texto(s[campo])) p.push(`${onde}: falta "${campo}"${campo === 'nome' ? ' (em linguagem de negócio: "Espaço usado do banco")' : ' (qual leitura fazer para obter o valor)'}.`);
    if (!TIPOS_DE_SINAL.includes(s.tipo as TipoDeSinal)) p.push(`${onde}: "tipo" é seguranca (segurança e abuso) ou saude (saúde do sistema).`);
    if (s.unidade !== undefined && s.unidade !== null && typeof s.unidade !== 'string') p.push(`${onde}: "unidade" é um texto curto ("%", "por dia", "ms").`);
    for (const campo of ['nome', 'unidade', 'como_ler'] as const) {
      const v = s[campo];
      if (!texto(v)) continue;
      if (temSegredo(v)) p.push(`${onde}: o campo "${campo}" traz o que parece uma chave, um token ou uma senha. A receita diz qual leitura fazer, nunca a credencial.`);
      else if (EMAIL_OU_ENDERECO.test(v)) p.push(`${onde}: o campo "${campo}" traz um e-mail ou um endereço de rede. O sinal é uma contagem, um percentual ou um estado, sem dizer quem nem de onde.`);
    }
    const normal = conferirNormal(onde, s.normal, p);
    if (normal && ehEstado(normal) && texto(s.unidade)) p.push(`${onde}: sinal de estado não tem "unidade".`);
    if (p.length > antes || !normal) return [];
    return [{ id, nome: curto(s.nome as string, 80), tipo: s.tipo as TipoDeSinal, ...(texto(s.unidade) ? { unidade: curto(s.unidade, 20) } : {}), como_ler: curto(s.como_ler as string, 400), normal }];
  });
  return { sinais: p.length ? [] : sinais, problemas: p };
}

function conferirNormal(onde: string, raw: unknown, p: string[]): Normal | undefined {
  const formas = `"normal" diz a faixa normal do sinal, de um destes jeitos: { "ate": 85 } ou { "desde": 99 } (limite fixo; os dois juntos também valem), { "estados": ["ligado"] } (sinal de estado: ${ESTADOS_DE_SINAL.join(', ')}) ou { "historico": "sobe" } (compara com as leituras anteriores: ${SENTIDOS.join(', ')}).`;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    p.push(`${onde}: ${formas}`);
    return undefined;
  }
  const n = raw as Record<string, unknown>;
  const chaves = Object.keys(n);
  const so = (...aceitas: string[]) => chaves.length > 0 && chaves.every((k) => aceitas.includes(k));
  if (so('estados')) {
    const e = n.estados;
    if (Array.isArray(e) && e.length && e.length < ESTADOS_DE_SINAL.length && e.every((x) => ESTADOS_DE_SINAL.includes(x as EstadoDeSinal))) return { estados: [...new Set(e as EstadoDeSinal[])] };
    p.push(`${onde}: "estados" é a lista dos estados normais (${ESTADOS_DE_SINAL.join(', ')}), sem ser todos.`);
    return undefined;
  }
  if (so('historico')) {
    if (SENTIDOS.includes(n.historico as Sentido)) return { historico: n.historico as Sentido };
    p.push(`${onde}: "historico" é ${SENTIDOS.join(', ')}: fora do normal quando o número sobe muito, desce muito ou muda muito em relação às leituras anteriores.`);
    return undefined;
  }
  if (so('ate', 'desde')) {
    const ok = (['ate', 'desde'] as const).every((k) => n[k] === undefined || numero(n[k]));
    if (ok && !(numero(n.ate) && numero(n.desde) && n.desde > n.ate)) return { ...(numero(n.desde) ? { desde: n.desde } : {}), ...(numero(n.ate) ? { ate: n.ate } : {}) };
    p.push(`${onde}: "ate" e "desde" são números, e "desde" não passa de "ate".`);
    return undefined;
  }
  p.push(`${onde}: ${formas}`);
  return undefined;
}

// ---------------------------------------------------------------------------------------------------------
// As leituras guardadas: .ronda/dados/sinais.json

/** Uma leitura de um sinal: o valor, ou por que não deu para ler. */
export type LeituraDoSinal = { em: string; valor: number | EstadoDeSinal } | { em: string; nao_deu: string };

/** As leituras de cada sinal de cada conexão, da mais antiga para a mais nova. */
export type Historico = Record<string, Record<string, LeituraDoSinal[]>>;

interface ArquivoDosSinais {
  versao: 1;
  conexoes: Historico;
}

export function lerSinais(arquivo: string): Historico {
  const a = lerJsonSe<Partial<ArquivoDosSinais>>(arquivo);
  if (!a || typeof a.conexoes !== 'object' || !a.conexoes) return {};
  const out: Historico = {};
  for (const [conexao, sinais] of Object.entries(a.conexoes)) {
    if (!sinais || typeof sinais !== 'object') continue;
    out[conexao] = {};
    for (const [id, leituras] of Object.entries(sinais)) {
      // O arquivo mexido à mão não derruba o painel: só fica o que tem a forma de uma leitura.
      if (Array.isArray(leituras)) out[conexao][id] = leituras.filter((l) => l && typeof l.em === 'string' && ('nao_deu' in l ? typeof l.nao_deu === 'string' : numero(l.valor) || ESTADOS_DE_SINAL.includes(l.valor as EstadoDeSinal)));
    }
  }
  return out;
}

export function gravarSinais(arquivo: string, historico: Historico): void {
  const a = {
    $comentario: 'As últimas leituras de cada sinal das conexões: números e estados, e quando foram lidos. Nenhuma chave, token ou senha fica aqui, e nenhuma lista de gente ou de endereços.',
    versao: 1,
    conexoes: historico,
  };
  writeFileAtomic(arquivo, `${JSON.stringify(a, null, 2)}\n`);
}

/**
 * Confere o que a sessão leu contra a receita: os mesmos sinais, nem um a mais nem um a menos, cada um com um número
 * (sinal de número), um estado do conjunto fixo (sinal de estado) ou { "nao_deu": "o motivo" }. Devolve as leituras
 * limpas, ou os problemas.
 */
export function conferirValores(receita: readonly SinalDaReceita[], raw: unknown, agora: Date, temSegredo: (x: string) => boolean): { leituras: Record<string, LeituraDoSinal>; problemas: string[] } {
  const p: string[] = [];
  const ids = receita.map((s) => s.id);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { leituras: {}, problemas: [`falta "sinais": um objeto com o valor de cada sinal da receita (${ids.join(', ')}).`] };
  const v = raw as Record<string, unknown>;
  const em = agora.toISOString();
  const leituras: Record<string, LeituraDoSinal> = {};
  const demais = Object.keys(v).filter((k) => !ids.includes(k));
  if (demais.length) p.push(`${demais.length === 1 ? 'tem um sinal que não está' : `tem ${demais.length} sinais que não estão`} na receita aprovada${demais.every((k) => ID_DE_SINAL.test(k) && k.length <= 40 && !temSegredo(k)) ? ` (${demais.join(', ')})` : ''}. A leitura traz só os sinais da receita; para acrescentar um, proponha a receita de novo à pessoa ("conexao conecta").`);
  for (const s of receita) {
    const x = v[s.id];
    const onde = `sinais.${s.id}`;
    if (x === undefined) {
      p.push(`${onde}: faltou. Toda leitura traz os mesmos sinais da receita, para dar comparação; o que não deu para ler vai como { "nao_deu": "o motivo, em palavras simples" }.`);
      continue;
    }
    if (x && typeof x === 'object' && !Array.isArray(x)) {
      const motivo = (x as Record<string, unknown>).nao_deu;
      if (Object.keys(x).length !== 1 || !texto(motivo)) p.push(`${onde}: o que não deu para ler vai como { "nao_deu": "o motivo, em palavras simples" }, e só isso.`);
      else if (temSegredo(motivo)) p.push(`${onde}: o motivo traz o que parece uma chave, um token ou uma senha.`);
      else if (EMAIL_OU_ENDERECO.test(motivo)) p.push(`${onde}: o motivo traz um e-mail ou um endereço de rede. Diga só o que faltou para ler.`);
      else leituras[s.id] = { em, nao_deu: curto(motivo, 200) };
      continue;
    }
    if (sinalDeEstado(s)) {
      if (ESTADOS_DE_SINAL.includes(x as EstadoDeSinal)) leituras[s.id] = { em, valor: x as EstadoDeSinal };
      else p.push(`${onde}: é um sinal de estado, e o valor é um destes: ${ESTADOS_DE_SINAL.join(', ')}.`);
    } else if (numero(x)) leituras[s.id] = { em, valor: x };
    else p.push(`${onde}: é um sinal de número, e o valor é um número (uma contagem ou um percentual), nunca um texto nem uma lista.`);
  }
  return p.length ? { leituras: {}, problemas: p } : { leituras, problemas: [] };
}

/** O dia de uma leitura, no relógio de quem usa (a hora local da máquina). */
const diaDe = (iso: string): string => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso.slice(0, 10) : `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};

/**
 * Junta uma leitura nova ao histórico de uma conexão. As leituras do mesmo dia contam como uma (fica a última), para
 * a base de comparação não se formar numa tarde; ficam as TETO_DO_HISTORICO mais novas de cada sinal. O "não deu para
 * ler" não apaga o valor lido no mesmo dia: só troca o "não deu" anterior daquele dia. O sinal que saiu da receita sai
 * do histórico; o que mudou de número para estado (ou o contrário) recomeça.
 */
export function juntarLeituras(antes: Record<string, LeituraDoSinal[]> | undefined, receita: readonly SinalDaReceita[], novas: Record<string, LeituraDoSinal>): Record<string, LeituraDoSinal[]> {
  const out: Record<string, LeituraDoSinal[]> = {};
  for (const s of receita) {
    const mesmoTipo = (l: LeituraDoSinal) => 'nao_deu' in l || (typeof l.valor === 'string') === sinalDeEstado(s);
    const nova = novas[s.id];
    const brutas = antes && Object.hasOwn(antes, s.id) && Array.isArray(antes[s.id]) ? antes[s.id]! : [];
    const guardadas = brutas.filter(mesmoTipo);
    const sai = (l: LeituraDoSinal) => Boolean(nova) && diaDe(l.em) === diaDe(nova!.em) && (!('nao_deu' in nova!) || 'nao_deu' in l);
    out[s.id] = (nova ? [...guardadas.filter((l) => !sai(l)), nova] : guardadas).slice(-TETO_DO_HISTORICO);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------
// O valor, a faixa normal e o "fora do normal"

export type SituacaoDoSinal = 'normal' | 'fora' | 'sem-base' | 'nao-leu' | 'sem-leitura';

export interface Juizo {
  situacao: SituacaoDoSinal;
  /** O valor como a pessoa lê ("62%", "14 por dia", "ligado"); no que não deu para ler, a frase disso. */
  valor: string;
  /** A faixa normal como a pessoa lê ("até 85%", "ligado", "até 30 por dia, pelas últimas leituras"). */
  faixa: string;
  /** No fora do normal: em que sentido ("acima do normal", "abaixo do normal", "diferente do esperado"). */
  porque?: string;
  /** No que não deu para ler: o motivo. */
  motivo?: string;
  /** Quando o valor mostrado foi lido (ISO). */
  em?: string;
}

/** O número como a pessoa lê: até uma casa depois da vírgula (duas, abaixo de 10), com ponto de milhar. */
export function numeroEmTexto(n: number, casas = Math.abs(n) < 10 ? 2 : 1): string {
  return new Intl.NumberFormat('pt-BR', { maximumFractionDigits: casas }).format(n);
}

/** O valor com a unidade: "62%", "14 por dia", "ligado". */
export function valorEmTexto(s: Pick<SinalDaReceita, 'unidade'>, valor: number | EstadoDeSinal, casas?: number): string {
  if (typeof valor === 'string') return NOME_DO_ESTADO[valor];
  const u = s.unidade?.trim();
  return `${numeroEmTexto(valor, casas)}${u ? (/^[%°]/.test(u) ? u : ` ${u}`) : ''}`;
}

const mediana = (xs: readonly number[]): number => {
  const o = [...xs].sort((a, b) => a - b);
  const meio = Math.floor(o.length / 2);
  return o.length % 2 ? o[meio]! : (o[meio - 1]! + o[meio]!) / 2;
};

/**
 * Os limites pelo histórico. Para cima: o dobro do valor típico, com folga mínima de 1 (o que costuma ser zero não
 * dispara por uma unidade). Para baixo: a metade dele, e só quando o típico é 1 ou mais (o que costuma ser 1 e zera
 * fica fora; o que vive perto de zero não tem limite para baixo).
 */
export function limitesDoHistorico(anteriores: readonly number[]): { tipico: number; cima: number; baixo?: number } | undefined {
  const base = anteriores.slice(-JANELA_DA_COMPARACAO);
  if (base.length < MINIMO_PARA_COMPARAR) return undefined;
  const tipico = mediana(base);
  const tamanho = Math.abs(tipico);
  return { tipico, cima: tipico + Math.max(tamanho, 1), ...(tamanho >= 1 ? { baixo: tipico - tamanho / 2 } : {}) };
}

/**
 * O que o painel diz de um sinal: o valor da última leitura, a faixa normal e se está fora dela. A decisão sai só do
 * que está guardado (a receita aprovada e as leituras anteriores).
 */
export function julgarSinal(s: SinalDaReceita, leituras: readonly LeituraDoSinal[] = []): Juizo {
  const n = s.normal;
  const com = (v: number) => valorEmTexto(s, v);
  const atual = leituras.at(-1);
  const anteriores = leituras.slice(0, -1).flatMap((l) => ('valor' in l && typeof l.valor === 'number' ? [l.valor] : []));
  // A faixa normal, em palavras. Pelo histórico, ela depende das leituras anteriores à que está sendo mostrada.
  const limites = ehHistorico(n) ? limitesDoHistorico(atual ? anteriores : leituras.flatMap((l) => ('valor' in l && typeof l.valor === 'number' ? [l.valor] : []))) : undefined;
  const faixa = ehEstado(n)
    ? n.estados.map((e) => NOME_DO_ESTADO[e]).join(' ou ')
    : ehHistorico(n)
      ? limites
        ? n.historico === 'sobe' || (n.historico === 'muda' && limites.baixo === undefined)
          ? `até ${com(limites.cima)}, pelas últimas leituras`
          : limites.baixo === undefined
            ? 'sem limite para baixo, porque o costume é perto de zero'
            : n.historico === 'desce'
              ? `a partir de ${com(limites.baixo)}, pelas últimas leituras`
              : `de ${numeroEmTexto(limites.baixo)} a ${com(limites.cima)}, pelas últimas leituras`
        : 'ainda sem base de comparação'
      : n.desde !== undefined && n.ate !== undefined
        ? `de ${numeroEmTexto(n.desde)} a ${com(n.ate)}`
        : n.ate !== undefined
          ? `até ${com(n.ate)}`
          : `a partir de ${com(n.desde!)}`;
  if (!atual) return { situacao: 'sem-leitura', valor: 'ainda não lido', faixa };
  if ('nao_deu' in atual) return { situacao: 'nao-leu', valor: 'não deu para ler', faixa, motivo: atual.nao_deu, em: atual.em };
  const v = atual.valor;
  const base = { valor: valorEmTexto(s, v), faixa, em: atual.em };
  if (ehEstado(n)) return typeof v === 'string' && n.estados.includes(v) ? { situacao: 'normal', ...base } : { situacao: 'fora', ...base, porque: 'diferente do esperado' };
  if (typeof v !== 'number') return { situacao: 'nao-leu', valor: 'não deu para ler', faixa, motivo: 'o valor guardado não é um número', em: atual.em };
  if (ehHistorico(n)) {
    if (!limites) return { situacao: 'sem-base', ...base };
    if (n.historico !== 'desce' && v > limites.cima) return { situacao: 'fora', ...base, porque: 'acima do normal' };
    if (n.historico !== 'sobe' && limites.baixo !== undefined && v < limites.baixo) return { situacao: 'fora', ...base, porque: 'abaixo do normal' };
    return { situacao: 'normal', ...base };
  }
  // O valor que passou do limite por pouco não aparece arredondado para o próprio limite ("85%" fora de "até 85%").
  const exato = (limite: number) => (base.valor === com(limite) ? valorEmTexto(s, v, 6) : base.valor);
  if (n.ate !== undefined && v > n.ate) return { situacao: 'fora', ...base, valor: exato(n.ate), porque: 'acima do normal' };
  if (n.desde !== undefined && v < n.desde) return { situacao: 'fora', ...base, valor: exato(n.desde), porque: 'abaixo do normal' };
  return { situacao: 'normal', ...base };
}

/** A regra do "fora do normal" pelo histórico, numa frase, para a ajuda do CLI e a skill. */
export const REGRA_DO_HISTORICO = `o valor típico é a mediana das até ${JANELA_DA_COMPARACAO} leituras anteriores (uma por dia); fora do normal é passar do dobro dele ("sobe", com folga mínima de 1), cair abaixo da metade ("desce", quando o típico é 1 ou mais) ou qualquer um dos dois ("muda"). Com menos de ${MINIMO_PARA_COMPARAR} leituras anteriores, o sinal aparece como "ainda sem base de comparação".`;

/** Cada sinal de uma receita com o que o painel diz dele, na ordem da receita. */
export function julgarSinais(sinais: readonly SinalDaReceita[], leituras: Record<string, LeituraDoSinal[]> | undefined): Array<{ sinal: SinalDaReceita; juizo: Juizo }> {
  return sinais.map((sinal) => ({ sinal, juizo: julgarSinal(sinal, leituras?.[sinal.id]) }));
}
