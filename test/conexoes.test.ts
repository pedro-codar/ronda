// As conexões: o registro do que as fontes de fora dizem, o alcance de cada alerta, o segredo sem o valor, o que só
// existe no ar, a visão de fora dentro do teto, e a aba do painel (o grupo de cada conexão está em test/abas.test.ts;
// a conexão aberta, a receita e os sinais, em test/sinais.test.ts).
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { addFinding } from '../plugin/src/achados.ts';
import { autorizar } from '../plugin/src/autorizacao.ts';
import { rodar } from '../plugin/src/cli.ts';
import { gravarInspecao, lerCobertura, percentualConferido, registrarOlhadas } from '../plugin/src/cobertura.ts';
import { linhaDasConexoes } from '../plugin/src/comandos/conexao.ts';
import { conexoesAFazer, DIAS_DA_LEITURA, gravarLeitura, IDS_CONHECIDOS, lerConexoes, RECEITAS_CONHECIDAS, marcarConexoes, situacaoDasConexoes, temSegredo, TETO_DA_VISAO_DE_FORA } from '../plugin/src/conexoes.ts';
import { gravarEvidencia } from '../plugin/src/evidencia.ts';
import { lerSituacao, seloDaArea } from '../plugin/src/painel/dados.ts';
import { NAO_DEU_PARA_VER_TITULO, paginaDaSituacao, TITULO_DAS_CONEXOES } from '../plugin/src/painel/pagina.ts';
import { conferirPartes } from '../plugin/src/partes.ts';
import { abrirPasta } from '../plugin/src/projeto.ts';

const agora = new Date('2026-12-08T12:00:00Z');
const emDias = (n: number) => new Date(agora.getTime() + n * 86_400_000);

const partes = {
  versao: 1 as const,
  areas: [
    { nome: 'pedidos', titulo: 'Pedidos', atores: ['cliente'] },
    { nome: 'contas', titulo: 'Contas', atores: ['sem-login', 'cliente'] },
  ],
  partes: [
    { id: 'tabela pedidos', tipo: 'tabela', nome: 'pedidos', area: 'pedidos', provedor: 'a proteção por linha da tabela é ligada no painel do provedor' },
    { id: 'rota GET /api/pedidos/:id', tipo: 'rota', nome: 'GET /api/pedidos/:id', area: 'pedidos' },
    { id: 'cadastro', tipo: 'rota', nome: 'POST /api/cadastro', area: 'contas' },
  ],
};
const negocio = { versao: 1, atores: [{ id: 'cliente', nome: 'Cliente', pode: [], nao_pode: [] }], valores: [], regras: [{ id: 'R-1', texto: 'Um cliente nunca vê o pedido de outro.', areas: ['pedidos'], estado: 'nao-testada' }] };

function projeto() {
  const raiz = mkdtempSync(join(tmpdir(), 'ronda-conexoes-'));
  const ronda = join(raiz, '.ronda');
  const dados = join(ronda, 'dados');
  mkdirSync(dados, { recursive: true });
  writeFileSync(join(ronda, 'partes.json'), JSON.stringify(partes));
  writeFileSync(join(ronda, 'negocio.json'), JSON.stringify(negocio));
  const saida: string[] = [];
  const erros: string[] = [];
  return {
    raiz,
    ronda,
    dados,
    conexoes: join(dados, 'conexoes.json'),
    travas: join(dados, 'travas'),
    files: { findings: join(dados, 'achados.json'), locks: join(dados, 'travas') },
    saida,
    erros,
    cli: (...a: string[]) => rodar([...a, '--projeto', raiz], (t) => saida.push(t), (t) => erros.push(t)) as number,
    /** Grava o JSON da leitura num arquivo fora do `.ronda/` e devolve o caminho. */
    arquivo: (nome: string, corpo: unknown) => {
      const f = join(mkdtempSync(join(tmpdir(), 'ronda-leitura-')), nome);
      writeFileSync(f, JSON.stringify(corpo));
      return f;
    },
    achado: (parte: string, area: string, titulo: string) =>
      addFinding({ target: parte, area, attacker: 'cliente', danger: 'alto', nivel: 'confirmada pelo código', prova: 'o arquivo de versões travadas instala a versão com a falha, e a rota chama o trecho', texto: { titulo } }, { findings: join(dados, 'achados.json'), locks: join(dados, 'travas') }).id,
  };
}

/** Tudo o que o Ronda escreveu dentro do `.ronda/`, num texto só. */
function tudoDoRonda(dir: string): string {
  let t = '';
  for (const n of readdirSync(dir)) {
    const c = join(dir, n);
    if (statSync(c).isDirectory()) t += tudoDoRonda(c);
    else t += `\n${readFileSync(c, 'utf8')}`;
  }
  return t;
}

const ctx = (achados: string[] = [], autorizado = false, commit?: string) => ({ achados: new Set(achados), partes: new Set(partes.partes.flatMap((x) => [x.id, x.nome])), autorizado, ...(commit ? { commit } : {}) });

