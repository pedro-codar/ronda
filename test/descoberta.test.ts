import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import {
  candidatasAEmpresa,
  candidatosAVinculo,
  chamadasDoSupabase,
  colunasRestritas,
  enderecoSemSegredo,
  fatosDoConfig,
  lerApp,
  lerEdges,
  lerGit,
  montarBanco,
  montarDescoberta,
  pastaDeAgrupamento,
  resumoDaDescoberta,
  schemasDoBanco,
  usosDoJwt,
  valoresDoCheck,
  type BancoCru,
} from '../src/descoberta.ts';
import { parseToml } from '../src/toml.ts';

const dir = mkdtempSync(join(tmpdir(), 'ronda-descoberta-'));
after(() => rmSync(dir, { recursive: true, force: true }));

// Uma clínica inventada, nas linhas cruas que as consultas do banco devolvem.
const tabela = (nome: string, extra: Record<string, unknown> = {}) => ({
  schema: 'public',
  nome,
  kind: 'r',
  rls: true,
  rls_forcado: false,
  security_invoker: false,
  grants_anon: [],
  grants_authenticated: ['select', 'insert', 'update', 'delete'],
  ...extra,
});
const coluna = (t: string, nome: string, tipo = 'uuid', extra: Record<string, unknown> = {}) => ({
  schema: 'public',
  tabela: t,
  nome,
  tipo,
  obrigatoria: true,
  padrao: null,
  gerada: false,
  valores: null,
  ...extra,
});
const pk = (t: string, ...colunas: string[]) => ({ schema: 'public', tabela: t, nome: `${t}_pkey`, tipo: 'p', definicao: '', colunas });
const fk = (t: string, col: string, ref: string, ao = 'c') => ({
  schema: 'public',
  tabela: t,
  nome: `${t}_${col}_fkey`,
  tipo: 'f',
  definicao: '',
  colunas: [col],
  referencia: ref,
  colunas_ref: ['id'],
  ao_apagar: ao,
});

