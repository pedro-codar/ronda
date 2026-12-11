// Toda vulnerabilidade fechada deixa um teste: o achado guarda o caminho do teste de regressão (ou por que não
// ficou nenhum), o CLI confere que o arquivo existe e o painel mostra as fechadas protegidas por teste e as sem.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { addFinding, caminhoDoTeste, changeFinding, FindingError, loadFindingStates, parseFindingStates } from '../plugin/src/achados.ts';
import { montarBrief } from '../plugin/src/brief.ts';
import { rodar } from '../plugin/src/cli.ts';
import { lerSituacao } from '../plugin/src/painel/dados.ts';
import { FRASES, NENHUMA_FECHADA, paginaDaSituacao, semTesteAutomatico, comTesteAutomatico, TITULO_DAS_FECHADAS } from '../plugin/src/painel/pagina.ts';
import { abrirPasta } from '../plugin/src/projeto.ts';
import { evidenciaDeTeste } from './apoio.ts';

const agora = new Date('2026-12-10T12:00:00Z');

function projeto() {
  const raiz = mkdtempSync(join(tmpdir(), 'ronda-regressao-'));
  const ronda = join(raiz, '.ronda');
  mkdirSync(join(ronda, 'dados'), { recursive: true });
  writeFileSync(
    join(ronda, 'partes.json'),
    JSON.stringify({
      versao: 1,
      areas: [{ nome: 'notas', titulo: 'Notas' }],
      partes: [
        { id: 'rota notas', tipo: 'rota', nome: 'GET /notas/:id', area: 'notas' },
        { id: 'rota boletim', tipo: 'rota', nome: 'GET /boletim/:id', area: 'notas' },
        { id: 'rota mural', tipo: 'rota', nome: 'GET /mural', area: 'notas' },
        { id: 'rota turma', tipo: 'rota', nome: 'GET /turma/:id', area: 'notas' },
      ],
    }),
  );
  mkdirSync(join(raiz, 'test'), { recursive: true });
  writeFileSync(join(raiz, 'test', 'notas.test.js'), '// o aluno B não lê a nota do aluno A\n');
  writeFileSync(join(raiz, 'test', 'boletim.test.js'), '// o aluno B não lê o boletim do aluno A\n');
  return { raiz, dados: join(ronda, 'dados'), files: { findings: join(ronda, 'dados', 'achados.json'), locks: join(ronda, 'dados', 'travas') } };
}

type Projeto = ReturnType<typeof projeto>;

const comprovada = (p: Projeto, parte: string, titulo: string) => addFinding({ target: parte, area: 'notas', attacker: 'aluno', danger: 'alto', nivel: 'comprovada', evidencias: [evidenciaDeTeste(p.files, { parte })], texto: { titulo } }, p.files);

const cli = (p: Projeto, ...argv: string[]): { codigo: number; texto: string; erro: string } => {
  const linhas: string[] = [];
  const erros: string[] = [];
  const codigo = rodar([...argv, '--projeto', p.raiz], (l) => linhas.push(l), (l) => erros.push(l)) as number;
  return { codigo, texto: linhas.join('\n'), erro: erros.join('\n') };
};

const fechar = (p: Projeto, id: string, parte: string, ...mais: string[]) => cli(p, 'achado', 'muda', id, '--estado', 'fechado', '--evidencia', evidenciaDeTeste(p.files, { parte, veredito: 'protegido', achado: id }), '--nota', 'A comprovação refeita foi recusada.', ...mais);

test('achado muda --teste: guarda o caminho do teste que existe no projeto, e o "achado ver" mostra', () => {
  const p = projeto();
  const f = comprovada(p, 'rota notas', 'Um aluno vê a nota de outro aluno');
  const r = cli(p, 'achado', 'muda', f.id, '--teste', './test\\notas.test.js', '--nota', 'Teste de regressão escrito junto do conserto.');
  assert.equal(r.codigo, 0, r.erro);
  assert.match(r.texto, /Teste de regressão anotado: test\/notas\.test\.js/);
  const salvo = loadFindingStates(p.files.findings).find((x) => x.id === f.id)!;
  assert.deepEqual(salvo.teste, { caminho: 'test/notas.test.js', em: salvo.history.at(-1)!.date });
  assert.match(salvo.history.at(-1)!.note, /Teste de regressão: test\/notas\.test\.js\.$/);
  assert.match(cli(p, 'achado', 'ver', f.id).texto, /Teste de regressão: test\/notas\.test\.js/);
  // trocar de ideia: o sem-teste tira o teste, e o teste tira o sem-teste
  assert.equal(cli(p, 'achado', 'muda', f.id, '--sem-teste', 'o teste foi removido a pedido da pessoa', '--nota', 'Sem teste.').codigo, 0);
  const depois = loadFindingStates(p.files.findings).find((x) => x.id === f.id)!;
  assert.equal(depois.teste, undefined);
  assert.equal(depois.semTeste?.motivo, 'o teste foi removido a pedido da pessoa');
  assert.match(cli(p, 'achado', 'ver', f.id).texto, /Sem teste de regressão: o teste foi removido a pedido da pessoa/);
});

