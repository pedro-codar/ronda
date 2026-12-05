// `ronda rodada abrir|olhei|falta|fechar|ver`: a rodada de inspeção, com a cobertura.
//
//   abrir  [--area a,b]           abre a rodada (sem --area: o sistema inteiro). Precisa das partes e do mapa do
//                                 negócio conferidos.
//   olhei  --arquivo <json>       registra o que foi olhado: [{ parte, resultado, nota, achados }]
//   olhei  --parte X --resultado R --nota "..." [--achado F-NNN]
//   falta                         as partes do escopo que ainda não foram olhadas nem puladas
//   fechar                        recusa (código 6) enquanto faltar parte; senão grava a inspeção de cada área e
//                                 lembra o fechamento (as regras, o que o Ronda aprendeu, as propostas)
//   ver                           a rodada aberta e a cobertura de todas as partes
import { readFileSync, rmSync } from 'node:fs';
import { estaAberto, ehSuspeita, whoIsRunning } from '../achados.ts';
import { lerAprendizado, lerPropostas } from '../automelhoria.ts';
import { faltamNaRodada, gravarInspecao, lerCobertura, lerRodada, partesDoEscopo, percentualConferido, registrarOlhadas, type ItemOlhado, type RodadaAberta } from '../cobertura.ts';
import { writeFileAtomic } from '../lock.ts';
import { estadoDaRegra } from '../negocio.ts';
import { areasAtivas, type Candidato } from '../partes.ts';
import { lerCodigoLido } from '../producao.ts';
import { hoje } from '../projeto.ts';
import { achadosDe, negocioDe, partesDe, plural, projetoDe, UsageError, type Projeto, type Saida } from './comum.ts';
import { conferirMapa, SAIDA_COM_PROBLEMA } from './mapa.ts';

export interface OpcoesDaRodada {
  area?: string;
  por?: string;
  arquivo?: string;
  parte?: string;
  resultado?: string;
  nota?: string;
  achados?: string[];
  agora?: Date;
  /** Nos testes: o inventário. */
  candidatos?: Candidato[];
}

function exigirPartes(p: Projeto) {
  const partes = partesDe(p);
  if (!partes) throw new UsageError(`falta a lista das partes (${p.arquivos.partes}): rode "partes conferir" e monte-a antes de abrir a rodada.`);
  return partes;
}

