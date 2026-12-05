// A atualização automática do painel: uma tarefa do sistema operacional, do usuário, sem administrador, que de tempos
// em tempos roda `ronda atualizar` (o git fetch da branch de produção e o painel de novo). É opcional: só existe se a
// pessoa pedir, e `ronda agenda desligar` tira tudo o que `ligar` criou. Nada de IA, nada de inspeção.
//
//   Windows  o Agendador de Tarefas (schtasks, a partir de um XML), rodando pelo `conhost --headless` (sem janela)
//   macOS    um LaunchAgent em ~/Library/LaunchAgents (launchctl bootstrap/bootout)
//   Linux    um timer do `systemd --user` (~/.config/systemd/user); sem systemd, uma linha no crontab do usuário
//
// A tarefa roda o lançador copiado para .ronda/dados/agenda/atualizar.mts (src/lancador.mts), que acha o Ronda
// instalado mais novo: a pasta do plugin muda a cada versão. O estado fica em .ronda/dados/agenda.json.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, posix, win32 } from 'node:path';
import type { ConfigDoLancador } from './lancador.mts';
import { readFileSettled, writeFileAtomic } from './lock.ts';

// ---------------------------------------------------------------------------------------------------------
// O estado: .ronda/dados/agenda.json

export type TipoDoErro = 'rede' | 'credencial' | 'sem-producao' | 'ronda' | 'outro';

export interface ErroDaAtualizacao {
  /** A falha mais recente. */
  quando: string;
  /** Desde quando o painel está parado: o último sucesso, ou a primeira falha. */
  desde: string;
  tipo: TipoDoErro;
  /** Onde o git tentou ler ("GitHub", "GitLab"...), para a frase. */
  onde?: string;
  /** A linha do erro, sem segredo (para quem é técnico). */
  detalhe?: string;
}

export type SistemaDaAgenda = 'windows' | 'macos' | 'linux-systemd' | 'linux-cron';

export interface EstadoDaAgenda {
  versao: 1;
  ligada: boolean;
  /** A cada quantos minutos. */
  a_cada_min: number;
  /** O nome da tarefa no sistema e qual sistema: o desligar tira exatamente esta. */
  tarefa?: string;
  /** O rótulo técnico (launchd, systemd, cron) de onde sai o nome. */
  rotulo?: string;
  sistema?: SistemaDaAgenda;
  ligada_em?: string;
  desligada_em?: string;
  ultima_execucao?: string;
  ultimo_sucesso?: string;
  ultimo_erro?: ErroDaAtualizacao;
}

export const A_CADA_PADRAO = 60;
export const A_CADA_MIN = 15;
export const A_CADA_MAX = 24 * 60;

export const arquivoDaAgenda = (dadosDir: string): string => join(dadosDir, 'agenda.json');
export const pastaDaAgenda = (dadosDir: string): string => join(dadosDir, 'agenda');

export function lerAgenda(dadosDir: string): EstadoDaAgenda | undefined {
  try {
    const t = readFileSettled(arquivoDaAgenda(dadosDir));
    if (t === undefined) return undefined;
    const a = JSON.parse(t) as EstadoDaAgenda;
    return typeof a.ligada === 'boolean' ? a : undefined;
  } catch {
    return undefined;
  }
}

export function gravarAgenda(dadosDir: string, a: EstadoDaAgenda): void {
  writeFileAtomic(arquivoDaAgenda(dadosDir), `${JSON.stringify(a, null, 2)}\n`);
}

