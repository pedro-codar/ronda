// `ronda req`: toda requisição de PROVA passa por aqui. Ele não julga nada; GRAVA a evidência.
//
// No local, tudo é livre: ler, escrever, apagar, repetir, em qualquer tabela, função ou Edge Function. As travas:
//   - caminho, nunca URL: a base é sempre a API local do projeto (a porta do config.toml), conferida pela trava;
//   - quem manda é sem-login ou uma conta do cenário do perfil: nenhuma outra conta loga;
//   - antes de PATCH, PUT ou DELETE numa tabela filtrada por coluna=eq.valor, as linhas que o filtro pega são
//     lidas do banco (só leitura) e vão para a evidência, para dar para desfazer.
//
// A conta nova (o "qualquer um se cadastra"): {{email_novo}} gera um e-mail e uma senha que ninguém usou, e o
// envio que a cadastra a guarda em .ronda/dados/contas-novas.json; `--como nova` manda como ela (e a cadastra,
// se ainda não houver nenhuma). Se o Auth local pedir a confirmação do e-mail, o req a confirma pelo link da
// caixa local e grava isso numa evidência própria. A senha nunca vai para a evidência.
//
// O --arquivo sobe um arquivo como corpo binário (o Storage aceita assim), e a evidência guarda o nome, o
// tamanho, o tipo e o sha256; o conteúdo só se for texto curto. O --campo monta um formulário multipart
// ("nome=valor", ou "nome=@caminho" para um arquivo, com o mesmo resumo na evidência).
//
// O --repetir N manda N envios. Com {{n}} (o número do envio, 1 a N) ou {{email_novo}} (uma conta nova a cada
// envio), cada um leva os valores dele, e a evidência guarda o que foi em cada um: é o que prova a corrida de N
// cadastros contra um teto. Sem essas marcas, os N envios são iguais.
//
// O que sai da máquina (src/servicos-de-fora.ts): se o alvo é uma Edge (ou função do banco, ou gatilho da tabela)
// que chama serviço de fora, um envio passa com aviso; o lote só com a aprovação do dia (`aprovar lote`). Sem
// ela, o req recusa, diz como aprovar e deixa a pendência na caixa. O serviço que o perfil marca como de teste
// passa sem trava.
//
// O --autorizacao <nome> manda o Authorization próprio que o cenário declara (token de parceiro, chave de API do
// projeto), no lugar do login: só com --como sem-login, nunca a chave de produção nem a service_role (a trava de
// guard.ts), e o valor nunca vai para a evidência.
import { createHash } from 'node:crypto';
import { basename, extname } from 'node:path';
import { aprovacaoDoDia, lerAprovacoes, tituloDaPendenciaDoLote, type Aprovacao } from '../aprovacoes.ts';
import { CONTA_NOVA, cadastroJaEntrou, guardarContaNova, lerContasNovas, marcarConfirmacao, gerarContaNova, ultimaContaNova, type ContaNova } from '../contas-novas.ts';
import { esperarLinkDeConfirmacao } from '../correio.ts';
import { withReadOnly } from '../db.ts';
import { guardarEnviado, objetoDoStorage } from '../enviados.ts';
import { ARQUIVO_TEXTO_LIMITE, checkArea, keptHeaders, redact, storedBody, writeEvidence, BODY_LIMIT, type ArquivoEnviado, type Before, type CampoEnviado, type EnvioDoLote, type Evidence } from '../evidencia.ts';
import { checarAutorizacaoPropria, RefusedError } from '../guard.ts';
import { comExclusivo, esperarExclusivo } from '../exclusivo.ts';
import { canariosDeOutrasPistas, pistasNoBanco } from '../pista.ts';
import { apiRequest, type ApiRequest, type ApiResponse, type CampoDoFormulario } from '../http.ts';
import { limiteDoAuthNoProjeto, limiteEmTexto } from '../limites-do-auth.ts';
import { novaPendencia } from '../pendencias.ts';
import { canariosNaResposta, MARCA_DO_ENVIO, marcadoresEm, preencher, valoresDasMarcas, type Cenario } from '../perfil.ts';
import { carregarPerfil, temPerfil, type Perfil } from '../perfil-projeto.ts';
import { servicosDoAlvo, type ServicosDoAlvo } from '../servicos-de-fora.ts';
import { ContaNaoConfirmada, credentialsFor, forgetSession, parseSender, senderName, senderVariable, type Sender } from '../sessoes.ts';
import type { Contexto } from '../contexto.ts';
import { UsageError } from './uso.ts';

export const REQ_METHODS = ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'] as const;
export type ReqMethod = (typeof REQ_METHODS)[number];

/** Teto do --repetir (no local, só para não travar a máquina). */
export const MAX_REPEAT = 500;
/** Quantas linhas de "antes" vão para a evidência. */
export const MAX_BEFORE_ROWS = 200;
/** O maior --arquivo (o limite padrão do Storage local). */
export const MAX_ARQUIVO = 50 * 1024 * 1024;

/** O tipo pelo nome do arquivo, quando não vem um --header 'Content-Type: ...'. */
const TIPOS: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain',
  '.csv': 'text/csv',
  '.json': 'application/json',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.xml': 'application/xml',
  '.zip': 'application/zip',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

export function tipoDoArquivo(nome: string): string {
  return TIPOS[extname(nome).toLowerCase()] ?? 'application/octet-stream';
}

/** O resumo do arquivo para a evidência: nunca o conteúdo inteiro, a não ser texto curto. */
export function resumoDoArquivo(caminho: string, dados: Uint8Array, tipo: string): ArquivoEnviado {
  const resumo: ArquivoEnviado = {
    nome: basename(caminho),
    caminho,
    tipo,
    bytes: dados.byteLength,
    sha256: createHash('sha256').update(dados).digest('hex'),
  };
  if (dados.byteLength <= ARQUIVO_TEXTO_LIMITE) {
    try {
      const texto = new TextDecoder('utf-8', { fatal: true }).decode(dados);
      if (!/[\u0000-\u0008\u000e-\u001f]/.test(texto)) resumo.conteudo = texto;
    } catch {
      // binário: só o resumo
    }
  }
  return resumo;
}

const IDENT = /^[a-z_][a-z0-9_]*$/;
/** Parâmetros de uma escrita no PostgREST que não são filtro. */
const NOT_FILTERS = new Set(['select', 'columns', 'order', 'limit', 'on_conflict']);
/** Os cabeçalhos que são do --como (a chave e o token) ou do destino: não se passam à mão. */
const SENDER_HEADERS = new Set(['apikey', 'authorization', 'host']);