const cru: BancoCru = {
  schemas: ['public'],
  temPapeis: true,
  tabelas: [
    tabela('clinicas'),
    tabela('vinculos'),
    tabela('pacientes'),
    tabela('consultas'),
    tabela('prontuarios', { rls: false }),
    tabela('feriados'),
    tabela('agenda_do_dia', { kind: 'v', security_invoker: true }),
  ],
  colunas: [
    coluna('clinicas', 'id'),
    coluna('clinicas', 'nome', 'text'),
    coluna('vinculos', 'clinica_id'),
    coluna('vinculos', 'usuario_id'),
    coluna('vinculos', 'papel', 'text'),
    coluna('pacientes', 'id'),
    coluna('pacientes', 'clinica_id'),
    coluna('pacientes', 'nome', 'text'),
    coluna('pacientes', 'situacao', 'situacao_paciente', { valores: ['ativo', 'inativo'] }),
    coluna('consultas', 'id'),
    coluna('consultas', 'paciente_id'),
    coluna('consultas', 'quando', 'timestamp with time zone', { padrao: 'now()' }),
    coluna('prontuarios', 'id', 'bigint', { gerada: true }),
    coluna('prontuarios', 'clinica_id'),
    coluna('prontuarios', 'texto', 'text'),
    coluna('feriados', 'dia', 'date'),
    coluna('agenda_do_dia', 'quando', 'timestamp with time zone', { obrigatoria: false }),
  ],
  restricoes: [
    pk('clinicas', 'id'),
    pk('vinculos', 'clinica_id', 'usuario_id'),
    fk('vinculos', 'clinica_id', 'public.clinicas'),
    fk('vinculos', 'usuario_id', 'auth.users'),
    {
      schema: 'public',
      tabela: 'vinculos',
      nome: 'vinculos_papel_check',
      tipo: 'c',
      definicao: "CHECK ((papel = ANY (ARRAY['dono'::text, 'recepcao'::text, 'medico'::text])))",
      colunas: ['papel'],
    },
    pk('pacientes', 'id'),
    fk('pacientes', 'clinica_id', 'public.clinicas'),
    pk('consultas', 'id'),
    fk('consultas', 'paciente_id', 'public.pacientes'),
    pk('prontuarios', 'id'),
    pk('feriados', 'dia'),
  ],
  policies: [
    {
      schema: 'public',
      tabela: 'pacientes',
      nome: 'pacientes_da_clinica',
      comando: 'SELECT',
      papeis: ['authenticated'],
      permissiva: true,
      using: "(clinica_id = ((auth.jwt() -> 'app_metadata'::text) ->> 'clinica_id'::text)::uuid)",
      with_check: null,
    },
    { schema: 'storage', tabela: 'objects', nome: 'exames_leitura', comando: 'SELECT', papeis: ['authenticated'], permissiva: true, using: 'true', with_check: null },
  ],
  funcoes: [
    {
      schema: 'public',
      nome: 'papel_atual',
      argumentos: '',
      retorno: 'text',
      linguagem: 'sql',
      kind: 'f',
      security_definer: true,
      volatilidade: 's',
      config: ['search_path=""'],
      executa_anon: false,
      executa_authenticated: true,
      corpo: "select auth.jwt() -> 'user_metadata' ->> 'papel'",
    },
    {
      schema: 'public',
      nome: 'longa',
      argumentos: 'p uuid',
      retorno: 'void',
      linguagem: 'plpgsql',
      kind: 'p',
      security_definer: false,
      volatilidade: 'v',
      config: [],
      executa_anon: true,
      executa_authenticated: true,
      corpo: 'x'.repeat(5000),
    },
  ],
  gatilhos: [{ tabela: 'auth.users', nome: 'ao_criar_conta', funcao: 'public.criar_perfil', definicao: 'CREATE TRIGGER ao_criar_conta AFTER INSERT ON auth.users ...' }],
  buckets: [{ id: 'exames', publico: false, limite_bytes: '1048576', tipos_aceitos: ['application/pdf'] }],
  realtime: [{ tabela: 'public.consultas' }],
  agendador: null,
  colunasDoAuth: [
    { tabela: 'users', nome: 'id', tipo: 'uuid', obrigatoria: true, padrao: null, gerada: false },
    { tabela: 'identities', nome: 'provider_id', tipo: 'text', obrigatoria: true, padrao: null, gerada: false },
  ],
  extensoes: [{ nome: 'pgcrypto', schema: 'extensions' }],
};

test('o banco cru vira tabelas com colunas, chaves, checks, grants e policies', () => {
  const b = montarBanco(cru);
  const pacientes = b.tabelas.find((t) => t.nome === 'pacientes')!;
  assert.deepEqual(pacientes.chave_primaria, ['id']);
  assert.deepEqual(pacientes.chaves_estrangeiras, [{ colunas: ['clinica_id'], referencia: 'public.clinicas', colunas_ref: ['id'], ao_apagar: 'cascade' }]);
  assert.deepEqual(pacientes.policies, ['pacientes_da_clinica']);
  assert.deepEqual(pacientes.colunas.find((c) => c.nome === 'situacao')?.valores, ['ativo', 'inativo']);
  assert.equal(b.tabelas.find((t) => t.nome === 'agenda_do_dia')?.tipo, 'view');
  assert.equal(b.tabelas.find((t) => t.nome === 'agenda_do_dia')?.security_invoker, true);
  assert.equal(b.tabelas.find((t) => t.nome === 'prontuarios')?.colunas[0]?.gerada, true);
  const longa = b.funcoes.find((f) => f.nome === 'longa')!;
  assert.equal(longa.tipo, 'procedure');
  assert.equal(longa.corpo_cortado, true);
  assert.equal(longa.corpo.length, 4000);
  assert.deepEqual(b.buckets, [{ id: 'exames', publico: false, limite_bytes: 1048576, tipos_aceitos: ['application/pdf'] }]);
  assert.deepEqual(b.auth.users.map((c) => c.nome), ['id']);
  assert.deepEqual(b.auth.identities.map((c) => c.nome), ['provider_id']);
  assert.deepEqual(b.realtime, ['public.consultas']);
});

