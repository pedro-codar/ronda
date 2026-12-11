// O painel num projeto grande: o número de processos do git não cresce com o número de achados, de áreas e de
// versões olhadas. Mede processos, não tempo (o tempo varia no CI). O projeto é inventado e gerado aqui.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { addFinding, registrarCorrecao } from '../plugin/src/achados.ts';
import { gravarInspecao, registrarOlhadas } from '../plugin/src/cobertura.ts';
import { lerSituacao } from '../plugin/src/painel/dados.ts';
import { correcaoPublicada, gitDe, gravarCodigoLido, type Git } from '../plugin/src/producao.ts';
import { abrirPasta } from '../plugin/src/projeto.ts';

const AREAS = 18;
const PARTES = 4_200;
const VERSOES = 20;

/** Monta a história num processo só (git fast-import) e devolve o commit de cada marca. */
function historia(raiz: string, comandos: string): Map<string, string> {
  const marcas = join(raiz, '..', 'marcas.txt');
  execFileSync('git', ['-C', raiz, 'fast-import', '--quiet', `--export-marks=${marcas}`], { input: comandos, stdio: ['pipe', 'pipe', 'pipe'] });
  return new Map(
    readFileSync(marcas, 'utf8')
      .trim()
      .split(/\r?\n/)
      .map((l) => l.split(' ') as [string, string]),
  );
}

interface Projeto {
  raiz: string;
  /** O commit do ar. */
  ar: string;
  /** Os commits da main, em ordem. */
  main: string[];
  /** As correções: na história da produção, de uma branch que entrou por squash, e as que não foram ao ar. */
  naHistoria: string[];
  porSquash: string[];
  pendentes: string[];
}

function projetoGrande(): Projeto {
  const base = mkdtempSync(join(tmpdir(), 'ronda-grande-'));
  const raiz = join(base, 'sistema');
  mkdirSync(raiz);
  execFileSync('git', ['-C', raiz, 'init', '--quiet', '-b', 'main']);
  let t = '';
  let marca = 0;
  let data = 1_780_000_000;
  const arq = (caminho: string, texto: string) => `M 100644 inline ${caminho}\ndata ${Buffer.byteLength(texto)}\n${texto}\n`;
  const commit = (ref: string, de: number | undefined, mensagem: string, arquivos: string): number => {
    marca++;
    data += 60;
    t += `commit ${ref}\nmark :${marca}\ncommitter Teste <teste@exemplo.test> ${data} +0000\ndata ${Buffer.byteLength(mensagem)}\n${mensagem}\n${de ? `from :${de}\n` : ''}${arquivos}\n`;
    return marca;
  };
  // A base: cada área com cinco arquivos, e um esquema que cita as tabelas.
  let arquivos = '';
  for (let a = 0; a < AREAS; a++) for (let j = 0; j < 5; j++) arquivos += arq(`app/area-${a}/arquivo-${j}.ts`, `export const a${a}_${j} = 0;\n`);
  arquivos += arq('db/0001_base.sql', Array.from({ length: AREAS }, (_, a) => `create table tabela_${a} (id int);\n`).join(''));
  const marcasDaMain: number[] = [commit('refs/heads/main', undefined, 'base', arquivos)];
  // A main anda: cada commit mexe numa área; um deles muda o esquema.
  for (let i = 1; i <= 30; i++) {
    const a = i % AREAS;
    const extra = i === 15 ? arq('db/0002_mais.sql', 'alter table tabela_3 add column x int;\n') : '';
    marcasDaMain.push(commit('refs/heads/main', marcasDaMain.at(-1), `muda ${i}`, arq(`app/area-${a}/arquivo-0.ts`, `export const a${a}_0 = ${i};\n`) + extra));
  }
  // Vinte correções que entram direto na main.
  const naHistoria: number[] = [];
  for (let i = 0; i < 20; i++) {
    const m = commit('refs/heads/main', marcasDaMain.at(-1), `corrige ${i}`, arq(`app/area-${i % AREAS}/conserto-${i}.ts`, `export const c${i} = true;\n`));
    marcasDaMain.push(m);
    naHistoria.push(m);
  }
  // Dez correções numa branch que entra na main por squash (a mesma árvore, outra história).
  const porSquash: number[] = [];
  let lado = marcasDaMain.at(-1)!;
  let squash = '';
  for (let i = 0; i < 10; i++) {
    const caminho = `app/area-${i}/lado-${i}.ts`;
    const texto = `export const l${i} = true;\n`;
    lado = commit('refs/heads/lado', lado, `lado ${i}`, arq(caminho, texto));
    porSquash.push(lado);
    squash += arq(caminho, texto);
  }
  marcasDaMain.push(commit('refs/heads/main', marcasDaMain.at(-1), 'squash do lado', squash));
  // Dez correções que ainda não foram ao ar.
  const pendentes: number[] = [];
  let pendente = marcasDaMain.at(-1)!;
  for (let i = 0; i < 10; i++) {
    pendente = commit('refs/heads/pendente', pendente, `pendente ${i}`, arq(`app/area-${i}/pendente-${i}.ts`, `export const p${i} = true;\n`));
    pendentes.push(pendente);
  }
  const sha = historia(raiz, t);
  const de = (m: number) => sha.get(`:${m}`)!;
  execFileSync('git', ['-C', raiz, 'checkout', '--quiet', '-f', 'main']);
  return { raiz, ar: de(marcasDaMain.at(-1)!), main: marcasDaMain.map(de), naHistoria: naHistoria.map(de), porSquash: porSquash.map(de), pendentes: pendentes.map(de) };
}

