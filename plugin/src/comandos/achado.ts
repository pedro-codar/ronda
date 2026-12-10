// `ronda achado novo|muda|correcao|brief|ver`: o registro dos achados. Nunca edite o achados.json à mão.
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { montarBrief, PASTA_DOS_BRIEFS } from '../brief.ts';
import { lerEvidencia, type Evidencia } from '../evidencia.ts';
import { writeFileAtomic } from '../lock.ts';
import { addFinding, caminhoDoTeste, changeFinding, DANGER_LABELS, nivelDe, registrarCorrecao, type Danger, type FindingState, type Nivel, type TextoDoAchado } from '../achados.ts';
import { achadosDe, arquivosDoEstado, negocioDe, partesDe, projetoDe, UsageError, type Projeto, type Saida } from './comum.ts';

export interface OpcoesDoAchado {
  parte?: string;
  area?: string;
  ator?: string;
  perigo?: string;
  nivel?: string;
  prova?: string;
  motivo?: string;
  regra?: string;
  classe?: string;
  estado?: string;
  nota?: string;
  commit?: string;
  titulo?: string;
  descricao?: string;
  risco?: string;
  corrigir?: string;
  causa?: string;
  objeto?: string[];
  /** As evidências gravadas (E-NNN). */
  evidencia?: string[];
  /** O teste de regressão que o conserto deixou no projeto (o caminho do arquivo). */
  teste?: string;
  /** O conserto ficou sem teste de regressão: o motivo. */
  'sem-teste'?: string;
  /** A pasta do catálogo do Ronda (para conferir a classe). */
  catalogo: string;
}

/** O nível como se escreve na linha de comando: comprovada, confirmada, suspeita. */
function nivel(x: string | undefined): Nivel | undefined {
  if (x === undefined) return undefined;
  const n = x.trim().toLowerCase();
  if (n === 'comprovada') return 'comprovada';
  if (n === 'confirmada' || n === 'confirmada pelo código' || n === 'confirmada-pelo-codigo') return 'confirmada pelo código';
  if (n === 'suspeita' || n === 'suspeita forte' || n === 'suspeita-forte') return 'suspeita forte';
  throw new UsageError('--nivel é comprovada, confirmada (o código sozinho prova) ou suspeita (suspeita forte, com --motivo).');
}

function texto(o: OpcoesDoAchado): TextoDoAchado | undefined {
  const t: TextoDoAchado = {
    ...(o.titulo ? { titulo: o.titulo } : {}),
    ...(o.descricao ? { descricao: o.descricao } : {}),
    ...(o.risco ? { risco: o.risco } : {}),
    ...(o.corrigir ? { corrigir: o.corrigir } : {}),
    ...(o.causa ? { causa: o.causa } : {}),
    ...(o.objeto?.length ? { objetos: o.objeto } : {}),
  };
  return Object.keys(t).length ? t : undefined;
}

function conferirClasse(classe: string | undefined, catalogo: string): void {
  if (classe && !existsSync(join(catalogo, `${classe}.md`))) throw new UsageError(`a classe "${classe}" não está no catálogo do Ronda (${catalogo}). Sem classe que sirva, deixe sem --classe.`);
}

/** A parte: o id ou o nome de partes.json, quando a lista existe; e a área sai dela, se não veio. */
function parteEArea(p: Projeto, parte: string, area: string | undefined): { target: string; area: string } {
  const partes = partesDe(p);
  const achada = partes?.partes.find((x) => x.id === parte || x.nome.toLowerCase() === parte.toLowerCase());
  if (partes && !achada) throw new UsageError(`"${parte}" não está em partes.json. Acrescente a parte à lista (e rode "partes conferir"), ou use o id de uma que existe.`);
  const a = area ?? achada?.area;
  if (!a) throw new UsageError('diga a área (--area).');
  return { target: achada?.id ?? parte, area: a };
}

const linha = (f: FindingState) =>
  `${f.id} [${f.status}${f.danger ? `, ${DANGER_LABELS[f.danger as Danger]}` : ''}, ${nivelDe(f)}] ${f.texto?.titulo ?? f.target} (${f.area}; ${f.attacker}${f.regra ? `; ${f.regra}` : ''})`;

