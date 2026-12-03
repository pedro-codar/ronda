// O que todo comando recebe: o projeto aberto, os caminhos dos dados e, só quando o comando precisa, o
// cenário do perfil e a chave pública (lida do CLI do Supabase uma vez por processo).
//
// Com `{ lab: true }`, o contexto aponta para o laboratório do ar (src/laboratorio.ts): a API, o banco e o e-mail
// são os da cópia do commit no ar, e o que é do laboratório (evidências, logins guardados, contas novas, a
// varredura, o exclusivo) fica em `.ronda/dados/laboratorio/`. O perfil, o cenário, os achados, os registros das
// rodadas, os relatórios, as aprovações do lote e as travas são os mesmos do projeto: o achado é um só, no código e no ar.
import { mkdirSync } from 'node:fs';
import { lerEstadoDoLab, projetoDoLab, type EstadoDoLab } from './laboratorio.ts';
import { carregarCenario, type Cenario } from './perfil.ts';
import { abrirProjeto, caminhos, chavesLocais, ConfigError, garantirDados, type Projeto } from './projeto.ts';

export interface Contexto {
  projeto: Projeto;
  dirs: ReturnType<typeof caminhos>;
  cenario: () => Cenario;
  anon: () => string;
  /** Só com --lab: o estado do laboratório e o projeto de desenvolvimento. */
  lab?: { estado: EstadoDoLab; dev: Projeto };
}

export function abrirContexto(raiz?: string, status?: (raiz: string) => string, opts: { lab?: boolean } = {}): Contexto {
  const dev = abrirProjeto(raiz);
  garantirDados(dev);
  let cenario: Cenario | undefined;
  let anon: string | undefined;
  if (!opts.lab) {
    return {
      projeto: dev,
      dirs: caminhos(dev),
      cenario: () => (cenario ??= carregarCenario(dev)),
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
    dirs: { ...caminhos(projeto), achados: doDev.achados, inspecoes: doDev.inspecoes, relatorios: doDev.relatorios, aprovacoes: doDev.aprovacoes, travas: doDev.travas },
    cenario: () => (cenario ??= carregarCenario(dev)),
    anon: () => (anon ??= chavesLocais(projeto, status).anon),
    lab: { estado, dev },
  };
}
