// O que todo comando recebe: o projeto aberto, os caminhos dos dados e, só quando o comando precisa, o
// cenário do perfil e a chave pública (lida do CLI do Supabase uma vez por processo).
import { carregarCenario, type Cenario } from './perfil.ts';
import { abrirProjeto, caminhos, chavesLocais, garantirDados, type Projeto } from './projeto.ts';

export interface Contexto {
  projeto: Projeto;
  dirs: ReturnType<typeof caminhos>;
  cenario: () => Cenario;
  anon: () => string;
}

export function abrirContexto(raiz?: string, status?: (raiz: string) => string): Contexto {
  const projeto = abrirProjeto(raiz);
  garantirDados(projeto);
  let cenario: Cenario | undefined;
  let anon: string | undefined;
  return {
    projeto,
    dirs: caminhos(projeto),
    cenario: () => (cenario ??= carregarCenario(projeto)),
    anon: () => (anon ??= chavesLocais(projeto, status).anon),
  };
}