/** O erro do git, em um tipo: o acesso pede login, não há conexão, ou outro. */
export function tipoDoErro(detalhe: string): Exclude<TipoDoErro, 'sem-producao' | 'ronda'> {
  if (/authentication failed|could not read (username|password)|terminal prompts disabled|permission denied \(publickey|access denied|invalid username or password|repository not found|returned error: 40[13]|host key verification failed|could not read from remote repository/i.test(detalhe)) return 'credencial';
  if (/could not resolve|failed to connect|connection (timed out|refused|reset|closed)|network is unreachable|timed out|não respondeu|unable to access|ssl|tls|proxy|no route to host|temporary failure in name resolution/i.test(detalhe)) return 'rede';
  return 'outro';
}

/** "GitHub", "GitLab", "Bitbucket", "Azure DevOps", ou "repositório" (para "Não consegui ler o GitHub"). */
export function ondeDoRemoto(url: string | undefined): string {
  const u = (url ?? '').toLowerCase();
  if (u.includes('github')) return 'GitHub';
  if (u.includes('gitlab')) return 'GitLab';
  if (u.includes('bitbucket')) return 'Bitbucket';
  if (u.includes('dev.azure') || u.includes('visualstudio.com')) return 'Azure DevOps';
  return 'repositório';
}

/**
 * A frase curta do erro, para o painel e para o terminal. `hora` escreve uma data ISO como a pessoa lê ("14:05", ou
 * "04/12, 14:05"). Uma frase só, e o que fazer quando há o que fazer.
 */
export function fraseDoErro(e: ErroDaAtualizacao, hora: (iso: string) => string): string {
  const onde = e.onde ?? 'repositório';
  const desde = hora(e.desde);
  switch (e.tipo) {
    case 'credencial':
      return `Não consegui ler o ${onde} desde ${desde}: o acesso pede login. Peça ao Claude “confere o acesso do git ao repositório”.`;
    case 'rede':
      return `Não consegui ler o ${onde} desde ${desde}: sem conexão.`;
    case 'sem-producao':
      return `O painel não acompanha o que está no ar: ${e.detalhe ?? 'não achei o repositório remoto'}.`;
    case 'ronda':
      return `O Ronda que ligou a atualização não está mais instalado desde ${desde}. Peça ao Claude “liga a atualização automática do Ronda” de novo.`;
    default:
      return `Não consegui ler o ${onde} desde ${desde}.`;
  }
}

// ---------------------------------------------------------------------------------------------------------
// A tarefa: o que se grava e o que se roda, por sistema (puro: os testes conferem o texto gerado)

export interface ConfigDaTarefa {
  /** O nome que a pessoa vê ("Ronda - loja (3f2a1c)") e o rótulo técnico ("ronda-loja-3f2a1c"). */
  nome: string;
  rotulo: string;
  node: string;
  lancador: string;
  projeto: string;
  aCada: number;
  /** O PATH da tarefa (o node e o git primeiro). */
  path: string[];
  home: string;
  agora: Date;
  /** macOS: o uid do usuário (launchctl gui/<uid>). */
  uid?: number;
  /** Windows: a pasta do Windows (o conhost). */
  systemRoot?: string;
  /** Linux: onde ficam as units do usuário (XDG_CONFIG_HOME/systemd/user). */
  configHome?: string;
}

/** Um comando do plano. `ignorarFalha`: o que pode não existir (tirar a tarefa que já saiu). */
export interface Comando {
  cmd: string;
  args: string[];
  ignorarFalha?: boolean;
}

/** O crontab do usuário: pôr a linha (tirando a antiga com a mesma marca) ou tirá-la. */
export interface PassoDoCrontab {
  crontab: 'por' | 'tirar';
  marca: string;
  linha?: string;
}

export type Passo = Comando | PassoDoCrontab;

export interface PlanoDaTarefa {
  sistema: SistemaDaAgenda;
  nome: string;
  /** Onde a pessoa acha a tarefa, em palavras. */
  onde: string;
  /** Os arquivos que o ligar grava (e o desligar apaga). O XML do Windows vai em UTF-16. */
  arquivos: Array<{ caminho: string; conteudo: string | Buffer }>;
  ligar: Passo[];
  desligar: Passo[];
  /** Sai com 0 quando a tarefa existe. */
  existe: Passo;
}

const xml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const doisDigitos = (n: number) => String(n).padStart(2, '0');
/** A hora local sem fuso (o StartBoundary do Agendador). */
const horaLocal = (d: Date) => `${d.getFullYear()}-${doisDigitos(d.getMonth() + 1)}-${doisDigitos(d.getDate())}T${doisDigitos(d.getHours())}:${doisDigitos(d.getMinutes())}:00`;
const descricao = (c: ConfigDaTarefa) =>
  `Ronda: a cada ${c.aCada} min, lê o que está no ar (git fetch, só leitura) e atualiza o painel de segurança de ${c.projeto}. Não inspeciona nem muda nada. Para desligar: peça ao Claude "desliga a atualização automática do Ronda".`;

export function tarefaDoWindows(c: ConfigDaTarefa): PlanoDaTarefa {
  const raiz = c.systemRoot ?? 'C:\\Windows';
  const conhost = win32.join(raiz, 'System32', 'conhost.exe');
  // Ao lado do lançador, com o separador que o caminho dele já usa (o plano é puro: os testes o geram em qualquer sistema).
  const arqXml = `${c.lancador.slice(0, Math.max(c.lancador.lastIndexOf('/'), c.lancador.lastIndexOf('\\')) + 1)}tarefa.xml`;
  const texto = `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Author>Ronda</Author>
    <Description>${xml(descricao(c))}</Description>
  </RegistrationInfo>
  <Triggers>
    <TimeTrigger>
      <StartBoundary>${horaLocal(c.agora)}</StartBoundary>
      <Repetition><Interval>PT${c.aCada}M</Interval><StopAtDurationEnd>false</StopAtDurationEnd></Repetition>
      <Enabled>true</Enabled>
    </TimeTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <ExecutionTimeLimit>PT15M</ExecutionTimeLimit>
    <Priority>7</Priority>
    <Enabled>true</Enabled>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${xml(conhost)}</Command>
      <Arguments>${xml(`--headless "${c.node}" "${c.lancador}"`)}</Arguments>
      <WorkingDirectory>${xml(c.projeto)}</WorkingDirectory>
    </Exec>
  </Actions>
</Task>
`;
  return {
    sistema: 'windows',
    nome: c.nome,
    onde: `no Agendador de Tarefas do Windows, como "${c.nome}"`,
    arquivos: [{ caminho: arqXml, conteudo: Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(texto, 'utf16le')]) }],
    ligar: [{ cmd: 'schtasks', args: ['/Create', '/TN', c.nome, '/XML', arqXml, '/F'] }],
    desligar: [{ cmd: 'schtasks', args: ['/Delete', '/TN', c.nome, '/F'], ignorarFalha: true }],
    existe: { cmd: 'schtasks', args: ['/Query', '/TN', c.nome] },
  };
}