test('a empresa candidata é a tabela que mais tabelas apontam, com a evidência', () => {
  const [c, ...outras] = candidatasAEmpresa(montarBanco(cru).tabelas);
  assert.equal(c?.tabela, 'clinicas');
  assert.equal(c?.coluna, 'clinica_id');
  assert.equal(c?.chave, 'id');
  assert.deepEqual(c?.referenciada_por.map((r) => r.tabela).sort(), ['pacientes', 'vinculos']);
  assert.deepEqual(c?.por_cadeia, [{ tabela: 'consultas', caminho: ['consultas', 'pacientes', 'clinicas'] }]);
  assert.deepEqual(c?.coluna_sem_fk, ['prontuarios']);
  assert.deepEqual(c?.sem_ligacao, ['feriados']);
  assert.deepEqual(c?.aponta_para, []);
  // A segunda candidata (pacientes, apontada por uma tabela só) fica atrás.
  assert.equal(outras[0]?.tabela, 'pacientes');
});

test('sem chave estrangeira, não há candidata a empresa', () => {
  assert.deepEqual(candidatasAEmpresa(montarBanco({ ...cru, restricoes: [] }).tabelas), []);
});

test('o vínculo liga o usuário à empresa, e os papéis vêm do CHECK', () => {
  const b = montarBanco(cru);
  const [v] = candidatosAVinculo(b.tabelas, candidatasAEmpresa(b.tabelas)[0]);
  assert.equal(v?.tabela, 'vinculos');
  assert.equal(v?.usuario, 'usuario_id');
  assert.equal(v?.usuario_ref, 'auth.users');
  assert.equal(v?.empresa, 'clinica_id');
  assert.equal(v?.uma_empresa_por_usuario, false);
  assert.deepEqual(v?.colunas_restritas, [{ coluna: 'papel', valores: ['dono', 'recepcao', 'medico'], fonte: 'check vinculos_papel_check' }]);
  assert.deepEqual(candidatosAVinculo(b.tabelas, undefined), []);
});

test('o vínculo também vale por uma tabela de perfis (a chave é o próprio usuário)', () => {
  const comPerfis: BancoCru = {
    ...cru,
    tabelas: [...cru.tabelas, tabela('perfis'), tabela('equipe')],
    colunas: [...cru.colunas, coluna('perfis', 'id'), coluna('equipe', 'perfil_id'), coluna('equipe', 'clinica_id'), coluna('equipe', 'cargo', 'cargo', { valores: ['chefe', 'auxiliar'] })],
    restricoes: [
      ...cru.restricoes,
      pk('perfis', 'id'),
      fk('perfis', 'id', 'auth.users'),
      pk('equipe', 'perfil_id'),
      fk('equipe', 'perfil_id', 'public.perfis'),
      fk('equipe', 'clinica_id', 'public.clinicas'),
    ],
  };
  const b = montarBanco(comPerfis);
  const equipe = candidatosAVinculo(b.tabelas, candidatasAEmpresa(b.tabelas)[0]).find((v) => v.tabela === 'equipe');
  assert.equal(equipe?.usuario_ref, 'public.perfis');
  assert.equal(equipe?.uma_empresa_por_usuario, true);
  assert.deepEqual(equipe?.colunas_restritas[0], { coluna: 'cargo', valores: ['chefe', 'auxiliar'], fonte: 'enum cargo' });
});

test('os valores de um CHECK de lista, e só de lista', () => {
  assert.deepEqual(valoresDoCheck("CHECK ((papel = ANY (ARRAY['dono'::text, 'd''avila'::text])))", 'papel'), ['dono', "d'avila"]);
  assert.deepEqual(valoresDoCheck("CHECK ((tipo IN ('a', 'b')))", 'tipo'), ['a', 'b']);
  assert.equal(valoresDoCheck("CHECK ((papel = ANY (ARRAY['dono'::text])))", 'outra'), undefined);
  assert.equal(valoresDoCheck('CHECK ((valor > 0))', 'valor'), undefined);
  assert.equal(valoresDoCheck("CHECK ((char_length(nome) > 2 AND nome <> 'x'::text))", 'nome'), undefined);
});

