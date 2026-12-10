// O brief de conserto: o achado vira um texto que qualquer sessão do Claude Code executa sozinha, sem conhecer o
// Ronda nem a inspeção. O conserto quase nunca acontece na conversa que inspecionou: vai para um card, para a
// sessão de um colega, para a PR de outra pessoa. O brief leva o que essa sessão precisa e não tem: a
// vulnerabilidade numa frase, onde está, a prova (o controle e a tentativa gravados), quem precisa continuar
// conseguindo, o conserto da classe no catálogo e como provar que fechou.
//
// Só monta o texto a partir do que já está gravado: nada de rede. Tudo passa por `mascarar` antes de sair.
// Fica em <projeto>/.ronda/dados/briefs/F-NNN.md.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DANGER_LABELS, nivelDe, type Danger, type FindingState } from './achados.ts';
import { lerPagina } from './catalogo.ts';
import { passoEmTexto, type Evidencia } from './evidencia.ts';
import { mascarar } from './guard.ts';
import { marcaDe } from './marca.ts';
import type { Negocio } from './negocio.ts';

export const PASTA_DOS_BRIEFS = 'briefs';

export interface EntradaDoBrief {
  achado: FindingState;
  evidencias: Evidencia[];
  negocio?: Negocio;
  /** A pasta do catálogo do Ronda (catalogo/). */
  catalogo: string;
}

/** As duas seções da classe que o conserto usa: como consertar e como provar que fechou. */
function secoesDaClasse(catalogo: string, classe: string | undefined): { titulo: string; consertar?: string; fechou?: string } | undefined {
  if (!classe) return undefined;
  const arq = join(catalogo, `${classe}.md`);
  if (!existsSync(arq)) return undefined;
  const p = lerPagina(readFileSync(arq, 'utf8'));
  return { titulo: p.titulo, ...(p.secoes.get('Como consertar') ? { consertar: p.secoes.get('Como consertar')!.trim() } : {}), ...(p.secoes.get('Como provar que fechou') ? { fechou: p.secoes.get('Como provar que fechou')!.trim() } : {}) };
}

