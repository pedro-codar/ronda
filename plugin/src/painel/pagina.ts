// A página do painel: um HTML só, com o CSS dentro e nada da internet. Duas formas:
//   - o arquivo (.ronda/dados/situacao.html, fora do git do projeto, porque mostra vulnerabilidades), que é o painel
//     de todo dia: sem script, a CSP não deixa carregar nem rodar nada. A pessoa o deixa aberto numa aba do navegador
//     e ele se recarrega sozinho de 5 em 5 minutos (um <meta http-equiv="refresh">, que não é script e não pede nada
//     à CSP). No topo, uma linha só e discreta: "Atualizado em 10/12/2026 às 14:32 · recarrega sozinha a cada 5
//     minutos" (a hora em que o arquivo foi gravado, src/painel/arquivo.ts) e a última inspeção. Aqui cada aba é um
//     arquivo (ARQUIVO_DA_ABA), pelo motivo abaixo;
//   - a cópia para enviar (um arquivo só, com as três abas dentro e sem recarga), para quem não está nesta máquina.
//     É a página sem modo nenhum, a "foto" das versões anteriores;
//   - ao vivo, servida pelo painel ao vivo (src/painel/servidor.ts), para acompanhar uma inspeção em andamento: a
//     mesma página com a linha "Reflete o que está no ar · Atualizado em 10/12/2026 às 14:32" (a hora da última
//     leitura do ar), o botão "Atualizar agora" e um script pequeno servido pelo próprio servidor (script-src
//     'self'), que busca o ar ao abrir e de 15 em 15 minutos e troca o conteúdo (#conteudo).
//
// De cima para baixo: o cabeçalho (o projeto e a linha do "Atualizado em"; o que está no ar só aparece no topo quando
// o painel NÃO o reflete) e, logo abaixo, três abas. O que é de sempre (o que está no ar e de onde vem, que o painel é
// só de consulta, o que a recarga faz) fica no rodapé, em letra pequena:
//   - Painel (a que abre): os avisos, só quando existem (entre eles, as correções que ainda não estão no ar); a linha
//     da autorização, só enquanto falta o sim; os quatro cartões (comprovadas ao vivo, confirmadas pelo código,
//     suspeitas, sistema conferido); o placar das abertas por gravidade, com o que define cada uma num balão de CSS (o
//     ⓘ abre no mouse e no foco do teclado); uma linha de resumo de cada uma das outras duas abas, que leva a ela; as
//     áreas, todas fechadas; as contas de teste; e a linha para corrigir o negócio. Cada área diz quem a usa e as
//     regras dela; a que saiu do sistema fica numa lista curta, com o histórico. Cada vulnerabilidade mostra, nos
//     detalhes técnicos, a prova gravada (o controle e a tentativa, sem corpo de resposta). As áreas mostram as
//     vulnerabilidades da inspeção; a que veio de uma conexão deixa na área só uma linha, que leva à aba Conexões;
//   - Conexões: um cartão por serviço (GitHub, o provedor do banco, a hospedagem, este computador, o site publicado),
//     que abre e fecha (<details>, sem script) e vem sempre fechado. Fechado, uma linha: a logo do serviço (SVG em
//     linha, só enfeite), o nome, quantas leituras estão ligadas e quantas faltam, e um selo só, que diz a situação.
//     Aberto, segue o padrão de uma área da aba Painel (o mesmo componente, blocoDeVulnerabilidades): primeiro, só
//     quando há, "Vulnerabilidades (N)" com as que as leituras do serviço trouxeram, cada uma com o cartão completo (o
//     mesmo das áreas, uma vez só na página), que diz de qual leitura veio e o que a fonte apontou, e, no fim, a frase
//     para pedir o conserto delas; depois "Leituras ligadas", uma caixa por leitura (o nome, "lido há X" e até três
//     números), que abre para os sinais em dois blocos (segurança e abuso; saúde do sistema), cada um com o valor e a
//     faixa normal ao lado; e "Falta ligar", com o que falta em uma frase e a frase para pedir a ligação. Um número
//     aparece uma vez: o que está na linha não volta no detalhe, e o que o cartão da vulnerabilidade diz não volta na
//     linha da leitura. A ordem dos cartões: com vulnerabilidade aberta, com sinal fora do
//     normal, ligado e normal; os serviços sem nada ligado ficam no fim, em "Dá para conectar", mais leves. Na aba
//     Painel, uma faixa no topo mostra os sinais fora do normal, só quando há, cada um com o link para a linha dele;
//   - Fechadas: quais correções estão guardadas por um teste automático e quais podem ser desfeitas sem ninguém ver.
//
// As abas são só CSS, porque a foto não roda script: cada aba é um link (#painel, #conexoes, #fechadas) e a seção
// aberta é a que é o alvo do endereço (`:target`) ou a que tem o alvo dentro (`:has(:target)`); sem alvo em outra, é o
// Painel. Assim o link de uma vulnerabilidade (#achado-F-001) abre a aba em que o cartão dela está, no cartão, sem
// script. Com rádio e rótulo isso não funcionaria: a âncora não troca de aba. No navegador sem `:has()`, as três
// seções aparecem uma abaixo da outra, como antes das abas; na impressão, também.
//
// No arquivo que se recarrega sozinho, a aba não pode morar no endereço (#conexoes): com um # no endereço, o navegador
// trata a recarga do <meta refresh> como um salto para a âncora e não lê o arquivo de novo (conferido no Chrome, por
// file://); e a recarga para o endereço sem o # volta para a primeira aba. Por isso, ali, cada aba é um arquivo: o
// mesmo conteúdo inteiro nos três, cada um mostrando a sua seção, com os links das abas e os links para o que está em
// outra aba apontando para o arquivo dela, e a recarga apontando para o próprio arquivo, sem #. A recarga mantém a
// aba (é o arquivo) e a rolagem; o cartão aberto fecha (o navegador não guarda isso, e sem script não há como).
//
// Tudo o que vem dos dados passa por `texto()`: tira segredo e escapa o HTML. Com a pessoa, as palavras são
// "vulnerabilidade" e "comprovação". O mapa do negócio e o aprendizado continuam em .ronda/, fora da página.
import { DANGERS, O_QUE_DEFINE_A_GRAVIDADE } from '../achados.ts';
import { fraseDoErro } from '../atualizacao.ts';
import { idDoServico, PEDIDO_DAS_CONEXOES, PEDIDO_DAS_SUGESTOES } from '../conexoes.ts';
import { mascarar } from '../guard.ts';
import { ROTULO_DA_REGRA } from '../negocio.ts';
import { NOME_DO_TIPO, SINAIS_A_VISTA, TIPOS_DE_SINAL } from '../sinais.ts';
import { ROTULO_DO_STATUS, type AchadoNoPainel, type AreaNoPainel, type ConexaoNoPainel, type FechadaNoPainel, type SeloDoServico, type ServicoNoPainel, type SinalNoPainel, type Situacao, type SugestaoNoPainel } from './dados.ts';
import { inicialDoServico, logoDoServico } from './logos.ts';

export const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
export const texto = (s: string): string => esc(mascarar(s)).replace(/`([^`]+)`/g, '<code>$1</code>');

/** 2026-12-02 → 02/12/2026; ISO completo → 02/12/2026 14:05, na hora local. */
export function dataBr(iso: string): string {
  if (!iso) return '';
  if (iso.length <= 10) {
    const [y, m, d] = iso.split('-');
    return `${d}/${m}/${y}`;
  }
  const t = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(t.getDate())}/${p(t.getMonth() + 1)}/${t.getFullYear()} ${p(t.getHours())}:${p(t.getMinutes())}`;
}
export const dia = (iso: string): string => dataBr(iso.slice(0, 10));
/** "Atualizado em 10/12/2026 às 14:32", na hora local da máquina: o topo do painel, no arquivo e ao vivo. */
export function atualizadoEm(iso: string): string {
  const [data, hora] = dataBr(new Date(iso).toISOString()).split(' ');
  return `Atualizado em ${data} às ${hora}`;
}
export const plural = (n: number, um: string, varios: string): string => `${n} ${n === 1 ? um : varios}`;

export const GRAVIDADE: Record<string, string> = { critico: 'Crítica', alto: 'Alta', medio: 'Média', baixo: 'Baixa' };
const GRAVIDADE_PLURAL: Record<string, string> = { critico: 'Críticas', alto: 'Altas', medio: 'Médias', baixo: 'Baixas' };
export const COMO_FOI: Record<string, string> = { comprovada: 'comprovada', 'confirmada pelo código': 'confirmada pela leitura do código', 'suspeita forte': 'suspeita forte' };
/** O limite do que o Ronda diz, no rodapé: uma área sem achados quer dizer que nada foi encontrado. */
export const AVISO_DO_LIMITE =
  'O Ronda aponta as vulnerabilidades que encontrou nas partes que inspecionou, com base no que sabe do seu negócio. Ele não garante que o sistema esteja livre de vulnerabilidades: uma área sem achados quer dizer que nada foi encontrado, não que nada exista. Mudanças novas, configurações feitas fora do código e serviços de terceiros podem trazer riscos que ele não viu.';

export const CLASSE_DO_STATUS: Record<string, string> = { vulneravel: 'st-vulneravel', suspeitas: 'st-suspeitas', limpa: 'st-limpa', incompleta: 'st-suspeitas', 'ate-onde-deu': 'st-andamento', 'em-inspecao': 'st-andamento', nunca: 'st-nunca' };
const MARCA_DA_REGRA = { 'de-pe': '✓', quebrada: '✕', 'nao-testada': '○' } as const;

/** As frases prontas que a pessoa copia e manda ao Claude Code. */
export const FRASES = {
  autorizar: 'Ronda, o sistema é meu (ou tenho autorização do dono): pode fazer requisições nele, com contas que você mesmo criar, para comprovar o que encontrou.',
  inspecionar: 'Ronda, inspecione a segurança do meu sistema.',
  pendencias: 'Ronda, me mostre as decisões que esperam por mim.',
  contas: 'Ronda, apague as contas de teste que você criou no meu sistema.',
  testes: 'Ronda, escreva o teste de regressão das vulnerabilidades fechadas que ficaram sem teste.',
  conexoes: PEDIDO_DAS_CONEXOES,
  sugestoes: PEDIDO_DAS_SUGESTOES,
};

const VEREDITO: Record<string, string> = { vazou: 'conseguiu', protegido: 'foi recusada', inconclusivo: 'inconclusiva' };

/** A prova gravada, em linhas: o controle (quem tem direito) e a tentativa (quem não devia). */
function provaGravada(a: AchadoNoPainel): string {
  if (!a.evidencias.length) return a.prova ? `<div><b>Comprovação:</b> ${texto(a.prova)}</div>` : '';
  return a.evidencias
    .map(
      (e) => `<div class="prova"><b>Comprovação ${esc(e.id)}</b> <span class="pequeno">(${esc(e.prova)}; a tentativa ${esc(VEREDITO[e.veredito] ?? e.veredito)})</span>
        <ul class="lista">${e.controle ? `<li><b>Quem tem direito:</b> ${texto(e.controle)}</li>` : ''}<li><b>A tentativa:</b> ${texto(e.tentativa)}</li></ul>
        <div>${texto(e.conclusao)}</div></div>`,
    )
    .join('');
}

/**
 * A frase pronta para copiar. A caixa é a do pedido principal (corrigir, inspecionar, autorizar); `leve` é a linha
 * discreta, sem caixa, do pedido que acompanha uma linha (ligar o que falta, ler de novo).
 */
function pedido(frase: string, rotulo = 'Peça ao Claude Code', leve = false): string {
  return `<div class="pedido${leve ? ' leve' : ''}"><b>${esc(rotulo)}</b> <span class="frase">“${texto(frase)}”</span></div>`;
}

// ---------------------------------------------------------------------------------------------------------
// As abas e as âncoras

/** As três abas, na ordem. O `id` é o da seção e o do link (#painel, #conexoes, #fechadas). */
export const ABAS = [
  { id: 'painel', nome: 'Painel' },
  { id: 'conexoes', nome: 'Conexões' },
  { id: 'fechadas', nome: 'Fechadas' },
] as const;

export type Aba = (typeof ABAS)[number]['id'];

/** No painel em arquivo, cada aba é um arquivo de .ronda/dados/ (o primeiro é o que a pessoa abre). */
export const ARQUIVO_DA_ABA: Readonly<Record<Aba, string>> = { painel: 'situacao.html', conexoes: 'situacao-conexoes.html', fechadas: 'situacao-fechadas.html' };

/** A âncora do cartão de um achado (na aba Painel), a da linha de uma fechada e a de uma conexão. */
export const ancoraDoAchado = (id: string): string => `achado-${esc(id)}`;
export const ancoraDaFechada = (id: string): string => `fechada-${esc(id)}`;
export const ancoraDaConexao = (id: string): string => `conexao-${esc(id)}`;
/** A âncora do cartão de um serviço, na aba Conexões. */
export const ancoraDoServico = (id: string): string => `servico-${esc(id)}`;
/** A âncora de um sinal, na tabela da leitura dele: é para onde leva a faixa do fora do normal. */
export const ancoraDoSinal = (conexao: string, sinal: string): string => `sinal-${esc(conexao)}-${esc(sinal)}`;

