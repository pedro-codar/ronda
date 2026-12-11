#!/usr/bin/env node
// O Ronda na linha de comando. Ele não inspeciona sozinho: o Claude da pessoa inspeciona, e o Ronda guarda o que
// importa (o mapa do negócio, as partes, a cobertura, os achados, o aprendizado) e mostra no painel.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { FindingError } from './achados.ts';
import { runAchado } from './comandos/achado.ts';
import { runAtualizar } from './comandos/atualizar.ts';
import { runAprendi } from './comandos/aprendizado.ts';
import { runAutorizar } from './comandos/autorizacao.ts';
import { runAviso } from './comandos/aviso.ts';
import { runConexao } from './comandos/conexao.ts';
import { runConta } from './comandos/conta.ts';
import { runEvidencia } from './comandos/evidencia.ts';
import { runPendencia } from './comandos/pendencia.ts';
import { AJUDA_DO_MANTENEDOR, runPropostaInterna } from './comandos/proposta.ts';
import { EvidenciaInvalida } from './evidencia.ts';
import { projetoDe, UsageError, type Saida } from './comandos/comum.ts';
import { runNegocio, runPartes } from './comandos/mapa.ts';
import { runMudou } from './comandos/mudou.ts';
import { runProducao } from './comandos/producao.ts';
import { runRodada } from './comandos/rodada.ts';
import { runSituacao } from './comandos/situacao.ts';
import { mascarar, RefusedError } from './guard.ts';
import { painelEmDia } from './painel/arquivo.ts';
import { abrirNoNavegador, runPainel, runServir } from './painel/servidor.ts';
import { LockTimeoutError } from './lock.ts';
import { modoMantenedor, pastaDasPropostas } from './mantenedor.ts';
import { NegocioInvalido } from './negocio.ts';
import { PartesInvalidas } from './partes.ts';
import { ConfigError } from './projeto.ts';

/** A pasta do plugin (a cópia instalada ou a `plugin/` do repositório clonado). */
export const RONDA_DIR = join(import.meta.dirname, '..');

/** 0 ok, 1 erro, 2 uso, 3 recusado pela trava, 4 falta configuração, 6 a conferência achou o que corrigir. */
export const SAIDA = { ok: 0, erro: 1, uso: 2, recusado: 3, configuracao: 4, corrigir: 6 } as const;

export function versao(): string {
  const p = JSON.parse(readFileSync(join(RONDA_DIR, '.claude-plugin', 'plugin.json'), 'utf8')) as { name: string; version: string };
  return `${p.name} ${p.version}`;
}

