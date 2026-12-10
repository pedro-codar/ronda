// A cobertura: cada parte do escopo sai olhada ou pulada com o motivo; o fechar cobra o resto.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { addFinding, loadInspections } from '../plugin/src/achados.ts';
import { autorizar, recusar } from '../plugin/src/autorizacao.ts';
import { faltamNaRodada, lerCobertura, percentualConferido, registrarOlhadas } from '../plugin/src/cobertura.ts';
import { runRodada } from '../plugin/src/comandos/rodada.ts';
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

test('as olhadas: o resultado, a nota obrigatória e o achado de quem é vulnerável; com problema, nada é gravado', () => {
  const arq = join(mkdtempSync(join(tmpdir(), 'ronda-cob-')), 'cobertura.json');
  const ruim = registrarOlhadas(
    [
      { parte: 'tabela pedidos', resultado: 'sem-vulnerabilidade' },
      { parte: 'nao-existe', resultado: 'pulada', nota: 'x' },
      { parte: 'cadastro', resultado: 'vulneravel' },
      { parte: 'cadastro', resultado: 'talvez' },
    ],
    partes,
    arq,
  );
  assert.equal(ruim.length, 4);
  assert.deepEqual(lerCobertura(arq).olhadas, {});
  assert.deepEqual(registrarOlhadas([{ parte: 'pedidos', resultado: 'sem-vulnerabilidade', nota: 'a política filtra pelo dono; senha=segredo123' }], partes, arq, { versao: 'abc1234' }), []);
  const o = lerCobertura(arq).olhadas['tabela pedidos']!;
  assert.equal(o.versao, 'abc1234');
  assert.doesNotMatch(o.nota!, /segredo123/);
  assert.deepEqual(percentualConferido(partes, lerCobertura(arq)), { total: 3, conferidas: 1, puladas: 0, mudaram: 0, semVer: 0, pct: 33 });
});

test('o que falta na rodada é o que não foi olhado DEPOIS que ela abriu', () => {
  const arq = join(mkdtempSync(join(tmpdir(), 'ronda-cob-')), 'cobertura.json');
  registrarOlhadas([{ parte: 'tabela pedidos', resultado: 'sem-vulnerabilidade', nota: 'olhada ontem' }], partes, arq, { agora: new Date('2026-12-03T10:00:00Z') });
  const r = { versao: 1 as const, aberta_em: '2026-12-04T10:00:00.000Z', areas: ['pedidos'] };
  assert.deepEqual(faltamNaRodada(r, partes, lerCobertura(arq)).map((p) => p.id), ['tabela pedidos', 'rota GET /api/pedidos/:id']);
  // "Não deu tempo" não é motivo de pulada: a área vai até o fim.
  for (const nota of ['pulada nesta rodada', 'não deu tempo', 'fica para a próxima', 'próxima rodada'])
    assert.match(registrarOlhadas([{ parte: 'tabela pedidos', resultado: 'pulada', nota }], partes, arq)[0] ?? '', /não é motivo para pular/);
  assert.deepEqual(registrarOlhadas([{ parte: 'tabela pedidos', resultado: 'pulada', nota: 'fora do escopo: tabela de teste que o app não usa' }], partes, arq, { agora: new Date('2026-12-04T11:00:00Z') }), []);
  assert.deepEqual(faltamNaRodada(r, partes, lerCobertura(arq)).map((p) => p.id), ['rota GET /api/pedidos/:id']);
  // A pulada não conta como conferida.
  assert.equal(percentualConferido(partes, lerCobertura(arq)).conferidas, 0);
});