test('o registro: seis receitas conhecidas com a frase do que destravam; estado com motivo; a leitura fica quando a conexão desliga', () => {
  const p = projeto();
  assert.equal(RECEITAS_CONHECIDAS.length, 6);
  assert.deepEqual(RECEITAS_CONHECIDAS.map((c) => c.id), [...IDS_CONHECIDOS]);
  for (const c of RECEITAS_CONHECIDAS) {
    // Cada conexão diz, em palavras simples, o que destrava, o que lê, o que a pessoa faz para ligar e a frase pronta.
    for (const campo of [c.destrava, c.le, c.ligar, c.descobrir]) assert.ok(campo.length > 20, `${c.id}: ${campo}`);
    assert.ok(c.nome.length > 5);
    assert.match(c.pedido, /^Ronda, .+\.$/);
  }
  assert.equal(new Set(RECEITAS_CONHECIDAS.map((c) => c.pedido)).size, 6);
  // Sem registro, tudo está por verificar, e ninguém pergunta nada à pessoa.
  assert.deepEqual(situacaoDasConexoes({}, agora).map((c) => c.aFazer), Array(6).fill('verificar'));

  assert.throws(() => marcarConexoes(p.conexoes, p.travas, ['nao-existe'], 'ligada', undefined, agora), /valem para as receitas conhecidas .+ Uma conexão aberta entra com a receita aprovada/);
  assert.throws(() => marcarConexoes(p.conexoes, p.travas, ['provedor'], 'desligada', undefined, agora), /diga por que está desligada/);
  assert.throws(() => marcarConexoes(p.conexoes, p.travas, ['provedor'], 'nao-se-aplica', ' ', agora), /por que não se aplica/);
  assert.equal(existsSync(p.conexoes), false);

  marcarConexoes(p.conexoes, p.travas, ['alertas-de-biblioteca', 'alertas-de-segredo'], 'desligada', 'o repositório não tem os alertas ligados', agora);
  marcarConexoes(p.conexoes, p.travas, ['provedor'], 'nao-se-aplica', 'o sistema roda inteiro no próprio servidor', agora);
  marcarConexoes(p.conexoes, p.travas, ['auditoria-de-pacotes'], 'ligada', undefined, agora);
  gravarLeitura(p.conexoes, p.travas, 'historico-do-git', { fonte: 'git log, só nomes de arquivo', segredos: [] }, ctx(), agora);
  const s = situacaoDasConexoes(lerConexoes(p.conexoes), agora);
  assert.deepEqual(
    s.map((c) => [c.def.id, c.situacao, c.aFazer]),
    [
      ['alertas-de-biblioteca', 'desligada', undefined],
      ['auditoria-de-pacotes', 'ligada', 'ler'],
      ['alertas-de-segredo', 'desligada', undefined],
      ['historico-do-git', 'ligada', undefined],
      ['provedor', 'nao-se-aplica', undefined],
      ['visao-de-fora', 'sem-verificar', 'verificar'],
    ],
  );
  // A conexão que desliga depois guarda a leitura que já tinha.
  marcarConexoes(p.conexoes, p.travas, ['historico-do-git'], 'desligada', 'a pasta deixou de ser um repositório', agora);
  assert.equal(lerConexoes(p.conexoes)['historico-do-git']!.leitura!.tipo, 'segredos');
});

test('o vencimento: a leitura vale sete dias, o histórico do git vale até o ar mudar de versão, e a desligada é conferida de novo', () => {
  const p = projeto();
  gravarLeitura(p.conexoes, p.travas, 'auditoria-de-pacotes', { fonte: 'a auditoria do gerenciador de pacotes', alertas: [] }, ctx([], false, 'abc1234'), agora);
  gravarLeitura(p.conexoes, p.travas, 'historico-do-git', { fonte: 'git log', segredos: [] }, ctx([], false, 'abc1234'), agora);
  marcarConexoes(p.conexoes, p.travas, ['alertas-de-biblioteca'], 'desligada', 'sem os alertas ligados', agora);
  marcarConexoes(p.conexoes, p.travas, ['alertas-de-segredo', 'provedor', 'visao-de-fora'], 'nao-se-aplica', 'não há o que ler neste projeto', agora, 'abc1234');
  const pedem = (quando: Date, commit?: string) => conexoesAFazer(situacaoDasConexoes(lerConexoes(p.conexoes), quando, commit)).map((c) => `${c.def.id}:${c.aFazer}`);
  assert.deepEqual(pedem(emDias(DIAS_DA_LEITURA - 1), 'abc1234'), []);
  // A rodada seguinte não repete o trabalho: a linha do `producao` fica calada com tudo em dia.
  assert.equal(linhaDasConexoes(abrirPasta(p.raiz), emDias(1)), undefined);
  assert.deepEqual(pedem(emDias(DIAS_DA_LEITURA), 'abc1234'), ['alertas-de-biblioteca:conferir-de-novo', 'auditoria-de-pacotes:ler-de-novo']);
  // O histórico só pede de novo quando entrou commit novo no ar, por mais tempo que passe.
  assert.deepEqual(pedem(emDias(1), 'def5678'), ['historico-do-git:ler-de-novo']);
  assert.match(linhaDasConexoes(abrirPasta(p.raiz), emDias(DIAS_DA_LEITURA)) ?? '', /^CONEXÕES: 6 conexões pedem algo agora/);
  // A que não se aplica só é conferida de novo depois do prazo e se o sistema mudou no ar (o projeto pode ter ganho o que ela lê).
  assert.deepEqual(pedem(emDias(DIAS_DA_LEITURA - 1), 'def5678'), ['historico-do-git:ler-de-novo']);
  assert.deepEqual(pedem(emDias(DIAS_DA_LEITURA), 'def5678').filter((x) => x.endsWith('conferir-de-novo')), ['alertas-de-biblioteca:conferir-de-novo', 'alertas-de-segredo:conferir-de-novo', 'provedor:conferir-de-novo', 'visao-de-fora:conferir-de-novo']);
  // O mesmo commit com o hash abreviado em outro tamanho não é commit novo; sem commit para comparar, o histórico vence pelos dias.
  assert.deepEqual(pedem(emDias(1), 'abc12345'), []);
  assert.deepEqual(pedem(emDias(DIAS_DA_LEITURA)), ['alertas-de-biblioteca:conferir-de-novo', 'auditoria-de-pacotes:ler-de-novo', 'alertas-de-segredo:conferir-de-novo', 'historico-do-git:ler-de-novo', 'provedor:conferir-de-novo', 'visao-de-fora:conferir-de-novo']);
  // A data que não se lê (arquivo mexido à mão) vence, em vez de valer para sempre.
  const mexido = lerConexoes(p.conexoes);
  mexido['auditoria-de-pacotes']!.leitura!.em = 'ontem';
  assert.equal(situacaoDasConexoes(mexido, emDias(1), 'abc1234').find((c) => c.def.id === 'auditoria-de-pacotes')!.aFazer, 'ler-de-novo');
});

