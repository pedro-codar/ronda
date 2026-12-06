import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { classesDoCatalogo } from '../plugin/src/catalogo.ts';

/**
 * O catálogo é o conhecimento que a inspeção e o conserto leem: toda classe de falha precisa ter as mesmas
 * seções, na mesma ordem, para o Claude achar o que procura sem ler a página inteira. Este teste garante a
 * forma; o conteúdo é revisado na PR.
 */
const CATALOGO = join(import.meta.dirname, '..', 'plugin', 'catalogo');
const MODELO = '_MODELO.md';
const INDICE = '_COMO-USAR.md';
const PROVAS = ['leitura', 'diferencial', 'enumeracao', 'limite', 'escrita'];

/** Os nomes do sistema-exemplo: a inspeção dele precisa achar os furos sem dica vinda do catálogo. */
const NOMES_DO_EXEMPLO = ['organizacoes', 'membros', 'projetos', 'tarefas', 'comentarios', 'faturas', 'convites_org', 'convidar-membro'];

interface Pagina {
  arquivo: string;
  titulo: string;
  abertura: string;
  secoes: Map<string, string>;
  ordem: string[];
}

/** Lê uma página: o título, o parágrafo de abertura e as seções `##` (fora dos blocos de código). */
function ler(arquivo: string): Pagina {
  const linhas = readFileSync(join(CATALOGO, arquivo), 'utf8').replaceAll('\r\n', '\n').split('\n');
  let titulo = '';
  const abertura: string[] = [];
  const secoes = new Map<string, string>();
  const ordem: string[] = [];
  let atual: string | undefined;
  let corpo: string[] = [];
  let emCodigo = false;
  const fecharSecao = () => {
    if (atual !== undefined) secoes.set(atual, corpo.join('\n'));
  };
  for (const linha of linhas) {
    if (linha.startsWith('```')) emCodigo = !emCodigo;
    if (!emCodigo && !titulo && linha.startsWith('# ')) {
      titulo = linha.slice(2).trim();
      continue;
    }
    if (!emCodigo && linha.startsWith('## ')) {
      fecharSecao();
      atual = linha.slice(3).trim();
      ordem.push(atual);
      corpo = [];
      continue;
    }
    if (atual === undefined) abertura.push(linha);
    else corpo.push(linha);
  }
  fecharSecao();
  return { arquivo, titulo, abertura: abertura.join('\n').trim(), secoes, ordem };
}

const arquivos = readdirSync(CATALOGO).filter((nome) => nome.endsWith('.md'));
const classes = arquivos.filter((nome) => !nome.startsWith('_')).sort();
const modelo = ler(MODELO);

test('o modelo tem as cinco seções fixas, nesta ordem', () => {
  assert.deepEqual(modelo.ordem, ['O que é', 'Onde achar', 'Como provar', 'Como consertar', 'Como provar que fechou']);
});

test('o catálogo tem classes', () => {
  assert.ok(classes.length >= 10, `só ${classes.length} classe(s) em catalogo/`);
});

