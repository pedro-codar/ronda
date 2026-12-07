// O modo mantenedor: só com RONDA_MANTENEDOR=1. Sem a chave, nada muda; com ela, as propostas de melhoria do Ronda
// ficam numa pasta fora do git, sem dado real.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { rodar } from '../plugin/src/cli.ts';
import { runRodada } from '../plugin/src/comandos/rodada.ts';
import { dadoRealNoTexto, gravarProposta, lerPropostas, modoMantenedor, pastaDasPropostas, tratarProposta } from '../plugin/src/mantenedor.ts';

// O teste não depende do ambiente de quem roda: o dono pode ter a chave ligada no computador dele.
const original = { chave: process.env.RONDA_MANTENEDOR, pasta: process.env.RONDA_PROPOSTAS_DIR };
const restaurar = (nome: 'RONDA_MANTENEDOR' | 'RONDA_PROPOSTAS_DIR', valor: string | undefined) => (valor === undefined ? delete process.env[nome] : (process.env[nome] = valor));
beforeEach(() => {
  delete process.env.RONDA_MANTENEDOR;
  delete process.env.RONDA_PROPOSTAS_DIR;
});
after(() => {
  restaurar('RONDA_MANTENEDOR', original.chave);
  restaurar('RONDA_PROPOSTAS_DIR', original.pasta);
});

/** Uma pasta de propostas nova, fora de qualquer repositório. */
function pastaNova(): string {
  return join(mkdtempSync(join(tmpdir(), 'ronda-propostas-')), 'propostas');
}

function cli(...argv: string[]) {
  const saida: string[] = [];
  const erros: string[] = [];
  const codigo = rodar(argv, (t) => saida.push(t), (t) => erros.push(t)) as number;
  return { codigo, saida: saida.join('\n'), erros: erros.join('\n') };
}

const GRAVA = ['proposta-interna', 'grava', '--tipo', 'fora-do-catalogo', '--texto', 'rota que lê arquivo pelo nome sem conferir o caminho', '--mudar', 'uma entrada no catálogo para leitura de arquivo pelo nome', '--onde', 'catalogo'];

const partes = {
  versao: 1 as const,
  areas: [{ nome: 'pedidos', titulo: 'Pedidos', atores: ['cliente'] }],
  partes: [{ id: 'rota GET /api/pedidos/:id', tipo: 'rota', nome: 'GET /api/pedidos/:id', area: 'pedidos' }],
};
const negocio = { versao: 1, atores: [{ id: 'cliente', nome: 'Cliente', pode: [], nao_pode: [] }], valores: [], regras: [{ id: 'R-1', texto: 'Um cliente nunca vê o pedido de outro.', areas: ['pedidos'], estado: 'nao-testada' }] };

/** Abre e fecha uma rodada sem achado num projeto novo; devolve o que o fechar disse. */
function fecharUmaRodada(): string {
  const raiz = mkdtempSync(join(tmpdir(), 'ronda-mantenedor-'));
  mkdirSync(join(raiz, '.ronda', 'dados'), { recursive: true });
  writeFileSync(join(raiz, '.ronda', 'partes.json'), JSON.stringify(partes));
  writeFileSync(join(raiz, '.ronda', 'negocio.json'), JSON.stringify(negocio));
  const saida: string[] = [];
  const out = (t: string) => saida.push(t);
  assert.equal(runRodada(raiz, 'abrir', { area: 'pedidos', candidatos: [], agora: new Date('2026-12-06T10:00:00Z') }, out), 0);
  assert.equal(runRodada(raiz, 'olhei', { parte: 'rota GET /api/pedidos/:id', resultado: 'sem-vulnerabilidade', nota: 'filtra pelo dono', agora: new Date('2026-12-06T10:10:00Z') }, out), 0);
  saida.length = 0;
  assert.equal(runRodada(raiz, 'fechar', { por: 'teste', agora: new Date('2026-12-06T10:20:00Z') }, out), 0);
  return saida.join('\n');
}

