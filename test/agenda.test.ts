// A atualização automática: o `ronda atualizar` (mecânico, calado, o erro no painel), a tarefa gerada para cada
// sistema operacional, o lançador que acha o Ronda instalado mais novo e os comandos da agenda.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  arquivosDoLancador,
  cronDoIntervalo,
  crontabCom,
  crontabSem,
  fraseDoErro,
  lerAgenda,
  nomesDaTarefa,
  ondeDoRemoto,
  planoDaTarefa,
  rodarPassos,
  tarefaDoCron,
  tarefaDoMacos,
  tarefaDoSystemd,
  tarefaDoWindows,
  tipoDoErro,
  type ConfigDaTarefa,
  type Executor,
} from '../src/agenda.ts';
import { RONDA_DIR } from '../src/cli.ts';
import { runAgenda, runAtualizar } from '../src/comandos/agenda.ts';
import { acharRonda, chaveDoPlugin, compararVersoes } from '../src/lancador.mts';
import { lerSituacao, type Situacao } from '../src/painel/dados.ts';
import { paginaDaSituacao } from '../src/painel/pagina.ts';
import { lerCodigoLido } from '../src/producao.ts';
import { abrirPasta } from '../src/projeto.ts';

function git(dir: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=Teste', '-c', 'user.email=teste@exemplo.test', '-c', 'init.defaultBranch=main', '-c', 'core.autocrlf=false', '-C', dir, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

/** Um projeto já inspecionado (com .ronda/) num repositório git com remoto local, e a cópia de quem publica. */
function projeto(): { raiz: string; remoto: string; outra: string; dados: string } {
  const base = mkdtempSync(join(tmpdir(), 'ronda-agenda-'));
  const remoto = join(base, 'remoto.git');
  const semente = join(base, 'semente');
  mkdirSync(join(semente, 'app'), { recursive: true });
  git(base, 'init', '--quiet', '--bare', '-b', 'main', remoto);
  git(semente, 'init', '--quiet', '-b', 'main');
  writeFileSync(join(semente, 'app', 'contas.ts'), 'export const contas = 1;\n');
  writeFileSync(join(semente, 'package.json'), '{ "name": "loja-de-teste" }\n');
  git(semente, 'add', '-A');
  git(semente, 'commit', '--quiet', '-m', 'base');
  git(semente, 'remote', 'add', 'origin', remoto);
  git(semente, 'push', '--quiet', 'origin', 'main');
  const raiz = join(base, 'trabalho');
  const outra = join(base, 'outra');
  git(base, 'clone', '--quiet', remoto, raiz);
  git(base, 'clone', '--quiet', remoto, outra);
  mkdirSync(join(raiz, '.ronda', 'dados'), { recursive: true });
  writeFileSync(join(raiz, '.ronda', '.gitignore'), 'dados/\n');
  return { raiz, remoto, outra, dados: join(raiz, '.ronda', 'dados') };
}

function publicar(outra: string, rel: string, texto: string): void {
  git(outra, 'pull', '--quiet', 'origin', 'main');
  writeFileSync(join(outra, ...rel.split('/')), texto);
  git(outra, 'add', '-A');
  git(outra, 'commit', '--quiet', '-m', 'publica');
  git(outra, 'push', '--quiet', 'origin', 'main');
}

/** Todos os arquivos de uma pasta (relativos), para conferir que nada fora de .ronda/dados mudou. */
function arquivos(dir: string, prefixo = ''): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? arquivos(join(dir, d.name), `${prefixo}${d.name}/`) : [`${prefixo}${d.name}`]));
}

// ---------------------------------------------------------------------------------------------------------
// ronda atualizar

test('atualizar: busca o ar, grava agenda.json e o painel, calado, sem nada fora de .ronda/dados', () => {
  const p = projeto();
  const foraAntes = arquivos(p.raiz).filter((f) => !f.startsWith('.ronda/dados/') && !f.startsWith('.git/'));
  const saida: string[] = [];
  const r = runAtualizar(p.raiz, { agora: new Date('2026-12-05T14:05:00Z') }, (l) => saida.push(l));
  assert.equal(r, 0);
  assert.deepEqual(saida, []);
  const a = lerAgenda(p.dados)!;
  assert.equal(a.ligada, false);
  assert.equal(a.ultimo_sucesso, '2026-12-05T14:05:00.000Z');
  assert.equal(a.ultima_execucao, '2026-12-05T14:05:00.000Z');
  assert.equal(a.ultimo_erro, undefined);
  assert.equal(lerCodigoLido(p.dados)?.origem, 'producao');
  assert.ok(existsSync(join(p.dados, 'situacao.html')));
  // A descoberta da branch não vai para .ronda/producao.json: a atualização só escreve em .ronda/dados.
  const foraDepois = arquivos(p.raiz).filter((f) => !f.startsWith('.ronda/dados/') && !f.startsWith('.git/'));
  assert.deepEqual(foraDepois, foraAntes);
});

