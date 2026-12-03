import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { RONDA_DIR, rodar, SAIDA } from '../src/cli.ts';

/**
 * A inspeção precisa servir para qualquer projeto e achar sozinha os furos do sistema-exemplo num teste cego: o
 * roteiro não pode trazer nome do exemplo (seria dica), e precisa apontar para os comandos que existem.
 */
const SKILL = join(RONDA_DIR, 'skills', 'ronda');
const NOMES_DO_EXEMPLO = ['organizacoes', 'organização', 'membros', 'projetos', 'tarefas', 'comentarios', 'faturas', 'org_id', 'eh_membro', 'org_atual', 'fatura_detalhe', 'resumo_faturas'];

for (const arquivo of ['INSPECIONAR.md', 'SKILL.md', 'CONSERTAR.md']) {
  test(`${arquivo} é genérico: nenhum nome do sistema-exemplo`, () => {
    const texto = readFileSync(join(SKILL, arquivo), 'utf8').toLowerCase();
    assert.deepEqual(NOMES_DO_EXEMPLO.filter((n) => texto.includes(n)), []);
  });
}

test('o código do mapa e da varredura também não traz nome do exemplo', () => {
  for (const arquivo of ['mapa.ts', 'varredura.ts', 'comandos/mapa.ts', 'comandos/varredura.ts', 'exclusivo.ts', 'conserto.ts', 'comandos/conserto.ts', 'git.ts']) {
    const texto = readFileSync(join(RONDA_DIR, 'src', arquivo), 'utf8').toLowerCase();
    assert.deepEqual(NOMES_DO_EXEMPLO.filter((n) => new RegExp(`\\b${n}\\b`).test(texto)), [], arquivo);
  }
});

test('a SKILL.md aponta para a inspeção, e a inspeção usa os comandos que existem', async () => {
  assert.match(readFileSync(join(SKILL, 'SKILL.md'), 'utf8'), /skills\/ronda\/INSPECIONAR\.md/);
  const roteiro = readFileSync(join(SKILL, 'INSPECIONAR.md'), 'utf8');
  const ajuda: string[] = [];
  await rodar(['ajuda'], (t) => ajuda.push(t));
  for (const comando of ['cenario conferir', 'exclusivo pegar', 'exclusivo soltar', 'mapa --area', 'varredura --area', 'varredura --sem-login', 'varredura --sem-area', 'achado novo', 'fechar --area']) {
    assert.ok(roteiro.includes(`ronda ${comando}`), `o roteiro cita ${comando}`);
    assert.ok(ajuda.join('\n').includes(comando.split(' ')[0]!), `a ajuda tem ${comando}`);
  }
  // As seções do relatório que o fechar cobra, e a regra de ler o juiz e o catálogo antes.
  for (const secao of ['## Resumo', '## Vazou', '## Sem veredito', '## O que não foi testado e por quê', '## Dúvidas para conferir', '## Protegido']) assert.ok(roteiro.includes(secao), secao);
  assert.match(roteiro, /JUIZ\.md/);
  assert.match(roteiro, /_COMO-USAR\.md/);
});

test('varredura sem escolher o que varrer é erro de uso', async () => {
  const saida: string[] = [];
  assert.equal(await rodar(['varredura', '--projeto', join(RONDA_DIR, 'exemplo')], (t) => saida.push(t)), SAIDA.uso);
  assert.match(saida.join('\n'), /use: varredura --area/);
});
