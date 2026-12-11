// `ronda conexao [ver] | conecta <nome> --arquivo <receita.json> --por "<quem aprovou>" | receita <id> |
//  grava <id> --arquivo <json> | nao-deu <id> --motivo "..." | desconecta <id> | sugere --arquivo <json> |
//  ligada <id>... | desligada <id>... --motivo "..." | nao-se-aplica <id>... --motivo "..."`: as conexões do projeto
// (src/conexoes.ts) e os sinais delas (src/sinais.ts).
//
// Quem consulta a fonte de fora é o Claude da pessoa, com o que ela já tem ligado. Este comando não usa a rede: diz o
// que cada conexão pede agora, recebe o que o Claude leu, confere a forma, mascara e guarda.
//
//   ver            cada conexão: as conectadas, com os sinais e o que está fora do normal; as receitas conhecidas, com o
//                  estado (ligada, desligada, não se aplica ou sem verificar); e o que fazer agora
//   conecta        grava a receita que a pessoa aprovou para uma conexão de nome livre: os sinais, como ler cada um e a
//                  faixa normal, com quem aprovou e quando
//   receita        mostra a receita de uma conexão: o que ler, e o molde do arquivo da leitura
//   grava          a leitura: numa conexão aberta, o valor de cada sinal da receita (os mesmos, sempre); numa receita
//                  conhecida, o que ela leu já julgado (cada alerta com o alcance, cada segredo sem o valor...)
//   nao-deu        a leitura não deu certo: fica o motivo, em palavras simples, e nenhum número é inventado
//   desconecta     tira a conexão; os achados que vieram dela continuam no registro de achados
//   sugere         as tecnologias que o projeto usa e ainda não estão conectadas: pronta só a que a sessão conseguiu ler
//   ligada, desligada, nao-se-aplica   o estado de uma receita conhecida, que a inspeção confere sozinha
import { readFileSync } from 'node:fs';
import { lerAutorizacao } from '../autorizacao.ts';
import { lerCobertura, NAO_DEU_PARA_VER, olhadaQueVale } from '../cobertura.ts';
import {
  acharConexao,
  conectar,
  conexoesAFazer,
  desconectar,
  DIAS_DA_LEITURA,
  gravarLeitura,
  gravarSugestoes,
  IDS_CONHECIDOS,
  leituraAntiga,
  lerConexoes,
  lerSugestoes,
  marcarConexoes,
  comServicoDito,
  receitaConhecida,
  registrarFalha,
  resumoDaLeitura,
  situacaoDasConexoes,
  TETO_DE_SUGESTOES,
  type ConexaoEmDia,
  type EstadoDaConexao,
  type RegistroDaConexao,
} from '../conexoes.ts';
import { lerCodigoLido } from '../producao.ts';
import { caminhos } from '../projeto.ts';
import { ESTADOS_DE_SINAL, julgarSinais, lerSinais, NOME_DO_TIPO, REGRA_DO_HISTORICO, sinalDeEstado, SINAIS_A_VISTA, TETO_DE_SINAIS, type Juizo, type SinalDaReceita } from '../sinais.ts';
import { achadosDe, partesDe, plural, projetoDe, UsageError, type Projeto, type Saida } from './comum.ts';

export interface OpcoesDaConexao {
  arquivo?: string;
  motivo?: string;
  por?: string;
  /** Em "ligada" e "desligada" do provedor: o nome do provedor do projeto, para o cartão do painel. */
  servico?: string;
  agora?: Date;
}

const USO = `use: conexao [ver] | conexao conecta <nome> --arquivo <receita.json> --por "<quem aprovou>" | conexao receita <id> | conexao grava <id> --arquivo <json> | conexao nao-deu <id> --motivo "..." | conexao desconecta <id> | conexao sugere --arquivo <json> | conexao ligada <id> ... | conexao desligada <id> ... --motivo "..." (no provedor, [--servico "<o nome do provedor>"]) | conexao nao-se-aplica <id> ... --motivo "...". Qualquer nome é aceito como conexão; as receitas conhecidas são ${IDS_CONHECIDOS.join(', ')}.`;

const dia = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const haDias = (n: number | undefined): string => (n === undefined ? '' : n === 0 ? 'hoje' : n === 1 ? 'há 1 dia' : `há ${n} dias`);

const ROTULO: Record<ConexaoEmDia['situacao'], string> = { ligada: 'LIGADA', desligada: 'DESLIGADA', 'nao-se-aplica': 'NÃO SE APLICA', 'sem-verificar': 'SEM VERIFICAR' };

