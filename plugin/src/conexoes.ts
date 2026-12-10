// As conexões: o que as fontes de fora já sabem do sistema, juntado num lugar só.
//
// O Ronda não é scanner. Quem consulta a fonte de fora é o Claude da pessoa, com o que ela já tem ligado (o `gh` já
// autenticado, o comando de auditoria do gerenciador de pacotes do projeto, um conector só de leitura do provedor), e
// julga o que veio com o que sabe do negócio. Este arquivo é o lugar onde isso fica: para cada conexão, se está ligada,
// quando foi lida pela última vez e o resumo do que ela disse. O código daqui não usa a rede: recebe, confere a forma,
// mascara, guarda e mostra.
//
//   .ronda/dados/conexoes.json   fora do git do projeto, como os achados (o resumo cita bibliotecas com falha e onde
//                                um segredo esteve)
//
// Três regras que o código cobra:
//   - conexão desligada não é defeito nem nota: é só o que o Ronda ainda não consegue ver, com a frase do que ela
//     destrava e do que a pessoa faz para ligar;
//   - o que veio de fora só vira achado quando alcança o sistema: cada alerta sai julgado (alcança, com o achado; sem
//     alcance, com o porquê; ou ainda por avaliar), e o que não alcança fica só contado;
//   - o valor de um segredo nunca é gravado: o item que traz o valor é recusado, só os campos conhecidos ficam, e todo
//     texto passa por `mascarar`.
import { BEARER, CHAVE, CHAVE_PRIVADA, JWT, mascarar, RefusedError, SEGREDO_SOLTO, SENHA_NO_ENDERECO } from './guard.ts';
import { withLock, writeFileAtomic } from './lock.ts';
import { lerJsonSe } from './projeto.ts';

export type TipoDeConexao = 'bibliotecas' | 'segredos' | 'ar' | 'fora';

/** De onde a conexão vem: é assim que o painel as agrupa, para a pessoa ver o que vem de onde. */
export type FonteDaConexao = 'github' | 'computador' | 'provedor' | 'site';

export interface DefinicaoDaFonte {
  id: FonteDaConexao;
  /** Como a pessoa vê no painel. */
  nome: string;
  /** O que aquela fonte é, numa frase. */
  oQueE: string;
  /**
   * Quando todas as conexões da fonte estão desligadas pelo mesmo motivo: um passo só para ligar todas, e a frase
   * pronta, em vez de repetir o passo em cada uma.
   */
  ligarJunto?: { ligar: string; pedido: string };
  /** A frase pronta para pedir o conserto de todas as vulnerabilidades em aberto que vieram desta fonte. */
  pedidoDeConserto: string;
}

/** As fontes, na ordem em que o painel as mostra. A fonte de cada conexão está na definição dela (`fonte`). */
export const FONTES: readonly DefinicaoDaFonte[] = [
  {
    id: 'github',
    nome: 'GitHub',
    oQueE: 'O que o GitHub já sabe do repositório do seu sistema: as bibliotecas com falha conhecida e as chaves ou senhas que foram parar no código. O Ronda lê com a sua conta do GitHub, sem alterar nada.',
    ligarJunto: {
      ligar:
        'As duas se ligam no mesmo lugar. No GitHub, abra o repositório do sistema, entre em Settings e depois em "Advanced Security" (na parte "Security and quality" do menu). Clique em "Enable" ao lado de "Dependabot alerts" e ao lado de "Secret Protection" (de graça em repositório público; em repositório privado, depende do plano do GitHub). Quem faz isso é quem administra o repositório. Neste computador, o comando `gh` precisa estar instalado e com a sua conta. O Ronda não muda configuração do repositório nem entra em conta por ninguém.',
      pedido: 'Ronda, ligue os alertas do GitHub.',
    },
    pedidoDeConserto: 'Ronda, corrija as vulnerabilidades que vieram do GitHub.',
  },
  {
    id: 'computador',
    nome: 'Este computador',
    oQueE: 'O que dá para ver daqui mesmo, no projeto que está neste computador. Funcionam sem conta nenhuma.',
    pedidoDeConserto: 'Ronda, corrija as vulnerabilidades que vieram deste computador.',
  },
  {
    id: 'provedor',
    nome: 'Provedor',
    oQueE: 'O serviço onde o sistema roda de verdade (o banco, a hospedagem, o login). Mostra o que existe no ar e não está no código.',
    pedidoDeConserto: 'Ronda, corrija as vulnerabilidades que vieram do provedor.',
  },
  {
    id: 'site',
    nome: 'Site publicado',
    oQueE: 'O sistema como um desconhecido o vê pela internet, sem conta. É uma comprovação: só acontece com o seu sim.',
    pedidoDeConserto: 'Ronda, corrija as vulnerabilidades que vieram do site publicado.',
  },
];

export interface DefinicaoDaConexao {
  id: string;
  tipo: TipoDeConexao;
  /** De onde ela vem (o grupo do painel). */
  fonte: FonteDaConexao;
  /** Como a pessoa vê no painel. */
  nome: string;
  /** O que a conexão destrava, numa frase de negócio. */
  destrava: string;
  /** O que ela lê, de onde e com a credencial de quem. */
  le: string;
  /** O que a pessoa faz para ligar, em palavras simples. O Ronda não faz por ela. */
  ligar: string;
  /** A frase pronta para pedir ao Claude Code. */
  pedido: string;
  /** Para o Claude: como descobrir sozinho se está disponível, sem perguntar à pessoa. */
  descobrir: string;
}

/** O teto de requisições da visão de fora: o que pedir mais do que isso não é desta peça. */
export const TETO_DA_VISAO_DE_FORA = 30;
/** Uma leitura vale por estes dias; depois, a inspeção lê de novo (e confere de novo a que estava desligada). */
export const DIAS_DA_LEITURA = 7;

