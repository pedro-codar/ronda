// A página do painel: um HTML só, com o CSS dentro, sem script e sem nada da internet (a CSP não deixa carregar
// nem rodar nada; as abas são botões de rádio). Fica em .ronda/dados/situacao.html, fora do git do projeto, porque
// mostra vulnerabilidades.
//
// De cima para baixo: o cabeçalho (o projeto, a última inspeção e o que está no ar); os avisos, só quando existem
// (entre eles, as correções que ainda não estão no ar); a linha da autorização, só enquanto falta o sim; os três
// cartões (vulnerabilidades comprovadas, suspeitas, sistema conferido); logo abaixo, o placar das comprovadas por
// gravidade, com o que define cada uma num balão de CSS (o ⓘ abre no mouse e no foco do teclado); as áreas, todas
// fechadas; e a linha para corrigir o negócio. Cada área diz quem a usa e as regras dela; a que saiu do sistema fica numa lista curta, com o
// histórico. Cada vulnerabilidade mostra, nos detalhes técnicos, a prova gravada (o controle e a tentativa, sem corpo
// de resposta). Tudo o que vem dos dados passa por `texto()`: tira segredo e escapa o HTML. Com a pessoa, as palavras
// são "vulnerabilidade" e "comprovação". O mapa do negócio e o aprendizado continuam em .ronda/, fora da página.
import { DANGERS, O_QUE_DEFINE_A_GRAVIDADE } from '../achados.ts';
import { fraseDoErro } from '../agenda.ts';
import { mascarar } from '../guard.ts';
import { ROTULO_DA_REGRA } from '../negocio.ts';
import { ROTULO_DO_STATUS, type AchadoNoPainel, type AreaNoPainel, type Situacao } from './dados.ts';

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
const GRAVIDADE_PLURAL: Record<string, string> = { critico: 'Críticas', alto: 'Altas', medio: 'Médias', baixo: 'Baixas' };
export const COMO_FOI: Record<string, string> = { comprovada: 'comprovada', 'confirmada pelo código': 'confirmada pela leitura do código', 'suspeita forte': 'suspeita forte' };
export const CLASSE_DO_STATUS: Record<string, string> = { vulneravel: 'st-vulneravel', suspeitas: 'st-suspeitas', limpa: 'st-limpa', 'em-inspecao': 'st-andamento', nunca: 'st-nunca' };
const MARCA_DA_REGRA = { 'de-pe': '✓', quebrada: '✕', 'nao-testada': '○' } as const;

