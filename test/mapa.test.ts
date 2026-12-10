// O mapa do negócio e a lista das partes: a forma, as regras ligadas aos achados e o inventário genérico.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { conferirNegocio, estadoDaRegra, type Regra } from '../plugin/src/negocio.ts';
import { partesDoEscopo, percentualConferido } from '../plugin/src/cobertura.ts';
import { candidatosDoArquivo, candidatosSemParte, conferirPartes, partesAtivas, prefixoDaRota, rotaNoCodigo, telasQueSumiram } from '../plugin/src/partes.ts';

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

test('as telas do inventário: rotas de arquivo e tabelas de rotas do front, nunca a API', () => {
  const telas = (arquivo: string, t = '') => candidatosDoArquivo(arquivo, t).filter((c) => c.tipo === 'tela').map((c) => c.nome);
  assert.deepEqual(telas('web/app/(loja)/pedidos/[id]/page.tsx'), ['/pedidos/:id']);
  assert.deepEqual(telas('web/app/docs/[[...slug]]/page.tsx'), ['/docs/:slug']);
  assert.deepEqual(telas('web/app/page.tsx'), ['/']);
  assert.deepEqual(telas('site/pages/boletim/index.vue'), ['/boletim']);
  assert.deepEqual(telas('site/pages/api/notas.ts', 'export default function h() {}'), []);
  assert.deepEqual(telas('site/pages/_app.tsx'), []);
  assert.deepEqual(telas('src/routes/cursos/+page.svelte'), ['/cursos']);
  assert.deepEqual(telas('src/App.tsx', '<Route path="/relatorio" element={<Relatorio />} /><Route path="*" element={<NaoAchei />} />'), ['/relatorio']);
  assert.deepEqual(telas('src/router.ts', "const rotas = [{ path: '/cursos', component: Cursos }, { path: '/api', name: 'x' }]"), ['/cursos']);
});

const areasVivas = (extra: Record<string, unknown> = {}) => ({
  versao: 1,
  areas: [
    { nome: 'pedidos', titulo: 'Pedidos', telas: ['/pedidos', '/pedidos/[id]'], atores: ['cliente'] },
    { nome: 'mural', titulo: 'App da escola › Mural', app: 'App da escola', telas: ['/mural'], atores: ['sem-login'] },
    { nome: 'forum', titulo: 'Fórum', telas: ['/forum'], atores: ['cliente'], arquivada: { em: '2026-12-01', motivo: 'a tela saiu do sistema' } },
    { nome: 'projeto-inteiro', titulo: 'Projeto inteiro', atores: ['sem-login', 'cliente'] },
  ],
  partes: [
    { id: 'tabela pedidos', tipo: 'tabela', nome: 'pedidos', area: 'pedidos' },
    { id: 'tabela avisos', tipo: 'tabela', nome: 'avisos', area: 'mural' },
    { id: 'tabela topicos', tipo: 'tabela', nome: 'topicos', area: 'forum' },
    { id: 'cadastro', tipo: 'rota', nome: 'POST /api/cadastro', area: 'projeto-inteiro' },
  ],
  ...extra,
});

test('as áreas: os atores do mapa do negócio, a área arquivada sem parte, e o mapa da 0.x continua legível', () => {
  assert.deepEqual(conferirPartes(areasVivas(), { atores: ['cliente'] }).problemas, []);
  const semAtor = areasVivas();
  (semAtor.areas[0] as Record<string, unknown>).atores = [];
  (semAtor.areas[1] as Record<string, unknown>).atores = ['diretor'];
  const p = conferirPartes(semAtor, { atores: ['cliente'] }).problemas.join('\n');
  assert.match(p, /a área "pedidos" não diz quais atores a usam/);
  assert.match(p, /cita o ator "diretor", que não está no mapa do negócio/);
  // Sem o mapa do negócio (a 0.x, ou antes de montá-lo), a área sem ator ainda é legível.
  assert.deepEqual(conferirPartes({ versao: 1, areas: [{ nome: 'pedidos', titulo: 'Pedidos' }], partes: [{ id: 'p', tipo: 'tabela', nome: 'pedidos', area: 'pedidos' }] }).problemas, []);
  // A área arquivada pode ficar sem parte; a que vale, não.
  const arquivada = areasVivas({ partes: areasVivas().partes.filter((x) => x.area !== 'forum') });
  assert.deepEqual(conferirPartes(arquivada, { atores: ['cliente'] }).problemas, []);
  assert.match(conferirPartes({ ...arquivada, areas: [...arquivada.areas, { nome: 'vazia', titulo: 'Vazia', atores: ['cliente'] }] }).problemas.join('\n'), /a área "vazia" não tem nenhuma parte/);
  assert.match(conferirPartes(areasVivas({ areas: [{ nome: 'x', titulo: 'X', arquivada: { em: '2026-12-01' } }] })).problemas.join('\n'), /"arquivada" é \{ em, motivo \}/);
});

