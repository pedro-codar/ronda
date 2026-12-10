// `ronda aviso`: o aviso de uma linha da abertura da sessão (src/aviso.ts). `ver` mostra o que ele diria agora, sem
// gravar nada; `desligar` e `ligar` são da pessoa ("Ronda, pare de me avisar").
import { resolve } from 'node:path';
import { avisoDoProjeto, ligarOuDesligarAviso, linhaDoAviso } from '../aviso.ts';
import { UsageError, type Saida } from './comum.ts';

export function runAviso(pasta: string | undefined, sub: string | undefined, out: Saida, env: NodeJS.ProcessEnv = process.env): number {
  const raiz = resolve(pasta ?? process.cwd());
  switch (sub) {
    case 'desligar':
    case 'ligar': {
      if (!ligarOuDesligarAviso(raiz, sub === 'ligar')) {
        out('Este projeto ainda não tem .ronda/: o aviso só fala em projeto que o Ronda já inspecionou, não há o que mudar aqui.');
        return 0;
      }
      out(
        sub === 'ligar'
          ? 'Aviso ligado neste projeto: ao abrir a sessão, uma linha quando houver novidade (uma parte sensível que mudou no ar, uma correção esperando a conferência). Para desligar: aviso desligar.'
          : 'Aviso desligado neste projeto: o Ronda não diz mais nada ao abrir a sessão. O painel segue igual. Para religar: aviso ligar.',
      );
      return 0;
    }
    case undefined:
    case 'ver': {
      const r = avisoDoProjeto(raiz, { gravar: false });
      if (!r.inspecionado) {
        out('Este projeto ainda não tem .ronda/dados: o aviso só fala em projeto que o Ronda já inspecionou nesta máquina.');
        return 0;
      }
      if (r.desligado) {
        out('O aviso da abertura da sessão está desligado neste projeto. Para religar: aviso ligar.');
        return 0;
      }
      out(`O aviso da abertura da sessão está ligado neste projeto${env.RONDA_SEM_AVISO === '1' ? ', mas calado nesta máquina por RONDA_SEM_AVISO=1' : ''}. Para desligar: aviso desligar.`);
      const linha = linhaDoAviso(r.numeros);
      if (!linha) out('Agora não há novidade: ele fica calado.');
      else {
        out(r.novos ? 'Há novidade desde o último aviso. Na próxima abertura de sessão ele diz:' : 'Sem novidade desde o último aviso (ele não repete). O que ele já disse:');
        out(`  ${linha}`);
      }
      return 0;
    }
    default:
      throw new UsageError('use: aviso [ver] | aviso desligar | aviso ligar.');
  }
}