test('o fechar recusa enquanto faltar parte, e grava a inspeção de cada área quando nada falta', () => {
  const raiz = mkdtempSync(join(tmpdir(), 'ronda-rodada-'));
  const ronda = join(raiz, '.ronda');
  runRodada(raiz, 'ver', {}, () => undefined); // cria .ronda/dados
  writeFileSync(join(ronda, 'partes.json'), JSON.stringify(partes));
  const saida: string[] = [];
  const out = (t: string) => saida.push(t);
  // Sem o mapa do negócio, a rodada não abre.
  assert.equal(runRodada(raiz, 'abrir', { candidatos: [] }, out), 6);
  writeFileSync(join(ronda, 'negocio.json'), JSON.stringify({ versao: 1, atores: [{ id: 'cliente', nome: 'Cliente', pode: [], nao_pode: [] }], valores: [], regras: [{ id: 'R-1', texto: 'Um cliente nunca vê o pedido de outro.', areas: ['pedidos'], estado: 'nao-testada' }] }));
  // Com a lista incompleta (o inventário acha o que nenhuma parte cita), também não.
  assert.equal(runRodada(raiz, 'abrir', { candidatos: [{ tipo: 'tabela', nome: 'clientes', arquivo: 'db.sql' }] }, out), 6);
  assert.equal(runRodada(raiz, 'abrir', { area: 'pedidos', candidatos: [], agora: new Date('2026-12-04T10:00:00Z') }, out), 0);
  assert.equal(runRodada(raiz, 'fechar', { agora: new Date('2026-12-04T12:00:00Z') }, out), 6);
  assert.ok(saida.some((x) => /2 partes do escopo não foram olhadas nem puladas/.test(x)));
  const files = { findings: join(ronda, 'dados', 'achados.json'), locks: join(ronda, 'dados', 'travas') };
  const f = addFinding({ target: 'rota GET /api/pedidos/:id', area: 'pedidos', attacker: 'cliente', danger: 'alto', nivel: 'comprovada', evidencias: [evidenciaDeTeste(files, { parte: 'rota GET /api/pedidos/:id' })], texto: { titulo: 'Um cliente vê o pedido de outro cliente' } }, files);
  const lote = join(raiz, 'lote.json');
  writeFileSync(lote, JSON.stringify([{ parte: 'tabela pedidos', resultado: 'sem-vulnerabilidade', nota: 'a rota de listagem filtra pelo dono' }, { parte: 'rota GET /api/pedidos/:id', resultado: 'vulneravel', achados: [f.id] }]));
  assert.equal(runRodada(raiz, 'olhei', { arquivo: lote, agora: new Date('2026-12-04T11:00:00Z') }, out), 0);
  saida.length = 0;
  assert.equal(runRodada(raiz, 'fechar', { agora: new Date('2026-12-04T12:00:00Z'), por: 'teste' }, out), 0);
  assert.match(saida[0]!, /Rodada fechada: 1 área, 1 vulnerabilidade aberta\. 67% do sistema conferido\./);
  assert.ok(saida.some((x) => /1 regra destas áreas ainda não foi testada \(R-1\)/.test(x)));
  assert.ok(saida.some((x) => /registre com "aprendi"/.test(x)));
});

