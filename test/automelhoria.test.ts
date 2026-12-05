// A automelhoria (o aprendizado do projeto e as propostas anônimas), a trava mínima e o sim único.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { aprender, autorizar, lerAprendizado, lerAutorizacao, lerPropostas, marcarEnviada, proporAoRonda, retirarAutorizacao } from '../src/automelhoria.ts';
import { runProposta } from '../src/comandos/automelhoria.ts';
import { mascarar, problemasDeAnonimato } from '../src/guard.ts';

const tmp = () => mkdtempSync(join(tmpdir(), 'ronda-auto-'));

test('mascarar: tokens, chaves, senhas, cookies, e-mail de gente e documentos saem; o e-mail de teste fica', () => {
  const t = mascarar(
    'Authorization: Bearer abcdefghijklmnopqrstuvwxyz eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc sb_secret_abcdefghijk sk_live_1234567890abcdef ' +
      '{"password":"hunter2"} ?token=xyz senha=abc123 cookie: sessao=zzz joana@empresa.com.br aluno-a@exemplo.test 529.982.247-25 (11) 98765-4321',
  );
  for (const x of ['abcdefghijklmnop', 'eyJ', 'sb_secret', 'sk_live', 'hunter2', 'xyz', 'abc123', 'sessao=zzz', 'joana@', '529.982', '98765']) assert.ok(!t.includes(x), `${x} ficou: ${t}`);
  assert.ok(t.includes('aluno-a@exemplo.test'));
  assert.equal(mascarar('em 2026-12-04, 3 linhas, status 200'), 'em 2026-12-04, 3 linhas, status 200');
  // O token solto, sem rótulo: hex ou base64url longo, com letra e número.
  assert.equal(mascarar('a sessão 1966ca502c53491104b7abcc3250d4754ea582dc9449e26a abriu'), 'a sessão <token apagado> abriu');
  assert.equal(mascarar('chave Zm9vYmFyYmF6cXV4cXV1eDEyMzQ1Njc4OTA_-xyz'), 'chave <token apagado>');
  assert.equal(mascarar('a_funcao_que_confere_o_dono_do_pedido_inteiro'), 'a_funcao_que_confere_o_dono_do_pedido_inteiro');
});

test('a proposta anônima: sem URL, e-mail, código, SQL, identificador, rota, caminho, dado ou nome do projeto', () => {
  const nomes = ['pedidos', 'Bilheteria Central', 'cliente', 'abc'];
  const casos: Array<[string, RegExp]> = [
    ['Veja https://exemplo.com/x', /endereço/],
    ['falar com dono@empresa.com', /e-mail/],
    ['usar `select * from x`', /código ou SQL/],
    ['create table nova (id int)', /código ou SQL/],
    ['a coluna preco_unitario', /preco_unitario/],
    ['a rota POST /api/x', /caminho de arquivo ou uma rota/],
    ['o arquivo servidor.mjs', /caminho/],
    ['o id 550e8400-e29b-41d4-a716-446655440000', /parece dado/],
    ['os pedidos de alguém', /um nome deste projeto/],
    ['a Bilheteria Central tem', /um nome deste projeto/],
  ];
  for (const [t, re] of casos) assert.match(problemasDeAnonimato(t, nomes).join('\n'), re, t);
  assert.deepEqual(problemasDeAnonimato('Quando a lista de um usuário só confere o login, testar também o detalhe pelo número: o filtro costuma faltar no detalhe.', nomes), []);
});

test('o aprendizado do projeto entra sem aprovação, mascarado e com a data', () => {
  const arq = join(tmp(), 'aprendizado.json');
  aprender(arq, 'falso-alarme', 'a tabela de cidades é pública de propósito; token=abc', new Date('2026-12-04T10:00:00Z'));
  aprender(arq, 'negocio', 'o atendente vê todos os pedidos', new Date('2026-12-05T10:00:00Z'));
  const a = lerAprendizado(arq);
  assert.deepEqual(a.map((x) => [x.data, x.tipo]), [['2026-12-04', 'falso-alarme'], ['2026-12-05', 'negocio']]);
  assert.doesNotMatch(a[0]!.texto, /abc/);
  assert.throws(() => aprender(arq, 'outro', 'x'), /o tipo é/);
});

