// O painel em arquivo (.ronda/dados/situacao.html): o caminho padrão desde a 1.19. A pessoa deixa o arquivo aberto
// numa aba do navegador; ele se recarrega sozinho (um <meta refresh>, sem script) e o Ronda o mantém em dia. São três
// arquivos, um por aba do painel (situacao.html, situacao-conexoes.html, situacao-fechadas.html), gravados juntos:
// o porquê está em src/painel/pagina.ts. A cópia para enviar (painel-para-enviar.html) é um arquivo só, feito a pedido.
//
// Quem grava o arquivo:
//   - quem pede o painel (`situacao`, `painel`, `atualizar`): grava sempre (`gravarPainel`);
//   - todo outro comando, no fim dele, uma vez só (`painelEmDia`, chamado pelo CLI): regrava só se os dados do .ronda/
//     mudaram desde a última gravação e a página que sai deles é outra.
//
// O "Atualizado em" do topo é a hora da última gravação do arquivo. Ele nunca diz uma hora em que o arquivo não foi
// gravado: o comando que não muda o que a página mostra não regrava, e a hora continua a de antes, que é verdade.
//
// O custo: saber se os dados mudaram são alguns `stat` (a marca dos dados, a mesma do painel ao vivo), sem processo
// nenhum. Montar a página custa a leitura do .ronda/ e as consultas ao git, uma vez por comando, nunca dentro de laço.
// Desde a 1.19.1, o que o git respondeu fica guardado (.ronda/dados/producao/leitura-do-git.json, src/producao.ts):
// enquanto o commit de produção e o HEAD forem os mesmos, a montagem abre um processo do git e mais nenhum.
// Com vários comandos ao mesmo tempo, a trava deixa um montar por vez, e o que esperou confere de novo antes de montar:
// se o outro já gravou com tudo, não monta de novo.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { readFileSettled, withLock, writeFileAtomic } from '../lock.ts';
import { ARQUIVO_DA_LEITURA_DO_GIT } from '../producao.ts';
import { caminhos, type Pasta } from '../projeto.ts';
import { lerSituacao, type Situacao } from './dados.ts';
import { ABAS, ARQUIVO_DA_ABA, paginaDaSituacao, type Aba } from './pagina.ts';

/**
 * O que não muda o painel: o código extraído da produção, a memória do que o git respondeu (a montagem do painel a
 * escreve: dentro da marca, o painel regravaria por causa dele mesmo), as travas, o que o próprio painel escreve, o
 * aviso da abertura da sessão e o aprendizado (nenhum dos dois aparece na página).
 */
const FORA_DA_MARCA = ['dados/producao/codigo', 'dados/producao/indice-git', `dados/producao/${ARQUIVO_DA_LEITURA_DO_GIT}`, 'dados/travas', 'dados/painel.json', ...Object.values(ARQUIVO_DA_ABA).map((a) => `dados/${a}`), 'dados/painel-para-enviar.html', 'dados/painel-gravado.json', 'dados/aviso.json', 'aprendizado.json'];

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
      // O arquivo que uma gravação deixa ao lado por um instante (lock.ts) não é dado.
      if (n.endsWith('.tmp')) continue;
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

// ---------------------------------------------------------------------------------------------------------
// O que a última gravação deixou anotado, ao lado do arquivo: .ronda/dados/painel-gravado.json

export interface Gravacao {
  versao: 1;
  /** Quando o arquivo foi gravado (a hora do "Atualizado em" dele). */
  gravado_em: string;
  /** A versão do Ronda que gravou: a de outra versão é regravada, para a página não ficar com o desenho de antes. */
  ronda: string;
  /** A marca dos dados lidos para esta gravação. */
  marca: string;
  /** O resumo da página sem a hora: o mesmo resumo quer dizer a mesma página. */
  conteudo: string;
}

export const arquivoDaGravacao = (dadosDir: string): string => join(dadosDir, 'painel-gravado.json');

export function lerGravacao(dadosDir: string): Gravacao | undefined {
  try {
    const t = readFileSettled(arquivoDaGravacao(dadosDir));
    if (!t) return undefined;
    const g = JSON.parse(t) as Gravacao;
    return g && g.versao === 1 && typeof g.marca === 'string' && typeof g.conteudo === 'string' ? g : undefined;
  } catch {
    return undefined;
  }
}

/** O arquivo de cada aba do painel, em .ronda/dados/. O da aba Painel (situacao.html) é o que a pessoa abre. */
export const arquivoDaAba = (dadosDir: string, aba: Aba): string => join(dadosDir, ARQUIVO_DA_ABA[aba]);
const arquivosDoPainel = (dadosDir: string): string[] => ABAS.map((a) => arquivoDaAba(dadosDir, a.id));

/** A cópia para enviar: um arquivo só, com as três abas dentro e sem recarga. */
export const arquivoParaEnviar = (dadosDir: string): string => join(dadosDir, 'painel-para-enviar.html');

/** Uma hora qualquer, sempre a mesma: a página montada com ela só muda quando o conteúdo muda. */
const HORA_FIXA = '2000-01-01T12:00:00.000Z';

