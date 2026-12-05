// O painel: os números, o status de cada área, as regras do negócio e o .ronda/ da 0.x, sem JavaScript.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { addFinding, registrarCorrecao } from '../src/achados.ts';
import { registrarOlhadas } from '../src/cobertura.ts';
import { runSituacao } from '../src/comandos/situacao.ts';
import { lerSituacao } from '../src/painel/dados.ts';
import { paginaDaSituacao } from '../src/painel/pagina.ts';
import { novaPendencia } from '../src/pendencias.ts';
import { abrirPasta } from '../src/projeto.ts';
import { evidenciaDeTeste } from './apoio.ts';

const agora = new Date('2026-12-04T12:00:00Z');

function projeto() {
  const raiz = mkdtempSync(join(tmpdir(), 'ronda-painel-'));
  const ronda = join(raiz, '.ronda');
  mkdirSync(join(ronda, 'dados'), { recursive: true });
  return { raiz, ronda, dados: join(ronda, 'dados'), files: { findings: join(ronda, 'dados', 'achados.json'), locks: join(ronda, 'dados', 'travas') } };
}

test('os três números, o status de cada área e as regras com o estado que os achados dão', () => {
  const p = projeto();
  writeFileSync(
    join(p.ronda, 'negocio.json'),
    JSON.stringify({
      versao: 1,
      sistema: 'Escola On-line',
      atores: [
        { id: 'aluno', nome: 'Aluno', pode: ['ver as próprias notas'], nao_pode: ['ver a nota de outro aluno'] },
        { id: 'professor', nome: 'Professor', pode: ['lançar notas da própria turma'], nao_pode: ['mudar nota de outra turma'] },
      ],
      valores: [{ nome: 'a mensalidade' }],
      regras: [
        { id: 'R-1', texto: 'Um aluno nunca vê a nota de outro aluno.', estado: 'de-pe', testada_em: '2026-12-01', achados: ['F-001'] },
        { id: 'R-2', texto: 'Só o professor da turma muda a nota.', estado: 'nao-testada' },
        { id: 'R-3', texto: 'A mensalidade só baixa com o pagamento confirmado.', estado: 'de-pe', testada_em: '2026-12-02' },
      ],
    }),
  );
  writeFileSync(
    join(p.ronda, 'partes.json'),
    JSON.stringify({
      versao: 1,
      areas: [
        { nome: 'notas', titulo: 'Notas' },
        { nome: 'turmas', titulo: 'Turmas' },
        { nome: 'pagamentos', titulo: 'Pagamentos' },
        { nome: 'mural', titulo: 'Mural' },
      ],
      partes: [
        { id: 'rota notas', tipo: 'rota', nome: 'GET /notas/:id', area: 'notas' },
        { id: 'rota turmas', tipo: 'rota', nome: 'POST /turmas/:id/notas', area: 'turmas' },
        { id: 'rota pagamento', tipo: 'rota', nome: 'POST /pagamentos', area: 'pagamentos' },
        { id: 'rota mural', tipo: 'rota', nome: 'GET /mural', area: 'mural' },
      ],
    }),
  );
  const v = addFinding({ target: 'rota notas', area: 'notas', attacker: 'aluno', danger: 'alto', nivel: 'comprovada', evidencias: [evidenciaDeTeste(p.files, { parte: 'rota notas' })], regra: 'R-1', texto: { titulo: 'Um aluno vê a nota de outro aluno' } }, p.files);
  addFinding({ target: 'rota turmas', area: 'turmas', attacker: 'professor', danger: 'medio', nivel: 'suspeita forte', motivo: 'falta o sim para comprovar', texto: { titulo: 'Um professor muda a nota de outra turma' } }, p.files);
  const c = addFinding({ target: 'rota pagamento', area: 'pagamentos', attacker: 'aluno', danger: 'critico', nivel: 'comprovada', evidencias: [evidenciaDeTeste(p.files, { parte: 'rota pagamento' })], texto: { titulo: 'Um aluno baixa a mensalidade sem pagar' } }, p.files);
  registrarCorrecao(c.id, 'abc1234', p.files, '2026-12-04');
  registrarOlhadas(
    [
      { parte: 'rota notas', resultado: 'vulneravel', achados: [v.id] },
      { parte: 'rota mural', resultado: 'sem-vulnerabilidade', nota: 'só leitura de avisos públicos' },
    ],
    { partes: [{ id: 'rota notas', tipo: 'rota', nome: 'x', area: 'notas' }, { id: 'rota mural', tipo: 'rota', nome: 'y', area: 'mural' }] },
    join(p.dados, 'cobertura.json'),
    { agora },
  );
  mkdirSync(join(p.dados, 'inspecoes'));
  writeFileSync(join(p.dados, 'inspecoes', '2026-12-04-mural.json'), JSON.stringify({ date: '2026-12-04T11:00:00Z', area: 'mural', scope: 'área', who: 'teste' }));

  const s = lerSituacao(abrirPasta(p.raiz), { agora, semGit: true });
  assert.equal(s.projeto, 'Escola On-line');
  assert.deepEqual(s.numeros, { vulnerabilidades: 1, suspeitas: 1, aguardandoPublicacao: 1 });
  assert.deepEqual(Object.fromEntries(s.areas.map((a) => [a.nome, a.status])), { notas: 'vulneravel', turmas: 'suspeitas', pagamentos: 'vulneravel', mural: 'limpa' });
  assert.deepEqual(s.evolucao.conferido, { total: 4, conferidas: 2, puladas: 0, pct: 50 });
  assert.deepEqual(s.evolucao.fechadas, { fechadas: 0, total: 2 });
  // R-1 estava de pé no mapa, mas o achado aberto e comprovado diz que quebrou.
  assert.deepEqual(s.regras.map((r) => r.estado), ['quebrada', 'nao-testada', 'de-pe']);
  assert.equal(s.areas.find((a) => a.nome === 'turmas')!.suspeitas[0]!.pedido, 'Ronda, comprove a suspeita F-002 (Um professor muda a nota de outra turma).');

  const html = paginaDaSituacao(s, 'ronda 1.0.0');
  assert.match(html, /script-src 'none'/);
  assert.doesNotMatch(html, /<script/i);
  assert.doesNotMatch(html, /\bfuros?\b|\bataques?\b/i);
  for (const t of ['Vulnerável', 'Com suspeitas', 'Sem vulnerabilidades', 'Um aluno vê a nota de outro aluno', 'Ronda, corrija a vulnerabilidade F-001']) assert.ok(html.includes(t), t);
});

