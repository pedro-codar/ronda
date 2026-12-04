import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { RONDA_DIR, rodar, SAIDA } from '../src/cli.ts';
import { runSituacao } from '../src/comandos/situacao.ts';
import { consertoEmUmaLinha, fichasDoCatalogo } from '../src/painel/catalogo.ts';
import { lerSituacao, nivelDoProjeto, separarNota } from '../src/painel/dados.ts';
import { esc, modalDoNivel, paginaDaSituacao, resposta, seloDoNivel, statusDaArea } from '../src/painel/pagina.ts';

const raiz = mkdtempSync(join(tmpdir(), 'ronda-painel-'));
after(() => rmSync(raiz, { recursive: true, force: true }));

const CATALOGO = join(RONDA_DIR, 'catalogo');
const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJhLWZhbHNh';

let n = 0;
/** Um projeto de teste: o config.toml e, se pedido, o perfil (o do sistema-exemplo) e os dados. */
function projeto(opts: { perfil?: boolean | string; dados?: (dados: string) => void } = {}): string {
  const dir = join(raiz, `p${++n}`);
  mkdirSync(join(dir, 'supabase'), { recursive: true });
  writeFileSync(join(dir, 'supabase', 'config.toml'), 'project_id = "teste"\n[api]\nport = 56321\n[db]\nport = 56322\n');
  if (opts.perfil) {
    mkdirSync(join(dir, '.ronda'), { recursive: true });
    const perfil = typeof opts.perfil === 'string' ? opts.perfil : readFileSync(join(RONDA_DIR, 'exemplo', '.ronda', 'perfil.json'), 'utf8');
    writeFileSync(join(dir, '.ronda', 'perfil.json'), perfil);
  }
  if (opts.dados) {
    const dados = join(dir, '.ronda', 'dados');
    mkdirSync(dados, { recursive: true });
    opts.dados(dados);
  }
  return dir;
}

function escreve(arquivo: string, conteudo: unknown): void {
  mkdirSync(join(arquivo, '..'), { recursive: true });
  writeFileSync(arquivo, typeof conteudo === 'string' ? conteudo : JSON.stringify(conteudo, null, 2));
}

