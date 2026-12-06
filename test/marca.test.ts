// A marca do conserto ("Ronda: F-NNN" no fim da mensagem do commit): o atualizar e o producao ligam a correção
// sozinhos, o "F-NNN" solto não liga nada, o "aguardando publicação" sai quando o commit chega ao ar, o achado
// fechado ou já ligado não muda, e o brief antigo sem correção aparece como "conserto em andamento?".
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { addFinding, changeFinding, loadFindingStates, registrarCorrecao, type StateFiles } from '../plugin/src/achados.ts';
import { montarBrief } from '../plugin/src/brief.ts';
import { runAtualizar } from '../plugin/src/comandos/atualizar.ts';
import { runProducao } from '../plugin/src/comandos/producao.ts';
import { marcaDe, marcasDaMensagem } from '../plugin/src/marca.ts';
import { lerSituacao, DIAS_DO_BRIEF_SEM_CORRECAO, type AchadoNoPainel } from '../plugin/src/painel/dados.ts';
import { CONSERTO_EM_ANDAMENTO, paginaDaSituacao } from '../plugin/src/painel/pagina.ts';
import { abrirPasta } from '../plugin/src/projeto.ts';

const CATALOGO = join(import.meta.dirname, '..', 'plugin', 'catalogo');

function git(dir: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=Teste', '-c', 'user.email=teste@exemplo.test', '-c', 'init.defaultBranch=main', '-c', 'core.autocrlf=false', '-C', dir, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

/** Um projeto inspecionado num repositório com remoto local, e um worktree onde outra sessão conserta. */
function projeto(): { raiz: string; remoto: string; conserto: string; dados: string; files: StateFiles } {
  const base = mkdtempSync(join(tmpdir(), 'ronda-marca-'));
  const remoto = join(base, 'remoto.git');
  const semente = join(base, 'semente');
  mkdirSync(join(semente, 'app'), { recursive: true });
  git(base, 'init', '--quiet', '--bare', '-b', 'main', remoto);
  git(semente, 'init', '--quiet', '-b', 'main');
  writeFileSync(join(semente, 'app', 'notas.ts'), 'export const aberto = true;\n');
  git(semente, 'add', '-A');
  git(semente, 'commit', '--quiet', '-m', 'base');
  git(semente, 'remote', 'add', 'origin', remoto);
  git(semente, 'push', '--quiet', 'origin', 'main');
  const raiz = join(base, 'trabalho');
  git(base, 'clone', '--quiet', remoto, raiz);
  const dados = join(raiz, '.ronda', 'dados');
  mkdirSync(dados, { recursive: true });
  writeFileSync(join(raiz, '.ronda', '.gitignore'), 'dados/\n');
  // A outra sessão: um worktree do mesmo repositório, numa branch que não é a de produção.
  const conserto = join(base, 'wt-conserto');
  git(raiz, 'worktree', 'add', '--quiet', '-b', 'correcoes', conserto, 'origin/main');
  return { raiz, remoto, conserto, dados, files: { findings: join(dados, 'achados.json'), locks: join(dados, 'travas') } };
}

/** Um achado aberto, confirmado pelo código, aberto no dia `data`. */
function achado(files: StateFiles, parte: string, data = '2026-01-01') {
  return addFinding(
    { target: parte, area: 'notas', attacker: 'sem-login', danger: 'critico', nivel: 'confirmada pelo código', prova: 'app/notas.ts: aberto = true', texto: { titulo: `Qualquer pessoa lê ${parte}` }, date: data },
    files,
  );
}

function commitar(dir: string, arquivo: string, conteudo: string, mensagem: string): string {
  writeFileSync(join(dir, ...arquivo.split('/')), conteudo);
  git(dir, 'add', '-A');
  git(dir, 'commit', '--quiet', '-m', mensagem);
  return git(dir, 'rev-parse', 'HEAD');
}

const noPainel = (raiz: string, id: string, agora?: Date): AchadoNoPainel | undefined =>
  lerSituacao(abrirPasta(raiz), { ...(agora ? { agora } : {}) })
    .areas.flatMap((a) => [...a.vulnerabilidades, ...a.suspeitas])
    .find((f) => f.id === id);

// ---------------------------------------------------------------------------------------------------------
// A leitura da marca

test('a marca: só o trailer no último parágrafo conta; "F-NNN" solto, no título ou no meio, não', () => {
  assert.deepEqual(marcasDaMensagem('Fecha a leitura das notas\n\nRonda: F-015\n'), ['F-015']);
  assert.deepEqual(marcasDaMensagem('Fecha duas\n\nCorpo do commit.\n\nRonda: F-012, F-015\nCo-Authored-By: Alguém <a@exemplo.test>'), ['F-012', 'F-015']);
  assert.deepEqual(marcasDaMensagem('Fecha\r\n\r\nCo-Authored-By: Alguém <a@exemplo.test>\r\nronda:F-007 F-009\r\n'), ['F-007', 'F-009']);
  assert.deepEqual(marcasDaMensagem('Fecha\n\nRonda: F-012,\n  F-015'), ['F-012', 'F-015']);
  // Soltos: no título, no meio do texto, sem os dois-pontos, ou num último parágrafo que não é só de trailers.
  assert.deepEqual(marcasDaMensagem('Ronda: F-015'), []);
  assert.deepEqual(marcasDaMensagem('Ronda F-015: fecha a leitura\n\nCorpo.'), []);
  assert.deepEqual(marcasDaMensagem('Fecha\n\nRonda F-012 e Ronda F-015 consertados.'), []);
  assert.deepEqual(marcasDaMensagem('Fecha\n\nRonda: F-015\n\nE mais um parágrafo depois.'), []);
  assert.deepEqual(marcasDaMensagem('Fecha\n\nO conserto do F-015.\nRonda: F-015'), []);
  assert.deepEqual(marcasDaMensagem('Fecha\n\nRonda: a leitura das notas'), []);
  assert.equal(marcaDe(['F-012', 'F-015']), 'Ronda: F-012, F-015');
});

test('o brief pede a linha "Ronda: F-NNN" no fim da mensagem do commit', () => {
  const p = projeto();
  const f = achado(p.files, 'a tela de notas');
  const brief = montarBrief({ achado: f, evidencias: [], catalogo: CATALOGO });
  assert.match(brief, /## O commit do conserto/);
  assert.ok(brief.includes(`\`\`\`\nRonda: ${f.id}\n\`\`\``));
  assert.match(brief, /não liga nada/);
});

// ---------------------------------------------------------------------------------------------------------
// O atualizar e o producao ligam sozinhos

test('atualizar: o commit com a marca numa branch que não é a de produção liga a correção; no ar, o "aguardando" sai', () => {
  const p = projeto();
  const f = achado(p.files, 'a tela de notas');
  const fix = commitar(p.conserto, 'app/notas.ts', 'export const aberto = false;\n', `Fecha a leitura das notas\n\n${marcaDe([f.id])}\nCo-Authored-By: Alguém <a@exemplo.test>`);

  const saida: string[] = [];
  assert.equal(runAtualizar(p.raiz, {}, (l) => saida.push(l)), 0);
  assert.equal(saida.length, 1);
  assert.match(saida[0]!, new RegExp(`^${f.id} corrigido no código \\(commit ${fix.slice(0, 7)}, pela marca "Ronda: ${f.id}"`));
  const depois = loadFindingStates(p.files.findings).find((x) => x.id === f.id)!;
  assert.equal(depois.status, 'corrigido');
  assert.equal(depois.correcao?.commit, fix);
  assert.match(depois.history.at(-1)!.note, /achado pela marca "Ronda: F-001"/);
  assert.equal(noPainel(p.raiz, f.id)?.publicacao, 'aguardando');
  assert.match(readFileSync(join(p.dados, 'situacao.html'), 'utf8'), /corrigida no código, aguardando publicação/);

  // De novo: nada a ligar, calado.
  const outra: string[] = [];
  assert.equal(runAtualizar(p.raiz, {}, (l) => outra.push(l)), 0);
  assert.deepEqual(outra, []);

  // O conserto chega à branch de produção: o painel tira o "aguardando", como já fazia.
  git(p.conserto, 'push', '--quiet', 'origin', 'HEAD:main');
  assert.equal(runAtualizar(p.raiz, {}, () => {}), 0);
  assert.equal(noPainel(p.raiz, f.id)?.publicacao, 'publicada');
  assert.doesNotMatch(readFileSync(join(p.dados, 'situacao.html'), 'utf8'), /aguardando publicação/);
});

test('atualizar: o conserto de um colega, noutra máquina, liga quando a branch dele chega aqui ou quando vai ao ar', () => {
  const p = projeto();
  const a = achado(p.files, 'a tela de notas');
  const b = achado(p.files, 'a tela de boletins');
  const colega = join(p.remoto, '..', 'colega');
  git(join(p.remoto, '..'), 'clone', '--quiet', p.remoto, colega);
  git(colega, 'switch', '--quiet', '-c', 'conserto-notas');
  const fixA = commitar(colega, 'app/notas.ts', 'export const aberto = false;\n', `Fecha a leitura das notas\n\n${marcaDe([a.id])}`);
  git(colega, 'push', '--quiet', 'origin', 'conserto-notas');
  // O Ronda não busca outras branches (só a de produção): sem o fetch dela, nada ainda.
  assert.equal(runAtualizar(p.raiz, {}, () => {}), 0);
  assert.equal(loadFindingStates(p.files.findings).find((x) => x.id === a.id)?.status, 'aberto');
  // Quem trabalha aqui buscou a branch (git fetch, o Claude Code olhando a PR): liga, aguardando publicação.
  git(p.raiz, 'fetch', '--quiet', 'origin');
  const saida: string[] = [];
  assert.equal(runAtualizar(p.raiz, {}, (l) => saida.push(l)), 0);
  assert.equal(saida.length, 1);
  assert.equal(loadFindingStates(p.files.findings).find((x) => x.id === a.id)?.correcao?.commit, fixA);
  assert.equal(noPainel(p.raiz, a.id)?.publicacao, 'aguardando');
  // O outro conserto vai direto ao ar: o fetch da produção traz o commit, e ele liga já publicado.
  git(colega, 'switch', '--quiet', 'main');
  const fixB = commitar(colega, 'app/boletins.ts', 'export const fechado = true;\n', `Fecha os boletins\n\n${marcaDe([b.id])}`);
  git(colega, 'push', '--quiet', 'origin', 'main');
  assert.equal(runAtualizar(p.raiz, {}, () => {}), 0);
  assert.equal(loadFindingStates(p.files.findings).find((x) => x.id === b.id)?.correcao?.commit, fixB);
  assert.equal(noPainel(p.raiz, b.id)?.publicacao, 'publicada');
});

test('atualizar: "F-NNN" solto na mensagem, sem o trailer, não liga nada', () => {
  const p = projeto();
  const f = achado(p.files, 'a tela de notas');
  commitar(p.conserto, 'app/notas.ts', 'export const aberto = false;\n', `Ronda ${f.id}: fecha a leitura das notas\n\nConserto do ${f.id}, como o brief pediu.`);
  const saida: string[] = [];
  assert.equal(runAtualizar(p.raiz, {}, (l) => saida.push(l)), 0);
  assert.deepEqual(saida, []);
  const depois = loadFindingStates(p.files.findings)[0]!;
  assert.equal(depois.status, 'aberto');
  assert.equal(depois.correcao, undefined);
  assert.equal(noPainel(p.raiz, f.id)?.publicacao, undefined);
});

test('atualizar: o achado fechado, aceito ou já com correção ligada não muda; o número reaproveitado não pega commit velho', () => {
  const p = projeto();
  const ligado = achado(p.files, 'a tela de notas');
  const aceito = achado(p.files, 'a tela de boletins');
  const fechado = achado(p.files, 'a tela de faltas');
  const novo = achado(p.files, 'a tela de recados', '2099-01-01');
  registrarCorrecao(ligado.id, 'abc1234', p.files, '2026-12-04');
  changeFinding({ id: aceito.id, note: 'fica aberto de propósito', status: 'aceito', motivo: 'o dado é público por decisão do negócio' }, p.files);
  changeFinding({ id: fechado.id, note: 'fechou', status: 'fechado', prova: 'app/notas.ts: aberto = false' }, p.files);
  const antes = readFileSync(p.files.findings, 'utf8');
  commitar(p.conserto, 'app/notas.ts', 'export const aberto = false;\n', `Fecha quatro\n\n${marcaDe([ligado.id, aceito.id, fechado.id, novo.id])}`);
  const saida: string[] = [];
  assert.equal(runAtualizar(p.raiz, {}, (l) => saida.push(l)), 0);
  assert.deepEqual(saida, []);
  assert.equal(readFileSync(p.files.findings, 'utf8'), antes);
  const lidos = new Map(loadFindingStates(p.files.findings).map((x) => [x.id, x]));
  assert.equal(lidos.get(ligado.id)?.correcao?.commit, 'abc1234');
  assert.equal(lidos.get(aceito.id)?.status, 'aceito');
  assert.equal(lidos.get(fechado.id)?.status, 'fechado');
  assert.equal(lidos.get(novo.id)?.status, 'aberto');
});

test('producao: também liga, e diz o que ligou', () => {
  const p = projeto();
  const a = achado(p.files, 'a tela de notas');
  const b = achado(p.files, 'a tela de boletins');
  const fix = commitar(p.conserto, 'app/notas.ts', 'export const aberto = false;\n', `Fecha duas\n\n${marcaDe([a.id, b.id])}`);
  const saida: string[] = [];
  assert.equal(runProducao(p.raiz, undefined, {}, (l) => saida.push(l)), 0);
  const ligadas = saida.filter((l) => /corrigido no código/.test(l));
  assert.equal(ligadas.length, 2);
  assert.ok(ligadas.every((l) => l.includes(fix.slice(0, 7))));
  assert.ok(loadFindingStates(p.files.findings).every((x) => x.status === 'corrigido' && x.correcao?.commit === fix));
});

// ---------------------------------------------------------------------------------------------------------
// O esquecimento fica visível

test('painel: brief de dias atrás e nenhuma correção ligada aparece como "conserto em andamento?"', () => {
  const p = projeto();
  const f = achado(p.files, 'a tela de notas');
  const agora = new Date('2026-12-10T12:00:00Z');
  const brief = join(p.dados, 'briefs', `${f.id}.md`);
  mkdirSync(join(p.dados, 'briefs'), { recursive: true });
  writeFileSync(brief, '# Conserto\n');

  // Brief de ontem: ainda é cedo.
  utimesSync(brief, new Date('2026-12-09T12:00:00Z'), new Date('2026-12-09T12:00:00Z'));
  assert.equal(noPainel(p.raiz, f.id, agora)?.consertoEmAndamento, undefined);

  // Brief de dias atrás: alguém confere.
  const velho = new Date(agora.getTime() - (DIAS_DO_BRIEF_SEM_CORRECAO + 1) * 86_400_000);
  utimesSync(brief, velho, velho);
  assert.deepEqual(noPainel(p.raiz, f.id, agora)?.consertoEmAndamento, { briefEm: velho.toISOString() });
  const html = paginaDaSituacao(lerSituacao(abrirPasta(p.raiz), { agora }));
  assert.ok(html.includes(CONSERTO_EM_ANDAMENTO));
  assert.ok(html.includes(`Ronda, consertaram o ${f.id}?`));

  // Com a correção ligada, a pergunta sai: o painel diz "aguardando publicação".
  registrarCorrecao(f.id, 'abc1234', p.files, '2026-12-09');
  assert.equal(noPainel(p.raiz, f.id, agora)?.consertoEmAndamento, undefined);
  assert.ok(!paginaDaSituacao(lerSituacao(abrirPasta(p.raiz), { agora })).includes(CONSERTO_EM_ANDAMENTO));
});
