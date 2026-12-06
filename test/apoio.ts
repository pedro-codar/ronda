// Apoio dos testes: grava uma evidência de leitura (o controle e a tentativa) ao lado de achados.json.
import { dirname } from 'node:path';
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
