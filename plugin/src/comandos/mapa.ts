// `ronda negocio conferir|ver` e `ronda partes conferir|ver`: o mapa do negócio e a lista das partes.
//
// O Claude escreve os dois arquivos (.ronda/negocio.json e .ronda/partes.json) lendo o código, sem perguntar nada à
// pessoa; estes comandos conferem a forma, ligam as regras aos achados e cobram, na lista das partes, o que o código
// mostra e nenhuma parte cita.
import { ehSuspeita, estaAberto, loadInspections } from '../achados.ts';
import { lerRodada, proximaArea, tempoDasAreas } from '../cobertura.ts';
import { conferirNegocio, estadoDaRegra, ROTULO_DA_REGRA, SEM_LOGIN } from '../negocio.ts';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { areasAntigas } from '../legado.ts';
import { areasAtivas, candidatosSemParte, conferirPartes, inventario, partesAtivas, PROJETO_INTEIRO, rotaNoCodigo, telasQueSumiram, type Candidato, type Partes } from '../partes.ts';
import { pastaDaLeitura } from '../producao.ts';
import { lerJsonSe } from '../projeto.ts';
import { achadosDe, negocioDe, plural, projetoDe, UsageError, type Projeto, type Saida } from './comum.ts';

/** O aviso do primeiro /ronda: o Ronda faz requisições de verdade, então só no sistema da pessoa ou com autorização. */
export const AVISO_DE_USO = 'O Ronda é só para o seu próprio sistema, ou para um sistema cujo dono autorizou: para comprovar o que encontra, ele faz requisições de verdade.';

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

/** Os ids dos atores do mapa do negócio (sem o mapa, ou com ele estragado, a ligação área → ator não é cobrada aqui). */
function atoresDoNegocio(p: Projeto): string[] | undefined {
  try {
    return negocioDe(p)?.atores.map((a) => a.id);
  } catch {
    return undefined;
  }
}

export interface ConferenciaDoMapa {
  partes?: Partes;
  candidatos: Candidato[];
  /** As linhas do problema, prontas para mostrar; vazia = o mapa está de pé. */
  problemas: string[];
}

/**
 * A conferência do mapa das áreas contra o código que está no ar: a forma, a ligação de cada área aos atores do
 * negócio, o que o código mostra e nenhuma parte cita (a tela nova vira área nova), e as telas que sumiram (a área
 * que perdeu todas é arquivada, com o histórico guardado). `partes conferir` e `rodada abrir` usam a mesma.
 */
export function conferirMapa(p: Projeto, opcoes: { candidatos?: Candidato[] } = {}): ConferenciaDoMapa {
  const raw = lerJsonSe<unknown>(p.arquivos.partes);
  const raiz = pastaDaLeitura(p);
  const candidatos = opcoes.candidatos ?? inventario(raiz);
  if (raw === undefined) return { candidatos, problemas: [`Ainda não há a lista das partes (${p.arquivos.partes}).`] };
  const atores = atoresDoNegocio(p);
  const { partes, problemas } = conferirPartes(raw, atores ? { atores } : {});
  if (!partes) return { candidatos, problemas: [`A lista das partes tem ${plural(problemas.length, 'problema', 'problemas')}:`, ...problemas.map((x) => `  - ${x}`)] };
  const linhas: string[] = [];
  const sem = candidatosSemParte(candidatos, partes);
  const telas = sem.filter((c) => c.tipo === 'tela');
  const outros = sem.filter((c) => c.tipo !== 'tela');
  if (telas.length) {
    linhas.push(`TELAS NOVAS (${telas.length}): cada tela que a pessoa vê é de uma área. Ponha a tela em "telas" da área a que ela pertence, ou crie a área nova com o nome que a pessoa vê (com mais de um app, "App › Tela"), com os atores que a usam e as partes dela; ela entra como "Não inspecionada". A tela que não é do sistema vai para "fora", com o motivo:`);
    for (const c of telas.slice(0, 100)) linhas.push(`  tela: ${c.nome}  (${c.arquivo})`);
    if (telas.length > 100) linhas.push(`  ... e mais ${telas.length - 100}.`);
  }
  if (outros.length) {
    linhas.push(`FALTAM NA LISTA (${outros.length}): o código mostra isto e nenhuma parte cita. Acrescente cada um a uma área (o que vale para o sistema todo vai para "${PROJETO_INTEIRO}"), ou ponha em "fora" com o motivo (tabela de teste, rota morta):`);
    for (const c of outros.slice(0, 200)) linhas.push(`  ${c.tipo}: ${c.nome}  (${c.arquivo})`);
    if (outros.length > 200) linhas.push(`  ... e mais ${outros.length - 200}.`);
  }
  const sumiram = telasQueSumiram(partes, candidatos, (rel) => rel !== '' && existsSync(join(raiz, rel)), rotaNoCodigo(raiz));
  for (const s of sumiram) {
    linhas.push(
      s.todas
        ? `A área "${s.titulo}" [${s.area}] perdeu todas as telas no código que está no ar (${s.sumiram.join(', ')}): arquive-a ("arquivada": { "em": "<data>", "motivo": "a tela saiu do sistema" }). O histórico dela fica; o id não volta a ser usado por outra área.`
        : `A área "${s.titulo}" [${s.area}] cita telas que não existem mais no que está no ar (nem como rota que o código escreve, nem como arquivo): ${s.sumiram.join(', ')}. Tire-as de "telas" (se mudaram de caminho, ponha o novo; a área e o histórico continuam).`,
    );
  }
  return { partes, candidatos, problemas: linhas };
}

