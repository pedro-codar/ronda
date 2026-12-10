// `ronda producao [atualizar|ver|descobrir]`: o que está no ar. É o primeiro passo de toda rodada.
//
//   atualizar (o padrão) descobre a branch de produção na primeira vez (sem perguntar nada), faz o fetch dela, tira
//             o código de <remoto>/<branch> para .ronda/dados/producao/codigo e, se a produção andou desde a última
//             inspeção de uma área, diz quais áreas ficaram desatualizadas (pelas partes de cada uma). Liga a
//             correção dos achados abertos que um commit marca com "Ronda: F-NNN" (src/marca.ts).
//   ver       o que foi lido da última vez, sem buscar nada
//   descobrir refaz a descoberta da branch de produção (o deploy mudou) e atualiza
//   banco     o banco e as funções do servidor publicam por outro caminho: --caminho <pasta> (uma ou mais) [--branch
//             <b>] grava em producao.json; --commit <hash> diz até onde o banco já foi publicado; --nao tira (o banco
//             publica junto com o resto); sem nada, mostra. A correção que mexe nesses caminhos só conta como
//             publicada quando chega também lá.
import { loadInspections } from '../achados.ts';
import { fraseDaRetomada, lerCobertura, lerRodada } from '../cobertura.ts';
import { withLock } from '../lock.ts';
import { fraseDaLigacao, ligarCorrecoesPelaMarca } from '../marca.ts';
import { areasDesatualizadas, bancoTalvezAParte, fraseDoAr, gitDe, gravarBanco, lerCodigoLido, lerProducao, prepararCodigo, type AreaParaConferir, type BancoAParte, type CodigoLido, type Git, type OpcoesDoCodigo } from '../producao.ts';
import type { Partes } from '../partes.ts';
import { lerPartesSe } from '../partes.ts';
import { arquivosDoEstado, projetoDe, UsageError, type Saida } from './comum.ts';
import { linhaDasConexoes } from './conexao.ts';

export interface OpcoesDaProducao {
  agora?: Date;
  /** No "banco": os caminhos que publicam à parte, a branch de onde publicam, o commit até onde já foram, ou tirar. */
  caminhos?: string[];
  branch?: string;
  commit?: string;
  nao?: boolean;
  /** Nos testes: o git e o fetch. */
  codigo?: Pick<OpcoesDoCodigo, 'git' | 'fetch'>;
}

function fraseDoBanco(b: BancoAParte): string {
  const ate = b.branch ? `a correção que mexe neles só conta como publicada quando chega à branch ${b.branch}` : b.publicado_ate ? `publicado até o commit ${b.publicado_ate.slice(0, 7)}${b.publicado_em ? ` (${b.publicado_em.slice(0, 10)})` : ''}; a correção que mexe neles e veio depois espera` : 'a correção que mexe neles espera até a pessoa dizer que publicou o banco ("producao banco --commit <hash>")';
  return `O banco e as funções do servidor publicam por outro caminho (${b.caminhos.join(', ')}): ${ate}.`;
}

function linhasDoCodigo(c: CodigoLido, rondaDir: string): string[] {
  const out = [fraseDoAr(c)];
  if (c.origem === 'producao') {
    out.push(`Como o Ronda sabe: ${c.evidencia}.`);
    const p = lerProducao(rondaDir);
    if (p?.outras?.length) out.push(`Outras pistas de deploy: ${p.outras.join('; ')}.`);
    out.push(`O código do que está no ar está em ${c.pasta}: leia dali, não da pasta de trabalho (mudança não enviada não está no ar).`);
    if (p?.banco) out.push(fraseDoBanco(p.banco));
    else if (p) {
      const talvez = bancoTalvezAParte(c.pasta, p);
      if (talvez.length)
        out.push(`O deploy que o Ronda achou não fala do banco, e o código no ar tem ${talvez.join(', ')}. Se o banco publica por outro caminho (um envio separado), diga ao Ronda, sem perguntar à pessoa: "producao banco ${talvez.map((x) => `--caminho ${x}`).join(' ')}" (e --branch, se for de outra branch); senão, a correção de banco aparece como publicada assim que chega à branch.`);
    }
  }
  return out;
}

