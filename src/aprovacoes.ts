// A aprovação do lote para um alvo que fala com fora: `ronda aprovar lote <alvo> --vezes N --por <quem>`.
//
// O `req --repetir` para uma Edge (ou função do banco) que chama serviço de fora só roda com a aprovação da pessoa,
// do dia, para aquele alvo e até N envios. Ela fica em <dados>/aprovacoes.json (fora do git), gravada com a trava
// "aprovacoes". Sem ela, o `req` recusa, diz como aprovar e deixa a pendência na caixa (a rodada automática segue
// sem o lote); `aprovar lote` resolve a pendência daquele alvo.
import { localDate } from './evidencia.ts';
import { readFileSettled, withLock, writeFileAtomic } from './lock.ts';

export interface Aprovacao {
  /** O alvo como o `req` o nomeia: a Edge, a função ou a tabela (o targetOf do caminho). */
  alvo: string;
  /** Até quantos envios num lote. */
  vezes: number;
  /** Quem aprovou (a pessoa, ou "resposta da P-NNN"). */
  por: string;
  /** AAAA-MM-DD local: a aprovação vale só no dia. */
  dia: string;
  quando: string;
  motivo?: string;
}

export class AprovacaoError extends Error {
  override name = 'AprovacaoError';
}

export const ALVO_APROVAVEL = /^[A-Za-z0-9_-]+$/;
/** O maior lote aprovável (o mesmo teto do --repetir). */
export const MAX_VEZES = 500;

const texto = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

export function lerAprovacoes(file: string): Aprovacao[] {
  const fonte = readFileSettled(file);
  if (fonte === undefined) return [];
  let raw: unknown;
  try {
    raw = JSON.parse(fonte);
  } catch (err) {
    throw new AprovacaoError(`${file} não é JSON válido: ${(err as Error).message}. Nunca edite as aprovações à mão.`);
  }
  const lista = (raw as { aprovacoes?: unknown })?.aprovacoes;
  if (!Array.isArray(lista)) throw new AprovacaoError(`${file} precisa ser { "aprovacoes": [...] }.`);
  return lista.filter(
    (a): a is Aprovacao =>
      a && texto(a.alvo) && Number.isInteger(a.vezes) && texto(a.por) && /^\d{4}-\d{2}-\d{2}$/.test(String(a.dia)) && texto(a.quando),
  );
}

export function gravarAprovacao(
  arquivos: { file: string; locksDir: string },
  nova: { alvo: string; vezes: number; por: string; motivo?: string },
  agora = new Date(),
): Aprovacao {
  if (!ALVO_APROVAVEL.test(nova.alvo)) throw new AprovacaoError(`alvo "${nova.alvo}": é o nome da Edge, da função ou da tabela, como o req mostra (ex.: enviar-convite).`);
  if (!Number.isInteger(nova.vezes) || nova.vezes < 2 || nova.vezes > MAX_VEZES) throw new AprovacaoError(`--vezes vai de 2 a ${MAX_VEZES}.`);
  if (!texto(nova.por)) throw new AprovacaoError('falta --por: quem aprovou o lote.');
  const a: Aprovacao = {
    alvo: nova.alvo,
    vezes: nova.vezes,
    por: nova.por.trim(),
    dia: localDate(agora),
    quando: agora.toISOString(),
    ...(texto(nova.motivo) ? { motivo: nova.motivo.trim() } : {}),
  };
  withLock('aprovacoes', () => writeFileAtomic(arquivos.file, `${JSON.stringify({ aprovacoes: [...lerAprovacoes(arquivos.file), a] }, null, 2)}\n`), {
    dir: arquivos.locksDir,
    what: 'gravar a aprovação do lote',
  });
  return a;
}

/** A aprovação que cobre um lote de `vezes` envios para o alvo, hoje (a de mais envios). */
export function aprovacaoDoDia(lista: readonly Aprovacao[], alvo: string, vezes: number, agora = new Date()): Aprovacao | undefined {
  const hoje = localDate(agora);
  return lista
    .filter((a) => a.alvo === alvo && a.dia === hoje && a.vezes >= vezes)
    .sort((x, y) => y.vezes - x.vezes)[0];
}

/** As aprovações de hoje (para o `aprovar ver`). */
export function aprovacoesDeHoje(lista: readonly Aprovacao[], agora = new Date()): Aprovacao[] {
  const hoje = localDate(agora);
  return lista.filter((a) => a.dia === hoje);
}

/** O título da pendência que o `req` deixa quando o lote foi recusado (o `aprovar lote` a resolve pelo título). */
export function tituloDaPendenciaDoLote(alvo: string): string {
  return `Aprovar hoje um lote do req para ${alvo}, que fala com serviço de fora?`;
}