export function tarefaDoMacos(c: ConfigDaTarefa): PlanoDaTarefa {
  const plist = posix.join(c.home, 'Library', 'LaunchAgents', `${c.rotulo}.plist`);
  const dominio = `gui/${c.uid ?? 501}`;
  const texto = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<!-- ${xml(descricao(c))} -->
<plist version="1.0">
<dict>
  <key>Label</key><string>${xml(c.rotulo)}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xml(c.node)}</string>
    <string>${xml(c.lancador)}</string>
  </array>
  <key>WorkingDirectory</key><string>${xml(c.projeto)}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>${xml(c.path.join(':'))}</string>
  </dict>
  <key>StartInterval</key><integer>${c.aCada * 60}</integer>
  <key>RunAtLoad</key><false/>
  <key>ProcessType</key><string>Background</string>
  <key>LowPriorityIO</key><true/>
  <key>StandardOutPath</key><string>/dev/null</string>
  <key>StandardErrorPath</key><string>/dev/null</string>
</dict>
</plist>
`;
  return {
    sistema: 'macos',
    nome: c.rotulo,
    onde: `no launchd do seu usuário, como ${c.rotulo} (~/Library/LaunchAgents)`,
    arquivos: [{ caminho: plist, conteudo: texto }],
    ligar: [
      { cmd: 'launchctl', args: ['bootout', `${dominio}/${c.rotulo}`], ignorarFalha: true },
      { cmd: 'launchctl', args: ['bootstrap', dominio, plist] },
    ],
    desligar: [{ cmd: 'launchctl', args: ['bootout', `${dominio}/${c.rotulo}`], ignorarFalha: true }],
    existe: { cmd: 'launchctl', args: ['print', `${dominio}/${c.rotulo}`] },
  };
}

/** Um valor de unit do systemd: entre aspas, com \ " % e $ escapados. */
const unitAspas = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/%/g, '%%').replace(/\$/g, '$$$$')}"`;