/** Os dados de uma inspeção: três achados abertos, um fechado, um aceito, uma rodada da área tarefas. */
function dadosComAchados(dados: string): void {
  const ev = (id: string, rotulo: string) =>
    escreve(join(dados, 'evidencias', 'tarefas', '2026-12-02', `${id}-${rotulo}.json`), {
      id: `2026-12-02/${id}`,
      como: rotulo.includes('controle') ? 'membro-a' : 'membro-b',
      curl: `curl -s "http://127.0.0.1:56321/rest/v1/tarefas?select=*" -H "apikey: $ANON_KEY" -H "Authorization: Bearer $TOKEN_MEMBRO_B" -H "x-teste: ${JWT}"`,
      response: { status: 200, headers: { 'content-range': '0-0/1' }, body: `[{"titulo":"RESPOSTA-DA-API-${id}","token":"${JWT}"}]`, bodyLength: 60, cut: false },
    });
  ev('001', 'controle');
  ev('002', 'ataque');
  ev('003', 'reteste');
  ev('004', 'depois-controle');
  ev('005', 'depois-ataque');
  ev('006', 'caminho');
  escreve(join(dados, 'achados.json'), {
    findings: [
      {
        id: 'F-001',
        target: 'tarefas',
        area: 'tarefas',
        attacker: 'membro-b',
        status: 'aberto',
        danger: 'alto',
        history: [{ date: '2026-12-02', status: 'aberto', note: 'Registrado na inspeção. Um membro de outra organização lê as tarefas desta. Evidências 2026-12-02/001 e 2026-12-02/002. Conserto: policy que confere a organização do membro.' }],
      },
      {
        id: 'F-002',
        target: 'fatura_detalhe',
        area: 'cobranca',
        attacker: 'sem-login',
        status: 'aberto',
        danger: 'critico',
        history: [{ date: '2026-12-01', status: 'aberto', note: `Registrado na inspeção. Qualquer pessoa sem login vê a <script>alert(1)</script> fatura. Login devolveu "access_token": "${JWT}" e "senha": "segredo123".` }],
      },
      {
        id: 'F-003',
        target: 'comentarios',
        area: 'tarefas',
        attacker: 'membro-b',
        status: 'corrigido',
        danger: 'medio',
        fix: {
          date: '2026-12-02T15:00:00.000Z',
          branch: 'ronda/conserto-2026-12-02',
          commit: 'abc1234',
          base: 'main',
          migrations: ['supabase/migrations/20261202150000_ronda_comentarios.sql'],
          before: { control: '2026-12-02/001', attack: '2026-12-02/002' },
          after: { control: '2026-12-02/004', attack: '2026-12-02/005' },
          paths: [{ what: 'a tela lista os comentários da própria organização', evidence: '2026-12-02/006' }],
          regression: 7,
        },
        history: [
          { date: '2026-12-01', status: 'aberto', note: 'Registrado na inspeção. Comentários de outra organização aparecem.' },
          { date: '2026-12-02', status: 'corrigido', note: 'Policy nova na migration.' },
        ],
      },
      {
        id: 'F-004',
        target: 'projetos',
        area: 'tarefas',
        attacker: 'membro-b',
        status: 'fechado',
        danger: 'alto',
        history: [
          { date: '2026-11-30', status: 'aberto', note: 'Registrado na inspeção. Projetos de outra organização aparecem na lista.' },
          { date: '2026-12-02', status: 'fechado', note: 'reteste recusou (inspeção da área tarefas; evidências 2026-12-02/003)' },
        ],
      },
      {
        id: 'F-005',
        target: 'membros',
        area: 'organizacao',
        attacker: 'sem-login',
        status: 'aceito',
        danger: 'baixo',
        reason: 'lista pública de propósito',
        history: [
          { date: '2026-11-29', status: 'aberto', note: 'Registrado na inspeção. A lista de membros responde sem login.' },
          { date: '2026-11-30', status: 'aceito', note: 'Decisão do dono.' },
        ],
      },
    ],
  });
  escreve(join(dados, 'inspecoes', '2026-12-02-10-00-00-tarefas.json'), {
    date: '2026-12-02T13:00:00.000Z',
    area: 'tarefas',
    scope: 'inspeção da área tarefas',
    attackers: ['membro-b'],
    who: 'teste',
    counts: { vazou: 1, protegido: 1, inconclusivo: 0, 'nao-testado': 0 },
    leaked: ['tarefas'],
    closed: ['F-004'],
    reopened: [],
    report: '2026-12-02-tarefas.md',
    results: [
      { target: 'tarefas', class: 'rls-ausente-ou-frouxo', attacker: 'membro-b', verdict: 'vazou', proof: 'leitura', control: '2026-12-02/001', attack: '2026-12-02/002' },
      { target: 'projetos', class: 'rls-ausente-ou-frouxo', attacker: 'membro-b', verdict: 'protegido', proof: 'leitura', control: '2026-12-02/001', attack: '2026-12-02/003' },
      { target: 'comentarios', class: 'usuario-externo-como-equipe', attacker: 'membro-b', verdict: 'inconclusivo', why: 'faltou conta' },
    ],
  });
  escreve(join(dados, 'relatorios', '2026-12-02-tarefas.md'), '# Relatório\n');
  // Um achado de uma área que não está no perfil.
  escreve(join(dados, 'inspecoes', '2026-11-20-10-00-00-antiga.json'), {
    date: '2026-11-20T13:00:00.000Z', area: 'antiga', scope: 'rodada velha', attackers: [], who: 'teste', counts: {}, leaked: [], closed: [], reopened: [],
  });
}

