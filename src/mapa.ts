// O mapa de uma área: o que ela expõe, por risco, a partir do perfil (`.ronda/perfil.json`) e dos fatos do
// `descobrir` (`.ronda/dados/descoberta.json`). É triagem, nunca veredito: o risco diz por onde começar, e todo
// motivo e sinal sai escrito para a pessoa (e o Claude) poder discordar. As classes de cada objeto são
// SUGESTÕES de onde olhar no catálogo; quem escolhe as que valem é o Claude, lendo o catálogo.
//
// Tudo aqui é puro (fatos entram, mapa sai) e testado sem banco. Quem lê o banco é o `descobrir`.
import type { Bucket, Descoberta, Edge, Funcao, Gatilho, Policy, Tabela } from './descoberta.ts';
import type { Area, Perfil } from './perfil-projeto.ts';

/**
 * 1  alcançável sem login: o anon entra e nada por empresa o barra;
 * 2  passa por cima do RLS para qualquer conta logada: tabela sem RLS, view que roda como o dono, policy
 *    USING true numa tabela de empresa, função SECURITY DEFINER que recebe id, Edge com a chave de serviço;
 * 3  tabelas e views com o RLS valendo (os sinais dizem onde ele pode estar fino);
 * 4  as demais funções (rodam com os direitos de quem chama, ou definer sem id) e as Edges sem a chave;
 * fora  a API não alcança (sem grant para anon nem authenticated, ou função de gatilho).
 */
export type Risco = 1 | 2 | 3 | 4 | 'fora';

export const TITULOS_DO_RISCO: Record<Exclude<Risco, 'fora'>, string> = {
  1: 'Alcançável sem login',
  2: 'Passa por cima do RLS para qualquer conta logada',
  3: 'Tabelas e views com RLS',
  4: 'Demais funções e Edges',
};

export type TipoDoItem = 'tabela' | 'view' | 'view materializada' | 'tabela particionada' | 'tabela estrangeira' | 'função' | 'gatilho' | 'edge' | 'bucket';

export interface ItemDoMapa {
  tipo: TipoDoItem;
  nome: string;
  risco: Risco;
  /** Por que está neste risco. */
  motivos: string[];
  /** O que vale conferir; ordena os itens dentro do risco. */
  sinais: string[];
  /** Classes do catálogo que valem olhar neste objeto (sugestão; o Claude decide). */
  classes: string[];
  /** Como o objeto entrou na área: "perfil", "app <pasta>", "toca em <tabela>", "gatilho em <tabela>". */
  de_onde: string[];
}

export interface ItemDoProjeto {
  classe: string;
  /** Os fatos que fazem a classe valer no projeto inteiro (não é de uma área só). */
  fatos: string[];
}

export interface MapaDaArea {
  area: string;
  descricao?: string;
  app: string[];
  itens: ItemDoMapa[];
  /** O que o perfil lista na área e não existe na descoberta (nome errado, ou o banco mudou). */
  faltando: string[];
}

export interface MapaDoProjeto {
  areas: MapaDaArea[];
  /** Objetos que a API alcança e que nenhuma área do perfil cobre: a inspeção do projeto inteiro também os prova. */
  sem_area: ItemDoMapa[];
  /** As classes que valem para o projeto inteiro (Auth, Realtime, segredo no app), com os fatos. */
  projeto: ItemDoProjeto[];
}

// ---------------------------------------------------------------------------------------------------------
// O que o código olha

const MARCAS_DE_QUEM_CHAMA = ['auth.uid()', 'auth.jwt()', 'auth.role()', 'auth.email()', "request.jwt.claim"];

const palavra = (nome: string) => new RegExp(`(^|[^a-z0-9_])${nome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9_]|$)`, 'i');

/**
 * As funções do projeto que olham quem chama: as que leem `auth.uid()` (ou o JWT) e as que chamam uma
 * delas (até três níveis). Uma policy que chama `eh_da_empresa(x)` olha quem chama se a função olha.
 */
export function funcoesQueOlhamQuemChama(funcoes: readonly Funcao[]): Set<string> {
  const out = new Set<string>();
  for (const f of funcoes) if (MARCAS_DE_QUEM_CHAMA.some((m) => f.corpo.toLowerCase().includes(m))) out.add(f.nome);
  for (let nivel = 0; nivel < 3; nivel++) {
    const chama = chamaAlguma(out);
    if (!chama) break;
    for (const f of funcoes) {
      if (out.has(f.nome)) continue;
      if (chama.test(f.corpo)) out.add(f.nome);
    }
  }
  return out;
}

/** Um regex só para "chama alguma destas funções": num projeto grande, um regex por nome custava minutos. */
function chamaAlguma(nomes: ReadonlySet<string>): RegExp | null {
  if (!nomes.size) return null;
  const alternativas = [...nomes].map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  return new RegExp(`(^|[^a-z0-9_])(${alternativas})\\s*\\(`, 'i');
}
const CHAMA_ALGUMA = new WeakMap<ReadonlySet<string>, RegExp | null>();

/** O texto (policy ou corpo) olha quem chama: lê a sessão, ou chama uma função que lê. */
export function olhaQuemChama(texto: string | null, ajudantes: ReadonlySet<string>): boolean {
  if (!texto) return false;
  const t = texto.toLowerCase();
  if (MARCAS_DE_QUEM_CHAMA.some((m) => t.includes(m))) return true;
  if (!CHAMA_ALGUMA.has(ajudantes)) CHAMA_ALGUMA.set(ajudantes, chamaAlguma(ajudantes));
  return !!CHAMA_ALGUMA.get(ajudantes)?.test(t);
}

/**
 * O texto olha o papel: cita a coluna de papel do vínculo, o nome de um papel entre aspas, ou chama uma função
 * do projeto que cita. Sem isso, a regra vale igual para todo papel da empresa.
 */