test('a proposta é gravada só anônima, e só é marcada enviada com quem disse sim', () => {
  const dir = join(tmp(), 'propostas-para-o-ronda');
  assert.throws(() => proporAoRonda(dir, 'x', 'olhar a tabela pedidos', ['pedidos']), /não é anônima/);
  assert.equal(existsSync(dir), false);
  const p = proporAoRonda(dir, 'Detalhe pelo número', 'Quando a listagem filtra pelo dono, testar também o detalhe pelo número.', ['pedidos'], new Date('2026-12-04T10:00:00Z'));
  assert.equal(p.arquivo, '2026-12-04-detalhe-pelo-numero.md');
  assert.equal(lerPropostas(dir)[0]!.enviada, undefined);
  assert.throws(() => marcarEnviada(dir, p.arquivo, '', []), /quem disse sim/);
  const e = marcarEnviada(dir, p.arquivo, 'a pessoa, na conversa', [], new Date('2026-12-05T10:00:00Z'));
  assert.deepEqual(e.enviada, { data: '2026-12-05', por: 'a pessoa, na conversa' });
  assert.deepEqual(lerPropostas(dir)[0]!.enviada, e.enviada);
  assert.throws(() => marcarEnviada(dir, p.arquivo, 'x', []), /já foi enviada/);
  // Mudada à mão depois e com um nome do projeto: não sai.
  const q = proporAoRonda(dir, 'Outra', 'Um conceito qualquer.', []);
  writeFileSync(join(dir, q.arquivo), readFileSync(join(dir, q.arquivo), 'utf8').replace('Um conceito qualquer.', 'Olhar os pedidos.'));
  assert.throws(() => marcarEnviada(dir, q.arquivo, 'a pessoa', ['pedidos']), /não é mais anônima/);
});

test('o texto da proposta diz como ela sai (uma issue no repositório do Ronda), sem nada na URL', () => {
  const raiz = tmp();
  mkdirSync(join(raiz, '.ronda'));
  const linhas: string[] = [];
  runProposta(raiz, 'nova', [], { titulo: 'Detalhe pelo número', texto: 'Testar o detalhe além da lista.', ronda: join(import.meta.dirname, '..') }, (t) => linhas.push(t));
  const arquivo = lerPropostas(join(raiz, '.ronda', 'propostas-para-o-ronda'))[0]!.arquivo;
  linhas.length = 0;
  runProposta(raiz, 'texto', [arquivo], { ronda: join(import.meta.dirname, '..') }, (t) => linhas.push(t));
  const t = linhas.join('\n');
  assert.match(t, /gh issue create --repo pedro-codar\/ronda/);
  assert.match(t, /https:\/\/github\.com\/pedro-codar\/ronda\/issues\/new e cola/);
  assert.doesNotMatch(t, /issues\/new\?/);
});

test('o sim único: gravado com quem e quando; o da 0.x vale; retirar apaga os dois', () => {
  const dados = tmp();
  assert.equal(lerAutorizacao(dados), undefined);
  mkdirSync(join(dados, 'rapido'));
  writeFileSync(join(dados, 'rapido', 'aprovacao.json'), JSON.stringify({ host: 'x.supabase.co', data: '2026-12-01T10:00:00Z', por: 'a pessoa', teto: 30, leituras: 5 }));
  assert.equal(lerAutorizacao(dados)?.por, 'a pessoa');
  assert.throws(() => autorizar(dados, ' '), /quem disse sim/);
  assert.match(autorizar(dados, 'a pessoa, na conversa').pergunta, /com contas que eu mesmo criar/);
  assert.equal(lerAutorizacao(dados)?.por, 'a pessoa, na conversa');
  assert.equal(retirarAutorizacao(dados), true);
  assert.equal(lerAutorizacao(dados), undefined);
});
