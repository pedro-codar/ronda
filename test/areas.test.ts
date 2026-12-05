import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { addFinding, applyRoundRetest, changeFinding, leaksWithoutFinding, loadFindingStates, OUTRA_CONTA, type FindingState } from '../src/achados.ts';
import {
  areaDoObjeto,
  conferirMapa,
  estadoDaArea,
  fatosDoRepositorio,
  lerInspecaoDaArea,
  lerMapa,
  moduloDoArquivo,
  ordemPeloRisco,
  pastasDasAreas,
  pistasPorArea,
  proporAreas,
  PROJETO_INTEIRO,
  type MapaDeAreas,
  type RascunhoDoMapa,
} from '../src/areas.ts';
import { rodar, SAIDA } from '../src/cli.ts';
import { lerSituacao } from '../src/painel/dados.ts';
import { paginaDaSituacao, resposta } from '../src/painel/pagina.ts';
import type { Suspeita } from '../src/rapido/leitura.ts';

const raiz = mkdtempSync(join(tmpdir(), 'ronda-areas-'));
after(() => rmSync(raiz, { recursive: true, force: true }));

function escreve(arquivo: string, conteudo: string): void {
  mkdirSync(join(arquivo, '..'), { recursive: true });
  writeFileSync(arquivo, conteudo);
}

let n = 0;
/** Um projeto pequeno: duas telas que chamam o banco, uma função, uma Edge e um bucket. */
function projeto(): string {
  const dir = join(raiz, `p${++n}`);
  escreve(join(dir, 'supabase', 'config.toml'), 'project_id = "teste"\n[api]\nport = 56321\n');
  escreve(
    join(dir, 'supabase', 'migrations', '20260101000000_base.sql'),
    [
      'create table public.pedidos (id uuid primary key, loja_id uuid, total numeric);',
      'alter table public.pedidos enable row level security;',
      'create policy "le" on public.pedidos for select using (true);',
      'create table public.clientes (id uuid primary key, nome text, telefone text);',
      'grant select on public.clientes to anon;',
      'create table public.itens_pedido (id uuid primary key, pedido_id uuid);',
      'alter table public.itens_pedido enable row level security;',
      'create function public.resumo_pedidos() returns numeric language sql security definer as $$ select sum(total) from public.pedidos $$;',
      "insert into storage.buckets (id, name, public) values ('fotos', 'fotos', true);",
      '',
    ].join('\n'),
  );
  escreve(join(dir, 'src', 'telas', 'vendas', 'Pedidos.tsx'), "export const lista = () => supabase.from('pedidos').select('*');\nexport const itens = () => supabase.from('itens_pedido').select('*');\nexport const resumo = () => supabase.rpc('resumo_pedidos');\n");
  escreve(join(dir, 'src', 'telas', 'clientes', 'ClientesPage.tsx'), "export const lista = () => supabase.from('clientes').select('*');\n");
  escreve(join(dir, 'supabase', 'functions', 'enviar-aviso', 'index.ts'), "Deno.serve(() => new Response('ok'));\n");
  return dir;
}

const saida = () => {
  const linhas: string[] = [];
  return { linhas, escrever: (t: string) => linhas.push(t), texto: () => linhas.join('\n') };
};

test('o módulo de um arquivo é a primeira pasta que diz a tela', () => {
  assert.equal(moduloDoArquivo('src/telas/vendas/Pedidos.tsx'), 'vendas');
  assert.equal(moduloDoArquivo('app/(painel)/clientes/page.tsx'), 'clientes');
  assert.equal(moduloDoArquivo('src/components/NotasFiscaisPage.tsx'), 'notas-fiscais');
  assert.equal(moduloDoArquivo('src/index.ts'), 'raiz');
});

test('o rascunho agrupa pelo que cada tela chama e põe o resto no projeto inteiro ou sem área', () => {
  const dir = projeto();
  const fatos = fatosDoRepositorio(dir);
  assert.deepEqual(fatos.tabelas, ['clientes', 'itens_pedido', 'pedidos']);
  assert.deepEqual(fatos.buckets, ['fotos']);
  const r = proporAreas(fatos);
  const vendas = r.areas.find((a) => a.nome === 'vendas')!;
  assert.deepEqual(vendas.tabelas, ['itens_pedido', 'pedidos']);
  assert.deepEqual(vendas.funcoes, ['resumo_pedidos']);
  assert.deepEqual(vendas.app, ['src/telas/vendas']);
  assert.deepEqual(r.areas.find((a) => a.nome === 'clientes')?.tabelas, ['clientes']);
  const inteiro = r.areas.find((a) => a.nome === PROJETO_INTEIRO)!;
  assert.deepEqual(inteiro.buckets, ['fotos'], 'o bucket que nenhuma tela chama fica no projeto inteiro');
  assert.deepEqual(r.sem_area?.edges, ['enviar-aviso'], 'a Edge que ninguém chama espera o Claude pôr numa área');
});

