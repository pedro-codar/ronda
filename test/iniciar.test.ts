import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { RONDA_DIR, rodar, SAIDA } from '../src/cli.ts';

/**
 * O `iniciar` precisa servir para qualquer projeto e chegar sozinho ao perfil do sistema-exemplo: a skill não
 * pode trazer nome de tabela do exemplo (seria dica), e precisa apontar para os comandos que existem.
 */
const SKILL = join(RONDA_DIR, 'skills', 'ronda');
const NOMES_DO_EXEMPLO = ['organizacoes', 'membros', 'projetos', 'tarefas', 'comentarios', 'faturas', 'org_id', 'eh_membro', 'org_atual', 'fatura_detalhe', 'resumo_faturas'];

test('a skill do iniciar é genérica: nenhum nome do sistema-exemplo', () => {
  const texto = readFileSync(join(SKILL, 'INICIAR.md'), 'utf8').toLowerCase();
  assert.deepEqual(NOMES_DO_EXEMPLO.filter((n) => texto.includes(n)), []);
});

test('a SKILL.md aponta para o iniciar, e o iniciar usa os comandos que existem', async () => {
  assert.match(readFileSync(join(SKILL, 'SKILL.md'), 'utf8'), /skills\/ronda\/INICIAR\.md/);
  const iniciar = readFileSync(join(SKILL, 'INICIAR.md'), 'utf8');
  const ajuda: string[] = [];
  await rodar(['ajuda'], (t) => ajuda.push(t));
  for (const comando of ['descobrir', 'perfil ver', 'cenario criar', 'cenario conferir', 'cenario apagar']) {
    assert.ok(iniciar.includes(`ronda ${comando}`), `o iniciar cita ${comando}`);
    assert.ok(ajuda.join('\n').includes(comando.split(' ')[0]!), `a ajuda tem ${comando}`);
  }
  // As três perguntas que o código não responde, cada uma com o padrão.
  for (const pergunta of ['Nível de automação', 'Onde o conserto chega', 'Como saber o que está no ar']) assert.ok(iniciar.includes(pergunta), pergunta);
});

test('perfil sem subcomando é erro de uso', async () => {
  const saida: string[] = [];
  assert.equal(await rodar(['perfil', 'mostrar', '--projeto', join(RONDA_DIR, 'exemplo')], (t) => saida.push(t)), SAIDA.uso);
  assert.match(saida.join('\n'), /use: perfil conferir \| perfil ver/);
});

test('perfil ver mostra o perfil do sistema-exemplo sem precisar do banco', async () => {
  const saida: string[] = [];
  assert.equal(await rodar(['perfil', 'ver', '--projeto', join(RONDA_DIR, 'exemplo')], (t) => saida.push(t)), SAIDA.ok);
  assert.match(saida.join('\n'), /Empresa: "organização" é a tabela organizacoes/);
});