/** O que o leitor de tela ouve, a mais, no link da aba que está aberta. */
export const ABA_ABERTA = '(aba aberta)';

// ---------------------------------------------------------------------------------------------------------
// As áreas

/** De onde veio a vulnerabilidade que uma conexão trouxe: as leituras do serviço, e o que a fonte apontou. */
interface Origem {
  leituras: readonly string[];
  fonte: readonly string[];
}

/** "A", "A e B", "A, B e C". */
const emLista = (xs: readonly string[]): string => (xs.length < 2 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} e ${xs.at(-1)}`);

/** No detalhe do cartão que está na aba Conexões: de qual leitura veio e o que a fonte apontou. */
function veioDe(a: AchadoNoPainel, o?: Origem): string {
  if (!o) return '';
  return `<div data-id="veio-de:${esc(a.id)}"><div class="rotulo">Veio de: ${texto(emLista(o.leituras))}</div>${o.fonte.length ? `<div>A fonte apontou: ${o.fonte.map(texto).join('; ')}</div>` : ''}</div>`;
}

function vulnerabilidade(a: AchadoNoPainel, origem?: Origem): string {
  const estado = a.publicacao === 'aguardando' ? 'corrigida no código, aguardando publicação' : a.publicacao === 'aguardando-banco' ? 'corrigida no código e no site, aguardando a publicação do banco' : a.publicacao === 'publicada' ? 'corrigida no ar, falta refazer a comprovação' : '';
  const andamento = !estado && a.consertoEmAndamento;
  return `<details class="item" id="${ancoraDoAchado(a.id)}" data-id="achado:${esc(a.id)}">
    <summary><span class="sev s-${a.perigo ?? 'sem'}">${esc(GRAVIDADE[a.perigo ?? ''] ?? 'Sem gravidade')}</span><span class="titulo">${texto(a.titulo)}</span><span class="pequeno">${esc(COMO_FOI[a.nivel] ?? a.nivel)}${estado ? ` · ${esc(estado)}` : ''}</span>${andamento ? `<span class="chip-velha">${esc(CONSERTO_EM_ANDAMENTO)}</span>` : ''}<span class="fid">${esc(a.id)}</span></summary>
    <div class="corpo">
      ${veioDe(a, origem)}
      ${a.descricao ? `<div><div class="rotulo">Descrição</div><div>${texto(a.descricao)}</div></div>` : ''}
      ${a.risco ? `<div><div class="rotulo">Risco</div><div>${texto(a.risco)}</div></div>` : ''}
      ${a.corrigir ? `<div><div class="rotulo">Como corrigir</div><div>${texto(a.corrigir)}</div></div>` : ''}
      ${!a.corrigir && a.classeConserto ? `<div><div class="rotulo">Como corrigir</div><div>${texto(a.classeConserto)}</div></div>` : ''}
      ${andamento ? `<div class="publicacao">O pedido de conserto saiu em ${esc(dia(andamento.briefEm))} e o Ronda ainda não viu a correção. Se ela já foi feita, o commit não trouxe a linha <code>Ronda: ${esc(a.id)}</code> no fim da mensagem.</div>${pedido(`Ronda, consertaram o ${a.id}?`, 'Confira com o Claude Code')}` : estado ? '' : pedido(a.pedido)}
      <details class="tecnico"><summary>Detalhes técnicos</summary><div class="tecnico-corpo">
        <div><b>Parte:</b> <code>${texto(a.parte)}</code>${a.objetos.length > 1 || a.objetos[0] !== a.parte ? ` · ${a.objetos.map((o) => `<code>${texto(o)}</code>`).join(' ')}` : ''}</div>
        <div><b>Quem consegue:</b> ${texto(a.atorNome ?? a.ator)}${a.regra ? ` · quebra a regra ${esc(a.regra)}` : ''}${a.classe ? ` · ${a.classeTitulo ? `${texto(a.classeTitulo)} (<code>${esc(a.classe)}</code>, do catálogo)` : `classe ${esc(a.classe)} do catálogo`}` : ''}</div>
        ${a.causa ? `<div><b>Causa:</b> ${texto(a.causa)}</div>` : ''}
        ${provaGravada(a)}
        ${a.teste ? `<div><b>Teste de regressão:</b> <code>${texto(a.teste)}</code></div>` : ''}
        <div class="pequeno">Última anotação (${esc(dia(a.ultimo.data))}): ${texto(a.ultimo.nota)}</div>
      </div></details>
    </div>
  </details>`;
}

function suspeita(a: AchadoNoPainel, origem?: Origem): string {
  return `<details class="item susp" id="${ancoraDoAchado(a.id)}" data-id="achado:${esc(a.id)}">
    <summary><span class="sev-susp">Suspeita</span><span class="titulo">${texto(a.titulo)}</span>${a.perigo ? `<span class="pequeno">gravidade provável: ${esc((GRAVIDADE[a.perigo] ?? '').toLowerCase())}</span>` : ''}<span class="fid">${esc(a.id)}</span></summary>
    <div class="corpo">
      ${veioDe(a, origem)}
      ${a.motivo ? `<div><div class="rotulo">Por que ainda é suspeita</div><div>${texto(a.motivo)}</div></div>` : ''}
      ${a.descricao ? `<div><div class="rotulo">O que o código mostra</div><div>${texto(a.descricao)}</div></div>` : ''}
      ${a.risco ? `<div><div class="rotulo">Risco, se for confirmada</div><div>${texto(a.risco)}</div></div>` : ''}
      ${pedido(a.pedido)}
    </div>
  </details>`;
}

/** "1 correção ainda não está no ar" / "N correções ainda não estão no ar". */
export function fraseDasCorrecoes(n: number): string {
  return n === 1 ? '1 correção ainda não está no ar' : `${n} correções ainda não estão no ar`;
}

/** A etiqueta da vulnerabilidade com o brief do conserto antigo e nenhuma correção ligada. */
export const CONSERTO_EM_ANDAMENTO = 'Conserto em andamento?';

/** A etiqueta da próxima área que o /ronda inspeciona. */
export const PROXIMA_AREA = 'Próxima';

/** A etiqueta da área cujo código mudou no ar depois da inspeção. */
export const MUDOU_NO_AR = 'Mudou no ar, falta conferir';

/** O nome da conexão que resolveria uma parte, com o link para ela na aba Conexões. */
const linkDaConexao = (x: { conexao?: string; conexaoId?: string }): string => (x.conexaoId ? `<a href="#${ancoraDaConexao(x.conexaoId)}">“${texto(x.conexao ?? '')}”</a>` : `“${texto(x.conexao ?? '')}”`);

/**
 * A linha que fica na área no lugar do cartão que foi para a aba Conexões: "1 vulnerabilidade desta área veio de uma
 * conexão". Leva ao cartão (uma só), à conexão (várias da mesma) ou à aba.
 */
function linhaDasConexoes(a: AreaNoPainel, deFora: readonly AchadoNoPainel[]): string {
  if (!deFora.length) return '';
  const v = deFora.filter((f) => f.nivel !== 'suspeita forte').length;
  const s = deFora.length - v;
  const oQue = [v ? plural(v, 'vulnerabilidade', 'vulnerabilidades') : '', s ? plural(s, 'suspeita', 'suspeitas') : ''].filter(Boolean).join(' e ');
  const conexoes = [...new Set(deFora.map((f) => f.conexao!.id))];
  const uma = deFora.length === 1;
  const destino = uma ? ancoraDoAchado(deFora[0]!.id) : conexoes.length === 1 ? ancoraDaConexao(conexoes[0]!) : 'conexoes';
  return `<a class="da-conexao" href="#${destino}" data-id="da-conexao:${esc(a.nome)}"><b>${esc(`${oQue} desta área ${uma ? 'veio' : 'vieram'} de ${conexoes.length === 1 ? 'uma conexão' : 'conexões'}.`)}</b><span>${
    uma ? 'O cartão dela está na aba Conexões, na conexão que a trouxe.' : 'Os cartões delas estão na aba Conexões, na conexão que trouxe cada uma.'
  }</span><span class="ir">Ver na aba Conexões</span></a>`;
}

/**
 * O bloco das vulnerabilidades de um cartão aberto: o título com a conta, a linha discreta com a contagem por nível e
 * os cartões; depois, o das suspeitas. É o mesmo na área (aba Painel) e no serviço (aba Conexões): quem alterna entre
 * as duas abas vê a mesma tela. No serviço, cada cartão diz de qual leitura veio (`origem`).
 */
function blocoDeVulnerabilidades(vulns: readonly AchadoNoPainel[], susps: readonly AchadoNoPainel[], origem: (a: AchadoNoPainel) => Origem | undefined = () => undefined): string {
  return [
    vulns.length ? `<h3>Vulnerabilidades (${vulns.length})</h3><p class="pequeno">${esc(niveisDaArea(vulns))}</p>${vulns.map((a) => vulnerabilidade(a, origem(a))).join('\n')}` : '',
    susps.length ? `<h3>Suspeitas (${susps.length})</h3><p class="pequeno">O código indica, mas ainda falta comprovar. Não entram na contagem de vulnerabilidades.</p>${susps.map((a) => suspeita(a, origem(a))).join('\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n      ');
}

function area(a: AreaNoPainel): string {
  // Na área ficam os cartões do que a inspeção encontrou; o que veio de uma conexão tem o cartão na aba Conexões.
  const vulns = a.vulnerabilidades.filter((f) => !f.conexao);
  const susps = a.suspeitas.filter((f) => !f.conexao);
  const deFora = [...a.vulnerabilidades, ...a.suspeitas].filter((f) => f.conexao);
  const contagem = [a.vulnerabilidades.length ? plural(a.vulnerabilidades.length, 'vulnerabilidade', 'vulnerabilidades') : '', a.suspeitas.length ? plural(a.suspeitas.length, 'suspeita', 'suspeitas') : ''].filter(Boolean).join(' · ');
  const partes = a.partes ? `${a.olhadas} de ${plural(a.partes, 'parte conferida', 'partes conferidas')}` : '';
  const rodape = [contagem, partes, a.ultima ? `inspecionada em ${dia(a.ultima)}` : '', a.tempo ?? ''].filter(Boolean).join(' · ');
  const vazio =
    a.status === 'nunca'
      ? a.proxima
        ? 'Esta é a próxima área que o Ronda inspeciona: digite /ronda no Claude Code.'
        : 'Esta área ainda não foi inspecionada.'
      : a.status === 'em-inspecao'
        ? 'A inspeção está em andamento: as vulnerabilidades aparecem aqui à medida que forem encontradas.'
        : a.status === 'incompleta'
          ? `Nenhuma vulnerabilidade nas ${a.olhadas} partes conferidas; ${a.partes - a.olhadas - (a.semVer?.length ?? 0)} ainda falta${a.partes - a.olhadas - (a.semVer?.length ?? 0) === 1 ? '' : 'm'} conferir.`
          : a.status === 'ate-onde-deu'
            ? `Nenhuma vulnerabilidade nas ${a.olhadas} partes conferidas. O que não deu para ver só pelo código está abaixo.`
            : 'Nenhuma vulnerabilidade aberta até onde o Ronda olhou.';
  const semVer = a.semVer ?? [];
  // O que não deu para ver: nem limpo, nem suspeita. Diz o que falta e a conexão que resolveria.
  const blocoSemVer = semVer.length
    ? `<div class="sem-ver"><b>${esc(NAO_DEU_PARA_VER_TITULO)} (${semVer.length})</b><span class="pequeno">A proteção ${semVer.length === 1 ? 'desta parte' : 'destas partes'} depende do que está ligado fora do repositório. Não é vulnerabilidade nem suspeita: é o que o Ronda ainda não consegue ver.</span><ul class="lista">${semVer
        .map((x) => `<li><code>${texto(x.parte)}</code>${x.nota ? `: ${texto(x.nota)}` : ''}${x.conexao ? ` <span class="pequeno">${x.lida ? `A conexão ${linkDaConexao(x)} já foi lida e não mostra isto: diga ao Claude o que você vê no painel do provedor, e ele registra.` : `Resolve com a conexão ${linkDaConexao(x)}.`}</span>` : ''}</li>`)
        .join('')}</ul></div>`
    : '';
  const pedidoDaConexao = semVer.find((x) => x.pedido)?.pedido;
  const proximo = a.proxima ? '/ronda' : a.status === 'ate-onde-deu' && pedidoDaConexao ? pedidoDaConexao : a.status === 'nunca' || a.status === 'incompleta' ? `Ronda, inspecione a área ${a.titulo}.` : vulns.length ? `Ronda, corrija as vulnerabilidades da área ${a.titulo}.` : `Ronda, inspecione de novo a área ${a.titulo}.`;
  const foraDoAr = a.vulnerabilidades.filter((f) => f.publicacao === 'aguardando' || f.publicacao === 'aguardando-banco').length;
  return `<details class="area" data-id="area:${esc(a.nome)}">
    <summary><span class="status ${CLASSE_DO_STATUS[a.status]}">${esc(a.selo ?? ROTULO_DO_STATUS[a.status])}</span><span class="nome">${texto(a.titulo)}</span>${a.proxima ? `<span class="chip-velha">${esc(PROXIMA_AREA)}</span>` : ''}${a.mudouNoAr ? `<span class="chip-velha">${esc(MUDOU_NO_AR)}</span>` : ''}${foraDoAr ? `<span class="chip-velha">${esc(fraseDasCorrecoes(foraDoAr))}</span>` : ''}<span class="rodape">${esc(rodape)}</span></summary>
    <div class="area-corpo">
      ${a.descricao ? `<p class="explica">${texto(a.descricao)}</p>` : ''}
      ${a.atores.length ? `<p class="pequeno">Quem usa: ${a.atores.map(texto).join(', ')}.</p>` : ''}
      ${a.regras.length ? `<ul class="regras">${a.regras.map((r) => `<li class="regra r-${r.estado}"><span class="marca" title="${esc(ROTULO_DA_REGRA[r.estado].toLowerCase())}">${MARCA_DA_REGRA[r.estado]}</span><span>${texto(r.texto)}</span></li>`).join('')}</ul>` : ''}
      ${blocoDeVulnerabilidades(vulns, susps)}
      ${!a.vulnerabilidades.length && !a.suspeitas.length ? `<p class="pequeno">${vazio}</p>` : ''}
      ${linhaDasConexoes(a, deFora)}
      ${blocoSemVer}
      ${a.status === 'em-inspecao' ? '' : pedido(proximo)}
    </div>
  </details>`;
}

