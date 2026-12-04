import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { atacantes, controleDe, deleDe, planoDoItem } from '../src/comandos/varredura.ts';
import { ExclusivoOcupado, exclusivoAtual, pegarExclusivo, soltarExclusivo } from '../src/exclusivo.ts';
import { avaliarTabela, fatos } from '../src/mapa.ts';
import {
  caminhoDeNinguem,
  comMarcas,
  diferente,
  empresasNoCorpo,
  itensNaResposta,
  marcaParaParametro,
  marcasDaA,
  marcasNoCorpo,
  planoDaFuncao,
  planoDaTabela,
  tentouEscrever,
  vereditoCruzado,
  vereditoSemLogin,
  ID_DE_NINGUEM,
} from '../src/varredura.ts';
import { A, B, CONSULTA_A, cenario, descoberta, perfil, tabela } from './fatos-de-teste.ts';

const dir = mkdtempSync(join(tmpdir(), 'ronda-varredura-'));
after(() => rmSync(dir, { recursive: true, force: true }));

test('as marcas da A: canários, o prefixo, os ids <objeto>_a e os e-mails da A; nunca os da B nem o id de ninguém', () => {
  const m = marcasDaA(cenario);
  assert.deepEqual(m.textos, ['CANARIO-RONDA-A-consultas']);
  assert.equal(m.prefixo, 'CANARIO-RONDA-A');
  const nomes = m.valores.map((v) => v.nome);
  assert.ok(nomes.includes('empresa_a') && nomes.includes('consultas_a') && nomes.includes('email_dono_a'));
  assert.ok(!nomes.some((n) => n.endsWith('_b') || n === 'id_de_ninguem' || n === 'email_dono_b'));
});

test('marcasNoCorpo: o eco do que foi no pedido não conta (regra 3), nem o que o atacante tem por direito', () => {
  const m = marcasDaA(cenario);
  const corpo = JSON.stringify([{ id: CONSULTA_A, clinica_id: A, nota: 'CANARIO-RONDA-A-prontuario' }]);
  assert.deepEqual(marcasNoCorpo(corpo, m), ['CANARIO-RONDA-A-prontuario', '{{consultas_a}}', '{{empresa_a}}']);
  assert.deepEqual(marcasNoCorpo(corpo, m, [CONSULTA_A], [A]), ['CANARIO-RONDA-A-prontuario']);
  assert.deepEqual(marcasNoCorpo(JSON.stringify([{ clinica_id: B }]), m), []);
  assert.deepEqual(empresasNoCorpo(JSON.stringify([{ clinica_id: A }, { clinica_id: B }]), perfil, [A]), [B]);
});

test('o pedido da tabela mira na linha da A: pelo canário, pela coluna da empresa, ou a própria empresa', () => {
  const c = planoDaTabela('consultas', ['id', 'clinica_id'], perfil, cenario);
  assert.equal(c.caminho, `/rest/v1/consultas?select=*&id=eq.${CONSULTA_A}&limit=50`);
  assert.equal(c.comMarcas, '/rest/v1/consultas?select=*&id=eq.{{consultas_a}}&limit=50');
  assert.equal(planoDaTabela('pacientes', ['id', 'clinica_id'], perfil, cenario).comMarcas, '/rest/v1/pacientes?select=*&clinica_id=eq.{{empresa_a}}&limit=50');
  assert.equal(planoDaTabela('clinicas', ['id'], perfil, cenario).comMarcas, '/rest/v1/clinicas?select=*&id=eq.{{empresa_a}}');
  assert.equal(planoDaTabela('cidades', ['id', 'nome'], perfil, cenario).comMarcas, '/rest/v1/cidades?select=*&limit=200');
  assert.equal(comMarcas(`/x?a=${A}&b=${B}`, cenario), '/x?a={{empresa_a}}&b={{empresa_b}}');
});

test('o parâmetro uuid recebe a marca pelo nome (e o p_id genérico, pelo nome da função)', () => {
  assert.equal(marcaParaParametro('p_clinica_id', 'qualquer', perfil, cenario), 'empresa_a');
  assert.equal(marcaParaParametro('p_clinica', 'qualquer', perfil, cenario), 'empresa_a');
  assert.equal(marcaParaParametro('p_usuario', 'qualquer', perfil, cenario), 'usuario_a');
  assert.equal(marcaParaParametro('p_consulta_id', 'qualquer', perfil, cenario), 'consultas_a');
  assert.equal(marcaParaParametro('p_id', 'detalhe_da_consulta', perfil, cenario), 'consultas_a');
  assert.equal(marcaParaParametro('p_id', 'apagar_coisa', perfil, cenario), undefined);

  const ok = planoDaFuncao({ nome: 'detalhe', argumentos: 'p_consulta uuid, p_clinicas uuid[]' }, perfil, cenario);
  assert.ok(ok.ok);
  if (ok.ok) {
    assert.equal(ok.pedido.caminho, `/rest/v1/rpc/detalhe?p_consulta=${CONSULTA_A}&p_clinicas={${A}}`);
    assert.deepEqual(ok.pedido.enviados, [CONSULTA_A, A]);
    assert.equal(caminhoDeNinguem(ok.pedido), `/rest/v1/rpc/detalhe?p_consulta=${ID_DE_NINGUEM}&p_clinicas={${ID_DE_NINGUEM}}`);
  }
  const falta = planoDaFuncao({ nome: 'buscar', argumentos: 'p_texto text' }, perfil, cenario);
  assert.ok(!falta.ok && /p_texto text/.test(falta.motivo));
  assert.ok(planoDaFuncao({ nome: 'sem_args', argumentos: '' }, perfil, cenario).ok);
});

