#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs, type ParseArgsConfig } from 'node:util';
import { FindingError, loadInspections, registrarCorrecao, type TextoDoAchado } from './achados.ts';
import { idsDoCatalogo, lerCatalogo, type Catalogo } from './catalogo.ts';
import { aprendizadosDaRodada, CatalogoError } from './catalogo-do-projeto.ts';
import { avisosDoCatalogo, responderComCatalogo, runCatalogoAprender, runCatalogoLista, runCatalogoPropor, runCatalogoVer } from './comandos/catalogo.ts';
import { runAchadoMuda, runAchadoNovo, runAchadoSuspeita, runAchadoVer } from './comandos/achado.ts';
import { runAprovarLote, runAprovarVer } from './comandos/aprovar.ts';
import { runAgendaFim, runAgendaGatilho, runAgendaVer } from './comandos/agenda.ts';
import { runCanal } from './comandos/canal.ts';
import { runCenarioApagar, runCenarioConferir, runCenarioCriar } from './comandos/cenario.ts';
import { runConsertoBrief } from './comandos/brief.ts';
import { runConsertoProvar, runConsertoRefazer } from './comandos/conserto.ts';
import { runReteste } from './comandos/reteste.ts';
import { ARQUIVO_DA_DESCOBERTA, runDescobrir } from './comandos/descobrir.ts';
import { exigidosDaRodada, objetosTocados } from './cobertura.ts';
import type { Descoberta } from './descoberta.ts';
import { runPendenciaLista, runPendenciaNova, runPendenciaResolver } from './comandos/pendencia.ts';
import { runPerfilConferir, runPerfilVer } from './comandos/perfil.ts';
import { runFechar } from './comandos/fechar.ts';
import { runMapa } from './comandos/mapa.ts';
import { runAreasAprovar, runAreasComecar, runAreasFechar, runAreasGravar, runAreasJulgar, runAreasPistas, runAreasPropor, runAreasVer } from './comandos/areas.ts';
import { MapaInvalido } from './areas.ts';
import { runVarredura } from './comandos/varredura.ts';
import { descreverExclusivo, esperarExclusivo, exclusivoAtual, ExclusivoOcupado, pegarExclusivo, soltarExclusivo } from './exclusivo.ts';
import { runSituacao } from './comandos/situacao.ts';
import { abrirRaiz, AREA_DE_FORA, objetosDoReteste, runAmbiente, runRapidoAprovar, runRapidoLer, runRapidoPlano, runRapidoProvar, runRapidoPublico } from './comandos/rapido.ts';
import { parseBody, parseCampo, runReq, undoGitBashPath } from './comandos/req.ts';
import { runToken } from './comandos/token.ts';
import { runProducao } from './comandos/producao.ts';
import { runPistaAbrir, runPistaEsperar, runPistaFechar, runPistaLista } from './comandos/pista.ts';
import { conferirReserva, MAX_PISTA, parsePista, PistaNaoReservada } from './pista.ts';
import { runLabParar, runLabReteste, runLabSituacao, runLabSubir } from './comandos/laboratorio.ts';
import { UsageError } from './comandos/uso.ts';
import { abrirContexto, type Contexto } from './contexto.ts';
import { codigoNaBase, isMergedInto, revParse } from './git.ts';
import { carregarPerfil, temPerfil } from './perfil-projeto.ts';
import { SEM_LOGIN } from './perfil.ts';
import { NotLocalError, RefusedError } from './guard.ts';
import { PendenciaError } from './pendencias.ts';
import { ConfigError } from './projeto.ts';

/** A pasta do Ronda (a cópia instalada do plugin ou o repositório clonado). */
export const RONDA_DIR = join(import.meta.dirname, '..');

/**
 * Códigos de saída: 0 ok, 1 erro, 2 erro de uso, 3 recusado pela trava, 4 falta configuração, 6 rodada (ou prova
 * do conserto) recusada, 7 exclusivo de outra inspeção, 8 prova do conserto gravada mas nem todo conserto fechou,
 * 9 a rodada automática termina ali (nada mudou, ou o Supabase local não está de pé).
 */
export const SAIDA = { ok: 0, erro: 1, uso: 2, recusado: 3, configuracao: 4, rodadaRecusada: 6, ocupado: 7, consertoIncompleto: 8, semTrabalho: 9 } as const;

interface Pacote {
  name: string;
  version: string;
}

export function versao(): string {
  const pacote = JSON.parse(readFileSync(join(RONDA_DIR, 'package.json'), 'utf8')) as Pacote;
  return `${pacote.name} ${pacote.version}`;
}

