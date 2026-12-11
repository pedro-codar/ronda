// `ronda rodada abrir|olhei|falta|fechar|ver`: a rodada de inspeção, com a cobertura. Uma rodada é uma área (ou
// poucas, se forem pequenas), inspecionada até o fim, com a comprovação ao vivo dentro dela.
//
//   abrir  [--area a,b] [--tudo]  abre a rodada. Sem --area: a próxima área da lista (a primeira nunca
//                                 inspecionada; a lista está na ordem do risco). Precisa das partes e do mapa do
//                                 negócio conferidos (recusada, termina com o código 6 e nada abre). A área
//                                 desatualizada (o código mudou no ar) reabre só com as partes que mudaram; as outras
//                                 herdam a olhada anterior. --tudo olha a área inteira de novo.
//   olhei  --arquivo <json>       registra o que foi olhado: [{ parte, resultado, nota, achados }]. Só com a rodada
//                                 aberta: sem ela, recusa (a olhada solta não conta como inspeção da área)
//   olhei  --parte X --resultado R --nota "..." [--achado F-NNN] [--conexao <id>] [--visto-no-ar "..."]
//                                 nao-deu-para-ver: a proteção depende do que não está no repositório, com a conexão
//                                 que resolveria; a parte que depende do provedor só sai limpa com --visto-no-ar
//   falta                         as partes do escopo que ainda não foram olhadas nem puladas
//   fechar [--sem-comprovar "…"]  recusa (código 6) enquanto faltar parte, e enquanto houver achado da rodada sem
//                                 comprovação ao vivo sem motivo (sem a resposta à pergunta única, ou com o sim e
//                                 nenhuma evidência gravada na rodada). Grava a inspeção de cada área, diz as
//                                 palavras certas de cada nível, lembra o fechamento e diz a próxima área
//   ver                           a rodada aberta, a cobertura de todas as partes e a próxima área
import { readFileSync, rmSync } from 'node:fs';
import { estaAberto, ehSuspeita, loadInspections, nivelDe, whoIsRunning, type Nivel } from '../achados.ts';
import { lerAprendizado } from '../aprendizado.ts';
import { lerAutorizacao, lerRecusa, PERGUNTA_DA_AUTORIZACAO } from '../autorizacao.ts';
import { contaEmTexto, contasDaRodada, contasNoSistema, contasSemRegistro, lerContas } from '../contas.ts';
import { definicaoDe, lerConexoes, receitaConhecida } from '../conexoes.ts';
import { faltamNaRodada, fraseDaRetomada, gravarInspecao, lerCobertura, lerRodada, NAO_DEU_PARA_VER, normalizarItem, olhadaQueVale, partesDoEscopo, partesHerdadas, percentualConferido, proximaArea, registrarOlhadas, type ItemOlhado, type RodadaAberta } from '../cobertura.ts';
import { lerEvidencias } from '../evidencia.ts';
import { mascarar } from '../guard.ts';
import { writeFileAtomic } from '../lock.ts';
import { estadoDaRegra } from '../negocio.ts';
import { areasAtivas, partesAtivas, type Candidato, type Partes } from '../partes.ts';
import { modoMantenedor } from '../mantenedor.ts';
import { areasDesatualizadas, lerCodigoLido, partesDesatualizadas, type CodigoLido, type Git } from '../producao.ts';
import { hoje } from '../projeto.ts';
import { achadosDe, negocioDe, partesDe, plural, projetoDe, UsageError, type Projeto, type Saida } from './comum.ts';
import { conferirMapa, SAIDA_COM_PROBLEMA } from './mapa.ts';
import { areasParaConferir, versoesInspecionadas } from './producao.ts';

