// O `ronda atualizar` (mecânico, calado, o erro no painel), a foto do painel (sem script) e as etiquetas das áreas.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fraseDoErro, lerAtualizacao, ondeDoRemoto, tipoDoErro } from '../plugin/src/atualizacao.ts';
import { runAtualizar } from '../plugin/src/comandos/atualizar.ts';
import { lerSituacao, type Situacao } from '../plugin/src/painel/dados.ts';
import { atualizadoEm, COPIA_PARA_ENVIAR, linhaAoVivo, paginaDaSituacao } from '../plugin/src/painel/pagina.ts';
import { lerCodigoLido } from '../plugin/src/producao.ts';
import { abrirPasta } from '../plugin/src/projeto.ts';

function git(dir: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=Teste', '-c', 'user.email=teste@exemplo.test', '-c', 'init.defaultBranch=main', '-c', 'core.autocrlf=false', '-C', dir, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

/** Um projeto já inspecionado (com .ronda/) num repositório git com remoto local, e a cópia de quem publica. */
function projeto(): { raiz: string; remoto: string; outra: string; dados: string } {
  const base = mkdtempSync(join(tmpdir(), 'ronda-atualizar-'));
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

test('atualizar: busca o ar, grava atualizacao.json e a foto, calado, sem nada fora de .ronda/dados', () => {
  const p = projeto();
  // O agenda.json da 1.6 é ignorado, sem erro.
  writeFileSync(join(p.dados, 'agenda.json'), JSON.stringify({ versao: 1, ligada: true, a_cada_min: 60 }));
  const foraAntes = arquivos(p.raiz).filter((f) => !f.startsWith('.ronda/dados/') && !f.startsWith('.git/'));
  const saida: string[] = [];
  const r = runAtualizar(p.raiz, { agora: new Date('2026-12-05T14:05:00Z') }, (l) => saida.push(l));
  assert.equal(r, 0);
  assert.deepEqual(saida, []);
  const a = lerAtualizacao(p.dados)!;
  assert.equal(a.ultimo_sucesso, '2026-12-05T14:05:00.000Z');
  assert.equal(a.ultima_execucao, '2026-12-05T14:05:00.000Z');
  assert.equal(a.ultimo_erro, undefined);
  assert.equal(lerCodigoLido(p.dados)?.origem, 'producao');
  const html = readFileSync(join(p.dados, 'situacao.html'), 'utf8');
  assert.doesNotMatch(html, /<script/i);
  // O arquivo se recarrega sozinho (sem script): a recarga aponta para o próprio arquivo.
  assert.ok(html.includes('<meta http-equiv="refresh" content="300; url=situacao.html">'));
  // A descoberta da branch não vai para .ronda/producao.json: a atualização só escreve em .ronda/dados.
  const foraDepois = arquivos(p.raiz).filter((f) => !f.startsWith('.ronda/dados/') && !f.startsWith('.git/'));
  assert.deepEqual(foraDepois, foraAntes);
});

test('atualizar: o fetch que falha não apaga nada, anota o erro e a foto o mostra; voltando, o erro sai', () => {
  const p = projeto();
  assert.equal(runAtualizar(p.raiz, { agora: new Date('2026-12-05T14:05:00Z') }, () => {}), 0);
  const lido = lerCodigoLido(p.dados)!;
  git(p.raiz, 'remote', 'set-url', 'origin', join(p.remoto, 'nao-existe'));
  const erros: string[] = [];
  assert.equal(runAtualizar(p.raiz, { agora: new Date('2026-12-05T15:05:00Z') }, () => {}, (l) => erros.push(l)), 1);
  assert.equal(erros.length, 1);
  assert.match(erros[0]!, /^Não consegui ler o repositório[.:]/);
  const a = lerAtualizacao(p.dados)!;
  assert.equal(a.ultimo_sucesso, '2026-12-05T14:05:00.000Z');
  assert.equal(a.ultimo_erro?.quando, '2026-12-05T15:05:00.000Z');
  // Nada se perdeu: a versão lida continua a mesma, com o código no lugar.
  const depois = lerCodigoLido(p.dados)!;
  assert.equal(depois.commit, lido.commit);
  assert.equal(depois.origem, 'producao');
  assert.ok(existsSync(join(depois.pasta, 'app', 'contas.ts')));
  assert.match(readFileSync(join(p.dados, 'situacao.html'), 'utf8'), /<p class="pequeno atualizado" data-id="atualizado">Atualizado em \d\d\/\d\d\/\d{4} às \d\d:\d\d · recarrega sozinha a cada 5 minutos · [^<·]+ · <span class="atualizado-erro">Não consegui ler o repositório[.:]/);
  // Ao vivo: mantém a hora do último sucesso e diz o erro na mesma linha.
  const s = lerSituacao(abrirPasta(p.raiz), { agora: new Date('2026-12-05T15:05:00Z') });
  const linha = linhaAoVivo(s);
  assert.equal(linha.erro, true);
  assert.equal(linha.texto, `Reflete o que está no ar · ${atualizadoEm('2026-12-05T14:05:00Z')} · ${erros[0]}`);
  assert.equal(atualizadoEm('2026-12-05T14:05:00Z'), `Atualizado em ${ddmm('2026-12-05T14:05:00Z')}/2026 às ${hhmm('2026-12-05T14:05:00Z')}`);
  git(p.raiz, 'remote', 'set-url', 'origin', p.remoto);
  assert.equal(runAtualizar(p.raiz, { agora: new Date('2026-12-05T17:05:00Z') }, () => {}), 0);
  assert.equal(lerAtualizacao(p.dados)!.ultimo_erro, undefined);
  assert.doesNotMatch(readFileSync(join(p.dados, 'situacao.html'), 'utf8'), /Não consegui ler/);
});

test('atualizar: a produção andou e a área ganha a etiqueta "Mudou no ar, falta conferir", sem inspeção nenhuma', () => {
  const p = projeto();
  runAtualizar(p.raiz, {}, () => {});
  const antes = lerCodigoLido(p.dados)!;
  writeFileSync(
    join(p.raiz, '.ronda', 'partes.json'),
    JSON.stringify({ versao: 1, areas: [{ nome: 'contas', titulo: 'Contas' }], partes: [{ id: 'tela contas', tipo: 'tela', nome: 'contas', area: 'contas', onde: ['app/contas.ts'] }] }),
  );
  mkdirSync(join(p.dados, 'inspecoes'), { recursive: true });
  writeFileSync(join(p.dados, 'inspecoes', 'x-contas.json'), JSON.stringify({ date: '2026-12-04T11:00:00.000Z', area: 'contas', scope: 'x', who: 'a', commit: antes.commit }));
  writeFileSync(join(p.dados, 'cobertura.json'), JSON.stringify({ versao: 1, olhadas: { 'tela contas': { data: '2026-12-04T10:30:00.000Z', resultado: 'sem-vulnerabilidade', nota: 'lida', versao: antes.curto } } }));
  runAtualizar(p.raiz, {}, () => {});
  assert.doesNotMatch(readFileSync(join(p.dados, 'situacao.html'), 'utf8'), /Mudou no ar, falta conferir/);
  publicar(p.outra, 'app/contas.ts', 'export const contas = 2;\n');
  runAtualizar(p.raiz, {}, () => {});
  const html = readFileSync(join(p.dados, 'situacao.html'), 'utf8');
  assert.match(html, /<span class="nome">Contas<\/span><span class="chip-velha">Mudou no ar, falta conferir<\/span>/);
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
  assert.equal(fraseDoErro({ tipo: 'rede', onde: 'GitHub' }), 'Não consegui ler o GitHub: sem conexão.');
  assert.equal(fraseDoErro({ tipo: 'credencial', onde: 'GitHub' }), 'Não consegui ler o GitHub: o acesso pede login. Peça ao Claude “confere o acesso do git ao repositório”.');
  assert.equal(fraseDoErro({ tipo: 'outro', onde: 'GitHub' }), 'Não consegui ler o GitHub.');
});

// ---------------------------------------------------------------------------------------------------------
// A foto e as áreas

/** Um projeto sem git com duas áreas: Contas, inspecionada, e Relatórios, nunca. */
function projetoDoPainel(): string {
  const raiz = mkdtempSync(join(tmpdir(), 'ronda-foto-'));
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
  writeFileSync(join(dados, 'cobertura.json'), JSON.stringify({ versao: 1, olhadas: { 'rota contas': { data: '2026-12-04T10:30:00.000Z', resultado: 'sem-vulnerabilidade', nota: 'filtra pelo dono' } } }));
  return raiz;
}

const doisD = (n: number) => String(n).padStart(2, '0');
const hhmm = (iso: string) => `${doisD(new Date(iso).getHours())}:${doisD(new Date(iso).getMinutes())}`;
const ddmm = (iso: string) => `${doisD(new Date(iso).getDate())}/${doisD(new Date(iso).getMonth() + 1)}`;
const AGORA = new Date('2026-12-05T15:00:00Z');

function pagina(raiz: string, mexer?: (s: Situacao) => void, aoVivo?: { script: string }): string {
  const s = lerSituacao(abrirPasta(raiz), { agora: AGORA, semGit: true });
  mexer?.(s);
  return paginaDaSituacao(s, '', aoVivo);
}

test('a cópia para enviar (um arquivo só): "Atualizado em" numa linha discreta, diz que não se atualiza sozinha, e nenhum script nem recarga', () => {
  const html = pagina(projetoDoPainel());
  assert.ok(html.includes(`<p class="pequeno atualizado" data-id="atualizado">Atualizado em ${ddmm(AGORA.toISOString())}/2026 às ${hhmm(AGORA.toISOString())} · ${COPIA_PARA_ENVIAR} · `));
  assert.equal(COPIA_PARA_ENVIAR, 'cópia para enviar, não se atualiza sozinha');
  assert.doesNotMatch(html, /class="foto"|recarrega sozinha/);
  assert.doesNotMatch(html, /<script/i);
  assert.doesNotMatch(html, /http-equiv="refresh"/);
  assert.match(html, /script-src 'none'/);
  assert.doesNotMatch(html, /Atualizar agora|Buscando o que está no ar/);
  // Nada da 1.6: nem indicador, nem bolinha.
  assert.doesNotMatch(html, /class="vigia|class="sinal|class="luz|Como manter atualizado/);
});

test('ao vivo: a mesma página com a linha, o botão "Atualizar agora" e o script do próprio servidor', () => {
  const html = pagina(projetoDoPainel(), undefined, { script: 'painel.js' });
  assert.match(html, /<div class="vivo"><span class="vivo-estado" id="estado" role="status">Buscando o que está no ar…<\/span><button type="button" class="botao" id="atualizar">Atualizar agora<\/button><\/div>/);
  assert.match(html, /<script src="painel\.js" defer><\/script>/);
  assert.match(html, /script-src 'self'; connect-src 'self'/);
  assert.match(html, /<div class="conteudo" id="conteudo">/);
  assert.doesNotMatch(html, /class="foto"|data-id="atualizado"|recarrega sozinha|cópia para enviar/);
  assert.doesNotMatch(html, /<script>/);
});

test('o aviso do limite fica no rodapé da foto e do ao vivo, acima do "Gerado pelo Ronda"', () => {
  for (const html of [pagina(projetoDoPainel()), pagina(projetoDoPainel(), undefined, { script: 'painel.js' })]) {
    const pe = /<footer class="pequeno">(.*?)<\/footer>/s.exec(html)?.[1] ?? '';
    assert.match(pe, /^<p class="limite">O Ronda aponta as vulnerabilidades que encontrou[^<]+<\/p>/);
    assert.match(pe, /<p class="pe-nota">Este painel é só de consulta: [^<]+<\/p>Gerado pelo Ronda\. Esta página fica só nesta máquina\.$/);
    assert.equal((html.match(/class="limite"/g) ?? []).length, 1);
  }
});

test('as áreas: o estado, a etiqueta das correções fora do ar e, só quando acontece, "Mudou no ar, falta conferir"', () => {
  const raiz = projetoDoPainel();
  const s = lerSituacao(abrirPasta(raiz), { agora: AGORA, semGit: true });
  assert.equal(s.areas.find((a) => a.nome === 'contas')?.mudouNoAr, false);
  assert.equal(s.areas.find((a) => a.nome === 'relatorios')?.mudouNoAr, false);
  const html = paginaDaSituacao(s);
  assert.match(html, /<details class="area" data-id="area:contas">\s*<summary><span class="status st-limpa">Nenhuma vulnerabilidade encontrada<\/span><span class="nome">Contas<\/span><span class="rodape">/);
  assert.doesNotMatch(html, /Mudou no ar, falta conferir/);
  const mudou = pagina(raiz, (x) => {
    const a = x.areas.find((y) => y.nome === 'contas')!;
    a.mudouNoAr = true;
    a.vulnerabilidades = [
      { id: 'F-001', titulo: 'x', objetos: ['p'], parte: 'p', area: 'contas', ator: 'a', nivel: 'comprovada', status: 'corrigido', evidencias: [], publicacao: 'aguardando', ultimo: { data: '2026-12-04', nota: 'n' }, pedido: 'p' },
      { id: 'F-002', titulo: 'y', objetos: ['p'], parte: 'p', area: 'contas', ator: 'a', nivel: 'comprovada', status: 'corrigido', evidencias: [], publicacao: 'aguardando', ultimo: { data: '2026-12-04', nota: 'n' }, pedido: 'p' },
    ];
  });
  assert.match(mudou, /<span class="nome">Contas<\/span><span class="chip-velha">Mudou no ar, falta conferir<\/span><span class="chip-velha">2 correções ainda não estão no ar<\/span>/);
});