test('a coluna que parece papel vem antes das outras de valores fechados', () => {
  const b = montarBanco({
    ...cru,
    colunas: [...cru.colunas, coluna('vinculos', 'estado', 'estado', { valores: ['ativo', 'convidado'] })],
  });
  const v = b.tabelas.find((t) => t.nome === 'vinculos')!;
  assert.deepEqual(colunasRestritas(v).map((c) => c.coluna), ['papel', 'estado']);
});

test('onde as policies e as funções leem o JWT', () => {
  const b = montarBanco(cru);
  assert.deepEqual(usosDoJwt(b.policies, b.funcoes), [
    { objeto: 'public.pacientes: pacientes_da_clinica', tipo: 'policy', campos: ['app_metadata.clinica_id'] },
    { objeto: 'public.papel_atual()', tipo: 'função', campos: ['user_metadata.papel'] },
  ]);
  const claim = usosDoJwt([{ ...b.policies[0]!, using: "(auth.jwt() ->> 'email'::text) = 'x'" }], []);
  assert.deepEqual(claim[0]?.campos, ['jwt.email']);
});

test('o config.toml dá os serviços, os schemas da API, o Auth, os buckets e o verify_jwt', () => {
  const f = fatosDoConfig(
    [
      '[api]',
      'schemas = ["public", "graphql_public", "relatorios"]',
      '[realtime]',
      'enabled = false',
      '[auth]',
      'site_url = "http://127.0.0.1:3000"',
      'additional_redirect_urls = ["http://127.0.0.1:3000/volta"]',
      '[auth.email]',
      'enable_confirmations = true',
      '[auth.hook.custom_access_token]',
      'enabled = true',
      '[auth.external.github]',
      'enabled = false',
      '[storage.buckets.exames]',
      'public = false',
      '[functions.webhook-pagamento]',
      'verify_jwt = false',
    ].join('\n'),
  );
  assert.equal(f.servicos.realtime, false);
  assert.equal(f.servicos.api, true);
  assert.deepEqual(f.schemas, ['public', 'graphql_public', 'relatorios']);
  assert.deepEqual(schemasDoBanco(f.schemas), ['public', 'relatorios']);
  assert.deepEqual(schemasDoBanco(['graphql_public']), ['public']);
  assert.equal(f.auth['email.enable_confirmations'], true);
  assert.deepEqual(f.auth.additional_redirect_urls, ['http://127.0.0.1:3000/volta']);
  assert.deepEqual(f.auth.hooks, ['custom_access_token']);
  assert.deepEqual(f.auth.provedores_externos, []);
  assert.deepEqual(f.buckets, ['exames']);
  assert.deepEqual(f.verifyJwt, { 'webhook-pagamento': false });
});

test('o leitor de toml só lê listas quando pedem, e lista estranha fica de fora', () => {
  assert.equal(parseToml('a = ["x"]\n')['']?.a, undefined);
  assert.deepEqual(parseToml('a = ["x", 2, true]\nb = []\nc = [{ x = 1 }]\n', { listas: true })[''], { a: ['x', 2, true], b: [] });
});

