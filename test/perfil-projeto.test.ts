import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { RONDA_DIR } from '../src/cli.ts';
import { perfilComOBanco, type NomesDoBanco } from '../src/comandos/perfil.ts';
import { lerCenario, type Cenario } from '../src/perfil.ts';
import {
  AUTOMACAO_PADRAO,
  conferirPerfilCru,
  lerPerfil,
  PerfilInvalido,
  perfilComCenario,
  perfilEmTexto,
  problemasDoPerfilMd,
  type Perfil,
} from '../src/perfil-projeto.ts';
import { ConfigError } from '../src/projeto.ts';

const EXEMPLO = join(RONDA_DIR, 'exemplo', '.ronda');

/** O perfil cru, como sai do JSON: qualquer forma, a conferência é que diz o que vale. */
type Cru = any;

/** Um perfil mínimo de uma clínica inventada. */
const minimo = (): Cru => ({
  empresa: { nome: 'clínica', tabela: 'clinicas', coluna: 'clinica_id', vinculo: { tabela: 'vinculos', usuario: 'usuario_id', empresa: 'clinica_id', papel: 'papel' } },
  papeis: [
    { nome: 'dono', tipo: 'equipe' },
    { nome: 'paciente', tipo: 'externo' },
  ],
  areas: [{ nome: 'agenda', tabelas: ['consultas', 'feriados'] }],
  sem_canario: [{ tabela: 'feriados', motivo: 'comum a todas as clínicas' }],
  no_ar: { fonte: 'branch', ref: 'main' },
});

const problemas = (raw: unknown) => conferirPerfilCru(raw).problemas;

test('o perfil do sistema-exemplo passa, e com o cenário dele também', () => {
  const perfil = lerPerfil(readFileSync(join(EXEMPLO, 'perfil.json'), 'utf8'));
  const cenario = lerCenario(readFileSync(join(EXEMPLO, 'cenario.json'), 'utf8'), EXEMPLO);
  assert.equal(perfil.empresa.tabela, 'organizacoes');
  assert.deepEqual(perfilComCenario(perfil, cenario), []);
  assert.deepEqual(problemasDoPerfilMd(readFileSync(join(EXEMPLO, 'PERFIL.md'), 'utf8')), []);
});

test('o que tem padrão recebe o padrão: automação 2, conserto a partir da main, schema public', () => {
  const { perfil, problemas: p } = conferirPerfilCru(minimo());
  assert.deepEqual(p, []);
  assert.equal(perfil?.automacao, AUTOMACAO_PADRAO);
  assert.equal(perfil?.automacao, 2);
  assert.deepEqual(perfil?.conserto, { base: 'main', prefixo: 'ronda/', migrations: 'supabase/migrations' });
  assert.deepEqual(perfil?.dados, { schemas: ['public'], buckets: [] });
  assert.equal(perfil?.empresa.chave, 'id');
  assert.deepEqual(perfil?.areas[0], { nome: 'agenda', tabelas: ['consultas', 'feriados'], funcoes: [], edges: [], buckets: [], app: [] });
  assert.equal(perfil?.versao, 1);
});

test('o que só o projeto sabe é obrigatório, e todos os problemas vêm de uma vez', () => {
  const p = problemas({});
  assert.equal(p.length, 4);
  assert.match(p[0]!, /falta "empresa"/);
  assert.match(p[1]!, /falta "papeis"/);
  assert.match(p[2]!, /falta "areas"/);
  assert.match(p[3]!, /falta "no_ar"/);
  assert.deepEqual(problemas([]), ['o perfil precisa ser um objeto JSON { ... }.']);
});

