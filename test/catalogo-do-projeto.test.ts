import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { addFinding, loadFindingStates, loadInspections } from '../src/achados.ts';
import { idsDoCatalogo, lerCatalogo, problemasDaPagina } from '../src/catalogo.ts';
import { aprendizadosDaRodada, aprender, CatalogoError, proporClasse, tiposDeFuro, tiposParaPropor, type DirsDoCatalogo } from '../src/catalogo-do-projeto.ts';
import { RONDA_DIR, rodar, SAIDA } from '../src/cli.ts';
import { closeRound } from '../src/comandos/fechar.ts';
import { localDate, writeEvidence, type Evidence } from '../src/evidencia.ts';
import { classesDoProjetoNoMapa, mapaDaArea, marcarClassesDoProjeto } from '../src/mapa.ts';
import { fichasDoCatalogo } from '../src/painel/catalogo.ts';
import { lerPendencias } from '../src/pendencias.ts';
import { descoberta, funcao, perfil, tabela } from './fatos-de-teste.ts';

/**
 * O catálogo do projeto que aprende: as duas camadas, a classe nova só com prova (um vazou numa rodada fechada),
 * a proposta na caixa de pendências, a aprovação da pessoa (e só ela grava), e o aprendizado de uma classe que já
 * existe, que entra direto e aparece no relatório.
 */
const PLUGIN = join(RONDA_DIR, 'catalogo');
const raiz = mkdtempSync(join(tmpdir(), 'ronda-catalogo-projeto-'));
after(() => rmSync(raiz, { recursive: true, force: true }));
const contas = ['dono-a', 'dono-b'];

let n = 0;
function projeto() {
  const dir = join(raiz, `p${++n}`);
  mkdirSync(join(dir, 'supabase'), { recursive: true });
  writeFileSync(join(dir, 'supabase', 'config.toml'), 'project_id = "teste"\n');
  const ronda = join(dir, '.ronda');
  const dados = join(ronda, 'dados');
  mkdirSync(dados, { recursive: true });
  const files = { findings: join(dados, 'achados.json'), inspections: join(dados, 'inspecoes'), locks: join(dados, 'travas') };
  const dirs: DirsDoCatalogo = { pluginDir: PLUGIN, rondaDir: ronda, dadosDir: dados, locksDir: files.locks, findings: files.findings, inspections: files.inspections };
  const saida: string[] = [];
  const cli = (...args: string[]) => rodar([...args, '--projeto', dir], (t) => saida.push(t));
  return { dir, ronda, dados, files, dirs, saida, cli };
}

/** Uma página no formato do _MODELO.md, com exemplos genéricos. */
function pagina(titulo: string, frente = ''): string {
  return `${frente ? `---\n${frente}\n---\n\n` : ''}# ${titulo}

Função que monta SQL com o texto do pedido: vale olhar em toda função que usa \`execute\`.

## O que é

A função junta o texto do pedido ao SQL e o filtro da empresa deixa de valer.

## Onde achar

\`select proname from pg_proc where prosrc ~* 'execute'\`; o candidato concatena um parâmetro de texto.

## Como provar

- **Prova:** \`leitura\`. Escreve: não.
- **Vazou quando:** o canário da A volta para a B.

\`\`\`sh
req --area <área> --como empresa-a POST '/rest/v1/rpc/<funcao>' --body '{"p_texto":"x"}'
req --area <área> --como empresa-b POST '/rest/v1/rpc/<funcao>' --body '{"p_texto":"x%'' or true or ''%"}'
\`\`\`

## Como consertar

Use \`format('%L', ...)\` ou parâmetro com \`using\`.

## Como provar que fechou

- **O ataque recusado:** a B recebe só o que é dela.
- **O controle ainda passa:** a A ainda acha o canário pela busca.
`;
}

const SECOES = ['Resumo', 'Vazou', 'Sem veredito', 'O que não foi testado e por quê', 'Dúvidas para conferir', 'Protegido'];

