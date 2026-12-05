// `ronda negocio conferir|ver` e `ronda partes conferir|ver`: o mapa do negócio e a lista das partes.
//
// O Claude escreve os dois arquivos (.ronda/negocio.json e .ronda/partes.json) lendo o código, sem perguntar nada à
// pessoa; estes comandos conferem a forma, ligam as regras aos achados e cobram, na lista das partes, o que o código
// mostra e nenhuma parte cita.
import { ehSuspeita, estaAberto } from '../achados.ts';
import { conferirNegocio, estadoDaRegra, ROTULO_DA_REGRA, SEM_LOGIN } from '../negocio.ts';
import { candidatosSemParte, conferirPartes, inventario, type Candidato } from '../partes.ts';
import { pastaDaLeitura } from '../producao.ts';
import { lerJsonSe } from '../projeto.ts';
import { achadosDe, plural, projetoDe, UsageError, type Saida } from './comum.ts';

/** Código de saída quando a conferência acha problema (o Claude corrige e confere de novo). */
export const SAIDA_COM_PROBLEMA = 6;

export function runNegocio(pasta: string | undefined, sub: string | undefined, out: Saida): number {
  if (sub !== 'conferir' && sub !== 'ver') throw new UsageError('use: negocio conferir | negocio ver.');
  const p = projetoDe(pasta);
  const raw = lerJsonSe<unknown>(p.arquivos.negocio);
  if (raw === undefined) {
    out(`Ainda não há o mapa do negócio (${p.arquivos.negocio}). Monte-o lendo o código: os atores (com "${SEM_LOGIN}"), o que cada um pode e não pode, o que vale dinheiro e as regras que nunca podem quebrar.`);
    return sub === 'conferir' ? SAIDA_COM_PROBLEMA : 0;
  }
  const achados = achadosDe(p);
  const porId = new Map(achados.map((f) => [f.id, { comprovada: !ehSuspeita(f), aberto: estaAberto(f) }]));
  const { negocio, problemas } = conferirNegocio(raw, porId);
  if (!negocio) {
    out(`O mapa do negócio tem ${plural(problemas.length, 'problema', 'problemas')}:`);
    for (const x of problemas) out(`  - ${x}`);
    return SAIDA_COM_PROBLEMA;
  }
  const estado = (id: string) => porId.get(id);
  const regras = negocio.regras.map((r) => ({ r, e: estadoDaRegra(r, estado) }));
  const conta = (e: string) => regras.filter((x) => x.e === e).length;
  out(`Mapa do negócio${negocio.sistema ? ` de ${negocio.sistema}` : ''}: ${plural(negocio.atores.length, 'ator', 'atores')}, ${plural(negocio.valores.length, 'coisa que vale dinheiro', 'coisas que valem dinheiro')}, ${plural(regras.length, 'regra', 'regras')} (${conta('de-pe')} de pé, ${conta('quebrada')} quebradas, ${conta('nao-testada')} ainda não testadas).`);
  if (!negocio.atores.some((a) => a.id === SEM_LOGIN)) out(`Aviso: falta o ator "${SEM_LOGIN}" (quem não fez login). Quase todo sistema tem; se este não tem nada aberto na internet, diga na descrição de um ator.`);
  if (sub === 'ver') {
    for (const a of negocio.atores) {
      out(`- ${a.nome} [${a.id}]`);
      for (const x of a.pode) out(`    pode: ${x}`);
      for (const x of a.nao_pode) out(`    não pode: ${x}`);
    }
    if (negocio.valores.length) out(`O que vale dinheiro: ${negocio.valores.map((v) => v.nome).join('; ')}.`);
    for (const { r, e } of regras) out(`${e === 'de-pe' ? '✓' : e === 'quebrada' ? '✕' : '○'} ${r.id} ${r.texto} (${ROTULO_DA_REGRA[e]}${r.achados?.length ? `; ${r.achados.join(', ')}` : ''})`);
  }
  return 0;
}

export function runPartes(pasta: string | undefined, sub: string | undefined, out: Saida, opcoes: { candidatos?: Candidato[] } = {}): number {
  if (sub !== 'conferir' && sub !== 'ver') throw new UsageError('use: partes conferir | partes ver.');
  const p = projetoDe(pasta);
  const raw = lerJsonSe<unknown>(p.arquivos.partes);
  const raizDoCodigo = pastaDaLeitura(p);
  if (raw === undefined) {
    const cands = opcoes.candidatos ?? inventario(raizDoCodigo);
    out(`Ainda não há a lista das partes (${p.arquivos.partes}). Monte-a lendo o código: cada tabela, coleção, rota, função, fila, bucket e tela, em áreas que a pessoa reconhece, mais "projeto-inteiro".`);
    if (cands.length) {
      out(`Para começar, o código mostra ${plural(cands.length, 'candidato', 'candidatos')} (a lista precisa citar cada um, ou dizer em "fora" por que não é parte):`);
      for (const c of cands.slice(0, 400)) out(`  ${c.tipo}: ${c.nome}  (${c.arquivo})`);
      if (cands.length > 400) out(`  ... e mais ${cands.length - 400}.`);
    }
    return sub === 'conferir' ? SAIDA_COM_PROBLEMA : 0;
  }
  const { partes, problemas } = conferirPartes(raw);
  if (!partes) {
    out(`A lista das partes tem ${plural(problemas.length, 'problema', 'problemas')}:`);
    for (const x of problemas) out(`  - ${x}`);
    return SAIDA_COM_PROBLEMA;
  }
  const cands = opcoes.candidatos ?? inventario(raizDoCodigo);
  const sem = candidatosSemParte(cands, partes);
  out(`${plural(partes.partes.length, 'parte', 'partes')} em ${plural(partes.areas.length, 'área', 'áreas')}${partes.fora?.length ? `; ${plural(partes.fora.length, 'nome fica', 'nomes ficam')} fora, com o motivo` : ''}.`);
  if (sub === 'ver') {
    for (const a of partes.areas) {
      const minhas = partes.partes.filter((x) => x.area === a.nome);
      out(`- ${a.titulo} [${a.nome}]: ${plural(minhas.length, 'parte', 'partes')}`);
      for (const x of minhas) out(`    ${x.tipo}: ${x.nome}${x.id !== x.nome ? `  (${x.id})` : ''}`);
    }
  }
  if (sem.length) {
    out(`FALTAM NA LISTA (${sem.length}): o código mostra isto e nenhuma parte cita. Acrescente cada um a uma área, ou ponha em "fora" com o motivo (tabela de teste, rota morta):`);
    for (const c of sem.slice(0, 200)) out(`  ${c.tipo}: ${c.nome}  (${c.arquivo})`);
    if (sem.length > 200) out(`  ... e mais ${sem.length - 200}.`);
    return SAIDA_COM_PROBLEMA;
  }
  out(`A lista cita tudo o que o inventário genérico acha no código (${plural(cands.length, 'candidato', 'candidatos')}). O que ele não enxerga (telas, filas, integrações) é com você.`);
  return 0;
}