test('atualizar: o fetch que falha não apaga nada, anota o erro e o painel o mostra; voltando, o erro sai', () => {
  const p = projeto();
  writeFileSync(join(p.dados, 'agenda.json'), JSON.stringify({ versao: 1, ligada: true, a_cada_min: 60, ligada_em: '2026-12-05T10:00:00.000Z' }));
  assert.equal(runAtualizar(p.raiz, { agora: new Date('2026-12-05T14:05:00Z') }, () => {}), 0);
  const lido = lerCodigoLido(p.dados)!;
  git(p.raiz, 'remote', 'set-url', 'origin', join(p.remoto, 'nao-existe'));
  const erros: string[] = [];
  assert.equal(runAtualizar(p.raiz, { agora: new Date('2026-12-05T15:05:00Z') }, () => {}, (l) => erros.push(l)), 1);
  assert.equal(erros.length, 1);
  assert.match(erros[0]!, /^Não consegui ler o repositório desde 05\/12\/2026/);
  const a = lerAgenda(p.dados)!;
  assert.equal(a.ultimo_sucesso, '2026-12-05T14:05:00.000Z');
  assert.equal(a.ultimo_erro?.desde, '2026-12-05T14:05:00.000Z');
  assert.equal(a.ultimo_erro?.quando, '2026-12-05T15:05:00.000Z');
  // Nada se perdeu: a versão lida continua a mesma, com o código no lugar.
  const depois = lerCodigoLido(p.dados)!;
  assert.equal(depois.commit, lido.commit);
  assert.equal(depois.origem, 'producao');
  assert.ok(existsSync(join(depois.pasta, 'app', 'contas.ts')));
  const html = readFileSync(join(p.dados, 'situacao.html'), 'utf8');
  assert.match(html, /class="vigia v-erro"/);
  assert.match(html, /Não consegui ler o repositório desde /);
  // Uma segunda falha mantém o "desde"; o sucesso limpa o erro.
  runAtualizar(p.raiz, { agora: new Date('2026-12-05T16:05:00Z') }, () => {}, () => {});
  assert.equal(lerAgenda(p.dados)!.ultimo_erro?.desde, '2026-12-05T14:05:00.000Z');
  git(p.raiz, 'remote', 'set-url', 'origin', p.remoto);
  assert.equal(runAtualizar(p.raiz, { agora: new Date('2026-12-05T17:05:00Z') }, () => {}), 0);
  assert.equal(lerAgenda(p.dados)!.ultimo_erro, undefined);
  assert.match(readFileSync(join(p.dados, 'situacao.html'), 'utf8'), /class="vigia v-ligada"/);
});

test('atualizar: a produção andou e o painel marca a área, sem inspeção nenhuma', () => {
  const p = projeto();
  runAtualizar(p.raiz, {}, () => {});
  const antes = lerCodigoLido(p.dados)!;
  writeFileSync(
    join(p.raiz, '.ronda', 'partes.json'),
    JSON.stringify({ versao: 1, areas: [{ nome: 'contas', titulo: 'Contas' }], partes: [{ id: 'tela contas', tipo: 'tela', nome: 'contas', area: 'contas', onde: ['app/contas.ts'] }] }),
  );
  mkdirSync(join(p.dados, 'inspecoes'), { recursive: true });
  writeFileSync(join(p.dados, 'inspecoes', 'x-contas.json'), JSON.stringify({ date: '2026-12-04T11:00:00.000Z', area: 'contas', scope: 'x', who: 'a', commit: antes.commit }));
  runAtualizar(p.raiz, {}, () => {});
  assert.match(readFileSync(join(p.dados, 'situacao.html'), 'utf8'), /class="sinal si-em-dia"/);
  publicar(p.outra, 'app/contas.ts', 'export const contas = 2;\n');
  runAtualizar(p.raiz, {}, () => {});
  const html = readFileSync(join(p.dados, 'situacao.html'), 'utf8');
  assert.match(html, /class="sinal si-mudou"/);
  assert.match(html, /O código desta área mudou no ar depois da inspeção de 04\/12\/2026/);
});

test('atualizar: projeto sem .ronda/ é recusado e nada é criado', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ronda-sem-'));
  assert.throws(() => runAtualizar(dir, {}, () => {}), /ainda não inspecionou/);
  assert.equal(existsSync(join(dir, '.ronda')), false);
});

test('o erro do git em um tipo, e a frase curta com o que fazer', () => {
  assert.equal(tipoDoErro("fatal: could not read Username for 'https://github.com': terminal prompts disabled"), 'credencial');
  assert.equal(tipoDoErro('git@github.com: Permission denied (publickey).'), 'credencial');
  assert.equal(tipoDoErro("fatal: unable to access 'https://github.com/a/b/': The requested URL returned error: 403"), 'credencial');
  assert.equal(tipoDoErro("fatal: unable to access 'https://github.com/a/b/': Could not resolve host: github.com"), 'rede');
  assert.equal(tipoDoErro('o git não respondeu a tempo'), 'rede');
  assert.equal(tipoDoErro("fatal: couldn't find remote ref main"), 'outro');
  assert.equal(ondeDoRemoto('git@github.com:a/b.git'), 'GitHub');
  assert.equal(ondeDoRemoto('https://gitlab.com/a/b'), 'GitLab');
  assert.equal(ondeDoRemoto('/srv/remoto.git'), 'repositório');
  const hora = () => '14:05';
  const base = { quando: 'x', desde: 'y', onde: 'GitHub' };
  assert.equal(fraseDoErro({ ...base, tipo: 'rede' }, hora), 'Não consegui ler o GitHub desde 14:05: sem conexão.');
  assert.match(fraseDoErro({ ...base, tipo: 'credencial' }, hora), /^Não consegui ler o GitHub desde 14:05: o acesso pede login\. Peça ao Claude “confere o acesso do git ao repositório”\.$/);
  assert.equal(fraseDoErro({ ...base, tipo: 'outro' }, hora), 'Não consegui ler o GitHub desde 14:05.');
});

