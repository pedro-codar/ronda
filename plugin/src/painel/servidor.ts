// O painel ao vivo (`ronda painel`): um servidor HTTP do próprio Node, só em 127.0.0.1, numa porta livre, com uma
// chave aleatória no caminho. Abrir o painel já é ao vivo: a página busca o que está no ar ao abrir e, enquanto
// estiver visível, de 15 em 15 minutos (o `ronda atualizar`, num processo à parte). Fechada a página, nada roda: ela
// manda sinal de vida a cada 30 s, e o servidor sai depois de 2 min sem sinal. Antes da primeira abertura ele espera
// mais (10 min): quem acompanha a sessão pelo celular demora a abrir o endereço.
//
// A página pronta fica guardada: o servidor só a monta de novo quando os dados do .ronda/ mudam (o que a atualização,
// a inspeção e os comandos gravam, o commit do ar incluído) ou depois de alguns minutos, para as horas da página.
//
// O que ele recusa: o Host que não é 127.0.0.1:<porta> nem localhost:<porta> (DNS rebinding), o pedido sem a chave,
// a atualização que não é POST e o POST de outra origem. Não há CORS. Só lê o projeto e só escreve em .ronda/dados/
// (o painel.json, que diz onde ele está, e o que o `ronda atualizar` grava). Uma trava por projeto: abrir de novo
// reaproveita o servidor que já está de pé, se for da mesma versão do Ronda; o de outra versão (o plugin foi
// atualizado e a aba aberta o mantinha vivo) é desligado e trocado, para não servir o código de antes.
import { spawn } from 'node:child_process';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readdirSync, rmSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, relative } from 'node:path';
import { readFileSettled, writeFileAtomic } from '../lock.ts';
import type { Projeto, Saida } from '../comandos/comum.ts';
import { lerSituacao, type Situacao } from './dados.ts';
import { BUSCANDO, CSP_AO_VIVO, conteudoDoPainel, linhaAoVivo, PEDIDO_AO_VIVO, paginaDaSituacao } from './pagina.ts';

/** O CLI do Ronda (o servidor e a atualização rodam por ele, em processos à parte). */
const CLI = join(import.meta.dirname, '..', 'cli.ts');

export const SINAL_MS = 30_000;
export const SILENCIO_MS = 2 * 60_000;
/** Quanto o servidor espera pela primeira abertura da página (quem acompanha pelo celular demora a abrir). */
export const PRIMEIRA_ABERTURA_MS = 10 * 60_000;
/** Por quanto tempo a página guardada vale, mesmo sem nada mudar nos dados (as horas que ela mostra). */
export const PAGINA_VALE_MS = 5 * 60_000;
export const A_CADA_MS = 15 * 60_000;

// ---------------------------------------------------------------------------------------------------------
// Onde o servidor está: .ronda/dados/painel.json

export interface RegistroDoPainel {
  versao: 1;
  pid: number;
  porta: number;
  chave: string;
  url: string;
  projeto: string;
  iniciado_em: string;
}

export const arquivoDoPainel = (dadosDir: string): string => join(dadosDir, 'painel.json');

export function lerRegistro(dadosDir: string): RegistroDoPainel | undefined {
  try {
    const t = readFileSettled(arquivoDoPainel(dadosDir));
    if (!t) return undefined;
    const r = JSON.parse(t) as RegistroDoPainel;
    return r.versao === 1 && Number.isInteger(r.porta) && typeof r.chave === 'string' ? r : undefined;
  } catch {
    return undefined;
  }
}

/** O que o /vivo responde: é o painel, de qual projeto, de qual versão do Ronda, o processo e as montagens. */
export interface Vivo {
  ronda?: string;
  projeto?: string;
  /** A versão do Ronda que serve (o servidor de antes da 1.15.2 não diz). */
  versao?: string;
  pid?: number;
  /** Quantas vezes a situação foi montada desde que o servidor subiu (a página guardada). */
  montagens?: number;
}

