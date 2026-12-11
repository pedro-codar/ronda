// O painel: os três cartões, o placar por gravidade, o aviso das correções fora do ar, o status de cada área, as regras dela e o .ronda/ da
// 0.x, sem JavaScript.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { addFinding, DANGERS, O_QUE_DEFINE_A_GRAVIDADE, registrarCorrecao } from '../plugin/src/achados.ts';
import { registrarOlhadas } from '../plugin/src/cobertura.ts';
import { runSituacao } from '../plugin/src/comandos/situacao.ts';
import { lerSituacao } from '../plugin/src/painel/dados.ts';
import { AVISO_DO_LIMITE, FRASES, NENHUMA_FECHADA, paginaDaSituacao, texto } from '../plugin/src/painel/pagina.ts';
import { aprender } from '../plugin/src/aprendizado.ts';
import { autorizar } from '../plugin/src/autorizacao.ts';
import { novaPendencia } from '../plugin/src/pendencias.ts';
import { abrirPasta } from '../plugin/src/projeto.ts';
import { evidenciaDeTeste } from './apoio.ts';

const agora = new Date('2026-12-04T12:00:00Z');

function projeto() {
  const raiz = mkdtempSync(join(tmpdir(), 'ronda-painel-'));
  const ronda = join(raiz, '.ronda');
  mkdirSync(join(ronda, 'dados'), { recursive: true });
  return { raiz, ronda, dados: join(ronda, 'dados'), files: { findings: join(ronda, 'dados', 'achados.json'), locks: join(ronda, 'dados', 'travas') } };
}

