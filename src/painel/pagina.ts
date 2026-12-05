// A página da situação: um HTML só, com o CSS dentro, sem script e sem nada da internet (a CSP não deixa
// carregar nem rodar nada). Fica em .ronda/dados/situacao.html, fora do git do projeto, porque mostra
// vulnerabilidades abertas.
//
// O desenho: no topo, "Segurança do sistema" e, no canto, o selo do nível do Ronda (1, a leitura do código; 2, a
// comprovação), que abre o modal do nível; depois, os totais das vulnerabilidades abertas por gravidade e quantas
// áreas já foram inspecionadas. Em "Áreas do sistema", uma área por bloco (primeiro o peso das vulnerabilidades,
// depois o das suspeitas), com o status (que não depende do nível) e as contagens no resumo; dentro, as
// vulnerabilidades por gravidade, cada uma em duas camadas: a de quem não é técnico (Descrição, Risco, Como
// corrigir) e, fechada, a técnica (objetos, causa, comprovação, a requisição para reproduzir com as chaves como
// variáveis e a resposta mascarada); depois, as suspeitas, com o que falta para comprovar.
//
// Vulnerabilidade é o que foi confirmado (pela leitura do código, ou por teste); a suspeita forte fica nas suspeitas
// e não entra nos totais; o ponto ainda não analisado só aparece como contagem na área. Tudo o que vem dos dados passa por `texto()`: tira token e senha (a mesma
// limpeza das evidências) e escapa o HTML. A página nunca leva corpo de resposta: só a forma mascarada.
import { pathToFileURL } from 'node:url';
import { DANGERS, type Danger } from '../achados.ts';
import { hasToken, redact } from '../evidencia.ts';
import { ROTULO_DO_TIPO, type Pendencia } from '../pendencias.ts';
import { DESCRICAO_DA_VIA, intervaloEmTexto, type ViaDaAgenda } from '../perfil-projeto.ts';
import { abertosPorPerigo, aindaNoAr, ehSuspeita, temDados, type AchadoNoPainel, type AreaNoPainel, type EvidenciaNoPainel, type Situacao } from './dados.ts';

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

/** Só o dia: 02/12/2026. */
const dia = (iso: string) => dataBr(iso.slice(0, 10));

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** A gravidade, no feminino (é a da vulnerabilidade). "sem" é a que ninguém disse. */
type Gravidade = Danger | 'sem';
const GRAVIDADE: Record<Gravidade, { nome: string; um: string; varios: string; grupo: string }> = {
  critico: { nome: 'Crítica', um: 'crítica', varios: 'críticas', grupo: 'Vulnerabilidades críticas' },
  alto: { nome: 'Alta', um: 'alta', varios: 'altas', grupo: 'Vulnerabilidades altas' },
  medio: { nome: 'Média', um: 'média', varios: 'médias', grupo: 'Vulnerabilidades médias' },
  baixo: { nome: 'Baixa', um: 'baixa', varios: 'baixas', grupo: 'Vulnerabilidades baixas' },
  sem: { nome: 'Sem gravidade', um: 'sem gravidade definida', varios: 'sem gravidade definida', grupo: 'Vulnerabilidades sem gravidade definida' },
};
const ORDEM_DA_GRAVIDADE: Gravidade[] = [...DANGERS, 'sem'];

const vulnerabilidades = (n: number) => plural(n, 'vulnerabilidade', 'vulnerabilidades');
const vulnerabilidadesAbertas = (n: number) => plural(n, 'vulnerabilidade aberta', 'vulnerabilidades abertas');
const pontosSuspeitos = (n: number) => plural(n, 'ponto suspeito no código, ainda não verificado', 'pontos suspeitos no código, ainda não verificados');

/** "1 crítica, 2 altas e 1 média". */
function listaPorGravidade(partes: Array<{ perigo: Gravidade; n: number }>): string {
  const t = partes.map((x) => `${x.n} ${x.n === 1 ? GRAVIDADE[x.perigo].um : GRAVIDADE[x.perigo].varios}`);
  return t.length > 1 ? `${t.slice(0, -1).join(', ')} e ${t.at(-1)}` : (t[0] ?? '');
}

/** As áreas que contam no "N de M": as do mapa (ou do perfil), não as que só aparecem nos dados. */
const areasContadas = (s: Situacao) => s.areas.filter((a) => !a.foraDoPerfil);
const jaInspecionada = (a: AreaNoPainel) => a.estado === 'inspecionada' || a.estado === 'olhada-pelo-codigo';

type Tom = 'perigo' | 'atencao' | 'ok' | 'neutro';

/** A frase do topo: "estou seguro?". */
export function resposta(s: Situacao): { tom: Tom; titulo: string; detalhe: string } {
  const contadas = areasContadas(s);
  const feitas = contadas.filter(jaInspecionada);
  const faltam = contadas.length - feitas.length;
  const porPerigo = abertosPorPerigo(s);
  const abertos = porPerigo.reduce((n, x) => n + x.n, 0);
  const faltaReteste = s.achados.filter((a) => a.status === 'corrigido' && !a.publicacao).length;
  const aguardando = s.achados.filter((a) => a.publicacao?.estado === 'aguardando').length;
  const soNoAr = s.achados.filter(aindaNoAr).length;
  const pontos = s.areas.reduce((n, a) => n + a.pontosSuspeitos, 0);
  const faltamTxt = faltam ? ` ${plural(faltam, 'área ainda não foi inspecionada', 'áreas ainda não foram inspecionadas')}.` : '';
  const pontosTxt = pontos ? ` Há ${pontosSuspeitos(pontos)}: só contam como vulnerabilidade depois de comprovados.` : '';
  const fortes = s.achados.filter((a) => a.exposto && ehSuspeita(a)).length;
  const fortesTxt = fortes ? ` Há ${plural(fortes, 'suspeita', 'suspeitas')} que o código indica e que ${fortes === 1 ? 'espera' : 'esperam'} a comprovação: não ${fortes === 1 ? 'entra' : 'entram'} na contagem.` : '';

  if (abertos > 0) {
    const grave = porPerigo.some((x) => x.perigo === 'critico' || x.perigo === 'alto');
    return {
      tom: grave ? 'perigo' : 'atencao',
      titulo: `Não. ${abertos === 1 ? 'Há 1 vulnerabilidade aberta' : `Há ${abertos} vulnerabilidades abertas`}: ${listaPorGravidade(porPerigo)}.`,
      detalhe: `${aguardando ? `${plural(aguardando, 'já está corrigida no código e aguarda', 'já estão corrigidas no código e aguardam')} a publicação: enquanto não for ao ar, ${aguardando === 1 ? 'continua aberta' : 'continuam abertas'}. ` : ''}${soNoAr ? `${plural(soNoAr, 'já está corrigida no código, mas ainda está no ar', 'já estão corrigidas no código, mas ainda estão no ar')}: falta publicar. ` : ''}${faltaReteste ? `${plural(faltaReteste, 'já tem a correção comprovada numa branch e espera', 'já têm a correção comprovada numa branch e esperam')} entrar no ar. ` : ''}Comece pela área do topo: cada vulnerabilidade traz como corrigir.${fortesTxt}${faltamTxt}${pontosTxt}`,
    };
  }
  if (fortes) {
    return { tom: 'atencao', titulo: 'Ainda não dá para dizer que está tudo certo.', detalhe: `Nenhuma vulnerabilidade confirmada.${fortesTxt}${faltamTxt}${pontosTxt}` };
  }
  if (!feitas.length) {
    if (pontos) return { tom: 'atencao', titulo: 'Ainda não dá para dizer que está tudo certo.', detalhe: `Nenhuma área foi inspecionada ainda.${pontosTxt}` };
    if (!s.mapa && s.perfil.estado !== 'ok') {
      return { tom: 'neutro', titulo: 'Ainda não dá para dizer.', detalhe: 'O Ronda ainda não conhece este projeto. Peça ao Claude "/ronda": ele lê o projeto e propõe o mapa das áreas.' };
    }
    return { tom: 'neutro', titulo: 'Ainda não dá para dizer.', detalhe: 'Nenhuma área foi inspecionada ainda. Peça ao Claude para inspecionar uma área com o Ronda.' };
  }
  if (faltam || pontos) {
    return {
      tom: 'atencao',
      titulo: `Nenhuma vulnerabilidade aberta ${feitas.length === 1 ? 'na área inspecionada' : `nas ${feitas.length} áreas inspecionadas`}.`,
      detalhe: `Mas ainda não dá para dizer do resto:${faltamTxt}${pontosTxt}`,
    };
  }
  const datas = feitas.map((a) => a.ultimaRodada?.data ?? a.olhada?.fim ?? '').filter(Boolean).sort();
  const soPeloCodigo = s.nivel.n === 1 ? feitas.filter((a) => a.estado === 'olhada-pelo-codigo').length : 0;
  return {
    tom: 'ok',
    titulo: 'Sim, até onde o Ronda olhou.',
    detalhe: `Nenhuma vulnerabilidade aberta ${feitas.length === 1 ? 'na área' : `nas ${feitas.length} áreas`}.${datas.length ? ` A última inspeção foi em ${dia(datas.at(-1)!)}; o que mudou no código depois dela ainda não foi olhado.` : ''}${soPeloCodigo ? ` ${plural(soPeloCodigo, 'área foi olhada só pela leitura do código', 'áreas foram olhadas só pela leitura do código')}: o nível 2 comprova o que depende do sistema no ar e do login.` : ''}`,
  };
}