test('a chave: só RONDA_MANTENEDOR=1 liga; a pasta padrão é ~/ronda-propostas', () => {
  assert.equal(modoMantenedor({}), false);
  for (const valor of ['0', 'true', 'sim', '', ' 1']) assert.equal(modoMantenedor({ RONDA_MANTENEDOR: valor }), false, valor);
  assert.equal(modoMantenedor({ RONDA_MANTENEDOR: '1' }), true);
  assert.equal(pastaDasPropostas({}), join(homedir(), 'ronda-propostas'));
  assert.equal(pastaDasPropostas({ RONDA_PROPOSTAS_DIR: join(tmpdir(), 'x') }), join(tmpdir(), 'x'));
});

test('sem a chave, nada muda: nenhum comando, nenhum arquivo, nenhuma linha a mais', () => {
  const pasta = pastaNova();
  process.env.RONDA_PROPOSTAS_DIR = pasta;
  for (const chave of [undefined, '0', 'true']) {
    restaurar('RONDA_MANTENEDOR', chave);
    const ajuda = cli('ajuda');
    assert.equal(ajuda.codigo, 0);
    assert.doesNotMatch(ajuda.saida, /proposta-interna|mantenedor|RONDA_/i);
    const versao = cli('versao');
    assert.equal(versao.saida.split('\n').length, 1);
    assert.doesNotMatch(versao.saida, /mantenedor/i);
    // O comando não existe: a mesma resposta de qualquer comando desconhecido.
    const grava = cli(...GRAVA);
    assert.equal(grava.codigo, 2);
    for (const sub of ['lista', 'trata']) {
      const r = cli('proposta-interna', sub);
      assert.equal(r.codigo, 2);
      assert.equal(r.erros, 'Comando desconhecido: proposta-interna. Veja "ajuda".');
    }
    assert.doesNotMatch(fecharUmaRodada(), /MANTENEDOR|proposta-interna/);
  }
  assert.equal(existsSync(pasta), false);
});

test('com a chave: a ajuda, a versão e o fechar da rodada lembram as propostas', () => {
  process.env.RONDA_MANTENEDOR = '1';
  const pasta = pastaNova();
  process.env.RONDA_PROPOSTAS_DIR = pasta;
  assert.match(cli('ajuda').saida, /proposta-interna grava --tipo <fora-do-catalogo\|comprovacao\|erro-do-ronda\|virou-achado>/);
  const versao = cli('versao').saida.split('\n');
  assert.match(versao[0]!, /^ronda \d+\.\d+\.\d+$/);
  assert.equal(versao[1], `Modo mantenedor ligado: as propostas de melhoria do Ronda vão para ${pasta}, fora do git.`);
  assert.match(fecharUmaRodada(), / {2}- MODO MANTENEDOR: grave uma proposta para cada caso desta área \("proposta-interna grava"\)/);
  // Lembrar não grava nada.
  assert.equal(existsSync(pasta), false);
});