const AJUDA = `Ronda: inspeção de segurança de projetos Supabase. O completo roda só no ambiente local; o rápido lê o
código e, com o sim da pessoa, faz leituras sem login no próprio projeto hospedado.

Uso: node src/cli.ts <comando> [--projeto <pasta>] [opções]

A pasta do projeto vem de --projeto ou é a pasta atual (o completo precisa do supabase/config.toml). As portas vêm do
config.toml, as chaves do "supabase status", e tudo o que o Ronda grava fica em <projeto>/.ronda/dados/.

Comandos:
  O QUE ESTÁ NO AR (todo /ronda começa aqui)
  producao [atualizar] | ver | descobrir
             descobre sozinho a branch de produção (workflows, config de deploy, a branch padrão do remoto; grava
             em .ronda/producao.json com a evidência), faz o git fetch dela e tira o código de <remoto>/<branch>
             para .ronda/dados/producao/codigo: a inspeção lê dali, nunca da pasta de trabalho. Diz se a
             produção andou e quais áreas ficaram desatualizadas. "descobrir" refaz a descoberta

  O MAPA POR ÁREAS, o primeiro passo (só o Node)
  areas propor [--url <endereço>]
             lê o repositório e grava o rascunho do mapa (.ronda/dados/areas/rascunho.json): uma área por
             módulo do app, com as tabelas, funções, Edges e buckets que ele chama, e o projeto inteiro
  areas gravar [--arquivo <json>]
             confere o rascunho ajustado pelo Claude (os nomes das telas que a pessoa reconhece) e grava o
             mapa, com a ordem sugerida pelo risco; a pessoa ainda precisa aprovar
  areas ver [--json] | aprovar --por <quem>
             o mapa em texto (as áreas, o que tem em cada uma, as pistas e o estado); o sim da pessoa
  areas comecar <área> --por <quem>
             o sim da pessoa para olhar AQUELA área: a inspeção vai área por área, nunca tudo de uma vez
  areas pistas <área> [--todas] [--json] | julgar <área> --arquivo <json> | fechar <área>
             as pistas da área; o julgamento do Claude lendo o código (cada pista vira vulnerabilidade
             confirmada pelo código, suspeita forte, ou é descartada com o motivo); com todas julgadas, a área fica
             "olhada pelo código"

  O modo RÁPIDO, o primeiro uso (só o Node: sem Docker e sem preparação)
  ambiente [--json]
             o que a máquina tem (Node, Docker, Supabase CLI, o Supabase local deste projeto) e qual modo
             roda: o RÁPIDO (só o Node) ou o COMPLETO (Docker e Supabase local). RONDA_SEM_DOCKER=1 força o rápido
  rapido ler [--url <endereço>] [--json]
             lê o repositório, sem banco e sem rede: acha o projeto hospedado (a URL e a chave PÚBLICA do
             .env do front ou do createClient) e as migrations, policies, funções, buckets e Edges, e tira as
             SUSPEITAS, cada uma com a classe do catálogo, o motivo e como provar
  rapido plano [--teto N] [--area <área>]
             o que a leitura sem login vai fazer: "vou fazer N leituras sem login em <host>" (GET em tabelas,
             views e funções STABLE ou IMMUTABLE, listagem de buckets; até 30 por rodada)
  rapido aprovar --por <quem> [--teto N]
             grava o sim da pessoa para aquele host, com a data (.ronda/dados/rapido/aprovacao.json)
  rapido provar [--url <endereço>] [--area <área>]
             a leitura sem login, pela trava de fora (um host só, só leitura, só a chave pública, sem
             rajada). O que leu o que não devia vira achado "provado de fora"; a evidência guarda só a
             contagem, as colunas e uma amostra mascarada
  rapido reteste [F-NNN ...]
             a mesma leitura, só dos achados provados de fora: fecha o que agora é recusado
  rapido publico <objeto> --motivo <por quê> --por <quem>
             a pessoa diz que um objeto é público de propósito: vai para o perfil (.ronda/publico.json)

  O modo COMPLETO (Docker e o Supabase local do projeto)
  descobrir [--json]
             os fatos do projeto para o perfil (só leitura): config.toml, tabelas, chaves, policies,
             funções, buckets, Edges e as pastas do app. Grava .ronda/dados/descoberta.json
  perfil conferir|ver
             o perfil do projeto (.ronda/perfil.json e PERFIL.md): a forma, a coerência com o cenário
             e os nomes no banco local; "ver" mostra o perfil em texto para aprovar
  cenario criar|conferir|apagar
             o cenário que o perfil declara (.ronda/cenario.json): contas de teste e canários.
             "conferir" é o controle positivo: cada dona lê o próprio canário pela API (e, com o
             perfil, confere o perfil também)
  mapa [--area <área>] [--json]
             o que cada área do perfil expõe, por risco (tabelas, policies, funções, grants, Edges,
             buckets), com os sinais e as classes do catálogo que valem olhar; sem --area, todas, o
             que nenhuma área cobre e as classes do projeto inteiro. Triagem, nunca veredito
  varredura --area <área> | --sem-area | --sem-login [--como <conta>]...
             a listagem em massa, só por GET: a leitura cruzada (a dona da empresa A como controle;
             sem login, a empresa B e o papel externo da A como atacantes) ou o anon no projeto
             inteiro. Saem CANDIDATOS, que o Claude prova pelo req
  pista abrir --para <o quê> [--area <área>[,<área>]] [--pista N] | lista | esperar [--max-min N] | fechar <N>
             as pistas: o cenário do perfil montado de novo (de 2 a 9) para uma inspeção que corre ao
             mesmo tempo que outras, com empresas, contas e canários próprios (o marcador {{pista}} do
             cenário). "abrir" reserva a menor livre com as áreas dela, monta e confere; "fechar" apaga
             só o que é dela; "lista" diz quem está em cada uma e quantas a máquina aguenta; "esperar"
             segura até cada pista aberta ter o relatório dela (até 9 min por chamada)
  exclusivo pegar --para <o quê> [--minutos N] [--pista N] | soltar [--pista N] | ver
             a janela do que é do projeto inteiro (a configuração do Auth, a escrita que muda o estado
             de todos, o lote): enquanto uma pista está com ela, os comandos das outras esperam (até
             90 s, depois saem 7). O req --repetir a pega sozinho. Vence em 60 minutos
  req --area <área> --como <conta|sem-login|nova> <MÉTODO> <caminho>
      [--body <json>] [--body-arquivo <arquivo>] [--arquivo <arquivo>] [--header "Nome: valor"]...
      [--campo nome=valor | --campo nome=@arquivo]... [--autorizacao <nome>]
      [--rotulo <texto>] [--sessao-nova] [--repetir N [--paralelo]]
             manda uma requisição à API local e grava a evidência (sem token nenhum).
             O caminho aceita as marcas do cenário: /rest/v1/tarefas?id=eq.{{tarefa_a}}; no --repetir,
             {{n}} (o número do envio) e {{email_novo}} mudam a cada envio. --campo monta um formulário
             multipart; --autorizacao manda o Authorization próprio que o cenário declara (com
             --como sem-login). Alvo que fala com serviço de fora: um envio passa com aviso, o lote só
             com a aprovação do dia
  aprovar lote <alvo> --vezes N --por <quem aprovou> [--motivo <texto>] | aprovar ver
             grava o sim da pessoa para o lote do req num alvo que fala com fora (só hoje, até N
             envios) e resolve a pendência do lote daquele alvo
  canal --area <área> --como <conta>... (--tabela <tabela> [--filtro <col>=eq.<valor>] [--evento INSERT|UPDATE|DELETE|*]
        | --topico <nome> [--privado]) [--segundos N] [--rotulo <texto>] [--header "Nome: valor"]...
        [--provocar-como <conta> (<MÉTODO> <caminho> [--body <json>] [--provocar-header "N: v"]... | --presenca <json>)]
             o req do Realtime: abre o WebSocket local como cada conta de --como (repita: a dona e o
             atacante ouvem juntos), assina a tabela publicada ou o tópico, escuta a janela e grava uma
             evidência por conta. A provocação (a escrita da dona pelo req, o envio de broadcast, ou a
             entrada na sala) acontece no meio da janela; o controle é a dona recebendo o próprio evento
  achado novo --area <área> --alvo <objeto> --atacante <conta|sem-login> --perigo <critico|alto|medio|baixo> --nota <texto>
             [--titulo <texto>] [--descricao <texto>] [--risco <texto>] [--corrigir <texto>] [--causa <texto>] [--objeto <texto>]...
  achado suspeita --alvo <objeto> --perigo <critico|alto|medio|baixo> --nota <o que o código mostra>
                  [--motivo <por que não comprovou>] [--area <área>] [--atacante <conta|sem-login>] [--titulo ...]...
             a suspeita forte: a vulnerabilidade que o código mostra e que não pôde ser comprovada (sem
             --motivo: o Claude bloqueou a comprovação). Vale sem o perfil (área de-fora, sem login); a
             comprovação que vier depois a sobe de nível
  achado muda F-NNN --nota <texto> [--estado aberto|aceito] [--motivo <texto>] [--perigo ...] [--alvo ...] [--atacante ...]
             [--titulo ...] [--descricao ...] [--risco ...] [--corrigir ...] [--causa ...] [--objeto ...]...
             o título, a descrição, o risco e como corrigir são a camada do painel para quem não é técnico;
             a causa e os objetos, a camada técnica
  achado correcao F-NNN [--commit <commit>]
             o commit da correção feita no código (sem --commit, o atual da pasta). O estado não muda: o painel
             diz "corrigida no código, aguardando publicação" até o commit chegar à branch de produção
  achado ver [F-NNN]
             o registro dos achados, com trava entre processos
  fechar --area <área> [--dia AAAA-MM-DD] [--reteste]
             confere a forma da rodada (_rodada.json e relatório), grava o registro e faz o reteste; com
             --reteste, a rodada é o rascunho do "reteste" (_reteste.json). O achado aberto só fecha se o
             código testado já está na base do conserto
  reteste [F-NNN ...] [--sem-regressao]
             depois de um conserto feito fora do Ronda (um card, outra sessão, uma PR): refaz o controle, o
             ataque e o desfazer de cada achado (sem F-NNN, os abertos) e as provas protegido de hoje, e
             escreve o rascunho .ronda/dados/evidencias/<área>/<dia>/_reteste.json para o Claude julgar
  conserto refazer [F-NNN ...]
             depois do conserto aplicado no Supabase local e commitado: refaz o controle, o ataque e o
             desfazer de cada achado (sem F-NNN, todos os abertos) e toda prova protegido que existia,
             e escreve o rascunho da prova (.ronda/dados/consertos/<dia>/_conserto.json) para o
             Claude julgar
  conserto brief [F-NNN ...] [--causa]
             o brief de conserto: um texto para colar numa sessão do Claude Code que não conhece o Ronda,
             com o furo, onde está, a prova, quem precisa continuar conseguindo, o conserto do catálogo, as
             regras da casa e o comando que confere no fim. Sem F-NNN, os abertos; --causa junta os da
             mesma causa. Grava em .ronda/dados/briefs/ e imprime
  conserto provar [--dia AAAA-MM-DD]
             confere a prova julgada e o código do conserto (migration nova, commitada, aplicada, numa
             branch que não é a base) e marca como corrigido o que fechou, com o antes e o depois
  catalogo lista [--json] | ver <classe>
             o catálogo nas duas camadas: o do Ronda (fixo) e o do projeto (.ronda/catalogo/, versionado
             com o projeto): as classes, os aprendizados, as propostas e os tipos de furo fora do catálogo
  catalogo propor --id <classe> --arquivo <página.md> --achado F-NNN... --por-que <texto>
                  [--kind <tipo>] [--area <área>] [--substitui P-NNN]
             classe nova só com prova (um vazou numa rodada fechada, que nenhuma classe cobre): confere a
             página e a deixa na caixa de pendências (aprovar, ajustar, recusar). Nada é gravado no
             catálogo do projeto sem a pessoa aprovar
  catalogo aprender --classe <classe> --area <área> --caso <texto> --onde <texto> --muda <texto>
             o que a rodada ensinou sobre uma classe que já existe: uma linha datada no anexo dela em
             .ronda/catalogo/<classe>.aprendizado.md (o relatório da rodada cita)
  situacao [--abrir]
             a página da situação (.ronda/dados/situacao.html): a caixa de pendências no topo, estou
             seguro?, o placar por área, os achados abertos com o conserto, os fechados e as evidências
  agenda gatilho [--so-olhar] [--json] | fim --resumo <texto> [--parou <motivo>] | ver
             a rodada automática (nível 4): o gatilho só abre a rodada se algo mudou desde a última (o
             commit, as migrations, o config.toml, um conserto na base, uma resposta na caixa) e diz as
             áreas para olhar; sem mudança, sai 9 em segundos. "fim" guarda o que a rodada viu; "ver"
             mostra a agenda do perfil e como registrá-la (app Claude, /loop ou o agendador do sistema)
  pendencia nova --titulo <pergunta> [--tipo decisao|duvida|revisar|aviso] [--detalhe <texto>]
                 [--opcao <texto>]... [--padrao <o que a rodada faz sem resposta>] [--area <área>]
                 [--achado F-NNN]... [--onde <branch ou PR>] [--origem <quem deixou>]
  pendencia lista [--todas] [--json] | responder P-NNN --resposta <texto ou nº da opção>
  pendencia resolver P-NNN --nota <o que a rodada fez>
             a caixa de pendências: a rodada guarda a dúvida e segue; a pessoa responde quando puder; a
             rodada seguinte lê a resposta, age e resolve
  token      as chaves e os logins do cenário, para refazer os curls das evidências (eval)
  lab subir [--commit <commit|tag|branch>] | situacao | parar
             o laboratório do ar: um 2º Supabase local com o CÓDIGO do commit que está no ar (o perfil
             diz qual: branch, tag ou comando), em portas e project_id próprios, com o cenário de teste
             (nunca os dados do ar). "parar" derruba só ele e apaga a cópia
  lab reteste [F-NNN ...]
             refaz contra o ar a prova de cada achado e escreve o rascunho da rodada do ar para o
             Claude julgar; "fechar --lab" grava o "no ar" de cada achado

  --lab      em descobrir, mapa, varredura, req, canal, cenario, token, exclusivo, pista, achado e fechar:
             fala com o laboratório do ar em vez do Supabase de desenvolvimento
  --pista N  em req, canal, varredura, token, cenario, exclusivo e fechar: usa as contas, as marcas e os
             canários da pista N (aberta com "pista abrir"); sem ela, a 1, o cenário de sempre
  versao     mostra a versão instalada
  ajuda      esta mensagem

O perfil nasce com o "iniciar" da skill do Ronda (descobrir, perguntas, cenário, conferir).
A inspeção completa segue o roteiro da skill (skills/ronda/INSPECIONAR.md): mapa, varredura, req, achado, fechar e o
que a rodada ensinou ao catálogo do projeto (catalogo aprender, catalogo propor); o projeto inteiro abre uma pista
por área e inspeciona as áreas ao mesmo tempo, uma por subagente.
O conserto segue skills/ronda/CONSERTAR.md: conserto refazer, o julgamento, conserto provar; ou, quando outra
sessão conserta: conserto brief, e na volta reteste, o julgamento, fechar --reteste.
O laboratório do ar segue skills/ronda/LABORATORIO.md: lab subir, inspeção com --lab, fechar --lab, lab parar.
A rodada automática (nível 4) segue skills/ronda/AUTOMATICO.md: agenda gatilho, o que mudou, agenda fim.`;