/** O título do que não deu para ver numa área, e o da aba das conexões. */
export const NAO_DEU_PARA_VER_TITULO = 'Não deu para ver só pelo código';
export const TITULO_DAS_CONEXOES = 'Conexões';
/** O que é uma conexão, em duas linhas: o topo da aba, só enquanto nenhum serviço está ligado. */
export const INTRO_DAS_CONEXOES =
  'Uma conexão é a leitura que o Ronda faz, pelo Claude Code, de um serviço que o seu sistema usa (o banco, a hospedagem, a proteção na borda, o GitHub): só leitura, com o acesso que você já tem. De cada uma você escolhe os números que quer ver aqui, de segurança e de saúde do sistema, e o Ronda avisa quando um deles sai do normal.';
export const NENHUMA_CONEXAO = 'Nenhuma conexão ainda.';
/** O título da parte de baixo da aba: os serviços que ainda não têm nada ligado. */
export const TITULO_DO_QUE_DA_PARA_CONECTAR = 'Dá para conectar';
export const TITULO_DO_FORA_DO_NORMAL = 'Fora do normal';
export const FORA_DO_NORMAL_NAO_E_VULNERABILIDADE = 'Um número fora do normal é um aviso, não uma vulnerabilidade: quem decide o que é normal é o limite que você aprovou, ou a comparação com as leituras anteriores.';

/** "lido há 3 dias": os dias contam de 24 em 24 horas desde a leitura. */
export const lidoHa = (dias: number): string => (dias === 0 ? 'lido há menos de 1 dia' : dias === 1 ? 'lido há 1 dia' : `lido há ${dias} dias`);
const foraDoNormal = (n: number): string => `${n} fora do normal`;

/** A mais grave entre as vulnerabilidades em aberto da aba Conexões, em palavras: "crítica", "2 altas"; sem crítica nem alta, nada. */
function gravesDasConexoes(c: Situacao['conexoes'] | undefined): string {
  const a = c?.abertas;
  if (!a?.vulnerabilidades) return '';
  const so = a.vulnerabilidades === 1;
  return a.criticas ? (so ? 'crítica' : plural(a.criticas, 'crítica', 'críticas')) : a.altas ? (so ? 'alta' : plural(a.altas, 'alta', 'altas')) : '';
}

/**
 * O número curto do rótulo da aba Conexões: o que pede atenção. As vulnerabilidades em aberto vindas de uma conexão
 * ("2 abertas · 1 crítica", com destaque quando há crítica ou alta: a chave vazada que ainda vale não fica escondida
 * atrás de uma aba sem sinal) e os sinais fora do normal ("1 fora do normal"). Sem nenhum dos dois, nada.
 */
function contaDasConexoes(c: Situacao['conexoes'] | undefined): { texto: string; grave: boolean } {
  const n = c?.abertas?.vulnerabilidades ?? 0;
  const fora = c?.foraDoNormal?.length ?? 0;
  const graves = gravesDasConexoes(c);
  return { texto: [n ? `${plural(n, 'aberta', 'abertas')}${graves ? ` · ${graves}` : ''}` : '', fora ? foraDoNormal(fora) : ''].filter(Boolean).join(' · '), grave: Boolean(graves) };
}

/** A linha das conexões na aba Painel: o que há nelas, numa linha que leva à aba. */
function resumoDasConexoes(c: Situacao['conexoes'] | undefined): string {
  if (!c) return '';
  const vieram = c.abertas?.vulnerabilidades ?? 0;
  const fora = c.foraDoNormal?.length ?? 0;
  const graves = gravesDasConexoes(c);
  const prontas = c.sugestoes.filter((s) => s.pronta).length;
  const partes = c.conectadas.length
    ? [
        vieram ? `${plural(vieram, 'vulnerabilidade em aberto', 'vulnerabilidades em aberto')}${graves ? ` (${graves})` : ''}: o conserto é pedido de lá` : '',
        fora ? plural(fora, 'sinal fora do normal', 'sinais fora do normal') : '',
        plural(c.conectadas.length, 'conectada', 'conectadas'),
        prontas ? plural(prontas, 'pronta para conectar', 'prontas para conectar') : '',
      ].filter(Boolean)
    : [NENHUMA_CONEXAO, c.sugestoes.length ? `${plural(c.sugestoes.length, 'sugestão', 'sugestões')} do que conectar` : 'Veja o que dá para conectar.'];
  return `<a class="resumo${graves ? ' grave' : ''}" href="#conexoes" data-id="resumo:conexoes"><b>${esc(TITULO_DAS_CONEXOES)}</b><span>${esc(partes.join(' · '))}</span><span class="ir">Ver as conexões</span></a>`;
}

/**
 * A faixa do topo da aba Painel: os sinais fora do normal, de segurança ou de saúde, cada um com o link para a linha
 * dele, dentro do cartão do serviço, na aba Conexões (o navegador abre o cartão e a leitura ao chegar; no que não
 * abre, o cartão do serviço fica com a borda marcada). Sem nada fora do normal, a faixa não aparece.
 */
function faixaDoForaDoNormal(c: Situacao['conexoes'] | undefined): string {
  const fora = c?.foraDoNormal ?? [];
  if (!fora.length) return '';
  return `<div class="fora-do-normal" data-id="fora-do-normal"><b>${esc(TITULO_DO_FORA_DO_NORMAL)} (${fora.length})</b><ul>${fora
    .map((x) => `<li><a href="#${ancoraDoSinal(x.conexao.id, x.sinal.id)}" data-id="fora:${esc(x.conexao.id)}:${esc(x.sinal.id)}"><b>${texto(x.sinal.nome)}: ${esc(x.sinal.valor)}</b> <span>normal: ${esc(x.sinal.faixa)} · ${esc(NOME_DO_TIPO[x.sinal.tipo].toLowerCase())} · ${texto(x.conexao.nome)}</span></a></li>`)
    .join('')}</ul><span class="pequeno">${esc(FORA_DO_NORMAL_NAO_E_VULNERABILIDADE)}</span></div>`;
}

/** Uma frase pronta dentro de uma linha discreta de texto: o rótulo e a frase, que se seleciona inteira com um clique. */
const fraseNaLinha = (rotulo: string, frase: string): string => `${esc(rotulo)} <span class="frase">“${texto(frase)}”</span>`;

/**
 * Uma vulnerabilidade que a leitura citou e que não tem o cartão no serviço dela: a que tem o cartão no serviço de
 * outra conexão (um link para ele), a já fechada (leva à linha dela na aba Fechadas) e a que não está mais em aberto.
 * A que tem o cartão no próprio serviço não entra aqui: o cartão, no topo do serviço, diz de qual leitura veio.
 */
function vulnerabilidadeCitada(v: ConexaoNoPainel['vulnerabilidades'][number]): string {
  const rotulo = `<span class="fid">${esc(v.id)}</span>${v.titulo ? ` ${texto(v.titulo)}` : ''}`;
  const origem = v.origem.length ? ` <span class="pequeno">· ${v.origem.map(texto).join('; ')}</span>` : '';
  if (v.onde === 'conexoes') return `<li><a href="#${ancoraDoAchado(v.id)}">${rotulo}</a> <span class="pequeno">· ${v.cartaoEm ? `o cartão dela está em “${texto(v.cartaoEm.servico.nome)}”, nesta aba` : 'o cartão dela está nesta aba'}</span>${origem}</li>`;
  if (v.onde === 'fechadas') return `<li><a href="#${ancoraDaFechada(v.id)}">${rotulo}</a> <span class="pequeno">· já fechada</span>${origem}</li>`;
  return `<li>${rotulo} <span class="pequeno">· não está mais em aberto</span>${origem}</li>`;
}

/**
 * Um sinal, numa linha da tabela: o nome, o valor e a faixa normal, nas mesmas colunas da linha da leitura. O que está
 * fora do normal diz em que sentido, em texto com a cor do estado (não é etiqueta).
 */
function sinal(s: SinalNoPainel, conexao: string): string {
  const estado = s.situacao === 'fora' ? `<span class="s-estado">${esc(s.porque ?? 'fora do normal')}</span>` : s.situacao === 'nao-leu' ? `<span class="s-motivo">${texto(s.motivo ?? '')}</span>` : '';
  return `<li class="sinal${s.situacao === 'fora' ? ' fora' : ''}" id="${ancoraDoSinal(conexao, s.id)}" data-id="sinal:${esc(conexao)}:${esc(s.id)}"><span class="s-nome">${texto(s.nome)}</span><span class="s-dados"><b class="s-valor">${esc(s.valor)}</b><span class="s-faixa">${s.situacao === 'sem-base' ? esc(s.faixa) : `normal: ${esc(s.faixa)}`}${estado ? ` · ${estado}` : ''}</span></span></li>`;
}

/** Os dois blocos de sinais: "Segurança e abuso" em cima e "Saúde do sistema" embaixo. O bloco vazio não aparece. */
function blocosDeSinais(sinais: readonly SinalNoPainel[], conexao: string): string {
  return TIPOS_DE_SINAL.map((tipo) => {
    const meus = sinais.filter((s) => s.tipo === tipo);
    return meus.length ? `<div class="bloco" data-id="sinais:${tipo}"><h4>${esc(NOME_DO_TIPO[tipo])}</h4><ul class="sinais">${meus.map((s) => sinal(s, conexao)).join('')}</ul></div>` : '';
  }).join('');
}

/** A logo de um serviço: o desenho da marca, em uma cor, ou a inicial do nome num selo redondo. É enfeite. */
function logo(nome: string): string {
  const l = logoDoServico(nome);
  if (!l) return `<span class="logo inicial" aria-hidden="true">${esc(inicialDoServico(nome))}</span>`;
  return `<span class="logo" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"${l.traco ? ' fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"' : ' fill="currentColor"'}><path d="${l.d}"/></svg></span>`;
}

/**
 * O que a linha de uma leitura diz abaixo do nome: quando foi lida e, em palavras com a cor do estado, o que pede
 * atenção dentro dela. A vulnerabilidade que ela trouxe não entra: o cartão, no topo do serviço, diz de onde veio.
 */
function situacaoDaLeitura(x: ConexaoNoPainel): string {
  const quando = x.lidaEm && x.dias !== undefined ? `<span title="${esc(dataBr(x.lidaEm))}">${esc(lidoHa(x.dias))}</span>` : '';
  const estado = x.foraDoNormal
    ? `<span class="e-fora">${esc(foraDoNormal(x.foraDoNormal))}</span>`
    : x.selo === 'nao-leu'
      ? 'a última leitura não deu certo'
      : x.selo === 'nao-lida'
        ? 'ainda não lida'
        : x.selo === 'sem-base'
          ? 'ainda sem base de comparação'
          : '';
  // A leitura que não deu certo já diz que os números são velhos: "leitura antiga" seria repetir.
  const antiga = x.antiga && x.selo !== 'nao-leu' ? 'leitura antiga' : '';
  return [quando, estado, antiga].filter(Boolean).join(' · ');
}

/**
 * Uma leitura ligada, dentro do cartão do serviço: uma caixa com a mesma borda dos cartões de vulnerabilidade.
 * Fechada: o nome, quando foi lida e até três números, em colunas alinhadas com as outras leituras. Aberta: os sinais
 * com a faixa normal (segurança em cima, saúde embaixo; até SINAIS_A_VISTA à vista, o resto atrás de "ver todos"), o
 * que ficou só contado e o que mais a leitura tem a dizer. Cada número aparece uma vez: os da linha que são sinais
 * somem quando ela abre, porque a tabela dos sinais os mostra com a faixa normal. A leitura que não tem nada além da
 * linha não abre: é uma caixa sem a seta. `noCartao` são os achados com o cartão no topo deste serviço.
 */