test('as Edges: variáveis (só o nome), hosts de fora, pacotes, tabelas e o verify_jwt', () => {
  const raiz = join(dir, 'edges');
  const fn = join(raiz, 'supabase', 'functions');
  mkdirSync(join(fn, 'enviar-convite'), { recursive: true });
  mkdirSync(join(fn, '_compartilhado'), { recursive: true });
  writeFileSync(
    join(fn, 'enviar-convite', 'index.ts'),
    [
      "import { createClient } from 'npm:@supabase/supabase-js@2';",
      "import { z } from 'https://deno.land/x/zod@v3.22.4/mod.ts';",
      "const chave = Deno.env.get('EMAIL_API_KEY');",
      "const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);",
      "const { data: { user } } = await admin.auth.getUser(token);",
      "await admin.from('pacientes').select('*');",
      "await admin.rpc('registrar_convite', {});",
      "await fetch('https://api.email.exemplo/v1/enviar', { headers: { authorization: chave } });",
      "await fetch('http://127.0.0.1:54321/rest/v1/');",
    ].join('\n'),
  );
  writeFileSync(join(fn, '_compartilhado', 'cors.ts'), "export const cors = { 'Access-Control-Allow-Origin': '*' };");
  const edges = lerEdges(raiz, { 'enviar-convite': false });
  assert.deepEqual(edges.map((e) => [e.nome, e.compartilhada]), [['_compartilhado', true], ['enviar-convite', false]]);
  const e = edges[1]!;
  assert.deepEqual(e.arquivos, ['supabase/functions/enviar-convite/index.ts']);
  assert.deepEqual(e.variaveis, ['EMAIL_API_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_URL']);
  assert.deepEqual(e.hosts, ['api.email.exemplo']);
  assert.deepEqual(e.pacotes, ['@supabase/supabase-js', 'zod']);
  assert.deepEqual(e.tabelas, ['pacientes']);
  assert.deepEqual(e.rpcs, ['registrar_convite']);
  assert.equal(e.usa_chave_de_servico, true);
  assert.equal(e.pergunta_quem_chamou, true);
  assert.equal(e.verify_jwt, false);

  // o serviço de fora que a Edge alcança pelo código compartilhado (import relativo) também conta
  mkdirSync(join(fn, 'avisar'), { recursive: true });
  writeFileSync(join(fn, 'avisar', 'index.ts'), "import { mandar } from '../_compartilhado/sms.ts';\nDeno.serve(() => mandar());\n");
  writeFileSync(join(fn, '_compartilhado', 'sms.ts'), "export const mandar = () => fetch(Deno.env.get('SMS_URL') ?? 'https://api.sms.exemplo/v2/enviar');\n");
  assert.deepEqual(lerEdges(raiz, {}).find((x) => x.nome === 'avisar')!.hosts, ['api.sms.exemplo']);
  assert.equal(edges[0]!.verify_jwt, true);
  assert.deepEqual(lerEdges(join(dir, 'sem-edges'), {}), []);
});

test('as pastas do app que chamam o Supabase, sem node_modules nem build', () => {
  const raiz = join(dir, 'app');
  mkdirSync(join(raiz, 'src', 'telas'), { recursive: true });
  mkdirSync(join(raiz, 'node_modules', 'lib'), { recursive: true });
  mkdirSync(join(raiz, 'dist'), { recursive: true });
  writeFileSync(
    join(raiz, 'src', 'telas', 'Agenda.tsx'),
    [
      "import { supabase } from '../lib/supabase';",
      "const url = import.meta.env.VITE_SUPABASE_URL;",
      "await supabase.from('consultas').select('*').eq('id', 1);",
      "await supabase.rpc('marcar_consulta', {});",
      "await supabase.functions.invoke('enviar-convite');",
      "await supabase.storage.from('exames').upload('a.pdf', arquivo);",
    ].join('\n'),
  );
  writeFileSync(join(raiz, 'src', 'telas', 'Sobre.tsx'), "export const Sobre = () => Array.from('abc');");
  writeFileSync(join(raiz, 'node_modules', 'lib', 'x.js'), "supabase.from('nao_conta')");
  writeFileSync(join(raiz, 'dist', 'x.js'), "supabase.from('nao_conta')");
  const { pastas } = lerApp(raiz);
  assert.deepEqual(pastas, [
    {
      pasta: 'src/telas',
      arquivos: 1,
      exemplos: ['src/telas/Agenda.tsx'],
      tabelas: ['consultas'],
      rpcs: ['marcar_consulta'],
      edges: ['enviar-convite'],
      buckets: ['exames'],
      variaveis: ['VITE_SUPABASE_URL'],
    },
  ]);
  assert.equal(pastaDeAgrupamento('main.ts'), '.');
  assert.equal(pastaDeAgrupamento('src/main.ts'), 'src');
  assert.equal(pastaDeAgrupamento('apps/web/src/x.ts'), 'apps/web');
  assert.deepEqual(chamadasDoSupabase("fetch(`${url}/functions/v1/gerar-pdf`)").edges, ['gerar-pdf']);
});

