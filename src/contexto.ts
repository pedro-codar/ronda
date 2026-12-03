// O que todo comando recebe: o projeto aberto, os caminhos dos dados e, só quando o comando precisa, o
// cenário do perfil e a chave pública (lida do CLI do Supabase uma vez por processo).
//
// Com `{ lab: true }`, o contexto aponta para o laboratório do ar (src/laboratorio.ts): a API, o banco e o e-mail
// são os da cópia do commit no ar, e o que é do laboratório (evidências, logins guardados, contas novas, a
// varredura, o exclusivo) fica em `.ronda/dados/laboratorio/`. O perfil, o cenário, os achados, os registros das
// rodadas, os relatórios, as aprovações do lote e as travas são os mesmos do projeto: o achado é um só, no código e no ar.
//
// Com `{ pista: N }` (src/pista.ts), o cenário é o da pista N (o marcador {{pista}} trocado por N), e os logins
// guardados, as contas novas, os arquivos enviados, a varredura e o rascunho são os da pasta da pista. Sem pista,
// é a 1: o cenário de sempre, nas pastas de sempre.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { lerEstadoDoLab, projetoDoLab, type EstadoDoLab } from './laboratorio.ts';
import type { Cenario } from './perfil.ts';
import { cenarioDaPista, pastaDaPista } from './pista.ts';
import { abrirProjeto, caminhos, chavesLocais, ConfigError, garantirDados, type Projeto } from './projeto.ts';

export interface Contexto {
  projeto: Projeto;
  dirs: ReturnType<typeof caminhos> & { rascunho?: string };
  /** A pista do comando (1 sem --pista). */
  pista: number;
  cenario: () => Cenario;
  anon: () => string;
  /** Só com --lab: o estado do laboratório e o projeto de desenvolvimento. */
  lab?: { estado: EstadoDoLab; dev: Projeto };
}

/** Os caminhos da pista: na 1, os de sempre; na N, os arquivos de uso de cada sessão vão para a pasta dela. */
function caminhosDaPista(base: ReturnType<typeof caminhos>, dadosDir: string, pista: number): Contexto['dirs'] {
  if (pista === 1) return base;
  const pasta = pastaDaPista(dadosDir, pista);
  mkdirSync(pasta, { recursive: true });
  return {
    ...base,
    sessoes: join(pasta, 'sessoes.json'),
    contasNovas: join(pasta, 'contas-novas.json'),
    enviados: join(pasta, 'arquivos-enviados.json'),
    varredura: join(pasta, 'varredura'),
    rascunho: join(pasta, 'rascunho'),
  };
}

export function abrirContexto(raiz?: string, status?: (raiz: string) => string, opts: { lab?: boolean; pista?: number } = {}): Contexto {
  const dev = abrirProjeto(raiz);
  garantirDados(dev);
  const pista = opts.pista ?? 1;
  let cenario: Cenario | undefined;
  let anon: string | undefined;
  if (!opts.lab) {
    return {
      projeto: dev,
      dirs: caminhosDaPista(caminhos(dev), dev.dadosDir, pista),
      pista,
      cenario: () => (cenario ??= cenarioDaPista(dev, pista)),
      anon: () => (anon ??= chavesLocais(dev, status).anon),
    };
  }
  const estado = lerEstadoDoLab(dev);
  if (!estado) throw new ConfigError('o laboratório do ar não está de pé: rode "lab subir" (sem --lab, os comandos falam com o Supabase de desenvolvimento).');
  const projeto = projetoDoLab(dev, estado);
  mkdirSync(projeto.dadosDir, { recursive: true });
  const doDev = caminhos(dev);
  return {
    projeto,
    dirs: caminhosDaPista({ ...caminhos(projeto), achados: doDev.achados, inspecoes: doDev.inspecoes, relatorios: doDev.relatorios, aprovacoes: doDev.aprovacoes, travas: doDev.travas }, projeto.dadosDir, pista),
    pista,
    cenario: () => (cenario ??= cenarioDaPista(dev, pista)),
    anon: () => (anon ??= chavesLocais(projeto, status).anon),
    lab: { estado, dev },
  };
}