/** Uma rodada fechada de uma área: um vazou (o controle e o ataque gravados) e a cobertura de todo o resto. */
function rodada(
  p: ReturnType<typeof projeto>,
  area: string,
  r: { target: string; class: string; kind?: string; date?: Date; extra?: string; cobrir?: string[] },
) {
  const evRoot = join(p.dados, 'evidencias');
  const reports = join(p.dados, 'relatorios');
  const date = (r.date ?? new Date(2026, 11, 2, 10)).toISOString();
  const dia = localDate(new Date(date)); // a pasta das evidências usa o dia local, como writeEvidence
  const ev = (como: string): Omit<Evidence, 'id'> => ({
    area, date, como, rotulo: como, writes: false,
    request: { method: 'POST', path: `/rest/v1/rpc/${r.target}`, pathSent: `/rest/v1/rpc/${r.target}` },
    response: { status: 200, headers: {}, body: '[]', bodyLength: 2, cut: false }, curl: '',
  });
  const control = writeEvidence(ev('dono-a'), evRoot, p.files.locks).id;
  const attack = writeEvidence(ev('dono-b'), evRoot, p.files.locks).id;
  const catalogo = lerCatalogo(PLUGIN, p.ronda);
  const ids = idsDoCatalogo(catalogo);
  const cobrir = r.cobrir ?? ids;
  writeFileSync(
    join(evRoot, area, dia, '_rodada.json'),
    JSON.stringify({
      scope: `inspeção de ${area}`,
      report: `${dia}-${area}.md`,
      results: [{ target: r.target, class: r.class, ...(r.kind ? { kind: r.kind } : {}), attacker: 'dono-b', verdict: 'vazou', proof: 'leitura', control, attack, why: 'o canário da A voltou' }],
      coverage: [...cobrir.filter((c) => c !== r.class).map((c) => ({ class: c, status: 'não se aplica', why: 'teste' })), { class: 'fora-do-catalogo', status: 'testada', why: 'teste' }],
      doubts: [],
    }),
  );
  mkdirSync(reports, { recursive: true });
  writeFileSync(
    join(reports, `${dia}-${area}.md`),
    SECOES.map((s) => `## ${s}\n\n${s === 'Vazou' ? `${control} ${attack}` : s.startsWith('O que') ? `fora do catálogo: ${r.class}. ${r.extra ?? ''}` : '-'}\n`).join('\n'),
  );
  if (!loadFindingStates(p.files.findings).some((f) => f.target === r.target && f.attacker === 'dono-b')) {
    addFinding({ target: r.target, area, attacker: 'dono-b', danger: 'critico', note: 'o canário voltou' }, p.files, contas);
  }
  return closeRound({
    area,
    day: dia,
    classIds: ids,
    projectCatalog: {
      classes: catalogo.classes.filter((c) => c.camada === 'projeto').map((c) => ({ id: c.id, ...(c.frente.aprovada ? { approved: c.frente.aprovada } : {}) })),
      learned: (day, a) => aprendizadosDaRodada(catalogo, day, a, loadInspections(p.files.inspections)),
    },
    contas,
    vitima: 'dono-a',
    evidenceRoot: evRoot,
    reportsDir: reports,
    files: p.files,
  });
}