export function tarefaDoSystemd(c: ConfigDaTarefa): PlanoDaTarefa {
  const dir = posix.join(c.configHome ?? posix.join(c.home, '.config'), 'systemd', 'user');
  const servico = `${c.rotulo}.service`;
  const timer = `${c.rotulo}.timer`;
  const textoDoServico = `[Unit]
Description=${descricao(c).replace(/%/g, '%%')}

[Service]
Type=oneshot
WorkingDirectory=${c.projeto.replace(/%/g, '%%')}
Environment=${unitAspas(`PATH=${c.path.join(':')}`)}
ExecStart=${unitAspas(c.node)} ${unitAspas(c.lancador)}
Nice=10
`;
  const textoDoTimer = `[Unit]
Description=Ronda: a cada ${c.aCada} min, atualiza o painel de ${c.projeto.replace(/%/g, '%%')}

[Timer]
OnActiveSec=2min
OnUnitActiveSec=${c.aCada}min
AccuracySec=1min

[Install]
WantedBy=timers.target
`;
  return {
    sistema: 'linux-systemd',
    nome: timer,
    onde: `num timer do systemd do seu usuário, ${timer} (~/.config/systemd/user)`,
    arquivos: [
      { caminho: posix.join(dir, servico), conteudo: textoDoServico },
      { caminho: posix.join(dir, timer), conteudo: textoDoTimer },
    ],
    ligar: [
      { cmd: 'systemctl', args: ['--user', 'daemon-reload'] },
      { cmd: 'systemctl', args: ['--user', 'enable', '--now', timer] },
    ],
    desligar: [
      { cmd: 'systemctl', args: ['--user', 'disable', '--now', timer], ignorarFalha: true },
      { cmd: 'systemctl', args: ['--user', 'daemon-reload'], ignorarFalha: true },
    ],
    existe: { cmd: 'systemctl', args: ['--user', 'is-enabled', timer] },
  };
}

/** O agendamento do cron para o intervalo (aproximado: o cron conta minutos do relógio, não de quando ligou). */
export function cronDoIntervalo(aCada: number, deslocamento = 0): string {
  const m = deslocamento % 60;
  if (aCada < 60) return `*/${aCada} * * * *`;
  const horas = Math.max(1, Math.round(aCada / 60));
  if (horas >= 24) return `${m} 3 * * *`;
  return horas === 1 ? `${m} * * * *` : `${m} */${horas} * * *`;
}

/** Entre aspas simples, para o sh do cron (o % do crontab vira quebra de linha: vai escapado). */
const shAspas = (s: string) => `'${s.replace(/'/g, `'\\''`).replace(/%/g, '\\%')}'`;

export function tarefaDoCron(c: ConfigDaTarefa): PlanoDaTarefa {
  const marca = `# ronda:${c.rotulo}`;
  const deslocamento = Number.parseInt(c.rotulo.slice(-2), 16) || 0;
  const linha = `${cronDoIntervalo(c.aCada, deslocamento)} cd ${shAspas(c.projeto)} && PATH=${shAspas(c.path.join(':'))} ${shAspas(c.node)} ${shAspas(c.lancador)} >/dev/null 2>&1 ${marca}`;
  return {
    sistema: 'linux-cron',
    nome: marca,
    onde: `no crontab do seu usuário, na linha marcada "${marca}"`,
    arquivos: [],
    ligar: [{ crontab: 'por', marca, linha }],
    desligar: [{ crontab: 'tirar', marca }],
    existe: { crontab: 'tirar', marca },
  };
}

/** O crontab com a linha posta (a antiga, com a mesma marca, sai). */
export function crontabCom(atual: string, marca: string, linha: string): string {
  const resto = crontabSem(atual, marca).replace(/\n+$/, '');
  return `${resto ? `${resto}\n` : ''}${linha}\n`;
}