/** O git que conta os processos. */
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

test('o painel num projeto grande: poucos processos do git, quaisquer que sejam os achados, as áreas e as versões', () => {
  const pr = projetoGrande();
  const p = abrirPasta(pr.raiz);
  mkdirSync(p.dadosDir, { recursive: true });
  // O que foi lido do ar: a ponta da main.
  gravarCodigoLido(p.dadosDir, { versao: 1, origem: 'producao', pasta: pr.raiz, lido_em: '2026-12-09T10:00:00.000Z', remoto: 'origin', branch: 'main', commit: pr.ar, curto: pr.ar.slice(0, 7), data: '2026-12-09T09:00:00Z', forca: 'fraca', evidencia: 'teste', fetch: 'ok' });
  // As partes: milhares, espalhadas pelas áreas; cada área foi inspecionada numa versão antiga.
  const areas = Array.from({ length: AREAS }, (_, a) => ({ nome: `area-${a}`, titulo: `Área ${a}` }));
  const partes = Array.from({ length: PARTES }, (_, i) => ({ id: `parte ${i}`, tipo: 'tela', nome: `tabela_${i % AREAS}_${i}`, area: `area-${i % AREAS}`, onde: [`app/area-${i % AREAS}/arquivo-${i % 5}.ts`] }));
  writeFileSync(join(p.rondaDir, 'partes.json'), JSON.stringify({ versao: 1, areas, partes }));
  for (let a = 0; a < AREAS; a++) gravarInspecao(join(p.dadosDir, 'inspecoes'), { date: `2026-12-0${1 + (a % 8)}T10:${String(a).padStart(2, '0')}:00.000Z`, area: `area-${a}`, scope: 'x', who: 'teste', commit: pr.main[a]! });
  // As olhadas: vinte versões diferentes.
  const cobertura = join(p.dadosDir, 'cobertura.json');
  for (let v = 0; v < VERSOES; v++) {
    const minhas = partes.filter((_, i) => i % VERSOES === v);
    const problemas = registrarOlhadas(minhas.map((x) => ({ parte: x.id, resultado: 'sem-vulnerabilidade', nota: 'olhada' })), { partes }, cobertura, { versao: pr.main[v + 5]!.slice(0, 7) });
    assert.deepEqual(problemas, []);
  }
  // Quarenta achados corrigidos: vinte na história, dez por squash, dez ainda fora do ar.
  const files = { findings: join(p.dadosDir, 'achados.json'), locks: join(p.dadosDir, 'travas') };
  const todos = [...pr.naHistoria, ...pr.porSquash, ...pr.pendentes];
  todos.forEach((c, i) => {
    const f = addFinding({ area: `area-${i % AREAS}`, target: `parte ${i}`, attacker: 'cliente', danger: 'alto', nivel: 'confirmada pelo código', prova: `app/area-${i % AREAS}/arquivo-0.ts: sem conferir o dono`, texto: { titulo: `Um cliente vê o dado de outro cliente (${i})` } }, files);
    registrarCorrecao(f.id, c, files, '2026-12-08');
  });

  const g = contado(pr.raiz);
  const s = lerSituacao(p, { agora: new Date('2026-12-09T12:00:00Z'), git: g.git });
  // Antes: um ou mais processos por achado, por área e por versão olhada (perto de 200 aqui). Agora, um punhado: o que
  // abre a memória do que o git respondeu, e as perguntas em lote (as mudanças das áreas e das partes numa só).
  assert.ok(g.processos() <= 8, `processos do git: ${g.processos()}`);
  // A montagem seguinte, com o commit de produção e o HEAD parados: só o processo que confere o HEAD, e o mesmo painel.
  const g2 = contado(pr.raiz);
  const s2 = lerSituacao(p, { agora: new Date('2026-12-09T12:00:00Z'), git: g2.git });
  assert.equal(g2.processos(), 1);
  assert.deepEqual(s2, s);
  assert.equal(s.numeros.aguardandoPublicacao, 10);
  // O squash conta como publicado; a branch que não entrou, não.
  const gg = gitDe(pr.raiz);
  assert.equal(correcaoPublicada(gg, pr.porSquash[3]!, pr.ar), true);
  assert.equal(correcaoPublicada(gg, pr.pendentes[3]!, pr.ar), false);
  assert.equal(correcaoPublicada(gg, pr.naHistoria[3]!, pr.ar), true);
  // As áreas que mudaram depois da inspeção: a área 5 (inspecionada em main[5]) mudou com o commit "muda 23".
  assert.ok(s.areas.find((a) => a.nome === 'area-5')?.mudouNoAr);
  assert.ok(s.conferido.mudaram > 0 && s.conferido.mudaram < PARTES);
});