test('os três cartões, o aviso das correções fora do ar, o status de cada área e as regras com o estado que os achados dão', () => {
  const p = projeto();
  writeFileSync(
    join(p.ronda, 'negocio.json'),
    JSON.stringify({
      versao: 1,
      sistema: 'Escola On-line',
      atores: [
        { id: 'aluno', nome: 'Aluno', pode: ['ver as próprias notas'], nao_pode: ['ver a nota de outro aluno'] },
        { id: 'professor', nome: 'Professor', pode: ['lançar notas da própria turma'], nao_pode: ['mudar nota de outra turma'] },
      ],
      valores: [{ nome: 'a mensalidade' }],
      regras: [
        { id: 'R-1', texto: 'Um aluno nunca vê a nota de outro aluno.', areas: ['notas'], estado: 'de-pe', testada_em: '2026-12-01', achados: ['F-001'] },
        { id: 'R-2', texto: 'Só o professor da turma muda a nota.', areas: ['turmas'], estado: 'nao-testada' },
        { id: 'R-3', texto: 'A mensalidade só baixa com o pagamento confirmado.', areas: ['pagamentos'], estado: 'de-pe', testada_em: '2026-12-02' },
      ],
    }),
  );
  writeFileSync(
    join(p.ronda, 'partes.json'),
    JSON.stringify({
      versao: 1,
      areas: [
        { nome: 'notas', titulo: 'Notas' },
        { nome: 'turmas', titulo: 'Turmas' },
        { nome: 'pagamentos', titulo: 'Pagamentos' },
        { nome: 'mural', titulo: 'Mural' },
      ],
      partes: [
        { id: 'rota notas', tipo: 'rota', nome: 'GET /notas/:id', area: 'notas' },
        { id: 'rota turmas', tipo: 'rota', nome: 'POST /turmas/:id/notas', area: 'turmas' },
        { id: 'rota pagamento', tipo: 'rota', nome: 'POST /pagamentos', area: 'pagamentos' },
        { id: 'rota mural', tipo: 'rota', nome: 'GET /mural', area: 'mural' },
      ],
    }),
  );
  const v = addFinding({ target: 'rota notas', area: 'notas', attacker: 'aluno', danger: 'alto', nivel: 'comprovada', evidencias: [evidenciaDeTeste(p.files, { parte: 'rota notas' })], regra: 'R-1', texto: { titulo: 'Um aluno vê a nota de outro aluno' } }, p.files);
  addFinding({ target: 'rota turmas', area: 'turmas', attacker: 'professor', danger: 'medio', nivel: 'suspeita forte', motivo: 'falta o sim para comprovar', texto: { titulo: 'Um professor muda a nota de outra turma' } }, p.files);
  const c = addFinding({ target: 'rota pagamento', area: 'pagamentos', attacker: 'aluno', danger: 'critico', nivel: 'comprovada', evidencias: [evidenciaDeTeste(p.files, { parte: 'rota pagamento' })], texto: { titulo: 'Um aluno baixa a mensalidade sem pagar' } }, p.files);
  registrarCorrecao(c.id, 'abc1234', p.files, '2026-12-04');
  registrarOlhadas(
    [
      { parte: 'rota notas', resultado: 'vulneravel', achados: [v.id] },
      { parte: 'rota mural', resultado: 'sem-vulnerabilidade', nota: 'só leitura de avisos públicos' },
    ],
    { partes: [{ id: 'rota notas', tipo: 'rota', nome: 'x', area: 'notas' }, { id: 'rota mural', tipo: 'rota', nome: 'y', area: 'mural' }] },
    join(p.dados, 'cobertura.json'),
    { agora },
  );
  mkdirSync(join(p.dados, 'inspecoes'));
  writeFileSync(join(p.dados, 'inspecoes', '2026-12-04-mural.json'), JSON.stringify({ date: '2026-12-04T11:00:00Z', area: 'mural', scope: 'área', who: 'teste' }));

  const s = lerSituacao(abrirPasta(p.raiz), { agora, semGit: true });
  assert.equal(s.projeto, 'Escola On-line');
  assert.deepEqual(s.numeros, { vulnerabilidades: 1, comprovadas: 1, confirmadas: 0, suspeitas: 1, aguardandoPublicacao: 1, porGravidade: { critico: 0, alto: 1, medio: 0, baixo: 0 }, semGravidade: 0 });
  assert.deepEqual(Object.fromEntries(s.areas.map((a) => [a.nome, a.status])), { notas: 'vulneravel', turmas: 'suspeitas', pagamentos: 'vulneravel', mural: 'limpa' });
  assert.deepEqual(s.conferido, { total: 4, conferidas: 2, puladas: 0, mudaram: 0, semVer: 0, pct: 50 });
  // O selo diz o nível e se a inspeção ficou incompleta (Pagamentos tem a parte sem conferir).
  assert.deepEqual(Object.fromEntries(s.areas.map((a) => [a.nome, a.selo])), {
    notas: 'Vulnerável · comprovada ao vivo',
    turmas: 'Com suspeitas · inspeção incompleta',
    pagamentos: 'Vulnerável · comprovada ao vivo · inspeção incompleta',
    mural: 'Nenhuma vulnerabilidade encontrada',
  });
  // R-1 estava de pé no mapa, mas o achado aberto e comprovado diz que quebrou.
  assert.deepEqual(Object.fromEntries(s.areas.flatMap((a) => a.regras.map((r) => [r.id, r.estado]))), { 'R-1': 'quebrada', 'R-2': 'nao-testada', 'R-3': 'de-pe' });
  assert.equal(s.areas.find((a) => a.nome === 'turmas')!.suspeitas[0]!.pedido, 'Ronda, comprove a suspeita F-002 (Um professor muda a nota de outra turma).');

  const html = paginaDaSituacao(s, 'ronda 1.0.0');
  assert.match(html, /script-src 'none'/);
  assert.doesNotMatch(html, /<script/i);
  assert.doesNotMatch(html, /\bfuros?\b|\bataques?\b/i);
  for (const t of ['Vulnerável', 'Com suspeitas', 'Nenhuma vulnerabilidade encontrada', 'Um aluno vê a nota de outro aluno', 'Ronda, corrija a vulnerabilidade F-001']) assert.ok(html.includes(t), t);
  // A área sem achados em aberto diz que nada foi encontrado, não que nada exista; e o rodapé diz o limite.
  assert.doesNotMatch(html, /Sem vulnerabilidades/);
  assert.match(AVISO_DO_LIMITE, /não garante que o sistema esteja livre de vulnerabilidades: uma área sem achados quer dizer que nada foi encontrado, não que nada exista\./);
  assert.match(html, /<footer class="pequeno"><p class="limite">O Ronda aponta as vulnerabilidades que encontrou nas partes que inspecionou, [^<]+ serviços de terceiros podem trazer riscos que ele não viu\.<\/p><p class="pe-nota">Este painel é só de consulta: as correções e as inspeções são feitas pelo Claude Code\.<\/p>Gerado pelo Ronda 1\.0\.0\. Esta página fica só nesta máquina\.<\/footer>/);
  // Os quatro cartões numa linha: comprovadas ao vivo, confirmadas pelo código, suspeitas e o sistema conferido.
  assert.equal((html.match(/<div class="numero">/g) ?? []).length, 4);
  assert.match(html, /<div class="numero"><b>50%<\/b><span>sistema conferido<\/span><div class="trilho"><div class="cheio" style="width:50%"><\/div><\/div><span>2 de 4 partes do sistema<\/span><\/div>/);
  // A corrigida que não está no ar: o aviso no topo e a etiqueta na linha da área, não um cartão.
  assert.match(html, /<p class="publicacao">1 vulnerabilidade corrigida no código ainda não está no ar\.<\/p>/);
  assert.match(html, /<span class="nome">Pagamentos<\/span><span class="chip-velha">1 correção ainda não está no ar<\/span>/);
  assert.equal((html.match(/ainda não está no ar<\/span>/g) ?? []).length, 1);
  assert.doesNotMatch(html, /corrigidas?, aguardando publicação|Evolução|Negócio conhecido/);
  // Sem nenhuma fechada, a aba Fechadas diz isso numa frase, e a aba Painel não ganha linha de resumo dela.
  assert.ok(html.includes(NENHUMA_FECHADA));
  assert.doesNotMatch(html, /data-id="resumo:fechadas"|data-id="fechada:/);
  // Tudo fechado ao abrir, mesmo a primeira área vulnerável.
  assert.doesNotMatch(html, /<details[^>]*\sopen/);
});

test('o selo segue a cobertura: 0 conferidas é "Não inspecionada", parte sem conferir é "Inspeção incompleta", e o nível vem pelo nome', () => {
  const p = projeto();
  const ids = (area: string, n: number) => Array.from({ length: n }, (_, i) => ({ id: `${area} ${i + 1}`, tipo: 'rota', nome: `GET /${area}/${i + 1}`, area }));
  const lista = { versao: 1, areas: ['arquivos', 'carteira', 'pagamento', 'login', 'perfil'].map((nome) => ({ nome, titulo: nome[0]!.toUpperCase() + nome.slice(1) })), partes: [...ids('arquivos', 5), ...ids('carteira', 8), ...ids('pagamento', 10), ...ids('login', 2), ...ids('perfil', 2)] };
  writeFileSync(join(p.ronda, 'partes.json'), JSON.stringify(lista));
  const olhar = (area: string, n: number) => registrarOlhadas(ids(area, n).map((x) => ({ parte: x.id, resultado: 'sem-vulnerabilidade', nota: 'lida no código' })), lista, join(p.dados, 'cobertura.json'), { agora });
  olhar('pagamento', 5);
  olhar('login', 2);
  olhar('perfil', 1);
  // Inspecionadas todas (a data existe), mas a cobertura é que diz o que foi olhado.
  mkdirSync(join(p.dados, 'inspecoes'));
  for (const a of lista.areas) writeFileSync(join(p.dados, 'inspecoes', `2026-12-04-${a.nome}.json`), JSON.stringify({ date: '2026-12-04T11:00:00Z', area: a.nome, scope: 'área', who: 'teste' }));
  // Só confirmada pelo código: o topo não diz "comprovada".
  addFinding({ target: 'perfil 2', area: 'perfil', attacker: 'cliente', danger: 'alto', nivel: 'confirmada pelo código', prova: 'a rota busca o perfil pelo id sem filtrar pelo dono', texto: { titulo: 'Um cliente vê o perfil de outro' } }, p.files);

  const s = lerSituacao(abrirPasta(p.raiz), { agora, semGit: true });
  const por = Object.fromEntries(s.areas.map((a) => [a.nome, a]));
  assert.equal(por.arquivos!.selo, 'Não inspecionada');
  assert.equal(por.arquivos!.ultima, undefined, 'sem "inspecionada em" com 0 partes conferidas');
  assert.equal(por.carteira!.selo, 'Não inspecionada');
  assert.equal(por.pagamento!.selo, 'Inspeção incompleta · 5 de 10');
  assert.equal(por.login!.selo, 'Nenhuma vulnerabilidade encontrada');
  assert.equal(por.perfil!.selo, 'Vulnerável · confirmada pelo código · inspeção incompleta');
  assert.deepEqual([s.numeros.vulnerabilidades, s.numeros.comprovadas, s.numeros.confirmadas], [1, 0, 1]);
  // A próxima do /ronda é a primeira da lista com parte nunca olhada.
  assert.deepEqual(s.areas.filter((a) => a.proxima).map((a) => a.nome), ['arquivos']);

  const html = paginaDaSituacao(s);
  assert.match(html, /<b>0<\/b><span>vulnerabilidades comprovadas ao vivo<\/span>/);
  assert.match(html, /<b>1<\/b><span>confirmada pelo código, sem teste ao vivo<\/span>/);
  assert.match(html, /<span class="status st-nunca">Não inspecionada<\/span><span class="nome">Arquivos<\/span><span class="chip-velha">Próxima<\/span><span class="rodape">0 de 5 partes conferidas · pequena, cerca de 15 min<\/span>/);
  // A incompleta diz quanto falta.
  assert.match(html, /5 de 10 partes conferidas · [^<]*falta cerca de 15 min<\/span>/);
  assert.match(html, /<span class="status st-suspeitas">Inspeção incompleta · 5 de 10<\/span>/);
  assert.match(html, /1 confirmada pelo código<\/p>/);
  assert.doesNotMatch(html, /Vulnerabilidade é o que foi comprovado/);
});

test('o aviso e a etiqueta no plural; sem correção fora do ar, nada aparece', () => {
  const p = projeto();
  writeFileSync(
    join(p.ronda, 'partes.json'),
    JSON.stringify({ versao: 1, areas: [{ nome: 'notas', titulo: 'Notas' }], partes: [{ id: 'rota notas', tipo: 'rota', nome: 'GET /notas/:id', area: 'notas' }, { id: 'rota nota', tipo: 'rota', nome: 'PUT /notas/:id', area: 'notas' }] }),
  );
  const sem = paginaDaSituacao(lerSituacao(abrirPasta(p.raiz), { agora, semGit: true }));
  assert.doesNotMatch(sem, /class="publicacao"|ainda não est[áã]o? no ar/);
  for (const [parte, titulo] of [['rota notas', 'Um aluno vê a nota de outro aluno'], ['rota nota', 'Um aluno muda a própria nota']] as const) {
    const f = addFinding({ target: parte, area: 'notas', attacker: 'aluno', danger: 'alto', nivel: 'comprovada', evidencias: [evidenciaDeTeste(p.files, { parte })], texto: { titulo } }, p.files);
    registrarCorrecao(f.id, 'abc1234', p.files, '2026-12-04');
  }
  const s = lerSituacao(abrirPasta(p.raiz), { agora, semGit: true });
  assert.equal(s.numeros.aguardandoPublicacao, 2);
  const html = paginaDaSituacao(s);
  assert.match(html, /2 vulnerabilidades corrigidas no código ainda não estão no ar\./);
  assert.match(html, /<span class="chip-velha">2 correções ainda não estão no ar<\/span>/);
});

test('um .ronda/ da 0.x (achados antigos e o mapa de áreas antigo) abre no painel sem erro', () => {
  const p = projeto();
  writeFileSync(
    p.files.findings,
    JSON.stringify({
      findings: [
        { id: 'F-001', target: 'tarefas', area: 'tarefas', attacker: 'outra-conta', status: 'aberto', danger: 'alto', nivel: 'provado de fora', history: [{ date: '2026-12-01', status: 'aberto', note: 'Outra conta lê as tarefas' }] },
        { id: 'F-002', target: 'avisos', area: 'avisos', attacker: 'sem-login', status: 'fechado', danger: 'medio', history: [{ date: '2026-12-01', status: 'aberto', note: 'x' }, { date: '2026-12-02', status: 'fechado', note: 'y' }] },
      ],
    }),
  );
  mkdirSync(join(p.dados, 'areas', 'julgamentos'), { recursive: true });
  writeFileSync(join(p.dados, 'areas', 'mapa.json'), JSON.stringify({ areas: [{ nome: 'tarefas', titulo: 'Tarefas' }, { nome: 'avisos', titulo: 'Avisos' }, { nome: 'agenda', titulo: 'Agenda' }] }));
  writeFileSync(join(p.dados, 'areas', 'julgamentos', 'avisos.json'), JSON.stringify({ area: 'avisos', fim: '2026-12-02T10:00:00Z' }));
  const linhas: string[] = [];
  assert.equal(runSituacao(p.raiz, { agora, semGit: true }, (t) => linhas.push(t)), 0);
  const s = lerSituacao(abrirPasta(p.raiz), { agora, semGit: true });
  assert.deepEqual(s.avisos, []);
  assert.deepEqual(Object.fromEntries(s.areas.map((a) => [a.nome, a.status])), { tarefas: 'vulneravel', avisos: 'limpa', agenda: 'nunca' });
  const html = readFileSync(join(p.dados, 'situacao.html'), 'utf8');
  assert.match(html, /Outra conta lê as tarefas/);
  assert.match(html, /Não inspecionada/);
  // A primeira área ainda não inspecionada é a próxima do /ronda.
  assert.deepEqual(s.areas.filter((a) => a.proxima).map((a) => a.nome), ['agenda']);
  assert.match(html, /<span class="nome">Agenda<\/span><span class="chip-velha">Próxima<\/span>/);
  assert.match(html, /digite \/ronda no Claude Code/);
});

test('arquivo estragado vira aviso no painel, não erro', () => {
  const p = projeto();
  writeFileSync(join(p.ronda, 'negocio.json'), '{ quebrado');
  writeFileSync(p.files.findings, '{ quebrado');
  const s = lerSituacao(abrirPasta(p.raiz), { agora, semGit: true });
  assert.equal(s.avisos.length, 2);
  assert.match(paginaDaSituacao(s), /O registro de achados/);
});

test('o painel enxuto: o ar no topo, o sim que falta, os três cartões, as áreas sem abas e o negócio e o aprendizado fora da página', () => {
  const p = projeto();
  // Sem nada: o painel diz o que fazer.
  const vazio = paginaDaSituacao(lerSituacao(abrirPasta(p.raiz), { agora, semGit: true }));
  assert.match(vazio, /O Ronda ainda não inspecionou este sistema/);
  assert.match(vazio, /o Ronda ainda não listou as partes do sistema/);

  writeFileSync(
    join(p.ronda, 'negocio.json'),
    JSON.stringify({
      versao: 1,
      resumo: 'Uma escola on-line.',
      atores: [
        { id: 'sem-login', nome: 'Visitante', pode: ['ver os cursos'], nao_pode: ['ver notas'] },
        { id: 'aluno', nome: 'Aluno', pode: ['ver as próprias notas'], nao_pode: ['ver a nota de outro aluno'] },
      ],
      valores: [{ nome: 'a mensalidade', porque: 'é a receita da escola' }],
      regras: [
        { id: 'R-1', texto: 'Um aluno nunca vê a nota de outro aluno.', areas: ['notas'], estado: 'nao-testada' },
        { id: 'R-2', texto: 'A matrícula só vale com o pagamento.', estado: 'de-pe', testada_em: '2026-12-02' },
      ],
    }),
  );
  const partes = {
    versao: 1,
    areas: [{ nome: 'notas', titulo: 'Notas' }],
    partes: [
      { id: 'notas', tipo: 'rota', nome: 'GET /notas/:id', area: 'notas' },
      { id: 'boletim', tipo: 'rota', nome: 'GET /boletim', area: 'notas' },
    ],
  };
  writeFileSync(join(p.ronda, 'partes.json'), JSON.stringify(partes));
  const f = addFinding({ target: 'notas', area: 'notas', attacker: 'aluno', danger: 'alto', nivel: 'suspeita forte', motivo: 'falta o sim para comprovar', texto: { titulo: 'Um aluno pode estar vendo a nota de outro aluno' } }, p.files);
  registrarOlhadas(
    [
      { parte: 'notas', resultado: 'suspeita', achados: [f.id] },
      { parte: 'boletim', resultado: 'pulada', nota: 'a tela não abre sem o boletim do semestre' },
    ],
    partes,
    join(p.dados, 'cobertura.json'),
    { agora },
  );
  aprender(join(p.ronda, 'aprendizado.json'), 'inspecao', 'A lista filtra pelo aluno; o detalhe, não.', agora);

  const s = lerSituacao(abrirPasta(p.raiz), { agora, semGit: true });
  // A pulada não conta como conferida, e o texto diz isso sem falar de rodada.
  assert.deepEqual(s.conferido, { total: 2, conferidas: 1, puladas: 1, mudaram: 0, semVer: 0, pct: 50 });
  assert.equal(s.areas[0]!.olhadas, 1);
  const html = paginaDaSituacao({ ...s, ar: { frase: 'Reflete o que está no ar: a branch main.', codigo: { origem: 'producao' } as never, publicadoEm: '2026-12-03' } });
  assert.match(html, /Reflete o que está no ar \(publicado em 03\/12\/2026\)/);
  // O sim que falta, com a frase pronta.
  assert.match(html, /Autorize as comprovações para transformar 1 suspeita em certeza\./);
  assert.ok(html.includes(FRASES.autorizar));
  // Os três cartões.
  assert.match(html, /<b>0<\/b><span>vulnerabilidades comprovadas ao vivo<\/span>/);
  assert.match(html, /<b>0<\/b><span>confirmadas pelo código, sem teste ao vivo<\/span>/);
  assert.match(html, /<b>1<\/b><span>suspeita, falta comprovar<\/span>/);
  assert.match(html, /<b>50%<\/b><span>sistema conferido<\/span>/);
  assert.match(html, /<span>1 de 2 partes do sistema<\/span><span class="extra">1 ficou de fora, com o motivo anotado<\/span>/);
  assert.doesNotMatch(html, /nesta rodada/);
  // As áreas sem abas próprias, e a página sem rádio, sem rótulo de formulário e sem script (as abas do topo são
  // links, em test/abas.test.ts); a regra da área fica, com o que a marca quer dizer.
  assert.doesNotMatch(html, /type="radio"|<label|<script|onclick|javascript:/i);
  assert.match(html, /<li class="regra r-nao-testada"><span class="marca" title="ainda não testada">○<\/span><span>Um aluno nunca vê a nota de outro aluno\.<\/span>/);
  // O negócio e o aprendizado ficam em .ronda/, fora da página; no lugar, uma linha.
  for (const t of ['Seu negócio', 'Visitante', 'a mensalidade', 'A matrícula só vale com o pagamento', 'Está errado?', 'O que o Ronda aprendeu', 'A lista filtra pelo aluno', 'sugestão']) assert.ok(!html.includes(texto(t)), t);
  assert.match(html, /Algo errado sobre o seu negócio\? É só dizer ao Claude\./);
  assert.doesNotMatch(html, /<details[^>]*\sopen/);
  assert.doesNotMatch(html, /\bfuros?\b|\bataques?\b|n[íi]vel [12]\b/i);

  // Com o sim gravado, a linha da autorização some.
  autorizar(p.dados, 'a pessoa, na conversa');
  const depois = paginaDaSituacao(lerSituacao(abrirPasta(p.raiz), { agora, semGit: true }));
  assert.doesNotMatch(depois, /Autorize as comprovações/);
});

test('a área arquivada sai do painel com o histórico; o achado mostra a prova gravada, a classe e quem usa a área', () => {
  const p = projeto();
  writeFileSync(
    join(p.ronda, 'negocio.json'),
    JSON.stringify({
      versao: 1,
      sistema: 'Escola On-line',
      atores: [{ id: 'aluno', nome: 'Aluno', pode: ['ver as próprias notas'], nao_pode: ['ver a nota de outro aluno'] }],
      valores: [],
      regras: [{ id: 'R-1', texto: 'Um aluno nunca vê a nota de outro aluno.', areas: ['notas'], estado: 'nao-testada' }],
    }),
  );
  writeFileSync(
    join(p.ronda, 'partes.json'),
    JSON.stringify({
      versao: 1,
      areas: [
        { nome: 'notas', titulo: 'Boletim', telas: ['/boletim'], atores: ['aluno'] },
        { nome: 'forum', titulo: 'Fórum', telas: ['/forum'], atores: ['aluno'], arquivada: { em: '2026-12-02', motivo: 'a tela saiu do sistema' } },
      ],
      partes: [
        { id: 'rota notas', tipo: 'rota', nome: 'GET /notas/:id', area: 'notas' },
        // O que o fórum usava e continua no ar foi para outra área.
        { id: 'tabela comentarios', tipo: 'tabela', nome: 'comentarios', area: 'notas' },
        { id: 'tabela topicos', tipo: 'tabela', nome: 'topicos', area: 'forum' },
      ],
    }),
  );
  const e = evidenciaDeTeste(p.files, { parte: 'rota notas' });
  addFinding({ target: 'rota notas', area: 'notas', attacker: 'aluno', danger: 'alto', nivel: 'comprovada', evidencias: [e], classe: 'rls-ausente-ou-frouxo', texto: { titulo: 'Um aluno vê a nota de outro aluno' } }, p.files);
  addFinding({ target: 'tabela comentarios', area: 'forum', attacker: 'aluno', danger: 'medio', nivel: 'suspeita forte', motivo: 'falta o sim', texto: { titulo: 'Um aluno apaga o comentário de outro' } }, p.files);
  addFinding({ target: 'tabela topicos', area: 'forum', attacker: 'aluno', danger: 'baixo', nivel: 'suspeita forte', motivo: 'falta o sim', texto: { titulo: 'Um aluno edita o tópico de outro' } }, p.files);
  novaPendencia(p.dados, p.files.locks, { tipo: 'decisao', titulo: 'O professor substituto pode ver as notas da turma?', opcoes: ['Sim', 'Não'] });
  const s = lerSituacao(abrirPasta(p.raiz), { agora, semGit: true });
  assert.deepEqual(s.areas.map((a) => a.nome), ['notas']);
  assert.deepEqual(s.arquivadas, [{ nome: 'forum', titulo: 'Fórum', em: '2026-12-02', motivo: 'a tela saiu do sistema', achados: 2 }]);
  const notas = s.areas[0]!;
  assert.deepEqual(notas.atores, ['Aluno']);
  assert.deepEqual(notas.regras.map((r) => r.id), ['R-1']);
  // O achado do fórum cuja parte continua no ar aparece na área nova; o da parte que saiu fica no histórico.
  assert.deepEqual(notas.suspeitas.map((f) => f.titulo), ['Um aluno apaga o comentário de outro']);
  assert.equal(s.numeros.suspeitas, 1);
  const v = notas.vulnerabilidades[0]!;
  assert.equal(v.evidencias[0]!.id, e);
  assert.match(v.evidencias[0]!.controle!, /200/);
  assert.match(v.evidencias[0]!.tentativa, /aluno-b@teste\.example.*GET \/api\/notas\/n-1 → 200\. A conta B recebeu/);
  assert.ok(v.classeTitulo && v.classeTitulo.length > 5);
  assert.equal(s.pendencias, 1);
  // A cobertura não conta a parte da área arquivada.
  assert.equal(s.conferido.total, 2);

  // Na página: quem usa a área e as regras dela, a prova gravada (sem o corpo da resposta), o nome da classe, a
  // área que saiu do sistema e a decisão que espera a pessoa.
  const html = paginaDaSituacao(s);
  for (const t of ['Quem usa: Aluno.', 'Um aluno nunca vê a nota de outro aluno.', `Comprovação ${e}`, 'Quem tem direito:', 'A tentativa:', v.classeTitulo!, 'Saíram do sistema', 'Fórum', '2 achados no histórico', '1 decisão do seu negócio espera você.', FRASES.pendencias]) {
    assert.ok(html.includes(texto(t)), t);
  }
  assert.doesNotMatch(html, /MARCA-A/);
  assert.doesNotMatch(html, /Um aluno edita o tópico de outro/);
  assert.doesNotMatch(html, /\bfuros?\b|\bataques?\b/i);
});

test('o HTML escapa o que vem dos dados e não leva token nem corpo de resposta', () => {
  const p = projeto();
  const token = 'f0e1d2c3b4a5968778695a4b3c2d1e0f11223344';
  const e = evidenciaDeTeste(p.files, { corpo: { segredo_do_cliente: 'CORPO-DA-RESPOSTA', token } });
  addFinding({ target: 'rota <b>x</b>', area: 'notas', attacker: 'aluno', danger: 'alto', nivel: 'comprovada', evidencias: [e], texto: { titulo: 'Um aluno <img src=x onerror=alert(1)> vê a nota', descricao: `com o token ${token}` } }, p.files);
  const html = paginaDaSituacao(lerSituacao(abrirPasta(p.raiz), { agora, semGit: true }));
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(html, new RegExp(token));
  assert.doesNotMatch(html, /CORPO-DA-RESPOSTA/);
  assert.doesNotMatch(html, /<script/i);
});

test('o placar por gravidade: as comprovadas em aberto, a soma igual ao cartão, a suspeita fora e o balão de cada gravidade', () => {
  const p = projeto();
  writeFileSync(
    join(p.ronda, 'partes.json'),
    JSON.stringify({ versao: 1, areas: [{ nome: 'notas', titulo: 'Notas' }, { nome: 'pagamentos', titulo: 'Pagamentos' }], partes: [{ id: 'rota notas', tipo: 'rota', nome: 'GET /notas/:id', area: 'notas' }, { id: 'rota pagamento', tipo: 'rota', nome: 'POST /pagamentos', area: 'pagamentos' }] }),
  );
  const comprovada = (danger: string, titulo: string, parte: string, area = 'notas') =>
    addFinding({ target: parte, area, attacker: 'aluno', danger, nivel: 'comprovada', evidencias: [evidenciaDeTeste(p.files, { parte })], texto: { titulo } }, p.files);
  comprovada('critico', 'Qualquer pessoa baixa a mensalidade sem pagar', 'rota pagamento', 'pagamentos');
  comprovada('critico', 'Qualquer pessoa vê o cadastro de todos os alunos', 'rota cadastro');
  comprovada('alto', 'Um aluno vê a nota de outro aluno', 'rota notas');
  comprovada('baixo', 'A tela de erro mostra o caminho interno', 'tela de erro');
  // A confirmada pela leitura do código entra; a suspeita e a corrigida, não.
  addFinding({ target: 'codigo do navegador', area: 'notas', attacker: 'sem-login', danger: 'alto', nivel: 'confirmada pelo código', prova: 'a chave secreta no código do navegador', texto: { titulo: 'A chave secreta vai ao navegador' } }, p.files);
  addFinding({ target: 'rota nota propria', area: 'notas', attacker: 'aluno', danger: 'medio', nivel: 'suspeita forte', motivo: 'falta o sim para comprovar', texto: { titulo: 'Um aluno pode mudar a própria nota' } }, p.files);
  addFinding({ target: 'rota apagar notas', area: 'notas', attacker: 'sem-login', danger: 'critico', nivel: 'suspeita forte', motivo: 'falta o sim para comprovar', texto: { titulo: 'Qualquer pessoa pode apagar notas' } }, p.files);
  const corrigida = comprovada('medio', 'Um aluno repete a prova sem limite', 'rota prova');
  registrarCorrecao(corrigida.id, 'abc1234', p.files, '2026-12-04');

  const s = lerSituacao(abrirPasta(p.raiz), { agora, semGit: true });
  assert.deepEqual(s.numeros.porGravidade, { critico: 2, alto: 2, medio: 0, baixo: 1 });
  assert.equal(s.numeros.semGravidade, 0);
  assert.equal(s.numeros.suspeitas, 2);
  const soma = Object.values(s.numeros.porGravidade).reduce((a, b) => a + b, 0);
  assert.equal(soma, s.numeros.vulnerabilidades);

  const html = paginaDaSituacao(s);
  assert.match(html, /<b>4<\/b><span>vulnerabilidades comprovadas ao vivo<\/span>/);
  assert.match(html, /<b>1<\/b><span>confirmada pelo código, sem teste ao vivo<\/span>/);
  // Os quatro cartões, na ordem, com a contagem; o zero aparece, discreto; o 1 no singular.
  const cartoes = [...html.matchAll(/<div class="grav g-(\w+)( zero)?"><b>(\d+)<\/b><span class="grav-nome">([^<]+)<\/span>/g)].map((m) => [m[1], m[3], m[4], Boolean(m[2])]);
  assert.deepEqual(cartoes, [
    ['critico', '2', 'Críticas', false],
    ['alto', '2', 'Altas', false],
    ['medio', '0', 'Médias', true],
    ['baixo', '1', 'Baixa', false],
  ]);
  // Cada cartão tem o ⓘ focável, com o mesmo texto no aria-label e no balão, e nenhum texto explicativo fora dele.
  for (const g of DANGERS) {
    const frase = texto(O_QUE_DEFINE_A_GRAVIDADE[g]);
    assert.ok(html.includes(`<span class="info" tabindex="0" role="img" aria-label="${frase}">ⓘ</span><span class="balao" aria-hidden="true">${frase}</span>`), g);
  }
  assert.match(html, /\.dica:hover \.balao, \.dica:focus-within \.balao \{ display:block; \}/);
  assert.match(html, /@media \(max-width:560px\) \{ \.gravidades \{ grid-template-columns:repeat\(2,minmax\(0,1fr\)\); \} \}/);
  assert.doesNotMatch(html, /<script|onmouseover|onfocus/i);
  assert.doesNotMatch(html, /\bfuros?\b/i);

  // Achado antigo sem gravidade: fica fora dos quatro, mas a página diz, e a soma ainda bate.
  const antigo = lerSituacao(abrirPasta(p.raiz), { agora, semGit: true });
  antigo.numeros.semGravidade = 1;
  assert.match(paginaDaSituacao(antigo), /1 vulnerabilidade está sem gravidade anotada\./);
});

test('a frase de cada gravidade é a mesma na skill e no painel', () => {
  const skill = readFileSync(join(import.meta.dirname, '..', 'plugin', 'skills', 'ronda', 'SKILL.md'), 'utf8');
  for (const g of DANGERS) assert.ok(skill.includes(`\`${g}\`: ${O_QUE_DEFINE_A_GRAVIDADE[g]}`), g);
});
