// A Edge confere quem chama? A chave de serviço passa por cima do RLS; ela só é pista quando a Edge lê ou grava
// sem antes conferir quem pediu. Conferir é: perguntar ao Auth (getUser, getClaims), validar o JWT (jose, djwt),
// validar a assinatura do webhook, ou comparar um cabeçalho (ou o ?token=) com um segredo do ambiente. Vale o
// código da Edge e o que ela importa por caminho relativo (o ../_shared/, onde a guarda costuma morar).
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';

const IMPORT_RELATIVO = /(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g;

/** Pergunta ao Auth, valida o JWT ou a assinatura do webhook. */
const CONFERE = [
  /\bauth\s*\.\s*getUser\s*\(/,
  /\bauth\s*\.\s*getClaims\s*\(/,
  /\bjwtVerify\s*\(/,
  /\bconstructEvent(?:Async)?\s*\(/,
  /\btimingSafeEqual\s*\(/,
  /\bcrypto\s*\.\s*subtle\s*\.\s*verify\s*\(/,
];
const DJWT = /from\s*['"][^'"]*djwt[^'"]*['"]/;
const WEBHOOK = /\bnew\s+Webhook\s*\(/;

/** Variável do ambiente que é segredo (o que um cabeçalho pode trazer para provar quem chama). */
const NOME_DE_SEGREDO = /SECRET|TOKEN|SERVICE_ROLE|API_KEY/;
const LE_SEGREDO = /Deno\s*\.\s*env\s*\.\s*get\(\s*['"`]([A-Za-z0-9_]+)['"`]\s*\)|process\s*\.\s*env\s*\.\s*([A-Za-z0-9_]+)/g;
const ATRIBUICAO = /\b(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?::\s*[^=]+)?=\s*([^;\n]+)/g;
const COMPARA = /[!=]==?/;
const COMPARA_COM_NADA = /[!=]==?\s*(?:undefined|null|''|""|``)\s*(?:[)&|;]|$)|(?:undefined|null|''|""|``)\s*[!=]==?/;

/** O texto da Edge e do que ela importa por caminho relativo, sem sair de supabase/functions. */
function textosDaEdge(raiz: string, arquivos: readonly string[]): string[] {
  const base = resolve(raiz, 'supabase', 'functions') + sep;
  const vistos = new Set<string>();
  const textos: string[] = [];
  const visitar = (arq: string) => {
    const candidatos = [arq, `${arq}.ts`, `${arq}.js`, join(arq, 'index.ts')];
    const achado = candidatos.find((c) => existsSync(c) && statSync(c).isFile());
    if (!achado || vistos.has(achado) || !achado.startsWith(base)) return;
    vistos.add(achado);
    let texto: string;
    try {
      texto = readFileSync(achado, 'utf8');
    } catch {
      return;
    }
    textos.push(texto);
    for (const m of texto.matchAll(IMPORT_RELATIVO)) visitar(resolve(dirname(achado), m[1]!));
  };
  for (const a of arquivos) visitar(resolve(raiz, a));
  return textos;
}

/** O texto compara um cabeçalho (ou a query) do pedido com um segredo do ambiente? */
export function comparaComSegredo(texto: string): boolean {
  // O pedido traz a prova: num cabeçalho ou na query (?token=).
  if (!/headers\s*\.\s*get\s*\(|headers\s*\[|searchParams\s*\.\s*get\s*\(/i.test(texto)) return false;
  const doSegredo = (expr: string, nomes: ReadonlySet<string>) =>
    [...expr.matchAll(LE_SEGREDO)].some((m) => NOME_DE_SEGREDO.test((m[1] ?? m[2])!)) || [...nomes].some((n) => new RegExp(`(?<![A-Za-z0-9_$.])${n.replace(/\$/g, '\\$')}(?![A-Za-z0-9_$])`).test(expr));
  // As variáveis que guardam o segredo, direto ou montado dele (`Bearer ${segredo}`).
  const nomes = new Set<string>();
  for (let mudou = true; mudou; ) {
    mudou = false;
    for (const m of texto.matchAll(ATRIBUICAO)) {
      if (!nomes.has(m[1]!) && doSegredo(m[2]!, nomes)) {
        nomes.add(m[1]!);
        mudou = true;
      }
    }
  }
  return texto.split(/\r?\n/).some((linha) => COMPARA.test(linha) && !COMPARA_COM_NADA.test(linha) && doSegredo(linha, nomes));
}

/** A Edge (ou o que ela importa) confere quem chama antes de ler ou gravar? */
export function confereQuemChama(raiz: string, arquivos: readonly string[]): boolean {
  const textos = textosDaEdge(raiz, arquivos);
  return textos.some(
    (t) => CONFERE.some((re) => re.test(t)) || (DJWT.test(t) && /\bverify\s*\(/.test(t)) || (WEBHOOK.test(t) && /\.\s*verify\s*\(/.test(t)) || comparaComSegredo(t),
  );
}
