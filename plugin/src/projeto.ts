// A pasta do projeto e onde o Ronda guarda o que aprende dele.
//
//   <projeto>/.ronda/                       vai para o git do projeto (o git desfaz qualquer engano)
//     negocio.json                          o mapa do negócio: atores, o que cada um pode, o que vale dinheiro, regras
//     partes.json                           as áreas e as partes do sistema (tabelas, rotas, funções, telas...)
//     aprendizado.json                      o que o Ronda aprendeu deste projeto, por data
//     producao.json                         de onde sai o que está no ar (src/producao.ts)
//   <projeto>/.ronda/dados/                 fica nesta máquina (o .gitignore do .ronda o deixa fora do git)
//     achados.json, inspecoes/, cobertura.json, rodada.json, autorizacao.json, contas-de-teste.json (as contas
//     que o Ronda criou no sistema da pessoa, src/contas.ts), conexoes.json (as conexões: o que as fontes de fora
//     disseram e a receita aprovada de cada uma, src/conexoes.ts), sinais.json (as últimas leituras de cada sinal:
//     números e estados, src/sinais.ts), o painel em arquivo (situacao.html, situacao-conexoes.html, situacao-fechadas.html e
//     painel-gravado.json, src/painel/arquivo.ts), producao/ (o código do ar, o estado do que foi lido e
//     leitura-do-git.json, a memória do que o git respondeu: src/producao.ts), travas/,
//     agenda.json e agenda/ (a atualização automática, src/agenda.ts)
//
// Nada aqui sabe de stack: o Ronda serve a qualquer projeto, com ou sem banco, com ou sem Docker.
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

/** Falta algo para o comando rodar (a pasta não existe, um arquivo do .ronda está estragado). */
export class ConfigError extends Error {
  override name = 'ConfigError';
}

export interface Pasta {
  /** A pasta do projeto. */
  raiz: string;
  /** <raiz>/.ronda */
  rondaDir: string;
  /** <raiz>/.ronda/dados */
  dadosDir: string;
}

export function abrirPasta(projeto?: string): Pasta {
  const raiz = resolve(projeto ?? process.cwd());
  if (!existsSync(raiz) || !statSync(raiz).isDirectory()) throw new ConfigError(`a pasta do projeto não existe: ${raiz}`);
  const rondaDir = join(raiz, '.ronda');
  return { raiz, rondaDir, dadosDir: join(rondaDir, 'dados') };
}

export function caminhos(p: Pick<Pasta, 'rondaDir' | 'dadosDir'>) {
  return {
    negocio: join(p.rondaDir, 'negocio.json'),
    partes: join(p.rondaDir, 'partes.json'),
    aprendizado: join(p.rondaDir, 'aprendizado.json'),
    achados: join(p.dadosDir, 'achados.json'),
    inspecoes: join(p.dadosDir, 'inspecoes'),
    travas: join(p.dadosDir, 'travas'),
    cobertura: join(p.dadosDir, 'cobertura.json'),
    rodada: join(p.dadosDir, 'rodada.json'),
    autorizacao: join(p.dadosDir, 'autorizacao.json'),
    situacao: join(p.dadosDir, 'situacao.html'),
    contas: join(p.dadosDir, 'contas-de-teste.json'),
    conexoes: join(p.dadosDir, 'conexoes.json'),
    sinais: join(p.dadosDir, 'sinais.json'),
  };
}

const LINHA_IGNORA = 'dados/';

/** Cria .ronda/dados e garante que ela fica fora do git do projeto. */
export function garantirDados(p: Pick<Pasta, 'rondaDir' | 'dadosDir'>): void {
  mkdirSync(p.dadosDir, { recursive: true });
  const ignore = join(p.rondaDir, '.gitignore');
  if (!existsSync(ignore)) {
    writeFileSync(ignore, `# O que o Ronda grava nesta máquina (achados, comprovações, o painel) fica fora do git.\n${LINHA_IGNORA}\n`, 'utf8');
    return;
  }
  const texto = readFileSync(ignore, 'utf8');
  const linhas = texto.split(/\r?\n/).map((l) => l.trim());
  if (!linhas.some((l) => l === LINHA_IGNORA || l === '/dados/' || l === 'dados' || l === '/dados')) {
    appendFileSync(ignore, `${texto.endsWith('\n') || !texto ? '' : '\n'}${LINHA_IGNORA}\n`, 'utf8');
  }
}

/** Lê um JSON; sem o arquivo, undefined. JSON estragado é erro (nunca vira "vazio" para não gravar por cima). */
export function lerJsonSe<T>(arquivo: string): T | undefined {
  if (!existsSync(arquivo)) return undefined;
  const t = readFileSync(arquivo, 'utf8');
  try {
    return JSON.parse(t.replace(/^﻿/, '')) as T;
  } catch (err) {
    throw new ConfigError(`${arquivo} não é um JSON válido: ${(err as Error).message}`);
  }
}

/** O nome do projeto, para o painel: o "name" do package.json, senão o nome da pasta. */
export function nomeDoProjeto(raiz: string, negocio?: { sistema?: string }): string {
  if (negocio?.sistema?.trim()) return negocio.sistema.trim();
  try {
    const p = JSON.parse(readFileSync(join(raiz, 'package.json'), 'utf8')) as { name?: unknown };
    if (typeof p.name === 'string' && p.name.trim()) return p.name.trim();
  } catch {
    // sem package.json: o nome da pasta
  }
  return basename(raiz);
}

/** AAAA-MM-DD na hora local. */
export const hoje = (d = new Date()): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
