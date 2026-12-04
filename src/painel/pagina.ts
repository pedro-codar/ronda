// A página da situação: um HTML só, com o CSS dentro, sem script e sem nada da internet (a CSP não deixa
// carregar nem rodar nada). Fica em .ronda/dados/situacao.html, fora do git do projeto, porque mostra furos
// abertos. Em cima, a resposta a "estou seguro?"; depois o placar por área, os achados abertos (do mais
// perigoso ao menos), os aceitos e os fechados. Cada achado leva às evidências pelo caminho do arquivo.
//
// Tudo o que vem dos dados passa por `texto()`: tira token e senha (a mesma limpeza das evidências) e escapa o
// HTML. A página nunca leva corpo de resposta: o painel lê só os nomes dos arquivos de evidência.
import { pathToFileURL } from 'node:url';
import { DANGER_LABELS, type Danger } from '../achados.ts';
import { hasToken, redact } from '../evidencia.ts';
import { ROTULO_DO_TIPO, type Pendencia } from '../pendencias.ts';
import { DESCRICAO_DA_VIA, intervaloEmTexto, type ViaDaAgenda } from '../perfil-projeto.ts';
import { SEM_LOGIN } from '../perfil.ts';
import { abertosPorPerigo, aindaNoAr, estaAberto, temDados, type AchadoNoPainel, type AreaNoPainel, type EvidenciaNoPainel, type Situacao } from './dados.ts';

/** Escapa para HTML (texto e atributo). */
export const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** Texto que veio dos dados: sem token nem senha, escapado, e `assim` vira código. */
const texto = (s: string): string => esc(redact(s)).replace(/`([^`]+)`/g, '<code>$1</code>');

/** Link para um arquivo: relativo à página, cada pedaço do caminho codificado. */
const href = (caminho: string): string => esc(caminho.split('/').map(encodeURIComponent).join('/'));

/** 2026-12-02 → 02/12/2026; com hora (ISO completo) → 02/12/2026 14:05, na hora local. */
export function dataBr(iso: string): string {
  if (!iso) return '';
  if (iso.length <= 10) {
    const [y, m, d] = iso.split('-');
    return `${d}/${m}/${y}`;
  }
  const t = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(t.getDate())}/${p(t.getMonth() + 1)}/${t.getFullYear()} ${p(t.getHours())}:${p(t.getMinutes())}`;
}

const PLURAL_DO_PERIGO: Record<Danger | 'sem', [string, string]> = {
  critico: ['crítico', 'críticos'],
  alto: ['alto', 'altos'],
  medio: ['médio', 'médios'],
  baixo: ['baixo', 'baixos'],
  sem: ['sem perigo dito', 'sem perigo dito'],
};
const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** Quem consegue explorar, em palavras. */
function quemExplora(atacante: string): string {
  return atacante === SEM_LOGIN ? 'qualquer pessoa, sem login' : `a conta de teste <code>${esc(atacante)}</code>`;
}

const ESTADO_DO_ACHADO: Record<AchadoNoPainel['status'], string> = {
  aberto: 'aberto',
  corrigido: 'corrigido numa branch, falta entrar no ar',
  fechado: 'fechado',
  aceito: 'aceito de propósito',
};

type Tom = 'perigo' | 'atencao' | 'ok' | 'neutro';