const AJUDA = `Ronda: inspeção de segurança de qualquer projeto, pelo Claude Code.

Uso: node src/cli.ts <comando> [--projeto <pasta>] [opções]   (sem --projeto, a pasta atual)

O Claude inspeciona; o Ronda guarda e mostra. Tudo fica em <projeto>/.ronda/ (o que é conhecimento do projeto, no
git dele) e em <projeto>/.ronda/dados/ (o que é desta máquina, fora do git).

  producao [atualizar] | ver | descobrir
        o que está no ar: descobre a branch de produção sem perguntar, faz o git fetch dela e tira o código para
        .ronda/dados/producao/codigo. A inspeção lê dali. Diz as áreas que mudaram no ar depois da inspeção
  producao banco [--caminho <pasta> ...] [--branch <b>] [--commit <hash>] [--nao]
        o banco e as funções do servidor publicam por outro caminho: a correção que mexe neles só conta como
        publicada quando chega lá (à --branch, ou até o --commit que a pessoa disse ter publicado). --nao tira
  negocio conferir | ver
        o mapa do negócio (.ronda/negocio.json): atores, o que cada um pode e não pode, o que vale dinheiro, as
        regras que nunca podem quebrar, cada uma testada e de pé, quebrada ou ainda não testada
  partes conferir | ver
        as partes do sistema e as áreas (.ronda/partes.json), conferidas contra o que o código mostra
  rodada abrir [--area a,b] [--tudo] | olhei (--arquivo <json> | --parte <id> --resultado <r> --nota "..." [--achado F-NNN]
        [--conexao <id>] [--visto-no-ar "..."]) | falta | fechar [--sem-comprovar "<motivo>"] | ver
        uma área por rodada, até o fim: sem --area, abre a próxima da lista (a ordem é a do risco). A área que mudou
        no ar reabre só com as partes que mudaram (--tudo: a área inteira). O olhei só vale com a rodada aberta. O fechar recusa
        enquanto uma parte do escopo não foi olhada nem pulada com motivo real, e enquanto a comprovação ao vivo não
        aconteceu (o sim e as evidências, ou o não da pessoa, ou --sem-comprovar com o motivo). Diz a próxima área.
        resultado: sem-vulnerabilidade, vulneravel, suspeita, pulada, nao-deu-para-ver (a proteção depende do que
        não está no repositório e não houve como ver: com --conexao, a conexão que resolveria). A parte que o mapa
        marca com "provedor" só sai sem-vulnerabilidade com --visto-no-ar (como a configuração foi vista no ar)
  evidencia grava --arquivo <json> | evidencia ver [E-NNN ...]
        a prova gravada: o controle (quem tem direito) e a tentativa (quem não devia), pedido e resposta de cada
        um, sem segredo. Qualquer via: HTTP, a SDK do provedor, o banco. "comprovada" só com ela
  achado novo --parte <p> --ator <a> --perigo <critico|alto|medio|baixo> --nivel <comprovada|confirmada|suspeita>
        --titulo "..." (--evidencia E-NNN | --prova "<o trecho do código>" | --motivo "...") [--regra R-N]
        [--classe <c>] [--area] [--descricao --risco --corrigir --causa --objeto]
  achado muda F-NNN --nota "..." [--estado aberto|fechado|aceito|descartado] [--nivel] [--evidencia] [--prova]
        [--motivo] [...]   (fechar uma comprovada: --estado fechado --evidencia <a refeita, "protegido">)
  achado muda F-NNN --nota "..." (--teste <caminho> | --sem-teste "<motivo>")
        o teste de regressão que o conserto deixou no projeto (o arquivo precisa existir), ou por que não ficou
        nenhum. O painel mostra as vulnerabilidades fechadas protegidas por teste e as sem teste
  achado correcao F-NNN --commit <hash>   |   achado brief F-NNN   |   achado ver [F-NNN ...]
        o brief: o texto para outra sessão consertar sem conhecer o Ronda (.ronda/dados/briefs/). O commit do
        conserto que termina a mensagem com a linha "Ronda: F-NNN" é ligado sozinho (atualizar, producao); o
        correcao é para o commit sem ela
  pendencia nova --titulo "..." [--tipo decisao|duvida|revisar|aviso] [--opcao ...] | lista [--todas]
        | responder P-NNN --resposta "..." | resolver P-NNN --nota "..."
        o que espera a pessoa (uma decisão de negócio, uma PR para revisar), sem parar a rodada
  autorizar --por "<quem disse sim>" | autorizar --nao --por "<quem disse não>" | autorizar ver | autorizar retirar
        a resposta única à pergunta das comprovações (o não também fica gravado, para não perguntar de novo)
  conta nova --email <conta> [--area a] [--ator x] [--onde "local" | "<endereço>"] [--nota "..."] | conta lista
        [--todas] [--area a] | conta apagada C-NNN --como "..." --por "<quem disse sim>" | conta manter C-NNN --motivo
        "..." --por "..."
        as contas de teste que o Claude criou no sistema da pessoa (.ronda/dados/contas-de-teste.json): cada uma
        registrada logo que nasce; no fim da área, listadas para a pessoa decidir. Nada é apagado sem o sim dela, e só
        o que está no registro
  conexao [ver] | conexao conecta <nome> --arquivo <receita.json> --por "<quem aprovou>" | conexao receita <id> |
        conexao grava <id> --arquivo <json> | conexao nao-deu <id> --motivo "..." | conexao desconecta <id> |
        conexao sugere --arquivo <json> | conexao ligada <id> ... | conexao desligada <id> ... --motivo "..." |
        conexao nao-se-aplica <id> ... --motivo "..."   (ligada e desligada do provedor: [--servico "<o nome do provedor>"])
        as conexões do projeto, num lugar só (.ronda/dados/conexoes.json; as leituras dos sinais em sinais.json).
        Qualquer nome é aceito: a pessoa conecta o que quiser (o banco gerenciado, a hospedagem, a proteção na
        borda). O conecta grava a receita que ela aprovou (os sinais em linguagem de negócio, como ler cada um e a
        faixa normal; nunca uma credencial), com quem aprovou e quando; o grava recebe o valor de cada sinal da
        receita (os mesmos, sempre: número ou estado, nunca uma lista de gente ou de endereços); o nao-deu guarda
        o motivo da leitura que falhou, sem inventar número; o desconecta tira a conexão sem apagar os achados que
        vieram dela; o sugere guarda o que o projeto usa e ainda dá para conectar. "Fora do normal" é decidido pelo
        Ronda (o limite aprovado, ou a comparação com as leituras anteriores) e não é vulnerabilidade sozinho.
        As receitas conhecidas, que a inspeção cuida sozinha: alertas-de-biblioteca e alertas-de-segredo (o GitHub,
        pelo gh da pessoa), auditoria-de-pacotes (o gerenciador de pacotes do projeto), historico-do-git, provedor
        (um conector só de leitura na sessão) e visao-de-fora (o que um desconhecido vê, só com o sim das
        comprovações e até 30 requisições); nelas, o grava recebe a leitura já julgada (cada alerta com o alcance;
        o segredo sem o valor, nunca; o que só existe no ar com a parte). Quem consulta é o Claude; este comando
        não usa a rede
  aprendi --tipo <negocio|sistema|inspecao|falso-alarme> --texto "..."
        o que a rodada ensinou sobre este projeto (.ronda/aprendizado.json)
  painel [--sem-abrir]
        o painel: grava o arquivo .ronda/dados/situacao.html (sem script, nada da internet), diz o placar e o abre
        no navegador desta máquina. A pessoa pode deixar a página aberta: ela se recarrega sozinha a cada 5 min, na
        mesma aba do painel, e o Ronda regrava o arquivo no fim de cada comando que muda o que ela mostra (se nada
        mudou, não regrava). O "Atualizado em" do topo é a hora da última gravação. Cada aba do painel é um arquivo
        da mesma pasta (situacao-conexoes.html, situacao-fechadas.html): os três andam juntos. --sem-abrir grava e
        não abre o navegador (um teste, uma sessão sem tela, uma rotina agendada)
  painel --ao-vivo [--sem-abrir]
        o painel ao vivo, só para acompanhar uma inspeção em andamento ou quando a pessoa pede "ao vivo": um servidor
        local (só 127.0.0.1, com uma chave no endereço) que mostra o que está no ar e se atualiza enquanto a página
        estiver aberta (ao abrir e de 15 em 15 min). Fechada a página, ele sai sozinho (espera até 10 min pela
        primeira abertura). Abrir de novo reaproveita o que já está de pé. Imprime o endereço
  situacao [--para-enviar] [--abrir [--sem-abrir]]
        grava o arquivo do painel e diz o placar, sem abrir nada; com --abrir, é o mesmo que "painel". --para-enviar
        grava também uma cópia num arquivo só (.ronda/dados/painel-para-enviar.html, com as três abas dentro e sem
        recarga), para entregar a quem não está nesta máquina
  atualizar
        o painel acompanhando o ar, sem IA: o git fetch da branch de produção e o arquivo do painel de novo (áreas e
        partes que mudaram, correções que chegaram ao ar, sistema conferido). Liga a correção do commit com a linha
        "Ronda: F-NNN" e diz o que ligou; fora isso, calado quando dá certo. O painel ao vivo o usa
  mudou [--desde <ref>]
        a revisão do que mudou: as partes do mapa que o código mudado toca, na ordem do risco, cada uma com o que
        foi olhado antes, os arquivos que mudaram e o diff a ler; e o que o código mudado mostra e o mapa não tem.
        Sem --desde: o que mudou no ar desde a última olhada (o que a "rodada abrir --area" reabre). Com --desde
        (origin/main, a base de uma PR): o que mudou na pasta de trabalho desde que ela saiu dali, antes de
        publicar ou no CI; não muda a cobertura
  aviso [ver] | aviso desligar | aviso ligar
        o aviso de uma linha ao abrir a sessão do Claude Code (o gancho do plugin): só fala em projeto que já tem
        .ronda/ e só quando há novidade desde o último aviso (parte sensível que mudou no ar, correção esperando a
        conferência, vulnerabilidade grave aberta há dias). Sem rede, no máximo um processo do git. ver mostra o que
        ele diria agora, sem gravar; desligar cala o aviso neste projeto, e ligar o traz de volta
  versao | ajuda
`;

