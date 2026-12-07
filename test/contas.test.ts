// As contas de teste que o Ronda cria no sistema da pessoa, o tempo de cada área e a rodada retomada.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { rodar } from '../plugin/src/cli.ts';
import { fraseDaRetomada, lerCobertura, registrarOlhadas } from '../plugin/src/cobertura.ts';
import { runConta } from '../plugin/src/comandos/conta.ts';
import { runPartes } from '../plugin/src/comandos/mapa.ts';
import { runRodada } from '../plugin/src/comandos/rodada.ts';
import { contasDaRodada, contasSemRegistro, lerContas, manterConta, marcarApagada, registrarConta } from '../plugin/src/contas.ts';
import { estimativaDaArea, minutosDe, porteDaArea, tempoEmTexto } from '../plugin/src/estimativa.ts';
import { lerSituacao } from '../plugin/src/painel/dados.ts';
import { FRASES, paginaDaSituacao, TITULO_DAS_CONTAS } from '../plugin/src/painel/pagina.ts';
import { abrirPasta } from '../plugin/src/projeto.ts';
import { evidenciaDeTeste } from './apoio.ts';

const partes = {
  versao: 1 as const,
  areas: [
    { nome: 'pedidos', titulo: 'Pedidos', atores: ['cliente'] },
    { nome: 'projeto-inteiro', titulo: 'Projeto inteiro', atores: ['sem-login', 'cliente'] },
  ],
  partes: [
    { id: 'tabela pedidos', tipo: 'tabela', nome: 'pedidos', area: 'pedidos' },
    { id: 'rota GET /api/pedidos/:id', tipo: 'rota', nome: 'GET /api/pedidos/:id', area: 'pedidos' },
    { id: 'cadastro', tipo: 'rota', nome: 'POST /api/cadastro', area: 'projeto-inteiro' },
  ],
};
const negocio = { versao: 1, atores: [{ id: 'cliente', nome: 'Cliente', pode: [], nao_pode: [] }], valores: [], regras: [{ id: 'R-1', texto: 'Um cliente nunca vê o pedido de outro.', areas: ['pedidos'], estado: 'nao-testada' }] };

function projeto() {
  const raiz = mkdtempSync(join(tmpdir(), 'ronda-contas-'));
  const ronda = join(raiz, '.ronda');
  const dados = join(ronda, 'dados');
  mkdirSync(dados, { recursive: true });
  writeFileSync(join(ronda, 'partes.json'), JSON.stringify(partes));
  writeFileSync(join(ronda, 'negocio.json'), JSON.stringify(negocio));
  return { raiz, ronda, dados, contas: join(dados, 'contas-de-teste.json'), travas: join(dados, 'travas'), files: { findings: join(dados, 'achados.json'), locks: join(dados, 'travas') } };
}

test('o registro: só e-mail de domínio de teste (ou usuário), a mesma conta não se repete, e nunca a senha', () => {
  const p = projeto();
  const agora = new Date('2026-12-06T10:00:00Z');
  const a = registrarConta(p.contas, p.travas, { conta: 'Ronda-1@Example.com', area: 'pedidos', ator: 'cliente', onde: 'local' }, agora);
  assert.equal(a.repetida, false);
  assert.deepEqual([a.conta.id, a.conta.conta, a.conta.area, a.conta.estado], ['C-001', 'ronda-1@example.com', 'pedidos', 'no-sistema']);
  assert.equal(registrarConta(p.contas, p.travas, { conta: 'ronda-1@example.com', area: 'pedidos' }).repetida, true);
  assert.equal(registrarConta(p.contas, p.travas, { conta: 'ronda-2@loja.test', area: 'pedidos' }).conta.id, 'C-002');
  assert.equal(registrarConta(p.contas, p.travas, { conta: 'ronda_teste_3', area: 'projeto-inteiro' }).conta.id, 'C-003');
  // E-mail de gente nunca: o Ronda só registra o que ele mesmo criou com domínio de teste.
  assert.throws(() => registrarConta(p.contas, p.travas, { conta: 'maria@gmail.com', area: 'pedidos' }), /não é de domínio de teste/);
  assert.throws(() => registrarConta(p.contas, p.travas, { conta: 'sem arroba', area: 'pedidos' }), /sem espaços/);
  assert.throws(() => registrarConta(p.contas, p.travas, { conta: 'x@y.test', area: 'Pedidos!' }), /não é nome de área/);
  assert.equal(lerContas(p.contas).length, 3);
  assert.doesNotMatch(readFileSync(p.contas, 'utf8'), /senha|password/i);
});