test('grava: um arquivo por proposta, com o tipo, o que aconteceu, o que mudar, a versão e a data', () => {
  process.env.RONDA_MANTENEDOR = '1';
  const pasta = pastaNova();
  process.env.RONDA_PROPOSTAS_DIR = pasta;
  const r = cli(...GRAVA);
  assert.equal(r.codigo, 0, r.erros);
  assert.match(r.saida, /^Proposta [0-9a-f]{6} gravada \(fora-do-catalogo\): .*\. Fica só neste computador\.$/);
  const arquivos = readdirSync(pasta);
  assert.equal(arquivos.length, 1);
  assert.match(arquivos[0]!, /^\d{4}-\d{2}-\d{2}-[0-9a-f]{6}\.json$/);
  const p = JSON.parse(readFileSync(join(pasta, arquivos[0]!), 'utf8'));
  const versao = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'plugin', '.claude-plugin', 'plugin.json'), 'utf8')).version;
  assert.deepEqual(
    { tipo: p.tipo, aconteceu: p.aconteceu, mudar: p.mudar, onde: p.onde, versao: p.versao, estado: p.estado },
    { tipo: 'fora-do-catalogo', aconteceu: 'rota que lê arquivo pelo nome sem conferir o caminho', mudar: 'uma entrada no catálogo para leitura de arquivo pelo nome', onde: ['catalogo'], versao, estado: 'aberta' },
  );
  assert.ok(!Number.isNaN(Date.parse(p.data)));
  assert.ok(arquivos[0]!.endsWith(`-${p.id}.json`));
  // O uso errado e o tipo desconhecido.
  assert.equal(cli('proposta-interna', 'grava', '--tipo', 'comprovacao', '--texto', 'x').codigo, 2);
  assert.equal(cli('proposta-interna', 'grava', '--tipo', 'outro', '--texto', 'a', '--mudar', 'b', '--onde', 'skill').codigo, 3);
  assert.equal(cli('proposta-interna', 'grava', '--tipo', 'comprovacao', '--texto', 'a', '--mudar', 'b', '--onde', 'painel').codigo, 3);
  assert.equal(cli('proposta-interna', 'grava', '--tipo', 'erro-do-ronda', '--texto', 'o fechar da rodada não listou a parte esquecida', '--mudar', 'cobrar a parte no fechar', '--onde', 'cli,skill').codigo, 0);
  assert.equal(readdirSync(pasta).length, 2);
});