test('conferir o mapa: forma, projeto inteiro automático, avisos de nome que não existe e de objeto sem área', () => {
  assert.match(conferirMapa({}).problemas[0]!, /falta "areas"/);
  const ruim = conferirMapa({ areas: [{ nome: 'Vendas', titulo: '', tabelas: ['pedidos'] }, { nome: 'vazia', titulo: 'Vazia' }] });
  assert.ok(ruim.problemas.some((p) => /minúsculo com hífen/.test(p)));
  assert.ok(ruim.problemas.some((p) => /falta "titulo"/.test(p)));
  assert.ok(ruim.problemas.some((p) => /não tem nada/.test(p)));
  const dir = projeto();
  const ok = conferirMapa({ areas: [{ nome: 'vendas', titulo: 'Vendas', tabelas: ['pedidos', 'inexistente'], app: ['src\\telas\\vendas\\'] }] }, fatosDoRepositorio(dir));
  assert.deepEqual(ok.problemas, []);
  assert.deepEqual(ok.mapa!.areas.map((a) => a.nome), ['vendas', PROJETO_INTEIRO]);
  assert.deepEqual(ok.mapa!.areas[0]!.app, ['src/telas/vendas'], 'a barra do Windows e a do fim saem');
  assert.ok(ok.avisos.some((a) => /tabela "inexistente".*não está no repositório/.test(a)));
  assert.ok(ok.avisos.some((a) => /tabela\(s\) ou view\(s\) sem área: clientes, itens_pedido/.test(a)));
});

const MAPA: Pick<MapaDeAreas, 'areas'> = {
  areas: [
    { nome: 'vendas', titulo: 'Vendas', telas: ['Pedidos'], tabelas: ['pedidos'], funcoes: ['resumo_pedidos'], edges: ['enviar-aviso'], buckets: [], app: ['src/telas/vendas'] },
    { nome: 'relatorios', titulo: 'Relatórios', telas: [], tabelas: [], funcoes: [], edges: [], buckets: ['relatorios'], app: ['src/telas/vendas/relatorios'] },
    { nome: 'clientes', titulo: 'Clientes', telas: [], tabelas: ['clientes'], funcoes: [], edges: [], buckets: [], app: ['src/telas/clientes'] },
    { nome: PROJETO_INTEIRO, titulo: 'Projeto inteiro', telas: [], tabelas: [], funcoes: [], edges: [], buckets: [], app: [] },
  ],
};

test('a área de cada objeto: tabela, função, Edge, bucket, rota da API, arquivo e login', () => {
  assert.equal(areaDoObjeto(MAPA, 'pedidos'), 'vendas');
  assert.equal(areaDoObjeto(MAPA, 'pedidos (escrita)'), 'vendas');
  assert.equal(areaDoObjeto(MAPA, 'resumo_pedidos(uuid)'), 'vendas');
  assert.equal(areaDoObjeto(MAPA, '/rest/v1/clientes?select=*'), 'clientes');
  assert.equal(areaDoObjeto(MAPA, '/rest/v1/rpc/resumo_pedidos'), 'vendas');
  assert.equal(areaDoObjeto(MAPA, '/functions/v1/enviar-aviso'), 'vendas');
  assert.equal(areaDoObjeto(MAPA, 'edge:enviar-aviso'), 'vendas');
  assert.equal(areaDoObjeto(MAPA, 'bucket:relatorios'), 'relatorios');
  assert.equal(areaDoObjeto(MAPA, 'bucket:outro'), PROJETO_INTEIRO, 'bucket sem área cai no projeto inteiro');
  assert.equal(areaDoObjeto(MAPA, '/auth/v1/signup'), PROJETO_INTEIRO);
  assert.equal(areaDoObjeto(MAPA, 'src/telas/vendas/relatorios/Mensal.tsx:12'), 'relatorios', 'a pasta mais específica ganha');
  assert.equal(areaDoObjeto(MAPA, 'src/telas/vendas/Pedidos.tsx'), 'vendas');
  assert.equal(areaDoObjeto(MAPA, 'src/lib/supabase.ts'), PROJETO_INTEIRO, 'arquivo do app que nenhuma área cita é do projeto inteiro');
  assert.equal(areaDoObjeto(MAPA, 'tabela_que_nao_existe'), undefined);
});