/** A frase do topo: "estou seguro?". */
export function resposta(s: Situacao): { tom: Tom; titulo: string; detalhe: string } {
  const inspecionadas = s.areas.filter((a) => a.ultimaRodada);
  const nunca = s.areas.filter((a) => !a.ultimaRodada && !a.foraDoPerfil);
  const porPerigo = abertosPorPerigo(s);
  const abertos = porPerigo.reduce((n, x) => n + x.n, 0);
  const faltaReteste = s.achados.filter((a) => a.status === 'corrigido').length;
  const soNoAr = s.achados.filter(aindaNoAr).length;
  const fortes = s.achados.filter((a) => a.exposto && a.nivel === 'suspeita forte').length;
  const fortesTxt = fortes ? `${fortes === 1 ? '1 delas é suspeita forte' : `${fortes} delas são suspeitas fortes`}: o código mostra, mas a comprovação não pôde ser feita. ` : '';
  const nuncaTxt = nunca.length ? ` ${plural(nunca.length, 'área ainda não foi inspecionada', 'áreas ainda não foram inspecionadas')}.` : '';

  const q = s.rapido;
  // Só o modo rápido rodou: nunca "tudo certo". Diz o que é suspeita, o que foi provado de fora e o que falta.
  const soRapido = q !== undefined && s.rodadas === 0;
  const doRapido = q ? `${plural(q.suspeitas.length, 'suspeita', 'suspeitas')}, ${plural(q.provadas, 'provada de fora', 'provadas de fora')}; o completo prova o resto.` : '';
  if (abertos > 0) {
    const partes = porPerigo.map((x) => `${x.n} ${PLURAL_DO_PERIGO[x.perigo][x.n === 1 ? 0 : 1]}`);
    const lista = partes.length > 1 ? `${partes.slice(0, -1).join(', ')} e ${partes.at(-1)}` : partes[0]!;
    const grave = porPerigo.some((x) => x.perigo === 'critico' || x.perigo === 'alto');
    return {
      tom: grave ? 'perigo' : 'atencao',
      titulo: `Não. ${abertos === 1 ? 'Há 1 furo aberto' : `Há ${abertos} furos abertos`}: ${lista}.`,
      detalhe: `${soRapido ? `${doRapido} ` : ''}${fortesTxt}${soNoAr ? `${plural(soNoAr, 'já está fechado no código, mas ainda está no ar', 'já estão fechados no código, mas ainda estão no ar')}: falta publicar. ` : ''}${faltaReteste ? `${plural(faltaReteste, 'já tem o conserto provado numa branch e espera', 'já têm o conserto provado numa branch e esperam')} entrar no ar. ` : ''}Comece pelo de cima: cada um traz o conserto proposto.${nuncaTxt}`,
    };
  }
  if (soRapido) {
    return {
      tom: q!.suspeitas.length ? 'atencao' : 'neutro',
      titulo: 'Ainda não dá para dizer que está tudo certo.',
      detalhe: `${doRapido.charAt(0).toUpperCase()}${doRapido.slice(1)} O modo rápido leu o código e, sem login, o projeto hospedado: o que precisa de login, escrita ou Edge só o completo prova.`,
    };
  }
  if (!inspecionadas.length) {
    if (s.perfil.estado !== 'ok') {
      return { tom: 'neutro', titulo: 'Ainda não dá para dizer.', detalhe: 'O Ronda ainda não conhece este projeto: falta o perfil. Peça ao Claude "/ronda iniciar".' };
    }
    return { tom: 'neutro', titulo: 'Ainda não dá para dizer.', detalhe: 'Nenhuma área foi inspecionada ainda. Peça ao Claude para inspecionar uma área com o Ronda.' };
  }
  if (nunca.length) {
    return {
      tom: 'atencao',
      titulo: `Nenhum furo aberto ${inspecionadas.length === 1 ? 'na área inspecionada' : `nas ${inspecionadas.length} áreas inspecionadas`}.`,
      detalhe: `Mas não dá para dizer do resto:${nuncaTxt}`,
    };
  }
  const ultima = inspecionadas.map((a) => a.ultimaRodada!.data).sort().at(-1)!;
  return {
    tom: 'ok',
    titulo: 'Sim, até onde o Ronda olhou.',
    detalhe: `Nenhum furo aberto ${inspecionadas.length === 1 ? 'na área' : `nas ${inspecionadas.length} áreas`}. A última inspeção foi em ${dataBr(ultima)}; o que mudou no código depois dela ainda não foi olhado.`,
  };
}

function avisos(s: Situacao): string {
  const out: string[] = [];
  if (s.perfil.estado === 'falta' && s.rapido) {
    out.push('<div class="aviso"><b>Só o modo rápido rodou.</b> Ele não precisa de perfil: lê o código e, com o seu sim, lê sem login o projeto hospedado. O modo completo (Docker e Supabase local) monta o perfil com as contas de teste e prova o que precisa de login, escrita ou Edge: peça ao Claude "/ronda completo".</div>');
  } else if (s.perfil.estado === 'falta') {
    out.push('<div class="aviso"><b>Falta o perfil do projeto.</b> Sem ele o Ronda não sabe quais são as áreas do sistema. Peça ao Claude "/ronda iniciar": ele monta o perfil e as contas de teste.</div>');
  } else if (s.perfil.estado === 'invalido') {
    out.push(
      `<div class="aviso"><b>O perfil do projeto tem problemas.</b> O placar abaixo mostra só as áreas que aparecem nos dados. Para ver o que corrigir: <code>perfil conferir</code>.<ul class="pequeno">${s.perfil.problemas
        .slice(0, 8)
        .map((p) => `<li>${texto(p)}</li>`)
        .join('')}</ul></div>`,
    );
  }
  if (!temDados(s) && s.perfil.estado === 'ok') {
    out.push('<div class="aviso"><b>Ainda não há inspeção.</b> Quando o Claude inspecionar uma área com o Ronda, os achados e as rodadas aparecem aqui.</div>');
  }
  return out.join('\n  ');
}