function leitura(x: ConexaoNoPainel, noCartao: ReadonlySet<string>): string {
  const numeros = x.numeros.length
    ? `<span class="lt-nums${x.sinais.length ? ' na-tabela' : ''}">${x.numeros.map((n) => `<span class="lt-num${n.fora ? ' fora' : ''}"><b>${esc(n.valor)}</b> <span>${texto(n.rotulo)}</span></span>`).join('')}</span>`
    : '';
  // Até SINAIS_A_VISTA sinais à vista: os que estão fora do normal e, depois, os primeiros da receita.
  const aVista = new Set([...x.sinais.filter((s) => s.situacao === 'fora'), ...x.sinais.filter((s) => s.situacao !== 'fora')].slice(0, SINAIS_A_VISTA).map((s) => s.id));
  const resto = x.sinais.filter((s) => !aVista.has(s.id));
  const sinais = x.sinais.length
    ? `${blocosDeSinais(x.sinais.filter((s) => aVista.has(s.id)), x.id)}${resto.length ? `<details class="tecnico ver-todos" data-id="ver-todos:${esc(x.id)}"${resto.some((s) => s.situacao === 'fora') ? ' open' : ''}><summary>Ver todos os ${x.sinais.length} sinais (mais ${resto.length})</summary><div class="cx-resto">${blocosDeSinais(resto, x.id)}</div></details>` : ''}`
    : '';
  const outras = x.vulnerabilidades.filter((v) => !noCartao.has(v.id));
  const citadas = outras.length ? `<ul class="lista cx-vulns" data-id="citadas:${esc(x.id)}">${outras.map(vulnerabilidadeCitada).join('\n')}</ul>` : '';
  const contados = x.contados.length ? `<details class="tecnico contados" data-id="contados:${esc(x.id)}"><summary>O que ficou só contado (${x.contados.length}), com o porquê</summary><ul class="lista">${x.contados.map((c) => `<li>${texto(c)}</li>`).join('')}</ul></details>` : '';
  const falha = x.falha ? `<p class="lt-nota" data-id="falha:${esc(x.id)}">A última tentativa de leitura, em ${esc(dia(x.falha.em))}, não deu certo: ${texto(x.falha.motivo.replace(/[.\s]+$/, ''))}.${x.lidaEm ? ` Os números são da leitura anterior, de ${esc(dia(x.lidaEm))}.` : ''}</p>` : '';
  // O que a linha não diz e a pessoa pode querer saber: o que foi comparado, com o que a sessão lê e quem aprovou a lista.
  const sobre = [
    x.comparado ? `Comparado com o repositório: ${texto(x.comparado)}.` : '',
    x.podeEscrever ? 'O que foi usado para ler também consegue escrever no provedor: o Ronda usou só as leituras e não alterou nada no ar.' : '',
    x.le ? `Lê com: ${texto(x.le)}.` : '',
    x.aprovada ? `Lista de sinais aprovada por ${texto(x.aprovada.por)} em ${esc(dia(x.aprovada.em))}.` : '',
  ].filter(Boolean);
  const pedidos = x.conhecida ? '' : `<p class="pequeno" data-id="pedidos:${esc(x.id)}">${fraseNaLinha(x.lidaEm ? 'Para ler de novo, peça' : 'Para ler, peça', x.pedido)} · ${fraseNaLinha('Para tirar esta conexão, peça', x.pedidoDeDesconectar)}</p>`;
  const corpo = `${falha}${sinais}${citadas}${contados}${sobre.length ? `<p class="pequeno" data-id="sobre:${esc(x.id)}">${sobre.join(' ')}</p>` : ''}${pedidos}`;
  const situacao = situacaoDaLeitura(x);
  const linha = `<span class="lt-cab"><span class="lt-nome">${texto(x.leitura)}</span>${situacao ? `<span class="lt-sub">${situacao}</span>` : ''}</span>${numeros}`;
  if (!corpo) return `<div class="lt" id="${ancoraDaConexao(x.id)}" data-id="conexao:${esc(x.id)}"><div class="lt-linha">${linha}</div></div>`;
  return `<details class="lt" id="${ancoraDaConexao(x.id)}" data-id="conexao:${esc(x.id)}">
    <summary>${linha}</summary>
    <div class="lt-corpo">
      ${corpo}
    </div>
  </details>`;
}

/** Uma linha de "Falta ligar": o que é, o que falta em uma frase e a frase para pedir a ligação. */
function faltaLigar(s: SugestaoNoPainel): string {
  const oQue = s.detalhe ? `<span class="ft-oque">${texto(s.detalhe)}</span>` : '';
  const ligar = s.ligar ? `<details class="tecnico" data-id="como-ligar:${esc(s.id)}"><summary>Como ligar</summary><div class="tecnico-corpo">${s.serve ? `<div>Para que serve: ${texto(s.serve)}</div>` : ''}<div>${texto(s.ligar)}</div></div></details>` : '';
  // A sugestão que é o próprio serviço não repete o nome dele: a linha fica só com o que falta e a frase.
  const nome = s.servico.id === idDoServico(s.nome) ? '' : `<span class="lt-nome">${texto(s.leitura)}</span>`;
  return `<li class="ft${nome ? '' : ' so'}" data-id="falta:${esc(s.id)}">${nome}<div class="ft-corpo">${oQue}${pedido(s.pedido, s.pronta ? 'Para conectar, peça' : 'Feito isso, peça', true)}${ligar}</div></li>`;
}

/** O selo do cartão de um serviço, como a pessoa lê, e a cor dele: só a vulnerabilidade, o fora do normal e o normal têm cor. */
export const ROTULO_DO_SERVICO: Record<Exclude<SeloDoServico, 'vulnerabilidades'>, string> = {
  fora: 'Fora do normal',
  'nao-leu': 'Não deu para ler',
  antiga: 'Leitura antiga',
  'nao-lida': 'Ainda não lida',
  normal: 'Dentro do normal',
  'sem-base': 'Sem base de comparação',
  falta: 'Falta ligar',
};
const CLASSE_DO_SERVICO: Record<SeloDoServico, string> = { vulnerabilidades: 'st-vulneravel', fora: 'st-aviso', 'nao-leu': 'st-nunca', antiga: 'st-nunca', 'nao-lida': 'st-nunca', normal: 'st-limpa', 'sem-base': 'st-nunca', falta: 'st-falta' };

/**
 * Na frase do cartão, o que a pessoa pode fazer (o que falta ligar, o que dá para conectar agora) vai com o peso do texto
 * comum, sem cor e sem um segundo selo: é o que o olho precisa achar de relance além do estado.
 */
export const fraseComDestaque = (frase: string): string => esc(frase).replace(/(?<=^| · )(faltam? \d+|dá para conectar agora)(?= · |$)/, '<b>$1</b>');

/** O selo do serviço com vulnerabilidade aberta diz a mais grave: é a primeira coisa que o olho pega no cartão fechado. */
export const seloDaVulnerabilidade = (s: Pick<ServicoNoPainel, 'abertas' | 'criticas' | 'altas'>): string =>
  s.criticas ? 'Vulnerabilidade crítica' : s.altas ? 'Vulnerabilidade alta' : s.abertas === 1 ? 'Vulnerabilidade aberta' : 'Vulnerabilidades abertas';

/**
 * A frase do cartão de um serviço: quantas leituras estão ligadas e quantas faltam. O estado quem diz é o selo, ao
 * lado: a frase só acrescenta o que ele não diz (quantas vulnerabilidades, quando é mais de uma; o sinal fora do
 * normal que o selo da vulnerabilidade encobre, ou quantos são, quando é mais de um; de quando é a leitura antiga; e,
 * no serviço sem nada ligado, que dá para conectar agora). Pode sair vazia.
 */
export function fraseDoServico(s: ServicoNoPainel): string {
  const ligadas = s.ligadas.length;
  if (!ligadas) return s.falta.some((f) => f.pronta) ? 'dá para conectar agora' : '';
  // O que falta ligar vem dito por extenso ("faltam 2"): ninguém precisa fazer a conta de "1 de 3".
  const faltam = s.falta.length;
  const conta = `${plural(ligadas, 'ligada', 'ligadas')}${faltam ? ` · ${faltam === 1 ? 'falta 1' : `faltam ${faltam}`}` : ''}`;
  const sinais = plural(s.foraDoNormal, 'sinal fora do normal', 'sinais fora do normal');
  const antiga = s.ligadas.find((c) => c.antiga);
  // A gravidade de uma só está no selo; de várias, a frase diz quantas são e quantas são as mais graves.
  const graves = s.criticas ? plural(s.criticas, 'crítica', 'críticas') : s.altas ? plural(s.altas, 'alta', 'altas') : '';
  const mais =
    s.selo === 'vulnerabilidades'
      ? [s.abertas > 1 ? `${s.abertas} vulnerabilidades abertas${graves ? ` (${graves})` : ''}` : '', s.foraDoNormal ? sinais : ''].filter(Boolean).join(' · ')
      : s.selo === 'fora'
        ? s.foraDoNormal > 1
          ? sinais
          : ''
        : s.selo === 'antiga' && antiga?.dias !== undefined
          ? `leitura de ${antiga.dias} dias atrás`
          : '';
  return [conta, mais].filter(Boolean).join(' · ');
}

/** Os títulos dos dois blocos do serviço aberto, no mesmo estilo dos títulos de dentro de uma área. */
export const TITULO_DAS_LEITURAS = 'Leituras ligadas';
export const TITULO_DO_QUE_FALTA = 'Falta ligar';

/**
 * O cartão de um serviço: fechado, uma linha só (a logo, o nome, a frase e um selo). Aberto, segue o padrão de uma área
 * da aba Painel: primeiro o bloco das vulnerabilidades que as leituras dele trouxeram (o mesmo componente da área, com
 * a frase para pedir a correção no fim), só quando há; depois "Leituras ligadas" (uma caixa por leitura) e "Falta
 * ligar" (o que falta e a frase para pedir). Vem sempre fechado.
 */
function servico(s: ServicoNoPainel): string {
  const selo = s.selo === 'vulnerabilidades' ? seloDaVulnerabilidade(s) : ROTULO_DO_SERVICO[s.selo];
  const frase = fraseDoServico(s);
  const origem = new Map<string, Origem>(s.vulnerabilidades.map((v) => [v.cartao.id, { leituras: v.leituras, fonte: v.fonte }]));
  const cartoes = s.vulnerabilidades.map((v) => v.cartao);
  const vulns = blocoDeVulnerabilidades(cartoes.filter((a) => a.nivel !== 'suspeita forte'), cartoes.filter((a) => a.nivel === 'suspeita forte'), (a) => origem.get(a.id));
  const noCartao = new Set(origem.keys());
  const ligado = s.ligadas.length ? `<div class="svc-bloco" data-id="ligado:${esc(s.id)}"><h3>${esc(TITULO_DAS_LEITURAS)}</h3>${s.ligadas.map((x) => leitura(x, noCartao)).join('\n')}</div>` : '';
  const falta = s.falta.length ? `<div class="svc-bloco" data-id="falta-ligar:${esc(s.id)}">${s.ligadas.length ? `<h3>${esc(TITULO_DO_QUE_FALTA)}</h3>` : ''}<ul class="faltas">${s.falta.map(faltaLigar).join('')}</ul></div>` : '';
  return `<details class="svc${s.ligadas.length ? '' : ' leve'}" id="${ancoraDoServico(s.id)}" data-id="servico:${esc(s.id)}">
    <summary>${logo(s.nome)}<span class="svc-meio"><span class="svc-nome">${texto(s.nome)}</span>${frase ? `<span class="svc-frase">${fraseComDestaque(frase)}</span>` : ''}</span><span class="status ${CLASSE_DO_SERVICO[s.selo]}">${esc(selo)}</span></summary>
    <div class="area-corpo svc-corpo">
      ${vulns}${s.pedidoDeConserto ? `\n      ${pedido(s.pedidoDeConserto)}` : ''}
      ${ligado}${falta}
    </div>
  </details>`;
}

/**
 * A aba Conexões: um cartão por serviço, todos fechados. Primeiro os serviços com algo ligado (o que pede atenção na
 * frente); depois, em "Dá para conectar", mais leves, os que ainda não têm nada ligado; no fim, uma linha discreta com
 * as duas frases da aba. Com serviço ligado, a aba não explica o que é uma conexão: a tela já mostra. Sem nenhum,
 * explica em duas linhas e diz como pedir.
 */