/** O servidor do registro, se está de pé e é deste projeto, com o que ele diz de si. */
export async function acharPainel(p: Projeto): Promise<{ registro: RegistroDoPainel; vivo: Vivo } | undefined> {
  const r = lerRegistro(p.dadosDir);
  if (!r) return undefined;
  try {
    const resp = await fetch(`http://127.0.0.1:${r.porta}/${r.chave}/vivo`, { signal: AbortSignal.timeout(2_000) });
    if (!resp.ok) return undefined;
    const d = (await resp.json()) as Vivo;
    return d.ronda === 'painel' && d.projeto === p.raiz ? { registro: r, vivo: d } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * O servidor do registro está de pé e é deste projeto? Com `versao`, só vale o da mesma versão do Ronda: o de outra
 * versão (o plugin foi atualizado e a aba aberta o mantinha vivo) serve o código velho e não reaproveita nada.
 */
export async function painelDePe(p: Projeto, o: { versao?: string } = {}): Promise<RegistroDoPainel | undefined> {
  const a = await acharPainel(p);
  if (!a) return undefined;
  return o.versao === undefined || a.vivo.versao === o.versao ? a.registro : undefined;
}

/**
 * Desliga o servidor achado: pede para sair (a rota `sair`) e, no de antes da 1.15.2, que não a tem, encerra o
 * processo dele. O pid é o que o próprio servidor gravou no registro e respondeu pela chave: é ele, e nunca este
 * processo. Espera ele parar de responder e tira o registro, se ainda for o dele.
 */
export async function desligarPainel(p: Projeto, a: { registro: RegistroDoPainel; vivo: Vivo }, o: { matar?: (pid: number) => void; esperaMs?: number } = {}): Promise<void> {
  const { registro: r } = a;
  let pediu = false;
  try {
    const resp = await fetch(`http://127.0.0.1:${r.porta}/${r.chave}/sair`, { method: 'POST', signal: AbortSignal.timeout(2_000) });
    pediu = resp.status === 204;
  } catch {
    // não respondeu: encerra o processo
  }
  const pid = a.vivo.pid ?? r.pid;
  if (!pediu && Number.isInteger(pid) && pid > 0 && pid !== process.pid) {
    try {
      (o.matar ?? ((x: number) => process.kill(x)))(pid);
    } catch {
      // já tinha saído
    }
  }
  const ate = Date.now() + (o.esperaMs ?? 5_000);
  while (Date.now() < ate && (await acharPainel(p))?.registro.chave === r.chave) await esperar(100);
  if (lerRegistro(p.dadosDir)?.chave === r.chave) rmSync(arquivoDoPainel(p.dadosDir), { force: true });
}

// ---------------------------------------------------------------------------------------------------------
// O script da página ao vivo (servido em <chave>/painel.js; a CSP só deixa rodar o que vem do próprio servidor).
// As abas não dependem dele (são CSS, como na foto): ele só cuida de a atualização não tirar a pessoa da aba em que
// está.

export const SCRIPT_AO_VIVO = `'use strict';
(() => {
  const A_CADA = ${A_CADA_MS};
  const SINAL = ${SINAL_MS};
  const BUSCANDO = ${JSON.stringify(BUSCANDO)};
  const DESLIGADO = ${JSON.stringify(`O painel ao vivo foi desligado. Para ver de novo, peça ao Claude “${PEDIDO_AO_VIVO}”.`)};
  const estado = document.getElementById('estado');
  const botao = document.getElementById('atualizar');
  const conteudo = document.getElementById('conteudo');
  let ultima = 0;
  let buscando = false;
  let desligado = false;
  const mostrar = (texto, erro) => {
    estado.textContent = texto;
    estado.classList.toggle('vivo-erro', Boolean(erro));
  };
  const caiu = () => {
    desligado = true;
    botao.disabled = true;
    mostrar(DESLIGADO, true);
  };
  // Troca o conteúdo e deixa a pessoa onde estava: reabre o que estava aberto, e mantém a aba, a rolagem e o foco.
  const trocar = (html) => {
    const abertos = [...conteudo.querySelectorAll('details[open][data-id]')].map((d) => d.getAttribute('data-id'));
    const x = window.scrollX;
    const y = window.scrollY;
    const foco = document.activeElement;
    const aba = foco && foco.dataset ? foco.dataset.aba : undefined;
    const novo = document.createElement('div');
    novo.innerHTML = html;
    // A aba aberta é o alvo do endereço (#conexoes, #achado-F-001), e o navegador só escolhe o alvo quando navega: um
    // elemento novo com o mesmo id não passa a ser o alvo. Por isso o elemento que é o alvo continua o mesmo, com os
    // atributos e o conteúdo novos, e entra no lugar do novo.
    const alvo = conteudo.querySelector(':target');
    const par = alvo && alvo.id ? novo.querySelector('#' + CSS.escape(alvo.id)) : null;
    if (par && par.tagName === alvo.tagName) {
      for (const a of [...alvo.attributes]) alvo.removeAttribute(a.name);
      for (const a of [...par.attributes]) alvo.setAttribute(a.name, a.value);
      alvo.replaceChildren(...par.childNodes);
      par.replaceWith(alvo);
    }
    conteudo.replaceChildren(...novo.childNodes);
    for (const id of abertos) {
      const d = conteudo.querySelector('details[data-id="' + CSS.escape(id) + '"]');
      if (d) d.open = true;
    }
    const devolver = () => {
      const f = foco === alvo ? alvo : aba ? conteudo.querySelector('.aba[data-aba="' + CSS.escape(aba) + '"]') : null;
      if (f && f.isConnected) f.focus({ preventScroll: true });
      window.scrollTo(x, y);
    };
    devolver();
    // Se mesmo assim o alvo se perdeu (o navegador o esqueceu na troca) e o destino do endereço existe, o endereço é
    // aplicado de novo. Isso rola a página e leva o foco, e os dois voltam para onde estavam em seguida.
    const destino = location.hash.length > 1 ? document.getElementById(decodeURIComponent(location.hash.slice(1))) : null;
    if (destino && !destino.matches(':target')) {
      location.replace(location.hash);
      setTimeout(devolver, 0);
      requestAnimationFrame(devolver);
    }
  };
  const atualizar = async () => {
    if (buscando || desligado) return;
    buscando = true;
    // O botão desligado perde o foco: quem atualizou pelo teclado o recebe de volta no fim.
    const noBotao = document.activeElement === botao;
    botao.disabled = true;
    mostrar(BUSCANDO, false);
    try {
      const r = await fetch('atualizar', { method: 'POST' });
      if (r.status === 404) return caiu();
      const d = await r.json();
      if (d.conteudo) trocar(d.conteudo);
      mostrar(d.linha, d.erro);
    } catch {
      caiu();
    } finally {
      ultima = Date.now();
      buscando = false;
      if (!desligado) {
        botao.disabled = false;
        if (noBotao && (!document.activeElement || document.activeElement === document.body)) botao.focus({ preventScroll: true });
      }
    }
  };
  const seVenceu = () => {
    if (!document.hidden && Date.now() - ultima >= A_CADA) atualizar();
  };
  botao.addEventListener('click', atualizar);
  document.addEventListener('visibilitychange', seVenceu);
  setInterval(seVenceu, 30000);
  setInterval(() => {
    if (desligado) return;
    fetch('sinal', { method: 'POST' }).then((r) => { if (!r.ok) caiu(); }, caiu);
  }, SINAL);
  atualizar();
})();
`;

// ---------------------------------------------------------------------------------------------------------
// A página guardada

/** O que não muda o painel: o código extraído da produção, as travas e o que o próprio painel escreve. */
const FORA_DA_MARCA = ['dados/producao/codigo', 'dados/producao/indice-git', 'dados/travas', 'dados/painel.json', 'dados/situacao.html'];

/**
 * A marca dos dados do painel: o nome, o tamanho e a hora de cada arquivo do .ronda/ que o painel lê (a descoberta da
 * produção, o estado do que foi lido do ar com o commit, os achados, a cobertura, as inspeções...). Muda quando
 * qualquer um deles muda. Custa alguns `stat`, nenhum processo.
 */
export function marcaDosDados(rondaDir: string): string {
  const h = createHash('sha256');
  const andar = (dir: string): void => {
    let nomes: string[];
    try {
      nomes = readdirSync(dir).sort();
    } catch {
      return;
    }
    for (const n of nomes) {
      const f = join(dir, n);
      const rel = relative(rondaDir, f).replaceAll('\\', '/');
      if (FORA_DA_MARCA.some((x) => rel === x || rel.startsWith(`${x}/`))) continue;
      try {
        const st = statSync(f);
        if (st.isDirectory()) andar(f);
        else h.update(`${rel}\0${st.size}\0${st.mtimeMs}\n`);
      } catch {
        // sumiu no meio: a próxima marca diz
      }
    }
  };
  andar(rondaDir);
  return h.digest('hex');
}

/** A situação e o que sai dela, montados uma vez por marca dos dados. */
export interface PaginaGuardada {
  situacao: () => Situacao;
  /** Quantas vezes a situação foi montada (nos testes). */
  montagens: () => number;
}

export function paginaGuardada(montar: () => Situacao, marca: () => string, o: { valeMs?: number; agora?: () => number } = {}): PaginaGuardada {
  const vale = o.valeMs ?? PAGINA_VALE_MS;
  const agora = o.agora ?? Date.now;
  let guardada: { marca: string; em: number; s: Situacao } | undefined;
  let montagens = 0;
  return {
    situacao: () => {
      const m = marca();
      if (!guardada || guardada.marca !== m || agora() - guardada.em >= vale) {
        montagens++;
        guardada = { marca: m, em: agora(), s: montar() };
      }
      return guardada.s;
    },
    montagens: () => montagens,
  };
}

// ---------------------------------------------------------------------------------------------------------
// O servidor

/** Roda a atualização. Devolve a última linha do erro quando ela falhou de um jeito que o painel não registra. */
export type Atualizador = () => Promise<string | undefined>;

/** O `ronda atualizar` num processo à parte, sem janela: o servidor segue respondendo enquanto o git busca. */
export function atualizarEmProcesso(p: Projeto): Atualizador {
  return () =>
    new Promise((resolve) => {
      let erro = '';
      const filho = spawn(process.execPath, [CLI, 'atualizar', '--projeto', p.raiz], { cwd: p.raiz, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true, timeout: 5 * 60_000 });
      filho.stderr.setEncoding('utf8').on('data', (t: string) => {
        erro = (erro + t).slice(-2_000);
      });
      filho.on('error', (e) => resolve(e.message));
      filho.on('close', (codigo) => resolve(codigo === 0 ? undefined : erro.trim().split(/\r?\n/).at(-1) || 'a atualização falhou'));
    });
}

export interface OpcoesDoServidor {
  versao?: string;
  atualizar?: Atualizador;
  /** Quanto tempo sem sinal até sair, e de quanto em quanto conferir (nos testes, curtos). */
  silencioMs?: number;
  conferirMs?: number;
  /** Quanto esperar pela primeira abertura da página (nos testes, curto). */
  primeiraAberturaMs?: number;
  /** Nos testes: sem git. */
  semGit?: boolean;
}

export interface ServidorDoPainel {
  url: string;
  porta: number;
  chave: string;
  fechar: () => Promise<void>;
  /** Resolve quando o servidor sai (pela falta de sinal ou pelo fechar). */
  fechado: Promise<void>;
  /** Quantas vezes a situação foi montada (nos testes: a página guardada). */
  montagens: () => number;
}

const CABECALHOS = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

function responder(res: ServerResponse, status: number, tipo: string, corpo: string, extra: Record<string, string> = {}): void {
  res.writeHead(status, {
    ...CABECALHOS,
    'Content-Security-Policy': tipo.startsWith('text/html') ? `${CSP_AO_VIVO}; frame-ancestors 'none'` : "default-src 'none'; frame-ancestors 'none'",
    'Content-Type': tipo,
    'Content-Length': Buffer.byteLength(corpo),
    ...extra,
  });
  res.end(corpo);
}

export async function iniciarServidor(p: Projeto, o: OpcoesDoServidor = {}): Promise<ServidorDoPainel> {
  const chave = randomBytes(24).toString('base64url');
  const chaveBuf = Buffer.from(chave);
  const confere = (k: string) => {
    const b = Buffer.from(k);
    return b.length === chaveBuf.length && timingSafeEqual(b, chaveBuf);
  };
  const atualizador = o.atualizar ?? atualizarEmProcesso(p);
  const guardada = paginaGuardada(() => lerSituacao(p, o.semGit ? { semGit: true } : {}), () => marcaDosDados(p.rondaDir));
  const situacao = guardada.situacao;
  let emCurso: Promise<string | undefined> | undefined;
  const atualizar = () => (emCurso ??= atualizador().finally(() => (emCurso = undefined)));
  let ultimoSinal = Date.now();
  // Só a página conta como aberta (o /vivo é de quem sobe o servidor e confere se ele está de pé).
  let abriu = false;
  let porta = 0;
  const hosts = () => new Set([`127.0.0.1:${porta}`, `localhost:${porta}`]);

  const tratar = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    req.resume();
    const host = (req.headers.host ?? '').toLowerCase();
    if (!hosts().has(host)) return responder(res, 421, 'text/plain; charset=utf-8', 'Endereço não reconhecido.');
    const caminho = (req.url ?? '/').split('?')[0]!;
    const [, k = '', rota, ...resto] = caminho.split('/');
    if (!confere(k) || resto.length) return responder(res, 404, 'text/plain; charset=utf-8', 'Não encontrado.');
    ultimoSinal = Date.now();
    const metodo = req.method ?? 'GET';
    const so = (m: string) => {
      if (metodo === m) return true;
      responder(res, 405, 'text/plain; charset=utf-8', 'Método não permitido.', { Allow: m });
      return false;
    };
    if (rota !== 'vivo' && rota !== undefined) abriu = true;
    if (rota === undefined) return responder(res, 302, 'text/plain; charset=utf-8', '', { Location: `/${chave}/` });
    switch (rota) {
      case '':
        if (so('GET')) responder(res, 200, 'text/html; charset=utf-8', paginaDaSituacao(situacao(), o.versao, { script: 'painel.js' }));
        return;
      case 'painel.js':
        if (so('GET')) responder(res, 200, 'text/javascript; charset=utf-8', SCRIPT_AO_VIVO);
        return;
      case 'vivo':
        if (so('GET')) responder(res, 200, 'application/json; charset=utf-8', JSON.stringify({ ronda: 'painel', projeto: p.raiz, versao: o.versao ?? '', pid: process.pid, montagens: guardada.montagens() } satisfies Vivo));
        return;
      case 'sair':
      case 'sinal':
      case 'atualizar': {
        if (!so('POST')) return;
        // O POST só vale da própria página (sem Origin, de uma ferramenta local; com Origin, só a deste servidor).
        const origem = req.headers.origin;
        if (origem !== undefined && !hosts().has(origem.toLowerCase().replace(/^http:\/\//, ''))) return responder(res, 403, 'text/plain; charset=utf-8', 'Origem recusada.');
        if (rota === 'sinal') {
          res.writeHead(204, CABECALHOS).end();
          return;
        }
        // Outra versão do Ronda vai abrir o painel: este sai (a página aberta mostra "desligado").
        if (rota === 'sair') {
          res.writeHead(204, CABECALHOS).end();
          setImmediate(() => void fechar());
          return;
        }
        try {
          const falha = await atualizar();
          const s = situacao();
          const linha = linhaAoVivo(s);
          const final = falha && !linha.erro ? { texto: `${linha.texto} · Não consegui atualizar: ${falha}`, erro: true } : linha;
          responder(res, 200, 'application/json; charset=utf-8', JSON.stringify({ linha: final.texto, erro: final.erro, conteudo: conteudoDoPainel(s, o.versao, true) }));
        } catch (e) {
          responder(res, 500, 'application/json; charset=utf-8', JSON.stringify({ linha: `Não consegui montar o painel: ${(e as Error).message}`, erro: true }));
        }
        return;
      }
      default:
        return responder(res, 404, 'text/plain; charset=utf-8', 'Não encontrado.');
    }
  };

  const servidor = createServer((req, res) => {
    tratar(req, res).catch(() => {
      if (!res.headersSent) responder(res, 500, 'text/plain; charset=utf-8', 'Erro.');
      else res.end();
    });
  });
  servidor.headersTimeout = 10_000;
  servidor.requestTimeout = 10 * 60_000;
  await new Promise<void>((resolve, reject) => {
    servidor.once('error', reject);
    servidor.listen(0, '127.0.0.1', () => resolve());
  });
  porta = (servidor.address() as AddressInfo).port;
  const url = `http://127.0.0.1:${porta}/${chave}/`;
  writeFileAtomic(arquivoDoPainel(p.dadosDir), `${JSON.stringify({ versao: 1, pid: process.pid, porta, chave, url, projeto: p.raiz, iniciado_em: new Date().toISOString() } satisfies RegistroDoPainel, null, 2)}\n`);

  let sair!: () => void;
  const fechado = new Promise<void>((r) => (sair = r));
  let fechando = false;
  const fechar = async (): Promise<void> => {
    if (fechando) return fechado;
    fechando = true;
    clearInterval(relogio);
    // Só apaga o registro se ainda for o deste servidor.
    if (lerRegistro(p.dadosDir)?.chave === chave) rmSync(arquivoDoPainel(p.dadosDir), { force: true });
    servidor.close(() => sair());
    servidor.closeAllConnections();
    return fechado;
  };
  const silencio = o.silencioMs ?? SILENCIO_MS;
  const primeira = o.primeiraAberturaMs ?? PRIMEIRA_ABERTURA_MS;
  const relogio = setInterval(() => {
    if (!emCurso && Date.now() - ultimoSinal > (abriu ? silencio : Math.max(primeira, silencio))) void fechar();
  }, o.conferirMs ?? 5_000);
  relogio.unref();
  return { url, porta, chave, fechar, fechado, montagens: guardada.montagens };
}

// ---------------------------------------------------------------------------------------------------------
// Abrir: reaproveita o que está de pé, ou sobe um servidor desacoplado (sobrevive ao comando que o chamou)

/** Abre um endereço (ou arquivo) no navegador padrão. Sem navegador (CI, terminal remoto), o endereço já foi impresso. */
export function abrirNoNavegador(alvo: string): void {
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', `"${alvo}"`]] : process.platform === 'darwin' ? ['open', [alvo]] : ['xdg-open', [alvo]];
  try {
    const f = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true });
    f.on('error', () => {});
    f.unref();
  } catch {
    // sem navegador
  }
}

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Sobe `ronda painel servir` num processo desacoplado, sem janela, e espera ele dizer onde está. */
export async function subirDesacoplado(p: Projeto, esperaMs = 15_000, versao?: string): Promise<RegistroDoPainel> {
  const filho = spawn(process.execPath, [CLI, 'painel', 'servir', '--projeto', p.raiz], { cwd: p.raiz, detached: true, stdio: 'ignore', windowsHide: true });
  let saiu = false;
  filho.on('exit', () => (saiu = true));
  filho.on('error', () => (saiu = true));
  filho.unref();
  const ate = Date.now() + esperaMs;
  while (Date.now() < ate) {
    await esperar(150);
    const r = await painelDePe(p, versao === undefined ? {} : { versao });
    if (r) return r;
    // Saiu sem ficar de pé (um outro servidor ganhou a corrida e já foi visto acima, ou deu erro).
    if (saiu) break;
  }
  throw new Error('o servidor do painel não respondeu');
}

export interface OpcoesDeAbrir {
  subir?: (p: Projeto) => Promise<Pick<RegistroDoPainel, 'url' | 'porta'>>;
  abrir?: (url: string) => void;
  /** A versão do Ronda que abre: o servidor de outra versão não é reaproveitado, é trocado. */
  versao?: string;
  /** Nos testes: como encerrar o processo do servidor de antes da 1.15.2. */
  matar?: (pid: number) => void;
}

export async function abrirPainel(p: Projeto, o: OpcoesDeAbrir = {}): Promise<{ url: string; porta: number; reaproveitado: boolean; trocado?: string }> {
  const achado = await acharPainel(p);
  const dePe = achado && (o.versao === undefined || achado.vivo.versao === o.versao) ? achado.registro : undefined;
  // O servidor de outra versão (o plugin foi atualizado, e a aba aberta o mantinha vivo) serve o código de antes:
  // desliga e sobe o desta versão.
  const trocado = achado && !dePe ? achado.vivo.versao || 'anterior à 1.15.2' : undefined;
  if (achado && !dePe) await desligarPainel(p, achado, o.matar ? { matar: o.matar } : {});
  const r = dePe ?? (await (o.subir ?? ((x: Projeto) => subirDesacoplado(x, 15_000, o.versao)))(p));
  (o.abrir ?? abrirNoNavegador)(r.url);
  return { url: r.url, porta: r.porta, reaproveitado: Boolean(dePe), ...(trocado ? { trocado } : {}) };
}

/** `ronda painel`: abre o painel ao vivo e diz o endereço. */
export async function runPainel(p: Projeto, o: OpcoesDeAbrir & { foto: string; semAbrir?: boolean }, out: Saida, err: Saida = out): Promise<number> {
  try {
    const { url, porta, reaproveitado, trocado } = await abrirPainel(p, o.semAbrir ? { ...o, abrir: () => undefined } : o);
    out(`Painel ao vivo: ${url}${reaproveitado ? ' (já estava aberto: é o mesmo endereço)' : ''}`);
    if (trocado) out(`O painel que estava aberto era de outra versão do Ronda (${trocado}): desliguei e abri o desta. A aba antiga mostra "desligado"; use o endereço novo.`);
    if (o.semAbrir) out(`Não abri o navegador nesta máquina (--sem-abrir). O endereço espera até ${PRIMEIRA_ABERTURA_MS / 60_000} min pela primeira abertura; a foto do painel está em ${o.foto}.`);
    out('Ele mostra o que está no ar e se atualiza enquanto a página estiver aberta; fechada a página, ele se desliga sozinho.');
    out(`Se o Claude Code roda em outra máquina: ssh -L ${porta}:127.0.0.1:${porta} <a máquina>, e abra o mesmo endereço aqui.`);
    return 0;
  } catch (e) {
    err(`Não consegui abrir o painel ao vivo (${(e as Error).message}). A foto do painel está em ${o.foto}.`);
    return 1;
  }
}

/** `ronda painel servir`: o próprio servidor (é o que `subirDesacoplado` roda). Sai quando a página fecha. */
export async function runServir(p: Projeto, o: OpcoesDoServidor = {}): Promise<number> {
  const achado = await acharPainel(p);
  if (achado && (o.versao === undefined || achado.vivo.versao === o.versao)) return 0;
  if (achado) await desligarPainel(p, achado);
  const s = await iniciarServidor(p, o);
  const parar = () => void s.fechar();
  process.once('SIGINT', parar);
  process.once('SIGTERM', parar);
  await s.fechado;
  return 0;
}
