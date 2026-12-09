// O painel ao vivo: o servidor (a chave, o Host, a atualização por POST, o desligamento por falta de sinal), a página
// servida (o script e o botão) e o reaproveitamento do servidor que já está de pé. Nada aqui depende do sistema: o
// servidor roda no próprio processo do teste, e a atualização é de mentira.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { projetoDe, type Projeto } from '../plugin/src/comandos/comum.ts';
import { semAbrir } from '../plugin/src/cli.ts';
import { abrirPainel, acharPainel, arquivoDoPainel, desligarPainel, iniciarServidor, lerRegistro, marcaDosDados, paginaGuardada, painelDePe, runPainel, SCRIPT_AO_VIVO, subirDesacoplado, type ServidorDoPainel, type Vivo } from '../plugin/src/painel/servidor.ts';

function projetoDeTeste(): Projeto {
  const raiz = mkdtempSync(join(tmpdir(), 'ronda-painel-'));
  mkdirSync(join(raiz, '.ronda', 'dados'), { recursive: true });
  writeFileSync(join(raiz, '.ronda', 'partes.json'), JSON.stringify({ versao: 1, areas: [{ nome: 'contas', titulo: 'Contas' }], partes: [{ id: 'rota contas', tipo: 'rota', nome: 'GET /contas', area: 'contas' }] }));
  return projetoDe(raiz, { criarDados: true });
}

interface Resposta {
  status: number;
  cabecalhos: Record<string, string | string[] | undefined>;
  corpo: string;
}

/** Um pedido HTTP com o Host que o teste quiser (o fetch não deixa trocar o Host). */
function pedir(porta: number, metodo: string, caminho: string, cabecalhos: Record<string, string> = {}): Promise<Resposta> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: porta, method: metodo, path: caminho, headers: { host: `127.0.0.1:${porta}`, ...cabecalhos } }, (res) => {
      let corpo = '';
      res.setEncoding('utf8').on('data', (t: string) => (corpo += t));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, cabecalhos: res.headers, corpo }));
    });
    req.on('error', reject);
    req.end();
  });
}

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function comServidor(f: (s: ServidorDoPainel, p: Projeto, chamadas: { n: number }) => Promise<void>, o: { silencioMs?: number; conferirMs?: number; primeiraAberturaMs?: number; atraso?: number } = {}): Promise<void> {
  const p = projetoDeTeste();
  const chamadas = { n: 0 };
  const s = await iniciarServidor(p, {
    semGit: true,
    atualizar: async () => {
      chamadas.n++;
      await esperar(o.atraso ?? 0);
      return undefined;
    },
    ...(o.silencioMs ? { silencioMs: o.silencioMs } : {}),
    ...(o.conferirMs ? { conferirMs: o.conferirMs } : {}),
    ...(o.primeiraAberturaMs ? { primeiraAberturaMs: o.primeiraAberturaMs } : {}),
  });
  try {
    await f(s, p, chamadas);
  } finally {
    await s.fechar();
  }
}

test('o servidor: só 127.0.0.1, porta livre, chave aleatória no caminho, e o registro em .ronda/dados/painel.json', async () => {
  await comServidor(async (s, p) => {
    assert.match(s.url, /^http:\/\/127\.0\.0\.1:\d+\/[A-Za-z0-9_-]{32}\/$/);
    const r = lerRegistro(p.dadosDir)!;
    assert.equal(r.url, s.url);
    assert.equal(r.pid, process.pid);
    assert.equal(r.projeto, p.raiz);
  });
});