function runBanco(p: { raiz: string; rondaDir: string }, o: OpcoesDaProducao, out: Saida, git: Git): number {
  const atual = lerProducao(p.rondaDir);
  if (!atual) throw new UsageError('o Ronda ainda não sabe de onde sai o que está no ar: rode "producao" antes.');
  if (o.nao) {
    gravarBanco(p.rondaDir, undefined);
    out('Anotado: o banco publica junto com o resto. A correção vale no ar quando chega à branch de produção.');
    return 0;
  }
  if (!o.caminhos?.length && !o.branch && !o.commit) {
    out(atual.banco ? fraseDoBanco(atual.banco) : 'O banco publica junto com o resto (nada anotado em producao.json).');
    return 0;
  }
  const caminhos = o.caminhos?.length ? o.caminhos.map((c) => c.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '')) : atual.banco?.caminhos;
  if (!caminhos?.length) throw new UsageError('diga os caminhos que publicam à parte: producao banco --caminho supabase/migrations --caminho supabase/functions.');
  if (caminhos.some((c) => !c || c.includes('..') || /^([A-Za-z]:|\/)/.test(c))) throw new UsageError('o caminho é relativo à pasta do projeto, sem "..".');
  let publicado: Pick<BancoAParte, 'publicado_ate' | 'publicado_em'> = atual.banco?.publicado_ate ? { publicado_ate: atual.banco.publicado_ate, ...(atual.banco.publicado_em ? { publicado_em: atual.banco.publicado_em } : {}) } : {};
  if (o.commit) {
    let hash: string;
    try {
      hash = git(['rev-parse', '--verify', '--quiet', `${o.commit}^{commit}`]);
    } catch {
      throw new UsageError(`o commit ${o.commit} não existe no git daqui: use o hash do que foi publicado no banco.`);
    }
    publicado = { publicado_ate: hash, publicado_em: (o.agora ?? new Date()).toISOString() };
  }
  const branch = o.branch ?? atual.banco?.branch;
  const banco: BancoAParte = { caminhos, ...(branch ? { branch } : {}), ...(branch ? {} : publicado) };
  gravarBanco(p.rondaDir, banco);
  out(`Anotado em producao.json. ${fraseDoBanco(banco)}`);
  return 0;
}

/** As áreas, com os caminhos e os nomes das partes de cada uma. */
export function areasParaConferir(partes: Partes): AreaParaConferir[] {
  return partes.areas.map((a) => {
    const minhas = partes.partes.filter((p) => p.area === a.nome);
    return { nome: a.nome, caminhos: minhas.flatMap((p) => p.onde ?? []), nomes: minhas.map((p) => p.nome) };
  });
}

/** A versão (commit inteiro) em que cada área foi inspecionada pela última vez. */
export function versoesInspecionadas(inspecoesDir: string): Map<string, { commit?: string }> {
  const out = new Map<string, { commit?: string }>();
  for (const i of loadInspections(inspecoesDir)) out.set(i.area, i.commit ? { commit: i.commit } : {});
  return out;
}

export function runProducao(pasta: string | undefined, sub: string | undefined, opcoes: OpcoesDaProducao, out: Saida): number {
  const p = projetoDe(pasta, { criarDados: true });
  if (sub === 'ver') {
    const c = lerCodigoLido(p.dadosDir);
    if (!c) {
      out('O Ronda ainda não leu o que está no ar: rode "producao".');
      return 0;
    }
    for (const l of linhasDoCodigo(c, p.rondaDir)) out(l);
    out(`Lido em ${c.lido_em}.`);
    return 0;
  }
  if (sub === 'banco') return runBanco(p, opcoes, out, opcoes.codigo?.git ?? gitDe(p.raiz));
  if (sub !== undefined && sub !== 'atualizar' && sub !== 'descobrir') throw new UsageError('use: producao [atualizar] | producao ver | producao descobrir | producao banco [--caminho <pasta> ...] [--branch <b>] [--commit <hash>] [--nao].');

  // A mesma trava da atualização automática: as duas tiram o código do ar para a mesma pasta.
  const c = withLock('producao', () => prepararCodigo(p, { ...(opcoes.codigo ?? {}), fetch: opcoes.codigo?.fetch ?? 'sempre', ...(opcoes.agora ? { agora: opcoes.agora } : {}), descobrirDeNovo: sub === 'descobrir' }), { dir: p.arquivos.travas, what: 'ronda producao' });
  for (const l of linhasDoCodigo(c, p.rondaDir)) out(l);

  // O conserto feito em outra sessão: o commit com a marca "Ronda: F-NNN" liga a correção sozinho.
  const ligadas = ligarCorrecoesPelaMarca({ raiz: p.raiz, files: arquivosDoEstado(p) }, { ...(opcoes.agora ? { agora: opcoes.agora } : {}), ...(opcoes.codigo?.git ? { git: opcoes.codigo.git } : {}) });
  for (const l of ligadas) out(fraseDaLigacao(l));

  const { partes } = lerPartesSe(p.arquivos.partes);
  // O /ronda que começa com uma rodada aberta pela metade retoma aquela área.
  const aberta = lerRodada(p.arquivos.rodada);
  if (partes && aberta) out(fraseDaRetomada(aberta, partes, lerCobertura(p.arquivos.cobertura)).linha);
  if (partes && c.origem === 'producao') {
    const velhas = areasDesatualizadas(p.raiz, areasParaConferir(partes), versoesInspecionadas(p.arquivos.inspecoes), c, opcoes.codigo?.git ? { git: opcoes.codigo.git } : {});
    if (velhas.size) {
      out(`ÁREAS DESATUALIZADAS (${velhas.size}): o código delas mudou no que está no ar depois da última inspeção. O painel as marca; diga à pessoa numa linha e ofereça olhar de novo.`);
      for (const [nome, arquivos] of velhas) out(`  ${partes.areas.find((a) => a.nome === nome)?.titulo ?? nome} [${nome}]: ${arquivos.slice(0, 6).join(', ')}${arquivos.length > 6 ? ', ...' : ''}`);
    }
  }
  // As conexões: uma linha, e só quando alguma pede algo (nunca verificada, leitura vencida). Em dia, nada.
  const conexoes = linhaDasConexoes(p, opcoes.agora);
  if (conexoes) out(conexoes);
  return 0;
}
