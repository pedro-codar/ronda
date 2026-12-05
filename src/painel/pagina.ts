// A página do painel: um HTML só, com o CSS dentro, sem script e sem nada da internet (a CSP não deixa carregar
// nem rodar nada; as abas são botões de rádio). Fica em .ronda/dados/situacao.html, fora do git do projeto, porque
// mostra vulnerabilidades.
//
// De cima para baixo: o cabeçalho (o projeto, a última inspeção e o que está no ar); a linha da autorização, só
// enquanto falta o sim; os três números; a evolução (três barras); as abas Áreas e Seu negócio; e o que o Ronda
// aprendeu. Cada área diz quem a usa e as regras dela; a que saiu do sistema fica numa lista curta, com o
// histórico. Cada vulnerabilidade mostra, nos detalhes técnicos, a prova gravada (o controle e a tentativa, sem corpo
// de resposta). Tudo o que vem dos dados passa por `texto()`: tira segredo e escapa o HTML. Com a pessoa, as palavras
// são "vulnerabilidade" e "comprovação".
import type { Aprendizado } from '../automelhoria.ts';
import { mascarar } from '../guard.ts';
import { ROTULO_DA_REGRA, SEM_LOGIN } from '../negocio.ts';
import { ROTULO_DO_STATUS, type AchadoNoPainel, type AreaNoPainel, type RegraNoPainel, type Situacao } from './dados.ts';

