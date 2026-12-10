// `ronda mudou`: as partes do mapa que o código mudado toca, com o que foi olhado antes, no ar e desde uma ref.
// O sistema daqui é inventado.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { addFinding } from '../plugin/src/achados.ts';
import { rodar } from '../plugin/src/cli.ts';
import { gravarInspecao, registrarOlhadas } from '../plugin/src/cobertura.ts';
import { refSegura, runMudou } from '../plugin/src/comandos/mudou.ts';
import { gitDe, gravarCodigoLido, type Git } from '../plugin/src/producao.ts';
import { Historia } from './apoio.ts';

interface Sistema {
  h: Historia;
  raiz: string;
  dados: string;
  base: number;
  partes: { versao: number; areas: Array<{ nome: string; titulo: string }>; partes: Array<{ id: string; tipo: string; nome: string; area: string; onde: string[] }> };
}

/** Um sistema com duas áreas (a do dinheiro primeiro), inspecionado na base. */
function sistema(o: { partesAMais?: number } = {}): Sistema {
  const h = new Historia();
  const arquivos: Record<string, string> = {
    'api/pagar.ts': "app.post('/api/pagar', pagar);\n",
    'api/boletim.ts': "app.get('/api/boletim/:id', boletim);\n",
    'api/perfil.ts': "app.get('/api/perfil', perfil);\n",
    'db/0001_base.sql': 'create table mensalidades (id int);\ncreate table notas (id int);\n',
    'LEIA.md': 'um sistema\n',
  };
  for (let i = 0; i < (o.partesAMais ?? 0); i++) arquivos[`api/extra/rota-${i}.ts`] = `app.get('/api/extra/${i}', extra);\n`;
  const base = h.commit('main', undefined, arquivos);
  h.gravar();
  h.noAr(base);
  const dados = join(h.raiz, '.ronda', 'dados');
  mkdirSync(dados, { recursive: true });
  const partes = {
    versao: 1,
    areas: [
      { nome: 'mensalidades', titulo: 'Mensalidades' },
      { nome: 'boletim', titulo: 'Boletim' },
    ],
    partes: [
      { id: 'POST /api/pagar', tipo: 'rota', nome: '/api/pagar', area: 'mensalidades', onde: ['api/pagar.ts'] },
      { id: 'tabela mensalidades', tipo: 'tabela', nome: 'mensalidades', area: 'mensalidades', onde: [] as string[] },
      { id: 'GET /api/boletim/:id', tipo: 'rota', nome: '/api/boletim/:id', area: 'boletim', onde: ['api/boletim.ts'] },
      { id: 'GET /api/perfil', tipo: 'rota', nome: '/api/perfil', area: 'boletim', onde: ['api/perfil.ts'] },
      { id: 'tabela notas', tipo: 'tabela', nome: 'notas', area: 'boletim', onde: [] as string[] },
      ...Array.from({ length: o.partesAMais ?? 0 }, (_, i) => ({ id: `GET /api/extra/${i}`, tipo: 'rota', nome: `/api/extra/${i}`, area: 'boletim', onde: [`api/extra/rota-${i}.ts`] })),
    ],
  };
  writeFileSync(join(h.raiz, '.ronda', 'partes.json'), JSON.stringify(partes));
  const s: Sistema = { h, raiz: h.raiz, dados, base, partes };
  lido(s, base);
  for (const a of partes.areas) gravarInspecao(join(dados, 'inspecoes'), { date: '2026-12-01T10:00:00.000Z', area: a.nome, scope: 'x', who: 'teste', commit: h.de(base) });
  assert.deepEqual(registrarOlhadas(partes.partes.map((p) => ({ parte: p.id, resultado: 'sem-vulnerabilidade', nota: 'confere o dono no servidor' })), partes, join(dados, 'cobertura.json'), { versao: h.de(base).slice(0, 7), agora: new Date('2026-12-01T10:00:00Z') }), []);
  return s;
}