function avisos(s: Situacao): string {
  const out: string[] = [];
  const aviso = (titulo: string, corpo: string) => `<div class="aviso"><b>${titulo}</b> ${corpo}</div>`;
  if (s.mapa?.erro) {
    out.push(aviso('O mapa das áreas tem problemas.', `${texto(s.mapa.erro)} Peça ao Claude "/ronda" para refazer o mapa.`));
  } else if (!s.mapa) {
    out.push(aviso('Ainda não há o mapa das áreas.', 'No primeiro uso, o Ronda lê o projeto e propõe as áreas do sistema, com os nomes das telas e módulos, para você aprovar. Peça ao Claude "/ronda".'));
  } else if (!s.mapa.aprovado) {
    out.push(aviso('O mapa das áreas espera a sua aprovação.', 'Nenhuma área é inspecionada antes disso. Peça ao Claude para mostrar o mapa: você pode renomear, juntar ou dividir áreas.'));
  }
  const velhas = s.areas.filter((a) => a.desatualizada?.length);
  if (velhas.length) {
    out.push(
      aviso(
        'O que está no ar mudou desde a última inspeção.',
        `${s.ar?.anterior && s.ar.curto ? `A versão no ar passou de <code>${esc(s.ar.anterior)}</code> para <code>${esc(s.ar.curto)}</code>. ` : ''}${plural(velhas.length, 'área teve o código mudado e está marcada como desatualizada', 'áreas tiveram o código mudado e estão marcadas como desatualizadas')}: ${velhas.map((a) => texto(a.titulo)).join(', ')}. Peça ao Claude para inspecioná-${velhas.length === 1 ? 'la' : 'las'} de novo.`,
      ),
    );
  }
  if (s.ar?.migrationsForaDoAr?.length) {
    const m = s.ar.migrationsForaDoAr;
    out.push(aviso(`${plural(m.length, 'mudança no banco da branch de produção ainda não foi aplicada', 'mudanças no banco da branch de produção ainda não foram aplicadas')} no projeto no ar.`, `O código da branch ${esc(s.ar.branch ?? '')} tem ${m.length === 1 ? 'a migration' : 'as migrations'} ${m.slice(0, 6).map((x) => `<code>${esc(x)}</code>`).join(', ')}${m.length > 6 ? ', ...' : ''}, que o Supabase do ar ainda não tem (o Supabase CLI ligado ao projeto disse). Enquanto não forem aplicadas, o banco no ar está atrás do código.`));
  }
  if (s.perfil.estado === 'invalido') {
    out.push(
      `<div class="aviso"><b>O perfil do projeto tem problemas.</b> As áreas abaixo vêm do mapa e dos dados. Para ver o que corrigir: <code>perfil conferir</code>.<ul class="pequeno">${s.perfil.problemas
        .slice(0, 8)
        .map((p) => `<li>${texto(p)}</li>`)
        .join('')}</ul></div>`,
    );
  }
  if (!temDados(s) && s.perfil.estado === 'ok' && !s.mapa) {
    out.push(aviso('Ainda não há inspeção.', 'Quando o Claude inspecionar uma área com o Ronda, as vulnerabilidades aparecem aqui.'));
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
  return `<p class="meta agora">Correndo agora: ${partes.join(' · ')}. Esta página é um retrato: as inspeções em curso entram nas áreas quando fecham.</p>`;
}

function linkDaClasse(a: AchadoNoPainel): string {
  const c = a.classe;
  if (!c) return '';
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
  return [...itens, pasta].filter(Boolean).join(' · ');
}

const linkDaEvidencia = (e: EvidenciaNoPainel, rotulo = e.papel): string =>
  e.caminho ? `${esc(rotulo)} <a href="${href(e.caminho)}"><code>${esc(e.id)}</code></a>` : `${esc(rotulo)} <code>${esc(e.id)}</code> <span class="pequeno">(o arquivo não está mais na pasta)</span>`;

/** O antes e o depois da correção: a prova da vulnerabilidade e a mesma requisição refeita depois. */
export function antesEDepois(a: AchadoNoPainel): string {
  const p = a.prova;
  if (!p) return '';
  const onde = [p.branch ? `branch <code>${esc(p.branch)}</code>` : '', p.commit ? `commit <code>${esc(p.commit)}</code>` : ''].filter(Boolean).join(', ');
  const depois = p.depois.map((e) => linkDaEvidencia(e, e.papel === 'ataque' ? 'ataque recusado' : e.papel === 'controle' ? 'controle ainda passa' : 'desfazer de quem tem direito passa'));
  const caminhos = p.caminhos.map((c) => `${texto(c.oQue)}: ${linkDaEvidencia(c, 'passa')}`);
  const registro = p.registro ? ` · <a href="${href(p.registro)}">registro da prova</a>` : '';
  return `<div class="antes-depois">
        <div><b>Antes da correção</b> <span class="pequeno">(a vulnerabilidade comprovada)</span>: ${p.antes.map((e) => linkDaEvidencia(e)).join(' · ') || '<span class="pequeno">sem evidência</span>'}</div>
        <div><b>Depois da correção</b> <span class="pequeno">(${esc(dataBr(p.data))}${onde ? `, ${onde}` : ''})</span>: ${depois.join(' · ')}</div>
        ${caminhos.length ? `<div class="pequeno">Caminhos legítimos que a correção tocou: ${caminhos.join(' · ')}</div>` : ''}
        <div class="pequeno">Sem regressão: ${plural(p.regressao, 'prova de proteção refeita', 'provas de proteção refeitas')}${p.migrations.length ? ` · migrations novas: ${p.migrations.map((m) => `<code>${esc(m)}</code>`).join(', ')}` : ''}${registro}</div>
      </div>`;
}

/** O estado da vulnerabilidade, só quando não está simplesmente aberta (o painel nunca escreve "Aberta"). */
function estadoDaVulnerabilidade(a: AchadoNoPainel): string {
  if (a.publicacao?.estado === 'aguardando') return 'Corrigida no código, aguardando publicação';
  if (a.publicacao?.estado === 'publicada' && !a.exposto) return a.status !== 'fechado' && a.nivel === 'provado de fora' ? 'Corrigida; o reteste no ar confirma' : 'Corrigida';
  if (aindaNoAr(a)) return 'Corrigida no código, ainda no ar';
  if (a.status === 'corrigido') return 'Corrigida numa branch, falta publicar';
  if (a.status === 'fechado') return 'Corrigida';
  if (a.status === 'aceito') return 'Aceita de propósito';
  return '';
}

const selo = (g: Gravidade) => `<span class="selo s-${g}">${esc(GRAVIDADE[g].nome)}</span>`;

/** Como a vulnerabilidade foi confirmada: pela leitura do código, ou por teste (de fora ou com as contas de teste). */
const comoFoiConfirmada = (a: AchadoNoPainel) => (a.nivel === 'confirmada pelo código' ? 'confirmada pela leitura do código' : 'comprovada por teste');

/** A caixa "Peça ao Claude Code", com a frase para copiar (selecionável; a página não tem script). */
const pedido = (frase: string, classe = '') => `<div class="pedido${classe ? ` ${classe}` : ''}"><b>Peça ao Claude Code</b><span class="frase">“${esc(frase)}”</span></div>`;

function vulnerabilidade(a: AchadoNoPainel): string {
  const g: Gravidade = a.perigo ?? 'sem';
  const estado = estadoDaVulnerabilidade(a);
  const corrigir = a.corrigir
    ? texto(a.corrigir)
    : 'A correção ainda não foi descrita. Peça ao Claude para propor a correção desta vulnerabilidade.';
  const classe = linkDaClasse(a);
  const ev = evidencias(a);
  const r = a.reproduzir;
  const brief =
    a.status === 'aberto'
      ? `<div class="pequeno">Para corrigir em outra sessão: ${a.brief ? `<a href="${href(a.brief)}">o brief</a> (<code>.ronda/dados/${esc(a.brief)}</code>), pronto para colar.` : `<code>conserto brief ${esc(a.id)}</code> gera o brief.`}</div>`
      : '';
  return `<details class="vuln">
          <summary>${selo(g)}<span class="titulo">${texto(a.titulo)}</span><span class="como">${esc(comoFoiConfirmada(a))}</span>${estado ? `<span class="estado">· ${esc(estado)}</span>` : ''}<span class="fid">${esc(a.id)}</span></summary>
          <div class="corpo">
            <div><div class="rotulo">Descrição</div><div>${texto(a.descricao)}</div></div>
            <div><div class="rotulo">Risco</div><div>${texto(a.risco)}</div></div>
            <div><div class="rotulo">Como corrigir</div><div>${corrigir}</div></div>
            ${a.onde ? `<div class="onde${a.noAr?.estado === 'vazou' ? ' no-ar' : ''}">${texto(a.onde)}</div>` : ''}
            <details class="tecnico">
              <summary>Detalhes técnicos</summary>
              <div class="tecnico-corpo">
                <div><b>Objetos envolvidos:</b> ${a.objetos.map((o) => `<code>${texto(o)}</code>`).join(' ')}</div>
                ${a.causa ? `<div><b>Causa:</b> ${texto(a.causa)}</div>` : ''}
                <div><b>Comprovação:</b> ${texto(a.comprovacao)}</div>
                ${classe ? `<div><b>Classe:</b> ${classe}</div>` : ''}
                ${
                  r
                    ? `<div><div class="rotulo">Requisição para reproduzir</div><pre>${esc(redact(r.curl))}</pre><div class="pequeno">Resposta obtida: ${texto(r.resposta)}. As chaves aparecem como variáveis (<code>$ANON_KEY</code>, <code>$TOKEN_...</code>); o painel nunca exibe o valor delas.</div></div>`
                    : ''
                }
                ${antesEDepois(a)}
                ${brief}
                ${ev ? `<div class="pequeno">Evidências: ${ev}</div>` : ''}
              </div>
            </details>
          </div>
        </details>`;
}

/** A frase do nível 2, a mesma do selo do nível. */
export const PEDIDO_DO_NIVEL_2 = 'Ronda, quero ativar o nível 2 (comprovação). Me diga o que preciso fornecer e me ajude a configurar.';

/** O que falta para comprovar a suspeita: a leitura sem login, ou o teste com uma conta de teste. */
const FALTA_PARA_COMPROVAR = {
  semLogin: 'Uma consulta ao sistema no ar, sem login, do jeito que qualquer pessoa da internet faria. Faz parte do nível 2 e só precisa do endereço do projeto e da chave pública.',
  comLogin: 'Um teste entrando com uma conta de teste, porque o problema só aparece com login. Faz parte do nível 2, com uma cópia local do sistema ou uma conta de teste.',
};

/** A suspeita (a suspeita forte do achado): o que a leitura do código indica e ainda precisa ser comprovado. */
function suspeita(a: AchadoNoPainel, area: AreaNoPainel, nivel: 1 | 2): string {
  const g: Gravidade = a.perigo ?? 'sem';
  const s = a.suspeita;
  const porque = `${texto(a.descricao)}${s?.semComprovacao ? ` A comprovação foi tentada e não pôde ser feita (${texto(s.semComprovacao)}).` : ''}`;
  const falta = a.atacante === 'sem-login' ? FALTA_PARA_COMPROVAR.semLogin : FALTA_PARA_COMPROVAR.comLogin;
  const frase = nivel === 1 ? PEDIDO_DO_NIVEL_2 : `Ronda, comprove a suspeita ${a.id} da área ${area.titulo}.`;
  // No nível 1, falta o nível 2; já no nível 2, falta o teste (sem login, ou com uma conta de teste).
  const requer = nivel === 1 ? 'requer nível 2' : a.atacante === 'sem-login' ? 'requer teste sem login' : 'requer teste com login';
  return `<details class="susp">
          <summary><span class="selo-susp">Suspeita</span><span class="titulo">${texto(a.titulo)}</span><span class="prov">gravidade provável: ${esc(GRAVIDADE[g].um)}</span><span class="req">${requer}</span><span class="fid">${esc(a.id)}</span></summary>
          <div class="corpo">
            <div><div class="rotulo">Por que é suspeita</div><div>${porque}</div></div>
            <div><div class="rotulo">O que falta para comprovar</div><div>${esc(falta)}</div></div>
            ${pedido(frase)}
            <details class="tecnico">
              <summary>Detalhes técnicos</summary>
              <div class="tecnico-corpo">
                <div><b>Objetos envolvidos:</b> ${a.objetos.map((o) => `<code>${texto(o)}</code>`).join(' ')}</div>
                ${s?.mostra ? `<div><b>O que o código mostra:</b> ${texto(s.mostra)}.</div>` : ''}
                ${a.causa ? `<div><b>Causa:</b> ${texto(a.causa)}</div>` : ''}
                <div><b>Se for confirmada, o risco:</b> ${texto(a.risco)}</div>
                ${a.corrigir ? `<div><b>E como corrigir:</b> ${texto(a.corrigir)}</div>` : ''}
                <div><b>Comprovação:</b> ${texto(a.comprovacao)}</div>
              </div>
            </details>
          </div>
        </details>`;
}

type StatusDaArea = 'vulneravel' | 'suspeitas' | 'limpa' | 'andamento' | 'nunca';
const STATUS_DA_AREA: Record<StatusDaArea, string> = {
  vulneravel: 'Vulnerável',
  suspeitas: 'Com suspeitas',
  limpa: 'Sem vulnerabilidades',
  andamento: 'Em inspeção',
  nunca: 'Não inspecionada',
};

/** O que a área tem, separado: as vulnerabilidades (confirmadas ou comprovadas) e as suspeitas. */
function oQueAAreaTem(a: AreaNoPainel, achados: readonly AchadoNoPainel[]) {
  const daArea = achados.filter((x) => x.areaNoPainel === a.nome);
  const confirmadas = daArea.filter((x) => x.exposto && !ehSuspeita(x));
  const suspeitas = daArea.filter((x) => x.exposto && ehSuspeita(x));
  return { daArea, confirmadas, suspeitas };
}

/** O status da área não depende do nível: o que ela tem e se já foi olhada. */
export function statusDaArea(a: Pick<AreaNoPainel, 'estado'>, confirmadas: number, suspeitas: number): StatusDaArea {
  if (confirmadas) return 'vulneravel';
  if (a.estado === 'em-inspecao') return 'andamento';
  if (a.estado === 'nao-inspecionada') return suspeitas ? 'suspeitas' : 'nunca';
  return suspeitas ? 'suspeitas' : 'limpa';
}

const PESO: Record<Gravidade, number> = { critico: 1000, alto: 100, medio: 10, baixo: 1, sem: 1 };
const peso = (xs: readonly AchadoNoPainel[]) => xs.reduce((t, x) => t + PESO[x.perigo ?? 'sem'], 0);
const ORDEM_DO_STATUS: Record<StatusDaArea, number> = { vulneravel: 2, suspeitas: 2, limpa: 2, andamento: 1, nunca: 0 };

/** O rodapé do resumo da área: quando foi olhada, em que pé está, ou quantos pontos esperam análise. */
function rodapeDaArea(a: AreaNoPainel): string {
  if (a.estado === 'em-inspecao') return a.emInspecao !== undefined ? `em inspeção agora (pista ${a.emInspecao})` : a.olhada ? `em inspeção desde ${dia(a.olhada.inicio)}` : 'em inspeção';
  if (a.estado === 'nao-inspecionada') return a.pontosSuspeitos ? plural(a.pontosSuspeitos, 'ponto para analisar', 'pontos para analisar') : '';
  const datas = [a.ultimaRodada?.data, a.olhada?.fim].filter((x): x is string => Boolean(x)).map((x) => x.slice(0, 10)).sort();
  return datas.length ? `inspecionada em ${dia(datas.at(-1)!)}` : 'inspecionada';
}

function proximoDaArea(a: AreaNoPainel, st: StatusDaArea, nivel: 1 | 2): { texto: string; pedido?: string } {
  if (st === 'vulneravel') return { texto: 'Cada correção é testada novamente antes de ser considerada concluída.', pedido: `Ronda, corrija as vulnerabilidades da área ${a.titulo}.` };
  if (st === 'andamento') return { texto: 'As vulnerabilidades aparecerão aqui à medida que forem confirmadas.' };
  if (a.estado === 'nao-inspecionada') {
    return {
      texto: a.pontosSuspeitos
        ? `Esta área ainda não foi inspecionada. A primeira leitura encontrou ${plural(a.pontosSuspeitos, 'ponto para analisar', 'pontos para analisar')}; ao inspecionar, o Ronda confirma o que for vulnerabilidade, marca o que for suspeita e descarta o resto, sempre explicando o motivo.`
        : 'Esta área ainda não foi inspecionada.',
      pedido: `Ronda, inspecione a área ${a.titulo}.`,
    };
  }
  if (st === 'suspeitas') {
    return {
      texto: nivel === 1
        ? 'Nenhuma vulnerabilidade confirmada até aqui. As suspeitas acima dependem de um nível maior para serem comprovadas ou descartadas.'
        : 'Nenhuma vulnerabilidade confirmada até aqui. As suspeitas acima ainda esperam a comprovação.',
    };
  }
  return { texto: 'Nenhuma vulnerabilidade aberta nesta área.' };
}

function blocoDaArea(a: AreaNoPainel, achados: readonly AchadoNoPainel[], aberta: boolean, nivel: 1 | 2): string {
  const { daArea, confirmadas, suspeitas } = oQueAAreaTem(a, achados);
  const st = statusDaArea(a, confirmadas.length, suspeitas.length);
  const corrigidas = daArea.filter((x) => x.status !== 'aceito' && !x.exposto && (x.status === 'fechado' || x.publicacao?.estado === 'publicada'));
  const aceitas = daArea.filter((x) => x.status === 'aceito');
  const grupos = ORDEM_DA_GRAVIDADE.map((g) => ({ g, itens: confirmadas.filter((x) => (x.perigo ?? 'sem') === g) })).filter((x) => x.itens.length);
  const topo = grupos[0]?.g;
  const contagens = grupos.map((x) => `<span class="selo s-${x.g}">${x.itens.length} ${esc(x.itens.length === 1 ? GRAVIDADE[x.g].um : GRAVIDADE[x.g].varios)}</span>`).join('');
  const chipDasSuspeitas = suspeitas.length ? `<span class="chip-susp">${plural(suspeitas.length, 'suspeita', 'suspeitas')}</span>` : '';
  const chipDesatualizada = a.desatualizada?.length ? '<span class="chip-velha">desatualizada</span>' : '';
  const desatualizada = a.desatualizada?.length
    ? `<div class="aviso"><b>Desatualizada.</b> O código desta área mudou no que está no ar depois da última inspeção (${plural(a.desatualizada.length, 'arquivo', 'arquivos')}: ${a.desatualizada.slice(0, 5).map((f) => `<code>${esc(f)}</code>`).join(', ')}${a.desatualizada.length > 5 ? ', ...' : ''}). O que está abaixo pode não valer mais.</div>`
    : '';
  const rodape = rodapeDaArea(a);
  const explica = [a.descricao ? texto(a.descricao.replace(/\.?$/, '.')) : '', a.telas?.length ? `Telas: ${a.telas.map((t) => texto(t)).join(', ')}.` : '', a.foraDoPerfil && a.nome !== '' ? '<span class="pequeno">(fora do mapa das áreas)</span>' : ''].filter(Boolean).join(' ');
  const relatorio = a.ultimaRodada?.caminhoDoRelatorio ? ` <a href="${href(a.ultimaRodada.caminhoDoRelatorio)}">Relatório da inspeção</a>.` : '';
  const descartadas = a.descartadas.length
    ? `<details class="descartadas"><summary>${plural(a.descartadas.length, 'ponto descartado', 'pontos descartados')} na leitura do código, com o motivo</summary><ul>${a.descartadas.map((d) => `<li><code>${texto(d.objeto)}</code>: ${texto(d.motivo)}</li>`).join('')}</ul></details>`
    : '';
  const prox = proximoDaArea(a, st, nivel);
  const secaoDasSuspeitas = suspeitas.length
    ? `<div class="suspeitas">
          <h3>Suspeitas (${suspeitas.length})</h3>
          <p class="pequeno">Pontos que a leitura do código indica, mas que ainda não foram comprovados. Não entram na contagem de vulnerabilidades.</p>
          ${ORDEM_DA_GRAVIDADE.flatMap((g) => suspeitas.filter((x) => (x.perigo ?? 'sem') === g)).map((x) => suspeita(x, a, nivel)).join('\n          ')}
        </div>`
    : '';
  return `<details class="area st-${st}${topo ? ` barra-${topo}` : ''}"${aberta ? ' open' : ''}>
      <summary><span class="status st-${st}">${esc(STATUS_DA_AREA[st])}</span><span class="nome">${texto(a.titulo)}</span><span class="contagens">${contagens}${chipDasSuspeitas}${chipDesatualizada}${rodape ? `<span class="rodape">${esc(rodape)}</span>` : ''}</span></summary>
      <div class="area-corpo">
        ${explica || relatorio ? `<p class="explica">${explica}${relatorio}</p>` : ''}
        ${desatualizada}
        ${grupos.map((x) => `<h3>${esc(GRAVIDADE[x.g].grupo)} (${x.itens.length})</h3>\n        ${x.itens.map(vulnerabilidade).join('\n        ')}`).join('\n        ')}
        ${secaoDasSuspeitas}
        ${corrigidas.length ? `<p class="pequeno">Já corrigidas nesta área: ${corrigidas.map((x) => `<code>${esc(x.id)}</code> (${texto(x.titulo.charAt(0).toLowerCase() + x.titulo.slice(1))})`).join('; ')}.</p>` : ''}
        ${aceitas.length ? `<p class="pequeno">Aceitas de propósito, por decisão de quem cuida do projeto: ${aceitas.map((x) => `<code>${esc(x.id)}</code> (${texto(x.titulo.charAt(0).toLowerCase() + x.titulo.slice(1))})${x.motivo ? `: ${texto(x.motivo)}` : ''}`).join('; ')}.</p>` : ''}
        ${descartadas}
        <p class="pequeno">${esc(prox.texto)}</p>
        ${a.desatualizada?.length && st !== 'nunca' ? pedido(`Ronda, inspecione de novo a área ${a.titulo}.`, 'da-area') : prox.pedido ? pedido(prox.pedido, 'da-area') : ''}
      </div>
    </details>`;
}

function secaoDasAreas(s: Situacao): string {
  if (!s.areas.length) return '';
  const chave = s.areas.map((a) => {
    const { confirmadas, suspeitas } = oQueAAreaTem(a, s.achados);
    return { a, p: peso(confirmadas), s: peso(suspeitas), o: ORDEM_DO_STATUS[statusDaArea(a, confirmadas.length, suspeitas.length)] };
  });
  const ordenadas = chave.sort((x, y) => y.p - x.p || y.s - x.s || y.o - x.o || x.a.ordem - y.a.ordem).map((x) => x.a);
  return `<h2>Áreas do sistema</h2>
  <p class="pequeno">As áreas com vulnerabilidades mais graves aparecem primeiro. Clique em uma área para ver o que foi encontrado nela. Vulnerabilidade é o que já foi confirmado; suspeita é o que a leitura do código indica e ainda precisa ser comprovado.</p>
  <div class="areas">
    ${ordenadas.map((a, i) => blocoDaArea(a, s.achados, i === 0, s.nivel.n)).join('\n    ')}
  </div>`;
}

function totais(s: Situacao): string {
  const contadas = areasContadas(s);
  if (!temDados(s) && !s.areas.length) return '';
  const porPerigo = abertosPorPerigo(s);
  const n = (g: Gravidade) => porPerigo.find((x) => x.perigo === g)?.n ?? 0;
  const abertas = porPerigo.reduce((t, x) => t + x.n, 0);
  const feitas = contadas.filter(jaInspecionada);
  const quadro = (num: string, rotulo: string, classe = '') => `<div class="numero${classe ? ` ${classe}` : ''}"><b>${num}</b><span>${rotulo}</span></div>`;
  return `<div class="numeros">
    ${quadro(String(abertas), esc(abertas === 1 ? 'vulnerabilidade aberta' : 'vulnerabilidades abertas'), 'total')}
    ${DANGERS.map((g) => quadro(String(n(g)), esc(GRAVIDADE[g].varios), `n-${g}`)).join('\n    ')}
    ${n('sem') ? quadro(String(n('sem')), 'sem gravidade definida') : ''}
    ${contadas.length ? quadro(`${feitas.length} de ${contadas.length}`, 'áreas inspecionadas') : ''}
  </div>`;
}

// ---------------------------------------------------------------------------------------------------------
// O nível do Ronda: o selo no canto do cabeçalho e o modal (sem script: :target abre, as abas são rádios)

const NIVEL = {
  1: { titulo: 'Leitura do código', cor: '#2F5BD3', fundo: '#EEF3FD' },
  2: { titulo: 'Comprovação', cor: '#1D6B3A', fundo: '#EAF6EE' },
} as const;
const N1_FAZ = ['Monta o mapa do sistema por áreas', 'Aponta as vulnerabilidades que o código já mostra', 'Marca as suspeitas, com o motivo de cada uma', 'Corrige o código com você'];
const N1_NAO = ['Confirmar se uma suspeita é real ou alarme falso', 'Saber se o sistema no ar está igual ao código', 'Testar o que depende de login', 'Confirmar que a correção funcionou'];
const N2_GANHA = ['Confirma ou descarta cada suspeita', 'Testa o sistema no ar, sem login', 'Testa o que depende de login, com contas de teste', 'Confirma que cada correção funcionou'];
const N2_PRECISA = ['Endereço e chave pública do projeto', 'Docker ou uma conta de teste, para o que depende de login', 'Sua autorização, dada uma única vez'];

const anel = (n: 1 | 2) => `conic-gradient(${NIVEL[n].cor} 0 ${n * 50}%, #DFE3E8 ${n * 50}% 100%)`;
const bola = (n: 1 | 2, tamanho: 'p' | 'g') => `<span class="anel anel-${tamanho}" style="background: ${anel(n)}"><span class="bola" style="background: ${NIVEL[n].cor}">${n}</span></span>`;
const marca = (m: 'ok' | 'nao' | 'falta') => `<span class="marca m-${m}">${m === 'ok' ? '✓' : m === 'nao' ? '✕' : '○'}</span>`;
const lista = (xs: readonly string[], m: 'ok' | 'nao' | 'falta') => `<ul class="marcas">${xs.map((x) => `<li>${marca(m)}<span>${esc(x)}</span></li>`).join('')}</ul>`;

/** O selo do nível, no canto do cabeçalho: abre o modal. */
export function seloDoNivel(s: Pick<Situacao, 'nivel'>): string {
  const n = s.nivel.n;
  return `<a class="selo-nivel" href="#nivel" title="Ver o nível do Ronda">${bola(n, 'p')}<span class="selo-texto"><span class="selo-n" style="color: ${NIVEL[n].cor}">Nível ${n} de 2</span><span class="selo-nome">${esc(NIVEL[n].titulo)}</span></span></a>`;
}

/** O modal do nível: o selo grande, o progresso e as duas abas (o que cada nível faz e o que é preciso). */
export function modalDoNivel(s: Pick<Situacao, 'nivel' | 'achados'>): string {
  const n = s.nivel.n;
  const suspeitas = s.achados.filter((a) => a.exposto && ehSuspeita(a)).length;
  const aba = (k: 1 | 2) => {
    const feito = k <= n;
    const st = k === n ? 'Seu nível atual' : feito ? 'Concluído' : 'Próximo nível';
    return `<label for="aba-${k}" class="aba-rotulo aba-rotulo-${k}"><span class="aba-bola" style="${feito ? `background: ${NIVEL[k].cor}; color: #fff` : ''}">${feito && k !== n ? '✓' : k}</span><span class="aba-texto"><b>Nível ${k} · ${esc(NIVEL[k].titulo)}</b><span style="${feito ? `color: ${NIVEL[k].cor}` : ''}">${st}</span></span></label>`;
  };
  const rodape1 = n === 1 ? `${suspeitas} ${suspeitas === 1 ? 'suspeita espera' : 'suspeitas esperam'} o nível 2 para ter uma conclusão.` : 'Este nível continua ativo junto com o nível 2.';
  const rodape2 =
    n === 2
      ? `Nível ativo${s.nivel.desde ? ` desde ${dia(s.nivel.desde)}` : ''}. Você está no nível máximo.`
      : `Ao ativar, ${suspeitas} ${suspeitas === 1 ? 'suspeita deste projeto pode ser comprovada ou descartada' : 'suspeitas deste projeto podem ser comprovadas ou descartadas'}.`;
  return `<div id="nivel" class="modal" role="dialog" aria-label="Seu nível no Ronda">
  <div class="modal-caixa">
    <div class="modal-topo" style="background: ${NIVEL[n].fundo}">
      ${bola(n, 'g')}
      <div class="modal-titulo">
        <div class="selo-n" style="color: ${NIVEL[n].cor}">Seu nível no Ronda</div>
        <div class="modal-nome">Nível ${n} · ${esc(NIVEL[n].titulo)}</div>
        <div class="barra"><div style="width: ${n * 50}%; background: ${NIVEL[n].cor}"></div></div>
        <div class="pequeno">${n === 2 ? 'Nível 2 de 2 · nível máximo' : 'Nível 1 de 2 · falta 1 nível para o máximo'}</div>
      </div>
      <a class="fechar" href="#" title="Fechar">×</a>
    </div>
    <input type="radio" name="aba-do-nivel" id="aba-1" class="aba-radio"${n === 1 ? ' checked' : ''}>
    <input type="radio" name="aba-do-nivel" id="aba-2" class="aba-radio"${n === 2 ? ' checked' : ''}>
    <div class="abas">${aba(1)}${aba(2)}</div>
    <div class="aba aba-1">
      <div class="colunas">
        <div><div class="rotulo">O que o Ronda consegue</div>${lista(N1_FAZ, 'ok')}</div>
        <div><div class="rotulo">${n === 1 ? 'O que ainda não consegue' : 'Liberado no nível 2'}</div>${lista(N1_NAO, n === 1 ? 'nao' : 'ok')}</div>
      </div>
      <div class="modal-rodape"><span>${esc(rodape1)}</span>${n === 1 ? '<label for="aba-2" class="botao">Ver o nível 2 →</label>' : ''}</div>
    </div>
    <div class="aba aba-2">
      <div class="colunas">
        <div><div class="rotulo">${n === 2 ? 'O que o Ronda faz neste nível' : 'O que você ganha'}</div>${lista(N2_GANHA, 'ok')}</div>
        <div><div class="rotulo">O que é preciso</div>${lista(N2_PRECISA, n === 2 ? 'ok' : 'falta')}</div>
      </div>
      <div class="pequeno">No sistema no ar, o Ronda só lê: não altera nada e não guarda dados das suas clientes.</div>
      <div class="modal-rodape"><span>${esc(rodape2)}</span></div>
      ${n === 1 ? `<div class="pedido"><b>Para ativar, copie e envie ao Claude Code</b><span class="frase">“${esc(PEDIDO_DO_NIVEL_2)}”</span></div>` : ''}
    </div>
  </div>
</div>`;
}

const CSS = `
  :root {
    --fundo: #f6f7f9; --cartao: #ffffff; --texto: #1b1f24; --apagado: #5b6470; --corpo: #3a414b; --borda: #dfe3e8; --link: #2f5bd3;
    --cinza-f: #eceef1; --cinza-t: #4a525c; --verde-f: #e2f4e8; --verde-t: #1d6b3a; --vermelho-f: #fde6e4; --vermelho-t: #a3261b;
    --amarelo-f: #fdf1d8; --amarelo-t: #8a5a00; --azul-f: #e3ecfd; --azul-t: #1f4fae; --aviso-borda: #e9c46a; --codigo: #eceef1;
    --critico: #d03b3b; --alto: #ec835a; --medio: #fab219; --baixo: #9aa3ae; --pre-f: #1b1f24; --pre-t: #e6e9ed; --selo-borda: #9aa3ae;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --fundo: #111418; --cartao: #1a1e24; --texto: #e6e9ed; --apagado: #9aa3ae; --corpo: #c9d0d8; --borda: #2c323a; --link: #7b9cf0;
      --cinza-f: #2a3038; --cinza-t: #b8c0ca; --verde-f: #16321f; --verde-t: #7fd39b; --vermelho-f: #3d1a17; --vermelho-t: #f2958b;
      --amarelo-f: #3a2c10; --amarelo-t: #f0c766; --azul-f: #1b2740; --azul-t: #9db8f2; --aviso-borda: #7a5a1a; --codigo: #232830;
      --pre-f: #0b0d10; --selo-borda: #5b6470;
    }
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--fundo); color: var(--texto); font: 15px/1.55 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  main { max-width: 1040px; margin: 0 auto; padding: 24px 16px 48px; }
  h1 { font-size: 22px; margin: 0 0 4px; }
  h2 { font-size: 18px; margin: 28px 0 2px; }
  h3 { font-size: 14px; margin: 4px 0 0; }
  a { color: var(--link); }
  code { font-family: ui-monospace, "Cascadia Code", Consolas, monospace; font-size: 13px; background: var(--codigo); border-radius: 4px; padding: 0 5px; overflow-wrap: anywhere; }
  .pequeno, .meta { color: var(--apagado); font-size: 13px; }
  .meta { margin: 0 0 6px; }
  .pendencias:empty { display: none; }
  .pendencias { background: var(--amarelo-f); border: 1px solid var(--aviso-borda); border-radius: 12px; padding: 4px 16px 14px; margin: 12px 0 16px; }
  .pendencias h2 { margin: 12px 0 4px; } .pendencias h3 { font-size: 15px; margin: 14px 0 6px; }
  .pendencias > p { margin: 0 0 10px; }
  ul.lista { list-style: none; padding: 0; margin: 0; display: grid; gap: 10px; }
  ul.lista > li { background: var(--cartao); border: 1px solid var(--borda); border-radius: 10px; padding: 8px 14px; overflow-wrap: anywhere; }
  ul.caixa > li { display: grid; gap: 4px; }
  .pendencia .topo { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .pendencia .oque { font-weight: 600; overflow-wrap: anywhere; }
  .pendencia ol.opcoes { margin: 2px 0; padding-left: 22px; }
  .resposta-dada { background: var(--verde-f); border-radius: 8px; padding: 4px 10px; font-size: 14px; }
  .numeros { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 10px; margin: 12px 0; }
  .numero { background: var(--cartao); border: 1px solid var(--borda); border-radius: 10px; padding: 12px 14px; }
  .numero b { display: block; font-size: 24px; line-height: 1.25; }
  .numero span { color: var(--apagado); font-size: 13px; }
  .numero.total b { color: var(--vermelho-t); font-size: 26px; }
  .numero.n-critico { box-shadow: inset 4px 0 0 var(--critico); } .numero.n-alto { box-shadow: inset 4px 0 0 var(--alto); }
  .numero.n-medio { box-shadow: inset 4px 0 0 var(--medio); } .numero.n-baixo { box-shadow: inset 4px 0 0 var(--baixo); }
  .aviso { background: var(--amarelo-f); border: 1px solid var(--aviso-borda); border-radius: 10px; padding: 10px 14px; margin: 10px 0; }
  .aviso ul { margin: 6px 0 0; padding-left: 20px; }
  .chip { display: inline-block; white-space: nowrap; border-radius: 999px; padding: 2px 10px; font-size: 12px; font-weight: 600; }
  .chip.cinza { background: var(--cinza-f); color: var(--cinza-t); } .chip.verde { background: var(--verde-f); color: var(--verde-t); }
  .chip.azul { background: var(--azul-f); color: var(--azul-t); } .chip.amarelo { background: var(--amarelo-f); color: var(--amarelo-t); }
  .selo { display: inline-block; white-space: nowrap; font-size: 12px; font-weight: 600; border-radius: 6px; padding: 1px 8px; }
  .s-critico { background: var(--critico); color: #fff; } .s-alto { background: var(--alto); color: #1b1f24; }
  .s-medio { background: var(--medio); color: #1b1f24; } .s-baixo, .s-sem { background: var(--cinza-f); color: var(--cinza-t); }
  .areas { display: grid; gap: 10px; margin-top: 12px; }
  summary { cursor: pointer; }
  details.area { background: var(--cartao); border: 1px solid var(--borda); border-radius: 10px; }
  details.area.barra-critico { box-shadow: inset 4px 0 0 var(--critico); } details.area.barra-alto { box-shadow: inset 4px 0 0 var(--alto); }
  details.area.barra-medio { box-shadow: inset 4px 0 0 var(--medio); } details.area.barra-baixo, details.area.barra-sem { box-shadow: inset 4px 0 0 var(--baixo); }
  details.area > summary { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 10px; padding: 12px 16px; }
  details.area > summary .nome { font-weight: 600; flex: 1 1 240px; }
  details.area > summary .rodape { color: var(--apagado); font-size: 13px; }
  .area-corpo { padding: 0 16px 14px; display: grid; gap: 8px; }
  .explica { margin: 0; font-size: 14px; color: var(--corpo); }
  .area-corpo > p { margin: 0; }
  details.vuln { background: var(--fundo); border: 1px solid var(--borda); border-radius: 8px; }
  details.vuln > summary { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 10px 12px; }
  details.vuln > summary .titulo { font-weight: 600; flex: 1 1 300px; overflow-wrap: anywhere; }
  details.vuln > summary .estado { font-size: 12px; color: var(--apagado); }
  details.vuln > summary .como { font-size: 12px; color: var(--apagado); }
  .cabecalho { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 12px; }
  .cabecalho-texto { flex: 1 1 480px; }
  .selo-nivel { display: flex; align-items: center; gap: 10px; background: var(--cartao); border: 1px solid var(--borda); border-radius: 999px; padding: 4px 14px 4px 4px; text-decoration: none; color: var(--texto); box-shadow: 0 1px 2px rgba(27,31,36,0.06); }
  .anel { display: inline-flex; align-items: center; justify-content: center; border-radius: 999px; flex: none; }
  .anel-p { width: 40px; height: 40px; } .anel-p .bola { width: 32px; height: 32px; font-size: 15px; }
  .anel-g { width: 64px; height: 64px; } .anel-g .bola { width: 52px; height: 52px; font-size: 24px; }
  .bola { display: inline-flex; align-items: center; justify-content: center; border-radius: 999px; color: #fff; font-weight: 800; }
  .selo-texto { display: flex; flex-direction: column; line-height: 1.25; }
  .selo-n { font-size: 11px; font-weight: 700; letter-spacing: 0.05em; text-transform: uppercase; }
  .selo-nome { font-size: 13px; font-weight: 600; }
  .modal { display: none; position: fixed; inset: 0; background: rgba(27,31,36,0.45); align-items: flex-start; justify-content: center; padding: 64px 16px; z-index: 10; overflow-y: auto; }
  .modal:target { display: flex; }
  .modal-caixa { background: var(--cartao); border-radius: 16px; width: 100%; max-width: 620px; box-shadow: 0 12px 40px rgba(27,31,36,0.25); overflow: hidden; }
  .modal-topo { padding: 22px 24px 18px; display: flex; align-items: center; gap: 16px; position: relative; color: #1b1f24; }
  .modal-titulo { flex: 1; min-width: 0; }
  .modal-nome { font-size: 20px; font-weight: 800; }
  .barra { margin-top: 8px; height: 8px; border-radius: 999px; background: #fff; overflow: hidden; } .barra > div { height: 100%; border-radius: 999px; }
  .modal-topo .pequeno { color: #5b6470; margin-top: 4px; }
  .fechar { position: absolute; top: 10px; right: 14px; font-size: 22px; line-height: 1; color: #5b6470; text-decoration: none; }
  .aba-radio { position: absolute; opacity: 0; pointer-events: none; }
  .abas { display: flex; gap: 8px; padding: 14px 24px 0; }
  .aba-rotulo { flex: 1 1 0; display: flex; align-items: center; gap: 8px; padding: 8px 12px; border-radius: 10px; cursor: pointer; background: var(--fundo); border: 1px solid var(--borda); }
  #aba-1:checked ~ .abas .aba-rotulo-1 { background: var(--cartao); border: 2px solid #2F5BD3; }
  #aba-2:checked ~ .abas .aba-rotulo-2 { background: var(--cartao); border: 2px solid #1D6B3A; }
  .aba-bola { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; border-radius: 999px; font-size: 12px; font-weight: 800; flex: none; background: var(--borda); color: var(--cinza-t); }
  .aba-texto { display: flex; flex-direction: column; line-height: 1.25; font-size: 14px; } .aba-texto span { font-size: 12px; color: var(--apagado); }
  .aba { display: none; padding: 16px 24px 22px; gap: 14px; font-size: 14px; }
  #aba-1:checked ~ .aba-1, #aba-2:checked ~ .aba-2 { display: grid; }
  .colunas { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 14px 24px; }
  ul.marcas { list-style: none; padding: 0; margin: 6px 0 0; display: grid; gap: 6px; }
  ul.marcas li { display: flex; gap: 8px; align-items: flex-start; }
  .marca { display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; border-radius: 999px; font-size: 11px; font-weight: 800; flex: none; margin-top: 2px; }
  .m-ok { background: var(--verde-f); color: var(--verde-t); } .m-nao { background: var(--vermelho-f); color: var(--vermelho-t); } .m-falta { background: var(--cinza-f); color: var(--cinza-t); }
  .modal-rodape { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; background: var(--fundo); border-radius: 10px; padding: 10px 12px; }
  .modal-rodape span { flex: 1 1 260px; color: var(--corpo); }
  .botao { border-radius: 8px; padding: 8px 14px; background: #2F5BD3; color: #fff; font-weight: 600; cursor: pointer; }
  .pedido { border: 1px solid #c9d6f2; background: #f3f6fd; color: #1b1f24; border-radius: 8px; padding: 8px 10px; display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: baseline; }
  .pedido b { font-size: 12px; color: #1f4fae; }
  .pedido .frase { user-select: all; }
  .status { white-space: nowrap; border-radius: 999px; padding: 1px 9px; font-size: 12px; font-weight: 600; border: 1px solid transparent; }
  .status.st-vulneravel { background: var(--vermelho-f); color: var(--vermelho-t); }
  .status.st-suspeitas { background: var(--cartao); color: var(--cinza-t); border: 1px dashed #7a848f; }
  .status.st-limpa { background: var(--verde-f); color: var(--verde-t); }
  .status.st-andamento { background: var(--azul-f); color: var(--azul-t); }
  .status.st-nunca { background: var(--cinza-f); color: var(--cinza-t); }
  details.area > summary .contagens { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .chip-velha { white-space: nowrap; font-size: 12px; font-weight: 600; border-radius: 6px; padding: 0 7px; background: var(--amarelo-f); border: 1px solid var(--aviso-borda); }
  .ar { margin: 4px 0 8px; font-size: 14px; }
  .chip-susp, .selo-susp { white-space: nowrap; font-size: 12px; font-weight: 600; border-radius: 6px; padding: 0 7px; border: 1px dashed #7a848f; color: var(--cinza-t); }
  .suspeitas { display: grid; gap: 8px; } .suspeitas > p { margin: 0; }
  details.susp { background: var(--cartao); border: 1px dashed var(--selo-borda); border-radius: 8px; }
  details.susp > summary { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 10px 12px; }
  details.susp > summary .titulo { font-weight: 600; flex: 1 1 300px; color: var(--corpo); overflow-wrap: anywhere; }
  details.susp > summary .prov { font-size: 12px; color: var(--apagado); }
  details.susp > summary .req { font-size: 12px; font-weight: 600; border-radius: 999px; padding: 1px 8px; background: var(--cinza-f); color: var(--cinza-t); }
  .fid { font: 700 13px/1.4 ui-monospace, "Cascadia Code", Consolas, monospace; color: var(--texto); background: var(--cartao); border: 1px solid var(--selo-borda); border-radius: 6px; padding: 2px 8px; }
  .corpo { padding: 2px 12px 14px; display: grid; gap: 10px; font-size: 14px; overflow-wrap: anywhere; }
  .rotulo { font-weight: 700; }
  details.tecnico { border-top: 1px solid var(--borda); padding-top: 8px; }
  details.tecnico > summary { font-size: 13px; color: var(--link); }
  .tecnico-corpo { display: grid; gap: 8px; margin-top: 8px; font-size: 13px; }
  pre { margin: 4px 0; background: var(--pre-f); color: var(--pre-t); border-radius: 6px; padding: 10px 12px; overflow-x: auto; white-space: pre; font: 12px/1.5 ui-monospace, "Cascadia Code", Consolas, monospace; user-select: all; }
  .antes-depois { background: var(--cartao); border-radius: 8px; padding: 6px 10px; display: grid; gap: 2px; }
  .onde { font-weight: 600; } .onde.no-ar { color: var(--vermelho-t); }
  details.descartadas > summary { font-size: 13px; color: var(--apagado); }
  details.descartadas ul { margin: 4px 0 0; padding-left: 20px; font-size: 13px; }
  .id { font-family: ui-monospace, "Cascadia Code", Consolas, monospace; }
  footer { margin-top: 36px; }
`;

/** A página inteira. Recusa gerar se, depois da limpeza, ainda sobrar um token no texto. */
export function paginaDaSituacao(s: Situacao, versao = ''): string {
  const lab = s.laboratorio;
  const linhaDoLab = lab ? ` · Laboratório do ar: ${lab.commit ? `de pé no commit <code>${esc(lab.commit)}</code>${lab.origem ? ` (${esc(lab.origem)})` : ''}` : 'parado'}` : '';
  const nomeDoProjeto = s.projeto.split(/[\\/]/).filter(Boolean).at(-1) ?? s.projeto;
  const g = s.geradoEm;
  const p2 = (n: number) => String(n).padStart(2, '0');
  const quando = `${p2(g.getDate())}/${p2(g.getMonth() + 1)}/${g.getFullYear()}, às ${p2(g.getHours())}:${p2(g.getMinutes())}`;
  const mapa = s.mapa?.aprovado ? ` · Mapa das áreas aprovado por ${esc(s.mapa.aprovado.por)} em ${esc(dia(s.mapa.aprovado.data))}` : '';

  const html = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; script-src 'none'">
<title>Ronda: segurança de ${esc(nomeDoProjeto)}</title>
<style>${CSS}</style>
</head>
<body>
<main>
  <header class="cabecalho">
    <div class="cabecalho-texto">
      <h1>Segurança do sistema</h1>
      <p class="meta">${esc(nomeDoProjeto)} · Atualizado em ${esc(quando)} · Este painel é apenas de consulta: as correções e as novas inspeções são feitas pelo Claude Code.</p>
      ${s.ar ? `<p class="ar${s.ar.origem === 'producao' ? '' : ' pequeno'}">${esc(s.ar.frase)}</p>` : ''}
    </div>
    ${seloDoNivel(s)}
  </header>
  <p class="meta">${plural(s.rodadas, 'inspeção completa registrada', 'inspeções completas registradas')}${mapa}${linhaDoLab} · Página local, não se publica: mostra vulnerabilidades abertas.</p>
  ${linhaDaAgenda(s)}
  ${linhaDoAgora(s)}
  ${caixaDePendencias(s.pendencias, s.briefs)}
  ${totais(s)}
  ${avisos(s)}
  ${secaoDasAreas(s)}
  ${modalDoNivel(s)}
  <footer class="pequeno">
    <p><b>Como ler.</b> Uma <b>vulnerabilidade</b> é o que já foi confirmado: <b>pela leitura do código</b>, quando o código sozinho a prova, ou <b>por teste</b>, quando uma requisição a comprovou (sem login no sistema no ar, ou com as contas de teste numa cópia local). Só elas entram nos totais. Uma <b>suspeita</b> é o que a leitura do código indica e ainda precisa ser comprovado; fica na área, com o motivo e o que falta. Os <b>pontos para analisar</b> são o que a primeira leitura apontou numa área ainda não inspecionada. O status da área não depende do nível do Ronda.${s.laboratorio ? ' <b>No ar</b> é o que o laboratório do ar comprovou: o mesmo ataque, contra uma cópia local do código publicado (nunca contra a produção).' : ''}</p>
    <p>Para atualizar esta página: <code>situacao --abrir</code>.${versao ? ` ${esc(versao)}.` : ''}</p>
  </footer>
</main>
</body>
</html>
`;
  if (hasToken(html)) throw new Error('a página da situação ainda tinha um token depois da limpeza; não foi gravada.');
  return html;
}