export const CONEXOES: readonly DefinicaoDaConexao[] = [
  {
    id: 'alertas-de-biblioteca',
    tipo: 'bibliotecas',
    fonte: 'github',
    nome: 'Alertas de biblioteca do GitHub',
    destrava: 'O Ronda fica sabendo quando uma biblioteca que o seu sistema usa tem uma falha conhecida, e diz se ela alcança o seu sistema ou não.',
    le: 'A lista dos alertas de dependência do repositório (Dependabot), pelo comando `gh` que você já usa, com a sua conta do GitHub. Só leitura.',
    ligar:
      'No GitHub, abra o repositório do sistema, entre em Settings, depois em "Advanced Security" (na parte "Security and quality" do menu) e clique em "Enable" ao lado de "Dependabot alerts". Neste computador, o comando `gh` precisa estar instalado e com a sua conta. Quem faz isso é você: o Ronda não muda configuração do repositório nem entra em conta por ninguém.',
    pedido: 'Ronda, ligue os alertas do GitHub.',
    descobrir: 'o `gh` está autenticado e a leitura de `repos/{owner}/{repo}/dependabot/alerts` responde? 403 ou 404: desligada (os alertas não estão ligados no repositório, ou a conta não tem acesso). Sem remoto no GitHub: não se aplica.',
  },
  {
    id: 'auditoria-de-pacotes',
    tipo: 'bibliotecas',
    fonte: 'computador',
    nome: 'Auditoria do gerenciador de pacotes',
    destrava: 'A mesma resposta sobre bibliotecas com falha conhecida, sem depender do GitHub: usa a auditoria do gerenciador de pacotes que o projeto já tem.',
    le: 'O comando de auditoria do gerenciador de pacotes do próprio projeto (por exemplo, `npm audit`). Ele manda a lista das bibliotecas e versões do projeto ao registro de pacotes que o projeto já usa e recebe as falhas conhecidas. Nada é instalado.',
    ligar: 'Na maioria dos projetos não há o que ligar: basta o projeto ter o arquivo de versões travadas do gerenciador de pacotes dele (o lockfile) e o gerenciador estar instalado neste computador.',
    pedido: 'Ronda, confira as bibliotecas do meu sistema.',
    descobrir: 'o projeto tem manifesto e lockfile de um gerenciador com auditoria, e o gerenciador está instalado? Sem gerenciador de pacotes: não se aplica. Com gerenciador sem comando de auditoria instalado: desligada (não instale nada).',
  },
  {
    id: 'alertas-de-segredo',
    tipo: 'segredos',
    fonte: 'github',
    nome: 'Alertas de segredo do GitHub',
    destrava: 'O Ronda fica sabendo quando uma chave ou senha foi parar no repositório, onde ela está e se ainda vale, sem nunca guardar o valor dela.',
    le: 'A lista dos alertas de segredo do repositório (secret scanning), pelo comando `gh`, com a sua conta do GitHub, pedindo ao GitHub que não mande o valor. Só leitura; o valor do segredo nunca é gravado nem mostrado.',
    ligar:
      'No GitHub, abra o repositório, entre em Settings, depois em "Advanced Security" e clique em "Enable" ao lado de "Secret Protection". É de graça em repositório público; em repositório privado, depende do plano do GitHub. Você precisa ser administrador do repositório. Quem liga é você.',
    pedido: 'Ronda, ligue os alertas de segredo do GitHub.',
    descobrir: 'o `gh` está autenticado e a leitura de `repos/{owner}/{repo}/secret-scanning/alerts` responde? 404: desligada (os alertas de segredo não estão ligados, ou a conta não administra o repositório). Sem remoto no GitHub: não se aplica.',
  },
  {
    id: 'historico-do-git',
    tipo: 'segredos',
    fonte: 'computador',
    nome: 'Histórico do git',
    destrava: 'Achar a chave ou a senha que saiu do código mas continua no histórico, ao alcance de quem tem o repositório.',
    le: 'O histórico do git deste computador (os commits que ele já tem), para achar onde um segredo entrou. Não usa a rede. Se uma ferramenta de varredura de segredos já estiver instalada, o Claude pode usá-la; nada é instalado.',
    ligar: 'Basta o projeto ser um repositório git neste computador.',
    pedido: 'Ronda, procure segredos no histórico do meu repositório.',
    descobrir: 'a pasta é um repositório git? Sem git: não se aplica.',
  },
  {
    id: 'provedor',
    tipo: 'ar',
    fonte: 'provedor',
    nome: 'O que está ligado no provedor',
    destrava:
      'Ver o que existe de fato no ar e não está no repositório: função, gatilho ou tarefa agendada criada direto no provedor, proteção de tabela desligada, e as configurações de cadastro, login e limites que só existem no painel dele.',
    le: 'O que o conector do provedor (do banco, da hospedagem, da autenticação) mostra, quando a sessão do Claude Code tem um ligado. O Ronda usa só as leituras, mesmo que o conector também escreva, e nunca altera nada no ar.',
    ligar:
      'Ligue no Claude Code o conector do seu provedor, de preferência no modo só de leitura e apontado só para este projeto. Quem liga é você, com a sua conta do provedor: o Ronda não cria conta, não aceita termo e não guarda chave.',
    pedido: 'Ronda, confira o que está ligado no provedor.',
    descobrir: 'esta sessão tem as ferramentas de um conector do provedor do projeto (banco, hospedagem, autenticação), apontadas para este projeto? Sem conector: desligada. Projeto sem provedor de fora (roda inteiro no próprio servidor): não se aplica.',
  },
  {
    id: 'visao-de-fora',
    tipo: 'fora',
    fonte: 'site',
    nome: 'O sistema visto de fora',
    destrava: 'Saber o que um desconhecido vê no seu sistema publicado, sem conta: proteção do navegador que falta, arquivo que não devia estar acessível, chave no código entregue ao navegador, erro que entrega detalhe interno.',
    le: `Poucas páginas e arquivos públicos do seu próprio sistema (no máximo ${TETO_DA_VISAO_DE_FORA} requisições, só leitura, sem conta), feitas pelo Claude e só depois do seu sim para as comprovações.`,
    ligar: 'Basta o sistema estar no ar (o publicado, ou o ambiente local de pé) e o seu sim para as comprovações.',
    pedido: 'Ronda, olhe o sistema por fora.',
    descobrir: 'o sistema está no ar (o endereço publicado que a configuração do projeto mostra, ou o ambiente local de pé) e o sim das comprovações está gravado? Sem o sim, ou sem sistema no ar: desligada, com esse motivo.',
  },
];

/** A frase do bloco inteiro, no painel. */
export const PEDIDO_DAS_CONEXOES = 'Ronda, o que as minhas conexões dizem?';

export const IDS_DAS_CONEXOES: readonly string[] = CONEXOES.map((c) => c.id);
export const definicaoDe = (id: string): DefinicaoDaConexao | undefined => CONEXOES.find((c) => c.id === id);
/** As conexões de uma fonte, na ordem em que foram definidas. */
export const conexoesDaFonte = (fonte: FonteDaConexao): DefinicaoDaConexao[] => CONEXOES.filter((c) => c.fonte === fonte);

export const ESTADOS_DA_CONEXAO = ['ligada', 'desligada', 'nao-se-aplica'] as const;
export type EstadoDaConexao = (typeof ESTADOS_DA_CONEXAO)[number];

export const ALCANCES = ['alcanca', 'sem-alcance', 'a-avaliar'] as const;
export type Alcance = (typeof ALCANCES)[number];