test('um .ronda/ da 0.x (achados antigos e o mapa de áreas antigo) abre no painel sem erro', () => {
  const p = projeto();
  writeFileSync(
    p.files.findings,
    JSON.stringify({
      findings: [
        { id: 'F-001', target: 'tarefas', area: 'tarefas', attacker: 'outra-conta', status: 'aberto', danger: 'alto', nivel: 'provado de fora', history: [{ date: '2026-12-01', status: 'aberto', note: 'Outra conta lê as tarefas' }] },
        { id: 'F-002', target: 'avisos', area: 'avisos', attacker: 'sem-login', status: 'fechado', danger: 'medio', history: [{ date: '2026-12-01', status: 'aberto', note: 'x' }, { date: '2026-12-02', status: 'fechado', note: 'y' }] },
      ],
    }),
  );
  mkdirSync(join(p.dados, 'areas', 'julgamentos'), { recursive: true });
  writeFileSync(join(p.dados, 'areas', 'mapa.json'), JSON.stringify({ areas: [{ nome: 'tarefas', titulo: 'Tarefas' }, { nome: 'avisos', titulo: 'Avisos' }, { nome: 'agenda', titulo: 'Agenda' }] }));
  writeFileSync(join(p.dados, 'areas', 'julgamentos', 'avisos.json'), JSON.stringify({ area: 'avisos', fim: '2026-12-02T10:00:00Z' }));
  const linhas: string[] = [];
  assert.equal(runSituacao(p.raiz, { agora, semGit: true }, (t) => linhas.push(t)), 0);
  const s = lerSituacao(abrirPasta(p.raiz), { agora, semGit: true });
  assert.deepEqual(s.avisos, []);
  assert.deepEqual(Object.fromEntries(s.areas.map((a) => [a.nome, a.status])), { tarefas: 'vulneravel', avisos: 'limpa', agenda: 'nunca' });
  assert.deepEqual(s.evolucao.fechadas, { fechadas: 1, total: 2 });
  const html = readFileSync(join(p.dados, 'situacao.html'), 'utf8');
  assert.match(html, /Outra conta lê as tarefas/);
  assert.match(html, /Não inspecionada/);
});

test('arquivo estragado vira aviso no painel, não erro', () => {
  const p = projeto();
  writeFileSync(join(p.ronda, 'negocio.json'), '{ quebrado');
  writeFileSync(p.files.findings, '{ quebrado');
  const s = lerSituacao(abrirPasta(p.raiz), { agora, semGit: true });
  assert.equal(s.avisos.length, 2);
  assert.match(paginaDaSituacao(s), /O registro de achados/);
});