/**
 * Os comandos que o CLI tem, cada um com os subcomandos que aceita. O teste `test/comandos-citados.test.ts` confere
 * que o catálogo, a SKILL e o README só citam o que está aqui, e que esta lista acompanha o `rodar` abaixo.
 */
export const COMANDOS: Readonly<Record<string, readonly string[]>> = {
  ajuda: [],
  versao: [],
  producao: ['atualizar', 'ver', 'descobrir', 'banco'],
  negocio: ['conferir', 'ver'],
  partes: ['conferir', 'ver'],
  rodada: ['abrir', 'olhei', 'falta', 'fechar', 'ver'],
  evidencia: ['grava', 'ver'],
  achado: ['novo', 'muda', 'correcao', 'brief', 'ver'],
  pendencia: ['nova', 'lista', 'responder', 'resolver'],
  autorizar: ['ver', 'retirar'],
  conta: ['nova', 'lista', 'apagada', 'manter'],
  conexao: ['ver', 'conecta', 'receita', 'grava', 'nao-deu', 'desconecta', 'sugere', 'ligada', 'desligada', 'nao-se-aplica'],
  aprendi: [],
  situacao: [],
  painel: ['servir'],
  atualizar: [],
  aviso: ['ver', 'desligar', 'ligar'],
  mudou: [],
  'proposta-interna': ['grava', 'lista', 'trata'],
};