test('o servidor recusa o pedido sem a chave, com a chave errada e com um Host estranho (DNS rebinding)', async () => {
  await comServidor(async (s) => {
    assert.equal((await pedir(s.porta, 'GET', '/')).status, 404);
    assert.equal((await pedir(s.porta, 'GET', '/painel.js')).status, 404);
    assert.equal((await pedir(s.porta, 'GET', `/${'x'.repeat(32)}/`)).status, 404);
    assert.equal((await pedir(s.porta, 'POST', '/atualizar')).status, 404);
    // Com a chave certa, mas com o Host de um domínio de fora: recusa.
    assert.equal((await pedir(s.porta, 'GET', `/${s.chave}/`, { host: `exemplo.test:${s.porta}` })).status, 421);
    assert.equal((await pedir(s.porta, 'GET', `/${s.chave}/`, { host: '127.0.0.1' })).status, 421);
    assert.equal((await pedir(s.porta, 'GET', `/${s.chave}/`, { host: `localhost:${s.porta}` })).status, 200);
    // Sem CORS.
    const r = await pedir(s.porta, 'GET', `/${s.chave}/`, { origin: 'http://exemplo.test' });
    assert.equal(r.cabecalhos['access-control-allow-origin'], undefined);
  });
});

test('a página servida tem a linha "Buscando…", o botão "Atualizar agora" e o script do próprio servidor, sob CSP', async () => {
  await comServidor(async (s) => {
    const r = await pedir(s.porta, 'GET', `/${s.chave}/`);
    assert.equal(r.status, 200);
    assert.match(String(r.cabecalhos['content-security-policy']), /script-src 'self'; connect-src 'self'.*frame-ancestors 'none'/);
    assert.equal(r.cabecalhos['cache-control'], 'no-store');
    assert.match(r.corpo, /<span class="vivo-estado" id="estado" role="status">Buscando o que está no ar…<\/span><button type="button" class="botao" id="atualizar">Atualizar agora<\/button>/);
    assert.match(r.corpo, /<script src="painel\.js" defer><\/script>/);
    assert.equal((await pedir(s.porta, 'GET', `/${s.chave}`)).cabecalhos.location, `/${s.chave}/`);
    const js = await pedir(s.porta, 'GET', `/${s.chave}/painel.js`);
    assert.equal(js.status, 200);
    assert.match(String(js.cabecalhos['content-type']), /^text\/javascript/);
    assert.equal(js.corpo, SCRIPT_AO_VIVO);
    // O script: busca ao abrir, de 15 em 15 min com a página visível, o botão, e o sinal de vida.
    assert.match(SCRIPT_AO_VIVO, /const A_CADA = 900000;/);
    assert.match(SCRIPT_AO_VIVO, /document\.hidden/);
    assert.match(SCRIPT_AO_VIVO, /visibilitychange/);
    assert.match(SCRIPT_AO_VIVO, /fetch\('atualizar', \{ method: 'POST' \}\)/);
    assert.match(SCRIPT_AO_VIVO, /fetch\('sinal', \{ method: 'POST' \}\)/);
    assert.match(SCRIPT_AO_VIVO, /\n {2}atualizar\(\);\n\}\)\(\);\n$/);
  });
});

test('a atualização é por POST: roda uma vez só mesmo com dois pedidos juntos e devolve a linha e o conteúdo novo', async () => {
  await comServidor(
    async (s, _p, chamadas) => {
      assert.equal((await pedir(s.porta, 'GET', `/${s.chave}/atualizar`)).status, 405);
      assert.equal(chamadas.n, 0);
      // POST de outra origem: recusado, e nada roda.
      assert.equal((await pedir(s.porta, 'POST', `/${s.chave}/atualizar`, { origin: 'http://exemplo.test' })).status, 403);
      assert.equal(chamadas.n, 0);
      const [a, b] = await Promise.all([pedir(s.porta, 'POST', `/${s.chave}/atualizar`, { origin: `http://127.0.0.1:${s.porta}` }), pedir(s.porta, 'POST', `/${s.chave}/atualizar`)]);
      assert.equal(chamadas.n, 1);
      for (const r of [a, b]) {
        assert.equal(r.status, 200);
        const d = JSON.parse(r.corpo) as { linha: string; erro: boolean; conteudo: string };
        assert.equal(typeof d.linha, 'string');
        assert.match(d.conteudo, /<h2>Áreas<\/h2>/);
        assert.match(d.conteudo, /data-id="area:contas"/);
        assert.doesNotMatch(d.conteudo, /<script/i);
      }
      assert.equal((await pedir(s.porta, 'POST', `/${s.chave}/sinal`)).status, 204);
    },
    { atraso: 100 },
  );
});