test('a área arquivada sai do painel com o histórico; o achado mostra a prova gravada, a classe e quem usa a área', () => {
  const p = projeto();
  writeFileSync(
    join(p.ronda, 'negocio.json'),
    JSON.stringify({
      versao: 1,
      sistema: 'Escola On-line',
      atores: [{ id: 'aluno', nome: 'Aluno', pode: ['ver as próprias notas'], nao_pode: ['ver a nota de outro aluno'] }],
      valores: [],
      regras: [{ id: 'R-1', texto: 'Um aluno nunca vê a nota de outro aluno.', areas: ['notas'], estado: 'nao-testada' }],
    }),
  );
  writeFileSync(
    join(p.ronda, 'partes.json'),
    JSON.stringify({
      versao: 1,
      areas: [
        { nome: 'notas', titulo: 'Boletim', telas: ['/boletim'], atores: ['aluno'] },
        { nome: 'forum', titulo: 'Fórum', telas: ['/forum'], atores: ['aluno'], arquivada: { em: '2026-12-02', motivo: 'a tela saiu do sistema' } },
      ],
      partes: [
        { id: 'rota notas', tipo: 'rota', nome: 'GET /notas/:id', area: 'notas' },
        // O que o fórum usava e continua no ar foi para outra área.
        { id: 'tabela comentarios', tipo: 'tabela', nome: 'comentarios', area: 'notas' },
        { id: 'tabela topicos', tipo: 'tabela', nome: 'topicos', area: 'forum' },
      ],
    }),
  );
  const e = evidenciaDeTeste(p.files, { parte: 'rota notas' });
  addFinding({ target: 'rota notas', area: 'notas', attacker: 'aluno', danger: 'alto', nivel: 'comprovada', evidencias: [e], classe: 'rls-ausente-ou-frouxo', texto: { titulo: 'Um aluno vê a nota de outro aluno' } }, p.files);
  addFinding({ target: 'tabela comentarios', area: 'forum', attacker: 'aluno', danger: 'medio', nivel: 'suspeita forte', motivo: 'falta o sim', texto: { titulo: 'Um aluno apaga o comentário de outro' } }, p.files);
  addFinding({ target: 'tabela topicos', area: 'forum', attacker: 'aluno', danger: 'baixo', nivel: 'suspeita forte', motivo: 'falta o sim', texto: { titulo: 'Um aluno edita o tópico de outro' } }, p.files);
  novaPendencia(p.dados, p.files.locks, { tipo: 'decisao', titulo: 'O professor substituto pode ver as notas da turma?', opcoes: ['Sim', 'Não'] });
  const s = lerSituacao(abrirPasta(p.raiz), { agora, semGit: true });
  assert.deepEqual(s.areas.map((a) => a.nome), ['notas']);
  assert.deepEqual(s.arquivadas, [{ nome: 'forum', titulo: 'Fórum', em: '2026-12-02', motivo: 'a tela saiu do sistema', achados: 2 }]);
  const notas = s.areas[0]!;
  assert.deepEqual(notas.atores, ['Aluno']);
  assert.deepEqual(notas.regras.map((r) => r.id), ['R-1']);
  // O achado do fórum cuja parte continua no ar aparece na área nova; o da parte que saiu fica no histórico.
  assert.deepEqual(notas.suspeitas.map((f) => f.titulo), ['Um aluno apaga o comentário de outro']);
  assert.equal(s.numeros.suspeitas, 1);
  const v = notas.vulnerabilidades[0]!;
  assert.equal(v.evidencias[0]!.id, e);
  assert.match(v.evidencias[0]!.controle!, /200/);
  assert.match(v.evidencias[0]!.tentativa, /aluno-b@teste\.example.*GET \/api\/notas\/n-1 → 200\. A conta B recebeu/);
  assert.ok(v.classeTitulo && v.classeTitulo.length > 5);
  assert.equal(s.pendencias, 1);
  // A cobertura não conta a parte da área arquivada.
  assert.equal(s.evolucao.conferido.total, 2);
});

test('o HTML escapa o que vem dos dados e não leva token nem corpo de resposta', () => {
  const p = projeto();
  const token = 'f0e1d2c3b4a5968778695a4b3c2d1e0f11223344';
  const e = evidenciaDeTeste(p.files, { corpo: { segredo_do_cliente: 'CORPO-DA-RESPOSTA', token } });
  addFinding({ target: 'rota <b>x</b>', area: 'notas', attacker: 'aluno', danger: 'alto', nivel: 'comprovada', evidencias: [e], texto: { titulo: 'Um aluno <img src=x onerror=alert(1)> vê a nota', descricao: `com o token ${token}` } }, p.files);
  const html = paginaDaSituacao(lerSituacao(abrirPasta(p.raiz), { agora, semGit: true }));
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(html, new RegExp(token));
  assert.doesNotMatch(html, /CORPO-DA-RESPOSTA/);
  assert.doesNotMatch(html, /<script/i);
});
