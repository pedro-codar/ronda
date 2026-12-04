// O brief de conserto: o achado vira um texto que qualquer sessão do Claude Code executa sozinha, sem conhecer
// o Ronda nem a inspeção. Fica em <projeto>/.ronda/dados/briefs/ (F-NNN.md, ou causa-<nome>.md com --causa).
//
// O conserto quase nunca acontece na conversa que inspecionou: vai para um card, para a sessão de um colega, para
// a PR de outra pessoa. O brief leva o que essa sessão precisa e não tem: o furo numa frase, onde está, a prova
// (o ataque, quem ataca, o que vazou, as evidências pelo caminho), quem precisa continuar conseguindo (os
// controles e as provas protegido da área), o conserto da classe no catálogo, as regras da casa (PERFIL.md) e o
// comando exato que confere no fim. Quem decide e escreve o conserto é essa sessão; o Ronda confere na volta
// (`reteste` e `fechar --reteste`).
//
// Este arquivo só monta o texto, a partir do que já está gravado: nada de rede, nada de banco. Token e chave
// nunca entram: as evidências já não os guardam, e o texto inteiro passa pelo `redact` antes de sair.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { baseName, DANGER_LABELS, type FindingState, type Inspection, type InspectionResult } from './achados.ts';
import { idDaClasse, KEBAB } from './catalogo.ts';
import type { Descoberta } from './descoberta.ts';
import type { Pendencia } from './pendencias.ts';
import { hasToken, redact, slug, type Evidence } from './evidencia.ts';
import type { Area, Perfil } from './perfil-projeto.ts';
import { SEM_LOGIN, type Cenario } from './perfil.ts';
import { CONTA_NOVA } from './contas-novas.ts';
import { OUTSIDE_CATALOG } from './rodada.ts';

export const PASTA_DOS_BRIEFS = 'briefs';
/** O índice: de cada F-NNN, o arquivo do brief mais novo que o traz. */
export const INDICE_DOS_BRIEFS = '_indice.json';

/** Até onde o trecho da resposta entra no brief (o resto está na evidência, pelo caminho). */
const TRECHO = 300;

// ---------------------------------------------------------------------------------------------------------
// A causa: os achados que um conserto só fecha.

const CAUSA = /\bcausa\s*:\s*([^.;\n]+)/i;
const CONSERTO = /\bconserto(?: proposto)?\s*:\s*/i;
const PREFIXO_DO_REGISTRO = /^Registrado na inspeção\.\s*/;

/** A causa que alguém disse na nota ("Causa: a função de apoio frouxa"), a mais nova. */
export function causaDita(f: Pick<FindingState, 'history'>): string | undefined {
  for (const e of [...f.history].reverse()) {
    const m = CAUSA.exec(e.note);
    if (m?.[1]?.trim()) return m[1].trim();
  }
  return undefined;
}

/**
 * A chave da causa: a que a nota diz (`Causa: <nome>`), senão o alvo. O mesmo alvo com dois atacantes (a outra
 * empresa e o sem login na mesma tabela) é o mesmo conserto; alvos diferentes só se juntam quando quem inspecionou
 * disse que a causa é a mesma.
 */
export function chaveDaCausa(f: Pick<FindingState, 'history' | 'target'>): string {
  const dita = causaDita(f);
  return slug(dita ?? baseName(f.target)) || 'sem-nome';
}

export interface Grupo {
  /** O nome do arquivo, sem .md: F-NNN (um achado) ou causa-<chave>. */
  nome: string;
  achados: FindingState[];
  causa?: string;
}

/** Os grupos do brief: um por achado, ou, com `causa`, um por causa (na ordem do primeiro achado de cada uma). */
export function agrupar(achados: readonly FindingState[], porCausa: boolean): Grupo[] {
  if (!porCausa) return achados.map((f) => ({ nome: f.id, achados: [f] }));
  const grupos = new Map<string, Grupo>();
  for (const f of achados) {
    const chave = chaveDaCausa(f);
    const g = grupos.get(chave);
    if (g) g.achados.push(f);
    else grupos.set(chave, { nome: `causa-${chave}`, achados: [f], causa: causaDita(f) ?? baseName(f.target) });
  }
  // Um achado sozinho na causa fica com o nome dele: o arquivo é o mesmo que o brief sem --causa.
  return [...grupos.values()].map((g) => (g.achados.length === 1 ? { nome: g.achados[0]!.id, achados: g.achados } : g));
}

// ---------------------------------------------------------------------------------------------------------
// O que o brief lê.

/** As seções de uma página do catálogo que o brief leva. */
export interface PaginaDaClasse {
  id: string;
  titulo: string;
  arquivo: string;
  oQueE: string;
  comoConsertar: string;
  comoProvarQueFechou: string;
}