test('o servidor sai sozinho sem sinal de vida (e também se ninguém abrir), e apaga o registro', async () => {
  // Ninguém abriu: espera mais pela primeira abertura (quem acompanha pelo celular demora), e então sai. Conferir se
  // ele está de pé (o /vivo) não conta como abrir.
  await comServidor(
    async (s, p) => {
      let saiu = false;
      void s.fechado.then(() => (saiu = true));
      await esperar(200);
      assert.ok(await painelDePe(p));
      await esperar(400);
      assert.equal(saiu, false, 'saiu antes de esperar a primeira abertura');
      await s.fechado;
      assert.equal(existsSync(arquivoDoPainel(p.dadosDir)), false);
      await assert.rejects(pedir(s.porta, 'GET', `/${s.chave}/`));
    },
    { silencioMs: 300, conferirMs: 50, primeiraAberturaMs: 1_200 },
  );
  // Com sinal, fica; sem sinal, sai.
  await comServidor(
    async (s, p) => {
      let saiu = false;
      void s.fechado.then(() => (saiu = true));
      for (let i = 0; i < 8; i++) {
        await esperar(100);
        assert.equal((await pedir(s.porta, 'POST', `/${s.chave}/sinal`)).status, 204);
      }
      assert.equal(saiu, false);
      assert.ok(await painelDePe(p));
      const desde = Date.now();
      await s.fechado;
      // Depois de aberta, vale o silêncio curto, não a espera da primeira abertura.
      assert.ok(Date.now() - desde < 5_000);
      assert.equal(existsSync(arquivoDoPainel(p.dadosDir)), false);
    },
    { silencioMs: 300, conferirMs: 50, primeiraAberturaMs: 60_000 },
  );
});

test('a página guardada: o servidor só monta o painel de novo quando os dados do .ronda/ mudam', async () => {
  await comServidor(async (s, p) => {
    assert.equal((await pedir(s.porta, 'GET', `/${s.chave}/`)).status, 200);
    assert.equal((await pedir(s.porta, 'GET', `/${s.chave}/`)).status, 200);
    assert.equal((await pedir(s.porta, 'POST', `/${s.chave}/atualizar`)).status, 200);
    assert.equal(s.montagens(), 1, 'montou o painel de novo sem nada mudar');
    // O que o próprio painel grava (a foto, o registro) não conta; um dado novo conta.
    writeFileSync(p.arquivos.situacao, '<p>foto</p>');
    assert.equal((await pedir(s.porta, 'GET', `/${s.chave}/`)).status, 200);
    assert.equal(s.montagens(), 1);
    writeFileSync(join(p.rondaDir, 'partes.json'), JSON.stringify({ versao: 1, areas: [{ nome: 'contas', titulo: 'Contas' }, { nome: 'notas', titulo: 'Notas fiscais' }], partes: [{ id: 'rota contas', tipo: 'rota', nome: 'GET /contas', area: 'contas' }, { id: 'rota notas', tipo: 'rota', nome: 'GET /notas', area: 'notas' }] }));
    const r = await pedir(s.porta, 'GET', `/${s.chave}/`);
    assert.equal(s.montagens(), 2);
    assert.match(r.corpo, /Notas fiscais/);
  });
});

test('a marca dos dados: muda com o estado do ar e os achados; não com o código extraído nem com as travas', () => {
  const p = projetoDeTeste();
  const antes = marcaDosDados(p.rondaDir);
  mkdirSync(join(p.dadosDir, 'producao', 'codigo', 'app'), { recursive: true });
  writeFileSync(join(p.dadosDir, 'producao', 'codigo', 'app', 'x.ts'), 'export {};');
  mkdirSync(join(p.dadosDir, 'travas'), { recursive: true });
  writeFileSync(join(p.dadosDir, 'travas', 'producao.lock'), '1');
  writeFileSync(arquivoDoPainel(p.dadosDir), '{}');
  assert.equal(marcaDosDados(p.rondaDir), antes);
  writeFileSync(join(p.dadosDir, 'producao', 'estado.json'), '{"commit":"abc"}');
  const comAr = marcaDosDados(p.rondaDir);
  assert.notEqual(comAr, antes);
  writeFileSync(join(p.dadosDir, 'achados.json'), '[]');
  assert.notEqual(marcaDosDados(p.rondaDir), comAr);
});