test('achado muda --teste: recusa o arquivo que não existe, o caminho de fora do projeto e os dois juntos', () => {
  const p = projeto();
  const f = comprovada(p, 'rota notas', 'Um aluno vê a nota de outro aluno');
  const naoExiste = cli(p, 'achado', 'muda', f.id, '--teste', 'test/inventado.test.js', '--nota', 'x');
  assert.equal(naoExiste.codigo, 2);
  assert.match(naoExiste.erro, /não achei o arquivo do teste/);
  // uma pasta não é o arquivo do teste
  assert.equal(cli(p, 'achado', 'muda', f.id, '--teste', 'test', '--nota', 'x').codigo, 2);
  for (const fora of ['../outro/test.js', 'test/../../x.js', '/etc/passwd', 'C:\\Users\\x\\teste.js']) {
    const r = cli(p, 'achado', 'muda', f.id, '--teste', fora, '--nota', 'x');
    assert.equal(r.codigo, 3, fora);
    assert.match(r.erro, /dentro do projeto/);
  }
  const doisJuntos = cli(p, 'achado', 'muda', f.id, '--teste', 'test/notas.test.js', '--sem-teste', 'não quis', '--nota', 'x');
  assert.equal(doisJuntos.codigo, 3);
  assert.match(doisJuntos.erro, /não os dois/);
  assert.equal(cli(p, 'achado', 'muda', f.id, '--sem-teste', '  ', '--nota', 'x').codigo, 3);
  assert.equal(loadFindingStates(p.files.findings)[0]!.teste, undefined);
  // o teste de regressão é do conserto de uma vulnerabilidade provada, não de uma suspeita
  const s = addFinding({ target: 'rota mural', area: 'notas', attacker: 'aluno', danger: 'medio', nivel: 'suspeita forte', motivo: 'falta comprovar', texto: { titulo: 'Talvez um aluno apague um aviso' } }, p.files);
  assert.throws(() => changeFinding({ id: s.id, note: 'x', teste: 'test/notas.test.js' }, p.files), FindingError);
  assert.throws(() => caminhoDoTeste('a\nb'), FindingError);
  assert.throws(() => parseFindingStates(JSON.stringify({ findings: [{ ...loadFindingStates(p.files.findings)[0], teste: { caminho: '../x', em: '2026-12-10' } }] }), 'x'), /dentro do projeto/);
  assert.throws(() => parseFindingStates(JSON.stringify({ findings: [{ ...loadFindingStates(p.files.findings)[0], semTeste: { motivo: '', em: '2026-12-10' } }] }), 'x'), /"semTeste" é \{ motivo, em \}/);
});

test('fechar uma vulnerabilidade sem dizer do teste: fecha e lembra; com o teste ou com o motivo, não lembra', () => {
  const p = projeto();
  const a = comprovada(p, 'rota notas', 'Um aluno vê a nota de outro aluno');
  const b = comprovada(p, 'rota boletim', 'Um aluno vê o boletim de outro aluno');
  const c = comprovada(p, 'rota turma', 'Um aluno vê a turma de outro aluno');
  const semDizer = fechar(p, a.id, 'rota notas');
  assert.equal(semDizer.codigo, 0, semDizer.erro);
  assert.match(semDizer.texto, new RegExp(`Falta o teste de regressão de ${a.id}[\\s\\S]*--teste <caminho>[\\s\\S]*--sem-teste`));
  const comTeste = fechar(p, b.id, 'rota boletim', '--teste', 'test/boletim.test.js');
  assert.equal(comTeste.codigo, 0, comTeste.erro);
  assert.doesNotMatch(comTeste.texto, /Falta o teste de regressão/);
  const semTeste = fechar(p, c.id, 'rota turma', '--sem-teste', 'o projeto não tem framework de teste');
  assert.equal(semTeste.codigo, 0, semTeste.erro);
  assert.doesNotMatch(semTeste.texto, /Falta o teste de regressão/);
  // o "correcao" também lembra, enquanto o achado não diz do teste
  const d = comprovada(p, 'rota mural', 'Um aluno apaga o aviso de outro aluno');
  assert.match(cli(p, 'achado', 'correcao', d.id, '--commit', 'abc1234').texto, /O teste de regressão do conserto: "achado muda F-\d+ --teste <caminho>"/);
});