export function runRodada(pasta: string | undefined, sub: string | undefined, o: OpcoesDaRodada, out: Saida): number {
  const p = projetoDe(pasta, { criarDados: true });
  const agora = o.agora ?? new Date();
  switch (sub) {
    case 'abrir': {
      const partes = exigirPartes(p);
      if (!negocioDe(p)) {
        out(`Falta o mapa do negócio (${p.arquivos.negocio}): sem ele, a rodada não sabe que regras testar. Monte-o e rode "negocio conferir".`);
        return SAIDA_COM_PROBLEMA;
      }
      const mapa = conferirMapa(p, o.candidatos ? { candidatos: o.candidatos } : {});
      if (mapa.problemas.length) {
        out('O mapa das áreas não bate com o código que está no ar (o mesmo que "partes conferir" mostra). Uma rodada sobre um mapa assim olharia só uma amostra:');
        mapa.problemas.forEach((l) => out(l));
        return SAIDA_COM_PROBLEMA;
      }
      const ativas = areasAtivas(partes.areas);
      // Sem --area: o sistema inteiro, na ordem da lista (o mapa põe primeiro o que mexe com dinheiro e dado sensível).
      const pedidas = o.area ? o.area.split(',').map((x) => x.trim()).filter(Boolean) : ativas.map((a) => a.nome);
      const arquivadas = pedidas.filter((a) => partes.areas.some((x) => x.nome === a && x.arquivada));
      if (arquivadas.length) throw new UsageError(`área arquivada (a tela saiu do sistema): ${arquivadas.join(', ')}. O histórico dela continua no painel; não há o que inspecionar.`);
      const desconhecidas = pedidas.filter((a) => !partes.areas.some((x) => x.nome === a));
      if (desconhecidas.length) throw new UsageError(`área desconhecida: ${desconhecidas.join(', ')}. As áreas: ${ativas.map((a) => a.nome).join(', ')}.`);
      const antiga = lerRodada(p.arquivos.rodada);
      const areas = antiga ? [...new Set([...antiga.areas, ...pedidas])] : pedidas;
      const c = lerCodigoLido(p.dadosDir);
      const r: RodadaAberta = { versao: 1, aberta_em: antiga?.aberta_em ?? agora.toISOString(), areas, ...(o.por ? { por: o.por } : {}), ...(c?.commit ? { commit: c.commit } : {}) };
      writeFileAtomic(p.arquivos.rodada, `${JSON.stringify(r, null, 2)}\n`);
      const escopo = partesDoEscopo(partes, areas);
      out(`Rodada ${antiga ? 'ampliada' : 'aberta'}: ${plural(areas.length, 'área', 'áreas')} (${areas.join(', ')}), ${plural(escopo.length, 'parte', 'partes')} para olhar. Cada uma sai olhada (com o resultado) ou pulada (com o motivo): o fechar cobra.`);
      if (c?.origem === 'producao') out(`Leia o código do que está no ar, em ${c.pasta}.`);
      return 0;
    }
    case 'olhei': {
      const partes = exigirPartes(p);
      let itens: ItemOlhado[];
      if (o.arquivo) {
        const raw = JSON.parse(readFileSync(o.arquivo, 'utf8').replace(/^﻿/, '')) as unknown;
        if (!Array.isArray(raw)) throw new UsageError('o arquivo é uma lista: [{ "parte", "resultado", "nota", "achados" }].');
        itens = raw as ItemOlhado[];
      } else {
        if (!o.parte || !o.resultado) throw new UsageError('use: rodada olhei --arquivo <json>, ou --parte <id> --resultado <...> --nota "..." [--achado F-NNN].');
        itens = [{ parte: o.parte, resultado: o.resultado, ...(o.nota ? { nota: o.nota } : {}), ...(o.achados?.length ? { achados: o.achados } : {}) }];
      }
      const ids = new Set(achadosDe(p).map((f) => f.id));
      const semAchado = itens.flatMap((i) => (i.achados ?? []).filter((a) => !ids.has(a)));
      if (semAchado.length) {
        out(`Não estão no registro de achados: ${[...new Set(semAchado)].join(', ')}. Registre com "achado novo" antes.`);
        return SAIDA_COM_PROBLEMA;
      }
      const c = lerCodigoLido(p.dadosDir);
      const problemas = registrarOlhadas(itens, partes, p.arquivos.cobertura, { agora, ...(c?.curto ? { versao: c.curto } : {}) });
      if (problemas.length) {
        out('Nada foi gravado:');
        for (const x of problemas) out(`  - ${x}`);
        return SAIDA_COM_PROBLEMA;
      }
      const r = lerRodada(p.arquivos.rodada);
      const faltam = r ? faltamNaRodada(r, partes, lerCobertura(p.arquivos.cobertura)).length : undefined;
      out(`${plural(itens.length, 'parte registrada', 'partes registradas')}.${faltam !== undefined ? ` ${faltam ? `Faltam ${faltam} na rodada.` : 'Nenhuma parte falta: a rodada pode fechar.'}` : ''}`);
      return 0;
    }
    case 'falta': {
      const partes = exigirPartes(p);
      const r = lerRodada(p.arquivos.rodada);
      if (!r) {
        out('Não há rodada aberta: "rodada abrir".');
        return 0;
      }
      const faltam = faltamNaRodada(r, partes, lerCobertura(p.arquivos.cobertura));
      out(faltam.length ? `Faltam ${plural(faltam.length, 'parte', 'partes')}:` : 'Nenhuma parte falta: a rodada pode fechar.');
      for (const x of faltam) out(`  ${x.id}  [${x.area}]`);
      return 0;
    }
    case 'fechar': {
      const partes = exigirPartes(p);
      const r = lerRodada(p.arquivos.rodada);
      if (!r) {
        out('Não há rodada aberta.');
        return SAIDA_COM_PROBLEMA;
      }
      const cob = lerCobertura(p.arquivos.cobertura);
      const faltam = faltamNaRodada(r, partes, cob);
      if (faltam.length) {
        out(`A rodada não fecha: ${plural(faltam.length, 'parte do escopo não foi olhada nem pulada', 'partes do escopo não foram olhadas nem puladas')}. Olhe cada uma, ou registre "pulada" com o motivo:`);
        for (const x of faltam.slice(0, 100)) out(`  ${x.id}  [${x.area}]`);
        if (faltam.length > 100) out(`  ... e mais ${faltam.length - 100}.`);
        return SAIDA_COM_PROBLEMA;
      }
      const achados = achadosDe(p);
      const quem = o.por ?? r.por ?? whoIsRunning(p.raiz);
      const data = agora.toISOString();
      for (const area of r.areas) {
        const minhas = partesDoEscopo(partes, [area]);
        const citados = [...new Set(minhas.flatMap((x) => cob.olhadas[x.id]?.achados ?? []))].sort();
        gravarInspecao(p.arquivos.inspecoes, { date: data, area, scope: r.areas.length === partes.areas.length ? 'o sistema inteiro' : `área ${area}`, who: quem, ...(r.commit ? { commit: r.commit } : {}), partes: minhas.length, achados: citados });
      }
      rmSync(p.arquivos.rodada, { force: true });
      const abertos = achados.filter((f) => estaAberto(f) && r.areas.includes(f.area));
      const vulns = abertos.filter((f) => !ehSuspeita(f)).length;
      const susp = abertos.length - vulns;
      out(`Rodada fechada: ${plural(r.areas.length, 'área', 'áreas')}, ${vulns ? plural(vulns, 'vulnerabilidade aberta', 'vulnerabilidades abertas') : 'nenhuma vulnerabilidade aberta'}${susp ? `, ${plural(susp, 'suspeita forte', 'suspeitas fortes')}` : ''}. ${percentualConferido(partes, cob).pct}% do sistema conferido.`);
      // O fechamento: o que falta para a rodada terminar de verdade.
      const negocio = negocioDe(p);
      const porId = new Map(achados.map((f) => [f.id, { aberto: estaAberto(f), comprovada: !ehSuspeita(f) }]));
      const naoTestadas = negocio?.regras.filter((g) => estadoDaRegra(g, (id) => porId.get(id)) === 'nao-testada' && (!g.areas?.length || g.areas.some((a) => r.areas.includes(a)))) ?? [];
      const hojeTxt = hoje(agora);
      const aprendeuHoje = lerAprendizado(p.arquivos.aprendizado).some((x) => x.data === hojeTxt);
      const propostasHoje = lerPropostas(p.arquivos.propostas).filter((x) => x.criada === hojeTxt && !x.enviada).length;
      out('Para fechar a rodada:');
      out(`  - as regras do negócio: ${naoTestadas.length ? `${plural(naoTestadas.length, 'regra destas áreas ainda não foi testada', 'regras destas áreas ainda não foram testadas')} (${naoTestadas.map((g) => g.id).join(', ')}); atualize o negocio.json com o que a rodada testou` : 'todas as destas áreas têm estado'}.`);
      out(`  - o que o Ronda aprendeu deste projeto: ${aprendeuHoje ? 'já registrado hoje' : 'registre com "aprendi" (ator novo, regra, onde a vulnerabilidade costuma morar, alarme falso que não deve voltar)'}.`);
      out(`  - o que é geral ("faria sentido num sistema de outro negócio e de outra tecnologia?"): ${propostasHoje ? `${plural(propostasHoje, 'proposta escrita', 'propostas escritas')}; mostre o texto à pessoa e só envie com o sim dela` : 'se houver, "proposta nova"; senão, nada'}.`);
      out('  - o painel: "situacao".');
      return 0;
    }
    case 'ver': {
      const partes = partesDe(p);
      const r = lerRodada(p.arquivos.rodada);
      const cob = lerCobertura(p.arquivos.cobertura);
      const pct = percentualConferido(partes, cob);
      out(r ? `Rodada aberta em ${r.aberta_em}: ${r.areas.join(', ')}.` : 'Nenhuma rodada aberta.');
      out(`Cobertura: ${pct.conferidas} de ${pct.total} partes conferidas (${pct.pct}%)${pct.puladas ? `, ${pct.puladas} puladas com motivo` : ''}.`);
      return 0;
    }
    default:
      throw new UsageError('use: rodada abrir [--area a,b] | rodada olhei (--arquivo <json> | --parte <id> --resultado <...> --nota "...") | rodada falta | rodada fechar | rodada ver.');
  }
}