test('sem perfil e sem dados: a página avisa que falta o iniciar', async () => {
  const dir = projeto();
  const saida: string[] = [];
  assert.equal(await rodar(['situacao', '--projeto', dir], (t) => saida.push(t)), SAIDA.ok);
  const html = readFileSync(join(dir, '.ronda', 'dados', 'situacao.html'), 'utf8');
  assert.match(html, /<h1>Segurança do sistema<\/h1>/);
  assert.match(html, /Ainda não há o mapa das áreas/);
  assert.match(html, /Peça ao Claude "\/ronda"/);
  assert.match(saida.join('\n'), /Ainda não dá para dizer/);
  assert.doesNotMatch(html, /Áreas do sistema/);
  // Só o plugin: nível 1, no selo do cabeçalho e no modal.
  assert.match(html, /<a class="selo-nivel" href="#nivel"[^>]*>[^]*?Nível 1 de 2<\/span><span class="selo-nome">Leitura do código<\/span><\/span><\/a>/);
  assert.match(html, /<div id="nivel" class="modal"/);
  assert.doesNotMatch(html, /furo/i, 'o painel fala em vulnerabilidade');
  assert.match(saida.join('\n'), /situacao\.html/);
});

test('com perfil e sem dados: avisa que falta inspecionar e põe toda área como nunca inspecionada', () => {
  const dir = projeto({ perfil: true });
  const s = lerSituacao({ raiz: dir, rondaDir: join(dir, '.ronda'), dadosDir: join(dir, '.ronda', 'dados') }, new Map());
  assert.deepEqual(s.areas.map((a) => a.nome), ['organizacao', 'tarefas', 'cobranca', 'tempo-real']);
  const html = paginaDaSituacao(s);
  assert.match(html, /Ainda não há inspeção/);
  assert.equal(html.match(/>Não inspecionada</g)?.length, 4);
  assert.match(html, /0 de 4<\/b><span>áreas inspecionadas/);
  assert.match(resposta(s).detalhe, /Nenhuma área foi inspecionada/);
});

test('perfil com problema: avisa e mostra as áreas que aparecem nos dados', () => {
  const dir = projeto({ perfil: '{"versao": 1}', dados: dadosComAchados });
  const s = lerSituacao({ raiz: dir, rondaDir: join(dir, '.ronda'), dadosDir: join(dir, '.ronda', 'dados') }, new Map());
  assert.equal(s.perfil.estado, 'invalido');
  assert.match(paginaDaSituacao(s), /O perfil do projeto tem problemas/);
  assert.ok(s.areas.every((a) => a.foraDoPerfil));
});

