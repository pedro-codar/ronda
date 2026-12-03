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

/** Os papéis do Postgres que passam por cima de todo RLS: nunca vão num Authorization próprio. */
const PAPEIS_DE_SERVICO = new Set(['service_role', 'supabase_admin', 'postgres', 'supabase_auth_admin', 'supabase_storage_admin']);

function payloadDoJwt(token: string): Record<string, unknown> | undefined {
  const partes = token.split('.');
  if (partes.length !== 3 || !partes[0]!.startsWith('eyJ')) return undefined;
  try {
    return JSON.parse(Buffer.from(partes[1]!, 'base64url').toString('utf8')) as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

/**
 * O Authorization próprio (token de parceiro, chave de API do projeto) que o cenário declara. Recusa o que não é de
 * teste do local: a service_role (ou qualquer papel que passa por cima do RLS), a chave secreta do Supabase, um JWT
 * de um Supabase de fora (com "ref", ou emitido por um endereço que não é desta máquina) e a chave "live" de um
 * provedor. A mensagem nunca repete o valor. Devolve o valor como veio.
 */
export function checarAutorizacaoPropria(valor: string, nome: string): string {
  const v = valor.trim();
  if (!v || /[\r\n]/.test(v)) throw new RefusedError(`a autorização ${nome} está vazia ou tem quebra de linha.`);
  const token = v.replace(/^[A-Za-z][A-Za-z0-9_-]*\s+/, '');
  if (/\bsb_secret_/i.test(v)) throw new RefusedError(`a autorização ${nome} é a chave secreta do Supabase: o Ronda não usa a chave de serviço.`);
  if (/\bsb_publishable_/i.test(v)) throw new RefusedError(`a autorização ${nome} é a chave pública do Supabase: ela é do --como.`);
  if (/(?:^|[^A-Za-z0-9])(?:sk|pk|rk|ak)_live_|(?:^|[_-])live[_-][A-Za-z0-9]{8,}/i.test(token)) {
    throw new RefusedError(`a autorização ${nome} parece chave de produção ("live") de um provedor: no local, só a de teste.`);
  }
  const jwt = payloadDoJwt(token);
  if (jwt) {
    if (typeof jwt.role === 'string' && PAPEIS_DE_SERVICO.has(jwt.role)) {
      throw new RefusedError(`a autorização ${nome} é um JWT com o papel ${jwt.role}: passa por cima de todo RLS, e o Ronda não o usa.`);
    }
    if (typeof jwt.ref === 'string') throw new RefusedError(`a autorização ${nome} é um JWT de um projeto Supabase de fora ("ref"): chave de produção não entra no Ronda.`);
    if (typeof jwt.iss === 'string' && /^https?:\/\//i.test(jwt.iss)) {
      let host = '';
      try {
        host = new URL(jwt.iss).hostname;
      } catch {
        // iss que não é endereço: não diz de onde veio
      }
      if (host && !isLoopbackHost(host) && !/^(kong|host\.docker\.internal)$/i.test(host)) {
        throw new RefusedError(`a autorização ${nome} é um JWT emitido fora desta máquina (${host}): chave de produção não entra no Ronda.`);
      }
    }
  }
  return v;
}