for (const arquivo of classes) {
  test(`${arquivo}: forma do modelo`, () => {
    assert.match(arquivo, /^[a-z0-9]+(-[a-z0-9]+)*\.md$/, 'nome do arquivo em minúsculas, separado por hífen');
    const pagina = ler(arquivo);
    assert.ok(pagina.titulo, 'falta o título (# ...) na primeira linha');
    assert.ok(pagina.abertura, 'falta a linha de abertura (o que é e quando vale testar) antes das seções');
    assert.deepEqual(pagina.ordem, modelo.ordem, 'as seções ## precisam ser as do modelo, nesta ordem, e só elas');
    for (const [secao, corpo] of pagina.secoes) assert.ok(corpo.trim(), `a seção "${secao}" está vazia`);
    assert.doesNotMatch(readFileSync(join(CATALOGO, arquivo), 'utf8'), /<!--/, 'sobrou comentário do modelo');
  });

  test(`${arquivo}: como provar diz a prova e quando vazou`, () => {
    const corpo = ler(arquivo).secoes.get('Como provar') ?? '';
    const prova = /^- \*\*Prova:\*\*(.*)$/m.exec(corpo);
    assert.ok(prova, 'falta a linha "- **Prova:**"');
    const citadas = [...(prova[1] ?? '').matchAll(/`([a-z]+)`/g)].map((m) => m[1]);
    assert.ok(citadas.some((p) => PROVAS.includes(p ?? '')), `a prova precisa ser uma de: ${PROVAS.join(', ')}`);
    assert.match(corpo, /^- \*\*Vazou quando:\*\*/m, 'falta a linha "- **Vazou quando:**"');
    assert.match(corpo, /\b(?:req|canal) --area /, 'falta a sequência de req (ou de canal, no Realtime)');
  });

  test(`${arquivo}: como consertar traz código concreto`, () => {
    const corpo = ler(arquivo).secoes.get('Como consertar') ?? '';
    assert.match(corpo, /```(sql|ts|toml)\n/, 'falta o conserto em SQL, TypeScript ou toml');
    assert.match(corpo, /\*\*Quem chama\.\*\*/, 'falta o "**Quem chama.**" (mapear antes de fechar)');
    assert.match(corpo, /\*\*Sem quebrar quem está no ar\.\*\*/, 'falta o "**Sem quebrar quem está no ar.**"');
  });

  test(`${arquivo}: como provar que fechou tem a tentativa e o controle`, () => {
    const corpo = ler(arquivo).secoes.get('Como provar que fechou') ?? '';
    assert.match(corpo, /^- \*\*A tentativa recusada:\*\*/m);
    assert.match(corpo, /^- \*\*O controle ainda passa:\*\*/m);
  });
}

test('o índice do _COMO-USAR lista toda classe, e só elas', () => {
  const indice = readFileSync(join(CATALOGO, INDICE), 'utf8');
  const listadas = [...indice.matchAll(/^\| \[[^\]]+\]\(([^)]+\.md)\) \|/gm)].map((m) => m[1]).sort();
  assert.deepEqual(listadas, classes);
});

/** A camada de plataforma: `catalogo/plataformas/<plataforma>.md`, o saber de uma plataforma que aponta para as classes. */
const PLATAFORMAS = join(CATALOGO, 'plataformas');
const plataformas = existsSync(PLATAFORMAS) ? readdirSync(PLATAFORMAS).filter((nome) => nome.endsWith('.md')).sort() : [];

test('nenhuma página usa os nomes do sistema-exemplo', () => {
  const nomes = new RegExp(`\\b(${NOMES_DO_EXEMPLO.join('|')})\\b`, 'i');
  const todas = [...arquivos.map((a) => join(CATALOGO, a)), ...plataformas.map((p) => join(PLATAFORMAS, p))];
  const problemas = todas.filter((arquivo) => nomes.test(readFileSync(arquivo, 'utf8')));
  assert.deepEqual(problemas, []);
});

test('a pasta das plataformas não entra como classe', () => {
  assert.ok(plataformas.includes('supabase.md'), 'falta catalogo/plataformas/supabase.md');
  const ids = classesDoCatalogo(CATALOGO);
  assert.deepEqual(ids, classes.map((c) => c.replace(/\.md$/, '')));
});

for (const plataforma of plataformas) {
  test(`plataformas/${plataforma}: cada armadilha aponta para uma classe que existe`, () => {
    const texto = readFileSync(join(PLATAFORMAS, plataforma), 'utf8').replaceAll('\r\n', '\n');
    assert.match(plataforma, /^[a-z0-9]+(-[a-z0-9]+)*\.md$/);
    assert.match(texto, /^# \S/, 'falta o título (# ...) na primeira linha');
    const armadilhas = texto.split(/^## As armadilhas$/m)[1]?.split(/^## /m)[0] ?? '';
    const blocos = armadilhas.split(/^### /m).slice(1);
    assert.ok(blocos.length > 0, 'falta a seção "## As armadilhas" com as armadilhas em ###');
    for (const bloco of blocos) {
      const nome = bloco.split('\n')[0];
      const classe = /^\*\*Classe:\*\*(.*)$/m.exec(bloco);
      assert.ok(classe, `"${nome}": falta a linha "**Classe:**"`);
      const citadas = [...(classe[1] ?? '').matchAll(/\]\(\.\.\/([a-z0-9-]+)\.md\)/g)].map((m) => `${m[1]}.md`);
      assert.ok(citadas.length > 0, `"${nome}": a linha "**Classe:**" não aponta para nenhuma classe`);
      for (const c of citadas) assert.ok(classes.includes(c), `"${nome}": a classe ${c} não existe`);
    }
    for (const m of texto.matchAll(/\]\(\.\.\/([a-z0-9-]+\.md)\)/g)) assert.ok(classes.includes(m[1] ?? ''), `link para ${m[1]}, que não existe`);
  });
}

test('o _COMO-USAR lista toda plataforma', () => {
  const indice = readFileSync(join(CATALOGO, INDICE), 'utf8');
  for (const p of plataformas) assert.ok(indice.includes(`(plataformas/${p})`), `o _COMO-USAR não cita plataformas/${p}`);
});
