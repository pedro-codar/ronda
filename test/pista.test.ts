import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { rodar, SAIDA } from '../src/cli.ts';
import { abrirContexto } from '../src/contexto.ts';
import { comExclusivo, esperarExclusivo, exclusivoAtual, ExclusivoOcupado, pegarExclusivo, soltarExclusivo } from '../src/exclusivo.ts';
import { lerSituacao } from '../src/painel/dados.ts';
import { valoresDasMarcas } from '../src/perfil.ts';
import {
  canariosDeOutrasPistas,
  cenarioDaPista,
  conferirPistas,
  conferirReserva,
  pastaDaPista,
  pedidoNaPista,
  PistaNaoReservada,
  relatorioDaPista,
  reservarPista,
  reservas,
  soltarPista,
  sqlDaPista,
  tetoDaMaquina,
} from '../src/pista.ts';
import { oQueSumiu, runPistaEsperar } from '../src/comandos/pista.ts';

const raiz = mkdtempSync(join(tmpdir(), 'ronda-pista-'));
after(() => rmSync(raiz, { recursive: true, force: true }));

/** Um cenário com o marcador {{pista}} nos ids, nos e-mails e nos canários. */
const CENARIO = {
  senha: 'ronda-local-123456',
  vitima: 'dono-a',
  contas: {
    'dono-a': { email: 'dono-a-p{{pista}}@ronda.test', lado: 'A', papel: 'dono' },
    'dono-b': { email: 'dono-b-p{{pista}}@ronda.test', lado: 'B', papel: 'dono' },
  },
  marcas: {
    empresa_a: 'aaaa000{{pista}}-0000-4000-a000-000000000010',
    empresa_b: 'bbbb000{{pista}}-0000-4000-b000-000000000010',
    usuario_a: 'aaaa000{{pista}}-0000-4000-a000-000000000001',
    usuario_b: 'bbbb000{{pista}}-0000-4000-b000-000000000001',
    tarefa_a: 'aaaa000{{pista}}-0000-4000-a000-000000000030',
    id_de_ninguem: '00000000-0000-4000-8000-000000000000',
    canario_a: 'CANARIO-RONDA-P{{pista}}-A',
  },
  canarios: [{ tabela: 'tarefas', filtro: 'id=eq.{{tarefa_a}}', texto: 'CANARIO-RONDA-P{{pista}}-A-tarefas', dono: 'dono-a' }],
  sql: { criar: 'cenario/criar.sql', apagar: 'cenario/apagar.sql' },
};
const CRIAR = `insert into tarefas (id, titulo) values ('aaaa000{{pista}}-0000-4000-a000-000000000030', 'CANARIO-RONDA-P{{pista}}-A-tarefas');
insert into orgs (id) values ('aaaa000{{pista}}-0000-4000-a000-000000000010'), ('bbbb000{{pista}}-0000-4000-b000-000000000010');`;
const APAGAR = `delete from auth.users where email like '%-p{{pista}}@ronda.test';`;

let n = 0;
function projeto(cenario: object = CENARIO, criar = CRIAR, apagar = APAGAR): string {
  const dir = join(raiz, `p${++n}`);
  mkdirSync(join(dir, 'supabase'), { recursive: true });
  writeFileSync(join(dir, 'supabase', 'config.toml'), 'project_id = "teste"\n[api]\nport = 56521\n[db]\nport = 56522\n');
  mkdirSync(join(dir, '.ronda', 'cenario'), { recursive: true });
  writeFileSync(join(dir, '.ronda', 'cenario.json'), JSON.stringify(cenario, null, 2));
  writeFileSync(join(dir, '.ronda', 'cenario', 'criar.sql'), criar);
  writeFileSync(join(dir, '.ronda', 'cenario', 'apagar.sql'), apagar);
  return dir;
}
const rondaDe = (dir: string) => ({ rondaDir: join(dir, '.ronda') });
const dadosDe = (dir: string) => join(dir, '.ronda', 'dados');
const travasDe = (dir: string) => join(dadosDe(dir), 'travas');