test('o git: branch atual e padrão, remotos sem senha, tags; sem git, diz que não é repositório', () => {
  const respostas: Record<string, string> = {
    'rev-parse --is-inside-work-tree': 'true\n',
    'branch --show-current': 'trabalho\n',
    'symbolic-ref --short refs/remotes/origin/HEAD': 'origin/principal\n',
    'branch --format=%(refname:short)': 'principal\ntrabalho\n',
    'remote -v': 'origin\thttps://usuario:segredo@git.exemplo/time/app.git (fetch)\norigin\thttps://usuario:segredo@git.exemplo/time/app.git (push)\n',
    'tag --sort=-creatordate': 'v2\nv1\n',
  };
  const g = lerGit(dir, (args) => {
    const r = respostas[args.join(' ')];
    if (r === undefined) throw new Error('sem resposta');
    return r;
  });
  assert.deepEqual(g, {
    repositorio: true,
    branch_atual: 'trabalho',
    branch_padrao: 'principal',
    branches: ['principal', 'trabalho'],
    remotos: [{ nome: 'origin', endereco: 'git.exemplo/time/app.git' }],
    tags: { quantas: 2, ultima: 'v2' },
  });
  assert.deepEqual(lerGit(dir, () => { throw new Error('não é git'); }), { repositorio: false, branches: [], remotos: [], tags: { quantas: 0 } });
  assert.equal(enderecoSemSegredo('git@git.exemplo:time/app.git'), 'git.exemplo:time/app.git');
  assert.equal(enderecoSemSegredo('ssh://git@git.exemplo/time/app.git'), 'git.exemplo/time/app.git');
});

test('a descoberta inteira e o resumo que o comando imprime', () => {
  const raiz = join(dir, 'projeto');
  mkdirSync(join(raiz, 'supabase', 'migrations'), { recursive: true });
  writeFileSync(join(raiz, 'supabase', 'migrations', '20260101000000_inicio.sql'), '');
  writeFileSync(join(raiz, 'supabase', 'migrations', '20260201000000_depois.sql'), '');
  const d = montarDescoberta({
    ronda: 'ronda 0.0.0',
    raiz,
    projectId: 'clinica',
    portas: { api: 1, db: 2, email: 3 },
    configToml: '[studio]\nport = 4\n',
    banco: cru,
    git: { repositorio: false, branches: [], remotos: [], tags: { quantas: 0 } },
    agora: new Date('2026-01-01T00:00:00Z'),
  });
  assert.equal(d.gerada_em, '2026-01-01T00:00:00.000Z');
  assert.deepEqual(d.projeto.portas, { api: 1, db: 2, email: 3, studio: 4 });
  assert.deepEqual(d.projeto.migrations, { pasta: 'supabase/migrations', quantas: 2, primeira: '20260101000000_inicio.sql', ultima: '20260201000000_depois.sql' });
  assert.equal(d.empresa.candidatas[0]?.tabela, 'clinicas');
  assert.equal(d.vinculo.candidatos[0]?.tabela, 'vinculos');
  assert.equal(d.jwt.length, 2);
  assert.deepEqual(d.avisos, []);
  const resumo = resumoDaDescoberta(d, 'descoberta.json').join('\n');
  assert.match(resumo, /Empresa candidata: clinicas \(chave id\); a coluna nas outras tabelas: clinica_id/);
  assert.match(resumo, /chegam a ela por cadeia: consultas → pacientes → clinicas/);
  assert.match(resumo, /papel aceita: dono, recepcao, medico/);
  assert.match(resumo, /Gatilhos no Auth: auth.users → public.criar_perfil/);
  // Só fato: o resumo nunca dá veredito.
  assert.doesNotMatch(resumo, /furo|vaz|insegur|vulner/i);
  const vazio = montarDescoberta({ ...{ ronda: 'r', raiz, portas: { api: 1, db: 2, email: 3 }, configToml: '', git: d.git }, banco: { ...cru, tabelas: [], temPapeis: false } });
  assert.equal(vazio.avisos.length, 2);
});