test('grava recusa o texto que parece dado real, e diz o porquê', () => {
  process.env.RONDA_MANTENEDOR = '1';
  const pasta = pastaNova();
  process.env.RONDA_PROPOSTAS_DIR = pasta;
  const casos: Array<[string, RegExp]> = [
    ['a conta maria@empresa.com.br viu o pedido de outra', /um e-mail \(maria@empresa\.com\.br\)/],
    ['o teste com ronda-1@example.com passou', /um e-mail/],
    ['a rota https://loja-de-verdade.com.br/api/pedidos devolve tudo', /um endereço com domínio que não é de exemplo \(https:\/\/loja-de-verdade\.com\.br/],
    ['o painel em www.sistema-real.com mostra', /um endereço com domínio que não é de exemplo/],
    ['o servidor 203.0.113.7 respondeu', /um endereço IP \(203\.0\.113\.7\)/],
    ['a chave sk_live_abcdefgh12345678 estava no código', /uma chave ou um token/],
    ['o token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc vazou', /uma chave ou um token/],
    ['o cpf 123.456.789-09 aparece na resposta', /um número longo/],
    ['o arquivo em C:\\Users\\fulano\\projeto\\x.ts', /um caminho desta máquina/],
  ];
  for (const [texto, motivo] of casos) {
    const r = cli('proposta-interna', 'grava', '--tipo', 'fora-do-catalogo', '--texto', texto, '--mudar', 'uma entrada no catálogo', '--onde', 'catalogo');
    assert.equal(r.codigo, 3, texto);
    assert.match(r.erros, /^Recusado: a proposta parece ter dado real: /, texto);
    assert.match(r.erros, motivo, texto);
    assert.match(r.erros, /escreva só o padrão/);
  }
  // O "o que mudar" também passa pela recusa.
  assert.equal(cli('proposta-interna', 'grava', '--tipo', 'comprovacao', '--texto', 'a comprovação travou no login', '--mudar', 'testar em https://cliente.com.br', '--onde', 'skill').codigo, 3);
  assert.equal(existsSync(pasta), false);
  // O endereço de exemplo e o local passam: são o padrão, não o projeto.
  assert.deepEqual(dadoRealNoTexto('a rota http://localhost:3000/api/x e https://api.example.com/v1 e http://127.0.0.1:8080 no plugin.json'), []);
});

test('a pasta das propostas nunca fica dentro de um repositório git', () => {
  const repo = mkdtempSync(join(tmpdir(), 'ronda-repo-'));
  mkdirSync(join(repo, '.git'));
  const dentro = join(repo, 'propostas');
  assert.throws(() => gravarProposta(dentro, { tipo: 'comprovacao', aconteceu: 'a comprovação travou', mudar: 'ensinar outro caminho', onde: ['skill'], versao: '1.0.0' }), /dentro de um repositório git/);
  assert.equal(existsSync(dentro), false);
});

test('lista agrupa as abertas por tipo; trata marca com a PR e tira da lista', () => {
  process.env.RONDA_MANTENEDOR = '1';
  const pasta = pastaNova();
  process.env.RONDA_PROPOSTAS_DIR = pasta;
  assert.match(cli('proposta-interna', 'lista').saida, /^Nenhuma proposta aberta em /);
  const nova = (tipo: string, aconteceu: string, data: string, id: string) => gravarProposta(pasta, { tipo, aconteceu, mudar: 'ajustar', onde: ['skill'], versao: '1.14.0' }, new Date(data), id).proposta;
  nova('comprovacao', 'a comprovação de login sem senha travou', '2026-12-05T10:00:00Z', 'aaa111');
  nova('fora-do-catalogo', 'consulta montada com texto do usuário fora do banco', '2026-12-05T11:00:00Z', 'bbb222');
  nova('comprovacao', 'o Claude bloqueou a comprovação de envio de arquivo', '2026-12-06T09:00:00Z', 'ccc333');
  // Um arquivo estranho na pasta não derruba a lista.
  writeFileSync(join(pasta, '2026-12-06-ddd444.json'), '{ pela metade');
  writeFileSync(join(pasta, 'anotacao.txt'), 'qualquer coisa');
  const lista = cli('proposta-interna', 'lista');
  assert.equal(lista.codigo, 0);
  assert.match(lista.saida, /^3 propostas abertas em /);
  assert.match(
    lista.saida,
    /Achado ou suspeita que nenhuma entrada do catálogo cobria \[fora-do-catalogo\] \(1\):\n {2}bbb222 {2}2026-12-05 {2}1\.14\.0 {2}\[skill\]\n {6}aconteceu: consulta montada.*\n {6}mudar: ajustar\n\nComprovação que travou.*\[comprovacao\] \(2\):\n {2}aaa111 .*\n.*\n.*\n {2}ccc333 /,
  );
  assert.equal(cli('proposta-interna', 'trata', 'aaa111').codigo, 2); // sem a PR
  assert.equal(cli('proposta-interna', 'trata', 'aaa111', '--pr', 'abc').codigo, 2);
  assert.equal(cli('proposta-interna', 'trata', 'zzz999', '--pr', '60').codigo, 3);
  const trata = cli('proposta-interna', 'trata', 'aaa111', '--pr', '#60');
  assert.equal(trata.codigo, 0, trata.erros);
  assert.equal(trata.saida, 'Proposta aaa111 marcada como tratada na PR #60.');
  assert.match(cli('proposta-interna', 'trata', 'aaa111', '--pr', '61').erros, /já foi tratada na PR #60/);
  const depois = cli('proposta-interna', 'lista').saida;
  assert.match(depois, /^2 propostas abertas/);
  assert.doesNotMatch(depois, /aaa111/);
  assert.match(cli('proposta-interna', 'lista', '--todas').saida, /aaa111 .* tratada na PR #60/);
  const tratada = lerPropostas(pasta).find((x) => x.proposta.id === 'aaa111')!.proposta;
  assert.equal(tratada.estado, 'tratada');
  assert.equal(tratada.tratada!.pr, 60);
  assert.throws(() => tratarProposta(pasta, 'aaa111', 62), /já foi tratada/);
});
