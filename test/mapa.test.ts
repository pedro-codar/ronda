import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { classesDoCatalogo } from '../src/catalogo.ts';
import { RONDA_DIR } from '../src/cli.ts';
import {
  avaliarFuncao,
  avaliarTabela,
  classesDoProjeto,
  corpoEscreve,
  fatos,
  funcoesQueOlhamQuemChama,
  mapaDaArea,
  mapaDoProjeto,
  mapaEmTexto,
  olhaPapel,
  parametros,
  parametrosDeId,
} from '../src/mapa.ts';
import { col, descoberta, funcao, perfil, policy, tabela } from './fatos-de-teste.ts';

test('parametros lê a assinatura do Postgres, com VARIADIC e tipo com vírgula', () => {
  assert.deepEqual(parametros(''), []);
  assert.deepEqual(parametros('p_id uuid, p_valor numeric(10,2), VARIADIC p_papeis text[]'), [
    { nome: 'p_id', tipo: 'uuid' },
    { nome: 'p_valor', tipo: 'numeric(10,2)' },
    { nome: 'p_papeis', tipo: 'text[]' },
  ]);
  assert.deepEqual(parametrosDeId({ argumentos: 'p_clinica uuid, p_texto text, p_pacientes_ids integer[]' }), ['p_clinica uuid', 'p_pacientes_ids integer[]']);
});

test('quem olha quem chama: a sessão direto ou por uma função de apoio, em até três níveis', () => {
  const fs = [
    funcao('a', { corpo: 'select auth.uid()' }),
    funcao('b', { corpo: 'select a()' }),
    funcao('c', { corpo: 'select b()' }),
    funcao('d', { corpo: 'select 1' }),
  ];
  assert.deepEqual([...funcoesQueOlhamQuemChama(fs)].sort(), ['a', 'b', 'c']);
  assert.equal(corpoEscreve('-- insert into x\nselect 1'), false);
  assert.equal(corpoEscreve('update public.consultas c set status = 1 where id = p_id'), true);
  assert.equal(olhaPapel("tem_papel(clinica_id, 'dono')", perfil), true);
  assert.equal(olhaPapel('clinica_id in (select minhas_clinicas())', perfil), false);
});

test('tabela sem RLS com grant para o anon é risco 1; com RLS e policy da empresa, risco 3', () => {
  const aberta = tabela('consultas', { rls: false, grants: { anon: ['select'], authenticated: ['select'] } });
  const d = descoberta({ tabelas: [aberta] });
  const i = avaliarTabela(aberta, fatos(d, perfil));
  assert.equal(i.risco, 1);
  assert.match(i.motivos.join(' '), /sem RLS/);
  assert.ok(i.classes.includes('sem-autenticacao'));

  const fechada = tabela('consultas');
  const d2 = descoberta({ tabelas: [fechada], policies: [policy('consultas', 'da_clinica')] });
  const j = avaliarTabela(fechada, fatos(d2, perfil));
  assert.equal(j.risco, 3);
  assert.ok(!j.sinais.some((s) => /não olha quem chama/.test(s)), 'a policy chama a função que lê auth.uid()');
});

test('os sinais da tabela: policy true, sem empresa, escrita sem papel, colunas de negócio e autoria, FK cruzada', () => {
  const t = tabela('consultas', {
    colunas: [col('id'), col('clinica_id'), col('paciente_id'), col('valor', 'numeric'), col('criado_por'), col('telefone', 'text')],
    chaves_estrangeiras: [{ colunas: ['paciente_id'], referencia: 'public.pacientes', colunas_ref: ['id'], ao_apagar: 'cascade' }],
  });
  const pacientes = tabela('pacientes');
  const d = descoberta({
    tabelas: [t, pacientes],
    policies: [policy('consultas', 'le_tudo', { comando: 'SELECT', using: 'true' }), policy('consultas', 'grava', { comando: 'UPDATE' })],
    realtime: ['public.consultas'],
  });
  const i = avaliarTabela(t, fatos(d, perfil));
  const sinais = i.sinais.join('\n');
  assert.equal(i.risco, 2, 'USING true numa tabela de empresa: qualquer conta logada lê tudo');
  assert.match(sinais, /USING\/WITH CHECK true/);
  assert.match(sinais, /paciente_id → pacientes/);
  assert.match(sinais, /colunas de negócio: valor/);
  assert.match(sinais, /colunas de autoria: criado_por/);
  assert.match(sinais, /restritas: telefone/);
  assert.match(sinais, /Realtime/);
  for (const c of ['valor-de-negocio-do-cliente', 'autoria-forjada', 'papel-so-na-tela', 'usuario-externo-como-equipe', 'realtime-sem-autorizacao']) assert.ok(i.classes.includes(c), c);

  const sem = tabela('notas', { colunas: [col('id'), col('texto', 'text')] });
  const d2 = descoberta({ tabelas: [sem], policies: [policy('notas', 'logado', { using: "auth.role() = 'authenticated'" })] });
  assert.match(avaliarTabela(sem, fatos(d2, perfil)).sinais.join('\n'), /não diz de qual clínica é a linha/);
});