/** O texto de uma seção `## <título>` até a próxima `## `. */
export function secao(texto: string, titulo: string): string {
  const partes = texto.split(/^## /m);
  const achada = partes.find((p) => p.split(/\r?\n/)[0]!.trim().toLowerCase() === titulo.toLowerCase());
  return achada ? achada.split(/\r?\n/).slice(1).join('\n').trim() : '';
}

/**
 * As páginas do catálogo, pelo id da classe. Recebe as pastas em ordem (a do Ronda, depois a do projeto): um id que
 * já veio de uma pasta anterior fica com a primeira, como no catálogo de duas camadas.
 */
export function paginasDoCatalogo(...dirs: string[]): Map<string, PaginaDaClasse> {
  const out = new Map<string, PaginaDaClasse>();
  for (const dir of dirs) if (existsSync(dir)) lerPaginasDaPasta(dir, out);
  return out;
}

function lerPaginasDaPasta(dir: string, out: Map<string, PaginaDaClasse>): void {
  for (const nome of readdirSync(dir)) {
    if (!nome.endsWith('.md') || nome.startsWith('_') || nome.toLowerCase() === 'readme.md') continue;
    const arquivo = join(dir, nome);
    const texto = readFileSync(arquivo, 'utf8');
    const id = idDaClasse(arquivo, texto);
    if (!KEBAB.test(id) || out.has(id)) continue;
    out.set(id, {
      id,
      titulo: /^# (.+)$/m.exec(texto)?.[1]?.trim() ?? id,
      arquivo,
      oQueE: secao(texto, 'O que é').split(/\r?\n\r?\n/)[0]?.replace(/\s*\r?\n\s*/g, ' ').trim() ?? '',
      comoConsertar: secao(texto, 'Como consertar'),
      comoProvarQueFechou: secao(texto, 'Como provar que fechou'),
    });
  }
}

export interface EvidenciaLida {
  ev: Evidence;
  /** O caminho absoluto do arquivo da evidência. */
  arquivo: string;
}

export interface EntradaDoBrief {
  /** A pasta do projeto. */
  raiz: string;
  /** O comando do Ronda desta máquina: o caminho do src/cli.ts. */
  cli: string;
  achados: readonly FindingState[];
  inspecoes: readonly Inspection[];
  paginas: ReadonlyMap<string, PaginaDaClasse>;
  evidencia: (area: string, id: string) => EvidenciaLida | undefined;
  cenario?: Cenario;
  perfil?: Perfil;
  /** O texto do .ronda/PERFIL.md. */
  perfilMd?: string;
  descoberta?: Partial<Descoberta>;
  /** As migrations (caminho relativo, com /) cujo texto cita o nome. */
  migracoesQueCitam?: (nome: string) => string[];
  /** O caminho da proposta do nível 1, quando existe (consertos/<dia>/proposta.md). */
  proposta?: string;
  /** As pendências da caixa (a decisão que é da pessoa); entram as abertas e respondidas que citam os achados. */
  pendencias?: readonly Pendencia[];
  agora?: Date;
}

// ---------------------------------------------------------------------------------------------------------
// A prova e os controles.

/** A prova do achado: o vazou mais novo do desenvolvimento com o mesmo alvo e atacante. */
export function provaDoAchado(f: Pick<FindingState, 'area' | 'target' | 'attacker'>, inspecoes: readonly Inspection[]): { r: InspectionResult; i: Inspection } | undefined {
  for (const i of [...inspecoes].sort((a, b) => b.date.localeCompare(a.date))) {
    if (i.area !== f.area || i.live) continue;
    const r = [...(i.results ?? [])].reverse().find((x) => x.verdict === 'vazou' && baseName(x.target) === f.target && x.attacker === f.attacker && x.attack);
    if (r) return { r, i };
  }
  return undefined;
}

/** As provas protegido que valem hoje numa área (o resultado mais novo de cada alvo e atacante é protegido). */
export function protegidosDaArea(area: string, inspecoes: readonly Inspection[]): InspectionResult[] {
  const ultimo = new Map<string, InspectionResult>();
  for (const i of [...inspecoes].sort((a, b) => a.date.localeCompare(b.date))) {
    if (i.area !== area || i.live) continue;
    for (const r of i.results ?? []) if (r.verdict === 'vazou' || r.verdict === 'protegido') ultimo.set(`${baseName(r.target)}\u0000${r.attacker}`, r);
  }
  return [...ultimo.values()].filter((r) => r.verdict === 'protegido' && r.attack);
}

const ID_DE_EVIDENCIA = /\b\d{4}-\d{2}-\d{2}\/\d{3,}\b/g;

/**
 * Os passos de antes do ataque: as escritas do próprio atacante (ou o cadastro da conta nova) que a nota do achado
 * ou o porquê da rodada citam, feitas antes do ataque e fora do controle, do ataque e do desfazer. Um ataque em
 * cadeia (troca o próprio metadado, depois lê) refeito sem esses passos volta recusado mesmo sem conserto: quem
 * refaz a prova precisa refazê-los antes.
 */
export function passosDeAntes(
  f: Pick<FindingState, 'area' | 'attacker' | 'history'>,
  r: Pick<InspectionResult, 'control' | 'attack' | 'undo' | 'why'>,
  evidencia: (area: string, id: string) => Evidence | undefined,
): Evidence[] {
  const usados = new Set([r.control, r.attack, r.undo].filter(Boolean));
  const ataque = r.attack ? evidencia(f.area, r.attack) : undefined;
  if (!ataque) return [];
  const citados = [...new Set([...f.history.map((e) => e.note), r.why ?? ''].join(' ').match(ID_DE_EVIDENCIA) ?? [])];
  return citados
    .filter((id) => !usados.has(id))
    .map((id) => evidencia(f.area, id))
    .filter((ev): ev is Evidence => Boolean(ev && ev.writes && ev.date < ataque.date && (ev.como === f.attacker || (f.attacker === CONTA_NOVA && ev.contaNova))))
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** Onde o pedido bate, em palavras, pelo caminho da API (o mesmo em todo projeto Supabase). */
export function ondeBate(path: string): string {
  const p = path.split('?')[0] ?? path;
  let m: RegExpExecArray | null;
  if ((m = /^\/rest\/v1\/rpc\/([^/?]+)/.exec(p))) return `a função do banco \`${m[1]}\` (chamada pela API como RPC)`;
  if ((m = /^\/rest\/v1\/([^/?]+)/.exec(p))) return `a tabela ou view \`${m[1]}\` (pela API REST)`;
  if ((m = /^\/functions\/v1\/([^/?]+)/.exec(p))) return `a Edge Function \`${m[1]}\` (supabase/functions/${m[1]}/)`;
  if ((m = /^\/storage\/v1\/object\/(?:sign\/|public\/|authenticated\/|info\/)?([^/?]+)/.exec(p))) return `o bucket \`${m[1]}\` do Storage`;
  if (/^\/storage\/v1\//.test(p)) return 'o Storage';
  if (/^\/auth\/v1\//.test(p)) return 'o Auth do Supabase (a configuração fica no supabase/config.toml e no painel do projeto)';
  if (/^\/realtime\/v1\//.test(p)) return 'o Realtime';
  return `o endereço \`${p}\``;
}

/** Quem é a conta, em palavras de quem não conhece o cenário. */
export function quemE(conta: string, entrada: Pick<EntradaDoBrief, 'cenario' | 'perfil'>): string {
  if (conta === SEM_LOGIN) return '`sem-login`: ninguém logado, só com a chave pública do projeto (a que vai no app)';
  if (conta === CONTA_NOVA) return '`nova`: uma conta recém-cadastrada pelo cadastro público, sem empresa';
  const c = entrada.cenario?.contas[conta];
  const empresa = entrada.perfil?.empresa.nome ?? 'empresa';
  if (!c) return `\`${conta}\``;
  const papel = c.papel ? `, papel \`${c.papel}\`` : '';
  const tipo = c.papel ? entrada.perfil?.papeis.find((p) => p.nome === c.papel)?.tipo : undefined;
  const lado = c.lado === 'A' ? `da ${empresa} A (a dona dos dados de teste)` : `da ${empresa} B (outra ${empresa}, que não devia ver os dados da A)`;
  return `\`${conta}\`: conta de teste ${lado}${papel}${tipo === 'externo' ? ' (usuário de fora, não da equipe)' : ''}`;
}

const corte = (s: string, n = TRECHO) => (s.length > n ? `${s.slice(0, n)}…` : s);
const umaLinha = (s: string) => s.replace(/\s+/g, ' ').trim();

/** O pedido em uma linha: o método, o caminho que foi e o corpo (curto). */
function pedido(ev: Evidence): string {
  const body = ev.request.bodySent ?? ev.request.body;
  return `\`${ev.request.method} ${ev.request.pathSent || ev.request.path}\`${body !== undefined ? ` com o corpo \`${corte(umaLinha(JSON.stringify(body)), 200)}\`` : ''}`;
}

/** A resposta em uma linha: o status, os canários e um trecho. */
function resposta(ev: Evidence): string {
  const partes = [`HTTP ${ev.response.status}`];
  if (ev.repeat) partes.push(`em ${ev.repeat.times} tentativas: ${Object.entries(ev.repeat.counts).map(([s, n]) => `${n}×${s}`).join(', ')}`);
  if (ev.canarios?.length) partes.push(`trouxe ${ev.canarios.length === 1 ? 'o canário' : 'os canários'} ${ev.canarios.map((c) => `\`${c}\``).join(', ')} (texto plantado nos dados de teste da empresa A)`);
  const corpo = umaLinha(ev.response.body ?? '');
  if (corpo) partes.push(`começo da resposta: \`${corte(corpo).replace(/`/g, "'")}\``);
  return partes.join('; ');
}

/** O caminho de um arquivo dentro do projeto, com /, ou o absoluto. */
const caminho = (arquivo: string) => arquivo.replace(/\\/g, '/');

// ---------------------------------------------------------------------------------------------------------
// O texto.

/** A seção "## Regras da casa" do PERFIL.md (ou nada). */
export function regrasDaCasa(perfilMd: string | undefined): string {
  if (!perfilMd) return '';
  return secao(perfilMd, 'Regras da casa');
}

/** O primeiro parágrafo do PERFIL.md: o que o sistema é. */
export function sobreOSistema(perfilMd: string | undefined): string {
  if (!perfilMd) return '';
  const corpo = perfilMd.split(/^## /m)[0]!.split(/\r?\n/).filter((l) => !/^#\s/.test(l)).join('\n').trim();
  return corpo.split(/\r?\n\r?\n/)[0]?.replace(/\s*\r?\n\s*/g, ' ').trim() ?? '';
}

/** A nota do registro, sem o prefixo e sem o conserto: o que é, numa frase. */
export function oQueE(f: FindingState): string {
  const nota = (f.history[0]?.note ?? '').replace(PREFIXO_DO_REGISTRO, '').trim();
  const m = CONSERTO.exec(nota);
  const antes = (m ? nota.slice(0, m.index) : nota).replace(CAUSA, '').trim().replace(/[\s.;,]+$/, '');
  return antes ? `${antes}.` : `\`${f.target}\` responde a quem não devia.`;
}

/** O conserto que quem inspecionou propôs (o mais novo "Conserto:" das notas). */
export function consertoProposto(f: FindingState): string | undefined {
  for (const e of [...f.history].reverse()) {
    const m = CONSERTO.exec(e.note);
    if (m) {
      const t = e.note.slice(m.index + m[0].length).replace(CAUSA, '').trim();
      if (t) return t;
    }
  }
  return undefined;
}

function areaDoPerfil(entrada: EntradaDoBrief, nome: string): Area | undefined {
  return entrada.perfil?.areas.find((a) => a.nome === nome);
}

/** O que a descoberta (de quando a inspeção rodou) diz do alvo: as policies, a função, a Edge. */
function estadoDoAlvo(alvo: string, d: Partial<Descoberta> | undefined): string[] {
  if (!d?.banco) return [];
  const out: string[] = [];
  const t = d.banco.tabelas?.find((x) => x.nome === alvo);
  if (t) {
    out.push(`${t.tipo} \`${t.schema}.${t.nome}\`: RLS ${t.rls ? 'ligado' : 'DESLIGADO'}${t.tipo.startsWith('view') ? (t.security_invoker ? ', security_invoker' : ', sem security_invoker (roda com os direitos do dono)') : ''}; grants para anon: ${t.grants.anon.join(', ') || 'nenhum'}; para authenticated: ${t.grants.authenticated.join(', ') || 'nenhum'}.`);
    for (const p of (d.banco.policies ?? []).filter((x) => x.tabela === alvo)) {
      out.push(`policy \`${p.nome}\` (${p.comando}, para ${p.papeis.join(', ') || 'todos'}${p.permissiva ? '' : ', restritiva'}): using \`${umaLinha(p.using ?? '-')}\`; with check \`${umaLinha(p.with_check ?? '-')}\`.`);
    }
  }
  for (const fn of (d.banco.funcoes ?? []).filter((x) => x.nome === alvo)) {
    out.push(`função \`${fn.schema}.${fn.nome}(${fn.argumentos})\` → ${fn.retorno}: ${fn.security_definer ? 'SECURITY DEFINER (roda com os direitos do dono, passa por cima do RLS)' : 'SECURITY INVOKER'}; anon executa: ${fn.executa.anon ? 'sim' : 'não'}; authenticated executa: ${fn.executa.authenticated ? 'sim' : 'não'}.`);
  }
  for (const g of (d.banco.gatilhos ?? []).filter((x) => x.tabela === alvo || x.funcao === alvo)) out.push(`gatilho \`${g.nome}\` em \`${g.tabela}\` chama \`${g.funcao}\`.`);
  for (const e of (d.edges ?? []).filter((x) => x.nome === alvo)) {
    out.push(`Edge \`${e.nome}\` (${e.arquivos.join(', ')}): verify_jwt ${e.verify_jwt ? 'ligado' : 'DESLIGADO'}; ${e.usa_chave_de_servico ? 'usa a chave de serviço (passa por cima do RLS)' : 'não usa a chave de serviço'}; ${e.pergunta_quem_chamou ? 'pergunta quem chamou' : 'não pergunta quem chamou'}.`);
  }
  return out;
}

interface Bloco {
  titulo: string;
  linhas: string[];
}

const md = (blocos: Bloco[]) => blocos.filter((b) => b.linhas.length).map((b) => `## ${b.titulo}\n\n${b.linhas.join('\n')}`).join('\n\n');

/** O texto do brief de um grupo (um achado, ou os achados de uma causa). */
export function textoDoBrief(g: Grupo, entrada: EntradaDoBrief): string {
  const ids = g.achados.map((f) => f.id);
  const listaIds = ids.join(', ');
  /** Nos comandos, os ids separados por espaço (é como o CLI os lê). */
  const argIds = ids.join(' ');
  const raiz = caminho(entrada.raiz);
  const empresa = entrada.perfil?.empresa.nome ?? 'empresa';
  const base = entrada.perfil?.conserto.base ?? 'main';
  const migracoes = entrada.perfil?.conserto.migrations ?? 'supabase/migrations';
  const provas = g.achados.map((f) => ({ f, prova: provaDoAchado(f, entrada.inspecoes) }));
  const classes = [...new Set(provas.map(({ prova }) => prova?.r.class).filter((c): c is string => Boolean(c)))];
  const areas = [...new Set(g.achados.map((f) => f.area))];

  const titulo = g.achados.length === 1 ? `${g.achados[0]!.id}: ${oQueE(g.achados[0]!).replace(/\.$/, '')}` : `${listaIds}: ${g.causa ?? 'a mesma causa'}`;

  // O furo.
  const furo: string[] = [];
  for (const { f } of provas) furo.push(`- **${f.id}**${f.danger ? ` (perigo ${DANGER_LABELS[f.danger]})` : ''}: ${oQueE(f)}`);
  // O tipo de furo, uma vez por classe (os achados de uma causa quase sempre são da mesma).
  for (const id of classes) {
    const classe = id !== OUTSIDE_CATALOG ? entrada.paginas.get(id) : undefined;
    if (classe) furo.push('', `O tipo de furo: **${classe.titulo}**. ${classe.oQueE ? corte(classe.oQueE, 900) : ''}`.trimEnd());
  }
  for (const kind of [...new Set(provas.filter(({ prova }) => prova?.r.class === OUTSIDE_CATALOG).map(({ prova }) => prova!.r.kind ?? '-'))]) furo.push('', `O tipo de furo (fora do catálogo): ${kind}.`);
  if (g.achados.length > 1) furo.push('', `Os ${g.achados.length} achados têm a mesma causa: um conserto só deve fechar todos.`);

  // Onde está.
  const onde: string[] = [];
  const vistos = new Set<string>();
  for (const { f, prova } of provas) {
    const ataque = prova?.r.attack ? entrada.evidencia(f.area, prova.r.attack) : undefined;
    const alvo = ataque ? ondeBate(ataque.ev.request.path) : `\`${f.target}\``;
    onde.push(`- ${f.id}: ${alvo}.`);
    if (vistos.has(f.target)) continue;
    vistos.add(f.target);
    for (const linha of estadoDoAlvo(f.target, entrada.descoberta)) onde.push(`  - ${linha}`);
    const citam = entrada.migracoesQueCitam?.(f.target) ?? [];
    if (citam.length) onde.push(`  - migrations que citam \`${f.target}\`: ${citam.slice(-6).map((m) => `\`${m}\``).join(', ')}${citam.length > 6 ? ` (e mais ${citam.length - 6})` : ''}.`);
  }
  for (const nome of areas) {
    const a = areaDoPerfil(entrada, nome);
    if (!a) continue;
    const partes = [
      a.tabelas.length ? `tabelas ${a.tabelas.map((x) => `\`${x}\``).join(', ')}` : '',
      a.funcoes.length ? `funções ${a.funcoes.map((x) => `\`${x}\``).join(', ')}` : '',
      a.edges.length ? `Edges ${a.edges.map((x) => `\`${x}\``).join(', ')}` : '',
      a.buckets.length ? `buckets ${a.buckets.map((x) => `\`${x}\``).join(', ')}` : '',
      a.app.length ? `no app: ${a.app.map((x) => `\`${x}\``).join(', ')}` : '',
    ].filter(Boolean);
    onde.push(`- A área \`${a.nome}\` do sistema${a.descricao ? ` (${a.descricao})` : ''}: ${partes.join('; ') || 'sem objetos declarados'}.`);
  }
  if (entrada.descoberta?.banco) onde.push('', 'O estado acima é o de quando a inspeção rodou. Confira o de agora no banco local antes de mexer (`pg_policies`, `pg_get_functiondef`, os grants): o conserto parte do que está valendo, não da migration antiga.');

  // A prova.
  const prova: string[] = [];
  for (const { f, prova: p } of provas) {
    if (!p && f.nivel === 'provado de fora') {
      // O modo rápido: não há cenário nem contas de teste; a prova é a leitura sem login do projeto hospedado.
      // A nota da prova: a primeira (ou a da comprovação, quando o achado nasceu como suspeita forte).
      const nota = f.history.find((e) => e.note.startsWith('Provado de fora'))?.note ?? f.history[0]?.note ?? '';
      const evid = /Evidência (\d{4}-\d{2}-\d{2}\/[\w-]+)/.exec(nota)?.[1];
      prova.push(
        `### ${f.id} (provado de fora)`,
        '',
        '- Provado de fora: a leitura SEM LOGIN do projeto hospedado, só com a chave pública que o site já entrega (o modo rápido do Ronda). Não há cenário nem contas de teste: quem ataca é qualquer pessoa na internet.',
        ...(nota ? [`- O que o Ronda viu: ${umaLinha(nota)}`] : []),
        ...(evid ? [`- A evidência (o pedido, a contagem, os nomes das colunas e uma amostra mascarada, sem valor real): \`.ronda/dados/rapido/evidencias/${evid}.json\`.`] : []),
      );
      continue;
    }
    if (!p && f.nivel === 'suspeita forte') {
      prova.push(
        `### ${f.id} (suspeita forte, sem comprovação)`,
        '',
        `- O código mostra a vulnerabilidade, e a comprovação não pôde ser feita: ${umaLinha(f.history[0]?.note ?? '')}`,
        '- O conserto parte do que o código mostra. Depois dele, a conferência do Ronda tenta comprovar que fechou; se ela também não puder ser feita, diga isso no relato.',
      );
      continue;
    }
    if (!p && f.nivel === 'confirmada pelo código') {
      prova.push(
        `### ${f.id} (confirmada pela leitura do código)`,
        '',
        `- O código sozinho prova a vulnerabilidade: ${umaLinha(f.history[0]?.note ?? '')}`,
        '- O conserto parte do que o código mostra. Depois dele, a conferência do Ronda tenta comprovar que fechou; se ela não puder ser feita, diga isso no relato.',
      );
      continue;
    }
    if (!p) {
      prova.push(`- ${f.id}: a prova original não está numa rodada fechada; veja as notas do achado.`);
      continue;
    }
    const { r, i } = p;
    const owner = (r as InspectionResult & { owner?: string }).owner ?? entrada.cenario?.vitima;
    const ler = (id: string | undefined) => (id ? entrada.evidencia(f.area, id) : undefined);
    const at = ler(r.attack);
    // A inspeção que correu numa pista (src/pista.ts) usou o cenário montado de novo: as contas e os dados são os dela.
    const pista = i.pista ?? at?.ev.pista;
    const naPista = pista && pista !== 1 ? `, pista ${pista}` : '';
    prova.push(`### ${f.id} (${i.date.slice(0, 10)}, área \`${f.area}\`${naPista}, prova de ${r.proof ?? '?'})`, '');
    if (naPista) {
      prova.push(
        `- Provado na pista ${pista}: a inspeção correu ao mesmo tempo que outras, cada uma com o cenário de teste montado de novo. ` +
          `As empresas, as contas e os canários abaixo são os da pista ${pista} (o número ${pista} no lugar do marcador \`{{pista}}\` dos e-mails, ids e textos de teste). ` +
          'O conserto é o mesmo para todas as pistas; o `reteste` refaz a prova na pista 1, o cenário de sempre, com os valores trocados.',
      );
    }
    prova.push(`- Quem ataca: ${quemE(f.attacker, entrada)}.`);
    const ct = ler(r.control);
    const un = ler(r.undo);
    const passos = passosDeAntes(f, r, (area, id) => entrada.evidencia(area, id)?.ev);
    if (passos.length) prova.push(`- Antes do ataque, o atacante preparou o caminho: ${passos.map((e) => `${pedido(e)} → HTTP ${e.response.status} (${e.id})`).join('; ')}. O ataque só funciona depois disso: para conferir o conserto, refaça esses passos antes do ataque (e desfaça depois).`);
    if (at) prova.push(`- O ataque: ${pedido(at.ev)} → ${resposta(at.ev)}.`);
    if (ct) {
      const quem = ct.ev.como === f.attacker ? 'o próprio atacante, a requisição de comparação' : `quem tem direito (${quemE(ct.ev.como, entrada)})`;
      prova.push(`- O controle, ${quem}: ${pedido(ct.ev)} → ${resposta(ct.ev)}.`);
    }
    if (un) prova.push(`- O desfazer (a escrita do ataque foi revertida por quem tem direito): ${pedido(un.ev)} → HTTP ${un.ev.response.status}.`);
    if (r.why) prova.push(`- Por que é furo: ${umaLinha(r.why)}`);
    const arquivos = [at && `ataque \`${caminho(at.arquivo)}\``, ct && `controle \`${caminho(ct.arquivo)}\``, un && `desfazer \`${caminho(un.arquivo)}\``].filter(Boolean);
    if (arquivos.length) prova.push(`- As evidências (JSON com o pedido, a resposta e o curl, sem token): ${arquivos.join('; ')}.`);
    if (owner && owner !== f.attacker && r.proof === 'leitura') prova.push(`- A dona do dado é ${quemE(owner, entrada)}.`);
  }
  const deFora = g.achados.filter((f) => f.nivel === 'provado de fora' && !provaDoAchado(f, entrada.inspecoes));
  const soDeFora = deFora.length === g.achados.length;
  prova.push(
    '',
    soDeFora
      ? 'Para refazer no terminal: a evidência traz o `curl`, com `$CHAVE_PUBLICA` no lugar da chave pública do front (nunca a service_role).'
      : `Para refazer no terminal: cada evidência traz o \`curl\`, com \`$ANON_KEY\` e \`$TOKEN_<CONTA>\` no lugar das chaves; \`node "${caminho(entrada.cli)}" token --projeto "${raiz}"\` imprime os valores do Supabase local (nunca os de produção).`,
  );

  // Quem precisa continuar conseguindo.
  const quem: string[] = ['O conserto fecha o caminho do atacante, e só ele. Depois dele, isto continua funcionando (o Ronda refaz cada item na conferência):', ''];
  // Cada pedido uma vez só, com os achados de que ele é controle ou desfazer.
  const legitimos = new Map<string, { linha: (de: string) => string; de: string[] }>();
  const legitimo = (chave: string, de: string, linha: (de: string) => string) => {
    const atual = legitimos.get(chave);
    if (atual) atual.de.push(de);
    else legitimos.set(chave, { linha, de: [de] });
  };
  for (const { f, prova: p } of provas) {
    const ct = p?.r.control ? entrada.evidencia(f.area, p.r.control) : undefined;
    if (ct && ct.ev.como !== f.attacker) {
      const ev = ct.ev;
      legitimo(`c${ev.como} ${pedido(ev)}`, f.id, (de) => `- ${quemE(ev.como, entrada)}: ${pedido(ev)} continua com HTTP ${ev.response.status} e o mesmo dado (o controle de ${de}).`);
    }
    const un = p?.r.undo ? entrada.evidencia(f.area, p.r.undo) : undefined;
    if (un) {
      const ev = un.ev;
      legitimo(`u${ev.como} ${pedido(ev)}`, f.id, (de) => `- ${quemE(ev.como, entrada)} continua escrevendo: ${pedido(ev)} (o desfazer de ${de}). Fechar a escrita para todo mundo não é conserto.`);
    }
  }
  for (const { linha, de } of legitimos.values()) quem.push(linha(de.join(', ')));
  const doGrupo = new Set(g.achados.map((f) => `${f.target}\u0000${f.attacker}`));
  for (const area of areas) {
    const protegidos = protegidosDaArea(area, entrada.inspecoes).filter((r) => !doGrupo.has(`${baseName(r.target)}\u0000${r.attacker}`));
    if (!protegidos.length) continue;
    quem.push('', `As provas que já passam na área \`${area}\` (o ataque é recusado e quem tem direito consegue; tem de continuar assim):`);
    for (const r of protegidos.slice(0, 20)) {
      const ct = r.control ? entrada.evidencia(area, r.control) : undefined;
      quem.push(`- \`${baseName(r.target)}\` contra \`${r.attacker}\`${ct ? `; quem tem direito: ${ct.ev.como} faz ${pedido(ct.ev)}` : ''}.`);
    }
    if (protegidos.length > 20) quem.push(`- e mais ${protegidos.length - 20}.`);
  }
  const tabelas = new Set([...g.achados.map((f) => f.target), ...areas.flatMap((a) => areaDoPerfil(entrada, a)?.tabelas ?? [])]);
  const canarios = (entrada.cenario?.canarios ?? []).filter((c) => tabelas.has(c.tabela));
  if (canarios.length) {
    quem.push('', 'Os dados de teste que as donas leem por direito (o "cenário conferir" do Ronda os lê depois do conserto):');
    for (const c of canarios) quem.push(`- \`${c.dono}\` lê \`${c.tabela}\` (\`${c.filtro}\`).`);
  }
  const papeis = entrada.perfil?.papeis ?? [];
  if (papeis.length) quem.push('', `Os papéis do sistema: ${papeis.map((p) => `\`${p.nome}\` (${p.tipo === 'equipe' ? 'equipe' : 'de fora'}${p.descricao ? `: ${p.descricao}` : ''})`).join('; ')}. Se fechar o furo tira de um deles algo que ele faz por direito, não decida sozinho: pare e pergunte a quem pediu o conserto.`);

  // O conserto proposto.
  const conserto: string[] = [];
  for (const f of g.achados) {
    const c = consertoProposto(f);
    if (c) conserto.push(`- Para ${f.id}, quem inspecionou propôs: ${c}`);
  }
  if (entrada.proposta) conserto.push(`- A proposta escrita (com o SQL) está em \`${caminho(entrada.proposta)}\`.`);
  for (const id of classes) {
    const pg = entrada.paginas.get(id);
    if (!pg) continue;
    conserto.push('', `### Como consertar: ${pg.titulo}`, '', `(do catálogo do Ronda, \`${caminho(pg.arquivo)}\`; os nomes de tabela e função dos exemplos são ilustrativos: use os deste projeto)`, '', pg.comoConsertar);
    if (pg.comoProvarQueFechou) conserto.push('', `### Como provar que fechou: ${pg.titulo}`, '', pg.comoProvarQueFechou);
  }

  // A decisão que é da pessoa: a pendência aberta que cita estes achados. A sessão que conserta não escolhe por ela.
  const decisao: string[] = [];
  const idsDoGrupo = new Set(g.achados.map((f) => f.id));
  for (const p of entrada.pendencias ?? []) {
    if (p.estado === 'resolvida' || !(p.achados ?? []).some((a) => idsDoGrupo.has(a))) continue;
    decisao.push(`### ${p.id}: ${p.titulo}`, '');
    if (p.detalhe) decisao.push(p.detalhe, '');
    if (p.opcoes?.length) decisao.push(...p.opcoes.map((o, i) => `${i + 1}. ${o}`), '');
    if (p.resposta) decisao.push(`**A pessoa respondeu** (${p.resposta.quando.slice(0, 10)}): ${p.resposta.texto}. Siga a resposta.`, '');
    else {
      decisao.push(
        '**Ainda sem resposta.** Esta escolha é de quem é dono do projeto, não desta sessão: não escolha uma opção por ele. ' +
          'Conserte o que não depende dela; se o conserto inteiro depende, pare antes de mudar o banco e devolva a pergunta a quem pediu o conserto, com as opções acima. ' +
          `No fim, diga o que ficou esperando a ${p.id}.`,
        '',
      );
    }
  }
  while (decisao.at(-1) === '') decisao.pop();

  // As regras.
  const regras: string[] = [
    `- O conserto sai da branch \`${base}\` e entra nela (por PR, ou como a casa faz). Só fecha de vez quando estiver na \`${base}\`.`,
    `- Banco (policy, função, grant, gatilho): uma **migration nova** em \`${migracoes}\`, com o prefixo de data e hora maior que o da última (\`supabase migration new <nome>\` faz isso). Nunca edite uma migration que já existe. No topo, um comentário de uma linha com ${listaIds} e o que fecha.`,
    '- Edge Function: o arquivo dela em `supabase/functions/`. Configuração do Auth: o `supabase/config.toml` (vale no local depois de `supabase stop` e `supabase start`; na produção, confira o painel).',
    '- Mantenha a assinatura das funções e o formato das respostas: o app continua chamando igual.',
    '- Nunca: apagar tabela ou schema, `truncate`, `delete` sem `where`, desligar o RLS, policy `using (true)` ou `with check (true)`, `grant all` para `anon`.',
    '- Não mexa na pasta `.ronda/`, nas contas de teste (e-mails `.test`) nem nos dados de teste para a prova passar.',
    '- Tudo no ambiente local: nada de `supabase db push`, `supabase link` ou chave de produção.',
  ];
  const sobre = sobreOSistema(entrada.perfilMd);
  const casa = regrasDaCasa(entrada.perfilMd);
  if (casa) regras.push('', 'As regras da casa (do `.ronda/PERFIL.md` do projeto; valem as que tocam este conserto):', '', casa);

  // O fim.
  const ronda = `node "${caminho(entrada.cli)}"`;
  const idsDeFora = deFora.map((f) => f.id).join(' ');
  const fimDeFora: string[] = [
    '1. **Quem publica é a pessoa**, não esta sessão: depois do commit, ela aplica a migration nova no projeto hospedado (`supabase db push`, ou o SQL no painel do Supabase). O Ronda nunca escreve na produção. Se houver Supabase local, confira antes com `supabase migration up`.',
    `2. **Confira depois de publicado**: \`${ronda} rapido reteste ${idsDeFora} --projeto "${raiz}"\` refaz a mesma leitura sem login. Tem de não ler mais nada (recusado ou nada lido).`,
    '3. **Commite** só os arquivos do conserto (nunca `git add -A`, nunca `.ronda/`), e leve para a `' + base + '` como a casa faz (PR, card, ou direto).',
    `4. **O reteste de fora fecha o achado** sozinho: no provado de fora não há \`fechar\`. Ele prova que quem não tem login foi barrado, não que quem tem direito continua lendo: isso é o modo completo que prova (Docker e Supabase CLI).`,
    '',
    'Não diga que fechou sem esse reteste. No fim, diga em poucas linhas: o que mudou (os arquivos), o que a pessoa precisa publicar e o que ficou de fora.',
  ];
  const fim: string[] = soDeFora ? fimDeFora : [
    `1. **Aplique no Supabase local** deste projeto: \`supabase migration up --workdir "${raiz}"\` (só as migrations novas; os dados de teste ficam). Edge Function: o \`supabase functions serve\` pega o arquivo novo. Se o banco não aceitar, corrija a migration nova, nunca a antiga.`,
    `2. **Confira você mesmo**: \`${ronda} reteste ${argIds} --projeto "${raiz}"\` refaz o ataque, o controle e as provas que já passavam, e mostra o que mudou (o status, o canário que sumiu). O ataque tem de ser recusado e o controle tem de continuar passando.`,
    '3. **Commite** só os arquivos do conserto (nunca `git add -A`, nunca `.ronda/`), e leve para a `' + base + '` como a casa faz (PR, card, ou direto).',
    `4. **Quem fecha o achado é o Ronda**, na volta. Se esta sessão tem o Ronda (o comando \`/ronda\` existe): \`/ronda fechar ${argIds}\` depois que o conserto entrar na \`${base}\`; antes disso, numa branch em revisão, \`/ronda consertar ${argIds}\` prova na branch (\`conserto refazer\` e \`conserto provar\`) e o achado fica \`corrigido\`. Sem o Ronda aqui: diga a quem pediu o conserto que rode \`/ronda fechar ${argIds}\` na sessão que tem o Ronda.`,
    '',
    'Não diga que fechou sem essa conferência. No fim, diga em poucas linhas: o que mudou (os arquivos), o que o reteste mostrou (o ataque antes e depois, o controle) e o que ficou de fora.',
    ...(deFora.length ? ['', `${idsDeFora}: provado de fora (sem cenário local). Para ele, a conferência é \`${ronda} rapido reteste ${idsDeFora} --projeto "${raiz}"\` depois que a pessoa publicar; não há \`fechar\`.`] : []),
  ];

  const cabeca = [
    `# Conserto de segurança: ${titulo}`,
    '',
    `> Este texto é para uma sessão do Claude Code que não conhece o Ronda (a ferramenta de inspeção que achou o furo) nem a inspeção. Ele traz o que é preciso para consertar sozinho: o furo, onde está, a prova, quem não pode perder o acesso, o conserto proposto, as regras da casa e como conferir no fim.`,
    `>`,
    `> O projeto: \`${raiz}\` (Supabase local). ${listaIds}${g.causa && g.achados.length > 1 ? `, causa: ${g.causa}` : ''}. Gerado em ${(entrada.agora ?? new Date()).toISOString().slice(0, 10)} pelo \`conserto brief\` do Ronda.`,
    ...(sobre ? ['', `O sistema: ${sobre}`] : []),
  ].join('\n');

  const texto = `${cabeca}\n\n${md([
    { titulo: 'O furo', linhas: furo },
    { titulo: 'Onde está', linhas: onde },
    { titulo: 'A prova', linhas: prova },
    { titulo: 'Quem precisa continuar conseguindo', linhas: quem },
    { titulo: 'O conserto proposto', linhas: conserto },
    { titulo: 'A decisão que é da pessoa', linhas: decisao },
    { titulo: 'As regras', linhas: regras },
    { titulo: `No fim: aplicar e conferir`, linhas: fim },
  ])}\n`;
  const limpo = redact(texto);
  if (hasToken(limpo)) throw new Error('o brief ainda tem um token depois de limpar: não foi gravado.');
  return limpo;
}

