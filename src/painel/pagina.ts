// A página do painel: um HTML só, com o CSS dentro, sem script e sem nada da internet (a CSP não deixa carregar
// nem rodar nada). Fica em .ronda/dados/situacao.html, fora do git do projeto, porque mostra vulnerabilidades.
//
// De cima para baixo: o nome do projeto, a última inspeção e o que está no ar; os números; e as áreas, cada uma com
// as vulnerabilidades (em duas camadas: a de quem não é técnico e, fechada, a técnica) e as suspeitas; depois, o
// mapa do negócio. Tudo o que vem dos dados passa por `texto()`: tira segredo e escapa o HTML.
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
export const COMO_FOI: Record<string, string> = { comprovada: 'comprovada', 'confirmada pelo código': 'confirmada pela leitura do código', 'suspeita forte': 'suspeita forte' };

function pedido(frase: string): string {
  return `<div class="pedido"><b>Peça ao Claude Code</b> <span class="frase">${texto(frase)}</span></div>`;
}

function vulnerabilidade(a: AchadoNoPainel): string {
  const estado = a.publicacao === 'aguardando' ? 'corrigida no código, aguardando publicação' : a.publicacao === 'publicada' ? 'corrigida no ar, falta refazer a comprovação' : '';
  return `<details class="vuln">
    <summary><span class="selo s-${a.perigo ?? 'sem'}">${esc(GRAVIDADE[a.perigo ?? ''] ?? 'Sem gravidade')}</span><span class="titulo">${texto(a.titulo)}</span><span class="pequeno">${esc(COMO_FOI[a.nivel] ?? a.nivel)}${estado ? ` · ${esc(estado)}` : ''}</span><span class="fid">${esc(a.id)}</span></summary>
    <div class="corpo">
      ${a.descricao ? `<div><div class="rotulo">Descrição</div><div>${texto(a.descricao)}</div></div>` : ''}
      ${a.risco ? `<div><div class="rotulo">Risco</div><div>${texto(a.risco)}</div></div>` : ''}
      ${a.corrigir ? `<div><div class="rotulo">Como corrigir</div><div>${texto(a.corrigir)}</div></div>` : ''}
      ${pedido(a.pedido)}
      <details class="tecnico"><summary>Detalhes técnicos</summary><div class="tecnico-corpo">
        <div><b>Parte:</b> <code>${texto(a.parte)}</code>${a.objetos.length > 1 || a.objetos[0] !== a.parte ? ` · ${a.objetos.map((o) => `<code>${texto(o)}</code>`).join(' ')}` : ''}</div>
        <div><b>Quem consegue:</b> ${texto(a.atorNome ?? a.ator)}${a.regra ? ` · quebra a regra ${esc(a.regra)}` : ''}${a.classe ? ` · classe ${esc(a.classe)}` : ''}</div>
        ${a.causa ? `<div><b>Causa:</b> ${texto(a.causa)}</div>` : ''}
        ${a.prova ? `<div><b>Comprovação:</b> ${texto(a.prova)}</div>` : ''}
        <div class="pequeno">Última anotação (${esc(dia(a.ultimo.data))}): ${texto(a.ultimo.nota)}</div>
      </div></details>
    </div>
  </details>`;
}

function suspeita(a: AchadoNoPainel): string {
  return `<details class="susp">
    <summary><span class="selo-susp">Suspeita</span><span class="titulo">${texto(a.titulo)}</span><span class="fid">${esc(a.id)}</span></summary>
    <div class="corpo">
      ${a.motivo ? `<div><div class="rotulo">Por que ainda é suspeita</div><div>${texto(a.motivo)}</div></div>` : ''}
      ${a.descricao ? `<div><div class="rotulo">O que o código mostra</div><div>${texto(a.descricao)}</div></div>` : ''}
      ${a.corrigir ? `<div><div class="rotulo">Como corrigir</div><div>${texto(a.corrigir)}</div></div>` : ''}
      ${pedido(a.pedido)}
    </div>
  </details>`;
}

export const CLASSE_DO_STATUS: Record<string, string> = { vulneravel: 'st-vulneravel', suspeitas: 'st-suspeitas', limpa: 'st-limpa', 'em-inspecao': 'st-andamento', nunca: 'st-nunca' };

