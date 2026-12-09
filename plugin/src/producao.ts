// A produção: de onde sai o que está no ar, e o código que o Ronda lê. O Ronda inspeciona o que está publicado,
// não a pasta de trabalho da pessoa (com as mudanças ainda não enviadas e a branch em que ela está): o painel é o
// reflexo do que está no ar.
//
//   1. A branch de produção é descoberta sozinha, olhando o repositório: o workflow (de qualquer gatilho, até o
//      manual) que empurra o commit de produção para uma branch de deploy, ele mesmo ou por um script que chama
//      (`git push --force origin "$SHA:refs/heads/production"`); os workflows do GitHub Actions (e de
//      outros CIs) que publicam no push de uma branch ou rodam `supabase db push`/`supabase functions deploy`, a
//      config de deploy (Render, Vercel, Netlify, Cloudflare...), as marcas de ferramentas como o Lovable. Sem
//      pista, é a branch padrão do remoto (`origin/HEAD`). Fica em `.ronda/producao.json`, com a evidência. Nunca
//      se pergunta à pessoa: quem não é técnico não sabe responder.
//   2. Antes de ler o código, `git fetch` daquela branch (a única conversa com fora: o remoto do próprio
//      repositório, só leitura, pelo git e pelas credenciais que a pessoa já usa) e a árvore de
//      `<remoto>/<branch>` sai para `.ronda/dados/producao/codigo/` (fora do git do projeto, pelo .gitignore do
//      .ronda). É dali que a leitura do código lê. O commit e a data ficam em `.ronda/dados/producao/estado.json`.
//   3. Sem git ou sem remoto, a leitura cai na própria pasta, e o painel diz isso.
//
// A correção só vale no ar: o commit da correção precisa estar na branch de produção (`correcaoPublicada`).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { mascarar } from './guard.ts';
import { writeFileAtomic } from './lock.ts';

/** O git do projeto. `entrada` vai para o stdin (as consultas em lote: `cat-file --batch-check`, `diff-tree --stdin`). */
export type Git = (args: string[], opcoes?: { env?: Record<string, string>; timeout?: number; entrada?: string }) => string;

/** O git do projeto, sem nunca pedir nada no terminal (sem senha, sem usuário: falha em vez de perguntar). */
export function gitDe(raiz: string): Git {
  return (args, o) =>
    execFileSync('git', ['-C', raiz, ...args], {
      encoding: 'utf8',
      windowsHide: true,
      stdio: [o?.entrada === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
      ...(o?.entrada === undefined ? {} : { input: o.entrada }),
      timeout: o?.timeout ?? 30_000,
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_ASKPASS: '', SSH_ASKPASS: '', ...(o?.env ?? {}) },
    }).trim();
}