// ---------------------------------------------------------------------------------------------------------
// A tarefa de cada sistema

const cfg = (o: Partial<ConfigDaTarefa> = {}): ConfigDaTarefa => ({
  nome: 'Ronda - loja (a1b2c3)',
  rotulo: 'ronda-loja-a1b2c3',
  node: '/opt/homebrew/bin/node',
  lancador: '/Users/ana/loja/.ronda/dados/agenda/atualizar.mts',
  projeto: '/Users/ana/loja',
  aCada: 60,
  path: ['/opt/homebrew/bin', '/usr/bin', '/bin'],
  home: '/Users/ana',
  agora: new Date(2026, 11, 5, 14, 5),
  uid: 501,
  ...o,
});

test('Windows: XML do Agendador do usuário, sem administrador, pelo conhost sem janela, e o schtasks para ligar e tirar', () => {
  const plano = tarefaDoWindows(
    cfg({ node: 'C:\\Program Files\\nodejs\\node.exe', lancador: 'C:\\Users\\ana\\loja & cia\\.ronda\\dados\\agenda\\atualizar.mts', projeto: 'C:\\Users\\ana\\loja & cia', systemRoot: 'C:\\Windows', aCada: 30 }),
  );
  assert.equal(plano.sistema, 'windows');
  const arq = plano.arquivos[0]!;
  assert.equal(arq.caminho, 'C:\\Users\\ana\\loja & cia\\.ronda\\dados\\agenda\\tarefa.xml');
  const buf = arq.conteudo as Buffer;
  assert.deepEqual([...buf.subarray(0, 2)], [0xff, 0xfe]);
  const xml = buf.subarray(2).toString('utf16le');
  assert.match(xml, /<LogonType>InteractiveToken<\/LogonType>/);
  assert.match(xml, /<RunLevel>LeastPrivilege<\/RunLevel>/);
  assert.match(xml, /<Interval>PT30M<\/Interval>/);
  assert.match(xml, /<StartBoundary>2026-12-05T14:05:00<\/StartBoundary>/);
  assert.match(xml, /<MultipleInstancesPolicy>IgnoreNew<\/MultipleInstancesPolicy>/);
  assert.match(xml, /<Command>C:\\Windows\\System32\\conhost\.exe<\/Command>/);
  assert.match(xml, /<Arguments>--headless &quot;C:\\Program Files\\nodejs\\node\.exe&quot; &quot;C:\\Users\\ana\\loja &amp; cia\\\.ronda\\dados\\agenda\\atualizar\.mts&quot;<\/Arguments>/);
  assert.match(xml, /<WorkingDirectory>C:\\Users\\ana\\loja &amp; cia<\/WorkingDirectory>/);
  assert.doesNotMatch(xml, /HighestAvailable|<UserId>|<Password>/);
  assert.deepEqual(plano.ligar, [{ cmd: 'schtasks', args: ['/Create', '/TN', 'Ronda - loja (a1b2c3)', '/XML', arq.caminho, '/F'] }]);
  assert.deepEqual(plano.desligar, [{ cmd: 'schtasks', args: ['/Delete', '/TN', 'Ronda - loja (a1b2c3)', '/F'], ignorarFalha: true }]);
  assert.deepEqual(plano.existe, { cmd: 'schtasks', args: ['/Query', '/TN', 'Ronda - loja (a1b2c3)'] });
});

test('macOS: o LaunchAgent do usuário com o PATH, o intervalo e o launchctl bootstrap/bootout', () => {
  const plano = tarefaDoMacos(cfg());
  const plist = plano.arquivos[0]!;
  assert.equal(plist.caminho, '/Users/ana/Library/LaunchAgents/ronda-loja-a1b2c3.plist');
  const t = plist.conteudo as string;
  assert.match(t, /<key>Label<\/key><string>ronda-loja-a1b2c3<\/string>/);
  assert.match(t, /<array>\s*<string>\/opt\/homebrew\/bin\/node<\/string>\s*<string>\/Users\/ana\/loja\/\.ronda\/dados\/agenda\/atualizar\.mts<\/string>\s*<\/array>/);
  assert.match(t, /<key>WorkingDirectory<\/key><string>\/Users\/ana\/loja<\/string>/);
  assert.match(t, /<key>PATH<\/key><string>\/opt\/homebrew\/bin:\/usr\/bin:\/bin<\/string>/);
  assert.match(t, /<key>StartInterval<\/key><integer>3600<\/integer>/);
  assert.match(t, /<key>RunAtLoad<\/key><false\/>/);
  assert.deepEqual(plano.ligar, [
    { cmd: 'launchctl', args: ['bootout', 'gui/501/ronda-loja-a1b2c3'], ignorarFalha: true },
    { cmd: 'launchctl', args: ['bootstrap', 'gui/501', plist.caminho] },
  ]);
  assert.deepEqual(plano.desligar, [{ cmd: 'launchctl', args: ['bootout', 'gui/501/ronda-loja-a1b2c3'], ignorarFalha: true }]);
});