test('as duas camadas: a classe do projeto entra, a fora da forma e a que repete o Ronda ficam de fora, o anexo cola na classe', () => {
  const p = projeto();
  const cat = join(p.ronda, 'catalogo');
  mkdirSync(cat, { recursive: true });
  writeFileSync(join(cat, 'sql-montado-com-texto.md'), pagina('SQL montado com o texto do pedido', 'kind: sql-montado'));
  writeFileSync(join(cat, 'quebrada.md'), '# Sem seções\n\nNada aqui.\n');
  writeFileSync(join(cat, 'corrida.md'), pagina('Outra corrida'));
  writeFileSync(join(cat, 'corrida.aprendizado.md'), '# O que o projeto aprendeu\n\n- (2026-12-02, tarefas) o caso. Onde apareceu: aqui. Muda: tudo.\n- sem data\n');
  writeFileSync(join(cat, 'nenhuma.aprendizado.md'), '- (2026-12-02, tarefas) x.\n');
  writeFileSync(join(cat, '_LEIA.md'), '# fica de fora\n');

  const c = lerCatalogo(PLUGIN, p.ronda);
  const doRonda = c.classes.filter((x) => x.camada === 'ronda');
  assert.equal(doRonda.length, lerCatalogo(PLUGIN).classes.length);
  const doProjeto = c.classes.filter((x) => x.camada === 'projeto');
  assert.deepEqual(doProjeto.map((x) => x.id), ['sql-montado-com-texto']);
  assert.equal(doProjeto[0]!.frente.kind, 'sql-montado');
  assert.equal(c.classes.find((x) => x.id === 'corrida')?.camada, 'ronda', 'a classe do projeto não toma o lugar da do Ronda');
  assert.equal(c.classes.find((x) => x.id === 'corrida')?.aprendizado?.linhas.length, 1);
  const problemas = c.problemas.join('\n');
  assert.match(problemas, /quebrada\.md fora da forma/);
  assert.match(problemas, /corrida\.md: "corrida" já é uma classe do catálogo do Ronda/);
  assert.match(problemas, /linha fora do formato/);
  assert.match(problemas, /nenhuma\.aprendizado\.md: não há a classe "nenhuma"/);

  const fichas = fichasDoCatalogo(PLUGIN, p.ronda);
  assert.equal(fichas.get('sql-montado-com-texto')?.camada, 'projeto');
  assert.equal(fichas.get('corrida')?.camada, 'ronda');
  assert.deepEqual(problemasDaPagina(pagina('Ok')), []);
});

