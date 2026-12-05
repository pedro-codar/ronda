// `ronda aprendi`, `ronda proposta nova|lista|texto|enviada` e `ronda autorizar [ver|retirar]`.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { aprender, autorizar, lerAutorizacao, lerPropostas, marcarEnviada, PERGUNTA_DA_AUTORIZACAO, proporAoRonda, retirarAutorizacao } from '../automelhoria.ts';
import { nomesDoNegocio } from '../negocio.ts';
import { nomesDasPartes } from '../partes.ts';
import { nomeDoProjeto } from '../projeto.ts';
import { negocioDe, partesDe, projetoDe, UsageError, type Projeto, type Saida } from './comum.ts';

/** O repositório do Ronda, de onde a proposta vira uma issue (com o sim da pessoa). */
export function repositorioDoRonda(rondaDir: string): string {
  try {
    const p = JSON.parse(readFileSync(join(rondaDir, '.claude-plugin', 'plugin.json'), 'utf8')) as { repository?: unknown };
    if (typeof p.repository === 'string' && p.repository.startsWith('https://github.com/')) return p.repository.replace(/\/+$/, '');
  } catch {
    // sem o plugin.json: o padrão
  }
  return 'https://github.com/pedro-codar/ronda';
}

function nomesDoProjeto(p: Projeto): string[] {
  const negocio = negocioDe(p);
  return [nomeDoProjeto(p.raiz, negocio), ...nomesDoNegocio(negocio), ...nomesDasPartes(partesDe(p))];
}

export function runAprendi(pasta: string | undefined, o: { texto?: string; tipo?: string }, out: Saida): number {
  if (!o.texto) throw new UsageError('use: aprendi --tipo <negocio|sistema|inspecao|falso-alarme> --texto "<o que a rodada ensinou sobre este projeto>".');
  const p = projetoDe(pasta, { criarDados: true });
  const a = aprender(p.arquivos.aprendizado, o.tipo ?? 'inspecao', o.texto);
  out(`Guardado em .ronda/aprendizado.json (${a.data}, ${a.tipo}). Fica no projeto: o git desfaz, se for preciso.`);
  return 0;
}

export function runProposta(pasta: string | undefined, sub: string | undefined, args: string[], o: { titulo?: string; texto?: string; por?: string; ronda: string }, out: Saida): number {
  const p = projetoDe(pasta);
  const dir = p.arquivos.propostas;
  switch (sub) {
    case 'nova': {
      if (!o.titulo || !o.texto) throw new UsageError('use: proposta nova --titulo "..." --texto "<o conceito, sem código, sem nome de tabela, sem URL, sem dado>".');
      const x = proporAoRonda(dir, o.titulo, o.texto, nomesDoProjeto(p));
      out(`Proposta gravada em .ronda/propostas-para-o-ronda/${x.arquivo}. Ela não sai daqui sozinha: mostre o texto à pessoa e pergunte se pode enviar ao Ronda.`);
      return 0;
    }
    case 'lista': {
      const todas = lerPropostas(dir);
      if (!todas.length) out('Nenhuma proposta para o Ronda.');
      for (const x of todas) out(`${x.arquivo}: ${x.titulo} (${x.enviada ? `enviada em ${x.enviada.data}` : 'ainda não enviada'})`);
      return 0;
    }
    case 'texto': {
      const nome = args[0];
      const x = lerPropostas(dir).find((y) => y.arquivo === nome || y.arquivo === `${nome}.md`);
      if (!x) throw new UsageError(`use: proposta texto <arquivo> (${lerPropostas(dir).map((y) => y.arquivo).join(', ') || 'nenhuma proposta'}).`);
      const repo = repositorioDoRonda(o.ronda);
      out(`Título: ${x.titulo}`);
      out('');
      out(x.texto);
      out('');
      out(`Com o sim da pessoa, ela sai como uma issue em ${repo}: com o GitHub CLI, "gh issue create --repo ${repo.replace('https://github.com/', '')} --title <título> --body-file .ronda/propostas-para-o-ronda/${x.arquivo}"; sem ele, a pessoa abre ${repo}/issues/new e cola. Depois: "proposta enviada ${x.arquivo} --por <quem disse sim>".`);
      return 0;
    }
    case 'enviada': {
      const nome = args[0];
      if (!nome || !o.por) throw new UsageError('use: proposta enviada <arquivo> --por "<quem disse sim>" (só depois de a pessoa ver o texto e dizer sim).');
      const x = marcarEnviada(dir, nome, o.por, nomesDoProjeto(p));
      out(`${x.arquivo} marcada como enviada (${x.enviada!.data}, com o sim de ${x.enviada!.por}).`);
      return 0;
    }
    default:
      throw new UsageError('use: proposta nova | proposta lista | proposta texto <arquivo> | proposta enviada <arquivo> --por "...".');
  }
}

export function runAutorizar(pasta: string | undefined, sub: string | undefined, o: { por?: string }, out: Saida): number {
  const p = projetoDe(pasta, { criarDados: true });
  if (sub === 'ver') {
    const a = lerAutorizacao(p.dadosDir);
    out(a ? `Autorizado em ${a.data}, por ${a.por}: "${a.pergunta}".` : `Ainda sem autorização. A pergunta, uma vez só: "${PERGUNTA_DA_AUTORIZACAO}"`);
    return 0;
  }
  if (sub === 'retirar') {
    out(retirarAutorizacao(p.dadosDir) ? 'Autorização retirada: nenhuma comprovação até um novo sim.' : 'Não havia autorização gravada.');
    return 0;
  }
  if (sub !== undefined) throw new UsageError('use: autorizar --por "<quem disse sim>" | autorizar ver | autorizar retirar.');
  if (!o.por) throw new UsageError(`use: autorizar --por "<quem disse sim>", só depois do sim da pessoa à pergunta: "${PERGUNTA_DA_AUTORIZACAO}"`);
  const a = autorizar(p.dadosDir, o.por);
  out(`Autorização gravada (${a.data}, ${a.por}). Vale para as próximas rodadas: não pergunte de novo.`);
  return 0;
}
