// O perfil do projeto: `<projeto>/.ronda/perfil.json` (o que o motor e o Claude leem) e `.ronda/PERFIL.md` (as
// regras da casa, em texto). Quem escreve é o `iniciar` (skills/ronda/INICIAR.md), a partir do `descobrir` e de
// poucas perguntas à pessoa; o código só confere a forma e a coerência com o cenário (`cenario.json`, que
// continua sendo o contrato do cenário).
//
// Exemplo:
//   {
//     "versao": 1,
//     "empresa": { "nome": "clínica", "tabela": "clinicas", "chave": "id", "coluna": "clinica_id",
//                  "vinculo": { "tabela": "vinculos", "usuario": "usuario_id", "empresa": "clinica_id", "papel": "papel" } },
//     "papeis": [ { "nome": "dono", "tipo": "equipe" }, { "nome": "recepcao", "tipo": "equipe" }, { "nome": "paciente", "tipo": "externo" } ],
//     "areas": [ { "nome": "agenda", "tabelas": ["consultas"], "funcoes": [], "edges": [], "buckets": [], "app": ["src/agenda"] } ],
//     "sem_canario": [ { "tabela": "feriados", "motivo": "tabela comum a todas as clínicas" } ],
//     "no_ar": { "fonte": "branch", "ref": "main" },
//     "laboratorio": { "usar": true, "deslocamento": 1000 },
//     "automacao": 2,
//     "pistas": 4,
//     "agenda": { "via": "sistema", "intervalo": 60 },
//     "conserto": { "base": "main", "prefixo": "ronda/", "migrations": "supabase/migrations" },
//     "dados": { "schemas": ["public"], "buckets": ["exames"] },
//     "servicos_de_fora": [ { "nome": "e-mail", "edges": ["enviar-convite"], "hosts": ["api.email.exemplo"], "variaveis": ["EMAIL_API_KEY"], "no_local": "chama de verdade" },
//                           { "nome": "mapa", "edges": ["rota"], "hosts": [], "variaveis": ["MAPA_KEY"], "no_local": "chave de teste", "teste": "a chave do local é a de teste do provedor" } ],
//     "origem": { "automacao": "padrao", "conserto": "padrao", "no_ar": "pessoa" }
//   }
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Cenario } from './perfil.ts';
import { ConfigError, type Projeto } from './projeto.ts';

export const PERFIL_JSON = 'perfil.json';
export const PERFIL_MD = 'PERFIL.md';
export const VERSAO_DO_PERFIL = 1;

/** Os níveis de automação. O padrão é o 2. */
export const NIVEIS_DE_AUTOMACAO: Record<number, string> = {
  1: 'só relatório: inspeciona quando a pessoa pede e entrega o relatório com o conserto proposto; não toca no código',
  2: 'conserto na branch: inspeciona quando a pessoa pede, aplica o conserto numa branch local e prova que fechou; a pessoa revisa e sobe',
  3: 'PR pronta: como o 2, e sobe a branch e abre a PR (rascunho) contra a base do conserto; nunca mescla',
  4: 'rodada sozinha: roda pela agenda, sem ninguém pedir, e entrega como o 3; nunca mescla',
};
export const AUTOMACAO_PADRAO = 2;
/** Quantas pistas a inspeção do projeto inteiro abre por padrão. */
export const PISTAS_PADRAO = 4;

/**
 * Onde a agenda do nível 4 roda, na ordem de preferência: a tarefa agendada do app Claude (local), o `/loop`
 * numa sessão aberta e, por último, o agendador do sistema. Agenda na nuvem não serve: a rodada precisa do
 * Supabase local.
 */
export const VIAS_DA_AGENDA = ['app', 'loop', 'sistema'] as const;
export type ViaDaAgenda = (typeof VIAS_DA_AGENDA)[number];
export const INTERVALO_PADRAO = 60;
export const INTERVALO_MIN = 15;
export const INTERVALO_MAX = 7 * 24 * 60;

export const TIPOS_DE_PAPEL = ['equipe', 'externo'] as const;
export type TipoDePapel = (typeof TIPOS_DE_PAPEL)[number];
export const FONTES_DO_NO_AR = ['branch', 'tag', 'comando', 'manual', 'desconhecido'] as const;
export type FonteDoNoAr = (typeof FONTES_DO_NO_AR)[number];
export const ORIGENS = ['pessoa', 'padrao'] as const;

/**
 * Quanto as portas do laboratório andam em relação às do Supabase de desenvolvimento (do config.toml). Com o
 * padrão, o projeto na 54321 ganha o laboratório na 55321.
 */