export interface OpcoesDaRodada {
  area?: string;
  por?: string;
  arquivo?: string;
  parte?: string;
  resultado?: string;
  nota?: string;
  achados?: string[];
  /** No olhei: a conexão que resolveria o "não deu para ver". */
  conexao?: string;
  /** No olhei: como a configuração do provedor foi vista no ar. */
  vistoNoAr?: string;
  /** No fechar: por que a rodada termina sem comprovação ao vivo (o sistema não está no ar). */
  semComprovar?: string;
  /** No abrir: olha a área inteira de novo, mesmo a desatualizada (sem herdar as partes que não mudaram). */
  tudo?: boolean;
  /** Nos testes: o git do projeto. */
  git?: Git;
  agora?: Date;
  /** Nos testes: o inventário. */
  candidatos?: Candidato[];
}

/** O que mudou no ar depois da última olhada: as áreas e as partes (o mesmo cálculo do painel). */
function oQueMudou(p: Projeto, partes: Partes, c: CodigoLido | undefined, git: Git | undefined): { areas: Set<string>; partes: Set<string> } {
  if (c?.origem !== 'producao') return { areas: new Set(), partes: new Set() };
  const velhas = areasDesatualizadas(p.raiz, areasParaConferir(partes), versoesInspecionadas(p.arquivos.inspecoes), c, git ? { git } : {});
  const mudaram = partesDesatualizadas(p.raiz, partesAtivas(partes), lerCobertura(p.arquivos.cobertura).olhadas, c, velhas, git ? { git } : {});
  return { areas: new Set(velhas.keys()), partes: mudaram };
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
        out('RODADA NÃO ABERTA: o mapa das áreas não bate com o código que está no ar (o mesmo que "partes conferir" mostra). Uma rodada sobre um mapa assim olharia só uma amostra. Acerte o partes.json e abra de novo; até lá, nada de "rodada olhei" (sem rodada aberta, ele recusa):');
        mapa.problemas.forEach((l) => out(l));
        return SAIDA_COM_PROBLEMA;
      }
      const ativas = areasAtivas(partes.areas);
      const antiga = lerRodada(p.arquivos.rodada);
      // Sem --area: a próxima área da lista (o mapa põe primeiro o que mexe com dinheiro e dado sensível), uma por
      // rodada, até o fim. Com uma rodada aberta, ela continua: termina-se a área antes de abrir outra.
      // A rodada que parou no meio (a sessão caiu, o limite de uso acabou) continua de onde parou: nada se perde.
      if (!o.area && antiga) {
        out(fraseDaRetomada(antiga, partes, lerCobertura(p.arquivos.cobertura)).linha);
        out(`Termine esta área antes da próxima (${antiga.areas.join(', ')}).`);
        return 0;
      }
      const proxima = o.area ? undefined : proximaArea(partes, loadInspections(p.arquivos.inspecoes), [], lerCobertura(p.arquivos.cobertura));
      if (!o.area && !proxima) {
        out('Todas as áreas já foram inspecionadas uma vez. Abra a que mudou no ar (o "producao" diz qual) ou a que a pessoa pedir: rodada abrir --area <área>.');
        return SAIDA_COM_PROBLEMA;
      }
      const pedidas = o.area ? o.area.split(',').map((x) => x.trim()).filter(Boolean) : [proxima!.nome];
      const arquivadas = pedidas.filter((a) => partes.areas.some((x) => x.nome === a && x.arquivada));
      if (arquivadas.length) throw new UsageError(`área arquivada (a tela saiu do sistema): ${arquivadas.join(', ')}. O histórico dela continua no painel; não há o que inspecionar.`);
      const desconhecidas = pedidas.filter((a) => !partes.areas.some((x) => x.nome === a));
      if (desconhecidas.length) throw new UsageError(`área desconhecida: ${desconhecidas.join(', ')}. As áreas: ${ativas.map((a) => a.nome).join(', ')}.`);
      const areas = antiga ? [...new Set([...antiga.areas, ...pedidas])] : pedidas;
      const c = lerCodigoLido(p.dadosDir);
      // A área desatualizada reabre só com o que mudou no ar: as partes que não mudaram herdam a olhada anterior.
      const novas = pedidas.filter((a) => !antiga?.areas.includes(a));
      const mudou = o.tudo || !novas.length ? undefined : oQueMudou(p, partes, c, o.git);
      const herdadasAgora = mudou ? partesHerdadas(partes, novas, lerCobertura(p.arquivos.cobertura), mudou.partes, mudou.areas) : [];
      const herdadas = [...new Set([...(antiga?.herdadas ?? []), ...herdadasAgora])];
      const r: RodadaAberta = { versao: 1, aberta_em: antiga?.aberta_em ?? agora.toISOString(), areas, ...(o.por ? { por: o.por } : {}), ...(c?.commit ? { commit: c.commit } : {}), ...(herdadas.length ? { herdadas } : {}) };
      writeFileAtomic(p.arquivos.rodada, `${JSON.stringify(r, null, 2)}\n`);
      const escopo = partesDoEscopo(partes, areas).filter((x) => !herdadas.includes(x.id));
      const titulos = areas.map((a) => `${partes.areas.find((x) => x.nome === a)?.titulo ?? a} [${a}]`);
      out(`Rodada ${antiga ? 'ampliada' : 'aberta'}: ${plural(areas.length, 'área', 'áreas')} (${titulos.join(', ')}), ${plural(escopo.length, 'parte', 'partes')} para olhar até o fim. Cada uma sai olhada (com o resultado) ou pulada com motivo real (fora do escopo, não se aplica): o fechar cobra.`);
      if (herdadasAgora.length)
        out(`Reinspeção do que mudou no ar: ${plural(herdadasAgora.length, 'parte não mudou', 'partes não mudaram')} desde a última olhada e ${herdadasAgora.length === 1 ? 'fica' : 'ficam'} com o resultado de antes (${herdadasAgora.slice(0, 8).join(', ')}${herdadasAgora.length > 8 ? ', ...' : ''}). Para olhar a área inteira de novo: "rodada abrir --area <área> --tudo".`);
      out('A comprovação ao vivo faz parte desta rodada: com o sistema no ar, a pergunta única (se ainda não foi feita) e as evidências antes do fechar.');
      out('Com a pessoa na frente desta máquina, ela pode acompanhar a inspeção no painel ao vivo: "painel --ao-vivo". Sem ela na frente, o painel em arquivo já fica em dia sozinho.');
      const dependem = escopo.filter((x) => x.provedor?.trim());
      if (dependem.length) out(`${plural(dependem.length, 'parte desta rodada depende', 'partes desta rodada dependem')} do que está ligado no provedor (${dependem.map((x) => x.id).slice(0, 8).join(', ')}${dependem.length > 8 ? ', ...' : ''}): só ${dependem.length === 1 ? 'sai' : 'saem'} "sem-vulnerabilidade" com "visto_no_ar"; sem como ver, "nao-deu-para-ver" com a conexão que resolveria.`);
      if (c?.origem === 'producao') out(`Leia o código do que está no ar, em ${c.pasta}.`);
      const jaTem = contasNoSistema(lerContas(p.arquivos.contas));
      out(
        jaTem.length
          ? `Contas de teste do Ronda que continuam no sistema (reaproveite antes de criar outra): ${jaTem.slice(0, 10).map(contaEmTexto).join('; ')}${jaTem.length > 10 ? `; e mais ${jaTem.length - 10}` : ''}. Cada conta nova: "conta nova --email <conta>", logo que criar.`
          : 'Cada conta de teste que você criar no sistema: "conta nova --email <conta>", logo que criar (no fim da área, o Ronda as lista para a pessoa decidir se apaga).',
      );
      return 0;
    }
    case 'olhei': {
      const partes = exigirPartes(p);
      const aberta = lerRodada(p.arquivos.rodada);
      let itens: ItemOlhado[];
      if (o.arquivo) {
        const raw = JSON.parse(readFileSync(o.arquivo, 'utf8').replace(/^﻿/, '')) as unknown;
        if (!Array.isArray(raw)) throw new UsageError('o arquivo é uma lista: [{ "parte", "resultado", "nota", "achados" }].');
        itens = (raw as ItemOlhado[]).map(normalizarItem);
      } else {
        if (!o.parte || !o.resultado) throw new UsageError('use: rodada olhei --arquivo <json>, ou --parte <id> --resultado <...> --nota "..." [--achado F-NNN] [--conexao <id>] [--visto-no-ar "..."].');
        itens = [{ parte: o.parte, resultado: o.resultado, ...(o.nota ? { nota: o.nota } : {}), ...(o.achados?.length ? { achados: o.achados } : {}), ...(o.conexao ? { conexao: o.conexao } : {}), ...(o.vistoNoAr ? { visto_no_ar: o.vistoNoAr } : {}) }];
      }
      // Sem rodada aberta só entra o desfecho da parte que estava "não deu para ver" (a conexão foi lida depois da
      // rodada): ela sai com o achado, ou limpa com o que foi visto no ar. O resto é inspeção, e inspeção é em rodada.
      const antes = lerCobertura(p.arquivos.cobertura);
      const esperava = (i: ItemOlhado): boolean => {
        const parte = partes.partes.find((x) => x.id === i.parte || x.nome.toLowerCase() === String(i.parte ?? '').toLowerCase());
        // A parte já olhada que uma conexão mostrou vulnerável também entra: nunca é um jeito de sair limpa.
        if (parte && antes.olhadas[parte.id] && i.resultado === 'vulneravel' && i.achados?.length) return true;
        return Boolean(parte && olhadaQueVale(parte, antes.olhadas[parte.id])?.resultado === NAO_DEU_PARA_VER && i.resultado !== 'pulada' && (i.resultado !== 'sem-vulnerabilidade' || (typeof i.visto_no_ar === 'string' && /\p{L}{3,}/u.test(i.visto_no_ar))));
      };
      if (!aberta && !(itens.length && itens.every(esperava))) {
        out('Nada foi gravado: não há rodada aberta. A olhada só conta como inspeção dentro de uma rodada ("rodada abrir"); se o abrir recusou (o mapa não bate com o código), acerte o partes.json e abra de novo antes de registrar. Sem rodada, só entra o que uma conexão mostrou: o desfecho de uma parte que estava "nao-deu-para-ver", ou a parte já olhada que passou a "vulneravel", com o achado.');
        return SAIDA_COM_PROBLEMA;
      }
      const ids = new Set(achadosDe(p).map((f) => f.id));
      const semAchado = itens.flatMap((i) => (i.achados ?? []).filter((a) => !ids.has(a)));
      if (semAchado.length) {
        out(`Não estão no registro de achados: ${[...new Set(semAchado)].join(', ')}. Registre com "achado novo" antes.`);
        return SAIDA_COM_PROBLEMA;
      }
      const c = lerCodigoLido(p.dadosDir);
      const problemas = registrarOlhadas(itens, partes, p.arquivos.cobertura, { agora, ...(c?.curto ? { versao: c.curto } : {}), conexoes: Object.keys(lerConexoes(p.arquivos.conexoes)).filter((id) => !receitaConhecida(id)) });
      if (problemas.length) {
        out('Nada foi gravado:');
        for (const x of problemas) out(`  - ${x}`);
        return SAIDA_COM_PROBLEMA;
      }
      if (!aberta) {
        out(`${plural(itens.length, 'parte registrada', 'partes registradas')} fora de rodada, com o que uma conexão mostrou. O painel já mostra.`);
        return 0;
      }
      const faltam = faltamNaRodada(aberta, partes, lerCobertura(p.arquivos.cobertura)).length;
      const fora = itens.map((i) => partes.partes.find((x) => x.id === i.parte || x.nome.toLowerCase() === String(i.parte).toLowerCase())).filter((x) => x && !aberta.areas.includes(x.area)).map((x) => x!.id);
      out(`${plural(itens.length, 'parte registrada', 'partes registradas')}. ${faltam ? `Faltam ${faltam} na rodada.` : 'Nenhuma parte falta: a rodada pode fechar.'}`);
      if (fora.length) out(`Fora das áreas desta rodada (${aberta.areas.join(', ')}): ${fora.join(', ')}. A olhada ficou gravada, mas a inspeção daquela área só conta numa rodada dela.`);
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
      const abertos = achados.filter((f) => estaAberto(f) && r.areas.includes(f.area));
      // A comprovação ao vivo é parte da rodada: o que não foi comprovado só fica como está com um motivo.
      const semProvaAoVivo = abertos.filter((f) => nivelDe(f) !== 'comprovada');
      let semComprovacao: string | undefined;
      if (semProvaAoVivo.length) {
        const sim = lerAutorizacao(p.dadosDir);
        const nao = sim ? undefined : lerRecusa(p.dadosDir);
        const desta = lerEvidencias(p.dadosDir).filter((e) => e.data >= r.aberta_em);
        const ids = semProvaAoVivo.map((f) => f.id).join(', ');
        if (o.semComprovar?.trim()) semComprovacao = o.semComprovar.trim();
        else if (nao) semComprovacao = `a pessoa não autorizou as comprovações (${nao.data.slice(0, 10)})`;
        else if (!sim) {
          out(`A rodada não fecha ainda: ${plural(semProvaAoVivo.length, 'achado desta área não foi comprovado', 'achados desta área não foram comprovados')} ao vivo (${ids}). A comprovação faz parte da rodada:`);
          out(`  - com o sistema no ar (o local ou o publicado da própria pessoa), pergunte uma vez só: "${PERGUNTA_DA_AUTORIZACAO}". Com o sim: "autorizar --por", comprove e grave ("evidencia grava"). Com o não: "autorizar --nao --por".`);
          out('  - sem o sistema no ar, e sem como subir pelo caminho que o projeto já tem: "rodada fechar --sem-comprovar "<o motivo, em palavras simples>"".');
          return SAIDA_COM_PROBLEMA;
        } else if (!desta.length) {
          out(`A rodada não fecha ainda: a pessoa autorizou as comprovações, e nenhuma foi feita nesta rodada. Comprove o que dá para comprovar (${ids}) e grave com "evidencia grava"; a suspeita comprovada sobe com "achado muda --nivel comprovada".`);
          out('  Se o sistema não está no ar: "rodada fechar --sem-comprovar "<o motivo, em palavras simples>"".');
          return SAIDA_COM_PROBLEMA;
        } else if (!desta.some((e) => e.veredito !== 'inconclusivo')) {
          // A tentativa que não decidiu nada não é comprovação: o que travou tem de ficar dito.
          out(`A rodada não fecha ainda: ${desta.length === 1 ? 'a comprovação desta rodada deu' : `as ${desta.length} comprovações desta rodada deram`} "inconclusivo" (${desta.map((e) => e.id).join(', ')}), e nenhuma decidiu "vazou" nem "protegido". Refaça o que dá para refazer (${ids}), ou feche dizendo o que travou: "rodada fechar --sem-comprovar "<o que faltou, em palavras simples>"".`);
          return SAIDA_COM_PROBLEMA;
        }
      }
      const quem = o.por ?? r.por ?? whoIsRunning(p.raiz);
      const data = agora.toISOString();
      for (const area of r.areas) {
        const minhas = partesDoEscopo(partes, [area]);
        const citados = [...new Set(minhas.flatMap((x) => cob.olhadas[x.id]?.achados ?? []))].sort();
        gravarInspecao(p.arquivos.inspecoes, { date: data, area, scope: r.areas.length === partes.areas.length ? 'o sistema inteiro' : `área ${area}`, who: quem, ...(r.commit ? { commit: r.commit } : {}), partes: minhas.length, achados: citados, ...(semComprovacao ? { comprovacao: mascarar(semComprovacao) } : {}) });
      }
      rmSync(p.arquivos.rodada, { force: true });
      const vulns = abertos.filter((f) => !ehSuspeita(f)).length;
      const susp = abertos.length - vulns;
      out(`Rodada fechada: ${plural(r.areas.length, 'área', 'áreas')}, ${vulns ? plural(vulns, 'vulnerabilidade aberta', 'vulnerabilidades abertas') : 'nenhuma vulnerabilidade aberta'}${susp ? `, ${plural(susp, 'suspeita forte', 'suspeitas fortes')}` : ''}. ${percentualConferido(partes, cob).pct}% do sistema conferido.`);
      if (abertos.length) {
        const conta = (n: Nivel) => abertos.filter((f) => nivelDe(f) === n).length;
        const palavras = [
          conta('comprovada') ? `${plural(conta('comprovada'), 'comprovada', 'comprovadas')} ao vivo (com a requisição gravada)` : '',
          conta('confirmada pelo código') ? `${plural(conta('confirmada pelo código'), 'confirmada', 'confirmadas')} pelo código (sem comprovação ao vivo)` : '',
          conta('suspeita forte') ? plural(conta('suspeita forte'), 'suspeita forte', 'suspeitas fortes') : '',
        ].filter(Boolean);
        out(`As palavras da mensagem à pessoa: ${palavras.join(', ')}. "Comprovada" é só a que tem a requisição gravada: nunca diga "comprovada" da confirmada pelo código.`);
      }
      if (semComprovacao) out(`Sem comprovação ao vivo nesta rodada: ${semComprovacao}. Diga isso à pessoa numa linha.`);
      // O que não deu para ver só pelo código: não é limpo nem suspeita, e a pessoa precisa saber o que resolveria.
      const semVer = partesDoEscopo(partes, r.areas).filter((x) => olhadaQueVale(x, cob.olhadas[x.id])?.resultado === NAO_DEU_PARA_VER);
      if (semVer.length) {
        const registros = lerConexoes(p.arquivos.conexoes);
        const conexoes = [...new Set(semVer.map((x) => olhadaQueVale(x, cob.olhadas[x.id])!.conexao).filter((c): c is string => Boolean(c)))].map((c) => definicaoDe(c, registros)).filter((d) => d !== undefined);
        out(
          `Não deu para ver só pelo código: ${plural(semVer.length, 'parte', 'partes')} (${semVer.map((x) => x.id).join(', ')}). Não diga que está limpa nem que é suspeita: diga à pessoa, numa linha, que a proteção depende do que está ligado fora do repositório e o que resolveria${conexoes.length ? ` (${conexoes.map((d) => `${d.nome}: "${d.pedido}"`).join('; ')})` : ''}.`,
        );
      }
      // O fechamento: o que falta para a rodada terminar de verdade.
      const negocio = negocioDe(p);
      const porId = new Map(achados.map((f) => [f.id, { aberto: estaAberto(f), comprovada: !ehSuspeita(f) }]));
      const naoTestadas = negocio?.regras.filter((g) => estadoDaRegra(g, (id) => porId.get(id)) === 'nao-testada' && (!g.areas?.length || g.areas.some((a) => r.areas.includes(a)))) ?? [];
      const hojeTxt = hoje(agora);
      const aprendeuHoje = lerAprendizado(p.arquivos.aprendizado).some((x) => x.data === hojeTxt);
      out('Para fechar a rodada:');
      out(`  - as regras do negócio: ${naoTestadas.length ? `${plural(naoTestadas.length, 'regra destas áreas ainda não foi testada', 'regras destas áreas ainda não foram testadas')} (${naoTestadas.map((g) => g.id).join(', ')}); atualize o negocio.json com o que a rodada testou` : 'todas as destas áreas têm estado'}.`);
      out(`  - o que o Ronda aprendeu deste projeto: ${aprendeuHoje ? 'já registrado hoje' : 'registre com "aprendi" (ator novo, regra, onde a vulnerabilidade costuma morar, alarme falso que não deve voltar)'}.`);
      // As contas de teste ficam no banco de verdade da pessoa: no fim da área, a lista e a oferta de apagar.
      const contas = lerContas(p.arquivos.contas);
      const daRodada = contasDaRodada(contas, r);
      const usadas = lerEvidencias(p.dadosDir)
        .filter((e) => e.data >= r.aberta_em)
        .flatMap((e) => [e.controle?.conta, e.tentativa.conta, e.desfazer?.conta]);
      const semRegistro = contasSemRegistro(usadas, contas);
      if (semRegistro.length) out(`  - as contas de teste das comprovações que não estão no registro: ${semRegistro.join(', ')}. Registre cada uma ("conta nova --email <conta> --area <área>") antes de oferecer apagar.`);
      out(
        daRodada.length
          ? `  - as contas de teste: ${plural(daRodada.length, 'conta que o Ronda criou continua', 'contas que o Ronda criou continuam')} no sistema da pessoa (${daRodada.map(contaEmTexto).join('; ')}). Liste-as na mensagem e ofereça apagar: pelo próprio app (entrando como a conta de teste, na tela de excluir a conta) quando houver como; senão, diga em palavras simples como a pessoa apaga. Só com o sim dela, e só estas. Depois: "conta apagada C-NNN --como "..." --por "..."", ou "conta manter C-NNN" se ela quiser guardar.`
          : '  - as contas de teste: nenhuma conta criada nesta área continua no sistema.',
      );
      out('  - o painel: "painel", que grava o arquivo e o abre (sem ninguém na frente desta máquina, "situacao --para-enviar" e a cópia como arquivo).');
      // Só no modo mantenedor (RONDA_MANTENEDOR=1): sem a chave, esta linha não existe.
      if (modoMantenedor())
        out('  - MODO MANTENEDOR: grave uma proposta para cada caso desta área ("proposta-interna grava"): achado ou suspeita que nenhuma entrada do catálogo cobria, comprovação que travou ou não saiu com segurança, erro do próprio Ronda, "sem vulnerabilidade" que virou achado. Só o padrão, nada do projeto.');
      const proxima = proximaArea(partes, loadInspections(p.arquivos.inspecoes), [], cob);
      out(
        proxima
          ? `Próxima área: ${proxima.titulo} [${proxima.nome}]. Termine a mensagem à pessoa com: "Próxima: ${proxima.titulo}. Digite /ronda para seguir, ou peça outra área."`
          : 'Todas as áreas foram inspecionadas uma vez. Termine dizendo até onde o Ronda olhou e o que vem agora (as correções, das críticas para baixo).',
      );
      return 0;
    }
    case 'ver': {
      const partes = partesDe(p);
      const r = lerRodada(p.arquivos.rodada);
      const cob = lerCobertura(p.arquivos.cobertura);
      const pct = percentualConferido(partes, cob);
      out(r ? `Rodada aberta em ${r.aberta_em}: ${r.areas.join(', ')}.` : 'Nenhuma rodada aberta.');
      out(`Cobertura: ${pct.conferidas} de ${pct.total} partes conferidas (${pct.pct}%)${pct.puladas ? `, ${pct.puladas} puladas com motivo` : ''}${pct.semVer ? `, ${pct.semVer} que não deu para ver só pelo código` : ''}.`);
      const proxima = partes ? proximaArea(partes, loadInspections(p.arquivos.inspecoes), r?.areas ?? [], cob) : undefined;
      if (proxima) out(`${r ? 'Depois desta' : 'Próxima área'}: ${proxima.titulo} [${proxima.nome}].`);
      return 0;
    }
    default:
      throw new UsageError('use: rodada abrir [--area a,b] [--tudo] | rodada olhei (--arquivo <json> | --parte <id> --resultado <...> --nota "..." [--conexao <id>] [--visto-no-ar "..."]) | rodada falta | rodada fechar [--sem-comprovar "<motivo>"] | rodada ver.');
  }
}
