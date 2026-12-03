// `ronda agenda gatilho|fim|ver`: o que é mecânico na rodada automática (o roteiro está em
// skills/ronda/AUTOMATICO.md). O gatilho diz se a rodada trabalha (e o quê), o fim guarda o que ela viu, e o ver
// mostra a agenda do perfil e o texto pronto para registrá-la onde a máquina tem: a tarefa agendada do app
// Claude, o /loop, ou o agendador do sistema (com o script em .ronda/dados/agenda/). O Ronda nunca registra nada
// no sistema sozinho: quem registra é o Claude, com o sim da pessoa.
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, posix, win32 } from 'node:path';
import { loadFindingStates } from '../achados.ts';
import { isRepo, uncommittedOutside } from '../git.ts';
import {
  anotarRodada,
  compararRetratos,
  fecharRodada,
  gravarEmCurso,
  haTrabalho,
  lerEmCurso,
  lerHistorico,
  lerVisto,
  MINUTOS_DA_RODADA,
  mudancasEmTexto,
  PARA_DA_RODADA,
  pastaDaAgenda,
  retratoAgora,
} from '../agenda.ts';
import type { Contexto } from '../contexto.ts';
import { descreverExclusivo, exclusivoAtual, soltarExclusivo } from '../exclusivo.ts';
import { descreverReserva, reservas } from '../pista.ts';
import { lerPendencias, novaPendencia } from '../pendencias.ts';
import { carregarPerfil, DESCRICAO_DA_VIA, INTERVALO_PADRAO, intervaloEmTexto, VIAS_DA_AGENDA, type Perfil, type ViaDaAgenda } from '../perfil-projeto.ts';
import { ConfigError } from '../projeto.ts';
import { UsageError } from './uso.ts';

/** Saída do gatilho quando a rodada termina ali (nada mudou, ou o Supabase local não está de pé). */
export const SAIDA_SEM_TRABALHO = 9;

/** O que a rodada sem ninguém roda (o CLI do Ronda pelo node, o git, o Supabase local, o gh do nível 3 e 4). */
export const PERMISSOES_DA_RODADA = ['Bash(node:*)', 'Bash(git:*)', 'Bash(supabase:*)', 'Bash(gh:*)', 'Read', 'Write', 'Edit', 'Glob', 'Grep'];

/** O pedido que a agenda faz ao Claude. */
export const PEDIDO_DA_RODADA = 'Ronda: rode a rodada automática neste projeto (skills/ronda/AUTOMATICO.md).';

export interface OpcoesDoGatilho {
  json?: boolean;
  /** Só olha: não pega o exclusivo nem abre a rodada (o script do agendador, antes de chamar o Claude). */
  soOlhar?: boolean;
  agora?: Date;
  /** A API local responde? (troca nos testes) */
  apiDePe?: (api: URL) => Promise<boolean>;
}

/** A API local responde alguma coisa? Qualquer resposta HTTP vale: só se quer saber se o Supabase está de pé. */
export async function apiDePe(api: URL): Promise<boolean> {
  try {
    await fetch(new URL('/auth/v1/health', api.origin), { redirect: 'manual', signal: AbortSignal.timeout(3_000) });
    return true;
  } catch {
    return false;
  }
}

function perfilDoNivel4(ctx: Pick<Contexto, 'projeto'>): Perfil {
  const perfil = carregarPerfil(ctx.projeto);
  if (perfil.automacao !== 4) {
    throw new ConfigError(`o perfil está no nível ${perfil.automacao} de automação, e a rodada automática é do nível 4. Para ligar: "automacao": 4 e a "agenda" no .ronda/perfil.json (o roteiro: skills/ronda/AUTOMATICO.md).`);
  }
  return perfil;
}