export const DESLOCAMENTO_PADRAO = 1000;
export const PROJECT_ID = /^[A-Za-z0-9_.-]{1,63}$/;

/** As marcas que o catálogo e o juiz usam: todo cenário de projeto com perfil as declara. */
export const MARCAS_DO_CATALOGO = ['empresa_a', 'empresa_b', 'usuario_a', 'usuario_b', 'id_de_ninguem'] as const;

export interface Papel {
  /** O valor como está no banco (ex.: o que a coluna de papel do vínculo guarda). */
  nome: string;
  /** equipe: trabalha na empresa; externo: usuário de fora (cliente da empresa, paciente, aluno). */
  tipo: TipoDePapel;
  descricao?: string;
}

export interface Area {
  /** O nome que o `req --area` e o `fechar --area` usam. */
  nome: string;
  descricao?: string;
  tabelas: string[];
  funcoes: string[];
  edges: string[];
  buckets: string[];
  /** Pastas ou arquivos do app que mexem nesta área. */
  app: string[];
  /**
   * Os papéis da equipe que usam esta área (o menu, a rota, a permissão do app dizem). Sem a lista, toda a
   * equipe usa. Com ela, a conta da empresa A de um papel de equipe que não está aqui ataca a área na
   * varredura, como a de papel externo: quem não tem a tela e lê o dado pela API é candidato a furo.
   */
  papeis?: string[];
}

export interface Perfil {
  versao: number;
  empresa: {
    /** Como o projeto chama a empresa (clínica, escola, loja, organização). */
    nome: string;
    tabela: string;
    chave: string;
    /** A coluna que diz de qual empresa é a linha, nas outras tabelas. */
    coluna: string;
    /** Onde o usuário é ligado à empresa (e com qual papel). Sem tabela de vínculo: null. */
    vinculo: { tabela: string; usuario: string; empresa: string; papel?: string } | null;
  };
  papeis: Papel[];
  areas: Area[];
  sem_canario: Array<{ tabela: string; motivo: string }>;
  /**
   * Como saber qual commit está no ar: a ponta de uma branch, a tag mais nova de um padrão, a primeira linha que
   * um comando local escreve (um commit, uma tag ou uma branch), ou a pessoa diz (manual: `lab subir --commit`).
   */
  no_ar: { fonte: FonteDoNoAr; ref?: string; comando?: string; nota?: string };
  /**
   * O laboratório do ar: um 2º Supabase local com o código do commit que está no ar (nunca os dados do ar), em
   * portas próprias (as do config.toml + deslocamento) e com project_id próprio. Perfil antigo, sem o campo:
   * não usa.
   */
  laboratorio: { usar: boolean; deslocamento: number; project_id?: string };
  automacao: 1 | 2 | 3 | 4;
  /**
   * Quantas pistas a inspeção do projeto inteiro abre por padrão (src/pista.ts): quantas áreas correm ao mesmo
   * tempo, cada uma com o seu cenário. O teto é o da máquina (o `pista lista` diz). Perfil antigo: o padrão.
   */
  pistas: number;
  /** A agenda da rodada automática (nível 4): onde roda e de quantos em quantos minutos. */
  agenda?: { via: ViaDaAgenda; intervalo: number };
  conserto: { base: string; prefixo: string; migrations: string };
  dados: { schemas: string[]; buckets: string[] };
  /**
   * Os serviços de fora que as Edges (ou o banco) chamam. `teste`: por que o serviço é de teste no local (a chave
   * de teste do provedor, um host local falso); com ele, o lote do `req` passa sem a aprovação do dia.
   */
  servicos_de_fora: Array<{ nome: string; edges: string[]; hosts: string[]; variaveis: string[]; no_local: string; teste?: string }>;
  origem: Record<string, 'pessoa' | 'padrao'>;
}

/** O perfil não passou na conferência: a lista inteira de problemas, para corrigir de uma vez. */
export class PerfilInvalido extends ConfigError {
  readonly problemas: string[];
  constructor(problemas: string[], arquivo = PERFIL_JSON) {
    super(`${arquivo} tem ${problemas.length} problema(s):\n${problemas.map((p) => `  - ${p}`).join('\n')}`);
    this.problemas = problemas;
  }
}

const IDENT = /^[a-z_][a-z0-9_]*$/;
const NOME_DE_AREA = /^[a-z][a-z0-9-]*$/;
const NOME_DE_EDGE = /^[A-Za-z0-9_-]+$/;
const NOME_DE_PAPEL = /^[^\s].{0,62}$/;
const BRANCH = /^(?!-)(?!.*\.\.)[A-Za-z0-9._/-]+$/;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const texto = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