/** Um alerta de biblioteca com falha conhecida, já julgado pelo Claude. */
export interface AlertaDeBiblioteca {
  pacote: string;
  ecossistema?: string;
  /** A versão que o lockfile do projeto instala. */
  versao?: string;
  /** O identificador público da falha (GHSA-..., CVE-...). */
  id?: string;
  gravidade?: string;
  /** Vai para produção, ou é só de desenvolvimento, de teste ou de build. */
  escopo?: 'producao' | 'desenvolvimento';
  alcance: Alcance;
  /** Por que alcança ou não alcança (obrigatório no sem-alcance). */
  porque?: string;
  /** A parte do mapa que usa a biblioteca. */
  parte?: string;
  /** O achado que ela virou (obrigatório no alcanca). */
  achado?: string;
}

export const VALIDADES = ['sim', 'nao', 'nao-sei'] as const;
export type Validade = (typeof VALIDADES)[number];

/** Um segredo achado no repositório ou no histórico. O valor nunca entra aqui. */
export interface SegredoAchado {
  /** O que é: "chave secreta do meio de pagamento", "senha do banco". */
  tipo: string;
  arquivo?: string;
  /** O commit em que entrou (curto). */
  commit?: string;
  linha?: number;
  /** Se ainda está válido, segundo a fonte. O Ronda nunca testa um segredo. */
  valido: Validade;
  /** Onde ele dá acesso, numa frase de negócio. */
  acesso?: string;
  achado?: string;
  /** Por que não virou achado (já foi trocado, é de teste, é um exemplo de mentira). */
  porque?: string;
}

export const DIFERENCAS = ['so-no-ar', 'difere', 'so-no-provedor', 'aviso'] as const;
export type Diferenca = (typeof DIFERENCAS)[number];

/** Uma coisa que o provedor mostra e o repositório não diz (ou diz diferente). */
export interface ItemDoAr {
  nome: string;
  /** função, gatilho, tarefa agendada, tabela, configuração de login... (livre) */
  tipo?: string;
  diferenca: Diferenca;
  /** O que foi visto no ar e o que isso significa. */
  nota: string;
  /** A parte do mapa que a carrega (obrigatória no so-no-ar: o que só existe no ar vira parte). */
  parte?: string;
  achado?: string;
}

export const RESULTADOS_DE_FORA = ['exposto', 'ok'] as const;

/** Uma coisa que um desconhecido vê (ou não vê) no sistema publicado. */
export interface ItemDeFora {
  nome: string;
  /** cabeçalho, arquivo, chave, erro, autenticação... (livre) */
  tipo?: string;
  resultado: (typeof RESULTADOS_DE_FORA)[number];
  nota: string;
  achado?: string;
}

interface BaseDaLeitura {
  em: string;
  /** O commit do que estava no ar quando foi lida (curto). */
  commit?: string;
  /** De onde veio: o comando ou o conector, em poucas palavras. */
  fonte: string;
}
export type Leitura =
  | (BaseDaLeitura & { tipo: 'bibliotecas'; alertas: AlertaDeBiblioteca[] })
  | (BaseDaLeitura & { tipo: 'segredos'; segredos: SegredoAchado[] })
  | (BaseDaLeitura & { tipo: 'ar'; pode_escrever: boolean; comparado: string; itens: ItemDoAr[] })
  | (BaseDaLeitura & { tipo: 'fora'; endereco: string; requisicoes: number; itens: ItemDeFora[] });

export interface RegistroDaConexao {
  estado: EstadoDaConexao;
  /** Quando o Claude conferiu se ela está disponível. */
  visto_em: string;
  /** Na desligada e na que não se aplica: por quê. */
  motivo?: string;
  /** O commit curto do que estava no ar quando foi conferida (para a que não se aplica ser conferida de novo quando o sistema muda). */
  commit?: string;
  leitura?: Leitura;
}

interface ArquivoDasConexoes {
  versao: 1;
  conexoes: Record<string, RegistroDaConexao>;
}

export class ConexaoError extends RefusedError {
  override name = 'ConexaoError';
}

const ACHADO = /^F-\d{3,}$/;
const COMMIT = /^[0-9a-f]{7,64}$/i;
/** Até onde vai um texto livre de um item; o resto é cortado. */
const LIMITE_DO_TEXTO = 400;
/** Quantos itens uma leitura guarda. */
export const LIMITE_DE_ITENS = 500;
/** O campo que carrega o valor de um segredo: o item que o traz é recusado. */
const CAMPO_COM_O_VALOR = /^(secret|secrets|valor|value|segredo|match|raw|token|chave|key|senha|password|conteudo|content|trecho|snippet|linha_inteira|line_content)$/i;

const texto = (x: unknown): x is string => typeof x === 'string' && x.trim().length > 0;
/** O texto traz o que parece o valor de um segredo (chave com prefixo conhecido, token, chave privada)? */
const FORMAS_DE_SEGREDO = [CHAVE_PRIVADA, JWT, CHAVE, BEARER, SEGREDO_SOLTO, SENHA_NO_ENDERECO].map((r) => new RegExp(r.source, r.flags.replace('g', '')));
/** Além das formas conhecidas, o texto que a máscara mudaria por causa de um rótulo de segredo (senha=, token:, DB_PASS=). */
export const temSegredo = (x: string): boolean => FORMAS_DE_SEGREDO.some((r) => r.test(x)) || /<apagado>/.test(mascarar(x.replace(/<apagado>/g, '')));
const curto = (x: string, limite = LIMITE_DO_TEXTO): string => {
  const t = mascarar(x.trim().replace(/\s+/g, ' '));
  return t.length > limite ? `${t.slice(0, limite)}…` : t;
};
/**
 * O nome de um item numa mensagem (de recusa ou de aviso): mascarado e curto. O que tem a forma de um segredo não é
 * ecoado nem pela metade: a mensagem diz só a posição do item.
 */