test('o painel: as vulnerabilidades fechadas, as protegidas por teste e as sem teste', () => {
  const p = projeto();
  const a = comprovada(p, 'rota notas', 'Um aluno vê a nota de outro aluno');
  const b = comprovada(p, 'rota boletim', 'Um aluno vê o boletim de outro aluno');
  const c = comprovada(p, 'rota turma', 'Um aluno vê a turma de outro aluno');
  const d = comprovada(p, 'rota mural', 'Um aluno apaga o aviso de outro aluno');
  // sem nenhuma fechada, a aba diz isso numa frase, sem lista, sem pedido e sem número no rótulo
  const vazia = paginaDaSituacao(lerSituacao(abrirPasta(p.raiz), { agora, semGit: true }));
  assert.ok(vazia.includes(NENHUMA_FECHADA));
  assert.doesNotMatch(vazia, /data-id="fechada:|data-id="fechadas:/);
  assert.ok(!vazia.includes(FRASES.testes));
  assert.match(vazia, /<a class="aba" href="#fechadas" data-aba="fechadas">Fechadas <span class="aba-atual">/);
  fechar(p, a.id, 'rota notas', '--teste', 'test/notas.test.js');
  fechar(p, b.id, 'rota boletim', '--teste', 'test/boletim.test.js');
  fechar(p, c.id, 'rota turma', '--sem-teste', 'o projeto não tem framework de teste');
  fechar(p, d.id, 'rota mural');
  // o teste que foi apagado do projeto não protege mais
  rmSync(join(p.raiz, 'test', 'boletim.test.js'));
  const s = lerSituacao(abrirPasta(p.raiz), { agora, semGit: true });
  assert.equal(s.fechadas.total, 4);
  assert.equal(s.fechadas.protegidas, 1);
  assert.deepEqual(
    Object.fromEntries(s.fechadas.lista.map((x) => [x.id, [x.teste ?? null, x.semTeste ?? null]])),
    {
      [a.id]: [{ caminho: 'test/notas.test.js', existe: true }, null],
      [b.id]: [{ caminho: 'test/boletim.test.js', existe: false }, null],
      [c.id]: [null, 'o projeto não tem framework de teste'],
      [d.id]: [null, null],
    },
  );
  assert.ok(s.fechadas.lista.every((x) => x.area === 'Notas' && /^\d{4}-\d{2}-\d{2}$/.test(x.fechadaEm)));
  assert.equal(s.numeros.vulnerabilidades, 0);
  const html = paginaDaSituacao(s);
  assert.match(html, new RegExp(`<h2 id="t-fechadas">${TITULO_DAS_FECHADAS}</h2>`));
  // A aba não tem parágrafo de abertura: o título de cada grupo e uma frase curta dizem, sozinhos, o que é e por que
  // importa. Primeiro as sem teste (com a frase pronta) e só então as protegidas.
  assert.ok(!html.includes(NENHUMA_FECHADA));
  assert.doesNotMatch(html, /Esta aba mostra|<p class="explica">[^<]*teste automático/);
  assert.match(html, /<h3>Podem ser desfeitas sem ninguém perceber \(3\)<\/h3>\s*<p class="pequeno">Não têm teste automático: se alguém desfizer uma, só a próxima inspeção do Ronda percebe\.<\/p>/);
  assert.match(html, /<h3>Guardadas por um teste automático \(1\)<\/h3>\s*<p class="pequeno">Se alguém desfizer esta correção, o teste falha antes de a mudança ir para o ar\.<\/p>/);
  assert.equal(semTesteAutomatico(1), 'Não tem teste automático: se alguém a desfizer, só a próxima inspeção do Ronda percebe.');
  assert.equal(comTesteAutomatico(2), 'Se alguém desfizer uma destas correções, o teste falha antes de a mudança ir para o ar.');
  const [semTeste, pedido, protegidas] = ['data-id="fechadas:sem-teste"', FRASES.testes, 'data-id="fechadas:protegidas"'].map((t) => html.indexOf(t)) as [number, number, number];
  assert.ok(semTeste > 0 && semTeste < pedido && pedido < protegidas, `${semTeste} ${pedido} ${protegidas}`);
  assert.match(html, /<h3>Podem ser desfeitas sem ninguém perceber \(3\)<\/h3>/);
  assert.match(html, /<h3>Guardadas por um teste automático \(1\)<\/h3>/);
  for (const [id, grupo] of [[a.id, protegidas], [b.id, semTeste], [c.id, semTeste], [d.id, semTeste]] as const) {
    const onde = html.indexOf(`data-id="fechada:${id}"`);
    assert.ok(grupo === protegidas ? onde > protegidas : onde > semTeste && onde < protegidas, id);
  }
  // O rótulo da aba diz quantas ficaram sem teste; a aba Painel não repete isso numa faixa.
  assert.match(html, /<a class="aba" href="#fechadas" data-aba="fechadas">Fechadas <span class="aba-n">3 sem teste<\/span>/);
  assert.doesNotMatch(html, /data-id="resumo:fechadas"|Ver as fechadas/);
  const item = (id: string) => new RegExp(`data-id="fechada:${id}"[^\\n]*`).exec(html)?.[0] ?? '';
  // Cada linha diz só o que é dela (o arquivo do teste, ou por que ficou sem): o grupo já diz se tem teste ou não.
  assert.ok(item(a.id).includes('</span> · <code>test/notas.test.js</code></li>'), item(a.id));
  assert.ok(item(b.id).includes('não está mais no projeto'), item(b.id));
  assert.ok(item(c.id).includes('o projeto não tem framework de teste'), item(c.id));
  assert.ok(/fechada em \d\d\/\d\d\/\d{4}<\/span><\/li>/.test(item(d.id)), item(d.id));
  assert.doesNotMatch(html, /Sem teste automático|Protegida por teste|class="status st-(aviso|limpa)">(Sem|Protegida)/);
  assert.ok(html.includes(FRASES.testes));
  // a foto do painel continua sem script
  assert.doesNotMatch(html, /<script/);
});