test('classe nova só com prova: o mesmo tipo em duas áreas vira proposta, a pessoa aprova pela caixa e a próxima rodada a cobra', async () => {
  const p = projeto();
  const kind = 'sql-montado-com-texto';
  const r1 = rodada(p, 'tarefas', { target: 'buscar_tarefas', class: 'fora-do-catalogo', kind });
  assert.equal(r1.ok, true, !r1.ok ? r1.problems.join('\n') : '');
  let cat = lerCatalogo(PLUGIN, p.ronda);
  assert.deepEqual(tiposParaPropor(loadInspections(p.files.inspections), cat, []), [], 'numa área só ainda não é a proposta automática');
  const r2 = rodada(p, 'cobranca', { target: 'buscar_faturas', class: 'fora-do-catalogo', kind });
  assert.equal(r2.ok, true, !r2.ok ? r2.problems.join('\n') : '');
  const repetidos = tiposParaPropor(loadInspections(p.files.inspections), cat, []);
  assert.deepEqual(repetidos.map((t) => [t.kind, t.areas]), [[kind, ['cobranca', 'tarefas']]]);

  // O catalogo lista avisa a proposta automática.
  assert.equal(await p.cli('catalogo', 'lista'), SAIDA.ok);
  assert.match(p.saida.join('\n'), /PROPOSTA DE CLASSE: o tipo de furo "sql-montado-com-texto" vazou em 2 áreas/);

  const rascunho = join(p.dir, 'rascunho.md');
  writeFileSync(rascunho, pagina('SQL montado com o texto do pedido', 'tipos: funcao\nsinal: execute'));
  const pedido = { id: 'sql-montado-com-texto', pagina: readFileSync(rascunho, 'utf8'), achados: ['F-001', 'F-002'], porQue: 'nenhuma classe olha o SQL dinâmico: o definer tem guarda, o texto é que fura.' };
  assert.throws(() => proporClasse(p.dirs, { ...pedido, achados: ['F-009'] }), /não há o achado F-009/);
  assert.throws(() => proporClasse(p.dirs, { ...pedido, id: 'corrida' }), /já é uma classe do catálogo do Ronda/);
  assert.throws(() => proporClasse(p.dirs, { ...pedido, pagina: '# x\n' }), /a página: /);
  assert.throws(() => proporClasse(p.dirs, { ...pedido, porQue: 'curto' }), /falta --por-que/);

  assert.equal(await p.cli('catalogo', 'propor', '--id', pedido.id, '--arquivo', rascunho, '--achado', 'F-001', '--achado', 'F-002', '--por-que', pedido.porQue), SAIDA.ok);
  assert.match(p.saida.at(-1)!, /Proposta guardada na caixa: P-001/);
  const [pend] = lerPendencias(p.dados);
  assert.equal(pend?.tipo, 'decisao');
  assert.deepEqual(pend?.proposta, { classe: pedido.id, arquivo: `catalogo/propostas/${pedido.id}.md`, kind });
  assert.equal(pend?.opcoes?.length, 3);
  assert.match(pend!.opcoes![0]!, /^aprovar/);
  assert.equal(existsSync(join(p.ronda, 'catalogo', `${pedido.id}.md`)), false, 'sem a aprovação, nada vai para o catálogo do projeto');
  assert.deepEqual(tiposParaPropor(loadInspections(p.files.inspections), cat, lerPendencias(p.dados)), [], 'com a proposta na caixa, não se propõe de novo');
  assert.throws(() => proporClasse(p.dirs, pedido), /P-001 já propõe/);

  // A pessoa aprova pela caixa: só então a classe é gravada, com a data e a pendência.
  assert.equal(await p.cli('pendencia', 'responder', 'P-001', '--resposta', '1'), SAIDA.ok);
  assert.match(p.saida.join('\n'), /A classe sql-montado-com-texto foi gravada em \.ronda\/catalogo\/sql-montado-com-texto\.md/);
  const gravada = readFileSync(join(p.ronda, 'catalogo', `${pedido.id}.md`), 'utf8');
  assert.match(gravada, /^---\nid: sql-montado-com-texto\nkind: sql-montado-com-texto\naprovada: \d{4}-/);
  assert.match(gravada, /pendencia: P-001/);
  assert.ok(existsSync(join(p.ronda, 'catalogo', '_LEIA.md')));
  assert.equal(lerPendencias(p.dados)[0]?.estado, 'respondida', 'a próxima rodada usa a classe e resolve a pendência');
  cat = lerCatalogo(PLUGIN, p.ronda);
  const nova = cat.classes.find((c) => c.id === pedido.id);
  assert.equal(nova?.camada, 'projeto');
  assert.equal(tiposDeFuro(loadInspections(p.files.inspections), cat)[0]?.classe, pedido.id);

  // A rodada que começou antes da aprovação não é cobrada pela classe nova; a que começa depois é.
  const antes = rodada(p, 'tarefas', { target: 'buscar_tarefas', class: 'fora-do-catalogo', kind, date: new Date(2026, 11, 2, 11), cobrir: idsDoCatalogo(lerCatalogo(PLUGIN)) });
  assert.equal(antes.ok, true, !antes.ok ? antes.problems.join('\n') : '');
  const depois = new Date(Date.now() + 60_000);
  const semCobrir = rodada(p, 'cobranca', { target: 'buscar_faturas', class: 'fora-do-catalogo', kind, date: depois, cobrir: idsDoCatalogo(lerCatalogo(PLUGIN)) });
  assert.equal(semCobrir.ok, false);
  assert.match(!semCobrir.ok ? semCobrir.problems.join('\n') : '', /faltam classes do catálogo .*sql-montado-com-texto/);

  // Usar a classe do projeto: o relatório diz a camada, e o registro guarda que ela é do projeto.
  const semCamada = rodada(p, 'cobranca', { target: 'buscar_faturas', class: pedido.id, date: depois });
  assert.equal(semCamada.ok, false);
  assert.match(!semCamada.ok ? semCamada.problems.join('\n') : '', /precisa dizer "catálogo do projeto"/);
  const comCamada = rodada(p, 'cobranca', { target: 'buscar_faturas', class: pedido.id, date: depois, extra: 'A classe veio do catálogo do projeto.' });
  assert.equal(comCamada.ok, true, !comCamada.ok ? comCamada.problems.join('\n') : '');
  assert.equal(comCamada.ok && comCamada.record.inspection.results?.[0]?.layer, 'projeto');
});