test('apagar só com o sim e só o que está no registro; a mantida fica no sistema', () => {
  const p = projeto();
  registrarConta(p.contas, p.travas, { conta: 'ronda-1@example.com', area: 'pedidos' });
  registrarConta(p.contas, p.travas, { conta: 'ronda-2@example.com', area: 'pedidos' });
  assert.throws(() => marcarApagada(p.contas, p.travas, 'C-001', { como: 'pelo próprio app', por: '' }), /nada é apagado sem o sim/);
  assert.throws(() => marcarApagada(p.contas, p.travas, 'C-009', { como: 'pelo próprio app', por: 'a pessoa' }), /só apaga o que ele mesmo criou/);
  assert.throws(() => marcarApagada(p.contas, p.travas, 'cliente@x', { como: 'pelo próprio app', por: 'a pessoa' }), /não é C-NNN/);
  const ap = marcarApagada(p.contas, p.travas, 'C-001', { como: 'pelo próprio app, em Minha conta › Excluir conta', por: 'a pessoa, na conversa: "pode apagar"' }, new Date('2026-12-06T12:00:00Z'));
  assert.equal(ap.estado, 'apagada');
  assert.throws(() => marcarApagada(p.contas, p.travas, 'C-001', { como: 'de novo', por: 'a pessoa' }), /já foi apagada/);
  // Apagada, a mesma conta pode nascer de novo (é outra conta no sistema).
  assert.equal(registrarConta(p.contas, p.travas, { conta: 'ronda-1@example.com', area: 'pedidos' }).conta.id, 'C-003');
  assert.equal(manterConta(p.contas, p.travas, 'C-002', { motivo: 'para reaproveitar na próxima rodada', por: 'a pessoa' }).estado, 'mantida');
  // A da rodada que espera decisão: a mantida e a apagada ficam de fora.
  const r = { aberta_em: '2026-12-06T00:00:00Z', areas: ['pedidos'] };
  assert.deepEqual(contasDaRodada(lerContas(p.contas), r).map((c) => c.id), ['C-003']);
});

test('a rede da conta esquecida: a conta de teste que aparece numa comprovação e não está no registro', () => {
  const contas = [{ id: 'C-001', conta: 'aluno-a@teste.example', criada_em: '2026-12-06T10:00:00Z', area: 'notas', estado: 'no-sistema' as const }];
  assert.deepEqual(contasSemRegistro(['aluno-a@teste.example', 'Aluno-B@teste.example', undefined, 'gente@gmail.com', 'usuario'], contas), ['aluno-b@teste.example']);
});

test('a rodada: o abrir lista as contas para reaproveitar, o fechar lista as da área e oferece apagar, e cobra a conta sem registro', () => {
  const p = projeto();
  const saida: string[] = [];
  const out = (t: string) => saida.push(t);
  assert.equal(runRodada(p.raiz, 'abrir', { area: 'pedidos', candidatos: [], agora: new Date('2026-01-01T10:00:00Z') }, out), 0);
  assert.ok(saida.some((x) => /Cada conta de teste que você criar no sistema: "conta nova --email <conta>"/.test(x)));
  // Sem --area, a conta nasce na área da rodada aberta.
  saida.length = 0;
  assert.equal(runConta(p.raiz, 'nova', [], { email: 'aluno-a@teste.example', ator: 'cliente', agora: new Date('2026-01-01T10:05:00Z') }, out), 0);
  assert.match(saida[0]!, /Conta de teste registrada: aluno-a@teste\.example \(C-001, cliente\)/);
  assert.equal(lerContas(p.contas)[0]!.area, 'pedidos');
  // A comprovação usou também a conta B, que ninguém registrou.
  evidenciaDeTeste(p.files, { parte: 'rota GET /api/pedidos/:id' });
  const lote = join(p.raiz, 'lote.json');
  writeFileSync(lote, JSON.stringify([{ parte: 'tabela pedidos', resultado: 'sem-vulnerabilidade', nota: 'filtra pelo dono' }, { parte: 'rota GET /api/pedidos/:id', resultado: 'sem-vulnerabilidade', nota: 'filtra pelo dono' }]));
  assert.equal(runRodada(p.raiz, 'olhei', { arquivo: lote, agora: new Date('2026-01-01T10:30:00Z') }, out), 0);
  saida.length = 0;
  assert.equal(runRodada(p.raiz, 'fechar', { agora: new Date('2026-01-01T11:00:00Z'), por: 'teste' }, out), 0);
  assert.ok(saida.some((x) => /as contas de teste das comprovações que não estão no registro: aluno-b@teste\.example/.test(x)));
  assert.ok(saida.some((x) => /1 conta que o Ronda criou continua no sistema da pessoa \(aluno-a@teste\.example \(C-001, cliente\)\)\. .*ofereça apagar: pelo próprio app .*Só com o sim dela, e só estas/.test(x)));
  // A rodada seguinte mostra a conta para reaproveitar.
  saida.length = 0;
  assert.equal(runRodada(p.raiz, 'abrir', { candidatos: [], agora: new Date('2026-01-01T12:00:00Z') }, out), 0);
  assert.ok(saida.some((x) => /Contas de teste do Ronda que continuam no sistema \(reaproveite antes de criar outra\): aluno-a@teste\.example \(C-001, cliente\)/.test(x)));
});