test('Linux com systemd: o serviço e o timer do usuário, com aspas e % escapados', () => {
  const plano = tarefaDoSystemd(cfg({ home: '/home/ana', projeto: '/home/ana/loja 100%', node: '/usr/bin/node', lancador: '/home/ana/loja 100%/.ronda/dados/agenda/atualizar.mts', path: ['/usr/bin', '/bin'], aCada: 90 }));
  const [servico, timer] = plano.arquivos;
  assert.equal(servico!.caminho, '/home/ana/.config/systemd/user/ronda-loja-a1b2c3.service');
  assert.equal(timer!.caminho, '/home/ana/.config/systemd/user/ronda-loja-a1b2c3.timer');
  assert.match(servico!.conteudo as string, /^Type=oneshot$/m);
  assert.match(servico!.conteudo as string, /^WorkingDirectory=\/home\/ana\/loja 100%%$/m);
  assert.match(servico!.conteudo as string, /^ExecStart="\/usr\/bin\/node" "\/home\/ana\/loja 100%%\/\.ronda\/dados\/agenda\/atualizar\.mts"$/m);
  assert.match(servico!.conteudo as string, /^Environment="PATH=\/usr\/bin:\/bin"$/m);
  assert.match(timer!.conteudo as string, /^OnUnitActiveSec=90min$/m);
  assert.match(timer!.conteudo as string, /^WantedBy=timers\.target$/m);
  assert.deepEqual(plano.ligar, [
    { cmd: 'systemctl', args: ['--user', 'daemon-reload'] },
    { cmd: 'systemctl', args: ['--user', 'enable', '--now', 'ronda-loja-a1b2c3.timer'] },
  ]);
  assert.deepEqual(plano.desligar[0], { cmd: 'systemctl', args: ['--user', 'disable', '--now', 'ronda-loja-a1b2c3.timer'], ignorarFalha: true });
  // XDG_CONFIG_HOME manda onde ficam as units.
  assert.equal(tarefaDoSystemd(cfg({ configHome: '/x/conf' })).arquivos[0]!.caminho, '/x/conf/systemd/user/ronda-loja-a1b2c3.service');
});

test('Linux sem systemd: a linha do crontab do usuário, marcada, e o resto do crontab intacto', () => {
  assert.equal(cronDoIntervalo(15), '*/15 * * * *');
  assert.equal(cronDoIntervalo(60, 7), '7 * * * *');
  assert.equal(cronDoIntervalo(180, 7), '7 */3 * * *');
  assert.equal(cronDoIntervalo(1440, 7), '7 3 * * *');
  const plano = tarefaDoCron(cfg({ projeto: "/home/ana/loja d'ouro", node: '/usr/bin/node', lancador: "/home/ana/loja d'ouro/.ronda/dados/agenda/atualizar.mts", path: ['/usr/bin', '/bin'] }));
  const passo = plano.ligar[0]!;
  assert.ok('crontab' in passo);
  assert.equal(
    passo.linha,
    `${cronDoIntervalo(60, 0xc3)} cd '/home/ana/loja d'\\''ouro' && PATH='/usr/bin:/bin' '/usr/bin/node' '/home/ana/loja d'\\''ouro/.ronda/dados/agenda/atualizar.mts' >/dev/null 2>&1 # ronda:ronda-loja-a1b2c3`,
  );
  const outro = 'MAILTO=""\n0 1 * * * backup.sh\n';
  const com = crontabCom(outro, passo.marca, passo.linha!);
  assert.equal(com, `${outro}${passo.linha}\n`);
  // Ligar de novo troca a linha, não duplica; desligar tira só ela.
  assert.equal(crontabCom(com, passo.marca, passo.linha!), com);
  assert.equal(crontabSem(com, passo.marca), outro);
  // O executor: lê o crontab, põe e tira.
  let crontab = outro;
  const ex: Executor = (cmd, args, entrada) => {
    assert.equal(cmd, 'crontab');
    if (args[0] === '-l') return { status: 0, stdout: crontab, stderr: '' };
    crontab = entrada ?? '';
    return { status: 0, stdout: '', stderr: '' };
  };
  rodarPassos(plano.ligar, ex);
  assert.equal(crontab, com);
  rodarPassos(plano.desligar, ex);
  assert.equal(crontab, outro);
});

test('o nome da tarefa: um por projeto, legível, sem acento', () => {
  const a = nomesDaTarefa('/home/ana/loja', 'Loja São João');
  assert.match(a.nome, /^Ronda - loja-sao-joao \([0-9a-f]{6}\)$/);
  assert.match(a.rotulo, /^ronda-loja-sao-joao-[0-9a-f]{6}$/);
  assert.notEqual(nomesDaTarefa('/home/bia/loja', 'Loja São João').rotulo, a.rotulo);
  assert.deepEqual(planoDaTarefa('windows', cfg()).sistema, 'windows');
});

// ---------------------------------------------------------------------------------------------------------
// O lançador: o Ronda instalado mais novo

/** Tira só o link (symlink ou junção), nunca o que ele aponta: nenhum dos dois apaga pasta com conteúdo. */
function tirarLink(link: string): void {
  try {
    unlinkSync(link);
  } catch {
    rmdirSync(link);
  }
}

/** Uma pasta do Claude Code de mentira: o Ronda nas versões pedidas, no cache de um marketplace (plugin.json e cli.ts). */
function claudeDeTeste(versoes: string[], marketplace = 'ronda', claude = mkdtempSync(join(tmpdir(), 'ronda-claude-'))): { claude: string; cache: string } {
  const cache = join(claude, 'plugins', 'cache', marketplace, 'ronda');
  for (const v of versoes) {
    mkdirSync(join(cache, v, '.claude-plugin'), { recursive: true });
    mkdirSync(join(cache, v, 'src'), { recursive: true });
    writeFileSync(join(cache, v, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'ronda', version: v }));
    writeFileSync(join(cache, v, 'src', 'cli.ts'), '');
  }
  return { claude, cache };
}

