import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { areasDosArquivos, lerHistorico, lerVisto, PARA_DA_RODADA, PROJETO_INTEIRO } from '../src/agenda.ts';
import { RONDA_DIR, rodar, SAIDA } from '../src/cli.ts';
import { cronDoIntervalo, runAgendaFim, runAgendaGatilho, runAgendaVer, schtasksDoIntervalo, scriptDoSistema } from '../src/comandos/agenda.ts';
import { abrirContexto } from '../src/contexto.ts';
import { exclusivoAtual, pegarExclusivo, soltarExclusivo } from '../src/exclusivo.ts';
import { reservarPista, soltarPista } from '../src/pista.ts';
import { lerPendencias, novaPendencia, responderPendencia } from '../src/pendencias.ts';
import { conferirPerfilCru, lerPerfil, perfilEmTexto } from '../src/perfil-projeto.ts';

const raiz = mkdtempSync(join(tmpdir(), 'ronda-agenda-'));
after(() => rmSync(raiz, { recursive: true, force: true }));

const PERFIL_DO_EXEMPLO = JSON.parse(readFileSync(join(RONDA_DIR, 'exemplo', '.ronda', 'perfil.json'), 'utf8'));
const git = (dir: string, ...args: string[]) =>
  execFileSync('git', ['-C', dir, '-c', 'user.name=teste', '-c', 'user.email=teste@exemplo.test', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

let n = 0;
/** Um projeto com git: config.toml, uma migration, o perfil do exemplo no nível pedido. */
function projeto(nivel = 4): string {
  const dir = join(raiz, `p${++n}`);
  mkdirSync(join(dir, 'supabase', 'migrations'), { recursive: true });
  mkdirSync(join(dir, '.ronda'), { recursive: true });
  writeFileSync(join(dir, 'supabase', 'config.toml'), 'project_id = "teste"\n[api]\nport = 56321\n');
  writeFileSync(join(dir, 'supabase', 'migrations', '20260101000000_inicio.sql'), 'create table tarefas (id uuid);\n');
  writeFileSync(join(dir, '.ronda', 'perfil.json'), JSON.stringify({ ...PERFIL_DO_EXEMPLO, automacao: nivel, agenda: { via: 'sistema', intervalo: 60 } }, null, 2));
  writeFileSync(join(dir, '.gitignore'), '.ronda/dados/\n');
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'inicio');
  return dir;
}

const dePe = async () => true;
const desligado = async () => false;

async function gatilho(dir: string, opcoes: { apiDePe?: (u: URL) => Promise<boolean>; soOlhar?: boolean } = {}) {
  const saida: string[] = [];
  const codigo = await runAgendaGatilho(abrirContexto(dir), { apiDePe: opcoes.apiDePe ?? dePe, ...(opcoes.soOlhar ? { soOlhar: true } : {}) }, (t) => saida.push(t));
  return { codigo, texto: saida.join('\n') };
}
const fim = (dir: string, resumo = 'ok', parou?: string) => runAgendaFim(abrirContexto(dir), { resumo, ...(parou ? { parou } : {}) }, () => {});

test('o perfil aceita a agenda (via e intervalo) e recusa o que não serve', () => {
  const ok = conferirPerfilCru({ ...PERFIL_DO_EXEMPLO, automacao: 4, agenda: { via: 'app' } });
  assert.deepEqual(ok.perfil?.agenda, { via: 'app', intervalo: 60 }, 'o intervalo padrão é 60 min');
  assert.match(conferirPerfilCru({ ...PERFIL_DO_EXEMPLO, agenda: { via: 'nuvem' } }).problemas.join(), /nuvem não serve/);
  assert.match(conferirPerfilCru({ ...PERFIL_DO_EXEMPLO, agenda: { via: 'loop', intervalo: 5 } }).problemas.join(), /de 15 a/);
  assert.equal(conferirPerfilCru(PERFIL_DO_EXEMPLO).perfil?.agenda, undefined, 'sem agenda, nada');
  const texto = perfilEmTexto(lerPerfil(JSON.stringify({ ...PERFIL_DO_EXEMPLO, automacao: 4, agenda: { via: 'sistema', intervalo: 90 } }))).join('\n');
  assert.match(texto, /Agenda: agendador do sistema, a cada 1 h 30 min; só trabalha se algo mudou/);
  assert.match(perfilEmTexto(lerPerfil(JSON.stringify({ ...PERFIL_DO_EXEMPLO, automacao: 4 }))).join('\n'), /Agenda: nenhuma ainda/);
});

test('a rodada automática é do nível 4: em outro nível, o gatilho recusa', async () => {
  const dir = projeto(2);
  const saida: string[] = [];
  assert.equal(await rodar(['agenda', 'gatilho', '--projeto', dir], (t) => saida.push(t)), SAIDA.configuracao);
  assert.match(saida.join('\n'), /nível 2[^]*é do nível 4/);
});

test('primeira rodada: tudo; outra ao mesmo tempo é recusada; depois do fim, sem mudança termina em segundos', async () => {
  const dir = projeto();
  const dados = join(dir, '.ronda', 'dados');
  const r1 = await gatilho(dir);
  assert.equal(r1.codigo, 0);
  assert.match(r1.texto, /Primeira rodada[^]*organizacao: primeira rodada[^]*tarefas[^]*cobranca[^]*projeto-inteiro/);
  assert.match(r1.texto, /árvore está limpa, na branch main/);
  assert.equal(exclusivoAtual(dados), undefined, 'a rodada não segura o exclusivo: as áreas dela correm em pistas');
  assert.ok(existsSync(join(dados, 'agenda', 'em-curso.json')), 'a rodada fica em curso');

  const r2 = await gatilho(dir);
  assert.equal(r2.codigo, SAIDA.ocupado, 'outra rodada em curso: termina');
  assert.match(r2.texto, /outra rodada automática em curso/);

  fim(dir, 'achou 2, consertou 1');
  assert.equal(existsSync(join(dados, 'agenda', 'em-curso.json')), false, 'o fim tira a rodada de curso');
  assert.ok(lerVisto(dados), 'o que ela viu ficou guardado');

  const t0 = Date.now();
  const r3 = await gatilho(dir, { apiDePe: async () => assert.fail('sem mudança, nem olha a API') });
  assert.equal(r3.codigo, SAIDA.semTrabalho);
  assert.match(r3.texto, /Nada mudou/);
  assert.ok(Date.now() - t0 < 5_000, 'em segundos');
  assert.deepEqual(lerHistorico(dados).map((r) => r.resultado), ['ocupado', 'trabalhou', 'sem-mudanca']);
  assert.equal(lerHistorico(dados)[1]?.resumo, 'achou 2, consertou 1');
});

test('commit novo: só a área que a mudança cita; migration ainda sem commit também conta', async () => {
  const dir = projeto();
  await gatilho(dir);
  fim(dir);
  writeFileSync(join(dir, 'supabase', 'migrations', '20260201000000_faturas.sql'), 'alter table public.faturas enable row level security;\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'faturas');
  const r = await gatilho(dir);
  assert.equal(r.codigo, 0);
  assert.match(r.texto, /O código andou/);
  assert.match(r.texto, /Migrations: novas 20260201000000_faturas\.sql/);
  assert.match(r.texto, /cobranca: mudou: supabase\/migrations\/20260201000000_faturas\.sql/);
  assert.doesNotMatch(r.texto, /tarefas:|organizacao:|projeto-inteiro:/);
  fim(dir);

  // Sem commit: a migration nova no disco (o banco local pode já estar com ela).
  writeFileSync(join(dir, 'supabase', 'migrations', '20260301000000_x.sql'), 'create policy p on public.comentarios using (true);\n');
  const r2 = await gatilho(dir);
  assert.equal(r2.codigo, 0);
  assert.match(r2.texto, /tarefas: mudou: supabase\/migrations\/20260301000000_x\.sql/);
  assert.match(r2.texto, /mexido\(s\) e não commitado\(s\)[^]*não conserta/);
  fim(dir, 'parou', 'teste');
  const r3 = await gatilho(dir);
  assert.equal(r3.codigo, 0, 'a rodada que parou não marca como visto: a próxima refaz');
});

test('a resposta da pessoa na caixa acorda a rodada seguinte, mesmo sem código novo', async () => {
  const dir = projeto();
  const dados = join(dir, '.ronda', 'dados');
  await gatilho(dir);
  novaPendencia(dados, join(dados, 'travas'), { tipo: 'decisao', titulo: 'Qual conserto?', opcoes: ['a', 'b'], area: 'cobranca' });
  fim(dir);
  assert.equal((await gatilho(dir)).codigo, SAIDA.semTrabalho, 'a pergunta aberta sozinha não acorda');
  responderPendencia(dados, join(dados, 'travas'), 'P-001', '2');
  const r = await gatilho(dir);
  assert.equal(r.codigo, 0);
  assert.match(r.texto, /Respostas na caixa: P-001/);
});

test('Supabase local desligado: a rodada termina, deixa o aviso na caixa e não marca nada como visto', async () => {
  const dir = projeto();
  const dados = join(dir, '.ronda', 'dados');
  const r = await gatilho(dir, { apiDePe: desligado });
  assert.equal(r.codigo, SAIDA.semTrabalho);
  assert.match(r.texto, /não respondeu/);
  assert.equal(lerVisto(dados), undefined);
  assert.equal(exclusivoAtual(dados), undefined, 'não pega o exclusivo');
  await gatilho(dir, { apiDePe: desligado });
  assert.equal(lerPendencias(dados).length, 1, 'o mesmo aviso não se repete');
  assert.equal(lerPendencias(dados)[0]?.tipo, 'aviso');
});

test('só olhar (o script do agendador): diz se há trabalho sem reservar nada', async () => {
  const dir = projeto();
  const dados = join(dir, '.ronda', 'dados');
  const r = await gatilho(dir, { soOlhar: true });
  assert.equal(r.codigo, 0);
  assert.match(r.texto, /só olhei/);
  assert.equal(exclusivoAtual(dados), undefined);
  assert.equal(existsSync(join(dados, 'agenda', 'em-curso.json')), false);
});

test('conserto que entrou na base: o reteste da área acorda a rodada, uma vez', async () => {
  const dir = projeto();
  const dados = join(dir, '.ronda', 'dados');
  await gatilho(dir);
  fim(dir);
  git(dir, 'switch', '-q', '-c', 'ronda/conserto-2026-12-03');
  writeFileSync(join(dir, 'supabase', 'migrations', '20260401000000_ronda_fecha.sql'), '-- F-001\ndrop policy if exists aberta on public.tarefas;\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'fecha F-001');
  const commit = git(dir, 'rev-parse', '--short', 'HEAD');
  writeFileSync(
    join(dados, 'achados.json'),
    JSON.stringify({
      findings: [
        {
          id: 'F-001',
          target: 'tarefas',
          area: 'tarefas',
          attacker: 'membro-b',
          status: 'corrigido',
          danger: 'alto',
          fix: { date: '2026-12-03T10:00:00Z', branch: 'ronda/conserto-2026-12-03', commit, base: 'main', before: { control: '2026-12-03/001', attack: '2026-12-03/002' }, after: { attack: '2026-12-03/010' }, paths: [], regression: 0 },
          history: [{ date: '2026-12-03', status: 'corrigido', note: 'x' }],
        },
      ],
    }),
  );
  const naBranch = await gatilho(dir);
  assert.equal(naBranch.codigo, SAIDA.semTrabalho, 'na branch do conserto, o HEAD e as migrations dela não contam; ainda não entrou na base');
  git(dir, 'switch', '-q', 'main');
  git(dir, 'merge', '-q', '--no-ff', '-m', 'mescla', 'ronda/conserto-2026-12-03');
  const r = await gatilho(dir);
  assert.equal(r.codigo, 0);
  assert.match(r.texto, /Conserto na base, para o reteste: F-001 \(tarefas\)/);
  fim(dir);
  assert.equal((await gatilho(dir)).codigo, SAIDA.semTrabalho, 'o mesmo reteste não acorda de novo');
});

test('de cada arquivo, a área: pela pasta do app, pela Edge, pelo nome; o resto do Supabase é do projeto inteiro', () => {
  const perfil = {
    conserto: { base: 'main', prefixo: 'ronda/', migrations: 'supabase/migrations' },
    areas: [
      { nome: 'agenda', tabelas: ['consultas'], funcoes: ['marcar'], edges: ['lembrete'], buckets: ['anexos'], app: ['src/agenda'] },
      { nome: 'caixa', tabelas: ['pagamentos'], funcoes: [], edges: [], buckets: [], app: ['src/caixa/'] },
    ],
  };
  const conteudo: Record<string, string> = {
    'supabase/migrations/1_a.sql': 'select marcar(1);',
    'supabase/migrations/2_b.sql': "insert into storage.buckets values ('anexos');",
    'supabase/migrations/3_c.sql': 'create table feriados ();',
    'supabase/migrations/4_d.sql': 'create table consultas_antigas ();',
  };
  const { porArea, outros } = areasDosArquivos(
    perfil,
    ['src/agenda/Tela.tsx', 'src/caixa/x.ts', 'supabase/functions/lembrete/index.ts', ...Object.keys(conteudo), 'supabase/config.toml', 'src/outra/coisa.ts', 'README.md', '.ronda/perfil.json'],
    (c) => conteudo[c],
  );
  assert.deepEqual(porArea.get('agenda'), ['src/agenda/Tela.tsx', 'supabase/functions/lembrete/index.ts', 'supabase/migrations/1_a.sql', 'supabase/migrations/2_b.sql']);
  assert.deepEqual(porArea.get('caixa'), ['src/caixa/x.ts']);
  assert.deepEqual(porArea.get(PROJETO_INTEIRO), ['supabase/migrations/3_c.sql', 'supabase/migrations/4_d.sql', 'supabase/config.toml'], 'consultas_antigas não é consultas');
  assert.deepEqual(outros, ['src/outra/coisa.ts'], 'o .md e o .ronda/ não contam');
});

test('agenda ver: o script do agendador só chama o Claude se há trabalho, e o comando para registrar', () => {
  const linux = scriptDoSistema('/home/a/proj', '/home/a/proj/.ronda/dados', '/opt/ronda/src/cli.ts', 30, 'linux', '/usr/bin/node');
  assert.match(linux.texto, /agenda gatilho --so-olhar --projeto '\/home\/a\/proj' >> [^\n]* \|\| exit 0\nclaude -p 'Ronda: rode a rodada automática/);
  assert.match(linux.registrar, /\*\/30 \* \* \* \* \/bin\/sh .*\/home\/a\/proj\/\.ronda\/dados\/agenda\/rodada\.sh.* # Ronda proj/);
  const win = scriptDoSistema('C:\\p\\proj', 'C:\\p\\proj\\.ronda\\dados', 'C:\\r\\src\\cli.ts', 120, 'win32', 'C:\\node.exe');
  assert.match(win.texto, /--so-olhar[^\r]*\r\nif errorlevel 1 exit \/b 0\r\nclaude -p/);
  assert.match(win.registrar, /^schtasks \/Create \/TN "Ronda proj" \/SC HOURLY \/MO 2 \/TR/);
  assert.equal(cronDoIntervalo(45), '*/45 * * * *');
  assert.equal(cronDoIntervalo(180), '0 */3 * * *');
  assert.equal(schtasksDoIntervalo(1440), '/SC DAILY /MO 1');
  assert.equal(schtasksDoIntervalo(20), '/SC MINUTE /MO 20');

  const dir = projeto();
  const saida: string[] = [];
  runAgendaVer(abrirContexto(dir), { cli: join(RONDA_DIR, 'src', 'cli.ts') }, (t) => saida.push(t));
  const texto = saida.join('\n');
  assert.match(texto, /Agenda do perfil: agendador do sistema, a cada 1 h/);
  assert.match(texto, /- sistema \(a do perfil\)[^]*- app[^]*- loop: [^]*\/loop 60m Ronda: rode a rodada automática/);
  assert.doesNotMatch(texto, /https?:\/\//, 'nada de endereço de fora');
});

test('a rodada não começa com o exclusivo de alguém nem com uma inspeção correndo em pistas', async () => {
  const dir = projeto();
  const dados = join(dir, '.ronda', 'dados');
  const travas = join(dados, 'travas');
  pegarExclusivo(dados, travas, 'configuração do Auth', { pista: 3 });
  const r1 = await gatilho(dir);
  assert.equal(r1.codigo, SAIDA.ocupado);
  assert.match(r1.texto, /configuração do Auth/);
  soltarExclusivo(dados, travas);

  reservarPista(dados, travas, 'inspeção da área tarefas', { areas: ['tarefas'] });
  const r2 = await gatilho(dir);
  assert.equal(r2.codigo, SAIDA.ocupado);
  assert.match(r2.texto, /em pistas: pista 2/);
  soltarPista(dados, travas, 2);

  const r3 = await gatilho(dir);
  assert.equal(r3.codigo, 0);
  assert.match(r3.texto, new RegExp(`--para "${PARA_DA_RODADA}"`));
  assert.deepEqual(lerHistorico(dados).map((r) => r.resultado), ['ocupado', 'ocupado']);
});