export async function runAgendaGatilho(ctx: Pick<Contexto, 'projeto' | 'dirs'>, opcoes: OpcoesDoGatilho, escrever: (t: string) => void = console.log): Promise<number> {
  const agora = opcoes.agora ?? new Date();
  const dados = ctx.projeto.dadosDir;
  const perfil = perfilDoNivel4(ctx);
  const saida = (o: Record<string, unknown>, linhas: string[]) => (opcoes.json ? escrever(JSON.stringify(o, null, 2)) : linhas.forEach((l) => escrever(l)));

  // Ocupado: outra rodada automática em curso, alguém com o exclusivo (o que é do projeto inteiro) ou uma
  // inspeção correndo em pistas. A rodada não começa no meio delas: o conserto dela muda o banco de todas.
  const emCurso = lerEmCurso(dados);
  const rodadaViva = emCurso && agora.getTime() - Date.parse(emCurso.inicio) < MINUTOS_DA_RODADA * 60_000 ? emCurso : undefined;
  const ex = exclusivoAtual(dados, agora.getTime());
  const abertas = reservas(dados, agora.getTime());
  if (rodadaViva || ex || abertas.length) {
    const motivo = rodadaViva
      ? `outra rodada automática em curso desde ${new Date(rodadaViva.inicio).toLocaleTimeString('pt-BR')}`
      : ex
        ? `exclusivo com "${ex.para}"`
        : `inspeção em pistas (${abertas.map((r) => r.pista).join(', ')})`;
    if (!opcoes.soOlhar) anotarRodada(dados, { inicio: agora.toISOString(), resultado: 'ocupado', motivo });
    saida({ trabalho: false, motivo: 'ocupado', ...(ex ? { exclusivo: ex } : {}), ...(abertas.length ? { pistas: abertas } : {}) }, [
      `Ocupado: ${rodadaViva ? motivo : ex ? descreverExclusivo(ex) : `uma inspeção corre agora em pistas: ${abertas.map(descreverReserva).join('; ')}`}. A rodada termina aqui; a próxima da agenda tenta de novo.`,
      ...(rodadaViva ? ['(Se aquela rodada morreu no meio: agenda fim --parou "<motivo>".)'] : []),
    ]);
    return 7;
  }

  const achados = loadFindingStates(ctx.dirs.achados);
  const pendencias = lerPendencias(dados);
  const retrato = retratoAgora(ctx.projeto.raiz, perfil, achados, agora);
  const visto = lerVisto(dados);
  const m = compararRetratos(ctx.projeto.raiz, perfil, visto, retrato, achados, pendencias);

  if (!haTrabalho(m)) {
    if (!opcoes.soOlhar) anotarRodada(dados, { inicio: agora.toISOString(), fim: new Date().toISOString(), resultado: 'sem-mudanca' });
    saida({ trabalho: false, motivo: 'sem-mudanca', desde: visto?.quando }, [`Nada mudou desde a rodada de ${visto ? visto.quando.slice(0, 16).replace('T', ' ') : '?'}: a rodada termina aqui.`]);
    return SAIDA_SEM_TRABALHO;
  }

  if (!(await (opcoes.apiDePe ?? apiDePe)(ctx.projeto.apiUrl))) {
    const motivo = `o Supabase local não respondeu em ${ctx.projeto.apiUrl.origin}`;
    if (!opcoes.soOlhar) {
      anotarRodada(dados, { inicio: agora.toISOString(), fim: new Date().toISOString(), resultado: 'parou', motivo });
      novaPendencia(
        dados,
        ctx.dirs.travas,
        {
          tipo: 'aviso',
          titulo: 'O Supabase local estava desligado na hora da rodada automática.',
          detalhe: `Havia o que olhar (${m.areas.map((a) => a.area).join(', ') || 'respostas na caixa'}), mas ${motivo}. A rodada não roda contra nada que não seja local.`,
          padrao: 'a próxima rodada da agenda tenta de novo; nada foi marcado como visto',
          origem: PARA_DA_RODADA,
        },
        agora,
      );
    }
    saida({ trabalho: false, motivo: 'supabase-desligado', mudancas: m }, [`Havia mudança, mas ${motivo}. A rodada termina aqui (o aviso está na caixa) e a próxima tenta de novo.`]);
    return SAIDA_SEM_TRABALHO;
  }

  if (!opcoes.soOlhar) gravarEmCurso(dados, retrato, m);
  const raiz = ctx.projeto.raiz;
  const sujos = isRepo(raiz) ? uncommittedOutside(raiz, '.ronda') : [];
  const git = isRepo(raiz)
    ? retrato.naBranchDoRonda
      ? `O projeto está na branch ${retrato.branch}, de um conserto do Ronda: volte à branch da pessoa antes de consertar.`
      : sujos.length
        ? `A árvore tem ${sujos.length} arquivo(s) mexido(s) e não commitado(s) fora do .ronda/ (${sujos.slice(0, 3).map((x) => x.path).join(', ')}): a rodada inspeciona, mas não conserta (deixe um aviso na caixa).`
        : `A árvore está limpa, na branch ${retrato.branch ?? '(HEAD solto)'}: o conserto pode sair da base ${perfil.conserto.base}.`
    : 'O projeto não é um repositório git: a rodada inspeciona, mas não conserta (deixe um aviso na caixa).';
  saida({ trabalho: true, mudancas: m, emCurso: !opcoes.soOlhar, nivel: perfil.automacao, branch: retrato.branch, arvoreLimpa: isRepo(raiz) && !sujos.length && !retrato.naBranchDoRonda }, [
    ...mudancasEmTexto(m),
    git,
    ...(opcoes.soOlhar
      ? ['Há trabalho (só olhei: nada foi reservado).']
      : [
          `A rodada começou (em curso por até ${MINUTOS_DA_RODADA} min: outra rodada não começa enquanto isso). As áreas correm em pistas, ao mesmo tempo; o exclusivo (--para "${PARA_DA_RODADA}") só no que é do projeto inteiro: o conserto aplicado no banco e a volta do banco no fim.`,
          'No fim: agenda fim --resumo "<uma linha>" (ou --parou "<motivo>" se não deu para terminar).',
        ]),
  ]);
  return 0;
}