/**
 * Confere o perfil cru e devolve o perfil com os padrões, ou a lista de todos os problemas. Campo que falta e
 * tem padrão (automação, conserto, dados) recebe o padrão; campo que só o projeto sabe (empresa, papéis,
 * áreas) é obrigatório.
 */
export function conferirPerfilCru(raw: unknown): { perfil?: Perfil; problemas: string[] } {
  const problemas: string[] = [];
  const p = (msg: string) => problemas.push(msg);
  if (!isObj(raw)) return { problemas: ['o perfil precisa ser um objeto JSON { ... }.'] };

  if (raw.versao !== undefined && raw.versao !== VERSAO_DO_PERFIL) p(`"versao" é ${VERSAO_DO_PERFIL} (este Ronda só lê a versão ${VERSAO_DO_PERFIL}).`);

  // empresa
  let empresa: Perfil['empresa'] | undefined;
  const e = raw.empresa;
  if (!isObj(e)) {
    p('falta "empresa": { "nome", "tabela", "chave", "coluna", "vinculo" } (a tabela raiz dos dados de cada cliente).');
  } else {
    const antes = problemas.length;
    if (!texto(e.nome)) p('"empresa.nome": como o projeto chama a empresa (ex.: "clínica", "escola", "organização").');
    for (const campo of ['tabela', 'coluna'] as const) {
      if (!texto(e[campo]) || !IDENT.test(e[campo])) p(`"empresa.${campo}" precisa ser um nome de ${campo === 'tabela' ? 'tabela' : 'coluna'} (minúsculo, com sublinhado).`);
    }
    if (e.chave !== undefined && (!texto(e.chave) || !IDENT.test(e.chave))) p('"empresa.chave" é a coluna da chave primária da tabela da empresa (padrão "id").');
    let vinculo: Perfil['empresa']['vinculo'] = null;
    if (e.vinculo === undefined) {
      p('falta "empresa.vinculo": { "tabela", "usuario", "empresa", "papel" }, ou null quando o projeto não tem tabela que liga usuário e empresa.');
    } else if (e.vinculo !== null) {
      const v = e.vinculo;
      if (!isObj(v)) {
        p('"empresa.vinculo" precisa ser um objeto { "tabela", "usuario", "empresa", "papel" } ou null.');
      } else {
        for (const campo of ['tabela', 'usuario', 'empresa'] as const) {
          if (!texto(v[campo]) || !IDENT.test(v[campo])) p(`"empresa.vinculo.${campo}" precisa ser um nome (minúsculo, com sublinhado).`);
        }
        if (v.papel !== undefined && v.papel !== null && (!texto(v.papel) || !IDENT.test(v.papel))) p('"empresa.vinculo.papel" é a coluna do papel (ou omita, se o vínculo não guarda papel).');
        vinculo = {
          tabela: String(v.tabela),
          usuario: String(v.usuario),
          empresa: String(v.empresa),
          ...(texto(v.papel) ? { papel: v.papel } : {}),
        };
      }
    }
    if (problemas.length === antes) {
      empresa = { nome: String(e.nome), tabela: String(e.tabela), chave: texto(e.chave) ? e.chave : 'id', coluna: String(e.coluna), vinculo };
    }
  }

  // papeis
  const papeis: Papel[] = [];
  if (!Array.isArray(raw.papeis) || !raw.papeis.length) {
    p('falta "papeis": a lista de papéis de quem usa o sistema, [{ "nome": "<valor no banco>", "tipo": "equipe" | "externo" }].');
  } else {
    raw.papeis.forEach((x, n) => {
      if (!isObj(x)) return p(`papeis[${n}] precisa ser um objeto { "nome", "tipo" }.`);
      if (!texto(x.nome) || !NOME_DE_PAPEL.test(x.nome)) p(`papeis[${n}]: "nome" é o valor do papel como está no banco.`);
      if (!TIPOS_DE_PAPEL.includes(x.tipo as TipoDePapel)) p(`papeis[${n}]: "tipo" é "equipe" (trabalha na empresa) ou "externo" (usuário de fora: cliente, paciente, aluno).`);
      if (x.descricao !== undefined && typeof x.descricao !== 'string') p(`papeis[${n}]: "descricao" é texto.`);
      papeis.push({ nome: String(x.nome), tipo: x.tipo as TipoDePapel, ...(texto(x.descricao) ? { descricao: x.descricao } : {}) });
    });
    const nomes = papeis.map((x) => x.nome);
    if (new Set(nomes).size !== nomes.length) p('"papeis" tem nome repetido.');
    if (papeis.length && !papeis.some((x) => x.tipo === 'equipe')) p('"papeis" precisa de pelo menos um papel do tipo "equipe" (quem é dono dos dados da empresa).');
  }

  // areas
  const areas: Area[] = [];
  const listaDeNomes = (v: unknown, onde: string, re: RegExp, oque: string): string[] => {
    if (v === undefined) return [];
    if (!Array.isArray(v) || v.some((x) => typeof x !== 'string' || !re.test(x))) {
      p(`${onde} precisa ser uma lista de ${oque}.`);
      return [];
    }
    return v as string[];
  };
  if (!Array.isArray(raw.areas) || !raw.areas.length) {
    p('falta "areas": as partes do sistema que a inspeção percorre, [{ "nome", "tabelas", "funcoes", "edges", "buckets", "app" }].');
  } else {
    raw.areas.forEach((a, n) => {
      if (!isObj(a)) return p(`areas[${n}] precisa ser um objeto { "nome", "tabelas", ... }.`);
      if (!texto(a.nome) || !NOME_DE_AREA.test(a.nome)) p(`areas[${n}]: "nome" é minúsculo com hífen (é o que vai no --area).`);
      const area: Area = {
        nome: String(a.nome),
        ...(texto(a.descricao) ? { descricao: a.descricao } : {}),
        tabelas: listaDeNomes(a.tabelas, `areas[${n}].tabelas`, IDENT, 'nomes de tabela'),
        funcoes: listaDeNomes(a.funcoes, `areas[${n}].funcoes`, IDENT, 'nomes de função'),
        edges: listaDeNomes(a.edges, `areas[${n}].edges`, NOME_DE_EDGE, 'nomes de Edge Function'),
        buckets: listaDeNomes(a.buckets, `areas[${n}].buckets`, /^[A-Za-z0-9_.-]+$/, 'ids de bucket'),
        app: listaDeNomes(a.app, `areas[${n}].app`, /^[^\0]+$/, 'caminhos do app'),
      };
      if (a.papeis !== undefined) {
        const equipe = papeis.filter((x) => x.tipo === 'equipe').map((x) => x.nome);
        const lista = listaDeNomes(a.papeis, `areas[${n}].papeis`, /^[^\0]+$/, 'nomes de papel');
        const fora = lista.filter((x) => !equipe.includes(x));
        if (!lista.length) p(`areas[${n}].papeis (${area.nome}): sem a lista, toda a equipe usa a área; com ela, ponha pelo menos um papel.`);
        else if (fora.length) p(`areas[${n}].papeis (${area.nome}): ${fora.join(', ')} não é papel do tipo "equipe" em "papeis".`);
        else area.papeis = lista;
      }
      if (!area.tabelas.length && !area.funcoes.length && !area.edges.length && !area.buckets.length) {
        p(`areas[${n}] (${area.nome}) não tem nada: ponha as tabelas, funções, Edges ou buckets dela.`);
      }
      areas.push(area);
    });
    const nomes = areas.map((a) => a.nome);
    if (new Set(nomes).size !== nomes.length) p('"areas" tem nome repetido.');
  }

  // sem_canario
  const semCanario: Perfil['sem_canario'] = [];
  if (raw.sem_canario !== undefined) {
    if (!Array.isArray(raw.sem_canario)) p('"sem_canario" é uma lista [{ "tabela", "motivo" }].');
    else
      raw.sem_canario.forEach((x, n) => {
        if (!isObj(x) || !texto(x.tabela) || !IDENT.test(x.tabela) || !texto(x.motivo)) {
          return p(`sem_canario[${n}] precisa de "tabela" e "motivo" (por que aquela tabela não leva canário).`);
        }
        semCanario.push({ tabela: x.tabela, motivo: x.motivo });
      });
  }

  // no_ar
  let noAr: Perfil['no_ar'] = { fonte: 'desconhecido' };
  if (raw.no_ar === undefined) {
    p('falta "no_ar": como saber o que está no ar, { "fonte": "branch" | "tag" | "manual" | "desconhecido", "ref" }.');
  } else if (!isObj(raw.no_ar) || !FONTES_DO_NO_AR.includes(raw.no_ar.fonte as FonteDoNoAr)) {
    p(`"no_ar.fonte" é um de: ${FONTES_DO_NO_AR.join(', ')}.`);
  } else {
    const n = raw.no_ar;
    const fonte = n.fonte as FonteDoNoAr;
    if (fonte === 'branch' && (!texto(n.ref) || !BRANCH.test(n.ref))) p('"no_ar.ref" é a branch que está no ar (ex.: "main").');
    if (fonte === 'tag' && !texto(n.ref)) p('"no_ar.ref" é o padrão das tags publicadas (ex.: "v*").');
    if (fonte === 'comando' && !texto(n.comando)) p('"no_ar.comando" é o comando local que escreve o commit (ou a tag, ou a branch) que está no ar, na primeira linha.');
    if (fonte === 'manual' && !texto(n.nota)) p('"no_ar.nota" diz como a pessoa sabe o que está no ar.');
    noAr = { fonte, ...(texto(n.ref) ? { ref: n.ref } : {}), ...(texto(n.comando) ? { comando: n.comando } : {}), ...(texto(n.nota) ? { nota: n.nota } : {}) };
  }

  // laboratorio
  const laboratorio: Perfil['laboratorio'] = { usar: false, deslocamento: DESLOCAMENTO_PADRAO };
  if (raw.laboratorio !== undefined) {
    const l = raw.laboratorio;
    if (!isObj(l)) p('"laboratorio" é { "usar": true | false, "deslocamento": <número>, "project_id": "<opcional>" }.');
    else {
      if (typeof l.usar !== 'boolean') p('"laboratorio.usar" é true (o projeto sobe o laboratório do que está no ar) ou false.');
      else laboratorio.usar = l.usar;
      if (l.deslocamento !== undefined) {
        if (typeof l.deslocamento !== 'number' || !Number.isInteger(l.deslocamento) || l.deslocamento < 10 || l.deslocamento > 20000) {
          p(`"laboratorio.deslocamento" é quanto as portas do laboratório andam em relação às do config.toml: um inteiro de 10 a 20000 (padrão ${DESLOCAMENTO_PADRAO}).`);
        } else laboratorio.deslocamento = l.deslocamento;
      }
      if (l.project_id !== undefined) {
        if (!texto(l.project_id) || !PROJECT_ID.test(l.project_id)) p('"laboratorio.project_id" é o project_id do laboratório (letras, números, ponto, hífen e sublinhado); sem ele, é o do config.toml com "-lab".');
        else laboratorio.project_id = l.project_id;
      }
    }
  }

  // automacao
  let automacao: Perfil['automacao'] = AUTOMACAO_PADRAO;
  if (raw.automacao !== undefined) {
    if (raw.automacao === 1 || raw.automacao === 2 || raw.automacao === 3 || raw.automacao === 4) automacao = raw.automacao;
    else p(`"automacao" é um número de 1 a 4 (padrão ${AUTOMACAO_PADRAO}): ${Object.entries(NIVEIS_DE_AUTOMACAO).map(([k, v]) => `${k} = ${v.split(':')[0]}`).join('; ')}.`);
  }

  // pistas
  let pistas = PISTAS_PADRAO;
  if (raw.pistas !== undefined) {
    if (typeof raw.pistas === 'number' && Number.isInteger(raw.pistas) && raw.pistas >= 1 && raw.pistas <= 8) pistas = raw.pistas;
    else p(`"pistas" é quantas áreas a inspeção roda ao mesmo tempo, cada uma na sua pista: um inteiro de 1 a 8 (padrão ${PISTAS_PADRAO}).`);
  }

  // agenda
  let agenda: Perfil['agenda'];
  if (raw.agenda !== undefined && raw.agenda !== null) {
    const a = raw.agenda;
    if (!isObj(a) || !VIAS_DA_AGENDA.includes(a.via as ViaDaAgenda)) {
      p(`"agenda" é { "via": ${VIAS_DA_AGENDA.map((v) => `"${v}"`).join(' | ')}, "intervalo": <minutos> } (a tarefa do app Claude, o /loop numa sessão aberta, ou o agendador do sistema; nuvem não serve).`);
    } else {
      const intervalo = a.intervalo === undefined ? INTERVALO_PADRAO : a.intervalo;
      if (typeof intervalo !== 'number' || !Number.isInteger(intervalo) || intervalo < INTERVALO_MIN || intervalo > INTERVALO_MAX) {
        p(`"agenda.intervalo" é em minutos, de ${INTERVALO_MIN} a ${INTERVALO_MAX} (padrão ${INTERVALO_PADRAO}).`);
      } else agenda = { via: a.via as ViaDaAgenda, intervalo };
    }
  }

  // conserto
  const conserto: Perfil['conserto'] = { base: 'main', prefixo: 'ronda/', migrations: 'supabase/migrations' };
  if (raw.conserto !== undefined) {
    const c = raw.conserto;
    if (!isObj(c)) p('"conserto" é { "base", "prefixo", "migrations" }.');
    else {
      if (c.base !== undefined) {
        if (!texto(c.base) || !BRANCH.test(c.base)) p('"conserto.base" é a branch de onde o conserto sai e para onde a PR aponta (ex.: "main").');
        else conserto.base = c.base;
      }
      if (c.prefixo !== undefined) {
        if (typeof c.prefixo !== 'string' || (c.prefixo !== '' && !BRANCH.test(c.prefixo))) p('"conserto.prefixo" é o começo do nome da branch do conserto (ex.: "ronda/").');
        else conserto.prefixo = c.prefixo;
      }
      if (c.migrations !== undefined) {
        if (!texto(c.migrations) || /^([a-z]:)?[\\/]|\.\./i.test(c.migrations)) p('"conserto.migrations" é a pasta das migrations, relativa à raiz do projeto.');
        else conserto.migrations = c.migrations;
      }
    }
  }

  // dados
  const dados: Perfil['dados'] = { schemas: ['public'], buckets: [] };
  if (raw.dados !== undefined) {
    const d = raw.dados;
    if (!isObj(d)) p('"dados" é { "schemas", "buckets" }.');
    else {
      if (d.schemas !== undefined) {
        const s = listaDeNomes(d.schemas, '"dados.schemas"', IDENT, 'schemas do banco');
        if (s.length) dados.schemas = s;
        else if (Array.isArray(d.schemas) && !d.schemas.length) p('"dados.schemas" não pode ser vazio.');
      }
      dados.buckets = listaDeNomes(d.buckets, '"dados.buckets"', /^[A-Za-z0-9_.-]+$/, 'ids de bucket');
    }
  }

  // servicos_de_fora
  const servicos: Perfil['servicos_de_fora'] = [];
  if (raw.servicos_de_fora !== undefined) {
    if (!Array.isArray(raw.servicos_de_fora)) p('"servicos_de_fora" é uma lista [{ "nome", "edges", "hosts", "variaveis", "no_local" }].');
    else
      raw.servicos_de_fora.forEach((s, n) => {
        if (!isObj(s) || !texto(s.nome)) return p(`servicos_de_fora[${n}] precisa de "nome" (ex.: "e-mail", "cobrança").`);
        if (!texto(s.no_local)) p(`servicos_de_fora[${n}] (${s.nome}): "no_local" diz o que acontece quando o local chama o serviço (ex.: "chama de verdade", "simulado", "desligado").`);
        servicos.push({
          nome: s.nome,
          edges: listaDeNomes(s.edges, `servicos_de_fora[${n}].edges`, NOME_DE_EDGE, 'nomes de Edge Function'),
          hosts: listaDeNomes(s.hosts, `servicos_de_fora[${n}].hosts`, /^[A-Za-z0-9.-]+$/, 'hosts'),
          variaveis: listaDeNomes(s.variaveis, `servicos_de_fora[${n}].variaveis`, /^[A-Za-z0-9_]+$/, 'nomes de variável (nunca o valor)'),
          no_local: String(s.no_local ?? ''),
          ...(texto(s.teste) ? { teste: s.teste.trim() } : {}),
        });
        if (s.teste !== undefined && !texto(s.teste)) p(`servicos_de_fora[${n}] (${s.nome}): "teste" diz por que o serviço é de teste no local (ex.: "chave de teste do provedor", "host local falso"); sem isso, tire o campo.`);
      });
  }

  // origem: de onde veio cada resposta (a pessoa ou o padrão)
  const origem: Perfil['origem'] = {};
  if (raw.origem !== undefined) {
    if (!isObj(raw.origem)) p('"origem" é { "<pergunta>": "pessoa" | "padrao" }.');
    else
      for (const [k, v] of Object.entries(raw.origem)) {
        if (!ORIGENS.includes(v as 'pessoa')) p(`"origem.${k}" é "pessoa" ou "padrao".`);
        else origem[k] = v as 'pessoa' | 'padrao';
      }
  }

  const conhecidos = new Set(['versao', 'empresa', 'papeis', 'areas', 'sem_canario', 'no_ar', 'laboratorio', 'automacao', 'pistas', 'agenda', 'conserto', 'dados', 'servicos_de_fora', 'origem', '$comentario']);
  for (const k of Object.keys(raw)) if (!conhecidos.has(k)) p(`campo desconhecido "${k}" (os campos são: ${[...conhecidos].filter((c) => c !== '$comentario').join(', ')}).`);

  if (problemas.length || !empresa) return { problemas };
  return {
    perfil: { versao: VERSAO_DO_PERFIL, empresa, papeis, areas, sem_canario: semCanario, no_ar: noAr, laboratorio, automacao, pistas, ...(agenda ? { agenda } : {}), conserto, dados, servicos_de_fora: servicos, origem },
    problemas,
  };
}

