// `ronda evidencia grava --arquivo <json> | ver [E-NNN ...]`: o registro da prova (src/evidencia.ts). O Claude faz a
// requisição do jeito que servir ao projeto; o Ronda guarda o controle e a tentativa, sem segredo.
import { readFileSync } from 'node:fs';
import { evidenciaEmTexto, gravarEvidencia, lerEvidencias } from '../evidencia.ts';
import { lerJsonSe } from '../projeto.ts';
import { projetoDe, UsageError, type Saida } from './comum.ts';

export function runEvidencia(pasta: string | undefined, sub: string | undefined, ids: string[], o: { arquivo?: string; agora?: Date }, out: Saida): number {
  const p = projetoDe(pasta, { criarDados: true });
  switch (sub) {
    case 'grava': {
      if (!o.arquivo) throw new UsageError('use: evidencia grava --arquivo <json> (o formato está em skills/ronda/FORMATOS.md).');
      let raw: unknown;
      try {
        raw = lerJsonSe<unknown>(o.arquivo) ?? JSON.parse(readFileSync(o.arquivo, 'utf8'));
      } catch (e) {
        throw new UsageError(`não consegui ler ${o.arquivo}: ${(e as Error).message}`);
      }
      const e = gravarEvidencia(p.dadosDir, p.arquivos.travas, raw, o.agora);
      out(`Gravada: ${e.id} (${e.prova}, ${e.veredito}) em ${e.parte}.`);
      if (e.veredito === 'vazou') out(`Para registrar: achado novo ... --nivel comprovada --evidencia ${e.id}${e.achado ? ` (ou achado muda ${e.achado} --nivel comprovada --evidencia ${e.id})` : ''}.`);
      if (e.veredito === 'protegido' && e.achado) out(`Para fechar: achado muda ${e.achado} --estado fechado --evidencia ${e.id} --nota "...".`);
      return 0;
    }
    case 'ver':
    case undefined: {
      const todas = lerEvidencias(p.dadosDir);
      const lista = ids.length ? todas.filter((e) => ids.includes(e.id)) : todas;
      if (!lista.length) out(ids.length ? `Não achei ${ids.join(', ')}.` : 'Nenhuma evidência gravada.');
      for (const e of lista) evidenciaEmTexto(e).forEach((l) => out(l));
      return 0;
    }
    default:
      throw new UsageError('use: evidencia grava --arquivo <json> | evidencia ver [E-NNN ...].');
  }
}