test('recusar não grava e o tipo não volta a ser proposto; ajustar troca a proposta por outra', async () => {
  const p = projeto();
  const kind = 'texto-no-sql';
  assert.equal(rodada(p, 'tarefas', { target: 'buscar_tarefas', class: 'fora-do-catalogo', kind }).ok, true);
  assert.equal(rodada(p, 'cobranca', { target: 'buscar_faturas', class: 'fora-do-catalogo', kind }).ok, true);
  const pedido = { id: 'texto-no-sql', pagina: pagina('Texto no SQL'), achados: ['F-001'], porQue: 'nenhuma classe olha o SQL montado com texto do pedido.' };
  proporClasse(p.dirs, pedido);
  assert.equal(await p.cli('pendencia', 'responder', 'P-001', '--resposta', '2'), SAIDA.ok, 'ajustar');
  const ajustada = proporClasse(p.dirs, { ...pedido, pagina: pagina('Texto do pedido no SQL'), substitui: 'P-001' });
  assert.equal(ajustada.substituida, 'P-001');
  assert.equal(ajustada.pendencia.id, 'P-002');
  assert.equal(lerPendencias(p.dados).find((x) => x.id === 'P-001')?.estado, 'resolvida');
  assert.equal(await p.cli('pendencia', 'responder', 'P-002', '--resposta', '3'), SAIDA.ok, 'recusar');
  assert.equal(existsSync(join(p.ronda, 'catalogo', 'texto-no-sql.md')), false);
  assert.deepEqual(tiposParaPropor(loadInspections(p.files.inspections), lerCatalogo(PLUGIN, p.ronda), lerPendencias(p.dados)), [], 'a recusa também conta');

  // O texto editado à mão fora da forma não é aprovado pela metade.
  const p2 = projeto();
  assert.equal(rodada(p2, 'tarefas', { target: 'buscar_tarefas', class: 'fora-do-catalogo', kind }).ok, true);
  const feita = proporClasse(p2.dirs, pedido);
  writeFileSync(join(p2.dados, feita.arquivo), '# estragada\n');
  assert.equal(await p2.cli('pendencia', 'responder', 'P-001', '--resposta', '1'), SAIDA.uso);
  assert.equal(lerPendencias(p2.dados)[0]?.estado, 'aberta');
  assert.equal(existsSync(join(p2.ronda, 'catalogo', 'texto-no-sql.md')), false);
});

test('furo que coube numa classe que existe, sem kind, não vira classe nova: é aprendizado', () => {
  const p = projeto();
  assert.equal(rodada(p, 'tarefas', { target: 'tarefas', class: 'rls-ausente-ou-frouxo' }).ok, true);
  assert.throws(() => proporClasse(p.dirs, { id: 'outra-coisa', pagina: pagina('Outra'), achados: ['F-001'], porQue: 'não sei por que, mas quero uma classe.' }), CatalogoError);
  assert.throws(() => proporClasse(p.dirs, { id: 'outra-coisa', pagina: pagina('Outra'), achados: ['F-001'], porQue: 'não sei por que, mas quero uma classe.' }), /é aprendizado dela/);
});