/** Lê e confere o perfil.json; com problema, PerfilInvalido com a lista inteira. */
export function lerPerfil(source: string): Perfil {
  let raw: unknown;
  try {
    raw = JSON.parse(source);
  } catch (err) {
    throw new PerfilInvalido([`não é JSON válido: ${(err as Error).message}`]);
  }
  const { perfil, problemas } = conferirPerfilCru(raw);
  if (!perfil) throw new PerfilInvalido(problemas);
  return perfil;
}

export function temPerfil(p: Pick<Projeto, 'rondaDir'>): boolean {
  return existsSync(join(p.rondaDir, PERFIL_JSON));
}

/** O perfil de <projeto>/.ronda/perfil.json. */
export function carregarPerfil(p: Pick<Projeto, 'rondaDir'>): Perfil {
  const file = join(p.rondaDir, PERFIL_JSON);
  if (!existsSync(file)) throw new ConfigError(`o projeto não tem o perfil: falta ${file}. Quem o escreve é o "iniciar".`);
  return lerPerfil(readFileSync(file, 'utf8'));
}

/** O PERFIL.md: existe e tem texto além dos títulos (as regras da casa; "nenhuma por enquanto" vale). */
export function problemasDoPerfilMd(source: string | undefined): string[] {
  if (source === undefined) return [`falta ${PERFIL_MD} (as regras da casa em texto; se não há nenhuma, escreva isso).`];
  const corpo = source
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
  return corpo.length ? [] : [`${PERFIL_MD} só tem títulos: escreva as regras da casa (ou "nenhuma por enquanto").`];
}

