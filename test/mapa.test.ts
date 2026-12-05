// O mapa do negócio e a lista das partes: a forma, as regras ligadas aos achados e o inventário genérico.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { conferirNegocio, estadoDaRegra, type Regra } from '../src/negocio.ts';
import { candidatosDoArquivo, candidatosSemParte, conferirPartes } from '../src/partes.ts';

const negocio = (regras: unknown[], extra: Record<string, unknown> = {}) => ({
  versao: 1,
  atores: [
    { id: 'sem-login', nome: 'Visitante', pode: ['ver o catálogo'], nao_pode: ['ver pedidos'] },
    { id: 'cliente', nome: 'Cliente', pode: ['ver os próprios pedidos'], nao_pode: ['ver pedido de outro cliente'] },
  ],
  valores: [{ nome: 'o preço do pedido' }],
  regras,
  ...extra,
});

test('o mapa do negócio: atores, regras com estado, e "quebrada" só com achado comprovado', () => {
  assert.deepEqual(conferirNegocio(negocio([{ id: 'R-1', texto: 'Um cliente nunca vê o pedido de outro.', estado: 'nao-testada' }])).problemas, []);
  const p = conferirNegocio(
    negocio([
      { id: 'R-1', texto: 'x', estado: 'de-pe' },
      { id: 'R-1', texto: '', estado: 'talvez' },
      { id: 'R-3', texto: 'y', estado: 'quebrada' },
      { id: 'R-4', texto: 'z', estado: 'nao-testada', atores: ['fantasma'] },
    ]),
  ).problemas.join('\n');
  assert.match(p, /"de pé" só depois de testada/);
  assert.match(p, /id repetido/);
  assert.match(p, /falta "texto"/);
  assert.match(p, /"estado" é de-pe, quebrada, nao-testada/);
  assert.match(p, /regra quebrada precisa do achado/);
  assert.match(p, /cita um ator que não está/);
  const suspeita = conferirNegocio(negocio([{ id: 'R-1', texto: 'x', estado: 'quebrada', achados: ['F-001'] }]), new Map([['F-001', { comprovada: false }]]));
  assert.match(suspeita.problemas.join(), /"quebrada" só com prova/);
  assert.deepEqual(conferirNegocio(negocio([{ id: 'R-1', texto: 'x', estado: 'quebrada', achados: ['F-001'] }]), new Map([['F-001', { comprovada: true }]])).problemas, []);
  assert.match(conferirNegocio(negocio([])).problemas.join(), /nenhuma regra/);
});

test('o estado da regra acompanha os achados, mesmo com o mapa atrasado', () => {
  const r = (estado: Regra['estado'], achados: string[] = []): Regra => ({ id: 'R-1', texto: 'x', estado, achados, testada_em: '2026-12-01' });
  const achado = (x: Record<string, { aberto: boolean; comprovada: boolean }>) => (id: string) => x[id];
  assert.equal(estadoDaRegra(r('de-pe', ['F-001']), achado({ 'F-001': { aberto: true, comprovada: true } })), 'quebrada');
  assert.equal(estadoDaRegra(r('de-pe', ['F-001']), achado({ 'F-001': { aberto: true, comprovada: false } })), 'de-pe');
  assert.equal(estadoDaRegra(r('quebrada', ['F-001']), achado({ 'F-001': { aberto: false, comprovada: true } })), 'de-pe');
  assert.equal(estadoDaRegra(r('nao-testada'), achado({})), 'nao-testada');
});