const rotulo = (x: unknown): string => (texto(x) && !temSegredo(x) ? ` (${curto(x, 60)})` : '');
/** O caminho de um arquivo do repositório: sem dois-pontos, igual, ponto e vírgula nem aspas (o que uma linha de código teria). */
const CAMINHO = /^[^\s=:;'"<>|?*][^=:;'"<>|?*]{0,298}$/;
/** O nome de um campo que dá para ecoar num aviso. */
const NOME_DE_CAMPO = /^[A-Za-z_][A-Za-z0-9_-]{0,39}$/;

export function lerConexoes(arquivo: string): Record<string, RegistroDaConexao> {
  const a = lerJsonSe<Partial<ArquivoDasConexoes>>(arquivo);
  if (!a || typeof a.conexoes !== 'object' || !a.conexoes) return {};
  const out: Record<string, RegistroDaConexao> = {};
  for (const [id, r] of Object.entries(a.conexoes)) {
    if (IDS_DAS_CONEXOES.includes(id) && r && ESTADOS_DA_CONEXAO.includes(r.estado) && typeof r.visto_em === 'string') out[id] = r;
  }
  return out;
}

function gravar(arquivo: string, conexoes: Record<string, RegistroDaConexao>): void {
  const a = {
    $comentario: 'O que as fontes de fora disseram do seu sistema, e quando o Ronda as leu. Nenhum valor de chave, token ou senha fica aqui.',
    versao: 1,
    conexoes,
  };
  writeFileAtomic(arquivo, `${JSON.stringify(a, null, 2)}\n`);
}

function exigirConexao(id: string): DefinicaoDaConexao {
  const d = definicaoDe(id);
  if (!d) throw new ConexaoError(`"${id}" não é uma conexão do Ronda. As conexões: ${IDS_DAS_CONEXOES.join(', ')}.`);
  return d;
}

/**
 * O Claude conferiu se as conexões estão disponíveis: ligada (dá para ler, e ainda não leu), desligada (com o motivo)
 * ou não se aplica a este projeto (com o motivo). A leitura anterior de uma conexão fica guardada.
 */
export function marcarConexoes(arquivo: string, travas: string, ids: readonly string[], estado: EstadoDaConexao, motivo: string | undefined, agora = new Date(), commit?: string): RegistroDaConexao[] {
  if (!ids.length) throw new ConexaoError(`diga a conexão: ${IDS_DAS_CONEXOES.join(', ')}.`);
  ids.forEach(exigirConexao);
  if (estado !== 'ligada' && !texto(motivo)) throw new ConexaoError(estado === 'desligada' ? 'diga por que está desligada (--motivo): o que faltou para ler, em palavras simples.' : 'diga por que não se aplica a este projeto (--motivo).');
  return withLock(
    'conexoes',
    () => {
      const todas = lerConexoes(arquivo);
      const out: RegistroDaConexao[] = [];
      for (const id of ids) {
        const antes = todas[id];
        const r: RegistroDaConexao = { estado, visto_em: agora.toISOString(), ...(texto(motivo) ? { motivo: curto(motivo) } : {}), ...(commit ? { commit } : {}), ...(antes?.leitura ? { leitura: antes.leitura } : {}) };
        todas[id] = r;
        out.push(r);
      }
      gravar(arquivo, todas);
      return out;
    },
    { dir: travas, what: 'registrar o estado de uma conexão' },
  );
}

export interface ContextoDaLeitura {
  /** Os ids dos achados que existem (F-NNN). */
  achados: ReadonlySet<string>;
  /** Os ids e os nomes das partes do mapa, quando a lista existe. */
  partes?: ReadonlySet<string>;
  /** O sim das comprovações está gravado. */
  autorizado: boolean;
  /** O commit curto do que está no ar. */
  commit?: string;
}

interface Conferencia {
  leitura?: Leitura;
  problemas: string[];
  /** O que foi deixado de fora sem recusar (um campo desconhecido). */
  avisos: string[];
}

function conferirAchado(onde: string, x: Record<string, unknown>, ctx: ContextoDaLeitura, p: string[]): string | undefined {
  if (x.achado === undefined || x.achado === null || x.achado === '') return undefined;
  const id = String(x.achado).trim();
  if (!ACHADO.test(id)) p.push(`${onde}: "achado" é o id de um achado (F-NNN).`);
  else if (!ctx.achados.has(id)) p.push(`${onde}: ${id} não está no registro de achados (ou foi descartado). Registre com "achado novo" antes de gravar a leitura.`);
  else return id;
  return undefined;
}

function conferirParte(onde: string, x: Record<string, unknown>, ctx: ContextoDaLeitura, p: string[]): string | undefined {
  if (!texto(x.parte)) return undefined;
  const parte = x.parte.trim();
  const conhecida = ctx.partes ? ctx.partes.has(parte) || ctx.partes.has(parte.toLowerCase()) : false;
  if (conhecida) return parte;
  if (temSegredo(parte)) {
    p.push(`${onde}: o campo "parte" traz o que parece o valor de um segredo. Ele é o id de uma parte de partes.json.`);
    return undefined;
  }
  if (ctx.partes) p.push(`${onde}: a parte "${curto(parte, 120)}" não está em partes.json. Acrescente-a à lista antes (o que só existe no ar também é parte).`);
  return curto(parte, 200);
}

/** Os campos que o item trouxe e o Ronda não guarda. O que carrega o valor de um segredo recusa a leitura. */
function camposDeFora(onde: string, x: Record<string, unknown>, conhecidos: readonly string[], p: string[], avisos: string[]): void {
  for (const bruto of Object.keys(x)) {
    if (conhecidos.includes(bruto)) continue;
    if (!NOME_DE_CAMPO.test(bruto) || temSegredo(bruto)) {
      p.push(`${onde}: tem um campo de nome inesperado (o nome de um campo é uma palavra simples). Nada do que vier nele é guardado: tire-o do arquivo.`);
      continue;
    }
    const k = bruto;
    if (CAMPO_COM_O_VALOR.test(k)) p.push(`${onde}: o campo "${k}" não é aceito. O valor de um segredo nunca é gravado: tire o campo do arquivo (e apague o arquivo depois de gravar).`);
    else avisos.push(`${onde}: o campo "${k}" não é guardado.`);
  }
}

function lista(raw: Record<string, unknown>, nome: string, p: string[]): Array<Record<string, unknown>> {
  const l = raw[nome];
  if (!Array.isArray(l)) {
    p.push(`falta a lista "${nome}" (vazia, [], quando a fonte não trouxe nada).`);
    return [];
  }
  if (l.length > LIMITE_DE_ITENS) p.push(`"${nome}" tem ${l.length} itens, e o Ronda guarda até ${LIMITE_DE_ITENS}: grave os que alcançam o sistema e junte os outros por motivo.`);
  const objetos = l.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x));
  // O item que não é um objeto (um texto solto, uma lista dentro da lista) não some calado: a leitura sairia limpa sem ter sido julgada.
  if (objetos.length < l.length) p.push(`"${nome}" tem ${l.length - objetos.length} ${l.length - objetos.length === 1 ? 'item que não é' : 'itens que não são'} um objeto ({ ... }): cada item é um objeto com os campos do formato.`);
  return objetos.slice(0, LIMITE_DE_ITENS);
}

/**
 * Confere a forma do que o Claude leu e devolve a leitura limpa (só os campos conhecidos, sem segredo), ou os
 * problemas. O que a forma alcança: cada alerta julgado; o que alcança, com o achado; o que não alcança, com o porquê;
 * o segredo sem o valor; o que só existe no ar, com a parte; a visão de fora, com o sim e dentro do teto.
 */