function abaDasConexoes(c: Situacao['conexoes'] | undefined): string {
  const servicos = c?.servicos ?? [];
  const ligados = servicos.filter((s) => s.ligadas.length);
  const porLigar = servicos.filter((s) => !s.ligadas.length);
  const pe = [ligados.length ? fraseNaLinha('Para ler todas de novo, peça', FRASES.conexoes) : '', fraseNaLinha(ligados.length || porLigar.length ? 'Para saber o que mais dá para conectar, peça' : 'Para saber o que dá para conectar neste sistema, peça', FRASES.sugestoes)].filter(Boolean).join(' · ');
  return `<section class="secao secao-b conexoes" id="conexoes" data-id="conexoes" tabindex="-1" aria-labelledby="t-conexoes">
    <h2 id="t-conexoes">${esc(TITULO_DAS_CONEXOES)}</h2>
    ${
      ligados.length
        ? `<div class="svcs" data-id="servicos">${ligados.map(servico).join('\n')}</div>${ligados.some((s) => s.foraDoNormal) ? `\n    <p class="pequeno cx-nota">${esc(FORA_DO_NORMAL_NAO_E_VULNERABILIDADE)}</p>` : ''}`
        : `<p class="explica">${esc(INTRO_DAS_CONEXOES)}</p>
    <p class="vazio">${esc(NENHUMA_CONEXAO)} Para conectar um serviço, peça pelo nome dele ao Claude Code, por exemplo: <span class="frase">“Ronda, conecte o banco de dados.”</span> O Ronda vê se consegue ler, propõe os números e só grava depois do seu sim.</p>`
    }
    ${porLigar.length ? `<div class="grupo sugestoes" data-id="sugestoes"><h3>${esc(TITULO_DO_QUE_DA_PARA_CONECTAR)}</h3><div class="svcs">${porLigar.map(servico).join('\n')}</div></div>` : ''}
    <p class="pequeno cx-pe" data-id="pedidos-das-conexoes">${pe}</p>
  </section>`;
}

/** O título da lista das contas de teste no painel. */
export const TITULO_DAS_CONTAS = 'Contas de teste criadas pelo Ronda';

/**
 * As contas que o Ronda criou no sistema da pessoa para comprovar: as que continuam lá e as já apagadas. Só aparece
 * quando ele criou alguma.
 */
function contasDeTeste(contas: Situacao['contasDeTeste']): string {
  if (!contas.length) return '';
  const noSistema = contas.filter((c) => c.estado !== 'apagada').length;
  const estado = (c: Situacao['contasDeTeste'][number]) =>
    c.estado === 'apagada'
      ? `<span class="status st-limpa">Apagada${c.apagadaEm ? ` em ${esc(dia(c.apagadaEm))}` : ''}</span>${c.detalhe ? ` <span class="pequeno">${texto(c.detalhe)}</span>` : ''}`
      : c.estado === 'mantida'
        ? `<span class="status st-nunca">Mantida</span>${c.detalhe ? ` <span class="pequeno">${texto(c.detalhe)}</span>` : ''}`
        : '<span class="status st-andamento">No sistema</span>';
  return `<section class="contas" data-id="contas">
    <h2>${esc(TITULO_DAS_CONTAS)}</h2>
    <p class="pequeno">Para comprovar o que encontrou, o Ronda cria contas de teste no seu sistema, pelo cadastro normal, com e-mail de teste. Elas ficam no seu banco até serem apagadas. ${
      noSistema ? `${noSistema === 1 ? '1 continua' : `${noSistema} continuam`} no sistema.` : 'Todas já foram apagadas.'
    } O Ronda só apaga as que ele mesmo criou, e só com o seu sim.</p>
    <ul class="lista">${contas.map((c) => `<li><code>${texto(c.conta)}</code> · ${texto(c.area)} · criada em ${esc(dia(c.criada))} · ${estado(c)}</li>`).join('')}</ul>
    ${noSistema ? pedido(FRASES.contas) : ''}
  </section>`;
}

/** O título da aba das vulnerabilidades fechadas, e as duas etiquetas dela. */
export const TITULO_DAS_FECHADAS = 'Vulnerabilidades fechadas';
export const PROTEGIDA_POR_TESTE = 'Protegida por teste';
export const SEM_TESTE = 'Sem teste automático';
/** Para que a aba serve, no topo dela. */
export const PARA_QUE_SERVEM_AS_FECHADAS =
  'Esta aba mostra, das vulnerabilidades já corrigidas, quais correções estão guardadas por um teste automático no seu projeto e quais não estão. Com o teste, se alguém desfizer a correção, ele falha antes de a mudança ir para o ar; sem o teste, a correção pode ser desfeita sem ninguém perceber.';
export const NENHUMA_FECHADA = 'Nenhuma vulnerabilidade foi fechada até agora. Quando uma correção for comprovada, ela aparece aqui, dizendo se ficou guardada por um teste automático.';

/** O número curto do rótulo da aba Fechadas: quantas ficaram sem teste; com todas protegidas, quantas são. */
function contaDasFechadas(f: Situacao['fechadas'] | undefined): string {
  if (!f?.total) return '';
  const semTeste = f.total - f.protegidas;
  return semTeste ? `${semTeste} sem teste` : `${f.total} ${f.total === 1 ? 'protegida' : 'protegidas'}`;
}

/** A linha das fechadas na aba Painel, só quando alguma já fechou. */
function resumoDasFechadas(f: Situacao['fechadas'] | undefined): string {
  if (!f?.total) return '';
  const semTeste = f.total - f.protegidas;
  const partes = [
    plural(f.total, 'vulnerabilidade corrigida', 'vulnerabilidades corrigidas'),
    semTeste ? `${plural(semTeste, 'correção pode', 'correções podem')} ser ${semTeste === 1 ? 'desfeita' : 'desfeitas'} sem ninguém perceber` : `${f.total === 1 ? 'a correção está guardada' : 'todas as correções estão guardadas'} por teste automático`,
  ];
  return `<a class="resumo" href="#fechadas" data-id="resumo:fechadas"><b>Fechadas</b><span>${esc(partes.join(' · '))}</span><span class="ir">Ver as fechadas</span></a>`;
}

/**
 * A aba Fechadas: as vulnerabilidades já corrigidas, separadas pelo que importa daqui para a frente. Primeiro as que
 * ficaram sem teste (é onde há o que fazer), com a frase pronta para pedir o teste; depois as protegidas, mais
 * discretas. Com o teste de regressão, o próprio projeto avisa se a vulnerabilidade voltar; sem ele, só a próxima
 * inspeção.
 */
function abaDasFechadas(f: Situacao['fechadas'] | undefined): string {
  const abre = `<section class="secao secao-b fechadas" id="fechadas" data-id="fechadas" tabindex="-1" aria-labelledby="t-fechadas">
    <h2 id="t-fechadas">${esc(TITULO_DAS_FECHADAS)}</h2>
    <p class="explica">${esc(PARA_QUE_SERVEM_AS_FECHADAS)}</p>`;
  if (!f?.lista.length)
    return `${abre}
    <p class="vazio">${esc(NENHUMA_FECHADA)}</p>
  </section>`;
  const item = (x: FechadaNoPainel, estado: string) =>
    `<li id="${ancoraDaFechada(x.id)}" data-id="fechada:${esc(x.id)}"><span class="fid">${esc(x.id)}</span> ${texto(x.titulo)} <span class="pequeno">· ${texto(x.area)} · fechada em ${esc(dia(x.fechadaEm))}${x.conexao ? ` · veio da conexão <a href="#${ancoraDaConexao(x.conexao.id)}">“${texto(x.conexao.nome)}”</a>` : ''}</span> · ${estado}</li>`;
  const semTeste = f.lista.filter((x) => !x.teste?.existe);
  const protegidas = f.lista.filter((x) => x.teste?.existe);
  const porQue = (x: FechadaNoPainel) => (x.teste ? ` <span class="pequeno">o arquivo do teste (<code>${texto(x.teste.caminho)}</code>) não está mais no projeto</span>` : x.semTeste ? ` <span class="pequeno">${texto(x.semTeste)}</span>` : '');
  return `${abre}
    ${
      semTeste.length
        ? `<div class="grupo" data-id="fechadas:sem-teste">
      <h3>Podem ser desfeitas sem ninguém perceber (${semTeste.length})</h3>
      <p class="pequeno">Nenhum teste automático guarda ${semTeste.length === 1 ? 'esta correção' : 'estas correções'}: se alguém ${semTeste.length === 1 ? 'a' : 'as'} desfizer, só a próxima inspeção do Ronda percebe.</p>
      <ul class="fech">${semTeste.map((x) => item(x, `<span class="status st-aviso">${esc(SEM_TESTE)}</span>${porQue(x)}`)).join('\n')}</ul>
      ${pedido(FRASES.testes)}
    </div>`
        : ''
    }
    ${
      protegidas.length
        ? `<div class="grupo discreto" data-id="fechadas:protegidas">
      <h3>Guardadas por um teste automático (${protegidas.length})</h3>
      <p class="pequeno">O teste repete a comprovação: se alguém desfizer ${protegidas.length === 1 ? 'esta correção' : 'uma destas correções'}, ele falha antes de a mudança ir para o ar.</p>
      <ul class="fech">${protegidas.map((x) => item(x, `<span class="status st-limpa">${esc(PROTEGIDA_POR_TESTE)}</span> <code>${texto(x.teste!.caminho)}</code>`)).join('\n')}</ul>
    </div>`
        : ''
    }
  </section>`;
}

/** As abas: três links, logo abaixo do cabeçalho. O número curto de cada uma aparece só quando ajuda. */
function abas(s: Situacao, arquivo?: Aba): string {
  // O rótulo de cada aba conta as vulnerabilidades em aberto cujo cartão está nela: as duas somadas dão o placar.
  const conexoes = contaDasConexoes(s.conexoes);
  const abertas = s.numeros.vulnerabilidades - (s.conexoes?.abertas?.vulnerabilidades ?? 0);
  const conta: Record<(typeof ABAS)[number]['id'], string> = {
    painel: abertas > 0 ? plural(abertas, 'aberta', 'abertas') : '',
    conexoes: conexoes.texto,
    fechadas: contaDasFechadas(s.fechadas),
  };
  return `<nav class="abas" aria-label="Seções do painel">${ABAS.map((a) => `<a class="aba" href="#${a.id}" data-aba="${a.id}"${a.id === arquivo ? ' aria-current="page"' : ''}>${esc(a.nome)}${conta[a.id] ? ` <span class="aba-n${a.id === 'conexoes' && conexoes.grave ? ' grave' : ''}">${esc(conta[a.id])}</span>` : ''} <span class="aba-atual">${esc(ABA_ABERTA)}</span></a>`).join('')}</nav>`;
}

// ---------------------------------------------------------------------------------------------------------
// A página

/** Quantas vulnerabilidades de cada nível, pelo nome: "1 comprovada ao vivo · 2 confirmadas pelo código". */
function niveisDaArea(vs: readonly AchadoNoPainel[]): string {
  const comp = vs.filter((f) => f.nivel === 'comprovada').length;
  const conf = vs.length - comp;
  return [comp ? `${plural(comp, 'comprovada', 'comprovadas')} ao vivo` : '', conf ? `${plural(conf, 'confirmada', 'confirmadas')} pelo código` : ''].filter(Boolean).join(' · ');
}

/** O último cartão: o percentual do sistema conferido na versão do ar, a barra e de quantas partes. */
function cartaoConferido(c: Situacao['conferido']): string {
  const p = Math.max(0, Math.min(100, Math.round(c.pct)));
  const detalhe = c.total ? `${c.conferidas} de ${plural(c.total, 'parte', 'partes')} do sistema` : 'o Ronda ainda não listou as partes do sistema';
  const extra = [
    c.mudaram ? `${plural(c.mudaram, 'mudou no ar depois de conferida', 'mudaram no ar depois de conferidas')}` : '',
    c.puladas ? `${plural(c.puladas, 'ficou de fora, com o motivo anotado', 'ficaram de fora, com o motivo anotado')}` : '',
    c.semVer ? `${plural(c.semVer, 'não deu para ver só pelo código (falta uma conexão)', 'não deu para ver só pelo código (falta uma conexão)')}` : '',
  ].filter(Boolean);
  return `<div class="numero"><b>${p}%</b><span>sistema conferido</span><div class="trilho"><div class="cheio" style="width:${p}%"></div></div><span>${esc(detalhe)}</span>${extra.length ? `<span class="extra">${esc(extra.join(' · '))}</span>` : ''}</div>`;
}

/**
 * O placar: as vulnerabilidades em aberto (comprovadas ao vivo e confirmadas pelo código) por gravidade. O zero aparece, discreto.
 * O ⓘ é focável e diz, no balão e no aria-label, o que define a gravidade (a frase de O_QUE_DEFINE_A_GRAVIDADE).
 */
function placarDaGravidade(n: Situacao['numeros']): string {
  const cartoes = DANGERS.map((g) => {
    const qtd = n.porGravidade[g];
    const define = esc(O_QUE_DEFINE_A_GRAVIDADE[g]);
    return `<div class="grav g-${g}${qtd ? '' : ' zero'}"><b>${qtd}</b><span class="grav-nome">${esc(qtd === 1 ? GRAVIDADE[g]! : GRAVIDADE_PLURAL[g]!)}</span><span class="dica"><span class="info" tabindex="0" role="img" aria-label="${define}">ⓘ</span><span class="balao" aria-hidden="true">${define}</span></span></div>`;
  }).join('');
  const sem = n.semGravidade
    ? `<p class="pequeno">${n.semGravidade === 1 ? '1 vulnerabilidade está sem gravidade anotada.' : `${n.semGravidade} vulnerabilidades estão sem gravidade anotada.`}</p>`
    : '';
  return `<div class="gravidades" role="group" aria-label="Vulnerabilidades em aberto por gravidade">${cartoes}</div>${sem}`;
}