test('bibliotecas: o que alcança o sistema vira achado, o que não alcança fica contado com o porquê, e nada vira lista de vulnerabilidade', () => {
  const p = projeto();
  const alerta = (extra: object) => ({ fonte: 'a auditoria do gerenciador de pacotes', alertas: [{ pacote: 'biblioteca-de-imagem', versao: '2.1.0', id: 'GHSA-xxxx-yyyy-zzzz', gravidade: 'HIGH', ...extra }] });
  const recusa = (corpo: unknown, padrao: RegExp) => assert.throws(() => gravarLeitura(p.conexoes, p.travas, 'auditoria-de-pacotes', corpo, ctx(['F-001']), agora), padrao);
  recusa(alerta({}), /Cada alerta sai julgado/);
  recusa(alerta({ alcance: 'alcanca' }), /o alerta que alcança o sistema vira achado/);
  recusa(alerta({ alcance: 'alcanca', achado: 'F-009' }), /F-009 não está no registro de achados/);
  recusa(alerta({ alcance: 'sem-alcance' }), /precisa do porquê/);
  recusa(alerta({ alcance: 'sem-alcance', porque: 'só de teste', achado: 'F-001' }), /tem achado e não está como "alcanca"/);
  recusa(alerta({ alcance: 'alcanca', achado: 'F-001', parte: 'rota que não existe' }), /não está em partes\.json/);
  recusa({ fonte: 'x' }, /falta a lista "alertas"/);
  assert.equal(existsSync(p.conexoes), false);

  const id = p.achado('rota GET /api/pedidos/:id', 'pedidos', 'Um cliente derruba a página de pedidos com uma imagem montada');
  const f = p.arquivo('bibliotecas.json', {
    fonte: 'a auditoria do gerenciador de pacotes, só o que vai para produção',
    alertas: [
      { pacote: 'biblioteca-de-imagem', ecossistema: 'npm', versao: '2.1.0', id: 'GHSA-xxxx-yyyy-zzzz', gravidade: 'HIGH', escopo: 'producao', alcance: 'alcanca', parte: 'rota GET /api/pedidos/:id', achado: id, porque: 'a rota abre a imagem que o cliente manda' },
      { pacote: 'ferramenta-de-teste', versao: '9.0.1', id: 'GHSA-aaaa-bbbb-cccc', gravidade: 'critical', escopo: 'desenvolvimento', alcance: 'sem-alcance', porque: 'só roda nos testes, não vai para produção', cvss: 9.8 },
      { pacote: 'leitor-de-planilha', alcance: 'a-avaliar' },
    ],
  });
  assert.equal(p.cli('conexao', 'grava', 'auditoria-de-pacotes', '--arquivo', f), 0, p.erros.join('\n'));
  const dito = p.saida.join('\n');
  assert.match(dito, /3 alertas: 1 alcança o sistema \(F-001\); 1 sem alcance, com o porquê; 1 ainda por avaliar/);
  assert.match(dito, /o campo "cvss" não é guardado/);
  const l = lerConexoes(p.conexoes)['auditoria-de-pacotes']!.leitura!;
  assert.ok(l.tipo === 'bibliotecas');
  assert.deepEqual(l.alertas.map((a) => [a.pacote, a.alcance, a.gravidade]), [['biblioteca-de-imagem', 'alcanca', 'high'], ['ferramenta-de-teste', 'sem-alcance', 'critical'], ['leitor-de-planilha', 'a-avaliar', undefined]]);

  // No painel: a contagem e uma lista fechada do que ficou só contado. O alerta sem alcance não entra nas vulnerabilidades.
  const s = lerSituacao(abrirPasta(p.raiz), { agora, semGit: true });
  const cx = s.conexoes.lista.find((c) => c.id === 'auditoria-de-pacotes')!;
  assert.equal(cx.situacao, 'ligada');
  assert.equal(s.areas.flatMap((a) => a.vulnerabilidades).length, 1);
  const html = paginaDaSituacao(s);
  assert.match(html, /O que ficou só contado \(2\), com o porquê/);
  assert.match(html, /ferramenta-de-teste 9\.0\.1 \(GHSA-aaaa-bbbb-cccc\): só roda nos testes, não vai para produção/);
  assert.doesNotMatch(html, /<details open[^>]*>\s*<summary>O que ficou só contado/);
});