/** O installed_plugins.json de mentira: cada chave com a pasta instalada. */
function instalados(claude: string, plugins: Record<string, string>): void {
  mkdirSync(join(claude, 'plugins'), { recursive: true });
  writeFileSync(join(claude, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: Object.fromEntries(Object.entries(plugins).map(([k, dir]) => [k, [{ scope: 'user', installPath: dir }]])) }));
}

test('o lançador acha o Ronda mais novo da MESMA origem: o plugin atualizou e a pasta de quem ligou sumiu', () => {
  assert.ok(compararVersoes('1.10.0', '1.9.9') > 0);
  const { claude, cache } = claudeDeTeste(['1.5.0', '1.6.0', '0.3.0']);
  instalados(claude, { 'ronda@ronda': join(cache, '1.6.0') });
  assert.equal(chaveDoPlugin(join(cache, '1.5.0'), claude), 'ronda@ronda');
  const cfg = { ronda: join(cache, '1.5.0'), claude, plugin: 'ronda@ronda' };
  assert.equal(acharRonda(cfg), join(cache, '1.6.0'));
  rmSync(join(cache, '1.5.0'), { recursive: true });
  rmSync(join(cache, '1.6.0'), { recursive: true });
  assert.equal(acharRonda(cfg), join(cache, '0.3.0'));
  // Quem ligou foi um clone do repositório (fora dos plugins): é ele, e só ele.
  assert.equal(chaveDoPlugin(RONDA_DIR, claude), undefined);
  assert.equal(acharRonda({ ronda: RONDA_DIR, claude }), RONDA_DIR);
});

test('o lançador nunca roda um "ronda" de outro marketplace, nem com versão maior; a chave desinstalada não roda nada', () => {
  const { claude, cache } = claudeDeTeste(['1.6.0']);
  const { cache: alheio } = claudeDeTeste(['99.0.0'], 'outro-marketplace', claude);
  instalados(claude, { 'ronda@ronda': join(cache, '1.6.0'), 'ronda@outro-marketplace': join(alheio, '99.0.0') });
  const cfg = { ronda: join(cache, '1.5.0'), claude, plugin: 'ronda@ronda' };
  assert.equal(acharRonda(cfg), join(cache, '1.6.0'));
  // A mesma chave numa versão nova é usada.
  claudeDeTeste(['1.7.0'], 'ronda', claude);
  assert.equal(acharRonda(cfg), join(cache, '1.7.0'));
  // O installed_plugins.json da nossa chave apontando para fora do cache dela: ignorado.
  instalados(claude, { 'ronda@ronda': join(alheio, '99.0.0'), 'ronda@outro-marketplace': join(alheio, '99.0.0') });
  assert.equal(acharRonda(cfg), join(cache, '1.7.0'));
  // A chave desinstalada: nenhum, mesmo com o outro "ronda" instalado e as pastas velhas no cache.
  instalados(claude, { 'ronda@outro-marketplace': join(alheio, '99.0.0') });
  assert.equal(acharRonda(cfg), undefined);
  assert.equal(chaveDoPlugin(join(cache, '1.6.0'), claude), undefined);
  // Sem a chave e com a pasta dentro dos plugins (configuração estranha): nenhum, nada de varrer.
  assert.equal(acharRonda({ ronda: join(cache, '1.6.0'), claude }), undefined);
  // Uma chave que tenta sair do cache: recusada.
  assert.equal(acharRonda({ ...cfg, plugin: 'ronda@..' }), undefined);
});