function itemDaCaixa(p: Pendencia, briefs: Readonly<Record<string, string>> = {}): string {
  const meta = [
    p.area ? `área <b>${esc(p.area)}</b>` : '',
    p.achados?.length ? p.achados.map((a) => (briefs[a] ? `<code>${esc(a)}</code> (<a href="${href(briefs[a])}">brief</a>)` : `<code>${esc(a)}</code>`)).join(', ') : '',
    p.onde ? `em ${texto(p.onde)}` : '',
    p.origem ? `de: ${texto(p.origem)}` : '',
    `desde ${esc(dataBr(p.criada))}`,
  ].filter(Boolean);
  const opcoes = p.opcoes?.length ? `<ol class="opcoes">${p.opcoes.map((o) => `<li>${texto(o)}</li>`).join('')}</ol>` : '';
  const resposta = p.resposta
    ? `<div class="resposta-dada"><b>Sua resposta</b> <span class="pequeno">(${esc(dataBr(p.resposta.quando))})</span>: ${texto(p.resposta.texto)}. <span class="pequeno">A próxima rodada lê e age.</span></div>`
    : p.padrao
      ? `<div class="pequeno">Enquanto ninguém responde: ${texto(p.padrao)}</div>`
      : '';
  const comoResponder = p.estado === 'aberta' ? `<div class="pequeno">Para responder: <code>pendencia responder ${esc(p.id)} --resposta "${p.opcoes?.length ? 'o número da opção, ou o texto' : 'sua resposta'}"</code>, ou peça ao Claude.</div>` : '';
  return `<li class="pendencia tipo-${p.tipo}">
      <div class="topo"><b class="id">${esc(p.id)}</b> <span class="chip ${p.estado === 'respondida' ? 'verde' : p.tipo === 'aviso' ? 'amarelo' : 'cinza'}">${esc(p.estado === 'respondida' ? 'respondida' : ROTULO_DO_TIPO[p.tipo])}</span> <span class="pequeno">${meta.join(' · ')}</span></div>
      <div class="oque">${texto(p.titulo)}</div>
      ${p.detalhe ? `<div class="pequeno">${texto(p.detalhe)}</div>` : ''}
      ${p.proposta ? `<div class="pequeno">O texto da classe proposta: <a href="${href(p.proposta.arquivo)}"><code>${esc(p.proposta.arquivo)}</code></a>. Aprovada, ela vai para <code>.ronda/catalogo/${esc(p.proposta.classe)}.md</code>, no repositório do projeto; nada sai da máquina.</div>` : ''}
      ${opcoes}
      ${resposta}
      ${comoResponder}
    </li>`;
}

/**
 * A caixa de pendências, no topo: o que espera uma decisão de quem cuida do projeto. Vazia, a seção fica sem
 * nada dentro e some (o CSS esconde a vazia).
 */
export function caixaDePendencias(lista: readonly Pendencia[], briefs: Readonly<Record<string, string>> = {}): string {
  if (!lista.length) return '<section id="pendencias" class="pendencias" aria-label="Pendências"></section>';
  const abertas = lista.filter((p) => p.estado === 'aberta');
  const respondidas = lista.filter((p) => p.estado === 'respondida');
  return `<section id="pendencias" class="pendencias" aria-label="Pendências">
    <h2>Esperando você${abertas.length ? ` (${abertas.length})` : ''}</h2>
    <p class="pequeno">A rodada não para para perguntar: faz o que pode e deixa aqui o que só você decide. Responda quando puder; a rodada seguinte lê a resposta.</p>
    ${abertas.length ? `<ul class="lista caixa">${abertas.map((p) => itemDaCaixa(p, briefs)).join('')}</ul>` : ''}
    ${respondidas.length ? `<h3>Respondidas, a próxima rodada lê (${respondidas.length})</h3>\n    <ul class="lista caixa">${respondidas.map((p) => itemDaCaixa(p, briefs)).join('')}</ul>` : ''}
  </section>`;
}

/** A linha da rodada automática no cabeçalho (só quando o perfil está no nível 4 ou já houve rodada). */
function linhaDaAgenda(s: Situacao): string {
  const nivel4 = s.perfil.estado === 'ok' && s.perfil.automacao === 4;
  if (!nivel4 && !s.ultimaAutomatica) return '';
  const agenda = s.perfil.estado === 'ok' && s.perfil.agenda;
  const onde = agenda ? `pela agenda (${esc(DESCRICAO_DA_VIA[agenda.via as ViaDaAgenda] ?? agenda.via)}, a cada ${esc(intervaloEmTexto(agenda.intervalo))})` : nivel4 ? 'sem agenda registrada ainda' : 'fora do nível 4';
  const u = s.ultimaAutomatica;
  const RESULTADO: Record<string, string> = { 'sem-mudanca': 'nada mudou', trabalhou: 'trabalhou', parou: 'parou', ocupado: 'outra inspeção estava rodando' };
  const ultima = u ? ` · última rodada em ${esc(dataBr(u.inicio))}: ${esc(RESULTADO[u.resultado] ?? u.resultado)}${u.motivo ? ` (${texto(u.motivo)})` : ''}` : ' · nenhuma rodada ainda';
  return `<p class="meta agenda">Rodada automática ${onde}${ultima}.</p>`;
}