/** O catálogo nas duas camadas: o do Ronda e o do projeto (sempre o do desenvolvimento, também com --lab). */
function catalogoDe(ctx: Contexto): Catalogo {
  return lerCatalogo(join(RONDA_DIR, 'catalogo'), (ctx.lab?.dev ?? ctx.projeto).rondaDir);
}

const PROJETO = { projeto: { type: 'string' }, lab: { type: 'boolean' }, pista: { type: 'string' } } as const;

function opcoes<T extends NonNullable<ParseArgsConfig['options']>>(args: string[], options: T) {
  try {
    return parseArgs({ args, options: { ...PROJETO, ...options }, allowPositionals: true, strict: true });
  } catch (err) {
    throw new UsageError((err as Error).message);
  }
}

function exige(valor: string | undefined, nome: string): string {
  if (valor === undefined || !valor.trim()) throw new UsageError(`falta --${nome}.`);
  return valor;
}

/** O número do --pista (sem ele, a 1). */
function pistaDe(values: { pista?: string }): number {
  if (values.pista === undefined) return 1;
  const n = parsePista(values.pista);
  if (n === undefined) throw new UsageError(`--pista "${values.pista}": a pista vai de 1 a ${MAX_PISTA}.`);
  return n;
}

/**
 * O contexto do comando: o desenvolvimento, ou o laboratório do ar com --lab; na pista do --pista. A pista de 2
 * a 9 tem de estar aberta (pista abrir) e, com a área do comando, ser daquela área: recusa antes de mandar nada.
 */
function contexto(values: { projeto?: string; lab?: boolean; pista?: string }, area?: string): Contexto {
  const ctx = abrirContexto(values.projeto, undefined, { lab: values.lab === true, pista: pistaDe(values) });
  conferirReserva(ctx.projeto.dadosDir, ctx.pista, area);
  return ctx;
}