test('a linha de comando: conta nova, lista, apagada e manter, e o sem-sim recusado', () => {
  const p = projeto();
  const saida: string[] = [];
  const erros: string[] = [];
  const cli = (...a: string[]) => rodar([...a, '--projeto', p.raiz], (t) => saida.push(t), (t) => erros.push(t));
  assert.equal(cli('conta', 'nova', '--email', 'ronda-1@example.com'), 2); // sem rodada e sem --area
  assert.equal(cli('conta', 'nova', '--email', 'ronda-1@example.com', '--area', 'nao-existe'), 2);
  assert.equal(cli('conta', 'nova', '--email', 'pessoa@empresa.com.br', '--area', 'pedidos'), 3);
  assert.equal(cli('conta', 'nova', '--email', 'ronda-1@example.com', '--area', 'pedidos', '--onde', 'local'), 0);
  assert.equal(cli('conta', 'nova', '--email', 'ronda-2@example.com', '--area', 'projeto-inteiro'), 0);
  saida.length = 0;
  assert.equal(cli('conta', 'lista'), 0);
  assert.match(saida[0]!, /2 contas de teste no sistema/);
  assert.equal(cli('conta', 'apagada', 'C-001', '--como', 'pelo próprio app'), 2); // sem o --por: sem o sim
  assert.equal(cli('conta', 'apagada', 'C-001', '--como', 'pelo próprio app, em Minha conta', '--por', 'a pessoa, na conversa'), 0);
  assert.equal(cli('conta', 'manter', 'C-002', '--motivo', 'para a próxima rodada', '--por', 'a pessoa'), 0);
  saida.length = 0;
  assert.equal(cli('conta', 'lista'), 0);
  assert.match(saida.join('\n'), /1 conta de teste no sistema:\n {2}C-002 {2}ronda-2@example\.com {2}\[projeto-inteiro\].*Mantida: para a próxima rodada/);
  saida.length = 0;
  assert.equal(cli('conta', 'lista', '--todas'), 0);
  assert.match(saida.join('\n'), /C-001 {2}ronda-1@example\.com {2}\[pedidos\].*Apagada em \d{4}-\d{2}-\d{2} \(pelo próprio app, em Minha conta\)/);
});

test('o painel: "Contas de teste criadas pelo Ronda", com o que já foi apagado; sem conta nenhuma, a lista não aparece', () => {
  const p = projeto();
  const agora = new Date('2026-12-06T12:00:00Z');
  const sem = paginaDaSituacao(lerSituacao(abrirPasta(p.raiz), { agora, semGit: true }));
  assert.doesNotMatch(sem, new RegExp(TITULO_DAS_CONTAS));
  registrarConta(p.contas, p.travas, { conta: 'ronda-1@example.com', area: 'pedidos' }, new Date('2026-12-05T10:00:00Z'));
  registrarConta(p.contas, p.travas, { conta: 'ronda-2@example.com', area: 'projeto-inteiro' }, new Date('2026-12-05T10:00:00Z'));
  marcarApagada(p.contas, p.travas, 'C-001', { como: 'pelo próprio app', por: 'a pessoa' }, new Date('2026-12-06T10:00:00Z'));
  const s = lerSituacao(abrirPasta(p.raiz), { agora, semGit: true });
  assert.deepEqual(
    s.contasDeTeste.map((c) => [c.id, c.area, c.estado]),
    [
      ['C-001', 'Pedidos', 'apagada'],
      ['C-002', 'Projeto inteiro', 'no-sistema'],
    ],
  );
  const html = paginaDaSituacao(s);
  assert.match(html, /<h2>Contas de teste criadas pelo Ronda<\/h2>/);
  assert.match(html, /1 continua no sistema\. O Ronda só apaga as que ele mesmo criou, e só com o seu sim\./);
  assert.match(html, /<code>ronda-1@example\.com<\/code> · Pedidos · criada em 05\/12\/2026 · <span class="status st-limpa">Apagada em 06\/12\/2026<\/span> <span class="pequeno">pelo próprio app<\/span>/);
  assert.match(html, /<code>ronda-2@example\.com<\/code> · Projeto inteiro · criada em 05\/12\/2026 · <span class="status st-andamento">No sistema<\/span>/);
  assert.ok(html.includes(FRASES.contas));
  // Todas apagadas: a lista fica, sem o pedido.
  marcarApagada(p.contas, p.travas, 'C-002', { como: 'a pessoa apagou no painel do provedor', por: 'a pessoa' });
  const tudo = paginaDaSituacao(lerSituacao(abrirPasta(p.raiz), { agora, semGit: true }));
  assert.match(tudo, /Todas já foram apagadas\./);
  assert.ok(!tudo.includes(FRASES.contas));
});