export function conferirLeitura(def: DefinicaoDaConexao, raw: unknown, ctx: ContextoDaLeitura, agora = new Date()): Conferencia {
  const p: string[] = [];
  const avisos: string[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { problemas: ['a leitura é um objeto JSON (veja skills/ronda/FORMATOS.md, "A leitura de uma conexão").'], avisos };
  const r = raw as Record<string, unknown>;
  if (!texto(r.fonte)) p.push('falta "fonte": de onde veio, em poucas palavras (o comando, ou o conector).');
  const base: BaseDaLeitura = { em: agora.toISOString(), ...(ctx.commit ? { commit: ctx.commit } : {}), fonte: texto(r.fonte) ? curto(r.fonte, 200) : '' };

  if (def.tipo === 'bibliotecas') {
    const alertas = lista(r, 'alertas', p).map((x, i): AlertaDeBiblioteca => {
      const onde = `alertas[${i}]${rotulo(x.pacote)}`;
      camposDeFora(onde, x, ['pacote', 'ecossistema', 'versao', 'id', 'gravidade', 'escopo', 'alcance', 'porque', 'parte', 'achado'], p, avisos);
      if (!texto(x.pacote)) p.push(`${onde}: falta "pacote" (o nome da biblioteca).`);
      if (!ALCANCES.includes(x.alcance as Alcance)) p.push(`${onde}: "alcance" é ${ALCANCES.join(', ')}. Cada alerta sai julgado: alcança o sistema, não alcança, ou ainda falta avaliar.`);
      if (x.escopo !== undefined && x.escopo !== 'producao' && x.escopo !== 'desenvolvimento') p.push(`${onde}: "escopo" é producao ou desenvolvimento.`);
      const achado = conferirAchado(onde, x, ctx, p);
      const parte = conferirParte(onde, x, ctx, p);
      if (x.alcance === 'alcanca' && !achado) p.push(`${onde}: o alerta que alcança o sistema vira achado. Registre com "achado novo --classe componente-vulneravel" e cite aqui ("achado": "F-NNN").`);
      if (x.alcance === 'sem-alcance' && !texto(x.porque)) p.push(`${onde}: "sem-alcance" precisa do porquê ("porque"): não vai para produção, o trecho com a falha não é chamado, ou só recebe valor que o sistema controla.`);
      if (x.alcance !== 'alcanca' && achado) p.push(`${onde}: tem achado e não está como "alcanca".`);
      return {
        pacote: texto(x.pacote) ? curto(x.pacote, 120) : '',
        ...(texto(x.ecossistema) ? { ecossistema: curto(x.ecossistema, 40) } : {}),
        ...(texto(x.versao) ? { versao: curto(x.versao, 40) } : {}),
        ...(texto(x.id) ? { id: curto(x.id, 60) } : {}),
        ...(texto(x.gravidade) ? { gravidade: curto(x.gravidade, 20).toLowerCase() } : {}),
        ...(x.escopo === 'producao' || x.escopo === 'desenvolvimento' ? { escopo: x.escopo } : {}),
        alcance: x.alcance as Alcance,
        ...(texto(x.porque) ? { porque: curto(x.porque) } : {}),
        ...(parte ? { parte } : {}),
        ...(achado ? { achado } : {}),
      };
    });
    return p.length ? { problemas: p, avisos } : { leitura: { ...base, tipo: 'bibliotecas', alertas }, problemas: [], avisos };
  }

  if (def.tipo === 'segredos') {
    const segredos = lista(r, 'segredos', p).map((x, i): SegredoAchado => {
      const onde = `segredos[${i}]`;
      camposDeFora(onde, x, ['tipo', 'arquivo', 'commit', 'linha', 'valido', 'acesso', 'achado', 'porque'], p, avisos);
      if (!texto(x.tipo)) p.push(`${onde}: falta "tipo" (o que é: "chave secreta do meio de pagamento", "senha do banco"). Nunca o valor.`);
      if (!VALIDADES.includes(x.valido as Validade)) p.push(`${onde}: "valido" é ${VALIDADES.join(', ')}: se o segredo ainda vale, segundo a fonte. O Ronda nunca testa um segredo.`);
      if (x.commit !== undefined && !(typeof x.commit === 'string' && COMMIT.test(x.commit.trim()))) p.push(`${onde}: "commit" é o hash do commit em que o segredo entrou.`);
      if (x.linha !== undefined && !(typeof x.linha === 'number' && Number.isInteger(x.linha) && x.linha > 0)) p.push(`${onde}: "linha" é o número da linha.`);
      const achado = conferirAchado(onde, x, ctx, p);
      if (x.valido === 'sim' && !achado) p.push(`${onde}: o segredo que ainda vale, segundo a fonte, é vulnerabilidade: registre o achado (classe segredo-no-codigo) e cite aqui ("achado": "F-NNN").`);
      else if (!achado && !texto(x.porque)) p.push(`${onde}: o segredo vira achado ("achado": "F-NNN", classe segredo-no-codigo) ou diz por que não virou ("porque": já foi trocado no provedor, é valor de exemplo, é de teste).`);
      // O texto que traz a forma de um segredo recusa a gravação, para o valor não ficar nem pela metade.
      for (const campo of ['tipo', 'arquivo', 'acesso', 'porque'] as const) {
        const v = x[campo];
        if (texto(v) && temSegredo(v)) p.push(`${onde}: o campo "${campo}" traz o que parece o valor de um segredo. Escreva só o que ele é e onde está, nunca o valor.`);
      }
      const arquivo = texto(x.arquivo) && CAMINHO.test(x.arquivo.trim()) && !temSegredo(x.arquivo) ? x.arquivo.trim() : undefined;
      if (texto(x.arquivo) && !arquivo) p.push(`${onde}: "arquivo" é só o caminho do arquivo no repositório (sem a linha, sem o valor).`);
      return {
        tipo: texto(x.tipo) ? curto(x.tipo, 160) : '',
        // O caminho fica como é (a máscara de número longo estragaria o nome de uma migration): só entra o que tem a forma de um caminho.
        ...(arquivo ? { arquivo } : {}),
        ...(typeof x.commit === 'string' && COMMIT.test(x.commit.trim()) ? { commit: x.commit.trim().toLowerCase().slice(0, 12) } : {}),
        ...(typeof x.linha === 'number' && Number.isInteger(x.linha) && x.linha > 0 ? { linha: x.linha } : {}),
        valido: x.valido as Validade,
        ...(texto(x.acesso) ? { acesso: curto(x.acesso) } : {}),
        ...(achado ? { achado } : {}),
        ...(texto(x.porque) ? { porque: curto(x.porque) } : {}),
      };
    });
    return p.length ? { problemas: p, avisos } : { leitura: { ...base, tipo: 'segredos', segredos }, problemas: [], avisos };
  }

  if (def.tipo === 'ar') {
    if (typeof r.pode_escrever !== 'boolean') p.push('falta "pode_escrever" (true ou false): o conector desta sessão também consegue escrever no provedor? O Ronda usa só as leituras de qualquer jeito, e o painel diz isso.');
    if (!texto(r.comparado)) p.push('falta "comparado": o que foi comparado com o repositório, numa frase ("12 funções, 3 gatilhos, 2 tarefas agendadas, a proteção de 9 tabelas e a configuração de login").');
    const itens = lista(r, 'itens', p).map((x, i): ItemDoAr => {
      const onde = `itens[${i}]${rotulo(x.nome)}`;
      camposDeFora(onde, x, ['nome', 'tipo', 'diferenca', 'nota', 'parte', 'achado'], p, avisos);
      if (!texto(x.nome)) p.push(`${onde}: falta "nome" (a função, o gatilho, a tabela, a configuração).`);
      if (!DIFERENCAS.includes(x.diferenca as Diferenca)) p.push(`${onde}: "diferenca" é so-no-ar (existe no ar e não no repositório), difere (existe nos dois e o ar está diferente), so-no-provedor (configuração que só vive no painel do provedor) ou aviso (aviso de segurança do próprio provedor).`);
      if (!texto(x.nota)) p.push(`${onde}: falta "nota": o que foi visto no ar e o que isso significa.`);
      const achado = conferirAchado(onde, x, ctx, p);
      const parte = conferirParte(onde, x, ctx, p);
      if (x.diferenca === 'so-no-ar' && !parte) p.push(`${onde}: o que só existe no ar vira parte do mapa. Acrescente a parte ao partes.json e cite aqui ("parte").`);
      return {
        nome: texto(x.nome) ? curto(x.nome, 160) : '',
        ...(texto(x.tipo) ? { tipo: curto(x.tipo, 60) } : {}),
        diferenca: x.diferenca as Diferenca,
        nota: texto(x.nota) ? curto(x.nota) : '',
        ...(parte ? { parte } : {}),
        ...(achado ? { achado } : {}),
      };
    });
    return p.length ? { problemas: p, avisos } : { leitura: { ...base, tipo: 'ar', pode_escrever: r.pode_escrever === true, comparado: curto(String(r.comparado), 300), itens }, problemas: [], avisos };
  }

  // A visão de fora é uma comprovação: só com o sim gravado, e dentro do teto de requisições.
  if (!ctx.autorizado) throw new ConexaoError('a visão de fora faz requisições ao sistema: só com o sim das comprovações gravado ("autorizar --por"). Sem o sim, registre a conexão como desligada, com esse motivo.');
  // Do endereço fica só a origem (protocolo, servidor e porta): sem usuário e senha, sem caminho, sem parâmetros.
  let endereco = '';
  const url = texto(r.endereco) && /^https?:\/\//i.test(r.endereco.trim()) && URL.canParse(r.endereco.trim()) ? new URL(r.endereco.trim()) : undefined;
  if (!url) p.push('falta "endereco": o endereço do sistema que foi olhado (http ou https), o da própria pessoa.');
  else endereco = curto(url.origin, 200);
  const n = r.requisicoes;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1) p.push('falta "requisicoes": quantas requisições a visão de fora fez (um número inteiro).');
  else if (n > TETO_DA_VISAO_DE_FORA) throw new ConexaoError(`a visão de fora fez ${n} requisições, e o teto é ${TETO_DA_VISAO_DE_FORA}. Ela é só a leitura de poucas páginas e arquivos públicos: nada de adivinhar caminho em massa, de força bruta ou de carga. O que pede mais do que isso não é desta peça, e esta leitura não é gravada.`);
  const itens = lista(r, 'itens', p).map((x, i): ItemDeFora => {
    const onde = `itens[${i}]${rotulo(x.nome)}`;
    camposDeFora(onde, x, ['nome', 'tipo', 'resultado', 'nota', 'achado'], p, avisos);
    if (!texto(x.nome)) p.push(`${onde}: falta "nome" (o cabeçalho, o arquivo, a página).`);
    if (x.resultado !== 'exposto' && x.resultado !== 'ok') p.push(`${onde}: "resultado" é exposto ou ok.`);
    if (!texto(x.nota)) p.push(`${onde}: falta "nota": o que a resposta mostrou.`);
    const achado = conferirAchado(onde, x, ctx, p);
    if (x.resultado === 'exposto' && !achado) p.push(`${onde}: o que está exposto vira achado, com a evidência ("evidencia grava", "achado novo") e citado aqui ("achado": "F-NNN").`);
    if (x.resultado === 'ok' && achado) p.push(`${onde}: tem achado e não está como "exposto".`);
    return {
      nome: texto(x.nome) ? curto(x.nome, 200) : '',
      ...(texto(x.tipo) ? { tipo: curto(x.tipo, 60) } : {}),
      resultado: x.resultado === 'exposto' ? 'exposto' : 'ok',
      nota: texto(x.nota) ? curto(x.nota) : '',
      ...(achado ? { achado } : {}),
    };
  });
  return p.length ? { problemas: p, avisos } : { leitura: { ...base, tipo: 'fora', endereco, requisicoes: n as number, itens }, problemas: [], avisos };
}