test('a página guardada vale por alguns minutos mesmo sem mudança (as horas da página)', () => {
  let agora = 0;
  let n = 0;
  const g = paginaGuardada(() => ({ n: ++n }) as never, () => 'mesma', { valeMs: 1_000, agora: () => agora });
  g.situacao();
  agora = 999;
  g.situacao();
  assert.equal(g.montagens(), 1);
  agora = 1_000;
  g.situacao();
  assert.equal(g.montagens(), 2);
});

test('abrir de novo reaproveita o servidor que já está de pé; o registro de um servidor que saiu não vale', async () => {
  await comServidor(async (s, p) => {
    const abertos: string[] = [];
    let subiu = 0;
    const r = await abrirPainel(p, {
      abrir: (u) => abertos.push(u),
      subir: async () => {
        subiu++;
        return { url: 'http://127.0.0.1:1/x/', porta: 1 };
      },
    });
    assert.deepEqual(r, { url: s.url, porta: s.porta, reaproveitado: true });
    assert.deepEqual(abertos, [s.url]);
    assert.equal(subiu, 0);
  });
  // O servidor saiu, mas o registro ficou (o processo morreu): sobe outro.
  const p = projetoDeTeste();
  writeFileSync(arquivoDoPainel(p.dadosDir), JSON.stringify({ versao: 1, pid: 1, porta: 9, chave: 'k'.repeat(32), url: 'http://127.0.0.1:9/k/', projeto: p.raiz, iniciado_em: '2026-12-05T14:00:00Z' }));
  assert.equal(await painelDePe(p), undefined);
  const abertos: string[] = [];
  const r = await abrirPainel(p, { abrir: (u) => abertos.push(u), subir: async () => ({ url: 'http://127.0.0.1:2/novo/', porta: 2 }) });
  assert.deepEqual(r, { url: 'http://127.0.0.1:2/novo/', porta: 2, reaproveitado: false });
  assert.deepEqual(abertos, ['http://127.0.0.1:2/novo/']);
  // O servidor de outro projeto, no registro deste, também não vale.
  await comServidor(async (s) => {
    writeFileSync(arquivoDoPainel(p.dadosDir), JSON.stringify({ versao: 1, pid: process.pid, porta: s.porta, chave: s.chave, url: s.url, projeto: p.raiz, iniciado_em: '2026-12-05T14:00:00Z' }));
    assert.equal(await painelDePe(p), undefined);
  });
});

test('--sem-abrir: o painel sobe e diz o endereço, sem abrir o navegador de quem roda (teste, sessão sem tela)', async () => {
  const p = projetoDeTeste();
  const abertos: string[] = [];
  const linhas: string[] = [];
  const r = await runPainel(p, { foto: p.arquivos.situacao, semAbrir: true, abrir: (u) => abertos.push(u), subir: async () => ({ url: 'http://127.0.0.1:3/k/', porta: 3 }) }, (t) => linhas.push(t));
  assert.equal(r, 0);
  assert.deepEqual(abertos, []);
  assert.equal(linhas[0], 'Painel ao vivo: http://127.0.0.1:3/k/');
  assert.ok(linhas.some((l) => /Não abri o navegador nesta máquina/.test(l) && l.includes(p.arquivos.situacao)));
  // A variável de ambiente vale o mesmo que a opção.
  assert.equal(semAbrir(undefined, { RONDA_SEM_ABRIR: '1' }), true);
  assert.equal(semAbrir(true, {}), true);
  assert.equal(semAbrir(undefined, {}), false);
});