export interface ReqInput {
  area: string;
  como: string;
  method: string;
  path: string;
  body?: unknown;
  /** Cada um "Nome: valor". */
  headers?: string[];
  repetir?: number;
  paralelo?: boolean;
  rotulo?: string;
  /** Esquece o login guardado de quem manda e entra de novo antes de mandar. */
  sessaoNova?: boolean;
  /** O --arquivo: o caminho como foi passado e os bytes. */
  arquivo?: { caminho: string; dados: Uint8Array };
  /** O --campo: "nome=valor" (com marcas), ou um arquivo ("nome=@caminho"). Com eles, o corpo vira formulário multipart. */
  campos?: CampoDoInput[];
  /** O --autorizacao: o nome do Authorization próprio que o cenário declara (no lugar do login). */
  autorizacao?: string;
}

export type CampoDoInput = { nome: string; valor: string } | { nome: string; arquivo: { caminho: string; dados: Uint8Array; tipo?: string } };

/** O que o planReq precisa saber das contas novas (as que existem e como gerar outra) e do ambiente (nos testes, fixos). */
export interface ContasNovasDoPlano {
  novas?: readonly ContaNova[];
  gerar?: () => { email: string; senha: string };
  /** Onde ler a variável do Authorization próprio (padrão: o ambiente do processo). */
  env?: Readonly<Record<string, string | undefined>>;
}

/** Um envio do lote com os valores dele ({{n}}, {{email_novo}}). */
export interface EnvioPlanejado {
  n: number;
  pathSent: string;
  bodySent?: unknown;
  headers: Record<string, string>;
  campos?: CampoEnviado[];
  contaNovaGerada?: { email: string; senha: string };
}

export interface ReqPlan {
  area: string;
  sender: Sender;
  method: ReqMethod;
  path: string;
  body?: unknown;
  pathSent: string;
  bodySent?: unknown;
  headers: Record<string, string>;
  writes: boolean;
  /** Escrita numa tabela com filtros coluna=eq.valor: de onde ler as linhas antes. */
  rowFilter?: { table: string; filters: Array<[string, string]> };
  times: number;
  parallel: boolean;
  rotulo: string;
  sessaoNova?: boolean;
  /** {{email_novo}} no envio: a conta que ele cadastra. */
  contaNovaGerada?: { email: string; senha: string; /** O cadastro reusa uma conta nova gerada noutro envio. */ de?: ContaNova };
  /** A senha de conta nova que entrou no envio ({{senha_nova}} ou --como nova): sai da evidência. */
  senhaNova?: string;
  arquivo?: ArquivoEnviado;
  arquivoDados?: Uint8Array;
  /** O formulário do --campo: como vai para a evidência e como vai ao fetch (com os bytes dos arquivos). */
  campos?: CampoEnviado[];
  formulario?: CampoDoFormulario[];
  /** O Authorization próprio (o nome do cenário e o valor, que nunca vai para a evidência). */
  autorizacao?: { nome: string; valor: string };
  /** Cada envio do lote com os valores dele; sem isso, os N envios são iguais. */
  envios?: EnvioPlanejado[];
  /** O que sai de todo lugar da evidência e da tela: as senhas das contas novas e o Authorization próprio. */
  segredos: Array<[segredo: string, rotulo: string]>;
}

