// O modo mantenedor: só no computador de quem mantém o Ronda, ligado por `RONDA_MANTENEDOR=1`. Com ele ligado, o
// Ronda anota o que aprendeu sobre si mesmo (a classe que o catálogo não cobria, a comprovação que travou, o erro do
// próprio Ronda, o "sem vulnerabilidade" que depois virou achado), para o plugin melhorar com o uso.
//
// Sem a chave, nada disto existe: nenhum comando, nenhum arquivo, nenhuma linha a mais na saída.
//
// As propostas ficam numa pasta FORA de qualquer projeto e fora do git (`RONDA_PROPOSTAS_DIR`, ou
// `~/ronda-propostas/`), um arquivo por proposta. Nunca vão para o GitHub: o repositório do Ronda é público, e uma
// proposta vinda de um sistema real poderia expor uma falha. Por isso a gravação recusa texto que pareça dado real.
import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { BEARER, CHAVE, CHAVE_PRIVADA, DOMINIO_DE_TESTE, JWT, mascarar, NUMERO_LONGO, RefusedError, SEGREDO_SOLTO } from './guard.ts';
import { writeFileAtomic } from './lock.ts';
import { hoje } from './projeto.ts';

/** A chave do modo: só `RONDA_MANTENEDOR=1` liga. */
export function modoMantenedor(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.RONDA_MANTENEDOR === '1';
}

/** A pasta das propostas: `RONDA_PROPOSTAS_DIR`, ou `~/ronda-propostas/`. */
export function pastaDasPropostas(env: NodeJS.ProcessEnv = process.env): string {
  const definida = env.RONDA_PROPOSTAS_DIR?.trim();
  return resolve(definida || join(homedir(), 'ronda-propostas'));
}

export const TIPOS_DE_PROPOSTA = {
  'fora-do-catalogo': 'Achado ou suspeita que nenhuma entrada do catálogo cobria',
  comprovacao: 'Comprovação que travou, foi bloqueada ou não saiu com segurança',
  'erro-do-ronda': 'Erro do próprio Ronda (comando, painel, parte esquecida, regra da SKILL)',
  'virou-achado': '"Sem vulnerabilidade" que depois virou achado',
} as const;
export type TipoDeProposta = keyof typeof TIPOS_DE_PROPOSTA;

export const ONDE_MUDAR = ['catalogo', 'skill', 'cli'] as const;
export type OndeMudar = (typeof ONDE_MUDAR)[number];

export interface Proposta {
  id: string;
  tipo: TipoDeProposta;
  /** O que aconteceu, em termos gerais: só o padrão. */
  aconteceu: string;
  /** O que mudar no Ronda. */
  mudar: string;
  onde: OndeMudar[];
  versao: string;
  data: string;
  estado: 'aberta' | 'tratada';
  tratada?: { pr: number; em: string };
}