test('a comprovação faz parte da rodada: sem a resposta à pergunta, ou com o sim e nenhuma evidência, o fechar recusa', () => {
  const raiz = mkdtempSync(join(tmpdir(), 'ronda-rodada-prova-'));
  const ronda = join(raiz, '.ronda');
  runRodada(raiz, 'ver', {}, () => undefined);
  writeFileSync(join(ronda, 'partes.json'), JSON.stringify(partes));
  writeFileSync(join(ronda, 'negocio.json'), JSON.stringify({ versao: 1, atores: [{ id: 'cliente', nome: 'Cliente', pode: [], nao_pode: [] }], valores: [], regras: [{ id: 'R-1', texto: 'Um cliente nunca vê o pedido de outro.', areas: ['pedidos'], estado: 'nao-testada' }] }));
  const saida: string[] = [];
  const out = (t: string) => saida.push(t);
  const files = { findings: join(ronda, 'dados', 'achados.json'), locks: join(ronda, 'dados', 'travas') };
  const abrirEOlhar = (hora: string) => {
    assert.equal(runRodada(raiz, 'abrir', { area: 'pedidos', candidatos: [], agora: new Date(`2026-12-04T${hora}:00:00Z`) }, out), 0);
    const lote = join(raiz, 'lote.json');
    writeFileSync(lote, JSON.stringify([{ parte: 'tabela pedidos', resultado: 'sem-vulnerabilidade', nota: 'a listagem filtra pelo dono' }, { parte: 'rota GET /api/pedidos/:id', resultado: 'vulneravel', achados: ['F-001'] }]));
    assert.equal(runRodada(raiz, 'olhei', { arquivo: lote, agora: new Date(`2026-12-04T${hora}:30:00Z`) }, out), 0);
  };
  addFinding({ target: 'rota GET /api/pedidos/:id', area: 'pedidos', attacker: 'cliente', danger: 'alto', nivel: 'confirmada pelo código', prova: 'a rota busca pelo id sem filtrar pelo dono', texto: { titulo: 'Um cliente vê o pedido de outro cliente' } }, files);

  // Sem resposta à pergunta única: o fechar pede a pergunta.
  abrirEOlhar('10');
  saida.length = 0;
  assert.equal(runRodada(raiz, 'fechar', { agora: new Date('2026-12-04T11:00:00Z') }, out), 6);
  assert.ok(saida.some((x) => /1 achado desta área não foi comprovado ao vivo \(F-001\)/.test(x)));
  assert.ok(saida.some((x) => /Este sistema é seu, ou você tem autorização do dono para testá-lo\? Se for, posso fazer requisições nele/.test(x)));
  // Com o sim e nenhuma evidência nesta rodada, também não.
  autorizar(join(ronda, 'dados'), 'a pessoa, na conversa');
  saida.length = 0;
  assert.equal(runRodada(raiz, 'fechar', { agora: new Date('2026-12-04T11:00:00Z') }, out), 6);
  assert.ok(saida.some((x) => /nenhuma foi feita nesta rodada/.test(x)));
  // O sistema fora do ar: fecha com o motivo, que fica na inspeção, e as palavras certas.
  saida.length = 0;
  assert.equal(runRodada(raiz, 'fechar', { semComprovar: 'o sistema não está rodando nesta máquina', agora: new Date('2026-12-04T11:00:00Z') }, out), 0);
  assert.ok(saida.some((x) => /1 confirmada pelo código \(sem comprovação ao vivo\)\. "Comprovada" é só/.test(x)));
  assert.ok(saida.some((x) => /Sem comprovação ao vivo nesta rodada: o sistema não está rodando nesta máquina/.test(x)));
  assert.ok(loadInspections(join(ronda, 'dados', 'inspecoes')).some((i) => i.comprovacao === 'o sistema não está rodando nesta máquina'));
  assert.ok(saida.some((x) => /Próxima área: Projeto inteiro \[projeto-inteiro\]\. .*"Próxima: Projeto inteiro\. Digite \/ronda para seguir, ou peça outra área\."/.test(x)));

  // O não da pessoa fica gravado: a rodada seguinte fecha sem perguntar de novo, com o motivo.
  recusar(join(ronda, 'dados'), 'a pessoa, na conversa');
  abrirEOlhar('12');
  saida.length = 0;
  assert.equal(runRodada(raiz, 'fechar', { agora: new Date('2026-12-04T13:00:00Z') }, out), 0);
  assert.ok(saida.some((x) => /Sem comprovação ao vivo nesta rodada: a pessoa não autorizou as comprovações/.test(x)));
});

test('só evidências inconclusivas não são comprovação: o fechar pede o --sem-comprovar com o que travou', () => {
  const raiz = mkdtempSync(join(tmpdir(), 'ronda-rodada-inconclusiva-'));
  const ronda = join(raiz, '.ronda');
  runRodada(raiz, 'ver', {}, () => undefined);
  writeFileSync(join(ronda, 'partes.json'), JSON.stringify(partes));
  writeFileSync(join(ronda, 'negocio.json'), JSON.stringify({ versao: 1, atores: [{ id: 'cliente', nome: 'Cliente', pode: [], nao_pode: [] }], valores: [], regras: [{ id: 'R-1', texto: 'Um cliente nunca vê o pedido de outro.', areas: ['pedidos'], estado: 'nao-testada' }] }));
  const saida: string[] = [];
  const out = (t: string) => saida.push(t);
  const files = { findings: join(ronda, 'dados', 'achados.json'), locks: join(ronda, 'dados', 'travas') };
  addFinding({ target: 'rota GET /api/pedidos/:id', area: 'pedidos', attacker: 'cliente', danger: 'alto', nivel: 'confirmada pelo código', prova: 'a rota busca pelo id sem filtrar pelo dono', texto: { titulo: 'Um cliente vê o pedido de outro cliente' } }, files);
  autorizar(join(ronda, 'dados'), 'a pessoa, na conversa');
  assert.equal(runRodada(raiz, 'abrir', { area: 'pedidos', candidatos: [], agora: new Date('2026-12-04T10:00:00Z') }, out), 0, saida.join('\n'));
  const lote = join(raiz, 'lote.json');
  writeFileSync(lote, JSON.stringify([{ parte: 'tabela pedidos', resultado: 'sem-vulnerabilidade', nota: 'a listagem filtra pelo dono' }, { parte: 'rota GET /api/pedidos/:id', resultado: 'vulneravel', achados: ['F-001'] }]));
  assert.equal(runRodada(raiz, 'olhei', { arquivo: lote, agora: new Date('2026-12-04T10:30:00Z') }, out), 0);
  // A única comprovação da rodada não decidiu nada (as contas de teste não tinham empresa): não fecha.
  const e = evidenciaDeTeste(files, { parte: 'rota GET /api/pedidos/:id', veredito: 'inconclusivo', semControle: true });
  saida.length = 0;
  assert.equal(runRodada(raiz, 'fechar', { agora: new Date('2026-12-04T11:00:00Z') }, out), 6);
  assert.ok(saida.some((x) => x.includes(`a comprovação desta rodada deu "inconclusivo" (${e})`) && x.includes('--sem-comprovar')), saida.join('\n'));
  // Com o motivo, fecha, e o motivo fica na inspeção.
  saida.length = 0;
  assert.equal(runRodada(raiz, 'fechar', { semComprovar: 'as contas de teste nascem sem empresa e o sistema não tem como criar uma', agora: new Date('2026-12-04T11:00:00Z') }, out), 0);
  assert.ok(loadInspections(join(ronda, 'dados', 'inspecoes')).some((i) => i.comprovacao === 'as contas de teste nascem sem empresa e o sistema não tem como criar uma'));
  assert.ok(saida.some((x) => /o painel: "painel"/.test(x)));
  // Uma comprovação que decidiu ("vazou" ou "protegido") basta para fechar, mesmo ao lado de inconclusivas.
  assert.equal(runRodada(raiz, 'abrir', { area: 'pedidos', candidatos: [], agora: new Date('2026-12-04T12:00:00Z') }, out), 0);
  assert.equal(runRodada(raiz, 'olhei', { arquivo: lote, agora: new Date('2026-12-04T12:10:00Z') }, out), 0);
  evidenciaDeTeste(files, { parte: 'rota GET /api/pedidos/:id', veredito: 'inconclusivo', semControle: true });
  evidenciaDeTeste(files, { parte: 'rota GET /api/pedidos/:id', veredito: 'protegido' });
  saida.length = 0;
  assert.equal(runRodada(raiz, 'fechar', { agora: new Date('2026-12-04T13:00:00Z') }, out), 0, saida.join('\n'));
});