test('o tempo de cada área: pequena, média e grande pelo número de partes, e o sistema inteiro', () => {
  assert.deepEqual([porteDaArea(1), porteDaArea(5), porteDaArea(6), porteDaArea(15), porteDaArea(16)], ['pequena', 'pequena', 'média', 'média', 'grande']);
  assert.deepEqual([minutosDe(0), minutosDe(1), minutosDe(4), minutosDe(10), minutosDe(119)], [0, 5, 10, 25, 300]);
  assert.deepEqual([tempoEmTexto(25), tempoEmTexto(60), tempoEmTexto(95), tempoEmTexto(300), tempoEmTexto(119)], ['cerca de 25 min', 'cerca de 1 h', 'cerca de 1 h 30', 'cerca de 5 h', 'cerca de 2 h']);
  assert.equal(estimativaDaArea(10).frase, 'média, cerca de 25 min');
});

test('o primeiro /ronda diz o tempo de cada área e que dá para parar e voltar sem perder nada', () => {
  const p = projeto();
  const saida: string[] = [];
  assert.equal(runPartes(p.raiz, 'conferir', (t) => saida.push(t), { candidatos: [] }), 0);
  assert.ok(saida.some((x) => /Se este é o primeiro \/ronda, pare aqui/.test(x)));
  assert.ok(saida.includes('  Pedidos [pedidos]: 2 partes, pequena, cerca de 5 min'));
  assert.ok(saida.includes('  Projeto inteiro [projeto-inteiro]: 1 parte, pequena, cerca de 5 min'));
  assert.ok(saida.some((x) => /O sistema inteiro: cerca de 10 min, uma área por \/ronda\. .*parar a qualquer momento e voltar depois sem perder nada/.test(x)));
  // E o aviso: só no sistema da própria pessoa, ou com autorização do dono.
  assert.ok(saida.some((x) => /O Ronda é só para o seu próprio sistema, ou para um sistema cujo dono autorizou: .*requisições de verdade/.test(x)));
});

test('a rodada pela metade: o /ronda seguinte retoma a área e diz o que falta', () => {
  const p = projeto();
  const r = { versao: 1 as const, aberta_em: '2026-12-06T10:00:00.000Z', areas: ['pedidos'] };
  const cob = join(p.dados, 'cobertura.json');
  registrarOlhadas([{ parte: 'tabela pedidos', resultado: 'sem-vulnerabilidade', nota: 'filtra pelo dono' }], partes, cob, { agora: new Date('2026-12-06T10:30:00Z') });
  const f = fraseDaRetomada(r, partes, lerCobertura(cob));
  assert.deepEqual([f.titulos, f.total, f.faltam], ['Pedidos', 2, 1]);
  assert.match(f.linha, /^RODADA ABERTA desde \d{2}\/12 \d{2}:\d{2}: Pedidos, 1 de 2 partes já olhadas, faltam 1 \(cerca de 5 min\)\. Este \/ronda retoma essa área: diga à pessoa numa linha "Retomando a área Pedidos, de onde parou: faltam 1 de 2 partes\."/);
  registrarOlhadas([{ parte: 'rota GET /api/pedidos/:id', resultado: 'sem-vulnerabilidade', nota: 'filtra pelo dono' }], partes, cob, { agora: new Date('2026-12-06T10:40:00Z') });
  assert.match(fraseDaRetomada(r, partes, lerCobertura(cob)).linha, /nenhuma falta: só a comprovação e o fechar.*"Retomando a área Pedidos, de onde parou: as partes já foram olhadas, falta fechar\."/);
});