/** O que corre agora: várias inspeções podem estar rodando ao mesmo tempo, cada uma na sua pista. */
function linhaDoAgora(s: Situacao): string {
  const a = s.agora;
  if (!a) return '';
  const partes: string[] = [];
  if (a.rodadaAutomatica) partes.push(`a rodada automática começou às ${esc(dataBr(a.rodadaAutomatica))}`);
  for (const p of a.pistas) partes.push(`pista ${p.pista}: ${esc(p.para)}${p.areas.length ? ` (${esc(p.areas.join(', '))})` : ''}, desde ${esc(dataBr(p.desde))}`);
  if (a.exclusivo) partes.push(`o exclusivo está com a pista ${a.exclusivo.pista} (${esc(a.exclusivo.para)}) até ${esc(dataBr(a.exclusivo.ate))}`);
  return `<p class="meta agora">Correndo agora: ${partes.join(' · ')}. Esta página é um retrato: as rodadas em curso entram no placar quando fecham.</p>`;
}

function linhaDaArea(a: AreaNoPainel): string {
  const situacao = a.emInspecao !== undefined
    ? `<span class="chip cinza">em inspeção agora (pista ${a.emInspecao})</span>${a.abertos ? ` <span class="chip vermelho">${plural(a.abertos, 'aberto', 'abertos')}</span>` : ''}`
    : a.abertos
    ? `<span class="chip vermelho">${plural(a.abertos, 'aberto', 'abertos')}</span>`
    : a.ultimaRodada
      ? '<span class="chip verde">nada aberto</span>'
      : '<span class="chip cinza">nunca inspecionada</span>';
  const ultima = a.ultimaRodada
    ? `${esc(dataBr(a.ultimaRodada.data))}${a.ultimaRodada.caminhoDoRelatorio ? ` · <a href="${href(a.ultimaRodada.caminhoDoRelatorio)}">relatório</a>` : ''}`
    : '<span class="destaque">nunca</span>';
  const classe = a.abertos ? 'vermelha' : a.ultimaRodada ? '' : 'nunca';
  return `<tr class="${classe}">
      <td><b>${esc(a.nome)}</b>${a.foraDoPerfil ? ' <span class="pequeno">(fora do perfil)</span>' : ''}${a.descricao ? `<div class="pequeno">${texto(a.descricao)}</div>` : ''}</td>
      <td>${situacao}</td>
      <td class="num">${a.abertos}</td>
      <td class="num">${a.fechados}</td>
      <td class="num">${a.aceitos}</td>
      <td>${ultima}</td>
    </tr>`;
}

function placar(s: Situacao): string {
  if (!s.areas.length) return '';
  return `<h2>Placar por área</h2>
  <div class="tabela"><table>
    <thead><tr><th>Área</th><th>Situação</th><th class="num">Abertos</th><th class="num">Fechados</th><th class="num">Aceitos</th><th>Última inspeção</th></tr></thead>
    <tbody>
    ${s.areas.map(linhaDaArea).join('\n    ')}
    </tbody>
  </table></div>`;
}

function linkDaClasse(a: AchadoNoPainel): string {
  const c = a.classe;
  if (!c) return '<span class="pequeno">classe ainda não registrada numa rodada</span>';
  if (c.fora !== undefined) return `fora do catálogo${c.fora ? `: ${texto(c.fora)}` : ''}`;
  const nome = texto(c.titulo ?? c.id);
  const camada = c.camada === 'projeto' ? ' <span class="pequeno">(do catálogo do projeto)</span>' : c.camada === 'ronda' ? ' <span class="pequeno">(do catálogo do Ronda)</span>' : '';
  return `${c.arquivo ? `<a href="${esc(pathToFileURL(c.arquivo).href)}">${nome}</a>` : nome}${camada}`;
}

function evidencias(a: AchadoNoPainel): string {
  const itens = a.evidencias.map((e) =>
    e.caminho
      ? `<a href="${href(e.caminho)}"><code>${esc(e.id)}</code></a> <span class="pequeno">${esc(e.papel)}</span>`
      : `<code>${esc(e.id)}</code> <span class="pequeno">${esc(e.papel)}, o arquivo não está mais na pasta</span>`,
  );
  const pasta = a.pasta ? `<a href="${href(a.pasta)}/">a pasta das evidências da área</a>` : '';
  if (!itens.length && !pasta) return '<span class="pequeno">nenhuma evidência gravada</span>';
  return [...itens, pasta].filter(Boolean).join(' · ');
}

const linkDaEvidencia = (e: EvidenciaNoPainel, rotulo = e.papel): string =>
  e.caminho ? `${esc(rotulo)} <a href="${href(e.caminho)}"><code>${esc(e.id)}</code></a>` : `${esc(rotulo)} <code>${esc(e.id)}</code> <span class="pequeno">(o arquivo não está mais na pasta)</span>`;