/**
 * A coerência entre o perfil e o cenário: cada papel tem uma conta em cada empresa (A e B), toda conta tem
 * um papel do perfil, cada tabela das áreas tem canário (ou está em sem_canario, com o motivo), e o cenário
 * declara as marcas que o catálogo usa.
 */
export function perfilComCenario(perfil: Perfil, cenario: Cenario): string[] {
  const problemas: string[] = [];
  const papeis = new Set(perfil.papeis.map((p) => p.nome));
  const contas = Object.values(cenario.contas);
  for (const c of contas) {
    if (!c.papel) problemas.push(`a conta ${c.apelido} do cenário não diz o "papel" (um de: ${[...papeis].join(', ')}).`);
    else if (!papeis.has(c.papel)) problemas.push(`a conta ${c.apelido} tem o papel "${c.papel}", que não está nos papéis do perfil (${[...papeis].join(', ')}).`);
  }
  for (const papel of papeis) {
    for (const lado of ['A', 'B'] as const) {
      if (!contas.some((c) => c.papel === papel && c.lado === lado)) problemas.push(`falta uma conta do papel "${papel}" na empresa ${lado} do cenário.`);
    }
  }
  const comCanario = new Set(cenario.canarios.map((k) => k.tabela));
  const semCanario = new Set(perfil.sem_canario.map((s) => s.tabela));
  const tabelasDasAreas = new Set(perfil.areas.flatMap((a) => a.tabelas));
  for (const t of tabelasDasAreas) {
    if (!comCanario.has(t) && !semCanario.has(t)) problemas.push(`a tabela ${t} (das áreas) não tem canário no cenário nem está em "sem_canario" com o motivo.`);
  }
  for (const t of semCanario) {
    if (comCanario.has(t)) problemas.push(`a tabela ${t} está em "sem_canario" e tem canário no cenário: escolha um.`);
  }
  for (const k of cenario.canarios) {
    if (cenario.contas[k.dono]?.lado !== 'A') problemas.push(`o canário de ${k.tabela} tem dono ${k.dono}, que não é da empresa A.`);
  }
  const faltam = MARCAS_DO_CATALOGO.filter((m) => !(m in cenario.marcas));
  if (faltam.length) problemas.push(`o cenário não declara as marcas que o catálogo usa: ${faltam.join(', ')}.`);
  return problemas;
}