/** O crontab sem a linha da marca (o resto intacto). */
export function crontabSem(atual: string, marca: string): string {
  return atual
    .split(/\r?\n/)
    .filter((l) => !l.trimEnd().endsWith(marca))
    .join('\n');
}

export function planoDaTarefa(sistema: SistemaDaAgenda, c: ConfigDaTarefa): PlanoDaTarefa {
  switch (sistema) {
    case 'windows':
      return tarefaDoWindows(c);
    case 'macos':
      return tarefaDoMacos(c);
    case 'linux-systemd':
      return tarefaDoSystemd(c);
    case 'linux-cron':
      return tarefaDoCron(c);
  }
}

// ---------------------------------------------------------------------------------------------------------
// Rodar o plano

export interface Resultado {
  status: number;
  stdout: string;
  stderr: string;
}
/** Roda um comando sem shell e sem janela. Comando que não existe: status 127. */
export type Executor = (cmd: string, args: readonly string[], entrada?: string) => Resultado;

export const executar: Executor = (cmd, args, entrada) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', windowsHide: true, timeout: 60_000, ...(entrada !== undefined ? { input: entrada } : { stdio: ['ignore', 'pipe', 'pipe'] }) });
  if (r.error) return { status: (r.error as NodeJS.ErrnoException).code === 'ENOENT' ? 127 : 1, stdout: '', stderr: r.error.message };
  return { status: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
};

/** O sistema onde a agenda vai: no Linux, o systemd do usuário se ele responde; senão o cron. */
export function sistemaDaMaquina(plataforma: NodeJS.Platform = process.platform, ex: Executor = executar): SistemaDaAgenda | undefined {
  if (plataforma === 'win32') return 'windows';
  if (plataforma === 'darwin') return 'macos';
  if (ex('systemctl', ['--user', 'show-environment']).status === 0) return 'linux-systemd';
  const cron = ex('crontab', ['-l']);
  return cron.status === 127 ? undefined : 'linux-cron';
}

export class FalhaNaAgenda extends Error {}

/** Roda os passos em ordem. O que não pode falhar e falha para tudo, com a mensagem do sistema. */
export function rodarPassos(passos: readonly Passo[], ex: Executor = executar): void {
  for (const p of passos) {
    if ('crontab' in p) {
      const atual = ex('crontab', ['-l']);
      const texto = atual.status === 0 ? atual.stdout : '';
      const novo = p.crontab === 'por' ? crontabCom(texto, p.marca, p.linha!) : crontabSem(texto, p.marca);
      if (p.crontab === 'tirar' && novo === texto) continue;
      const r = ex('crontab', ['-'], novo.endsWith('\n') || !novo ? novo : `${novo}\n`);
      if (r.status !== 0) throw new FalhaNaAgenda(`o crontab recusou: ${r.stderr.trim() || `saiu com ${r.status}`}`);
      continue;
    }
    const r = ex(p.cmd, p.args);
    if (r.status !== 0 && !p.ignorarFalha) throw new FalhaNaAgenda(`${p.cmd} recusou: ${(r.stderr || r.stdout).trim().split(/\r?\n/).at(-1) || `saiu com ${r.status}`}`);
  }
}

/** A tarefa existe no sistema? */
export function tarefaExiste(plano: PlanoDaTarefa, ex: Executor = executar): boolean {
  const p = plano.existe;
  if ('crontab' in p) {
    const r = ex('crontab', ['-l']);
    return r.status === 0 && r.stdout.split(/\r?\n/).some((l) => l.trimEnd().endsWith(p.marca));
  }
  return ex(p.cmd, p.args).status === 0;
}

// ---------------------------------------------------------------------------------------------------------
// O lançador e a configuração da tarefa

/** O lançador que vem com o Ronda (copiado para o projeto). */
export const LANCADOR_DO_RONDA = join(import.meta.dirname, 'lancador.mts');