/** O comando é da pista 1 só (o cenário de sempre): --pista é recusado em vez de ignorado. */
function semPista(values: { pista?: string }, comando: string, porque: string): void {
  if (values.pista !== undefined && pistaDe(values) !== 1) throw new UsageError(`${comando} não tem --pista: ${porque}`);
}

/** O comando não fala com o laboratório: --lab é recusado em vez de ignorado. */
function semLab(values: { lab?: boolean }, comando: string, porque: string): void {
  if (values.lab) throw new UsageError(`${comando} não tem --lab: ${porque}`);
}

/** O texto do painel que veio nas opções do achado (undefined se nenhuma veio). */
function textoDoAchado(v: { titulo?: string; descricao?: string; risco?: string; corrigir?: string; causa?: string; objeto?: string[] }): TextoDoAchado | undefined {
  const t: TextoDoAchado = {
    ...(v.titulo ? { titulo: v.titulo } : {}),
    ...(v.descricao ? { descricao: v.descricao } : {}),
    ...(v.risco ? { risco: v.risco } : {}),
    ...(v.corrigir ? { corrigir: v.corrigir } : {}),
    ...(v.causa ? { causa: v.causa } : {}),
    ...(v.objeto?.length ? { objetos: v.objeto } : {}),
  };
  return Object.keys(t).length ? t : undefined;
}

function stateFiles(ctx: Contexto) {
  return { findings: ctx.dirs.achados, inspections: ctx.dirs.inspecoes, locks: ctx.dirs.travas };
}