/**
 * Logo abaixo do placar, só quando alguma vulnerabilidade em aberto veio de uma conexão: o placar conta todas, e a
 * frase diz quantas estão nas áreas e quantas na aba Conexões.
 */
function ondeEstaoAsAbertas(s: Situacao): string {
  const total = s.numeros.vulnerabilidades;
  const la = Math.min(total, s.conexoes?.abertas?.vulnerabilidades ?? 0);
  if (!la) return '';
  const aqui = total - la;
  const link = (t: string) => `<a href="#conexoes">${esc(t)}</a>`;
  const porque = la === 1 ? 'porque veio de uma fonte de fora' : 'porque vieram de fontes de fora';
  const frase = !aqui
    ? total === 1
      ? `A vulnerabilidade em aberto está na ${link('aba Conexões')}, ${porque}.`
      : `As ${total} vulnerabilidades em aberto estão na ${link('aba Conexões')}, ${porque}.`
    : `Das ${total} vulnerabilidades em aberto, ${aqui === 1 ? '1 está' : `${aqui} estão`} nas áreas abaixo e ${link(la === 1 ? '1 está na aba Conexões' : `${la} estão na aba Conexões`)}, ${porque}.`;
  return `<p class="pequeno onde-estao" data-id="onde-estao">${frase}</p>`;
}

/**
 * No rodapé, quando o painel reflete o que está no ar: quando o ar foi lido e publicado, e de onde vem (um detalhe que
 * abre). É o caso de sempre, por isso não fica no topo. Ao vivo, a linha de cima já diz "Reflete o que está no ar".
 */
function rodapeDoAr(s: Situacao, aoVivo: boolean): string {
  const c = s.ar.codigo;
  if (c?.origem !== 'producao') return '';
  const deOnde = `<details class="de-onde"><summary>de onde vem</summary>${texto(s.ar.frase)}</details>`;
  if (aoVivo) return `<div class="ar" data-id="no-ar">${s.ar.publicadoEm ? `Versão publicada em ${esc(dataBr(s.ar.publicadoEm))}. ` : ''}${deOnde}</div>`;
  // No arquivo, o "Atualizado em" do topo é a hora da gravação; quando o ar foi lido pela última vez fica dito aqui.
  const lido = c.fetch_ok_em ?? c.lido_em;
  const quando = [lido ? `lido em ${esc(dataBr(lido))}` : '', s.ar.publicadoEm ? `publicado em ${esc(dataBr(s.ar.publicadoEm))}` : ''].filter(Boolean).join(', ');
  return `<div class="ar" data-id="no-ar">Reflete o que está no ar${quando ? ` (${quando})` : ''}. ${deOnde}</div>`;
}

/** No topo, só quando o painel NÃO reflete o que está no ar (foi lido da pasta, sem produção): a frase que diz por quê. */
function avisoDoAr(s: Situacao): string {
  return s.ar.codigo?.origem === 'producao' ? '' : `<p class="ar" data-id="no-ar">${texto(s.ar.frase)}</p>`;
}

/** A última inspeção, numa linha discreta do topo. */
const ultimaInspecao = (s: Situacao): string => (s.ultimaInspecao ? `Última inspeção em ${esc(dataBr(s.ultimaInspecao))}` : 'Ainda sem inspeção');

/** O pedido para abrir o painel (o arquivo) e o pedido para acompanhar ao vivo: só este sobe o servidor. */
export const PEDIDO_DO_PAINEL = 'abre o painel do Ronda';
export const PEDIDO_AO_VIVO = 'abre o painel do Ronda ao vivo';

/** De quanto em quanto tempo o arquivo aberto no navegador se recarrega sozinho, em segundos. */
export const RECARGA_DO_ARQUIVO_S = 300;

/**
 * A recarga do arquivo de uma aba: aponta para o próprio arquivo, sem #. Assim ela lê o arquivo de novo mesmo quando
 * a pessoa chegou por um link para um cartão (com # no endereço, a recarga sem destino não recarrega nada), e a aba
 * continua a mesma, porque a aba é o arquivo. Não é script: a CSP do arquivo não muda.
 */
export const metaDaRecarga = (aba: Aba): string => `<meta http-equiv="refresh" content="${RECARGA_DO_ARQUIVO_S}; url=${ARQUIVO_DA_ABA[aba]}">`;

/** O que o arquivo diz de si, ao lado do "Atualizado em", e o que a cópia para enviar diz. */
export const COMO_O_ARQUIVO_SE_ATUALIZA = `recarrega sozinha a cada ${RECARGA_DO_ARQUIVO_S / 60} minutos`;
export const COPIA_PARA_ENVIAR = 'cópia para enviar, não se atualiza sozinha';
/** No rodapé de toda forma do painel, e o que o arquivo que se recarrega acrescenta. */
export const SO_DE_CONSULTA = 'Este painel é só de consulta: as correções e as inspeções são feitas pelo Claude Code.';
export const NA_RECARGA = `Na recarga, os cartões abertos se fecham. Para acompanhar uma inspeção ao vivo, peça ao Claude “${PEDIDO_AO_VIVO}”.`;

/**
 * A linha do topo, fora do ao vivo, uma só e discreta: quando o arquivo foi gravado, como ele se atualiza (ou que é a
 * cópia para enviar) e a última inspeção. O erro da última leitura do ar, quando há, vem na mesma linha, com o peso
 * do texto comum. O resto do que o topo dizia (só de consulta, o que a recarga faz, o que está no ar) está no rodapé.
 */
function destaqueDoArquivo(s: Situacao, arquivo?: Aba): string {
  const e = s.atualizacao.erro;
  return `<p class="pequeno atualizado" data-id="atualizado">${esc(atualizadoEm(s.geradoEm))} · ${esc(arquivo ? COMO_O_ARQUIVO_SE_ATUALIZA : COPIA_PARA_ENVIAR)} · ${ultimaInspecao(s)}${e ? ` · <span class="atualizado-erro">${texto(fraseDoErro(e))}</span>` : ''}</p>`;
}

/**
 * A linha do painel ao vivo, depois de buscar o ar: "Reflete o que está no ar · Atualizado em 10/12/2026 às 14:32" (a
 * hora da última leitura do ar que deu certo), e o erro.
 */
export function linhaAoVivo(s: Situacao): { texto: string; erro: boolean } {
  const e = s.atualizacao.erro;
  if (s.ar.codigo?.origem !== 'producao') return { texto: mascarar(e ? fraseDoErro(e) : s.ar.frase), erro: true };
  const base = `Reflete o que está no ar · ${atualizadoEm(s.atualizacao.em)}`;
  return e ? { texto: `${base} · ${mascarar(fraseDoErro(e))}`, erro: true } : { texto: base, erro: false };
}

/** O que a página ao vivo mostra antes da primeira busca terminar. */
export const BUSCANDO = 'Buscando o que está no ar…';