/** Grava a leitura de uma conexão (ela passa a ligada). Recusa a que não passa na conferência. */
export function gravarLeitura(arquivo: string, travas: string, id: string, raw: unknown, ctx: ContextoDaLeitura, agora = new Date()): { registro: RegistroDaConexao; avisos: string[] } {
  const def = exigirConexao(id);
  const { leitura, problemas, avisos } = conferirLeitura(def, raw, ctx, agora);
  if (!leitura) throw new ConexaoError(`a leitura não foi gravada:\n  - ${problemas.join('\n  - ')}`);
  return withLock(
    'conexoes',
    () => {
      const todas = lerConexoes(arquivo);
      const registro: RegistroDaConexao = { estado: 'ligada', visto_em: agora.toISOString(), leitura };
      todas[id] = registro;
      gravar(arquivo, todas);
      return { registro, avisos };
    },
    { dir: travas, what: 'gravar a leitura de uma conexão' },
  );
}

const plural = (n: number, um: string, varios: string): string => `${n} ${n === 1 ? um : varios}`;

/** O que a leitura disse, numa frase: quantos vieram, quantos alcançam o sistema e quantos ficaram só contados. */
export function resumoDaLeitura(l: Leitura): string {
  if (l.tipo === 'bibliotecas') {
    if (!l.alertas.length) return 'nenhum alerta aberto';
    const alcancam = l.alertas.filter((a) => a.alcance === 'alcanca');
    const sem = l.alertas.filter((a) => a.alcance === 'sem-alcance').length;
    const falta = l.alertas.filter((a) => a.alcance === 'a-avaliar').length;
    const achados = [...new Set(alcancam.flatMap((a) => (a.achado ? [a.achado] : [])))];
    return [
      plural(l.alertas.length, 'alerta', 'alertas'),
      [alcancam.length ? `${plural(alcancam.length, 'alcança', 'alcançam')} o sistema (${achados.join(', ')})` : 'nenhum alcança o sistema', sem ? `${sem} sem alcance, com o porquê` : '', falta ? `${falta} ainda por avaliar` : ''].filter(Boolean).join('; '),
    ].join(': ');
  }
  if (l.tipo === 'segredos') {
    if (!l.segredos.length) return 'nenhum segredo encontrado';
    const comAchado = l.segredos.filter((s) => s.achado).length;
    const viraram = [...new Set(l.segredos.flatMap((s) => (s.achado ? [s.achado] : [])))];
    const validos = l.segredos.filter((s) => s.valido === 'sim').length;
    const fora = l.segredos.filter((s) => !s.achado).length;
    return [
      plural(l.segredos.length, 'segredo encontrado', 'segredos encontrados'),
      [comAchado ? `${plural(comAchado, 'virou vulnerabilidade', 'viraram vulnerabilidade')} (${viraram.join(', ')})` : '', validos ? `${plural(validos, 'ainda vale', 'ainda valem')}, segundo a fonte` : '', fora ? `${fora} sem risco, com o porquê` : ''].filter(Boolean).join('; '),
    ].join(': ');
  }
  if (l.tipo === 'ar') {
    const conta = (d: Diferenca) => l.itens.filter((i) => i.diferenca === d).length;
    const achados = [...new Set(l.itens.flatMap((i) => (i.achado ? [i.achado] : [])))];
    const partes = [
      conta('so-no-ar') ? `${plural(conta('so-no-ar'), 'coisa existe', 'coisas existem')} no ar e não no repositório` : '',
      conta('difere') ? `${plural(conta('difere'), 'está diferente', 'estão diferentes')} no ar` : '',
      conta('so-no-provedor') ? `${plural(conta('so-no-provedor'), 'configuração só existe', 'configurações só existem')} no painel do provedor` : '',
      conta('aviso') ? plural(conta('aviso'), 'aviso de segurança do provedor', 'avisos de segurança do provedor') : '',
    ].filter(Boolean);
    return `${partes.length ? partes.join('; ') : 'o que está no ar bate com o repositório'}${achados.length ? ` (${plural(achados.length, 'vulnerabilidade', 'vulnerabilidades')}: ${achados.join(', ')})` : ''}`;
  }
  const expostos = l.itens.filter((i) => i.resultado === 'exposto');
  const achados = [...new Set(expostos.flatMap((i) => (i.achado ? [i.achado] : [])))];
  return `${plural(l.requisicoes, 'requisição', 'requisições')} (o teto é ${TETO_DA_VISAO_DE_FORA}): ${expostos.length ? `${plural(expostos.length, 'coisa exposta', 'coisas expostas')} (${achados.join(', ')})` : 'nada exposto no que foi olhado'}`;
}