test('a ordem pelo risco: mais pistas críticas primeiro; as pistas sem área vão para ""', () => {
  const s = (objeto: string, perigo: Suspeita['perigo'], tipo: Suspeita['tipo'] = 'tabela', onde = 'x.sql:1') => ({ objeto, perigo, tipo, onde });
  const pistas = [s('pedidos', 'medio'), s('clientes', 'critico'), s('clientes', 'baixo'), s('x', 'alto', 'código', 'src/telas/vendas/Pedidos.tsx:3'), s('sumida', 'alto')];
  assert.deepEqual(ordemPeloRisco(MAPA, pistas), ['clientes', 'vendas', 'relatorios', PROJETO_INTEIRO]);
  const por = pistasPorArea(MAPA, pistas);
  assert.equal(por.get('vendas')?.length, 2, 'a pista de código cai na área pelo arquivo');
  assert.deepEqual(por.get('')?.map((x) => x.objeto), ['sumida']);
});

test('o estado da área', () => {
  const inicio = '2026-12-04T10:00:00.000Z';
  assert.equal(estadoDaArea({}), 'nao-inspecionada');
  assert.equal(estadoDaArea({ rapido: { area: 'a', inicio, por: 'p', julgamentos: [] } }), 'em-inspecao');
  assert.equal(estadoDaArea({ rapido: { area: 'a', inicio, fim: inicio, por: 'p', julgamentos: [] } }), 'olhada-pelo-codigo');
  assert.equal(estadoDaArea({ inspecaoCompleta: true, rapido: { area: 'a', inicio, fim: inicio, por: 'p', julgamentos: [] } }), 'inspecionada');
  assert.equal(estadoDaArea({ inspecaoCompleta: true, pistaAberta: true }), 'em-inspecao');
});