export function runAgendaFim(ctx: Pick<Contexto, 'projeto' | 'dirs'>, fim: { resumo: string; parou?: string }, escrever: (t: string) => void = console.log, agora = new Date()): number {
  const dados = ctx.projeto.dadosDir;
  if (!lerEmCurso(dados)) throw new UsageError('nenhuma rodada automática em curso: ela começa com "agenda gatilho".');
  const r = fecharRodada(dados, fim, agora);
  const ex = exclusivoAtual(dados, agora.getTime());
  if (ex?.para === PARA_DA_RODADA) soltarExclusivo(dados, ctx.dirs.travas);
  escrever(
    fim.parou
      ? `Rodada fechada como parada (${fim.parou}): o que ela ia olhar fica para a próxima.`
      : `Rodada fechada. O que ela viu está guardado: a próxima só trabalha se algo mudar depois de ${r.inicio.slice(0, 16).replace('T', ' ')}.`,
  );
  const abertas = lerPendencias(dados).filter((p) => p.estado !== 'resolvida').length;
  if (abertas) escrever(`Na caixa: ${abertas} pendência(s) esperando a pessoa (pendencia lista; o painel situacao as mostra no topo).`);
  return 0;
}

/** O cron de um intervalo (aproximado para cima quando o cron não diz o número exato). */
export function cronDoIntervalo(min: number): string {
  if (min < 60) return `*/${min} * * * *`;
  if (min < 1440) return `0 */${Math.max(1, Math.round(min / 60))} * * *`;
  return `0 3 */${Math.max(1, Math.round(min / 1440))} * *`;
}

/** O /SC e o /MO do schtasks para o intervalo. */
export function schtasksDoIntervalo(min: number): string {
  if (min % 1440 === 0) return `/SC DAILY /MO ${min / 1440}`;
  if (min % 60 === 0 && min < 1440) return `/SC HOURLY /MO ${min / 60}`;
  if (min < 1440) return `/SC MINUTE /MO ${min}`;
  return `/SC DAILY /MO ${Math.max(1, Math.round(min / 1440))}`;
}