function area(a: AreaNoPainel): string {
  const partes = a.partes ? `${a.olhadas} de ${plural(a.partes, 'parte olhada', 'partes olhadas')}` : '';
  const contagem = [a.vulnerabilidades.length ? plural(a.vulnerabilidades.length, 'vulnerabilidade', 'vulnerabilidades') : '', a.suspeitas.length ? plural(a.suspeitas.length, 'suspeita', 'suspeitas') : ''].filter(Boolean).join(' · ');
  return `<details class="area"${a.status === 'vulneravel' ? ' open' : ''}>
    <summary><span class="nome">${texto(a.titulo)}</span><span class="status ${CLASSE_DO_STATUS[a.status]}">${esc(ROTULO_DO_STATUS[a.status])}</span>${a.desatualizada ? '<span class="chip-velha">mudou no ar depois da inspeção</span>' : ''}<span class="rodape">${[contagem, partes, a.ultima ? `inspecionada em ${dia(a.ultima)}` : ''].filter(Boolean).join(' · ')}</span></summary>
    <div class="area-corpo">
      ${a.descricao ? `<p class="explica">${texto(a.descricao)}</p>` : ''}
      ${a.vulnerabilidades.map(vulnerabilidade).join('\n')}
      ${a.suspeitas.length ? `<div class="pequeno">Suspeitas (não entram na contagem até a comprovação):</div>${a.suspeitas.map(suspeita).join('\n')}` : ''}
      ${!a.vulnerabilidades.length && !a.suspeitas.length ? `<p class="pequeno">${a.status === 'nunca' ? 'Ainda não inspecionada.' : a.status === 'em-inspecao' ? 'A inspeção está em andamento.' : 'Nenhuma vulnerabilidade aberta até onde o Ronda olhou.'}</p>` : ''}
      ${pedido(a.status === 'nunca' ? `Ronda, inspecione a área ${a.titulo}.` : `Ronda, inspecione de novo a área ${a.titulo}.`)}
    </div>
  </details>`;
}

const CSS = `
  :root { --fundo:#f6f7f9; --cartao:#fff; --texto:#1b1f24; --apagado:#5b6470; --borda:#dfe3e8; --codigo:#eceef1;
    --vermelho-f:#fbeceb; --vermelho-t:#8f2a22; --verde-f:#e8f3ec; --verde-t:#245c39; --azul-f:#e8eefb; --azul-t:#2a4a8f; --cinza-f:#eceef1; --cinza-t:#4a525c; --aviso:#fbf3e2; }
  @media (prefers-color-scheme: dark) { :root { --fundo:#111418; --cartao:#1a1e24; --texto:#e6e9ed; --apagado:#9aa3ae; --borda:#2c323a; --codigo:#232830;
    --vermelho-f:#3a1d1b; --vermelho-t:#efa59d; --verde-f:#17301f; --verde-t:#94d3aa; --azul-f:#1b2740; --azul-t:#a9bfef; --cinza-f:#2a3038; --cinza-t:#b8c0ca; --aviso:#352b16; } }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--fundo); color:var(--texto); font:15px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif; }
  main { max-width:1000px; margin:0 auto; padding:24px 16px 48px; }
  h1 { font-size:22px; margin:0 0 4px; } h2 { font-size:17px; margin:28px 0 8px; }
  code { font-family:ui-monospace,Consolas,monospace; font-size:13px; background:var(--codigo); border-radius:4px; padding:0 5px; overflow-wrap:anywhere; }
  .pequeno { color:var(--apagado); font-size:13px; }
  .aviso { background:var(--aviso); border:1px solid var(--borda); border-radius:10px; padding:10px 14px; margin:10px 0; }
  .numeros { display:grid; grid-template-columns:repeat(auto-fit,minmax(170px,1fr)); gap:10px; margin:16px 0; }
  .numero { background:var(--cartao); border:1px solid var(--borda); border-radius:10px; padding:12px 14px; }
  .numero b { display:block; font-size:24px; } .numero span { color:var(--apagado); font-size:13px; }
  details.area, details.vuln, details.susp { background:var(--cartao); border:1px solid var(--borda); border-radius:10px; margin:8px 0; }
  details.susp { border-style:dashed; }
  summary { cursor:pointer; display:flex; flex-wrap:wrap; align-items:center; gap:8px 10px; padding:10px 14px; }
  summary .nome, summary .titulo { font-weight:600; flex:1 1 260px; overflow-wrap:anywhere; }
  .rodape { color:var(--apagado); font-size:13px; }
  .area-corpo { padding:0 14px 12px; } .corpo { padding:2px 14px 12px; display:grid; gap:10px; font-size:14px; }
  .rotulo { font-weight:700; }
  .status, .selo, .selo-susp, .chip-velha { white-space:nowrap; border-radius:999px; padding:1px 9px; font-size:12px; font-weight:600; }
  .st-vulneravel { background:var(--vermelho-f); color:var(--vermelho-t); } .st-suspeitas { border:1px dashed var(--apagado); color:var(--cinza-t); }
  .st-limpa { background:var(--verde-f); color:var(--verde-t); } .st-andamento { background:var(--azul-f); color:var(--azul-t); } .st-nunca { background:var(--cinza-f); color:var(--cinza-t); }
  .selo { background:var(--cinza-f); color:var(--cinza-t); } .s-critico, .s-alto { background:var(--vermelho-f); color:var(--vermelho-t); }
  .selo-susp { border:1px dashed var(--apagado); color:var(--cinza-t); } .chip-velha { background:var(--aviso); }
  .fid { font:600 12px ui-monospace,Consolas,monospace; color:var(--apagado); }
  .pedido { border:1px solid var(--borda); background:var(--fundo); border-radius:8px; padding:8px 10px; display:flex; flex-wrap:wrap; gap:4px 8px; }
  .pedido b { font-size:12px; color:var(--azul-t); } .pedido .frase { user-select:all; }
  details.tecnico { border-top:1px solid var(--borda); padding-top:6px; } details.tecnico > summary { padding:4px 0; font-size:13px; color:var(--azul-t); }
  .tecnico-corpo { display:grid; gap:6px; font-size:13px; }
  ul.regras { list-style:none; padding:0; margin:0; display:grid; gap:6px; } ul.regras li { display:flex; gap:8px; }
  footer { margin-top:36px; }
`;