const CSS = `
  :root { --fundo:#f6f7f9; --cartao:#fff; --texto:#1b1f24; --apagado:#5b6470; --borda:#dfe3e8; --codigo:#eceef1; --destaque:#3f5f9e;
    --verm-f:#f8ebea; --verm-t:#8a3a33; --ambar-t:#7a5200; --verde-f:#e9f2ec; --verde-t:#2f5e40; --azul-f:#e9eef8; --azul-t:#36518a; --cinza-f:#eceef1; --cinza-t:#4a525c; --aviso:#f8f3e6; --pedido:#f3f6fb; --pedido-b:#d3dcec;
    --g-critico:#cf968f; --g-alto:#e6c2bd; --g-medio:#c4cad2; --g-baixo:#dfe3e8; }
  @media (prefers-color-scheme: dark) { :root { --fundo:#111418; --cartao:#1a1e24; --texto:#e6e9ed; --apagado:#9aa3ae; --borda:#2c323a; --codigo:#232830; --destaque:#9fb4de;
    --verm-f:#33201e; --verm-t:#e3aaa3; --ambar-t:#e0bd72; --verde-f:#19291f; --verde-t:#9ccbad; --azul-f:#1c2538; --azul-t:#aebfe3; --cinza-f:#2a3038; --cinza-t:#b8c0ca; --aviso:#302816; --pedido:#1b2230; --pedido-b:#2f3a4e;
    --g-critico:#8c4d46; --g-alto:#5f3d39; --g-medio:#4a525c; --g-baixo:#353b44; } }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--fundo); color:var(--texto); font:15px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif; }
  main { max-width:1040px; margin:0 auto; padding:20px 16px 48px; display:flex; flex-direction:column; gap:16px; }
  .conteudo { display:flex; flex-direction:column; gap:16px; }
  h1 { font-size:24px; margin:0 0 2px; } h2 { font-size:18px; margin:0 0 8px; } h3 { font-size:14px; margin:14px 0 6px; }
  p { margin:0; } code { font-family:ui-monospace,Consolas,monospace; font-size:13px; background:var(--codigo); border-radius:4px; padding:0 5px; overflow-wrap:anywhere; }
  .pequeno { color:var(--apagado); font-size:13px; }
  .ar { font-size:13px; color:var(--apagado); margin-top:2px; }
  details.de-onde { display:inline; } details.de-onde > summary { display:inline; cursor:pointer; color:var(--destaque); }
  .aviso { background:var(--aviso); border:1px solid var(--borda); border-radius:10px; padding:10px 14px; }
  .autorizar { background:var(--cartao); border:1px solid var(--pedido-b); border-radius:10px; padding:12px 14px; display:flex; flex-direction:column; gap:8px; }
  .autorizar > b { font-size:15px; }
  .numeros { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:12px; }
  @media (max-width:760px) { .numeros { grid-template-columns:repeat(2,minmax(0,1fr)); } }
  @media (max-width:420px) { .numeros { grid-template-columns:1fr; } }
  .numero, .cartao { background:var(--cartao); border:1px solid var(--borda); border-radius:10px; padding:12px 14px; }
  .numero b { display:block; font-size:26px; line-height:1.25; } .numero span { display:block; color:var(--apagado); font-size:13px; }
  .numero .extra { font-size:12px; }
  .gravidades { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:12px; margin-top:-4px; }
  @media (max-width:560px) { .gravidades { grid-template-columns:repeat(2,minmax(0,1fr)); } }
  .grav { position:relative; display:flex; align-items:center; gap:8px; min-width:0; background:var(--cartao); border:1px solid var(--borda); border-left:4px solid var(--g-cor); border-radius:10px; padding:7px 10px 7px 12px; }
  .grav b { font-size:20px; line-height:1.2; } .grav .grav-nome { flex:1; min-width:0; color:var(--apagado); font-size:13px; overflow-wrap:anywhere; }
  .g-critico { --g-cor:var(--g-critico); } .g-alto { --g-cor:var(--g-alto); } .g-medio { --g-cor:var(--g-medio); } .g-baixo { --g-cor:var(--g-baixo); }
  .grav.zero { --g-cor:var(--borda); } .grav.zero b { color:var(--apagado); font-weight:500; }
  .info { display:inline-flex; align-items:center; justify-content:center; width:22px; height:22px; border-radius:999px; color:var(--apagado); font-size:15px; cursor:help; }
  .info:focus-visible { outline:2px solid var(--destaque); outline-offset:1px; }
  .balao { display:none; position:absolute; z-index:5; top:calc(100% + 6px); left:0; width:min(260px, calc(100vw - 32px)); background:var(--cartao); color:var(--texto); border:1px solid var(--borda); border-radius:8px; padding:8px 10px; font-size:13px; line-height:1.45; box-shadow:0 4px 14px rgba(0,0,0,.14); }
  .dica:hover .balao, .dica:focus-within .balao { display:block; }
  .grav:nth-child(-n+2) .balao { left:0; right:auto; } .grav:nth-child(n+3) .balao { left:auto; right:0; }
  @media (max-width:560px) { .grav:nth-child(odd) .balao { left:0; right:auto; } .grav:nth-child(even) .balao { left:auto; right:0; } }
  .publicacao { font-size:13px; color:var(--cinza-t); border-left:3px solid var(--borda); padding:2px 10px; }
  .areas { display:flex; flex-direction:column; gap:8px; }
  .atualizado { margin-top:2px; } .atualizado-erro { color:var(--texto); }
  .vivo { display:flex; flex-wrap:wrap; align-items:center; gap:4px 12px; margin-top:4px; font-size:13px; color:var(--apagado); }
  .vivo-estado.vivo-erro { color:var(--texto); }
  .botao { font:inherit; font-size:13px; color:var(--destaque); background:var(--cartao); border:1px solid var(--pedido-b); border-radius:6px; padding:2px 10px; cursor:pointer; }
  .botao:disabled { color:var(--apagado); cursor:default; } .botao:focus-visible { outline:2px solid var(--destaque); outline-offset:1px; }
  .negocio { font-size:13px; }
  .trilho { height:8px; background:var(--cinza-f); border-radius:999px; overflow:hidden; margin:4px 0 2px; } .cheio { height:100%; background:var(--destaque); border-radius:999px; }
  details.area, details.item { background:var(--cartao); border:1px solid var(--borda); border-radius:10px; }
  details.item { background:var(--fundo); } details.item.susp { background:var(--cartao); border-style:dashed; }
  summary { cursor:pointer; display:flex; flex-wrap:wrap; align-items:center; gap:8px 10px; padding:11px 14px; }
  summary .nome, summary .titulo { font-weight:600; flex:1 1 260px; overflow-wrap:anywhere; }
  .rodape { color:var(--apagado); font-size:13px; }
  .area-corpo { padding:4px 14px 14px; border-top:1px solid var(--borda); display:flex; flex-direction:column; gap:8px; }
  .explica { margin-top:8px; color:var(--cinza-t); font-size:14px; }
  .corpo { padding:2px 14px 12px; display:grid; gap:10px; font-size:14px; } .rotulo { font-weight:700; }
  .status, .sev, .sev-susp, .chip-velha { white-space:nowrap; border-radius:999px; padding:1px 9px; font-size:12px; font-weight:600; }
  .st-vulneravel { background:var(--verm-f); color:var(--verm-t); } .st-suspeitas { border:1px dashed var(--apagado); color:var(--cinza-t); }
  .st-limpa { background:var(--verde-f); color:var(--verde-t); } .st-andamento { background:var(--azul-f); color:var(--azul-t); } .st-nunca { background:var(--cinza-f); color:var(--cinza-t); }
  .sev { border-radius:6px; background:var(--cinza-f); color:var(--cinza-t); } .s-critico, .s-alto { background:var(--verm-f); color:var(--verm-t); }
  .sev-susp { border-radius:6px; border:1px dashed var(--apagado); color:var(--cinza-t); } .chip-velha { background:var(--aviso); }
  .fid { font:600 12px ui-monospace,Consolas,monospace; color:var(--apagado); border:1px solid var(--borda); border-radius:6px; padding:1px 6px; }
  .pedido { border:1px solid var(--pedido-b); background:var(--pedido); border-radius:8px; padding:8px 10px; display:flex; flex-wrap:wrap; gap:4px 8px; font-size:14px; }
  .pedido b { font-size:12px; color:var(--azul-t); } .pedido .frase { user-select:all; }
  details.tecnico { border-top:1px solid var(--borda); padding-top:6px; } details.tecnico > summary { padding:4px 0; font-size:13px; color:var(--destaque); }
  .tecnico-corpo { display:grid; gap:6px; font-size:13px; }
  .prova { border-left:3px solid var(--borda); padding-left:8px; display:grid; gap:2px; }
  .arquivadas { margin-top:8px; font-size:14px; color:var(--cinza-t); }
  .contas { margin-top:20px; } .contas ul.lista { display:grid; gap:4px; font-size:14px; }
  a { color:var(--destaque); } a:focus-visible { outline:2px solid var(--destaque); outline-offset:2px; border-radius:4px; }
  .abas { position:sticky; top:0; z-index:4; display:flex; gap:4px; background:var(--fundo); border-bottom:1px solid var(--borda); padding-top:6px; }
  .aba { position:relative; display:flex; flex-wrap:wrap; align-items:baseline; gap:2px 8px; padding:8px 14px; margin-bottom:-1px; border:1px solid transparent; border-bottom:0; border-radius:8px 8px 0 0; color:var(--apagado); font-weight:600; text-decoration:none; }
  .aba:hover { color:var(--texto); } .aba:focus-visible { outline:2px solid var(--destaque); outline-offset:-2px; }
  .aba-n { font-size:12px; color:var(--cinza-t); background:var(--cinza-f); border-radius:999px; padding:1px 8px; white-space:nowrap; }
  .aba-n.grave { background:var(--verm-f); color:var(--verm-t); }
  .aba-atual { display:none; }
  @media (max-width:560px) { .aba { flex:1 1 0; flex-direction:column; align-items:flex-start; padding:6px 8px; } }
  .secao { display:flex; flex-direction:column; gap:16px; scroll-margin-top:100vh; } .secao:focus { outline:none; }
  [id^="achado-"], [id^="conexao-"], [id^="servico-"], [id^="fechada-"] { scroll-margin-top:84px; } [id^="sinal-"] { scroll-margin-top:220px; }
  details.item:target, details.svc:target, ul.fech > li:target { outline:2px solid var(--destaque); outline-offset:2px; }
  details.lt:target > summary .lt-nome, li.sinal:target .s-nome { text-decoration:underline; text-decoration-color:var(--destaque); text-underline-offset:4px; }
  .conteudo[data-aba] > .secao { display:none; }
  .conteudo[data-aba="painel"] > #painel, .conteudo[data-aba="conexoes"] > #conexoes, .conteudo[data-aba="fechadas"] > #fechadas { display:flex; }
  .conteudo[data-aba="painel"] .aba[data-aba="painel"], .conteudo[data-aba="conexoes"] .aba[data-aba="conexoes"], .conteudo[data-aba="fechadas"] .aba[data-aba="fechadas"] { color:var(--texto); background:var(--cartao); border-color:var(--borda); box-shadow:inset 0 2px 0 var(--destaque); }
  .conteudo[data-aba="painel"] .aba[data-aba="painel"] .aba-atual, .conteudo[data-aba="conexoes"] .aba[data-aba="conexoes"] .aba-atual, .conteudo[data-aba="fechadas"] .aba[data-aba="fechadas"] .aba-atual { display:block; position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); white-space:nowrap; }
  @supports selector(:has(*)) {
    .conteudo:not([data-aba]) > .secao { display:none; }
    .conteudo:not([data-aba]) > .secao-b:target, .conteudo:not([data-aba]) > .secao-b:has(:target), .conteudo:not([data-aba]):not(:has(.secao-b:target, .secao-b :target)) > #painel { display:flex; }
    .conteudo:not([data-aba]):not(:has(.secao-b:target, .secao-b :target)) .aba[data-aba="painel"], .conteudo:not([data-aba]):has(#conexoes:target, #conexoes :target) .aba[data-aba="conexoes"], .conteudo:not([data-aba]):has(#fechadas:target, #fechadas :target) .aba[data-aba="fechadas"] { color:var(--texto); background:var(--cartao); border-color:var(--borda); box-shadow:inset 0 2px 0 var(--destaque); }
    .conteudo:not([data-aba]):not(:has(.secao-b:target, .secao-b :target)) .aba[data-aba="painel"] .aba-atual, .conteudo:not([data-aba]):has(#conexoes:target, #conexoes :target) .aba[data-aba="conexoes"] .aba-atual, .conteudo:not([data-aba]):has(#fechadas:target, #fechadas :target) .aba[data-aba="fechadas"] .aba-atual { display:block; position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); white-space:nowrap; }
    details.area:has(:target), details.svc:has(:target) { border-color:var(--destaque); }
  }
  .resumos { display:grid; gap:8px; }
  a.resumo { display:flex; flex-wrap:wrap; align-items:baseline; gap:2px 10px; background:var(--cartao); border:1px solid var(--borda); border-radius:10px; padding:9px 14px; color:var(--texto); text-decoration:none; font-size:14px; }
  a.resumo > span { flex:1 1 260px; color:var(--cinza-t); } a.resumo > .ir { flex:0 0 auto; color:var(--destaque); font-size:13px; font-weight:600; } a.resumo:hover { border-color:var(--destaque); }
  .secao-b > .explica { margin-top:0; max-width:820px; } .vazio { background:var(--cartao); border:1px solid var(--borda); border-radius:10px; padding:12px 14px; }
  .grupo { display:grid; gap:6px; } .grupo > h3 { font-size:16px; margin:6px 0 0; }
  ul.fech { list-style:none; padding:0; margin:2px 0 0; display:grid; gap:8px; } ul.fech > li { background:var(--cartao); border:1px solid var(--borda); border-radius:10px; padding:10px 14px; font-size:14px; }
  .svcs { display:flex; flex-direction:column; gap:10px; }
  details.svc { background:var(--cartao); border:1px solid var(--borda); border-radius:12px; }
  details.svc > summary { display:grid; grid-template-columns:auto minmax(0,1fr) auto 10px; align-items:center; gap:4px 14px; padding:14px 18px 14px 16px; border-radius:12px; }
  details.svc > summary::after, details.lt > summary::after { content:""; width:7px; height:7px; border-right:1.5px solid var(--apagado); border-bottom:1.5px solid var(--apagado); transform:rotate(45deg); justify-self:end; margin-top:-4px; }
  details.svc[open] > summary::after, details.lt[open] > summary::after { transform:rotate(-135deg); margin-top:4px; }
  details.svc > summary:focus-visible, details.lt > summary:focus-visible { outline:2px solid var(--destaque); outline-offset:2px; border-radius:8px; }
  .logo { display:inline-flex; align-items:center; justify-content:center; width:28px; height:28px; flex:none; color:var(--texto); }
  .logo svg { display:block; width:24px; height:24px; }
  .logo.inicial { border-radius:999px; background:var(--cinza-f); color:var(--cinza-t); font-size:14px; font-weight:700; }
  .svc-meio { display:flex; flex-wrap:wrap; align-items:baseline; gap:0 14px; min-width:0; }
  .svc-nome { font-size:17px; font-weight:650; overflow-wrap:anywhere; } .svc-frase { color:var(--apagado); font-size:14px; } .svc-frase b { color:var(--texto); font-weight:600; }
  details.svc.leve { background:transparent; } details.svc.leve .logo { color:var(--apagado); } details.svc.leve .svc-nome { font-weight:600; }
  .st-falta { border:1px solid var(--borda); color:var(--cinza-t); padding:0 9px; }
  .svc-corpo { padding-left:16px; padding-right:18px; }
  .svc-bloco, ul.faltas { display:flex; flex-direction:column; gap:8px; } .svc.leve .svc-bloco { margin-top:12px; }
  .lt, li.ft { background:var(--fundo); border:1px solid var(--borda); border-radius:10px; }
  details.lt > summary, .lt-linha, li.ft, li.sinal { display:grid; grid-template-columns:minmax(0,5fr) minmax(0,11fr) 10px; gap:4px 20px; align-items:start; }
  details.lt > summary, .lt-linha, li.ft { padding:11px 14px; } details.lt > summary::after { grid-column:3; grid-row:1; margin-top:6px; } details.lt[open] > summary::after { margin-top:10px; }
  .lt-cab { display:grid; gap:1px; min-width:0; } .lt-nome { font-size:15px; font-weight:600; overflow-wrap:anywhere; } .lt-sub { font-size:13px; color:var(--apagado); }
  .e-vuln { color:var(--verm-t); font-weight:600; } .e-fora, li.sinal.fora .s-valor, .lt-num.fora b, .s-estado { color:var(--ambar-t); } .e-fora, .s-estado { font-weight:600; }
  .lt-nums { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:4px 20px; min-width:0; }
  .lt-num { display:grid; align-content:start; min-width:0; } .lt-num b { font-size:15px; font-weight:600; } .lt-num span { font-size:13px; color:var(--apagado); overflow-wrap:anywhere; }
  details.lt[open] > summary .lt-nums.na-tabela { display:none; }
  .lt-corpo { display:flex; flex-direction:column; gap:10px; padding:2px 14px 12px; font-size:14px; } .lt-corpo h4 { margin:4px 0 0; font-size:14px; font-weight:700; }
  .lt-nota { border-left:3px solid var(--borda); padding:2px 10px; color:var(--cinza-t); }
  ul.sinais, ul.faltas { list-style:none; padding:0; margin:0; }
  li.sinal { padding:4px 0; align-items:baseline; } li.sinal .s-nome { overflow-wrap:anywhere; }
  .s-dados { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:0 20px; align-items:baseline; min-width:0; } .s-valor { font-weight:600; } .s-faixa { grid-column:2 / 4; color:var(--apagado); font-size:13px; }
  details.ver-todos { border-top:0; padding-top:0; } .cx-resto { display:grid; gap:10px; padding-top:6px; }
  ul.cx-vulns { list-style:none; padding-left:0; margin:0; display:grid; gap:4px; }
  .cx-vulns a, ul.fech a { text-decoration:none; } .cx-vulns a:hover { text-decoration:underline; }
  .pedido.leve { border:0; background:none; padding:0; border-radius:0; font-size:inherit; } .pedido.leve b { color:var(--apagado); font-size:13px; font-weight:400; align-self:baseline; }
  .conexoes .st-aviso { color:var(--ambar-t); }
  .lt-corpo > details.tecnico, .ft-corpo > details.tecnico { border-top:0; padding-top:0; }
  li.ft.so { grid-template-columns:minmax(0,1fr); } .ft-corpo { display:grid; gap:3px; min-width:0; font-size:14px; } .ft-oque { display:block; color:var(--cinza-t); } .ft-oque::first-letter { text-transform:uppercase; }
  .sugestoes > h3 { color:var(--cinza-t); }
  @media (max-width:640px) {
    details.svc > summary { grid-template-columns:auto minmax(0,1fr) 10px; padding:12px 14px 12px 12px; } details.svc > summary > .status { grid-column:2; justify-self:start; }
    details.svc > summary::after { grid-row:1; grid-column:3; } .svc-frase { flex-basis:100%; }
    .svc-corpo { padding-left:12px; padding-right:14px; }
    details.lt > summary, .lt-linha { grid-template-columns:minmax(0,1fr) 10px; } .lt-nums { grid-column:1 / -1; grid-row:2; grid-template-columns:1fr; gap:2px; }
    .lt-num { grid-template-columns:minmax(0,1fr) auto; gap:0 12px; align-items:baseline; } .lt-num b { order:2; text-align:right; }
    li.ft { grid-template-columns:1fr; gap:2px; } li.sinal { grid-template-columns:1fr; gap:0; padding:6px 0; } .s-dados { grid-template-columns:auto minmax(0,1fr); gap:0 12px; } .s-faixa { grid-column:2; }
  }
  .frase { user-select:all; }
  .fora-do-normal { display:grid; gap:4px; background:var(--aviso); border:1px solid var(--borda); border-left:4px solid var(--g-alto); border-radius:10px; padding:10px 14px; font-size:14px; }
  .fora-do-normal ul { list-style:none; padding:0; margin:0; display:grid; gap:2px; } .fora-do-normal a { display:flex; flex-wrap:wrap; align-items:baseline; gap:2px 10px; color:var(--texto); text-decoration:none; } .fora-do-normal a > span { color:var(--cinza-t); font-size:13px; } .fora-do-normal a:hover > b { text-decoration:underline; }
  a.resumo.grave { border-left:4px solid var(--g-critico); }
  a.da-conexao { display:flex; flex-wrap:wrap; align-items:baseline; gap:2px 10px; border-left:3px solid var(--pedido-b); padding:4px 10px; font-size:14px; color:var(--texto); text-decoration:none; }
  a.da-conexao > span { flex:1 1 260px; color:var(--cinza-t); } a.da-conexao > .ir { flex:0 0 auto; color:var(--destaque); font-size:13px; font-weight:600; } a.da-conexao:hover > b { text-decoration:underline; }
  .st-aviso { background:var(--aviso); color:var(--texto); }
  .grupo.discreto > h3 { font-size:14px; color:var(--cinza-t); } .grupo.discreto ul.fech { gap:4px; } .grupo.discreto ul.fech > li { background:transparent; border:0; border-bottom:1px solid var(--borda); border-radius:0; padding:5px 2px; font-size:13px; color:var(--cinza-t); }
  @media print {
    .abas, .botao, a.resumo > .ir, a.da-conexao > .ir { display:none; }
    .secao { display:flex !important; } .secao-b { margin-top:16px; padding-top:12px; border-top:1px solid var(--borda); }
  }
  .sem-ver { border-left:3px solid var(--pedido-b); padding:2px 10px; display:grid; gap:2px; font-size:14px; }
  ul.lista { margin:2px 0 0; padding-left:18px; }
  ul.regras { list-style:none; padding:0; margin:0; display:grid; gap:6px; } ul.regras li { display:flex; gap:10px; align-items:flex-start; }
  .marca { display:inline-flex; align-items:center; justify-content:center; width:20px; height:20px; border-radius:999px; font-size:12px; font-weight:800; flex:none; margin-top:1px; }
  .r-de-pe .marca { background:var(--verde-f); color:var(--verde-t); } .r-quebrada .marca { background:var(--verm-f); color:var(--verm-t); } .r-nao-testada .marca { background:var(--cinza-f); color:var(--cinza-t); }
  footer { margin-top:20px; font-size:12px; } .limite, .pe-nota { margin:0 0 6px; max-width:760px; } footer .ar { font-size:12px; margin:0 0 6px; }
`;

