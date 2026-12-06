// A cobertura: cada parte do escopo sai olhada ou pulada com o motivo; o fechar cobra o resto.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { addFinding } from '../plugin/src/achados.ts';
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
  assert.deepEqual(percentualConferido(partes, lerCobertura(arq)), { total: 3, conferidas: 1, puladas: 0, mudaram: 0, pct: 33 });
});

test('o que falta na rodada é o que não foi olhado DEPOIS que ela abriu', () => {
  const arq = join(mkdtempSync(join(tmpdir(), 'ronda-cob-')), 'cobertura.json');
  registrarOlhadas([{ parte: 'tabela pedidos', resultado: 'sem-vulnerabilidade', nota: 'olhada ontem' }], partes, arq, { agora: new Date('2026-12-03T10:00:00Z') });
  const r = { versao: 1 as const, aberta_em: '2026-12-04T10:00:00.000Z', areas: ['pedidos'] };
  assert.deepEqual(faltamNaRodada(r, partes, lerCobertura(arq)).map((p) => p.id), ['tabela pedidos', 'rota GET /api/pedidos/:id']);
  registrarOlhadas([{ parte: 'tabela pedidos', resultado: 'pulada', nota: 'sem acesso ao banco nesta rodada' }], partes, arq, { agora: new Date('2026-12-04T11:00:00Z') });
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
  assert.match(saida[0]!, /Rodada aberta: 2 áreas \(pagamentos, pedidos\), 2 partes para olhar/);
});