/**
 * O que a leitura disse, em frases curtas e sem o id de achado nenhum (no painel, as vulnerabilidades ligadas à
 * conexão aparecem à parte, com o link para o cartão): quantos vieram, quantos alcançam o sistema, quantos ficaram só
 * contados e quantos falta avaliar; quantos segredos; quantas requisições e quantas coisas estavam expostas.
 */
export function fatosDaLeitura(l: Leitura): string[] {
  if (l.tipo === 'bibliotecas') {
    if (!l.alertas.length) return ['Nenhum alerta aberto'];
    const conta = (a: Alcance) => l.alertas.filter((x) => x.alcance === a).length;
    return [
      plural(l.alertas.length, 'alerta aberto', 'alertas abertos'),
      conta('alcanca') ? `${plural(conta('alcanca'), 'alcança', 'alcançam')} o seu sistema` : 'nenhum alcança o seu sistema',
      conta('sem-alcance') ? `${plural(conta('sem-alcance'), 'ficou só contado', 'ficaram só contados')}, com o porquê` : '',
      conta('a-avaliar') ? `${plural(conta('a-avaliar'), 'falta', 'faltam')} avaliar` : '',
    ].filter(Boolean);
  }
  if (l.tipo === 'segredos') {
    if (!l.segredos.length) return ['Nenhuma chave ou senha encontrada'];
    const comAchado = l.segredos.filter((s) => s.achado).length;
    const validos = l.segredos.filter((s) => s.valido === 'sim').length;
    const fora = l.segredos.length - comAchado;
    return [
      plural(l.segredos.length, 'chave ou senha encontrada', 'chaves ou senhas encontradas'),
      comAchado ? plural(comAchado, 'virou vulnerabilidade', 'viraram vulnerabilidade') : 'nenhuma virou vulnerabilidade',
      validos ? `${plural(validos, 'ainda vale', 'ainda valem')}, segundo a fonte` : '',
      fora ? `${plural(fora, 'ficou só contada', 'ficaram só contadas')}, com o porquê` : '',
    ].filter(Boolean);
  }
  if (l.tipo === 'ar') {
    const conta = (d: Diferenca) => l.itens.filter((i) => i.diferenca === d).length;
    const diferencas = [
      conta('so-no-ar') ? `${plural(conta('so-no-ar'), 'coisa existe', 'coisas existem')} no ar e não no repositório` : '',
      conta('difere') ? `${plural(conta('difere'), 'está diferente', 'estão diferentes')} no ar` : '',
      conta('so-no-provedor') ? `${plural(conta('so-no-provedor'), 'configuração só existe', 'configurações só existem')} no painel do provedor` : '',
      conta('aviso') ? plural(conta('aviso'), 'aviso de segurança do provedor', 'avisos de segurança do provedor') : '',
    ].filter(Boolean);
    return [`Comparado com o repositório: ${l.comparado}`, ...(diferencas.length ? diferencas : ['o que está no ar bate com o repositório'])];
  }
  const expostos = l.itens.filter((i) => i.resultado === 'exposto').length;
  return [`${plural(l.requisicoes, 'requisição', 'requisições')} ao seu sistema (o teto é ${TETO_DA_VISAO_DE_FORA})`, expostos ? plural(expostos, 'coisa exposta', 'coisas expostas') : 'nada exposto no que foi olhado'];
}