test('as mensagens dizem o campo e o que ele precisa ser', () => {
  const casos: Array<[(p: Cru) => void, RegExp]> = [
    [(p) => (p.automacao = 5), /"automacao" é um número de 1 a 4 \(padrão 2\)/],
    [(p) => (p.automacao = '2'), /"automacao" é um número de 1 a 4/],
    [(p) => (p.no_ar = { fonte: 'branch' }), /"no_ar.ref" é a branch que está no ar/],
    [(p) => (p.no_ar = { fonte: 'producao' }), /"no_ar.fonte" é um de: branch, tag, comando, manual, desconhecido/],
    [(p) => (p.no_ar = { fonte: 'manual' }), /"no_ar.nota"/],
    [(p) => (p.papeis[0]!.tipo = 'chefe'), /papeis\[0\]: "tipo" é "equipe"/],
    [(p) => (p.papeis = [{ nome: 'paciente', tipo: 'externo' }]), /pelo menos um papel do tipo "equipe"/],
    [(p) => (p.papeis = [{ nome: 'dono', tipo: 'equipe' }, { nome: 'dono', tipo: 'equipe' }]), /"papeis" tem nome repetido/],
    [(p) => (p.areas[0]!.nome = 'Agenda Geral'), /areas\[0\]: "nome" é minúsculo com hífen/],
    [(p) => (p.areas = [{ nome: 'vazia', tabelas: [] }]), /areas\[0\] \(vazia\) não tem nada/],
    [(p) => (p.areas[0]!.tabelas = ['Consultas;drop']), /areas\[0\].tabelas precisa ser uma lista de nomes de tabela/],
    [(p) => (p.empresa.tabela = ''), /"empresa.tabela" precisa ser um nome de tabela/],
    [(p) => ((p.empresa as Record<string, unknown>).vinculo = undefined), /falta "empresa.vinculo"/],
    [(p) => (p.sem_canario = [{ tabela: 'feriados' } as never]), /sem_canario\[0\] precisa de "tabela" e "motivo"/],
    [(p) => (p.conserto = { base: '..main' }), /"conserto.base" é a branch/],
    [(p) => (p.conserto = { migrations: '../fora' }), /"conserto.migrations" é a pasta das migrations, relativa/],
    [(p) => (p.dados = { schemas: [] }), /"dados.schemas" não pode ser vazio/],
    [(p) => (p.servicos_de_fora = [{ nome: 'e-mail', variaveis: ['chave secreta'] }]), /"no_local" diz o que acontece|nomes de variável/],
    [(p) => (p.origem = { automacao: 'talvez' }), /"origem.automacao" é "pessoa" ou "padrao"/],
    [(p) => (p.tenant = {}), /campo desconhecido "tenant"/],
    [(p) => (p.versao = 2), /"versao" é 1/],
  ];
  for (const [muda, msg] of casos) {
    const p = minimo();
    muda(p);
    assert.match(problemas(p).join('\n'), msg, String(msg));
  }
});

test('sem tabela de vínculo, "vinculo": null vale', () => {
  const p = minimo();
  (p.empresa as Record<string, unknown>).vinculo = null;
  assert.equal(conferirPerfilCru(p).perfil?.empresa.vinculo, null);
});

test('lerPerfil lança PerfilInvalido (uma ConfigError) com a lista', () => {
  assert.throws(() => lerPerfil('{'), (e: unknown) => e instanceof PerfilInvalido && e instanceof ConfigError && /não é JSON válido/.test(e.message));
  try {
    lerPerfil('{}');
    assert.fail('devia lançar');
  } catch (e) {
    assert.ok(e instanceof PerfilInvalido);
    assert.equal(e.problemas.length, 4);
    assert.match(e.message, /perfil.json tem 4 problema\(s\):\n {2}- falta "empresa"/);
  }
});

test('o PERFIL.md existe e tem texto além dos títulos', () => {
  assert.match(problemasDoPerfilMd(undefined)[0]!, /falta PERFIL.md/);
  assert.match(problemasDoPerfilMd('# Perfil\n\n## Regras da casa\n')[0]!, /só tem títulos/);
  assert.deepEqual(problemasDoPerfilMd('# Perfil\n\n## Regras da casa\n\n- nenhuma por enquanto\n'), []);
});

const cenarioDaClinica = (): Cenario => ({
  senha: 'x',
  vitima: 'dono-a',
  contas: {
    'dono-a': { apelido: 'dono-a', email: 'dono-a@ronda.test', lado: 'A', papel: 'dono' },
    'paciente-a': { apelido: 'paciente-a', email: 'paciente-a@ronda.test', lado: 'A', papel: 'paciente' },
    'dono-b': { apelido: 'dono-b', email: 'dono-b@ronda.test', lado: 'B', papel: 'dono' },
    'paciente-b': { apelido: 'paciente-b', email: 'paciente-b@ronda.test', lado: 'B', papel: 'paciente' },
  },
  marcas: { empresa_a: '1', empresa_b: '2', usuario_a: '3', usuario_b: '4', id_de_ninguem: '0' },
  canarios: [{ tabela: 'consultas', filtro: 'id=eq.{{consultas_a}}', texto: 'CANARIO-RONDA-A-consultas', dono: 'dono-a' }],
  sql: { criar: 'cenario/criar.sql', apagar: 'cenario/apagar.sql' },
});

