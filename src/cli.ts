#!/usr/bin/env node
// O Ronda na linha de comando. Ele não inspeciona sozinho: o Claude da pessoa inspeciona, e o Ronda guarda o que
// importa (o mapa do negócio, as partes, a cobertura, os achados, o aprendizado) e mostra no painel.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { FindingError } from './achados.ts';
import { runAchado } from './comandos/achado.ts';
import { runAgenda, runAtualizar } from './comandos/agenda.ts';
import { runAprendi, runAutorizar, runProposta } from './comandos/automelhoria.ts';
import { runEvidencia } from './comandos/evidencia.ts';
import { runPendencia } from './comandos/pendencia.ts';
import { EvidenciaInvalida } from './evidencia.ts';
import { UsageError, type Saida } from './comandos/comum.ts';
import { runNegocio, runPartes } from './comandos/mapa.ts';
import { runProducao } from './comandos/producao.ts';
import { runRodada } from './comandos/rodada.ts';
import { runSituacao } from './comandos/situacao.ts';
import { FalhaNaAgenda } from './agenda.ts';
import { RefusedError } from './guard.ts';
import { LockTimeoutError } from './lock.ts';
import { NegocioInvalido } from './negocio.ts';
import { PartesInvalidas } from './partes.ts';
import { ConfigError } from './projeto.ts';

/** A pasta do Ronda (a cópia instalada do plugin ou o repositório clonado). */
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
  negocio conferir | ver
        o mapa do negócio (.ronda/negocio.json): atores, o que cada um pode e não pode, o que vale dinheiro, as
        regras que nunca podem quebrar, cada uma testada e de pé, quebrada ou ainda não testada
  partes conferir | ver
        as partes do sistema e as áreas (.ronda/partes.json), conferidas contra o que o código mostra
  rodada abrir [--area a,b] | olhei (--arquivo <json> | --parte <id> --resultado <r> --nota "..." [--achado F-NNN])
        | falta | fechar | ver
        a rodada e a cobertura: o fechar recusa enquanto uma parte do escopo não foi olhada nem pulada com motivo.
        resultado: sem-vulnerabilidade, vulneravel, suspeita, pulada
  evidencia grava --arquivo <json> | evidencia ver [E-NNN ...]
        a prova gravada: o controle (quem tem direito) e a tentativa (quem não devia), pedido e resposta de cada
        um, sem segredo. Qualquer via: HTTP, a SDK do provedor, o banco. "comprovada" só com ela
  achado novo --parte <p> --ator <a> --perigo <critico|alto|medio|baixo> --nivel <comprovada|confirmada|suspeita>
        --titulo "..." (--evidencia E-NNN | --prova "<o trecho do código>" | --motivo "...") [--regra R-N]
        [--classe <c>] [--area] [--descricao --risco --corrigir --causa --objeto]
  achado muda F-NNN --nota "..." [--estado aberto|fechado|aceito|descartado] [--nivel] [--evidencia] [--prova]
        [--motivo] [...]   (fechar uma comprovada: --estado fechado --evidencia <a refeita, "protegido">)
  achado correcao F-NNN --commit <hash>   |   achado brief F-NNN   |   achado ver [F-NNN ...]
        o brief: o texto para outra sessão consertar sem conhecer o Ronda (.ronda/dados/briefs/)
  pendencia nova --titulo "..." [--tipo decisao|duvida|revisar|aviso] [--opcao ...] | lista [--todas]
        | responder P-NNN --resposta "..." | resolver P-NNN --nota "..."
        o que espera a pessoa (uma decisão de negócio, uma PR para revisar), sem parar a rodada
  autorizar --por "<quem disse sim>" | autorizar ver | autorizar retirar
        o sim único para as comprovações
  aprendi --tipo <negocio|sistema|inspecao|falso-alarme> --texto "..."
        o que a rodada ensinou sobre este projeto (.ronda/aprendizado.json)
  proposta nova --titulo --texto | lista | texto <arquivo> | enviada <arquivo> --por "<quem disse sim>"
        o que é geral, anônimo, para o Ronda (.ronda/propostas-para-o-ronda/): só sai com o sim da pessoa
  situacao [--abrir]
        grava e abre o painel (.ronda/dados/situacao.html)
  atualizar
        o painel acompanhando o ar, sem IA: o git fetch da branch de produção e o painel de novo (áreas e partes que
        mudaram, correções que chegaram ao ar, sistema conferido). Calado quando dá certo; o erro vai para o painel
  agenda ligar [--a-cada <min>] | desligar | ver
        a atualização automática: uma tarefa do sistema (do usuário, sem administrador) que roda o "atualizar" a cada
        <min> minutos (padrão 60). Só quando a pessoa pede; "desligar" tira tudo o que "ligar" criou
  versao | ajuda
