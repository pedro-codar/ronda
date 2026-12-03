// Fatos de teste para o mapa e a varredura: uma clínica inventada, já no formato da descoberta.
import type { Descoberta, Funcao, Policy, Tabela } from '../src/descoberta.ts';
import type { Perfil } from '../src/perfil-projeto.ts';
import type { Cenario } from '../src/perfil.ts';

export const col = (nome: string, tipo = 'uuid') => ({ nome, tipo, obrigatoria: false, padrao: null, gerada: false });

export function tabela(nome: string, extra: Partial<Tabela> = {}): Tabela {
  return {
    nome,
    schema: 'public',
    tipo: 'tabela',
    rls: true,
    rls_forcado: false,
    colunas: [col('id'), col('clinica_id'), col('nome', 'text')],
    chave_primaria: ['id'],
    chaves_estrangeiras: [],
    unicos: [],
    checks: [],
    grants: { anon: [], authenticated: ['select', 'insert', 'update', 'delete'] },
    policies: [],
    ...extra,
  };
}

export function policy(tab: string, nome: string, extra: Partial<Policy> = {}): Policy {
  return { schema: 'public', tabela: tab, nome, comando: 'ALL', papeis: ['authenticated'], permissiva: true, using: 'clinica_id in (select minhas_clinicas())', with_check: null, ...extra };
}

export function funcao(nome: string, extra: Partial<Funcao> = {}): Funcao {
  return {
    nome,
    schema: 'public',
    argumentos: '',
    retorno: 'jsonb',
    linguagem: 'plpgsql',
    tipo: 'função',
    security_definer: false,
    volatilidade: 'stable',
    config: [],
    executa: { anon: false, authenticated: true },
    corpo: 'select 1',
    corpo_cortado: false,
    ...extra,
  };
}

export function descoberta(extra: { tabelas?: Tabela[]; policies?: Policy[]; funcoes?: Funcao[]; edges?: Descoberta['edges']; app?: Descoberta['app']; realtime?: string[]; gatilhos?: Descoberta['banco']['gatilhos']; buckets?: Descoberta['banco']['buckets']; auth?: Descoberta['projeto']['auth'] } = {}): Descoberta {
  return {
    ronda: 'ronda teste',
    gerada_em: '2026-12-03T00:00:00.000Z',
    projeto: { raiz: '/x', portas: { api: 1, db: 2, email: 3 }, servicos: {}, schemas_da_api: ['public'], auth: extra.auth ?? {}, buckets_no_config: [], migrations: { pasta: 'supabase/migrations', quantas: 1 }, seed: false },
    git: { repositorio: false, branches: [], remotos: [], tags: { quantas: 0 } },
    banco: {
      schemas: ['public'],
      tabelas: extra.tabelas ?? [],
      policies: extra.policies ?? [],
      funcoes: [
        funcao('minhas_clinicas', { retorno: 'SETOF uuid', security_definer: true, config: ['search_path=""'], corpo: 'select v.clinica_id from public.vinculos v where v.usuario_id = (select auth.uid())' }),
        ...(extra.funcoes ?? []),
      ],
      gatilhos: extra.gatilhos ?? [],
      buckets: extra.buckets ?? [],
      realtime: extra.realtime ?? [],
      agendador: null,
      auth: { users: [], identities: [] },
      extensoes: [],
    },
    empresa: { candidatas: [] },
    vinculo: { candidatos: [] },
    jwt: [],
    edges: extra.edges ?? [],
    app: extra.app ?? [],
    avisos: [],
  };
}

export const perfil: Perfil = {
  versao: 1,
  empresa: { nome: 'clínica', tabela: 'clinicas', chave: 'id', coluna: 'clinica_id', vinculo: { tabela: 'vinculos', usuario: 'usuario_id', empresa: 'clinica_id', papel: 'papel' } },
  papeis: [
    { nome: 'dono', tipo: 'equipe' },
    { nome: 'recepcao', tipo: 'equipe' },
    { nome: 'paciente', tipo: 'externo' },
  ],
  areas: [{ nome: 'agenda', tabelas: ['consultas'], funcoes: ['resumo_da_clinica'], edges: [], buckets: [], app: ['src/agenda'] }],
  sem_canario: [],
  no_ar: { fonte: 'branch', ref: 'main' },
  laboratorio: { usar: false, deslocamento: 1000 },
  automacao: 2,
  conserto: { base: 'main', prefixo: 'ronda/', migrations: 'supabase/migrations' },
  dados: { schemas: ['public'], buckets: [] },
  servicos_de_fora: [],
  origem: {},
};

export const A = 'aaaa0000-0000-4000-a000-000000000010';
export const B = 'bbbb0000-0000-4000-b000-000000000010';
export const CONSULTA_A = 'aaaa0000-0000-4000-a000-000000000020';

export const cenario: Cenario = {
  senha: 'x',
  vitima: 'dono-a',
  contas: {
    'dono-a': { apelido: 'dono-a', email: 'dono-a@clinica.test', lado: 'A', papel: 'dono' },
    'recepcao-a': { apelido: 'recepcao-a', email: 'recepcao-a@clinica.test', lado: 'A', papel: 'recepcao' },
    'paciente-a': { apelido: 'paciente-a', email: 'paciente-a@clinica.test', lado: 'A', papel: 'paciente' },
    'dono-b': { apelido: 'dono-b', email: 'dono-b@clinica.test', lado: 'B', papel: 'dono' },
  },
  marcas: {
    empresa_a: A,
    empresa_b: B,
    usuario_a: 'aaaa0000-0000-4000-a000-000000000001',
    usuario_b: 'bbbb0000-0000-4000-b000-000000000001',
    consultas_a: CONSULTA_A,
    consultas_b: 'bbbb0000-0000-4000-b000-000000000020',
    id_de_ninguem: '00000000-0000-4000-8000-000000000000',
    canario_a: 'CANARIO-RONDA-A',
  },
  canarios: [{ tabela: 'consultas', filtro: 'id=eq.{{consultas_a}}', texto: 'CANARIO-RONDA-A-consultas', dono: 'dono-a' }],
  sql: { criar: 'cenario/criar.sql', apagar: 'cenario/apagar.sql' },
};
