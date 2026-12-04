// A página da situação: um HTML só, com o CSS dentro, sem script e sem nada da internet (a CSP não deixa
// carregar nem rodar nada). Fica em .ronda/dados/situacao.html, fora do git do projeto, porque mostra
// vulnerabilidades abertas.
//
// O desenho: no topo, "Segurança do sistema", a resposta a "estou seguro?", os totais por gravidade e quantas
// áreas já foram inspecionadas. Depois, "Áreas do sistema": uma área por bloco (as mais graves primeiro), com o
// estado e as contagens no resumo; dentro, as vulnerabilidades por gravidade, cada uma em duas camadas: a de quem
// não é técnico (Descrição, Risco, Como corrigir) e, fechada, a técnica (objetos, causa, comprovação, a
// requisição para reproduzir com as chaves como variáveis e a resposta mascarada).
//
// O placar conta só vulnerabilidade comprovada ou suspeita forte (o código a mostra); o ponto suspeito ainda não julgado só
// aparece como contagem na área. Tudo o que vem dos dados passa por `texto()`: tira token e senha (a mesma
// limpeza das evidências) e escapa o HTML. A página nunca leva corpo de resposta: só a forma mascarada.
import { pathToFileURL } from 'node:url';
import { DANGERS, type Danger } from '../achados.ts';
import { ROTULO_DO_ESTADO } from '../areas.ts';
import { hasToken, redact } from '../evidencia.ts';
import { ROTULO_DO_TIPO, type Pendencia } from '../pendencias.ts';
import { DESCRICAO_DA_VIA, intervaloEmTexto, type ViaDaAgenda } from '../perfil-projeto.ts';
import { abertosPorPerigo, aindaNoAr, temDados, type AchadoNoPainel, type AreaNoPainel, type EvidenciaNoPainel, type Situacao } from './dados.ts';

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
  const faltaReteste = s.achados.filter((a) => a.status === 'corrigido').length;
  const soNoAr = s.achados.filter(aindaNoAr).length;
  const pontos = s.areas.reduce((n, a) => n + a.pontosSuspeitos, 0);
  const faltamTxt = faltam ? ` ${plural(faltam, 'área ainda não foi inspecionada', 'áreas ainda não foram inspecionadas')}.` : '';
  const pontosTxt = pontos ? ` Há ${pontosSuspeitos(pontos)}: só contam como vulnerabilidade depois de comprovados.` : '';
  const fortes = s.achados.filter((a) => a.exposto && a.nivel === 'suspeita forte').length;
  const fortesTxt = fortes ? `${fortes === 1 ? '1 delas é suspeita forte' : `${fortes} delas são suspeitas fortes`}: o código mostra a vulnerabilidade, mas ela ainda não foi comprovada com uma requisição. ` : '';

  if (abertos > 0) {
    const grave = porPerigo.some((x) => x.perigo === 'critico' || x.perigo === 'alto');
    return {
      tom: grave ? 'perigo' : 'atencao',
      titulo: `Não. ${abertos === 1 ? 'Há 1 vulnerabilidade aberta' : `Há ${abertos} vulnerabilidades abertas`}: ${listaPorGravidade(porPerigo)}.`,
      detalhe: `${fortesTxt}${soNoAr ? `${plural(soNoAr, 'já está corrigida no código, mas ainda está no ar', 'já estão corrigidas no código, mas ainda estão no ar')}: falta publicar. ` : ''}${faltaReteste ? `${plural(faltaReteste, 'já tem a correção comprovada numa branch e espera', 'já têm a correção comprovada numa branch e esperam')} entrar no ar. ` : ''}Comece pela área do topo: cada vulnerabilidade traz como corrigir.${faltamTxt}${pontosTxt}`,
    };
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
  const soPeloCodigo = feitas.filter((a) => a.estado === 'olhada-pelo-codigo').length;
  return {
    tom: 'ok',
    titulo: 'Sim, até onde o Ronda olhou.',
    detalhe: `Nenhuma vulnerabilidade aberta ${feitas.length === 1 ? 'na área' : `nas ${feitas.length} áreas`}.${datas.length ? ` A última inspeção foi em ${dia(datas.at(-1)!)}; o que mudou no código depois dela ainda não foi olhado.` : ''}${soPeloCodigo ? ` ${plural(soPeloCodigo, 'área foi olhada só pela leitura do código', 'áreas foram olhadas só pela leitura do código')}: o modo completo comprova com as contas de teste.` : ''}`,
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
  if (aindaNoAr(a)) return 'Corrigida no código, ainda no ar';
  if (a.status === 'corrigido') return 'Corrigida numa branch, falta publicar';
  if (a.status === 'fechado') return 'Corrigida';
  if (a.status === 'aceito') return 'Aceita de propósito';
  if (a.nivel === 'suspeita forte') return 'Suspeita forte';
  return '';
}

const selo = (g: Gravidade) => `<span class="selo s-${g}">${esc(GRAVIDADE[g].nome)}</span>`;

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
  const s = a.nivel === 'suspeita forte' && a.suspeita;
  const porque = s
    ? `<div class="porque"><div class="rotulo">Por que ainda é suspeita</div><div>A leitura do código mostra a vulnerabilidade, mas ${
        s.semComprovacao ? `a comprovação não pôde ser feita (${texto(s.semComprovacao)})` : 'ela ainda não foi comprovada com uma requisição'
      }. Só passa a vulnerabilidade comprovada quando a leitura sem login ou o modo completo a confirmar.</div></div>`
    : '';
  return `<details class="vuln${s ? ' suspeita' : ''}">
          <summary>${selo(g)}<span class="titulo">${texto(a.titulo)}</span>${estado ? `<span class="estado">${esc(estado)}</span>` : ''}<span class="fid">${esc(a.id)}</span></summary>
          <div class="corpo">
            ${porque}
            <div><div class="rotulo">Descrição</div><div>${texto(a.descricao)}</div></div>
            <div><div class="rotulo">Risco</div><div>${texto(a.risco)}</div></div>
            <div><div class="rotulo">Como corrigir</div><div>${corrigir}</div></div>
            ${a.onde ? `<div class="onde${a.noAr?.estado === 'vazou' ? ' no-ar' : ''}">${texto(a.onde)}</div>` : ''}
            <details class="tecnico">
              <summary>Detalhes técnicos</summary>
              <div class="tecnico-corpo">
                <div><b>Objetos envolvidos:</b> ${a.objetos.map((o) => `<code>${texto(o)}</code>`).join(' ')}</div>
                ${a.causa ? `<div><b>Causa:</b> ${texto(a.causa)}</div>` : ''}
                ${s && s.mostra ? `<div><b>O que o código mostra:</b> ${texto(s.mostra)}.</div>` : ''}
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

const pesoDaArea = (a: AreaNoPainel) => a.porPerigo.reduce((t, n, i) => t + n * 10 ** (3 - i), 0);
const ORDEM_DO_ESTADO: Record<AreaNoPainel['estado'], number> = { inspecionada: 3, 'olhada-pelo-codigo': 2, 'em-inspecao': 1, 'nao-inspecionada': 0 };
const CLASSE_DO_ESTADO: Record<AreaNoPainel['estado'], string> = { inspecionada: 'verde', 'olhada-pelo-codigo': 'azul', 'em-inspecao': 'azul', 'nao-inspecionada': 'cinza' };

/** O rodapé do resumo da área: a data da inspeção ou os pontos suspeitos ainda não verificados. */
function rodapeDaArea(a: AreaNoPainel): string {
  const pontos = a.pontosSuspeitos ? pontosSuspeitos(a.pontosSuspeitos) : '';
  const partes: string[] = [];
  if (a.estado === 'inspecionada' && a.ultimaRodada) partes.push(`inspecionada em ${dia(a.ultimaRodada.data)}`);
  else if (a.estado === 'olhada-pelo-codigo' && a.olhada?.fim) partes.push(`olhada pelo código em ${dia(a.olhada.fim)}`);
  else if (a.estado === 'em-inspecao') partes.push(a.emInspecao !== undefined ? `em inspeção agora (pista ${a.emInspecao})` : a.olhada ? `em inspeção desde ${dia(a.olhada.inicio)}` : 'em inspeção');
  if (pontos) partes.push(pontos);
  return partes.join(' · ');
}

function proximoDaArea(a: AreaNoPainel, expostas: number): string {
  if (expostas) return 'Para corrigir as vulnerabilidades desta área, solicite a correção ao Claude Code. Cada correção é testada novamente antes de ser considerada concluída.';
  if (a.estado === 'em-inspecao') return 'As vulnerabilidades aparecerão aqui à medida que forem comprovadas.';
  if (a.estado === 'nao-inspecionada') {
    return a.pontosSuspeitos
      ? `Esta área ainda não foi inspecionada. ${a.pontosSuspeitos === 1 ? 'O ponto suspeito foi identificado' : `Os ${a.pontosSuspeitos} pontos suspeitos foram identificados`} apenas pela leitura do código e só ${a.pontosSuspeitos === 1 ? 'será considerado vulnerabilidade depois de comprovado' : 'serão considerados vulnerabilidades depois de comprovados'}.`
      : 'Esta área ainda não foi inspecionada. Peça ao Claude para inspecioná-la com o Ronda.';
  }
  const resto = a.pontosSuspeitos ? ` Restam ${pontosSuspeitos(a.pontosSuspeitos)}.` : '';
  if (a.estado === 'olhada-pelo-codigo') return `A leitura do código não confirmou vulnerabilidades abertas nesta área. O modo completo comprova com as contas de teste no Supabase local.${resto}`;
  return `Nenhuma vulnerabilidade aberta nesta área na última inspeção.${resto}`;
}

function blocoDaArea(a: AreaNoPainel, achados: readonly AchadoNoPainel[], aberta: boolean): string {
  const daArea = achados.filter((x) => x.areaNoPainel === a.nome);
  const expostas = daArea.filter((x) => x.exposto);
  const corrigidas = daArea.filter((x) => x.status === 'fechado' && !x.exposto);
  const aceitas = daArea.filter((x) => x.status === 'aceito');
  const grupos = ORDEM_DA_GRAVIDADE.map((g) => ({ g, itens: expostas.filter((x) => (x.perigo ?? 'sem') === g) })).filter((x) => x.itens.length);
  const topo = grupos[0]?.g;
  const contagens = grupos.map((x) => `<span class="selo s-${x.g}">${x.itens.length} ${esc(x.itens.length === 1 ? GRAVIDADE[x.g].um : GRAVIDADE[x.g].varios)}</span>`).join('');
  const rodape = rodapeDaArea(a);
  const explica = [a.descricao ? texto(a.descricao.replace(/\.?$/, '.')) : '', a.telas?.length ? `Telas: ${a.telas.map((t) => texto(t)).join(', ')}.` : '', a.foraDoPerfil && a.nome !== '' ? '<span class="pequeno">(fora do mapa das áreas)</span>' : ''].filter(Boolean).join(' ');
  const relatorio = a.ultimaRodada?.caminhoDoRelatorio ? ` <a href="${href(a.ultimaRodada.caminhoDoRelatorio)}">Relatório da inspeção</a>.` : '';
  const descartadas = a.descartadas.length
    ? `<details class="descartadas"><summary>${plural(a.descartadas.length, 'ponto suspeito descartado', 'pontos suspeitos descartados')} na leitura do código</summary><ul>${a.descartadas.map((d) => `<li><code>${texto(d.objeto)}</code>: ${texto(d.motivo)}</li>`).join('')}</ul></details>`
    : '';
  return `<details class="area${topo ? ` barra-${topo}` : ''}"${aberta ? ' open' : ''}>
      <summary><span class="chip ${CLASSE_DO_ESTADO[a.estado]}">${esc(ROTULO_DO_ESTADO[a.estado])}</span><span class="nome">${texto(a.titulo)}</span>${contagens}${rodape ? `<span class="rodape">${esc(rodape)}</span>` : ''}</summary>
      <div class="area-corpo">
        ${explica || relatorio ? `<p class="explica">${explica}${relatorio}</p>` : ''}
        ${grupos.map((x) => `<h3>${esc(GRAVIDADE[x.g].grupo)} (${x.itens.length})</h3>\n        ${x.itens.map(vulnerabilidade).join('\n        ')}`).join('\n        ')}
        ${corrigidas.length ? `<p class="pequeno">Já corrigidas nesta área: ${corrigidas.map((x) => `<code>${esc(x.id)}</code> (${texto(x.titulo.charAt(0).toLowerCase() + x.titulo.slice(1))})`).join('; ')}.</p>` : ''}
        ${aceitas.length ? `<p class="pequeno">Aceitas de propósito, por decisão de quem cuida do projeto: ${aceitas.map((x) => `<code>${esc(x.id)}</code> (${texto(x.titulo.charAt(0).toLowerCase() + x.titulo.slice(1))})${x.motivo ? `: ${texto(x.motivo)}` : ''}`).join('; ')}.</p>` : ''}
        ${descartadas}
        <p class="pequeno">${esc(proximoDaArea(a, expostas.length))}</p>
      </div>
    </details>`;
}

function secaoDasAreas(s: Situacao): string {
  if (!s.areas.length) return '';
  const ordenadas = [...s.areas].sort((x, y) => pesoDaArea(y) - pesoDaArea(x) || ORDEM_DO_ESTADO[y.estado] - ORDEM_DO_ESTADO[x.estado] || x.ordem - y.ordem);
  return `<h2>Áreas do sistema</h2>
  <p class="pequeno">As áreas com vulnerabilidades mais graves aparecem primeiro. Clique em uma área para ver as vulnerabilidades encontradas nela.</p>
  <div class="areas">
    ${ordenadas.map((a, i) => blocoDaArea(a, s.achados, i === 0 && pesoDaArea(a) > 0)).join('\n    ')}
  </div>`;
}

function totais(s: Situacao): string {
  const contadas = areasContadas(s);
  if (!temDados(s) && !s.areas.length) return '';
  const porPerigo = abertosPorPerigo(s);
  const n = (g: Gravidade) => porPerigo.find((x) => x.perigo === g)?.n ?? 0;
  const abertas = porPerigo.reduce((t, x) => t + x.n, 0);
  const feitas = contadas.filter(jaInspecionada);
  const soCodigo = feitas.filter((a) => a.estado === 'olhada-pelo-codigo').length;
  const quadro = (num: string, rotulo: string, classe = '') => `<div class="numero${classe ? ` ${classe}` : ''}"><b>${num}</b><span>${rotulo}</span></div>`;
  return `<div class="numeros">
    ${quadro(String(abertas), esc(abertas === 1 ? 'vulnerabilidade aberta' : 'vulnerabilidades abertas'), 'total')}
    ${DANGERS.map((g) => quadro(String(n(g)), esc(GRAVIDADE[g].varios), `n-${g}`)).join('\n    ')}
    ${n('sem') ? quadro(String(n('sem')), 'sem gravidade definida') : ''}
    ${contadas.length ? quadro(`${feitas.length} de ${contadas.length}`, `áreas inspecionadas${soCodigo ? ` <span class="pequeno">(${soCodigo} só pelo código)</span>` : ''}`) : ''}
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
  .resposta { border-radius: 12px; padding: 14px 18px; margin: 14px 0 12px; border: 1px solid var(--borda); background: var(--cartao); }
  .resposta .titulo { font-size: 19px; font-weight: 700; line-height: 1.3; }
  .resposta p { margin: 6px 0 0; }
  .resposta.perigo .titulo { color: var(--vermelho-t); } .resposta.atencao .titulo { color: var(--amarelo-t); } .resposta.ok .titulo { color: var(--verde-t); }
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
  details.area > summary .nome { font-weight: 700; }
  details.area > summary .rodape { color: var(--apagado); font-size: 13px; flex: 1 1 100%; }
  .area-corpo { padding: 0 16px 14px; display: grid; gap: 8px; }
  .explica { margin: 0; font-size: 14px; color: var(--corpo); }
  .area-corpo > p { margin: 0; }
  details.vuln { background: var(--fundo); border: 1px solid var(--borda); border-radius: 8px; }
  details.vuln > summary { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 10px 12px; }
  details.vuln > summary .titulo { font-weight: 600; flex: 1 1 300px; overflow-wrap: anywhere; }
  details.vuln > summary .estado { font-size: 12px; color: var(--apagado); }
  details.vuln.suspeita { border: 1px dashed var(--apagado); background: transparent; }
  details.vuln.suspeita > summary .estado { font-style: italic; }
  .porque { border-left: 3px dashed var(--borda); padding-left: 10px; }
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
  const r = resposta(s);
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
  <h1>Segurança do sistema</h1>
  <p class="meta">${esc(nomeDoProjeto)} · Atualizado em ${esc(quando)} · Este painel é apenas de consulta: as correções e as novas inspeções são feitas pelo Claude Code.</p>
  <p class="meta">${plural(s.rodadas, 'inspeção completa registrada', 'inspeções completas registradas')}${mapa}${linhaDoLab} · Página local, não se publica: mostra vulnerabilidades abertas.</p>
  ${linhaDaAgenda(s)}
  ${linhaDoAgora(s)}
  ${caixaDePendencias(s.pendencias, s.briefs)}
  <div class="resposta ${r.tom}"><div class="titulo">${esc(r.titulo)}</div><p>${esc(r.detalhe)}</p></div>
  ${totais(s)}
  ${avisos(s)}
  ${secaoDasAreas(s)}
  <footer class="pequeno">
    <p><b>Como ler.</b> Uma <b>vulnerabilidade</b> entra nos totais quando foi comprovada ou quando o código a mostra. <b>Suspeita forte</b>: o Claude leu o código da área e mostrou por que a falha existe, ainda sem comprovação por requisição. <b>Provada de fora</b>: lida sem login no projeto hospedado, apenas com a chave pública do site. <b>Provada completa</b>: quem tem direito ao dado conseguiu (o controle) e quem não tem também conseguiu (o ataque), no Supabase local, com as contas de teste. O <b>ponto suspeito</b> é só o que a leitura do código aponta: aparece como contagem na área e só vira vulnerabilidade depois de comprovado. Uma área <b>olhada pelo código</b> teve todos os pontos suspeitos julgados; <b>inspecionada</b> é a que passou pela inspeção completa, com prova.${s.laboratorio ? ' <b>No ar</b> é o que o laboratório do ar comprovou: o mesmo ataque, contra uma cópia local do código publicado (nunca contra a produção).' : ''}</p>
    <p>Para atualizar esta página: <code>situacao --abrir</code>.${versao ? ` ${esc(versao)}.` : ''}</p>
  </footer>
</main>
</body>
</html>
`;
  if (hasToken(html)) throw new Error('a página da situação ainda tinha um token depois da limpeza; não foi gravada.');
  return html;
}