test('o segredo plantado: o valor não fica no .ronda/, na saída, no painel nem na evidência', () => {
  const p = projeto();
  // Segredos de mentira, montados na hora (nenhum vale em lugar nenhum).
  const plantados = [
    ['sk', 'live', 'Zx9'.repeat(8)].join('_'),
    `gh${'p'}_${'Ab1'.repeat(12)}`,
    `AKIA${'Q7'.repeat(8)}`,
    ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiJyb25kYS10ZXN0ZSJ9', 'c2VncmVkby1kZS1tZW50aXJh'].join('.'),
    `-----BEGIN ${'PRIVATE'} KEY-----\nMIIBVQIBADANBgkqhkiG9w0BAQEFAASCAT8w\n-----END ${'PRIVATE'} KEY-----`,
    `${'d41c'.repeat(8)}9f`,
  ];
  for (const s of plantados) assert.ok(temSegredo(s), s.slice(0, 6));
  const base = { tipo: 'chave secreta do meio de pagamento', arquivo: 'config/pagamento.js', valido: 'nao-sei', porque: 'ainda por conferir no provedor' };
  const vazou = () => {
    const t = `${tudoDoRonda(p.ronda)}\n${p.saida.join('\n')}\n${p.erros.join('\n')}`;
    for (const s of plantados) assert.ok(!t.includes(s) && !t.includes(s.slice(0, 16)), `o segredo ficou: ${s.slice(0, 6)}…`);
  };

  // 1. O item que traz o valor é recusado, em qualquer campo que costuma carregá-lo, e nada é gravado.
  for (const campo of ['secret', 'valor', 'value', 'match', 'token', 'chave', 'trecho', 'conteudo']) {
    const f = p.arquivo('segredos.json', { fonte: 'os alertas de segredo do GitHub', segredos: [{ ...base, [campo]: plantados[0] }] });
    assert.equal(p.cli('conexao', 'grava', 'alertas-de-segredo', '--arquivo', f), 3);
    assert.match(p.erros.at(-1) ?? '', new RegExp(`o campo "${campo}" não é aceito\\. O valor de um segredo nunca é gravado`));
  }
  // 2. O valor escondido num campo de texto também recusa, para não ficar nem pela metade.
  for (const [i, s] of plantados.entries()) {
    const campo = (['tipo', 'arquivo', 'acesso', 'porque'] as const)[i % 4]!;
    const f = p.arquivo('segredos.json', { fonte: 'git log', segredos: [{ ...base, [campo]: `achei ${s} no arquivo` }] });
    assert.equal(p.cli('conexao', 'grava', 'historico-do-git', '--arquivo', f), 3, `${campo} ${i}`);
    assert.match(p.erros.at(-1) ?? '', new RegExp(`o campo "${campo}" traz o que parece o valor de um segredo`));
  }
  assert.equal(existsSync(p.conexoes), false);
  vazou();

  // 3. A leitura certa: o que é, onde está, o commit, se ainda vale e onde dá acesso. O commit inteiro não é mascarado.
  const id = p.achado('cadastro', 'contas', 'A chave do meio de pagamento está no histórico do repositório');
  const commit = '0123456789abcdef0123456789abcdef01234567';
  const f = p.arquivo('segredos.json', {
    fonte: `git log -S, só commit e arquivo; a fonte nunca traz o valor (${plantados[0]})`,
    segredos: [
      { tipo: 'chave secreta do meio de pagamento', arquivo: 'supabase/migrations/20261203000000_pagamento.sql', commit, linha: 12, valido: 'sim', acesso: 'cobra e estorna em nome da loja', achado: id },
      { tipo: 'senha de exemplo na documentação', arquivo: 'docs/instalar.md', valido: 'nao', porque: 'é valor de exemplo, nunca valeu' },
    ],
  });
  assert.equal(p.cli('conexao', 'grava', 'historico-do-git', '--arquivo', f), 0, p.erros.join('\n'));
  const l = lerConexoes(p.conexoes)['historico-do-git']!.leitura!;
  assert.ok(l.tipo === 'segredos');
  assert.deepEqual([l.segredos[0]!.arquivo, l.segredos[0]!.commit, l.segredos[0]!.linha], ['supabase/migrations/20261203000000_pagamento.sql', '0123456789ab', 12]);
  assert.match(p.saida.join('\n'), /2 segredos encontrados: 1 virou vulnerabilidade \(F-001\); 1 ainda vale, segundo a fonte; 1 sem risco, com o porquê/);
  assert.match(p.saida.join('\n'), /trocar a chave no provedor/);
  // Um segredo sem achado e sem o porquê não passa: ou é vulnerabilidade, ou diz por que não é.
  assert.throws(() => gravarLeitura(p.conexoes, p.travas, 'historico-do-git', { fonte: 'git log', segredos: [{ tipo: 'senha do banco', valido: 'nao' }] }, ctx()), /vira achado .* ou diz por que não virou/);
  // O que ainda vale, segundo a fonte, não sai como "sem risco": é vulnerabilidade.
  assert.throws(() => gravarLeitura(p.conexoes, p.travas, 'historico-do-git', { fonte: 'git log', segredos: [{ tipo: 'senha do banco', valido: 'sim', porque: 'é só de teste' }] }, ctx()), /ainda vale, segundo a fonte, é vulnerabilidade/);
  assert.throws(() => gravarLeitura(p.conexoes, p.travas, 'historico-do-git', { fonte: 'git log', segredos: [{ tipo: 'senha do banco', valido: 'talvez', porque: 'x' }] }, ctx()), /"valido" é sim, nao, nao-sei/);

  // 4. O painel, a consulta e a evidência de uma comprovação que esbarrou no segredo.
  p.cli('conexao');
  writeFileSync(join(p.dados, 'situacao.html'), paginaDaSituacao(lerSituacao(abrirPasta(p.raiz), { agora, semGit: true })));
  autorizar(p.dados, 'a pessoa, na conversa');
  gravarEvidencia(p.dados, p.travas, {
    parte: 'cadastro',
    prova: 'leitura',
    veredito: 'vazou',
    controle: { ator: 'cliente', conta: 'ronda-a@exemplo.test', pedido: { via: 'http', metodo: 'GET', endereco: '/config.js' }, resposta: { status: 200, corpo: 'window.CHAVE = "..."' }, observado: 'Quem tem conta baixa o arquivo.' },
    tentativa: { ator: 'sem-login', pedido: { via: 'http', metodo: 'GET', endereco: '/config.js' }, resposta: { status: 200, corpo: `window.CHAVE = "${plantados[0]}"; // ${plantados[3]}` }, observado: `O arquivo público entrega a chave ${plantados[1]}.` },
    conclusao: 'Um desconhecido baixa a chave do meio de pagamento.',
  });
  vazou();
  assert.match(readFileSync(join(p.dados, 'situacao.html'), 'utf8'), /Histórico do git/);
});