export function paginaDaSituacao(s: Situacao, versao = ''): string {
  const n = s.numeros;
  const avisos = [
    ...s.avisos.map((a) => `<div class="aviso">${texto(a)}</div>`),
    s.areas.some((a) => a.desatualizada) ? `<div class="aviso">O que está no ar mudou depois da última inspeção de ${s.areas.filter((a) => a.desatualizada).map((a) => texto(a.titulo)).join(', ')}.</div>` : '',
    !s.areas.length ? '<div class="aviso">O Ronda ainda não conhece este projeto. Peça ao Claude Code: <b>/ronda</b>.</div>' : '',
  ].join('\n');
  const regras = s.regras.length
    ? `<h2>Seu negócio</h2><ul class="regras">${s.regras.map((r) => `<li><span>${r.estado === 'de-pe' ? '✓' : r.estado === 'quebrada' ? '✕' : '○'}</span><span>${texto(r.texto)} <span class="pequeno">(${esc(ROTULO_DA_REGRA[r.estado])})</span></span></li>`).join('')}</ul>`
    : '';
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'none'; img-src data:">
<title>Segurança do sistema</title>
<style>${CSS}</style>
</head>
<body>
<main>
  <h1>${texto(s.projeto)}</h1>
  <p class="pequeno">${s.ultimaInspecao ? `Última inspeção em ${esc(dataBr(s.ultimaInspecao))}. ` : 'Ainda sem inspeção. '}${texto(s.ar.frase)}</p>
  ${avisos}
  <div class="numeros">
    <div class="numero"><b>${n.vulnerabilidades}</b><span>${n.vulnerabilidades === 1 ? 'vulnerabilidade comprovada' : 'vulnerabilidades comprovadas'}</span></div>
    <div class="numero"><b>${n.suspeitas}</b><span>${n.suspeitas === 1 ? 'suspeita' : 'suspeitas'}</span></div>
    <div class="numero"><b>${n.aguardandoPublicacao}</b><span>corrigidas aguardando publicação</span></div>
  </div>
  <h2>Áreas do sistema</h2>
  ${s.areas.map(area).join('\n')}
  ${regras}
  <footer class="pequeno">Gerado pelo Ronda${versao ? ` ${esc(versao)}` : ''} em ${esc(dataBr(s.geradoEm))}. Esta página fica só nesta máquina.</footer>
</main>
</body>
</html>
`;
}
