// `ronda conexao [ver] | ligada <id>... | desligada <id>... --motivo "..." | nao-se-aplica <id>... --motivo "..." |
//  grava <id> --arquivo <json>`: o registro das conexões (src/conexoes.ts).
//
// Quem consulta a fonte de fora é o Claude da pessoa, com o que ela já tem ligado. Este comando não usa a rede: diz o
// que cada conexão pede agora, recebe o que o Claude leu já julgado, confere a forma, mascara e guarda.
//
//   ver            cada conexão: ligada, desligada, não se aplica ou sem verificar; quando foi lida; o que disse; e o
//                  que fazer agora (a que nunca foi verificada, a leitura vencida). Em dia, não pede nada
//   ligada         o Claude conferiu e dá para ler (ainda não leu)
//   desligada      não dá para ler agora, com o motivo: o painel mostra o que ela destrava e o que a pessoa faz
//   nao-se-aplica  o projeto não tem o que a conexão lê (sem gerenciador de pacotes, sem repositório no GitHub)
//   grava          a leitura, já julgada: cada alerta com o alcance, cada segredo sem o valor, o que só existe no ar
//                  com a parte, a visão de fora com o número de requisições (só com o sim das comprovações)
import { readFileSync } from 'node:fs';
import { lerAutorizacao } from '../autorizacao.ts';
import { lerCobertura, NAO_DEU_PARA_VER, olhadaQueVale } from '../cobertura.ts';
import { conexoesAFazer, definicaoDe, DIAS_DA_LEITURA, gravarLeitura, IDS_DAS_CONEXOES, lerConexoes, marcarConexoes, resumoDaLeitura, situacaoDasConexoes, type ConexaoEmDia, type EstadoDaConexao } from '../conexoes.ts';
import { lerCodigoLido } from '../producao.ts';
import { caminhos } from '../projeto.ts';
import { achadosDe, partesDe, plural, projetoDe, UsageError, type Projeto, type Saida } from './comum.ts';

export interface OpcoesDaConexao {
  arquivo?: string;
  motivo?: string;
  agora?: Date;
}

const USO = `use: conexao [ver] | conexao ligada <id> ... | conexao desligada <id> ... --motivo "..." | conexao nao-se-aplica <id> ... --motivo "..." | conexao grava <id> --arquivo <json>. As conexões: ${IDS_DAS_CONEXOES.join(', ')}.`;

const dia = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const haDias = (n: number | undefined): string => (n === undefined ? '' : n === 0 ? 'hoje' : n === 1 ? 'há 1 dia' : `há ${n} dias`);

const ROTULO: Record<ConexaoEmDia['situacao'], string> = { ligada: 'LIGADA', desligada: 'DESLIGADA', 'nao-se-aplica': 'NÃO SE APLICA', 'sem-verificar': 'SEM VERIFICAR' };

/** A linha de uma conexão, para o Claude. */
function linha(c: ConexaoEmDia): string {
  const r = c.registro;
  const cabeca = `  ${c.def.id} [${c.def.nome}]: ${ROTULO[c.situacao]}`;
  if (!r) return `${cabeca}. Descubra sozinho, sem perguntar à pessoa: ${c.def.descobrir}`;
  if (r.estado === 'nao-se-aplica') return `${cabeca}: ${r.motivo ?? ''}`;
  if (r.estado === 'desligada') return `${cabeca} (vista em ${dia(r.visto_em)}, ${haDias(c.dias)}): ${r.motivo ?? ''} Destrava: ${c.def.destrava} A frase da pessoa: "${c.def.pedido}"`;
  if (!r.leitura) return `${cabeca}, ainda não lida.`;
  return `${cabeca}, lida em ${dia(r.leitura.em)} (${haDias(c.dias)}${r.leitura.commit ? `, na versão ${r.leitura.commit}` : ''}): ${resumoDaLeitura(r.leitura)}.`;
}

/** O que fazer agora com a conexão, numa linha. */
function aFazer(c: ConexaoEmDia): string {
  if (c.aFazer === 'verificar') return `  - ${c.def.id}: veja se está disponível (${c.def.descobrir}) e registre: "conexao grava ${c.def.id} --arquivo <json>" com o que leu, ou "conexao desligada ${c.def.id} --motivo", ou "conexao nao-se-aplica ${c.def.id} --motivo".`;
  if (c.aFazer === 'ler') return `  - ${c.def.id}: está ligada e ainda não foi lida. Leia, julgue e grave: "conexao grava ${c.def.id} --arquivo <json>".`;
  if (c.aFazer === 'ler-de-novo') {
    const desde = c.def.id === 'historico-do-git' && c.registro?.leitura?.commit ? ` Para achar o que é novo, basta olhar o que entrou depois da versão ${c.registro.leitura.commit}.` : '';
    return `  - ${c.def.id}: a leitura é de ${dia(c.registro!.leitura!.em)}; leia de novo e grave.${desde} A leitura nova substitui a anterior: leve junto o que continua valendo.`;
  }
  if (c.situacao === 'nao-se-aplica') return `  - ${c.def.id}: não se aplicava em ${dia(c.registro!.visto_em)}, e o sistema mudou desde então; confira de novo (${c.def.descobrir}).`;
  return `  - ${c.def.id}: estava desligada em ${dia(c.registro!.visto_em)}; confira de novo se já dá para ler (${c.def.descobrir}).`;
}