async function executar(args: string[], escrever: (texto: string) => void): Promise<number> {
  const [comando, ...resto] = args;
  switch (comando) {
    case 'versao':
    case '--version':
      escrever(versao());
      return SAIDA.ok;
    case undefined:
    case 'ajuda':
    case '--help':
      escrever(AJUDA);
      return SAIDA.ok;
    case 'descobrir': {
      const { values } = opcoes(resto, { json: { type: 'boolean' } });
      return runDescobrir(contexto(values), versao(), { json: values.json === true }, escrever);
    }
    case 'perfil': {
      const { values, positionals } = opcoes(resto, {});
      semLab(values, 'perfil', 'o perfil é um só, o do projeto.');
      const ctx = abrirContexto(values.projeto);
      if (positionals[0] === 'conferir') return runPerfilConferir(ctx, escrever);
      if (positionals[0] === 'ver') return runPerfilVer(ctx, escrever);
      throw new UsageError('use: perfil conferir | perfil ver.');
    }
    case 'cenario': {
      const { values, positionals } = opcoes(resto, {});
      const ctx = contexto(values);
      await esperarExclusivo(ctx.projeto.dadosDir, ctx.pista);
      if (positionals[0] === 'criar') return runCenarioCriar(ctx, escrever);
      if (positionals[0] === 'conferir') return runCenarioConferir(ctx, escrever);
      if (positionals[0] === 'apagar') return runCenarioApagar(ctx, escrever);
      throw new UsageError('use: cenario criar | cenario conferir | cenario apagar.');
    }
    case 'req': {
      const { values, positionals } = opcoes(resto, {
        area: { type: 'string' },
        como: { type: 'string' },
        body: { type: 'string' },
        'body-arquivo': { type: 'string' },
        arquivo: { type: 'string' },
        header: { type: 'string', multiple: true },
        rotulo: { type: 'string' },
        'sessao-nova': { type: 'boolean' },
        repetir: { type: 'string' },
        paralelo: { type: 'boolean' },
        campo: { type: 'string', multiple: true },
        autorizacao: { type: 'string' },
      });
      if (positionals.length !== 2) throw new UsageError('use: req --area <área> --como <conta> <MÉTODO> <caminho>.');
      if ([values.body, values['body-arquivo'], values.arquivo].filter((v) => v !== undefined).length > 1) {
        throw new UsageError('use só um de --body, --body-arquivo e --arquivo.');
      }
      const body =
        values['body-arquivo'] !== undefined
          ? parseBody(readFileSync(values['body-arquivo'], 'utf8'), values['body-arquivo'])
          : parseBody(values.body);
      const ctx = contexto(values, exige(values.area, 'area'));
      return runReq(
        ctx,
        {
          area: exige(values.area, 'area'),
          como: exige(values.como, 'como'),
          method: positionals[0]!,
          path: undoGitBashPath(positionals[1]!),
          ...(body !== undefined ? { body } : {}),
          ...(values.arquivo !== undefined ? { arquivo: { caminho: values.arquivo, dados: readFileSync(values.arquivo) } } : {}),
          ...(values.header ? { headers: values.header } : {}),
          ...(values.rotulo ? { rotulo: values.rotulo } : {}),
          ...(values['sessao-nova'] ? { sessaoNova: true } : {}),
          ...(values.repetir !== undefined ? { repetir: Number(values.repetir) } : {}),
          ...(values.paralelo ? { paralelo: true } : {}),
          ...(values.campo ? { campos: values.campo.map((c) => parseCampo(c, (caminho) => readFileSync(caminho))) } : {}),
          ...(values.autorizacao !== undefined ? { autorizacao: values.autorizacao } : {}),
        },
        escrever,
      );
    }
    case 'aprovar': {
      const { values, positionals } = opcoes(resto, { vezes: { type: 'string' }, por: { type: 'string' }, motivo: { type: 'string' } });
      semLab(values, 'aprovar', 'a aprovação do lote é uma só, do projeto, e vale também no laboratório.');
      const ctx = abrirContexto(values.projeto);
      if (positionals[0] === 'lote' && positionals.length === 2) {
        return runAprovarLote(ctx, positionals[1]!, { vezes: Number(exige(values.vezes, 'vezes')), por: exige(values.por, 'por'), ...(values.motivo ? { motivo: values.motivo } : {}) }, escrever);
      }
      if (positionals[0] === 'ver') return runAprovarVer(ctx, escrever);
      throw new UsageError('use: aprovar lote <alvo> --vezes N --por "<quem aprovou>" [--motivo <texto>] | aprovar ver.');
    }
    case 'canal': {
      const { values, positionals } = opcoes(resto, {
        area: { type: 'string' },
        como: { type: 'string', multiple: true },
        tabela: { type: 'string' },
        filtro: { type: 'string' },
        evento: { type: 'string' },
        topico: { type: 'string' },
        privado: { type: 'boolean' },
        segundos: { type: 'string' },
        rotulo: { type: 'string' },
        header: { type: 'string', multiple: true },
        'provocar-como': { type: 'string' },
        'provocar-header': { type: 'string', multiple: true },
        body: { type: 'string' },
        'body-arquivo': { type: 'string' },
        presenca: { type: 'string' },
      });
      if (positionals.length !== 0 && positionals.length !== 2) throw new UsageError('a provocação pelo req é <MÉTODO> <caminho> (os dois), depois das opções.');
      const temReq = positionals.length === 2;
      const provoca = values['provocar-como'];
      if ((temReq || values.presenca !== undefined) && provoca === undefined) throw new UsageError('a provocação precisa de --provocar-como <conta> (quem escreve, ou quem entra na sala).');
      if (provoca !== undefined && !temReq && values.presenca === undefined) throw new UsageError('--provocar-como sem provocação: passe <MÉTODO> <caminho> (o req) ou --presenca <json>.');
      if (!temReq && (values.body !== undefined || values['body-arquivo'] !== undefined || values['provocar-header'] !== undefined)) {
        throw new UsageError('--body, --body-arquivo e --provocar-header são da provocação pelo req (<MÉTODO> <caminho>).');
      }
      if (values.body !== undefined && values['body-arquivo'] !== undefined) throw new UsageError('use só um de --body e --body-arquivo.');
      const body =
        values['body-arquivo'] !== undefined ? parseBody(readFileSync(values['body-arquivo'], 'utf8'), values['body-arquivo']) : parseBody(values.body);
      const presenca = values.presenca !== undefined ? parseBody(values.presenca, '--presenca') : undefined;
      const segundos = values.segundos === undefined ? undefined : Number(values.segundos);
      return runCanal(
        contexto(values, values.area),
        {
          area: exige(values.area, 'area'),
          como: values.como ?? [],
          ...(values.tabela !== undefined ? { tabela: values.tabela } : {}),
          ...(values.filtro !== undefined ? { filtro: values.filtro } : {}),
          ...(values.evento !== undefined ? { evento: values.evento } : {}),
          ...(values.topico !== undefined ? { topico: values.topico } : {}),
          ...(values.privado ? { privado: true } : {}),
          ...(segundos !== undefined ? { segundos } : {}),
          ...(values.rotulo ? { rotulo: values.rotulo } : {}),
          ...(values.header ? { headers: values.header } : {}),
          ...(provoca !== undefined
            ? {
                provocar: {
                  como: provoca,
                  ...(temReq ? { method: positionals[0]!, path: undoGitBashPath(positionals[1]!) } : {}),
                  ...(body !== undefined ? { body } : {}),
                  ...(values['provocar-header'] ? { headers: values['provocar-header'] } : {}),
                  ...(presenca !== undefined ? { presenca } : {}),
                },
              }
            : {}),
        },
        escrever,
      );
    }
    case 'achado': {
      const { values, positionals } = opcoes(resto, {
        area: { type: 'string' },
        alvo: { type: 'string' },
        atacante: { type: 'string' },
        perigo: { type: 'string' },
        nota: { type: 'string' },
        estado: { type: 'string' },
        motivo: { type: 'string' },
        titulo: { type: 'string' },
        descricao: { type: 'string' },
        risco: { type: 'string' },
        corrigir: { type: 'string' },
        causa: { type: 'string' },
        objeto: { type: 'string', multiple: true },
        commit: { type: 'string' },
      });
      const [sub, id] = positionals;
      const texto = textoDoAchado(values);
      // A suspeita forte, o muda e o ver valem também no modo rápido: sem o supabase/config.toml, os achados ficam na
      // pasta .ronda; sem o cenário, qualquer apelido serve de atacante (não há contas para conferir).
      const comSupabase = existsSync(join(values.projeto ?? '.', 'supabase', 'config.toml'));
      const ctx = comSupabase ? contexto(values) : undefined;
      const raiz = ctx ? undefined : abrirRaiz(values.projeto);
      const files = ctx ? stateFiles(ctx) : { findings: join(raiz!.dadosDir, 'achados.json'), inspections: join(raiz!.dadosDir, 'inspecoes'), locks: join(raiz!.dadosDir, 'travas') };
      const contasSeHouver = (): string[] | undefined => {
        if (!ctx) return undefined;
        try {
          return Object.keys(ctx.cenario().contas);
        } catch (err) {
          if (err instanceof ConfigError) return undefined;
          throw err;
        }
      };
      if (sub === 'suspeita') {
        return runAchadoSuspeita(
          {
            area: values.area ?? AREA_DE_FORA,
            target: exige(values.alvo, 'alvo'),
            attacker: values.atacante ?? SEM_LOGIN,
            danger: exige(values.perigo, 'perigo'),
            note: exige(values.nota, 'nota'),
            ...(values.motivo ? { motivo: values.motivo } : {}),
            ...(texto ? { texto } : {}),
          },
          files,
          contasSeHouver(),
          escrever,
        );
      }
      if (sub === 'ver') return runAchadoVer(id, files, escrever);
      if (sub === 'correcao') {
        if (!id || !/^F-\d{3,}$/.test(id)) throw new UsageError('use: achado correcao F-NNN [--commit <commit>] (sem --commit, o commit atual da pasta).');
        const repo = ctx ? ctx.projeto.raiz : raiz!.raiz;
        const commit = revParse(repo, values.commit ?? 'HEAD');
        if (!commit) throw new UsageError(`não achei o commit ${values.commit ?? 'HEAD'} no git do projeto: a correção precisa estar commitada.`);
        const f = registrarCorrecao(id, commit, files);
        escrever(`${f.id}: correção registrada no commit ${commit.slice(0, 7)}. O painel a mostra como "corrigida no código, aguardando publicação" até ela chegar à branch de produção; depois, "corrigida".${f.nivel === 'provado de fora' ? ` Publicada, o reteste sem login confirma: rapido reteste ${f.id}.` : ''}`);
        return SAIDA.ok;
      }
      if (sub === 'muda') {
        if (!id || !/^F-\d{3,}$/.test(id)) throw new UsageError('use: achado muda F-NNN --nota <texto> [...].');
        return runAchadoMuda(
          {
            id,
            note: exige(values.nota, 'nota'),
            ...(values.estado !== undefined ? { status: values.estado } : {}),
            ...(values.motivo !== undefined ? { reason: values.motivo } : {}),
            ...(values.perigo !== undefined ? { danger: values.perigo } : {}),
            ...(values.alvo !== undefined ? { target: values.alvo } : {}),
            ...(values.atacante !== undefined ? { attacker: values.atacante } : {}),
            ...(texto ? { texto } : {}),
          },
          files,
          contasSeHouver(),
          escrever,
        );
      }
      if (sub === 'novo') {
        if (!ctx) throw new UsageError('achado novo é do modo completo (precisa do supabase/config.toml e do cenário); no modo rápido, a suspeita forte é achado suspeita.');
        const contas = Object.keys(ctx.cenario().contas);
        return runAchadoNovo(
          {
            area: exige(values.area, 'area'),
            target: exige(values.alvo, 'alvo'),
            attacker: exige(values.atacante, 'atacante'),
            danger: exige(values.perigo, 'perigo'),
            note: exige(values.nota, 'nota'),
            ...(texto ? { texto } : {}),
          },
          stateFiles(ctx),
          contas,
          escrever,
        );
      }
      throw new UsageError('use: achado novo | achado suspeita | achado muda F-NNN | achado correcao F-NNN [--commit <commit>] | achado ver [F-NNN].');
    }
    case 'fechar': {
      const { values } = opcoes(resto, { area: { type: 'string' }, dia: { type: 'string' }, reteste: { type: 'boolean' } });
      const ctx = contexto(values, exige(values.area, 'area'));
      const cenario = ctx.cenario();
      // O reteste só fecha o corrigido cujo conserto já entrou na base do perfil, e o aberto quando o código
      // testado é o da base. Contra o ar, o reteste vai para o "no ar" do achado e o estado do código não muda.
      const conserto = !ctx.lab && temPerfil(ctx.projeto) ? carregarPerfil(ctx.projeto).conserto : undefined;
      const base = conserto?.base;
      const naBase = conserto ? codigoNaBase(ctx.projeto.raiz, conserto.base, [conserto.migrations, 'supabase/functions']) : undefined;
      const catalogo = catalogoDe(ctx);
      const saida = runFechar(
        {
          area: exige(values.area, 'area'),
          ...(values.dia ? { day: values.dia } : {}),
          classIds: idsDoCatalogo(catalogo),
          projectCatalog: {
            classes: catalogo.classes.filter((c) => c.camada === 'projeto').map((c) => ({ id: c.id, ...(c.frente.aprovada ? { approved: c.frente.aprovada } : {}) })),
            learned: (day, area) => aprendizadosDaRodada(catalogo, day, area, loadInspections(ctx.dirs.inspecoes)),
          },
          contas: Object.keys(cenario.contas),
          vitima: cenario.vitima,
          evidenceRoot: ctx.dirs.evidencias,
          reportsDir: ctx.dirs.relatorios,
          files: stateFiles(ctx),
          ...(ctx.lab ? { live: { commit: ctx.lab.estado.curto } } : { repo: ctx.projeto.raiz }),
          ...(ctx.pista !== 1 ? { pista: ctx.pista } : {}),
          ...(base ? { merged: (commit: string) => isMergedInto(ctx.projeto.raiz, commit, base) !== false } : {}),
          ...(naBase !== undefined ? { headInBase: naBase } : {}),
          ...(values.reteste ? { retest: true } : {}),
          objetos: () => {
            // A cobertura por objeto pede o perfil e a descoberta gravada; sem os dois, a rodada não confere objeto.
            const arquivo = join(ctx.projeto.dadosDir, ARQUIVO_DA_DESCOBERTA);
            if (ctx.lab || !temPerfil(ctx.projeto) || !existsSync(arquivo)) return undefined;
            const exigidos = exigidosDaRodada(exige(values.area, 'area'), JSON.parse(readFileSync(arquivo, 'utf8')) as Descoberta, carregarPerfil(ctx.projeto));
            return exigidos ? { exigidos, tocados: objetosTocados(ctx.dirs.evidencias) } : undefined;
          },
        },
        escrever,
        escrever,
      );
      // O mesmo tipo de furo provado em duas áreas sem proposta: a proposta automática de classe.
      if (saida === SAIDA.ok) for (const l of avisosDoCatalogo(catalogo, ctx)) escrever(l);
      return saida;
    }
    case 'catalogo': {
      const { values, positionals } = opcoes(resto, {
        json: { type: 'boolean' },
        id: { type: 'string' },
        arquivo: { type: 'string' },
        achado: { type: 'string', multiple: true },
        'por-que': { type: 'string' },
        kind: { type: 'string' },
        area: { type: 'string' },
        origem: { type: 'string' },
        substitui: { type: 'string' },
        classe: { type: 'string' },
        caso: { type: 'string' },
        onde: { type: 'string' },
        muda: { type: 'string' },
      });
      const [sub, id] = positionals;
      const ctx = contexto(values);
      const pluginDir = join(RONDA_DIR, 'catalogo');
      if (sub === 'lista') return runCatalogoLista(ctx, pluginDir, { json: values.json === true }, escrever, ctx.lab?.dev);
      if (sub === 'ver' && id) return runCatalogoVer(ctx, pluginDir, id, escrever, ctx.lab?.dev);
      if (sub === 'propor' || sub === 'aprender') semLab(values, `catalogo ${sub}`, 'o catálogo do projeto aprende das rodadas do desenvolvimento.');
      if (sub === 'propor') {
        return runCatalogoPropor(
          ctx,
          pluginDir,
          {
            id: exige(values.id, 'id'),
            arquivo: exige(values.arquivo, 'arquivo'),
            achados: values.achado ?? [],
            porQue: exige(values['por-que'], 'por-que'),
            ...(values.kind ? { kind: values.kind } : {}),
            ...(values.area ? { area: values.area } : {}),
            ...(values.origem ? { origem: values.origem } : {}),
            ...(values.substitui ? { substitui: values.substitui } : {}),
          },
          escrever,
        );
      }
      if (sub === 'aprender') {
        return runCatalogoAprender(
          ctx,
          pluginDir,
          { classe: exige(values.classe, 'classe'), area: exige(values.area, 'area'), caso: exige(values.caso, 'caso'), onde: exige(values.onde, 'onde'), muda: exige(values.muda, 'muda') },
          escrever,
        );
      }
      throw new UsageError('use: catalogo lista [--json] | catalogo ver <classe> | catalogo propor --id ... --arquivo ... --achado F-NNN --por-que ... | catalogo aprender --classe ... --area ... --caso ... --onde ... --muda ...');
    }
    case 'conserto': {
      const { values, positionals } = opcoes(resto, { dia: { type: 'string' }, causa: { type: 'boolean' } });
      const [sub, ...ids] = positionals;
      if (values.causa && sub !== 'brief') throw new UsageError('--causa é do conserto brief.');
      semLab(values, 'conserto', 'o conserto se aplica e se prova no Supabase de desenvolvimento; o ar se confere com "lab reteste" e "fechar --lab".');
      semPista(values, 'conserto', 'o conserto muda o banco de todas as pistas e se prova na pista 1, o cenário de sempre (a prova de outra pista é refeita com os valores da 1).');
      const ctx = abrirContexto(values.projeto);
      if (sub === 'refazer') {
        if (values.dia !== undefined) throw new UsageError('o refazer é sempre de hoje; --dia é do provar.');
        return runConsertoRefazer(ctx, ids, {}, escrever);
      }
      if (sub === 'brief') {
        if (values.dia !== undefined) throw new UsageError('o brief é de hoje; --dia é do provar.');
        return runConsertoBrief(ctx, ids, { causa: values.causa === true, catalogo: join(RONDA_DIR, 'catalogo'), cli: join(RONDA_DIR, 'src', 'cli.ts') }, escrever);
      }
      if (sub === 'provar') {
        if (ids.length) throw new UsageError('use: conserto provar [--dia AAAA-MM-DD] (os achados estão no rascunho).');
        return runConsertoProvar(ctx, { ...(values.dia ? { dia: values.dia } : {}) }, {}, escrever, escrever);
      }
      throw new UsageError('use: conserto refazer [F-NNN ...] | conserto provar [--dia AAAA-MM-DD] | conserto brief [F-NNN ...] [--causa].');
    }
    case 'reteste': {
      const { values, positionals } = opcoes(resto, { 'sem-regressao': { type: 'boolean' } });
      semLab(values, 'reteste', 'contra o ar, o reteste é o "lab reteste".');
      semPista(values, 'reteste', 'o conserto muda o banco de todas as pistas e o reteste refaz na pista 1, o cenário de sempre (a prova de outra pista é refeita com os valores da 1).');
      const ctx = abrirContexto(values.projeto);
      return runReteste(ctx, positionals, { classIds: idsDoCatalogo(catalogoDe(ctx)), semRegressao: values['sem-regressao'] === true }, escrever);
    }
    case 'mapa': {
      const { values } = opcoes(resto, { area: { type: 'string' }, json: { type: 'boolean' } });
      return runMapa(contexto(values), versao(), { ...(values.area ? { area: values.area } : {}), json: values.json === true, catalogo: join(RONDA_DIR, 'catalogo') }, escrever);
    }
    case 'varredura': {
      const { values } = opcoes(resto, { area: { type: 'string' }, 'sem-area': { type: 'boolean' }, 'sem-login': { type: 'boolean' }, como: { type: 'string', multiple: true } });
      const ctx = contexto(values, values.area);
      await esperarExclusivo(ctx.projeto.dadosDir, ctx.pista);
      return runVarredura(
        ctx,
        versao(),
        { ...(values.area !== undefined ? { area: values.area } : {}), semArea: values['sem-area'] === true, semLogin: values['sem-login'] === true, ...(values.como ? { como: values.como } : {}) },
        escrever,
      );
    }
    case 'exclusivo': {
      const { values, positionals } = opcoes(resto, { para: { type: 'string' }, minutos: { type: 'string' } });
      const ctx = contexto(values);
      if (positionals[0] === 'pegar') {
        const minutos = values.minutos === undefined ? undefined : Number(values.minutos);
        if (minutos !== undefined && (!Number.isInteger(minutos) || minutos < 1 || minutos > 480)) throw new UsageError('--minutos vai de 1 a 480.');
        const ex = pegarExclusivo(ctx.projeto.dadosDir, ctx.dirs.travas, exige(values.para, 'para'), { pista: ctx.pista, ...(minutos === undefined ? {} : { minutos }) });
        escrever(`Exclusivo pegado: ${descreverExclusivo(ex)}. Os comandos das outras pistas esperam até ele soltar. No fim: exclusivo soltar${ctx.pista === 1 ? '' : ` --pista ${ctx.pista}`}.`);
        return SAIDA.ok;
      }
      if (positionals[0] === 'soltar') {
        const ex = soltarExclusivo(ctx.projeto.dadosDir, ctx.dirs.travas, values.pista !== undefined ? { pista: ctx.pista } : {});
        escrever(ex ? `Exclusivo solto (estava com "${ex.para}").` : values.pista !== undefined ? `A pista ${ctx.pista} não estava com o exclusivo.` : 'Ninguém estava com o exclusivo.');
        return SAIDA.ok;
      }
      if (positionals[0] === 'ver') {
        const ex = exclusivoAtual(ctx.projeto.dadosDir);
        escrever(ex ? `${descreverExclusivo(ex)}.` : 'Ninguém está com o exclusivo.');
        return SAIDA.ok;
      }
      throw new UsageError('use: exclusivo pegar --para <o quê> | exclusivo soltar | exclusivo ver.');
    }
    case 'situacao': {
      const { values } = opcoes(resto, { abrir: { type: 'boolean' } });
      semLab(values, 'situacao', 'a página é uma só e já mostra o que está no ar de cada achado.');
      // Sem o supabase/config.toml (só o modo rápido), a página lê só a pasta .ronda.
      const projeto = existsSync(join(values.projeto ?? '.', 'supabase', 'config.toml')) ? abrirContexto(values.projeto).projeto : abrirRaiz(values.projeto);
      return runSituacao({ projeto }, { abrir: values.abrir === true, catalogo: join(RONDA_DIR, 'catalogo'), catalogoDoProjeto: projeto.rondaDir, versao: versao() }, escrever);
    }
    case 'ambiente': {
      const { values } = opcoes(resto, { json: { type: 'boolean' } });
      semLab(values, 'ambiente', 'ele olha esta máquina.');
      return runAmbiente(values.projeto, { json: values.json === true }, escrever);
    }
    case 'rapido': {
      const { values, positionals } = opcoes(resto, {
        url: { type: 'string' },
        json: { type: 'boolean' },
        teto: { type: 'string' },
        por: { type: 'string' },
        motivo: { type: 'string' },
        area: { type: 'string' },
      });
      semLab(values, 'rapido', 'o modo rápido lê o projeto hospedado, não o laboratório.');
      const [sub, ...args] = positionals;
      const teto = values.teto === undefined ? undefined : Number(values.teto);
      if (teto !== undefined && (!Number.isInteger(teto) || teto < 1)) throw new UsageError('--teto precisa ser um número inteiro de 1 a 60.');
      const url = values.url;
      if (sub === 'ler') return runRapidoLer(values.projeto, { ronda: versao(), ...(url ? { url } : {}), json: values.json === true }, escrever);
      if (sub === 'plano') return runRapidoPlano(values.projeto, { ronda: versao(), ...(url ? { url } : {}), ...(teto ? { teto } : {}), ...(values.area ? { area: values.area } : {}) }, escrever);
      if (sub === 'aprovar') return runRapidoAprovar(values.projeto, { ...(values.por ? { por: values.por } : {}), ...(teto ? { teto } : {}) }, escrever);
      if (sub === 'provar') return runRapidoProvar(values.projeto, { ronda: versao(), ...(url ? { url } : {}), ...(values.area ? { area: values.area } : {}) }, escrever);
      if (sub === 'reteste') {
        const so = objetosDoReteste(join(abrirRaiz(values.projeto).dadosDir, 'achados.json'), args);
        if (!so.size) {
          escrever('Nenhum achado provado de fora para retestar.');
          return SAIDA.ok;
        }
        return runRapidoProvar(values.projeto, { ronda: versao(), ...(url ? { url } : {}), so }, escrever);
      }
      if (sub === 'publico') return runRapidoPublico(values.projeto, { ...(args[0] ? { objeto: args[0] } : {}), ...(values.motivo ? { motivo: values.motivo } : {}), ...(values.por ? { por: values.por } : {}) }, escrever);
      throw new UsageError('use: rapido ler | plano | aprovar --por <quem> | provar | reteste [F-NNN ...] | publico <objeto> --motivo <por quê> --por <quem>.');
    }
    case 'producao': {
      const { values, positionals } = opcoes(resto, {});
      semLab(values, 'producao', 'a produção é a do repositório.');
      semPista(values, 'producao', 'a produção é uma só.');
      return runProducao(values.projeto, positionals[0], { ronda: versao() }, escrever);
    }
    case 'areas': {
      const { values, positionals } = opcoes(resto, { url: { type: 'string' }, json: { type: 'boolean' }, arquivo: { type: 'string' }, por: { type: 'string' }, todas: { type: 'boolean' } });
      semLab(values, 'areas', 'o mapa das áreas é um só, o do repositório.');
      semPista(values, 'areas', 'o mapa das áreas é um só.');
      const [sub, area] = positionals;
      const base = { ronda: versao() };
      if (sub === 'propor') return runAreasPropor(values.projeto, { ...base, ...(values.url ? { url: values.url } : {}) }, escrever);
      if (sub === 'gravar') return runAreasGravar(values.projeto, { ...base, ...(values.arquivo ? { arquivo: values.arquivo } : {}) }, escrever);
      if (sub === 'ver') return runAreasVer(values.projeto, { ...base, json: values.json === true }, escrever);
      if (sub === 'aprovar') return runAreasAprovar(values.projeto, { ...(values.por ? { por: values.por } : {}) }, escrever);
      if (sub === 'comecar') return runAreasComecar(values.projeto, { ...base, ...(area ? { area } : {}), ...(values.por ? { por: values.por } : {}) }, escrever);
      if (sub === 'pistas') return runAreasPistas(values.projeto, { ...base, ...(area ? { area } : {}), json: values.json === true, todas: values.todas === true }, escrever);
      if (sub === 'julgar') return runAreasJulgar(values.projeto, { ...base, ...(area ? { area } : {}), ...(values.arquivo ? { arquivo: values.arquivo } : {}) }, escrever);
      if (sub === 'fechar') return runAreasFechar(values.projeto, { ...base, ...(area ? { area } : {}) }, escrever);
      throw new UsageError('use: areas propor | gravar [--arquivo <json>] | ver [--json] | aprovar --por <quem> | comecar <área> --por <quem> | pistas <área> [--todas] [--json] | julgar <área> --arquivo <json> | fechar <área>.');
    }
    case 'agenda': {
      const { values, positionals } = opcoes(resto, { 'so-olhar': { type: 'boolean' }, json: { type: 'boolean' }, resumo: { type: 'string' }, parou: { type: 'string' } });
      const ctx = abrirContexto(values.projeto);
      if (positionals[0] === 'gatilho') return runAgendaGatilho(ctx, { soOlhar: values['so-olhar'] === true, json: values.json === true }, escrever);
      if (positionals[0] === 'fim') return runAgendaFim(ctx, { resumo: exige(values.resumo, 'resumo'), ...(values.parou ? { parou: values.parou } : {}) }, escrever);
      if (positionals[0] === 'ver') return runAgendaVer(ctx, { cli: join(RONDA_DIR, 'src', 'cli.ts') }, escrever);
      throw new UsageError('use: agenda gatilho [--so-olhar] [--json] | agenda fim --resumo <texto> [--parou <motivo>] | agenda ver.');
    }
    case 'pendencia': {
      const { values, positionals } = opcoes(resto, {
        titulo: { type: 'string' },
        tipo: { type: 'string' },
        detalhe: { type: 'string' },
        opcao: { type: 'string', multiple: true },
        padrao: { type: 'string' },
        area: { type: 'string' },
        achado: { type: 'string', multiple: true },
        onde: { type: 'string' },
        origem: { type: 'string' },
        todas: { type: 'boolean' },
        json: { type: 'boolean' },
        resposta: { type: 'string' },
        nota: { type: 'string' },
      });
      const ctx = abrirContexto(values.projeto);
      const [sub, id] = positionals;
      if (sub === 'nova') {
        return runPendenciaNova(
          ctx,
          {
            titulo: exige(values.titulo, 'titulo'),
            ...(values.tipo !== undefined ? { tipo: values.tipo } : {}),
            ...(values.detalhe !== undefined ? { detalhe: values.detalhe } : {}),
            ...(values.opcao ? { opcoes: values.opcao } : {}),
            ...(values.padrao !== undefined ? { padrao: values.padrao } : {}),
            ...(values.area !== undefined ? { area: values.area } : {}),
            ...(values.achado ? { achados: values.achado } : {}),
            ...(values.onde !== undefined ? { onde: values.onde } : {}),
            ...(values.origem !== undefined ? { origem: values.origem } : {}),
          },
          escrever,
        );
      }
      if (sub === 'lista') return runPendenciaLista(ctx, { todas: values.todas === true, json: values.json === true }, escrever);
      if (sub === 'responder' && id) return responderComCatalogo(ctx, join(RONDA_DIR, 'catalogo'), id, exige(values.resposta, 'resposta'), escrever);
      if (sub === 'resolver' && id) return runPendenciaResolver(ctx, id, exige(values.nota, 'nota'), escrever);
      throw new UsageError('use: pendencia nova --titulo <pergunta> [...] | pendencia lista [--todas] | pendencia responder P-NNN --resposta <texto> | pendencia resolver P-NNN --nota <texto>.');
    }
    case 'pista': {
      const { values, positionals } = opcoes(resto, { para: { type: 'string' }, area: { type: 'string', multiple: true }, 'max-min': { type: 'string' } });
      const [sub, numero] = positionals;
      const areas = (values.area ?? []).flatMap((a) => a.split(',')).map((a) => a.trim()).filter(Boolean);
      if (sub === 'abrir') {
        if (numero !== undefined) throw new UsageError('use: pista abrir --para "<o quê>" [--area <área>[,<área>]] [--pista N].');
        const n = values.pista === undefined ? undefined : pistaDe(values);
        return runPistaAbrir(values.projeto, { para: exige(values.para, 'para'), areas, ...(n !== undefined ? { pista: n } : {}), ...(values.lab ? { lab: true } : {}) }, escrever);
      }
      if (sub === 'fechar') {
        const n = parsePista(numero ?? values.pista);
        if (n === undefined) throw new UsageError(`use: pista fechar <2 a ${MAX_PISTA}>.`);
        return runPistaFechar(values.projeto, n, { ...(values.lab ? { lab: true } : {}) }, escrever);
      }
      if (sub === 'esperar') {
        const max = values['max-min'] === undefined ? undefined : Number(values['max-min']);
        if (max !== undefined && !(max > 0 && max <= 60)) throw new UsageError('--max-min vai de 1 a 60 (minutos).');
        return runPistaEsperar(abrirContexto(values.projeto, undefined, { lab: values.lab === true }), max !== undefined ? { maxMs: max * 60_000 } : {}, escrever);
      }
      if (sub === 'lista' || sub === 'ver') return runPistaLista(abrirContexto(values.projeto, undefined, { lab: values.lab === true }), escrever);
      throw new UsageError('use: pista abrir --para "<o quê>" [--area <área>] | pista lista | pista esperar [--max-min N] | pista fechar <N>.');
    }
    case 'token': {
      const { values } = opcoes(resto, {});
      const ctx = contexto(values);
      await esperarExclusivo(ctx.projeto.dadosDir, ctx.pista);
      return runToken(ctx, escrever);
    }
    case 'lab': {
      const { values, positionals } = opcoes(resto, { commit: { type: 'string' } });
      const [sub, ...ids] = positionals;
      if (values.commit !== undefined && sub !== 'subir') throw new UsageError('--commit é do lab subir.');
      if (sub === 'subir') {
        if (ids.length) throw new UsageError('use: lab subir [--commit <commit|tag|branch>].');
        return runLabSubir(values.projeto, values.commit ? { commit: values.commit } : {}, {}, escrever);
      }
      if (sub === 'situacao' || sub === 'ver') return runLabSituacao(values.projeto, {}, escrever);
      if (sub === 'parar') return runLabParar(values.projeto, {}, escrever);
      if (sub === 'reteste') {
        const ctx = abrirContexto(values.projeto, undefined, { lab: true });
        return runLabReteste(ctx, ids, { classIds: idsDoCatalogo(catalogoDe(ctx)) }, escrever);
      }
      throw new UsageError('use: lab subir [--commit <ref>] | lab situacao | lab parar | lab reteste [F-NNN ...].');
    }
    default:
      escrever(`Comando desconhecido: ${comando}\n\n${AJUDA}`);
      return SAIDA.uso;
  }
}

/** Roda um comando e devolve o código de saída; o erro vira mensagem, nunca pilha. */
export async function rodar(args: string[], escrever: (texto: string) => void = console.log): Promise<number> {
  try {
    return await executar(args, escrever);
  } catch (err) {
    const msg = (err as Error).message;
    if (err instanceof UsageError || err instanceof FindingError || err instanceof PendenciaError || err instanceof CatalogoError || err instanceof MapaInvalido) {
      escrever(`Erro: ${msg}`);
      return SAIDA.uso;
    }
    if (err instanceof NotLocalError || err instanceof RefusedError || err instanceof PistaNaoReservada) {
      escrever(`Recusado: ${msg}`);
      return SAIDA.recusado;
    }
    if (err instanceof ExclusivoOcupado) {
      escrever(`Ocupado: ${msg}`);
      return SAIDA.ocupado;
    }
    if (err instanceof ConfigError) {
      escrever(`Falta configuração: ${msg}`);
      return SAIDA.configuracao;
    }
    escrever(`Erro: ${msg}`);
    return SAIDA.erro;
  }
}

if (import.meta.main) {
  process.exitCode = await rodar(process.argv.slice(2));
}
