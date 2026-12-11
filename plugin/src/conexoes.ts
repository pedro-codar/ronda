// As conexões: o que as fontes de fora já sabem do sistema, juntado num lugar só.
//
// O Ronda não é scanner. Quem consulta a fonte de fora é o Claude da pessoa, com o que ela já tem ligado (o `gh` já
// autenticado, o comando de auditoria do gerenciador de pacotes do projeto, um conector só de leitura do provedor), e
// julga o que veio com o que sabe do negócio. Este arquivo é o lugar onde isso fica. O código daqui não usa a rede:
// recebe, confere a forma, mascara, guarda e mostra.
//
// Desde a 1.20, as conexões são abertas: a pessoa conecta o que quiser (o banco gerenciado, a hospedagem, a proteção
// na borda, o que existir), e o código não tem um conjunto fechado. Uma conexão aberta tem uma receita, aprovada pela
// pessoa uma vez: os sinais que ela quer ver (src/sinais.ts) e a instrução de como ler cada um. As seis conexões das
// versões 1.17 a 1.19 viraram receitas conhecidas (RECEITAS_CONHECIDAS): continuam com o formato de leitura delas, com
// as mesmas regras, e não pedem aprovação, porque a inspeção cuida delas sozinha.
//
//   .ronda/dados/conexoes.json   fora do git do projeto, como os achados: de cada conexão, o estado, a receita aprovada
//                                (quem aprovou e quando), a última leitura e o que ela disse; e as sugestões do que
//                                ainda dá para conectar
//   .ronda/dados/sinais.json     as últimas leituras de cada sinal (números e estados), para a comparação
//
// Regras que o código cobra:
//   - conexão desligada não é defeito nem nota: é só o que o Ronda ainda não consegue ver;
//   - o que veio de fora só vira achado quando alcança o sistema: cada alerta sai julgado (alcança, com o achado; sem
//     alcance, com o porquê; ou ainda por avaliar), e o que não alcança fica só contado;
//   - o valor de um segredo nunca é gravado: o item que traz o valor é recusado, só os campos conhecidos ficam, e todo
//     texto passa por `mascarar`. A receita guarda a instrução de como ler, nunca uma credencial;
//   - toda leitura de uma conexão aberta traz os mesmos sinais da receita, e o valor de um sinal é um número ou um
//     estado: nunca uma lista de gente ou de endereços;
//   - "fora do normal" é decidido pelo código (src/sinais.ts), e não é vulnerabilidade sozinho.
import { dirname, join } from 'node:path';
import { BEARER, CHAVE, CHAVE_PRIVADA, JWT, mascarar, RefusedError, SEGREDO_SOLTO, SENHA_NO_ENDERECO } from './guard.ts';
import { withLock, writeFileAtomic } from './lock.ts';
import { lerJsonSe } from './projeto.ts';
import { conferirSinaisDaReceita, conferirValores, EMAIL_OU_ENDERECO, gravarSinais, idReservado, juntarLeituras, lerSinais, type LeituraDoSinal, type SinalDaReceita } from './sinais.ts';

/** O formato da leitura: os quatro das receitas conhecidas, e o das conexões abertas (os sinais da receita). */
export type TipoDeConexao = 'bibliotecas' | 'segredos' | 'ar' | 'fora' | 'sinais';