test('o vínculo de verdade vence as tabelas com quem criou a linha, e o papel de texto livre conta', () => {
  // Um projeto grande: várias tabelas com a empresa e uma coluna "criado_por" que aponta para o perfil do
  // usuário. O vínculo é a que tem o par (usuário, empresa) único e a coluna "papel", mesmo sem CHECK.
  const unico = (t: string, ...colunas: string[]) => ({ schema: 'public', tabela: t, nome: `${t}_${colunas.join('_')}_key`, tipo: 'u', definicao: '', colunas });
  const grande: BancoCru = {
    ...cru,
    tabelas: [...cru.tabelas, tabela('perfis'), tabela('anotacoes'), tabela('membros')],
    colunas: [
      ...cru.colunas,
      coluna('perfis', 'id'),
      coluna('anotacoes', 'id'),
      coluna('anotacoes', 'clinica_id'),
      coluna('anotacoes', 'criado_por'),
      coluna('anotacoes', 'situacao', 'text', { valores: ['aberta', 'fechada'] }),
      coluna('membros', 'id'),
      coluna('membros', 'criado_por'),
      coluna('membros', 'membro_id'),
      coluna('membros', 'clinica_id'),
      coluna('membros', 'papel', 'text'),
    ],
    restricoes: [
      ...cru.restricoes,
      pk('perfis', 'id'),
      fk('perfis', 'id', 'auth.users'),
      pk('anotacoes', 'id'),
      fk('anotacoes', 'clinica_id', 'public.clinicas'),
      fk('anotacoes', 'criado_por', 'public.perfis'),
      pk('membros', 'id'),
      fk('membros', 'criado_por', 'public.perfis'),
      fk('membros', 'membro_id', 'public.perfis'),
      fk('membros', 'clinica_id', 'public.clinicas'),
      unico('membros', 'membro_id', 'clinica_id'),
    ],
  };
  const b = montarBanco(grande);
  const candidatos = candidatosAVinculo(b.tabelas, candidatasAEmpresa(b.tabelas)[0]);
  const membros = candidatos.find((v) => v.tabela === 'membros');
  assert.equal(membros?.usuario, 'membro_id', 'o usuário é o do par único, não quem criou');
  assert.equal(membros?.coluna_papel, 'papel');
  assert.equal(membros?.par_unico, true);
  const anotacoes = candidatos.find((v) => v.tabela === 'anotacoes');
  assert.ok(candidatos.indexOf(membros!) < candidatos.indexOf(anotacoes!), 'a tabela com quem criou fica atrás');
  assert.equal(candidatos.find((v) => v.tabela === 'vinculos')?.coluna_papel, 'papel');
});

test('as pastas do app: um grupo por módulo e nada de outro worktree dentro do projeto', () => {
  assert.equal(pastaDeAgrupamento('src/modules/vendas/telas/Caixa.tsx'), 'src/modules/vendas');
  assert.equal(pastaDeAgrupamento('src/features/agenda/x.ts'), 'src/features/agenda');
  assert.equal(pastaDeAgrupamento('src/modules/x.ts'), 'src/modules');
  const raiz = join(dir, 'app-com-worktree');
  mkdirSync(join(raiz, 'src', 'modules', 'agenda'), { recursive: true });
  mkdirSync(join(raiz, 'copia-de-outra-branch', 'src'), { recursive: true });
  writeFileSync(join(raiz, 'src', 'modules', 'agenda', 'a.ts'), "await supabase.from('consultas').select('*');");
  writeFileSync(join(raiz, 'copia-de-outra-branch', '.git'), 'gitdir: ../.git/worktrees/copia\n');
  writeFileSync(join(raiz, 'copia-de-outra-branch', 'src', 'b.ts'), "await supabase.from('nao_conta').select('*');");
  const { pastas } = lerApp(raiz);
  assert.deepEqual(pastas.map((p) => p.pasta), ['src/modules/agenda']);
});