export const arquivosDoLancador = (dadosDir: string) => ({ lancador: join(pastaDaAgenda(dadosDir), 'atualizar.mts'), config: join(pastaDaAgenda(dadosDir), 'lancador.json') });

/** Copia o lançador para o projeto, se ele mudou (o Ronda novo traz o lançador novo). Diz se gravou. */
export function copiarLancador(dadosDir: string): boolean {
  const { lancador } = arquivosDoLancador(dadosDir);
  const novo = readFileSync(LANCADOR_DO_RONDA, 'utf8');
  if (existsSync(lancador) && readFileSync(lancador, 'utf8') === novo) return false;
  mkdirSync(dirname(lancador), { recursive: true });
  writeFileAtomic(lancador, novo);
  return true;
}

export function gravarConfigDoLancador(dadosDir: string, cfg: ConfigDoLancador): void {
  writeFileAtomic(arquivosDoLancador(dadosDir).config, `${JSON.stringify(cfg, null, 2)}\n`);
}

/** Um programa no PATH (no Windows, só o .exe: o node de verdade, não um atalho .cmd). */
export function acharNoPath(nome: string, env: NodeJS.ProcessEnv = process.env, plataforma: NodeJS.Platform = process.platform): string | undefined {
  const sep = plataforma === 'win32' ? ';' : ':';
  const juntar = plataforma === 'win32' ? win32.join : posix.join;
  const dirs = (env.PATH ?? env.Path ?? '').split(sep).filter(Boolean);
  const ext = plataforma === 'win32' ? ['.exe'] : [''];
  for (const d of dirs) {
    for (const e of ext) {
      const f = juntar(d, `${nome}${e}`);
      try {
        if (statSync(f).isFile()) return f;
      } catch {
        // não está aqui
      }
    }
  }
  return undefined;
}

/**
 * O node que a tarefa usa: o do PATH, quando é o mesmo que roda agora (o atalho estável, que sobrevive à atualização
 * do Node, como o /opt/homebrew/bin/node); senão, o que roda agora (é o que se sabe que serve).
 */
export function nodeDaTarefa(env: NodeJS.ProcessEnv = process.env): string {
  const doPath = acharNoPath('node', env);
  try {
    if (doPath && realpathSync(doPath) === realpathSync(process.execPath)) return doPath;
  } catch {
    // o do PATH sumiu no meio
  }
  return process.execPath;
}

/** As pastas do PATH da tarefa: a do node, a do git e, fora do Windows, as de sempre. */
export function pathDaTarefa(node: string, git: string | undefined, plataforma: NodeJS.Platform = process.platform): string[] {
  const dn = plataforma === 'win32' ? win32.dirname : posix.dirname;
  const base = plataforma === 'win32' ? [] : plataforma === 'darwin' ? ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'] : ['/usr/local/bin', '/usr/bin', '/bin'];
  return [...new Set([dn(node), ...(git ? [dn(git)] : []), ...base])];
}

/** A pasta do Claude Code: CLAUDE_CONFIG_DIR, ou ~/.claude. */
export const pastaDoClaude = (env: NodeJS.ProcessEnv = process.env): string => env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');

/** Um nome por projeto: o nome que a pessoa vê e um pedaço do caminho (dois projetos com o mesmo nome não brigam). */
export function nomesDaTarefa(projeto: string, nome: string): { nome: string; rotulo: string } {
  const id = createHash('sha256').update(projeto.toLowerCase()).digest('hex').slice(0, 6);
  const slug =
    nome
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'projeto';
  return { nome: `Ronda - ${slug} (${id})`, rotulo: `ronda-${slug}-${id}` };
}

/** Grava os arquivos do plano. */
export function gravarArquivos(plano: PlanoDaTarefa): void {
  for (const a of plano.arquivos) {
    mkdirSync(dirname(a.caminho), { recursive: true });
    writeFileSync(a.caminho, a.conteudo);
  }
}

/** Apaga os arquivos do plano (os que existirem). */
export function apagarArquivos(plano: PlanoDaTarefa): void {
  for (const a of plano.arquivos) rmSync(a.caminho, { force: true });
}