const nomeDaTarefa = (raiz: string) => `Ronda ${raiz.split(/[\\/]/).filter(Boolean).at(-1) ?? 'projeto'}`;

export interface ScriptDaAgenda {
  caminho: string;
  texto: string;
  registrar: string;
  desligar: string;
}

/**
 * O script que o agendador do sistema roda: primeiro o gatilho só olhando (segundos, sem Claude); só se há
 * trabalho, o Claude sem ninguém (`claude -p`). Fica em .ronda/dados/agenda/, com o comando para registrar.
 */
export function scriptDoSistema(raiz: string, dadosDir: string, cli: string, intervalo: number, plataforma: NodeJS.Platform = process.platform, node = process.execPath): ScriptDaAgenda {
  const caminho = plataforma === 'win32' ? win32 : posix;
  const dir = caminho.join(dadosDir, 'agenda');
  const log = caminho.join(dir, 'agenda.log');
  const nome = nomeDaTarefa(raiz);
  if (plataforma === 'win32') {
    const arquivo = caminho.join(dir, 'rodada.cmd');
    const texto = [
      '@echo off',
      'rem A rodada automática do Ronda (gerada por "agenda ver"). Só chama o Claude se algo mudou.',
      `cd /d "${raiz}"`,
      `"${node}" "${cli}" agenda gatilho --so-olhar --projeto "${raiz}" >> "${log}" 2>&1`,
      'if errorlevel 1 exit /b 0',
      `claude -p "${PEDIDO_DA_RODADA}" >> "${log}" 2>&1`,
      '',
    ].join('\r\n');
    return { caminho: arquivo, texto, registrar: `schtasks /Create /TN "${nome}" ${schtasksDoIntervalo(intervalo)} /TR "\\"${arquivo}\\"" /F`, desligar: `schtasks /Delete /TN "${nome}" /F` };
  }
  const arquivo = caminho.join(dir, 'rodada.sh');
  const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
  const texto = [
    '#!/bin/sh',
    '# A rodada automática do Ronda (gerada por "agenda ver"). Só chama o Claude se algo mudou.',
    `cd ${q(raiz)} || exit 0`,
    `${q(node)} ${q(cli)} agenda gatilho --so-olhar --projeto ${q(raiz)} >> ${q(log)} 2>&1 || exit 0`,
    `claude -p ${q(PEDIDO_DA_RODADA)} >> ${q(log)} 2>&1`,
    '',
  ].join('\n');
  const linha = `${cronDoIntervalo(intervalo)} /bin/sh ${q(arquivo)} # ${nome}`;
  return {
    caminho: arquivo,
    texto,
    registrar: `(crontab -l 2>/dev/null; echo ${q(linha)}) | crontab -`,
    desligar: `crontab -l | grep -v ${q(`# ${nome}`)} | crontab -`,
  };
}

/** O agendador do sistema existe nesta máquina? */
export function temAgendadorDoSistema(plataforma: NodeJS.Platform = process.platform): boolean {
  try {
    execFileSync(plataforma === 'win32' ? 'schtasks' : 'crontab', plataforma === 'win32' ? ['/?'] : ['-l'], { stdio: 'ignore', timeout: 10_000 });
    return true;
  } catch (err) {
    // crontab -l sem crontab sai com 1: o comando existe.
    return (err as NodeJS.ErrnoException).code !== 'ENOENT' && typeof (err as { status?: number }).status === 'number';
  }
}