/** As migrations (relativas à raiz, com /) cujo texto cita o nome como palavra. */
export function migracoesQueCitam(raiz: string, pasta: string): (nome: string) => string[] {
  const dir = join(raiz, pasta);
  const arquivos = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.sql')).sort() : [];
  const textos = new Map<string, string>();
  return (nome: string) => {
    const re = new RegExp(`\\b${nome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    return arquivos
      .filter((f) => {
        let t = textos.get(f);
        if (t === undefined) {
          t = readFileSync(join(dir, f), 'utf8');
          textos.set(f, t);
        }
        return re.test(t);
      })
      .map((f) => `${pasta.replace(/\\/g, '/').replace(/\/+$/, '')}/${f}`);
  };
}

/** O índice dos briefs: de cada F-NNN, o arquivo (relativo à pasta dos briefs). */
export function lerIndice(pasta: string): Record<string, string> {
  try {
    const raw = JSON.parse(readFileSync(join(pasta, INDICE_DOS_BRIEFS), 'utf8')) as unknown;
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/** O arquivo do brief de um achado (absoluto), se existe. */
export function briefDoAchado(dadosDir: string, id: string): string | undefined {
  const pasta = join(dadosDir, PASTA_DOS_BRIEFS);
  const nome = lerIndice(pasta)[id];
  if (nome && /^[^/\\]+\.md$/.test(nome) && existsSync(join(pasta, nome))) return join(pasta, nome);
  return existsSync(join(pasta, `${id}.md`)) ? join(pasta, `${id}.md`) : undefined;
}