export const DESCRICAO_DA_VIA: Record<ViaDaAgenda, string> = {
  app: 'tarefa agendada do app Claude',
  loop: '/loop numa sessão aberta do Claude Code',
  sistema: 'agendador do sistema',
};

/** 90 → "1 h 30 min"; 60 → "1 h"; 30 → "30 min". */
export function intervaloEmTexto(min: number): string {
  if (min < 60) return `${min} min`;
  if (min % 1440 === 0) return min === 1440 ? '1 dia' : `${min / 1440} dias`;
  const h = Math.floor(min / 60);
  return min % 60 ? `${h} h ${min % 60} min` : `${h} h`;
}

/** O perfil em texto, para a pessoa aprovar. */
export function perfilEmTexto(perfil: Perfil, regrasDaCasa?: string): string[] {
  const o = (k: string) => (perfil.origem[k] === 'padrao' ? ' (padrão: ninguém respondeu)' : perfil.origem[k] === 'pessoa' ? ' (resposta da pessoa)' : '');
  const e = perfil.empresa;
  const out: string[] = [];
  out.push(`Empresa: "${e.nome}" é a tabela ${e.tabela} (chave ${e.chave}); nas outras tabelas, a coluna ${e.coluna}.`);
  out.push(
    e.vinculo
      ? `Vínculo: ${e.vinculo.tabela} liga o usuário (${e.vinculo.usuario}) à empresa (${e.vinculo.empresa})${e.vinculo.papel ? `, com o papel em ${e.vinculo.papel}` : ''}.`
      : 'Vínculo: nenhuma tabela liga usuário e empresa.',
  );
  out.push(`Papéis: ${perfil.papeis.map((p) => `${p.nome} (${p.tipo})`).join(', ')}.`);
  out.push('Áreas:');
  for (const a of perfil.areas) {
    const partes = [
      a.tabelas.length ? `tabelas ${a.tabelas.join(', ')}` : '',
      a.funcoes.length ? `funções ${a.funcoes.join(', ')}` : '',
      a.edges.length ? `Edges ${a.edges.join(', ')}` : '',
      a.buckets.length ? `buckets ${a.buckets.join(', ')}` : '',
      a.app.length ? `app ${a.app.join(', ')}` : '',
    ].filter(Boolean);
    out.push(`  ${a.nome}: ${partes.join('; ')}${a.descricao ? ` (${a.descricao})` : ''}`);
  }
  if (perfil.sem_canario.length) out.push(`Sem canário: ${perfil.sem_canario.map((s) => `${s.tabela} (${s.motivo})`).join('; ')}.`);
  const noAr = perfil.no_ar;
  out.push(
    `No ar: ${
      noAr.fonte === 'branch'
        ? `a branch ${noAr.ref}`
        : noAr.fonte === 'tag'
          ? `a tag mais nova de ${noAr.ref}`
          : noAr.fonte === 'comando'
            ? `o que o comando \`${noAr.comando}\` escreve`
            : noAr.fonte === 'manual'
              ? noAr.nota
              : 'não se sabe'
    }${o('no_ar')}.`,
  );
  const lab = perfil.laboratorio;
  out.push(
    lab.usar
      ? `Laboratório do ar: sim, nas portas do config.toml + ${lab.deslocamento}${lab.project_id ? `, project_id ${lab.project_id}` : ''}${noAr.fonte === 'manual' || noAr.fonte === 'desconhecido' ? ' (o commit do ar vem do lab subir --commit)' : ''}${o('laboratorio')}.`
      : `Laboratório do ar: não${o('laboratorio')}.`,
  );
  out.push(`Automação: nível ${perfil.automacao}, ${NIVEIS_DE_AUTOMACAO[perfil.automacao]}${o('automacao')}.`);
  out.push(`Pistas: até ${perfil.pistas} área(s) ao mesmo tempo na inspeção do projeto inteiro, cada uma com o seu cenário (o teto é o da máquina)${o('pistas')}.`);
  if (perfil.agenda || perfil.automacao === 4) {
    out.push(
      perfil.agenda
        ? `Agenda: ${DESCRICAO_DA_VIA[perfil.agenda.via]}, a cada ${intervaloEmTexto(perfil.agenda.intervalo)}; só trabalha se algo mudou${o('agenda')}.`
        : 'Agenda: nenhuma ainda (o nível 4 precisa de uma; "liga a agenda do Ronda").',
    );
  }
  out.push(`Conserto: branch ${perfil.conserto.prefixo}conserto-<dia> (ou ${perfil.conserto.prefixo}<achado>) a partir de ${perfil.conserto.base}; migrations novas em ${perfil.conserto.migrations}${o('conserto')}.`);
  out.push(`Dados: schemas ${perfil.dados.schemas.join(', ')}; buckets: ${perfil.dados.buckets.length ? perfil.dados.buckets.join(', ') : 'nenhum'}.`);
  out.push(
    `Serviços de fora: ${
      perfil.servicos_de_fora.length
        ? perfil.servicos_de_fora.map((s) => `${s.nome} (${[...s.edges, ...s.hosts].join(', ') || 'sem Edge'}; no local: ${s.no_local}${s.teste ? `; de teste: ${s.teste}, o lote passa sem aprovação` : ''})`).join('; ')
        : 'nenhum'
    }.`,
  );
  if (regrasDaCasa !== undefined) {
    const linhas = regrasDaCasa.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#'));
    out.push(`Regras da casa (${PERFIL_MD}): ${linhas.length} linha(s).`);
  }
  return out;
}