test('o lançador de verdade, como a tarefa roda: o plugin atualizou, ele acha o novo e atualiza o painel', () => {
  const p = projeto();
  const { claude, cache } = claudeDeTeste([]);
  // O "1.5.0" que ligou a agenda já foi apagado pela atualização; o "novo" é este Ronda (um link para ele). Um "ronda"
  // de outro marketplace, com versão maior e um cli.ts que só grava uma marca, nunca roda.
  mkdirSync(cache, { recursive: true });
  symlinkSync(RONDA_DIR, join(cache, '9.0.0'), 'junction');
  const { cache: alheio } = claudeDeTeste(['99.0.0'], 'outro-marketplace', claude);
  const marca = join(p.dados, 'rodou-o-alheio');
  writeFileSync(join(alheio, '99.0.0', 'src', 'cli.ts'), `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(marca)}, 'sim');\nexport const rodar = () => 0;\n`);
  instalados(claude, { 'ronda@ronda': join(cache, '9.0.0'), 'ronda@outro-marketplace': join(alheio, '99.0.0') });
  const { lancador, config } = arquivosDoLancador(p.dados);
  mkdirSync(join(p.dados, 'agenda'), { recursive: true });
  cpSync(join(RONDA_DIR, 'src', 'lancador.mts'), lancador);
  writeFileSync(config, JSON.stringify({ versao: 1, projeto: p.raiz, ronda: join(cache, '1.5.0'), plugin: 'ronda@ronda', claude, path: [] }));
  writeFileSync(join(p.dados, 'agenda.json'), JSON.stringify({ versao: 1, ligada: true, a_cada_min: 60 }));
  const r = spawnSync(process.execPath, [lancador], { cwd: tmpdir(), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '');
  assert.ok(lerAgenda(p.dados)?.ultimo_sucesso);
  assert.match(readFileSync(join(p.dados, 'situacao.html'), 'utf8'), /Acompanhando o que está no ar/);
  // A nossa chave desinstalada: o lançador não cai no outro "ronda"; anota o erro em agenda.json e sai com 1.
  tirarLink(join(cache, '9.0.0'));
  instalados(claude, { 'ronda@outro-marketplace': join(alheio, '99.0.0') });
  const sem = spawnSync(process.execPath, [lancador], { cwd: tmpdir(), encoding: 'utf8' });
  assert.equal(sem.status, 1);
  assert.equal(lerAgenda(p.dados)?.ultimo_erro?.tipo, 'ronda');
  assert.equal(lerAgenda(p.dados)?.ultimo_erro?.detalhe, 'o Ronda que ligou a atualização não está mais instalado');
  assert.equal(existsSync(marca), false);
});

// ---------------------------------------------------------------------------------------------------------
// ronda agenda ligar | desligar | ver

test('agenda ligar, ver e desligar: grava a tarefa, roda a primeira atualização e tira tudo ao desligar', () => {
  const p = projeto();
  const chamadas: string[] = [];
  let existe = false;
  const ex: Executor = (cmd, args) => {
    chamadas.push(`${cmd} ${args.join(' ')}`);
    if (args[0] === '/Create') existe = true;
    if (args[0] === '/Delete') existe = false;
    if (args[0] === '/Query') return { status: existe ? 0 : 1, stdout: '', stderr: '' };
    return { status: 0, stdout: '', stderr: '' };
  };
  let primeira = 0;
  const o = { ronda: RONDA_DIR, sistema: 'windows' as const, executor: ex, env: { PATH: '', SystemRoot: 'C:\\Windows' }, agora: new Date('2026-12-05T14:05:00Z'), atualizar: () => (primeira++, 0) };
  const saida: string[] = [];
  assert.throws(() => runAgenda(p.raiz, 'ligar', { ...o, aCada: '5' }, () => {}), /de 15 a 1440/);
  assert.equal(runAgenda(p.raiz, 'ligar', o, (l) => saida.push(l)), 0);
  assert.equal(primeira, 1);
  assert.match(saida.join('\n'), /Atualização automática ligada: a cada 60 min/);
  assert.match(saida.join('\n'), /no Agendador de Tarefas do Windows, como "Ronda - loja-de-teste \([0-9a-f]{6}\)"/);
  const a = lerAgenda(p.dados)!;
  assert.equal(a.ligada, true);
  assert.equal(a.sistema, 'windows');
  assert.match(a.tarefa!, /^Ronda - loja-de-teste/);
  const { lancador, config } = arquivosDoLancador(p.dados);
  assert.equal(readFileSync(lancador, 'utf8'), readFileSync(join(RONDA_DIR, 'src', 'lancador.mts'), 'utf8'));
  assert.equal(JSON.parse(readFileSync(config, 'utf8')).projeto, p.raiz);
  assert.ok(existsSync(join(p.dados, 'agenda', 'tarefa.xml')));
  assert.ok(chamadas.some((c) => c.startsWith('schtasks /Create /TN Ronda - loja-de-teste')));

  const ver: string[] = [];
  runAgenda(p.raiz, 'ver', o, (l) => ver.push(l));
  assert.match(ver.join('\n'), /^Ligada: a cada 60 min/);
  assert.doesNotMatch(ver.join('\n'), /não está mais no sistema/);

  const fim: string[] = [];
  assert.equal(runAgenda(p.raiz, 'desligar', o, (l) => fim.push(l)), 0);
  assert.match(fim.join('\n'), /Atualização automática desligada: tirei a tarefa "Ronda - loja-de-teste/);
  assert.ok(chamadas.some((c) => c.startsWith('schtasks /Delete /TN Ronda - loja-de-teste')));
  assert.equal(existe, false);
  assert.equal(existsSync(join(p.dados, 'agenda')), false);
  assert.equal(lerAgenda(p.dados)!.ligada, false);
  assert.match(readFileSync(join(p.dados, 'situacao.html'), 'utf8'), /Painel parado na foto/);
  const depois: string[] = [];
  runAgenda(p.raiz, 'ver', o, (l) => depois.push(l));
  assert.match(depois.join('\n'), /^A atualização automática está desligada/);
});

test('agenda ligar que o sistema recusa não deixa nada para trás', () => {
  const p = projeto();
  const ex: Executor = () => ({ status: 1, stdout: '', stderr: 'ERRO: acesso negado.' });
  assert.throws(() => runAgenda(p.raiz, 'ligar', { ronda: RONDA_DIR, sistema: 'windows', executor: ex, env: { PATH: '' }, atualizar: () => 0 }, () => {}), /schtasks recusou: ERRO: acesso negado\./);
  assert.equal(existsSync(join(p.dados, 'agenda')), false);
  assert.equal(lerAgenda(p.dados)?.ligada ?? false, false);
});

// ---------------------------------------------------------------------------------------------------------
// O painel: o indicador ao lado de "Áreas" e o símbolo de cada área

/** Um projeto sem git com duas áreas: Contas, inspecionada, e Relatórios, nunca. */
function projetoDoPainel(agenda?: object): string {
  const raiz = mkdtempSync(join(tmpdir(), 'ronda-indicador-'));
  const dados = join(raiz, '.ronda', 'dados');
  mkdirSync(join(dados, 'inspecoes'), { recursive: true });
  writeFileSync(
    join(raiz, '.ronda', 'partes.json'),
    JSON.stringify({
      versao: 1,
      areas: [{ nome: 'contas', titulo: 'Contas' }, { nome: 'relatorios', titulo: 'Relatórios' }],
      partes: [
        { id: 'rota contas', tipo: 'rota', nome: 'GET /contas', area: 'contas' },
        { id: 'rota relatorios', tipo: 'rota', nome: 'GET /relatorios', area: 'relatorios' },
      ],
    }),
  );
  writeFileSync(join(dados, 'inspecoes', 'x-contas.json'), JSON.stringify({ date: '2026-12-04T11:00:00.000Z', area: 'contas', scope: 'x', who: 'a' }));
  if (agenda) writeFileSync(join(dados, 'agenda.json'), JSON.stringify(agenda));
  return raiz;
}

const doisD = (n: number) => String(n).padStart(2, '0');
const hhmm = (iso: string) => `${doisD(new Date(iso).getHours())}:${doisD(new Date(iso).getMinutes())}`;
const ddmm = (iso: string) => `${doisD(new Date(iso).getDate())}/${doisD(new Date(iso).getMonth() + 1)}`;
const AGORA = new Date('2026-12-05T15:00:00Z');

function pagina(raiz: string, mexer?: (s: Situacao) => void): string {
  const s = lerSituacao(abrirPasta(raiz), { agora: AGORA, semGit: true });
  mexer?.(s);
  return paginaDaSituacao(s);
}

test('indicador desligado: círculo cinza vazado, a foto e o "Como manter atualizado"; sem refresh', () => {
  const html = pagina(projetoDoPainel());
  assert.match(html, new RegExp(`<div class="areas-topo"><h2>Áreas</h2><div class="vigia v-desligada"><span class="luz" aria-hidden="true"></span><span>Painel parado na foto de ${ddmm(AGORA.toISOString())}, ${hhmm(AGORA.toISOString())}</span>`));
  assert.match(html, /<details class="vigia-mais"><summary>Como manter atualizado<\/summary><p class="vigia-texto">O painel não acompanha o que está no ar sozinho/);
  assert.match(html, /liga a atualização automática do Ronda/);
  assert.doesNotMatch(html, /http-equiv="refresh"/);
  assert.doesNotMatch(html, /<script/i);
  // A agenda desligada também é desligada, mesmo com erro antigo anotado.
  const off = pagina(projetoDoPainel({ versao: 1, ligada: false, a_cada_min: 60, ultimo_erro: { quando: '2026-12-05T14:00:00Z', desde: '2026-12-05T13:00:00Z', tipo: 'rede' } }));
  assert.match(off, /class="vigia v-desligada"/);
});

test('indicador ligado e em dia: círculo verde, "atualizado às" e o painel se recarrega sozinho', () => {
  const em = '2026-12-05T14:05:00.000Z';
  const html = pagina(projetoDoPainel({ versao: 1, ligada: true, a_cada_min: 60, ultimo_sucesso: em, ultima_execucao: em }));
  assert.match(html, new RegExp(`<p class="vigia v-ligada" role="status"><span class="luz" aria-hidden="true"></span><span>Acompanhando o que está no ar · atualizado às ${hhmm(em)}</span></p>`));
  assert.match(html, /<meta http-equiv="refresh" content="300">/);
  assert.doesNotMatch(html, /Como manter atualizado/);
  // De outro dia: "atualizado em DD/MM, HH:MM".
  const ontem = '2026-12-03T14:05:00.000Z';
  assert.match(pagina(projetoDoPainel({ versao: 1, ligada: true, a_cada_min: 60, ultimo_sucesso: ontem })), new RegExp(`atualizado em ${ddmm(ontem)}, ${hhmm(ontem)}`));
});

test('indicador com erro: círculo âmbar e a frase curta do erro; o erro antigo, já superado, não aparece', () => {
  const ok = '2026-12-05T14:05:00.000Z';
  const html = pagina(
    projetoDoPainel({ versao: 1, ligada: true, a_cada_min: 60, ultimo_sucesso: ok, ultimo_erro: { quando: '2026-12-05T14:55:00.000Z', desde: ok, tipo: 'rede', onde: 'GitHub', detalhe: 'Could not resolve host' } }),
  );
  assert.match(html, new RegExp(`<p class="vigia v-erro" role="status"><span class="luz" aria-hidden="true"></span><span>Não consegui ler o GitHub desde ${hhmm(ok)}: sem conexão\\.</span></p>`));
  assert.match(html, /<meta http-equiv="refresh" content="300">/);
  assert.doesNotMatch(html, /Could not resolve host/);
  const superado = pagina(projetoDoPainel({ versao: 1, ligada: true, a_cada_min: 60, ultimo_sucesso: ok, ultimo_erro: { quando: '2026-12-05T13:00:00.000Z', desde: ok, tipo: 'rede' } }));
  assert.match(superado, /class="vigia v-ligada"/);
});

test('o símbolo de cada área: verde em dia, âmbar mudou no ar, cinza vazado não inspecionada, com o balão no mouse e no foco', () => {
  const raiz = projetoDoPainel();
  const s = lerSituacao(abrirPasta(raiz), { agora: AGORA, semGit: true });
  assert.equal(s.areas.find((a) => a.nome === 'contas')?.sinal, 'em-dia');
  assert.equal(s.areas.find((a) => a.nome === 'relatorios')?.sinal, 'nunca');
  const html = paginaDaSituacao(s);
  assert.match(html, /<summary><span class="dica dica-area"><span class="sinal si-em-dia" tabindex="0" role="img" aria-label="Conferida na versão que está no ar \(inspecionada em 04\/12\/2026\)\."><\/span><span class="balao" aria-hidden="true">Conferida na versão que está no ar \(inspecionada em 04\/12\/2026\)\.<\/span><\/span><span class="status st-limpa">/);
  assert.match(html, /<span class="sinal si-nunca" tabindex="0" role="img" aria-label="Ainda não inspecionada\."><\/span>/);
  assert.match(html, /\.dica:hover \.balao, \.dica:focus-within \.balao \{ display:block; \}/);
  // A área cujo código mudou no ar: âmbar, e o chip antigo, redundante, saiu.
  const mudou = pagina(raiz, (x) => {
    const a = x.areas.find((y) => y.nome === 'contas')!;
    a.sinal = 'mudou';
    a.desatualizada = ['app/contas.ts'];
  });
  assert.match(mudou, /<span class="sinal si-mudou" tabindex="0" role="img" aria-label="O código desta área mudou no ar depois da inspeção de 04\/12\/2026: vale olhar de novo\."><\/span>/);
  assert.doesNotMatch(mudou, /chip-velha">mudou no ar depois da inspeção/);
});

test('agenda ligar pelo plugin grava a chave dele ("ronda@<marketplace>"); pelo plugin que o installed_plugins.json não lista, recusa', () => {
  const p = projeto();
  const { claude, cache } = claudeDeTeste(['1.6.0'], 'meu-marketplace');
  const ex: Executor = () => ({ status: 0, stdout: '', stderr: '' });
  const o = { ronda: join(cache, '1.6.0'), sistema: 'windows' as const, executor: ex, env: { PATH: '', CLAUDE_CONFIG_DIR: claude }, atualizar: () => 0 };
  assert.throws(() => runAgenda(p.raiz, 'ligar', o, () => {}), /não consegui confirmar de onde este Ronda foi instalado/);
  assert.equal(existsSync(join(p.dados, 'agenda')), false);
  instalados(claude, { 'ronda@meu-marketplace': join(cache, '1.6.0') });
  assert.equal(runAgenda(p.raiz, 'ligar', o, () => {}), 0);
  const cfg = JSON.parse(readFileSync(arquivosDoLancador(p.dados).config, 'utf8'));
  assert.equal(cfg.plugin, 'ronda@meu-marketplace');
  assert.equal(cfg.claude, claude);
});

test('agenda ligar, ver e desligar no macOS e no Linux (systemd e cron), com o sistema de mentira, em qualquer máquina', () => {
  for (const sistema of ['macos', 'linux-systemd', 'linux-cron'] as const) {
    const p = projeto();
    const home = mkdtempSync(join(tmpdir(), 'ronda-casa-'));
    let existe = false;
    let crontab = '0 1 * * * backup.sh\n';
    const ex: Executor = (cmd, args, entrada) => {
      const a = args.join(' ');
      if (cmd === 'crontab') {
        if (args[0] === '-l') return { status: 0, stdout: crontab, stderr: '' };
        crontab = entrada ?? '';
        return { status: 0, stdout: '', stderr: '' };
      }
      if (/^bootstrap |^--user enable --now /.test(a)) existe = true;
      if (/^bootout |^--user disable --now /.test(a)) existe = false;
      if (/^print |^--user is-enabled /.test(a)) return { status: existe ? 0 : 1, stdout: '', stderr: '' };
      return { status: 0, stdout: '', stderr: '' };
    };
    const o = { ronda: RONDA_DIR, sistema, executor: ex, env: { PATH: '' }, home, uid: 501, atualizar: () => 0 };
    assert.equal(runAgenda(p.raiz, 'ligar', o, () => {}), 0, sistema);
    const a = lerAgenda(p.dados)!;
    assert.equal(a.ligada, true);
    assert.equal(a.sistema, sistema);
    const arquivos =
      sistema === 'macos'
        ? [join(home, 'Library', 'LaunchAgents', `${a.rotulo}.plist`)]
        : sistema === 'linux-systemd'
          ? [join(home, '.config', 'systemd', 'user', `${a.rotulo}.service`), join(home, '.config', 'systemd', 'user', `${a.rotulo}.timer`)]
          : [];
    for (const f of arquivos) assert.ok(existsSync(f), `${sistema}: ${f}`);
    if (sistema === 'linux-cron') {
      assert.match(crontab, /^0 1 \* \* \* backup\.sh\n.* # ronda:ronda-loja-de-teste-[0-9a-f]{6}\n$/);
    } else assert.equal(existe, true, sistema);
    assert.ok(existsSync(arquivosDoLancador(p.dados).lancador));
    const ver: string[] = [];
    runAgenda(p.raiz, 'ver', o, (l) => ver.push(l));
    assert.match(ver.join('\n'), /^Ligada: a cada 60 min/);
    assert.doesNotMatch(ver.join('\n'), /não está mais no sistema/, sistema);
    assert.equal(runAgenda(p.raiz, 'desligar', o, () => {}), 0, sistema);
    for (const f of arquivos) assert.equal(existsSync(f), false, `${sistema}: ${f}`);
    if (sistema === 'linux-cron') assert.equal(crontab, '0 1 * * * backup.sh\n');
    else assert.equal(existe, false, sistema);
    assert.equal(existsSync(join(p.dados, 'agenda')), false);
    assert.equal(lerAgenda(p.dados)!.ligada, false);
  }
});