test('uma área por rodada: sem --area abre a próxima da lista, e o fechar diz qual vem depois', () => {
  const raiz = mkdtempSync(join(tmpdir(), 'ronda-rodada-area-'));
  const ronda = join(raiz, '.ronda');
  runRodada(raiz, 'ver', {}, () => undefined);
  writeFileSync(join(ronda, 'partes.json'), JSON.stringify(partes));
  writeFileSync(join(ronda, 'negocio.json'), JSON.stringify({ versao: 1, atores: [{ id: 'cliente', nome: 'Cliente', pode: [], nao_pode: [] }], valores: [], regras: [{ id: 'R-1', texto: 'Um cliente nunca vê o pedido de outro.', areas: ['pedidos'], estado: 'nao-testada' }] }));
  const saida: string[] = [];
  const out = (t: string) => saida.push(t);
  assert.equal(runRodada(raiz, 'abrir', { candidatos: [], agora: new Date('2026-12-04T10:00:00Z') }, out), 0);
  assert.match(saida[0]!, /Rodada aberta: 1 área \(Pedidos \[pedidos\]\), 2 partes para olhar até o fim/);
  saida.length = 0;
  runRodada(raiz, 'ver', {}, out);
  assert.ok(saida.some((x) => /Depois desta: Projeto inteiro \[projeto-inteiro\]/.test(x)));
  // Com a rodada aberta, o abrir sem área não pula para a próxima.
  saida.length = 0;
  assert.equal(runRodada(raiz, 'abrir', { candidatos: [] }, out), 0);
  // A rodada que parou no meio retoma de onde parou, e diz isso à pessoa.
  assert.match(saida[0]!, /^RODADA ABERTA desde .*: Pedidos, 0 de 2 partes já olhadas, faltam 2 \(cerca de 5 min\)\. .*"Retomando a área Pedidos, de onde parou: faltam 2 de 2 partes\."/);
  assert.match(saida[1]!, /Termine esta área antes da próxima \(pedidos\)/);
  const ok = (parte: string) => ({ parte, resultado: 'sem-vulnerabilidade', nota: 'lida no código' });
  const lote = join(raiz, 'lote.json');
  writeFileSync(lote, JSON.stringify([ok('tabela pedidos'), ok('rota GET /api/pedidos/:id')]));
  assert.equal(runRodada(raiz, 'olhei', { arquivo: lote, agora: new Date('2026-12-04T10:30:00Z') }, out), 0);
  saida.length = 0;
  assert.equal(runRodada(raiz, 'fechar', { agora: new Date('2026-12-04T11:00:00Z') }, out), 0);
  assert.ok(saida.some((x) => /^Próxima área: Projeto inteiro \[projeto-inteiro\]/.test(x)));
  saida.length = 0;
  assert.equal(runRodada(raiz, 'abrir', { candidatos: [], agora: new Date('2026-12-04T12:00:00Z') }, out), 0);
  assert.match(saida[0]!, /Rodada aberta: 1 área \(Projeto inteiro \[projeto-inteiro\]\)/);
  writeFileSync(lote, JSON.stringify([ok('cadastro')]));
  assert.equal(runRodada(raiz, 'olhei', { arquivo: lote, agora: new Date('2026-12-04T12:30:00Z') }, out), 0);
  saida.length = 0;
  assert.equal(runRodada(raiz, 'fechar', { agora: new Date('2026-12-04T13:00:00Z') }, out), 0);
  assert.ok(saida.some((x) => /Todas as áreas foram inspecionadas uma vez/.test(x)));
  // Tudo inspecionado: sem --area não há o que abrir; com --area, abre.
  saida.length = 0;
  assert.equal(runRodada(raiz, 'abrir', { candidatos: [] }, out), 6);
  assert.match(saida[0]!, /Todas as áreas já foram inspecionadas uma vez/);
  assert.equal(runRodada(raiz, 'abrir', { area: 'pedidos', candidatos: [] }, out), 0);
});