export function runPartes(pasta: string | undefined, sub: string | undefined, out: Saida, opcoes: { candidatos?: Candidato[] } = {}): number {
  if (sub !== 'conferir' && sub !== 'ver') throw new UsageError('use: partes conferir | partes ver.');
  const p = projetoDe(pasta);
  const c = conferirMapa(p, opcoes);
  if (lerJsonSe<unknown>(p.arquivos.partes) === undefined) {
    out(`Ainda não há a lista das partes (${p.arquivos.partes}). Monte-a lendo o código que está no ar: as áreas são as telas do sistema (o menu, as rotas, as telas), com os nomes que a pessoa vê; cada área diz os atores que a usam; cada tabela, coleção, rota, função, fila e bucket fica em pelo menos uma área, e o que vale para o sistema todo vai para "${PROJETO_INTEIRO}".`);
    const antigas = areasAntigas(p.dadosDir);
    if (antigas.length) {
      out(`O Ronda 0.x deixou um mapa de áreas: use os mesmos ids (o histórico de cada área continua ligado a eles):`);
      for (const a of antigas) out(`  ${a.nome}: ${a.titulo}${a.telas?.length ? ` (telas: ${a.telas.join(', ')})` : ''}`);
    }
    if (c.candidatos.length) {
      out(`Para começar, o código mostra ${plural(c.candidatos.length, 'candidato', 'candidatos')} (a lista precisa citar cada um, ou dizer em "fora" por que não é parte):`);
      for (const x of c.candidatos.slice(0, 400)) out(`  ${x.tipo}: ${x.nome}  (${x.arquivo})`);
      if (c.candidatos.length > 400) out(`  ... e mais ${c.candidatos.length - 400}.`);
    }
    return sub === 'conferir' ? SAIDA_COM_PROBLEMA : 0;
  }
  const partes = c.partes;
  if (!partes) {
    c.problemas.forEach((l) => out(l));
    return SAIDA_COM_PROBLEMA;
  }
  const ativas = areasAtivas(partes.areas);
  const arquivadas = partes.areas.length - ativas.length;
  const valem = partesAtivas(partes);
  out(`${plural(valem.length, 'parte', 'partes')} em ${plural(ativas.length, 'área', 'áreas')}${arquivadas ? ` (mais ${plural(arquivadas, 'arquivada', 'arquivadas')}, com o histórico)` : ''}${partes.fora?.length ? `; ${plural(partes.fora.length, 'nome fica', 'nomes ficam')} fora, com o motivo` : ''}.`);
  if (sub === 'ver') {
    for (const a of partes.areas) {
      const minhas = partes.partes.filter((x) => x.area === a.nome);
      out(`- ${a.titulo} [${a.nome}]${a.arquivada ? ` ARQUIVADA em ${a.arquivada.em}: ${a.arquivada.motivo}` : ''}: ${plural(minhas.length, 'parte', 'partes')}${a.atores?.length ? `; usada por ${a.atores.join(', ')}` : ''}`);
      if (a.telas?.length) out(`    telas: ${a.telas.join(', ')}`);
      for (const x of minhas) out(`    ${x.tipo}: ${x.nome}${x.id !== x.nome ? `  (${x.id})` : ''}`);
    }
  }
  if (c.problemas.length) {
    c.problemas.forEach((l) => out(l));
    return SAIDA_COM_PROBLEMA;
  }
  out(`A lista cita tudo o que o inventário genérico acha no código (${plural(c.candidatos.length, 'candidato', 'candidatos')}). O que ele não enxerga (filas, integrações, telas montadas de outro jeito) é com você.`);
  // O primeiro /ronda só estrutura: nenhuma inspeção ainda e nenhuma rodada aberta.
  if (sub === 'conferir' && !loadInspections(p.arquivos.inspecoes).length && !lerRodada(p.arquivos.rodada)) {
    const primeira = proximaArea(partes, []);
    if (primeira) {
      out(`O mapa está pronto e nada foi inspecionado ainda. Se este é o primeiro /ronda, pare aqui: não abra rodada. Abra o painel ("painel", todas as áreas como "Não inspecionada") e termine com: "Sugiro começar por ${primeira.titulo}, <por que ela vem primeiro, em poucas palavras: por onde quem ataca entra, onde está o dinheiro, onde estão os dados pessoais>. Digite /ronda para inspecionar, ou peça outra área." (a lista vai no caminho de quem ataca: o cadastro e o login, a cobrança e a assinatura, depois o dinheiro dos clientes e os dados pessoais).`);
      const tempo = tempoDasAreas(partes);
      out(`O tempo de cada área (diga à pessoa, em poucas linhas, antes da sugestão; é uma estimativa pelo número de partes, com a comprovação):`);
      tempo.linhas.forEach((l) => out(l));
      out(`  O sistema inteiro: ${tempo.total}, uma área por /ronda. Diga também que dá para parar a qualquer momento e voltar depois sem perder nada: o que foi olhado fica guardado, e o próximo /ronda retoma de onde parou.`);
      out(`E diga numa linha simples: "${AVISO_DE_USO}"`);
    }
  }
  return 0;
}
