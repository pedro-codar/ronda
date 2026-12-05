// `ambiente` e `rapido ...`: o modo rápido, sem Docker e sem preparação.
//
//   ambiente            o que a máquina tem e qual modo vale
//   rapido ler          a leitura do repositório: as SUSPEITAS, cada uma com a classe, o motivo e como provar
//   rapido plano        o que a leitura sem login vai fazer ("vou fazer N leituras sem login em <host>")
//   rapido aprovar      grava a autorização da pessoa para a comprovação naquele host, uma vez só (data, quem, teto)
//   rapido provar       a leitura sem login, pela trava de fora; o que vazou vira achado "provado de fora"
//   rapido reteste      a mesma leitura, só dos achados provados de fora (fecha o que agora é recusado)
//   rapido publico      a pessoa diz que um objeto é público de propósito (vai para o perfil, .ronda/publico.json)
import { mkdirSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DANGER_LABELS, DO_CODIGO, loadFindingStates, nextFindingId, saveFindingStates, STATE_LOCK, today, type Danger, type FindingState, type TextoDoAchado } from '../achados.ts';
import { areaDoObjeto, lerMapa } from '../areas.ts';
import { RefusedError } from '../guard.ts';
import { withLock, writeFileAtomic } from '../lock.ts';
import { garantirDados } from '../projeto.ts';
import { SEM_LOGIN } from '../perfil.ts';
import { detectarAmbiente, fraseDoCompleto, type Ambiente } from '../rapido/ambiente.ts';
import {
  conferirAprovacao,
  gravarPublico,
  gravarRodada,
  leituraDoReteste,
  lerJson,
  lerPublicos,
  montarPlano,
  pastasDoRapido,
  rodarPlano,
  TETO_MAXIMO,
  TETO_PADRAO,
  type Aprovacao,
  type EvidenciaDeFora,
  type Plano,
  type Rede,
  type Rodada,
} from '../rapido/de-fora.ts';
import { pastaDaLeitura, prepararCodigo, resumoDoCodigo, type CodigoLido } from '../producao.ts';
import { lerChave } from '../rapido/fonte.ts';
import { lerProjeto, type Leitura, type Suspeita } from '../rapido/leitura.ts';
import { UsageError } from './uso.ts';

/** A área dos achados do modo rápido: o projeto hospedado, lido de fora. */
export const AREA_DE_FORA = 'de-fora';

export interface Raiz {
  raiz: string;
  rondaDir: string;
  dadosDir: string;
}

