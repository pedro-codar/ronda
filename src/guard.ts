// A trava de só-local: o Ronda só conversa com esta máquina.
// Toda URL que o Ronda usa passa por assertLocalUrl antes de qualquer conexão ser aberta.

export class NotLocalError extends Error {
  override name = 'NotLocalError';
}

/** Uma trava do Ronda recusou o pedido (caminho com URL, escrita sem filtro...). Sai como "Recusado". */
export class RefusedError extends Error {
  override name = 'RefusedError';
}

// ws: e wss: são o WebSocket do Realtime (o `canal`), com a mesma conferência do host.
const ALLOWED_PROTOCOLS = new Set(['http:', 'https:', 'ws:', 'wss:', 'postgres:', 'postgresql:']);

// 127.0.0.0/8, escrito em decimal com pontos. Outras grafias (0x7f.1, 2130706433) são recusadas de
// propósito: em URLs postgres:// o Node não as normaliza.
const LOOPBACK_V4 = /^127(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

// O libpq e o node-postgres também aceitam o host na query string (postgresql:///db?host=fora.exemplo),
// o que passaria por cima da checagem do hostname.
const HOST_OVERRIDE_PARAMS = ['host', 'hostaddr'];

export function isLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === 'localhost' || h === '[::1]' || LOOPBACK_V4.test(h);
}

/**
 * Interpreta `raw` e lança NotLocalError se ela não apontar para esta máquina. `label` dá nome à
 * configuração nas mensagens de erro; a URL em si nunca é repetida, porque pode levar uma senha.
 */
export function assertLocalUrl(raw: string, label: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new NotLocalError(`${label}: URL inválida.`);
  }
  if (!ALLOWED_PROTOCOLS.has(url.protocol)) {
    throw new NotLocalError(`${label}: protocolo ${url.protocol} não é aceito.`);
  }
  if (url.hostname === '') {
    throw new NotLocalError(`${label}: URL sem host. Escreva o host explicitamente (127.0.0.1).`);
  }
  if (!isLoopbackHost(url.hostname)) {
    throw new NotLocalError(`${label}: o host "${url.hostname}" não é local. O Ronda só roda contra 127.0.0.1.`);
  }
  for (const param of HOST_OVERRIDE_PARAMS) {
    if (url.searchParams.has(param)) {
      throw new NotLocalError(`${label}: o parâmetro "${param}" na URL não é aceito.`);
    }
  }
  return url;
}

/** host:porta para exibir, sem usuário nem senha. */
export function describeTarget(url: URL): string {
  return url.port ? `${url.hostname}:${url.port}` : url.hostname;
}
