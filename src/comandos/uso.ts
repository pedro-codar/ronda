/** O comando foi chamado errado (falta opção, valor inválido): sai com o código 2 e a explicação. */
export class UsageError extends Error {
  override name = 'UsageError';
}