test('as partes: áreas, ids únicos, toda parte numa área e toda área com parte; "fora" sempre com o motivo', () => {
  const ok = { versao: 1, areas: [{ nome: 'pedidos', titulo: 'Pedidos' }], partes: [{ id: 'rota x', tipo: 'rota', nome: 'GET /x', area: 'pedidos' }] };
  assert.deepEqual(conferirPartes(ok).problemas, []);
  const p = conferirPartes({ ...ok, areas: [...ok.areas, { nome: 'Vazia', titulo: '' }], partes: [...ok.partes, { id: 'rota x', tipo: '', nome: 'y', area: 'nenhuma' }], fora: [{ nome: 'z' }] }).problemas.join('\n');
  assert.match(p, /"nome" curto, minúsculo/);
  assert.match(p, /falta "titulo"/);
  assert.match(p, /id repetido/);
  assert.match(p, /falta "tipo"/);
  assert.match(p, /"area" precisa ser uma das "areas"/);
  assert.match(p, /o motivo é obrigatório/);
});

test('o inventário genérico: SQL, Prisma, regras do Firestore, Express, Next, Python, PHP, rotas em texto e funções em pasta', () => {
  const nomes = (arq: string, t: string) => candidatosDoArquivo(arq, t).map((c) => `${c.tipo} ${c.nome}`);
  assert.deepEqual(nomes('db/1.sql', 'create table if not exists public."pedidos" (id int);\ncreate or replace function fecha_pedido(x int) returns void;\ncreate view resumo as select 1;'), ['tabela pedidos', 'view resumo', 'funcao fecha_pedido']);
  assert.deepEqual(nomes('prisma/schema.prisma', 'model Pedido {\n id Int @id\n}\nmodel Cliente {\n}'), ['tabela Pedido', 'tabela Cliente']);
  assert.deepEqual(nomes('firestore.rules', 'match /databases/{db}/documents {\n match /pedidos/{id} { allow read: if true; }\n}'), ['colecao pedidos']);
  assert.deepEqual(nomes('src/app.ts', "app.get('/api/pedidos', h);\nrouter.post(\"/api/pedidos/:id/pagar\", h);"), ['rota GET /api/pedidos', 'rota POST /api/pedidos/:id/pagar']);
  assert.deepEqual(nomes('app/api/pedidos/route.ts', 'export async function GET() {}\nexport const POST = async () => {}'), ['rota GET /api/pedidos', 'rota POST /api/pedidos']);
  assert.deepEqual(nomes('pages/api/cupom.ts', 'export default function handler() {}'), ['rota /api/cupom']);
  assert.deepEqual(nomes('api/main.py', '@app.get("/pedidos")\ndef x(): ...\nclass Pedido(db.Model):\n  pass'), ['rota GET /pedidos', 'tabela Pedido']);
  assert.deepEqual(nomes('routes/web.php', "Route::post('/pedidos', [X::class, 'y']);"), ['rota POST /pedidos']);
  assert.deepEqual(nomes('servidor.mjs', "const rotas = { 'GET /api/x': f, 'DELETE /api/x/:id': g };"), ['rota GET /api/x', 'rota DELETE /api/x/:id']);
  assert.deepEqual(nomes('supabase/functions/cobrar/index.ts', 'Deno.serve(() => {})'), ['funcao cobrar']);
  assert.deepEqual(nomes('supabase/functions/_shared/auth.ts', 'export const x = 1'), []);
});

test('o candidato que nenhuma parte cita é cobrado; o que está em "fora" ou numa nota, não', () => {
  const cands = [
    { tipo: 'tabela', nome: 'pedidos', arquivo: 'a' },
    { tipo: 'tabela', nome: 'clientes', arquivo: 'a' },
    { tipo: 'rota', nome: 'POST /api/pedidos', arquivo: 'b' },
    { tipo: 'tabela', nome: 'logs', arquivo: 'a' },
    { tipo: 'tabela', nome: 'tabela_de_teste', arquivo: 'a' },
  ];
  const sem = candidatosSemParte(cands, {
    partes: [
      { id: 'tabela pedidos', tipo: 'tabela', nome: 'public.pedidos', area: 'x' },
      { id: 'criar pedido', tipo: 'rota', nome: '/api/pedidos', area: 'x', nota: 'grava em logs também' },
    ],
    fora: [{ nome: 'tabela_de_teste', motivo: 'só nos testes' }],
  });
  assert.deepEqual(sem.map((c) => c.nome), ['clientes']);
});