/** A pasta do projeto, sem exigir o supabase/config.toml (o modo rápido não precisa dele). */
export function abrirRaiz(projeto?: string): Raiz {
  const raiz = resolve(projeto ?? process.cwd());
  const rondaDir = join(raiz, '.ronda');
  const r = { raiz, rondaDir, dadosDir: join(rondaDir, 'dados') };
  garantirDados(r);
  mkdirSync(pastasDoRapido(rondaDir).dados, { recursive: true });
  return r;
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

// ---------------------------------------------------------------------------------------------------------
// ambiente

export function linhasDoAmbiente(a: Ambiente): string[] {
  return [
    `Node ${a.node.versao}: ${a.node.ok ? 'ok' : 'o Ronda precisa do Node 24 ou mais novo (https://nodejs.org).'}`,
    `Docker: ${a.docker.forcado ? 'não (forçado por RONDA_SEM_DOCKER=1)' : a.docker.tem ? `sim (${a.docker.versao})` : 'não'}`,
    `Supabase CLI: ${a.supabase_cli.tem ? `sim (${a.supabase_cli.versao})` : 'não'}`,
    `Supabase local deste projeto: ${a.supabase_local ? 'de pé' : 'não está de pé'}`,
    `Modo que roda agora: ${a.modo === 'completo' ? 'COMPLETO (o Supabase local, com as contas de teste)' : 'RÁPIDO (lê o código e, com o seu sim, faz leituras sem login no seu projeto)'}`,
    fraseDoCompleto(a),
  ];
}

export function runAmbiente(projeto: string | undefined, opcoes: { json?: boolean; env?: NodeJS.ProcessEnv }, out: (t: string) => void): number {
  const a = detectarAmbiente(resolve(projeto ?? process.cwd()), { env: opcoes.env ?? process.env });
  if (opcoes.json) out(JSON.stringify(a, null, 2));
  else for (const l of linhasDoAmbiente(a)) out(l);
  return 0;
}

// ---------------------------------------------------------------------------------------------------------
// rapido ler

/**
 * Lê o código e grava a leitura. O código é o da produção (`<remoto>/<branch de produção>`, depois do fetch), nunca a
 * pasta de trabalho: a mudança não enviada não entra. Sem git ou sem remoto, é a pasta (src/producao.ts).
 */
export function lerEGravar(r: Raiz, ronda: string, url?: string, agora?: Date, codigo: CodigoLido = prepararCodigo(r, agora ? { agora } : {})): Leitura {
  const l = lerProjeto(codigo.pasta, { ronda, ...(url ? { url } : {}), ...(agora ? { agora } : {}), pastaDoEnv: r.raiz, codigo: resumoDoCodigo(codigo) });
  writeFileAtomic(pastasDoRapido(r.rondaDir).leitura, `${JSON.stringify(l, null, 2)}\n`);
  return l;
}

/** A linha que diz de onde veio o código lido. */
export function linhaDoCodigo(l: Pick<Leitura, 'codigo'>, pasta?: string): string {
  const c = l.codigo;
  if (!c || c.origem === 'pasta') return 'Código lido: o da pasta do projeto (sem o repositório remoto, não dá para saber o que está no ar).';
  return `Código lido: o que está no ar, a branch ${c.branch}, versão ${c.curto}${c.data ? ` (${c.data.slice(0, 10)})` : ''}${pasta ? `, em ${pasta}` : ''}. Mudança que só está na pasta de trabalho não entra.`;
}

function linhaDaSuspeita(s: Suspeita): string[] {
  return [`  [${DANGER_LABELS[s.perigo]}] ${s.objeto} · ${s.classe} (${s.onde})`, `      ${s.motivo}`, `      Como provar: ${s.como_provar}.`];
}

export function runRapidoLer(projeto: string | undefined, opcoes: { ronda: string; url?: string; json?: boolean; agora?: Date }, out: (t: string) => void): number {
  const r = abrirRaiz(projeto);
  const l = lerEGravar(r, opcoes.ronda, opcoes.url, opcoes.agora);
  if (opcoes.json) {
    out(JSON.stringify(l, null, 2));
    return 0;
  }
  out(linhaDoCodigo(l));
  if ('erro' in l.projeto) out(`Projeto hospedado: não achei. ${l.projeto.erro}`);
  else out(`Projeto hospedado: ${l.projeto.url} (a URL vem de ${l.projeto.url_de}; a chave pública, de ${l.projeto.chave_de}; a chave não é gravada).`);
  if (l.candidatos.length > 1) out(`Outros endereços no repositório: ${l.candidatos.slice(1).map((c) => `${c.url} (${c.de})`).join('; ')}. Para usar outro: rapido ler --url <endereço>.`);
  const c = l.contagem;
  out(`Li ${plural(l.migrations, 'migration', 'migrations')}: ${plural(c.tabelas, 'tabela', 'tabelas')}, ${plural(c.views, 'view', 'views')}, ${plural(c.funcoes, 'função', 'funções')}, ${plural(c.buckets, 'bucket', 'buckets')} e ${plural(c.edges, 'Edge', 'Edges')}.`);
  if (l.alvos.so_no_app.length) out(`O app lê ${l.alvos.so_no_app.join(', ')}, que as migrations do repositório não criam: a leitura de fora olha também.`);
  for (const a of l.avisos) out(`Aviso: ${a}`);
  const deFora = l.suspeitas.filter((s) => s.de_fora);
  const completo = l.suspeitas.filter((s) => !s.de_fora);
  out('');
  out(`SUSPEITAS (${l.suspeitas.length}): o que o código aponta. Suspeita não é furo provado.`);
  if (deFora.length) {
    out(`A leitura sem login prova ou derruba estas (${deFora.length}):`);
    for (const s of deFora) for (const x of linhaDaSuspeita(s)) out(x);
  }
  if (completo.length) {
    out(`Só o modo completo prova estas (${completo.length}):`);
    for (const s of completo) for (const x of linhaDaSuspeita(s)) out(x);
  }
  if (!l.suspeitas.length) out('  nenhuma pela leitura do código (o que não quer dizer que não há furo: a leitura sem login confere).');
  out('');
  out(`Gravado em ${pastasDoRapido(r.rondaDir).leitura}.`);
  if (!('erro' in l.projeto)) {
    out('');
    for (const x of linhasDaAutorizacao(l.projeto.host, lerJson<Aprovacao>(pastasDoRapido(r.rondaDir).aprovacao))) out(x);
  }
  return 0;
}

/**
 * A autorização da comprovação, pedida UMA vez, no momento em que o Ronda acha o projeto (a URL e a chave pública):
 * o que vai acontecer, em palavras simples. Com ela gravada para o host, as rodadas seguintes só mostram o plano curto.
 */
export function linhasDaAutorizacao(host: string, a: Aprovacao | undefined): string[] {
  if (a && a.host === host) {
    return [`Comprovação autorizada por ${a.por} em ${a.data.slice(0, 10)} para ${host} (até ${a.teto} leituras por rodada). Não pergunte de novo: mostre o plano curto (rapido plano) e rode rapido provar.`];
  }
  return [
    `AUTORIZAÇÃO (pergunte uma vez, agora, junto com a confirmação de que ${host} é o projeto desta pessoa):`,
    `  O que acontece: o Ronda confirma as suspeitas lendo ${host} sem login, só com a chave pública que o site já entrega a quem visita.`,
    `  Quantas: só as leituras que cada suspeita pede, até ${TETO_MAXIMO} por rodada, uma de cada vez.`,
    '  O que guarda: a contagem, os nomes das colunas e uma amostra mascarada (o formato, nunca o valor). Nenhum dado real.',
    '  O que não faz: não escreve, não cadastra, não faz login, não chama Edge, não usa chave secreta, não fala com outro endereço.',
    '  Vale para as próximas rodadas neste projeto; muda o endereço, pergunta de novo.',
    'Com o sim: rapido aprovar --por "<nome da pessoa, ou \'a pessoa, na conversa\'>". Sem o sim: as suspeitas ficam como estão.',
  ];
}

// ---------------------------------------------------------------------------------------------------------
// rapido plano / aprovar

/** Os objetos de uma área do mapa que a leitura sem login lê (tabelas, views, funções e buckets dela). */
export function objetosDaArea(dadosDir: string, area: string): Set<string> {
  const m = lerMapa(dadosDir);
  if (!m) throw new UsageError('ainda não há mapa das áreas: o --area precisa dele (areas propor, areas gravar).');
  const a = m.areas.find((x) => x.nome === area);
  if (!a) throw new UsageError(`a área "${area}" não está no mapa. As áreas: ${m.areas.map((x) => x.nome).join(', ')}.`);
  return new Set([...a.tabelas, ...a.funcoes, ...a.buckets.map((b) => `bucket:${b}`)]);
}

/** A área onde cai o objeto provado de fora (sem mapa, ou fora dele: a área "de-fora"). */
function areaDeFora(dadosDir: string): (objeto: string) => string {
  let m: ReturnType<typeof lerMapa>;
  try {
    m = lerMapa(dadosDir);
  } catch {
    m = undefined;
  }
  return (objeto: string) => (m ? areaDoObjeto(m, objeto) : undefined) ?? AREA_DE_FORA;
}

function planoDe(r: Raiz, l: Leitura, teto?: number, so?: ReadonlySet<string>): Plano {
  const publicos = lerPublicos(pastasDoRapido(r.rondaDir).publico).map((p) => p.objeto);
  return montarPlano(l, publicos, teto ?? TETO_PADRAO, so);
}

export function linhasDoPlano(p: Plano): string[] {
  const out = [
    `Vou fazer ${plural(p.leituras.length, 'leitura', 'leituras')} sem login em ${p.host}, só com a chave pública que já está no seu site:`,
    ...p.leituras.map((x, i) => `  ${String(i + 1).padStart(2)}. ${x.metodo} ${x.caminho}  (${x.objeto}: ${x.porque})`),
    'Só leitura: nada é escrito, ninguém é cadastrado, nenhum login, nenhuma Edge chamada. Um pedido de cada vez,',
    `até ${p.teto} por rodada. A evidência guarda só a contagem, os nomes das colunas e uma amostra mascarada (nunca um valor).`,
  ];
  if (p.publicos.length) out.push(`Fora do plano, públicos de propósito (o perfil diz): ${p.publicos.join(', ')}.`);
  if (p.fora_do_teto.length) out.push(`Ficaram para a próxima rodada, pelo teto: ${p.fora_do_teto.join(', ')}.`);
  return out;
}

export function runRapidoPlano(projeto: string | undefined, opcoes: { ronda: string; url?: string; teto?: number; area?: string }, out: (t: string) => void): number {
  const r = abrirRaiz(projeto);
  const l = lerEGravar(r, opcoes.ronda, opcoes.url);
  const p = planoDe(r, l, opcoes.teto, opcoes.area ? objetosDaArea(r.dadosDir, opcoes.area) : undefined);
  if (opcoes.area) out(`Só a área ${opcoes.area}.`);
  writeFileAtomic(pastasDoRapido(r.rondaDir).plano, `${JSON.stringify(p, null, 2)}\n`);
  for (const x of linhasDoPlano(p)) out(x);
  const a = lerJson<Aprovacao>(pastasDoRapido(r.rondaDir).aprovacao);
  out('');
  if (a && a.host === p.host && a.teto >= p.leituras.length) {
    out(`Comprovação já autorizada por ${a.por} em ${a.data.slice(0, 10)} para ${a.host} (até ${a.teto} por rodada): mostre este plano em poucas linhas, sem perguntar de novo, e rode rapido provar${opcoes.area ? ` --area ${opcoes.area}` : ''}.`);
  } else if (a && a.host === p.host) {
    out(`O plano passa do teto autorizado (${a.teto}): rode rapido plano --teto ${a.teto}, ou peça à pessoa um teto maior (rapido aprovar --teto ${p.leituras.length}).`);
  } else {
    for (const x of linhasDaAutorizacao(p.host, a)) out(x);
    if (opcoes.area) out(`Depois do sim: rapido provar --area ${opcoes.area}.`);
  }
  return 0;
}

/**
 * Grava a autorização da comprovação para o host do projeto que a leitura achou: uma vez só, logo depois do
 * `rapido ler` (não precisa do plano). Vale para as rodadas seguintes no mesmo host, até o teto (o máximo, sem --teto).
 */
export function runRapidoAprovar(projeto: string | undefined, opcoes: { por?: string; teto?: number; agora?: Date }, out: (t: string) => void): number {
  const r = abrirRaiz(projeto);
  const pastas = pastasDoRapido(r.rondaDir);
  const l = lerJson<Leitura>(pastas.leitura);
  const p = lerJson<Plano>(pastas.plano);
  const host = l && !('erro' in l.projeto) ? l.projeto.host : p?.host;
  if (!host) throw new UsageError('falta achar o projeto: rode rapido ler (ele acha a URL e a chave pública no repositório) e pergunte à pessoa antes de autorizar.');
  if (!opcoes.por?.trim()) throw new UsageError('falta --por: quem disse sim (o nome da pessoa ou "a pessoa, na conversa").');
  const leituras = p && p.host === host ? p.leituras.length : 0;
  const teto = Math.min(TETO_MAXIMO, Math.max(opcoes.teto ?? TETO_MAXIMO, leituras, 1));
  const a: Aprovacao = { host, data: (opcoes.agora ?? new Date()).toISOString(), por: opcoes.por.trim(), teto, leituras };
  writeFileAtomic(pastas.aprovacao, `${JSON.stringify(a, null, 2)}\n`);
  out(`Autorizado: a comprovação em ${a.host} (leituras sem login, até ${a.teto} por rodada), por ${a.por} (${a.data.slice(0, 10)}). Gravado em ${pastas.aprovacao}.`);
  out('Vale para as próximas rodadas neste host: não pergunte de novo, só mostre o plano curto. Próximo passo: rapido plano e rapido provar.');
  return 0;
}

// ---------------------------------------------------------------------------------------------------------
// rapido provar / reteste

function consertoDe(objeto: string, tipo: EvidenciaDeFora['tipo'], views: ReadonlySet<string>): string {
  if (tipo === 'bucket') {
    const b = objeto.slice('bucket:'.length);
    return `deixar o bucket ${b} privado (update storage.buckets set public = false where id = '${b}') e trocar a policy de leitura de storage.objects por uma que confira o dono ou a pasta da empresa; se é público de propósito, diga ao Ronda (rapido publico)`;
  }
  if (tipo === 'função') return `conferir quem chama dentro da função (auth.uid()) ou trocá-la para SECURITY INVOKER, e tirar o anon: revoke execute on function public.${objeto} from anon, public`;
  if (views.has(objeto)) return `recriar a view com security_invoker (create or replace view public.${objeto} with (security_invoker = true) as ...) e, se ninguém sem login deve ler, revoke select on public.${objeto} from anon`;
  return `ligar o RLS (alter table public.${objeto} enable row level security) com policies que só deixam cada um ler o que é dele ou da sua empresa, e, se ninguém sem login deve ler, revoke select on public.${objeto} from anon`;
}

export interface ResultadoDaRodada {
  novos: string[];
  /** As suspeitas fortes que a leitura de fora agora comprovou (sobem para provado de fora). */
  comprovados: string[];
  reabertos: string[];
  fechados: string[];
  ja: Array<{ objeto: string; id: string }>;
}

/** O que a rodada de fora muda nos achados: o vazou novo vira achado provado de fora; o reteste fecha ou reabre. */
/** O texto do painel do achado provado de fora: para quem não é técnico, o que foi lido, o risco e o que fazer. */
export function textoDeFora(objeto: string, ev: Pick<EvidenciaDeFora, 'tipo' | 'contagem' | 'colunas'>, views: ReadonlySet<string>, sus?: Pick<Suspeita, 'motivo'>): TextoDoAchado {
  const n = ev.contagem;
  const qtos = n === null ? 'registros' : `${n} ${n === 1 ? 'registro' : 'registros'}`;
  const colunas = ev.colunas.length ? `, com as colunas ${ev.colunas.slice(0, 8).join(', ')}${ev.colunas.length > 8 ? ' e outras' : ''}` : '';
  const causa = sus?.motivo;
  if (ev.tipo === 'bucket') {
    const b = objeto.slice('bucket:'.length);
    return {
      titulo: `Os arquivos do armazenamento ${b} podem ser listados sem login`,
      descricao: `Sem entrar no sistema, apenas com a chave pública que já está no site, foi possível listar ${n === null ? 'os arquivos' : `${n} ${n === 1 ? 'arquivo' : 'arquivos'}`} da pasta de armazenamento ${b}.`,
      risco: 'Qualquer pessoa na internet pode descobrir e baixar os arquivos guardados ali. Se houver documentos ou imagens de clientes, a exposição pode caracterizar incidente de segurança com dados pessoais.',
      corrigir: `Tornar a pasta de armazenamento ${b} privada e permitir a leitura somente a quem é dono do arquivo ou da empresa dele, com links temporários quando for preciso compartilhar. Se o conteúdo é público de propósito, registrar essa decisão.`,
      ...(causa ? { causa } : { causa: `o bucket ${b} é público, ou uma regra de storage.objects deixa o visitante sem login listar.` }),
      objetos: [`bucket ${b}`],
    };
  }
  if (ev.tipo === 'função') {
    return {
      titulo: `A função ${objeto} pode ser executada sem login e devolve dados`,
      descricao: `Sem entrar no sistema, apenas com a chave pública que já está no site, foi possível executar a função ${objeto}, que devolveu ${qtos}${colunas}.`,
      risco: 'Qualquer pessoa na internet pode chamar a função e obter o que ela devolve, sem nenhum registro de quem foi.',
      corrigir: `Exigir login para executar a função ${objeto} e, dentro dela, conferir quem está chamando antes de devolver os dados.`,
      ...(causa ? { causa } : {}),
      objetos: [`função ${objeto}`],
    };
  }
  const view = views.has(objeto);
  return {
    titulo: `Qualquer pessoa, sem login, consegue ler ${view ? 'a view' : 'a tabela'} ${objeto}`,
    descricao: `Sem entrar no sistema, apenas com a chave pública que já está no site, foi possível ler ${qtos} de ${objeto}${colunas}.`,
    risco: 'Qualquer pessoa na internet pode copiar estes dados. Se houver dados pessoais de clientes ou informações internas, a exposição pode caracterizar incidente de segurança.',
    corrigir: view
      ? `Fazer a view ${objeto} respeitar as regras de acesso das tabelas de origem e retirar a leitura de quem não fez login, se ninguém sem login deve vê-la.`
      : `Ativar as regras de acesso por linha na tabela ${objeto}, permitindo a cada usuário ler apenas o que é dele ou da sua empresa, e retirar a leitura de quem não fez login, se ninguém sem login deve vê-la.`,
    ...(causa ? { causa } : {}),
    objetos: [`${view ? 'view' : 'tabela'} ${objeto}`],
  };
}

export function aplicarRodada(arquivo: string, locks: string, rodada: Rodada, ids: Map<string, string>, suspeitas: readonly Suspeita[], views: ReadonlySet<string>, areaDe: (objeto: string) => string = () => AREA_DE_FORA): ResultadoDaRodada {
  const res: ResultadoDaRodada = { novos: [], comprovados: [], reabertos: [], fechados: [], ja: [] };
  const dia = rodada.data.slice(0, 10) || today();
  return withLock(
    STATE_LOCK,
    () => {
      const findings: FindingState[] = loadFindingStates(arquivo);
      for (const ev of rodada.evidencias) {
        if (ev.tipo === 'api' || ev.tipo === 'buckets') continue;
        const evid = ids.get(ev.objeto) ?? ev.id;
        const vazou = ev.veredito === 'vazou';
        const recusou = ev.veredito === 'recusado' || ev.veredito === 'nada-lido';
        if (!vazou && !recusou) continue;
        const mesmo = findings.find((f) => f.target === ev.objeto && f.attacker === SEM_LOGIN);
        const sus = suspeitas.find((s) => s.objeto === ev.objeto && s.de_fora);
        // O que veio da leitura do código (a suspeita forte, a confirmada pelo código): o vazou a comprova; nada lido
        // não a derruba.
        if (mesmo?.nivel && DO_CODIGO.includes(mesmo.nivel)) {
          if (vazou && mesmo.status !== 'aceito') {
            mesmo.nivel = 'provado de fora';
            if (mesmo.status === 'fechado') mesmo.status = 'aberto';
            mesmo.history.push({
              date: dia,
              status: mesmo.status,
              note: `Provado de fora (leitura sem login do projeto hospedado). Qualquer pessoa na internet, ${ev.explicacao}${sus ? ` Classe ${sus.classe}: ${sus.motivo}` : ''} Evidência ${evid}. Conserto: ${consertoDe(ev.objeto, ev.tipo, views)}.`,
            });
            res.comprovados.push(mesmo.id);
          }
          continue;
        }
        if (mesmo) {
          if (mesmo.nivel !== 'provado de fora') {
            if (vazou) res.ja.push({ objeto: ev.objeto, id: mesmo.id });
            continue;
          }
          if (mesmo.status === 'aceito') continue;
          if (vazou && mesmo.status === 'fechado') {
            mesmo.status = 'aberto';
            mesmo.history.push({ date: dia, status: 'aberto', note: `voltou a vazar na leitura sem login (evidência ${evid})` });
            res.reabertos.push(mesmo.id);
          } else if (recusou && (mesmo.status === 'aberto' || mesmo.status === 'corrigido')) {
            mesmo.status = 'fechado';
            mesmo.history.push({ date: dia, status: 'fechado', note: `reteste de fora: a leitura sem login agora não lê nada (evidência ${evid})` });
            res.fechados.push(mesmo.id);
          } else if (vazou) res.ja.push({ objeto: ev.objeto, id: mesmo.id });
          continue;
        }
        if (!vazou) continue;
        const perigo: Danger = sus?.perigo ?? (ev.tipo === 'bucket' ? 'medio' : 'alto');
        const id = nextFindingId(findings);
        findings.push({
          id,
          target: ev.objeto,
          area: areaDe(ev.objeto),
          attacker: SEM_LOGIN,
          status: 'aberto',
          danger: perigo,
          nivel: 'provado de fora',
          texto: textoDeFora(ev.objeto, ev, views, sus),
          history: [
            {
              date: dia,
              status: 'aberto',
              note: `Provado de fora (leitura sem login do projeto hospedado). Qualquer pessoa na internet, ${ev.explicacao}${sus ? ` Classe ${sus.classe}: ${sus.motivo}` : ''} Evidência ${evid}. Conserto: ${consertoDe(ev.objeto, ev.tipo, views)}.`,
            },
          ],
        });
        res.novos.push(id);
      }
      saveFindingStates(findings, arquivo);
      return res;
    },
    { dir: locks, what: 'gravar a rodada de fora' },
  );
}

const ROTULO: Record<EvidenciaDeFora['veredito'], string> = {
  vazou: 'VAZOU',
  'nada-lido': 'nada lido',
  recusado: 'recusado',
  'nao-existe': 'não existe',
  inconclusivo: 'inconclusivo',
};

export interface OpcoesDaProva {
  ronda: string;
  url?: string;
  /** Só os objetos desta área do mapa. */
  area?: string;
  /** O reteste: só estes objetos, cada um com a mesma leitura que o provou (a da evidência gravada). */
  so?: ReadonlySet<string>;
  agora?: Date;
  rede?: Rede;
  env?: NodeJS.ProcessEnv;
}

export async function runRapidoProvar(projeto: string | undefined, opcoes: OpcoesDaProva, out: (t: string) => void): Promise<number> {
  const r = abrirRaiz(projeto);
  const pastas = pastasDoRapido(r.rondaDir);
  const l = lerEGravar(r, opcoes.ronda, opcoes.url, opcoes.agora);
  if ('erro' in l.projeto) throw new RefusedError(l.projeto.erro);
  const aprovacao = lerJson<Aprovacao>(pastas.aprovacao);
  // O teto da rodada é o do plano que a pessoa viu (o padrão, sem plano), nunca acima do autorizado.
  const visto = lerJson<Plano>(pastas.plano);
  const tetoDoPlano = visto && visto.host === l.projeto.host ? visto.teto : TETO_PADRAO;
  const teto = Math.min(tetoDoPlano, aprovacao?.teto ?? tetoDoPlano);
  const plano = opcoes.so ? planoDoReteste(pastas.evidencias, l, opcoes.so, teto) : planoDe(r, l, teto, opcoes.area ? objetosDaArea(r.dadosDir, opcoes.area) : undefined);
  conferirAprovacao(aprovacao, plano);
  if (!plano.leituras.length) {
    out('Nada para ler: o plano ficou vazio.');
    return 0;
  }
  const chave = lerChave([pastaDaLeitura(r), r.raiz], l.projeto.chave_de);
  // O reteste refaz a leitura que já foi feita, mesmo que o código de hoje não aponte mais a função ou o bucket.
  const doPlano = (tipo: string) => plano.leituras.filter((x) => x.tipo === tipo).map((x) => (tipo === 'bucket' ? x.objeto.slice('bucket:'.length) : x.objeto));
  const permitidas = { rpcs: new Set([...l.rpcs_de_leitura, ...(opcoes.so ? doPlano('função') : [])]), buckets: new Set([...l.alvos.buckets, ...(opcoes.so ? doPlano('bucket') : [])]) };
  const rodada = await rodarPlano(plano, chave, permitidas, aprovacao!, {
    ...(opcoes.agora ? { agora: opcoes.agora } : {}),
    ...(opcoes.rede ? { rede: opcoes.rede } : {}),
    tabelasDoRepositorio: new Set([...l.alvos.tabelas, ...l.alvos.so_no_app, ...l.alvos.rpcs]),
  });
  const { arquivo, ids } = gravarRodada(pastas, rodada);
  const res = aplicarRodada(join(r.dadosDir, 'achados.json'), join(r.dadosDir, 'travas'), rodada, ids, l.suspeitas, new Set(l.views), areaDeFora(r.dadosDir));
  out(`Leitura sem login de ${rodada.host}: ${plural(rodada.pedidos, 'pedido', 'pedidos')} (aprovado por ${rodada.aprovacao.por}, até ${rodada.aprovacao.teto}).`);
  for (const ev of rodada.evidencias) {
    const rotulo = ev.tipo === 'api' || ev.tipo === 'buckets' ? (ev.veredito === 'nada-lido' ? 'inventário' : ROTULO[ev.veredito]) : ROTULO[ev.veredito];
    out(`  ${rotulo.padEnd(12)} ${ev.objeto}: ${ev.explicacao} [${ids.get(ev.objeto)}]`);
  }
  if (rodada.so_no_projeto.length) out(`A API mostra o que o repositório não cria: ${rodada.so_no_projeto.join(', ')} (a próxima rodada pode ler, se a pessoa quiser).`);
  const vazou = rodada.evidencias.filter((e) => e.veredito === 'vazou');
  out('');
  if (res.novos.length) out(`Achados novos, provados de fora: ${res.novos.join(', ')}.`);
  if (res.comprovados.length) out(`Suspeitas fortes agora comprovadas de fora: ${res.comprovados.join(', ')}.`);
  if (res.reabertos.length) out(`Voltaram a vazar: ${res.reabertos.join(', ')}.`);
  if (res.fechados.length) out(`Fechados (a leitura sem login agora não lê nada): ${res.fechados.join(', ')}.`);
  for (const j of res.ja) out(`${j.objeto} já é o ${j.id}.`);
  const semProva = l.suspeitas.filter((s) => !vazou.some((v) => v.objeto === s.objeto));
  out(`Placar: ${plural(vazou.length, 'provada de fora', 'provadas de fora')}; ${plural(semProva.length, 'suspeita continua', 'suspeitas continuam')} sem prova (o completo prova o resto).`);
  if (vazou.length) out('Se algum destes é público DE PROPÓSITO (ex.: a vitrine do site), pergunte à pessoa uma vez e grave: rapido publico <objeto> --motivo "<por quê>" --por "<quem>".');
  out(`Rodada gravada em ${arquivo}.`);
  const amb = detectarAmbiente(r.raiz, { env: opcoes.env ?? process.env });
  out(`Próximo passo: situacao --abrir (o painel). ${fraseDoCompleto(amb)}`);
  return 0;
}

/** O plano do reteste: a mesma leitura de cada achado, tirada da evidência que o provou (não do código de hoje). */
function planoDoReteste(pastaEvidencias: string, l: Leitura, so: ReadonlySet<string>, teto?: number): Plano {
  if ('erro' in l.projeto) throw new RefusedError(l.projeto.erro);
  const host = l.projeto.host;
  const t = Math.max(1, Math.min(teto ?? TETO_PADRAO, TETO_MAXIMO));
  const leituras = [...so].map((objeto) => leituraDoReteste(pastaEvidencias, objeto, host, 'reteste'));
  return { host, origem: l.projeto.url, leituras: leituras.slice(0, t), fora_do_teto: leituras.slice(t).map((x) => x.objeto), publicos: [], teto: t };
}

/** Os objetos do reteste: os achados provados de fora pedidos (ou todos os que não estão aceitos). */
export function objetosDoReteste(arquivo: string, ids: readonly string[]): Set<string> {
  const f = loadFindingStates(arquivo).filter((x) => x.nivel === 'provado de fora');
  const escolhidos = ids.length ? f.filter((x) => ids.includes(x.id)) : f.filter((x) => x.status !== 'aceito');
  const faltam = ids.filter((id) => !f.some((x) => x.id === id));
  if (faltam.length) throw new UsageError(`${faltam.join(', ')} não ${faltam.length === 1 ? 'é achado' : 'são achados'} provado de fora: o reteste deles é o do completo (fechar).`);
  return new Set(escolhidos.map((x) => x.target));
}

// ---------------------------------------------------------------------------------------------------------
// rapido publico

export function runRapidoPublico(projeto: string | undefined, opcoes: { objeto?: string; motivo?: string; por?: string; agora?: Date }, out: (t: string) => void): number {
  const r = abrirRaiz(projeto);
  if (!opcoes.objeto?.trim()) throw new UsageError('use: rapido publico <objeto> --motivo "<por quê>" --por "<quem>".');
  if (!opcoes.motivo?.trim() || !opcoes.por?.trim()) throw new UsageError('falta --motivo ou --por: só a pessoa decide o que é público de propósito, nas palavras dela.');
  const objeto = opcoes.objeto.trim();
  const data = (opcoes.agora ?? new Date()).toISOString().slice(0, 10);
  const pastas = pastasDoRapido(r.rondaDir);
  gravarPublico(pastas.publico, { objeto, motivo: opcoes.motivo.trim(), por: opcoes.por.trim(), data });
  out(`Gravado no perfil (${pastas.publico}): ${objeto} é público de propósito. A leitura de fora não o lê mais.`);
  const arquivo = join(r.dadosDir, 'achados.json');
  const mudou = withLock(
    STATE_LOCK,
    () => {
      const findings = loadFindingStates(arquivo);
      const f = findings.find((x) => x.target === objeto && x.attacker === SEM_LOGIN && x.nivel === 'provado de fora' && x.status !== 'aceito');
      if (!f) return undefined;
      f.status = 'aceito';
      f.reason = `público de propósito: ${opcoes.motivo!.trim()} (${opcoes.por!.trim()})`;
      f.history.push({ date: data, status: 'aceito', note: `a pessoa confirmou que é público de propósito (${opcoes.por!.trim()})` });
      saveFindingStates(findings, arquivo);
      return f.id;
    },
    { dir: join(r.dadosDir, 'travas'), what: 'aceitar achado público' },
  );
  if (mudou) out(`${mudou} fica aceito, com o motivo.`);
  return 0;
}

/** As rodadas de fora gravadas, da mais nova para a mais velha. */
export function rodadasDeFora(rondaDir: string): string[] {
  try {
    return readdirSync(pastasDoRapido(rondaDir).rodadas).filter((n) => n.endsWith('.json')).sort().reverse();
  } catch {
    return [];
  }
}
