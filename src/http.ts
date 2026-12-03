// HTTP para a API local do Supabase (o Kong do projeto). A URL final de toda requisição passa pela trava.
import { assertLocalUrl } from './guard.ts';

export interface ApiRequest {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  /** Caminho mais query, ex.: "/rest/v1/tarefas?select=id". */
  path: string;
  apiKey: string;
  /** JWT do Authorization. Sem ele, vai a própria apiKey (como o app chama sem login). */
  token?: string;
  body?: unknown;
  /** Corpo binário (o --arquivo), mandado como está, com o content-type dos headers. */
  rawBody?: Uint8Array;
  /** Headers extras, ex.: Prefer: count=exact. */
  headers?: Record<string, string>;
  /** Formulário multipart (o --campo): cada campo é texto ou um arquivo. O content-type (com o boundary) é do fetch. */
  form?: CampoDoFormulario[];
  /** O Authorization inteiro (o próprio, declarado no cenário), no lugar do "Bearer <token>". */
  authorization?: string;
}

export type CampoDoFormulario = { nome: string; valor: string } | { nome: string; arquivo: { nome: string; tipo: string; dados: Uint8Array } };

export interface ApiResponse {
  status: number;
  text: string;
  headers: Headers;
}

export function requestUrl(apiUrl: URL, path: string): URL {
  if (!path.startsWith('/')) throw new Error(`caminho da API precisa começar com "/": ${path}`);
  const url = new URL(apiUrl.origin + path);
  // Confere de novo a URL final: quem decide para onde a requisição vai é a trava, não a concatenação.
  assertLocalUrl(url.href, 'requisição');
  return url;
}

export async function apiRequest(apiUrl: URL, req: ApiRequest): Promise<ApiResponse> {
  const headers: Record<string, string> = {
    ...req.headers,
    apikey: req.apiKey,
    authorization: req.authorization ?? `Bearer ${req.token ?? req.apiKey}`,
  };
  let body: string | Uint8Array<ArrayBuffer> | FormData | undefined;
  if (req.form !== undefined) {
    const form = new FormData();
    for (const c of req.form) {
      if ('arquivo' in c) form.append(c.nome, new Blob([new Uint8Array(c.arquivo.dados)], { type: c.arquivo.tipo }), c.arquivo.nome);
      else form.append(c.nome, c.valor);
    }
    delete headers['content-type'];
    body = form;
  } else if (req.rawBody !== undefined) {
    headers['content-type'] ??= 'application/octet-stream';
    body = new Uint8Array(req.rawBody);
  } else if (req.body !== undefined) {
    headers['content-type'] ??= 'application/json';
    body = JSON.stringify(req.body);
  }
  const res = await fetch(requestUrl(apiUrl, req.path), {
    method: req.method,
    headers,
    body,
    // Nunca seguir redirecionamento: ele poderia apontar para fora da máquina.
    redirect: 'manual',
    signal: AbortSignal.timeout(15_000),
  });
  return { status: res.status, text: await res.text(), headers: res.headers };
}

/** O Auth recusou o login (a mensagem traz o HTTP e o começo da resposta). */
export class LoginError extends Error {
  override name = 'LoginError';
}

/** Faz login com e-mail e senha (password grant do Auth) e devolve a sessão. */
export async function loginSession(
  apiUrl: URL,
  apiKey: string,
  email: string,
  password: string,
): Promise<{ access_token: string; expires_at?: number }> {
  const res = await apiRequest(apiUrl, {
    method: 'POST',
    path: '/auth/v1/token?grant_type=password',
    apiKey,
    body: { email, password },
  });
  if (res.status !== 200) throw new LoginError(`login de ${email} falhou: HTTP ${res.status} ${res.text.slice(0, 200)}`);
  const session = JSON.parse(res.text) as { access_token?: string; expires_at?: number };
  if (!session.access_token) throw new Error(`login de ${email} não devolveu access_token`);
  return session as { access_token: string; expires_at?: number };
}
