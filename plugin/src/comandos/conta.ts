// `ronda conta nova|lista|apagada|manter`: as contas de teste que o Ronda criou no sistema da pessoa (src/contas.ts).
//
//   nova    --email <conta> [--area a] [--ator x] [--onde "..."] [--nota "..."]   logo depois de criar a conta
//   lista   [--todas] [--area a]                                                  as que continuam no sistema
//   apagada C-NNN --como "..." --por "<quem disse sim>"                           só depois do sim da pessoa
//   manter  C-NNN --motivo "..." --por "<quem decidiu>"                           a pessoa quis guardar
import { contaEmTexto, contasNoSistema, lerContas, manterConta, marcarApagada, registrarConta, ROTULO_DA_CONTA } from '../contas.ts';
import { lerRodada } from '../cobertura.ts';
import { partesDe, plural, projetoDe, UsageError, type Saida } from './comum.ts';

export interface OpcoesDaConta {
  email?: string;
  area?: string;
  ator?: string;
  onde?: string;
  nota?: string;
  como?: string;
  por?: string;
  motivo?: string;
  todas?: boolean;
  agora?: Date;
}

export function runConta(pasta: string | undefined, sub: string | undefined, ids: string[], o: OpcoesDaConta, out: Saida): number {
  const p = projetoDe(pasta, { criarDados: true });
  const arquivo = p.arquivos.contas;
  const travas = p.arquivos.travas;
  const agora = o.agora ?? new Date();
  switch (sub) {
    case 'nova': {
      if (!o.email) throw new UsageError('use: conta nova --email <o e-mail de teste (ou o usuário)> [--area <área>] [--ator <id>] [--onde "local" | "<o endereço publicado>"] [--nota "..."].');
      // Sem --area, a da rodada aberta (a primeira, se ela juntou várias).
      const area = o.area ?? lerRodada(p.arquivos.rodada)?.areas[0];
      if (!area) throw new UsageError('diga a área em que a conta nasceu (--area): não há rodada aberta para o Ronda saber.');
      const partes = partesDe(p);
      if (partes && !partes.areas.some((a) => a.nome === area)) throw new UsageError(`área desconhecida: ${area}. As áreas: ${partes.areas.map((a) => a.nome).join(', ')}.`);
      const { conta, repetida } = registrarConta(arquivo, travas, { conta: o.email, area, ...(o.ator ? { ator: o.ator } : {}), ...(o.onde ? { onde: o.onde } : {}), ...(o.nota ? { nota: o.nota } : {}) }, agora);
      out(repetida ? `A conta já está no registro: ${contaEmTexto(conta)}, criada em ${conta.criada_em.slice(0, 10)}. Reaproveite-a.` : `Conta de teste registrada: ${contaEmTexto(conta)}. No fim da área, o Ronda a lista para a pessoa decidir se apaga.`);
      return 0;
    }
    case 'lista':
    case undefined: {
      const todas = lerContas(arquivo);
      const daArea = o.area ? todas.filter((c) => c.area === o.area) : todas;
      const lista = o.todas ? daArea : contasNoSistema(daArea);
      if (!lista.length) {
        out(o.todas || !todas.length ? 'O Ronda não criou nenhuma conta de teste neste sistema.' : 'Nenhuma conta de teste do Ronda continua no sistema.');
        return 0;
      }
      out(`${plural(lista.length, 'conta de teste', 'contas de teste')}${o.todas ? '' : ' no sistema'}:`);
      for (const c of lista) {
        const detalhe = c.estado === 'apagada' ? ` em ${c.apagada!.em.slice(0, 10)} (${c.apagada!.como})` : c.estado === 'mantida' ? `: ${c.mantida!.motivo}` : '';
        out(`  ${c.id}  ${c.conta}  [${c.area}]${c.ator ? ` ${c.ator}` : ''}  criada em ${c.criada_em.slice(0, 10)}${c.onde ? `, ${c.onde}` : ''}  ${ROTULO_DA_CONTA[c.estado]}${detalhe}`);
      }
      return 0;
    }
    case 'apagada': {
      const id = ids[0];
      if (!id || !o.como || !o.por) throw new UsageError('use: conta apagada C-NNN --como "<pelo próprio app, em ...>" --por "<quem disse sim>". Só depois do sim da pessoa.');
      const c = marcarApagada(arquivo, travas, id, { como: o.como, por: o.por }, agora);
      out(`${c.id} (${c.conta}) marcada como apagada. O painel mostra.`);
      return 0;
    }
    case 'manter': {
      const id = ids[0];
      if (!id || !o.motivo || !o.por) throw new UsageError('use: conta manter C-NNN --motivo "..." --por "<quem decidiu>".');
      const c = manterConta(arquivo, travas, id, { motivo: o.motivo, por: o.por }, agora);
      out(`${c.id} (${c.conta}) fica no sistema: ${c.mantida!.motivo}. Reaproveite-a na próxima rodada.`);
      return 0;
    }
    default:
      throw new UsageError('use: conta nova --email <conta> [--area] [--ator] [--onde] | conta lista [--todas] [--area] | conta apagada C-NNN --como "..." --por "..." | conta manter C-NNN --motivo "..." --por "...".');
  }
}