function comoRegistrar(via: ViaDaAgenda, raiz: string, intervalo: number, script: ScriptDaAgenda | undefined): string[] {
  if (via === 'app') {
    return [
      `  Tarefa agendada do app Claude (local, nunca na nuvem): pasta ${raiz}, cron "${cronDoIntervalo(intervalo)}", pedido:`,
      `    ${PEDIDO_DA_RODADA}`,
      '  (o Claude cria com a ferramenta de tarefas agendadas do app, se a sessão tiver; senão a pessoa cria pelo app)',
    ];
  }
  if (via === 'loop') {
    return [`  Numa sessão do Claude Code aberta nesta pasta, que fica aberta: /loop ${intervalo}m ${PEDIDO_DA_RODADA}`, '  (para quando a sessão fecha)'];
  }
  if (!script) return ['  Este sistema não tem agendador que o Ronda conheça (schtasks no Windows, crontab no Mac e no Linux).'];
  return [
    `  O script (já gravado): ${script.caminho}`,
    '  Para registrar (só com o sim da pessoa: muda o sistema):',
    `    ${script.registrar}`,
    `  Para desligar: ${script.desligar}`,
    '  O script chama "claude" pelo PATH e roda sem ninguém para aprovar comando: sem as permissões do Ronda liberadas',
    '  no projeto, a rodada para no primeiro comando. Quem libera é a pessoa, no .claude/settings.local.json do projeto:',
    `    { "permissions": { "allow": [${PERMISSOES_DA_RODADA.map((p) => JSON.stringify(p)).join(', ')}] } }`,
  ];
}

export function runAgendaVer(ctx: Pick<Contexto, 'projeto'>, opcoes: { cli: string; plataforma?: NodeJS.Platform }, escrever: (t: string) => void = console.log): number {
  const perfil = carregarPerfil(ctx.projeto);
  const dados = ctx.projeto.dadosDir;
  const plataforma = opcoes.plataforma ?? process.platform;
  const intervalo = perfil.agenda?.intervalo ?? INTERVALO_PADRAO;
  escrever(`Nível de automação: ${perfil.automacao}${perfil.automacao === 4 ? ' (rodada automática pela agenda)' : ' (a rodada automática é do nível 4)'}.`);
  escrever(
    perfil.agenda
      ? `Agenda do perfil: ${DESCRICAO_DA_VIA[perfil.agenda.via]}, a cada ${intervaloEmTexto(perfil.agenda.intervalo)}.`
      : 'Agenda do perfil: nenhuma ainda ("agenda": { "via", "intervalo" } no .ronda/perfil.json).',
  );
  const historico = lerHistorico(dados);
  const visto = lerVisto(dados);
  const emCurso = lerEmCurso(dados);
  if (emCurso) escrever(`Rodada em curso desde ${emCurso.inicio.slice(0, 16).replace('T', ' ')}.`);
  if (visto) escrever(`Última rodada que terminou: ${visto.quando.slice(0, 16).replace('T', ' ')} (o que ela viu é a régua do gatilho).`);
  const ultimas = historico.slice(-5).reverse();
  if (ultimas.length) {
    escrever('Últimas rodadas:');
    for (const r of ultimas) escrever(`  ${r.inicio.slice(0, 16).replace('T', ' ')} ${r.resultado}${r.motivo ? ` (${r.motivo})` : ''}${r.resumo ? `: ${r.resumo}` : ''}`);
  }

  let script: ScriptDaAgenda | undefined;
  if (temAgendadorDoSistema(plataforma)) {
    script = scriptDoSistema(ctx.projeto.raiz, dados, opcoes.cli, intervalo, plataforma);
    mkdirSync(pastaDaAgenda(dados), { recursive: true });
    writeFileSync(script.caminho, script.texto, 'utf8');
    if (plataforma !== 'win32' && existsSync(script.caminho)) chmodSync(script.caminho, 0o755);
  }
  const ordem: ViaDaAgenda[] = perfil.agenda ? [perfil.agenda.via, ...VIAS_DA_AGENDA.filter((v) => v !== perfil.agenda!.via)] : [...VIAS_DA_AGENDA];
  escrever(`Como registrar (na ordem de preferência: app, loop, sistema; nuvem não serve, a rodada precisa do Supabase local):`);
  for (const via of ordem) {
    escrever(`- ${via}${perfil.agenda?.via === via ? ' (a do perfil)' : ''}: ${DESCRICAO_DA_VIA[via]}`);
    comoRegistrar(via, ctx.projeto.raiz, intervalo, script).forEach((l) => escrever(l));
  }
  return 0;
}