`;

const OPCOES = {
  projeto: { type: 'string' },
  area: { type: 'string' },
  parte: { type: 'string' },
  ator: { type: 'string' },
  perigo: { type: 'string' },
  nivel: { type: 'string' },
  prova: { type: 'string' },
  motivo: { type: 'string' },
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
  'a-cada': { type: 'string' },
} as const;

/** Roda um comando e devolve o código de saída. */
export function rodar(argv: string[], out: Saida = console.log, err: Saida = console.error): number {
  const [comando, ...resto] = argv;
  try {
    const { values: v, positionals } = parseArgs({ args: resto, options: OPCOES, allowPositionals: true, strict: true });
    const [sub, ...args] = positionals;
    const projeto = v.projeto;
    switch (comando) {
      case undefined:
      case 'ajuda':
      case '--help':
      case '-h':
        out(AJUDA);
        return SAIDA.ok;
      case 'versao':
      case '--version':
        out(versao());
        return SAIDA.ok;
      case 'producao':
        return runProducao(projeto, sub, {}, out);
      case 'negocio':
        return runNegocio(projeto, sub, out);
      case 'partes':
        return runPartes(projeto, sub, out);
      case 'rodada':
        return runRodada(projeto, sub, { ...(v.area ? { area: v.area } : {}), ...(v.por ? { por: v.por } : {}), ...(v.arquivo ? { arquivo: v.arquivo } : {}), ...(v.parte ? { parte: v.parte } : {}), ...(v.resultado ? { resultado: v.resultado } : {}), ...(v.nota ? { nota: v.nota } : {}), ...(v.achado ? { achados: v.achado } : {}) }, out);
      case 'achado': {
        const { projeto: _p, abrir: _a, 'a-cada': _ac, achado: _x, por: _por, texto: _t, tipo: _tp, arquivo: _ar, resultado: _r, opcao: _o, resposta: _rs, detalhe: _d, padrao: _pd, todas: _td, ...o } = v;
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
        return runAutorizar(projeto, sub, { ...(v.por ? { por: v.por } : {}) }, out);
      case 'aprendi':
        return runAprendi(projeto, { ...(v.texto ? { texto: v.texto } : {}), ...(v.tipo ? { tipo: v.tipo } : {}) }, out);
      case 'proposta':
        return runProposta(projeto, sub, args, { ...(v.titulo ? { titulo: v.titulo } : {}), ...(v.texto ? { texto: v.texto } : {}), ...(v.por ? { por: v.por } : {}), ronda: RONDA_DIR }, out);
      case 'situacao':
        return runSituacao(projeto, { abrir: v.abrir === true, versao: versao() }, out);
      case 'atualizar':
        return runAtualizar(projeto, { versao: versao() }, out, err);
      case 'agenda':
        return runAgenda(projeto, sub, { ronda: RONDA_DIR, versao: versao(), ...(v['a-cada'] ? { aCada: v['a-cada'] } : {}) }, out, err);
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
    if (e instanceof FalhaNaAgenda) {
      err(`Não consegui mexer na agenda: ${e.message}`);
      return SAIDA.erro;
    }
    if (e instanceof LockTimeoutError) {
      err(e.message);
      return SAIDA.erro;
    }
    err(`Erro: ${(e as Error).message}`);
    return SAIDA.erro;
  }
}

if (import.meta.main) process.exitCode = rodar(process.argv.slice(2));
