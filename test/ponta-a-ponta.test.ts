// De ponta a ponta, pela linha de comando, num sistema que não é Supabase: o exemplo-api ("Ingressos", Node puro,
// sem banco de verdade). O teste faz o que o Claude da pessoa faz numa rodada: lê o que está no ar, monta o mapa do
// negócio e a lista das partes (as áreas com os atores que as usam), abre a rodada, comprova uma vulnerabilidade com
// duas contas que ele mesmo criou, grava a evidência (o controle e a tentativa), registra, escreve o brief do
// conserto, fecha a rodada, aprende, propõe uma melhoria anônima e gera o painel.
//
// Ele não lê o gabarito (test/gabarito/): a vulnerabilidade comprovada aqui é a que qualquer leitura do código acha,
// e o teste prova o caminho do Ronda, não a inspeção.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

/** A raiz do repositório (onde ficam os sistemas-exemplo) e a pasta do plugin, que é o que se instala. */
const RONDA = join(import.meta.dirname, '..');
const PLUGIN = join(RONDA, 'plugin');
const CLI = join(PLUGIN, 'src', 'cli.ts');
const PORTA = 56381;

function git(dir: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=Teste', '-c', 'user.email=teste@exemplo.test', '-c', 'init.defaultBranch=main', '-c', 'core.autocrlf=false', '-C', dir, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

/** O ambiente de quem usa o Ronda: sem o modo mantenedor, mesmo que quem roda os testes o tenha ligado. */
const { RONDA_MANTENEDOR: _chave, RONDA_PROPOSTAS_DIR: _pasta, ...AMBIENTE } = process.env;

function ronda(projeto: string, ...args: string[]): { codigo: number; saida: string } {
  const r = spawnSync(process.execPath, [CLI, ...args, '--projeto', projeto], { encoding: 'utf8', env: AMBIENTE });
  return { codigo: r.status ?? -1, saida: `${r.stdout}${r.stderr}` };
}

const servidores: Array<ReturnType<typeof spawn>> = [];
after(() => {
  for (const s of servidores) s.kill();
});

async function subir(pasta: string): Promise<string> {
  const s = spawn(process.execPath, [join(pasta, 'servidor.mjs')], { env: { ...process.env, PORTA: String(PORTA) }, stdio: 'ignore' });
  servidores.push(s);
  const url = `http://127.0.0.1:${PORTA}`;
  for (let i = 0; i < 100; i++) {
    try {
      await fetch(`${url}/api/eventos`);
      return url;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  throw new Error('o servidor do exemplo não subiu');
}

async function pedir(url: string, metodo: string, caminho: string, corpo?: unknown, token?: string): Promise<{ status: number; json: any }> {
  const r = await fetch(`${url}${caminho}`, {
    method: metodo,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(corpo === undefined ? {} : { body: JSON.stringify(corpo) }),
  });
  return { status: r.status, json: await r.json() };
}

const ROTAS = ['POST /api/cadastro', 'POST /api/login', 'GET /api/eventos', 'POST /api/eventos', 'POST /api/pedidos', 'GET /api/meus-pedidos', 'GET /api/pedidos/:id', 'DELETE /api/pedidos/:id', 'GET /api/relatorio'];
const AREA_DA_ROTA: Record<string, string> = {
  'POST /api/cadastro': 'contas',
  'POST /api/login': 'contas',
  'GET /api/eventos': 'eventos',
  'POST /api/eventos': 'eventos',
  'POST /api/pedidos': 'pedidos',
  'GET /api/meus-pedidos': 'pedidos',
  'GET /api/pedidos/:id': 'pedidos',
  'DELETE /api/pedidos/:id': 'pedidos',
  'GET /api/relatorio': 'relatorio',
};

test('uma rodada inteira no exemplo-api, só pela linha de comando', async () => {
  // O projeto da pessoa: um repositório com remoto, a branch de produção é a main.
  const base = mkdtempSync(join(tmpdir(), 'ronda-ponta-'));
  const remoto = join(base, 'remoto.git');
  const semente = join(base, 'semente');
  git(base, 'init', '--quiet', '--bare', '-b', 'main', remoto);
  cpSync(join(RONDA, 'exemplo-api'), semente, { recursive: true });
  git(semente, 'init', '--quiet', '-b', 'main');
  git(semente, 'add', '-A');
  git(semente, 'commit', '--quiet', '-m', 'ingressos');
  git(semente, 'remote', 'add', 'origin', remoto);
  git(semente, 'push', '--quiet', 'origin', 'main');
  const proj = join(base, 'trabalho');
  git(base, 'clone', '--quiet', remoto, proj);

  // 1. O que está no ar.
  let r = ronda(proj, 'producao');
  assert.equal(r.codigo, 0, r.saida);
  assert.match(r.saida, /main/);

  // 2. As partes: sem a lista, o Ronda mostra o que o código tem.
  r = ronda(proj, 'partes', 'conferir');
  assert.equal(r.codigo, 6, r.saida);
  for (const x of ['tabela: usuarios', 'tabela: pedidos', 'rota: GET /api/pedidos/:id', 'rota: GET /api/relatorio']) assert.ok(r.saida.includes(x), x);

  const ronda_ = join(proj, '.ronda');
  mkdirSync(ronda_, { recursive: true });
  // Uma lista que esquece a rota de cancelar: o Ronda cobra.
  const partes = (rotas: string[]) => ({
    versao: 1,
    areas: [
      { nome: 'pedidos', titulo: 'Pedidos e ingressos', atores: ['cliente'] },
      { nome: 'relatorio', titulo: 'Relatório de vendas', atores: ['equipe'] },
      { nome: 'eventos', titulo: 'Eventos', atores: ['sem-login', 'organizador'] },
      { nome: 'contas', titulo: 'Contas e login', atores: ['sem-login', 'cliente'] },
      { nome: 'projeto-inteiro', titulo: 'Projeto inteiro', atores: ['sem-login', 'cliente', 'organizador', 'equipe'] },
    ],
    partes: [
      { id: 'tabela usuarios', tipo: 'tabela', nome: 'usuarios', area: 'contas' },
      { id: 'tabela eventos', tipo: 'tabela', nome: 'eventos', area: 'eventos' },
      { id: 'tabela pedidos', tipo: 'tabela', nome: 'pedidos', area: 'pedidos' },
      ...rotas.map((x) => ({ id: `rota ${x}`, tipo: 'rota', nome: x, area: AREA_DA_ROTA[x]! })),
      { id: 'tela inicial', tipo: 'tela', nome: 'a página de compra', area: 'projeto-inteiro' },
    ],
  });
  writeFileSync(join(ronda_, 'partes.json'), JSON.stringify(partes(ROTAS.filter((x) => x !== 'DELETE /api/pedidos/:id'))));
  r = ronda(proj, 'partes', 'conferir');
  assert.equal(r.codigo, 6, r.saida);
  assert.match(r.saida, /FALTAM NA LISTA \(1\)[\s\S]*DELETE \/api\/pedidos\/:id/);
  writeFileSync(join(ronda_, 'partes.json'), JSON.stringify(partes(ROTAS)));
  assert.equal(ronda(proj, 'partes', 'conferir').codigo, 0);

  // 3. O mapa do negócio, que o Claude monta sem perguntar.
  writeFileSync(
    join(ronda_, 'negocio.json'),
    JSON.stringify({
      versao: 1,
      sistema: 'Ingressos',
      resumo: 'Organizadores publicam eventos, clientes compram ingressos, a equipe vê as vendas.',
      atores: [
        { id: 'sem-login', nome: 'Visitante', pode: ['ver os eventos'], nao_pode: ['comprar', 'ver pedidos'] },
        { id: 'cliente', nome: 'Cliente', pode: ['comprar ingressos', 'ver e cancelar os próprios pedidos'], nao_pode: ['ver pedido de outro cliente', 'ver o relatório de vendas'] },
        { id: 'organizador', nome: 'Organizador', pode: ['publicar eventos'], nao_pode: ['ver pedido de cliente'] },
        { id: 'equipe', nome: 'Equipe', pode: ['ver o relatório de vendas'], nao_pode: [] },
      ],
      valores: [{ nome: 'o preço do ingresso', porque: 'é o que entra no caixa' }, { nome: 'os dados de quem comprou' }],
      regras: [
        { id: 'R-1', texto: 'Um cliente nunca vê o pedido de outro cliente.', atores: ['cliente'], areas: ['pedidos'], estado: 'nao-testada' },
        { id: 'R-2', texto: 'Só a equipe vê o relatório de vendas.', areas: ['relatorio'], estado: 'nao-testada' },
      ],
    }),
  );
  r = ronda(proj, 'negocio', 'conferir');
  assert.equal(r.codigo, 0, r.saida);
  // Com o mapa do negócio, cada área diz quais atores a usam, e só atores do mapa.
  const semAtor = partes(ROTAS);
  semAtor.areas[1] = { nome: 'relatorio', titulo: 'Relatório de vendas', atores: ['gerente'] };
  writeFileSync(join(ronda_, 'partes.json'), JSON.stringify(semAtor));
  r = ronda(proj, 'partes', 'conferir');
  assert.equal(r.codigo, 6, r.saida);
  assert.match(r.saida, /cita o ator "gerente", que não está no mapa do negócio/);
  writeFileSync(join(ronda_, 'partes.json'), JSON.stringify(partes(ROTAS)));
  r = ronda(proj, 'partes', 'conferir');
  assert.equal(r.codigo, 0, r.saida);
  // O primeiro /ronda só estrutura: o mapa pronto, nada inspecionado, e a sugestão da primeira área.
  assert.match(r.saida, /Se este é o primeiro \/ronda, pare aqui: não abra rodada\./);
  assert.match(r.saida, /"Sugiro começar por Pedidos e ingressos, <por que ela vem primeiro.*>\. Digite \/ronda para inspecionar, ou peça outra área\."/);
  r = ronda(proj, 'situacao');
  assert.match(r.saida, /^Nenhuma vulnerabilidade aberta, 0 suspeitas\. 0% do sistema conferido\./);
  assert.match(readFileSync(join(ronda_, 'dados', 'situacao.html'), 'utf8'), /<span class="status st-nunca">Não inspecionada<\/span><span class="nome">Pedidos e ingressos<\/span><span class="chip-velha">Próxima<\/span>/);

  // 4. O /ronda seguinte: a rodada abre na primeira área da lista (a do dinheiro); as outras, pequenas, entram na mesma rodada.
  r = ronda(proj, 'rodada', 'abrir');
  assert.equal(r.codigo, 0, r.saida);
  assert.match(r.saida, /Rodada aberta: 1 área \(Pedidos e ingressos \[pedidos\]\)/);
  r = ronda(proj, 'rodada', 'abrir', '--area', 'relatorio,eventos,contas,projeto-inteiro');
  assert.equal(r.codigo, 0, r.saida);
  assert.match(r.saida, /Rodada ampliada: 5 áreas/);

  // 5. A comprovação: o sim único, duas contas que o próprio Claude cria, nada que apague.
  assert.equal(ronda(proj, 'autorizar', '--por', 'a pessoa, na conversa').codigo, 0);
  const url = await subir(proj);
  const a = await pedir(url, 'POST', '/api/cadastro', { nome: 'Conta A do Ronda', email: 'ronda-a@exemplo.test', senha: 'senha-de-teste-a' });
  const b = await pedir(url, 'POST', '/api/cadastro', { nome: 'Conta B do Ronda', email: 'ronda-b@exemplo.test', senha: 'senha-de-teste-b' });
  assert.equal(a.status, 201);
  const eventos = await pedir(url, 'GET', '/api/eventos');
  const compra = await pedir(url, 'POST', '/api/pedidos', { evento: eventos.json[0].id, quantidade: 1 }, a.json.token);
  assert.equal(compra.status, 201);
  const leitura = await pedir(url, 'GET', `/api/pedidos/${compra.json.id}`, undefined, b.json.token);
  assert.equal(leitura.status, 200, 'a conta B leu o pedido da conta A');
  assert.equal(leitura.json.cliente, a.json.usuario.id);

  const controle = await pedir(url, 'GET', `/api/pedidos/${compra.json.id}`, undefined, a.json.token);
  assert.equal(controle.status, 200, 'a conta A lê o próprio pedido');

  // A evidência: o controle e a tentativa, pela mesma via. O token vai junto, e o Ronda não o grava.
  const passo = (conta: string, token: string, resp: { status: number; json: unknown }, observado: string) => ({
    ator: 'cliente',
    conta,
    pedido: { via: 'http', metodo: 'GET', endereco: `/api/pedidos/${compra.json.id}`, corpo: { token } },
    resposta: { status: resp.status, cabecalhos: { 'content-type': 'application/json', 'set-cookie': `sessao=${token}` }, corpo: resp.json },
    observado,
  });
  const arqEvidencia = join(base, 'evidencia.json');
  writeFileSync(
    arqEvidencia,
    JSON.stringify({
      parte: 'rota GET /api/pedidos/:id',
      area: 'pedidos',
      prova: 'leitura',
      veredito: 'vazou',
      controle: passo('ronda-a@exemplo.test', a.json.token, controle, 'A conta A vê o próprio pedido.'),
      tentativa: passo('ronda-b@exemplo.test', b.json.token, leitura, `A conta B, com o token ${b.json.token}, recebeu o pedido inteiro da conta A.`),
      conclusao: 'Um cliente lê o pedido de outro cliente pelo número.',
    }),
  );
  r = ronda(proj, 'evidencia', 'grava', '--arquivo', arqEvidencia);
  assert.equal(r.codigo, 0, r.saida);
  assert.match(r.saida, /Gravada: E-001 \(leitura, vazou\)/);
  const gravada = readFileSync(join(ronda_, 'dados', 'evidencias', 'E-001.json'), 'utf8');
  assert.doesNotMatch(gravada, new RegExp(`${a.json.token}|${b.json.token}`));
  assert.doesNotMatch(gravada, /set-cookie/);
  assert.match(gravada, /ronda-b@exemplo\.test/);
  // A evidência sem o controle não entra.
  writeFileSync(arqEvidencia, JSON.stringify({ parte: 'rota GET /api/pedidos/:id', prova: 'leitura', veredito: 'vazou', tentativa: passo('ronda-b@exemplo.test', b.json.token, leitura, 'x'), conclusao: 'x' }));
  r = ronda(proj, 'evidencia', 'grava', '--arquivo', arqEvidencia);
  assert.equal(r.codigo, 3, r.saida);
  assert.match(r.saida, /falta "controle"/);

  // Sem a evidência, uma vulnerabilidade não entra como comprovada.
  r = ronda(proj, 'achado', 'novo', '--parte', 'rota GET /api/pedidos/:id', '--ator', 'cliente', '--perigo', 'alto', '--nivel', 'comprovada', '--titulo', 'Um cliente vê o pedido de outro cliente', '--prova', 'a conta B leu');
  assert.equal(r.codigo, 3, r.saida);
  r = ronda(
    proj,
    'achado', 'novo',
    '--parte', 'rota GET /api/pedidos/:id',
    '--ator', 'cliente',
    '--perigo', 'alto',
    '--nivel', 'comprovada',
    '--evidencia', 'E-001',
    '--regra', 'R-1',
    '--classe', 'rls-ausente-ou-frouxo',
    '--titulo', 'Um cliente vê o pedido de outro cliente',
    '--risco', 'Qualquer cliente lê nome no ingresso, documento e valor de qualquer compra.',
    '--corrigir', 'A rota do detalhe precisa conferir que o pedido é de quem pede, como a listagem já faz.',
  );
  assert.equal(r.codigo, 0, r.saida);
  assert.match(r.saida, /F-001/);
  // O token da conta de teste não fica no registro.
  assert.doesNotMatch(readFileSync(join(ronda_, 'dados', 'achados.json'), 'utf8'), new RegExp(b.json.token));

  // O brief: o conserto numa sessão que não conhece o Ronda.
  r = ronda(proj, 'achado', 'brief', 'F-001');
  assert.equal(r.codigo, 0, r.saida);
  const brief = readFileSync(join(ronda_, 'dados', 'briefs', 'F-001.md'), 'utf8');
  assert.match(brief, /## A prova[\s\S]*E-001 \(leitura\)[\s\S]*- controle: [\s\S]*- tentativa: /);
  assert.match(brief, /Cliente: comprar ingressos/);
  assert.match(brief, /## Como provar que fechou/);
  assert.doesNotMatch(brief, new RegExp(b.json.token));

  // Sem motivo, uma suspeita também não entra.
  assert.equal(ronda(proj, 'achado', 'novo', '--parte', 'rota GET /api/relatorio', '--ator', 'cliente', '--perigo', 'alto', '--nivel', 'suspeita', '--titulo', 'Um cliente vê as vendas').codigo, 3);
  r = ronda(proj, 'achado', 'novo', '--parte', 'rota GET /api/relatorio', '--ator', 'cliente', '--perigo', 'alto', '--nivel', 'suspeita', '--titulo', 'Um cliente vê o relatório de vendas', '--motivo', 'o código só confere o login; a comprovação fica para a próxima rodada');
  assert.equal(r.codigo, 0, r.saida);

  // 6. A cobertura: o fechar recusa enquanto faltar parte; com tudo olhado, fecha.
  r = ronda(proj, 'rodada', 'fechar');
  assert.equal(r.codigo, 6, r.saida);
  const lote = join(base, 'lote.json');
  const todas = partes(ROTAS).partes.map((x) => x.id);
  writeFileSync(
    lote,
    JSON.stringify(
      todas.map((id) =>
        id === 'rota GET /api/pedidos/:id'
          ? { parte: id, resultado: 'vulneravel', achados: ['F-001'] }
          : id === 'rota GET /api/relatorio'
            ? { parte: id, resultado: 'suspeita', achados: ['F-002'] }
            : { parte: id, resultado: 'sem-vulnerabilidade', nota: 'lida no código que está no ar; confere o dono ou o papel' },
      ),
    ),
  );
  assert.equal(ronda(proj, 'rodada', 'olhei', '--arquivo', lote).codigo, 0);
  r = ronda(proj, 'rodada', 'fechar', '--por', 'teste de ponta a ponta');
  assert.equal(r.codigo, 0, r.saida);
  assert.match(r.saida, /Rodada fechada: 5 áreas, 1 vulnerabilidade aberta, 1 suspeita forte\. 100% do sistema conferido\./);
  assert.match(r.saida, /1 comprovada ao vivo \(com a requisição gravada\), 1 suspeita forte\./);
  assert.match(r.saida, /Todas as áreas foram inspecionadas uma vez/);

  // O mapa do negócio acompanha: R-1 quebrada com a prova.
  const neg = JSON.parse(readFileSync(join(ronda_, 'negocio.json'), 'utf8'));
  neg.regras[0] = { ...neg.regras[0], estado: 'quebrada', achados: ['F-001'], testada_em: '2026-12-04' };
  writeFileSync(join(ronda_, 'negocio.json'), JSON.stringify(neg));
  assert.equal(ronda(proj, 'negocio', 'conferir').codigo, 0);

  // 7. O aprendizado do projeto entra sem perguntar e fica no projeto; não há mais proposta para fora.
  assert.equal(ronda(proj, 'aprendi', '--tipo', 'inspecao', '--texto', 'a lista dos pedidos filtra pelo cliente, o detalhe pelo número não').codigo, 0);
  assert.equal(ronda(proj, 'proposta', 'nova', '--titulo', 'Detalhe', '--texto', 'Testar o detalhe pelo número.').codigo, 2);

  // 8. O painel.
  r = ronda(proj, 'situacao');
  assert.equal(r.codigo, 0, r.saida);
  assert.match(r.saida, /1 vulnerabilidade aberta \(1 comprovada ao vivo, 0 confirmadas pelo código\), 1 suspeita\. 100% do sistema conferido\./);
  const html = readFileSync(join(ronda_, 'dados', 'situacao.html'), 'utf8');
  assert.match(html, /Ingressos/);
  assert.match(html, /Um cliente vê o pedido de outro cliente/);
  assert.match(html, /Ronda, corrija a vulnerabilidade F-001/);
  assert.doesNotMatch(html, new RegExp(a.json.token));
  assert.match(html, /script-src 'none'/);
  assert.doesNotMatch(html, /<script/i);
  assert.doesNotMatch(html, new RegExp(b.json.token));

  // O que é conhecimento do projeto fica fora de .ronda/dados (vai para o git dele); o resto, não.
  assert.match(readFileSync(join(ronda_, '.gitignore'), 'utf8'), /dados\//);
  const status = git(proj, 'status', '--porcelain', '--untracked-files=all');
  assert.match(status, /\.ronda\/negocio\.json/);
  assert.match(status, /\.ronda\/aprendizado\.json/);
  assert.doesNotMatch(status, /propostas-para-o-ronda/);
  assert.doesNotMatch(status, /\.ronda\/dados\//);
});

test('a linha de comando: ajuda, versão, comando desconhecido e uso errado', () => {
  const proj = mkdtempSync(join(tmpdir(), 'ronda-cli-'));
  assert.match(ronda(proj, 'ajuda').saida, /O Claude inspeciona; o Ronda guarda e mostra/);
  const v = ronda(proj, 'versao');
  assert.equal(v.codigo, 0);
  assert.equal(v.saida.trim(), `ronda ${JSON.parse(readFileSync(join(PLUGIN, '.claude-plugin', 'plugin.json'), 'utf8')).version}`);
  assert.equal(ronda(proj, 'laboratorio').codigo, 2);
  assert.equal(ronda(proj, 'achado', 'novo', '--parte', 'x').codigo, 2);
  assert.equal(ronda(proj, 'rodada', 'abrir', '--opcao-que-nao-existe').codigo, 2);
  // Sem nada no .ronda/, o painel ainda abre.
  assert.equal(ronda(proj, 'situacao').codigo, 0);
});