/** O JSON de um arquivo que o Claude escreveu, sem ecoar o conteúdo quando ele não se lê. */
function lerJson(arquivo: string, formato: string): unknown {
  try {
    return JSON.parse(readFileSync(arquivo, 'utf8').replace(/^﻿/, ''));
  } catch (e) {
    // A mensagem do erro de JSON cita o conteúdo do arquivo: fica só a posição, quando há.
    const posicao = /position (\d+)/.exec((e as Error).message)?.[1];
    throw new UsageError((e as NodeJS.ErrnoException).code ? `não consegui abrir ${arquivo} (${(e as NodeJS.ErrnoException).code}).` : `${arquivo} não é um JSON válido${posicao ? ` (perto do caractere ${posicao})` : ''}. O formato está em skills/ronda/FORMATOS.md, "${formato}".`);
  }
}

/** A linha de um sinal, para o Claude: o valor, a faixa normal e o que o código decidiu. */
function linhaDoSinal(s: SinalDaReceita, j: Juizo): string {
  const estado = j.situacao === 'fora' ? ` · FORA DO NORMAL (${j.porque})` : j.situacao === 'sem-base' ? ' · ainda sem base de comparação' : j.situacao === 'nao-leu' ? ` (${j.motivo})` : '';
  return `    - ${s.id} [${NOME_DO_TIPO[s.tipo]}] ${s.nome}: ${j.valor} · normal: ${j.faixa}${estado}`;
}

/** Os sinais de uma conexão aberta, já julgados pelo código. */
function sinaisDe(p: Pick<Projeto, 'dadosDir' | 'rondaDir'>, id: string, r: RegistroDaConexao | undefined) {
  return r?.receita ? julgarSinais(r.receita.sinais, lerSinais(caminhos(p).sinais)[id]) : [];
}

/** A linha de uma conexão, para o Claude. */
function linha(c: ConexaoEmDia): string {
  const r = c.registro;
  const cabeca = `  ${c.def.id} [${c.def.nome}]: ${c.def.conhecida ? ROTULO[c.situacao] : 'CONECTADA'}`;
  if (!r) return `${cabeca}. Descubra sozinho, sem perguntar à pessoa: ${c.def.descobrir}`;
  if (r.estado === 'nao-se-aplica') return `${cabeca}: ${r.motivo ?? ''}`;
  if (r.estado === 'desligada') return `${cabeca} (vista em ${dia(r.visto_em)}, ${haDias(c.dias)}): ${r.motivo ?? ''}${r.a_pedido ? '' : ` Destrava: ${c.def.destrava} A frase da pessoa: "${c.def.pedido}"`}`;
  const falha = r.falha ? ` A última tentativa de leitura, em ${dia(r.falha.em)}, não deu certo: ${r.falha.motivo}` : '';
  if (!r.leitura) return `${cabeca}, ainda não lida.${falha}`;
  return `${cabeca}, lida em ${dia(r.leitura.em)} (${haDias(c.dias)}${r.leitura.commit ? `, na versão ${r.leitura.commit}` : ''}${leituraAntiga(c) ? ', leitura antiga' : ''}): ${resumoDaLeitura(r.leitura)}.${falha}`;
}