/** As conexões do projeto, já com o que cada uma pede agora. */
export function conexoesDoProjeto(p: Pick<Projeto, 'dadosDir' | 'rondaDir'>, agora = new Date()): ConexaoEmDia[] {
  return situacaoDasConexoes(lerConexoes(caminhos(p).conexoes), agora, lerCodigoLido(p.dadosDir)?.curto);
}

/**
 * Uma linha só, para o `producao` e o `rodada abrir`: quantas conexões pedem algo agora. Com tudo em dia, nada: a
 * rodada não fica mais barulhenta por causa das conexões.
 */
export function linhaDasConexoes(p: Pick<Projeto, 'dadosDir' | 'rondaDir'>, agora = new Date()): string | undefined {
  const pedem = conexoesAFazer(conexoesDoProjeto(p, agora));
  if (!pedem.length) return undefined;
  return `CONEXÕES: ${plural(pedem.length, 'conexão pede', 'conexões pedem')} algo agora (${pedem.map((c) => c.def.id).join(', ')}). Rode "conexao" e cuide delas uma vez, sem perguntar nada à pessoa; em dia, ele não pede mais nada por ${DIAS_DA_LEITURA} dias.`;
}

export function runConexao(pasta: string | undefined, sub: string | undefined, ids: string[], o: OpcoesDaConexao, out: Saida): number {
  const p = projetoDe(pasta, { criarDados: true });
  const arquivo = p.arquivos.conexoes;
  const travas = p.arquivos.travas;
  const agora = o.agora ?? new Date();
  switch (sub) {
    case 'ver':
    case undefined: {
      const todas = conexoesDoProjeto(p, agora);
      const conta = (s: ConexaoEmDia['situacao']) => todas.filter((c) => c.situacao === s).length;
      const resumo = [conta('ligada') ? plural(conta('ligada'), 'ligada', 'ligadas') : '', conta('desligada') ? plural(conta('desligada'), 'desligada', 'desligadas') : '', conta('nao-se-aplica') ? `${conta('nao-se-aplica')} não se ${conta('nao-se-aplica') === 1 ? 'aplica' : 'aplicam'}` : '', conta('sem-verificar') ? `${conta('sem-verificar')} sem verificar` : '']
        .filter(Boolean)
        .join(', ');
      out(`Conexões (o que as fontes de fora dizem deste sistema): ${resumo}.`);
      for (const c of todas) out(linha(c));
      const pedem = conexoesAFazer(todas);
      if (pedem.length) {
        out(`A FAZER AGORA (${pedem.length}), sem perguntar nada à pessoa:`);
        for (const c of pedem) out(aFazer(c));
        out('O que veio de fora só vira achado quando alcança o sistema; o resto fica contado, com o porquê. O valor de um segredo nunca entra no arquivo.');
      } else out('Nada a fazer agora: as leituras estão em dia.');
      if (conta('desligada')) out('Conexão desligada não é defeito nem baixa nota: no fim, diga à pessoa numa linha o que cada uma destrava. Para ligar, é ela quem faz; o Ronda não cria conta, não aceita termo e não muda configuração.');
      return 0;
    }
    case 'ligada':
    case 'desligada':
    case 'nao-se-aplica': {
      if (!ids.length) throw new UsageError(USO);
      const desconhecidas = ids.filter((id) => !definicaoDe(id));
      if (desconhecidas.length) throw new UsageError(`conexão desconhecida: ${desconhecidas.join(', ')}. As conexões: ${IDS_DAS_CONEXOES.join(', ')}.`);
      if (sub !== 'ligada' && !o.motivo?.trim()) throw new UsageError(`use: conexao ${sub} <id> ... --motivo "<por quê, em palavras simples>".`);
      marcarConexoes(arquivo, travas, ids, sub as EstadoDaConexao, o.motivo, agora, lerCodigoLido(p.dadosDir)?.curto);
      for (const id of ids) {
        const d = definicaoDe(id)!;
        if (sub === 'ligada') out(`${d.nome}: ligada. Leia, julgue e grave: "conexao grava ${id} --arquivo <json>".`);
        else if (sub === 'desligada') out(`${d.nome}: desligada. O painel diz o que ela destrava ("${d.destrava}") e o que a pessoa faz para ligar. A frase dela: "${d.pedido}"`);
        else out(`${d.nome}: não se aplica a este projeto. O painel diz o motivo.`);
      }
      return 0;
    }
    case 'grava': {
      const id = ids[0];
      if (!id || !o.arquivo) throw new UsageError(`use: conexao grava <id> --arquivo <json> (o formato está em skills/ronda/FORMATOS.md, "A leitura de uma conexão"). As conexões: ${IDS_DAS_CONEXOES.join(', ')}.`);
      if (!definicaoDe(id)) throw new UsageError(`conexão desconhecida: ${id}. As conexões: ${IDS_DAS_CONEXOES.join(', ')}.`);
      let raw: unknown;
      try {
        raw = JSON.parse(readFileSync(o.arquivo, 'utf8').replace(/^﻿/, ''));
      } catch (e) {
        // A mensagem do erro de JSON cita o conteúdo do arquivo: fica só a posição, quando há.
        const posicao = /position (\d+)/.exec((e as Error).message)?.[1];
        throw new UsageError((e as NodeJS.ErrnoException).code ? `não consegui abrir ${o.arquivo} (${(e as NodeJS.ErrnoException).code}).` : `${o.arquivo} não é um JSON válido${posicao ? ` (perto do caractere ${posicao})` : ''}. O formato está em skills/ronda/FORMATOS.md, "A leitura de uma conexão".`);
      }
      const partes = partesDe(p);
      const { registro, avisos } = gravarLeitura(
        arquivo,
        travas,
        id,
        raw,
        {
          achados: new Set(achadosDe(p).filter((f) => f.status !== 'descartado').map((f) => f.id)),
          ...(partes ? { partes: new Set(partes.partes.flatMap((x) => [x.id, x.nome, x.nome.toLowerCase()])) } : {}),
          autorizado: Boolean(lerAutorizacao(p.dadosDir)),
          ...(lerCodigoLido(p.dadosDir)?.curto ? { commit: lerCodigoLido(p.dadosDir)!.curto } : {}),
        },
        agora,
      );
      const l = registro.leitura!;
      out(`Leitura gravada: ${definicaoDe(id)!.nome}. ${resumoDaLeitura(l)}.`);
      for (const a of avisos) out(`  aviso: ${a}`);
      if (l.tipo === 'bibliotecas' && l.alertas.some((a) => a.alcance === 'a-avaliar')) out('Os alertas ainda por avaliar ficam contados no painel até serem julgados: grave de novo quando avaliar.');
      if (l.tipo === 'segredos' && l.segredos.some((s) => s.achado)) out('O conserto de segredo vazado é sempre trocar a chave no provedor (a pessoa faz), e só depois tirar do código: diga isso no achado.');
      if (l.tipo === 'ar' && l.pode_escrever) out('O conector desta sessão também escreve no provedor: o Ronda usa só as leituras. Diga isso à pessoa numa linha, e que o modo só de leitura do conector é o mais seguro.');
      // As partes que esperavam esta conexão não saem sozinhas de "não deu para ver": o Claude diz o desfecho de cada uma.
      if (partes) {
        const cob = lerCobertura(p.arquivos.cobertura);
        const esperavam = partes.partes.filter((x) => {
          const v = olhadaQueVale(x, cob.olhadas[x.id]);
          return v?.resultado === NAO_DEU_PARA_VER && v.conexao === id;
        });
        if (esperavam.length) {
          out(
            `${plural(esperavam.length, 'parte esperava', 'partes esperavam')} esta conexão (${esperavam.map((x) => x.id).join(', ')}). Com o que a leitura mostrou, diga agora o desfecho de cada uma (vale sem rodada aberta): "rodada olhei --parte <id> --resultado sem-vulnerabilidade --nota \"...\" --visto-no-ar \"<como foi visto no ar>\"", ou "--resultado vulneravel --achado F-NNN". A que a leitura não alcançou continua "nao-deu-para-ver": regrave a nota dela com o que ainda falta ver ("--resultado nao-deu-para-ver --conexao ${id} --nota \"...\""), e o painel passa a pedir à pessoa o que ela vê.`,
          );
        }
        // A parte que a cobertura dava como limpa e a leitura mostrou vulnerável.
        const itensComAchado = l.tipo === 'ar' || l.tipo === 'bibliotecas' ? (l.tipo === 'ar' ? l.itens : l.alertas).filter((i) => i.parte && i.achado) : [];
        const limpas = [...new Set(itensComAchado.map((i) => partes.partes.find((x) => x.id === i.parte || x.nome.toLowerCase() === i.parte!.toLowerCase())).filter((x) => x && olhadaQueVale(x, cob.olhadas[x.id])?.resultado === 'sem-vulnerabilidade').map((x) => x!.id))];
        if (limpas.length) out(`A cobertura ainda dá como "sem-vulnerabilidade": ${limpas.join(', ')}. Acerte agora (vale sem rodada aberta): "rodada olhei --parte <id> --resultado vulneravel --achado F-NNN".`);
      }
      out('O painel mostra em "Conexões". Apague o arquivo da leitura.');
      return 0;
    }
    default:
      throw new UsageError(USO);
  }
}