/** Os motivos para recusar o texto: o que nele parece dado real. Vazio = pode gravar. */
export function dadoRealNoTexto(texto: string): string[] {
  const motivos: string[] = [];
  const achou = (r: RegExp) => (texto.match(r) ?? []) as string[];
  const emails = achou(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g);
  if (emails.length) motivos.push(`um e-mail (${emails[0]}): escreva "o e-mail da conta de teste" ou "o e-mail do cliente"`);
  const enderecos = achou(/\b(?:https?|wss?|ftp):\/\/[^\s"'<>)]+|\bwww\.[A-Za-z0-9-]+\.[A-Za-z0-9.-]+/gi).filter((u) => !hostDeExemplo(u));
  if (enderecos.length) motivos.push(`um endereço com domínio que não é de exemplo (${enderecos[0]}): escreva "a rota que ..." ou use example.com`);
  const ips = achou(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g).filter((ip) => !/^(127\.|0\.0\.0\.0$)/.test(ip));
  if (ips.length) motivos.push(`um endereço IP (${ips[0]})`);
  if ([JWT, CHAVE, BEARER, SEGREDO_SOLTO, CHAVE_PRIVADA].some((r) => achou(r).length)) motivos.push('uma chave ou um token');
  if (achou(NUMERO_LONGO).some((n) => n.replace(/\D/g, '').length >= 11)) motivos.push('um número longo (documento, telefone, cartão)');
  const caminho = achou(/\b[A-Za-z]:[\\/]Users[\\/][^\\/\s]+|(?:^|\s)\/(?:home|Users)\/[^/\s]+/g);
  if (caminho.length) motivos.push(`um caminho desta máquina (${caminho[0]!.trim()}), com o nome de quem usa`);
  return motivos;
}

function hostDeExemplo(url: string): boolean {
  const semEsquema = url.replace(/^[a-z]+:\/\//i, '');
  const host = semEsquema.split(/[/:?#]/)[0]!.replace(/^\[|\]$/g, '').toLowerCase();
  return DOMINIO_DE_TESTE.test(host) || host === '127.0.0.1' || host === '::1' || host === '0.0.0.0';
}

/** A pasta das propostas não pode estar dentro de um repositório git (nem de um projeto): devolve a raiz, se estiver. */
export function repositorioEmVolta(pasta: string): string | undefined {
  let atual = resolve(pasta);
  for (;;) {
    if (existsSync(join(atual, '.git'))) return atual;
    const acima = dirname(atual);
    if (acima === atual) return undefined;
    atual = acima;
  }
}

function exigirPastaFora(pasta: string): void {
  const repo = repositorioEmVolta(pasta);
  if (repo)
    throw new RefusedError(
      `a pasta das propostas (${pasta}) fica dentro de um repositório git (${repo}). Elas não podem ir para o git: defina RONDA_PROPOSTAS_DIR com uma pasta fora de qualquer projeto.`,
    );
}

const NOME = /^(\d{4}-\d{2}-\d{2})-([0-9a-f]{6})\.json$/;

export interface NovaProposta {
  tipo: string;
  aconteceu: string;
  mudar: string;
  onde: string[];
  versao: string;
}

/** Grava uma proposta. Recusa o tipo desconhecido, o texto com cara de dado real e a pasta dentro do git. */
export function gravarProposta(pasta: string, nova: NovaProposta, agora = new Date(), id = randomBytes(3).toString('hex')): { proposta: Proposta; arquivo: string } {
  if (!(nova.tipo in TIPOS_DE_PROPOSTA)) throw new RefusedError(`tipo desconhecido: ${nova.tipo}. Os tipos: ${Object.keys(TIPOS_DE_PROPOSTA).join(', ')}.`);
  const onde = [...new Set(nova.onde)];
  const fora = onde.filter((o) => !(ONDE_MUDAR as readonly string[]).includes(o));
  if (!onde.length || fora.length) throw new RefusedError(`onde mudar: ${ONDE_MUDAR.join(', ')} (separe por vírgula). Recebido: ${nova.onde.join(', ') || 'nada'}.`);
  const motivos = [...dadoRealNoTexto(nova.aconteceu), ...dadoRealNoTexto(nova.mudar)];
  if (motivos.length)
    throw new RefusedError(
      `a proposta parece ter dado real: ${[...new Set(motivos)].join('; ')}. Ela é para melhorar o Ronda e não pode carregar nada do projeto: escreva só o padrão, sem nome de projeto, cliente, domínio, e-mail, dado, rota real nem trecho de código (por exemplo: "rota que lê arquivo pelo nome sem conferir o caminho").`,
    );
  exigirPastaFora(pasta);
  const proposta: Proposta = {
    id,
    tipo: nova.tipo as TipoDeProposta,
    aconteceu: mascarar(nova.aconteceu.trim()),
    mudar: mascarar(nova.mudar.trim()),
    onde: onde as OndeMudar[],
    versao: nova.versao,
    data: agora.toISOString(),
    estado: 'aberta',
  };
  const arquivo = join(pasta, `${hoje(agora)}-${id}.json`);
  writeFileAtomic(arquivo, `${JSON.stringify(proposta, null, 2)}\n`);
  return { proposta, arquivo };
}

export interface PropostaNoDisco {
  proposta: Proposta;
  arquivo: string;
}

/** Todas as propostas da pasta, das mais antigas para as mais novas. Arquivo ilegível fica de fora. */
export function lerPropostas(pasta: string): PropostaNoDisco[] {
  if (!existsSync(pasta)) return [];
  const lidas: PropostaNoDisco[] = [];
  for (const nome of readdirSync(pasta).filter((n) => NOME.test(n)).sort()) {
    const arquivo = join(pasta, nome);
    try {
      const proposta = JSON.parse(readFileSync(arquivo, 'utf8')) as Proposta;
      if (proposta && typeof proposta.id === 'string' && proposta.tipo in TIPOS_DE_PROPOSTA) lidas.push({ proposta, arquivo });
    } catch {
      // um arquivo pela metade ou mexido à mão: não derruba a lista
    }
  }
  return lidas.sort((a, b) => a.proposta.data.localeCompare(b.proposta.data));
}

/** Marca a proposta como tratada pela PR. */
export function tratarProposta(pasta: string, id: string, pr: number, agora = new Date()): Proposta {
  const alvo = lerPropostas(pasta).find((x) => x.proposta.id === id);
  if (!alvo) throw new RefusedError(`proposta desconhecida: ${id}. Veja "proposta-interna lista".`);
  if (alvo.proposta.estado === 'tratada') throw new RefusedError(`a proposta ${id} já foi tratada na PR #${alvo.proposta.tratada!.pr}.`);
  const proposta: Proposta = { ...alvo.proposta, estado: 'tratada', tratada: { pr, em: agora.toISOString() } };
  writeFileAtomic(alvo.arquivo, `${JSON.stringify(proposta, null, 2)}\n`);
  return proposta;
}