/** As frases prontas que a pessoa copia e manda ao Claude Code. */
export const FRASES = {
  autorizar: 'Ronda, pode fazer requisições no meu sistema, com contas que você mesmo criar, para comprovar o que encontrou.',
  inspecionar: 'Ronda, inspecione a segurança do meu sistema.',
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

/** "1 correção ainda não está no ar" / "N correções ainda não estão no ar". */
export function fraseDasCorrecoes(n: number): string {
  return n === 1 ? '1 correção ainda não está no ar' : `${n} correções ainda não estão no ar`;
}

/** O que o símbolo da área diz, no balão (mouse e foco) e no aria-label. */
export function dicaDoSinal(a: Pick<AreaNoPainel, 'sinal' | 'ultima'>): string {
  const em = a.ultima ? dia(a.ultima) : '';
  if (a.sinal === 'nunca') return 'Ainda não inspecionada.';
  if (a.sinal === 'mudou') return `O código desta área mudou no ar depois da inspeção${em ? ` de ${em}` : ''}: vale olhar de novo.`;
  return `Conferida na versão que está no ar${em ? ` (inspecionada em ${em})` : ''}.`;
}

/** O símbolo de estado da área: verde (em dia), âmbar (mudou no ar) ou cinza vazado (não inspecionada). */
function sinalDaArea(a: AreaNoPainel): string {
  const dica = esc(dicaDoSinal(a));
  return `<span class="dica dica-area"><span class="sinal si-${a.sinal}" tabindex="0" role="img" aria-label="${dica}"></span><span class="balao" aria-hidden="true">${dica}</span></span>`;
}

function area(a: AreaNoPainel): string {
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
  const foraDoAr = a.vulnerabilidades.filter((f) => f.publicacao === 'aguardando').length;
  return `<details class="area">
    <summary>${sinalDaArea(a)}<span class="status ${CLASSE_DO_STATUS[a.status]}">${esc(ROTULO_DO_STATUS[a.status])}</span><span class="nome">${texto(a.titulo)}</span>${foraDoAr ? `<span class="chip-velha">${esc(fraseDasCorrecoes(foraDoAr))}</span>` : ''}<span class="rodape">${esc(rodape)}</span></summary>
    <div class="area-corpo">
      ${a.descricao ? `<p class="explica">${texto(a.descricao)}</p>` : ''}
      ${a.atores.length ? `<p class="pequeno">Quem usa: ${a.atores.map(texto).join(', ')}.</p>` : ''}
      ${a.regras.length ? `<ul class="regras">${a.regras.map((r) => `<li class="regra r-${r.estado}"><span class="marca" title="${esc(ROTULO_DA_REGRA[r.estado].toLowerCase())}">${MARCA_DA_REGRA[r.estado]}</span><span>${texto(r.texto)}</span></li>`).join('')}</ul>` : ''}
      ${a.vulnerabilidades.length ? `<h3>Vulnerabilidades (${a.vulnerabilidades.length})</h3>${a.vulnerabilidades.map(vulnerabilidade).join('\n')}` : ''}
      ${a.suspeitas.length ? `<h3>Suspeitas (${a.suspeitas.length})</h3><p class="pequeno">O código indica, mas ainda falta comprovar. Não entram na contagem de vulnerabilidades.</p>${a.suspeitas.map(suspeita).join('\n')}` : ''}
      ${!a.vulnerabilidades.length && !a.suspeitas.length ? `<p class="pequeno">${vazio}</p>` : ''}
      ${a.status === 'em-inspecao' ? '' : pedido(proximo)}
    </div>
  </details>`;
}

// ---------------------------------------------------------------------------------------------------------
// A página

/** O terceiro cartão: o percentual do sistema conferido na versão do ar, a barra e de quantas partes. */
function cartaoConferido(c: Situacao['conferido']): string {
  const p = Math.max(0, Math.min(100, Math.round(c.pct)));
  const detalhe = c.total ? `${c.conferidas} de ${plural(c.total, 'parte', 'partes')} do sistema` : 'o Ronda ainda não listou as partes do sistema';
  const extra = [
    c.mudaram ? `${plural(c.mudaram, 'mudou no ar depois de conferida', 'mudaram no ar depois de conferidas')}` : '',
    c.puladas ? `${plural(c.puladas, 'ficou de fora, com o motivo anotado', 'ficaram de fora, com o motivo anotado')}` : '',
  ].filter(Boolean);
  return `<div class="numero"><b>${p}%</b><span>sistema conferido</span><div class="trilho"><div class="cheio" style="width:${p}%"></div></div><span>${esc(detalhe)}</span>${extra.length ? `<span class="extra">${esc(extra.join(' · '))}</span>` : ''}</div>`;
}

/**
 * O placar: as vulnerabilidades comprovadas em aberto (as do primeiro cartão) por gravidade. O zero aparece, discreto.
 * O ⓘ é focável e diz, no balão e no aria-label, o que define a gravidade (a frase de O_QUE_DEFINE_A_GRAVIDADE).
 */
function placarDaGravidade(n: Situacao['numeros']): string {
  const cartoes = DANGERS.map((g) => {
    const qtd = n.porGravidade[g];
    const define = esc(O_QUE_DEFINE_A_GRAVIDADE[g]);
    return `<div class="grav g-${g}${qtd ? '' : ' zero'}"><b>${qtd}</b><span class="grav-nome">${esc(qtd === 1 ? GRAVIDADE[g]! : GRAVIDADE_PLURAL[g]!)}</span><span class="dica"><span class="info" tabindex="0" role="img" aria-label="${define}">ⓘ</span><span class="balao" aria-hidden="true">${define}</span></span></div>`;
  }).join('');
  const sem = n.semGravidade
    ? `<p class="pequeno">${n.semGravidade === 1 ? '1 vulnerabilidade comprovada está sem gravidade anotada.' : `${n.semGravidade} vulnerabilidades comprovadas estão sem gravidade anotada.`}</p>`
    : '';
  return `<div class="gravidades" role="group" aria-label="Vulnerabilidades comprovadas por gravidade">${cartoes}</div>${sem}`;
}

function cabecalhoDoAr(s: Situacao): string {
  const c = s.ar.codigo;
  if (c?.origem === 'producao') {
    return `<p class="ar">Reflete o que está no ar${s.ar.publicadoEm ? ` (publicado em ${esc(dataBr(s.ar.publicadoEm))})` : ''}. <details class="de-onde"><summary>de onde vem</summary>${texto(s.ar.frase)}</details></p>`;
  }
  return `<p class="ar">${texto(s.ar.frase)}</p>`;
}

/** A hora de uma data, curta: "14:05" no mesmo dia de `referencia`; "04/12, 14:05" em outro. */
export function horaCurta(iso: string, referencia: string): string {
  const t = new Date(iso);
  const r = new Date(referencia);
  const p = (n: number) => String(n).padStart(2, '0');
  const hora = `${p(t.getHours())}:${p(t.getMinutes())}`;
  const mesmoDia = t.getFullYear() === r.getFullYear() && t.getMonth() === r.getMonth() && t.getDate() === r.getDate();
  return mesmoDia ? hora : `${p(t.getDate())}/${p(t.getMonth() + 1)}, ${hora}`;
}

/** A explicação de "Como manter atualizado" (o painel desligado). */
export const COMO_MANTER =
  'O painel não acompanha o que está no ar sozinho: ele mostra a última leitura. Peça ao Claude “liga a atualização automática do Ronda”: de hora em hora ele só lê o que está no ar e atualiza esta página, sem inspecionar nem mudar nada, e desliga quando você pedir.';

/** O indicador ao lado de "Áreas": o painel acompanha o ar, está parado numa foto, ou não consegue ler. */
function indicadorDaAtualizacao(s: Situacao): string {
  const u = s.atualizacao;
  const hora = (iso: string) => horaCurta(iso, s.geradoEm);
  if (u.estado === 'ligada') {
    const h = u.em ? hora(u.em) : '';
    return `<p class="vigia v-ligada" role="status"><span class="luz" aria-hidden="true"></span><span>Acompanhando o que está no ar${h ? ` · atualizado ${h.includes('/') ? 'em' : 'às'} ${esc(h)}` : ''}</span></p>`;
  }
  if (u.estado === 'erro' && u.erro) {
    return `<p class="vigia v-erro" role="status"><span class="luz" aria-hidden="true"></span><span>${texto(fraseDoErro(u.erro, hora))}</span></p>`;
  }
  const foto = u.em ? horaCurta(u.em, '1970-01-01T00:00:00Z') : '';
  return `<div class="vigia v-desligada"><span class="luz" aria-hidden="true"></span><span>Painel parado na foto${foto ? ` de ${esc(foto)}` : ''}</span><details class="vigia-mais"><summary>Como manter atualizado</summary><p class="vigia-texto">${esc(COMO_MANTER)}</p></details></div>`;
}

const CSS = `
  :root { --fundo:#f6f7f9; --cartao:#fff; --texto:#1b1f24; --apagado:#5b6470; --borda:#dfe3e8; --codigo:#eceef1; --destaque:#3f5f9e;
    --verm-f:#f8ebea; --verm-t:#8a3a33; --verde-f:#e9f2ec; --verde-t:#2f5e40; --azul-f:#e9eef8; --azul-t:#36518a; --cinza-f:#eceef1; --cinza-t:#4a525c; --aviso:#f8f3e6; --pedido:#f3f6fb; --pedido-b:#d3dcec;
    --g-critico:#cf968f; --g-alto:#e6c2bd; --g-medio:#c4cad2; --g-baixo:#dfe3e8;
    --luz-verde:#2e9d5a; --luz-verde-halo:rgba(46,157,90,.16); --luz-ambar:#d39a2c; --luz-ambar-halo:rgba(211,154,44,.2); --luz-cinza:#a3abb5; }
  @media (prefers-color-scheme: dark) { :root { --fundo:#111418; --cartao:#1a1e24; --texto:#e6e9ed; --apagado:#9aa3ae; --borda:#2c323a; --codigo:#232830; --destaque:#9fb4de;
    --verm-f:#33201e; --verm-t:#e3aaa3; --verde-f:#19291f; --verde-t:#9ccbad; --azul-f:#1c2538; --azul-t:#aebfe3; --cinza-f:#2a3038; --cinza-t:#b8c0ca; --aviso:#302816; --pedido:#1b2230; --pedido-b:#2f3a4e;
    --g-critico:#8c4d46; --g-alto:#5f3d39; --g-medio:#4a525c; --g-baixo:#353b44;
    --luz-verde:#4cc47c; --luz-verde-halo:rgba(76,196,124,.18); --luz-ambar:#e0ac45; --luz-ambar-halo:rgba(224,172,69,.2); --luz-cinza:#6b7480; } }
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
  .numeros { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:12px; }
  @media (max-width:560px) { .numeros { grid-template-columns:1fr; } }
  .numero, .cartao { background:var(--cartao); border:1px solid var(--borda); border-radius:10px; padding:12px 14px; }
  .numero b { display:block; font-size:26px; line-height:1.25; } .numero span { display:block; color:var(--apagado); font-size:13px; }
  .numero .extra { font-size:12px; }
  .gravidades { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:12px; margin-top:-4px; }
  @media (max-width:560px) { .gravidades { grid-template-columns:repeat(2,minmax(0,1fr)); } }
  .grav { position:relative; display:flex; align-items:center; gap:8px; min-width:0; background:var(--cartao); border:1px solid var(--borda); border-left:4px solid var(--g-cor); border-radius:10px; padding:7px 10px 7px 12px; }
  .grav b { font-size:20px; line-height:1.2; } .grav .grav-nome { flex:1; min-width:0; color:var(--apagado); font-size:13px; overflow-wrap:anywhere; }
  .g-critico { --g-cor:var(--g-critico); } .g-alto { --g-cor:var(--g-alto); } .g-medio { --g-cor:var(--g-medio); } .g-baixo { --g-cor:var(--g-baixo); }
  .grav.zero { --g-cor:var(--borda); } .grav.zero b { color:var(--apagado); font-weight:500; }
  .info { display:inline-flex; align-items:center; justify-content:center; width:22px; height:22px; border-radius:999px; color:var(--apagado); font-size:15px; cursor:help; }
  .info:focus-visible { outline:2px solid var(--destaque); outline-offset:1px; }
  .balao { display:none; position:absolute; z-index:5; top:calc(100% + 6px); left:0; width:min(260px, calc(100vw - 32px)); background:var(--cartao); color:var(--texto); border:1px solid var(--borda); border-radius:8px; padding:8px 10px; font-size:13px; line-height:1.45; box-shadow:0 4px 14px rgba(0,0,0,.14); }
  .dica:hover .balao, .dica:focus-within .balao { display:block; }
  .grav:nth-child(-n+2) .balao { left:0; right:auto; } .grav:nth-child(n+3) .balao { left:auto; right:0; }
  @media (max-width:560px) { .grav:nth-child(odd) .balao { left:0; right:auto; } .grav:nth-child(even) .balao { left:auto; right:0; } }
  .publicacao { font-size:13px; color:var(--cinza-t); border-left:3px solid var(--borda); padding:2px 10px; }
  .areas { display:flex; flex-direction:column; gap:8px; }
  .areas-topo { display:flex; flex-wrap:wrap; align-items:center; gap:4px 16px; } .areas-topo h2 { margin:0; }
  .vigia { position:relative; display:inline-flex; align-items:flex-start; gap:4px 8px; margin:0; font-size:13px; line-height:20px; color:var(--apagado); }
  .v-desligada { flex-wrap:wrap; }
  .luz { width:10px; height:10px; margin-top:5px; border-radius:999px; flex:none; }
  .v-ligada .luz { background:var(--luz-verde); box-shadow:0 0 0 3px var(--luz-verde-halo), 0 0 9px var(--luz-verde); }
  .v-erro .luz { background:var(--luz-ambar); box-shadow:0 0 0 3px var(--luz-ambar-halo); } .v-erro { color:var(--texto); }
  .v-desligada .luz { border:2px solid var(--luz-cinza); }
  details.vigia-mais > summary { display:inline; padding:0; color:var(--destaque); cursor:pointer; }
  details.vigia-mais > summary::-webkit-details-marker { display:none; }
  .vigia-texto { position:absolute; z-index:5; top:calc(100% + 6px); left:0; width:min(400px, calc(100vw - 32px)); background:var(--cartao); color:var(--texto); border:1px solid var(--borda); border-radius:8px; padding:8px 10px; font-size:13px; line-height:1.45; box-shadow:0 4px 14px rgba(0,0,0,.14); }
  .dica-area { position:relative; display:inline-flex; align-items:center; padding:4px; margin:-4px 0 -4px -4px; }
  .dica-area .balao { left:-6px; width:min(280px, calc(100vw - 48px)); font-weight:400; }
  .sinal { display:inline-block; width:10px; height:10px; border-radius:999px; cursor:help; }
  .sinal:focus-visible { outline:2px solid var(--destaque); outline-offset:3px; }
  .si-em-dia { background:var(--luz-verde); box-shadow:0 0 0 3px var(--luz-verde-halo), 0 0 7px var(--luz-verde); }
  .si-mudou { background:var(--luz-ambar); box-shadow:0 0 0 3px var(--luz-ambar-halo); }
  .si-nunca { border:2px solid var(--luz-cinza); }
  .negocio { font-size:13px; }
  .trilho { height:8px; background:var(--cinza-f); border-radius:999px; overflow:hidden; margin:4px 0 2px; } .cheio { height:100%; background:var(--destaque); border-radius:999px; }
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
  ul.lista { margin:2px 0 0; padding-left:18px; }
  ul.regras { list-style:none; padding:0; margin:0; display:grid; gap:6px; } ul.regras li { display:flex; gap:10px; align-items:flex-start; }
  .marca { display:inline-flex; align-items:center; justify-content:center; width:20px; height:20px; border-radius:999px; font-size:12px; font-weight:800; flex:none; margin-top:1px; }
  .r-de-pe .marca { background:var(--verde-f); color:var(--verde-t); } .r-quebrada .marca { background:var(--verm-f); color:var(--verm-t); } .r-nao-testada .marca { background:var(--cinza-f); color:var(--cinza-t); }
  footer { margin-top:20px; }
`;

export function paginaDaSituacao(s: Situacao, versao = ''): string {
  const n = s.numeros;
  const avisos = [
    ...s.avisos.map((a) => `<div class="aviso">${texto(a)}</div>`),
    s.areas.some((a) => a.desatualizada) ? `<div class="aviso">O que está no ar mudou depois da última inspeção de ${s.areas.filter((a) => a.desatualizada).map((a) => texto(a.titulo)).join(', ')}.</div>` : '',
    s.rodadaAberta ? `<div class="aviso">Inspeção em andamento desde ${esc(dataBr(s.rodadaAberta.aberta_em))}.</div>` : '',
  ].join('\n');
  // Só quando existe: a vulnerabilidade corrigida no código que ainda não chegou ao que está no ar.
  const publicacao = n.aguardandoPublicacao
    ? `<p class="publicacao">${n.aguardandoPublicacao === 1 ? '1 vulnerabilidade corrigida no código ainda não está no ar.' : `${n.aguardandoPublicacao} vulnerabilidades corrigidas no código ainda não estão no ar.`}</p>`
    : '';
  const autorizar = s.autorizacao
    ? ''
    : `<div class="autorizar"><b>${
        n.suspeitas ? `Autorize as comprovações para transformar ${plural(n.suspeitas, 'suspeita', 'suspeitas')} em certeza.` : 'Autorize as comprovações para que o Ronda transforme suspeita em certeza.'
      }</b><span class="pequeno">O Ronda faz poucas requisições no seu próprio sistema, só com contas que ele mesmo criar, sem apagar nada e sem tocar em dado de cliente. Você autoriza uma vez só.</span>${pedido(FRASES.autorizar, 'Envie ao Claude Code')}</div>`;
  const inicio = !s.areas.length ? `<div class="cartao"><b>O Ronda ainda não inspecionou este sistema.</b> ${pedido(FRASES.inspecionar)}</div>` : '';
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'none'; img-src data:">
${s.atualizacao.estado === 'desligada' ? '' : '<meta http-equiv="refresh" content="300">\n'}<title>Segurança do sistema: ${esc(mascarar(s.projeto))}</title>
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
  ${publicacao}
  ${autorizar}
  ${s.pendencias ? `<div class="autorizar"><b>${s.pendencias === 1 ? '1 decisão do seu negócio espera você.' : `${s.pendencias} decisões do seu negócio esperam você.`}</b><span class="pequeno">A inspeção segue sem elas; a resposta entra na próxima rodada.</span>${pedido(FRASES.pendencias)}</div>` : ''}
  ${inicio}
  <div class="numeros">
    <div class="numero"><b>${n.vulnerabilidades}</b><span>${n.vulnerabilidades === 1 ? 'vulnerabilidade comprovada' : 'vulnerabilidades comprovadas'}</span></div>
    <div class="numero"><b>${n.suspeitas}</b><span>${n.suspeitas === 1 ? 'suspeita, falta comprovar' : 'suspeitas, falta comprovar'}</span></div>
    ${cartaoConferido(s.conferido)}
  </div>
  ${s.areas.length ? placarDaGravidade(n) : ''}
  <section class="areas">
    <div class="areas-topo"><h2>Áreas</h2>${indicadorDaAtualizacao(s)}</div>
    ${s.areas.length ? '<p class="pequeno">As áreas mais graves aparecem primeiro. Vulnerabilidade é o que foi comprovado; suspeita é o que o código indica e ainda falta comprovar.</p>' : '<p class="pequeno">As áreas do sistema aparecem aqui depois da primeira inspeção.</p>'}
    ${s.areas.map(area).join('\n')}
    ${
      s.arquivadas.length
        ? `<div class="arquivadas"><b>Saíram do sistema</b> <span class="pequeno">(a tela não existe mais no que está no ar; o histórico fica guardado)</span><ul class="lista">${s.arquivadas
            .map((a) => `<li>${texto(a.titulo)} <span class="pequeno">desde ${esc(dia(a.em))}: ${texto(a.motivo)}${a.achados ? `; ${plural(a.achados, 'achado', 'achados')} no histórico` : ''}</span></li>`)
            .join('')}</ul></div>`
        : ''
    }
  </section>
  <p class="pequeno negocio">Algo errado sobre o seu negócio? É só dizer ao Claude.</p>
  <footer class="pequeno">Gerado pelo Ronda${versao ? ` ${esc(versao.replace(/^ronda /, ''))}` : ''} em ${esc(dataBr(s.geradoEm))}. Esta página fica só nesta máquina.</footer>
</main>
</body>
</html>
`;
}
