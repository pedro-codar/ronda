// As contas de teste que o Ronda cria no sistema da pessoa para comprovar o que achou.
//
// A comprovação acontece no sistema que está no ar, e as contas que o Claude cria ali (pelo cadastro normal do app,
// com e-mail de domínio de teste) ficam no banco de verdade da pessoa depois da rodada. Por isso cada uma é
// registrada na hora em que nasce (a conta, a data, a área, o papel), e no fim de cada área o Ronda as lista e
// oferece apagar. Nada é apagado sem o sim da pessoa, e só o que está aqui: o registro é a lista do que o próprio
// Ronda criou, e nenhuma outra conta entra nele.
//
//   .ronda/dados/contas-de-teste.json   fora do git do projeto, como as evidências
//
// Estados: "no-sistema" (criada e ainda lá), "apagada" (com quando, como e quem disse sim) e "mantida" (a pessoa
// preferiu guardar para a próxima rodada, com o motivo).
import { DOMINIO_DE_TESTE, mascarar, RefusedError } from './guard.ts';
import { withLock, writeFileAtomic } from './lock.ts';
import { lerJsonSe } from './projeto.ts';

export const ESTADOS_DA_CONTA = ['no-sistema', 'apagada', 'mantida'] as const;
export type EstadoDaConta = (typeof ESTADOS_DA_CONTA)[number];

export const ROTULO_DA_CONTA: Record<EstadoDaConta, string> = {
  'no-sistema': 'No sistema',
  apagada: 'Apagada',
  mantida: 'Mantida',
};

export interface ContaDeTeste {
  /** C-001, C-002... */
  id: string;
  /** O e-mail de domínio de teste (ou o nome de usuário, no sistema que entra sem e-mail). Nunca a senha. */
  conta: string;
  criada_em: string;
  /** A área da rodada em que foi criada. */
  area: string;
  /** O ator do mapa do negócio que ela faz (cliente, recepção...). */
  ator?: string;
  /** Onde ela existe: "local" ou o endereço do sistema publicado. */
  onde?: string;
  nota?: string;
  estado: EstadoDaConta;
  apagada?: { em: string; como: string; por: string };
  mantida?: { em: string; motivo: string; por: string };
}

interface ArquivoDasContas {
  versao: 1;
  contas: ContaDeTeste[];
}

export class ContaError extends RefusedError {
  override name = 'ContaError';
}

const ID = /^C-\d{3,}$/;
const AREA = /^[a-z0-9][a-z0-9-]*$/;
const EMAIL = /^[^\s@]+@([^\s@]+\.[^\s@]+|localhost)$/;

export function lerContas(arquivo: string): ContaDeTeste[] {
  const a = lerJsonSe<Partial<ArquivoDasContas>>(arquivo);
  return Array.isArray(a?.contas) ? a.contas.filter((c) => typeof c?.id === 'string' && typeof c.conta === 'string') : [];
}

function gravar(arquivo: string, contas: ContaDeTeste[]): void {
  writeFileAtomic(arquivo, `${JSON.stringify({ $comentario: 'As contas que o Ronda criou no seu sistema para comprovar o que encontrou. Só estas podem ser apagadas pelo Ronda, e só com o seu sim.', versao: 1, contas }, null, 2)}\n`);
}

const proximoId = (contas: readonly ContaDeTeste[]): string => `C-${String(contas.reduce((m, c) => Math.max(m, Number(c.id.slice(2)) || 0), 0) + 1).padStart(3, '0')}`;

/**
 * A conta é o e-mail de domínio de teste, nunca o de gente (o mesmo que a máscara deixa passar), ou o nome de
 * usuário no sistema que entra sem e-mail. Devolve a forma que fica gravada.
 */
export function conferirConta(conta: string): string {
  const c = conta.trim();
  if (!c) throw new ContaError('falta a conta (--email): o e-mail de teste que você usou no cadastro, ou o nome de usuário.');
  if (/\s/.test(c)) throw new ContaError(`"${c}" não é uma conta: sem espaços.`);
  if (c.includes('@')) {
    const m = EMAIL.exec(c);
    if (!m) throw new ContaError(`"${c}" não é um e-mail.`);
    if (!DOMINIO_DE_TESTE.test(m[1]!)) {
      throw new ContaError(
        `"${c}" não é de domínio de teste. A conta de teste do Ronda usa um domínio reservado para teste (por exemplo, ronda-1@example.com ou ronda-1@exemplo.test), nunca o e-mail de uma pessoa: crie outra assim e registre essa.`,
      );
    }
    return c.toLowerCase();
  }
  if (mascarar(c) !== c) throw new ContaError(`"${c}" parece um segredo ou um dado de gente, não um nome de usuário de teste.`);
  return c;
}

export interface NovaConta {
  conta: string;
  area: string;
  ator?: string;
  onde?: string;
  nota?: string;
}