function tenta(git: Git, args: string[], o?: Parameters<Git>[1]): string | undefined {
  try {
    return git(args, o);
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------------------------------------
// As consultas ao git de uma rodada: em lote e guardadas
//
// Num projeto grande (milhares de partes, dezenas de achados), perguntar ao git uma coisa por vez custa um processo
// por pergunta, e o painel levava segundos para montar. Aqui as perguntas vão juntas: a existência e o conteúdo de
// muitos objetos num `cat-file --batch-check` só, a história da produção num `rev-list` só, os arquivos de vários
// commits num `diff-tree --stdin` só e as mudanças entre várias versões em outro. O que foi perguntado fica guardado
// até o fim da rodada (um comando, uma montagem do painel): o git não muda no meio dela.

/** Uma linha que não pode ir ao stdin de um comando em lote (quebra de linha, NUL). */
const linhaSegura = (s: string) => !/[\r\n\0]/.test(s);

export class ConsultasAoGit {
  readonly git: Git;
  #prefixo: string | undefined;
  readonly #objetos = new Map<string, string | undefined>();
  readonly #ancestrais = new Map<string, Set<string> | undefined>();
  readonly #arquivos = new Map<string, Array<{ status: string; arquivo: string }>>();
  readonly #mudancas = new Map<string, string[] | undefined>();
  /** Quantos processos do git esta rodada abriu (para os testes e o perfil). */
  processos = 0;

  constructor(git: Git) {
    this.git = git;
  }

  #roda(args: string[], o?: Parameters<Git>[1]): string | undefined {
    this.processos++;
    return tenta(this.git, args, o);
  }

  /** A pasta do projeto dentro do repositório (num monorepo), com a barra no fim; '' na raiz. */
  prefixo(): string {
    this.#prefixo ??= (this.#roda(['rev-parse', '--show-prefix']) ?? '').replace(/\\/g, '/');
    return this.#prefixo;
  }

  /** O id de cada nome (`abc123^{commit}`, `abc123:pasta/arq.sql`), ou undefined: o que não existe ou é ambíguo. */
  objetos(nomes: readonly string[]): Map<string, string | undefined> {
    const faltam = [...new Set(nomes)].filter((n) => !this.#objetos.has(n));
    const seguros = faltam.filter(linhaSegura);
    for (const n of faltam) if (!linhaSegura(n)) this.#objetos.set(n, undefined);
    if (seguros.length) {
      const out = this.#roda(['cat-file', '--batch-check=%(objectname)'], { entrada: `${seguros.join('\n')}\n`, timeout: 120_000 });
      const linhas = out === undefined ? [] : out.split('\n');
      seguros.forEach((n, i) => {
        const l = (linhas[i] ?? '').trim();
        this.#objetos.set(n, /^[0-9a-f]{40,64}$/.test(l) ? l : undefined);
      });
    }
    return new Map(nomes.map((n) => [n, this.#objetos.get(n)]));
  }

  /** Todos os commits da história de `commit` (ele incluído), ou undefined se o git não respondeu. */
  ancestrais(commit: string): Set<string> | undefined {
    if (!this.#ancestrais.has(commit)) {
      const out = this.#roda(['rev-list', commit], { timeout: 120_000 });
      this.#ancestrais.set(commit, out === undefined ? undefined : new Set(out.split(/\r?\n/).map((x) => x.trim()).filter(Boolean)));
    }
    return this.#ancestrais.get(commit);
  }

  /** O que cada commit criou (A), mudou (M) ou apagou (D), caminhos a partir do topo do repositório. */
  arquivosDosCommits(commits: readonly string[]): Map<string, Array<{ status: string; arquivo: string }>> {
    const faltam = [...new Set(commits)].filter((c) => !this.#arquivos.has(c) && /^[0-9a-f]{40,64}$/.test(c));
    if (faltam.length) {
      const out = this.#roda(['diff-tree', '--stdin', '-r', '-z', '--name-status', '--no-renames'], { entrada: `${faltam.join('\n')}\n`, timeout: 120_000 });
      for (const c of faltam) this.#arquivos.set(c, []);
      if (out !== undefined) {
        // A saída: "<commit>\0" e, depois dele, pares "<status>\0<arquivo>\0". O commit de merge não tem linha.
        const pedidos = new Set(faltam);
        const t = out.split('\0');
        let atual: string | undefined;
        for (let i = 0; i < t.length; i++) {
          const x = t[i]!.trim();
          if (!x) continue;
          if (pedidos.has(x)) {
            atual = x;
            continue;
          }
          const arquivo = t[i + 1];
          i++;
          if (atual && arquivo !== undefined) this.#arquivos.get(atual)!.push({ status: x.charAt(0), arquivo: arquivo.replace(/\\/g, '/') });
        }
      }
    }
    return new Map(commits.map((c) => [c, this.#arquivos.get(c) ?? []]));
  }

  /**
   * Os arquivos que mudaram entre cada par de versões, relativos à pasta do projeto (num monorepo, só os dela);
   * undefined no par cuja versão o git daqui não conhece. Chave: `${de} ${para}`.
   */
  mudancas(pares: ReadonlyArray<readonly [string, string]>): Map<string, string[] | undefined> {
    const chave = (de: string, para: string) => `${de} ${para}`;
    const faltam = [...new Map(pares.map(([de, para]) => [chave(de, para), [de, para] as const])).values()].filter(([de, para]) => !this.#mudancas.has(chave(de, para)));
    if (faltam.length) {
      const prefixo = this.prefixo();
      const arvores = this.objetos(faltam.flatMap(([de, para]) => [`${de}^{tree}`, `${para}^{tree}`]));
      const validos: Array<{ k: string; a: string; b: string }> = [];
      for (const [de, para] of faltam) {
        const a = arvores.get(`${de}^{tree}`);
        const b = arvores.get(`${para}^{tree}`);
        if (!a || !b) this.#mudancas.set(chave(de, para), undefined);
        else if (a === b) this.#mudancas.set(chave(de, para), []);
        else validos.push({ k: chave(de, para), a, b });
      }
      if (validos.length) {
        const pares2 = [...new Map(validos.map((v) => [`${v.a} ${v.b}`, v])).values()];
        const out = this.#roda(['diff-tree', '--stdin', '-r', '-z', '--name-only', '--no-renames', '--', ...(prefixo ? [`:(top)${prefixo}`] : ['.'])], {
          entrada: `${pares2.map((v) => `${v.a} ${v.b}`).join('\n')}\n`,
          timeout: 120_000,
        });
        // A saída: a linha "<árvore> <árvore>\n" de cada par e, depois dela, os arquivos, cada um terminado em \0.
        const porArvores = new Map<string, string[]>();
        if (out !== undefined) {
          let atual: string[] | undefined;
          const re = /([0-9a-f]{40,64} [0-9a-f]{40,64})\n|([^\0]*)\0/gy;
          for (let m = re.exec(out); m && m[0] !== ''; m = re.exec(out)) {
            if (m[1]) porArvores.set(m[1], (atual = []));
            else if (atual && m[2]) atual.push(m[2]);
          }
        }
        const tira = (l: string) => {
          const f = l.trim().replace(/\\/g, '/');
          return prefixo && f.startsWith(prefixo) ? f.slice(prefixo.length) : f;
        };
        for (const v of validos) this.#mudancas.set(v.k, out === undefined ? undefined : (porArvores.get(`${v.a} ${v.b}`) ?? []).map(tira).filter(Boolean));
      }
    }
    return new Map(pares.map(([de, para]) => [chave(de, para), this.#mudancas.get(chave(de, para))]));
  }
}

/** As consultas de uma rodada: as que já vieram, ou novas para este git. */
export type GitOuConsultas = Git | ConsultasAoGit;
export const consultasDe = (g: GitOuConsultas): ConsultasAoGit => (g instanceof ConsultasAoGit ? g : new ConsultasAoGit(g));

// ---------------------------------------------------------------------------------------------------------
// 1. A descoberta da branch de produção

export interface Producao {
  versao: 1;
  /** O remoto (origin, ou o único que houver). */
  remoto: string;
  /** A branch do remoto de onde sai o que está no ar. */
  branch: string;
  /**
   * forte: um workflow ou a config de deploy nomeia a branch; media: a plataforma publica a branch principal do
   * repositório (o padrão dela); fraca: sem pista de deploy, a branch principal do repositório.
   */
  forca: 'forte' | 'media' | 'fraca';
  /** Quem publica, numa oração ("o GitHub Actions publica (workflow deploy.yml)"); sem isto na fraca. */
  quem_publica?: string;
  /** A evidência, em palavras: 'o workflow .github/workflows/deploy.yml roda "supabase db push" no push da main'. */
  evidencia: string;
  /** As outras pistas de deploy achadas (para quem é técnico conferir). */
  outras?: string[];
  descoberta_em: string;
  /**
   * A versão das regras da descoberta que achou esta branch. A descoberta antiga que não foi forte (a plataforma
   * publica a principal, ou nenhuma pista) é refeita uma vez quando as regras melhoram.
   */
  regras?: number;
  /**
   * O banco e as funções do servidor publicam por outro caminho (um envio separado, à mão ou de outra branch): a
   * correção que mexe nesses caminhos só está no ar quando chegou também nele.
   */
  banco?: BancoAParte;
}

/** O que publica à parte do resto (o banco, as funções do servidor), e até onde já foi publicado. */
export interface BancoAParte {
  /** Os caminhos (pastas ou arquivos, relativos ao projeto) que vão ao ar por esse outro caminho. */
  caminhos: string[];
  /** A branch do remoto de onde ele publica, quando há uma. */
  branch?: string;
  /** Sem branch: o commit até onde a pessoa disse que o banco foi publicado. */
  publicado_ate?: string;
  publicado_em?: string;
}

const ehCaminhoRelativo = (c: unknown): c is string => typeof c === 'string' && c.trim() !== '' && !c.includes('..') && !/^([A-Za-z]:|[\\/])/.test(c) && /^[\w./ -]+$/.test(c);
const ehCommit = (c: unknown): c is string => typeof c === 'string' && /^[0-9a-f]{7,64}$/i.test(c);

/** O banco à parte de producao.json, conferido; o que não tem forma válida é ignorado. */
function bancoValido(b: unknown): BancoAParte | undefined {
  if (!b || typeof b !== 'object') return undefined;
  const x = b as Record<string, unknown>;
  const caminhos = Array.isArray(x.caminhos) ? x.caminhos.filter(ehCaminhoRelativo).map((c) => c.replace(/^\.\//, '').replace(/\/+$/, '')) : [];
  if (!caminhos.length) return undefined;
  return {
    caminhos,
    ...(typeof x.branch === 'string' && ehNomeDeBranch(x.branch) ? { branch: x.branch } : {}),
    ...(ehCommit(x.publicado_ate) ? { publicado_ate: x.publicado_ate } : {}),
    ...(typeof x.publicado_em === 'string' ? { publicado_em: x.publicado_em } : {}),
  };
}

/** Uma pista de deploy achada no repositório. */
export interface Sinal {
  /** A branch que ela nomeia; sem isto, a plataforma publica a branch principal. */
  branch?: string;
  /** Quanto pesa: o deploy do Supabase (o que o Ronda inspeciona) pesa mais que o do site. */
  peso: number;
  quem: string;
  evidencia: string;
}

export const ARQUIVO_DA_PRODUCAO = 'producao.json';

/** Os comandos de deploy num CI: [o que procurar, quem publica, o que faz, o peso]. */
const DEPLOYS: Array<[RegExp, string, string, number]> = [
  [/supabase\s+db\s+push\b/, 'no Supabase', 'supabase db push', 30],
  [/supabase\s+functions\s+deploy\b/, 'no Supabase', 'supabase functions deploy', 30],
  [/supabase\s+migration\s+up\b[^\n]*--linked|supabase\s+db\s+reset\b[^\n]*--linked/, 'no Supabase', 'as migrations no Supabase', 28],
  [/\bvercel\b[^\n]*--prod\b|amondnet\/vercel-action|vercel\/action/i, 'na Vercel', 'o deploy na Vercel', 20],
  [/\bnetlify\s+deploy\b[^\n]*--prod|nwtgck\/actions-netlify|netlify\/actions/i, 'na Netlify', 'o deploy na Netlify', 20],
  [/\bwrangler\s+(?:pages\s+)?deploy\b|cloudflare\/wrangler-action|cloudflare\/pages-action/i, 'na Cloudflare', 'o deploy na Cloudflare', 20],
  [/\bflyctl\s+deploy\b|\bfly\s+deploy\b|superfly\/flyctl-actions/i, 'na Fly.io', 'o deploy na Fly.io', 20],
  [/\bfirebase\s+deploy\b|FirebaseExtended\/action-hosting-deploy/i, 'no Firebase', 'o deploy no Firebase', 20],
  [/\brailway\s+up\b/i, 'na Railway', 'o deploy na Railway', 20],
  [/render\.com\/deploy|RENDER_DEPLOY_HOOK|render-deploy/i, 'na Render', 'o deploy na Render', 20],
  [/actions\/deploy-pages|peaceiris\/actions-gh-pages|JamesIves\/github-pages-deploy-action/i, 'no GitHub Pages', 'o deploy no GitHub Pages', 20],
  [/heroku-deploy|git\s+push\s+heroku\b/i, 'no Heroku', 'o deploy no Heroku', 20],
  [/aws\s+s3\s+sync|aws-actions\/configure-aws-credentials|amplify\s+publish/i, 'na AWS', 'o deploy na AWS', 15],
];

const PRINCIPAIS = /^(main|master|production|prod)$/;
const semAspas = (s: string) => s.trim().replace(/^["']|["']$/g, '').trim();
const semComentario = (s: string) => s.replace(/\s+#.*$/, '');
const ehNomeDeBranch = (b: string) => /^[A-Za-z0-9._/-]+$/.test(b) && !b.startsWith('-') && !b.includes('..');

/** Os itens de uma lista em linha do YAML: "[main, 'prod']" ou "main". */
function listaEmLinha(t: string): string[] {
  const s = semComentario(t).trim();
  const corpo = s.startsWith('[') ? s.slice(1, s.lastIndexOf(']') > 0 ? s.lastIndexOf(']') : undefined) : s;
  return corpo.split(',').map(semAspas).filter(Boolean);
}

const indentacao = (l: string) => l.search(/\S/);
const vazia = (l: string) => !l.trim() || l.trim().startsWith('#');

/** As linhas filhas de `linhas[i]` (mais indentadas que ela). */
function filhas(linhas: readonly string[], i: number): string[] {
  const base = indentacao(linhas[i]!);
  const out: string[] = [];
  for (let j = i + 1; j < linhas.length; j++) {
    const l = linhas[j]!;
    if (vazia(l)) continue;
    if (indentacao(l) <= base && !(indentacao(l) === base && /^\s*-/.test(l))) break;
    out.push(l);
  }
  return out;
}

/** O valor de uma chave de lista (`branches: [a, b]`, ou os `- a` abaixo dela). */
function valoresDaLista(linhas: readonly string[], i: number, chave: string): string[] {
  const resto = linhas[i]!.replace(new RegExp(`^\\s*-?\\s*${chave}\\s*:\\s*`), '');
  if (semComentario(resto).trim()) return listaEmLinha(resto);
  const base = indentacao(linhas[i]!);
  const out: string[] = [];
  for (let j = i + 1; j < linhas.length; j++) {
    const l = linhas[j]!;
    if (vazia(l)) continue;
    const m = /^(\s*)-\s*(.+)$/.exec(l);
    if (!m || m[1]!.length < base) break;
    out.push(semAspas(semComentario(m[2]!)));
  }
  return out.filter(Boolean);
}

/**
 * As branches cujo push dispara o workflow: a lista de `on.push.branches`, "todas" (push sem filtro), ou [] (o
 * workflow não roda no push de branch: só tag, manual, PR).
 */
export function branchesDoPush(texto: string): string[] | 'todas' {
  const linhas = texto.split(/\r?\n/);
  const i = linhas.findIndex((l) => /^["']?(on|true)["']?\s*:/.test(l));
  if (i < 0) return [];
  const resto = semComentario(linhas[i]!.replace(/^[^:]+:\s*/, '')).trim();
  if (resto) {
    if (resto.startsWith('{')) {
      const m = /push\s*:\s*\{[^}]*branches\s*:\s*\[([^\]]*)\]/.exec(resto);
      if (m) return listaEmLinha(m[1]!);
      return /\bpush\b/.test(resto) ? 'todas' : [];
    }
    return /\bpush\b/.test(resto) ? 'todas' : [];
  }
  const bloco = [linhas[i]!, ...filhas(linhas, i)];
  const p = bloco.findIndex((l, k) => k > 0 && /^\s+["']?push["']?\s*:/.test(l));
  if (p < 0) return [];
  const emLinha = semComentario(bloco[p]!.replace(/^\s*["']?push["']?\s*:\s*/, '')).trim();
  if (emLinha && emLinha !== '{}' && emLinha !== 'null' && emLinha !== '~') {
    const m = /branches\s*:\s*\[([^\]]*)\]/.exec(emLinha);
    return m ? listaEmLinha(m[1]!) : 'todas';
  }
  const doPush = [bloco[p]!, ...filhas(bloco, p)];
  const b = doPush.findIndex((l, k) => k > 0 && /^\s+branches\s*:/.test(l));
  if (b < 0) return doPush.some((l, k) => k > 0 && /^\s+tags\s*:/.test(l)) ? [] : 'todas';
  return valoresDaLista(doPush, b, 'branches');
}

/** As branches que uma condição do workflow exige (`if: github.ref == 'refs/heads/main'`). */
function branchesDaCondicao(texto: string): string[] {
  const out = new Set<string>();
  for (const m of texto.matchAll(/github\.ref\s*==\s*['"]refs\/heads\/([^'"]+)['"]/g)) out.add(m[1]!);
  for (const m of texto.matchAll(/github\.ref_name\s*==\s*['"]([^'"]+)['"]/g)) out.add(m[1]!);
  return [...out];
}

/** A branch preferida de uma lista: a principal (main, master, production), ou a única; padrões com * não contam. */
function escolherBranch(lista: readonly string[]): string | undefined {
  const nomes = lista.filter((b) => ehNomeDeBranch(b) && !b.includes('*'));
  return nomes.find((b) => PRINCIPAIS.test(b)) ?? (nomes.length === 1 ? nomes[0] : nomes[0]);
}

/** As pistas de deploy de um workflow do GitHub Actions (arquivo relativo à raiz do repositório). */
export function sinaisDoWorkflow(arquivo: string, texto: string): Sinal[] {
  const achados = DEPLOYS.filter(([re]) => re.test(texto));
  if (!achados.length) return [];
  const push = branchesDoPush(texto);
  const condicao = branchesDaCondicao(texto);
  const nome = arquivo.split('/').pop()!;
  if (push !== 'todas' && !push.length && !condicao.length) return [];
  const branch = escolherBranch(condicao.length ? condicao : push === 'todas' ? [] : push);
  if (push !== 'todas' && push.length && !branch) return []; // só padrões (release/*): não dá para dizer qual
  const [, onde, oQue, peso] = achados.reduce((a, b) => (b[3] > a[3] ? b : a));
  const noPush = branch ? `no push da branch ${branch}` : 'no push';
  return [
    {
      ...(branch ? { branch } : {}),
      peso: peso + (branch ? 5 : 0),
      quem: `o GitHub Actions publica ${onde} (workflow ${nome})`,
      evidencia: `o workflow ${arquivo} roda ${oQue.startsWith('supabase') ? `"${oQue}"` : oQue} ${noPush}`,
    },
  ];
}

// ---------------------------------------------------------------------------------------------------------
// O deploy que empurra para uma branch: o workflow (de qualquer gatilho, até o manual) que, ele mesmo ou por um script
// que chama, faz `git push ... <commit>:refs/heads/production`. A branch para onde ele empurra é a que vai ao ar (a
// plataforma publica dela), mesmo que o commit de lá seja um commit de release fora da história da principal.

/** O nome que parece de branch de deploy. */
const BRANCH_DE_DEPLOY = /prod|release|deploy|live|stable|publica|estavel/i;
/** As branches que guardam o site já montado (não o código): o Ronda não lê dali. */
const BRANCH_DE_ARTEFATO = /^(gh-pages|pages|dist|build|out|artifacts?)$/i;
/** O texto que fala de publicar. */
const FALA_DE_DEPLOY = /\bdeploy|\brelease|\bpublica|\bpublish|\bproduction\b|\bproducao\b/i;

/** As linhas de um script, com a continuação (`\` no fim) juntada. */
const linhasJuntas = (t: string) => t.replace(/\\\r?\n\s*/g, ' ').split(/\r?\n/);

/** As variáveis com valor literal de um texto: `VAR=valor`, `export VAR="valor"`, `VAR: valor` (o env do YAML). */
export function variaveisDoTexto(t: string): Map<string, string> {
  const out = new Map<string, string>();
  // As entradas do workflow manual com padrão: `release_branch:` e, abaixo dela, `default: production`.
  let chave: { nome: string; recuo: number } | undefined;
  for (const l of t.split(/\r?\n/)) {
    const k = /^(\s*)([\w-]+)\s*:\s*$/.exec(l);
    if (k) chave = { nome: k[2]!, recuo: k[1]!.length };
    const d = /^(\s*)default\s*:\s*(\S.*)$/.exec(l);
    if (d && chave && d[1]!.length > chave.recuo && !out.has(`inputs.${chave.nome}`)) out.set(`inputs.${chave.nome}`, semAspas(semComentario(d[2]!)));
  }
  for (const l of linhasJuntas(t)) {
    const m = /^\s*(?:export\s+|local\s+|readonly\s+|declare\s+(?:-\w+\s+)?)?([A-Za-z_][A-Za-z0-9_]*)=(\S.*)$/.exec(l) ?? /^\s*([A-Z_][A-Z0-9_]*)\s*:\s*(\S.*)$/.exec(l);
    if (m && !out.has(m[1]!)) out.set(m[1]!, semAspas(semComentario(m[2]!)));
  }
  return out;
}

/** O valor de uma expressão do shell (`production`, `${BRANCH}`, `${BRANCH_DO_DEPLOY:-production}`), se der para saber. */
export function valorDoShell(expr: string, vars: ReadonlyMap<string, string>, profundidade = 0): string | undefined {
  const e = semAspas(expr);
  if (profundidade > 4) return undefined;
  if (ehNomeDeBranch(e) && !e.includes('$')) return e;
  // A entrada do workflow manual: o padrão dela.
  const entrada = /^\$\{\{\s*(?:github\.event\.)?inputs\.([\w-]+)\s*\}\}$/.exec(e);
  if (entrada) return vars.has(`inputs.${entrada[1]}`) ? valorDoShell(vars.get(`inputs.${entrada[1]}`)!, vars, profundidade + 1) : undefined;
  const m = /^\$\{([A-Za-z_][A-Za-z0-9_]*)(?::?[-=]([^}]*))?\}$/.exec(e) ?? /^\$([A-Za-z_][A-Za-z0-9_]*)$/.exec(e);
  if (!m) return undefined;
  const v = vars.get(m[1]!);
  const doValor = v ? valorDoShell(v, vars, profundidade + 1) : undefined;
  if (doValor) return doValor;
  return m[2] !== undefined && m[2] !== '' ? valorDoShell(m[2], vars, profundidade + 1) : undefined;
}

export interface PushDeDeploy {
  branch: string;
  /** O comando, como está no texto (curto). */
  trecho: string;
  forcado: boolean;
}

/** Os `git push` de um texto que empurram um commit para uma branch (`<origem>:refs/heads/X`, `HEAD:X`). */
export function pushesParaBranch(t: string, vars: ReadonlyMap<string, string> = new Map()): PushDeDeploy[] {
  const todas = new Map([...variaveisDoTexto(t), ...vars]);
  const out: PushDeDeploy[] = [];
  for (const l of linhasJuntas(t)) {
    const m = /\bgit\s+(?:-[Cc]\s+\S+\s+)*push\b(.*)$/.exec(l);
    if (!m) continue;
    const args = (m[1]!.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((a) => a.trim()).filter((a) => !/^[;&|]/.test(a));
    const forcado = args.some((a) => /^(--force(-with-lease)?(=.*)?|-f|-\w*f\w*)$/.test(a));
    for (const a0 of args) {
      const a = semAspas(a0);
      if (a.startsWith('-') || a.includes('://') || /^[^:]*@/.test(a) || /\.git$/.test(a)) continue;
      // O refspec: [+]<origem>:<destino>. A origem pode ser uma variável (o commit de release).
      const r = /^(\+?)([^:\s]+):(\S+)$/.exec(a.replace(/\$\{[^}]*\}/g, (x) => x.replaceAll(':', '\u0001')));
      if (!r) continue;
      const destino = r[3]!.replaceAll('\u0001', ':');
      if (/^refs\/(tags|notes|remotes)\//.test(destino)) continue;
      const nome = valorDoShell(destino.replace(/^refs\/heads\//, ''), todas) ?? (destino.startsWith('refs/heads/') ? valorDoShell(destino.slice('refs/heads/'.length), todas) : undefined);
      if (!nome || !ehNomeDeBranch(nome) || nome.startsWith('refs/')) continue;
      out.push({ branch: nome, trecho: l.trim().replace(/\s+/g, ' ').slice(0, 160), forcado: forcado || r[1] === '+' });
    }
  }
  return out;
}

/** As tags que um texto move à força e empurra (`git tag -f prod-deployed` e o push dela): a marca do que foi ao ar. */
export function tagsMovidas(t: string, vars: ReadonlyMap<string, string> = new Map()): string[] {
  const todas = new Map([...variaveisDoTexto(t), ...vars]);
  const out = new Set<string>();
  for (const l of linhasJuntas(t)) {
    const m = /\bgit\s+tag\s+((?:-\w+\s+)*)(\S+)/.exec(l);
    if (!m || !/(^|\s)-\w*f/.test(m[1]!) || !/\bgit\s+push\b/.test(t)) continue;
    const nome = valorDoShell(m[2]!, todas);
    if (nome && /^[A-Za-z0-9._-]+$/.test(nome)) out.add(nome);
  }
  return [...out];
}

/** Os arquivos (scripts, a ação local, o comando do package.json) que um texto de CI chama, relativos ao topo. */
function chamados(topo: string, t: string): Array<{ arquivo: string; texto: string }> {
  const out: Array<{ arquivo: string; texto: string }> = [];
  const visto = new Set<string>();
  const add = (rel: string) => {
    const r = rel.replace(/^\.\//, '').replace(/\\/g, '/');
    if (!r || r.includes('..') || /^([A-Za-z]:|\/)/.test(r) || visto.has(r)) return;
    visto.add(r);
    const x = texto(join(topo, ...r.split('/')));
    if (x !== undefined) out.push({ arquivo: r, texto: x });
  };
  for (const m of t.matchAll(/(?:^|[\s"'=(])((?:\.\/)?[\w.\/-]+\.(?:sh|bash|zsh|mjs|cjs|js|ts|py|ps1|rb))(?=$|[\s"';)])/gm)) add(m[1]!);
  for (const m of t.matchAll(/\b(?:bash|sh|zsh|source|\.)\s+((?:\.\/)?[\w.\/-]+)/g)) add(m[1]!);
  for (const m of t.matchAll(/^\s*-?\s*uses\s*:\s*["']?\.\/([\w.\/-]+?)\/?["']?\s*$/gm)) {
    add(`${m[1]}/action.yml`);
    add(`${m[1]}/action.yaml`);
  }
  const pacote = /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?([\w:.-]+)/g;
  let scripts: Record<string, string> | undefined;
  for (const m of t.matchAll(pacote)) {
    if (/^(install|ci|i|add|test|exec|dlx|x)$/.test(m[1]!)) continue;
    try {
      scripts ??= (JSON.parse(texto(join(topo, 'package.json')) ?? '{}') as { scripts?: Record<string, string> }).scripts ?? {};
    } catch {
      scripts = {};
    }
    const cmd = scripts[m[1]!];
    if (cmd && !visto.has(`package.json#${m[1]}`)) {
      visto.add(`package.json#${m[1]}`);
      out.push({ arquivo: `package.json (script "${m[1]}")`, texto: cmd });
      for (const x of chamados(topo, cmd)) if (!visto.has(x.arquivo)) (visto.add(x.arquivo), out.push(x));
    }
  }
  return out;
}

/**
 * As pistas de um workflow que publica empurrando para uma branch: ele mesmo, ou um script que ele chama (dois níveis),
 * faz `git push <commit>:refs/heads/X`. Vale para qualquer gatilho, o manual (`workflow_dispatch`) incluído. A branch
 * X pesa mais que tudo: é de lá que a plataforma publica. A tag movida à força entra só como pista a mais.
 */
export function sinaisDoPushDeDeploy(topo: string, arquivo: string, t: string): Sinal[] {
  const nome = arquivo.split('/').pop()!;
  const manual = /\bworkflow_dispatch\b/.test(t) && branchesDoPush(t) !== 'todas' && !branchesDoPush(t).length;
  const env = variaveisDoTexto(t);
  // O que o workflow roda: ele mesmo, os scripts que chama e os que esses chamam.
  const fontes: Array<{ arquivo?: string; texto: string }> = [{ texto: t }];
  for (const x of chamados(topo, t)) {
    fontes.push(x);
    for (const y of chamados(topo, x.texto)) if (!fontes.some((f) => f.arquivo === y.arquivo)) fontes.push(y);
  }
  const falaDeDeploy = fontes.some((f) => FALA_DE_DEPLOY.test(f.texto) || DEPLOYS.some(([re]) => re.test(f.texto)));
  const out: Sinal[] = [];
  const vistas = new Set<string>();
  for (const f of fontes) {
    for (const p of pushesParaBranch(f.texto, env)) {
      if (BRANCH_DE_ARTEFATO.test(p.branch) || vistas.has(p.branch)) continue;
      if (!BRANCH_DE_DEPLOY.test(p.branch) && !(p.forcado && falaDeDeploy)) continue;
      vistas.add(p.branch);
      const via = f.arquivo ? `chama ${f.arquivo}, que empurra` : 'empurra';
      out.push({
        branch: p.branch,
        peso: 45,
        quem: `o GitHub Actions publica empurrando o código para a branch ${p.branch} (workflow ${nome}${f.arquivo ? `, ${f.arquivo}` : ''})`,
        evidencia: `o workflow ${arquivo}${manual ? ', rodado à mão,' : ''} ${via} o commit de produção para a branch ${p.branch} ("${p.trecho}"); a plataforma publica dessa branch`,
      });
    }
    for (const tag of tagsMovidas(f.texto, env)) {
      out.push({ peso: 0, quem: `o GitHub Actions marca o que foi ao ar (workflow ${nome})`, evidencia: `o workflow ${arquivo}${f.arquivo ? ` (por ${f.arquivo})` : ''} move a tag ${tag} para o commit publicado: outra forma de saber o que está no ar` });
    }
  }
  return out;
}

/** As pistas de um CI que não é o GitHub Actions (GitLab, Bitbucket). */
export function sinaisDeOutroCi(arquivo: string, texto: string): Sinal[] {
  const achados = DEPLOYS.filter(([re]) => re.test(texto));
  if (!achados.length) return [];
  const [, onde, oQue, peso] = achados.reduce((a, b) => (b[3] > a[3] ? b : a));
  const lista: string[] = [];
  if (/gitlab/i.test(arquivo)) {
    for (const m of texto.matchAll(/\$CI_COMMIT_(?:BRANCH|REF_NAME)\s*==\s*["']([^"']+)["']/g)) lista.push(m[1]!);
    for (const m of texto.matchAll(/^\s*only\s*:\s*\r?\n((?:\s*-\s*.+\r?\n?)+)/gm)) for (const x of m[1]!.matchAll(/-\s*(.+)/g)) lista.push(semAspas(semComentario(x[1]!)));
  } else {
    const m = /^\s*branches\s*:\s*\r?\n\s+["']?([A-Za-z0-9._/-]+)["']?\s*:/m.exec(texto);
    if (m) lista.push(m[1]!);
  }
  const branch = escolherBranch(lista);
  const ci = /gitlab/i.test(arquivo) ? 'o GitLab CI' : 'o Bitbucket Pipelines';
  return [{ ...(branch ? { branch } : {}), peso: peso - 2 + (branch ? 5 : 0), quem: `${ci} publica ${onde}`, evidencia: `o ${arquivo} roda ${oQue} ${branch ? `na branch ${branch}` : 'na branch principal'}` }];
}

/** As plataformas que publicam sozinhas a branch principal (a de produção se configura no painel delas). */
const PLATAFORMAS: Array<{ arquivos: string[]; quem: string }> = [
  { arquivos: ['vercel.json', '.vercel/project.json'], quem: 'a Vercel' },
  { arquivos: ['netlify.toml', '.netlify/state.json'], quem: 'a Netlify' },
  { arquivos: ['wrangler.toml', 'wrangler.json', 'wrangler.jsonc'], quem: 'a Cloudflare' },
  { arquivos: ['amplify.yml'], quem: 'a AWS Amplify' },
  { arquivos: ['railway.json', 'railway.toml'], quem: 'a Railway' },
  { arquivos: ['firebase.json'], quem: 'o Firebase' },
  { arquivos: ['fly.toml'], quem: 'a Fly.io' },
];

/** O texto de um arquivo, ou undefined (não existe, é pasta, é grande demais). */
function texto(arq: string): string | undefined {
  try {
    if (!statSync(arq).isFile() || statSync(arq).size > 512 * 1024) return undefined;
    return readFileSync(arq, 'utf8');
  } catch {
    return undefined;
  }
}

/** Todas as pistas de deploy do repositório (`topo` é a raiz do repositório; `projeto`, a pasta do Supabase). */
export function sinaisDoRepositorio(topo: string, projeto: string = topo): Sinal[] {
  const out: Sinal[] = [];
  const wf = join(topo, '.github', 'workflows');
  if (existsSync(wf)) {
    for (const nome of readdirSync(wf).filter((n) => /\.ya?ml$/i.test(n)).sort()) {
      const t = texto(join(wf, nome));
      if (t) out.push(...sinaisDoWorkflow(`.github/workflows/${nome}`, t), ...sinaisDoPushDeDeploy(topo, `.github/workflows/${nome}`, t));
    }
  }
  for (const ci of ['.gitlab-ci.yml', 'bitbucket-pipelines.yml']) {
    const t = texto(join(topo, ci));
    if (t) out.push(...sinaisDeOutroCi(ci, t));
  }
  const pastas = [...new Set([resolve(topo), resolve(projeto)])];
  const rel = (p: string, f: string) => relative(topo, join(p, f)).replaceAll('\\', '/');
  for (const p of pastas) {
    const render = texto(join(p, 'render.yaml')) ?? texto(join(p, 'render.yml'));
    if (render) {
      const m = /^\s*branch\s*:\s*["']?([A-Za-z0-9._/-]+)["']?/m.exec(render);
      out.push({ ...(m ? { branch: m[1]! } : {}), peso: m ? 25 : 18, quem: 'a Render publica', evidencia: m ? `o ${rel(p, 'render.yaml')} publica a branch ${m[1]}` : `o ${rel(p, 'render.yaml')} publica na Render a branch principal` });
    }
    for (const pl of PLATAFORMAS) {
      const arq = pl.arquivos.find((f) => existsSync(join(p, f)));
      if (arq) out.push({ peso: 18, quem: `${pl.quem} publica`, evidencia: `o ${rel(p, arq)} mostra que ${pl.quem} publica o sistema; ela publica a branch principal do repositório, a não ser que o painel dela diga outra` });
    }
    const pacote = texto(join(p, 'package.json'));
    const leiaMe = texto(join(p, 'README.md'));
    if ((pacote && /"lovable-tagger"/.test(pacote)) || existsSync(join(p, '.lovable')) || (leiaMe && /lovable\.dev\/projects\//.test(leiaMe))) {
      out.push({ peso: 17, quem: 'o Lovable publica', evidencia: `o projeto é do Lovable (${pacote && /"lovable-tagger"/.test(pacote) ? 'o lovable-tagger no package.json' : existsSync(join(p, '.lovable')) ? 'a pasta .lovable' : 'o link do Lovable no README'}), que publica a branch principal do repositório` });
    }
  }
  return out;
}

/** O remoto do projeto: origin, ou o único (ou o primeiro). */
export function remotoDe(git: Git): string | undefined {
  const lista = (tenta(git, ['remote']) ?? '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  return lista.includes('origin') ? 'origin' : lista[0];
}

/** A branch padrão do remoto: `<remoto>/HEAD` local; com rede, o `ls-remote`; senão main ou master, se existirem. */
export function branchPadrao(git: Git, remoto: string, opcoes: { rede?: boolean } = {}): string | undefined {
  const h = tenta(git, ['symbolic-ref', '--quiet', '--short', `refs/remotes/${remoto}/HEAD`]);
  if (h?.startsWith(`${remoto}/`)) return h.slice(remoto.length + 1);
  if (opcoes.rede) {
    const ls = tenta(git, ['ls-remote', '--symref', remoto, 'HEAD'], { timeout: 30_000 });
    const m = /^ref:\s+refs\/heads\/(\S+)\s+HEAD/m.exec(ls ?? '');
    if (m) return m[1];
  }
  for (const b of ['main', 'master']) if (tenta(git, ['rev-parse', '--verify', '--quiet', `refs/remotes/${remoto}/${b}^{commit}`])) return b;
  return undefined;
}

export type Descoberta = { producao: Producao } | { semProducao: string };

/** As regras da descoberta: 2 achou o deploy que empurra para uma branch (o workflow manual e o script que ele chama). */
export const REGRAS_DA_DESCOBERTA = 2;

/** Descobre a branch de produção olhando o repositório. Nunca pergunta: o que não achar, decide e diz. */
export function descobrirProducao(raiz: string, opcoes: { git?: Git; rede?: boolean; agora?: Date } = {}): Descoberta {
  const git = opcoes.git ?? gitDe(raiz);
  if (tenta(git, ['rev-parse', '--is-inside-work-tree']) !== 'true') return { semProducao: 'a pasta não é um repositório git' };
  const remoto = remotoDe(git);
  if (!remoto) return { semProducao: 'o repositório não tem remoto, então o git não diz o que foi publicado' };
  const topo = tenta(git, ['rev-parse', '--show-toplevel']) ?? raiz;
  const sinais = sinaisDoRepositorio(topo, raiz).sort((a, b) => b.peso - a.peso);
  const agora = (opcoes.agora ?? new Date()).toISOString();
  // A pista de peso 0 (a tag movida) só entra nas outras: ela não diz a branch.
  const melhor = sinais.find((s) => s.peso > 0);
  const outras = sinais.filter((s) => s !== melhor).map((s) => s.evidencia);
  const padrao = () => branchPadrao(git, remoto, { rede: opcoes.rede ?? true });
  const comum = { versao: 1 as const, remoto, ...(outras.length ? { outras } : {}), descoberta_em: agora, regras: REGRAS_DA_DESCOBERTA };
  if (melhor?.branch) {
    return { producao: { ...comum, branch: melhor.branch, forca: 'forte', quem_publica: melhor.quem, evidencia: melhor.evidencia } };
  }
  const branch = padrao();
  if (!branch) return { semProducao: `não achei a branch principal do remoto ${remoto}` };
  if (melhor) {
    return { producao: { ...comum, branch, forca: 'media', quem_publica: melhor.quem, evidencia: `${melhor.evidencia} (a branch principal do remoto é ${branch})` } };
  }
  return { producao: { ...comum, branch, forca: 'fraca', evidencia: `não achei como o sistema é publicado (nenhum workflow nem config de deploy); considerei a branch principal do remoto ${remoto}, ${branch}` } };
}

/**
 * Refaz a descoberta gravada com regras antigas: se as regras de agora acham uma pista forte de outra branch, ela vale
 * (com o banco anotado de antes); senão, fica a de antes, marcada com as regras de agora para não refazer de novo.
 */
export function refazerDescoberta(r: { raiz: string; rondaDir: string }, antes: Producao, o: { git?: Git; agora?: Date; gravar?: boolean } = {}): Producao {
  const d = descobrirProducao(r.raiz, { ...(o.git ? { git: o.git } : {}), rede: false, ...(o.agora ? { agora: o.agora } : {}) });
  const nova = 'producao' in d && d.producao.forca === 'forte' && d.producao.branch !== antes.branch ? { ...d.producao, ...(antes.banco ? { banco: antes.banco } : {}) } : { ...antes, regras: REGRAS_DA_DESCOBERTA };
  if (o.gravar !== false) gravarProducao(r.rondaDir, nova);
  return nova;
}

export function lerProducao(rondaDir: string): Producao | undefined {
  const t = texto(join(rondaDir, ARQUIVO_DA_PRODUCAO));
  if (!t) return undefined;
  try {
    const p = JSON.parse(t) as Producao;
    if (typeof p.branch !== 'string' || typeof p.remoto !== 'string' || !ehNomeDeBranch(p.branch) || !/^[A-Za-z0-9._-]+$/.test(p.remoto)) return undefined;
    const banco = bancoValido(p.banco);
    const { banco: _b, ...resto } = p;
    return banco ? { ...resto, banco } : resto;
  } catch {
    return undefined;
  }
}

export function gravarProducao(rondaDir: string, p: Producao): void {
  mkdirSync(rondaDir, { recursive: true });
  writeFileAtomic(
    join(rondaDir, ARQUIVO_DA_PRODUCAO),
    `${JSON.stringify({ $comentario: 'De onde sai o que está no ar: o Ronda descobriu sozinho e lê o código daqui. Pode corrigir à mão (remoto e branch) ou apagar para ele descobrir de novo.', ...p }, null, 2)}\n`,
  );
}

// ---------------------------------------------------------------------------------------------------------
// 2. O código da produção

/** O que o Ronda leu da última vez: de onde, que versão e quando. */
export interface CodigoLido {
  versao: 1;
  /** producao: a árvore de <remoto>/<branch>; pasta: a própria pasta (sem git, sem remoto). */
  origem: 'producao' | 'pasta';
  /** Onde ler o código (a árvore extraída, ou a pasta do projeto). */
  pasta: string;
  lido_em: string;
  /** Na pasta: por quê. */
  motivo?: string;
  remoto?: string;
  branch?: string;
  /** O commit inteiro e o curto de <remoto>/<branch>, e a data dele (ISO). */
  commit?: string;
  curto?: string;
  data?: string;
  forca?: Producao['forca'];
  quem_publica?: string;
  evidencia?: string;
  /** O fetch desta leitura: ok, falhou (a versão é a do último fetch) ou pulado (feito há pouco). */
  fetch?: 'ok' | 'falhou' | 'pulado';
  /** Quando o último fetch deu certo. */
  fetch_ok_em?: string;
  /** O fetch falhou: a última linha do erro do git, sem segredo (para dizer por quê). */
  fetch_erro?: string;
  /** A versão lida antes desta, quando a produção andou. */
  anterior?: { commit: string; curto: string; data?: string };
}

export function pastasDaProducao(dadosDir: string) {
  const dir = join(dadosDir, 'producao');
  return { dir, estado: join(dir, 'estado.json'), codigo: join(dir, 'codigo'), indice: join(dir, 'indice-git') };
}

export function lerCodigoLido(dadosDir: string): CodigoLido | undefined {
  const t = texto(pastasDaProducao(dadosDir).estado);
  if (!t) return undefined;
  try {
    const c = JSON.parse(t) as CodigoLido;
    return c.origem === 'producao' || c.origem === 'pasta' ? c : undefined;
  } catch {
    return undefined;
  }
}

/** Onde o Ronda lê o código agora: a árvore da produção, se já foi extraída; senão, a própria pasta. */
export function pastaDaLeitura(r: { raiz: string; dadosDir: string }): string {
  const c = lerCodigoLido(r.dadosDir);
  return c?.origem === 'producao' && existsSync(c.pasta) ? c.pasta : r.raiz;
}

/** Os minutos entre um fetch e outro: comandos seguidos não buscam de novo. */
export const MINUTOS_ENTRE_FETCH = 5;

export interface OpcoesDoCodigo {
  git?: Git;
  /** Buscar no remoto: 'sempre', 'auto' (se o último foi há mais de 5 minutos, o padrão) ou 'nunca'. */
  fetch?: 'sempre' | 'auto' | 'nunca';
  agora?: Date;
  /** Refazer a descoberta da branch de produção. */
  descobrirDeNovo?: boolean;
  /** Gravar a descoberta em .ronda/producao.json (o padrão). A atualização automática não grava fora de .ronda/dados. */
  gravarDescoberta?: boolean;
}

/** A última linha útil do erro de um comando do git, sem segredo e curta. */
export function resumoDoErroDoGit(err: unknown): string {
  const e = err as { stderr?: string | Buffer; message?: string; code?: string; signal?: string };
  if (e.code === 'ETIMEDOUT' || e.signal === 'SIGTERM') return 'o git não respondeu a tempo';
  const bruto = `${e.stderr ? String(e.stderr) : ''}`.trim() || e.message || '';
  const linhas = bruto.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const util = linhas.filter((l) => /^(fatal|error|remote):/i.test(l)).at(-1) ?? linhas.at(-1) ?? '';
  // Tira usuário e senha de um endereço (https://usuario:token@host) antes de guardar.
  return mascarar(util.replace(/(\w+:\/\/)[^@\s/]+@/g, '$1')).slice(0, 300);
}

/** Tira a árvore de um commit (a pasta do projeto, num monorepo) para `destino`, sem tocar no índice nem na pasta. */
export function extrairArvore(git: Git, arvore: string, destino: string, indice: string): void {
  if (existsSync(destino)) rmSync(destino, { recursive: true, force: true });
  mkdirSync(destino, { recursive: true });
  const env = { GIT_INDEX_FILE: indice, GIT_LFS_SKIP_SMUDGE: '1' };
  try {
    git(['read-tree', arvore], { env, timeout: 120_000 });
    git([`--work-tree=${destino}`, 'checkout-index', '--all', '--force'], { env, timeout: 300_000 });
  } finally {
    rmSync(indice, { force: true });
  }
}

/** A pasta é a árvore da produção deste projeto (só esta o Ronda apaga e escreve)? */
function ehArvoreDaProducao(dadosDir: string, pasta: string): boolean {
  const esperada = resolve(pastasDaProducao(dadosDir).codigo);
  return resolve(pasta) === esperada && esperada.includes(`${sep}.ronda${sep}dados${sep}producao${sep}`);
}

/**
 * Prepara o código que a inspeção lê: descobre a branch de produção (na primeira vez), faz o fetch dela, tira a
 * árvore de `<remoto>/<branch>` para `.ronda/dados/producao/codigo/` (só quando o commit mudou) e grava o que leu.
 * Sem git ou sem remoto, a leitura é da pasta, e o estado diz por quê.
 */
export function prepararCodigo(r: { raiz: string; rondaDir: string; dadosDir: string }, opcoes: OpcoesDoCodigo = {}): CodigoLido {
  const git = opcoes.git ?? gitDe(r.raiz);
  const agora = opcoes.agora ?? new Date();
  const p = pastasDaProducao(r.dadosDir);
  const antes = lerCodigoLido(r.dadosDir);
  let erroDoFetch: string | undefined;
  const naPasta = (motivo: string): CodigoLido => {
    const c: CodigoLido = { versao: 1, origem: 'pasta', pasta: r.raiz, lido_em: agora.toISOString(), motivo, ...(erroDoFetch ? { fetch: 'falhou' as const, fetch_erro: erroDoFetch } : {}) };
    mkdirSync(p.dir, { recursive: true });
    writeFileAtomic(p.estado, `${JSON.stringify(c, null, 2)}\n`);
    return c;
  };
  if (tenta(git, ['rev-parse', '--is-inside-work-tree']) !== 'true') return naPasta('a pasta não é um repositório git');

  const modo = opcoes.fetch ?? 'auto';
  let producao = opcoes.descobrirDeNovo ? undefined : lerProducao(r.rondaDir);
  if (!producao) {
    const d = descobrirProducao(r.raiz, { git, rede: modo !== 'nunca', agora });
    if ('semProducao' in d) return naPasta(d.semProducao);
    producao = d.producao;
    if (opcoes.gravarDescoberta !== false) gravarProducao(r.rondaDir, producao);
  } else if ((producao.regras ?? 1) < REGRAS_DA_DESCOBERTA && producao.forca !== 'forte') {
    // A descoberta de regras antigas que não foi forte: as regras novas podem achar o deploy de verdade.
    producao = refazerDescoberta(r, producao, { git, agora, gravar: opcoes.gravarDescoberta !== false });
  }
  const { remoto } = producao;
  let branch = producao.branch;

  // O fetch: só a branch de produção, sem tags, sem pedir senha.
  let fetch: CodigoLido['fetch'] = 'pulado';
  let fetchOkEm = antes?.fetch_ok_em;
  const recente = fetchOkEm && agora.getTime() - Date.parse(fetchOkEm) < MINUTOS_ENTRE_FETCH * 60_000 && antes?.branch === branch;
  const buscar = (b: string): boolean => {
    try {
      git(['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', remoto, `+refs/heads/${b}:refs/remotes/${remoto}/${b}`], { timeout: 90_000 });
      erroDoFetch = undefined;
      return true;
    } catch (err) {
      erroDoFetch = resumoDoErroDoGit(err);
      return false;
    }
  };
  if (modo === 'sempre' || (modo === 'auto' && !recente)) {
    fetch = buscar(branch) ? 'ok' : 'falhou';
    if (fetch === 'ok') fetchOkEm = agora.toISOString();
    // O banco que publica de outra branch: a correção só vale no ar quando chega também nela.
    const doBanco = producao.banco?.branch;
    if (fetch === 'ok' && doBanco && doBanco !== branch) {
      const ok = buscar(doBanco);
      if (!ok) erroDoFetch = undefined; // a branch do banco que não responde não derruba a leitura do código
    }
  }
  const ref = (b: string) => `refs/remotes/${remoto}/${b}`;
  let commit = tenta(git, ['rev-parse', '--verify', '--quiet', `${ref(branch)}^{commit}`]);
  let aviso = '';
  if (!commit && producao.forca !== 'fraca') {
    // A branch que o deploy nomeia não existe no remoto: cai na principal, e diz.
    const padrao = branchPadrao(git, remoto, { rede: modo !== 'nunca' });
    if (padrao && padrao !== branch) {
      if (modo !== 'nunca' && buscar(padrao)) fetchOkEm = agora.toISOString();
      const c = tenta(git, ['rev-parse', '--verify', '--quiet', `${ref(padrao)}^{commit}`]);
      if (c) {
        aviso = ` (a branch ${branch}, que ${producao.quem_publica ?? 'o deploy'} usa, não existe no remoto; li a principal, ${padrao})`;
        branch = padrao;
        commit = c;
      }
    }
  }
  if (!commit) return naPasta(`não achei a branch ${branch} no remoto ${remoto}${fetch === 'falhou' ? ' (e o git fetch não respondeu)' : ''}`);

  const prefixo = (tenta(git, ['rev-parse', '--show-prefix']) ?? '').replace(/\\/g, '/').replace(/\/$/, '');
  const arvore = prefixo ? `${commit}:${prefixo}` : `${commit}^{tree}`;
  if (tenta(git, ['cat-file', '-t', arvore]) !== 'tree') return naPasta(`a branch ${branch} do remoto ainda não tem a pasta ${prefixo} do projeto`);
  const info = (tenta(git, ['log', '-1', '--format=%h%x09%cI', commit]) ?? '').split('\t');
  const curto = info[0] || commit.slice(0, 7);
  const data = info[1] ?? '';

  if (!ehArvoreDaProducao(r.dadosDir, p.codigo)) throw new Error(`a pasta do código da produção (${p.codigo}) não está em .ronda/dados/producao: recusado.`);
  const jaTem = antes?.origem === 'producao' && antes.commit === commit && existsSync(p.codigo);
  if (!jaTem) {
    mkdirSync(p.dir, { recursive: true });
    // O git escreve a árvore pelo topo do repositório (num monorepo, o prefixo já veio na árvore).
    const topo = tenta(git, ['rev-parse', '--show-toplevel']);
    const gitDoTopo = topo && !opcoes.git ? gitDe(topo) : git;
    extrairArvore(gitDoTopo, arvore, p.codigo, p.indice);
  }
  const anterior = antes?.origem === 'producao' && antes.commit && antes.commit !== commit ? { commit: antes.commit, curto: antes.curto ?? antes.commit.slice(0, 7), ...(antes.data ? { data: antes.data } : {}) } : antes?.anterior && antes.commit === commit ? antes.anterior : undefined;
  const c: CodigoLido = {
    versao: 1,
    origem: 'producao',
    pasta: p.codigo,
    lido_em: agora.toISOString(),
    remoto,
    branch,
    commit,
    curto,
    data,
    forca: producao.forca,
    ...(producao.quem_publica ? { quem_publica: producao.quem_publica } : {}),
    evidencia: `${producao.evidencia}${aviso}`,
    fetch,
    ...(fetchOkEm ? { fetch_ok_em: fetchOkEm } : {}),
    ...(fetch === 'falhou' && erroDoFetch ? { fetch_erro: erroDoFetch } : {}),
    ...(anterior ? { anterior } : {}),
  };
  writeFileAtomic(p.estado, `${JSON.stringify(c, null, 2)}\n`);
  return c;
}

/** Grava de volta o estado (depois de conferir as migrations, por exemplo). */
export function gravarCodigoLido(dadosDir: string, c: CodigoLido): void {
  const p = pastasDaProducao(dadosDir);
  mkdirSync(p.dir, { recursive: true });
  writeFileAtomic(p.estado, `${JSON.stringify(c, null, 2)}\n`);
}

/** O resumo do que foi lido, para ir junto da leitura e da inspeção da área. */
export type ResumoDoCodigo = Pick<CodigoLido, 'origem' | 'branch' | 'commit' | 'curto' | 'data'>;
export const resumoDoCodigo = (c: CodigoLido): ResumoDoCodigo => ({
  origem: c.origem,
  ...(c.branch ? { branch: c.branch } : {}),
  ...(c.commit ? { commit: c.commit } : {}),
  ...(c.curto ? { curto: c.curto } : {}),
  ...(c.data ? { data: c.data } : {}),
});

const dataBr = (iso: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
};

/**
 * A frase do painel, em palavras simples: "Reflete o que está no ar: a branch main, que a Vercel publica, versão
 * abc1234, de 03/12/2026." Na suposição fraca, diz que é a branch principal do repositório.
 */
export function fraseDoAr(c: CodigoLido | undefined): string {
  if (!c) return 'O Ronda ainda não leu o código do que está no ar: o próximo /ronda lê.';
  if (c.origem === 'pasta') return `Reflete o código desta pasta, não necessariamente o que está no ar: ${c.motivo ?? 'não achei o repositório remoto'}.`;
  const versao = `versão ${c.curto}${c.data ? `, de ${dataBr(c.data)}` : ''}`;
  const base =
    c.forca === 'fraca'
      ? `Reflete a branch principal do repositório, ${c.branch} (${versao}): não achei como o sistema é publicado, então considerei que o que está no ar é a branch principal.`
      : `Reflete o que está no ar: a branch ${c.branch}, que ${c.quem_publica ?? 'é publicada'}, ${versao}.`;
  const fetch = c.fetch === 'falhou' ? ` Não consegui atualizar com o repositório agora; é a versão da última atualização${c.fetch_ok_em ? `, de ${dataBr(c.fetch_ok_em)}` : ''}.` : '';
  return `${base}${fetch}`;
}

// ---------------------------------------------------------------------------------------------------------
// 3. A produção andou: as áreas que ficaram desatualizadas

export interface AreaParaConferir {
  nome: string;
  /** Os arquivos ou pastas das partes da área (o "onde" de partes.json). */
  caminhos: readonly string[];
  /** Os nomes das partes como estão no código: um arquivo de esquema (SQL, Prisma, regras) que cita um deles toca a área. */
  nomes: readonly string[];
}

/** Os arquivos que mudaram entre dois commits, relativos à pasta do projeto (num monorepo, só os dela). */
export function mudouEntre(git: GitOuConsultas, de: string, para: string): string[] | undefined {
  return consultasDe(git).mudancas([[de, para]]).get(`${de} ${para}`);
}

/** O texto de cada arquivo da versão do ar, lido uma vez só por rodada (muitas partes perguntam pelo mesmo esquema). */
function leitorDoAr(pasta: string): (arq: string) => string | undefined {
  const lidos = new Map<string, string | undefined>();
  return (f) => {
    if (!lidos.has(f)) lidos.set(f, texto(join(pasta, ...f.split('/'))));
    return lidos.get(f);
  };
}

const escapar = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * O arquivo que não roda no ar: os testes (a pasta de testes, o `.test.`/`.spec.`, os testes SQL), os tipos gerados
 * a partir do banco (que citam todas as tabelas de uma vez) e a documentação. Ele muda o tempo todo sem mudar nada do
 * que está publicado, então não deixa uma área (nem uma parte) desatualizada.
 */
export function naoRodaNoAr(arquivo: string): boolean {
  const f = arquivo.replace(/\\/g, '/').toLowerCase();
  const nome = f.split('/').pop() ?? f;
  if (/(^|\/)(tests?|__tests__|__mocks__|specs?|e2e|cypress|playwright|fixtures?)\//.test(f)) return true;
  if (/[._-](test|spec)\.[a-z0-9]+$/.test(nome) || /^test_.*\.py$/.test(nome)) return true;
  if (/\.d\.ts$/.test(nome) || /(^|[._-])(database|supabase|db)[._-]types?\.[a-z]+$/.test(nome) || /\.(generated|gen)\.[a-z]+$/.test(nome)) return true;
  if (/(^|\/)(generated|__generated__)\//.test(f)) return true;
  if (/\.(md|mdx|markdown|txt|rst|adoc)$/.test(nome) || /(^|\/)docs?\//.test(f)) return true;
  return false;
}

/**
 * O que, entre os arquivos que mudaram, toca a área: o que está nos caminhos das partes dela, e o arquivo de esquema
 * (SQL, Prisma, regras do banco) que cita o nome de uma parte dela. `lerTexto` lê o arquivo na versão nova. O que não
 * roda no ar (os testes, os tipos gerados, a documentação: `naoRodaNoAr`) nunca toca.
 */
export function tocaAArea(a: AreaParaConferir, arquivos: readonly string[], lerTexto: (arq: string) => string | undefined): string[] {
  const nomes = a.nomes.map((n) => n.replace(/^[a-z_]+\./i, '').trim()).filter((n) => n.length >= 3 && /^[\w-]+$/.test(n));
  const re = nomes.length ? new RegExp(`(^|[^A-Za-z0-9_])(${nomes.map(escapar).join('|')})(?![A-Za-z0-9_])`, 'i') : undefined;
  return arquivos.filter((f) => {
    if (naoRodaNoAr(f)) return false;
    const noCaminho = a.caminhos.some((p) => {
      const x = p.replace(/^\.\//, '').replace(/\/+$/, '');
      return x !== '' && (f === x || f.startsWith(`${x}/`));
    });
    if (noCaminho) return true;
    if (/\.(sql|prisma|rules|graphql|gql)$/i.test(f) && re) {
      const t = lerTexto(f);
      return t !== undefined && re.test(t);
    }
    return false;
  });
}

/**
 * As áreas olhadas numa versão que não é a de agora e cujo código mudou depois: área → os arquivos que mudaram.
 * Só lê o git local (o fetch já foi feito). Sem a produção lida, nenhuma.
 */
export function areasDesatualizadas(
  raiz: string,
  areas: readonly AreaParaConferir[],
  olhadas: ReadonlyMap<string, { commit?: string }>,
  atual: CodigoLido | undefined,
  opcoes: { git?: GitOuConsultas } = {},
): Map<string, string[]> {
  const out = new Map<string, string[]>();
  if (atual?.origem !== 'producao' || !atual.commit) return out;
  const para = atual.commit;
  const pares = [...new Set(areas.map((a) => olhadas.get(a.nome)?.commit).filter((de): de is string => Boolean(de) && de !== para))].map((de) => [de, para] as const);
  if (!pares.length) return out;
  // Uma consulta só para todas as versões em que as áreas foram olhadas.
  const porCommit = consultasDe(opcoes.git ?? gitDe(raiz)).mudancas(pares);
  const ler = leitorDoAr(atual.pasta);
  for (const a of areas) {
    const de = olhadas.get(a.nome)?.commit;
    if (!de || de === para) continue;
    const mudou = porCommit.get(`${de} ${para}`);
    if (!mudou?.length) continue;
    const tocados = tocaAArea(a, mudou, ler);
    if (tocados.length) out.set(a.nome, tocados);
  }
  return out;
}

/** O que a conta da parte precisa: o id, o nome no código, a área e onde ela está. */
export interface ParteParaConferir {
  id: string;
  nome: string;
  area: string;
  onde?: readonly string[];
}

/**
 * As partes cuja última olhada não é mais a do que está no ar: a olhada foi numa versão anterior (o `versao` dela, o
 * commit curto) e o código da parte mudou depois, pelos caminhos dela (o "onde") ou por um esquema que cita o nome
 * dela. Quando não dá para saber parte a parte (a olhada sem versão, a versão que o git daqui não conhece, ou a parte
 * sem "onde" e nada que a cite), vale a área: a parte de uma área desatualizada (`areasVelhas`) não conta. A parte
 * pulada fica de fora: ela já não conta como conferida. Só lê o git local; sem a produção lida, nenhuma.
 */
export function partesDesatualizadas(
  raiz: string,
  partes: readonly ParteParaConferir[],
  olhadas: Readonly<Record<string, { versao?: string; resultado: string }>>,
  atual: CodigoLido | undefined,
  areasVelhas: ReadonlyMap<string, unknown>,
  opcoes: { git?: GitOuConsultas } = {},
): Set<string> {
  const out = new Set<string>();
  if (atual?.origem !== 'producao' || !atual.commit) return out;
  const para = atual.commit;
  const vale = (v: string | undefined): v is string => Boolean(v) && !para.startsWith(v!) && v !== atual.curto;
  // As versões das olhadas que não são a do ar, todas numa consulta só.
  const versoes = new Set<string>();
  for (const p of partes) {
    const o = olhadas[p.id];
    if (o && o.resultado !== 'pulada' && vale(o.versao)) versoes.add(o.versao);
  }
  const porVersao = versoes.size ? consultasDe(opcoes.git ?? gitDe(raiz)).mudancas([...versoes].map((v) => [v, para] as const)) : new Map<string, string[] | undefined>();
  const mudouDesde = (v: string) => porVersao.get(`${v} ${para}`);
  const ler = leitorDoAr(atual.pasta);
  for (const p of partes) {
    const o = olhadas[p.id];
    if (!o || o.resultado === 'pulada') continue;
    const v = o.versao;
    if (v && (atual.commit.startsWith(v) || v === atual.curto)) continue;
    const mudou = v ? mudouDesde(v) : undefined;
    if (mudou === undefined) {
      if (areasVelhas.has(p.area)) out.add(p.id);
      continue;
    }
    if (!mudou.length) continue;
    const tocados = tocaAArea({ nome: p.id, caminhos: p.onde ?? [], nomes: [p.nome] }, mudou, ler);
    if (tocados.length || (!p.onde?.length && areasVelhas.has(p.area))) out.add(p.id);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------
// 4. A correção só vale no ar

/**
 * Os commits de correção que já estão no que foi publicado (`ref`, o commit da produção lido): sim se o commit entrou
 * na branch (está na história dela) ou, depois de um squash, de um rebase ou de um commit de release com a mesma
 * árvore e outra história, se cada arquivo que ele criou ou mudou está na produção com o mesmo conteúdo. undefined
 * quando não dá para saber (sem git, commit que não existe aqui). Todos de uma vez: no máximo quatro processos do git,
 * qualquer que seja o número de achados.
 */
export function correcoesPublicadas(git: GitOuConsultas, commits: readonly string[], ref: string): Map<string, boolean | undefined> {
  const c = consultasDe(git);
  const out = new Map<string, boolean | undefined>();
  const ids = c.objetos([...commits.map((x) => `${x}^{commit}`), `${ref}^{commit}`]);
  const doRef = ids.get(`${ref}^{commit}`);
  const existentes = new Map<string, string>();
  for (const x of commits) {
    const id = ids.get(`${x}^{commit}`);
    if (!doRef || !id) out.set(x, undefined);
    else existentes.set(x, id);
  }
  if (!existentes.size) return out;
  const historia = c.ancestrais(doRef!);
  // Fora da história da produção: pode ter entrado por squash, rebase ou num commit de release.
  const fora = [...existentes].filter(([, id]) => !historia?.has(id));
  for (const [x, id] of existentes) if (historia?.has(id)) out.set(x, true);
  if (!fora.length) return out;
  const arquivos = c.arquivosDosCommits(fora.map(([, id]) => id));
  const criados = new Map(fora.map(([, id]) => [id, (arquivos.get(id) ?? []).filter((a) => a.status === 'A' || a.status === 'M').map((a) => a.arquivo)]));
  const blobs = c.objetos([...criados].flatMap(([id, fs]) => fs.flatMap((f) => [`${id}:${f}`, `${doRef}:${f}`])));
  for (const [x, id] of fora) {
    const fs = criados.get(id)!;
    out.set(x, fs.length > 0 && fs.every((f) => blobs.get(`${id}:${f}`) !== undefined && blobs.get(`${id}:${f}`) === blobs.get(`${doRef}:${f}`)));
  }
  return out;
}

/** Como `correcoesPublicadas`, para um commit só. */
export function correcaoPublicada(git: GitOuConsultas, commit: string, ref: string): boolean | undefined {
  return correcoesPublicadas(git, [commit], ref).get(commit);
}

/** Os arquivos que o commit criou, mudou ou apagou (relativos ao projeto, num monorepo só os dele). */
function arquivosDoCommit(c: ConsultasAoGit, commit: string): string[] {
  const prefixo = c.prefixo();
  const id = c.objetos([`${commit}^{commit}`]).get(`${commit}^{commit}`);
  if (!id) return [];
  return (c.arquivosDosCommits([id]).get(id) ?? [])
    .map((a) => a.arquivo)
    .filter((x) => !prefixo || x.startsWith(prefixo))
    .map((x) => (prefixo ? x.slice(prefixo.length) : x));
}

/** O arquivo está num dos caminhos (pasta ou arquivo)? */
export const noCaminho = (arquivo: string, caminhos: readonly string[]): boolean => caminhos.some((c) => arquivo === c || arquivo.startsWith(`${c}/`));

export type NoAr = 'publicada' | 'aguardando' | 'aguardando-banco';

/**
 * As correções estão no ar? Como `correcoesPublicadas`, e, quando o banco e as funções do servidor publicam por outro
 * caminho (`producao.banco`), a correção que mexe neles só está no ar quando chegou também lá: à branch do banco,
 * ou ao commit até onde a pessoa disse que o banco foi publicado. 'aguardando-banco': chegou ao resto, falta o banco.
 * undefined quando não dá para saber. Todas juntas, com as consultas ao git em lote.
 */
export function correcoesNoAr(git: GitOuConsultas, commits: readonly string[], ref: string, producao?: Pick<Producao, 'remoto' | 'banco'>): Map<string, NoAr | undefined> {
  const c = consultasDe(git);
  const noResto = correcoesPublicadas(c, commits, ref);
  const out = new Map<string, NoAr | undefined>();
  const banco = producao?.banco;
  const doBanco: string[] = [];
  for (const x of commits) {
    const r = noResto.get(x);
    if (r === undefined) out.set(x, undefined);
    else if (!r) out.set(x, 'aguardando');
    else if (!banco || !arquivosDoCommit(c, x).some((f) => noCaminho(f, banco.caminhos))) out.set(x, 'publicada');
    else doBanco.push(x);
  }
  if (!doBanco.length) return out;
  const refDoBanco = banco!.branch ? `refs/remotes/${producao!.remoto}/${banco!.branch}` : banco!.publicado_ate;
  const noBanco = refDoBanco ? correcoesPublicadas(c, doBanco, refDoBanco) : new Map<string, boolean | undefined>();
  for (const x of doBanco) out.set(x, noBanco.get(x) ? 'publicada' : 'aguardando-banco');
  return out;
}

/** Como `correcoesNoAr`, para um commit só. */
export function correcaoNoAr(git: GitOuConsultas, commit: string, ref: string, producao?: Pick<Producao, 'remoto' | 'banco'>): NoAr | undefined {
  return correcoesNoAr(git, [commit], ref, producao).get(commit);
}

/** Grava (ou tira, com undefined) o banco que publica à parte em producao.json. */
export function gravarBanco(rondaDir: string, banco: BancoAParte | undefined): Producao | undefined {
  const p = lerProducao(rondaDir);
  if (!p) return undefined;
  const { banco: _b, ...resto } = p;
  const novo: Producao = banco ? { ...resto, banco } : resto;
  gravarProducao(rondaDir, novo);
  return novo;
}

/**
 * A pista de que o banco publica à parte: o código no ar tem as migrations ou as funções do servidor, e o deploy que
 * o Ronda achou não fala delas. Devolve os caminhos, para o Claude decidir (nunca uma pergunta à pessoa).
 */
export function bancoTalvezAParte(pasta: string, producao: Pick<Producao, 'evidencia' | 'quem_publica' | 'outras' | 'banco'>): string[] {
  if (producao.banco) return [];
  const texto = [producao.evidencia, producao.quem_publica ?? '', ...(producao.outras ?? [])].join(' ');
  if (/supabase|migra|prisma|db push|banco/i.test(texto)) return [];
  return ['supabase/migrations', 'supabase/functions', 'prisma/migrations', 'db/migrate'].filter((c) => existsSync(join(pasta, ...c.split('/'))));
}