export function montarBrief(e: EntradaDoBrief): string {
  const f = e.achado;
  const t = f.texto ?? {};
  const ator = e.negocio?.atores.find((a) => a.id === f.attacker);
  const regra = f.regra ? e.negocio?.regras.find((r) => r.id === f.regra) : undefined;
  // Todos que têm o que fazer no sistema, inclusive o mesmo tipo de ator de quem conseguiu o que não devia: o dono do
  // dado costuma ser um deles (um cliente lê o pedido de outro cliente).
  const legitimos = (e.negocio?.atores ?? []).filter((a) => a.pode.length);
  const classe = secoesDaClasse(e.catalogo, f.classe);
  const vazou = e.evidencias.filter((x) => x.veredito === 'vazou');
  const linhas = [
    `# Conserto: ${t.titulo ?? f.target} (${f.id})`,
    '',
    'Este texto foi gerado pelo Ronda, a inspeção de segurança deste projeto. Ele traz tudo o que você precisa para consertar sem ter acompanhado a inspeção.',
    '',
    '## A vulnerabilidade',
    '',
    `- **O que acontece:** ${t.descricao ?? t.titulo ?? f.target}`,
    ...(t.risco ? [`- **O risco:** ${t.risco}`] : []),
    `- **Onde:** a parte \`${f.target}\`, na área ${f.area}.${t.objetos?.length ? ` Objetos: ${t.objetos.map((o) => `\`${o}\``).join(', ')}.` : ''}`,
    `- **Quem consegue o que não devia:** ${ator ? `${ator.nome} (${f.attacker})` : f.attacker}.`,
    ...(regra ? [`- **A regra do negócio que quebra:** ${regra.texto}`] : []),
    `- **Gravidade:** ${f.danger ? DANGER_LABELS[f.danger as Danger] : 'sem gravidade'}; ${nivelDe(f)}.`,
    ...(t.causa ? [`- **A causa técnica:** ${t.causa}`] : []),
    '',
    '## A prova',
    '',
    ...(vazou.length
      ? vazou.flatMap((x) => [`${x.id} (${x.prova}):`, ...(x.controle ? [`- controle: ${passoEmTexto(x.controle)}`] : []), `- tentativa: ${passoEmTexto(x.tentativa)}`, `- ${x.conclusao}`, ''])
      : [f.prova ? `${f.prova}` : 'Ainda sem comprovação gravada: confirme antes de consertar.', '']),
    '## Quem precisa continuar conseguindo',
    '',
    ...(legitimos.length ? legitimos.map((a) => `- ${a.nome}: ${a.pode.join('; ')}.`) : ['- Quem tem direito ao que foi fechado (o controle da prova acima).']),
    '',
    'Antes de mudar, ache quem chama o que vai ser fechado (as telas, as rotas e as funções do servidor, os gatilhos, o agendador e os webhooks): cada um continua funcionando para quem tem direito.',
    '',
    '## O conserto',
    '',
    ...(t.corrigir ? [t.corrigir, ''] : []),
    ...(classe?.consertar ? [`Da classe "${classe.titulo}" do catálogo do Ronda:`, '', classe.consertar, ''] : []),
    'Regras do conserto, do jeito que o projeto já trabalha:',
    '',
    '- **O plano antes de mexer:** o que muda, quem pode ser afetado (quem chama, acima) e o risco. Se só fecha o caminho de quem não tem direito, faça. Se alguém com direito vai perceber, ou se algo pode quebrar, diga à pessoa em linguagem de negócio o que muda e para quem, com a sua recomendação, e pergunte; se ela disser para seguir a recomendação, siga.',
    '- **A mudança mínima e versionada** (uma migration nova, nunca editar uma que já rodou), compatível com o app que está no ar. Se a mesma causa aparece em outros lugares, corrija a causa uma vez.',
    '- **Teste antes de publicar, numa cópia, nunca na produção** (o ambiente local, o preview, o banco de teste): o mesmo ataque recusado, cada uso legítimo ainda funcionando, os testes e o build do projeto passando. Sem como testar antes, diga isso à pessoa, com o risco e o que conferir logo depois de publicar.',
    '- **Diga como desfazer** (a migration inversa, o commit a reverter) caso algo dê errado depois de publicado.',
    '- **Não aplique em produção sem a pessoa.**',
    '',
    '## O teste de regressão',
    '',
    'Toda vulnerabilidade fechada deixa um teste no projeto, para ela não voltar calada. Antes de escrever, pergunte à pessoa, uma vez: "Posso deixar um teste de regressão para cada vulnerabilidade que eu consertar? Ele entra nos testes do projeto e avisa se ela voltar." (se ela já respondeu nesta leva de consertos, não pergunte de novo).',
    '',
    '- **No framework de teste que o projeto já usa:** ache-o pelos testes que já existem e pelo comando de teste do projeto, e escreva o teste do jeito e na pasta dos outros. Se o projeto não tem framework de teste, não instale nada: diga isso à pessoa numa frase e siga.',
    '- **Ele reproduz a prova acima:** a mesma tentativa de quem não devia, esperando a recusa, e o controle (quem tem direito) ainda conseguindo.',
    '- **Falha sem o conserto e passa com ele:** rode-o antes de consertar (tem de falhar, e pelo motivo da vulnerabilidade, não por erro do teste) e depois (tem de passar). O teste que passa sem o conserto não protege nada.',
    '- **Sem segredo e sem dado real:** nenhuma chave, senha ou token no arquivo, nenhum dado de cliente. Use as contas de teste que o Ronda criou ou os dados de exemplo que o projeto já tem (as fixtures, o seed), criados e apagados pelo próprio teste quando der.',
    '- **No mesmo commit do conserto**, para os dois andarem juntos.',
    '',
    `Anote no Ronda, na pasta onde ele roda: \`achado muda ${f.id} --teste <caminho do arquivo> --nota "..."\`. Sem teste (sem framework, ou a pessoa não quis): \`achado muda ${f.id} --sem-teste "<motivo>" --nota "..."\`. O painel mostra quais vulnerabilidades fechadas estão protegidas por teste.`,
    '',
    '## O commit do conserto',
    '',
    `Termine a mensagem do commit do conserto com esta linha, sozinha no último parágrafo (junto das outras linhas "Chave: valor", como o Co-Authored-By, se houver):`,
    '',
    '```',
    marcaDe([f.id]),
    '```',
    '',
    `É por ela que o Ronda acha o conserto sozinho e o painel passa a dizer "corrigida no código, aguardando publicação", até o commit chegar ao que está no ar. Só esta linha conta: "${f.id}" no título ou no meio do texto não liga nada. Um commit que conserta mais de um achado leva todos na mesma linha (\`${marcaDe([f.id, 'F-NNN'])}\`). Se a PR for mesclada com squash, confira que a linha ficou no fim da mensagem do commit final.`,
    '',
    '## Como provar que fechou',
    '',
    ...(classe?.fechou ? [classe.fechou, ''] : []),
    `Refaça a mesma prova${vazou[0] ? ` (${vazou[0].id})` : ''}: a mesma tentativa, agora recusada, e o controle ainda conseguindo. Se a tentativa foi sem login, ou se o conserto tira o acesso de quem não fez login, refaça também com uma conta logada sem direito ao dado (de outra empresa e, se o projeto tiver, de um papel externo): fechado só com as duas recusas. Grave o resultado no Ronda (\`evidencia grava\`, veredito "protegido") e feche: \`achado muda ${f.id} --estado fechado --evidencia E-NNN --nota "..."\`. Esses comandos rodam na pasta onde o Ronda roda (a que tem o \`.ronda/dados/\`); numa sessão sem ele, diga à pessoa que o conserto está pronto para refazer a prova. Commit sem a linha "${marcaDe([f.id])}": \`achado correcao ${f.id} --commit <hash>\`, na pasta do Ronda.`,
    '',
  ];
  return mascarar(linhas.join('\n'));
}