export const OPCOES = {
  projeto: { type: 'string' },
  area: { type: 'string' },
  parte: { type: 'string' },
  ator: { type: 'string' },
  perigo: { type: 'string' },
  nivel: { type: 'string' },
  prova: { type: 'string' },
  motivo: { type: 'string' },
  servico: { type: 'string' },
  regra: { type: 'string' },
  classe: { type: 'string' },
  estado: { type: 'string' },
  nota: { type: 'string' },
  commit: { type: 'string' },
  titulo: { type: 'string' },
  descricao: { type: 'string' },
  risco: { type: 'string' },
  corrigir: { type: 'string' },
  causa: { type: 'string' },
  objeto: { type: 'string', multiple: true },
  achado: { type: 'string', multiple: true },
  evidencia: { type: 'string', multiple: true },
  opcao: { type: 'string', multiple: true },
  resposta: { type: 'string' },
  detalhe: { type: 'string' },
  padrao: { type: 'string' },
  todas: { type: 'boolean' },
  por: { type: 'string' },
  texto: { type: 'string' },
  tipo: { type: 'string' },
  arquivo: { type: 'string' },
  resultado: { type: 'string' },
  abrir: { type: 'boolean' },
  'sem-abrir': { type: 'boolean' },
  'ao-vivo': { type: 'boolean' },
  'para-enviar': { type: 'boolean' },
  nao: { type: 'boolean' },
  'sem-comprovar': { type: 'string' },
  email: { type: 'string' },
  onde: { type: 'string' },
  como: { type: 'string' },
  tudo: { type: 'boolean' },
  caminho: { type: 'string', multiple: true },
  branch: { type: 'string' },
  desde: { type: 'string' },
  teste: { type: 'string' },
  'sem-teste': { type: 'string' },
  conexao: { type: 'string' },
  'visto-no-ar': { type: 'string' },
} as const;

