// `ronda aprendi`: o que a rodada ensinou sobre este projeto (.ronda/aprendizado.json).
import { aprender } from '../aprendizado.ts';
import { projetoDe, UsageError, type Saida } from './comum.ts';

export function runAprendi(pasta: string | undefined, o: { texto?: string; tipo?: string }, out: Saida): number {
  if (!o.texto) throw new UsageError('use: aprendi --tipo <negocio|sistema|inspecao|falso-alarme> --texto "<o que a rodada ensinou sobre este projeto>".');
  const p = projetoDe(pasta, { criarDados: true });
  const a = aprender(p.arquivos.aprendizado, o.tipo ?? 'inspecao', o.texto);
  out(`Guardado em .ronda/aprendizado.json (${a.data}, ${a.tipo}). Fica no projeto: o git desfaz, se for preciso.`);
  return 0;
}