/** O que fazer agora com a conexão, numa linha. */
function aFazer(c: ConexaoEmDia): string {
  if (!c.def.conhecida) {
    if (c.aFazer === 'ler') return `  - ${c.def.id}: está conectada e ainda não foi lida. Veja a receita ("conexao receita ${c.def.id}"), leia cada sinal (só leitura) e grave: "conexao grava ${c.def.id} --arquivo <json>".`;
    return `  - ${c.def.id}: a leitura é de ${dia(c.registro!.leitura!.em)} (antiga: ${DIAS_DA_LEITURA} dias ou mais). Leia de novo os mesmos sinais ("conexao receita ${c.def.id}") e grave. Se não der para ler: "conexao nao-deu ${c.def.id} --motivo".`;
  }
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

/** O id da conexão que foi dita (o id, ou o nome), ou o erro de uso com as que existem. */
function exigirId(dito: string | undefined, registros: Record<string, RegistroDaConexao>, uso: string): string {
  if (!dito) throw new UsageError(uso);
  const id = acharConexao(dito, registros);
  if (!id) {
    const abertas = Object.keys(registros).filter((x) => !receitaConhecida(x));
    throw new UsageError(`conexão desconhecida neste projeto. As receitas conhecidas: ${IDS_CONHECIDOS.join(', ')}.${abertas.length ? ` As conectadas: ${abertas.join(', ')}.` : ''} Para conectar outra: conexao conecta <nome> --arquivo <receita.json> --por "<quem aprovou>".`);
  }
  return id;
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
      const conhecidas = todas.filter((c) => c.def.conhecida);
      const abertas = todas.filter((c) => !c.def.conhecida);
      const conta = (s: ConexaoEmDia['situacao']) => conhecidas.filter((c) => c.situacao === s).length;
      const resumo = [conta('ligada') ? plural(conta('ligada'), 'ligada', 'ligadas') : '', conta('desligada') ? plural(conta('desligada'), 'desligada', 'desligadas') : '', conta('nao-se-aplica') ? `${conta('nao-se-aplica')} não se ${conta('nao-se-aplica') === 1 ? 'aplica' : 'aplicam'}` : '', conta('sem-verificar') ? `${conta('sem-verificar')} sem verificar` : '']
        .filter(Boolean)
        .join(', ');
      out(`Conexões (o que as fontes de fora dizem deste sistema): ${resumo}.`);
      for (const c of conhecidas) out(linha(c));
      if (abertas.length) {
        out(`CONECTADAS PELA PESSOA (${abertas.length}), cada uma com a receita que ela aprovou:`);
        for (const c of abertas) {
          out(linha(c));
          for (const { sinal, juizo } of sinaisDe(p, c.def.id, c.registro)) out(linhaDoSinal(sinal, juizo));
        }
        out('Quem decide o "fora do normal" é o Ronda, pelo limite aprovado ou pelas leituras anteriores. Sinal fora do normal não é vulnerabilidade sozinho: é um aviso (regras 22 a 24 do juiz).');
      }
      const sugestoes = lerSugestoes(arquivo);
      if (sugestoes.length) out(`SUGESTÕES GRAVADAS (${sugestoes.length}): ${sugestoes.map((s) => `${s.nome} (${s.pronta ? 'pronta' : `falta: ${s.falta}`})`).join('; ')}.`);
      const pedem = conexoesAFazer(todas);
      if (pedem.length) {
        out(`A FAZER AGORA (${pedem.length}), sem perguntar nada à pessoa:`);
        for (const c of pedem) out(aFazer(c));
        out('O que veio de fora só vira achado quando alcança o sistema; o resto fica contado, com o porquê. O valor de um segredo nunca entra no arquivo. De um provedor, só leitura.');
      } else out('Nada a fazer agora: as leituras estão em dia.');
      if (conta('desligada')) out('Conexão desligada não é defeito nem baixa nota: no painel ela não aparece entre as leituras ligadas: fica em "Falta ligar", no cartão do serviço dela, na aba Conexões. Para ligar, é a pessoa quem faz; o Ronda não cria conta, não aceita termo e não muda configuração.');
      return 0;
    }
    case 'conecta': {
      const nome = ids.join(' ').trim();
      if (!nome || !o.arquivo) throw new UsageError('use: conexao conecta <nome> --arquivo <receita.json> --por "<quem aprovou>" (o formato está em skills/ronda/FORMATOS.md, "A receita de uma conexão"). Antes: veja se dá para ler, teste uma leitura, proponha os sinais à pessoa em linguagem de negócio e espere o sim dela.');
      if (!o.por?.trim()) throw new UsageError('use: conexao conecta <nome> --arquivo <receita.json> --por "<quem aprovou, nas palavras da conversa>". A receita só é gravada depois do sim da pessoa à lista de sinais.');
      const { id, registro, nova } = conectar(arquivo, travas, nome, lerJson(o.arquivo, 'A receita de uma conexão'), o.por, agora);
      const r = registro.receita!;
      out(`${nova ? 'Conectada' : 'Receita trocada'}: ${r.nome} (${id}), com ${plural(r.sinais.length, 'sinal', 'sinais')}, aprovada por ${r.aprovada.por}.`);
      out(`No painel, ela fica no cartão do serviço "${r.servico ?? r.nome}", na aba Conexões${r.servico ? '' : ' (para juntar esta leitura às outras de um mesmo serviço, a receita diz "servico": "<o nome do serviço>")'}.`);
      for (const { sinal, juizo } of sinaisDe(p, id, registro)) out(linhaDoSinal(sinal, juizo));
      if (r.sinais.length > SINAIS_A_VISTA) out(`No painel, ${SINAIS_A_VISTA} sinais ficam à vista e os outros atrás de "ver todos": os primeiros da receita e os que estiverem fora do normal. O teto de uma conexão é ${TETO_DE_SINAIS}.`);
      if (r.sinais.some((s) => 'historico' in s.normal)) out(`Sinal comparado com o histórico: ${REGRA_DO_HISTORICO}`);
      out(`Agora leia cada sinal (só leitura, mesmo que o conector permita escrever) e grave: "conexao grava ${id} --arquivo <json>". Apague o arquivo da receita.`);
      return 0;
    }
    case 'receita': {
      const registros = lerConexoes(arquivo);
      const id = exigirId(ids.join(' ').trim() || undefined, registros, 'use: conexao receita <id ou nome>.');
      const r = registros[id]?.receita;
      const conhecida = receitaConhecida(id);
      if (!r) {
        out(`${conhecida?.nome ?? id}: é uma receita conhecida, sem sinais. O que ela lê: ${conhecida?.le ?? ''} O formato da leitura está em skills/ronda/FORMATOS.md, "A leitura de uma conexão".`);
        return 0;
      }
      out(`Receita de ${r.nome} (${id}), aprovada por ${r.aprovada.por} em ${dia(r.aprovada.em)}. Lê com: ${r.le}`);
      out('Leia cada sinal abaixo, SÓ COM LEITURAS (mesmo que o conector permita escrever), só no sistema da própria pessoa, sem pedir chave a ela:');
      for (const { sinal, juizo } of julgarSinais(r.sinais, undefined)) out(`  - ${sinal.id} [${NOME_DO_TIPO[sinal.tipo]}] ${sinal.nome}${sinal.unidade ? ` (${sinal.unidade})` : ''} · normal: ${juizo.faixa}\n      como ler: ${sinal.como_ler}`);
      const molde = Object.fromEntries(r.sinais.map((s) => [s.id, sinalDeEstado(s) ? `<${ESTADOS_DE_SINAL.join(' | ')}>` : '<número>']));
      out(`O arquivo da leitura (os mesmos sinais, sempre): ${JSON.stringify({ pode_escrever: false, sinais: molde })}`);
      out('O que não deu para ler vai como { "nao_deu": "o motivo, em palavras simples" } no lugar do valor: nunca invente um número. Se nada deu para ler: "conexao nao-deu <id> --motivo".');
      return 0;
    }
    case 'nao-deu': {
      const registros = lerConexoes(arquivo);
      const id = exigirId(ids.join(' ').trim() || undefined, registros, 'use: conexao nao-deu <id ou nome> --motivo "<por que não deu para ler, em palavras simples>".');
      if (!o.motivo?.trim()) throw new UsageError('use: conexao nao-deu <id> --motivo "<por que não deu para ler, em palavras simples>".');
      const r = registrarFalha(arquivo, travas, id, o.motivo, agora);
      out(`Não deu para ler ${r.receita?.nome ?? receitaConhecida(id)?.nome ?? id}: ${r.falha!.motivo} O painel diz isso na conexão, e os valores da leitura anterior continuam lá, com a data deles. Nenhum número foi inventado.`);
      return 0;
    }
    case 'desconecta': {
      const dito = ids.join(' ').trim();
      if (!dito) throw new UsageError('use: conexao desconecta <id ou nome>.');
      const { id, nome, achados } = desconectar(arquivo, travas, dito, agora);
      out(`Desconectada: ${nome} (${id}). ${receitaConhecida(id) ? 'A inspeção não a confere mais sozinha; para voltar, "conexao ligada".' : 'A receita e as leituras dos sinais dela saíram.'}`);
      if (achados.length) out(`${plural(achados.length, 'achado veio', 'achados vieram')} dela (${achados.join(', ')}) e ${achados.length === 1 ? 'continua' : 'continuam'} no registro: nada foi apagado. No painel, ${achados.length === 1 ? 'ele volta' : 'eles voltam'} para a área ${achados.length === 1 ? 'dele' : 'deles'}, na aba Painel.`);
      return 0;
    }
    case 'sugere': {
      if (!o.arquivo) throw new UsageError(`use: conexao sugere --arquivo <json> (uma lista de até ${TETO_DE_SUGESTOES}: [{ "nome", "pronta", "como" ou "falta", "pedido" }]; o formato está em skills/ronda/FORMATOS.md, "As sugestões de conexão").`);
      const lista = gravarSugestoes(arquivo, travas, lerJson(o.arquivo, 'As sugestões de conexão'), agora);
      if (!lista.length) out('Sugestões apagadas: a aba Conexões não sugere mais nada.');
      else out(`${plural(lista.length, 'sugestão gravada', 'sugestões gravadas')}: ${lista.map((s) => `${s.nome} (${s.pronta ? 'pronta' : 'falta algo para ler'})`).join(', ')}. A aba Conexões mostra cada uma no cartão do serviço dela, em "Falta ligar", com a frase para pedir; a que já estiver conectada não aparece.`);
      return 0;
    }
    case 'ligada':
    case 'desligada':
    case 'nao-se-aplica': {
      if (!ids.length) throw new UsageError(USO);
      const abertas = ids.filter((id) => !receitaConhecida(id));
      if (abertas.length) throw new UsageError(`"${sub}" vale para as receitas conhecidas (${IDS_CONHECIDOS.join(', ')}). Uma conexão aberta entra com "conexao conecta <nome> --arquivo <receita.json> --por <quem aprovou>" e sai com "conexao desconecta <nome>".`);
      if (sub !== 'ligada' && !o.motivo?.trim()) throw new UsageError(`use: conexao ${sub} <id> ... --motivo "<por quê, em palavras simples>".`);
      const marcadas = marcarConexoes(arquivo, travas, ids, sub as EstadoDaConexao, o.motivo, agora, lerCodigoLido(p.dadosDir)?.curto, o.servico);
      for (const [i, id] of ids.entries()) {
        const d = comServicoDito(receitaConhecida(id)!, marcadas[i]);
        const cartao = d.servicoVem === 'remoto' ? 'no cartão do serviço onde o repositório está hospedado' : `no cartão do serviço "${d.servico}"`;
        const diga = d.servicoVem === 'dito' && !marcadas[i]?.servico && sub !== 'nao-se-aplica' ? ` Se você sabe qual é o provedor do projeto, diga o nome dele para o cartão (--servico "<nome>").` : '';
        if (sub === 'ligada') out(`${d.nome}: ligada. Leia, julgue e grave: "conexao grava ${id} --arquivo <json>".${diga}`);
        else if (sub === 'desligada') out(`${d.nome}: desligada. No painel, ela fica em "Falta ligar", ${cartao}, na aba Conexões, com o que falta e a frase da pessoa: "${d.pedido}"${diga}`);
        else out(`${d.nome}: não se aplica a este projeto. Ela não aparece no painel.`);
      }
      return 0;
    }
    case 'grava': {
      const registros = lerConexoes(arquivo);
      if (!ids[0] || !o.arquivo) throw new UsageError('use: conexao grava <id> --arquivo <json> (o formato está em skills/ronda/FORMATOS.md, "A leitura de uma conexão").');
      const id = exigirId(ids.join(' ').trim(), registros, USO);
      const raw = lerJson(o.arquivo, 'A leitura de uma conexão');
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
      const nome = registro.receita?.nome ?? receitaConhecida(id)!.nome;
      if (l.tipo === 'sinais') {
        const sinais = sinaisDe(p, id, registro);
        const conta = (s: Juizo['situacao']) => sinais.filter((x) => x.juizo.situacao === s).length;
        const partesDoResumo = [conta('fora') ? `${conta('fora')} fora do normal` : 'nenhum fora do normal', conta('sem-base') ? `${conta('sem-base')} ainda sem base de comparação` : '', conta('nao-leu') ? `${conta('nao-leu')} não deu para ler` : ''].filter(Boolean);
        out(`Leitura gravada: ${nome}. ${plural(sinais.length, 'sinal', 'sinais')}: ${partesDoResumo.join(', ')}.`);
        for (const { sinal, juizo } of sinais) out(linhaDoSinal(sinal, juizo));
        if (conta('fora')) out('Sinal fora do normal não é vulnerabilidade sozinho. Diga à pessoa como aviso, em linguagem de negócio. Só vira suspeita com evidência do que ele indica no sistema (regras 22 a 24 do juiz): investigue antes, registre com "achado novo" e cite na próxima leitura ("achados").');
        if (l.achados.length) out(`${plural(l.achados.length, 'achado ligado', 'achados ligados')} a esta conexão: o cartão de cada um aparece na leitura dela, dentro do cartão do serviço, na aba Conexões.`);
        if (l.pode_escrever) out('O que esta sessão usou para ler também escreve no provedor: o Ronda usa só as leituras. Diga isso à pessoa numa linha, e que o modo só de leitura é o mais seguro.');
      } else out(`Leitura gravada: ${nome}. ${resumoDaLeitura(l)}.`);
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