test('o mapa vivo: a tela nova é cobrada, a que sumiu arquiva a área, e a parte de área arquivada volta a ser cobrada', () => {
  const { partes } = conferirPartes(areasVivas());
  assert.ok(partes);
  const cands = [
    { tipo: 'tela', nome: '/pedidos', arquivo: 'web/app/pedidos/page.tsx' },
    { tipo: 'tela', nome: '/pedidos/[id]', arquivo: 'web/app/pedidos/[id]/page.tsx' },
    { tipo: 'tela', nome: '/cupons', arquivo: 'web/app/cupons/page.tsx' },
    { tipo: 'tabela', nome: 'pedidos', arquivo: 'db.sql' },
    { tipo: 'tabela', nome: 'topicos', arquivo: 'db.sql' },
  ];
  // A tela nova (/cupons) e a tabela que só a área arquivada citava (topicos) são cobradas. A rota do servidor com o
  // mesmo caminho de uma tela não cobre a tela.
  assert.deepEqual(candidatosSemParte(cands, partes).map((c) => c.nome), ['/cupons', 'topicos']);
  assert.deepEqual(candidatosSemParte(cands, { ...partes, partes: [...partes.partes, { id: 'rota cupons', tipo: 'rota', nome: '/cupons', area: 'pedidos' }] }).map((c) => c.nome), ['/cupons', 'topicos']);
  // O mural perdeu a única tela: é para arquivar. Pedidos perdeu uma das duas: é para tirar da lista.
  const sumiram = telasQueSumiram(partes, cands.filter((c) => c.nome !== '/pedidos/[id]'), () => false);
  assert.deepEqual(sumiram, [
    { area: 'pedidos', titulo: 'Pedidos', sumiram: ['/pedidos/[id]'], todas: false },
    { area: 'mural', titulo: 'App da escola › Mural', sumiram: ['/mural'], todas: true },
  ]);
  // A tela citada pelo arquivo que ainda existe não sumiu.
  const porArquivo = { areas: [{ nome: 'mural', titulo: 'Mural', telas: ['web/telas/mural.html'] }] };
  assert.deepEqual(telasQueSumiram(porArquivo, [], (rel) => rel === 'web/telas/mural.html'), []);
  // A cobertura e o escopo deixam a área arquivada de fora.
  assert.deepEqual(partesAtivas(partes).map((x) => x.id), ['tabela pedidos', 'tabela avisos', 'cadastro']);
  assert.equal(percentualConferido(partes, { versao: 1, olhadas: { 'tabela topicos': { data: '2026-12-01', resultado: 'sem-vulnerabilidade' } } }).total, 3);
  assert.deepEqual(partesDoEscopo(partes, ['pedidos', 'forum']).map((x) => x.id), ['tabela pedidos']);
});

test('"telas" aceita a rota e o arquivo: a rota que o código escreve (o menu feito à mão) não é tela que sumiu', () => {
  assert.equal(prefixoDaRota('/turmas/:id'), '/turmas');
  assert.equal(prefixoDaRota('/turmas/[id]/notas'), '/turmas');
  assert.equal(prefixoDaRota('/'), '');
  assert.equal(prefixoDaRota('/[escola]'), '');
  const raiz = mkdtempSync(join(tmpdir(), 'ronda-telas-'));
  mkdirSync(join(raiz, 'app', 'telas'), { recursive: true });
  // Um menu que nenhum roteador conhecido monta: o inventário não acha tela nenhuma aqui.
  writeFileSync(join(raiz, 'app', 'menu.ts'), "export const MENU = [{ rota: '/turmas', tela: 'telas/Turmas' }, { rota: '/boletim', tela: 'telas/Boletim' }];\n");
  writeFileSync(join(raiz, 'app', 'telas', 'Turmas.ts'), "export const titulo = 'Turmas';\n");
  writeFileSync(join(raiz, 'app', 'telas', 'Boletim.ts'), "location.hash = '#/boletim?ano=2026';\n");
  const areas = {
    areas: [
      { nome: 'turmas', titulo: 'Turmas', telas: ['/turmas', '/turmas/:id', 'app/telas/Turmas.ts', 'app/telas'] },
      { nome: 'boletim', titulo: 'Boletim', telas: ['/boletim', '/'] },
      { nome: 'forum', titulo: 'Fórum', telas: ['/forum', '/turmas-antigas'] },
    ],
  };
  const existe = (rel: string) => rel !== '' && existsSync(join(raiz, rel));
  assert.deepEqual(telasQueSumiram(areas, [], existe, rotaNoCodigo(raiz)), [{ area: 'forum', titulo: 'Fórum', sumiram: ['/forum', '/turmas-antigas'], todas: true }]);
  // Sem ler o código, a rota que nenhum roteador conhecido monta seria dada como sumida (o erro do teste cego).
  assert.deepEqual(
    telasQueSumiram(areas, [], existe).map((s) => s.sumiram),
    [['/turmas', '/turmas/:id'], ['/boletim', '/'], ['/forum', '/turmas-antigas']],
  );
});