/** Registra a conta que o Claude acabou de criar. A mesma conta ainda no sistema não se repete: volta a que existe. */
export function registrarConta(arquivo: string, travas: string, nova: NovaConta, agora = new Date()): { conta: ContaDeTeste; repetida: boolean } {
  const conta = conferirConta(nova.conta);
  if (!AREA.test(nova.area)) throw new ContaError(`--area "${nova.area}" não é nome de área (minúsculo, com hífen).`);
  return withLock(
    'contas-de-teste',
    () => {
      const contas = lerContas(arquivo);
      const igual = contas.find((c) => c.conta.toLowerCase() === conta.toLowerCase() && c.estado !== 'apagada');
      if (igual) return { conta: igual, repetida: true };
      const c: ContaDeTeste = {
        id: proximoId(contas),
        conta,
        criada_em: agora.toISOString(),
        area: nova.area,
        ...(nova.ator?.trim() ? { ator: nova.ator.trim() } : {}),
        ...(nova.onde?.trim() ? { onde: mascarar(nova.onde.trim()) } : {}),
        ...(nova.nota?.trim() ? { nota: mascarar(nova.nota.trim()) } : {}),
        estado: 'no-sistema',
      };
      contas.push(c);
      gravar(arquivo, contas);
      return { conta: c, repetida: false };
    },
    { dir: travas, what: 'registrar uma conta de teste' },
  );
}

function mudar(arquivo: string, travas: string, id: string, fn: (c: ContaDeTeste) => void): ContaDeTeste {
  if (!ID.test(id)) throw new ContaError(`"${id}" não é C-NNN.`);
  return withLock(
    'contas-de-teste',
    () => {
      const contas = lerContas(arquivo);
      const c = contas.find((x) => x.id === id);
      if (!c) throw new ContaError(`não há ${id} no registro das contas de teste: o Ronda só apaga o que ele mesmo criou ("conta lista --todas").`);
      fn(c);
      gravar(arquivo, contas);
      return c;
    },
    { dir: travas, what: 'mudar uma conta de teste' },
  );
}

/**
 * A conta foi apagada, com o sim da pessoa. `como` diz o caminho ("pelo próprio app, em Minha conta › Excluir";
 * "a pessoa apagou no painel do provedor"); `por`, quem disse sim, nas palavras da conversa.
 */
export function marcarApagada(arquivo: string, travas: string, id: string, o: { como: string; por: string }, agora = new Date()): ContaDeTeste {
  if (!o.por?.trim()) throw new ContaError('diga quem disse sim para apagar (--por), nas palavras da conversa: nada é apagado sem o sim da pessoa.');
  if (!o.como?.trim()) throw new ContaError('diga como foi apagada (--como): "pelo próprio app, em ..." ou "a pessoa apagou em ...".');
  return mudar(arquivo, travas, id, (c) => {
    if (c.estado === 'apagada') throw new ContaError(`${id} já foi apagada em ${c.apagada?.em.slice(0, 10) ?? '?'}.`);
    c.estado = 'apagada';
    delete c.mantida;
    c.apagada = { em: agora.toISOString(), como: mascarar(o.como.trim()), por: mascarar(o.por.trim()) };
  });
}

/** A pessoa preferiu manter a conta (para reaproveitar na próxima rodada). */
export function manterConta(arquivo: string, travas: string, id: string, o: { motivo: string; por: string }, agora = new Date()): ContaDeTeste {
  if (!o.por?.trim()) throw new ContaError('diga quem decidiu manter (--por), nas palavras da conversa.');
  if (!o.motivo?.trim()) throw new ContaError('diga por que fica (--motivo): "para reaproveitar na próxima rodada".');
  return mudar(arquivo, travas, id, (c) => {
    if (c.estado === 'apagada') throw new ContaError(`${id} já foi apagada: não há o que manter.`);
    c.estado = 'mantida';
    c.mantida = { em: agora.toISOString(), motivo: mascarar(o.motivo.trim()), por: mascarar(o.por.trim()) };
  });
}

/** As que continuam no sistema (as mantidas também: estão lá, só não vão ser apagadas agora). */
export const contasNoSistema = (contas: readonly ContaDeTeste[]): ContaDeTeste[] => contas.filter((c) => c.estado !== 'apagada');

/** As da rodada que ainda estão no sistema esperando a decisão: criadas nas áreas dela ou depois que ela abriu. */
export function contasDaRodada(contas: readonly ContaDeTeste[], rodada: { aberta_em: string; areas: readonly string[] }): ContaDeTeste[] {
  return contas.filter((c) => c.estado === 'no-sistema' && (rodada.areas.includes(c.area) || c.criada_em >= rodada.aberta_em));
}

/** "ronda-1@example.com (C-001, cliente)" */
export const contaEmTexto = (c: ContaDeTeste): string => `${c.conta} (${c.id}${c.ator ? `, ${c.ator}` : ''})`;

/**
 * As contas que aparecem nas comprovações (o campo `conta` dos passos) e não estão no registro: a rede para a conta
 * que o Claude criou e esqueceu de registrar.
 */
export function contasSemRegistro(usadas: Iterable<string | undefined>, contas: readonly ContaDeTeste[]): string[] {
  const conhecidas = new Set(contas.map((c) => c.conta.toLowerCase()));
  const fora = new Set<string>();
  for (const u of usadas) {
    const c = u?.trim().toLowerCase();
    if (!c || !c.includes('@') || conhecidas.has(c)) continue;
    const dominio = c.split('@')[1] ?? '';
    if (DOMINIO_DE_TESTE.test(dominio)) fora.add(c);
  }
  return [...fora].sort();
}