test('perfil e cenário: uma conta de cada papel em cada empresa, canário em cada tabela das áreas, as marcas do catálogo', () => {
  const perfil = conferirPerfilCru(minimo()).perfil!;
  assert.deepEqual(perfilComCenario(perfil, cenarioDaClinica()), []);

  const semPacienteB = cenarioDaClinica();
  delete semPacienteB.contas['paciente-b'];
  assert.deepEqual(perfilComCenario(perfil, semPacienteB), ['falta uma conta do papel "paciente" na empresa B do cenário.']);

  const papelDeFora = cenarioDaClinica();
  papelDeFora.contas['dono-b']!.papel = 'gerente';
  const p1 = perfilComCenario(perfil, papelDeFora).join('\n');
  assert.match(p1, /a conta dono-b tem o papel "gerente", que não está nos papéis do perfil/);
  assert.match(p1, /falta uma conta do papel "dono" na empresa B/);

  const semPapel = cenarioDaClinica();
  delete semPapel.contas['dono-a']!.papel;
  assert.match(perfilComCenario(perfil, semPapel).join('\n'), /a conta dono-a do cenário não diz o "papel"/);

  const semCanario = { ...perfil, sem_canario: [] };
  assert.deepEqual(perfilComCenario(semCanario, cenarioDaClinica()), [
    'a tabela feriados (das áreas) não tem canário no cenário nem está em "sem_canario" com o motivo.',
  ]);

  const dobrado = cenarioDaClinica();
  dobrado.canarios.push({ tabela: 'feriados', filtro: 'dia=eq.2026-01-01', texto: 'x', dono: 'dono-b' });
  const p2 = perfilComCenario(perfil, dobrado).join('\n');
  assert.match(p2, /feriados está em "sem_canario" e tem canário/);
  assert.match(p2, /o canário de feriados tem dono dono-b, que não é da empresa A/);

  const semMarcas = cenarioDaClinica();
  semMarcas.marcas = {};
  assert.match(perfilComCenario(perfil, semMarcas).join('\n'), /não declara as marcas que o catálogo usa: empresa_a, empresa_b, usuario_a, usuario_b, id_de_ninguem/);
});

test('perfil e banco local: o que o perfil cita existe, e toda tabela está numa área', () => {
  const perfil: Perfil = {
    ...conferirPerfilCru(minimo()).perfil!,
    areas: [{ nome: 'agenda', tabelas: ['consultas', 'feriados'], funcoes: ['marcar', 'sumiu'], edges: ['enviar', 'nao-tem'], buckets: ['exames', 'outro'], app: [] }],
  };
  const banco: NomesDoBanco = {
    tabelas: new Map([
      ['public.clinicas', new Set(['id'])],
      ['public.vinculos', new Set(['usuario_id', 'clinica_id'])],
      ['public.consultas', new Set(['id'])],
      ['public.pacientes', new Set(['id'])],
    ]),
    funcoes: new Set(['public.marcar']),
    buckets: new Set(['exames']),
  };
  assert.deepEqual(perfilComOBanco(perfil, banco, (e) => e === 'enviar'), [
    'empresa.vinculo.papel: a tabela vinculos não tem a coluna papel.',
    'área agenda: a tabela feriados não existe no banco local (schemas public).',
    'área agenda: a função sumiu não existe no banco local.',
    'área agenda: a Edge nao-tem não existe em supabase/functions/.',
    'área agenda: o bucket outro não existe no Storage local.',
    'sem_canario: a tabela feriados não existe no banco local (schemas public).',
    'a tabela clinicas do banco não está em nenhuma área: toda tabela e view dos schemas do perfil entra numa área (a que não leva canário vai também para "sem_canario", com o motivo).',
    'a tabela pacientes do banco não está em nenhuma área: toda tabela e view dos schemas do perfil entra numa área (a que não leva canário vai também para "sem_canario", com o motivo).',
    'a tabela vinculos do banco não está em nenhuma área: toda tabela e view dos schemas do perfil entra numa área (a que não leva canário vai também para "sem_canario", com o motivo).',
  ]);
});

test('o perfil em texto, para aprovar, diz o que veio do padrão', () => {
  const p = minimo() as Record<string, unknown>;
  p.origem = { automacao: 'padrao', no_ar: 'pessoa' };
  const texto = perfilEmTexto(conferirPerfilCru(p).perfil!, '# x\n\n- nenhuma por enquanto\n').join('\n');
  assert.match(texto, /Empresa: "clínica" é a tabela clinicas \(chave id\); nas outras tabelas, a coluna clinica_id\./);
  assert.match(texto, /Papéis: dono \(equipe\), paciente \(externo\)\./);
  assert.match(texto, /Automação: nível 2, conserto na branch: .*\(padrão: ninguém respondeu\)\./);
  assert.match(texto, /No ar: a branch main \(resposta da pessoa\)\./);
  assert.match(texto, /Sem canário: feriados \(comum a todas as clínicas\)\./);
  assert.match(texto, /Regras da casa \(PERFIL.md\): 1 linha\(s\)\./);
});

test('a área pode dizer os papéis da equipe que a usam; papel externo, que não existe ou lista vazia são recusados', () => {
  const com = (papeis: unknown) => ({ ...minimo(), areas: [{ nome: 'agenda', tabelas: ['consultas', 'feriados'], papeis }] });
  const ok = conferirPerfilCru(com(['dono']));
  assert.deepEqual(ok.problemas, []);
  assert.deepEqual(ok.perfil?.areas[0]?.papeis, ['dono']);
  assert.match(problemas(com(['paciente'])).join('\n'), /paciente não é papel do tipo "equipe"/);
  assert.match(problemas(com(['gerente'])).join('\n'), /gerente não é papel do tipo "equipe"/);
  assert.match(problemas(com([])).join('\n'), /ponha pelo menos um papel/);
});