/** O antes e o depois do conserto: a prova do furo e a mesma requisição refeita depois, lado a lado. */
export function antesEDepois(a: AchadoNoPainel): string {
  const p = a.prova;
  if (!p) return '';
  const onde = [p.branch ? `branch <code>${esc(p.branch)}</code>` : '', p.commit ? `commit <code>${esc(p.commit)}</code>` : ''].filter(Boolean).join(', ');
  const depois = p.depois.map((e) => linkDaEvidencia(e, e.papel === 'ataque' ? 'ataque recusado' : e.papel === 'controle' ? 'controle ainda passa' : 'desfazer de quem tem direito passa'));
  const caminhos = p.caminhos.map((c) => `${texto(c.oQue)}: ${linkDaEvidencia(c, 'passa')}`);
  const registro = p.registro ? ` · <a href="${href(p.registro)}">registro da prova</a>` : '';
  return `<div class="antes-depois">
        <div><b>Antes do conserto</b> <span class="pequeno">(o furo provado)</span>: ${p.antes.map((e) => linkDaEvidencia(e)).join(' · ') || '<span class="pequeno">sem evidência</span>'}</div>
        <div><b>Depois do conserto</b> <span class="pequeno">(${esc(dataBr(p.data))}${onde ? `, ${onde}` : ''})</span>: ${depois.join(' · ')}</div>
        ${caminhos.length ? `<div class="pequeno">Caminhos legítimos que o conserto tocou: ${caminhos.join(' · ')}</div>` : ''}
        <div class="pequeno">Sem regressão: ${plural(p.regressao, 'prova protegido refeita', 'provas protegido refeitas')}${p.migrations.length ? ` · migrations novas: ${p.migrations.map((m) => `<code>${esc(m)}</code>`).join(', ')}` : ''}${registro}</div>
      </div>`;
}

function cartaoDoAchado(a: AchadoNoPainel): string {
  const perigo = a.perigo ? `<span class="chip p-${a.perigo}">perigo ${esc(DANGER_LABELS[a.perigo])}</span>` : '<span class="chip cinza">perigo não dito</span>';
  const estado = a.status === 'aberto' ? '' : ` <span class="chip ${a.status === 'fechado' ? 'verde' : a.status === 'corrigido' ? 'amarelo' : 'cinza'}">${esc(ESTADO_DO_ACHADO[a.status])}</span>`;
  const dica = a.nivel === 'provado de fora' ? 'lido sem login no projeto hospedado, só com a chave pública' : a.nivel === 'suspeita forte' ? 'o código mostra a vulnerabilidade, mas a comprovação não pôde ser feita (o motivo está na nota)' : 'controle e comprovação no Supabase local, com as contas de teste';
  const nivel = ` <span class="chip ${a.nivel === 'suspeita forte' ? 'amarelo' : 'cinza'}" title="${dica}">${esc(a.nivel)}</span>`;
  const conserto = a.conserto
    ? `<div class="conserto"><b>Conserto proposto:</b> ${texto(a.conserto.texto)}${a.conserto.deOnde === 'classe' ? ' <span class="pequeno">(o padrão da classe; o passo a passo está na página dela)</span>' : ''}</div>`
    : '<div class="conserto pequeno">O conserto está na página da classe, em "Como consertar".</div>';
  return `<li class="achado${a.perigo ? ` borda-${a.perigo}` : ''}">
      <div class="topo"><b class="id">${esc(a.id)}</b> ${perigo}${estado}${nivel} <span class="pequeno">área <b>${esc(a.area)}</b> · desde ${esc(dataBr(a.desde))}</span></div>
      <div class="oque">${a.oQueE ? texto(a.oQueE) : `<code>${esc(a.alvo)}</code>`}</div>
      ${a.onde ? `<div class="onde${a.noAr?.estado === 'vazou' ? ' no-ar' : ''}">${texto(a.onde)}</div>` : ''}
      <div class="pequeno">Onde: <code>${esc(a.alvo)}</code> · quem consegue: ${quemExplora(a.atacante)} · classe: ${linkDaClasse(a)}</div>
      ${a.prova ? antesEDepois(a) : conserto}
      ${a.status === 'aberto' ? `<div class="pequeno">${a.brief ? `Para consertar em outra sessão: <a href="${href(a.brief)}">o brief</a> (<code>.ronda/dados/${esc(a.brief)}</code>), pronto para colar.` : `Para consertar em outra sessão: <code>conserto brief ${esc(a.id)}</code> gera o brief.`}</div>` : ''}
      <div class="pequeno">Evidências: ${evidencias(a)}</div>
    </li>`;
}

const VEREDITO_DE_FORA: Record<string, string> = {
  vazou: 'a leitura sem login leu',
  'nada-lido': 'a leitura sem login não leu nada',
  recusado: 'a leitura sem login foi recusada',
  'nao-existe': 'não existe no projeto hospedado',
  inconclusivo: 'a leitura sem login não concluiu',
};