export function olhaPapel(texto: string | null, perfil: Perfil, funcoes: readonly Funcao[] = []): boolean {
  if (!texto) return false;
  const coluna = perfil.empresa.vinculo?.papel;
  const reColuna = coluna ? palavra(coluna) : undefined;
  const nomes = perfil.papeis.map((p) => `'${p.nome.toLowerCase()}'`);
  const citaPapel = (s: string) => {
    const l = s.toLowerCase();
    if (reColuna && reColuna.test(l)) return true;
    return nomes.some((n) => l.includes(n));
  };
  if (citaPapel(texto)) return true;
  // As funções que citam o papel saem uma vez por lista de funções e perfil (num projeto grande, esta conta
  // feita a cada tabela e função era o que deixava o mapa em minutos).
  const chave = `${coluna ?? ''}|${nomes.join(',')}`;
  let porPerfil = QUE_CITAM.get(funcoes);
  if (!porPerfil) QUE_CITAM.set(funcoes, (porPerfil = new Map()));
  let chamadas = porPerfil.get(chave);
  if (!chamadas) {
    const queCitam = funcoes.filter((f) => citaPapel(f.corpo)).map((f) => f.nome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    chamadas = queCitam.length ? new RegExp(`(^|[^a-z0-9_])(${queCitam.join('|')})\\s*\\(`, 'i') : null;
    porPerfil.set(chave, chamadas);
  }
  return !!chamadas && chamadas.test(texto);
}
const QUE_CITAM = new WeakMap<readonly Funcao[], Map<string, RegExp | null>>();

const usaUserMetadata = (texto: string | null) => !!texto && /(user_metadata|raw_user_meta_data)/i.test(texto);

// Colunas pelo nome. É pista (o nome sugere), nunca prova.
const COLUNA_SENSIVEL = /(^|_)(cpf|cnpj|rg|documento|doc|telefone|celular|fone|phone|email|e_mail|endereco|address|nascimento|birth|senha|password|hash|token|segredo|secret|chave|api_key|salario|salary|custo|cost|margem|nota_interna|observacao_interna|interno|privad[oa]|cartao|card|iban|pix|conta_bancaria)($|_)/i;
const COLUNA_DE_NEGOCIO = /(^|_)(preco|price|valor|value|total|desconto|discount|status|situacao|estado|papel|role|plano|plan|assinatura|subscription|saldo|balance|credito|credit|pago|paid|aprovad[oa]|approved|limite|quota|cota|vagas|estoque|stock|comissao|commission)($|_)/i;
const COLUNA_DE_AUTORIA = /^(criado_por|created_by|autor(_id)?|author(_id)?|aprovado_por|approved_by|atendido_por|responsavel(_id)?|owner(_id)?|dono(_id)?|usuario_id|user_id|enviado_por|sent_by|feito_por)$/i;

// Parâmetros pelo nome.
const PARAM_DE_ID = /(^|_)(ids?|uuid)$/;
const PARAM_DE_NEGOCIO = COLUNA_DE_NEGOCIO;
const PARAM_DE_USUARIO = /(^|_)(usuario|user|membro|member|autor|author|alvo|target)(_id)?$/i;
const PARAM_DE_CONTA = /(^|_)(email|e_mail|telefone|phone|celular|documento|cpf|login|username)$/i;
const PARAM_DE_URL = /(^|_)(url|uri|link|redirect|redirect_to|callback|webhook|retorno|return_to|site)$/i;

/** A escrita no corpo: INSERT, UPDATE ... SET, DELETE, MERGE (sem contar comentário). */
export function corpoEscreve(corpo: string): boolean {
  const c = corpo.replace(/--[^\n]*/g, ' ').toLowerCase();
  return /\binsert\s+into\b|\bdelete\s+from\b|\bmerge\s+into\b|\bupdate\s+(?:only\s+)?[a-z_][a-z0-9_."]*(?:\s+(?:as\s+)?[a-z_][a-z0-9_]*)?\s+set\b/.test(c);
}

/** Os parâmetros de `pg_get_function_identity_arguments`: "p_id uuid, VARIADIC p_x text[]". */
export function parametros(argumentos: string): Array<{ nome: string; tipo: string }> {
  if (!argumentos.trim()) return [];
  const partes: string[] = [];
  let nivel = 0;
  let atual = '';
  for (const ch of argumentos) {
    if (ch === '(') nivel++;
    if (ch === ')') nivel--;
    if (ch === ',' && nivel === 0) {
      partes.push(atual);
      atual = '';
    } else atual += ch;
  }
  partes.push(atual);
  return partes
    .map((p) => p.trim().split(/\s+/))
    .map((tokens) => {
      if (/^(in|out|inout|variadic)$/i.test(tokens[0] ?? '')) tokens = tokens.slice(1);
      if (tokens.length === 1) return { nome: '', tipo: tokens[0]!.toLowerCase() };
      return { nome: tokens[0]!.replace(/"/g, ''), tipo: tokens.slice(1).join(' ').toLowerCase() };
    });
}

/** Os parâmetros que parecem levar o id de uma linha. */
export function parametrosDeId(f: Pick<Funcao, 'argumentos'>): string[] {
  return parametros(f.argumentos)
    .filter((a) => a.tipo === 'uuid' || a.tipo === 'uuid[]' || PARAM_DE_ID.test(a.nome) || /(^|_)(org|empresa|company|tenant)$/.test(a.nome.replace(/^p_/, '')))
    .map((a) => `${a.nome || '(sem nome)'} ${a.tipo}`);
}

// ---------------------------------------------------------------------------------------------------------
// Tabelas e views

/** A linha diz de qual empresa é: tem a coluna da empresa, é a própria empresa, ou chega a ela por chave estrangeira. */
export function ligacaoComEmpresa(t: Tabela, perfil: Perfil, d: Descoberta): string | undefined {
  const e = perfil.empresa;
  if (t.nome === e.tabela) return 'é a tabela da empresa';
  if (t.colunas.some((c) => c.nome === e.coluna)) return `tem ${e.coluna}`;
  if (e.vinculo && t.nome === e.vinculo.tabela) return `tem ${e.vinculo.empresa}`;
  const cand = d.empresa.candidatas.find((c) => c.tabela === e.tabela);
  const cadeia = cand?.por_cadeia.find((x) => x.tabela === t.nome);
  if (cadeia) return `chega à empresa por ${cadeia.caminho.join(' → ')}`;
  const fkParaEmpresa = t.chaves_estrangeiras.find((fk) => fk.referencia.endsWith(`.${e.tabela}`));
  if (fkParaEmpresa) return `tem ${fkParaEmpresa.colunas.join('+')} → ${e.tabela}`;
  return undefined;
}

const TIPO_DA_TABELA: Record<Tabela['tipo'], TipoDoItem> = {
  tabela: 'tabela',
  view: 'view',
  'view materializada': 'view materializada',
  'tabela particionada': 'tabela particionada',
  'tabela estrangeira': 'tabela estrangeira',
};

function passaPorCimaDoRls(t: Tabela): string | undefined {
  switch (t.tipo) {
    case 'tabela':
    case 'tabela particionada':
      return t.rls ? undefined : 'sem RLS';
    case 'view':
      return t.security_invoker ? undefined : 'view sem security_invoker (roda como o dono e ignora o RLS das tabelas)';
    case 'view materializada':
      return 'view materializada (nunca tem RLS)';
    case 'tabela estrangeira':
      return 'tabela estrangeira (sem RLS)';
  }
}

const valeParaPapel = (p: Policy, papel: string) => p.papeis.includes('public') || p.papeis.includes(papel);
const leOuTudo = (p: Policy) => p.comando === 'ALL' || p.comando === 'SELECT';
const ehTrue = (expr: string | null) => !!expr && /^\(?\s*true\s*\)?$/i.test(expr.trim());

export interface Fatos {
  d: Descoberta;
  perfil: Perfil;
  /** As funções que olham quem chama (calculado uma vez). */
  ajudantes: Set<string>;
}

export function fatos(d: Descoberta, perfil: Perfil): Fatos {
  return { d, perfil, ajudantes: funcoesQueOlhamQuemChama(d.banco.funcoes) };
}

const policiesDe = (t: Tabela, d: Descoberta) => d.banco.policies.filter((p) => p.schema === t.schema && p.tabela === t.nome);

export function avaliarTabela(t: Tabela, f: Fatos, deOnde: string[] = []): ItemDoMapa {
  const { d, perfil, ajudantes } = f;
  const { anon, authenticated } = t.grants;
  const base = { tipo: TIPO_DA_TABELA[t.tipo], nome: t.nome, de_onde: deOnde };
  const escreve = [...anon, ...authenticated].some((g) => g === 'insert' || g === 'update');
  const classes = new Set<string>();
  const sinais: string[] = [];

  if (!anon.length && !authenticated.length) {
    return { ...base, risco: 'fora', motivos: ['sem grant para anon nem authenticated'], sinais: [], classes: [] };
  }
  classes.add('rls-ausente-ou-frouxo');
  classes.add('exposicao-excessiva');
  if (anon.length) classes.add('sem-autenticacao');

  const policies = policiesDe(t, d);
  const empresa = ligacaoComEmpresa(t, perfil, d);
  const porCima = passaPorCimaDoRls(t);
  const aberta = (papel: string) => (t.rls ? policies.find((p) => p.permissiva && valeParaPapel(p, papel) && leOuTudo(p) && ehTrue(p.using)) : undefined);
  const grants = (papel: string, g: string[]) => `${papel}: ${g.join(', ')}`;

  // colunas, policies e Realtime valem para qualquer risco
  const sensiveis = t.colunas.filter((c) => COLUNA_SENSIVEL.test(c.nome)).map((c) => c.nome);
  if (sensiveis.length) sinais.push(`colunas que costumam ser restritas: ${sensiveis.join(', ')}`);
  if (escreve) {
    const negocio = t.colunas.filter((c) => COLUNA_DE_NEGOCIO.test(c.nome) && !c.gerada).map((c) => c.nome);
    if (negocio.length) {
      sinais.push(`a API escreve e há colunas de negócio: ${negocio.join(', ')}`);
      classes.add('valor-de-negocio-do-cliente');
      if (negocio.some((n) => /plano|plan|assinatura|subscription|limite|quota|cota|vagas/i.test(n))) classes.add('plano-so-na-tela');
    }
    const autoria = t.colunas.filter((c) => COLUNA_DE_AUTORIA.test(c.nome)).map((c) => c.nome);
    if (autoria.length) {
      sinais.push(`a API escreve e há colunas de autoria: ${autoria.join(', ')}`);
      classes.add('autoria-forjada');
    }
  }
  if (d.banco.realtime.includes(`${t.schema}.${t.nome}`)) {
    const assinam = d.app.filter((p) => (p.tempo_real ?? []).includes(t.nome)).map((p) => p.pasta);
    sinais.push(
      `está na publicação do Realtime${assinam.length ? ` (o app assina em ${assinam.join(', ')})` : ''}: prove pelo canal, a dona e o atacante ouvindo juntos (canal --tabela ${t.schema === 'public' ? t.nome : `${t.schema}.${t.nome}`})`,
    );
    classes.add('realtime-sem-autorizacao');
  }
  if (policies.some((p) => usaUserMetadata(p.using) || usaUserMetadata(p.with_check))) {
    sinais.push('policy lê o user_metadata (o próprio usuário escreve)');
    classes.add('metadados-do-usuario');
  }
  const equipe = perfil.papeis.filter((p) => p.tipo === 'equipe');
  const externos = perfil.papeis.filter((p) => p.tipo === 'externo');
  const semPapel = policies.filter((p) => p.permissiva && !olhaPapel(`${p.using ?? ''} ${p.with_check ?? ''}`, perfil, d.banco.funcoes));
  if (escreve && equipe.length > 1 && semPapel.some((p) => p.comando !== 'SELECT')) {
    sinais.push(`escrita liberada sem olhar o papel (policies ${semPapel.filter((p) => p.comando !== 'SELECT').map((p) => `"${p.nome}"`).join(', ')}): todo papel da empresa grava igual`);
    classes.add('papel-so-na-tela');
  }
  if (externos.length && semPapel.some(leOuTudo)) {
    sinais.push(`leitura sem olhar o papel: o usuário ${externos.map((p) => p.nome).join('/')} passa igual à equipe`);
    classes.add('usuario-externo-como-equipe');
  }
  if (t.nome === perfil.empresa.vinculo?.tabela && escreve) {
    sinais.push('é a tabela do vínculo (quem é de qual empresa, com que papel): escrever nela muda permissão');
    classes.add('valor-de-negocio-do-cliente');
    classes.add('alvo-de-papel-acima');
  }

  const fim = (risco: Risco, motivos: string[]): ItemDoMapa => ({ ...base, risco, motivos, sinais: [...sinaisDoRls(), ...sinais], classes: [...classes] });
  function sinaisDoRls(): string[] {
    const s: string[] = [];
    if (t.tipo.startsWith('view')) return s;
    if (!t.rls) return s;
    if (!policies.length) {
      s.push('RLS sem nenhuma policy: nega tudo pela API');
      return s;
    }
    if (!empresa) s.push(`não diz de qual ${perfil.empresa.nome} é a linha (sem ${perfil.empresa.coluna} e sem chave que chegue a ${perfil.empresa.tabela})`);
    for (const p of policies) {
      if (!p.permissiva) continue;
      if (ehTrue(p.using) || ehTrue(p.with_check)) s.push(`policy "${p.nome}" (${p.comando}, ${p.papeis.join('/')}) é USING/WITH CHECK true`);
      else if (!olhaQuemChama(p.using, ajudantes) && !olhaQuemChama(p.with_check, ajudantes)) {
        s.push(`policy "${p.nome}" (${p.comando}) não olha quem chama (nem auth.uid() nem função que o leia)`);
      }
      if ((p.comando === 'INSERT' || p.comando === 'ALL' || p.comando === 'UPDATE') && p.with_check && !olhaQuemChama(p.with_check, ajudantes) && !ehTrue(p.with_check)) {
        s.push(`policy "${p.nome}" (${p.comando}): o WITH CHECK não olha quem chama`);
      }
    }
    // A chave estrangeira só confere que o id existe (sem RLS): a linha da A pode apontar para a da B.
    const coluna = perfil.empresa.coluna;
    if (t.colunas.some((c) => c.nome === coluna) && escreve) {
      const comEmpresa = new Set(d.banco.tabelas.filter((x) => x.colunas.some((c) => c.nome === coluna) || x.nome === perfil.empresa.tabela).map((x) => `${x.schema}.${x.nome}`));
      const cruzadas = t.chaves_estrangeiras.filter((fk) => comEmpresa.has(fk.referencia) && !fk.colunas.includes(coluna) && !fk.referencia.endsWith(`.${perfil.empresa.tabela}`));
      if (cruzadas.length) s.push(`chave estrangeira sem a empresa (aceita id de outra ${perfil.empresa.nome} na escrita): ${cruzadas.map((fk) => `${fk.colunas.join('+')} → ${fk.referencia.replace(/^public\./, '')}`).join(', ')}`);
    }
    return s;
  }

  if (anon.length) {
    const a = aberta('anon');
    if (porCima || a) return fim(1, [grants('anon', anon), porCima ?? `policy "${a!.nome}" libera todas as linhas ao anon (USING true)`]);
  }
  if (authenticated.length) {
    if (porCima) return fim(2, [grants('authenticated', authenticated), porCima]);
    const a = aberta('authenticated');
    if (a && empresa) return fim(2, [grants('authenticated', authenticated), `policy "${a.nome}" libera todas as linhas (USING true) numa tabela de ${perfil.empresa.nome} (${empresa})`]);
  }
  const motivos = [anon.length ? grants('anon', anon) : '', authenticated.length ? grants('authenticated', authenticated) : '']
    .filter(Boolean)
    .concat(t.tipo === 'view' ? 'view com security_invoker (o RLS das tabelas vale)' : 'RLS ligado');
  return fim(3, motivos);
}

// ---------------------------------------------------------------------------------------------------------
// Funções, gatilhos, Edges e buckets

export function avaliarFuncao(fn: Funcao, f: Fatos, deOnde: string[] = []): ItemDoMapa {
  const { perfil, ajudantes, d } = f;
  const nome = `${fn.nome}(${fn.argumentos})`;
  const base = { tipo: 'função' as const, nome, de_onde: deOnde };
  if (/^(trigger|event_trigger)$/.test(fn.retorno)) {
    const onde = d.banco.gatilhos.filter((g) => g.funcao === `${fn.schema}.${fn.nome}`).map((g) => g.tabela);
    const classes = new Set<string>();
    const sinais: string[] = [];
    if (usaUserMetadata(fn.corpo)) {
      sinais.push('lê o user_metadata (o próprio usuário escreve)');
      classes.add('metadados-do-usuario');
    }
    if (onde.some((t) => t.startsWith('auth.'))) {
      sinais.push(`roda no cadastro do Auth (${onde.join(', ')})`);
      classes.add('metadados-do-usuario');
      classes.add('email-sem-confirmacao');
    }
    if (fn.security_definer && !fn.config.some((c) => c.startsWith('search_path'))) sinais.push('SECURITY DEFINER sem search_path fixo');
    return { ...base, tipo: 'gatilho', risco: 'fora', motivos: [`função de gatilho${onde.length ? ` em ${onde.join(', ')}` : ''}${fn.security_definer ? ', SECURITY DEFINER' : ''}`], sinais, classes: [...classes] };
  }
  const { anon, authenticated } = fn.executa;
  if (!anon && !authenticated) return { ...base, risco: 'fora', motivos: ['anon e authenticated não executam'], sinais: [], classes: [] };

  const quem = anon ? 'anon executa' : 'só authenticated executa';
  const ids = parametrosDeId(fn);
  const params = parametros(fn.argumentos);
  const classes = new Set<string>(['exposicao-excessiva']);
  const sinais: string[] = [];
  if (anon) classes.add('sem-autenticacao');
  if (usaUserMetadata(fn.corpo)) {
    sinais.push('lê o user_metadata (o próprio usuário escreve)');
    classes.add('metadados-do-usuario');
  }
  const escreve = corpoEscreve(fn.corpo);
  if (escreve) sinais.push('escreve (INSERT/UPDATE/DELETE no corpo)');
  const negocio = params.filter((a) => PARAM_DE_NEGOCIO.test(a.nome)).map((a) => a.nome);
  if (negocio.length) {
    sinais.push(`recebe valor de negócio: ${negocio.join(', ')}`);
    classes.add('valor-de-negocio-do-cliente');
  }
  const usuario = params.filter((a) => PARAM_DE_USUARIO.test(a.nome)).map((a) => a.nome);
  if (usuario.length) {
    sinais.push(`recebe o usuário: ${usuario.join(', ')}`);
    if (escreve) classes.add('autoria-forjada');
    if (/senha|password|ban|papel|role|email|remov|inativ|desativ|promov|rebaix/i.test(`${fn.nome} ${fn.corpo}`)) classes.add('alvo-de-papel-acima');
  }
  if (params.some((a) => PARAM_DE_CONTA.test(a.nome))) {
    sinais.push(`recebe dado de conta (${params.filter((a) => PARAM_DE_CONTA.test(a.nome)).map((a) => a.nome).join(', ')})`);
    if (anon) classes.add('enumeracao-de-contas');
  }
  if (params.some((a) => PARAM_DE_URL.test(a.nome))) {
    sinais.push(`recebe endereço: ${params.filter((a) => PARAM_DE_URL.test(a.nome)).map((a) => a.nome).join(', ')}`);
    classes.add('url-do-cliente');
  }
  if (escreve && fn.volatilidade === 'volatile') {
    if (/\bif\b|\bexists\b|count\s*\(|for\s+update/i.test(fn.corpo)) {
      sinais.push('confere e depois grava');
      classes.add('corrida');
      classes.add('acao-unica-repetida');
    }
    if (perfil.papeis.filter((p) => p.tipo === 'equipe').length > 1 && !olhaPapel(fn.corpo, perfil, d.banco.funcoes)) {
      sinais.push('grava sem olhar o papel de quem chama');
      classes.add('papel-so-na-tela');
    }
  }
  if (perfil.papeis.some((p) => p.tipo === 'externo') && !olhaPapel(fn.corpo, perfil, d.banco.funcoes)) classes.add('usuario-externo-como-equipe');

  if (!fn.security_definer) {
    return { ...base, risco: 4, motivos: ['roda com os direitos de quem chama (o RLS vale)', quem], sinais, classes: [...classes] };
  }
  classes.add('definer-sem-guarda');
  const motivos = ['SECURITY DEFINER (roda como o dono e ignora o RLS)', quem];
  if (ids.length) motivos.push(`recebe ${ids.join(', ')}`);
  if (!fn.config.some((c) => c.startsWith('search_path'))) sinais.push('sem search_path fixo');
  if (!olhaQuemChama(fn.corpo, ajudantes)) sinais.push('o corpo não olha quem chama (nem auth.uid() nem função que o leia)');
  if (/returns\s+(setof|table)|^setof|^table/i.test(fn.retorno)) sinais.push(`devolve ${fn.retorno}`);
  if (anon) return { ...base, risco: 1, motivos, sinais, classes: [...classes] };
  if (ids.length) return { ...base, risco: 2, motivos, sinais, classes: [...classes] };
  return { ...base, risco: 4, motivos: [...motivos, 'sem parâmetro de id'], sinais, classes: [...classes] };
}

export function avaliarEdge(e: Edge, deOnde: string[] = []): ItemDoMapa {
  const classes = new Set<string>(['edge-confia-no-pedido', 'exposicao-excessiva']);
  const sinais: string[] = [];
  const motivos: string[] = [];
  if (!e.verify_jwt) {
    motivos.push('verify_jwt = false (aceita quem não fez login)');
    classes.add('sem-autenticacao');
  } else motivos.push('verify_jwt (exige um JWT, mesmo o da chave pública)');
  if (e.usa_chave_de_servico) motivos.push('usa a chave de serviço (passa por cima de todo RLS)');
  if (!e.pergunta_quem_chamou) sinais.push('não pergunta ao Auth quem chamou (getUser/getClaims)');
  if (e.hosts.length) {
    sinais.push(`fala com fora: ${e.hosts.join(', ')}`);
    classes.add('sem-limite-de-repeticao');
  }
  if (e.tabelas.length || e.rpcs.length) sinais.push(`mexe em ${[...e.tabelas, ...e.rpcs.map((r) => `rpc ${r}`)].join(', ')}`);
  if (/url|redirect|callback|webhook/i.test(e.nome)) classes.add('url-do-cliente');
  const risco: Risco = !e.verify_jwt ? 1 : e.usa_chave_de_servico ? 2 : 4;
  return { tipo: 'edge', nome: e.nome, risco, motivos, sinais, classes: [...classes], de_onde: deOnde };
}

export function avaliarBucket(b: Bucket, d: Descoberta, deOnde: string[] = []): ItemDoMapa {
  const policies = d.banco.policies.filter((p) => p.schema === 'storage' && p.tabela === 'objects' && `${p.using ?? ''} ${p.with_check ?? ''}`.includes(`'${b.id}'`));
  const sinais: string[] = [];
  for (const p of policies) {
    const texto = `${p.using ?? ''} ${p.with_check ?? ''}`;
    if (!/foldername|split_part|name\s+like|owner|auth\.uid\(\)/i.test(texto)) sinais.push(`policy "${p.nome}" (${p.comando}) não separa por pasta, dono ou empresa`);
  }
  if (!policies.length) sinais.push('nenhuma policy cita este bucket: pela API, só o que é público (ou nada)');
  const motivos = [b.publico ? 'bucket público (qualquer um lê pelo endereço público)' : 'bucket privado', `${policies.length} policy(ies) em storage.objects`];
  return { tipo: 'bucket', nome: b.id, risco: b.publico ? 1 : 3, motivos, sinais, classes: ['storage-sem-separacao'], de_onde: deOnde };
}

// ---------------------------------------------------------------------------------------------------------
// A área e o projeto

/** Ordem do risco, depois quem tem mais sinais, depois o nome. */
export function compararItens(a: ItemDoMapa, b: ItemDoMapa): number {
  const r = (x: Risco) => (x === 'fora' ? 5 : x);
  return r(a.risco) - r(b.risco) || b.sinais.length - a.sinais.length || a.nome.localeCompare(b.nome);
}

/** As pastas do app que a área cita (a pasta igual, ou dentro dela, ou que a contém). */
function pastasDaArea(area: Area, d: Descoberta) {
  const norm = (s: string) => s.replace(/\\/g, '/').replace(/\/+$/, '');
  const minhas = area.app.map(norm);
  return d.app.filter((p) => minhas.some((m) => norm(p.pasta) === m || norm(p.pasta).startsWith(`${m}/`) || m.startsWith(`${norm(p.pasta)}/`)));
}

/** O mapa de uma área do perfil. */
export function mapaDaArea(area: Area, d: Descoberta, perfil: Perfil, f: Fatos = fatos(d, perfil)): MapaDaArea {
  const deOnde = new Map<string, Set<string>>();
  const marca = (chave: string, origem: string) => {
    const s = deOnde.get(chave) ?? new Set<string>();
    s.add(origem);
    deOnde.set(chave, s);
  };
  const schemas = perfil.dados.schemas;
  const tabelasDoBanco = d.banco.tabelas.filter((t) => schemas.includes(t.schema));
  const faltando: string[] = [];

  for (const t of area.tabelas) {
    if (tabelasDoBanco.some((x) => x.nome === t)) marca(`t:${t}`, 'perfil');
    else faltando.push(`tabela ${t}`);
  }
  for (const fn of area.funcoes) {
    if (d.banco.funcoes.some((x) => x.nome === fn)) marca(`f:${fn}`, 'perfil');
    else faltando.push(`função ${fn}`);
  }
  for (const e of area.edges) {
    if (d.edges.some((x) => x.nome === e)) marca(`e:${e}`, 'perfil');
    else faltando.push(`edge ${e}`);
  }
  for (const b of area.buckets) {
    if (d.banco.buckets?.some((x) => x.id === b)) marca(`b:${b}`, 'perfil');
    else faltando.push(`bucket ${b}`);
  }
  for (const p of pastasDaArea(area, d)) {
    for (const t of p.tabelas) if (tabelasDoBanco.some((x) => x.nome === t)) marca(`t:${t}`, `app ${p.pasta}`);
    for (const r of p.rpcs) if (d.banco.funcoes.some((x) => x.nome === r)) marca(`f:${r}`, `app ${p.pasta}`);
    for (const e of p.edges) if (d.edges.some((x) => x.nome === e)) marca(`e:${e}`, `app ${p.pasta}`);
    for (const b of p.buckets) if (d.banco.buckets?.some((x) => x.id === b)) marca(`b:${b}`, `app ${p.pasta}`);
  }
  // As funções que tocam nas tabelas da área, e os gatilhos delas.
  const tabelasDaArea = [...deOnde.keys()].filter((k) => k.startsWith('t:')).map((k) => k.slice(2));
  // Projeto grande: milhares de funções × centenas de tabelas. O regex sai uma vez por tabela, e só roda no
  // corpo que contém o nome (o includes é barato).
  const procura = tabelasDaArea.map((t) => ({ t, baixo: t.toLowerCase(), re: palavra(t) }));
  for (const fn of d.banco.funcoes) {
    if (!schemas.includes(fn.schema)) continue;
    const corpo = fn.corpo.toLowerCase();
    const toca = procura.filter((x) => corpo.includes(x.baixo) && x.re.test(fn.corpo)).map((x) => x.t);
    for (const t of toca) marca(`f:${fn.nome}`, `toca em ${t}`);
  }
  for (const g of d.banco.gatilhos as Gatilho[]) {
    const t = g.tabela.replace(/^public\./, '');
    if (tabelasDaArea.includes(t)) marca(`f:${g.funcao.replace(/^[a-z_]+\./, '')}`, `gatilho em ${t}`);
  }
  // As Edges que mexem nas tabelas da área.
  for (const e of d.edges) {
    if (e.compartilhada) continue;
    for (const t of e.tabelas.filter((x) => tabelasDaArea.includes(x))) marca(`e:${e.nome}`, `mexe em ${t}`);
  }

  const itens: ItemDoMapa[] = [];
  for (const [chave, origens] of deOnde) {
    const nome = chave.slice(2);
    const o = [...origens];
    if (chave.startsWith('t:')) itens.push(avaliarTabela(tabelasDoBanco.find((x) => x.nome === nome)!, f, o));
    else if (chave.startsWith('f:')) for (const fn of d.banco.funcoes.filter((x) => x.nome === nome && schemas.includes(x.schema))) itens.push(avaliarFuncao(fn, f, o));
    else if (chave.startsWith('e:')) itens.push(avaliarEdge(d.edges.find((x) => x.nome === nome)!, o));
    else if (chave.startsWith('b:')) itens.push(avaliarBucket(d.banco.buckets!.find((x) => x.id === nome)!, d, o));
  }
  itens.sort(compararItens);
  return { area: area.nome, ...(area.descricao ? { descricao: area.descricao } : {}), app: area.app, itens, faltando };
}

/** Os fatos do Realtime: as tabelas publicadas, as policies dos canais privados e os canais que o app abre. */
export function fatosDoRealtime(d: Descoberta): string[] {
  const resumo = (x: string | null) => (x ? x.replace(/\s+/g, ' ').slice(0, 500) : '-');
  const policies = d.banco.policies.filter((p) => p.schema === 'realtime' && p.tabela === 'messages');
  const canais = d.app.filter((p) => p.canais?.length);
  const fatos = [
    ...(d.banco.realtime.length ? [`tabelas na publicação do Realtime: ${d.banco.realtime.join(', ')}`] : []),
    ...policies.map((p) => `policy dos canais privados (realtime.messages) ${p.nome}: ${p.comando} para ${p.papeis.join(', ')}; using ${resumo(p.using)}; with check ${resumo(p.with_check)}`),
    ...canais.map((p) => `${p.pasta} abre os canais: ${p.canais!.join(', ')}${p.tempo_real?.length ? `; assina as tabelas ${p.tempo_real.join(', ')}` : ''}`),
  ];
  if (!fatos.length) return [];
  if (!policies.length && canais.some((p) => p.canais!.some((c) => c.endsWith('(privado)')))) {
    fatos.push('o app abre canal privado e não há policy em realtime.messages: ninguém entra (confira o controle) ou a policy está em outro lugar');
  }
  fatos.push('prove pelo canal: a dona e o atacante ouvindo juntos, com a provocação da dona no meio da janela (catalogo/realtime-sem-autorizacao.md)');
  return fatos;
}

/** As classes que valem para o projeto inteiro, com os fatos que as fazem valer. */
export function classesDoProjeto(d: Descoberta, perfil: Perfil): ItemDoProjeto[] {
  const out: ItemDoProjeto[] = [];
  const auth = d.projeto.auth;
  const add = (classe: string, fatos: string[]) => {
    if (fatos.length) out.push({ classe, fatos });
  };
  const anonFuncs = d.banco.funcoes.filter((f) => f.executa.anon && perfil.dados.schemas.includes(f.schema) && !/^(trigger|event_trigger)$/.test(f.retorno));
  const authGatilhos = d.banco.gatilhos.filter((g) => g.tabela.startsWith('auth.'));

  const confirma = auth['email.enable_confirmations'];
  add('email-sem-confirmacao', [
    `auth.email.enable_confirmations = ${confirma === undefined ? '(não declarado; o padrão do Supabase local é false)' : String(confirma)}`,
    `cadastro aberto: ${auth.enable_signup === false ? 'não' : 'sim'}`,
    ...authGatilhos.map((g) => `gatilho no Auth: ${g.nome} em ${g.tabela} → ${g.funcao}`),
  ]);
  add('enumeracao-de-contas', [
    'login, cadastro e nova senha do Auth (/auth/v1/token, /signup, /recover)',
    ...anonFuncs.filter((f) => parametros(f.argumentos).some((a) => PARAM_DE_CONTA.test(a.nome))).map((f) => `função que o anon chama com dado de conta: ${f.nome}(${f.argumentos})`),
  ]);
  const rate = Object.entries(auth).filter(([k]) => k.startsWith('rate_limit.'));
  add('sem-limite-de-repeticao', [
    rate.length ? `limites do Auth no config.toml: ${rate.map(([k, v]) => `${k.slice(11)}=${String(v)}`).join(', ')}` : 'sem [auth.rate_limit] no config.toml (vale o padrão do Supabase)',
    ...d.edges.filter((e) => !e.compartilhada && e.hosts.length).map((e) => `Edge que fala com fora (custa a cada chamada): ${e.nome} → ${e.hosts.join(', ')}`),
  ]);
  add('segredo-no-navegador', [
    'procure a chave de serviço e segredos no código que vai ao navegador',
    ...d.app.filter((p) => p.variaveis.some((v) => /SERVICE_ROLE|SECRET/i.test(v))).map((p) => `${p.pasta} lê ${p.variaveis.filter((v) => /SERVICE_ROLE|SECRET/i.test(v)).join(', ')}`),
  ]);
  add('metadados-do-usuario', d.jwt.filter((j) => j.campos.some((c) => c.startsWith('user_metadata'))).map((j) => `${j.tipo} ${j.objeto} lê ${j.campos.join(', ')}`));
  add('realtime-sem-autorizacao', fatosDoRealtime(d));
  const urls = [auth.site_url, auth.additional_redirect_urls].flat().filter((x) => x !== undefined);
  add('url-do-cliente', urls.length ? [`URLs de retorno do Auth: ${urls.map(String).join(', ')}`] : []);
  return out;
}

/** O mapa do projeto inteiro: cada área do perfil, o que nenhuma área cobre e as classes do projeto. */
export function mapaDoProjeto(d: Descoberta, perfil: Perfil): MapaDoProjeto {
  const f = fatos(d, perfil);
  const areas = perfil.areas.map((a) => mapaDaArea(a, d, perfil, f));
  const cobertos = new Set(areas.flatMap((a) => a.itens.map((i) => `${i.tipo === 'função' || i.tipo === 'gatilho' ? 'f' : i.tipo}:${i.nome}`)));
  const sem_area: ItemDoMapa[] = [];
  for (const t of d.banco.tabelas.filter((x) => perfil.dados.schemas.includes(x.schema))) {
    const item = avaliarTabela(t, f, ['nenhuma área']);
    if (item.risco !== 'fora' && !cobertos.has(`${item.tipo}:${item.nome}`)) sem_area.push(item);
  }
  for (const fn of d.banco.funcoes.filter((x) => perfil.dados.schemas.includes(x.schema))) {
    const item = avaliarFuncao(fn, f, ['nenhuma área']);
    if (item.risco !== 'fora' && !cobertos.has(`f:${item.nome}`)) sem_area.push(item);
  }
  for (const e of d.edges.filter((x) => !x.compartilhada)) if (!cobertos.has(`edge:${e.nome}`)) sem_area.push(avaliarEdge(e, ['nenhuma área']));
  for (const b of d.banco.buckets ?? []) if (!cobertos.has(`bucket:${b.id}`)) sem_area.push(avaliarBucket(b, d, ['nenhuma área']));
  sem_area.sort(compararItens);
  return { areas, sem_area, projeto: classesDoProjeto(d, perfil) };
}

// ---------------------------------------------------------------------------------------------------------
// O catálogo do projeto no mapa

/**
 * Uma classe do catálogo do projeto, como o mapa a usa: o frontmatter `tipos:` diz em que objetos ela vale
 * (tabela, view, funcao, gatilho, edge, bucket, separados por vírgula) e o `sinal:` opcional é uma expressão
 * regular (sem maiúsculas e minúsculas) procurada no nome e no código do objeto (o corpo da função, as colunas da
 * tabela, as tabelas e RPCs da Edge). Sem `tipos`, a classe só aparece na lista do projeto inteiro.
 */
export interface ClasseDoProjetoNoMapa {
  id: string;
  titulo: string;
  abertura: string;
  tipos: TipoDoItem[];
  sinal?: RegExp;
}

const TIPOS_DO_FRONTMATTER: Record<string, TipoDoItem[]> = {
  tabela: ['tabela', 'tabela particionada', 'tabela estrangeira'],
  view: ['view', 'view materializada'],
  funcao: ['função'],
  'função': ['função'],
  gatilho: ['gatilho'],
  edge: ['edge'],
  bucket: ['bucket'],
};

/** As classes do projeto para o mapa, e o que está errado no frontmatter delas. */
export function classesDoProjetoNoMapa(classes: ReadonlyArray<{ id: string; titulo: string; abertura: string; frente: Record<string, string> }>): { classes: ClasseDoProjetoNoMapa[]; problemas: string[] } {
  const out: ClasseDoProjetoNoMapa[] = [];
  const problemas: string[] = [];
  for (const c of classes) {
    const tipos: TipoDoItem[] = [];
    for (const t of (c.frente.tipos ?? '').split(/[,\s]+/).filter(Boolean)) {
      const lista = TIPOS_DO_FRONTMATTER[t.toLowerCase()];
      if (lista) tipos.push(...lista);
      else problemas.push(`${c.id}: o tipo "${t}" em "tipos:" não é um de ${Object.keys(TIPOS_DO_FRONTMATTER).filter((k) => k !== 'função').join(', ')}.`);
    }
    let sinal: RegExp | undefined;
    if (c.frente.sinal) {
      try {
        sinal = new RegExp(c.frente.sinal, 'i');
      } catch {
        problemas.push(`${c.id}: o "sinal:" não é uma expressão regular válida.`);
      }
    }
    out.push({ id: c.id, titulo: c.titulo, abertura: c.abertura, tipos: [...new Set(tipos)], ...(sinal ? { sinal } : {}) });
  }
  return { classes: out, problemas };
}

/** O texto em que o sinal de uma classe do projeto é procurado: o nome e o código do objeto. */
function codigoDoItem(i: ItemDoMapa, d: Descoberta): string {
  if (i.tipo === 'função' || i.tipo === 'gatilho') {
    // O item da função leva a assinatura no nome: "buscar(p_texto text)".
    const fns = d.banco.funcoes.filter((f) => i.nome === f.nome || i.nome === `${f.nome}(${f.argumentos})`);
    return [i.nome, ...fns.map((f) => `${f.argumentos}\n${f.corpo}`)].join('\n');
  }
  if (i.tipo === 'edge') {
    const e = d.edges.find((x) => x.nome === i.nome);
    return [i.nome, ...(e ? [...e.tabelas, ...e.rpcs, ...e.variaveis] : [])].join('\n');
  }
  if (i.tipo === 'bucket') return i.nome;
  const t = d.banco.tabelas.find((x) => x.nome === i.nome);
  return [i.nome, ...(t ? t.colunas.map((c) => c.nome) : [])].join('\n');
}

/** Acrescenta as classes do projeto aos objetos em que valem (o tipo do objeto e, se há, o sinal no código). */
export function marcarClassesDoProjeto(itens: ItemDoMapa[], classes: readonly ClasseDoProjetoNoMapa[], d: Descoberta): void {
  for (const i of itens) {
    for (const c of classes) {
      if (!c.tipos.includes(i.tipo) || i.classes.includes(c.id)) continue;
      if (c.sinal && !c.sinal.test(codigoDoItem(i, d))) continue;
      i.classes.push(c.id);
    }
  }
}

// ---------------------------------------------------------------------------------------------------------
// Em texto

function linhasDoItem(i: ItemDoMapa, doProjeto: ReadonlySet<string> = new Set()): string[] {
  const out = [`   ${i.tipo} ${i.nome}`, `       por quê:  ${i.motivos.join('; ')}`];
  for (const s of i.sinais) out.push(`       sinal:    ${s}`);
  if (i.classes.length) out.push(`       classes:  ${i.classes.map((c) => (doProjeto.has(c) ? `${c} (do projeto)` : c)).join(', ')}`);
  out.push(`       de onde:  ${i.de_onde.join('; ')}`);
  return out;
}

export function mapaEmTexto(m: MapaDaArea, doProjeto: ReadonlySet<string> = new Set()): string[] {
  const out = [`Área ${m.area}${m.descricao ? `: ${m.descricao}` : ''}`];
  if (m.app.length) out.push(`  app: ${m.app.join(', ')}`);
  out.push('');
  for (const risco of [1, 2, 3, 4] as const) {
    const itens = m.itens.filter((i) => i.risco === risco);
    out.push(`${risco}. ${TITULOS_DO_RISCO[risco]} (${itens.length})`);
    for (const i of itens) out.push(...linhasDoItem(i, doProjeto));
    out.push('');
  }
  const fora = m.itens.filter((i) => i.risco === 'fora');
  out.push(`Fora do alcance da API (${fora.length}): ${fora.map((i) => `${i.tipo} ${i.nome}${i.sinais.length ? ` [${i.sinais.join('; ')}]` : ''}`).join(', ') || 'nenhum'}`);
  if (m.faltando.length) out.push(`AVISO: o perfil cita e a descoberta não tem: ${m.faltando.join(', ')} (rode "descobrir" de novo, ou corrija o perfil)`);
  return out;
}

export function projetoEmTexto(p: MapaDoProjeto, doProjeto: ReadonlySet<string> = new Set()): string[] {
  const out: string[] = [];
  out.push(`Sem área no perfil (${p.sem_area.length}): a inspeção do projeto inteiro prova estes também`);
  for (const i of p.sem_area) out.push(...linhasDoItem(i, doProjeto));
  out.push('', 'O projeto inteiro (classes que não são de uma área só):');
  for (const c of p.projeto) {
    out.push(`   ${c.classe}`);
    for (const fato of c.fatos) out.push(`       ${fato}`);
  }
  return out;
}
