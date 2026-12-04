// A cobertura por objeto: os objetos que o mapa da área diz que a API alcança, contra os que alguma evidência
// do projeto tocou (o `req` grava o caminho de cada pedido). Num projeto grande a área tem centenas de objetos
// e quem inspeciona escolhe por onde ir; o que ficou sem nenhuma requisição precisa estar escrito, com o
// motivo, em "untested" da rodada. Sem isso o `fechar` recusa: o objeto que ninguém tocou não some calado.
//
// Tudo aqui é puro, menos `objetosTocados`, que lê as evidências gravadas.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PROJETO_INTEIRO } from './agenda.ts';
import type { Descoberta } from './descoberta.ts';
import { avaliarBucket, avaliarEdge, avaliarFuncao, fatos, mapaDaArea, mapaDoProjeto, type ItemDoMapa } from './mapa.ts';
import type { Perfil } from './perfil-projeto.ts';

/** O nome do objeto, sem schema, sem a nota entre parênteses e sem maiúsculas: "public.x (escrita)" → "x". */
export function nomeDoObjeto(alvo: string): string {
  return alvo
    .trim()
    .replace(/\s*\(.*\)\s*$/, '')
    .replace(/^[a-z_]+\./i, '')
    .toLowerCase();
}

/**
 * Os objetos que um caminho da API toca: a tabela ou view (e as que vêm pelo embed do `select`), a função
 * (`rpc/`), a Edge (`functions/v1/`) e o bucket (`storage/v1/`).
 */
export function objetosDoCaminho(caminho: string): string[] {
  const [rota = '', busca = ''] = caminho.split('?');
  const out: string[] = [];
  let m: RegExpExecArray | null;
  if ((m = /\/rest\/v1\/rpc\/([^/]+)/.exec(rota))) out.push(m[1]!);
  else if ((m = /\/rest\/v1\/([^/]+)/.exec(rota))) {
    out.push(m[1]!);
    const select = /(?:^|&)select=([^&]*)/.exec(busca)?.[1];
    if (select) {
      const texto = decodeURIComponent(select);
      for (const e of texto.matchAll(/(?:^|[,(!:])\s*([a-z_][a-z0-9_]*)\s*(?:!inner|!left)?\s*\(/gi)) out.push(e[1]!);
    }
  } else if ((m = /\/functions\/v1\/([^/]+)/.exec(rota))) out.push(m[1]!);
  else if ((m = /\/storage\/v1\/bucket\/([^/]+)/.exec(rota))) out.push(m[1]!);
  else if ((m = /\/storage\/v1\/object\/(?:(?:public|sign|authenticated|info|list|upload\/sign)\/)?([^/]+)/.exec(rota))) out.push(m[1]!);
  return [...new Set(out.map((o) => nomeDoObjeto(decodeURIComponent(o))))].filter(Boolean);
}

/** Os objetos que alguma evidência do projeto tocou (todas as áreas, todos os dias). */
export function objetosTocados(evidenceRoot: string): Set<string> {
  const out = new Set<string>();
  if (!existsSync(evidenceRoot)) return out;
  const anda = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) anda(p);
      else if (e.name.endsWith('.json') && !e.name.startsWith('_')) {
        try {
          const ev = JSON.parse(readFileSync(p, 'utf8')) as { request?: { path?: string; pathSent?: string } };
          for (const c of [ev.request?.path, ev.request?.pathSent]) if (typeof c === 'string') for (const o of objetosDoCaminho(c)) out.add(o);
        } catch {
          // evidência ilegível não conta como toque
        }
      }
    }
  };
  anda(evidenceRoot);
  return out;
}

/** Os objetos que a API alcança numa lista do mapa (gatilho e "fora" não entram). */
export function objetosExigidos(itens: readonly ItemDoMapa[]): string[] {
  return [...new Set(itens.filter((i) => i.risco !== 'fora' && i.tipo !== 'gatilho').map((i) => nomeDoObjeto(i.nome)))].sort();
}

/**
 * O que a rodada de uma área precisa tocar ou explicar: os objetos que o perfil declara na área e que a API
 * alcança. As funções que só "tocam" numa tabela da área não entram: num projeto grande são centenas, de
 * todas as áreas. Na rodada projeto-inteiro: o que a API alcança e que nenhuma área do perfil declara (é
 * ali que o objeto sem dono costumava cair entre as cadeiras). Área que o perfil não tem: nada.
 */
export function exigidosDaRodada(area: string, d: Descoberta, perfil: Perfil): string[] | undefined {
  const f = fatos(d, perfil);
  if (area === PROJETO_INTEIRO) {
    const declarados = new Set(perfil.areas.flatMap((a) => [...a.tabelas, ...a.funcoes, ...a.edges, ...a.buckets].map(nomeDoObjeto)));
    const schemas = perfil.dados.schemas;
    const itens = [
      ...mapaDoProjeto(d, perfil).sem_area,
      ...d.banco.funcoes.filter((x) => schemas.includes(x.schema)).map((x) => avaliarFuncao(x, f)),
      ...d.edges.filter((e) => !e.compartilhada).map((e) => avaliarEdge(e)),
      ...(d.banco.buckets ?? []).map((b) => avaliarBucket(b, d)),
    ];
    return objetosExigidos(itens).filter((o) => !declarados.has(o));
  }
  const a = perfil.areas.find((x) => x.nome === area);
  if (!a) return undefined;
  return objetosExigidos(mapaDaArea(a, d, perfil, f).itens.filter((i) => i.de_onde.includes('perfil')));
}

/** Os exigidos que nenhuma evidência tocou, nenhum resultado cita e "untested" não explica. */
export function objetosSemProva(exigidos: readonly string[], tocados: ReadonlySet<string>, explicados: readonly string[]): string[] {
  const ok = new Set([...tocados, ...explicados.map(nomeDoObjeto)]);
  return exigidos.filter((o) => !ok.has(o));
}
