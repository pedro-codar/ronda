// A marca do conserto: o commit que conserta uma vulnerabilidade diz isso numa linha fixa no fim da mensagem, o
// trailer `Ronda: F-015` (com mais de um achado, `Ronda: F-012, F-015`). O conserto quase nunca acontece na pasta
// onde o Ronda roda (vai para um card, outra sessão, outro worktree, a PR de um colega), e quem conserta não tem o
// .ronda/dados/ para rodar `achado correcao`. Com a marca, o `atualizar` (que o painel ao vivo roda) e o `producao`
// acham o commit sozinhos e ligam a correção, como se alguém tivesse rodado `achado correcao`.
//
// Só o trailer conta. Um "F-015" solto na mensagem não liga nada: outras ferramentas usam o mesmo formato de número.
// O trailer segue a regra do git: fica no último parágrafo da mensagem (não no título), e esse parágrafo só tem
// linhas "Chave: valor" (como o Co-Authored-By).
//
// Onde procurar: em todas as refs que o git daqui conhece (as branches locais, as dos worktrees, as do remoto que já
// foram buscadas ou enviadas daqui), sem fetch a mais: a única conversa com fora continua sendo o fetch da branch de
// produção (src/producao.ts). Assim o "aguardando publicação" aparece antes de o commit chegar ao ar; quando chega, o
// painel sabe pelo `correcaoPublicada` (merge-base, ou o mesmo conteúdo depois de squash), como já fazia.
//
// O que nunca muda: o achado fechado, aceito ou descartado, e o que já tem correção ligada. O commit precisa ser do
// dia em que o achado foi aberto ou depois (um número reaproveitado não pega o commit antigo) e, num monorepo, mexer
// na pasta do projeto (outro projeto do mesmo repositório tem os próprios F-NNN).
import { ligarCorrecao, loadFindingStates, type FindingState, type StateFiles } from './achados.ts';
import { gitDe, type Git } from './producao.ts';
import { hoje } from './projeto.ts';

/** A chave do trailer. */
export const CHAVE_DA_MARCA = 'Ronda';

/** A linha que o commit do conserto leva no fim da mensagem: "Ronda: F-012, F-015". */
export const marcaDe = (ids: readonly string[]): string => `${CHAVE_DA_MARCA}: ${ids.join(', ')}`;

const TRAILER = /^[A-Za-z0-9][A-Za-z0-9-]*[ \t]*:/;
const CONTINUACAO = /^[ \t]+\S/;
const CHERRY_PICK = /^\(cherry picked from commit [0-9a-f]+\)$/;
const MARCA = new RegExp(`^${CHAVE_DA_MARCA}[ \\t]*:(.*)$`, 'i');

/**
 * Os achados que a mensagem do commit marca no trailer `Ronda:`. Só o último parágrafo conta, e só se ele for todo
 * de trailers (e não for o título): "Ronda F-015" no título ou um "F-015" no meio do texto não marcam nada.
 */
export function marcasDaMensagem(mensagem: string): string[] {
  const paragrafos = mensagem
    .replace(/\r\n?/g, '\n')
    .trim()
    .split(/\n[ \t]*\n/)
    .map((p) => p.split('\n').filter((l) => l.trim() !== ''))
    .filter((p) => p.length);
  if (paragrafos.length < 2) return [];
  const ultimo = paragrafos.at(-1)!;
  if (!TRAILER.test(ultimo[0]!) || !ultimo.every((l) => TRAILER.test(l) || CONTINUACAO.test(l) || CHERRY_PICK.test(l.trim()))) return [];
  const ids: string[] = [];
  for (let i = 0; i < ultimo.length; i++) {
    const m = MARCA.exec(ultimo[i]!);
    if (!m) continue;
    let valor = m[1]!;
    for (let j = i + 1; j < ultimo.length && CONTINUACAO.test(ultimo[j]!); j++) valor += ` ${ultimo[j]!.trim()}`;
    for (const x of valor.split(/[,;\s]+/)) {
      const id = /^F-(\d{3,})$/i.exec(x.trim());
      if (id) ids.push(`F-${id[1]}`);
    }
  }
  return [...new Set(ids)];
}

