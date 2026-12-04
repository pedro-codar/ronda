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

// ---------------------------------------------------------------------------------------------------------
// O modo rápido: a leitura sem login do próprio projeto da pessoa.
//
// É a ÚNICA porta para fora da máquina. Ela aceita um host só, o do projeto que o repositório declara (e que a
// pessoa aprovou), só com a chave pública, e só pedidos de leitura: GET em tabelas, views e funções (o PostgREST
// só aceita GET em função STABLE ou IMMUTABLE, e o Ronda ainda confere que o repositório a mostra assim) e a
// listagem de um bucket do Storage. Nenhuma escrita, nenhum cadastro, nenhum login, nenhuma Edge.

/** O projeto hospedado que o repositório declara: a origem (https://<ref>.supabase.co) e o host. */
export interface ProjetoDeFora {
  origem: string;
  host: string;
}

/**
 * Confere a URL do projeto declarado: https (http só quando é desta máquina, o ensaio local), sem usuário,
 * senha, caminho ou query. Devolve a origem e o host que a trava de fora aceita.
 */
export function projetoDeFora(raw: string, label = 'URL do projeto'): ProjetoDeFora {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new NotLocalError(`${label}: URL inválida.`);
  }
  const local = isLoopbackHost(url.hostname);
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) {
    throw new NotLocalError(`${label}: o projeto de fora só com https.`);
  }
  if (url.username || url.password) throw new NotLocalError(`${label}: URL com usuário ou senha não é aceita.`);
  if ((url.pathname !== '/' && url.pathname !== '') || url.search || url.hash) {
    throw new NotLocalError(`${label}: use só a origem do projeto (https://<projeto>.supabase.co), sem caminho.`);
  }
  if (!url.hostname || url.hostname.includes(',')) throw new NotLocalError(`${label}: URL sem host.`);
  return { origem: url.origin, host: url.host.toLowerCase() };
}

/** O tipo da chave pública: o JWT do papel anon (o formato antigo) ou a chave publishable (sb_publishable_). */
export type ChavePublica = 'anon' | 'publishable';

/**
 * Confere que a chave é a PÚBLICA do Supabase, a que vai no site de qualquer visitante. Recusa a chave secreta
 * (sb_secret_), a service_role e todo JWT cujo papel não é anon. A mensagem nunca repete a chave.
 */
export function checarChavePublica(valor: string, nome = 'a chave'): ChavePublica {
  const v = valor.trim();
  if (!v || /\s/.test(v)) throw new RefusedError(`${nome} está vazia ou tem espaço.`);
  if (/^sb_secret_/i.test(v)) throw new RefusedError(`${nome} é a chave SECRETA do Supabase: o Ronda nunca a usa (e ela não devia estar no repositório).`);
  if (/^sb_publishable_[A-Za-z0-9_-]+$/.test(v)) return 'publishable';
  const jwt = payloadDoJwt(v);
  if (!jwt) throw new RefusedError(`${nome} não é uma chave do Supabase (nem sb_publishable_, nem JWT).`);
  if (jwt.role === 'anon') return 'anon';
  throw new RefusedError(
    typeof jwt.role === 'string' && PAPEIS_DE_SERVICO.has(jwt.role)
      ? `${nome} é a ${jwt.role}: passa por cima de todo RLS, e o Ronda nunca a usa (e ela não devia estar no repositório).`
      : `${nome} é um JWT do papel "${String(jwt.role)}", não a chave pública (anon).`,
  );
}

/** O que a trava de fora deixa ler, além das tabelas e views: as funções de leitura e os buckets do repositório. */
export interface LeiturasPermitidas {
  /** Funções que o repositório mostra como STABLE ou IMMUTABLE. */
  rpcs: ReadonlySet<string>;
  buckets: ReadonlySet<string>;
}

const IDENT = '[A-Za-z_][A-Za-z0-9_$]*';
const CAMINHO_DE_TABELA = new RegExp(`^/rest/v1/(${IDENT})$`);
const CAMINHO_DE_RPC = new RegExp(`^/rest/v1/rpc/(${IDENT})$`);
const CAMINHO_DE_LISTA = /^\/storage\/v1\/object\/list\/([A-Za-z0-9_.-]+)$/;
/** Parâmetros de leitura do PostgREST que o Ronda usa. Qualquer outro é recusado. */
const QUERY_DE_LEITURA = new Set(['select', 'limit']);

/**
 * A trava de fora. Recusa (NotLocalError) tudo o que não é: o host declarado, GET em /rest/v1/ (a lista do
 * que a API expõe), em /rest/v1/<tabela ou view>, em /rest/v1/rpc/<função de leitura> e em /storage/v1/bucket,
 * ou POST em /storage/v1/object/list/<bucket do repositório>. Devolve a URL final.
 */
export function assertPedidoDeFora(raw: string, metodo: string, projeto: ProjetoDeFora, permitidas: LeiturasPermitidas): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new NotLocalError('pedido de fora: URL inválida.');
  }
  if (url.origin !== projeto.origem || url.host.toLowerCase() !== projeto.host) {
    throw new NotLocalError(`pedido de fora: o host "${url.hostname}" não é o do projeto declarado. O modo rápido só lê o próprio projeto.`);
  }
  if (url.username || url.password || url.hash) throw new NotLocalError('pedido de fora: URL com usuário, senha ou âncora.');
  const m = metodo.toUpperCase();
  const caminho = url.pathname;
  for (const chave of url.searchParams.keys()) {
    if (!QUERY_DE_LEITURA.has(chave)) throw new NotLocalError(`pedido de fora: o parâmetro "${chave}" não é de leitura simples.`);
  }
  if (m === 'GET') {
    if (caminho === '/rest/v1/' || caminho === '/storage/v1/bucket') return url;
    const rpc = CAMINHO_DE_RPC.exec(caminho);
    if (rpc) {
      if (!permitidas.rpcs.has(rpc[1]!)) throw new NotLocalError(`pedido de fora: a função ${rpc[1]} não é de leitura (STABLE ou IMMUTABLE) no repositório.`);
      return url;
    }
    if (CAMINHO_DE_TABELA.test(caminho)) return url;
    throw new NotLocalError(`pedido de fora: o caminho ${caminho} não é de leitura de tabela, view, função ou Storage.`);
  }
  if (m === 'POST') {
    const lista = CAMINHO_DE_LISTA.exec(caminho);
    if (lista && permitidas.buckets.has(lista[1]!) && !url.search) return url;
    throw new NotLocalError(`pedido de fora: POST só na listagem de um bucket do repositório, e ${caminho} não é.`);
  }
  throw new NotLocalError(`pedido de fora: o método ${m} não é aceito. O modo rápido só lê.`);
}
