// O mínimo de boa-fé que o código garante, em qualquer caminho que o Claude escolha:
//
//   1. Nenhum segredo e nenhum dado de gente de verdade é gravado: todo texto que vai para os arquivos do Ronda
//      (a prova de um achado, o aprendizado, a nota de uma parte) passa por `mascarar`.
//   2. A proposta que pode sair do computador é anônima: `problemasDeAnonimato` recusa código, URL, e-mail, nome de
//      tabela, de rota, de área ou de ator do projeto e qualquer coisa que pareça dado.
//
// O resto (só o sistema da própria pessoa, só com contas que o Claude criou, nada que apague) é princípio da
// instrução: o Claude decide o caminho, e a trava não tenta adivinhar a stack de ninguém.

/** Uma trava do Ronda recusou o pedido. Sai com o código 3. */
export class RefusedError extends Error {
  override name = 'RefusedError';
}

const JWT = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+/g;
/** Chaves com prefixo conhecido: sb_publishable_/sb_secret_, sk_live_/sk_test_/pk_/rk_, ghp_/github_pat_, xox?-, AKIA. */
const CHAVE = /\b(?:sb_(?:publishable|secret)_[A-Za-z0-9_-]{8,}|(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{8,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,})/g;
const BEARER = /\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{12,}/gi;
/** Token solto, sem rótulo que o denuncie: 32 caracteres ou mais, com letra e número misturados (hex, base64url). */
const SEGREDO_SOLTO = /(?<![A-Za-z0-9_/-])(?=[A-Za-z0-9_-]{32,})(?=[A-Za-z_-]*\d)(?=[\d_-]*[A-Za-z])[A-Za-z0-9_-]{32,}(?![A-Za-z0-9_/-])/g;
const CAMPO_SECRETO = /("?(?:access_token|refresh_token|id_token|token|api_?key|apikey|secret|client_secret|password|senha|passwd|authorization|cookie|session)"?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;&"'}]+)/gi;
const PARAM_SECRETO = /([?&#](?:access_token|refresh_token|token|token_hash|api_?key|apikey|key|secret|password|senha|code)=)[^&#\s"'<>]+/gi;
const CHAVE_PRIVADA = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g;
/** E-mail de gente: o das contas de teste (domínio de teste) fica, para a prova se entender. */
const EMAIL = /\b[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g;
const DOMINIO_DE_TESTE = /(^|\.)(test|example|exemplo|invalid|localhost|example\.com|example\.org|example\.net)$/i;
/** 11 dígitos ou mais seguidos (com ponto, traço ou espaço no meio): documento, telefone, cartão. */
const NUMERO_LONGO = /(?:\(\d{2,3}\)\s?|\b)\d(?:[\d .-]{7,}\d)\b/g;

/** Tira do texto todo segredo (token, chave, senha, cookie) e todo dado de gente (e-mail que não é de teste, documento). */
export function mascarar(texto: string): string {
  return texto
    .replace(CHAVE_PRIVADA, '<chave privada apagada>')
    .replace(JWT, '<token apagado>')
    .replace(CHAVE, '<chave apagada>')
    .replace(BEARER, '$1 <apagado>')
    .replace(SEGREDO_SOLTO, '<token apagado>')
    .replace(PARAM_SECRETO, '$1<apagado>')
    .replace(CAMPO_SECRETO, '$1<apagado>')
    .replace(EMAIL, (m, dominio: string) => (DOMINIO_DE_TESTE.test(dominio) ? m : '<e-mail apagado>'))
    .replace(NUMERO_LONGO, (m) => (m.replace(/\D/g, '').length >= 11 ? '<número apagado>' : m));
}

/** O texto ainda carrega um token ou uma chave? */
export function temSegredo(texto: string): boolean {
  return [JWT, CHAVE, CHAVE_PRIVADA].some((re) => new RegExp(re.source).test(texto));
}

// ---------------------------------------------------------------------------------------------------------
// A proposta anônima

const URL = /\b(?:https?|wss?|postgres(?:ql)?|ftp):\/\/\S+|\bwww\.\S+|\b[a-z0-9-]+\.(?:com|net|org|io|app|dev|br|co|cloud|site|xyz)\b/i;
const CODIGO = /`|```|[{};]\s*$|=>|\bfunction\s*\(|\bconst\s+\w|\bimport\s+[\w{]|\brequire\(/m;
const SQL = /\b(?:select\s+[\w*,\s]+\s+from|insert\s+into|update\s+\w+\s+set|delete\s+from|create\s+(?:or\s+replace\s+)?(?:table|function|view|policy|trigger|index)|alter\s+table|grant\s+\w+\s+on)\b/i;
const IDENTIFICADOR = /\b[a-z][a-z0-9]*_[a-z0-9_]+\b|\b[a-z]+[A-Z][A-Za-z0-9]+\b/;
const CAMINHO = /(?:^|\s)\.{0,2}\/?[\w.-]+\/[\w./-]+|\b[\w-]+\.(?:ts|tsx|js|jsx|py|rb|go|php|java|cs|mjs|cjs|mts|cts|vue|svelte|kt|rs|prisma|rules|sql|json|ya?ml|toml|env|html)\b/i;
const ROTA = /\b(?:GET|POST|PUT|PATCH|DELETE)\s+\//;
const DADO = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b|\b\d{6,}\b|@[A-Za-z0-9-]+\./i;

const semAcento = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const escapar = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Por que o texto não pode sair como proposta anônima (lista vazia: pode). `nomes` são os nomes próprios do
 * projeto: das partes (tabelas, rotas, funções), das áreas, dos atores, do sistema. Nomes com menos de 4 letras
 * não contam (pegariam palavras comuns).
 */
export function problemasDeAnonimato(texto: string, nomes: readonly string[]): string[] {
  const out: string[] = [];
  if (URL.test(texto)) out.push('tem um endereço (URL ou domínio): a proposta leva só o conceito.');
  if (/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/.test(texto)) out.push('tem um e-mail.');
  if (CODIGO.test(texto) || SQL.test(texto)) out.push('tem código ou SQL: descreva a ideia em palavras, sem código.');
  if (ROTA.test(texto) || CAMINHO.test(texto)) out.push('tem um caminho de arquivo ou uma rota do sistema.');
  const ident = IDENTIFICADOR.exec(texto);
  if (ident) out.push(`"${ident[0]}" parece o nome de uma tabela, coluna ou função: troque por uma descrição genérica.`);
  if (DADO.test(texto)) out.push('tem algo que parece dado (id, número longo, usuário).');
  if (temSegredo(texto)) out.push('tem um token ou uma chave.');
  const t = semAcento(texto);
  const vistos = new Set<string>();
  for (const nome of nomes) {
    const n = semAcento(nome.trim());
    if (n.length < 4 || vistos.has(n)) continue;
    vistos.add(n);
    if (new RegExp(`(^|[^a-z0-9_])${escapar(n)}($|[^a-z0-9_])`).test(t)) out.push(`cita "${nome.trim()}", um nome deste projeto: troque por uma descrição que sirva a qualquer sistema.`);
  }
  return out;
}