test('o que está no ar: o que só existe no ar vira parte, e a parte que depende do provedor não sai limpa sem ter sido vista', () => {
  const p = projeto();
  // A parte marcada com `provedor` no mapa.
  assert.match(conferirPartes({ ...partes, partes: [{ ...partes.partes[0]!, provedor: ' ' }, ...partes.partes.slice(1)] }).problemas.join('\n'), /provedor/);
  const cob = join(p.dados, 'cobertura.json');
  const limpa = registrarOlhadas([{ parte: 'tabela pedidos', resultado: 'sem-vulnerabilidade', nota: 'a migration liga a proteção por linha' }], partes, cob);
  assert.match(limpa[0] ?? '', /depende do que está ligado no provedor.*"nao-deu-para-ver", com "conexao": "provedor"/s);
  assert.match(registrarOlhadas([{ parte: 'tabela pedidos', resultado: 'nao-deu-para-ver' }], partes, cob)[0] ?? '', /nota/);
  assert.match(registrarOlhadas([{ parte: 'tabela pedidos', resultado: 'nao-deu-para-ver', nota: 'a proteção é ligada no painel', conexao: 'outra' }], partes, cob)[0] ?? '', /conexao/);
  assert.deepEqual(lerCobertura(cob).olhadas, {});
  assert.deepEqual(
    registrarOlhadas(
      [
        { parte: 'tabela pedidos', resultado: 'nao-deu-para-ver', nota: 'a migration liga a proteção por linha, mas ela pode ter sido desligada no painel', conexao: 'provedor' },
        { parte: 'rota GET /api/pedidos/:id', resultado: 'sem-vulnerabilidade', nota: 'a rota filtra pelo dono do pedido' },
      ],
      partes,
      cob,
      { agora },
    ),
    [],
  );
  // Não conta como conferida, e a área não sai como "nenhuma vulnerabilidade encontrada".
  assert.deepEqual(percentualConferido(partes, lerCobertura(cob)), { total: 3, conferidas: 1, puladas: 0, mudaram: 0, semVer: 1, pct: 33 });
  marcarConexoes(p.conexoes, p.travas, ['provedor'], 'desligada', 'esta sessão não tem conector do provedor', agora);
  // Sem rodada fechada, a área ainda não foi inspecionada: "até onde deu" é de quem já teve a inspeção.
  assert.equal(lerSituacao(abrirPasta(p.raiz), { agora, semGit: true }).areas.find((a) => a.nome === 'pedidos')!.status, 'nunca');
  gravarInspecao(join(p.dados, 'inspecoes'), { date: agora.toISOString(), area: 'pedidos', scope: 'x', who: 'teste' });
  let s = lerSituacao(abrirPasta(p.raiz), { agora, semGit: true });
  let area = s.areas.find((a) => a.nome === 'pedidos')!;
  assert.equal(area.status, 'ate-onde-deu');
  assert.equal(seloDaArea(area), 'Conferida até onde deu para ver · 1 parte depende de uma conexão');
  assert.deepEqual(area.semVer.map((x) => [x.parte, x.conexao, x.pedido]), [['tabela pedidos', 'O que está ligado no provedor', 'Ronda, confira o que está ligado no provedor.']]);
  let html = paginaDaSituacao(s);
  assert.match(html, new RegExp(`${NAO_DEU_PARA_VER_TITULO} \\(1\\)`));
  assert.match(html, /Não é vulnerabilidade nem suspeita/);
  assert.doesNotMatch(html, /data-id="area:pedidos"[^>]*st-limpa/);

  // A leitura do provedor: o que só existe no ar precisa de parte no mapa.
  const leitura = (itens: unknown[], extra: object = {}) => ({ fonte: 'o conector do provedor, só as leituras', pode_escrever: false, comparado: '3 tabelas, 2 funções, 1 tarefa agendada e a configuração de cadastro', itens, ...extra });
  const recusa = (corpo: unknown, padrao: RegExp) => assert.throws(() => gravarLeitura(p.conexoes, p.travas, 'provedor', corpo, ctx(['F-001']), agora), padrao);
  recusa({ fonte: 'o conector', itens: [] }, /falta "pode_escrever".*falta "comparado"/s);
  recusa(leitura([{ nome: 'fecha-o-mes', tipo: 'tarefa agendada', diferenca: 'so-no-ar', nota: 'roda toda noite e não está no repositório' }]), /o que só existe no ar vira parte do mapa/);
  recusa(leitura([{ nome: 'fecha-o-mes', diferenca: 'so-no-ar', nota: 'roda toda noite', parte: 'tarefa fecha-o-mes' }]), /não está em partes\.json/);
  recusa(leitura([{ nome: 'pedidos', diferenca: 'sumiu', nota: 'x' }]), /"diferenca" é so-no-ar/);
  const id = p.achado('tabela pedidos', 'pedidos', 'Um cliente lê os pedidos de todos os clientes');
  const f = p.arquivo('ar.json', leitura([{ nome: 'pedidos', tipo: 'tabela', diferenca: 'difere', nota: 'a proteção por linha está desligada no ar; a migration liga', parte: 'tabela pedidos', achado: id }, { nome: 'confirmação de e-mail', tipo: 'configuração de cadastro', diferenca: 'so-no-provedor', nota: 'ligada no painel do provedor' }], { pode_escrever: true }));
  assert.equal(p.cli('conexao', 'grava', 'provedor', '--arquivo', f), 0, p.erros.join('\n'));
  assert.match(p.saida.join('\n'), /1 está diferente no ar; 1 configuração só existe no painel do provedor \(1 vulnerabilidade: F-001\)/);
  assert.match(p.saida.join('\n'), /também escreve no provedor: o Ronda usa só as leituras/);

  // Lida a configuração, a parte sai: vulnerável (com o achado) ou sem vulnerabilidade (com o que foi visto no ar).
  assert.deepEqual(registrarOlhadas([{ parte: 'tabela pedidos', resultado: 'sem-vulnerabilidade', nota: 'a política filtra pelo dono', visto_no_ar: 'o conector mostra a proteção por linha ligada na tabela' }], partes, cob, { agora }), []);
  assert.equal(lerCobertura(cob).olhadas['tabela pedidos']!.visto_no_ar, 'o conector mostra a proteção por linha ligada na tabela');
  s = lerSituacao(abrirPasta(p.raiz), { agora, semGit: true });
  area = s.areas.find((a) => a.nome === 'pedidos')!;
  assert.equal(area.semVer.length, 0);
  html = paginaDaSituacao(s);
  assert.doesNotMatch(html, new RegExp(NAO_DEU_PARA_VER_TITULO));
  assert.match(html, /o Ronda usou só as leituras e não alterou nada no ar/);
});

test('a visão de fora: só com o sim gravado, dentro do teto de requisições, e o que está exposto vira achado', () => {
  const p = projeto();
  const leitura = (requisicoes: unknown, itens: unknown[] = []) => ({ fonte: 'leituras de páginas e arquivos públicos, sem conta', endereco: 'http://127.0.0.1:56380/?sessao=abc#topo', requisicoes, itens });
  const f = (corpo: unknown) => p.arquivo('fora.json', corpo);
  // Sem o sim das comprovações, nada é gravado.
  assert.equal(p.cli('conexao', 'grava', 'visao-de-fora', '--arquivo', f(leitura(4))), 3);
  assert.match(p.erros.at(-1) ?? '', /só com o sim das comprovações gravado/);
  autorizar(p.dados, 'a pessoa, na conversa');
  // Acima do teto, a leitura é recusada inteira: não é desta peça.
  assert.equal(TETO_DA_VISAO_DE_FORA, 30);
  assert.equal(p.cli('conexao', 'grava', 'visao-de-fora', '--arquivo', f(leitura(TETO_DA_VISAO_DE_FORA + 1))), 3);
  assert.match(p.erros.at(-1) ?? '', /fez 31 requisições, e o teto é 30.*nada de adivinhar caminho em massa, de força bruta ou de carga/s);
  assert.equal(p.cli('conexao', 'grava', 'visao-de-fora', '--arquivo', f(leitura(undefined))), 3);
  assert.match(p.erros.at(-1) ?? '', /falta "requisicoes"/);
  assert.equal(p.cli('conexao', 'grava', 'visao-de-fora', '--arquivo', f({ ...leitura(3), endereco: 'o site' })), 3);
  assert.equal(p.cli('conexao', 'grava', 'visao-de-fora', '--arquivo', f(leitura(3, [{ nome: '/copia-do-banco.sql', tipo: 'arquivo', resultado: 'exposto', nota: 'responde 200 com o conteúdo' }]))), 3);
  assert.match(p.erros.at(-1) ?? '', /o que está exposto vira achado/);
  assert.equal(existsSync(p.conexoes), false);

  const id = p.achado('cadastro', 'contas', 'Um desconhecido baixa a cópia do banco');
  const ok = f(leitura(TETO_DA_VISAO_DE_FORA, [{ nome: '/copia-do-banco.sql', tipo: 'arquivo', resultado: 'exposto', nota: 'responde 200 com o conteúdo', achado: id }, { nome: 'cabeçalhos de proteção do navegador', tipo: 'cabeçalho', resultado: 'ok', nota: 'a página inicial manda os quatro' }]));
  assert.equal(p.cli('conexao', 'grava', 'visao-de-fora', '--arquivo', ok), 0, p.erros.join('\n'));
  const l = lerConexoes(p.conexoes)['visao-de-fora']!.leitura!;
  assert.ok(l.tipo === 'fora');
  // O endereço fica sem a parte que carrega parâmetro.
  assert.deepEqual([l.endereco, l.requisicoes, l.itens.length], ['http://127.0.0.1:56380', 30, 2]);
  assert.match(p.saida.join('\n'), /30 requisições \(o teto é 30\): 1 coisa exposta \(F-001\)/);
});