export const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
export const texto = (s: string): string => esc(mascarar(s)).replace(/`([^`]+)`/g, '<code>$1</code>');

/** 2026-12-02 → 02/12/2026; ISO completo → 02/12/2026 14:05, na hora local. */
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
export const dia = (iso: string): string => dataBr(iso.slice(0, 10));
export const plural = (n: number, um: string, varios: string): string => `${n} ${n === 1 ? um : varios}`;

export const GRAVIDADE: Record<string, string> = { critico: 'Crítica', alto: 'Alta', medio: 'Média', baixo: 'Baixa' };
export const COMO_FOI: Record<string, string> = { comprovada: 'comprovada', 'confirmada pelo código': 'confirmada pela leitura do código', 'suspeita forte': 'suspeita forte' };
export const CLASSE_DO_STATUS: Record<string, string> = { vulneravel: 'st-vulneravel', suspeitas: 'st-suspeitas', limpa: 'st-limpa', 'em-inspecao': 'st-andamento', nunca: 'st-nunca' };
const MARCA_DA_REGRA = { 'de-pe': '✓', quebrada: '✕', 'nao-testada': '○' } as const;
const TIPO_DO_APRENDIZADO: Record<string, string> = { negocio: 'Negócio', sistema: 'Sistema', inspecao: 'Inspeção', 'falso-alarme': 'Alarme falso' };

/** As frases prontas que a pessoa copia e manda ao Claude Code. */
export const FRASES = {
  autorizar: 'Ronda, pode fazer requisições no meu sistema, com contas que você mesmo criar, para comprovar o que encontrou.',
  inspecionar: 'Ronda, inspecione a segurança do meu sistema.',
  corrigirNegocio: 'Ronda, no meu negócio está errado: ',
  propostas: 'Ronda, me mostre as sugestões para melhorar o Ronda e o texto que seria enviado.',
  pendencias: 'Ronda, me mostre as decisões que esperam por mim.',
};

const VEREDITO: Record<string, string> = { vazou: 'conseguiu', protegido: 'foi recusada', inconclusivo: 'inconclusiva' };

/** A prova gravada, em linhas: o controle (quem tem direito) e a tentativa (quem não devia). */
function provaGravada(a: AchadoNoPainel): string {
  if (!a.evidencias.length) return a.prova ? `<div><b>Comprovação:</b> ${texto(a.prova)}</div>` : '';
  return a.evidencias
    .map(
      (e) => `<div class="prova"><b>Comprovação ${esc(e.id)}</b> <span class="pequeno">(${esc(e.prova)}; a tentativa ${esc(VEREDITO[e.veredito] ?? e.veredito)})</span>
        <ul class="lista">${e.controle ? `<li><b>Quem tem direito:</b> ${texto(e.controle)}</li>` : ''}<li><b>A tentativa:</b> ${texto(e.tentativa)}</li></ul>
        <div>${texto(e.conclusao)}</div></div>`,
    )
    .join('');
}

function pedido(frase: string, rotulo = 'Peça ao Claude Code'): string {
  return `<div class="pedido"><b>${esc(rotulo)}</b> <span class="frase">“${texto(frase)}”</span></div>`;
}

// ---------------------------------------------------------------------------------------------------------
// As áreas

function vulnerabilidade(a: AchadoNoPainel): string {
  const estado = a.publicacao === 'aguardando' ? 'corrigida no código, aguardando publicação' : a.publicacao === 'publicada' ? 'corrigida no ar, falta refazer a comprovação' : '';
  return `<details class="item">
    <summary><span class="sev s-${a.perigo ?? 'sem'}">${esc(GRAVIDADE[a.perigo ?? ''] ?? 'Sem gravidade')}</span><span class="titulo">${texto(a.titulo)}</span><span class="pequeno">${esc(COMO_FOI[a.nivel] ?? a.nivel)}${estado ? ` · ${esc(estado)}` : ''}</span><span class="fid">${esc(a.id)}</span></summary>
    <div class="corpo">
      ${a.descricao ? `<div><div class="rotulo">Descrição</div><div>${texto(a.descricao)}</div></div>` : ''}
      ${a.risco ? `<div><div class="rotulo">Risco</div><div>${texto(a.risco)}</div></div>` : ''}
      ${a.corrigir ? `<div><div class="rotulo">Como corrigir</div><div>${texto(a.corrigir)}</div></div>` : ''}
      ${!a.corrigir && a.classeConserto ? `<div><div class="rotulo">Como corrigir</div><div>${texto(a.classeConserto)}</div></div>` : ''}
      ${estado ? '' : pedido(a.pedido)}
      <details class="tecnico"><summary>Detalhes técnicos</summary><div class="tecnico-corpo">
        <div><b>Parte:</b> <code>${texto(a.parte)}</code>${a.objetos.length > 1 || a.objetos[0] !== a.parte ? ` · ${a.objetos.map((o) => `<code>${texto(o)}</code>`).join(' ')}` : ''}</div>
        <div><b>Quem consegue:</b> ${texto(a.atorNome ?? a.ator)}${a.regra ? ` · quebra a regra ${esc(a.regra)}` : ''}${a.classe ? ` · ${a.classeTitulo ? `${texto(a.classeTitulo)} (<code>${esc(a.classe)}</code>, do catálogo)` : `classe ${esc(a.classe)} do catálogo`}` : ''}</div>
        ${a.causa ? `<div><b>Causa:</b> ${texto(a.causa)}</div>` : ''}
        ${provaGravada(a)}
        <div class="pequeno">Última anotação (${esc(dia(a.ultimo.data))}): ${texto(a.ultimo.nota)}</div>
      </div></details>
    </div>
  </details>`;
}

function suspeita(a: AchadoNoPainel): string {
  return `<details class="item susp">
    <summary><span class="sev-susp">Suspeita</span><span class="titulo">${texto(a.titulo)}</span>${a.perigo ? `<span class="pequeno">gravidade provável: ${esc((GRAVIDADE[a.perigo] ?? '').toLowerCase())}</span>` : ''}<span class="fid">${esc(a.id)}</span></summary>
    <div class="corpo">
      ${a.motivo ? `<div><div class="rotulo">Por que ainda é suspeita</div><div>${texto(a.motivo)}</div></div>` : ''}
      ${a.descricao ? `<div><div class="rotulo">O que o código mostra</div><div>${texto(a.descricao)}</div></div>` : ''}
      ${a.risco ? `<div><div class="rotulo">Risco, se for confirmada</div><div>${texto(a.risco)}</div></div>` : ''}
      ${pedido(a.pedido)}
    </div>
  </details>`;
}

function area(a: AreaNoPainel, primeira: boolean): string {
  const contagem = [a.vulnerabilidades.length ? plural(a.vulnerabilidades.length, 'vulnerabilidade', 'vulnerabilidades') : '', a.suspeitas.length ? plural(a.suspeitas.length, 'suspeita', 'suspeitas') : ''].filter(Boolean).join(' · ');
  const partes = a.partes ? `${a.olhadas} de ${plural(a.partes, 'parte conferida', 'partes conferidas')}` : '';
  const rodape = [contagem, partes, a.ultima ? `inspecionada em ${dia(a.ultima)}` : ''].filter(Boolean).join(' · ');
  const vazio =
    a.status === 'nunca'
      ? 'Esta área ainda não foi inspecionada.'
      : a.status === 'em-inspecao'
        ? 'A inspeção está em andamento: as vulnerabilidades aparecem aqui à medida que forem comprovadas.'
        : 'Nenhuma vulnerabilidade aberta até onde o Ronda olhou.';
  const proximo = a.status === 'nunca' ? `Ronda, inspecione a área ${a.titulo}.` : a.vulnerabilidades.length ? `Ronda, corrija as vulnerabilidades da área ${a.titulo}.` : `Ronda, inspecione de novo a área ${a.titulo}.`;
  return `<details class="area"${primeira && a.status !== 'nunca' && a.status !== 'limpa' ? ' open' : ''}>
    <summary><span class="status ${CLASSE_DO_STATUS[a.status]}">${esc(ROTULO_DO_STATUS[a.status])}</span><span class="nome">${texto(a.titulo)}</span>${a.desatualizada ? '<span class="chip-velha">mudou no ar depois da inspeção</span>' : ''}<span class="rodape">${esc(rodape)}</span></summary>
    <div class="area-corpo">
      ${a.descricao ? `<p class="explica">${texto(a.descricao)}</p>` : ''}
      ${a.atores.length ? `<p class="pequeno">Quem usa: ${a.atores.map(texto).join(', ')}.</p>` : ''}
      ${a.regras.length ? `<ul class="regras">${a.regras.map((r) => `<li class="regra r-${r.estado}"><span class="marca">${MARCA_DA_REGRA[r.estado]}</span><span>${texto(r.texto)}</span></li>`).join('')}</ul>` : ''}
      ${a.vulnerabilidades.length ? `<h3>Vulnerabilidades (${a.vulnerabilidades.length})</h3>${a.vulnerabilidades.map(vulnerabilidade).join('\n')}` : ''}
      ${a.suspeitas.length ? `<h3>Suspeitas (${a.suspeitas.length})</h3><p class="pequeno">O código indica, mas ainda falta comprovar. Não entram na contagem de vulnerabilidades.</p>${a.suspeitas.map(suspeita).join('\n')}` : ''}
      ${!a.vulnerabilidades.length && !a.suspeitas.length ? `<p class="pequeno">${vazio}</p>` : ''}
      ${a.status === 'em-inspecao' ? '' : pedido(proximo)}
    </div>
  </details>`;
}

// ---------------------------------------------------------------------------------------------------------
// Seu negócio

function regra(r: RegraNoPainel): string {
  const quando = r.estado === 'nao-testada' ? 'ainda não testada' : `${ROTULO_DA_REGRA[r.estado].toLowerCase()}${r.testadaEm ? `, testada em ${dia(r.testadaEm)}` : ''}`;
  return `<li class="regra r-${r.estado}"><span class="marca">${MARCA_DA_REGRA[r.estado]}</span><span>${texto(r.texto)} <span class="pequeno">(${esc(quando)}${r.achados.length && r.estado === 'quebrada' ? `; ${r.achados.map(esc).join(', ')}` : ''})</span></span></li>`;
}

function seuNegocio(s: Situacao): string {
  const n = s.negocio;
  if (!n) return `<p>O Ronda ainda não conhece o seu negócio. Na primeira inspeção, ele lê o sistema e escreve aqui quem usa, o que cada um pode fazer e as regras que nunca podem quebrar.</p>${pedido(FRASES.inspecionar)}`;
  const atores = n.atores
    .map(
      (a) => `<div class="ator">
      <div class="ator-nome">${texto(a.nome)}${a.id === SEM_LOGIN ? ' <span class="pequeno">(quem não entrou no sistema)</span>' : ''}</div>
      ${a.descricao ? `<div class="pequeno">${texto(a.descricao)}</div>` : ''}
      ${a.pode.length ? `<div class="rotulo-pode">Pode</div><ul class="lista">${a.pode.map((x) => `<li>${texto(x)}</li>`).join('')}</ul>` : ''}
      ${a.nao_pode.length ? `<div class="rotulo-pode">Não pode</div><ul class="lista">${a.nao_pode.map((x) => `<li>${texto(x)}</li>`).join('')}</ul>` : ''}
    </div>`,
    )
    .join('\n');
  const quebradas = s.regras.filter((r) => r.estado === 'quebrada').length;
  return `
    ${n.resumo ? `<p>${texto(n.resumo)}</p>` : ''}
    <h3>Quem usa o sistema</h3>
    <div class="atores">${atores}</div>
    ${n.valores.length ? `<h3>O que vale dinheiro</h3><ul class="lista">${n.valores.map((v) => `<li>${texto(v.nome)}${v.porque ? ` <span class="pequeno">(${texto(v.porque)})</span>` : ''}</li>`).join('')}</ul>` : ''}
    <h3>As regras que nunca podem quebrar</h3>
    <p class="pequeno">✓ testada e de pé · ✕ quebrada (uma vulnerabilidade comprovada) · ○ ainda não testada${quebradas ? ` · ${plural(quebradas, 'regra quebrada', 'regras quebradas')} agora` : ''}</p>
    <ul class="regras">${s.regras.map(regra).join('')}</ul>
    <div class="errado"><p><b>Está errado?</b> O Ronda escreveu isto lendo o sistema. Se algo não é assim no seu negócio, diga ao Claude Code, do seu jeito, e ele ajusta.</p>${pedido(`${FRASES.corrigirNegocio}…`, 'Peça ao Claude')}</div>`;
}

// ---------------------------------------------------------------------------------------------------------
// O que o Ronda aprendeu

function aprendeu(s: Situacao): string {
  const itens = [...s.aprendizado].sort((x, y) => y.data.localeCompare(x.data)).slice(0, 8);
  const pendentes = s.propostas.filter((p) => !p.enviada);
  const enviadas = s.propostas.length - pendentes.length;
  if (!itens.length && !s.propostas.length) return '';
  const linha = (a: Aprendizado) => `<li><span class="quando">${esc(dia(a.data))}</span><span class="tipo">${esc(TIPO_DO_APRENDIZADO[a.tipo] ?? a.tipo)}</span><span>${texto(a.texto)}</span></li>`;
  return `<section class="cartao">
    <h2>O que o Ronda aprendeu</h2>
    ${itens.length ? `<ul class="linha-do-tempo">${itens.map(linha).join('')}</ul>${s.aprendizado.length > itens.length ? `<p class="pequeno">E mais ${s.aprendizado.length - itens.length} em <code>.ronda/aprendizado.json</code>.</p>` : ''}` : ''}
    ${
      pendentes.length
        ? `<div class="sugestoes"><p><b>${plural(pendentes.length, 'sugestão', 'sugestões')} para melhorar o Ronda</b>, anônimas: só a ideia, sem nada do seu sistema. Elas só saem deste computador se você disser sim.</p>${pedido(FRASES.propostas)}</div>`
        : ''
    }
    ${enviadas ? `<p class="pequeno">${plural(enviadas, 'sugestão já foi enviada', 'sugestões já foram enviadas')} ao Ronda, com o seu sim.</p>` : ''}
  </section>`;
}

// ---------------------------------------------------------------------------------------------------------
// A página

function barra(rotulo: string, pct: number, detalhe: string): string {
  const p = Math.max(0, Math.min(100, Math.round(pct)));
  return `<div class="barra"><div class="barra-topo"><span>${esc(rotulo)}</span><b>${p}%</b></div><div class="trilho"><div class="cheio" style="width:${p}%"></div></div><div class="pequeno">${esc(detalhe)}</div></div>`;
}

function cabecalhoDoAr(s: Situacao): string {
  const c = s.ar.codigo;
  if (c?.origem === 'producao') {
    return `<p class="ar">Reflete o que está no ar${s.ar.publicadoEm ? ` (publicado em ${esc(dataBr(s.ar.publicadoEm))})` : ''}. <details class="de-onde"><summary>de onde vem</summary>${texto(s.ar.frase)}</details></p>`;
  }
  return `<p class="ar">${texto(s.ar.frase)}</p>`;
}

const CSS = `
  :root { --fundo:#f6f7f9; --cartao:#fff; --texto:#1b1f24; --apagado:#5b6470; --borda:#dfe3e8; --codigo:#eceef1; --destaque:#3f5f9e;
    --verm-f:#f8ebea; --verm-t:#8a3a33; --verde-f:#e9f2ec; --verde-t:#2f5e40; --azul-f:#e9eef8; --azul-t:#36518a; --cinza-f:#eceef1; --cinza-t:#4a525c; --aviso:#f8f3e6; --pedido:#f3f6fb; --pedido-b:#d3dcec; }
  @media (prefers-color-scheme: dark) { :root { --fundo:#111418; --cartao:#1a1e24; --texto:#e6e9ed; --apagado:#9aa3ae; --borda:#2c323a; --codigo:#232830; --destaque:#9fb4de;
    --verm-f:#33201e; --verm-t:#e3aaa3; --verde-f:#19291f; --verde-t:#9ccbad; --azul-f:#1c2538; --azul-t:#aebfe3; --cinza-f:#2a3038; --cinza-t:#b8c0ca; --aviso:#302816; --pedido:#1b2230; --pedido-b:#2f3a4e; } }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--fundo); color:var(--texto); font:15px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif; }
  main { max-width:1040px; margin:0 auto; padding:20px 16px 48px; display:flex; flex-direction:column; gap:16px; }
  h1 { font-size:24px; margin:0 0 2px; } h2 { font-size:18px; margin:0 0 8px; } h3 { font-size:14px; margin:14px 0 6px; }
  p { margin:0; } code { font-family:ui-monospace,Consolas,monospace; font-size:13px; background:var(--codigo); border-radius:4px; padding:0 5px; overflow-wrap:anywhere; }
  .pequeno { color:var(--apagado); font-size:13px; }
  .ar { font-size:13px; color:var(--apagado); margin-top:2px; }
  details.de-onde { display:inline; } details.de-onde > summary { display:inline; cursor:pointer; color:var(--destaque); }
  .aviso { background:var(--aviso); border:1px solid var(--borda); border-radius:10px; padding:10px 14px; }
  .autorizar { background:var(--cartao); border:1px solid var(--pedido-b); border-radius:10px; padding:12px 14px; display:flex; flex-direction:column; gap:8px; }
  .autorizar > b { font-size:15px; }
  .numeros { display:grid; grid-template-columns:repeat(auto-fit,minmax(200px,1fr)); gap:12px; }
  .numero, .cartao { background:var(--cartao); border:1px solid var(--borda); border-radius:10px; padding:12px 14px; }
  .numero b { display:block; font-size:26px; line-height:1.25; } .numero span { color:var(--apagado); font-size:13px; }
  .evolucao { display:grid; grid-template-columns:repeat(auto-fit,minmax(240px,1fr)); gap:14px 24px; }
  .barra-topo { display:flex; justify-content:space-between; font-size:14px; }
  .trilho { height:8px; background:var(--cinza-f); border-radius:999px; overflow:hidden; margin:4px 0 2px; } .cheio { height:100%; background:var(--destaque); border-radius:999px; }
  .abas > input { position:absolute; opacity:0; pointer-events:none; }
  .rotulos { display:flex; gap:4px; border-bottom:1px solid var(--borda); margin-bottom:12px; }
  .rotulos label { cursor:pointer; padding:8px 14px; font-weight:600; color:var(--apagado); border:1px solid transparent; border-bottom:0; border-radius:8px 8px 0 0; margin-bottom:-1px; }
  .painel { display:none; flex-direction:column; gap:8px; }
  #aba-areas:checked ~ .rotulos label[for="aba-areas"], #aba-negocio:checked ~ .rotulos label[for="aba-negocio"] { color:var(--texto); background:var(--cartao); border-color:var(--borda); }
  #aba-areas:checked ~ .p-areas, #aba-negocio:checked ~ .p-negocio { display:flex; }
  .abas > input:focus-visible ~ .rotulos { outline:2px solid var(--destaque); outline-offset:2px; }
  details.area, details.item { background:var(--cartao); border:1px solid var(--borda); border-radius:10px; }
  details.item { background:var(--fundo); } details.item.susp { background:var(--cartao); border-style:dashed; }
  summary { cursor:pointer; display:flex; flex-wrap:wrap; align-items:center; gap:8px 10px; padding:11px 14px; }
  summary .nome, summary .titulo { font-weight:600; flex:1 1 260px; overflow-wrap:anywhere; }
  .rodape { color:var(--apagado); font-size:13px; }
  .area-corpo { padding:4px 14px 14px; border-top:1px solid var(--borda); display:flex; flex-direction:column; gap:8px; }
  .explica { margin-top:8px; color:var(--cinza-t); font-size:14px; }
  .corpo { padding:2px 14px 12px; display:grid; gap:10px; font-size:14px; } .rotulo { font-weight:700; }
  .status, .sev, .sev-susp, .chip-velha { white-space:nowrap; border-radius:999px; padding:1px 9px; font-size:12px; font-weight:600; }
  .st-vulneravel { background:var(--verm-f); color:var(--verm-t); } .st-suspeitas { border:1px dashed var(--apagado); color:var(--cinza-t); }
  .st-limpa { background:var(--verde-f); color:var(--verde-t); } .st-andamento { background:var(--azul-f); color:var(--azul-t); } .st-nunca { background:var(--cinza-f); color:var(--cinza-t); }
  .sev { border-radius:6px; background:var(--cinza-f); color:var(--cinza-t); } .s-critico, .s-alto { background:var(--verm-f); color:var(--verm-t); }
  .sev-susp { border-radius:6px; border:1px dashed var(--apagado); color:var(--cinza-t); } .chip-velha { background:var(--aviso); }
  .fid { font:600 12px ui-monospace,Consolas,monospace; color:var(--apagado); border:1px solid var(--borda); border-radius:6px; padding:1px 6px; }
  .pedido { border:1px solid var(--pedido-b); background:var(--pedido); border-radius:8px; padding:8px 10px; display:flex; flex-wrap:wrap; gap:4px 8px; font-size:14px; }
  .pedido b { font-size:12px; color:var(--azul-t); } .pedido .frase { user-select:all; }
  details.tecnico { border-top:1px solid var(--borda); padding-top:6px; } details.tecnico > summary { padding:4px 0; font-size:13px; color:var(--destaque); }
  .tecnico-corpo { display:grid; gap:6px; font-size:13px; }
  .prova { border-left:3px solid var(--borda); padding-left:8px; display:grid; gap:2px; }
  .arquivadas { margin-top:8px; font-size:14px; color:var(--cinza-t); }
  .atores { display:grid; grid-template-columns:repeat(auto-fit,minmax(230px,1fr)); gap:10px; }
  .ator { background:var(--cartao); border:1px solid var(--borda); border-radius:10px; padding:10px 12px; font-size:14px; }
  .ator-nome { font-weight:700; } .rotulo-pode { font-size:12px; font-weight:700; color:var(--apagado); margin-top:6px; }
  ul.lista { margin:2px 0 0; padding-left:18px; }
  ul.regras { list-style:none; padding:0; margin:0; display:grid; gap:6px; } ul.regras li { display:flex; gap:10px; align-items:flex-start; }
  .marca { display:inline-flex; align-items:center; justify-content:center; width:20px; height:20px; border-radius:999px; font-size:12px; font-weight:800; flex:none; margin-top:1px; }
  .r-de-pe .marca { background:var(--verde-f); color:var(--verde-t); } .r-quebrada .marca { background:var(--verm-f); color:var(--verm-t); } .r-nao-testada .marca { background:var(--cinza-f); color:var(--cinza-t); }
  .errado { margin-top:14px; display:flex; flex-direction:column; gap:6px; font-size:14px; }
  ul.linha-do-tempo { list-style:none; padding:0; margin:0; display:grid; gap:6px; font-size:14px; }
  ul.linha-do-tempo li { display:grid; grid-template-columns:90px 100px 1fr; gap:8px; }
  .quando, .tipo { color:var(--apagado); font-size:13px; }
  .sugestoes { margin-top:12px; display:flex; flex-direction:column; gap:6px; font-size:14px; }
  footer { margin-top:20px; }
  @media (max-width:560px) { ul.linha-do-tempo li { grid-template-columns:1fr; gap:0; } }
`;

export function paginaDaSituacao(s: Situacao, versao = ''): string {
  const n = s.numeros;
  const ev = s.evolucao;
  const avisos = [
    ...s.avisos.map((a) => `<div class="aviso">${texto(a)}</div>`),
    s.areas.some((a) => a.desatualizada) ? `<div class="aviso">O que está no ar mudou depois da última inspeção de ${s.areas.filter((a) => a.desatualizada).map((a) => texto(a.titulo)).join(', ')}.</div>` : '',
    s.rodadaAberta ? `<div class="aviso">Inspeção em andamento desde ${esc(dataBr(s.rodadaAberta.aberta_em))}.</div>` : '',
  ].join('\n');
  const autorizar = s.autorizacao
    ? ''
    : `<div class="autorizar"><b>${
        n.suspeitas ? `Autorize as comprovações para transformar ${plural(n.suspeitas, 'suspeita', 'suspeitas')} em certeza.` : 'Autorize as comprovações para que o Ronda transforme suspeita em certeza.'
      }</b><span class="pequeno">O Ronda faz poucas requisições no seu próprio sistema, só com contas que ele mesmo criar, sem apagar nada e sem tocar em dado de cliente. Você autoriza uma vez só.</span>${pedido(FRASES.autorizar, 'Envie ao Claude Code')}</div>`;
  const regras = ev.negocio.regras;
  const negocioPct = regras ? (ev.negocio.testadas / regras) * 100 : 0;
  const inicio = !s.areas.length && !s.negocio ? `<div class="cartao"><b>O Ronda ainda não inspecionou este sistema.</b> ${pedido(FRASES.inspecionar)}</div>` : '';
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'none'; img-src data:">
<title>Segurança do sistema: ${esc(mascarar(s.projeto))}</title>
<style>${CSS}</style>
</head>
<body>
<main>
  <header>
    <h1>${texto(s.projeto)}</h1>
    <p class="pequeno">${s.ultimaInspecao ? `Última inspeção em ${esc(dataBr(s.ultimaInspecao))}` : 'Ainda sem inspeção'} · Este painel é só de consulta: as correções e as inspeções são feitas pelo Claude Code.</p>
    ${cabecalhoDoAr(s)}
  </header>
  ${avisos}
  ${autorizar}
  ${s.pendencias ? `<div class="autorizar"><b>${s.pendencias === 1 ? '1 decisão do seu negócio espera você.' : `${s.pendencias} decisões do seu negócio esperam você.`}</b><span class="pequeno">A inspeção segue sem elas; a resposta entra na próxima rodada.</span>${pedido(FRASES.pendencias)}</div>` : ''}
  ${inicio}
  <div class="numeros">
    <div class="numero"><b>${n.vulnerabilidades}</b><span>${n.vulnerabilidades === 1 ? 'vulnerabilidade comprovada' : 'vulnerabilidades comprovadas'}</span></div>
    <div class="numero"><b>${n.suspeitas}</b><span>${n.suspeitas === 1 ? 'suspeita, falta comprovar' : 'suspeitas, falta comprovar'}</span></div>
    <div class="numero"><b>${n.aguardandoPublicacao}</b><span>${n.aguardandoPublicacao === 1 ? 'corrigida, aguardando publicação' : 'corrigidas, aguardando publicação'}</span></div>
  </div>
  <section class="cartao">
    <h2>Evolução</h2>
    <div class="evolucao">
      ${barra('Sistema conferido', ev.conferido.pct, ev.conferido.total ? `${ev.conferido.conferidas} de ${plural(ev.conferido.total, 'parte', 'partes')} do sistema${ev.conferido.puladas ? `; ${plural(ev.conferido.puladas, 'ficou de fora nesta rodada', 'ficaram de fora nesta rodada')}` : ''}` : 'o Ronda ainda não listou as partes do sistema')}
      ${barra('Negócio conhecido', negocioPct, regras ? `${plural(ev.negocio.atores, 'tipo de usuário', 'tipos de usuário')} e ${plural(regras, 'regra', 'regras')}; ${ev.negocio.testadas} ${ev.negocio.testadas === 1 ? 'testada' : 'testadas'}` : 'o Ronda ainda não escreveu as regras do seu negócio')}
      ${barra('Vulnerabilidades fechadas', ev.fechadas.total ? (ev.fechadas.fechadas / ev.fechadas.total) * 100 : 0, ev.fechadas.total ? `${ev.fechadas.fechadas} de ${ev.fechadas.total}, fechadas com uma nova comprovação` : 'nenhuma vulnerabilidade comprovada até agora')}
    </div>
  </section>
  <section class="abas">
    <input type="radio" name="aba" id="aba-areas" checked>
    <input type="radio" name="aba" id="aba-negocio">
    <div class="rotulos"><label for="aba-areas">Áreas</label><label for="aba-negocio">Seu negócio</label></div>
    <div class="painel p-areas">
      ${s.areas.length ? '<p class="pequeno">As áreas mais graves aparecem primeiro. Vulnerabilidade é o que foi comprovado; suspeita é o que o código indica e ainda falta comprovar.</p>' : '<p class="pequeno">As áreas do sistema aparecem aqui depois da primeira inspeção.</p>'}
      ${s.areas.map((a, i) => area(a, i === 0)).join('\n')}
      ${
        s.arquivadas.length
          ? `<div class="arquivadas"><b>Saíram do sistema</b> <span class="pequeno">(a tela não existe mais no que está no ar; o histórico fica guardado)</span><ul class="lista">${s.arquivadas
              .map((a) => `<li>${texto(a.titulo)} <span class="pequeno">desde ${esc(dia(a.em))}: ${texto(a.motivo)}${a.achados ? `; ${plural(a.achados, 'achado', 'achados')} no histórico` : ''}</span></li>`)
              .join('')}</ul></div>`
          : ''
      }
    </div>
    <div class="painel p-negocio">
      ${seuNegocio(s)}
    </div>
  </section>
  ${aprendeu(s)}
  <footer class="pequeno">Gerado pelo Ronda${versao ? ` ${esc(versao.replace(/^ronda /, ''))}` : ''} em ${esc(dataBr(s.geradoEm))}. Esta página fica só nesta máquina.</footer>
</main>
</body>
</html>
`;
}
