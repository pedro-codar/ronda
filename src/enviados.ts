// Os arquivos que o `req --arquivo` subiu ao Storage local, guardados em <projeto>/.ronda/dados/arquivos-enviados.json
// para o `cenario apagar` tirá-los no fim (pela API do Storage, como quem subiu: o Ronda não usa a chave de serviço).
import { existsSync, readFileSync } from 'node:fs';
import { withLock, writeFileAtomic } from './lock.ts';

export interface ArquivoNoStorage {
  /** O caminho do objeto na API, ex.: /storage/v1/object/exames/<empresa>/canario-a.pdf */
  caminho: string;
  /** Quem subiu: o apelido da conta do cenário, ou o e-mail da conta nova. */
  como: string;
  area: string;
  evidencia: string;
}

export interface ArquivoEnviados {
  file: string;
  locksDir: string;
}

/** O caminho é de um objeto do Storage (e não de listar, assinar, mover...)? Devolve o caminho sem a query. */
export function objetoDoStorage(pathSent: string): string | undefined {
  const semQuery = pathSent.split(/[?#]/)[0]!;
  const m = /^\/storage\/v1\/object\/(?!(?:sign|list|public|authenticated|info|move|copy|upload)\/)[^/]+\/.+$/.exec(semQuery);
  return m ? semQuery : undefined;
}

export function lerEnviados(file: string): ArquivoNoStorage[] {
  try {
    if (!existsSync(file)) return [];
    const raw = JSON.parse(readFileSync(file, 'utf8')) as { arquivos?: ArquivoNoStorage[] };
    return Array.isArray(raw.arquivos) ? raw.arquivos.filter((a) => a && typeof a.caminho === 'string' && objetoDoStorage(a.caminho)) : [];
  } catch {
    return [];
  }
}

function mudar(f: ArquivoEnviados, change: (arquivos: ArquivoNoStorage[]) => ArquivoNoStorage[]): void {
  withLock(
    'arquivos-enviados',
    () => writeFileAtomic(f.file, `${JSON.stringify({ arquivos: change(lerEnviados(f.file)) }, null, 2)}\n`),
    { dir: f.locksDir, what: 'gravar os arquivos enviados' },
  );
}

export function guardarEnviado(a: ArquivoNoStorage, f: ArquivoEnviados): void {
  mudar(f, (arquivos) => [...arquivos.filter((x) => x.caminho !== a.caminho), a]);
}

export function esquecerEnviados(caminhos: readonly string[], f: ArquivoEnviados): void {
  mudar(f, (arquivos) => arquivos.filter((x) => !caminhos.includes(x.caminho)));
}