/**
 * Não abrir o navegador nesta máquina: a opção --sem-abrir ou RONDA_SEM_ABRIR=1 (o teste que roda o Ronda sem
 * ninguém na frente da tela, a sessão sem tela). O painel é gravado do mesmo jeito e o caminho é impresso (ao vivo, o
 * servidor sobe e o endereço é impresso).
 */
export const semAbrir = (opcao: boolean | undefined, env: NodeJS.ProcessEnv = process.env): boolean => opcao === true || env.RONDA_SEM_ABRIR === '1';

/**
 * Os comandos que deixam o arquivo do painel em dia no fim (src/painel/arquivo.ts): os que mudam, ou podem mudar, o
 * que ele mostra. Os outros ficam em `NAO_MEXEM_NO_PAINEL`: os que gravam o painel eles mesmos, os que não têm projeto
 * e o `aviso` (o que roda sozinho ao abrir a sessão só escreve o aviso.json: regra 10 da casa). O teste
 * `test/painel-em-arquivo.test.ts` confere que todo comando está numa das duas listas.
 */
export const MANTEM_O_PAINEL: ReadonlySet<string> = new Set(['producao', 'negocio', 'partes', 'rodada', 'evidencia', 'achado', 'pendencia', 'autorizar', 'conta', 'conexao', 'aprendi', 'mudou']);
export const NAO_MEXEM_NO_PAINEL: ReadonlySet<string> = new Set(['ajuda', 'versao', 'situacao', 'painel', 'atualizar', 'aviso', 'proposta-interna']);

/**
 * O fim do comando: o arquivo do painel em dia com o que o comando gravou, uma vez só. Se os dados não mudaram, são
 * alguns `stat` e nada mais. A falha aqui nunca derruba o comando: o dado dele já está salvo, e sai um aviso curto.
 */
function manterOPainel(pasta: string | undefined, err: Saida): void {
  try {
    painelEmDia(projetoDe(pasta), { versao: versao() });
  } catch (e) {
    err(`Aviso: o comando gravou o que tinha de gravar, mas o arquivo do painel não foi regravado (${mascarar((e as Error).message)}). O próximo comando tenta de novo; para tentar agora: situacao.`);
  }
}

/** Roda um comando e devolve o código de saída (o painel ao vivo, depois de esperar o servidor). */
export function rodar(argv: string[], out: Saida = console.log, err: Saida = console.error): number | Promise<number> {
  let pasta: string | undefined;
  const r = executar(argv, (p) => (pasta = p), out, err);
  // Uma regravação por comando, no fim dele. O comando chamado do jeito errado não gravou nada.
  if (typeof r === 'number' && r !== SAIDA.uso && MANTEM_O_PAINEL.has(argv[0] ?? '')) manterOPainel(pasta, err);
  return r;
}