test('aprender: a linha datada entra direto no anexo, não se repete, e o relatório da rodada a cita', async () => {
  const p = projeto();
  const args = ['catalogo', 'aprender', '--classe', 'corrida', '--area', 'tarefas', '--caso', 'a reserva confere o saldo e grava sem trava.', '--onde', 'a função reservar', '--muda', 'provar com --paralelo 5, não 2'];
  assert.equal(await p.cli(...args), SAIDA.ok);
  const anexo = join(p.ronda, 'catalogo', 'corrida.aprendizado.md');
  const texto = readFileSync(anexo, 'utf8');
  assert.match(texto, /^# O que o projeto aprendeu: .*\(`corrida`\)/);
  assert.match(texto, /^- \(\d{4}-\d{2}-\d{2}, tarefas\) a reserva confere o saldo e grava sem trava\. Onde apareceu: a função reservar\. Muda: provar com --paralelo 5, não 2\.$/m);
  assert.equal(await p.cli(...args), SAIDA.ok);
  assert.match(p.saida.at(-1)!, /já está/);
  assert.equal(await p.cli('catalogo', 'aprender', '--classe', 'nao-existe', '--area', 'tarefas', '--caso', 'x', '--onde', 'y', '--muda', 'z'), SAIDA.uso);
  assert.equal(await p.cli('catalogo', 'ver', 'corrida'), SAIDA.ok);
  assert.match(p.saida.join('\n'), /corrida, do catálogo do Ronda[^]*## O que este projeto aprendeu/);

  const hoje = new Date();
  const sem = rodada(p, 'tarefas', { target: 'reservar', class: 'fora-do-catalogo', kind: 'qualquer-tipo', date: hoje });
  assert.equal(sem.ok, false);
  assert.match(!sem.ok ? sem.problems.join('\n') : '', /a rodada ensinou algo ao catálogo do projeto[^]*não cita o aprendizado desta rodada na classe corrida/);
  const com = rodada(p, 'tarefas', { target: 'reservar', class: 'fora-do-catalogo', kind: 'qualquer-tipo', date: hoje, extra: 'O catálogo do projeto aprendeu em corrida.' });
  assert.equal(com.ok, true, !com.ok ? com.problems.join('\n') : '');
  assert.equal(com.ok && com.record.inspection.learned?.[0]?.class, 'corrida');
  // A rodada seguinte, no mesmo dia e na mesma área, não ensinou nada: a lição já registrada não é cobrada de novo.
  const depois = rodada(p, 'tarefas', { target: 'reservar', class: 'fora-do-catalogo', kind: 'qualquer-tipo', date: hoje });
  assert.equal(depois.ok, true, !depois.ok ? depois.problems.join('\n') : '');
  assert.equal(depois.ok && depois.record.inspection.learned, undefined);
});

test('o mapa marca a classe do projeto nos objetos do tipo dela que têm o sinal no código', () => {
  const { classes, problemas } = classesDoProjetoNoMapa([
    { id: 'sql-montado', titulo: 'SQL montado', abertura: '', frente: { tipos: 'funcao', sinal: 'execute\\s' } },
    { id: 'sem-tipos', titulo: 'Sem tipos', abertura: '', frente: {} },
    { id: 'ruim', titulo: 'Ruim', abertura: '', frente: { tipos: 'planilha', sinal: '(' } },
  ]);
  assert.match(problemas.join('\n'), /"planilha"[^]*não é uma expressão regular/);
  const d = descoberta({
    tabelas: [tabela('tarefas')],
    funcoes: [
      funcao('buscar_tarefas', { argumentos: 'p_busca text', security_definer: true, executa: { anon: false, authenticated: true }, corpo: "return query execute 'select * from public.tarefas where titulo ilike ''%' || p_busca || '%'''" }),
      funcao('contar_tarefas', { argumentos: '', executa: { anon: false, authenticated: true }, corpo: 'select count(*) from public.tarefas' }),
    ],
  });
  const area = { ...perfil.areas[0]!, tabelas: ['tarefas'], funcoes: ['buscar_tarefas', 'contar_tarefas'], edges: [], buckets: [], app: [] };
  const m = mapaDaArea(area, d, perfil);
  marcarClassesDoProjeto(m.itens, classes, d);
  assert.ok(m.itens.find((i) => i.nome.startsWith('buscar_tarefas('))?.classes.includes('sql-montado'));
  assert.equal(m.itens.find((i) => i.nome.startsWith('contar_tarefas('))?.classes.includes('sql-montado'), false);
  assert.ok(!m.itens.some((i) => i.classes.includes('sem-tipos')), 'sem "tipos:", a classe só aparece na lista do projeto');
});