test('a aba do painel: a conexão desligada não aparece como conexão, vira uma sugestão com o que falta e o passo para ligar, sem cor de defeito e sem mexer na conta do que foi conferido', () => {
  const p = projeto();
  const cob = join(p.dados, 'cobertura.json');
  registrarOlhadas([{ parte: 'cadastro', resultado: 'sem-vulnerabilidade', nota: 'o cadastro só cria a conta de quem pede' }], partes, cob, { agora });
  const antes = lerSituacao(abrirPasta(p.raiz), { agora, semGit: true });
  // Antes de qualquer conexão, a aba diz o que é uma conexão e dá a frase pronta para descobrir o que dá para conectar.
  assert.equal(antes.conexoes.verificadas, false);
  assert.deepEqual([antes.conexoes.conectadas.length, antes.conexoes.sugestoes.length], [0, 0]);
  const curto = paginaDaSituacao(antes);
  assert.match(curto, new RegExp(`<h2 id="t-conexoes">${TITULO_DAS_CONEXOES}</h2>`));
  assert.match(curto, /Ronda, o que dá para conectar no meu sistema\?/);
  assert.doesNotMatch(curto, /data-id="conexao:/);

  assert.equal(p.cli('conexao', 'desligada', 'alertas-de-biblioteca', 'alertas-de-segredo', '--motivo', 'o repositório não tem os alertas ligados no GitHub'), 0);
  assert.equal(p.cli('conexao', 'nao-se-aplica', 'auditoria-de-pacotes', '--motivo', 'o projeto não tem gerenciador de pacotes'), 0);
  assert.equal(p.cli('conexao', 'desligada', 'provedor'), 2);
  assert.equal(p.cli('conexao', 'ligada', 'nao-existe'), 2);
  const s = lerSituacao(abrirPasta(p.raiz), { agora, semGit: true });
  // Conexão desligada não é defeito nem nota: a conta do que foi conferido e o status das áreas ficam iguais.
  assert.deepEqual(s.conferido, antes.conferido);
  assert.deepEqual(s.areas.map((a) => [a.nome, a.status]), antes.areas.map((a) => [a.nome, a.status]));
  const html = paginaDaSituacao(s);
  const bloco = html.slice(html.indexOf('data-id="conexoes"'), html.indexOf('</section>', html.indexOf('data-id="conexoes"')));
  // Nenhuma das seis está conectada: nenhuma tem linha de leitura na aba. As duas desligadas ficam em "Falta ligar", no cartão do serviço delas.
  for (const id of IDS_CONHECIDOS) assert.doesNotMatch(bloco, new RegExp(`data-id="conexao:${id}"`));
  assert.deepEqual(s.conexoes.sugestoes.map((x) => x.nome), ['Alertas de biblioteca do GitHub', 'Alertas de segredo do GitHub']);
  const def = RECEITAS_CONHECIDAS.find((c) => c.id === 'alertas-de-biblioteca')!;
  assert.ok(bloco.includes('data-id="sugestoes"') && bloco.includes('fica sabendo quando uma biblioteca que o seu sistema usa tem uma falha conhecida'));
  assert.ok(bloco.includes('Dependabot alerts') && bloco.includes(def.pedido));
  assert.match(bloco, /o repositório não tem os alertas ligados no GitHub/);
  // A que não se aplica não vira sugestão: o projeto não tem o que ela lê.
  assert.doesNotMatch(bloco, /o projeto não tem gerenciador de pacotes/);
  assert.doesNotMatch(bloco, /st-vulneravel|st-suspeitas/);

  // A consulta do Claude: o que cada uma pede, a frase da pessoa, e que desligada não é defeito.
  p.saida.length = 0;
  assert.equal(p.cli('conexao'), 0);
  const dito = p.saida.join('\n');
  assert.match(dito, /^Conexões \(o que as fontes de fora dizem deste sistema\): 2 desligadas, 1 não se aplica, 3 sem verificar\./);
  assert.match(dito, /A FAZER AGORA \(3\), sem perguntar nada à pessoa:/);
  assert.match(dito, /A frase da pessoa: "Ronda, ligue os alertas do GitHub\."/);
  assert.match(dito, /Conexão desligada não é defeito nem baixa nota/);
});

test('nada do que chega no arquivo da leitura é ecoado nem guardado com cara de segredo: nome de item, parte, nome de campo, erro de JSON, caminho e endereço', () => {
  const p = projeto();
  const ghp = `ghp_${'Ab1'.repeat(12)}`;
  const sk = ['sk', 'live', `${'9f8e7d6c'.repeat(3)}`].join('_');
  const senha = `Tr0ub4dor${'Xy'}`;
  const nada = (o: string) => {
    for (const v of [ghp, sk, senha]) assert.equal(o.includes(v), false, `o valor apareceu em: ${o.slice(0, 300)}`);
  };
  const erro = (id: string, corpo: unknown, c: Parameters<typeof gravarLeitura>[4] = ctx(['F-001'], true)): string => {
    try {
      gravarLeitura(p.conexoes, p.travas, id, corpo, c, agora);
    } catch (e) {
      return (e as Error).message;
    }
    return '';
  };
  // O nome do item (o pacote, o nome) entra na mensagem mascarado e curto; com cara de segredo, não entra.
  let m = erro('auditoria-de-pacotes', { fonte: 'a auditoria', alertas: [{ pacote: `lib-x ${ghp}` }] });
  assert.match(m, /alertas\[0\]: "alcance" é/);
  nada(m);
  m = erro('auditoria-de-pacotes', { fonte: 'a auditoria', alertas: [{ pacote: 'x'.repeat(3000), alcance: 'nada' }] });
  assert.ok(m.length < 600, String(m.length));
  m = erro('provedor', { fonte: 'o conector', pode_escrever: false, comparado: '3 tabelas', itens: [{ nome: `funcao ${sk}`, diferenca: 'aviso' }] });
  assert.match(m, /itens\[0\]: falta "nota"/);
  nada(m);
  // A parte que não é do mapa não é ecoada crua, e a que tem cara de segredo não é guardada nem sem o mapa.
  m = erro('auditoria-de-pacotes', { fonte: 'a auditoria', alertas: [{ pacote: 'lib-x', alcance: 'a-avaliar', parte: `rota ${sk}` }] });
  assert.match(m, /o campo "parte" traz o que parece o valor de um segredo/);
  nada(m);
  m = erro('auditoria-de-pacotes', { fonte: 'a auditoria', alertas: [{ pacote: 'lib-x', alcance: 'a-avaliar', parte: `rota ${sk}` }] }, { achados: new Set(), autorizado: false });
  assert.match(m, /o campo "parte"/);
  // O nome de um campo desconhecido só é ecoado quando é uma palavra simples.
  m = erro('historico-do-git', { fonte: 'git log', segredos: [{ tipo: 'chave', valido: 'nao', porque: 'já foi trocada', [ghp]: true }] });
  assert.match(m, /campo de nome inesperado/);
  nada(m);
  // O item que não é um objeto não some calado (a leitura sairia limpa sem ter sido julgada).
  assert.match(erro('auditoria-de-pacotes', { fonte: 'a auditoria', alertas: [[{ pacote: 'lib-x', alcance: 'alcanca' }]] }), /1 item que não é um objeto/);
  assert.match(erro('historico-do-git', { fonte: 'git log', segredos: ['um texto solto', null] }), /2 itens que não são um objeto/);
  assert.match(erro('visao-de-fora', { fonte: 'curl', endereco: 'http://127.0.0.1:56380/', requisicoes: 2, itens: [[{ nome: '/.env', resultado: 'exposto', nota: '200' }]] }), /1 item que não é um objeto/);
  // O "arquivo" de um segredo é só um caminho: a linha, a variável e o endereço com senha são recusados.
  for (const arquivo of [`senha=${senha}`, `senha: ${senha}`, `Set-Cookie: sid=${senha}; Path=/`, `postgres://app:${senha}@127.0.0.1:5432/loja`]) {
    m = erro('historico-do-git', { fonte: 'git log', segredos: [{ tipo: 'senha do banco', valido: 'nao', porque: 'já foi trocada', arquivo }] });
    assert.match(m, /"arquivo" é só o caminho/, arquivo);
    nada(m);
  }
  assert.equal(erro('historico-do-git', { fonte: 'git log', segredos: [{ tipo: 'senha do banco', valido: 'nao', porque: 'já foi trocada', arquivo: 'app/(painel)/[id]/config.ts' }] }), '');
  // A máscara pega o endereço com usuário e senha, a variável de ambiente com nome de segredo e a chave privada cortada.
  m = erro('historico-do-git', { fonte: 'git log', segredos: [{ tipo: 'senha do banco', valido: 'nao', porque: `estava em postgres://app:${senha}@127.0.0.1:5432/loja` }] });
  assert.match(m, /o campo "porque" traz o que parece o valor de um segredo/);
  gravarLeitura(p.conexoes, p.travas, 'provedor', { fonte: `psql postgres://app:${senha}@127.0.0.1/loja`, pode_escrever: false, comparado: `DB_PASS=${senha} e -----BEGIN RSA PRIVATE KEY----- ${senha}`, itens: [] }, ctx(), agora);
  nada(readFileSync(p.conexoes, 'utf8'));
  // Do endereço da visão de fora fica só a origem: sem usuário e senha, sem caminho, sem parâmetros.
  gravarLeitura(p.conexoes, p.travas, 'visao-de-fora', { fonte: 'curl', endereco: `https://admin:${senha}@localhost:3000/reset/${ghp}?t=1`, requisicoes: 2, itens: [] }, ctx([], true), agora);
  const fora = lerConexoes(p.conexoes)['visao-de-fora']!.leitura!;
  assert.ok(fora.tipo === 'fora');
  assert.equal(fora.endereco, 'https://localhost:3000');
  nada(tudoDoRonda(p.ronda));
  // O que está "ok" não carrega achado (como o alerta sem alcance).
  assert.match(erro('visao-de-fora', { fonte: 'curl', endereco: 'http://127.0.0.1:56380', requisicoes: 2, itens: [{ nome: '/.env', resultado: 'ok', nota: '404', achado: 'F-001' }] }), /tem achado e não está como "exposto"/);

  // Pela linha de comando: o aviso de campo que não é guardado, e o arquivo que não é JSON, sem o conteúdo.
  const aviso = p.arquivo('bib.json', { fonte: 'a auditoria', alertas: [{ pacote: `lib-x ${ghp}`, alcance: 'a-avaliar', url: 'x' }] });
  assert.equal(p.cli('conexao', 'grava', 'auditoria-de-pacotes', '--arquivo', aviso), 0, p.erros.join('\n'));
  assert.match(p.saida.join('\n'), /aviso: alertas\[0\]: o campo "url" não é guardado/);
  const quebrado = join(mkdtempSync(join(tmpdir(), 'ronda-leitura-')), 'quebrado.json');
  for (const corpo of [`SENHA=${senha}`, sk, `{"fonte":"x","segredos":[{"match": ${ghp}}]}`]) {
    writeFileSync(quebrado, corpo);
    assert.notEqual(p.cli('conexao', 'grava', 'historico-do-git', '--arquivo', quebrado), 0);
  }
  assert.match(p.erros.join('\n'), /não é um JSON válido/);
  nada([...p.saida, ...p.erros].join('\n'));
  nada(tudoDoRonda(p.ronda));
  // O achado descartado não serve de prova de que o alerta alcança o sistema.
  const suspeita = addFinding({ target: 'cadastro', area: 'contas', attacker: 'cliente', danger: 'baixo', nivel: 'suspeita forte', prova: 'o código parece aceitar', motivo: 'o sistema não estava no ar', texto: { titulo: 'Talvez o cadastro aceite um papel' } }, p.files).id;
  assert.equal(p.cli('achado', 'muda', suspeita, '--nota', 'não se confirmou', '--estado', 'descartado', '--motivo', 'o servidor recusa o campo'), 0, p.erros.join('\n'));
  const descartado = p.arquivo('bib2.json', { fonte: 'a auditoria', alertas: [{ pacote: 'lib-y', alcance: 'alcanca', achado: suspeita }] });
  assert.notEqual(p.cli('conexao', 'grava', 'auditoria-de-pacotes', '--arquivo', descartado), 0);
  assert.match(p.erros.join('\n'), /não está no registro de achados \(ou foi descartado\)/);
});

test('a parte que depende do provedor não sai limpa por outro caminho: a olhada antiga, o texto vazio, a falta de tempo; e, lida a conexão, ela sai sem rodada', () => {
  const p = projeto();
  const cob = join(p.dados, 'cobertura.json');
  // A olhada limpa de antes de o mapa dizer que a parte depende do provedor passa a contar como "não deu para ver".
  const antes = { ...partes, partes: partes.partes.map(({ provedor: _fora, ...x }) => x) };
  assert.deepEqual(registrarOlhadas(partes.partes.map((x) => ({ parte: x.id, resultado: 'sem-vulnerabilidade', nota: 'a política filtra pelo dono' })), antes, cob, { agora }), []);
  assert.equal(percentualConferido(antes, lerCobertura(cob)).conferidas, 3);
  assert.deepEqual(percentualConferido(partes, lerCobertura(cob)), { total: 3, conferidas: 2, puladas: 0, mudaram: 0, semVer: 1, pct: 67 });
  gravarInspecao(join(p.dados, 'inspecoes'), { date: agora.toISOString(), area: 'pedidos', scope: 'x', who: 'teste' });
  const area = lerSituacao(abrirPasta(p.raiz), { agora, semGit: true }).areas.find((a) => a.nome === 'pedidos')!;
  assert.equal(area.status, 'ate-onde-deu');
  assert.deepEqual(area.semVer.map((x) => [x.parte, x.conexao]), [['tabela pedidos', 'O que está ligado no provedor']]);
  // A que mudou no ar depois da olhada volta a faltar conferir, mesmo a que não tinha dado para ver.
  assert.deepEqual(percentualConferido(partes, lerCobertura(cob), new Set(['tabela pedidos'])), { total: 3, conferidas: 2, puladas: 0, mudaram: 1, semVer: 0, pct: 67 });

  // O "visto_no_ar" é um texto que diz algo; e "não deu para ver" não é falta de tempo.
  const item = (extra: object) => [{ parte: 'tabela pedidos', resultado: 'sem-vulnerabilidade', nota: 'a política filtra pelo dono', ...extra }] as Parameters<typeof registrarOlhadas>[0];
  assert.match(registrarOlhadas(item({ visto_no_ar: '\u200b' }), partes, cob)[0] ?? '', /depende do que está ligado no provedor/);
  assert.match(registrarOlhadas(item({ visto_no_ar: true }), partes, cob)[0] ?? '', /"visto_no_ar" é um texto/);
  assert.match(registrarOlhadas([{ parte: 'cadastro', resultado: 'nao-deu-para-ver', nota: 'não deu tempo', conexao: 'auditoria-de-pacotes' }], partes, cob)[0] ?? '', /só a proteção que depende do que está ligado fora do repositório/);

  // Lida a conexão, o comando diz quais partes esperavam por ela, e o desfecho entra sem rodada aberta (só o delas).
  const f = p.arquivo('ar.json', { fonte: 'o conector do provedor, só as leituras', pode_escrever: false, comparado: 'a proteção de 3 tabelas', itens: [] });
  assert.equal(p.cli('conexao', 'grava', 'provedor', '--arquivo', f), 0, p.erros.join('\n'));
  assert.match(p.saida.join('\n'), /1 parte esperava esta conexão \(tabela pedidos\)\..*vale sem rodada aberta/s);
  assert.notEqual(p.cli('rodada', 'olhei', '--parte', 'cadastro', '--resultado', 'sem-vulnerabilidade', '--nota', 'o cadastro só cria a conta de quem pede'), 0);
  assert.notEqual(p.cli('rodada', 'olhei', '--parte', 'tabela pedidos', '--resultado', 'sem-vulnerabilidade', '--nota', 'a política filtra pelo dono'), 0);
  assert.match(p.saida.join('\n'), /não há rodada aberta.*Sem rodada, só entra o que uma conexão mostrou/s);
  assert.equal(p.cli('rodada', 'olhei', '--parte', 'tabela pedidos', '--resultado', 'sem-vulnerabilidade', '--nota', 'a política filtra pelo dono', '--visto-no-ar', 'o conector mostra a proteção por linha ligada'), 0, p.saida.join('\n'));
  assert.match(p.saida.join('\n'), /1 parte registrada fora de rodada, com o que uma conexão mostrou/);
  assert.equal(lerSituacao(abrirPasta(p.raiz), { agora, semGit: true }).areas.find((a) => a.nome === 'pedidos')!.status, 'limpa');

  // A parte que a leitura não alcançou segue "não deu para ver", com a nota nova, e o painel deixa de pedir a conexão que já foi lida.
  const q = projeto();
  const cobQ = join(q.dados, 'cobertura.json');
  registrarOlhadas([{ parte: 'tabela pedidos', resultado: 'nao-deu-para-ver', nota: 'a proteção pode ter sido desligada no painel', conexao: 'provedor' }, { parte: 'rota GET /api/pedidos/:id', resultado: 'sem-vulnerabilidade', nota: 'a rota filtra pelo dono do pedido' }], partes, cobQ, { agora });
  gravarInspecao(join(q.dados, 'inspecoes'), { date: agora.toISOString(), area: 'pedidos', scope: 'x', who: 'teste' });
  const idQ = q.achado('rota GET /api/pedidos/:id', 'pedidos', 'Um cliente lê o pedido de outro por uma função que só existe no ar');
  const g = q.arquivo('ar.json', { fonte: 'o conector do provedor, só as leituras', pode_escrever: false, comparado: 'as funções', itens: [{ nome: 'pedidos_de_todos', tipo: 'função', diferenca: 'difere', nota: 'no ar a função não filtra pelo dono', parte: 'rota GET /api/pedidos/:id', achado: idQ }] });
  assert.equal(q.cli('conexao', 'grava', 'provedor', '--arquivo', g), 0, q.erros.join('\n'));
  assert.match(q.saida.join('\n'), /A cobertura ainda dá como "sem-vulnerabilidade": rota GET \/api\/pedidos\/:id\./);
  assert.equal(q.cli('rodada', 'olhei', '--parte', 'rota GET /api/pedidos/:id', '--resultado', 'vulneravel', '--achado', idQ), 0, q.saida.join('\n'));
  assert.equal(q.cli('rodada', 'olhei', '--parte', 'tabela pedidos', '--resultado', 'nao-deu-para-ver', '--conexao', 'provedor', '--nota', 'o conector não mostra o limite de tentativas'), 0, q.saida.join('\n'));
  const sQ = lerSituacao(abrirPasta(q.raiz), { agora, semGit: true });
  assert.deepEqual(sQ.areas.find((a) => a.nome === 'pedidos')!.semVer.map((x) => [x.nota, x.lida, x.pedido]), [['o conector não mostra o limite de tentativas', true, undefined]]);
  assert.match(paginaDaSituacao(sQ), /já foi lida e não mostra isto: diga ao Claude o que você vê no painel do provedor/);
});