/** As suspeitas do modo rápido: o que o código aponta e ainda não tem prova. */
export function secaoDeSuspeitas(s: Situacao): string {
  const q = s.rapido;
  if (!q || !q.suspeitas.length) return '';
  const itens = q.suspeitas.map(
    (x) => `<li><span class="chip p-${x.perigo}">perigo ${esc(DANGER_LABELS[x.perigo])}</span> <span class="chip cinza">suspeita</span> <code>${esc(x.objeto)}</code> · ${esc(x.classe)}
      <div>${texto(x.motivo)}</div>
      <div class="pequeno">Onde: <code>${esc(x.onde)}</code> · como provar: ${texto(x.como_provar)}${x.deFora ? ` · última leitura de fora: ${esc(VEREDITO_DE_FORA[x.deFora] ?? x.deFora)}` : ''}</div>
    </li>`,
  );
  const ultima = q.ultimaRodada ? ` A última leitura sem login${q.host ? ` de <code>${esc(q.host)}</code>` : ''} foi em ${esc(dataBr(q.ultimaRodada.data))} (${plural(q.ultimaRodada.pedidos, 'pedido', 'pedidos')}, aprovada por ${esc(q.ultimaRodada.por)}).` : '';
  return `<h2>Suspeitas, ainda sem prova (${q.suspeitas.length})</h2>
  <p class="pequeno">O modo rápido leu o código do projeto (migrations, policies, funções, buckets, Edges) e aponta o que vale provar. Suspeita não é furo: a leitura sem login prova algumas; o resto, só o modo completo.${ultima}</p>
  <ul class="lista">${itens.join('')}</ul>`;
}

function itemFechado(a: AchadoNoPainel): string {
  return `<li><b class="id">${esc(a.id)}</b> ${a.oQueE ? texto(a.oQueE) : `<code>${esc(a.alvo)}</code>`}
      ${a.onde ? `<div class="pequeno">${texto(a.onde)}</div>` : ''}
      <div class="pequeno">área <b>${esc(a.area)}</b> · <code>${esc(a.alvo)}</code> · ${a.status === 'fechado' ? `fechado pelo reteste em ${esc(dataBr(a.desde))}` : `aceito em ${esc(dataBr(a.desde))}${a.motivo ? `: ${texto(a.motivo)}` : ''}`} · ${evidencias(a)}</div>
      ${antesEDepois(a)}
    </li>`;
}