/** Ao vivo: o endereço do script (relativo à página, servido pelo próprio servidor). */
export interface ModoAoVivo {
  script: string;
}

/** A CSP de cada forma: o arquivo não roda nada; ao vivo, só o script do próprio servidor, e só fala com ele. */
export const CSP_DA_FOTO = "default-src 'none'; style-src 'unsafe-inline'; script-src 'none'; img-src data:";
export const CSP_AO_VIVO = "default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'";

/**
 * No painel em arquivo, os links internos passam a dizer o arquivo da aba de destino: o link de uma aba vira o
 * arquivo dela, e o link para um cartão que está em outra aba vira "arquivo#cartão". O link para algo da própria aba
 * continua só com o #. O que os dados trazem não entra aqui: todo texto passa por `texto()`, que escapa as aspas.
 */
function linksEntreArquivos(html: string, aba: Aba): string {
  const inicio = ABAS.map((a) => ({ aba: a.id, em: html.search(new RegExp(`<section class="secao[^"]*" id="${a.id}"`)) })).filter((x) => x.em >= 0);
  const fim = html.indexOf('<footer');
  const onde = new Map<string, Aba>();
  inicio.forEach((x, i) => {
    const pedaco = html.slice(x.em, inicio[i + 1]?.em ?? (fim < 0 ? html.length : fim));
    for (const m of pedaco.matchAll(/\sid="([^"]+)"/g)) if (!onde.has(m[1]!)) onde.set(m[1]!, x.aba);
  });
  return html.replace(/href="#([^"]+)"/g, (tudo, id: string) => {
    const a = onde.get(id);
    if (!a) return tudo;
    if (id === a) return `href="${ARQUIVO_DA_ABA[a]}"`;
    return a === aba ? tudo : `href="${ARQUIVO_DA_ABA[a]}#${id}"`;
  });
}

/**
 * Tudo abaixo do cabeçalho: o que o painel ao vivo troca depois de cada busca. Com `arquivo`, é o conteúdo do arquivo
 * daquela aba (os links trocam de arquivo).
 */
export function conteudoDoPainel(s: Situacao, versao = '', aoVivo = false, arquivo?: Aba): string {
  const html = conteudoInteiro(s, versao, aoVivo, arquivo);
  return arquivo ? linksEntreArquivos(html, arquivo) : html;
}

function conteudoInteiro(s: Situacao, versao: string, aoVivo: boolean, arquivo?: Aba): string {
  const n = s.numeros;
  const avisos = [
    ...s.avisos.map((a) => `<div class="aviso">${texto(a)}</div>`),
    s.areas.some((a) => a.desatualizada) ? `<div class="aviso">O que está no ar mudou depois da última inspeção de ${s.areas.filter((a) => a.desatualizada).map((a) => texto(a.titulo)).join(', ')}.</div>` : '',
    s.rodadaAberta ? `<div class="aviso">Inspeção em andamento desde ${esc(dataBr(s.rodadaAberta.aberta_em))}.</div>` : '',
  ].join('\n');
  // Só quando existe: a vulnerabilidade corrigida no código que ainda não chegou ao que está no ar.
  const publicacao = n.aguardandoPublicacao
    ? `<p class="publicacao">${n.aguardandoPublicacao === 1 ? '1 vulnerabilidade corrigida no código ainda não está no ar.' : `${n.aguardandoPublicacao} vulnerabilidades corrigidas no código ainda não estão no ar.`}</p>`
    : '';
  const autorizar = s.autorizacao
    ? ''
    : `<div class="autorizar"><b>${
        n.suspeitas ? `Autorize as comprovações para transformar ${plural(n.suspeitas, 'suspeita', 'suspeitas')} em certeza.` : 'Autorize as comprovações para que o Ronda transforme suspeita em certeza.'
      }</b><span class="pequeno">O Ronda faz poucas requisições no seu próprio sistema, só com contas que ele mesmo criar, sem apagar nada e sem tocar em dado de cliente. Você autoriza uma vez só.</span>${pedido(FRASES.autorizar, 'Envie ao Claude Code')}</div>`;
  const inicio = !s.areas.length ? `<div class="cartao"><b>O Ronda ainda não inspecionou este sistema.</b> ${pedido(FRASES.inspecionar)}</div>` : '';
  const resumos = [s.areas.length ? resumoDasConexoes(s.conexoes) : '', resumoDasFechadas(s.fechadas)].filter(Boolean).join('\n    ');
  // Ao vivo, a última inspeção fica aqui (o conteúdo é o que a atualização troca); no arquivo, ela está na linha do topo.
  const topo = [aoVivo ? `<p class="pequeno">${ultimaInspecao(s)}</p>` : '', avisoDoAr(s)].filter(Boolean).join('\n    ');
  return `${topo ? `<div class="topo">\n    ${topo}\n  </div>\n  ` : ''}${abas(s, arquivo)}
  <section class="secao" id="painel" data-id="painel" tabindex="-1" aria-label="Painel">
  ${faixaDoForaDoNormal(s.conexoes)}
  ${avisos}
  ${publicacao}
  ${autorizar}
  ${s.pendencias ? `<div class="autorizar"><b>${s.pendencias === 1 ? '1 decisão do seu negócio espera você.' : `${s.pendencias} decisões do seu negócio esperam você.`}</b><span class="pequeno">A inspeção segue sem elas; a resposta entra na próxima rodada.</span>${pedido(FRASES.pendencias)}</div>` : ''}
  ${inicio}
  <div class="numeros">
    <div class="numero"><b>${n.comprovadas}</b><span>${n.comprovadas === 1 ? 'vulnerabilidade comprovada ao vivo' : 'vulnerabilidades comprovadas ao vivo'}</span></div>
    <div class="numero"><b>${n.confirmadas}</b><span>${n.confirmadas === 1 ? 'confirmada pelo código, sem teste ao vivo' : 'confirmadas pelo código, sem teste ao vivo'}</span></div>
    <div class="numero"><b>${n.suspeitas}</b><span>${n.suspeitas === 1 ? 'suspeita, falta comprovar' : 'suspeitas, falta comprovar'}</span></div>
    ${cartaoConferido(s.conferido)}
  </div>
  ${s.areas.length ? placarDaGravidade(n) : ''}
  ${ondeEstaoAsAbertas(s)}
  ${resumos ? `<div class="resumos">\n    ${resumos}\n  </div>` : ''}
  <section class="areas">
    <h2>Áreas</h2>
    ${s.areas.length ? '<p class="pequeno">As áreas mais graves aparecem primeiro. Comprovada é a vulnerabilidade que uma requisição ao seu sistema mostrou; confirmada pelo código é a que o próprio código prova, sem teste ao vivo; suspeita é o que o código indica e ainda falta comprovar.</p>' : '<p class="pequeno">As áreas do sistema aparecem aqui depois da primeira inspeção.</p>'}
    ${s.areas.map(area).join('\n')}
    ${
      s.arquivadas.length
        ? `<div class="arquivadas"><b>Saíram do sistema</b> <span class="pequeno">(a tela não existe mais no que está no ar; o histórico fica guardado)</span><ul class="lista">${s.arquivadas
            .map((a) => `<li>${texto(a.titulo)} <span class="pequeno">desde ${esc(dia(a.em))}: ${texto(a.motivo)}${a.achados ? `; ${plural(a.achados, 'achado', 'achados')} no histórico` : ''}</span></li>`)
            .join('')}</ul></div>`
        : ''
    }
  </section>
  ${contasDeTeste(s.contasDeTeste ?? [])}
  <p class="pequeno negocio">Algo errado sobre o seu negócio? É só dizer ao Claude.</p>
  </section>
  ${abaDasConexoes(s.conexoes)}
  ${abaDasFechadas(s.fechadas)}
  <footer class="pequeno"><p class="limite">${esc(AVISO_DO_LIMITE)}</p>${rodapeDoAr(s, aoVivo)}<p class="pe-nota">${esc(SO_DE_CONSULTA)}${arquivo && !aoVivo ? ` ${esc(NA_RECARGA)}` : ''}</p>Gerado pelo Ronda${versao ? ` ${esc(versao.replace(/^ronda /, ''))}` : ''}. Esta página fica só nesta máquina.</footer>`;
}

/**
 * A página inteira, em uma de três formas:
 *   - com `arquivo`: o arquivo daquela aba do painel em arquivo, que se recarrega sozinho;
 *   - com `aoVivo`: a página ao vivo, com a linha, o botão e o script (ela não leva a recarga: quem a atualiza é o
 *     script, sem tirar a pessoa de onde está);
 *   - sem nenhum dos dois: a cópia para enviar, um arquivo só com as três abas dentro, sem recarga.
 */
export function paginaDaSituacao(s: Situacao, versao = '', aoVivo?: ModoAoVivo, arquivo?: Aba): string {
  const topo = aoVivo
    ? `<div class="vivo"><span class="vivo-estado" id="estado" role="status">${esc(BUSCANDO)}</span><button type="button" class="botao" id="atualizar">Atualizar agora</button></div>`
    : destaqueDoArquivo(s, arquivo);
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${aoVivo ? CSP_AO_VIVO : CSP_DA_FOTO}">
<meta name="referrer" content="no-referrer">
${arquivo && !aoVivo ? `${metaDaRecarga(arquivo)}\n` : ''}<title>Segurança do sistema: ${esc(mascarar(s.projeto))}</title>
<style>${CSS}</style>
${aoVivo ? `<script src="${esc(aoVivo.script)}" defer></script>\n` : ''}</head>
<body>
<main>
  <header>
    <h1>${texto(s.projeto)}</h1>
    ${topo}
  </header>
  <div class="conteudo" id="conteudo"${arquivo && !aoVivo ? ` data-aba="${arquivo}"` : ''}>
  ${conteudoDoPainel(s, versao, Boolean(aoVivo), aoVivo ? undefined : arquivo)}
  </div>
</main>
</body>
</html>
`;
}