test('com achados: o topo responde, o crítico vem primeiro, cada um com classe, conserto e evidências', () => {
  const dir = projeto({ perfil: true, dados: dadosComAchados });
  const s = lerSituacao({ raiz: dir, rondaDir: join(dir, '.ronda'), dadosDir: join(dir, '.ronda', 'dados') }, fichasDoCatalogo(CATALOGO), new Date('2026-12-03T12:00:00Z'));
  const r = resposta(s);
  assert.equal(r.tom, 'perigo');
  assert.equal(r.titulo, 'Não. Há 3 vulnerabilidades abertas: 1 crítica, 1 alta e 1 média.');
  assert.match(r.detalhe, /1 já tem a correção comprovada numa branch e espera entrar no ar/);
  assert.match(r.detalhe, /3 áreas ainda não foram inspecionadas/);

  assert.deepEqual(s.achados.map((a) => a.id), ['F-002', 'F-001', 'F-004', 'F-003', 'F-005']);
  const f1 = s.achados.find((a) => a.id === 'F-001')!;
  assert.equal(f1.oQueE, 'Um membro de outra organização lê as tarefas desta. Evidências 2026-12-02/001 e 2026-12-02/002.');
  assert.deepEqual(f1.conserto, { texto: 'policy que confere a organização do membro.', deOnde: 'achado' });
  assert.equal(f1.classe?.id, 'rls-ausente-ou-frouxo');
  assert.deepEqual(
    f1.evidencias.map((e) => [e.id, e.papel, e.caminho]),
    [
      ['2026-12-02/001', 'controle', 'evidencias/tarefas/2026-12-02/001-controle.json'],
      ['2026-12-02/002', 'ataque', 'evidencias/tarefas/2026-12-02/002-ataque.json'],
    ],
  );
  assert.equal(f1.pasta, 'evidencias/tarefas');
  // Sem "Conserto:" na nota, entra o padrão da classe (quando a frase se sustenta sozinha).
  const f3 = s.achados.find((a) => a.id === 'F-003')!;
  assert.equal(f3.conserto?.deOnde, 'classe');
  assert.match(f3.conserto!.texto, /papel de equipe/);
  // O fechado leva a data do reteste e a evidência dele.
  const f4 = s.achados.find((a) => a.id === 'F-004')!;
  assert.equal(f4.desde, '2026-12-02');
  assert.ok(f4.evidencias.some((e) => e.id === '2026-12-02/003' && e.papel === 'ataque do reteste'));

  // O corrigido leva o antes e o depois do conserto, ligados.
  assert.deepEqual(f3.prova?.antes.map((e) => [e.id, e.papel]), [['2026-12-02/001', 'controle'], ['2026-12-02/002', 'ataque']]);
  assert.deepEqual(f3.prova?.depois.map((e) => [e.id, e.papel, e.caminho]), [
    ['2026-12-02/004', 'controle', 'evidencias/tarefas/2026-12-02/004-depois-controle.json'],
    ['2026-12-02/005', 'ataque', 'evidencias/tarefas/2026-12-02/005-depois-ataque.json'],
  ]);
  assert.equal(f3.prova?.caminhos[0]?.oQue, 'a tela lista os comentários da própria organização');
  assert.equal(f3.prova?.regressao, 7);

  const tarefas = s.areas.find((a) => a.nome === 'tarefas')!;
  assert.deepEqual([tarefas.abertos, tarefas.fechados, tarefas.aceitos], [2, 1, 0]);
  assert.equal(tarefas.ultimaRodada?.caminhoDoRelatorio, 'relatorios/2026-12-02-tarefas.md');
  assert.equal(s.areas.find((a) => a.nome === 'antiga')?.foraDoPerfil, true);

  const html = paginaDaSituacao(s);
  assert.ok(html.indexOf('F-002') < html.indexOf('F-001'), 'o crítico vem antes do alto');
  assert.match(html, /<a href="file:\/\/[^"]*catalogo\/rls-ausente-ou-frouxo\.md">Tabela ou view que não separa as empresas/);
  assert.match(html, /Tabela ou view que não separa as empresas \(RLS ausente ou frouxo\)<\/a> <span class="pequeno">\(do catálogo do Ronda\)<\/span>/, 'o achado diz de qual catálogo veio a classe');
  assert.match(html, /<a href="evidencias\/tarefas\/2026-12-02\/002-ataque\.json"><code>2026-12-02\/002<\/code><\/a>/);
  assert.match(html, /<a href="relatorios\/2026-12-02-tarefas\.md">Relatório da inspeção<\/a>/);
  assert.match(html, /Já corrigidas nesta área: <code>F-004<\/code> \(projetos de outra organização aparecem na lista\)/);
  assert.match(html, /<span class="como">comprovada por teste<\/span><span class="estado">· Corrigida numa branch, falta publicar<\/span><span class="fid">F-003<\/span>/);
  assert.match(html, /<b>Antes da correção<\/b>[^]*?<a href="evidencias\/tarefas\/2026-12-02\/002-ataque\.json">/);
  assert.match(html, /<b>Depois da correção<\/b>[^]*?branch <code>ronda\/conserto-2026-12-02<\/code>, commit <code>abc1234<\/code>[^]*?ataque recusado <a href="evidencias\/tarefas\/2026-12-02\/005-depois-ataque\.json">/);
  assert.match(html, /controle ainda passa <a href="evidencias\/tarefas\/2026-12-02\/004-depois-controle\.json">/);
  assert.match(html, /Sem regressão: 7 provas de proteção refeitas/);
  assert.match(html, /Aceitas de propósito[^]*lista pública de propósito/);
  assert.match(html, />Não inspecionada</);
  assert.match(html, /<span class="status st-vulneravel">Vulnerável<\/span><span class="nome">Tarefas<\/span>/);
  assert.match(html, /inspecionada em 02\/12\/2026/);

  // O topo: os totais por gravidade e as áreas inspecionadas.
  assert.match(html, /<b>3<\/b><span>vulnerabilidades abertas<\/span>/);
  assert.match(html, /<b>1<\/b><span>críticas<\/span>/);
  assert.match(html, /<b>1 de 4<\/b><span>áreas inspecionadas/);
  // A área mais grave vem primeiro e abre; a vulnerabilidade tem o selo da gravidade, o título e o F-NNN.
  assert.ok(html.indexOf('<span class="nome">Cobranca</span>') < html.indexOf('<span class="nome">Tarefas</span>'), 'a área com a crítica vem antes');
  assert.match(html, /<details class="area st-vulneravel barra-critico" open>/);
  assert.match(html, /<span class="selo s-alto">Alta<\/span><span class="titulo">Um membro de outra organização lê as tarefas desta<\/span><span class="como">comprovada por teste<\/span><span class="fid">F-001<\/span>/);
  assert.match(html, /<div class="pedido da-area"><b>Peça ao Claude Code<\/b><span class="frase">“Ronda, corrija as vulnerabilidades da área Tarefas\.”<\/span><\/div>/);
  assert.match(html, /“Ronda, inspecione a área [^”]+\.”/, 'a área não inspecionada pede a inspeção');
  // O perfil do completo conferido: nível 2, com as contas de teste.
  assert.match(html, /Nível 2 de 2<\/span><span class="selo-nome">Comprovação<\/span>/);
  assert.doesNotMatch(html, />Aberta</, 'o painel nunca escreve "Aberta"');
  assert.doesNotMatch(html, /furo/i, 'o painel fala em vulnerabilidade');
  // As duas camadas: a de quem não é técnico e, fechada, a técnica com o curl de variáveis e a resposta mascarada.
  const f1html = html.slice(html.indexOf('<span class="fid">F-001</span>'), html.indexOf('</details>\n        </details>', html.indexOf('<span class="fid">F-001</span>')));
  for (const rotulo of ['Descrição', 'Risco', 'Como corrigir']) assert.match(f1html, new RegExp(`<div class="rotulo">${rotulo}</div>`));
  assert.match(f1html, /policy que confere a organização do membro/);
  assert.match(f1html, /<details class="tecnico">\s*<summary>Detalhes técnicos<\/summary>/);
  assert.match(f1html, /<b>Objetos envolvidos:<\/b> <code>tarefas<\/code>/);
  assert.match(f1html, /<pre>curl -s &quot;\$SUPABASE_URL\/rest\/v1\/tarefas\?select=\*&quot; \\\n  -H &quot;apikey: \$ANON_KEY&quot; \\\n  -H &quot;Authorization: Bearer \$TOKEN_MEMBRO_B&quot;/);
  assert.match(f1html, /Resposta obtida: HTTP 200, 1 registro, colunas titulo, token, amostra mascarada/);
  assert.match(f1html, /A conta de teste membro-a, que tem direito ao dado, fez o pedido/);
  assert.doesNotMatch(html, /127\.0\.0\.1|56321/, 'o endereço vira $SUPABASE_URL');
  assert.match(html, /id="pendencias"/);
  assert.match(html, /Content-Security-Policy" content="default-src 'none'/);
  assert.doesNotMatch(html, /<script|https?:\/\//i, 'sem script e sem endereço de fora');
});

test('o HTML escapa o que vem dos dados e não leva token, senha nem corpo de resposta', () => {
  const dir = projeto({ perfil: true, dados: dadosComAchados });
  const html = paginaDaSituacao(lerSituacao({ raiz: dir, rondaDir: join(dir, '.ronda'), dadosDir: join(dir, '.ronda', 'dados') }, fichasDoCatalogo(CATALOGO)));
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.ok(!html.includes(JWT.slice(0, 20)), 'nenhum token');
  assert.ok(!html.includes('segredo123'), 'nenhuma senha');
  assert.doesNotMatch(html, /RESPOSTA-DA-API/, 'nenhum corpo de resposta');
  assert.equal(esc(`"'<>&`), '&quot;&#39;&lt;&gt;&amp;');
});

test('tudo inspecionado e nada aberto: o topo diz que sim', () => {
  const dir = projeto({
    perfil: true,
    dados: (dados) => {
      for (const area of ['organizacao', 'tarefas', 'cobranca', 'tempo-real']) {
        escreve(join(dados, 'inspecoes', `2026-12-02-10-00-00-${area}.json`), {
          date: '2026-12-02T13:00:00.000Z', area, scope: `inspeção de ${area}`, attackers: [], who: 'teste', counts: {}, leaked: [], closed: [], reopened: [],
        });
      }
    },
  });
  const r = resposta(lerSituacao({ raiz: dir, rondaDir: join(dir, '.ronda'), dadosDir: join(dir, '.ronda', 'dados') }, new Map()));
  assert.equal(r.tom, 'ok');
  assert.equal(r.titulo, 'Sim, até onde o Ronda olhou.');
});

test('--abrir grava a página e a abre', () => {
  const dir = projeto({ perfil: true });
  const abertos: string[] = [];
  const dadosDir = join(dir, '.ronda', 'dados');
  mkdirSync(dadosDir, { recursive: true });
  const saida: string[] = [];
  runSituacao({ projeto: { raiz: dir, rondaDir: join(dir, '.ronda'), dadosDir } as never }, { abrir: true, catalogo: CATALOGO, abrirCom: (f) => abertos.push(f) }, (t) => saida.push(t));
  assert.deepEqual(abertos, [join(dadosDir, 'situacao.html')]);
  assert.ok(existsSync(abertos[0]!));
  assert.match(saida.join('\n'), /abrindo no navegador/);
});

test('o conserto numa linha sai da página do catálogo', () => {
  const pagina = '# X\n\n## Como consertar\n\n**Quem chama.** Liste.\n\n**O conserto mínimo.** A empresa vem do vínculo de quem chama; o\npedido só diz qual. Depois vem mais.\n\n## Como provar que fechou\n';
  assert.equal(consertoEmUmaLinha(pagina), 'A empresa vem do vínculo de quem chama; o pedido só diz qual.');
  assert.equal(consertoEmUmaLinha('# X\n\n## Como consertar\n\n**O conserto mínimo**, na Edge, antes de `a.b.*`: compare.\n'), 'Na Edge, antes de `a.b.*`: compare.');
  assert.equal(consertoEmUmaLinha('# X\n'), '');
  // Toda classe do catálogo tem a frase.
  for (const ficha of fichasDoCatalogo(CATALOGO).values()) assert.ok(ficha.conserto, `${ficha.id} sem o conserto mínimo`);
});

test('a nota se separa em "o que é" e o conserto', () => {
  assert.deepEqual(separarNota('Registrado na inspeção. Lê a outra empresa. Conserto: policy por empresa.'), { oQueE: 'Lê a outra empresa.', conserto: 'policy por empresa.' });
  assert.deepEqual(separarNota('Registrado na inspeção. Só o que é.'), { oQueE: 'Só o que é.' });
});

test('a caixa de pendências aparece no topo, antes da resposta; vazia, a seção fica sem nada e some', () => {
  const vazio = projeto({ perfil: true });
  const semCaixa = paginaDaSituacao(lerSituacao({ raiz: vazio, rondaDir: join(vazio, '.ronda'), dadosDir: join(vazio, '.ronda', 'dados') }, fichasDoCatalogo(CATALOGO)));
  assert.match(semCaixa, /<section id="pendencias" class="pendencias" aria-label="Pendências"><\/section>/);
  assert.doesNotMatch(semCaixa, /Rodada automática/, 'fora do nível 4 e sem rodada, nada de agenda');

  const perfil4 = JSON.stringify({ ...JSON.parse(readFileSync(join(RONDA_DIR, 'exemplo', '.ronda', 'perfil.json'), 'utf8')), automacao: 4, agenda: { via: 'app', intervalo: 120 } });
  const dir = projeto({
    perfil: perfil4,
    dados: (dados) => {
      escreve(join(dados, 'pendencias.json'), {
        pendencias: [
          { id: 'P-001', tipo: 'decisao', titulo: 'Fechar a leitura das faturas para o <membro>?', opcoes: ['só o dono', 'todos'], padrao: 'fica aberto', area: 'cobranca', achados: ['F-003'], criada: '2026-12-03T10:00:00Z', estado: 'aberta' },
          { id: 'P-002', tipo: 'revisar', titulo: 'Revise a branch do conserto', onde: 'ronda/conserto-2026-12-03', criada: '2026-12-03T10:00:00Z', estado: 'respondida', resposta: { texto: 'pode abrir a PR', quando: '2026-12-03T11:00:00Z' } },
          { id: 'P-003', tipo: 'aviso', titulo: 'Já resolvida', criada: '2026-12-03T10:00:00Z', estado: 'resolvida', resolucao: { texto: 'x', quando: '2026-12-03T11:00:00Z' } },
          { id: 'P-004', tipo: 'decisao', titulo: 'Aprovar a classe nova "Texto no SQL" (texto-no-sql) no catálogo do projeto?', opcoes: ['aprovar', 'ajustar', 'recusar'], proposta: { classe: 'texto-no-sql', arquivo: 'catalogo/propostas/texto-no-sql.md', kind: 'texto-no-sql' }, criada: '2026-12-03T10:00:00Z', estado: 'aberta' },
        ],
      });
      escreve(join(dados, 'agenda', 'historico.json'), { rodadas: [{ inicio: '2026-12-03T12:00:00Z', resultado: 'sem-mudanca' }] });
    },
  });
  const html = paginaDaSituacao(lerSituacao({ raiz: dir, rondaDir: join(dir, '.ronda'), dadosDir: join(dir, '.ronda', 'dados') }, fichasDoCatalogo(CATALOGO)));
  assert.ok(html.indexOf('id="pendencias"') < html.indexOf('class="resposta'), 'a caixa vem antes do "estou seguro?"');
  assert.match(html, /Esperando você \(2\)/);
  assert.match(html, /P-004[^]*O texto da classe proposta: <a href="catalogo\/propostas\/texto-no-sql\.md">[^]*\.ronda\/catalogo\/texto-no-sql\.md/, 'a proposta leva o texto da classe');
  assert.match(html, /<b class="id">P-001<\/b>[^]*Fechar a leitura das faturas para o &lt;membro&gt;\?[^]*<li>só o dono<\/li><li>todos<\/li>[^]*Enquanto ninguém responde: fica aberto[^]*pendencia responder P-001/);
  assert.match(html, /Respondidas, a próxima rodada lê \(1\)[^]*P-002[^]*Sua resposta[^]*pode abrir a PR/);
  assert.doesNotMatch(html, /P-003/, 'a resolvida sai da caixa');
  assert.match(html, /Rodada automática pela agenda \(tarefa agendada do app Claude, a cada 2 h\) · última rodada em [^:]+:\d\d: nada mudou/);
  assert.doesNotMatch(html, /<script|https?:\/\//i);
});

test('o nível do Ronda: 1 só com o plugin; 2 com a autorização da leitura sem login ou com o perfil do completo', () => {
  const ronda = mkdtempSync(join(tmpdir(), 'ronda-nivel-'));
  assert.deepEqual(nivelDoProjeto(ronda, { estado: 'falta' }), { n: 1 });
  assert.deepEqual(nivelDoProjeto(ronda, { estado: 'ok' }), { n: 2 }, 'o perfil do completo conferido');
  mkdirSync(join(ronda, 'dados', 'rapido'), { recursive: true });
  writeFileSync(join(ronda, 'dados', 'rapido', 'aprovacao.json'), JSON.stringify({ host: 'exemplo.supabase.co', por: 'a pessoa', data: '2026-12-04T10:00:00.000Z', teto: 60 }));
  assert.deepEqual(nivelDoProjeto(ronda, { estado: 'falta' }), { n: 2, desde: '2026-12-04T10:00:00.000Z' });
  rmSync(ronda, { recursive: true, force: true });
});

test('o status da área não depende do nível: vulnerável, com suspeitas, sem vulnerabilidades, em inspeção, não inspecionada', () => {
  assert.equal(statusDaArea({ estado: 'olhada-pelo-codigo' }, 1, 2), 'vulneravel');
  assert.equal(statusDaArea({ estado: 'nao-inspecionada' }, 1, 0), 'vulneravel', 'a vulnerabilidade lida de fora vale antes da inspeção');
  assert.equal(statusDaArea({ estado: 'inspecionada' }, 0, 1), 'suspeitas');
  assert.equal(statusDaArea({ estado: 'olhada-pelo-codigo' }, 0, 0), 'limpa');
  assert.equal(statusDaArea({ estado: 'em-inspecao' }, 0, 1), 'andamento');
  assert.equal(statusDaArea({ estado: 'nao-inspecionada' }, 0, 0), 'nunca');
});

test('o selo e o modal do nível 2: verde, cheio, a aba 2 marcada, o nível 1 concluído e nada a ativar', () => {
  const s = { nivel: { n: 2 as const, desde: '2026-12-04' }, achados: [] };
  const selo = seloDoNivel(s);
  assert.match(selo, /conic-gradient\(#1D6B3A 0 100%, #DFE3E8 100% 100%\)/);
  assert.match(selo, />Nível 2 de 2<\/span><span class="selo-nome">Comprovação</);
  const m = modalDoNivel(s);
  assert.match(m, /<div class="modal-nome">Nível 2 · Comprovação<\/div>/);
  assert.match(m, /Nível 2 de 2 · nível máximo/);
  assert.match(m, /id="aba-2" class="aba-radio" checked>/);
  assert.match(m, /<span class="aba-bola" style="background: #2F5BD3; color: #fff">✓<\/span><span class="aba-texto"><b>Nível 1 · Leitura do código<\/b><span style="color: #2F5BD3">Concluído<\/span>/);
  assert.match(m, /Liberado no nível 2/);
  assert.match(m, /O que o Ronda faz neste nível/);
  assert.match(m, /<span class="marca m-ok">✓<\/span><span>Sua autorização, dada uma única vez<\/span>/);
  assert.match(m, /Nível ativo desde 04\/12\/2026\. Você está no nível máximo\./);
  assert.match(m, /No sistema no ar, o Ronda só lê: não altera nada e não guarda dados das suas clientes\./);
  assert.doesNotMatch(m, /Para ativar, copie|Ver o nível 2/);
  const m1 = modalDoNivel({ nivel: { n: 1 }, achados: [] });
  assert.match(m1, /<span class="marca m-nao">✕<\/span><span>Testar o que depende de login<\/span>/);
  assert.match(m1, /<span class="marca m-falta">○<\/span><span>Endereço e chave pública do projeto<\/span>/);
  assert.match(m1, /Para ativar, copie e envie ao Claude Code/);
  assert.match(m1, /Ao ativar, 0 suspeitas deste projeto podem ser comprovadas ou descartadas\./);
  assert.match(m1, /<a class="fechar" href="#" title="Fechar">×<\/a>/);
});