const CSS = `
  :root {
    --fundo: #f6f7f9; --cartao: #ffffff; --texto: #1b1f24; --apagado: #5b6470; --borda: #dfe3e8; --link: #2f5bd3;
    --cinza-f: #eceef1; --cinza-t: #4a525c; --verde-f: #e2f4e8; --verde-t: #1d6b3a; --vermelho-f: #fde6e4; --vermelho-t: #a3261b;
    --amarelo-f: #fdf1d8; --amarelo-t: #8a5a00; --aviso-borda: #e9c46a; --codigo: #f0f2f5;
    --critico: #d03b3b; --alto: #ec835a; --medio: #fab219; --baixo: #8b95a1;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --fundo: #111418; --cartao: #1a1e24; --texto: #e6e9ed; --apagado: #9aa3ae; --borda: #2c323a; --link: #7b9cf0;
      --cinza-f: #2a3038; --cinza-t: #b8c0ca; --verde-f: #16321f; --verde-t: #7fd39b; --vermelho-f: #3d1a17; --vermelho-t: #f2958b;
      --amarelo-f: #3a2c10; --amarelo-t: #f0c766; --aviso-borda: #7a5a1a; --codigo: #232830;
    }
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--fundo); color: var(--texto); font: 15px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  main { max-width: 1040px; margin: 0 auto; padding: 24px 16px 48px; }
  h1 { font-size: 22px; margin: 0 0 4px; }
  h2 { font-size: 18px; margin: 32px 0 10px; }
  a { color: var(--link); }
  code { font-family: ui-monospace, "Cascadia Code", Consolas, monospace; font-size: 13px; background: var(--codigo); border-radius: 4px; padding: 0 4px; overflow-wrap: anywhere; }
  .pequeno, .meta { color: var(--apagado); font-size: 13px; }
  .meta { margin: 0 0 16px; }
  .pendencias:empty { display: none; }
  .pendencias { background: var(--amarelo-f); border: 1px solid var(--aviso-borda); border-radius: 12px; padding: 4px 16px 14px; margin: 8px 0 16px; }
  .pendencias h2 { margin: 12px 0 4px; } .pendencias h3 { font-size: 15px; margin: 14px 0 6px; }
  .pendencias > p { margin: 0 0 10px; }
  ul.caixa > li { display: grid; gap: 4px; }
  .pendencia .topo { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .pendencia .oque { font-weight: 600; overflow-wrap: anywhere; }
  .pendencia ol.opcoes { margin: 2px 0; padding-left: 22px; }
  .resposta-dada { background: var(--verde-f); border-radius: 8px; padding: 4px 10px; font-size: 14px; }
  .meta.agenda { margin-top: -10px; }
  .resposta { border-radius: 12px; padding: 16px 20px; margin: 8px 0 12px; border: 1px solid var(--borda); background: var(--cartao); }
  .resposta .titulo { font-size: 22px; font-weight: 700; line-height: 1.3; }
  .resposta p { margin: 6px 0 0; }
  .resposta.perigo { background: var(--vermelho-f); border-color: transparent; } .resposta.perigo .titulo { color: var(--vermelho-t); }
  .resposta.atencao { background: var(--amarelo-f); border-color: transparent; } .resposta.atencao .titulo { color: var(--amarelo-t); }
  .resposta.ok { background: var(--verde-f); border-color: transparent; } .resposta.ok .titulo { color: var(--verde-t); }
  .numeros { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 10px; margin: 12px 0; }
  .numero { background: var(--cartao); border: 1px solid var(--borda); border-radius: 10px; padding: 10px 14px; }
  .numero b { display: block; font-size: 24px; line-height: 1.2; }
  .numero span { color: var(--apagado); font-size: 13px; }
  .numero.n-critico { box-shadow: inset 4px 0 0 var(--critico); } .numero.n-alto { box-shadow: inset 4px 0 0 var(--alto); }
  .numero.n-medio { box-shadow: inset 4px 0 0 var(--medio); } .numero.n-baixo { box-shadow: inset 4px 0 0 var(--baixo); }
  .numero.n-critico b { color: var(--vermelho-t); }
  .aviso { background: var(--amarelo-f); border: 1px solid var(--aviso-borda); border-radius: 10px; padding: 10px 14px; margin: 10px 0; }
  .aviso ul { margin: 6px 0 0; padding-left: 20px; }
  .chip { display: inline-block; white-space: nowrap; border-radius: 999px; padding: 1px 10px; font-size: 12px; font-weight: 600; }
  .chip.cinza { background: var(--cinza-f); color: var(--cinza-t); } .chip.verde { background: var(--verde-f); color: var(--verde-t); }
  .chip.vermelho { background: var(--vermelho-f); color: var(--vermelho-t); } .chip.amarelo { background: var(--amarelo-f); color: var(--amarelo-t); }
  .p-critico { background: var(--critico); color: #fff; } .p-alto { background: var(--alto); color: #1b1f24; }
  .p-medio { background: var(--medio); color: #1b1f24; } .p-baixo { background: var(--cinza-f); color: var(--cinza-t); }
  .tabela { overflow-x: auto; background: var(--cartao); border: 1px solid var(--borda); border-radius: 10px; }
  table { border-collapse: collapse; width: 100%; font-size: 14px; }
  th { text-align: left; color: var(--apagado); font-weight: 600; font-size: 13px; padding: 8px 12px; }
  td { padding: 8px 12px; border-top: 1px solid var(--borda); vertical-align: top; }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  tr.vermelha td:first-child { box-shadow: inset 4px 0 0 var(--vermelho-t); }
  tr.nunca td:first-child { box-shadow: inset 4px 0 0 var(--amarelo-t); }
  tr.nunca { background: var(--amarelo-f); }
  .destaque { color: var(--amarelo-t); font-weight: 700; }
  ul.achados, ul.lista { list-style: none; padding: 0; margin: 0; display: grid; gap: 10px; }
  .achado { background: var(--cartao); border: 1px solid var(--borda); border-radius: 10px; padding: 12px 16px; display: grid; gap: 4px; }
  .achado.borda-critico { box-shadow: inset 4px 0 0 var(--critico); } .achado.borda-alto { box-shadow: inset 4px 0 0 var(--alto); }
  .achado.borda-medio { box-shadow: inset 4px 0 0 var(--medio); } .achado.borda-baixo { box-shadow: inset 4px 0 0 var(--baixo); }
  .achado .topo { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .achado .oque { font-size: 15px; overflow-wrap: anywhere; }
  .conserto { background: var(--fundo); border-radius: 8px; padding: 6px 10px; font-size: 14px; overflow-wrap: anywhere; }
  .antes-depois { background: var(--fundo); border-radius: 8px; padding: 6px 10px; font-size: 14px; display: grid; gap: 2px; overflow-wrap: anywhere; margin-top: 4px; }
  .onde { font-size: 14px; font-weight: 600; }
  .onde.no-ar { color: var(--vermelho-t); }
  .id { font-family: ui-monospace, "Cascadia Code", Consolas, monospace; }
  ul.lista > li { background: var(--cartao); border: 1px solid var(--borda); border-radius: 10px; padding: 8px 14px; overflow-wrap: anywhere; }
  footer { margin-top: 40px; }
`;