export interface DefinicaoDaConexao {
  id: string;
  tipo: TipoDeConexao;
  /** É uma das receitas conhecidas (as seis das versões 1.17 a 1.19), que a inspeção cuida sozinha. */
  conhecida: boolean;
  /** Como a pessoa vê no painel. */
  nome: string;
  /**
   * O serviço de que a leitura é: o cartão em que ela aparece na aba Conexões ("GitHub", "Este computador"). Nas
   * receitas conhecidas é fixo; na conexão aberta é o que a receita diz e, sem isso, o nome da própria conexão.
   */
  servico: string;
  /**
   * De onde vem o serviço quando ele não é fixo. 'remoto': o serviço onde o repositório está hospedado, lido do endereço
   * do remoto no git local, sem rede (o histórico do git é "do GitHub" quando o repositório mora lá). 'dito': o que a
   * sessão disse ao registrar a conexão (`--servico`: o nome do provedor do projeto). Sem saber, vale `servico`.
   */
  servicoVem?: 'remoto' | 'dito';
  /** O nome da leitura dentro do cartão do serviço, sem repetir o nome dele ("Alertas de biblioteca"). */
  leitura: string;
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

/**
 * As receitas conhecidas: as seis conexões das versões 1.17 a 1.19. Não são a lista das conexões (qualquer nome é
 * aceito): são as que já vêm com o formato de leitura pronto e que a inspeção verifica e lê sem ninguém pedir.
 */
export const RECEITAS_CONHECIDAS: readonly DefinicaoDaConexao[] = [
  {
    id: 'alertas-de-biblioteca',
    tipo: 'bibliotecas',
    conhecida: true,
    nome: 'Alertas de biblioteca do GitHub',
    servico: 'GitHub',
    leitura: 'Alertas de biblioteca',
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
    conhecida: true,
    nome: 'Auditoria do gerenciador de pacotes',
    servico: 'Este computador',
    leitura: 'Auditoria de pacotes',
    destrava: 'A mesma resposta sobre bibliotecas com falha conhecida, sem depender do GitHub: usa a auditoria do gerenciador de pacotes que o projeto já tem.',
    le: 'O comando de auditoria do gerenciador de pacotes do próprio projeto (por exemplo, `npm audit`). Ele manda a lista das bibliotecas e versões do projeto ao registro de pacotes que o projeto já usa e recebe as falhas conhecidas. Nada é instalado.',
    ligar: 'Na maioria dos projetos não há o que ligar: basta o projeto ter o arquivo de versões travadas do gerenciador de pacotes dele (o lockfile) e o gerenciador estar instalado neste computador.',
    pedido: 'Ronda, confira as bibliotecas do meu sistema.',
    descobrir: 'o projeto tem manifesto e lockfile de um gerenciador com auditoria, e o gerenciador está instalado? Sem gerenciador de pacotes: não se aplica. Com gerenciador sem comando de auditoria instalado: desligada (não instale nada).',
  },
  {
    id: 'alertas-de-segredo',
    tipo: 'segredos',
    conhecida: true,
    nome: 'Alertas de segredo do GitHub',
    servico: 'GitHub',
    leitura: 'Alertas de segredo',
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
    conhecida: true,
    nome: 'Histórico do git',
    servico: 'Repositório',
    servicoVem: 'remoto',
    leitura: 'Histórico do git',
    destrava: 'Achar a chave ou a senha que saiu do código mas continua no histórico, ao alcance de quem tem o repositório.',
    le: 'O histórico do git deste computador (os commits que ele já tem), para achar onde um segredo entrou. Não usa a rede. Se uma ferramenta de varredura de segredos já estiver instalada, o Claude pode usá-la; nada é instalado.',
    ligar: 'Basta o projeto ser um repositório git neste computador.',
    pedido: 'Ronda, procure segredos no histórico do meu repositório.',
    descobrir: 'a pasta é um repositório git? Sem git: não se aplica.',
  },
  {
    id: 'provedor',
    tipo: 'ar',
    conhecida: true,
    nome: 'O que está ligado no provedor',
    servico: 'Provedor do sistema',
    servicoVem: 'dito',
    leitura: 'O que está ligado no provedor',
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
    conhecida: true,
    nome: 'O sistema visto de fora',
    servico: 'Site publicado',
    leitura: 'O sistema visto de fora',
    destrava: 'Saber o que um desconhecido vê no seu sistema publicado, sem conta: proteção do navegador que falta, arquivo que não devia estar acessível, chave no código entregue ao navegador, erro que entrega detalhe interno.',
    le: `Poucas páginas e arquivos públicos do seu próprio sistema (no máximo ${TETO_DA_VISAO_DE_FORA} requisições, só leitura, sem conta), feitas pelo Claude e só depois do seu sim para as comprovações.`,
    ligar: 'Basta o sistema estar no ar (o publicado, ou o ambiente local de pé) e o seu sim para as comprovações.',
    pedido: 'Ronda, olhe o sistema por fora.',
    descobrir: 'o sistema está no ar (o endereço publicado que a configuração do projeto mostra, ou o ambiente local de pé) e o sim das comprovações está gravado? Sem o sim, ou sem sistema no ar: desligada, com esse motivo.',
  },
];

/** As frases da aba, no painel: ler tudo de novo, e descobrir o que ainda dá para conectar. */
export const PEDIDO_DAS_CONEXOES = 'Ronda, leia as conexões.';
export const PEDIDO_DAS_SUGESTOES = 'Ronda, o que dá para conectar no meu sistema?';

export const IDS_CONHECIDOS: readonly string[] = RECEITAS_CONHECIDAS.map((c) => c.id);
/** A receita conhecida com este id, se for uma delas. */
export const receitaConhecida = (id: string): DefinicaoDaConexao | undefined => RECEITAS_CONHECIDAS.find((c) => c.id === id);

/** Quantas conexões abertas um projeto pode ter, e quantas sugestões ficam guardadas. */
export const TETO_DE_CONEXOES = 20;
export const TETO_DE_SUGESTOES = 8;

/** O id de uma conexão: palavras minúsculas com hífen ("supabase", "protecao-na-borda"). */
export const ID_DE_CONEXAO = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** O id que sai de um nome livre: sem acento, em minúsculas, com hífen ("Proteção na borda" vira "protecao-na-borda"). */
export function idDaConexao(nome: string): string {
  return idInteiro(nome).slice(0, TAMANHO_DO_ID).replace(/-+$/, '');
}
const TAMANHO_DO_ID = 40;
/** O mesmo id, sem o corte: o nome que passa do tamanho é recusado ao conectar, para dois nomes longos não virarem um id só. */
const idInteiro = (nome: string): string =>
  nome
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/** A receita de uma conexão aberta: o que a pessoa aprovou ver, e como ler. Nunca uma credencial. */
export interface Receita {
  /** O nome da conexão, como a pessoa disse ("Supabase", "Hospedagem"). */
  nome: string;
  /**
   * O serviço de que ela é, quando o nome da conexão não é o do serviço ("Banco de produção", do serviço "Supabase"):
   * as conexões do mesmo serviço ficam no mesmo cartão do painel. A receita gravada antes da 1.21 não tem isto, e a
   * conexão dela fica num cartão com o próprio nome.
   */
  servico?: string;
  /** Com o que a sessão lê (o conector, o comando já com a conta da pessoa), numa frase. */
  le: string;
  sinais: SinalDaReceita[];
  /** Quem aprovou a lista de sinais, e quando (como o sim das comprovações). */
  aprovada: { por: string; em: string };
}

/** O id de um serviço: o nome dele sem acento, em minúsculas, com hífen. É o que junta as leituras no mesmo cartão. */
export const idDoServico = (nome: string): string => idDaConexao(nome) || 'servico';
/** O nome da leitura de uma conexão aberta dentro do cartão do serviço: o da conexão, ou "Sinais" quando ele é o do serviço. */
export const LEITURA_DOS_SINAIS = 'Sinais';

/** A definição de uma conexão aberta, a partir da receita dela. */
export function definicaoAberta(id: string, r: Pick<Receita, 'nome' | 'le' | 'servico'>): DefinicaoDaConexao {
  const servico = typeof r.servico === 'string' && r.servico.trim() ? r.servico.trim() : r.nome;
  return {
    id,
    tipo: 'sinais',
    conhecida: false,
    nome: r.nome,
    servico,
    leitura: idDoServico(servico) === idDoServico(r.nome) ? LEITURA_DOS_SINAIS : r.nome,
    destrava: 'Os números que você aprovou ver desta conexão, de segurança e de saúde do sistema, e o aviso quando um deles sai do normal.',
    le: r.le,
    ligar: '',
    pedido: `Ronda, leia a conexão ${r.nome}.`,
    descobrir: '',
  };
}

/** A frase pronta para pedir o conserto de todas as vulnerabilidades em aberto que vieram de uma conexão, e a de tirá-la. */
export const pedidoDeConserto = (nome: string | readonly string[]): string => {
  const nomes = typeof nome === 'string' ? [nome] : nome;
  return nomes.length === 1 ? `Ronda, corrija as vulnerabilidades que vieram da conexão ${nomes[0]}.` : `Ronda, corrija as vulnerabilidades que vieram das conexões ${nomes.slice(0, -1).join(', ')} e ${nomes.at(-1)}.`;
};
export const pedidoDeDesconectar = (nome: string): string => `Ronda, desconecte ${nome}.`;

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
  | (BaseDaLeitura & { tipo: 'fora'; endereco: string; requisicoes: number; itens: ItemDeFora[] })
  | (BaseDaLeitura & { tipo: 'sinais'; pode_escrever: boolean; achados: AchadoDaConexao[] });

/** Numa conexão aberta: o achado que a leitura trouxe (já registrado, com evidência), e o que a fonte mostrou dele. */
export interface AchadoDaConexao {
  achado: string;
  /** O que a fonte mostrou, numa frase de negócio. */
  origem: string;
  /** O sinal que levou a ele, quando foi um. */
  sinal?: string;
}

/** Uma tecnologia que o projeto usa e ainda não está conectada: quem diz é a sessão, que sabe o que alcança. */
export interface Sugestao {
  nome: string;
  /** A sessão conseguiu ler (testou uma leitura): dá para conectar agora. */
  pronta: boolean;
  /** Na pronta: com o que deu para ler. Na outra: o que falta para ler, em palavras simples. */
  como?: string;
  falta?: string;
  /** A frase para pedir ("Ronda, conecte a Vercel."). */
  pedido: string;
  /** O serviço de que ela é, quando o nome não é o do serviço: no painel, ela entra no cartão dele. */
  servico?: string;
}

export interface RegistroDaConexao {
  estado: EstadoDaConexao;
  /** Quando o Claude conferiu se ela está disponível. */
  visto_em: string;
  /** Na desligada e na que não se aplica: por quê. */
  motivo?: string;
  /** O commit curto do que estava no ar quando foi conferida (para a que não se aplica ser conferida de novo quando o sistema muda). */
  commit?: string;
  leitura?: Leitura;
  /** Na conexão aberta: a receita aprovada. */
  receita?: Receita;
  /** A última tentativa de leitura não deu certo: quando, e o motivo em palavras simples. Some na leitura seguinte. */
  falha?: { em: string; motivo: string };
  /** A pessoa pediu para desconectar: a inspeção não confere de novo sozinha. */
  a_pedido?: true;
  /** Na receita conhecida cujo serviço a sessão diz (o provedor): o nome do serviço ("Supabase"), para o cartão do painel. */
  servico?: string;
}

/**
 * O arquivo. A versão 1 (Ronda 1.17 a 1.19) tinha só `conexoes`, com as seis conexões fixas; a versão 2 aceita
 * qualquer conexão e guarda as sugestões. O registro de cada conexão tem a mesma forma nas duas: o arquivo antigo é
 * lido como está, sem perder estado, leitura nem o achado que a leitura cita, e sai na versão 2 na primeira gravação.
 */
interface ArquivoDasConexoes {
  versao: 1 | 2;
  conexoes: Record<string, RegistroDaConexao>;
  sugestoes?: { em: string; lista: Sugestao[] };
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
/**
 * A credencial escrita num comando ou numa frase, que as formas conhecidas não pegam: `curl -u usuario:senha`,
 * `--pass X`, `-pX`, `X-API-Key: X`, "senha do painel: X". É uma rede, não uma garantia: a skill manda nunca escrever
 * a credencial, e a recusa pega o descuido mais comum.
 */
const CREDENCIAL_NO_TEXTO = [
  /(?:^|\s)(?:-u|--user)\s+[^\s:]+:\S+/,
  /(?:^|\s)--?(?:pass(?:word|wd)?|senha|pwd|secret|token|api[-_]?key|auth)(?:\s+|=)\S+/i,
  /(?:^|\s)-p(?=\S*\d)\S{6,}/,
  /\b[A-Za-z-]*(?:api[-_ ]?key|token|secret|auth(?:orization)?)[A-Za-z-]*\s*[:=]\s*(?=\S*\d)\S{6,}/i,
  /\b(?:senha|password|passwd|chave|segredo|secret|token)\b[^.:=\n]{0,30}[:=]\s*(?=\S*\d)\S{6,}/i,
];
/** O texto traz o que parece o valor de um segredo (chave com prefixo conhecido, token, chave privada)? */
const FORMAS_DE_SEGREDO = [CHAVE_PRIVADA, JWT, CHAVE, BEARER, SEGREDO_SOLTO, SENHA_NO_ENDERECO].map((r) => new RegExp(r.source, r.flags.replace('g', '')));
/** Além das formas conhecidas, o texto que a máscara mudaria por causa de um rótulo de segredo (senha=, token:, DB_PASS=). */
export const temSegredo = (x: string): boolean => FORMAS_DE_SEGREDO.some((r) => r.test(x)) || CREDENCIAL_NO_TEXTO.some((r) => r.test(x)) || /<apagado>/.test(mascarar(x.replace(/<apagado>/g, '')));
/**
 * O texto traz o que não é do Ronda guardar: um e-mail, um endereço de rede, ou o que a máscara apagaria (documento,
 * telefone). Vale para o nome de uma conexão e para as frases de uma conexão aberta: elas dizem o serviço e o que
 * falta, nunca quem nem de onde.
 */
const temGenteOuEndereco = (x: string): boolean => EMAIL_OU_ENDERECO.test(x) || mascarar(x) !== x;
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

const receitaValida = (r: unknown): r is Receita => {
  const x = r as Partial<Receita> | undefined;
  if (!(x && typeof x.nome === 'string' && x.nome.trim() && typeof x.le === 'string' && Array.isArray(x.sinais) && x.aprovada && typeof x.aprovada.por === 'string' && typeof x.aprovada.em === 'string')) return false;
  if (x.servico !== undefined && typeof x.servico !== 'string') return false;
  // O arquivo mexido à mão não derruba o painel: a receita com um sinal fora do formato não se lê.
  return conferirSinaisDaReceita(x.sinais, temSegredo).problemas.length === 0;
};

interface Conteudo {
  conexoes: Record<string, RegistroDaConexao>;
  sugestoes?: { em: string; lista: Sugestao[] };
}

/** Lê o arquivo, o de agora e o das versões 1.17 a 1.19. O que não tem a forma de um registro fica de fora. */
function lerArquivo(arquivo: string): Conteudo {
  const a = lerJsonSe<Partial<ArquivoDasConexoes>>(arquivo);
  if (!a || typeof a.conexoes !== 'object' || !a.conexoes) return { conexoes: {} };
  const conexoes: Record<string, RegistroDaConexao> = {};
  for (const [id, r] of Object.entries(a.conexoes)) {
    if (!r || !ESTADOS_DA_CONEXAO.includes(r.estado) || typeof r.visto_em !== 'string') continue;
    // Uma receita conhecida, ou uma conexão aberta com a receita dela. O registro sem nenhuma das duas não se lê.
    if (receitaConhecida(id) || (ID_DE_CONEXAO.test(id) && !idReservado(id) && receitaValida(r.receita))) conexoes[id] = r;
  }
  const s = a.sugestoes;
  const lista = Array.isArray(s?.lista) ? s.lista.filter((x) => x && typeof x.nome === 'string' && typeof x.pedido === 'string' && typeof x.pronta === 'boolean' && (x.servico === undefined || typeof x.servico === 'string')) : [];
  return { conexoes, ...(s && typeof s.em === 'string' && lista.length ? { sugestoes: { em: s.em, lista } } : {}) };
}

export function lerConexoes(arquivo: string): Record<string, RegistroDaConexao> {
  return lerArquivo(arquivo).conexoes;
}

/** As sugestões que a sessão gravou: o que o projeto usa e ainda dá (ou falta algo) para conectar. */
export function lerSugestoes(arquivo: string): Sugestao[] {
  return lerArquivo(arquivo).sugestoes?.lista ?? [];
}

/** Onde ficam as leituras dos sinais: ao lado do registro das conexões. */
export const arquivoDosSinais = (arquivoDasConexoes: string): string => join(dirname(arquivoDasConexoes), 'sinais.json');

function gravar(arquivo: string, c: Conteudo): void {
  const a = {
    $comentario: 'As conexões deste projeto: o que as fontes de fora disseram do seu sistema, quando o Ronda as leu e a receita que você aprovou para cada uma. Nenhum valor de chave, token ou senha fica aqui.',
    versao: 2,
    conexoes: c.conexoes,
    ...(c.sugestoes ? { sugestoes: c.sugestoes } : {}),
  };
  writeFileAtomic(arquivo, `${JSON.stringify(a, null, 2)}\n`);
}

/** A receita conhecida cujo serviço a sessão diz (o provedor) leva o nome dito no registro; sem ele, o nome genérico. */
export const comServicoDito = (def: DefinicaoDaConexao, registro: Pick<RegistroDaConexao, 'servico'> | undefined): DefinicaoDaConexao =>
  def.servicoVem === 'dito' && typeof registro?.servico === 'string' && registro.servico.trim() ? { ...def, servico: curto(registro.servico, 60) } : def;

/**
 * Os hospedeiros de repositório que o Ronda reconhece pelo endereço do remoto: a palavra no nome do servidor e o
 * serviço. É dado fixo, como o serviço das receitas conhecidas; o que não está aqui vira o cartão "Repositório".
 */
export const HOSPEDEIROS_DE_REPOSITORIO: ReadonlyArray<{ palavra: string; servico: string }> = [
  { palavra: 'github', servico: 'GitHub' },
  { palavra: 'gitlab', servico: 'GitLab' },
  { palavra: 'bitbucket', servico: 'Bitbucket' },
  { palavra: 'azure', servico: 'Azure DevOps' },
  { palavra: 'visualstudio', servico: 'Azure DevOps' },
  { palavra: 'codeberg', servico: 'Codeberg' },
];

/**
 * O serviço onde o repositório está hospedado, pelo endereço do remoto (`https://servidor/...`, `ssh://git@servidor/...`
 * ou `git@servidor:dono/repositorio.git`). Só o nome do serviço sai daqui: o endereço, que pode trazer usuário e
 * senha, não é guardado nem mostrado. Caminho local, servidor desconhecido ou nada: sem resposta.
 */
export function servicoDoRemoto(endereco: string | undefined): string | undefined {
  const e = (endereco ?? '').trim();
  const servidor = (/^[a-z][a-z0-9+.-]*:\/\/(?:[^@/]*@)?([^/:?#@]+)/i.exec(e) ?? /^(?:[^@/\\\s:]+@)?([a-z0-9][a-z0-9.-]+):(?!\/\/)/i.exec(e))?.[1];
  if (!servidor) return undefined;
  const partes = servidor.toLowerCase().split('.');
  return HOSPEDEIROS_DE_REPOSITORIO.find((h) => partes.includes(h.palavra))?.servico;
}

/** O serviço de uma conexão no painel: o do remoto (para a leitura que é do repositório), quando se sabe; senão, o da definição. */
export const servicoNoPainel = (def: Pick<DefinicaoDaConexao, 'servico' | 'servicoVem'>, hospedagem: string | undefined): string =>
  def.servicoVem === 'remoto' && hospedagem ? hospedagem : def.servico;

/** A definição de uma conexão: a receita conhecida, ou a da conexão aberta que está no registro. */
export function definicaoDe(id: string, conexoes: Record<string, RegistroDaConexao> = {}): DefinicaoDaConexao | undefined {
  const conhecida = receitaConhecida(id);
  if (conhecida) return comServicoDito(conhecida, conexoes[id]);
  const r = conexoes[id]?.receita;
  return r ? definicaoAberta(id, r) : undefined;
}

/** O id de uma conexão a partir do que foi digitado: o id, ou o nome que a pessoa deu. */
export function acharConexao(dito: string, conexoes: Record<string, RegistroDaConexao>): string | undefined {
  const d = dito.trim();
  if (receitaConhecida(d) || Object.hasOwn(conexoes, d)) return d;
  const id = idDaConexao(d);
  if (receitaConhecida(id) || Object.hasOwn(conexoes, id)) return id;
  return Object.entries(conexoes).find(([, r]) => r.receita?.nome.toLowerCase() === d.toLowerCase())?.[0];
}

const conectadas = (conexoes: Record<string, RegistroDaConexao>): string => {
  const abertas = Object.keys(conexoes).filter((id) => !receitaConhecida(id));
  return `As receitas conhecidas: ${IDS_CONHECIDOS.join(', ')}.${abertas.length ? ` As conectadas neste projeto: ${abertas.join(', ')}.` : ''} Para conectar outra: "conexao conecta <nome> --arquivo <receita.json> --por <quem aprovou>".`;
};

function exigirConexao(id: string, conexoes: Record<string, RegistroDaConexao>): DefinicaoDaConexao {
  const d = definicaoDe(id, conexoes);
  if (!d) throw new ConexaoError(`"${ID_DE_CONEXAO.test(id) ? id : 'isso'}" não é uma conexão deste projeto. ${conectadas(conexoes)}`);
  return d;
}

/**
 * O Claude conferiu se uma receita conhecida está disponível: ligada (dá para ler, e ainda não leu), desligada (com o
 * motivo) ou não se aplica a este projeto (com o motivo). A leitura anterior fica guardada. A conexão aberta não passa
 * por aqui: ela entra com a receita aprovada (`conectar`) e sai com `desconectar`.
 */
export function marcarConexoes(arquivo: string, travas: string, ids: readonly string[], estado: EstadoDaConexao, motivo: string | undefined, agora = new Date(), commit?: string, servicoDito?: string): RegistroDaConexao[] {
  if (!ids.length) throw new ConexaoError(`diga a conexão: ${IDS_CONHECIDOS.join(', ')}.`);
  const abertas = ids.filter((id) => !receitaConhecida(id));
  if (abertas.length) throw new ConexaoError(`"ligada", "desligada" e "nao-se-aplica" valem para as receitas conhecidas (${IDS_CONHECIDOS.join(', ')}). Uma conexão aberta entra com a receita aprovada ("conexao conecta <nome> --arquivo <receita.json> --por <quem aprovou>") e sai com "conexao desconecta <nome>".`);
  if (estado !== 'ligada' && !texto(motivo)) throw new ConexaoError(estado === 'desligada' ? 'diga por que está desligada (--motivo): o que faltou para ler, em palavras simples.' : 'diga por que não se aplica a este projeto (--motivo).');
  // O serviço dito (--servico): só para a receita cujo serviço a sessão diz, e conferido como o de uma receita aberta.
  const problemas: string[] = [];
  const servico = conferirServico('o serviço (--servico)', servicoDito, problemas);
  if (problemas.length) throw new ConexaoError(problemas.join(' '));
  const semServico = servico ? ids.filter((id) => receitaConhecida(id)!.servicoVem !== 'dito') : [];
  if (semServico.length) throw new ConexaoError(`"--servico" diz de que provedor é a conexão "provedor" (o nome dele, para o cartão do painel). ${semServico.join(', ')}: o serviço já é conhecido, não precisa dizer.`);
  return withLock(
    'conexoes',
    () => {
      const c = lerArquivo(arquivo);
      const out: RegistroDaConexao[] = [];
      for (const id of ids) {
        const antes = c.conexoes[id];
        const doRegistro = servico ?? antes?.servico;
        const r: RegistroDaConexao = { estado, visto_em: agora.toISOString(), ...(texto(motivo) ? { motivo: curto(motivo) } : {}), ...(commit ? { commit } : {}), ...(antes?.leitura ? { leitura: antes.leitura } : {}), ...(doRegistro ? { servico: doRegistro } : {}) };
        c.conexoes[id] = r;
        out.push(r);
      }
      gravar(arquivo, c);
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
  /** Na conexão aberta: a receita aprovada, contra a qual a leitura é conferida. */
  receita?: Receita;
}

interface Conferencia {
  leitura?: Leitura;
  /** Na conexão aberta: o valor de cada sinal da receita. */
  valores?: Record<string, LeituraDoSinal>;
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
  // Na conexão aberta, a receita já diz com o que se lê: a "fonte" da leitura é opcional.
  if (!texto(r.fonte) && def.tipo !== 'sinais') p.push('falta "fonte": de onde veio, em poucas palavras (o comando, ou o conector).');
  const base: BaseDaLeitura = { em: agora.toISOString(), ...(ctx.commit ? { commit: ctx.commit } : {}), fonte: texto(r.fonte) ? curto(r.fonte, 200) : (ctx.receita?.le ?? '') };

  if (def.tipo === 'sinais') {
    const receita = ctx.receita;
    if (!receita) return { problemas: ['esta conexão não tem receita aprovada: proponha os sinais à pessoa e grave com "conexao conecta".'], avisos };
    for (const k of Object.keys(r)) {
      if (['fonte', 'pode_escrever', 'sinais', 'achados'].includes(k)) continue;
      if (!NOME_DE_CAMPO.test(k) || temSegredo(k)) p.push('a leitura tem um campo de nome inesperado. Nada do que vier nele é guardado: tire-o do arquivo.');
      else if (CAMPO_COM_O_VALOR.test(k)) p.push(`o campo "${k}" não é aceito. O valor de um segredo nunca é gravado: tire o campo do arquivo.`);
      else p.push(`o campo "${k}" não é da leitura de uma conexão aberta. Ela traz só "sinais" (o valor de cada sinal da receita), "pode_escrever" e, quando houver, "achados". Lista de endereços, de e-mails ou de usuários não entra: o sinal é contagem, percentual ou estado.`);
    }
    if (typeof r.pode_escrever !== 'boolean') p.push('falta "pode_escrever" (true ou false): o que esta sessão usou para ler também consegue escrever no provedor? O Ronda usa só as leituras de qualquer jeito, e o painel diz isso.');
    const { leituras, problemas } = conferirValores(receita.sinais, r.sinais, agora, temSegredo);
    p.push(...problemas);
    const brutos = r.achados === undefined || r.achados === null ? [] : r.achados;
    if (Array.isArray(brutos) && brutos.length > LIMITE_DE_ITENS) p.push(`"achados" tem ${brutos.length} itens, e uma leitura guarda até ${LIMITE_DE_ITENS}.`);
    if (!Array.isArray(brutos)) p.push('"achados" é a lista do que a leitura mostrou e já virou achado ([{ "achado": "F-NNN", "origem": "o que a fonte mostrou" }]); sem nenhum, deixe de fora.');
    const achados = (Array.isArray(brutos) ? brutos.slice(0, LIMITE_DE_ITENS) : []).flatMap((x, i): AchadoDaConexao[] => {
      const onde = `achados[${i}]`;
      if (!x || typeof x !== 'object' || Array.isArray(x)) {
        p.push(`${onde}: cada item é um objeto ({ "achado": "F-NNN", "origem": "o que a fonte mostrou" }).`);
        return [];
      }
      const it = x as Record<string, unknown>;
      camposDeFora(onde, it, ['achado', 'origem', 'sinal'], p, avisos);
      const achado = conferirAchado(onde, it, ctx, p);
      if (!achado) p.push(`${onde}: falta "achado" (F-NNN). Sinal fora do normal não é vulnerabilidade sozinho: o que entra aqui é o achado já registrado, com a evidência dele.`);
      if (!texto(it.origem)) p.push(`${onde}: falta "origem": o que a fonte mostrou, numa frase de negócio.`);
      else if (temSegredo(it.origem)) p.push(`${onde}: o campo "origem" traz o que parece o valor de um segredo.`);
      else if (EMAIL_OU_ENDERECO.test(it.origem)) p.push(`${onde}: o campo "origem" traz um e-mail ou um endereço de rede. Diga o que a fonte mostrou, sem dizer quem nem de onde.`);
      const sinal = texto(it.sinal) ? it.sinal.trim() : undefined;
      if (sinal && !receita.sinais.some((s) => s.id === sinal)) p.push(`${onde}: "sinal" é o id de um sinal da receita (${receita.sinais.map((s) => s.id).join(', ')}).`);
      return achado && texto(it.origem) ? [{ achado, origem: curto(it.origem), ...(sinal ? { sinal } : {}) }] : [];
    });
    return p.length ? { problemas: p, avisos } : { leitura: { ...base, tipo: 'sinais', pode_escrever: r.pode_escrever === true, achados }, valores: leituras, problemas: [], avisos };
  }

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

/**
 * Grava a leitura de uma conexão (ela passa a ligada). Recusa a que não passa na conferência. Na conexão aberta, o
 * valor de cada sinal vai para o histórico (.ronda/dados/sinais.json), e a leitura guarda só quando foi e os achados.
 */
export function gravarLeitura(arquivo: string, travas: string, id: string, raw: unknown, ctx: ContextoDaLeitura, agora = new Date()): { registro: RegistroDaConexao; avisos: string[] } {
  return withLock(
    'conexoes',
    () => {
      const c = lerArquivo(arquivo);
      const def = exigirConexao(id, c.conexoes);
      const antes = c.conexoes[id];
      const { leitura, valores, problemas, avisos } = conferirLeitura(def, raw, { ...ctx, ...(antes?.receita ? { receita: antes.receita } : {}) }, agora);
      if (!leitura) throw new ConexaoError(`a leitura não foi gravada:\n  - ${problemas.join('\n  - ')}`);
      if (antes?.receita && valores) {
        const sinais = arquivoDosSinais(arquivo);
        const historico = lerSinais(sinais);
        historico[id] = juntarLeituras(historico[id], antes.receita.sinais, valores);
        gravarSinais(sinais, historico);
      }
      const registro: RegistroDaConexao = { estado: 'ligada', visto_em: agora.toISOString(), leitura, ...(antes?.receita ? { receita: antes.receita } : {}), ...(antes?.servico ? { servico: antes.servico } : {}) };
      c.conexoes[id] = registro;
      gravar(arquivo, c);
      return { registro, avisos };
    },
    { dir: travas, what: 'gravar a leitura de uma conexão' },
  );
}

/**
 * O serviço dito numa receita ou numa sugestão ("Supabase", "GitHub"): um nome curto, sem credencial, sem gente e sem
 * endereço. Sem ele, o serviço é o próprio nome da conexão.
 */
function conferirServico(onde: string, bruto: unknown, p: string[]): string | undefined {
  if (bruto === undefined || bruto === null || bruto === '') return undefined;
  if (!texto(bruto)) p.push(`${onde} é o nome do serviço de que a conexão é ("Supabase", "GitHub"), em texto.`);
  else if (temSegredo(bruto)) p.push(`${onde} traz o que parece uma chave, um token ou uma senha.`);
  else if (temGenteOuEndereco(bruto.trim())) p.push(`${onde} traz um e-mail, um endereço de rede ou um número de documento. Use o nome do serviço ("Supabase", "GitHub"), sem dizer quem nem de onde.`);
  else if (!idDaConexao(bruto) || idInteiro(bruto).length > TAMANHO_DO_ID || idReservado(idDaConexao(bruto))) p.push(`${onde} é longo demais ou não pode ser usado. Use o nome curto do serviço, com até ${TAMANHO_DO_ID} letras e números ("Supabase", "GitHub").`);
  else return curto(bruto, 60);
  return undefined;
}

/**
 * Conecta: grava a receita que a pessoa aprovou (os sinais, como ler cada um e a faixa normal), com quem aprovou e
 * quando. Conectar de novo troca a receita (é outra aprovação): as leituras dos sinais que continuam ficam guardadas.
 */
export function conectar(arquivo: string, travas: string, nome: string, raw: unknown, por: string | undefined, agora = new Date()): { id: string; registro: RegistroDaConexao; nova: boolean } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ConexaoError('a receita é um objeto JSON: { "le": "com o que a sessão lê", "sinais": [ ... ] } (veja skills/ronda/FORMATOS.md, "A receita de uma conexão").');
  const r = raw as Record<string, unknown>;
  if (texto(r.nome) && texto(nome) && idDaConexao(r.nome) !== idDaConexao(nome)) throw new ConexaoError('o "nome" dentro do arquivo da receita é diferente do nome dito no comando. Vale o do comando: tire o "nome" do arquivo.');
  const nomeDito = (texto(nome) ? nome : texto(r.nome) ? r.nome : '').trim().replace(/\s+/g, ' ');
  if (!nomeDito) throw new ConexaoError('diga o nome da conexão, como a pessoa disse ("Supabase", "Hospedagem").');
  if (temSegredo(nomeDito)) throw new ConexaoError('o nome da conexão traz o que parece uma chave, um token ou uma senha.');
  if (temGenteOuEndereco(nomeDito)) throw new ConexaoError('o nome da conexão traz um e-mail, um endereço de rede ou um número de documento. Use o nome do serviço ("Supabase", "Hospedagem"), sem dizer quem nem de onde.');
  if (idInteiro(nomeDito).length > TAMANHO_DO_ID) throw new ConexaoError(`o nome da conexão é longo demais. Use o nome curto do serviço, com até ${TAMANHO_DO_ID} letras e números ("Supabase", "Banco de produção").`);
  const id = idDaConexao(nomeDito);
  if (!id) throw new ConexaoError('o nome da conexão precisa de pelo menos uma letra ou um número.');
  if (idReservado(id)) throw new ConexaoError('esse nome não pode ser usado para uma conexão. Use o nome do serviço ("Supabase", "Hospedagem").');
  const conhecida = receitaConhecida(id);
  if (conhecida) throw new ConexaoError(`"${id}" é uma receita conhecida (${conhecida.nome}): ela não pede receita. Veja se dá para ler e registre com "conexao ligada ${id}" e "conexao grava ${id} --arquivo <json>".`);
  if (!texto(por)) throw new ConexaoError('diga quem aprovou a lista de sinais (--por), nas palavras da conversa. A receita só é gravada depois do sim da pessoa.');
  const p: string[] = [];
  if (!texto(r.le)) p.push('falta "le": com o que a sessão lê esta conexão, numa frase ("o conector do provedor desta sessão, só as leituras"; "o comando do provedor, já com a conta da pessoa").');
  else if (temSegredo(r.le)) p.push('o campo "le" traz o que parece uma chave, um token ou uma senha. A receita diz com o que se lê, nunca a credencial.');
  else if (temGenteOuEndereco(r.le.trim())) p.push('o campo "le" traz um e-mail, um endereço de rede ou um número de documento. Diga com o que se lê ("o conector do provedor desta sessão"), sem dizer quem nem de onde.');
  const servico = conferirServico('o campo "servico"', r.servico, p);
  for (const k of Object.keys(r)) {
    if (['nome', 'le', 'sinais', 'servico'].includes(k)) continue;
    if (!NOME_DE_CAMPO.test(k) || temSegredo(k)) p.push('a receita tem um campo de nome inesperado. Nada do que vier nele é guardado: tire-o do arquivo.');
    else if (CAMPO_COM_O_VALOR.test(k)) p.push(`o campo "${k}" não é aceito. A receita nunca guarda chave, token ou senha: tire o campo do arquivo.`);
    else p.push(`o campo "${k}" não é da receita. Ela tem "le", "sinais" e, quando o nome da conexão não é o do serviço, "servico".`);
  }
  const { sinais, problemas } = conferirSinaisDaReceita(r.sinais, temSegredo);
  p.push(...problemas);
  if (p.length) throw new ConexaoError(`a receita não foi gravada:\n  - ${p.join('\n  - ')}`);
  return withLock(
    'conexoes',
    () => {
      const c = lerArquivo(arquivo);
      const antes = c.conexoes[id];
      const abertas = Object.keys(c.conexoes).filter((x) => !receitaConhecida(x));
      if (!antes && abertas.length >= TETO_DE_CONEXOES) throw new ConexaoError(`este projeto já tem ${abertas.length} conexões, e o teto é ${TETO_DE_CONEXOES}. Desconecte uma antes ("conexao desconecta <nome>").`);
      const receita: Receita = { nome: curto(nomeDito, 60), ...(servico ? { servico } : {}), le: curto(r.le as string, 200), sinais, aprovada: { por: curto(por!, 120), em: agora.toISOString() } };
      const registro: RegistroDaConexao = { estado: 'ligada', visto_em: agora.toISOString(), receita, ...(antes?.leitura?.tipo === 'sinais' ? { leitura: antes.leitura } : {}) };
      c.conexoes[id] = registro;
      // As leituras dos sinais que saíram da receita saem junto; as dos que ficaram continuam valendo.
      const arq = arquivoDosSinais(arquivo);
      const historico = lerSinais(arq);
      if (historico[id]) {
        historico[id] = juntarLeituras(historico[id], sinais, {});
        gravarSinais(arq, historico);
      }
      // A sugestão que virou conexão sai da lista das sugestões.
      if (c.sugestoes) {
        const lista = c.sugestoes.lista.filter((s) => idDaConexao(s.nome) !== id);
        if (lista.length) c.sugestoes = { ...c.sugestoes, lista };
        else delete c.sugestoes;
      }
      gravar(arquivo, c);
      return { id, registro, nova: !antes };
    },
    { dir: travas, what: 'gravar a receita de uma conexão' },
  );
}

/**
 * Desconecta: tira a conexão. Os achados que vieram dela continuam no registro de achados (ninguém os apaga): só
 * deixam de aparecer como vindos dela. A receita conhecida fica desligada "a pedido", e a inspeção não a confere de
 * novo sozinha; a conexão aberta sai com a receita e as leituras dos sinais.
 */
export function desconectar(arquivo: string, travas: string, dito: string, agora = new Date()): { id: string; nome: string; achados: string[] } {
  return withLock(
    'conexoes',
    () => {
      const c = lerArquivo(arquivo);
      const id = acharConexao(dito, c.conexoes);
      const def = id ? definicaoDe(id, c.conexoes) : undefined;
      if (!id || !def) throw new ConexaoError(`não achei essa conexão neste projeto. ${conectadas(c.conexoes)}`);
      const antes = c.conexoes[id];
      const achados = antes?.leitura && antes.estado === 'ligada' ? achadosDaLeitura(antes.leitura).map((a) => a.achado) : [];
      if (def.conhecida) c.conexoes[id] = { estado: 'desligada', visto_em: agora.toISOString(), motivo: 'Desconectada a seu pedido.', a_pedido: true, ...(c.conexoes[id]?.servico ? { servico: c.conexoes[id]!.servico } : {}) };
      else {
        delete c.conexoes[id];
        const arq = arquivoDosSinais(arquivo);
        const historico = lerSinais(arq);
        if (historico[id]) {
          delete historico[id];
          gravarSinais(arq, historico);
        }
      }
      gravar(arquivo, c);
      return { id, nome: def.nome, achados };
    },
    { dir: travas, what: 'desconectar uma conexão' },
  );
}

/**
 * A leitura não deu certo (o conector não respondeu, a conta não tem acesso, o comando não está mais logado): fica o
 * motivo, em palavras simples, e os valores da leitura anterior continuam como estavam. Nenhum número é inventado.
 */
export function registrarFalha(arquivo: string, travas: string, id: string, motivo: string | undefined, agora = new Date()): RegistroDaConexao {
  if (!texto(motivo)) throw new ConexaoError('diga por que não deu para ler (--motivo), em palavras simples.');
  if (temSegredo(motivo)) throw new ConexaoError('o motivo traz o que parece uma chave, um token ou uma senha. Diga só o que faltou para ler.');
  if (temGenteOuEndereco(motivo.trim())) throw new ConexaoError('o motivo traz um e-mail, um endereço de rede ou um número de documento. Diga só o que faltou para ler, sem dizer quem nem de onde.');
  return withLock(
    'conexoes',
    () => {
      const c = lerArquivo(arquivo);
      exigirConexao(id, c.conexoes);
      const antes = c.conexoes[id];
      if (!antes || antes.estado !== 'ligada') throw new ConexaoError(`"${id}" não está conectada. A receita conhecida que não dá para ler fica "desligada", com o motivo ("conexao desligada ${id} --motivo").`);
      const registro: RegistroDaConexao = { ...antes, falha: { em: agora.toISOString(), motivo: curto(motivo, 200) } };
      c.conexoes[id] = registro;
      gravar(arquivo, c);
      return registro;
    },
    { dir: travas, what: 'registrar a leitura que não deu certo' },
  );
}

/**
 * As sugestões: as tecnologias que o projeto usa e ainda não estão conectadas. Quem diz é a sessão, porque só ela sabe
 * o que alcança: "pronta" é só a que ela conseguiu ler numa leitura de teste; na outra, o que falta para ler. A lista
 * nova substitui a anterior (a lista vazia apaga).
 */
export function gravarSugestoes(arquivo: string, travas: string, raw: unknown, agora = new Date()): Sugestao[] {
  if (!Array.isArray(raw)) throw new ConexaoError('as sugestões são uma lista JSON: [{ "nome": "Hospedagem", "pronta": true, "como": "o comando do provedor já está com a conta da pessoa", "pedido": "Ronda, conecte a hospedagem." }]. A lista vazia, [], apaga as sugestões.');
  if (raw.length > TETO_DE_SUGESTOES) throw new ConexaoError(`são ${raw.length} sugestões, e o Ronda guarda até ${TETO_DE_SUGESTOES}: fique com as que mais importam para este sistema.`);
  const p: string[] = [];
  const vistos = new Set<string>();
  const lista = raw.flatMap((x, i): Sugestao[] => {
    const onde = `sugestões[${i}]`;
    if (!x || typeof x !== 'object' || Array.isArray(x)) {
      p.push(`${onde}: cada sugestão é um objeto ({ "nome", "pronta", "como" ou "falta", "pedido" }).`);
      return [];
    }
    const s = x as Record<string, unknown>;
    const antes = p.length;
    for (const k of Object.keys(s)) if (!['nome', 'pronta', 'como', 'falta', 'pedido', 'servico'].includes(k)) p.push(`${onde}: tem um campo que não é da sugestão. Ela tem "nome", "pronta", "como" ou "falta", "pedido" e, quando o nome não é o do serviço, "servico".`);
    const servico = conferirServico(`${onde}: o campo "servico"`, s.servico, p);
    if (!texto(s.nome) || !idDaConexao(s.nome)) p.push(`${onde}: falta "nome" (a tecnologia, como a pessoa a chama: "Hospedagem", "Proteção na borda").`);
    else if (idInteiro(s.nome).length > TAMANHO_DO_ID || idReservado(idDaConexao(s.nome))) p.push(`${onde}: o "nome" é longo demais ou não pode ser usado. Use o nome curto do serviço, com até ${TAMANHO_DO_ID} letras e números.`);
    else if (vistos.has(idDaConexao(s.nome))) p.push(`${onde}: "${curto(s.nome, 60)}" está repetida.`);
    else vistos.add(idDaConexao(s.nome));
    if (typeof s.pronta !== 'boolean') p.push(`${onde}: falta "pronta" (true ou false): true só quando esta sessão conseguiu ler numa leitura de teste.`);
    if (s.pronta === true && !texto(s.como)) p.push(`${onde}: a sugestão pronta diz com o que a leitura de teste foi feita ("como"). Sem ter conseguido ler, ela não é pronta.`);
    if (s.pronta === false && !texto(s.falta)) p.push(`${onde}: a sugestão que não está pronta diz o que falta para ler ("falta"), em palavras simples.`);
    if (s.pedido !== undefined && !(typeof s.pedido === 'string' && /^Ronda, conecte .+\.$/.test(s.pedido.trim()))) p.push(`${onde}: "pedido" é a frase da pessoa, no formato "Ronda, conecte a hospedagem.".`);
    for (const campo of ['nome', 'como', 'falta', 'pedido'] as const) {
      const v = s[campo];
      if (texto(v) && temSegredo(v)) p.push(`${onde}: o campo "${campo}" traz o que parece uma chave, um token ou uma senha.`);
      else if (texto(v) && temGenteOuEndereco(v.trim())) p.push(`${onde}: o campo "${campo}" traz um e-mail, um endereço de rede ou um número de documento. Diga o serviço e o que falta, sem dizer quem nem de onde.`);
    }
    if (p.length > antes) return [];
    const nomeDaSugestao = curto(s.nome as string, 60);
    return [{ nome: nomeDaSugestao, pronta: s.pronta === true, ...(s.pronta === true ? { como: curto(s.como as string, 200) } : { falta: curto(s.falta as string, 200) }), pedido: texto(s.pedido) ? curto(s.pedido, 120) : `Ronda, conecte ${nomeDaSugestao}.`, ...(servico ? { servico } : {}) }];
  });
  if (p.length) throw new ConexaoError(`as sugestões não foram gravadas:\n  - ${p.join('\n  - ')}`);
  return withLock(
    'conexoes',
    () => {
      const c = lerArquivo(arquivo);
      if (lista.length) c.sugestoes = { em: agora.toISOString(), lista };
      else delete c.sugestoes;
      gravar(arquivo, c);
      return lista;
    },
    { dir: travas, what: 'gravar as sugestões de conexão' },
  );
}

const plural = (n: number, um: string, varios: string): string => `${n} ${n === 1 ? um : varios}`;

/** O que a leitura disse, numa frase: quantos vieram, quantos alcançam o sistema e quantos ficaram só contados. */
export function resumoDaLeitura(l: Leitura): string {
  if (l.tipo === 'sinais') {
    const achados = [...new Set(l.achados.map((a) => a.achado))];
    return `sinais lidos${achados.length ? `; ${plural(achados.length, 'vulnerabilidade veio', 'vulnerabilidades vieram')} desta leitura (${achados.join(', ')})` : ''}`;
  }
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
 * O que virou vulnerabilidade numa leitura: o id do achado e o que a fonte disse dele (a biblioteca e a versão, o que
 * é o segredo e onde está, o que estava exposto). Um achado citado por mais de um item aparece uma vez, com tudo.
 */
export function achadosDaLeitura(l: Leitura): Array<{ achado: string; origem: string[] }> {
  const itens: Array<[string | undefined, string]> =
    l.tipo === 'sinais'
      ? l.achados.map((a) => [a.achado, a.origem])
      : l.tipo === 'bibliotecas'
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
  if (l.tipo === 'sinais') return [];
  if (l.tipo === 'bibliotecas') return l.alertas.filter((a) => a.alcance !== 'alcanca').map((a) => `${a.pacote}${a.versao ? ` ${a.versao}` : ''}${a.id ? ` (${a.id})` : ''}: ${a.alcance === 'a-avaliar' ? 'ainda por avaliar' : (a.porque ?? 'sem alcance')}`);
  if (l.tipo === 'segredos') return l.segredos.filter((s) => !s.achado).map((s) => `${s.tipo}${s.arquivo ? `, em ${s.arquivo}` : ''}: ${s.porque ?? 'sem risco'}`);
  if (l.tipo === 'ar') return l.itens.filter((i) => !i.achado).map((i) => `${i.tipo ? `${i.tipo} ` : ''}${i.nome}: ${i.nota}`);
  return l.itens.filter((i) => i.resultado === 'ok').map((i) => `${i.nome}: ${i.nota}`);
}

/**
 * Os números de uma leitura de receita conhecida, para a linha dela no painel (até três): quantos alertas, quantos
 * alcançam o sistema, quantos segredos, quantas coisas expostas. O rótulo concorda com o número ("1 chave ou senha
 * encontrada", "2 chaves ou senhas encontradas"). O que a leitura contou e o que ela julgou aparecem sempre, mesmo
 * zero ("2 alertas abertos", "0 alcançam o seu sistema"); do resto, o zero fica de fora, porque não diz nada.
 * `virou` marca o número que conta o que virou vulnerabilidade (o alerta que alcança o sistema, o segredo com achado,
 * a coisa exposta): acima de zero, o painel não o mostra na linha, porque o cartão da vulnerabilidade já diz.
 */
export function numerosDaLeitura(l: Leitura): Array<{ rotulo: string; valor: number; virou?: true }> {
  const n = (valor: number, um: string, varios: string, sempre = false, virou = false) => ({ rotulo: valor === 1 ? um : varios, valor, sempre, virou });
  const todos =
    l.tipo === 'bibliotecas'
      ? [
          n(l.alertas.length, 'alerta aberto', 'alertas abertos', true),
          n(l.alertas.filter((a) => a.alcance === 'alcanca').length, 'alcança o seu sistema', 'alcançam o seu sistema', l.alertas.length > 0, true),
          n(l.alertas.filter((a) => a.alcance === 'a-avaliar').length, 'por avaliar', 'por avaliar'),
        ]
      : l.tipo === 'segredos'
        ? [
            n(l.segredos.length, 'chave ou senha encontrada', 'chaves ou senhas encontradas', true),
            // O segredo que ainda vale, segundo a fonte, é sempre achado (a conferência da leitura exige): não tem número próprio.
            n(l.segredos.filter((s) => s.achado).length, 'virou vulnerabilidade', 'viraram vulnerabilidade', l.segredos.length > 0, true),
          ]
        : l.tipo === 'ar'
          ? [
              n(l.itens.filter((i) => i.diferenca === 'so-no-ar' || i.diferenca === 'difere').length, 'diferença entre o ar e o repositório', 'diferenças entre o ar e o repositório', true),
              n(l.itens.filter((i) => i.diferenca === 'so-no-provedor').length, 'configuração só no painel do provedor', 'configurações só no painel do provedor'),
              n(l.itens.filter((i) => i.diferenca === 'aviso').length, 'aviso de segurança do provedor', 'avisos de segurança do provedor'),
            ]
          : l.tipo === 'fora'
            ? [n(l.itens.filter((i) => i.resultado === 'exposto').length, 'coisa exposta', 'coisas expostas', true, true), n(l.requisicoes, 'requisição ao seu sistema', 'requisições ao seu sistema')]
            : [];
  return todos.filter((x) => x.sempre || x.valor > 0).map(({ rotulo, valor, virou }) => ({ rotulo, valor, ...(virou ? { virou: true as const } : {}) }));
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
/** A leitura que não deu certo há menos de DIAS_DA_LEITURA dias: a inspeção não tenta de novo sozinha antes disso. */
const tentouHaPouco = (r: RegistroDaConexao, agora: Date): boolean => Boolean(r.falha && diasDesde(r.falha.em, agora) < DIAS_DA_LEITURA);
/** O mesmo commit, com o hash abreviado em tamanhos diferentes. */
const mesmoCommit = (a: string, b: string): boolean => a.startsWith(b) || b.startsWith(a);

/**
 * O que cada conexão pede agora, para a inspeção não repetir trabalho a cada rodada: a que nunca foi verificada, a
 * ligada que nunca foi lida, a leitura vencida (DIAS_DA_LEITURA dias ou mais; no histórico do git, quando o que está no
 * ar mudou de commit, e pelos dias quando não dá para comparar o commit) e a desligada vista há mais que isso. A que não se aplica
 * só é conferida de novo depois desse prazo e se o que está no ar mudou (o projeto pode ter ganho o que a conexão lê).
 */
export function situacaoDasConexoes(conexoes: Record<string, RegistroDaConexao>, agora = new Date(), commitDoAr?: string): ConexaoEmDia[] {
  const conhecidas = RECEITAS_CONHECIDAS.map((receita): ConexaoEmDia => {
    const registro = conexoes[receita.id];
    const def = comServicoDito(receita, registro);
    if (!registro) return { def, situacao: 'sem-verificar', aFazer: 'verificar' };
    if (registro.estado === 'nao-se-aplica') {
      const dias = diasDesde(registro.visto_em, agora);
      const mudou = !(commitDoAr && registro.commit) || !mesmoCommit(commitDoAr, registro.commit);
      return { def, registro, situacao: 'nao-se-aplica', dias, ...(dias >= DIAS_DA_LEITURA && mudou ? { aFazer: 'conferir-de-novo' as const } : {}) };
    }
    if (registro.estado === 'desligada') {
      const dias = diasDesde(registro.visto_em, agora);
      // A que a pessoa pediu para desconectar não é conferida de novo sozinha.
      return { def, registro, situacao: 'desligada', dias, ...(dias >= DIAS_DA_LEITURA && !registro.a_pedido ? { aFazer: 'conferir-de-novo' as const } : {}) };
    }
    if (!registro.leitura) return { def, registro, situacao: 'ligada', aFazer: 'ler' };
    const dias = diasDesde(registro.leitura.em, agora);
    const daParaComparar = Boolean(commitDoAr && registro.leitura.commit);
    const vencida = def.id === 'historico-do-git' && daParaComparar ? !mesmoCommit(commitDoAr!, registro.leitura.commit!) : dias >= DIAS_DA_LEITURA;
    return { def, registro, situacao: 'ligada', dias, ...(vencida && !tentouHaPouco(registro, agora) ? { aFazer: 'ler-de-novo' as const } : {}) };
  });
  // As conexões abertas, pelo nome: conectada é a que tem a receita aprovada.
  const abertas = Object.entries(conexoes)
    .filter(([id, r]) => !receitaConhecida(id) && r.receita)
    .map(([id, registro]): ConexaoEmDia => {
      const def = definicaoAberta(id, registro.receita!);
      if (!registro.leitura) return { def, registro, situacao: 'ligada', ...(tentouHaPouco(registro, agora) ? {} : { aFazer: 'ler' as const }) };
      const dias = diasDesde(registro.leitura.em, agora);
      return { def, registro, situacao: 'ligada', dias, ...(dias >= DIAS_DA_LEITURA && !tentouHaPouco(registro, agora) ? { aFazer: 'ler-de-novo' as const } : {}) };
    })
    .sort((a, b) => a.def.nome.localeCompare(b.def.nome, 'pt-BR'));
  return [...conhecidas, ...abertas];
}

/** A leitura antiga: a que tem DIAS_DA_LEITURA dias ou mais. É o critério do selo "leitura antiga" do painel. */
export const leituraAntiga = (c: Pick<ConexaoEmDia, 'dias'>): boolean => c.dias !== undefined && c.dias >= DIAS_DA_LEITURA;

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