test('o primeiro /ronda: propor, gravar, aprovar; depois área por área, sempre com o sim, até o painel', async () => {
  const dir = projeto();
  const dados = join(dir, '.ronda', 'dados');
  const agora = new Date('2026-12-04T12:00:00Z');
  const o = saida();
  assert.equal(await rodar(['areas', 'propor', '--projeto', dir], o.escrever), SAIDA.ok);
  assert.match(o.texto(), /RASCUNHO do mapa/);
  const pastas = pastasDasAreas(dados);
  const rascunho = JSON.parse(readFileSync(pastas.rascunho, 'utf8')) as RascunhoDoMapa;

  // Sem mapa gravado, nada começa.
  assert.equal(await rodar(['areas', 'comecar', 'vendas', '--por', 'p', '--projeto', dir], () => {}), SAIDA.uso);

  // O Claude dá os nomes que a pessoa vê e põe a Edge numa área.
  for (const a of rascunho.areas) {
    if (a.nome === 'vendas') Object.assign(a, { titulo: 'Vendas', telas: ['Pedidos'], edges: ['enviar-aviso'], descricao: 'Pedidos e itens de cada venda' });
    if (a.nome === 'clientes') Object.assign(a, { titulo: 'Clientes', telas: ['Clientes'] });
  }
  delete rascunho.sem_area;
  writeFileSync(pastas.rascunho, JSON.stringify(rascunho));
  const g = saida();
  assert.equal(await rodar(['areas', 'gravar', '--projeto', dir], g.escrever), SAIDA.ok);
  assert.match(g.texto(), /AINDA NÃO APROVADO/);
  assert.match(g.texto(), /pergunte se aprova/);
  const mapa = lerMapa(dados)!;
  assert.equal(mapa.aprovado, undefined);
  assert.equal(mapa.ordem[0], 'clientes', 'a tabela sem RLS e aberta ao anon vem primeiro pelo risco');

  // Antes do sim ao mapa, nenhuma área começa; o painel avisa.
  assert.equal(await rodar(['areas', 'comecar', 'clientes', '--por', 'p', '--projeto', dir], () => {}), SAIDA.uso);
  let s = lerSituacao({ raiz: dir, rondaDir: join(dir, '.ronda'), dadosDir: dados }, new Map(), agora);
  assert.match(paginaDaSituacao(s), /O mapa das áreas espera a sua aprovação/);

  assert.equal(await rodar(['areas', 'aprovar', '--projeto', dir], () => {}), SAIDA.uso, 'aprovar pede --por');
  const ap = saida();
  assert.equal(await rodar(['areas', 'aprovar', '--por', 'a pessoa, na conversa', '--projeto', dir], ap.escrever), SAIDA.ok);
  assert.match(ap.texto(), /todas ainda não inspecionadas/);
  assert.match(ap.texto(), /Clientes \[clientes\]/);

  // O painel nasce com todas as áreas não inspecionadas e as pistas só como pontos suspeitos.
  s = lerSituacao({ raiz: dir, rondaDir: join(dir, '.ronda'), dadosDir: dados }, new Map(), agora);
  assert.deepEqual(s.areas.filter((a) => !a.foraDoPerfil).map((a) => [a.nome, a.estado]), [
    ['clientes', 'nao-inspecionada'],
    ['vendas', 'nao-inspecionada'],
    [PROJETO_INTEIRO, 'nao-inspecionada'],
  ]);
  const clientes = s.areas.find((a) => a.nome === 'clientes')!;
  assert.ok(clientes.pontosSuspeitos > 0);
  let html = paginaDaSituacao(s);
  assert.match(html, /<b>0 de 3<\/b><span>áreas inspecionadas/);
  assert.match(html, /<b>0<\/b><span>vulnerabilidades abertas<\/span>/, 'ponto suspeito não conta como vulnerabilidade');
  assert.match(html, /<span class="status st-nunca">Não inspecionada<\/span><span class="nome">Clientes<\/span><span class="contagens"><span class="rodape">\d+ pontos? para analisar<\/span>/);
  assert.match(html, /“Ronda, inspecione a área Clientes\.”/);
  assert.match(html, /Nível 1 de 2/, 'sem autorização nem perfil: nível 1');
  assert.match(resposta(s).titulo, /Ainda não dá para dizer que está tudo certo/);

  // A área: o sim, as pistas, o julgamento.
  assert.equal(await rodar(['areas', 'comecar', 'clientes', '--projeto', dir], () => {}), SAIDA.uso, 'comecar pede --por');
  assert.equal(await rodar(['areas', 'comecar', 'clientes', '--por', 'a pessoa, na conversa', '--projeto', dir], () => {}), SAIDA.ok);
  const pj = saida();
  assert.equal(await rodar(['areas', 'pistas', 'clientes', '--json', '--projeto', dir], pj.escrever), SAIDA.ok);
  const pistas = JSON.parse(pj.texto()) as Suspeita[];
  assert.ok(pistas.length >= 1);
  assert.equal(await rodar(['areas', 'fechar', 'clientes', '--projeto', dir], () => {}), SAIDA.uso, 'não fecha com pista sem julgamento');

  const julg = join(dir, 'julgamento.json');
  writeFileSync(julg, JSON.stringify([{ pistas: [pistas[0]!.id], veredito: 'forte', motivo: 'sem perfil' }]));
  const ruim = saida();
  assert.equal(await rodar(['areas', 'julgar', 'clientes', '--arquivo', julg, '--projeto', dir], ruim.escrever), SAIDA.uso, 'a vulnerabilidade precisa do texto para quem não é técnico');
  const [forte, ...resto] = pistas;
  writeFileSync(
    julg,
    JSON.stringify([
      {
        pistas: [forte!.id],
        veredito: 'forte',
        perigo: 'critico',
        motivo: 'A tabela clientes não liga o RLS e o anon tem select: a chave pública lê todas as linhas.',
        titulo: 'Qualquer pessoa consegue ler o cadastro de clientes',
        descricao: 'O cadastro de clientes pode ser lido sem login, apenas com a chave pública do site.',
        risco: 'Nomes e telefones de todos os clientes ficam expostos.',
        corrigir: 'Ligar as regras de acesso por linha na tabela de clientes e retirar a leitura de quem não fez login.',
        causa: 'RLS desligado em public.clientes e grant select para anon.',
      },
      ...resto.map((p) => ({ pistas: [p.id], veredito: 'descartada', motivo: 'A mesma causa da pista forte, sem outra exposição.' })),
    ]),
  );
  const j = saida();
  assert.equal(await rodar(['areas', 'julgar', 'clientes', '--arquivo', julg, '--projeto', dir], j.escrever), SAIDA.ok);
  assert.match(j.texto(), /Suspeitas fortes \(o código mostra, falta comprovar\): F-001/);
  const [f] = loadFindingStates(join(dados, 'achados.json'));
  assert.equal(f!.nivel, 'suspeita forte');
  assert.equal(f!.area, 'clientes');
  assert.equal(f!.texto?.titulo, 'Qualquer pessoa consegue ler o cadastro de clientes');
  assert.match(f!.history[0]!.note, /^Suspeita forte \(o código da área mostra a vulnerabilidade; ainda sem comprovação\)\./);

  // Julgar de novo a mesma pista não duplica a vulnerabilidade; com texto ou atacante novos, atualiza o achado.
  const igual = saida();
  assert.equal(await rodar(['areas', 'julgar', 'clientes', '--arquivo', julg, '--projeto', dir], igual.escrever), SAIDA.ok);
  assert.match(igual.texto(), /Já registradas antes, sem mudança: F-001/);
  const antes = JSON.parse(readFileSync(julg, 'utf8')) as Array<Record<string, unknown>>;
  antes[0] = { ...antes[0], atacante: OUTRA_CONTA, risco: 'Qualquer conta do sistema lê nomes e telefones de todos os clientes.' };
  writeFileSync(julg, JSON.stringify(antes));
  const novo = saida();
  assert.equal(await rodar(['areas', 'julgar', 'clientes', '--arquivo', julg, '--projeto', dir], novo.escrever), SAIDA.ok);
  assert.match(novo.texto(), /Atualizadas com o julgamento novo[^:]*: F-001/);
  const depois = loadFindingStates(join(dados, 'achados.json'));
  assert.equal(depois.length, 1);
  assert.equal(depois[0]!.attacker, OUTRA_CONTA);
  assert.equal(depois[0]!.texto?.risco, 'Qualquer conta do sistema lê nomes e telefones de todos os clientes.');
  assert.equal(depois[0]!.texto?.titulo, 'Qualquer pessoa consegue ler o cadastro de clientes');
  assert.match(depois[0]!.history.at(-1)!.note, /^Julgamento refeito na leitura da área/);

  // O que o Claude achou lendo a área sem pista automática: entra como forte, com alvo e perigo; o de outra área, não.
  const extra = join(dir, 'extra.json');
  const textoExtra = { veredito: 'forte', motivo: 'O canal da tela de clientes não confere a loja de quem assina.', titulo: 'O canal de clientes avisa contas de outras lojas', descricao: 'd', risco: 'r', corrigir: 'c' };
  writeFileSync(extra, JSON.stringify([{ ...textoExtra, alvo: 'realtime:clientes' }]));
  assert.equal(await rodar(['areas', 'julgar', 'clientes', '--arquivo', extra, '--projeto', dir], () => {}), SAIDA.uso, 'sem pista, precisa do perigo');
  writeFileSync(extra, JSON.stringify([{ ...textoExtra, alvo: 'pedidos', perigo: 'medio' }]));
  const outra = saida();
  assert.equal(await rodar(['areas', 'julgar', 'clientes', '--arquivo', extra, '--projeto', dir], outra.escrever), SAIDA.uso);
  writeFileSync(extra, JSON.stringify([{ ...textoExtra, alvo: 'realtime:clientes', perigo: 'medio' }]));
  const sp = saida();
  assert.equal(await rodar(['areas', 'julgar', 'clientes', '--arquivo', extra, '--projeto', dir], sp.escrever), SAIDA.ok);
  assert.match(sp.texto(), /Sem pista automática, achadas lendo a área: realtime:clientes/);
  assert.equal(await rodar(['areas', 'julgar', 'clientes', '--arquivo', extra, '--projeto', dir], () => {}), SAIDA.ok);
  assert.equal(loadFindingStates(join(dados, 'achados.json')).length, 2, 'julgar de novo o achado sem pista não duplica');
  assert.equal(lerInspecaoDaArea(dados, 'clientes')!.julgamentos.filter((j) => j.alvo === 'realtime:clientes').length, 1);
  // Julgada de novo como "confirmada" (o código sozinho prova): o mesmo achado muda de nível.
  writeFileSync(extra, JSON.stringify([{ ...textoExtra, veredito: 'confirmada', alvo: 'realtime:clientes', perigo: 'medio' }]));
  const conf = saida();
  assert.equal(await rodar(['areas', 'julgar', 'clientes', '--arquivo', extra, '--projeto', dir], conf.escrever), SAIDA.ok);
  assert.match(conf.texto(), /Atualizadas com o julgamento novo[^:]*: F-002/);
  assert.equal(loadFindingStates(join(dados, 'achados.json')).find((f) => f.id === 'F-002')!.nivel, 'confirmada pelo código');

  const fe = saida();
  assert.equal(await rodar(['areas', 'fechar', 'clientes', '--projeto', dir], fe.escrever), SAIDA.ok);
  assert.match(fe.texto(), /1 vulnerabilidade confirmada pelo código \(F-002\), 1 suspeita forte \(F-001\)/);
  assert.match(fe.texto(), /OLHADA PELO CÓDIGO/);
  assert.match(fe.texto(), /A próxima área pelo risco é Vendas \[vendas\]: pergunte à pessoa antes de começar/);
  assert.ok(lerInspecaoDaArea(dados, 'clientes')?.fim);

  // O painel: a área olhada pelo código, a vulnerabilidade nas duas camadas, a outra área ainda não inspecionada.
  s = lerSituacao({ raiz: dir, rondaDir: join(dir, '.ronda'), dadosDir: dados }, new Map(), agora);
  const c = s.areas.find((a) => a.nome === 'clientes')!;
  assert.equal(c.estado, 'olhada-pelo-codigo');
  assert.equal(c.pontosSuspeitos, 0);
  assert.deepEqual(c.porPerigo, [0, 0, 1, 0], 'a suspeita forte não entra na contagem');
  assert.equal(c.descartadas.length, resto.length);
  html = paginaDaSituacao(s);
  assert.match(html, /<b>1 de 3<\/b><span>áreas inspecionadas<\/span>/);
  assert.match(html, /<b>1<\/b><span>vulnerabilidade aberta<\/span>/);
  // A área: Vulnerável (a confirmada pelo código), com o chip tracejado da suspeita, aberta por ser a primeira.
  // O `areas fechar` grava a hora de agora (o relógio de verdade): o rodapé diz o dia dela.
  const [ano, mes, diaDoFim] = new Date().toISOString().slice(0, 10).split('-');
  assert.match(html, new RegExp(`<details class="area st-vulneravel barra-medio" open>\\s*<summary><span class="status st-vulneravel">Vulnerável</span><span class="nome">Clientes</span><span class="contagens"><span class="selo s-medio">1 média</span><span class="chip-susp">1 suspeita</span><span class="rodape">inspecionada em ${diaDoFim}/${mes}/${ano}</span>`));
  assert.match(html, /<span class="titulo">O canal de clientes avisa contas de outras lojas<\/span><span class="como">confirmada pela leitura do código<\/span><span class="fid">F-002<\/span>/);
  // A suspeita forte fica nas suspeitas da área: tracejada, gravidade provável, o que falta e o pedido do nível 2.
  assert.match(html, /<h3>Suspeitas \(1\)<\/h3>\s*<p class="pequeno">Pontos que a leitura do código indica, mas que ainda não foram comprovados\. Não entram na contagem de vulnerabilidades\.<\/p>/);
  assert.match(html, /<details class="susp">\s*<summary><span class="selo-susp">Suspeita<\/span><span class="titulo">Qualquer pessoa consegue ler o cadastro de clientes<\/span><span class="prov">gravidade provável: crítica<\/span><span class="req">requer nível 2<\/span><span class="fid">F-001<\/span>/);
  assert.match(html, /<div class="rotulo">O que falta para comprovar<\/div><div>Um teste entrando com uma conta de teste/, 'outra-conta: o que falta é o teste com login');
  assert.match(html, /“Ronda, quero ativar o nível 2 \(comprovação\)\. Me diga o que preciso fornecer e me ajude a configurar\.”/);
  assert.match(html, /<b>O que o código mostra:<\/b> [^<]+\./);
  assert.match(html, /details\.susp \{ [^}]*border: 1px dashed/);
  assert.match(html, /<b>Causa:<\/b> RLS desligado em public.clientes/);
  assert.match(html, /“Ronda, corrija as vulnerabilidades da área Clientes\.”/);
  // O modal do nível 1: "1 suspeita espera o nível 2" e o botão que troca de aba (sem script).
  assert.match(html, /1 suspeita espera o nível 2 para ter uma conclusão\./);
  assert.match(html, /<label for="aba-2" class="botao">Ver o nível 2 →<\/label>/);
  assert.match(html, /<input type="radio" name="aba-do-nivel" id="aba-1" class="aba-radio" checked>/);
  assert.match(resposta(s).titulo, /^Não\. Há 1 vulnerabilidade aberta: 1 média\.$/);
  assert.doesNotMatch(html, /furo|<script|https?:\/\//i);
});

test('rapido plano --area: só os objetos da área entram na leitura sem login', async () => {
  const dir = projeto();
  const corpo = Buffer.from(JSON.stringify({ iss: 'supabase', ref: 'abcdefghijklmnop', role: 'anon' })).toString('base64url');
  writeFileSync(join(dir, '.env.production'), `NEXT_PUBLIC_SUPABASE_URL=https://abcdefghijklmnop.supabase.co\nNEXT_PUBLIC_SUPABASE_ANON_KEY=eyJhbGciOiJIUzI1NiJ9.${corpo}.assinatura-falsa\n`);
  assert.equal(await rodar(['areas', 'propor', '--projeto', dir], () => {}), SAIDA.ok);
  assert.equal(await rodar(['areas', 'gravar', '--projeto', dir], () => {}), SAIDA.ok);
  const todas = saida();
  assert.equal(await rodar(['rapido', 'plano', '--projeto', dir], todas.escrever), SAIDA.ok);
  assert.match(todas.texto(), /pedidos/);
  const o = saida();
  assert.equal(await rodar(['rapido', 'plano', '--area', 'clientes', '--projeto', dir], o.escrever), SAIDA.ok);
  assert.match(o.texto(), /clientes/);
  assert.doesNotMatch(o.texto(), /pedidos/, 'a tabela de outra área fica de fora');
});

test('a rodada completa prova a suspeita forte: a conta do cenário entra no lugar da genérica', () => {
  const forte = (id: string, target: string): FindingState => ({
    id,
    area: 'clientes',
    target,
    attacker: OUTRA_CONTA,
    status: 'aberto',
    danger: 'alto',
    nivel: 'suspeita forte',
    history: [{ date: '2026-12-04', status: 'aberto', note: 'Suspeita forte (o código da área mostra a vulnerabilidade; ainda sem comprovação). x' }],
  });
  const achados = [forte('F-001', 'clientes'), forte('F-002', 'enderecos')];
  const rodada = [
    { target: 'clientes', attacker: 'membro-b', outcome: 'vazou' as const, evidence: ['2026-12-05/002'] },
    { target: 'enderecos', attacker: 'membro-b', outcome: 'recusado' as const, evidence: ['2026-12-05/004'] },
    { target: 'enderecos', attacker: 'sem-login', outcome: 'vazou' as const, evidence: ['2026-12-05/006'] },
  ];
  assert.deepEqual(leaksWithoutFinding(rodada, achados), [{ target: 'enderecos', attacker: 'sem-login' }], 'a genérica cobre as contas, não o sem login');
  const r = applyRoundRetest(achados, rodada, '2026-12-05', 'inspeção da área clientes', undefined, true);
  const [f1, f2] = r.findings;
  assert.equal(f1!.nivel, 'provado completo');
  assert.equal(f1!.attacker, 'membro-b');
  assert.equal(f1!.status, 'aberto');
  assert.equal(f2!.status, 'fechado', 'a rodada completa recusou o que o código mostrava');
  assert.deepEqual(r.closed, ['F-002']);
});

test('achado muda aceita outra-conta como quem explora, também sem o cenário', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ronda-areas-muda-'));
  const files = { findings: join(dir, 'achados.json'), inspections: join(dir, 'inspecoes'), locks: join(dir, 'travas') };
  const f = addFinding({ area: 'clientes', target: 'clientes', attacker: 'sem-login', danger: 'alto', note: 'x', nivel: 'suspeita forte' }, files);
  assert.equal(changeFinding({ id: f.id, note: 'a leitura sem login foi recusada; uma conta logada chega lá', attacker: OUTRA_CONTA }, files).attacker, OUTRA_CONTA);
  assert.throws(() => changeFinding({ id: f.id, note: 'y', attacker: 'qualquer conta logada' }, files), /outra-conta/);
});