export interface CommitComMarca {
  commit: string;
  /** O dia do commit (AAAA-MM-DD), no fuso de quem fez. */
  dia: string;
  ids: string[];
}

const SEP_REGISTRO = '\x1e';
const SEP_CAMPO = '\x1f';

/** Um dia antes de `dia` (AAAA-MM-DD): a margem do --since, que o git lê no fuso local. */
function diaAnterior(dia: string): string {
  const d = new Date(`${dia}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/**
 * Os commits com a marca, do mais novo para o mais velho, em todas as refs que o git daqui conhece. `desde` (um dia)
 * corta o histórico velho. Num monorepo, só os que mexem na pasta do projeto. undefined quando o git não responde.
 */
export function commitsComMarca(git: Git, opcoes: { desde?: string } = {}): CommitComMarca[] | undefined {
  let prefixo = '';
  try {
    prefixo = git(['rev-parse', '--show-prefix']).replace(/\\/g, '/').replace(/\/$/, '');
  } catch {
    return undefined;
  }
  let saida: string;
  try {
    saida = git(
      [
        'log',
        '--all',
        '--regexp-ignore-case',
        '--extended-regexp',
        `--grep=^${CHAVE_DA_MARCA}[[:space:]]*:`,
        ...(opcoes.desde ? [`--since=${diaAnterior(opcoes.desde)} 00:00:00`] : []),
        `--format=${'%x1e%H%x1f%cI%x1f%B'}`,
        ...(prefixo ? ['--', `:(top)${prefixo}`] : []),
      ],
      { timeout: 60_000 },
    );
  } catch {
    return undefined;
  }
  const out: CommitComMarca[] = [];
  for (const registro of saida.split(SEP_REGISTRO)) {
    const [commit, data, ...resto] = registro.split(SEP_CAMPO);
    if (!commit || !/^[0-9a-f]{7,64}$/.test(commit.trim())) continue;
    const ids = marcasDaMensagem(resto.join(SEP_CAMPO));
    if (ids.length) out.push({ commit: commit.trim(), dia: (data ?? '').trim().slice(0, 10), ids });
  }
  return out;
}

export interface Ligacao {
  id: string;
  commit: string;
}

/** O achado que a marca pode ligar: aberto e sem correção ligada. Fechado, aceito, descartado ou já ligado não muda. */
const ligavel = (f: FindingState): boolean => f.status === 'aberto' && !f.correcao;

/**
 * Liga a correção dos achados abertos que algum commit marca: o mais novo dos commits com a marca daquele achado,
 * feito no dia em que ele foi aberto ou depois. Devolve o que ligou. Sem git, ou sem nada a ligar, nada.
 */
export function ligarCorrecoesPelaMarca(r: { raiz: string; files: StateFiles }, opcoes: { git?: Git; agora?: Date } = {}): Ligacao[] {
  let achados: FindingState[];
  try {
    achados = loadFindingStates(r.files.findings).filter(ligavel);
  } catch {
    return [];
  }
  if (!achados.length) return [];
  const aberto = (f: FindingState) => f.history[0]?.date ?? '0000-00-00';
  const desde = achados.map(aberto).sort()[0];
  const commits = commitsComMarca(opcoes.git ?? gitDe(r.raiz), desde && desde !== '0000-00-00' ? { desde } : {});
  if (!commits?.length) return [];
  const data = hoje(opcoes.agora);
  const out: Ligacao[] = [];
  for (const f of achados) {
    const c = commits.find((x) => x.ids.includes(f.id) && (!x.dia || x.dia >= aberto(f)));
    if (!c) continue;
    try {
      if (ligarCorrecao(f.id, c.commit, r.files, data)) out.push({ id: f.id, commit: c.commit });
    } catch {
      // o achado mudou no meio (outra sessão): fica para a próxima
    }
  }
  return out;
}

/** A linha da saída: "F-015 corrigido no código (commit abc1234, pela marca Ronda: no commit): aguardando publicação." */
export const fraseDaLigacao = (l: Ligacao): string =>
  `${l.id} corrigido no código (commit ${l.commit.slice(0, 7)}, pela marca "${CHAVE_DA_MARCA}: ${l.id}" no commit): o painel diz "aguardando publicação" até o commit chegar ao que está no ar.`;