function lido(s: Sistema, marca: number): void {
  const c = s.h.de(marca);
  gravarCodigoLido(s.dados, { versao: 1, origem: 'producao', pasta: s.raiz, lido_em: '2026-12-09T10:00:00.000Z', remoto: 'origin', branch: 'main', commit: c, curto: c.slice(0, 7), data: '2026-12-09T09:00:00Z', forca: 'fraca', evidencia: 'teste', fetch: 'ok' });
}

function contado(raiz: string): { git: Git; processos: () => number } {
  const g = gitDe(raiz);
  let n = 0;
  return {
    git: (args, o) => {
      n++;
      return g(args, o);
    },
    processos: () => n,
  };
}

const saidaDe = (argv: string[]): { codigo: number; texto: string; erro: string } => {
  const linhas: string[] = [];
  const erros: string[] = [];
  const codigo = rodar(argv, (l) => linhas.push(l), (l) => erros.push(l));
  assert.equal(typeof codigo, 'number');
  return { codigo: codigo as number, texto: linhas.join('\n'), erro: erros.join('\n') };
};

test('mudou (no ar): as partes que mudaram, na ordem do risco, com a olhada de antes, o diff a ler e a parte nova', () => {
  const s = sistema();
  const files = { findings: join(s.dados, 'achados.json'), locks: join(s.dados, 'travas') };
  const f = addFinding({ area: 'boletim', target: 'GET /api/boletim/:id', attacker: 'aluno', danger: 'alto', nivel: 'confirmada pelo código', prova: 'api/boletim.ts: sem conferir o dono', texto: { titulo: 'Um aluno vê o boletim de outro aluno' }, date: '2026-12-02' }, files);
  const ponta = s.h.commit('main', s.base, {
    'api/boletim.ts': "app.get('/api/boletim/:id', boletim);\n// mudou\n",
    'api/pagar.ts': "app.post('/api/pagar', pagar);\n// mudou\n",
    'db/0002_notas.sql': 'alter table notas add column revisada boolean;\n',
    'api/segredo.ts': "app.get('/api/segredo', segredo);\n",
    'config/cabecalhos.ts': 'export const cabecalhos = {};\n',
    'LEIA.md': 'um sistema melhor\n',
    'api/pagar.test.ts': 'teste\n',
    '.ronda/aprendizado.json': '{}\n',
  });
  s.h.gravar();
  s.h.noAr(ponta);
  lido(s, ponta);
  const g = contado(s.raiz);
  const linhas: string[] = [];
  assert.equal(runMudou(s.raiz, { git: g.git }, (l) => linhas.push(l)), 0);
  const texto = linhas.join('\n');
  assert.match(texto, /O QUE MUDOU NO AR desde a última olhada \(versão do ar: [0-9a-f]{7}\): 4 partes do mapa mudaram, em 2 áreas\./);
  // a ordem do risco: a área do dinheiro vem primeiro; dentro da área, a parte com vulnerabilidade aberta
  const ordem = ['Área Mensalidades [mensalidades]', '- POST /api/pagar (rota)', 'Área Boletim [boletim]', `- GET /api/boletim/:id (rota): ABERTO ${f.id}`, '- tabela notas (tabela)'].map((x) => texto.indexOf(x));
  assert.ok(ordem.every((i) => i >= 0), texto);
  assert.deepEqual([...ordem].sort((a, b) => a - b), ordem);
  // as partes que não mudaram ficam de fora
  assert.doesNotMatch(texto, /- GET \/api\/perfil/);
  // a parte que não diz onde está no código segue a área dela (a mesma conta do painel e da rodada)
  assert.match(texto, /- tabela mensalidades \(tabela\)\n\s+mudou a área dela \(a parte não diz onde está no código, então vale a área\): api\/pagar\.ts/);
  assert.match(texto, /mudou: api\/pagar\.ts\n\s+olhada antes: 01\/12\/2026, na versão [0-9a-f]{7}, sem vulnerabilidade: confere o dono no servidor\n\s+o diff: git diff [0-9a-f]{7} [0-9a-f]{7} -- api\/pagar\.ts/);
  assert.match(texto, /mudou: db\/0002_notas\.sql/);
  // o que o código mudado mostra e o mapa não tem, e o arquivo que não é de parte nenhuma; teste e documentação não contam
  assert.match(texto, /PARTES NOVAS \(1\)[^\n]*\n\s+rota: GET \/api\/segredo\s+\(api\/segredo\.ts\)/);
  assert.match(texto, /FORA DO MAPA: 2 arquivos que mudaram não são de nenhuma parte \(api\/segredo\.ts, config\/cabecalhos\.ts\)/);
  assert.doesNotMatch(texto, /LEIA\.md|pagar\.test\.ts/);
  // o mapa do próprio Ronda, versionado no projeto, não é código do sistema
  assert.doesNotMatch(texto, /\.ronda\//);
  // como registrar, e o que a revisão cobre e não cobre
  assert.match(texto, /rodada abrir --area mensalidades,boletim/);
  assert.match(texto, /O que ela cobre: a parte já inspecionada cujo código mudou\. O que continua pedindo a inspeção da parte inteira/);
  assert.ok(g.processos() <= 6, `processos do git: ${g.processos()}`);
});

test('mudou (no ar): nada mudou, nada a revisar; sem a produção lida, diz o que fazer', () => {
  const s = sistema();
  const r = saidaDe(['mudou', '--projeto', s.raiz]);
  assert.equal(r.codigo, 0);
  assert.match(r.texto, /0 partes do mapa mudaram\.\nNada do que foi inspecionado mudou no ar/);
  // o projeto sem branch de produção: o Ronda lê a própria pasta
  gravarCodigoLido(s.dados, { versao: 1, origem: 'pasta', pasta: s.raiz, lido_em: '2026-12-09T10:00:00.000Z', motivo: 'sem remoto' });
  const semAr = saidaDe(['mudou', '--projeto', s.raiz]);
  assert.equal(semAr.codigo, 6);
  assert.match(semAr.texto, /mudou --desde <ref>/);
  rmSync(join(s.raiz, '.ronda', 'partes.json'));
  const semMapa = saidaDe(['mudou', '--projeto', s.raiz]);
  assert.equal(semMapa.codigo, 6);
  assert.match(semMapa.texto, /Falta a lista das partes/);
});

test('mudou (no ar): os processos do git não crescem com o número de partes', () => {
  const s = sistema({ partesAMais: 600 });
  const mudancas: Record<string, string> = {};
  for (let i = 0; i < 600; i += 3) mudancas[`api/extra/rota-${i}.ts`] = `app.get('/api/extra/${i}', extra);\n// mudou\n`;
  const ponta = s.h.commit('main', s.base, mudancas);
  s.h.gravar();
  s.h.noAr(ponta);
  lido(s, ponta);
  const g = contado(s.raiz);
  const linhas: string[] = [];
  assert.equal(runMudou(s.raiz, { git: g.git }, (l) => linhas.push(l)), 0);
  // as 200 rotas que mudaram e a tabela que não diz onde está (segue a área)
  assert.match(linhas.join('\n'), /201 partes do mapa mudaram, em 1 área\./);
  assert.ok(g.processos() <= 6, `processos do git: ${g.processos()}`);
});

test('mudou --desde: o trabalho ainda não publicado (commit, edição solta e arquivo novo), sem contar o que a base ganhou', () => {
  const s = sistema();
  // a base anda (outra pessoa mexeu no pagamento): não é desta revisão
  s.h.commit('main', s.base, { 'api/pagar.ts': "app.post('/api/pagar', pagar);\n// outra pessoa\n" });
  // o trabalho: um commit na branch, uma edição ainda sem commit e um arquivo novo que o git ainda não segue
  s.h.commit('trabalho', s.base, { 'api/boletim.ts': "app.get('/api/boletim/:id', boletim);\n// trabalho\n" });
  s.h.gravar();
  s.h.tirar('trabalho');
  writeFileSync(join(s.raiz, 'api', 'perfil.ts'), "app.get('/api/perfil', perfil);\n// edição solta\n");
  writeFileSync(join(s.raiz, 'api', 'exportar.ts'), "app.get('/api/exportar', exportar);\n");
  // no CI não há .ronda/dados: o mapa vem do git do projeto, a cobertura não
  rmSync(s.dados, { recursive: true });
  const g = contado(s.raiz);
  const linhas: string[] = [];
  assert.equal(runMudou(s.raiz, { desde: 'main', git: g.git }, (l) => linhas.push(l)), 0);
  const texto = linhas.join('\n');
  assert.match(texto, /O QUE MUDOU NA PASTA DE TRABALHO desde main \(a base comum é [0-9a-f]{7}\): 3 arquivos que rodam no ar, 2 partes do mapa tocadas, em 1 área\./);
  assert.match(texto, /- GET \/api\/boletim\/:id \(rota\)\n\s+mudou: api\/boletim\.ts\n\s+olhada antes: nunca, ou esta máquina não tem a cobertura/);
  assert.match(texto, /- GET \/api\/perfil \(rota\)/);
  assert.doesNotMatch(texto, /- POST \/api\/pagar/);
  assert.match(texto, /PARTES NOVAS \(1\)[^\n]*\n\s+rota: GET \/api\/exportar\s+\(api\/exportar\.ts\)/);
  assert.match(texto, /o diff: git diff [0-9a-f]{7} -- api\/boletim\.ts/);
  assert.match(texto, /não muda a cobertura/);
  assert.equal(g.processos(), 3);
  // nada foi criado no projeto
  assert.ok(!existsSync(s.dados));
  assert.deepEqual(execFileSync('git', ['-C', s.raiz, 'status', '--porcelain', '--', 'api'], { encoding: 'utf8' }).split('\n').filter(Boolean).sort(), [' M api/perfil.ts', '?? api/exportar.ts']);
});

test('mudou --desde: com a cobertura desta máquina, mostra a olhada de antes; sem o mapa, lista o diff inteiro', () => {
  const s = sistema();
  writeFileSync(join(s.raiz, 'api', 'pagar.ts'), "app.post('/api/pagar', pagar);\n// edição\n");
  const r = saidaDe(['mudou', '--desde', 'origin/main', '--projeto', s.raiz]);
  assert.equal(r.codigo, 0);
  assert.match(r.texto, /- POST \/api\/pagar \(rota\)\n\s+mudou: api\/pagar\.ts\n\s+olhada antes: 01\/12\/2026, na versão [0-9a-f]{7}, sem vulnerabilidade/);
  rmSync(join(s.raiz, '.ronda'), { recursive: true });
  const semMapa = saidaDe(['mudou', '--desde', 'origin/main', '--projeto', s.raiz]);
  assert.equal(semMapa.codigo, 0);
  assert.match(semMapa.texto, /ainda não tem o mapa das partes/);
  assert.match(semMapa.texto, /FORA DO MAPA: 1 arquivo que mudou não é de nenhuma parte \(api\/pagar\.ts\)/);
});

test('mudou --desde: a ref que não é um nome do git é recusada antes de chegar ao git', () => {
  for (const boa of ['origin/main', 'main', 'v1.2.3', 'HEAD~3', 'abc1234', 'release/2026-12', 'main@{1}']) assert.equal(refSegura(boa), true, boa);
  for (const ma of ['--output=/tmp/x', '-n', 'main..outra', 'main; rm -rf x', 'main outra', '$(x)', '', 'a'.repeat(201)]) assert.equal(refSegura(ma), false, ma);
  const s = sistema();
  const g = contado(s.raiz);
  assert.throws(() => runMudou(s.raiz, { desde: '--output=x', git: g.git }, () => {}), /--desde é o nome de uma branch/);
  assert.equal(g.processos(), 0);
  const r = saidaDe(['mudou', '--desde', 'branch-que-nao-existe', '--projeto', s.raiz]);
  assert.equal(r.codigo, 2);
  assert.match(r.erro, /o git daqui não conhece "branch-que-nao-existe"[\s\S]*fetch-depth: 0/);
  assert.equal(saidaDe(['mudou', 'qualquer', '--projeto', s.raiz]).codigo, 2);
});