/** O resumo da página sem a hora da gravação: é por ele que se sabe se regravar mudaria alguma coisa além da hora. */
export function resumoDoConteudo(s: Situacao, versao = ''): string {
  // Sem leitura do ar nenhuma, a "última leitura" é a própria hora da montagem: também fica fixa.
  const fixa: Situacao = { ...s, geradoEm: HORA_FIXA, atualizacao: { ...s.atualizacao, ...(s.atualizacao.em === s.geradoEm ? { em: HORA_FIXA } : {}) } };
  // As três abas saem da mesma situação: o arquivo da primeira diz por todas.
  return createHash('sha256').update(paginaDaSituacao(fixa, versao, undefined, 'painel')).digest('hex');
}

export interface OpcoesDaGravacao {
  versao?: string;
  agora?: Date;
  /** Nos testes: sem git. */
  semGit?: boolean;
  /** Quanto esperar pela trava (outra sessão gravando o painel). */
  esperaMs?: number;
}

let montagens = 0;
/** Quantas vezes este processo montou a situação para o arquivo (nos testes: uma por comando, nunca dentro de laço). */
export const montagensDoArquivo = (): number => montagens;

function montar(p: Pasta, o: OpcoesDaGravacao): Situacao {
  montagens++;
  return lerSituacao(p, { ...(o.agora ? { agora: o.agora } : {}), ...(o.semGit ? { semGit: true } : {}) });
}

function escrever(p: Pasta, s: Situacao, marca: string, versao: string): void {
  // O arquivo que a pessoa abre (o da primeira aba) vai por último: quando ele muda, os outros dois já estão no lugar.
  for (const a of [...ABAS].reverse()) writeFileAtomic(arquivoDaAba(p.dadosDir, a.id), paginaDaSituacao(s, versao, undefined, a.id));
  writeFileAtomic(arquivoDaGravacao(p.dadosDir), `${JSON.stringify({ versao: 1, gravado_em: s.geradoEm, ronda: versao, marca, conteudo: resumoDoConteudo(s, versao) } satisfies Gravacao, null, 2)}\n`);
}

const naTrava = <T>(p: Pasta, fn: () => T, esperaMs?: number): T => withLock('painel', fn, { dir: caminhos(p).travas, what: 'gravar o painel', ...(esperaMs !== undefined ? { waitMs: esperaMs } : {}) });

/** Lê tudo e grava o painel (.ronda/dados/situacao.html), sempre: é o que roda quando alguém pede o painel. */
export function gravarPainel(p: Pasta, o: OpcoesDaGravacao = {}): Situacao {
  return naTrava(
    p,
    () => {
      // A marca é tirada antes da leitura: se um dado mudar no meio, a marca guardada fica velha e o próximo comando regrava.
      const marca = marcaDosDados(p.rondaDir);
      const s = montar(p, o);
      escrever(p, s, marca, o.versao ?? '');
      return s;
    },
    o.esperaMs,
  );
}

/** Grava a cópia para enviar (um arquivo só, sem recarga) com a situação já lida, e diz onde ela ficou. */
export function gravarCopiaParaEnviar(p: Pasta, s: Situacao, versao = ''): string {
  const arquivo = arquivoParaEnviar(p.dadosDir);
  writeFileAtomic(arquivo, paginaDaSituacao(s, versao));
  return arquivo;
}

/**
 * O que o `painelEmDia` fez: `gravou` (os dados mudaram e a página é outra), `igual` (os dados mudaram, a página que
 * sai deles é a mesma: o arquivo fica como está, com a hora dele), `em-dia` (nada mudou desde a última gravação) ou
 * `sem-dados` (o Ronda nunca gravou nada neste projeto: não há painel para manter).
 */
export type Regravacao = 'gravou' | 'igual' | 'em-dia' | 'sem-dados';

/** Quanto o comando espera pela trava do painel antes de desistir de regravar (o dado dele já está salvo). */
export const ESPERA_DO_PAINEL_MS = 20_000;

/**
 * Deixa o arquivo do painel em dia com os dados, sem gravar à toa. É o que o CLI chama no fim de cada comando, uma
 * vez só. Lança o erro da gravação: quem chama decide (o CLI avisa e segue, porque o dado já está salvo).
 */
export function painelEmDia(p: Pasta, o: OpcoesDaGravacao = {}): Regravacao {
  if (!existsSync(p.dadosDir)) return 'sem-dados';
  const versao = o.versao ?? '';
  const noLugar = (): boolean => arquivosDoPainel(p.dadosDir).every((a) => existsSync(a));
  const emDia = (marca: string, g: Gravacao | undefined): boolean => g !== undefined && g.marca === marca && g.ronda === versao && noLugar();
  // O caso de quase todo comando que só lê: alguns `stat`, sem trava e sem montar nada.
  if (emDia(marcaDosDados(p.rondaDir), lerGravacao(p.dadosDir))) return 'em-dia';
  return naTrava(
    p,
    () => {
      const marca = marcaDosDados(p.rondaDir);
      const g = lerGravacao(p.dadosDir);
      // Outra sessão gravou enquanto esta esperava a trava, já com o que este comando mudou.
      if (emDia(marca, g)) return 'em-dia';
      const s = montar(p, o);
      if (g && g.ronda === versao && g.conteudo === resumoDoConteudo(s, versao) && noLugar()) {
        // A página seria a mesma: o arquivo e a hora dele ficam; só a marca anda, para o próximo comando não montar de novo.
        writeFileAtomic(arquivoDaGravacao(p.dadosDir), `${JSON.stringify({ ...g, marca } satisfies Gravacao, null, 2)}\n`);
        return 'igual';
      }
      escrever(p, s, marca, versao);
      return 'gravou';
    },
    o.esperaMs ?? ESPERA_DO_PAINEL_MS,
  );
}
