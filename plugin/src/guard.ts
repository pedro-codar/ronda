// O mínimo de boa-fé que o código garante, em qualquer caminho que o Claude escolha:
//
//   Nenhum segredo e nenhum dado de gente de verdade é gravado: todo texto que vai para os arquivos do Ronda
//   (a prova de um achado, o aprendizado, a nota de uma parte) passa por `mascarar`.
//
// O resto (só o sistema da própria pessoa, só com contas que o Claude criou, nada que apague) é princípio da
// instrução: o Claude decide o caminho, e a trava não tenta adivinhar a stack de ninguém.

/** Uma trava do Ronda recusou o pedido. Sai com o código 3. */
export class RefusedError extends Error {
  override name = 'RefusedError';
}

export const JWT = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+/g;
/** Chaves com prefixo conhecido: sb_publishable_/sb_secret_, sk_live_/sk_test_/pk_/rk_, ghp_/github_pat_, xox?-, AKIA. */
export const CHAVE = /\b(?:sb_(?:publishable|secret)_[A-Za-z0-9_-]{8,}|(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{8,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,})/g;
export const BEARER = /\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{12,}/gi;
/** Token solto, sem rótulo que o denuncie: 32 caracteres ou mais, com letra e número misturados (hex, base64url). */
export const SEGREDO_SOLTO = /(?<![A-Za-z0-9_/-])(?=[A-Za-z0-9_-]{32,})(?=[A-Za-z_-]*\d)(?=[\d_-]*[A-Za-z])[A-Za-z0-9_-]{32,}(?![A-Za-z0-9_/-])/g;
const CAMPO_SECRETO = /("?(?:access_token|refresh_token|id_token|token|api_?key|apikey|secret|client_secret|password|senha|passwd|pwd|authorization|cookie|session)"?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;&"'}]+)/gi;
const PARAM_SECRETO = /([?&#](?:access_token|refresh_token|token|token_hash|api_?key|apikey|key|secret|password|senha|code)=)[^&#\s"'<>]+/gi;
/** A chave privada inteira; a que veio cortada (sem a linha do fim) apaga até o fim do texto. */
export const CHAVE_PRIVADA = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g;
/** O usuário e a senha dentro de um endereço (postgres://usuario:senha@servidor): a senha sai. */
export const SENHA_NO_ENDERECO = /(\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]*:)[^\s/@]+@/gi;
/** A variável de ambiente com nome de segredo (DB_PASS=, STRIPE_KEY=, AWS_SECRET_ACCESS_KEY=): o valor sai. */
const VARIAVEL_SECRETA = /(\b[A-Z][A-Z0-9_]*(?:PASS|PASSWORD|PWD|SECRET|TOKEN|KEY)\s*=\s*)("[^"]*"|'[^']*'|[^\s,;&"'}]+)/g;
/** E-mail de gente: o das contas de teste (domínio de teste) fica, para a prova se entender. */
const EMAIL = /\b[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g;
export const DOMINIO_DE_TESTE = /(^|\.)(test|example|exemplo|invalid|localhost|example\.com|example\.org|example\.net)$/i;
/** 11 dígitos ou mais seguidos (com ponto, traço ou espaço no meio): documento, telefone, cartão. */
export const NUMERO_LONGO = /(?:\(\d{2,3}\)\s?|\b)\d(?:[\d .-]{7,}\d)\b/g;

/** Tira do texto todo segredo (token, chave, senha, cookie) e todo dado de gente (e-mail que não é de teste, documento). */
export function mascarar(texto: string): string {
  return texto
    .replace(CHAVE_PRIVADA, '<chave privada apagada>')
    .replace(JWT, '<token apagado>')
    .replace(CHAVE, '<chave apagada>')
    .replace(BEARER, '$1 <apagado>')
    .replace(SEGREDO_SOLTO, '<token apagado>')
    .replace(SENHA_NO_ENDERECO, '$1<apagado>@')
    .replace(VARIAVEL_SECRETA, '$1<apagado>')
    .replace(PARAM_SECRETO, '$1<apagado>')
    .replace(CAMPO_SECRETO, '$1<apagado>')
    .replace(EMAIL, (m, dominio: string) => (DOMINIO_DE_TESTE.test(dominio) ? m : '<e-mail apagado>'))
    .replace(NUMERO_LONGO, (m) => (m.replace(/\D/g, '').length >= 11 ? '<número apagado>' : m));
}