/**
 * O que virou vulnerabilidade numa leitura: o id do achado e o que a fonte disse dele (a biblioteca e a versão, o que
 * é o segredo e onde está, o que estava exposto). Um achado citado por mais de um item aparece uma vez, com tudo.
 */
export function achadosDaLeitura(l: Leitura): Array<{ achado: string; origem: string[] }> {
  const itens: Array<[string | undefined, string]> =
    l.tipo === 'bibliotecas'
      ? l.alertas.map((a) => [a.achado, `${a.pacote}${a.versao ? ` ${a.versao}` : ''}${a.id ? ` (${a.id})` : ''}`])
      : l.tipo === 'segredos'
        ? l.segredos.map((s) => [s.achado, `${s.tipo}${s.arquivo ? `, em ${s.arquivo}` : ''}`])
        : l.tipo === 'ar'
          ? l.itens.map((i) => [i.achado, `${i.tipo ? `${i.tipo} ` : ''}${i.nome}: ${i.nota}`])
          : l.itens.map((i) => [i.achado, `${i.nome}: ${i.nota}`]);
  const porAchado = new Map<string, string[]>();
  for (const [achado, origem] of itens) if (achado) porAchado.set(achado, [...(porAchado.get(achado) ?? []), origem]);
  return [...porAchado].map(([achado, origem]) => ({ achado, origem }));
}

/** O que ficou só contado, com o porquê de cada um: o painel mostra numa lista fechada, nunca como vulnerabilidade. */
export function soContados(l: Leitura): string[] {
  if (l.tipo === 'bibliotecas') return l.alertas.filter((a) => a.alcance !== 'alcanca').map((a) => `${a.pacote}${a.versao ? ` ${a.versao}` : ''}${a.id ? ` (${a.id})` : ''}: ${a.alcance === 'a-avaliar' ? 'ainda por avaliar' : (a.porque ?? 'sem alcance')}`);
  if (l.tipo === 'segredos') return l.segredos.filter((s) => !s.achado).map((s) => `${s.tipo}${s.arquivo ? `, em ${s.arquivo}` : ''}: ${s.porque ?? 'sem risco'}`);
  if (l.tipo === 'ar') return l.itens.filter((i) => !i.achado).map((i) => `${i.tipo ? `${i.tipo} ` : ''}${i.nome}: ${i.nota}`);
  return l.itens.filter((i) => i.resultado === 'ok').map((i) => `${i.nome}: ${i.nota}`);
}

export type SituacaoDaConexao = EstadoDaConexao | 'sem-verificar';

export interface ConexaoEmDia {
  def: DefinicaoDaConexao;
  registro?: RegistroDaConexao;
  situacao: SituacaoDaConexao;
  /** O que a inspeção faz agora com ela, ou nada (em dia). */
  aFazer?: 'verificar' | 'ler' | 'ler-de-novo' | 'conferir-de-novo';
  /** Há quantos dias foi lida (ou vista, na desligada). */
  dias?: number;
}

/** A data que não se lê (arquivo mexido à mão) conta como muito antiga: a leitura vence, em vez de valer para sempre. */
const diasDesde = (iso: string, agora: Date): number => {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? 9999 : Math.max(0, Math.floor((agora.getTime() - t) / 86_400_000));
};
/** O mesmo commit, com o hash abreviado em tamanhos diferentes. */
const mesmoCommit = (a: string, b: string): boolean => a.startsWith(b) || b.startsWith(a);

/**
 * O que cada conexão pede agora, para a inspeção não repetir trabalho a cada rodada: a que nunca foi verificada, a
 * ligada que nunca foi lida, a leitura vencida (DIAS_DA_LEITURA dias ou mais; no histórico do git, quando o que está no
 * ar mudou de commit, e pelos dias quando não dá para comparar o commit) e a desligada vista há mais que isso. A que não se aplica
 * só é conferida de novo depois desse prazo e se o que está no ar mudou (o projeto pode ter ganho o que a conexão lê).
 */
export function situacaoDasConexoes(conexoes: Record<string, RegistroDaConexao>, agora = new Date(), commitDoAr?: string): ConexaoEmDia[] {
  return CONEXOES.map((def): ConexaoEmDia => {
    const registro = conexoes[def.id];
    if (!registro) return { def, situacao: 'sem-verificar', aFazer: 'verificar' };
    if (registro.estado === 'nao-se-aplica') {
      const dias = diasDesde(registro.visto_em, agora);
      const mudou = !(commitDoAr && registro.commit) || !mesmoCommit(commitDoAr, registro.commit);
      return { def, registro, situacao: 'nao-se-aplica', dias, ...(dias >= DIAS_DA_LEITURA && mudou ? { aFazer: 'conferir-de-novo' as const } : {}) };
    }
    if (registro.estado === 'desligada') {
      const dias = diasDesde(registro.visto_em, agora);
      return { def, registro, situacao: 'desligada', dias, ...(dias >= DIAS_DA_LEITURA ? { aFazer: 'conferir-de-novo' as const } : {}) };
    }
    if (!registro.leitura) return { def, registro, situacao: 'ligada', aFazer: 'ler' };
    const dias = diasDesde(registro.leitura.em, agora);
    const daParaComparar = Boolean(commitDoAr && registro.leitura.commit);
    const vencida = def.id === 'historico-do-git' && daParaComparar ? !mesmoCommit(commitDoAr!, registro.leitura.commit!) : dias >= DIAS_DA_LEITURA;
    return { def, registro, situacao: 'ligada', dias, ...(vencida ? { aFazer: 'ler-de-novo' as const } : {}) };
  });
}

/**
 * De que conexão veio cada achado: a primeira, na ordem das conexões, que segue ligada e cuja leitura o cita. É o que
 * o `conexoes.json` já guarda (o item da leitura que cita o achado); o achado não leva a origem. A conexão que
 * desligou depois, ou cuja leitura nova não cita mais o achado, deixa de ser a origem dele.
 */
export function origemDosAchados(s: readonly ConexaoEmDia[]): Map<string, DefinicaoDaConexao> {
  const origem = new Map<string, DefinicaoDaConexao>();
  for (const c of s) {
    if (c.situacao !== 'ligada' || !c.registro?.leitura) continue;
    for (const { achado } of achadosDaLeitura(c.registro.leitura)) if (!origem.has(achado)) origem.set(achado, c.def);
  }
  return origem;
}

/** As conexões que pedem algo agora. */
export const conexoesAFazer = (s: readonly ConexaoEmDia[]): ConexaoEmDia[] => s.filter((c) => c.aFazer);