test('o servidor de verdade (painel servir, num processo à parte): o segundo GET sem mudança não monta nada', async () => {
  const p = projetoDeTeste();
  const r = await subirDesacoplado(p);
  try {
    const vivo = async () => JSON.parse((await pedir(r.porta, 'GET', `/${r.chave}/vivo`)).corpo) as Vivo;
    assert.equal((await vivo()).montagens, 0);
    assert.equal((await pedir(r.porta, 'GET', `/${r.chave}/`)).status, 200);
    assert.equal((await vivo()).montagens, 1);
    for (let i = 0; i < 3; i++) assert.equal((await pedir(r.porta, 'GET', `/${r.chave}/`)).status, 200);
    const v = await vivo();
    assert.equal(v.montagens, 1, 'o GET sem mudança montou o painel de novo');
    assert.match(v.versao ?? '', /^ronda \d+\.\d+\.\d+/);
    assert.notEqual(v.pid, process.pid);
  } finally {
    const a = await acharPainel(p);
    if (a) await desligarPainel(p, a);
  }
  assert.equal(await painelDePe(p), undefined);
});

test('o painel de outra versão do Ronda não é reaproveitado: sai pela rota sair, e sobe o desta versão', async () => {
  const p = projetoDeTeste();
  const velho = await iniciarServidor(p, { semGit: true, versao: 'ronda 0.9.0', atualizar: async () => undefined });
  let saiu = false;
  void velho.fechado.then(() => (saiu = true));
  // A mesma versão: reaproveita.
  const igual = await abrirPainel(p, { versao: 'ronda 0.9.0', abrir: () => undefined, subir: async () => assert.fail('subiu outro') });
  assert.equal(igual.reaproveitado, true);
  assert.equal(saiu, false);
  // Outra versão: desliga o velho e sobe o novo.
  let subiu = 0;
  const r = await abrirPainel(p, { versao: 'ronda 1.0.0', abrir: () => undefined, matar: () => assert.fail('matou em vez de pedir'), subir: async () => (subiu++, { url: 'http://127.0.0.1:4/novo/', porta: 4 }) });
  assert.deepEqual(r, { url: 'http://127.0.0.1:4/novo/', porta: 4, reaproveitado: false, trocado: 'ronda 0.9.0' });
  assert.equal(subiu, 1);
  await velho.fechado;
  assert.equal(existsSync(arquivoDoPainel(p.dadosDir)), false);
});

test('o painel de antes da 1.15.2 (sem versão nem rota sair) é encerrado pelo pid que ele mesmo registrou', async () => {
  const p = projetoDeTeste();
  const chave = 'v'.repeat(32);
  // Um servidor como o das versões antigas: o /vivo só diz que é o painel e de qual projeto.
  const antigo = createServer((req, res) => {
    if (req.url === `/${chave}/vivo`) res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ronda: 'painel', projeto: p.raiz }));
    else res.writeHead(404).end();
  });
  await new Promise<void>((ok) => antigo.listen(0, '127.0.0.1', () => ok()));
  const porta = (antigo.address() as AddressInfo).port;
  writeFileSync(arquivoDoPainel(p.dadosDir), JSON.stringify({ versao: 1, pid: 424242, porta, chave, url: `http://127.0.0.1:${porta}/${chave}/`, projeto: p.raiz, iniciado_em: '2026-12-01T10:00:00Z' }));
  const mortos: number[] = [];
  const r = await abrirPainel(p, {
    versao: 'ronda 1.15.2',
    abrir: () => undefined,
    matar: (pid) => {
      mortos.push(pid);
      antigo.closeAllConnections();
      antigo.close();
    },
    subir: async () => ({ url: 'http://127.0.0.1:5/novo/', porta: 5 }),
  });
  assert.deepEqual(mortos, [424242]);
  assert.equal(r.trocado, 'anterior à 1.15.2');
  assert.equal(r.reaproveitado, false);
  assert.equal(existsSync(arquivoDoPainel(p.dadosDir)), false);
});
