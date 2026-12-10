// Apoio dos testes: grava uma evidência de leitura (o controle e a tentativa) ao lado de achados.json, e monta uma
// história do git inventada.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gravarEvidencia, type Veredito } from '../plugin/src/evidencia.ts';

export interface OpcoesDaEvidencia {
  parte?: string;
  veredito?: Veredito;
  achado?: string;
  /** O que a tentativa recebeu (por padrão, o dado da conta A). */
  corpo?: unknown;
  semControle?: boolean;
}

/** Grava e devolve o id (E-NNN). */
export function evidenciaDeTeste(files: { findings: string; locks: string }, o: OpcoesDaEvidencia = {}): string {
  const veredito = o.veredito ?? 'vazou';
  const passo = (ator: string, conta: string, status: number, corpo: unknown, observado: string) => ({
    ator,
    conta,
    pedido: { via: 'http', metodo: 'GET', endereco: '/api/notas/n-1' },
    resposta: { status, corpo },
    observado,
  });
  const e = gravarEvidencia(dirname(files.findings), files.locks, {
    parte: o.parte ?? 'GET /api/notas/:id',
    prova: 'leitura',
    veredito,
    ...(o.semControle ? {} : { controle: passo('aluno', 'aluno-a@teste.example', 200, { id: 'n-1', nota: 9, obs: 'MARCA-A' }, 'A conta A vê a própria nota.') }),
    tentativa:
      veredito === 'vazou'
        ? passo('aluno', 'aluno-b@teste.example', 200, o.corpo ?? { id: 'n-1', nota: 9, obs: 'MARCA-A' }, 'A conta B recebeu a nota da conta A, com a marca.')
        : passo('aluno', 'aluno-b@teste.example', 404, o.corpo ?? { erro: 'não encontrado' }, 'A conta B foi recusada.'),
    conclusao: veredito === 'vazou' ? 'Um aluno lê a nota de outro aluno.' : 'A conta B não lê mais a nota da conta A; a conta A ainda lê.',
    ...(o.achado ? { achado: o.achado } : {}),
  });
  return e.id;
}

/** Uma história do git montada num processo só (fast-import). */
export class Historia {
  private t = '';
  private n = 0;
  private data = 1_780_000_000;
  readonly raiz: string;
  private sha = new Map<string, string>();
  constructor() {
    const base = mkdtempSync(join(tmpdir(), 'ronda-historia-'));
    this.raiz = join(base, 'sistema');
    mkdirSync(this.raiz);
    execFileSync('git', ['-C', this.raiz, 'init', '--quiet', '-b', 'main']);
  }
  /** Um commit na branch: devolve a marca. `arquivos` é caminho → texto. */
  commit(branch: string, de: number | undefined, arquivos: Record<string, string>): number {
    this.n++;
    this.data += 60;
    const corpo = Object.entries(arquivos)
      .map(([c, texto]) => `M 100644 inline ${c}\ndata ${Buffer.byteLength(texto)}\n${texto}\n`)
      .join('');
    this.t += `commit refs/heads/${branch}\nmark :${this.n}\ncommitter Teste <teste@exemplo.test> ${this.data} +0000\ndata 5\nmuda\n${de ? `from :${de}\n` : ''}${corpo}\n`;
    return this.n;
  }
  /** Grava a história e tira a main para a pasta. */
  gravar(): void {
    const marcas = join(this.raiz, '..', 'marcas.txt');
    execFileSync('git', ['-C', this.raiz, 'fast-import', '--quiet', `--import-marks-if-exists=${marcas}`, `--export-marks=${marcas}`], { input: this.t, stdio: ['pipe', 'pipe', 'pipe'] });
    this.t = '';
    for (const l of readFileSync(marcas, 'utf8').trim().split(/\r?\n/)) {
      const [m, s] = l.split(' ') as [string, string];
      this.sha.set(m, s);
    }
    execFileSync('git', ['-C', this.raiz, 'checkout', '--quiet', '-f', 'main']);
  }
  /** Troca a pasta de trabalho para a branch. */
  tirar(branch: string): void {
    execFileSync('git', ['-C', this.raiz, 'checkout', '--quiet', '-f', branch]);
  }
  de(marca: number): string {
    return this.sha.get(`:${marca}`)!;
  }
  /** O que o git daqui sabe do remoto: origin/main aponta para o commit. */
  noAr(marca: number): void {
    execFileSync('git', ['-C', this.raiz, 'update-ref', 'refs/remotes/origin/main', this.de(marca)]);
  }
}