export function runAchado(pasta: string | undefined, sub: string | undefined, ids: string[], o: OpcoesDoAchado, out: Saida): number {
  const p = projetoDe(pasta, { criarDados: true });
  const files = arquivosDoEstado(p);
  const atores = negocioDe(p)?.atores.map((a) => a.id);
  switch (sub) {
    case 'novo': {
      if (!o.parte || !o.ator || !o.perigo || !o.titulo || !o.nivel) {
        throw new UsageError('use: achado novo --parte <parte> --ator <ator> --perigo <critico|alto|medio|baixo> --nivel <comprovada|confirmada|suspeita> --titulo "<em linguagem de negócio>" (--evidencia E-NNN | --prova "<o trecho do código>" | --motivo "...") [--regra R-N] [--classe <classe>] [--area] [--descricao --risco --corrigir --causa --objeto].');
      }
      conferirClasse(o.classe, o.catalogo);
      const { target, area } = parteEArea(p, o.parte, o.area);
      const f = addFinding(
        {
          target,
          area,
          attacker: o.ator,
          danger: o.perigo,
          nivel: nivel(o.nivel)!,
          ...(o.prova ? { prova: o.prova } : {}),
          ...(o.motivo ? { motivo: o.motivo } : {}),
          ...(o.evidencia?.length ? { evidencias: o.evidencia } : {}),
          ...(o.regra ? { regra: o.regra } : {}),
          ...(o.classe ? { classe: o.classe } : {}),
          texto: texto(o)!,
        },
        files,
        atores,
      );
      out(`Registrado: ${linha(f)}`);
      if (f.regra && !negocioDe(p)?.regras.some((r) => r.id === f.regra)) out(`Aviso: ${f.regra} não está no mapa do negócio.`);
      if (nivelDe(f) !== 'suspeita forte' && f.regra) out(`Atualize ${f.regra} no negocio.json: "quebrada", com ${f.id} em "achados".`);
      return 0;
    }
    case 'muda': {
      const id = ids[0];
      if (!id || !o.nota) throw new UsageError('use: achado muda F-NNN --nota "<o que mudou e por quê>" [--estado aberto|fechado|aceito|descartado] [--nivel ...] [--prova ...] [--motivo ...] [--perigo ...] [--titulo ...] [--teste <caminho do teste de regressão> | --sem-teste "<motivo>"].');
      conferirClasse(o.classe, o.catalogo);
      // O teste de regressão é um arquivo que existe no projeto: o caminho inventado não protege nada.
      const teste = o.teste !== undefined ? caminhoDoTeste(o.teste) : undefined;
      if (teste !== undefined) {
        let ehArquivo = false;
        try {
          ehArquivo = statSync(join(p.raiz, ...teste.split('/'))).isFile();
        } catch {
          // não existe
        }
        if (!ehArquivo) throw new UsageError(`não achei o arquivo do teste em ${join(p.raiz, ...teste.split('/'))}: --teste é o caminho do teste de regressão, relativo à raiz do projeto, e o arquivo precisa existir.`);
      }
      const f = changeFinding(
        {
          id,
          note: o.nota,
          ...(o.estado ? { status: o.estado } : {}),
          ...(o.nivel ? { nivel: nivel(o.nivel)! } : {}),
          ...(o.prova ? { prova: o.prova } : {}),
          ...(o.evidencia?.length ? { evidencias: o.evidencia } : {}),
          ...(o.motivo ? { motivo: o.motivo } : {}),
          ...(o.perigo ? { danger: o.perigo } : {}),
          ...(o.parte ? { target: parteEArea(p, o.parte, o.area ?? 'x').target } : {}),
          ...(o.area ? { area: o.area } : {}),
          ...(o.ator ? { attacker: o.ator } : {}),
          ...(o.regra ? { regra: o.regra } : {}),
          ...(o.classe ? { classe: o.classe } : {}),
          ...(texto(o) ? { texto: texto(o)! } : {}),
          ...(teste !== undefined ? { teste } : {}),
          ...(o['sem-teste'] !== undefined ? { semTeste: o['sem-teste'] } : {}),
        },
        files,
        atores,
      );
      out(`Mudou: ${linha(f)}`);
      if (f.teste && teste !== undefined) out(`Teste de regressão anotado: ${f.teste.caminho}. O painel passa a dizer "protegida por teste".`);
      // A vulnerabilidade fechada sem teste volta calada: o lembrete é aqui, na hora de fechar (não recusa).
      if (o.estado === 'fechado' && nivelDe(f) !== 'suspeita forte' && !f.teste && !f.semTeste) {
        out(`Falta o teste de regressão de ${f.id}: sem ele, nada avisa se a vulnerabilidade voltar, e o painel a mostra como "sem teste". Com o teste escrito: achado muda ${f.id} --teste <caminho> --nota "...". Se não vai ter (o projeto não tem framework de teste, a pessoa não quis): achado muda ${f.id} --sem-teste "<motivo>" --nota "...".`);
      }
      return 0;
    }
    case 'correcao': {
      const id = ids[0];
      if (!id || !o.commit) throw new UsageError('use: achado correcao F-NNN --commit <hash do commit do conserto>. O commit que termina a mensagem com a linha "Ronda: F-NNN" não precisa disto: o "atualizar" e o "producao" ligam sozinhos.');
      const f = registrarCorrecao(id, o.commit, files);
      out(`${f.id} corrigido no código (commit ${o.commit.slice(0, 7)}): o painel diz "aguardando publicação" até o commit chegar ao que está no ar. Depois, refaça a comprovação, grave com "evidencia grava" e feche com "achado muda ${f.id} --estado fechado --evidencia E-NNN".${f.teste || f.semTeste ? '' : ` O teste de regressão do conserto: "achado muda ${f.id} --teste <caminho>" (ou --sem-teste "<motivo>").`}`);
      return 0;
    }
    case 'brief': {
      const id = ids[0];
      const f = achadosDe(p).find((x) => x.id === id);
      if (!id || !f) throw new UsageError(id ? `${id} não está no achados.json.` : 'use: achado brief F-NNN.');
      const evidencias = (f.evidencias ?? []).map((e) => lerEvidencia(p.dadosDir, e)).filter((e): e is Evidencia => !!e);
      const texto = montarBrief({ achado: f, evidencias, ...(negocioDe(p) ? { negocio: negocioDe(p)! } : {}), catalogo: o.catalogo });
      const dir = join(p.dadosDir, PASTA_DOS_BRIEFS);
      mkdirSync(dir, { recursive: true });
      writeFileAtomic(join(dir, `${f.id}.md`), texto);
      out(texto);
      out(`(gravado em ${join(dir, `${f.id}.md`)}: cole numa sessão do Claude Code que vai consertar)`);
      return 0;
    }
    case 'ver': {
      const todos = achadosDe(p);
      const lista = ids.length ? todos.filter((f) => ids.includes(f.id)) : todos;
      if (!lista.length) out(ids.length ? `Não achei ${ids.join(', ')}.` : 'Nenhum achado registrado.');
      for (const f of lista) {
        out(linha(f));
        if (ids.length) {
          if (f.prova) out(`  Prova: ${f.prova}`);
          if (f.evidencias?.length) out(`  Evidências: ${f.evidencias.join(', ')}${f.fechamento ? `; fechou com ${f.fechamento}` : ''}`);
          if (f.motivo) out(`  Motivo: ${f.motivo}`);
          if (f.teste) out(`  Teste de regressão: ${f.teste.caminho} (anotado em ${f.teste.em})`);
          if (f.semTeste) out(`  Sem teste de regressão: ${f.semTeste.motivo}`);
          for (const h of f.history) out(`  ${h.date} ${h.status}: ${h.note}`);
        }
      }
      return 0;
    }
    default:
      throw new UsageError('use: achado novo | achado muda F-NNN | achado correcao F-NNN --commit <hash> | achado brief F-NNN | achado ver [F-NNN ...].');
  }
}