test('função: definer que recebe id é risco 2; o anon executa, risco 1; de gatilho, fora da API', () => {
  const d = descoberta();
  const f = fatos(d, perfil);
  const guarda = avaliarFuncao(funcao('resumo', { argumentos: 'p_clinica uuid', security_definer: true, corpo: 'select count(*) from consultas where clinica_id = p_clinica' }), f);
  assert.equal(guarda.risco, 2);
  assert.ok(guarda.classes.includes('definer-sem-guarda'));
  assert.match(guarda.sinais.join(' '), /não olha quem chama/);
  assert.match(guarda.sinais.join(' '), /search_path/);

  const anon = avaliarFuncao(funcao('existe', { argumentos: 'p_email text', security_definer: true, executa: { anon: true, authenticated: true } }), f);
  assert.equal(anon.risco, 1);
  assert.ok(anon.classes.includes('enumeracao-de-contas'));

  const gat = avaliarFuncao(funcao('novo_usuario', { retorno: 'trigger', security_definer: true, corpo: "new.raw_user_meta_data->>'clinica_id'" }), {
    ...f,
    d: descoberta({ gatilhos: [{ tabela: 'auth.users', nome: 'ao_cadastrar', funcao: 'public.novo_usuario', definicao: '' }] }),
  });
  assert.equal(gat.tipo, 'gatilho');
  assert.equal(gat.risco, 'fora');
  assert.ok(gat.classes.includes('metadados-do-usuario'));

  const fora = avaliarFuncao(funcao('interna', { executa: { anon: false, authenticated: false } }), f);
  assert.equal(fora.risco, 'fora');
});

test('o mapa da área junta o perfil, o app e as funções que tocam nas tabelas; aponta o que falta', () => {
  const d = descoberta({
    tabelas: [tabela('consultas'), tabela('pacientes'), tabela('faturas')],
    policies: [policy('consultas', 'da_clinica'), policy('pacientes', 'da_clinica'), policy('faturas', 'da_clinica')],
    funcoes: [funcao('marcar', { argumentos: 'p_consulta uuid', corpo: 'update public.consultas set status = 1 where id = p_consulta' })],
    app: [{ pasta: 'src/agenda', arquivos: 3, exemplos: [], tabelas: ['pacientes'], rpcs: [], edges: [], buckets: [], variaveis: [] }],
  });
  const m = mapaDaArea(perfil.areas[0]!, d, perfil);
  const nomes = m.itens.map((i) => i.nome);
  assert.ok(nomes.includes('consultas'));
  assert.ok(nomes.includes('pacientes'), 'entra pelo app');
  assert.ok(nomes.includes('marcar(p_consulta uuid)'), 'toca em consultas');
  assert.ok(!nomes.includes('faturas'));
  assert.deepEqual(m.faltando, ['função resumo_da_clinica']);
  assert.match(mapaEmTexto(m).join('\n'), /AVISO: o perfil cita e a descoberta não tem/);

  const p = mapaDoProjeto(d, perfil);
  // O que nenhuma área cobre: a tabela de fora e a função de apoio (que authenticated executa).
  assert.deepEqual(p.sem_area.map((i) => i.nome).sort(), ['faturas', 'minhas_clinicas()']);
  assert.ok(p.sem_area.every((i) => i.de_onde.includes('nenhuma área')));
});

test('as classes do projeto inteiro saem dos fatos (Auth, segredo no app, Realtime)', () => {
  const d = descoberta({
    auth: { 'email.enable_confirmations': false },
    realtime: ['public.consultas'],
    app: [{ pasta: 'web', arquivos: 1, exemplos: [], tabelas: [], rpcs: [], edges: [], buckets: [], variaveis: ['SUPABASE_SERVICE_ROLE_KEY'] }],
  });
  const c = classesDoProjeto(d, perfil);
  const de = (classe: string) => c.find((x) => x.classe === classe)?.fatos.join('\n') ?? '';
  assert.match(de('email-sem-confirmacao'), /enable_confirmations = false/);
  assert.match(de('segredo-no-navegador'), /web lê SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(de('realtime-sem-autorizacao'), /public\.consultas/);
});

test('toda classe que o mapa sugere existe no catálogo', async () => {
  const { readFileSync } = await import('node:fs');
  const fonte = readFileSync(join(RONDA_DIR, 'src', 'mapa.ts'), 'utf8');
  const citadas = new Set([...fonte.matchAll(/(?:classes\.add|add)\('([a-z0-9-]+)'/g), ...fonte.matchAll(/classes: \['([a-z0-9-]+)'\]/g), ...fonte.matchAll(/new Set<string>\(\[([^\]]+)\]\)/g)].flatMap((m) => m[1]!.split(',').map((x) => x.trim().replace(/'/g, ''))));
  const catalogo = new Set(classesDoCatalogo(join(RONDA_DIR, 'catalogo')));
  const fora = [...citadas].filter((c) => c && !catalogo.has(c));
  assert.deepEqual(fora, []);
  assert.ok(citadas.size >= 15, `o mapa sugere ${citadas.size} classes`);
});