test('a vulnerabilidade corrigida e ainda aberta mostra o teste no cartão; a suspeita descartada não entra nas fechadas', () => {
  const p = projeto();
  const a = comprovada(p, 'rota notas', 'Um aluno vê a nota de outro aluno');
  cli(p, 'achado', 'muda', a.id, '--teste', 'test/notas.test.js', '--nota', 'Teste escrito, falta publicar o conserto.');
  const s1 = addFinding({ target: 'rota mural', area: 'notas', attacker: 'aluno', danger: 'medio', nivel: 'suspeita forte', motivo: 'falta comprovar', texto: { titulo: 'Talvez um aluno apague um aviso' } }, p.files);
  changeFinding({ id: s1.id, note: 'Não se confirmou.', status: 'descartado', motivo: 'a regra existe no servidor' }, p.files);
  const s = lerSituacao(abrirPasta(p.raiz), { agora, semGit: true });
  assert.equal(s.fechadas.total, 0);
  assert.equal(s.areas[0]!.vulnerabilidades[0]!.teste, 'test/notas.test.js');
  assert.match(paginaDaSituacao(s), /<b>Teste de regressão:<\/b> <code>test\/notas\.test\.js<\/code>/);
});

test('o brief do conserto leva o teste de regressão: o framework que o projeto já usa, falha sem o conserto, sem segredo', () => {
  const p = projeto();
  const a = comprovada(p, 'rota notas', 'Um aluno vê a nota de outro aluno');
  const texto = montarBrief({ achado: a, evidencias: [], catalogo: join(import.meta.dirname, '..', 'plugin', 'catalogo') });
  const secao = /## O teste de regressão\n([\s\S]*?)\n## /.exec(texto)?.[1] ?? '';
  for (const pedaco of ['framework de teste que o projeto já usa', 'não instale nada', 'Falha sem o conserto e passa com ele', 'Sem segredo e sem dado real', `achado muda ${a.id} --teste <caminho do arquivo>`, `achado muda ${a.id} --sem-teste`]) assert.ok(secao.includes(pedaco), pedaco);
  // a pergunta do teste é feita uma vez, em linguagem de quem usa
  assert.match(secao, /pergunte à pessoa, uma vez/);
  assert.ok(readFileSync(join(import.meta.dirname, '..', 'plugin', 'skills', 'ronda', 'FORMATOS.md'), 'utf8').includes('"teste"'));
});