/** A página inteira. Recusa gerar se, depois da limpeza, ainda sobrar um token no texto. */
export function paginaDaSituacao(s: Situacao, versao = ''): string {
  const r = resposta(s);
  const porPerigo = abertosPorPerigo(s);
  const abertos = s.achados.filter((a) => a.status === 'aberto');
  const corrigidos = s.achados.filter((a) => a.status === 'corrigido');
  const aceitos = s.achados.filter((a) => a.status === 'aceito');
  const noAr = s.achados.filter(aindaNoAr);
  const fechados = s.achados.filter((a) => a.status === 'fechado' && !aindaNoAr(a)).sort((a, b) => b.desde.localeCompare(a.desde));
  const lab = s.laboratorio;
  const linhaDoLab = lab ? ` · laboratório do ar: ${lab.commit ? `de pé no commit <code>${esc(lab.commit)}</code>${lab.origem ? ` (${esc(lab.origem)})` : ''}` : 'parado'}` : '';
  const nunca = s.areas.filter((a) => !a.ultimaRodada && !a.foraDoPerfil).length;
  const numero = (n: number, rotulo: string, classe = '') => `<div class="numero${classe ? ` ${classe}` : ''}"><b>${n}</b><span>${esc(rotulo)}</span></div>`;
  const numeros = temDados(s) || s.areas.length
    ? `<div class="numeros">
    ${['critico', 'alto', 'medio', 'baixo']
      .map((p) => numero(porPerigo.find((x) => x.perigo === p)?.n ?? 0, `abertos, perigo ${DANGER_LABELS[p as Danger]}`, `n-${p}`))
      .join('\n    ')}
    ${numero(fechados.length, 'fechados')}
    ${s.areas.length ? numero(nunca, nunca === 1 ? 'área nunca inspecionada' : 'áreas nunca inspecionadas') : ''}
  </div>`
    : '';
  const nomeDoProjeto = s.projeto.split(/[\\/]/).filter(Boolean).at(-1) ?? s.projeto;

  const html = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; script-src 'none'">
<title>Ronda: situação de ${esc(nomeDoProjeto)}</title>
<style>${CSS}</style>
</head>
<body>
<main>
  <h1>Segurança de ${esc(nomeDoProjeto)}</h1>
  <p class="meta">Gerado em ${esc(dataBr(s.geradoEm.toISOString()))}${s.perfil.estado === 'ok' ? ` · ${plural(s.areas.filter((a) => !a.foraDoPerfil).length, 'área', 'áreas')} no perfil` : ''} · ${plural(s.rodadas, 'inspeção registrada', 'inspeções registradas')}${linhaDoLab} · página local, não se publica (mostra furos abertos).</p>
  ${linhaDaAgenda(s)}
  ${linhaDoAgora(s)}
  ${caixaDePendencias(s.pendencias, s.briefs)}
  <div class="resposta ${r.tom}"><div class="titulo">${esc(r.titulo)}</div><p>${esc(r.detalhe)}</p></div>
  ${numeros}
  ${avisos(s)}
  ${placar(s)}
  ${abertos.length ? `<h2>Furos abertos (${abertos.length}), do mais perigoso ao menos</h2>\n  <ul class="achados">${abertos.map(cartaoDoAchado).join('')}</ul>` : ''}
  ${noAr.length ? `<h2>Fechados no código, ainda no ar (${noAr.length})</h2>
  <p class="pequeno">O conserto já está na base, mas o laboratório do ar (uma cópia local do código que está publicado, com dados de teste) ainda prova o furo: ele sai do ar quando o conserto for publicado.</p>
  <ul class="achados">${noAr.map(cartaoDoAchado).join('')}</ul>` : ''}
  ${corrigidos.length ? `<h2>Corrigidos numa branch, esperando entrar no ar (${corrigidos.length})</h2>\n  <p class="pequeno">O conserto foi aplicado no ambiente local e provado: o mesmo ataque agora é recusado e quem tem direito continua conseguindo. Ainda não está no ar: o achado fecha no reteste depois que a branch for mesclada.</p>\n  <ul class="achados">${corrigidos.map(cartaoDoAchado).join('')}</ul>` : ''}
  ${aceitos.length ? `<h2>Aceitos de propósito (${aceitos.length})</h2>\n  <p class="pequeno">Continuam abertos, por decisão de quem cuida do projeto, com o motivo.</p>\n  <ul class="lista">${aceitos.map(itemFechado).join('')}</ul>` : ''}
  ${secaoDeSuspeitas(s)}
  ${fechados.length ? `<h2>Já fechados (${fechados.length})</h2>\n  <p class="pequeno">O mesmo ataque foi repetido depois do conserto e agora é recusado.</p>\n  <ul class="lista">${fechados.map(itemFechado).join('')}</ul>` : ''}
  <footer class="pequeno">
    <p><b>Como ler.</b> Um <b>achado</b> é um furo que o Ronda provou no ambiente local: quem tem direito ao dado conseguiu (o controle) e quem não tem também conseguiu (o ataque). Cada um guarda as duas requisições como evidência, sem senha nem token. <b>Fechado</b> é quando o mesmo ataque, refeito depois do conserto, é recusado. Cada achado diz até onde foi provado: <b>provado de fora</b> (lido sem login no projeto hospedado, só com a chave pública do site) ou <b>provado completo</b> (controle e ataque no Supabase local, com as contas de teste); a <b>suspeita</b> é só o que o código aponta.${s.laboratorio ? ' <b>No ar</b> é o que o laboratório do ar provou: o mesmo ataque, contra uma cópia local do código que está publicado (nunca contra a produção).' : ''}</p>
    <p>Para atualizar esta página: <code>situacao --abrir</code>.${versao ? ` ${esc(versao)}.` : ''}</p>
  </footer>
</main>
</body>
</html>
`;
  if (hasToken(html)) throw new Error('a página da situação ainda tinha um token depois da limpeza; não foi gravada.');
  return html;
}
