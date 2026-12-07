// `ronda proposta-interna grava|lista|trata`: só no modo mantenedor (`RONDA_MANTENEDOR=1`, src/mantenedor.ts).
// Sem a chave, o comando não existe: o cli.ts nem chega aqui.
//
//   grava --tipo <t> --texto "o que aconteceu, só o padrão" --mudar "o que mudar no Ronda" --onde catalogo|skill|cli
//   lista [--todas]            as abertas, agrupadas por tipo (--todas: também as tratadas)
//   trata <id> --pr <número>   a proposta virou PR
import { parseArgs } from 'node:util';
import { gravarProposta, lerPropostas, ONDE_MUDAR, pastaDasPropostas, TIPOS_DE_PROPOSTA, tratarProposta, type TipoDeProposta } from '../mantenedor.ts';
import { plural, UsageError, type Saida } from './comum.ts';

export const AJUDA_DO_MANTENEDOR = `
Modo mantenedor (RONDA_MANTENEDOR=1): as propostas de melhoria do próprio Ronda, numa pasta fora de qualquer projeto
e fora do git (RONDA_PROPOSTAS_DIR, ou ~/ronda-propostas/). Nada sai do computador.

  proposta-interna grava --tipo <${Object.keys(TIPOS_DE_PROPOSTA).join('|')}> --texto "..." --mudar "..."
        --onde <${ONDE_MUDAR.join('|')}>[,...]
        o que aconteceu e o que mudar no Ronda, só o padrão (sem projeto, cliente, domínio, e-mail, dado, rota real
        nem trecho de código). Recusa o texto que parece dado real
  proposta-interna lista [--todas] | trata <id> --pr <número>
        as abertas agrupadas por tipo; trata marca a proposta com a PR que a resolveu
`;

const OPCOES = {
  tipo: { type: 'string' },
  texto: { type: 'string' },
  mudar: { type: 'string' },
  onde: { type: 'string' },
  pr: { type: 'string' },
  todas: { type: 'boolean' },
} as const;

export interface ContextoDaProposta {
  versao: string;
  env?: NodeJS.ProcessEnv;
  agora?: Date;
}

export function runPropostaInterna(argv: string[], c: ContextoDaProposta, out: Saida): number {
  const { values: v, positionals } = parseArgs({ args: argv, options: OPCOES, allowPositionals: true, strict: true });
  const [sub, ...ids] = positionals;
  const pasta = pastaDasPropostas(c.env);
  const agora = c.agora ?? new Date();
  switch (sub) {
    case 'grava': {
      if (!v.tipo || !v.texto || !v.mudar || !v.onde)
        throw new UsageError(`use: proposta-interna grava --tipo <${Object.keys(TIPOS_DE_PROPOSTA).join('|')}> --texto "o que aconteceu, só o padrão" --mudar "o que mudar no Ronda" --onde <${ONDE_MUDAR.join('|')}>.`);
      const { proposta, arquivo } = gravarProposta(
        pasta,
        { tipo: v.tipo, aconteceu: v.texto, mudar: v.mudar, onde: v.onde.split(',').map((x) => x.trim()).filter(Boolean), versao: c.versao },
        agora,
      );
      out(`Proposta ${proposta.id} gravada (${proposta.tipo}): ${arquivo}. Fica só neste computador.`);
      return 0;
    }
    case 'lista':
    case undefined: {
      const todas = lerPropostas(pasta);
      const lista = v.todas ? todas : todas.filter((x) => x.proposta.estado === 'aberta');
      if (!lista.length) {
        out(`Nenhuma proposta ${v.todas ? '' : 'aberta '}em ${pasta}.`);
        return 0;
      }
      out(`${plural(lista.length, v.todas ? 'proposta' : 'proposta aberta', v.todas ? 'propostas' : 'propostas abertas')} em ${pasta}:`);
      for (const tipo of Object.keys(TIPOS_DE_PROPOSTA) as TipoDeProposta[]) {
        const doTipo = lista.filter((x) => x.proposta.tipo === tipo);
        if (!doTipo.length) continue;
        out('');
        out(`${TIPOS_DE_PROPOSTA[tipo]} [${tipo}] (${doTipo.length}):`);
        for (const { proposta: p } of doTipo) {
          const estado = p.estado === 'tratada' ? `  tratada na PR #${p.tratada!.pr}` : '';
          out(`  ${p.id}  ${p.data.slice(0, 10)}  ${p.versao}  [${p.onde.join(', ')}]${estado}`);
          out(`      aconteceu: ${p.aconteceu}`);
          out(`      mudar: ${p.mudar}`);
        }
      }
      return 0;
    }
    case 'trata': {
      const id = ids[0];
      const pr = Number((v.pr ?? '').replace(/^#/, ''));
      if (!id || !Number.isInteger(pr) || pr <= 0) throw new UsageError('use: proposta-interna trata <id> --pr <número da PR>.');
      const p = tratarProposta(pasta, id, pr, agora);
      out(`Proposta ${p.id} marcada como tratada na PR #${pr}.`);
      return 0;
    }
    default:
      throw new UsageError('use: proposta-interna grava --tipo <t> --texto "..." --mudar "..." --onde <...> | proposta-interna lista [--todas] | proposta-interna trata <id> --pr <número>.');
  }
}