test('o cenário da pista: o marcador vira o número nos e-mails, nas marcas, nos canários e no SQL', () => {
  const dir = projeto();
  const c2 = cenarioDaPista(rondaDe(dir), 2);
  assert.equal(c2.contas['dono-a']!.email, 'dono-a-p2@ronda.test');
  assert.equal(c2.marcas.empresa_a, 'aaaa0002-0000-4000-a000-000000000010');
  assert.equal(c2.canarios[0]!.texto, 'CANARIO-RONDA-P2-A-tarefas');
  assert.equal(valoresDasMarcas(c2).pista, '2', 'a marca {{pista}} é o número');
  assert.match(sqlDaPista(rondaDe(dir), 'cenario/criar.sql', 3), /aaaa0003-0000-4000-a000-000000000030', 'CANARIO-RONDA-P3-A-tarefas'/);
  assert.doesNotMatch(sqlDaPista(rondaDe(dir), 'cenario/apagar.sql', 3), /\{\{pista\}\}/);
  assert.equal(cenarioDaPista(rondaDe(dir), 1).contas['dono-b']!.email, 'dono-b-p1@ronda.test', 'a pista 1 também troca o marcador');
});

test('pronto para pistas: o perfil antigo (sem marcador) segue com a pista 1; o marcador pela metade é recusado', () => {
  assert.deepEqual(conferirPistas(rondaDe(projeto())), { pronto: true, semMarcador: false, problemas: [] });

  const semMarcador = JSON.parse(JSON.stringify(CENARIO).replaceAll('{{pista}}', '0').replaceAll('-p0@', '@'));
  const antigo = conferirPistas(rondaDe(projeto(semMarcador, CRIAR.replaceAll('{{pista}}', '0'), 'delete from auth.users;')));
  assert.equal(antigo.semMarcador, true);
  assert.equal(antigo.pronto, false);

  const emailFixo = { ...CENARIO, contas: { ...CENARIO.contas, 'dono-b': { email: 'dono-b@ronda.test', lado: 'B' } } };
  const r = conferirPistas(rondaDe(projeto(emailFixo, CRIAR, 'delete from auth.users;')));
  assert.equal(r.pronto, false);
  assert.ok(r.problemas.some((p) => /apagar\.sql não tem o marcador/.test(p)), 'o apagar sem marcador apagaria todas as pistas');
  assert.ok(r.problemas.some((p) => /dono-b tem o mesmo e-mail/.test(p)));

  const empresaFixa = { ...CENARIO, marcas: { ...CENARIO.marcas, empresa_b: 'bbbb0000-0000-4000-b000-000000000010' } };
  const fixa = conferirPistas(rondaDe(projeto(empresaFixa, CRIAR.replace("'bbbb000{{pista}}", "'bbbb0000"))));
  assert.ok(fixa.problemas.some((p) => /marca empresa_b vale .* em toda pista/.test(p)), 'a mesma empresa nas duas pistas é a mesma linha');
  assert.ok(!fixa.problemas.some((p) => /id_de_ninguem/.test(p)), 'marca fora do SQL pode ser igual');
});

test('reservar: a menor livre de 2 a 9, a área numa pista só, a esquecida não conta', () => {
  const dir = projeto();
  const dados = dadosDe(dir);
  const travas = travasDe(dir);
  const r2 = reservarPista(dados, travas, 'inspeção da área tarefas', { areas: ['tarefas'] });
  assert.equal(r2.pista, 2, 'a 1 é o cenário de sempre');
  assert.ok(existsSync(join(pastaDaPista(dados, 2), 'rascunho')), 'a pista ganha a pasta de rascunho');
  assert.equal(reservarPista(dados, travas, 'inspeção da área cobranca', { areas: ['cobranca'] }).pista, 3);
  assert.throws(() => reservarPista(dados, travas, 'outra', { areas: ['tarefas'] }), /tarefas já está na pista 2/);
  assert.throws(() => reservarPista(dados, travas, 'outra', { pista: 3 }), /pista 3 já está reservada/);
  soltarPista(dados, travas, 2);
  assert.equal(existsSync(pastaDaPista(dados, 2)), false, 'fechar apaga a pasta da pista');
  assert.equal(reservarPista(dados, travas, 'de novo', { areas: ['tarefas'] }).pista, 2, 'a livre volta a ser usada');
  assert.deepEqual(reservas(dados, Date.now() + 7 * 3600_000), [], 'a reserva de mais de 6 horas é dada como esquecida');
});

test('o comando na pista N só roda com a pista aberta, e na área dela', () => {
  const dir = projeto();
  const dados = dadosDe(dir);
  reservarPista(dados, travasDe(dir), 'inspeção da área tarefas', { areas: ['tarefas'] });
  assert.equal(conferirReserva(dados, 1, 'qualquer'), undefined, 'a pista 1 não se confere');
  assert.equal(conferirReserva(dados, 2, 'tarefas')?.pista, 2);
  assert.throws(() => conferirReserva(dados, 4, 'tarefas'), PistaNaoReservada);
  assert.throws(() => conferirReserva(dados, 2, 'cobranca'), /é da área cobranca/);
});

test('req --pista N sem a pista aberta é recusado antes de mandar qualquer coisa; --pista fora de 1 a 9 é uso errado', async () => {
  const dir = projeto();
  const saida: string[] = [];
  assert.equal(await rodar(['req', '--projeto', dir, '--pista', '5', '--area', 'tarefas', '--como', 'dono-b', 'GET', '/rest/v1/tarefas'], (t) => saida.push(t)), SAIDA.recusado);
  assert.match(saida.join('\n'), /pista 5 não está aberta/);
  assert.equal(await rodar(['token', '--projeto', dir, '--pista', '12'], () => {}), SAIDA.uso);
  assert.equal(await rodar(['conserto', 'refazer', '--projeto', dir, '--pista', '2'], () => {}), SAIDA.uso, 'o conserto é da pista 1');
});

test('pista abrir recusa o cenário sem marcador, dizendo como preparar', async () => {
  const semMarcador = JSON.parse(JSON.stringify(CENARIO).replaceAll('-p{{pista}}@', '@').replaceAll('{{pista}}', '0'));
  const dir = projeto(semMarcador, 'select 1;', 'select 1;');
  const saida: string[] = [];
  assert.equal(await rodar(['pista', 'abrir', '--projeto', dir, '--para', 'teste'], (t) => saida.push(t)), SAIDA.configuracao);
  assert.match(saida.join('\n'), /não tem o marcador \{\{pista\}\}[^]*INICIAR/);
  assert.deepEqual(reservas(dadosDe(dir)), [], 'nada fica reservado');
});

test('o contexto da pista: as contas e as marcas dela, e os logins, as contas novas e a varredura na pasta dela', () => {
  const dir = projeto();
  const ctx1 = abrirContexto(dir, () => '', {});
  const ctx2 = abrirContexto(dir, () => '', { pista: 2 });
  assert.equal(ctx1.pista, 1);
  assert.equal(ctx1.dirs.sessoes, join(dadosDe(dir), 'sessoes.json'), 'a pista 1 usa as pastas de sempre');
  assert.equal(ctx2.dirs.sessoes, join(pastaDaPista(dadosDe(dir), 2), 'sessoes.json'));
  assert.equal(ctx2.dirs.contasNovas, join(pastaDaPista(dadosDe(dir), 2), 'contas-novas.json'));
  assert.equal(ctx2.dirs.varredura, join(pastaDaPista(dadosDe(dir), 2), 'varredura'));
  assert.equal(ctx2.dirs.achados, ctx1.dirs.achados, 'os achados são um só');
  assert.equal(ctx2.dirs.evidencias, ctx1.dirs.evidencias, 'as evidências são uma só (cada uma diz a pista)');
  assert.equal(ctx2.cenario().contas['dono-a']!.email, 'dono-a-p2@ronda.test');
});

test('o exclusivo é de uma pista: as outras esperam e desistem; a dona passa', async () => {
  const dir = projeto();
  const dados = dadosDe(dir);
  const travas = travasDe(dir);
  pegarExclusivo(dados, travas, 'configuração do Auth', { pista: 2 });
  await esperarExclusivo(dados, 2, { maxMs: 50 });
  await assert.rejects(esperarExclusivo(dados, 3, { maxMs: 100, avisar: () => {} }), ExclusivoOcupado);
  await assert.rejects(esperarExclusivo(dados, 1, { maxMs: 100, avisar: () => {} }), /pista 2/);
  assert.throws(() => pegarExclusivo(dados, travas, 'configuração do Auth', { pista: 3 }), ExclusivoOcupado, 'o mesmo "para" de outra pista não renova');
  assert.equal(soltarExclusivo(dados, travas, { pista: 3 }), undefined, 'a pista 3 não solta o da 2');
  assert.equal(exclusivoAtual(dados)?.pista, 2);

  // O lote da pista 2 com a janela dela à mão: não troca nem solta a janela.
  assert.equal(await comExclusivo(dados, travas, 2, 'req --repetir (pista 2)', async () => exclusivoAtual(dados)?.para), 'configuração do Auth');
  assert.equal(exclusivoAtual(dados)?.para, 'configuração do Auth');
  soltarExclusivo(dados, travas, { pista: 2 });

  // O lote de uma pista com o exclusivo livre: pega enquanto manda e solta no fim.
  const durante = await comExclusivo(dados, travas, 4, 'req --repetir (pista 4)', async () => exclusivoAtual(dados));
  assert.equal(durante?.pista, 4);
  assert.equal(durante?.pid, process.pid, 'a janela do lote morre com o processo');
  assert.equal(exclusivoAtual(dados), undefined);
});

test('o exclusivo de antes das pistas (sem "pista") é da pista 1', async () => {
  const dir = projeto();
  const dados = dadosDe(dir);
  mkdirSync(dados, { recursive: true });
  const agora = Date.now();
  writeFileSync(join(dados, 'exclusivo.json'), JSON.stringify({ para: 'inspeção antiga', desde: new Date(agora).toISOString(), ate: new Date(agora + 600_000).toISOString() }));
  await esperarExclusivo(dados, 1, { maxMs: 50 });
  await assert.rejects(esperarExclusivo(dados, 2, { maxMs: 50, avisar: () => {} }), ExclusivoOcupado);
});

test('entre pistas: a prova da pista 3 refeita na 1 leva os ids, os e-mails e os canários da 1', () => {
  const dir = projeto();
  const pedido = {
    path: '/rest/v1/tarefas?id=eq.aaaa0003-0000-4000-a000-000000000030&org=eq.{{empresa_a}}',
    body: { dono: 'dono-b-p3@ronda.test', titulo: 'CANARIO-RONDA-P3-A-tarefas', nada: '00000000-0000-4000-8000-000000000000' },
  };
  const na1 = pedidoNaPista(rondaDe(dir), 3, 1, pedido);
  assert.equal(na1.path, '/rest/v1/tarefas?id=eq.aaaa0001-0000-4000-a000-000000000030&org=eq.{{empresa_a}}', 'a marca continua marca');
  assert.deepEqual(na1.body, { dono: 'dono-b-p1@ronda.test', titulo: 'CANARIO-RONDA-P1-A-tarefas', nada: '00000000-0000-4000-8000-000000000000' });
  assert.equal(pedidoNaPista(rondaDe(dir), 1, 1, pedido), pedido, 'na mesma pista, fica como está');
  assert.equal(pedidoNaPista(rondaDe(dir), undefined, 1, pedido), pedido, 'a evidência de antes das pistas é da 1');
});

test('o canário de outra pista numa resposta é apontado à parte', () => {
  const dir = projeto();
  const body = JSON.stringify([{ titulo: 'CANARIO-RONDA-P2-A-tarefas' }, { titulo: 'CANARIO-RONDA-P1-A-tarefas' }]);
  assert.deepEqual(canariosDeOutrasPistas(rondaDe(dir), 2, body, [1, 2, 3]), [{ pista: 1, textos: ['CANARIO-RONDA-P1-A-tarefas'] }]);
  assert.deepEqual(canariosDeOutrasPistas(rondaDe(dir), 2, '[]', [1, 2, 3]), []);
});

test('a colisão: o que sumiu das outras pistas entre dois retratos do banco', () => {
  const antes = [{ pista: 1, contas: { tem: 2, de: 2 }, canarios: { tem: 1, de: 1 } }];
  assert.deepEqual(oQueSumiu(antes, antes), []);
  assert.deepEqual(oQueSumiu(antes, [{ pista: 1, contas: { tem: 0, de: 2 }, canarios: { tem: 1, de: 1 } }]), ['pista 1: 2 conta(s) sumiram']);
});

test('o teto da máquina fica entre 1 e 8', () => {
  assert.equal(tetoDaMaquina(1), 1);
  assert.equal(tetoDaMaquina(8), 4);
  assert.equal(tetoDaMaquina(64), 8);
});

test('o painel mostra o que corre agora: a área em inspeção na sua pista e o exclusivo', () => {
  const dir = projeto();
  const dados = dadosDe(dir);
  reservarPista(dados, travasDe(dir), 'inspeção da área tarefas', { areas: ['tarefas'] });
  pegarExclusivo(dados, travasDe(dir), 'projeto inteiro: o Auth', { pista: 1 });
  const s = lerSituacao({ raiz: dir, rondaDir: join(dir, '.ronda'), dadosDir: dados } as never, new Map());
  assert.deepEqual(s.agora?.pistas.map((p) => p.pista), [2]);
  assert.equal(s.agora?.exclusivo?.pista, 1);
});

test('pista esperar: volta quando ao menos uma pista tem o relatório, e sai "ocupado" se o tempo acaba antes', async () => {
  const dir = projeto();
  const dados = dadosDe(dir);
  const ctx = { projeto: { raiz: dir, rondaDir: join(dir, '.ronda'), dadosDir: dados } } as never;
  const saida: string[] = [];
  const out = (t: string): void => void saida.push(t);
  assert.equal(await runPistaEsperar(ctx, {}, out), 0, 'sem pista aberta não há o que esperar');
  reservarPista(dados, travasDe(dir), 'inspeção da área tarefas', { areas: ['tarefas'] });
  reservarPista(dados, travasDe(dir), 'inspeção da área cobranca', { areas: ['cobranca'] });
  let t = 0;
  const relogio = { agora: () => t, dormir: async (ms: number) => void (t += ms), maxMs: 20_000, intervaloMs: 5_000 };
  saida.length = 0;
  assert.equal(await runPistaEsperar(ctx, relogio, out), SAIDA.ocupado, 'nenhuma gravou o relatório');
  assert.match(saida.join('\n'), /Ainda correndo: pista 2.*pista 3/);
  t = 0;
  saida.length = 0;
  const dormirEGravar = async (ms: number): Promise<void> => {
    t += ms;
    if (t >= 10_000) writeFileSync(relatorioDaPista(dados, 3), '# cobranca\n');
  };
  assert.equal(await runPistaEsperar(ctx, { ...relogio, dormir: dormirEGravar }, out), 0);
  assert.equal(t, 10_000, 'volta na primeira volta em que a pista 3 ficou pronta');
  assert.match(saida.join('\n'), /Pronta: pista 3/);
  assert.match(saida.join('\n'), /Ainda correndo: pista 2/);
});