test('a rodada: a área arquivada não abre, a tela que sumiu e a área sem ator seguram, e sem --area vai na ordem da lista', () => {
  const raiz = mkdtempSync(join(tmpdir(), 'ronda-rodada-viva-'));
  const ronda = join(raiz, '.ronda');
  mkdirSync(ronda, { recursive: true });
  writeFileSync(join(ronda, 'negocio.json'), JSON.stringify({ versao: 1, atores: [{ id: 'cliente', nome: 'Cliente', pode: [], nao_pode: [] }], valores: [], regras: [{ id: 'R-1', texto: 'Um cliente só paga o próprio pedido.', areas: ['pagamentos'], estado: 'nao-testada' }] }));
  const vivo = {
    versao: 1,
    areas: [
      { nome: 'pagamentos', titulo: 'Pagamentos', telas: ['/pagar'], atores: ['cliente'] },
      { nome: 'forum', titulo: 'Fórum', telas: ['/forum'], atores: ['cliente'], arquivada: { em: '2026-12-01', motivo: 'a tela saiu do sistema' } },
      { nome: 'pedidos', titulo: 'Pedidos', telas: ['/pedidos'], atores: ['cliente'] },
    ],
    partes: [
      { id: 'rota pagar', tipo: 'rota', nome: 'POST /api/pagar', area: 'pagamentos' },
      { id: 'tabela pedidos', tipo: 'tabela', nome: 'pedidos', area: 'pedidos' },
    ],
  };
  writeFileSync(join(ronda, 'partes.json'), JSON.stringify(vivo));
  const telas = [
    { tipo: 'tela', nome: '/pagar', arquivo: 'web/app/pagar/page.tsx' },
    { tipo: 'tela', nome: '/pedidos', arquivo: 'web/app/pedidos/page.tsx' },
  ];
  const saida: string[] = [];
  const out = (t: string) => saida.push(t);
  assert.throws(() => runRodada(raiz, 'abrir', { area: 'forum', candidatos: telas }, out), /área arquivada/);
  // A tela de pedidos sumiu do que está no ar: o mapa precisa acompanhar antes da rodada.
  assert.equal(runRodada(raiz, 'abrir', { candidatos: telas.slice(0, 1) }, out), 6);
  assert.ok(saida.some((x) => /"Pedidos" \[pedidos\] perdeu todas as telas/.test(x)));
  // A área sem ator do mapa do negócio também segura.
  writeFileSync(join(ronda, 'partes.json'), JSON.stringify({ ...vivo, areas: vivo.areas.map((a) => (a.nome === 'pedidos' ? { ...a, atores: [] } : a)) }));
  assert.equal(runRodada(raiz, 'abrir', { candidatos: telas }, out), 6);
  writeFileSync(join(ronda, 'partes.json'), JSON.stringify(vivo));
  saida.length = 0;
  assert.equal(runRodada(raiz, 'abrir', { candidatos: telas }, out), 0);
  assert.match(saida[0]!, /Rodada aberta: 1 área \(Pagamentos \[pagamentos\]\), 1 parte para olhar/);
});