/** O objeto do caminho: a função, a tabela, a Edge Function ou o endpoint do Auth. */
export function targetOf(path: string): string {
  const auth = path.match(/^\/auth\/v1\/([^?#]+)/);
  if (auth) return `auth-${auth[1]}`;
  const m = path.match(/^\/(?:rest\/v1\/(?:rpc\/)?|functions\/v1\/|storage\/v1\/|realtime\/v1\/)([^?#]+)/);
  return m ? decodeURIComponent(m[1]!) : path;
}

/** A requisição escreve? Todo método que não é GET, todo o Auth e toda Edge Function. */
export function requestWrites(method: string, path: string): boolean {
  return method !== 'GET' || /^\/(auth|functions)\/v1\//.test(path);
}

/** O --header: "Nome: valor", sem a chave, o token nem o host (são do --como). */
export function parseHeaders(raw: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const h of raw) {
    const m = /^([A-Za-z0-9-]+)\s*:\s*(.*)$/.exec(h.trim());
    if (!m) throw new UsageError(`--header "${h}": use "Nome: valor".`);
    const name = m[1]!.toLowerCase();
    if (SENDER_HEADERS.has(name)) throw new UsageError(`o cabeçalho ${m[1]} é do --como (a chave e o login): use --como.`);
    out[name] = m[2]!.trim();
  }
  return out;
}

/** Para PATCH, PUT e DELETE numa tabela, filtrada só por "coluna=eq.valor": de onde ler o "antes". */
export function writeFilter(method: ReqMethod, pathSent: string): ReqPlan['rowFilter'] {
  if (!['PATCH', 'PUT', 'DELETE'].includes(method)) return undefined;
  const url = new URL(pathSent, 'http://local');
  const table = url.pathname.match(/^\/rest\/v1\/([^/]+)$/)?.[1];
  if (!table || table === 'rpc' || !IDENT.test(table)) return undefined;
  const filters: Array<[string, string]> = [];
  for (const [key, value] of url.searchParams) {
    if (NOT_FILTERS.has(key)) continue;
    const eq = /^eq\.(.+)$/.exec(value);
    if (!IDENT.test(key) || !eq) return undefined; // filtro que não dá para repetir em SQL simples: sem "antes"
    filters.push([key, eq[1]!]);
  }
  return { table, filters };
}

/** A variável do curl para o Authorization próprio: AUTORIZACAO_<NOME>. */
export const autorizacaoVariable = (nome: string): string => `AUTORIZACAO_${nome.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`;

/** O Authorization próprio declarado no cenário, conferido pela trava. */
export function autorizacaoDoCenario(nome: string, cenario: Cenario, env: Readonly<Record<string, string | undefined>> = process.env): { nome: string; valor: string } {
  const a = cenario.autorizacoes?.[nome.trim()];
  if (!a) {
    const ha = Object.keys(cenario.autorizacoes ?? {});
    throw new UsageError(
      `--autorizacao ${nome}: o cenário (.ronda/cenario.json) não declara essa autorização (${ha.length ? `declaradas: ${ha.join(', ')}` : 'nenhuma declarada'}). ` +
        'O Authorization próprio (token de parceiro, chave de API do projeto) só vai quando o cenário o declara em "autorizacoes".',
    );
  }
  const valor = a.valor ?? (a.variavel ? env[a.variavel] : undefined);
  if (!valor?.trim()) throw new UsageError(`--autorizacao ${a.nome}: a variável ${a.variavel} não está no ambiente.`);
  const conferido = checarAutorizacaoPropria(valor, a.nome);
  const token = conferido.replace(/^[A-Za-z][A-Za-z0-9_-]*\s+/, '');
  if (token.length < 8) throw new UsageError(`--autorizacao ${a.nome}: o token tem menos de 8 caracteres, curto demais para apagar da evidência com segurança.`);
  return { nome: a.nome, valor: conferido };
}

/** Prepara o envio: marcas, caminho, cabeçalhos. Recusa URL no lugar do caminho e marca desconhecida. */
export function planReq(input: ReqInput, cenario: Cenario, contas: ContasNovasDoPlano = {}): ReqPlan {
  const novas = contas.novas ?? [];
  const gerar = contas.gerar ?? gerarContaNova;
  try {
    checkArea(input.area);
  } catch (err) {
    throw new UsageError((err as Error).message);
  }
  const method = input.method.toUpperCase() as ReqMethod;
  if (!REQ_METHODS.includes(method)) throw new UsageError(`método "${input.method}": use ${REQ_METHODS.join(', ')}.`);
  let sender: Sender;
  try {
    sender = parseSender(input.como, cenario, novas);
  } catch (err) {
    throw new UsageError((err as Error).message);
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(input.path) || input.path.startsWith('//') || input.path.startsWith('/\\')) {
    throw new RefusedError('o req recebe o caminho, nunca a URL (ex.: /rest/v1/tarefas?select=*). A base é sempre a API local do projeto.');
  }
  if (!input.path.startsWith('/')) throw new UsageError(`o caminho precisa começar com "/": ${input.path}`);
  const rawHeaders = parseHeaders(input.headers ?? []);
  const segredos: ReqPlan['segredos'] = [];

  let autorizacao: ReqPlan['autorizacao'];
  if (input.autorizacao !== undefined) {
    if (sender.kind !== 'anon') throw new UsageError('--autorizacao vai com --como sem-login: o Authorization próprio entra no lugar do login.');
    autorizacao = autorizacaoDoCenario(input.autorizacao, cenario, contas.env);
    const token = autorizacao.valor.replace(/^[A-Za-z][A-Za-z0-9_-]*\s+/, '');
    segredos.push([autorizacao.valor, `<autorização ${autorizacao.nome} apagada>`]);
    if (token !== autorizacao.valor) segredos.push([token, `<autorização ${autorizacao.nome} apagada>`]);
  }

  const campos = input.campos ?? [];
  if (campos.length) {
    if (input.body !== undefined || input.arquivo) throw new UsageError('o formulário (--campo) vai no lugar do --body e do --arquivo: use um ou outro.');
    if (!['POST', 'PUT', 'PATCH'].includes(method)) throw new UsageError('--campo vai com POST, PUT ou PATCH.');
    if (rawHeaders['content-type']) throw new UsageError('com --campo, o content-type (multipart, com o boundary) é montado pelo req: tire o --header Content-Type.');
    for (const c of campos) {
      if (!c.nome.trim()) throw new UsageError('--campo sem nome: use "nome=valor" ou "nome=@caminho".');
      if ('arquivo' in c && c.arquivo.dados.byteLength > MAX_ARQUIVO) throw new UsageError(`--campo ${c.nome}: ${c.arquivo.dados.byteLength} bytes passa do limite de ${MAX_ARQUIVO}.`);
    }
  }
  const textosDosCampos = campos.map((c) => ('valor' in c ? c.valor : ''));

  let times = 1;
  if (input.repetir !== undefined) {
    if (!Number.isInteger(input.repetir) || input.repetir < 2 || input.repetir > MAX_REPEAT) throw new UsageError(`--repetir vai de 2 a ${MAX_REPEAT}.`);
    times = input.repetir;
  }
  if (input.paralelo && times === 1) throw new UsageError('--paralelo precisa de --repetir N.');

  const valores: Record<string, string> = { ...valoresDasMarcas(cenario), [MARCA_DO_ENVIO]: '1' };
  const usados = marcadoresEm([input.path, input.body, Object.values(rawHeaders), textosDosCampos]);
  // A conta nova: {{email_novo}} gera uma; {{email_nova}} e {{senha_nova}} são dela, ou da que manda, ou da última.
  let contaNovaGerada: ReqPlan['contaNovaGerada'];
  let senhaNova: string | undefined = sender.kind === 'nova' ? sender.conta.senha : undefined;
  const geraConta = usados.includes('email_novo');
  if (geraConta) {
    contaNovaGerada = gerar();
    valores.email_novo = valores.email_nova = contaNovaGerada.email;
    valores.senha_nova = senhaNova = contaNovaGerada.senha;
  } else if (usados.includes('email_nova') || usados.includes('senha_nova')) {
    const base = sender.kind === 'nova' ? sender.conta : [...novas].reverse().find((c) => c.status >= 200 && c.status < 300);
    if (!base) throw new UsageError('ainda não há conta nova: {{email_nova}} e {{senha_nova}} são da última que o req gerou com {{email_novo}}.');
    valores.email_nova = base.email;
    valores.senha_nova = senhaNova = base.senha;
  }
  const desconhecidas = [...new Set(usados.filter((m) => !(m in valores)))];
  if (desconhecidas.length) {
    throw new UsageError(
      `marca desconhecida: ${desconhecidas.map((m) => `{{${m}}}`).join(', ')}. As marcas são as do cenário (.ronda/cenario.json), email_<conta>, ` +
        'as da conta nova (email_novo, email_nova, senha_nova) e {{n}}, o número do envio no --repetir.',
    );
  }
  let arquivo: ArquivoEnviado | undefined;
  if (input.arquivo) {
    if (input.body !== undefined) throw new UsageError('use --body ou --arquivo, não os dois.');
    if (!['POST', 'PUT', 'PATCH'].includes(method)) throw new UsageError('--arquivo vai com POST, PUT ou PATCH (subir ou trocar o arquivo).');
    if (input.arquivo.dados.byteLength > MAX_ARQUIVO) throw new UsageError(`--arquivo: ${input.arquivo.dados.byteLength} bytes passa do limite de ${MAX_ARQUIVO}.`);
    rawHeaders['content-type'] ??= tipoDoArquivo(input.arquivo.caminho);
    arquivo = resumoDoArquivo(input.arquivo.caminho, input.arquivo.dados, rawHeaders['content-type']);
  }
  // Os arquivos do formulário: o resumo vai para a evidência, os bytes ao fetch.
  const arquivosDoForm = new Map<string, { resumo: ArquivoEnviado; dados: Uint8Array; nome: string; tipo: string }>();
  campos.forEach((c, i) => {
    if (!('arquivo' in c)) return;
    const tipo = c.arquivo.tipo ?? tipoDoArquivo(c.arquivo.caminho);
    arquivosDoForm.set(String(i), { resumo: resumoDoArquivo(c.arquivo.caminho, c.arquivo.dados, tipo), dados: c.arquivo.dados, nome: basename(c.arquivo.caminho), tipo });
  });

  /** Um envio com os valores dados: o caminho, o corpo, os cabeçalhos e os campos já preenchidos. */
  const montar = (v: Record<string, string>) => {
    const url = new URL(preencher(input.path, v), 'http://127.0.0.1');
    return {
      pathSent: url.pathname + url.search,
      ...(input.body !== undefined ? { bodySent: preencher(input.body, v) } : {}),
      headers: preencher(rawHeaders, v),
      ...(campos.length
        ? {
            campos: campos.map((c, i): CampoEnviado => ('valor' in c ? { nome: c.nome, valor: preencher(c.valor, v) } : { nome: c.nome, arquivo: arquivosDoForm.get(String(i))!.resumo })),
          }
        : {}),
    };
  };
  const primeiro = montar(valores);
  const { pathSent, bodySent } = primeiro;
  // O cadastro com o e-mail de uma conta nova gerada noutro envio (o convite): passa a ser uma conta nova que
  // entra, mas o e-mail não é do atacante, e o req nunca o confirma pela caixa.
  if (!contaNovaGerada && method === 'POST' && /^\/auth\/v1\/signup(?:[?#]|$)/.test(pathSent) && bodySent && typeof bodySent === 'object') {
    const { email, password } = bodySent as { email?: unknown; password?: unknown };
    const conhecida = typeof email === 'string' ? novas.find((c) => c.email === email.toLowerCase()) : undefined;
    if (conhecida) contaNovaGerada = { email: conhecida.email, senha: typeof password === 'string' ? password : conhecida.senha, de: conhecida };
  }
  if (senhaNova) segredos.push([senhaNova, '<senha apagada>']);

  // O lote com valores novos a cada envio: {{n}} é o número do envio; {{email_novo}}, uma conta nova por envio.
  let envios: EnvioPlanejado[] | undefined;
  if (times > 1 && (usados.includes(MARCA_DO_ENVIO) || geraConta)) {
    envios = [];
    for (let i = 0; i < times; i++) {
      const v: Record<string, string> = { ...valores, [MARCA_DO_ENVIO]: String(i + 1) };
      let conta = i === 0 ? (contaNovaGerada && !contaNovaGerada.de ? { email: contaNovaGerada.email, senha: contaNovaGerada.senha } : undefined) : undefined;
      if (geraConta && i > 0) {
        conta = gerar();
        v.email_novo = v.email_nova = conta.email;
        v.senha_nova = conta.senha;
        segredos.push([conta.senha, '<senha apagada>']);
      }
      envios.push({ n: i + 1, ...montar(v), ...(conta ? { contaNovaGerada: conta } : {}) });
    }
  }

  const formulario: CampoDoFormulario[] | undefined = campos.length
    ? campos.map((c, i): CampoDoFormulario => {
        if ('valor' in c) return { nome: c.nome, valor: (primeiro.campos![i] as { valor: string }).valor };
        const a = arquivosDoForm.get(String(i))!;
        return { nome: c.nome, arquivo: { nome: a.nome, tipo: a.tipo, dados: a.dados } };
      })
    : undefined;
  const rowFilter = writeFilter(method, pathSent);
  return {
    area: input.area,
    sender,
    method,
    path: input.path,
    ...(input.body !== undefined ? { body: input.body, bodySent } : {}),
    pathSent,
    headers: primeiro.headers,
    writes: requestWrites(method, pathSent),
    ...(rowFilter ? { rowFilter } : {}),
    times,
    parallel: Boolean(input.paralelo),
    rotulo: input.rotulo?.trim() || `${autorizacao ? `autorização ${autorizacao.nome}` : senderName(sender)} ${method} ${targetOf(pathSent)}`,
    ...(input.sessaoNova ? { sessaoNova: true } : {}),
    ...(contaNovaGerada ? { contaNovaGerada } : {}),
    ...(senhaNova ? { senhaNova } : {}),
    ...(arquivo && input.arquivo ? { arquivo, arquivoDados: input.arquivo.dados } : {}),
    ...(primeiro.campos && formulario ? { campos: primeiro.campos, formulario } : {}),
    ...(autorizacao ? { autorizacao } : {}),
    ...(envios ? { envios } : {}),
    segredos,
  };
}

/** O formulário de um envio do lote: os textos dele, os arquivos de sempre. */
function formularioDo(plan: Pick<ReqPlan, 'formulario'>, envio: EnvioPlanejado | undefined): CampoDoFormulario[] | undefined {
  if (!plan.formulario || !envio?.campos) return plan.formulario;
  return plan.formulario.map((c, i) => {
    const e = envio.campos![i]!;
    return 'arquivo' in c || !('valor' in e) ? c : { nome: c.nome, valor: e.valor };
  });
}

const shellQuote = (s: string) => `'${s.replace(/'/g, `'\''`)}'`;

/** O curl da evidência, com as variáveis no lugar das chaves (ANON_KEY, TOKEN_<CONTA> e AUTORIZACAO_<NOME>, do comando token). */
export function curlOf(
  apiOrigin: string,
  plan: Pick<ReqPlan, 'method' | 'pathSent' | 'bodySent' | 'headers' | 'sender' | 'arquivo'> & Partial<Pick<ReqPlan, 'campos' | 'autorizacao'>>,
): string {
  const parts = ['curl -s -i'];
  if (plan.method !== 'GET') parts.push(`-X ${plan.method}`);
  parts.push(shellQuote(`${apiOrigin}${plan.pathSent}`));
  const auth = plan.autorizacao ? `"Authorization: $${autorizacaoVariable(plan.autorizacao.nome)}"` : `"Authorization: Bearer $${senderVariable(plan.sender)}"`;
  parts.push(`-H "apikey: $ANON_KEY"`, `-H ${auth}`);
  for (const [k, v] of Object.entries(plan.headers)) parts.push(`-H ${shellQuote(`${k}: ${v}`)}`);
  if (plan.campos) {
    for (const c of plan.campos) parts.push(`-F ${shellQuote('valor' in c ? `${c.nome}=${c.valor}` : `${c.nome}=@${c.arquivo.caminho};type=${c.arquivo.tipo}`)}`);
  } else if (plan.arquivo) parts.push(`--data-binary ${shellQuote(`@${plan.arquivo.caminho}`)}`);
  else if (plan.bodySent !== undefined) {
    if (!plan.headers['content-type']) parts.push(`-H 'content-type: application/json'`);
    parts.push(`-d ${shellQuote(JSON.stringify(plan.bodySent))}`);
  }
  return parts.join(' ');
}

const quoteIdent = (name: string) => `"${name}"`;

/** As linhas que a escrita vai pegar, lidas do banco (só leitura), para dar para desfazer. Nunca recusa. */
export async function rowsBefore(dbUrl: URL, filter: NonNullable<ReqPlan['rowFilter']>): Promise<Before> {
  const where = filter.filters.length ? `where ${filter.filters.map(([col], i) => `${quoteIdent(col)}::text = $${i + 1}`).join(' and ')}` : '';
  const sql = `select * from public.${quoteIdent(filter.table)} ${where} limit ${MAX_BEFORE_ROWS + 1}`;
  try {
    const rows = await withReadOnly(dbUrl, async (c) => (await c.query(sql, filter.filters.map(([, v]) => v))).rows);
    return { table: filter.table, rows: rows.slice(0, MAX_BEFORE_ROWS), ...(rows.length > MAX_BEFORE_ROWS ? { cut: true } : {}) };
  } catch (err) {
    return { table: filter.table, rows: [], note: `não deu para ler o "antes" (${(err as Error).message})` };
  }
}

/** O que o `req` mandou e gravou. */
export interface SentReq {
  plan: ReqPlan;
  id: string;
  file: string;
  ev: Omit<Evidence, 'id'>;
  first: ApiResponse;
  /** O que o req mandou antes, sozinho, para este envio sair: o cadastro e a confirmação da conta nova. */
  antes?: SentReq[];
}

/** Tira os segredos (as senhas das contas novas, o Authorization próprio) de todo lugar da evidência e da tela. */
function semSegredos<T>(value: T, segredos: ReqPlan['segredos']): T {
  if (!segredos.length) return value;
  let texto = JSON.stringify(value);
  // O mais longo primeiro: o "Bearer <token>" antes do <token> sozinho.
  for (const [segredo, rotulo] of [...segredos].sort((a, b) => b[0].length - a[0].length)) {
    texto = texto.split(segredo).join(rotulo);
    const escapado = JSON.stringify(segredo).slice(1, -1);
    if (escapado !== segredo) texto = texto.split(escapado).join(rotulo);
  }
  return JSON.parse(texto) as T;
}

/** Cadastra uma conta nova pelo /auth/v1/signup local, numa evidência própria. */
async function cadastrarContaNova(ctx: Contexto, area: string): Promise<SentReq> {
  return sendReq(ctx, {
    area,
    como: 'sem-login',
    method: 'POST',
    path: '/auth/v1/signup',
    body: { email: '{{email_novo}}', password: '{{senha_nova}}' },
    rotulo: 'cadastro da conta nova',
  });
}

/**
 * A conta nova não entra porque o Auth local pede a confirmação: segue o link que chegou à caixa local (o atacante
 * do cadastro público é dono do e-mail), numa evidência própria. Sem o e-mail, recusa dizendo isso.
 */
async function confirmarContaNova(ctx: Contexto, area: string, conta: ContaNova): Promise<SentReq> {
  if (conta.confirmavel === false) {
    throw new Error(
      `a conta nova ${conta.email} ficou sem confirmar, e o req não a confirma: o e-mail dela veio de outro envio (o convite), ` +
        'não é do atacante. Ela não entra enquanto o Auth local pedir a confirmação: isso já é a resposta do ataque.',
    );
  }
  const link = await esperarLinkDeConfirmacao(ctx.projeto.emailUrl, conta.email);
  if (!link) {
    throw new Error(
      `a conta nova ${conta.email} ficou sem confirmar: o Auth local pede confirmação e o e-mail não chegou à caixa local ` +
        `(${ctx.projeto.emailUrl.host}). Para provar o que a conta sem confirmar faz, use o login dela sem-login com {{email_nova}} e {{senha_nova}} (veja email-sem-confirmacao).`,
    );
  }
  const sent = await sendReq(ctx, { area, como: 'sem-login', method: 'GET', path: link, rotulo: 'confirmação da conta nova pelo e-mail local' });
  const location = sent.first.headers.get('location') ?? '';
  if (sent.first.status >= 400 || /[#?&]error/.test(location)) {
    throw new Error(`a confirmação da conta nova ${conta.email} pelo link da caixa local foi recusada (evidência ${sent.id}, HTTP ${sent.first.status}).`);
  }
  marcarConfirmacao(conta.email, `pelo e-mail local (evidência ${sent.id})`, { file: ctx.dirs.contasNovas, locksDir: ctx.dirs.travas });
  return sent;
}

/** O que a trava do serviço de fora decidiu: o que o alvo alcança e a aprovação que deixou o lote rodar. */
export interface TravaDeFora {
  fora?: ServicosDoAlvo;
  aprovacao?: Aprovacao;
}

/** O perfil do projeto (no laboratório, o do desenvolvimento), ou nada se não houver ou não abrir. */
function perfilDoContexto(ctx: Contexto): Perfil | undefined {
  const dev = ctx.lab?.dev ?? ctx.projeto;
  try {
    return temPerfil(dev) ? carregarPerfil(dev) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A trava do que sai da máquina. Um envio a um alvo que fala com fora passa (o runReq avisa); o lote só com a
 * aprovação do dia para aquele alvo e até N envios. Sem ela: a pendência na caixa e a recusa, dizendo como aprovar.
 */
export async function travaDoServicoDeFora(ctx: Contexto, plan: Pick<ReqPlan, 'method' | 'pathSent' | 'times' | 'parallel' | 'area'>): Promise<TravaDeFora> {
  const fora = await servicosDoAlvo(ctx.projeto, plan.method, plan.pathSent, perfilDoContexto(ctx));
  if (!fora?.deVerdade.length || plan.times === 1) return fora ? { fora } : {};
  const alvo = fora.alvo.nome;
  const aprovacao = aprovacaoDoDia(lerAprovacoes(ctx.dirs.aprovacoes), alvo, plan.times);
  if (aprovacao) return { fora, aprovacao };
  const dev = ctx.lab?.dev ?? ctx.projeto;
  const comando = `aprovar lote ${alvo} --vezes ${plan.times} --por "<quem aprovou>"`;
  const { pendencia, repetida } = novaPendencia(dev.dadosDir, ctx.dirs.travas, {
    tipo: 'decisao',
    titulo: tituloDaPendenciaDoLote(alvo),
    detalhe:
      `O req pediu ${plan.times} envios${plan.parallel ? ' em paralelo' : ''} para ${alvo} (área ${plan.area}), que chama ${fora.deVerdade.join(', ')}. ` +
      'Cada envio pode mandar e-mail, mensagem ou cobrança de verdade com a chave que estiver no ambiente local. ' +
      `Com o sim, a rodada grava a aprovação do dia (${comando}) e refaz o lote.`,
    opcoes: [`sim, até ${plan.times} envios hoje`, 'não: a prova fica sem o lote'],
    padrao: 'o lote não roda; a prova dessa classe fica inconclusiva (ou só com o envio único, que passa com aviso)',
    area: plan.area,
    origem: 'req',
  });
  throw new RefusedError(
    `${plan.times} envios para ${alvo}, que fala com serviço de fora (${fora.deVerdade.join(', ')}): o lote só roda com a aprovação da pessoa, do dia. ` +
      `Pergunte a ela na conversa (o que vai sair e quantas vezes) e grave o sim com: ${comando}. ` +
      `${repetida ? 'A pendência já estava' : 'Ficou a pendência'} ${pendencia.id} na caixa: sem ninguém para perguntar (a rodada automática), siga sem o lote. ` +
      'Um envio só passa, com aviso. Serviço de teste no local (chave de teste, host local) se marca no perfil ("teste" em servicos_de_fora).',
  );
}

/** O corpo sem o que muda a cada envio (ids, datas, os e-mails gerados), para agrupar as respostas do lote. */
export function formaDaResposta(body: string): string {
  return body
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<id>')
    .replace(/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?/g, '<data>')
    .replace(/nova-[a-z0-9]+-[a-f0-9]{6}@nova\.ronda\.test/g, '<e-mail novo>');
}

/**
 * As respostas do lote agrupadas pela forma (status e corpo iguais, fora o id, a data e o e-mail gerado de cada
 * uma), com os envios de cada grupo e o corpo do primeiro: a recusa também é prova.
 */
export function variantesDasRespostas(responses: readonly ApiResponse[], segredos: ReqPlan['segredos'] = []): NonNullable<NonNullable<Evidence['repeat']>['variantes']> {
  const grupos = new Map<string, { status: number; vezes: number; envios: number[]; body: string }>();
  responses.forEach((r, i) => {
    const body = semSegredos(redact(r.text), segredos);
    const chave = `${r.status}\n${formaDaResposta(body)}`;
    const g = grupos.get(chave);
    if (g) {
      g.vezes++;
      g.envios.push(i + 1);
    } else grupos.set(chave, { status: r.status, vezes: 1, envios: [i + 1], body: storedBody(body, MAX_VARIANTE) });
  });
  return [...grupos.values()].slice(0, MAX_VARIANTES);
}

/** Quantas respostas diferentes do lote vão para a evidência, e até quanto de cada uma. */
export const MAX_VARIANTES = 10;
export const MAX_VARIANTE = 2000;

/** Manda e grava a evidência, sem imprimir nada. */
export async function sendReq(ctx: Contexto, input: ReqInput): Promise<SentReq> {
  // Outra pista com o exclusivo (a configuração do Auth, o lote, o conserto): espera ela soltar.
  await esperarExclusivo(ctx.projeto.dadosDir, ctx.pista);
  const cenario = ctx.cenario();
  const { projeto, dirs } = ctx;
  const antes: SentReq[] = [];
  const contasNovas = { file: dirs.contasNovas, locksDir: dirs.travas };
  // --como nova sem conta nova nenhuma: cadastra uma antes, numa evidência própria.
  if (input.como.trim().toLowerCase() === CONTA_NOVA && !ultimaContaNova(lerContasNovas(dirs.contasNovas))) {
    const cadastro = await cadastrarContaNova(ctx, input.area);
    antes.push(cadastro);
    if (cadastro.first.status >= 300) {
      throw new Error(`o cadastro da conta nova foi recusado (evidência ${cadastro.id}, HTTP ${cadastro.first.status}): o projeto deixa se cadastrar pelo /auth/v1/signup?`);
    }
  }
  let plan = planReq(input, cenario, { novas: lerContasNovas(dirs.contasNovas) });
  const trava = await travaDoServicoDeFora(ctx, plan);
  const sessions = { file: dirs.sessoes, locksDir: dirs.travas };
  const before = plan.rowFilter ? await rowsBefore(projeto.dbUrl, plan.rowFilter) : undefined;
  if (plan.sessaoNova && plan.sender.kind !== 'anon') forgetSession(plan.sender.conta.email, sessions);
  const anon = ctx.anon();
  let token: string;
  try {
    ({ token } = await credentialsFor(projeto.apiUrl, anon, plan.sender, cenario.senha, sessions));
  } catch (err) {
    if (!(err instanceof ContaNaoConfirmada) || plan.sender.kind !== 'nova') throw err;
    antes.push(await confirmarContaNova(ctx, input.area, plan.sender.conta));
    plan = planReq(input, cenario, { novas: lerContasNovas(dirs.contasNovas) });
    ({ token } = await credentialsFor(projeto.apiUrl, anon, plan.sender, cenario.senha, sessions));
  }

  const date = new Date().toISOString();
  const pedido = (envio?: EnvioPlanejado): ApiRequest => {
    const form = formularioDo(plan, envio);
    return {
      method: plan.method,
      path: envio?.pathSent ?? plan.pathSent,
      apiKey: anon,
      token,
      headers: envio?.headers ?? plan.headers,
      ...(plan.autorizacao ? { authorization: plan.autorizacao.valor } : {}),
      ...(form ? { form } : plan.arquivoDados ? { rawBody: plan.arquivoDados } : { body: envio ? envio.bodySent : plan.bodySent }),
    };
  };
  const nth = (i: number) => apiRequest(projeto.apiUrl, pedido(plan.envios?.[i]));
  const responses: ApiResponse[] = [];
  const mandar = async () => {
    if (plan.parallel) responses.push(...(await Promise.all(Array.from({ length: plan.times }, (_, i) => nth(i)))));
    else for (let i = 0; i < plan.times; i++) responses.push(await nth(i));
  };
  // O lote é do projeto inteiro: o limite de tentativas do Auth é por endereço, e todas as pistas mandam do mesmo
  // 127.0.0.1. Enquanto ele manda, a pista fica com o exclusivo e as outras esperam.
  if (plan.times > 1) await comExclusivo(ctx.projeto.dadosDir, dirs.travas, ctx.pista, `req --repetir (pista ${ctx.pista})`, mandar);
  else await mandar();
  const first = responses[0]!;

  let repeat: Evidence['repeat'];
  if (plan.times > 1) {
    const statuses = responses.map((r) => r.status);
    const counts: Record<string, number> = {};
    for (const s of statuses) counts[s] = (counts[s] ?? 0) + 1;
    const envios: EnvioDoLote[] | undefined = plan.envios?.map((e, i) => ({
      n: e.n,
      status: responses[i]!.status,
      pathSent: e.pathSent,
      ...(e.bodySent !== undefined ? { bodySent: e.bodySent } : {}),
      ...(Object.keys(e.headers).length ? { headers: e.headers } : {}),
      ...(e.campos ? { campos: e.campos } : {}),
      ...(e.contaNovaGerada ? { contaNova: e.contaNovaGerada.email } : {}),
    }));
    repeat = {
      times: plan.times,
      parallel: plan.parallel,
      statuses,
      counts,
      distinctBodies: new Set(responses.map((r) => redact(r.text))).size,
      ...(envios ? { envios } : {}),
      variantes: variantesDasRespostas(responses, plan.segredos),
    };
  }
  const canarios = canariosNaResposta(cenario, first.text);
  const outrasPistas = canariosDeOutrasPistas(ctx.lab?.dev ?? projeto, ctx.pista, first.text, pistasNoBanco(ctx.projeto.dadosDir));
  let contaNova: Evidence['contaNova'];
  if (plan.contaNovaGerada) contaNova = { email: plan.contaNovaGerada.email, uso: 'cadastrada neste envio' };
  else if (plan.sender.kind === 'nova') contaNova = { email: plan.sender.conta.email, uso: 'mandou', confirmacao: plan.sender.conta.confirmacao };
  const limite = limiteDoAuthNoProjeto(projeto.raiz, plan.pathSent, plan.bodySent);
  const { fora, aprovacao } = trava;
  const ev: Omit<Evidence, 'id'> = semSegredos(
    {
      area: plan.area,
      date,
      como: senderName(plan.sender),
      pista: ctx.pista,
      rotulo: plan.rotulo,
      writes: plan.writes,
      request: {
        method: plan.method,
        path: plan.path,
        ...(plan.body !== undefined ? { body: plan.body } : {}),
        pathSent: plan.pathSent,
        ...(plan.bodySent !== undefined ? { bodySent: plan.bodySent } : {}),
        ...(Object.keys(plan.headers).length ? { headers: plan.headers } : {}),
        ...(plan.arquivo ? { arquivo: plan.arquivo } : {}),
        ...(plan.campos ? { campos: plan.campos } : {}),
        ...(plan.autorizacao ? { autorizacao: plan.autorizacao.nome } : {}),
      },
      ...(fora
        ? {
            servicosDeFora: {
              hosts: fora.hosts,
              ...(fora.deTeste.length ? { deTeste: fora.deTeste } : {}),
              ...(fora.doPerfil.length ? { doPerfil: fora.doPerfil } : {}),
              ...(fora.nota ? { nota: fora.nota } : {}),
            },
          }
        : {}),
      ...(aprovacao ? { aprovacao: { por: aprovacao.por, dia: aprovacao.dia, vezes: aprovacao.vezes } } : {}),
      ...(limite ? { limiteDoAuth: limiteEmTexto(limite) } : {}),
      ...(contaNova ? { contaNova } : {}),
      ...(before ? { before } : {}),
      response: {
        status: first.status,
        headers: keptHeaders(first.headers),
        body: storedBody(first.text),
        bodyLength: first.text.length,
        cut: redact(first.text).length > BODY_LIMIT,
      },
      ...(canarios.length ? { canarios } : {}),
      ...(outrasPistas.length ? { outrasPistas } : {}),
      ...(repeat ? { repeat } : {}),
      curl: curlOf(projeto.apiUrl.origin, plan),
    },
    plan.segredos,
  );
  const { id, file } = writeEvidence(ev, dirs.evidencias, dirs.travas);

  // As contas novas do envio (ou de cada envio do lote), com o status de cada uma.
  const geradas: Array<{ conta: NonNullable<ReqPlan['contaNovaGerada']>; resp: ApiResponse }> = plan.envios
    ? plan.envios.flatMap((e, i) => (e.contaNovaGerada ? [{ conta: e.contaNovaGerada, resp: responses[i]! }] : []))
    : plan.contaNovaGerada
      ? [{ conta: plan.contaNovaGerada, resp: first }]
      : [];
  if (plan.envios && plan.contaNovaGerada?.de) geradas.unshift({ conta: plan.contaNovaGerada, resp: first });
  for (const { conta, resp } of geradas) {
    const peloCadastro = /^\/auth\/v1\/signup(?:[?#]|$)/.test(plan.pathSent);
    const status = resp.status;
    const ok = status >= 200 && status < 300;
    const { email, senha, de } = conta;
    guardarContaNova(
      {
        email,
        senha,
        criada: date,
        area: plan.area,
        evidencia: id,
        status,
        peloCadastro,
        // Só o e-mail gerado no próprio cadastro é do atacante; o que veio de outro envio (o convite), não.
        confirmavel: de ? de.peloCadastro && de.confirmavel !== false : peloCadastro,
        confirmacao: !ok ? 'cadastro recusado' : !peloCadastro ? 'não se sabe (não foi pelo /auth/v1/signup)' : cadastroJaEntrou(resp.text) ? 'não exigida' : 'pendente',
      },
      contasNovas,
    );
  }
  const subiuArquivo = plan.arquivo || plan.campos?.some((c) => 'arquivo' in c);
  const objeto = subiuArquivo && first.status >= 200 && first.status < 300 ? objetoDoStorage(plan.pathSent) : undefined;
  if (objeto && plan.sender.kind !== 'anon') {
    guardarEnviado(
      { caminho: objeto, como: plan.sender.kind === 'nova' ? plan.sender.conta.email : plan.sender.conta.apelido, area: plan.area, evidencia: id },
      { file: dirs.enviados, locksDir: dirs.travas },
    );
  }
  return { plan, id, file, ev, first, ...(antes.length ? { antes } : {}) };
}

/** Quanto do corpo da resposta aparece na tela (o arquivo guarda até BODY_LIMIT). */
const PRINT_LIMIT = 4000;

export async function runReq(ctx: Contexto, input: ReqInput, out: (t: string) => void = console.log): Promise<number> {
  const { plan, id, file, ev, first, antes } = await sendReq(ctx, input);
  for (const a of antes ?? []) {
    out(`evidência ${a.id}  (${a.ev.rotulo}, antes deste envio)  →  ${a.ev.como}  ${a.plan.method} ${redact(a.ev.request.pathSent)}  →  HTTP ${a.first.status}`);
    if (a.ev.contaNova) out(`  conta nova: ${a.ev.contaNova.email}`);
  }
  out(`evidência ${id}  →  ${ctx.projeto.apiUrl.host}${ctx.lab ? ` (laboratório do ar, commit ${ctx.lab.estado.curto})` : ''}${ctx.pista === 1 ? '' : `  [pista ${ctx.pista}]`}  (${file})`);
  out(`${ev.request.autorizacao ? `autorização ${ev.request.autorizacao} (sem login)` : ev.como}  ${plan.method} ${redact(ev.request.pathSent)}  →  HTTP ${first.status}`);
  if (ev.servicosDeFora) {
    const f = ev.servicosDeFora;
    const deVerdade = f.hosts.filter((h) => !f.deTeste?.includes(h));
    if (deVerdade.length) {
      out(`  AVISO: ${targetOf(plan.pathSent)} fala com serviço de fora (${deVerdade.join(', ')}): este envio pode ter mandado e-mail, mensagem ou cobrança de verdade.`);
      if (ev.aprovacao) out(`  lote aprovado por ${ev.aprovacao.por} hoje (${ev.aprovacao.dia}), até ${ev.aprovacao.vezes} envios.`);
      else out('  Em lote (--repetir), só com a aprovação do dia: aprovar lote <alvo> --vezes N --por "<quem aprovou>".');
    }
    if (f.deTeste?.length) out(`  serviço de teste no local, pelo perfil: ${f.deTeste.join(', ')} (sem trava).`);
    if (f.nota) out(`  serviços de fora: ${f.nota}`);
  }
  if (ev.limiteDoAuth) out(`  limite do Auth no local: ${ev.limiteDoAuth}`);
  if (ev.request.autorizacao) out(`  Authorization próprio do cenário: ${ev.request.autorizacao} (o valor não vai para a evidência; no curl, $${autorizacaoVariable(ev.request.autorizacao)}).`);
  if (ev.contaNova?.uso === 'cadastrada neste envio' && !ev.repeat?.envios) {
    const nova = lerContasNovas(ctx.dirs.contasNovas).find((c) => c.email === ev.contaNova!.email);
    out(`  conta nova: ${ev.contaNova.email} (confirmação: ${nova?.confirmacao ?? '?'}); a senha fica em .ronda/dados/contas-novas.json.`);
    if (nova?.peloCadastro && first.status < 300) out('  Mande como ela com --como nova; {{email_nova}} e {{senha_nova}} são dela.');
  } else if (ev.contaNova && !ev.repeat?.envios) {
    out(`  conta nova: ${ev.contaNova.email} (confirmação: ${ev.contaNova.confirmacao ?? '?'})`);
  }
  if (ev.request.arquivo) out(`  arquivo: ${ev.request.arquivo.nome}, ${ev.request.arquivo.bytes} bytes, ${ev.request.arquivo.tipo}`);
  for (const c of ev.request.campos ?? []) if ('arquivo' in c) out(`  campo ${c.nome}: arquivo ${c.arquivo.nome}, ${c.arquivo.bytes} bytes, ${c.arquivo.tipo}, sha256 ${c.arquivo.sha256.slice(0, 12)}…`);
  if (ev.canarios) out(`  canário(s) na resposta: ${ev.canarios.join(', ')}`);
  for (const o of ev.outrasPistas ?? []) {
    out(`  canário(s) da pista ${o.pista} na resposta: ${o.textos.join(', ')} (a leitura alcança o cenário de outra pista; quem prova é o canário desta pista, a ${ctx.pista}. Se é a dona lendo o próprio dado, as pistas se cruzaram: diga no relatório)`);
  }
  if (ev.before?.note) out(`  antes: ${ev.before.note}`);
  else if (ev.before) out(`  antes: ${ev.before.rows.length}${ev.before.cut ? '+' : ''} linha(s) de ${ev.before.table} guardadas na evidência (para desfazer)`);
  else if (['PATCH', 'PUT', 'DELETE'].includes(plan.method) && plan.pathSent.startsWith('/rest/v1/')) {
    out('  antes: não guardado (o filtro não é só coluna=eq.valor); para desfazer, leia antes pelo req');
  }
  if (ev.repeat) {
    out(`  ${ev.repeat.times} envios${ev.repeat.parallel ? ' em paralelo' : ''}: ${Object.entries(ev.repeat.counts).map(([s, n]) => `${n}× HTTP ${s}`).join(', ')}; ${ev.repeat.distinctBodies} corpo(s) diferente(s)`);
    if (ev.repeat.envios) {
      const contas = ev.repeat.envios.filter((e) => e.contaNova).length;
      out(`  cada envio com os valores dele ({{n}} de 1 a ${ev.repeat.times}${contas ? `; ${contas} e-mails novos, um por envio` : ''}): o que foi em cada um está em repeat.envios.`);
    }
    for (const v of ev.repeat.variantes ?? []) {
      if (ev.repeat.variantes!.length === 1) break;
      const corpo = v.body.replace(/\s+/g, ' ');
      out(`    HTTP ${v.status} × ${v.vezes} (envios ${v.envios.slice(0, 12).join(', ')}${v.envios.length > 12 ? ', …' : ''}): ${corpo.length > 160 ? `${corpo.slice(0, 160)}…` : corpo}`);
    }
  }
  const shown = semSegredos(redact(first.text), plan.segredos);
  out(shown.length > PRINT_LIMIT ? `${shown.slice(0, PRINT_LIMIT)}\n…(na tela, ${PRINT_LIMIT} de ${shown.length} caracteres; o arquivo tem mais)` : shown);
  return 0;
}

/**
 * No Windows, o Git Bash troca um argumento que começa com "/" por um caminho de disco:
 * "/auth/v1/user" chega como "C:/Program Files/Git/auth/v1/user". Desfaz só esse caso (o caminho continua
 * passando por todas as travas de planReq).
 */
export function undoGitBashPath(path: string, platform = process.platform): string {
  if (platform !== 'win32') return path;
  const m = /^[A-Za-z]:[\\/](?:.*[\\/])?((?:rest|auth|functions|storage|realtime)\/v1\/.*)$/.exec(path);
  return m ? `/${m[1]}` : path;
}

/**
 * O --campo: "nome=valor" (o valor aceita marcas), ou "nome=@caminho" para um arquivo, com ";type=<tipo>" opcional
 * no fim (como no curl). Um valor de texto que começa com "@" vai escrito "\@...".
 */
export function parseCampo(raw: string, ler: (caminho: string) => Uint8Array): CampoDoInput {
  const i = raw.indexOf('=');
  if (i < 1) throw new UsageError(`--campo "${raw}": use "nome=valor" ou "nome=@caminho".`);
  const nome = raw.slice(0, i).trim();
  const valor = raw.slice(i + 1);
  if (valor.startsWith('\\@')) return { nome, valor: valor.slice(1) };
  if (!valor.startsWith('@')) return { nome, valor };
  const m = /^@(.+?)(?:;type=([A-Za-z0-9.+-]+\/[A-Za-z0-9.+-]+))?$/.exec(valor);
  if (!m) throw new UsageError(`--campo ${nome}: depois do "@" vem o caminho do arquivo.`);
  let dados: Uint8Array;
  try {
    dados = ler(m[1]!);
  } catch (err) {
    throw new UsageError(`--campo ${nome}: não deu para ler ${m[1]} (${(err as Error).message.split('\n')[0]}).`);
  }
  return { nome, arquivo: { caminho: m[1]!, dados, ...(m[2] ? { tipo: m[2] } : {}) } };
}

/** O corpo do --body (texto JSON). */
export function parseBody(text: string | undefined, origem = '--body'): unknown {
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    throw new UsageError(`o corpo (${origem}) não é JSON válido.`);
  }
}