test('quem ataca: sem login, toda conta da B e o papel externo da A (que tem a empresa A por direito)', () => {
  assert.deepEqual(atacantes(cenario, perfil), ['sem-login', 'dono-b', 'paciente-a']);
  assert.deepEqual(deleDe('paciente-a', cenario), ['paciente-a@clinica.test', A]);
  assert.deepEqual(deleDe('dono-b', cenario), []);
  const d = descoberta({ tabelas: [tabela('consultas')] });
  const item = avaliarTabela(d.banco.tabelas[0]!, fatos(d, perfil));
  assert.equal(controleDe(item, cenario), 'dono-a');
  const plano = planoDoItem(item, d, perfil, cenario);
  assert.ok(plano?.ok);
});

test('o veredito da leitura cruzada: marca no ataque é candidato; controle sem marca, inconclusivo; escrita, não testado', () => {
  const s = (como: string, marcas: string[], status = 200, body = '[]') => ({ como, status, body, marcas });
  assert.equal(vereditoCruzado(s('dono-a', ['x']), [s('dono-b', ['x'])]).veredito, 'candidato');
  assert.equal(vereditoCruzado(s('dono-a', []), [s('dono-b', ['x'])]).veredito, 'candidato', 'a marca que chegou ao atacante é candidato, diga o controle o que disser');
  assert.equal(vereditoCruzado(s('dono-a', ['x']), [s('dono-b', [])]).veredito, 'protegido');
  assert.equal(vereditoCruzado(s('dono-a', []), [s('dono-b', [])]).veredito, 'inconclusivo');
  assert.equal(vereditoCruzado(s('dono-a', ['x']), [s('dono-b', [])], ['dono-b']).veredito, 'candidato');
  const escreve = s('dono-a', [], 405, '{"code":"25006"}');
  assert.equal(vereditoCruzado(escreve, [s('dono-b', [], 405, '{"code":"25006"}')]).veredito, 'nao-testado');
  assert.ok(tentouEscrever(405, ''));
});

test('o diferencial: estável, com conteúdo, e diferente do id de ninguém', () => {
  const env = [CONSULTA_A];
  const a = { status: 200, body: '{"total": 3}' };
  assert.deepEqual(diferente(env, a, a, { status: 200, body: '{"total": 0}' }), { difere: true, estavel: true });
  assert.equal(diferente(env, a, { status: 200, body: '{"total": 4}' }, { status: 200, body: '{"total": 0}' }).difere, false, 'instável');
  assert.equal(diferente(env, a, a, a).difere, false, 'igual ao de ninguém');
  const eco = { status: 200, body: `{"id":"${CONSULTA_A}"}` };
  assert.equal(diferente(env, eco, eco, { status: 200, body: `{"id":"${ID_DE_NINGUEM}"}` }).difere, false, 'eco do id não conta');
  assert.equal(itensNaResposta('{"error":"negado"}'), 0);
  assert.equal(itensNaResposta('false'), 0);
  assert.equal(itensNaResposta('[{"a":1},{"a":2}]'), 2);
});

test('o veredito sem login: empresa ou marca é candidato; linhas sem empresa, exposto; aberto e vazio, aberto', () => {
  assert.equal(vereditoSemLogin({ tipo: 'tabela', risco: 1 }, 200, '[{"clinica_id":"x"}]', ['x'], []), 'candidato');
  assert.equal(vereditoSemLogin({ tipo: 'tabela', risco: 3 }, 200, '[{"nome":"cidade"}]', [], []), 'exposto');
  assert.equal(vereditoSemLogin({ tipo: 'tabela', risco: 1 }, 200, '[]', [], []), 'aberto');
  assert.equal(vereditoSemLogin({ tipo: 'tabela', risco: 3 }, 401, '{}', [], []), 'fechado');
  assert.equal(vereditoSemLogin({ tipo: 'função', risco: 1 }, 200, '{"total":2}', [], [], true), 'candidato');
});

test('o exclusivo: o mesmo "para" renova, outro é recusado, soltar libera, o vencido não conta', () => {
  const dados = join(dir, 'dados');
  const travas = join(dir, 'travas');
  const ex = pegarExclusivo(dados, travas, 'inspeção da agenda');
  assert.equal(exclusivoAtual(dados)?.para, 'inspeção da agenda');
  assert.equal(pegarExclusivo(dados, travas, 'inspeção da agenda').desde, ex.desde);
  assert.throws(() => pegarExclusivo(dados, travas, 'outra'), ExclusivoOcupado);
  assert.equal(soltarExclusivo(dados, travas)?.para, 'inspeção da agenda');
  assert.equal(exclusivoAtual(dados), undefined);
  pegarExclusivo(dados, travas, 'curta', { minutos: 1, agora: new Date(Date.now() - 2 * 60_000) });
  assert.equal(exclusivoAtual(dados), undefined, 'venceu');
  assert.doesNotThrow(() => pegarExclusivo(dados, travas, 'nova'));
});

test('a área que diz os papéis que a usam: a equipe da A de outro papel também ataca, a vítima nunca', () => {
  assert.deepEqual(atacantes(cenario, perfil, { papeis: ['dono'] }), ['sem-login', 'dono-b', 'paciente-a', 'recepcao-a']);
  assert.deepEqual(atacantes(cenario, perfil, { papeis: ['dono', 'recepcao'] }), ['sem-login', 'dono-b', 'paciente-a']);
  assert.deepEqual(atacantes(cenario, perfil, { papeis: ['recepcao'] }), ['sem-login', 'dono-b', 'paciente-a']);
  assert.deepEqual(atacantes(cenario, perfil, {}), ['sem-login', 'dono-b', 'paciente-a']);
});