function executar(argv: string[], comProjeto: (pasta: string | undefined) => void, out: Saida, err: Saida): number | Promise<number> {
  const [comando, ...resto] = argv;
  // O modo mantenedor só existe com RONDA_MANTENEDOR=1 (src/mantenedor.ts). Sem a chave, nada abaixo muda.
  const mantenedor = modoMantenedor();
  try {
    if (mantenedor && comando === 'proposta-interna') return runPropostaInterna(resto, { versao: versao().replace(/^ronda /, '') }, out);
    const { values: v, positionals } = parseArgs({ args: resto, options: OPCOES, allowPositionals: true, strict: true });
    const [sub, ...args] = positionals;
    const projeto = v.projeto;
    comProjeto(projeto);
    switch (comando) {
      case undefined:
      case 'ajuda':
      case '--help':
      case '-h':
        out(mantenedor ? `${AJUDA}${AJUDA_DO_MANTENEDOR}` : AJUDA);
        return SAIDA.ok;
      case 'versao':
      case '--version':
        out(versao());
        if (mantenedor) out(`Modo mantenedor ligado: as propostas de melhoria do Ronda vão para ${pastaDasPropostas()}, fora do git.`);
        return SAIDA.ok;
      case 'producao':
        return runProducao(projeto, sub, { ...(v.caminho ? { caminhos: v.caminho } : {}), ...(v.branch ? { branch: v.branch } : {}), ...(v.commit ? { commit: v.commit } : {}), ...(v.nao ? { nao: true } : {}) }, out);
      case 'negocio':
        return runNegocio(projeto, sub, out);
      case 'partes':
        return runPartes(projeto, sub, out);
      case 'rodada':
        return runRodada(projeto, sub, { ...(v.area ? { area: v.area } : {}), ...(v.por ? { por: v.por } : {}), ...(v.arquivo ? { arquivo: v.arquivo } : {}), ...(v.parte ? { parte: v.parte } : {}), ...(v.resultado ? { resultado: v.resultado } : {}), ...(v.nota ? { nota: v.nota } : {}), ...(v.achado ? { achados: v.achado } : {}), ...(v['sem-comprovar'] ? { semComprovar: v['sem-comprovar'] } : {}), ...(v.tudo ? { tudo: true } : {}), ...(v.conexao ? { conexao: v.conexao } : {}), ...(v['visto-no-ar'] ? { vistoNoAr: v['visto-no-ar'] } : {}) }, out);
      case 'achado': {
        const { projeto: _p, abrir: _a, 'sem-abrir': _sa, nao: _n, 'sem-comprovar': _sc, achado: _x, por: _por, texto: _t, tipo: _tp, arquivo: _ar, resultado: _r, opcao: _o, resposta: _rs, detalhe: _d, padrao: _pd, todas: _td, email: _em, onde: _on, como: _co, tudo: _tu, caminho: _ca, branch: _br, desde: _de, conexao: _cx, 'visto-no-ar': _vn, 'ao-vivo': _av, 'para-enviar': _pe, ...o } = v;
        return runAchado(projeto, sub, args, { ...o, catalogo: join(RONDA_DIR, 'catalogo') }, out);
      }
      case 'evidencia':
        return runEvidencia(projeto, sub, args, { ...(v.arquivo ? { arquivo: v.arquivo } : {}) }, out);
      case 'pendencia':
        return runPendencia(
          projeto,
          sub,
          args,
          {
            ...(v.titulo ? { titulo: v.titulo } : {}),
            ...(v.tipo ? { tipo: v.tipo } : {}),
            ...(v.detalhe ? { detalhe: v.detalhe } : {}),
            ...(v.opcao ? { opcoes: v.opcao } : {}),
            ...(v.padrao ? { padrao: v.padrao } : {}),
            ...(v.area ? { area: v.area } : {}),
            ...(v.achado ? { achados: v.achado } : {}),
            ...(v.resposta ? { resposta: v.resposta } : {}),
            ...(v.nota ? { nota: v.nota } : {}),
            ...(v.todas ? { todas: true } : {}),
          },
          out,
        );
      case 'autorizar':
        return runAutorizar(projeto, sub, { ...(v.por ? { por: v.por } : {}), ...(v.nao ? { nao: true } : {}) }, out);
      case 'conta':
        return runConta(
          projeto,
          sub,
          args,
          {
            ...(v.email ? { email: v.email } : {}),
            ...(v.area ? { area: v.area } : {}),
            ...(v.ator ? { ator: v.ator } : {}),
            ...(v.onde ? { onde: v.onde } : {}),
            ...(v.nota ? { nota: v.nota } : {}),
            ...(v.como ? { como: v.como } : {}),
            ...(v.por ? { por: v.por } : {}),
            ...(v.motivo ? { motivo: v.motivo } : {}),
            ...(v.todas ? { todas: true } : {}),
          },
          out,
        );
      case 'conexao':
        return runConexao(projeto, sub, args, { ...(v.arquivo ? { arquivo: v.arquivo } : {}), ...(v.motivo ? { motivo: v.motivo } : {}), ...(v.por ? { por: v.por } : {}), ...(v.servico ? { servico: v.servico } : {}) }, out);
      case 'aprendi':
        return runAprendi(projeto, { ...(v.texto ? { texto: v.texto } : {}), ...(v.tipo ? { tipo: v.tipo } : {}) }, out);
      case 'situacao':
        if (sub !== undefined) throw new UsageError('use: situacao [--para-enviar] [--abrir [--sem-abrir]].');
        return runSituacao(projeto, { abrir: v.abrir === true, semAbrir: semAbrir(v['sem-abrir']), paraEnviar: v['para-enviar'] === true, abridor: abrirNoNavegador, versao: versao() }, out);
      case 'painel': {
        if (sub === 'servir') return runServir(projetoDe(projeto, { criarDados: true }), { versao: versao() });
        if (sub !== undefined) throw new UsageError('use: painel [--sem-abrir] (grava o painel e abre o arquivo) | painel --ao-vivo [--sem-abrir] (o painel ao vivo, para acompanhar uma inspeção).');
        // O painel é o arquivo. O servidor só sobe quando pedem "ao vivo".
        if (!v['ao-vivo']) return runSituacao(projeto, { abrir: true, semAbrir: semAbrir(v['sem-abrir']), abridor: abrirNoNavegador, versao: versao() }, out);
        const p = projetoDe(projeto, { criarDados: true });
        return runPainel(p, { foto: p.arquivos.situacao, semAbrir: semAbrir(v['sem-abrir']), versao: versao() }, out, err);
      }
      case 'atualizar':
        return runAtualizar(projeto, { versao: versao() }, out, err);
      case 'aviso':
        return runAviso(projeto, sub, out);
      case 'mudou':
        if (sub !== undefined) throw new UsageError('use: mudou [--desde <ref>].');
        return runMudou(projeto, { ...(v.desde !== undefined ? { desde: v.desde } : {}) }, out);
      default:
        err(`Comando desconhecido: ${comando}. Veja "ajuda".`);
        return SAIDA.uso;
    }
  } catch (e) {
    if (e instanceof UsageError || (e as { code?: string }).code?.startsWith('ERR_PARSE_ARGS')) {
      err(`Uso: ${(e as Error).message}`);
      return SAIDA.uso;
    }
    if (e instanceof RefusedError || e instanceof FindingError || e instanceof EvidenciaInvalida) {
      err(`Recusado: ${e.message}`);
      return SAIDA.recusado;
    }
    if (e instanceof ConfigError || e instanceof NegocioInvalido || e instanceof PartesInvalidas) {
      err(e.message);
      return SAIDA.configuracao;
    }
    if (e instanceof LockTimeoutError) {
      err(e.message);
      return SAIDA.erro;
    }
    err(`Erro: ${(e as Error).message}`);
    return SAIDA.erro;
  }
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const r = rodar(argv);
  if (typeof r === 'number') process.exitCode = r;
  else
    r.then(
      (codigo) => {
        process.exitCode = codigo;
        // O servidor que saiu não deixa nada pendurado; o `painel` que abriu o navegador também termina.
        if (argv[0] === 'painel' || argv[0] === 'situacao') process.exit(codigo);
      },
      (e: unknown) => {
        console.error(`Erro: ${(e as Error).message}`);
        process.exit(SAIDA.erro);
      },
    );
}
