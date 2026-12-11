// As conexões abertas e os sinais (Ronda 1.20): qualquer nome é aceito como conexão; a receita que a pessoa aprovou
// fica gravada com quem aprovou e quando; a leitura traz sempre os mesmos sinais; quem decide o "fora do normal" é o
// código (limite fixo, estado esperado ou comparação com o histórico); os tetos; o arquivo das versões 1.17 a 1.19
// continua lendo sem perder nada; o valor de um segredo nunca chega ao .ronda/, à saída nem ao painel; e a aba
// Conexões do painel com zero, uma e várias conexões, com a faixa do topo da aba Painel só quando há algo fora do normal.
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { addFinding, loadFindingStates } from '../plugin/src/achados.ts';
import { rodar, SAIDA } from '../plugin/src/cli.ts';
import { registrarOlhadas } from '../plugin/src/cobertura.ts';
import {
  conectar,
  conexoesAFazer,
  desconectar,
  DIAS_DA_LEITURA,
  gravarLeitura,
  gravarSugestoes,
  idDaConexao,
  lerConexoes,
  lerSugestoes,
  marcarConexoes,
  registrarFalha,
  situacaoDasConexoes,
  TETO_DE_CONEXOES,
  TETO_DE_SUGESTOES,
} from '../plugin/src/conexoes.ts';
import { arquivoDaAba, gravarPainel } from '../plugin/src/painel/arquivo.ts';
import { lerSituacao } from '../plugin/src/painel/dados.ts';
import { ABAS, CSP_DA_FOTO, FORA_DO_NORMAL_NAO_E_VULNERABILIDADE, FRASES, INTRO_DAS_CONEXOES, NENHUMA_CONEXAO, paginaDaSituacao, TITULO_DO_QUE_DA_PARA_CONECTAR } from '../plugin/src/painel/pagina.ts';
import { abrirPasta } from '../plugin/src/projeto.ts';
import { JANELA_DA_COMPARACAO, julgarSinal, juntarLeituras, lerSinais, limitesDoHistorico, MINIMO_PARA_COMPARAR, SINAIS_A_VISTA, TETO_DE_SINAIS, TETO_DO_HISTORICO, type LeituraDoSinal, type SinalDaReceita } from '../plugin/src/sinais.ts';

/** O meio-dia (UTC) de um dia de dezembro de 2026. */
const dia = (n: number) => new Date(Date.UTC(2026, 11, n, 12));
const agora = dia(10);

const partes = {
  versao: 1 as const,
  areas: [
    { nome: 'consultas', titulo: 'Consultas' },
    { nome: 'cadastro', titulo: 'Cadastro' },
  ],
  partes: [
    { id: 'tabela consultas', tipo: 'tabela', nome: 'consultas', area: 'consultas' },
    { id: 'rota agendar', tipo: 'rota', nome: 'POST /consultas', area: 'consultas' },
    { id: 'rota cadastro', tipo: 'rota', nome: 'POST /cadastro', area: 'cadastro' },
  ],
};

type Normal = SinalDaReceita['normal'];
const sinal = (id: string, nome: string, tipo: 'seguranca' | 'saude', normal: Normal, unidade?: string) => ({ id, nome, tipo, ...(unidade ? { unidade } : {}), como_ler: `a leitura de "${nome.toLowerCase()}" no painel do provedor, pelo conector desta sessão`, normal });

/** A receita de um banco gerenciado: dois sinais de segurança e dois de saúde, um de cada jeito de dizer o normal. */
const receitaDoBanco = () => ({
  le: 'o conector do provedor desta sessão, só as leituras',
  sinais: [
    sinal('entradas-recusadas', 'Tentativas de entrada recusadas', 'seguranca', { historico: 'sobe' }, 'por dia'),
    sinal('protecao-por-linha', 'Proteção por linha nas tabelas', 'seguranca', { estados: ['ligado'] }),
    sinal('espaco-do-banco', 'Espaço usado do banco', 'saude', { ate: 85 }, '%'),
    sinal('copia-de-seguranca', 'Cópia de segurança de ontem', 'saude', { estados: ['ok'] }),
  ],
});
const leituraDoBanco = (recusadas: number, protecao = 'ligado', espaco = 62) => ({ pode_escrever: false, sinais: { 'entradas-recusadas': recusadas, 'protecao-por-linha': protecao, 'espaco-do-banco': espaco, 'copia-de-seguranca': 'ok' } });

const APROVOU = 'a dona da clínica, na conversa: "pode ser essa lista"';

function projeto() {
  const raiz = mkdtempSync(join(tmpdir(), 'ronda-sinais-'));
  const ronda = join(raiz, '.ronda');
  const dados = join(ronda, 'dados');
  mkdirSync(dados, { recursive: true });
  writeFileSync(join(ronda, 'partes.json'), JSON.stringify(partes));
  const files = { findings: join(dados, 'achados.json'), locks: join(dados, 'travas') };
  const saida: string[] = [];
  const erros: string[] = [];
  const conexoes = join(dados, 'conexoes.json');
  const travas = join(dados, 'travas');
  const ctx = () => ({ achados: new Set(loadFindingStates(files.findings).map((f) => f.id)), autorizado: false });
  return {
    raiz,
    ronda,
    dados,
    conexoes,
    sinais: join(dados, 'sinais.json'),
    travas,
    files,
    saida,
    erros,
    cli: (...a: string[]) => rodar([...a, '--projeto', raiz], (t) => saida.push(t), (t) => erros.push(t)) as number,
    /** Grava um JSON num arquivo fora do `.ronda/` e devolve o caminho. */
    arquivo: (nome: string, corpo: unknown) => {
      const f = join(mkdtempSync(join(tmpdir(), 'ronda-receita-')), nome);
      writeFileSync(f, JSON.stringify(corpo));
      return f;
    },
    conecta: (nome: string, receita: unknown, quando = dia(1)) => conectar(conexoes, travas, nome, receita, APROVOU, quando),
    le: (id: string, corpo: unknown, quando = agora) => gravarLeitura(conexoes, travas, id, corpo, ctx(), quando),
    achado: (parte: string, area: string, titulo: string, perigo: 'critico' | 'alto' | 'medio' = 'alto') =>
      addFinding({ target: parte, area, attacker: 'paciente', danger: perigo, nivel: 'confirmada pelo código', prova: 'a regra de acesso da tabela não existe no arquivo de criação do banco, e a rota lê a tabela direto', texto: { titulo } }, files).id,
    situacao: (quando = agora) => lerSituacao(abrirPasta(raiz), { agora: quando, semGit: true }),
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

/** O pedaço do HTML de uma aba: do `<section ... id="x"` até a próxima, ou o rodapé. */
function secao(html: string, id: string): string {
  const inicio = html.search(new RegExp(`<section class="secao[^"]*" id="${id}"`));
  assert.ok(inicio >= 0, `a seção ${id} não está na página`);
  const resto = html.slice(inicio + 1);
  const fim = resto.search(/<section class="secao[^"]*" id="|<footer/);
  return html.slice(inicio, inicio + 1 + fim);
}
/** Onde acaba um pedaço da aba Conexões: na próxima das marcas, ou no fim da aba. */
function ate(c: string, inicio: number, marcas: readonly string[]): string {
  const fim = marcas.map((m) => c.indexOf(m, inicio + 1)).filter((x) => x >= 0);
  return c.slice(inicio, fim.length ? Math.min(...fim) : c.length);
}
/** Onde acaba o cartão de um serviço: no próximo cartão, na nota ou na linha do fim da aba, ou em "Dá para conectar". */
const FIM_DO_CARTAO = ['<details class="svc', '<p class="pequeno cx-', '<div class="grupo sugestoes"'];
/** A caixa de uma leitura ligada, na aba Conexões (um `<details>`, ou um `<div>` quando só tem a linha): dela até a próxima, o bloco seguinte ou o próximo cartão. */
function grupo(html: string, id: string): string {
  const c = secao(html, 'conexoes');
  const inicio = c.search(new RegExp(`<(details|div) class="lt" id="conexao-${id}"`));
  assert.ok(inicio >= 0, `a leitura da conexão ${id} não está na aba`);
  return ate(c, inicio, ['<details class="lt" ', '<div class="lt" ', '<div class="svc-bloco" ', ...FIM_DO_CARTAO]);
}
/** O topo de um serviço aberto: o bloco das vulnerabilidades e a frase da correção, antes de "Leituras ligadas". */
function topoDoServico(html: string, id: string): string {
  const c = cartao(html, id);
  return ate(c, c.indexOf('<div class="area-corpo svc-corpo">'), ['<div class="svc-bloco" ']);
}
/** O cartão de um serviço, na aba Conexões: do `<details class="svc"` dele até o próximo cartão, ou o fim da lista. */
function cartao(html: string, id: string): string {
  const c = secao(html, 'conexoes');
  const inicio = c.search(new RegExp(`<details class="svc( leve)?" id="servico-${id}"`));
  assert.ok(inicio >= 0, `o cartão do serviço ${id} não está na aba`);
  return ate(c, inicio, FIM_DO_CARTAO);
}
/** O cabeçalho de um cartão ou de uma linha: o `<summary>` dele. */
const cabecalho = (pedaco: string): string => pedaco.slice(0, pedaco.indexOf('</summary>'));
/** A ordem dos cartões da aba, com o selo de cada um. */
const cartoes = (html: string): string[][] =>
  [...secao(html, 'conexoes').matchAll(/<details class="svc( leve)?" id="servico-([a-z0-9-]+)" data-id="servico:[a-z0-9-]+"( open)?>\s*<summary>.*?<span class="svc-nome">[^<]*<\/span>(?:<span class="svc-frase">(.*?)<\/span>)?<\/span>((?:<span class="status [^"]+">[^<]*<\/span>)*)<\/summary>/gs)].map((m) => [m[2]!, (m[4] ?? '').replace(/<\/?b>/g, ''), m[5]!.replace(/<span class="status ([^"]+)">([^<]*)<\/span>/g, '$1=$2;'), m[1] ? 'leve' : '', m[3] ? 'aberto' : 'fechado']);
const vezes = (t: string, pedaco: string): number => t.split(pedaco).length - 1;
/** O rótulo curto de cada aba, na ordem (vazio quando a aba não tem o que contar). */
const rotulos = (html: string): string[] => {
  const barra = /<nav class="abas".*?<\/nav>/s.exec(html)?.[0] ?? '';
  return [...barra.matchAll(/<a class="aba[^"]*"[^>]*>(.*?)<\/a>/gs)].map((m) => /<span class="aba-n[^"]*">(.*?)<\/span>/s.exec(m[1]!)?.[1] ?? '');
};

// ---------------------------------------------------------------------------------------------------------

test('a conexão de nome livre: qualquer nome é aceito, e a receita só é gravada com o sim da pessoa, com quem aprovou e quando', () => {
  const p = projeto();
  assert.equal(idDaConexao('Proteção na borda'), 'protecao-na-borda');
  assert.equal(idDaConexao('  Banco & Arquivos (produção) '), 'banco-arquivos-producao');

  const f = p.arquivo('receita.json', receitaDoBanco());
  // Sem dizer quem aprovou, nada é gravado.
  assert.equal(p.cli('conexao', 'conecta', 'Banco gerenciado', '--arquivo', f), 2);
  assert.match(p.erros.at(-1) ?? '', /só é gravada depois do sim da pessoa/);
  assert.equal(existsSync(p.conexoes), false);

  const antes = Date.now();
  assert.equal(p.cli('conexao', 'conecta', 'Banco', 'gerenciado', '--arquivo', f, '--por', APROVOU), 0, p.erros.join('\n'));
  assert.match(p.saida.join('\n'), /Conectada: Banco gerenciado \(banco-gerenciado\), com 4 sinais, aprovada por a dona da clínica/);
  const bruto = JSON.parse(readFileSync(p.conexoes, 'utf8'));
  assert.equal(bruto.versao, 2);
  const r = lerConexoes(p.conexoes)['banco-gerenciado']!;
  assert.equal(r.estado, 'ligada');
  assert.equal(r.leitura, undefined);
  assert.deepEqual({ ...r.receita, aprovada: undefined }, { nome: 'Banco gerenciado', ...receitaDoBanco(), aprovada: undefined });
  assert.equal(r.receita!.aprovada.por, APROVOU);
  const em = Date.parse(r.receita!.aprovada.em);
  assert.ok(em >= antes - 1000 && em <= Date.now() + 1000);

  // Conectada e ainda não lida: a inspeção sabe o que fazer, e a receita diz como ler cada sinal e o molde do arquivo.
  const s = situacaoDasConexoes(lerConexoes(p.conexoes), new Date());
  assert.deepEqual(conexoesAFazer(s).filter((c) => !c.def.conhecida).map((c) => [c.def.id, c.def.nome, c.aFazer]), [['banco-gerenciado', 'Banco gerenciado', 'ler']]);
  p.saida.length = 0;
  assert.equal(p.cli('conexao'), 0);
  assert.match(p.saida.join('\n'), /CONECTADAS PELA PESSOA \(1\), cada uma com a receita que ela aprovou:\n {2}banco-gerenciado \[Banco gerenciado\]: CONECTADA, ainda não lida\./);
  assert.match(p.saida.join('\n'), /- espaco-do-banco \[Saúde do sistema\] Espaço usado do banco: ainda não lido · normal: até 85%/);
  p.saida.length = 0;
  // A conexão se acha pelo id ou pelo nome que a pessoa deu.
  assert.equal(p.cli('conexao', 'receita', 'Banco gerenciado'), 0);
  const dito = p.saida.join('\n');
  assert.match(dito, /Receita de Banco gerenciado \(banco-gerenciado\), aprovada por a dona da clínica/);
  assert.match(dito, /SÓ COM LEITURAS \(mesmo que o conector permita escrever\), só no sistema da própria pessoa, sem pedir chave a ela/);
  assert.ok(dito.includes('{"pode_escrever":false,"sinais":{"entradas-recusadas":"<número>","protecao-por-linha":"<ligado | desligado | ok | com-falha>","espaco-do-banco":"<número>","copia-de-seguranca":"<ligado | desligado | ok | com-falha>"}}'));

  // Outro nome qualquer também entra; conectar de novo o mesmo nome troca a receita (é outra aprovação).
  assert.equal(p.conecta('Proteção na borda', { le: 'o comando do provedor, já com a conta da pessoa', sinais: [sinal('pedidos-bloqueados', 'Pedidos bloqueados', 'seguranca', { historico: 'muda' }, 'por dia')] }).nova, true);
  const troca = p.conecta('banco gerenciado', { ...receitaDoBanco(), sinais: receitaDoBanco().sinais.slice(0, 2) }, dia(2));
  assert.deepEqual([troca.id, troca.nova, troca.registro.receita!.sinais.length, troca.registro.receita!.aprovada.em], ['banco-gerenciado', false, 2, dia(2).toISOString()]);
  assert.deepEqual(Object.keys(lerConexoes(p.conexoes)).sort(), ['banco-gerenciado', 'protecao-na-borda']);

  // O nome de uma receita conhecida não vira conexão aberta, e o estado "ligada/desligada" é só das conhecidas.
  assert.throws(() => p.conecta('provedor', receitaDoBanco()), /é uma receita conhecida/);
  assert.equal(p.cli('conexao', 'desligada', 'banco-gerenciado', '--motivo', 'sem acesso'), 2);
  assert.equal(p.cli('conexao', 'grava', 'nao-existe', '--arquivo', f), 2);
  assert.match(p.erros.at(-1) ?? '', /conexão desconhecida neste projeto.+As conectadas: banco-gerenciado, protecao-na-borda\./);
});

test('a receita que não serve é recusada inteira: sem sinais, sinal mal formado, lista de gente ou de endereços, e mais sinais do que o teto', () => {
  const p = projeto();
  const com = (mudanca: Record<string, unknown>, i = 0) => {
    const r = receitaDoBanco();
    return { ...r, sinais: r.sinais.map((s, j) => (j === i ? { ...s, ...mudanca } : s)) };
  };
  assert.throws(() => p.conecta('Banco', { le: 'o conector' }), /falta a lista "sinais"/);
  assert.throws(() => p.conecta('Banco', { sinais: receitaDoBanco().sinais }), /falta "le": com o que a sessão lê/);
  assert.throws(() => p.conecta('Banco', { ...receitaDoBanco(), ips: ['um', 'dois'] }), /o campo "ips" não é da receita/);
  assert.throws(() => p.conecta('Banco', { ...receitaDoBanco(), token: 'x' }), /o campo "token" não é aceito\. A receita nunca guarda chave, token ou senha/);
  assert.throws(() => p.conecta('Banco', com({ id: 'Espaço do Banco' })), /"id" é o nome curto do sinal/);
  assert.throws(() => p.conecta('Banco', com({ id: 'protecao-por-linha' })), /o id "protecao-por-linha" está repetido/);
  assert.throws(() => p.conecta('Banco', com({ tipo: 'desempenho' })), /"tipo" é seguranca .+ ou saude/);
  assert.throws(() => p.conecta('Banco', com({ como_ler: '' })), /falta "como_ler"/);
  // A faixa normal: limite fixo, estados esperados ou histórico. Texto livre não entra.
  assert.throws(() => p.conecta('Banco', com({ normal: 'baixo' })), /"normal" diz a faixa normal do sinal/);
  assert.throws(() => p.conecta('Banco', com({ normal: { ate: 10, desde: 20 } })), /"desde" não passa de "ate"/);
  assert.throws(() => p.conecta('Banco', com({ normal: { estados: ['aberto'] } })), /"estados" é a lista dos estados normais/);
  assert.throws(() => p.conecta('Banco', com({ normal: { estados: ['ligado', 'desligado', 'ok', 'com-falha'] } })), /sem ser todos/);
  assert.throws(() => p.conecta('Banco', com({ normal: { historico: 'oscila' } })), /"historico" é sobe, desce, muda/);
  assert.throws(() => p.conecta('Banco', com({ unidade: '%' }, 1)), /sinal de estado não tem "unidade"/);
  // O sinal é contagem, percentual ou estado: quem e de onde não entram nem no nome nem na instrução.
  assert.throws(() => p.conecta('Banco', com({ nome: 'Entradas de fulana@clinica.example' })), /traz um e-mail ou um endereço de rede/);
  assert.throws(() => p.conecta('Banco', com({ como_ler: 'contar as entradas vindas de 203.0.113.7' })), /traz um e-mail ou um endereço de rede/);
  // O teto de sinais por conexão.
  const muitos = (n: number) => ({ le: 'o conector do provedor, só as leituras', sinais: Array.from({ length: n }, (_, i) => sinal(`sinal-${i + 1}`, `Sinal ${i + 1}`, i % 2 ? 'saude' : 'seguranca', { ate: 100 })) });
  assert.throws(() => p.conecta('Banco', muitos(TETO_DE_SINAIS + 1)), /a receita tem 25 sinais, e uma conexão guarda até 24/);
  // Nada do que foi recusado ficou gravado.
  assert.equal(existsSync(p.conexoes), false);
  assert.equal(p.conecta('Banco', muitos(TETO_DE_SINAIS)).registro.receita!.sinais.length, 24);

  // O teto de conexões abertas por projeto.
  for (let i = 2; i <= TETO_DE_CONEXOES; i++) p.conecta(`Serviço ${i}`, muitos(1));
  assert.equal(Object.keys(lerConexoes(p.conexoes)).length, TETO_DE_CONEXOES);
  assert.throws(() => p.conecta('Mais um serviço', muitos(1)), /já tem 20 conexões, e o teto é 20/);
  // Trocar a receita de uma que já existe não esbarra no teto.
  assert.equal(p.conecta('Serviço 2', muitos(2)).nova, false);
});

test('a leitura que não segue a receita é recusada: um sinal a mais, um a menos, texto ou lista no lugar do número, e nada fica gravado', () => {
  const p = projeto();
  p.conecta('Banco gerenciado', receitaDoBanco());
  const com = (mudanca: Record<string, unknown>) => ({ pode_escrever: false, sinais: { ...leituraDoBanco(10).sinais, ...mudanca } });
  const sem = (id: string) => ({ pode_escrever: false, sinais: Object.fromEntries(Object.entries(leituraDoBanco(10).sinais).filter(([k]) => k !== id)) });
  assert.throws(() => p.le('banco-gerenciado', com({ 'consultas-lentas': 3 })), /tem um sinal que não está na receita aprovada \(consultas-lentas\).+proponha a receita de novo à pessoa/s);
  assert.throws(() => p.le('banco-gerenciado', sem('espaco-do-banco')), /sinais\.espaco-do-banco: faltou\. Toda leitura traz os mesmos sinais da receita/);
  assert.throws(() => p.le('banco-gerenciado', com({ 'espaco-do-banco': '62%' })), /sinais\.espaco-do-banco: é um sinal de número/);
  assert.throws(() => p.le('banco-gerenciado', com({ 'entradas-recusadas': ['203.0.113.7', '203.0.113.9'] })), /sinais\.entradas-recusadas: é um sinal de número, e o valor é um número .+ nunca um texto nem uma lista/);
  assert.throws(() => p.le('banco-gerenciado', com({ 'protecao-por-linha': 'parcial' })), /sinais\.protecao-por-linha: é um sinal de estado, e o valor é um destes: ligado, desligado, ok, com-falha/);
  assert.throws(() => p.le('banco-gerenciado', com({ 'espaco-do-banco': Number.NaN })), /é um sinal de número/);
  assert.throws(() => p.le('banco-gerenciado', com({ 'espaco-do-banco': { nao_deu: 'sem acesso', valor: 3 } })), /o que não deu para ler vai como \{ "nao_deu"/);
  assert.throws(() => p.le('banco-gerenciado', { sinais: leituraDoBanco(10).sinais }), /falta "pode_escrever"/);
  assert.throws(() => p.le('banco-gerenciado', { ...leituraDoBanco(10), usuarios: ['uma', 'outra'] }), /o campo "usuarios" não é da leitura de uma conexão aberta.+Lista de endereços, de e-mails ou de usuários não entra/s);
  assert.throws(() => p.le('banco-gerenciado', { ...leituraDoBanco(10), achados: [{ achado: 'F-999', origem: 'a proteção está desligada' }] }), /a leitura não foi gravada/);
  assert.throws(() => p.le('banco-gerenciado', { ...leituraDoBanco(10), achados: [{ origem: 'a proteção está desligada' }] }), /Sinal fora do normal não é vulnerabilidade sozinho/);
  assert.throws(() => p.le('outra-coisa', leituraDoBanco(10)), /não é uma conexão deste projeto/);
  assert.equal(existsSync(p.sinais), false);
  assert.equal(lerConexoes(p.conexoes)['banco-gerenciado']!.leitura, undefined);

  // A que segue a receita é gravada: os valores vão para o histórico, e o registro guarda só quando foi e os achados.
  const { registro } = p.le('banco-gerenciado', { ...leituraDoBanco(10), fonte: 'o conector do provedor' });
  assert.deepEqual(registro.leitura, { em: agora.toISOString(), fonte: 'o conector do provedor', tipo: 'sinais', pode_escrever: false, achados: [] });
  assert.deepEqual(lerSinais(p.sinais)['banco-gerenciado'], {
    'entradas-recusadas': [{ em: agora.toISOString(), valor: 10 }],
    'protecao-por-linha': [{ em: agora.toISOString(), valor: 'ligado' }],
    'espaco-do-banco': [{ em: agora.toISOString(), valor: 62 }],
    'copia-de-seguranca': [{ em: agora.toISOString(), valor: 'ok' }],
  });
  // O que não deu para ler vai com o motivo, sem número inventado; os outros sinais são gravados.
  p.le('banco-gerenciado', com({ 'espaco-do-banco': { nao_deu: 'a conta desta sessão não vê o uso do disco' } }), dia(11));
  assert.deepEqual(lerSinais(p.sinais)['banco-gerenciado']!['espaco-do-banco']!.at(-1), { em: dia(11).toISOString(), nao_deu: 'a conta desta sessão não vê o uso do disco' });
  // Sem a "fonte" na leitura, vale o "le" da receita.
  assert.equal(lerConexoes(p.conexoes)['banco-gerenciado']!.leitura!.fonte, 'o conector do provedor desta sessão, só as leituras');
});

test('o fora do normal é decidido pelo código: limite fixo, estado esperado e comparação com o histórico; com poucas leituras, "ainda sem base de comparação"', () => {
  const numeros = (...xs: number[]): LeituraDoSinal[] => xs.map((valor, i) => ({ em: dia(i + 1).toISOString(), valor }));
  const j = (normal: Normal, leituras: LeituraDoSinal[], unidade?: string) => julgarSinal({ id: 'x', nome: 'X', tipo: 'saude', como_ler: 'a leitura', normal, ...(unidade ? { unidade } : {}) }, leituras);

  // 1. Limite fixo, aprovado com a receita: fora só quando passa do limite.
  assert.deepEqual(j({ ate: 85 }, numeros(85), '%'), { situacao: 'normal', valor: '85%', faixa: 'até 85%', em: dia(1).toISOString() });
  assert.deepEqual(j({ ate: 85 }, numeros(85.5), '%'), { situacao: 'fora', valor: '85,5%', faixa: 'até 85%', em: dia(1).toISOString(), porque: 'acima do normal' });
  assert.deepEqual([j({ desde: 99 }, numeros(99)).situacao, j({ desde: 99 }, numeros(98.9)).porque], ['normal', 'abaixo do normal']);
  assert.deepEqual(j({ desde: 1, ate: 3 }, numeros(4), 'instâncias'), { situacao: 'fora', valor: '4 instâncias', faixa: 'de 1 a 3 instâncias', em: dia(1).toISOString(), porque: 'acima do normal' });
  // O limite fixo não depende do que veio antes: uma leitura só já decide.
  assert.equal(j({ ate: 10 }, numeros(500, 500, 500, 9)).situacao, 'normal');

  // 2. Estado esperado: fora quando o estado lido é outro.
  const estado = (valor: 'ligado' | 'desligado' | 'ok' | 'com-falha'): LeituraDoSinal[] => [{ em: dia(1).toISOString(), valor }];
  assert.deepEqual(j({ estados: ['ligado'] }, estado('ligado')), { situacao: 'normal', valor: 'ligado', faixa: 'ligado', em: dia(1).toISOString() });
  assert.deepEqual(j({ estados: ['ligado'] }, estado('desligado')), { situacao: 'fora', valor: 'desligado', faixa: 'ligado', em: dia(1).toISOString(), porque: 'diferente do esperado' });
  assert.deepEqual([j({ estados: ['ok', 'ligado'] }, estado('com-falha')).valor, j({ estados: ['ok', 'ligado'] }, estado('com-falha')).faixa], ['com falha', 'ok ou ligado']);

  // 3. Histórico: o valor típico é a mediana das leituras anteriores; fora é passar do dobro ou cair abaixo da metade.
  assert.deepEqual([MINIMO_PARA_COMPARAR, JANELA_DA_COMPARACAO, TETO_DO_HISTORICO], [4, 12, 30]);
  assert.deepEqual(limitesDoHistorico([10, 12, 11, 13]), { tipico: 11.5, cima: 23, baixo: 5.75 });
  assert.equal(limitesDoHistorico([10, 12, 11]), undefined);
  // Com menos de quatro leituras anteriores, não há base: o sinal não fica fora do normal por mais que suba.
  assert.deepEqual(j({ historico: 'sobe' }, numeros(10, 12, 11, 900), 'por dia'), { situacao: 'sem-base', valor: '900 por dia', faixa: 'ainda sem base de comparação', em: dia(4).toISOString() });
  assert.equal(j({ historico: 'sobe' }, numeros(900)).situacao, 'sem-base');
  // Com quatro, a comparação vale: no limite ainda é normal; passou do dobro, é fora.
  assert.deepEqual(j({ historico: 'sobe' }, numeros(10, 12, 11, 13, 23), 'por dia'), { situacao: 'normal', valor: '23 por dia', faixa: 'até 23 por dia, pelas últimas leituras', em: dia(5).toISOString() });
  assert.deepEqual(j({ historico: 'sobe' }, numeros(10, 12, 11, 13, 24), 'por dia'), { situacao: 'fora', valor: '24 por dia', faixa: 'até 23 por dia, pelas últimas leituras', em: dia(5).toISOString(), porque: 'acima do normal' });
  // O sentido aprovado manda: "sobe" não reclama da queda, "desce" não reclama da alta, "muda" reclama das duas.
  assert.equal(j({ historico: 'sobe' }, numeros(10, 12, 11, 13, 1)).situacao, 'normal');
  assert.deepEqual([j({ historico: 'desce' }, numeros(10, 12, 11, 13, 5)).porque, j({ historico: 'desce' }, numeros(10, 12, 11, 13, 500)).situacao], ['abaixo do normal', 'normal']);
  assert.deepEqual([j({ historico: 'muda' }, numeros(10, 12, 11, 13, 5)).porque, j({ historico: 'muda' }, numeros(10, 12, 11, 13, 24)).porque, j({ historico: 'muda' }, numeros(10, 12, 11, 13, 14)).situacao], ['abaixo do normal', 'acima do normal', 'normal']);
  assert.equal(j({ historico: 'muda' }, numeros(10, 12, 11, 13, 14)).faixa, 'de 5,75 a 23, pelas últimas leituras');
  // A folga mínima de 1: o que costuma ser zero não fica fora do normal por causa de uma unidade.
  assert.deepEqual([j({ historico: 'sobe' }, numeros(0, 0, 0, 0, 1)).situacao, j({ historico: 'sobe' }, numeros(0, 0, 0, 0, 2)).situacao, j({ historico: 'muda' }, numeros(0, 0, 0, 0, 0)).situacao], ['normal', 'fora', 'normal']);
  // Só as doze leituras anteriores mais novas contam: o que era normal há muito tempo não segura o limite.
  assert.equal(j({ historico: 'sobe' }, numeros(...Array(8).fill(1000), ...Array(12).fill(10), 21)).situacao, 'fora');
  // E, enquanto a maior parte das doze ainda for o valor antigo, o típico é ele.
  assert.equal(j({ historico: 'sobe' }, numeros(...Array(12).fill(1000), ...Array(5).fill(10), 1500)).situacao, 'normal');
  // A leitura que não deu certo não entra na conta, nem vira número.
  const comFalha: LeituraDoSinal[] = [...numeros(10, 12, 11), { em: dia(4).toISOString(), nao_deu: 'o provedor não respondeu' }, { em: dia(5).toISOString(), valor: 900 }];
  assert.equal(j({ historico: 'sobe' }, comFalha).situacao, 'sem-base');
  assert.deepEqual(j({ historico: 'sobe' }, comFalha.slice(0, 4)), { situacao: 'nao-leu', valor: 'não deu para ler', faixa: 'ainda sem base de comparação', motivo: 'o provedor não respondeu', em: dia(4).toISOString() });
  assert.deepEqual(j({ ate: 5 }, []), { situacao: 'sem-leitura', valor: 'ainda não lido', faixa: 'até 5' });

  // As leituras do mesmo dia contam como uma (fica a última): a base de comparação não se forma numa tarde.
  const receita = receitaDoBanco().sinais as SinalDaReceita[];
  const novas = (em: Date, valor: number): Record<string, LeituraDoSinal> => ({ 'entradas-recusadas': { em: em.toISOString(), valor } });
  let h: Record<string, LeituraDoSinal[]> | undefined;
  for (let hora = 8; hora <= 20; hora += 2) h = juntarLeituras(h, receita, novas(new Date(Date.UTC(2026, 11, 1, hora)), hora));
  assert.deepEqual(h!['entradas-recusadas'], [{ em: new Date(Date.UTC(2026, 11, 1, 20)).toISOString(), valor: 20 }]);
  assert.equal(julgarSinal(receita[0]!, h!['entradas-recusadas']).situacao, 'sem-base');
  // O histórico tem teto: ficam as trinta mais novas de cada sinal.
  for (let d = 2; d <= 40; d++) h = juntarLeituras(h, receita, novas(new Date(Date.UTC(2027, 0, d, 12)), d));
  assert.equal(h!['entradas-recusadas']!.length, TETO_DO_HISTORICO);
  assert.deepEqual(h!['entradas-recusadas']!.at(-1), { em: new Date(Date.UTC(2027, 0, 40, 12)).toISOString(), valor: 40 });
  // O sinal que saiu da receita sai do histórico; o que mudou de número para estado recomeça.
  const outra = [{ ...receita[0]!, normal: { estados: ['ok' as const] } }];
  assert.deepEqual(juntarLeituras(h, outra, {}), { 'entradas-recusadas': [] });
});

test('o histórico de verdade: cinco dias de leitura pelo CLI de gravação, e o sinal sai do "sem base" para "fora do normal" sem ninguém opinar', () => {
  const p = projeto();
  p.conecta('Banco gerenciado', receitaDoBanco());
  const recusadas = () => p.situacao(dia(9)).conexoes.conectadas[0]!.sinais.find((s) => s.id === 'entradas-recusadas')!;
  [10, 12, 11, 13].forEach((n, i) => p.le('banco-gerenciado', leituraDoBanco(n), dia(i + 1)));
  // Quatro leituras: a quarta só tem três antes dela.
  assert.deepEqual([recusadas().situacao, recusadas().valor, recusadas().faixa], ['sem-base', '13 por dia', 'ainda sem base de comparação']);
  assert.equal(p.situacao(dia(4)).conexoes.conectadas[0]!.selo, 'normal');
  p.le('banco-gerenciado', leituraDoBanco(14), dia(5));
  assert.deepEqual([recusadas().situacao, recusadas().faixa], ['normal', 'até 23 por dia, pelas últimas leituras']);
  // No dia seguinte o número salta: fora do normal, e a conexão ganha o selo.
  p.le('banco-gerenciado', leituraDoBanco(60), dia(6));
  assert.deepEqual([recusadas().situacao, recusadas().valor, recusadas().porque, recusadas().faixa], ['fora', '60 por dia', 'acima do normal', 'até 24 por dia, pelas últimas leituras']);
  const s = p.situacao(dia(6));
  assert.deepEqual([s.conexoes.conectadas[0]!.selo, s.conexoes.conectadas[0]!.foraDoNormal, s.conexoes.foraDoNormal.map((x) => `${x.conexao.id}:${x.sinal.id}`)], ['fora', 1, ['banco-gerenciado:entradas-recusadas']]);
  // Lida de novo no mesmo dia com o número de volta, a leitura do dia é a última: volta ao normal.
  p.le('banco-gerenciado', leituraDoBanco(12), new Date(Date.UTC(2026, 11, 6, 18)));
  assert.equal(lerSinais(p.sinais)['banco-gerenciado']!['entradas-recusadas']!.length, 6);
  assert.equal(recusadas().situacao, 'normal');
  // Sinal fora do normal não vira achado sozinho: nenhum achado nasceu de tudo isso.
  assert.equal(loadFindingStates(p.files.findings).length, 0);
  assert.equal(s.numeros.vulnerabilidades, 0);
});

test('o arquivo das versões 1.17 a 1.19 continua lendo sem perder nada: os estados, as leituras e os achados ligados; a primeira gravação o passa para a versão 2', () => {
  const p = projeto();
  const antigo = join(dirname(fileURLToPath(import.meta.url)), 'antigo', 'conexoes-1.19.json');
  const original = JSON.parse(readFileSync(antigo, 'utf8'));
  assert.equal(original.versao, 1);
  // Os três achados que o arquivo antigo cita, no projeto.
  const ids = [p.achado('rota agendar', 'consultas', 'O arquivo enviado passa por uma biblioteca com falha conhecida'), p.achado('rota cadastro', 'cadastro', 'A chave do meio de pagamento ficou no histórico do repositório', 'critico'), p.achado('tabela consultas', 'consultas', 'A cópia do banco está aberta para qualquer um')];
  assert.deepEqual(ids, ['F-001', 'F-002', 'F-003']);
  copyFileSync(antigo, p.conexoes);

  // 1. Lê como está: cada registro igual ao que a 1.19 gravou.
  assert.deepEqual(lerConexoes(p.conexoes), original.conexoes);
  const agoraDoAntigo = dia(4);
  const sit = situacaoDasConexoes(lerConexoes(p.conexoes), agoraDoAntigo, 'abc1234');
  assert.deepEqual(sit.map((c) => [c.def.id, c.situacao, c.aFazer]), [
    ['alertas-de-biblioteca', 'ligada', undefined],
    ['auditoria-de-pacotes', 'nao-se-aplica', undefined],
    ['alertas-de-segredo', 'desligada', undefined],
    ['historico-do-git', 'ligada', undefined],
    ['provedor', 'ligada', 'ler'],
    ['visao-de-fora', 'ligada', undefined],
  ]);

  // 2. No painel novo: as ligadas viram grupos, cada achado com o cartão na conexão que o trouxe; a desligada, sugestão.
  const s = p.situacao(agoraDoAntigo);
  assert.deepEqual(s.conexoes.conectadas.map((c) => [c.id, c.selo, c.vulnerabilidades.map((v) => v.id)]), [
    ['alertas-de-biblioteca', 'vulnerabilidades', ['F-001']],
    ['historico-do-git', 'vulnerabilidades', ['F-002']],
    ['visao-de-fora', 'vulnerabilidades', ['F-003']],
    ['provedor', 'nao-lida', []],
  ]);
  assert.deepEqual(s.conexoes.sugestoes.map((x) => [x.nome, x.detalhe]), [['Alertas de segredo do GitHub', 'o repositório não tem os alertas de segredo ligados no GitHub']]);
  assert.deepEqual([s.conexoes.abertas.vulnerabilidades, s.conexoes.abertas.criticas, s.numeros.vulnerabilidades], [3, 1, 3]);
  const html = paginaDaSituacao(s);
  // O cartão de cada uma fica no topo do serviço da leitura que a trouxe; a linha da leitura não repete o que virou vulnerabilidade.
  for (const [servico, id, achado] of [['github', 'alertas-de-biblioteca', 'F-001'], ['repositorio', 'historico-do-git', 'F-002'], ['site-publicado', 'visao-de-fora', 'F-003']] as const) {
    assert.ok(topoDoServico(html, servico).includes(`id="achado-${achado}"`), id);
    assert.doesNotMatch(grupo(html, id), /id="achado-|alcançam? o seu sistema|viraram? vulnerabilidade|coisas? expostas?/, id);
  }
  assert.ok(grupo(html, 'alertas-de-biblioteca').includes('<span class="lt-nums"><span class="lt-num"><b>3</b> <span>alertas abertos</span></span>'));
  assert.match(grupo(html, 'visao-de-fora'), /<b>9<\/b> <span>requisições ao seu sistema<\/span>/);

  // 3. A primeira gravação passa o arquivo para a versão 2, com todos os registros que não foram tocados iguais.
  marcarConexoes(p.conexoes, p.travas, ['auditoria-de-pacotes'], 'ligada', undefined, agoraDoAntigo);
  const depois = JSON.parse(readFileSync(p.conexoes, 'utf8'));
  assert.equal(depois.versao, 2);
  for (const id of Object.keys(original.conexoes).filter((x) => x !== 'auditoria-de-pacotes')) assert.deepEqual(depois.conexoes[id], original.conexoes[id], id);
  assert.deepEqual(depois.conexoes['auditoria-de-pacotes'], { estado: 'ligada', visto_em: agoraDoAntigo.toISOString() });
  // E uma conexão aberta entra ao lado das antigas, sem mexer nelas.
  p.conecta('Banco gerenciado', receitaDoBanco(), agoraDoAntigo);
  const comAberta = lerConexoes(p.conexoes);
  for (const id of ['alertas-de-biblioteca', 'historico-do-git', 'visao-de-fora', 'alertas-de-segredo', 'provedor']) assert.deepEqual(comAberta[id], original.conexoes[id], id);
  assert.deepEqual(p.situacao(agoraDoAntigo).conexoes.abertas.vulnerabilidades, 3);

  // O arquivo mexido à mão não derruba a leitura: o registro sem forma e a conexão aberta sem receita ficam de fora.
  writeFileSync(p.conexoes, JSON.stringify({ versao: 2, conexoes: { ...original.conexoes, solta: { estado: 'ligada', visto_em: 'x' }, torta: 'texto', 'Com Espaço': { estado: 'ligada', visto_em: 'x', receita: comAberta['banco-gerenciado']!.receita } }, sugestoes: 'nada' }));
  assert.deepEqual(Object.keys(lerConexoes(p.conexoes)).sort(), Object.keys(original.conexoes).sort());
  assert.deepEqual(lerSugestoes(p.conexoes), []);
});

test('o valor de um segredo e o texto com cara de chave nunca chegam ao .ronda/, à saída do CLI nem ao painel', () => {
  const p = projeto();
  const ghp = `ghp_${'Ab1'.repeat(12)}`;
  const sk = ['sk', 'live', `${'9f8e7d6c'.repeat(3)}`].join('_');
  const senha = `Tr0ub4dor${'Xy'}9`;
  const jwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0', 'dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk'].join('.');
  const segredos = [ghp, sk, senha, jwt];
  const limpo = (onde: string, t: string) => {
    for (const s of segredos) assert.ok(!t.includes(s), `${onde}: o valor de um segredo apareceu`);
  };
  const cli = (...a: string[]) => {
    const codigo = p.cli(...a);
    limpo(a.slice(0, 2).join(' '), `${p.saida.join('\n')}\n${p.erros.join('\n')}`);
    return codigo;
  };
  const receitaCom = (mudanca: Record<string, unknown>, raiz: Record<string, unknown> = {}) => {
    const r = receitaDoBanco();
    return p.arquivo('receita.json', { ...r, ...raiz, sinais: r.sinais.map((s, i) => (i === 0 ? { ...s, ...mudanca } : s)) });
  };

  // 1. A receita: a instrução de como ler nunca é a credencial. A receita inteira é recusada, e nada é ecoado.
  assert.equal(cli('conexao', 'conecta', 'Banco gerenciado', '--arquivo', receitaCom({ como_ler: `chamar a API do provedor com o token ${ghp}` }), '--por', APROVOU), 3);
  assert.match(p.erros.at(-1) ?? '', /o campo "como_ler" traz o que parece uma chave, um token ou uma senha/);
  assert.equal(cli('conexao', 'conecta', 'Banco gerenciado', '--arquivo', receitaCom({ como_ler: `entrar no banco com senha=${senha} e contar as linhas` }), '--por', APROVOU), 3);
  assert.equal(cli('conexao', 'conecta', 'Banco gerenciado', '--arquivo', receitaCom({ nome: `Entradas ${sk}` }), '--por', APROVOU), 3);
  assert.equal(cli('conexao', 'conecta', 'Banco gerenciado', '--arquivo', receitaCom({}, { le: `o conector, com Authorization: Bearer ${jwt}` }), '--por', APROVOU), 3);
  assert.equal(cli('conexao', 'conecta', 'Banco gerenciado', '--arquivo', receitaCom({}, { chave: sk }), '--por', APROVOU), 3);
  assert.equal(cli('conexao', 'conecta', 'Banco gerenciado', '--arquivo', receitaCom({}, { [ghp]: 'x' }), '--por', APROVOU), 3);
  assert.equal(cli('conexao', 'conecta', `Banco ${ghp}`, '--arquivo', receitaCom({}), '--por', APROVOU), 3);
  assert.equal(existsSync(p.conexoes), false);
  // O arquivo que não é JSON não é ecoado.
  const torto = join(mkdtempSync(join(tmpdir(), 'ronda-receita-')), 'torto.json');
  writeFileSync(torto, `{ "le": "${sk}", `);
  assert.equal(cli('conexao', 'conecta', 'Banco gerenciado', '--arquivo', torto, '--por', APROVOU), 2);

  assert.equal(cli('conexao', 'conecta', 'Banco gerenciado', '--arquivo', receitaCom({}), '--por', APROVOU), 0);
  const achado = p.achado('tabela consultas', 'consultas', 'Um paciente lê a consulta de outro paciente');

  // 2. A leitura: o motivo do que não deu para ler, a origem do achado, um campo a mais e o nome de um campo.
  const leitura = (corpo: unknown) => p.arquivo('leitura.json', corpo);
  const base = leituraDoBanco(10);
  assert.equal(cli('conexao', 'grava', 'banco-gerenciado', '--arquivo', leitura({ ...base, sinais: { ...base.sinais, 'espaco-do-banco': { nao_deu: `o provedor recusou o token ${ghp}` } } })), 3);
  assert.equal(cli('conexao', 'grava', 'banco-gerenciado', '--arquivo', leitura({ ...base, achados: [{ achado, origem: `a chave ${sk} lê a tabela inteira` }] })), 3);
  assert.equal(cli('conexao', 'grava', 'banco-gerenciado', '--arquivo', leitura({ ...base, token: ghp })), 3);
  assert.equal(cli('conexao', 'grava', 'banco-gerenciado', '--arquivo', leitura({ ...base, [sk]: 1 })), 3);
  assert.equal(cli('conexao', 'grava', 'banco-gerenciado', '--arquivo', leitura({ ...base, sinais: { ...base.sinais, [ghp]: 3 } })), 3);
  assert.equal(cli('conexao', 'grava', 'banco-gerenciado', '--arquivo', leitura({ ...base, fonte: `o conector, com a senha=${senha}` })), 0);
  assert.equal(existsSync(p.sinais), true);

  // 3. A leitura que não deu certo, as sugestões e a desconexão.
  assert.equal(cli('conexao', 'nao-deu', 'banco-gerenciado', '--motivo', `o provedor recusou a chave ${sk}`), 3);
  assert.equal(cli('conexao', 'sugere', '--arquivo', p.arquivo('sugestoes.json', [{ nome: 'Hospedagem', pronta: false, falta: `falta a chave ${ghp} no ambiente` }])), 3);
  assert.equal(cli('conexao', 'sugere', '--arquivo', p.arquivo('sugestoes.json', [{ nome: 'Hospedagem', pronta: true, como: `o comando do provedor, com Bearer ${jwt}` }])), 3);
  assert.equal(cli('conexao', 'desconecta', `banco ${ghp}`), 3);
  assert.equal(cli('conexao'), 0);
  assert.equal(cli('conexao', 'receita', 'banco-gerenciado'), 0);

  // 4. O que ficou: nada em .ronda/, nada no painel (as três abas e a cópia), nada na saída.
  assert.equal(cli('situacao'), 0);
  limpo('.ronda', tudoDoRonda(p.ronda));
  const s = p.situacao();
  limpo('painel', paginaDaSituacao(s));
  for (const a of ABAS) limpo(`aba ${a.id}`, paginaDaSituacao(s, '', undefined, a.id));
  // E a fonte que trazia a senha ficou gravada com a máscara, não com o valor.
  assert.match(lerConexoes(p.conexoes)['banco-gerenciado']!.leitura!.fonte, /senha=<apagado>/);
});

test('a aba Conexões com zero, uma e várias conexões: um cartão por serviço, todos fechados; na linha da leitura, o nome, "lido há X" e até três números; aberta, segurança em cima e saúde embaixo', () => {
  const p = projeto();
  // Zero: a aba explica em duas linhas o que é uma conexão e mostra como descobrir o que dá para conectar.
  let s = p.situacao();
  let html = paginaDaSituacao(s);
  let aba = secao(html, 'conexoes');
  assert.ok(aba.includes(`<p class="explica">${INTRO_DAS_CONEXOES}</p>`) && aba.includes(`<p class="vazio">${NENHUMA_CONEXAO}`));
  assert.ok(aba.includes('“Ronda, conecte o banco de dados.”') && aba.includes(FRASES.sugestoes));
  assert.equal(vezes(aba, '<details class="svc'), 0);
  assert.deepEqual(rotulos(html), ['', '', '']);
  assert.doesNotMatch(html, /data-id="fora-do-normal"/);

  // Uma, conectada e ainda não lida. Sem "servico" na receita, o cartão leva o nome da conexão, e a leitura é "Sinais".
  p.conecta('Hospedagem', {
    le: 'o comando do provedor de hospedagem, já com a conta da pessoa',
    sinais: [sinal('publicacoes-com-falha', 'Publicações que falharam', 'saude', { ate: 0 }, 'na semana'), sinal('protecao-de-previa', 'Proteção das páginas de prévia', 'seguranca', { estados: ['ligado'] }), sinal('erros-do-servidor', 'Erros do servidor', 'saude', { ate: 1 }, '%')],
  });
  s = p.situacao();
  html = paginaDaSituacao(s);
  aba = secao(html, 'conexoes');
  assert.deepEqual(s.conexoes.conectadas.map((c) => [c.id, c.selo, c.numeros.length, c.servico, c.leitura]), [['hospedagem', 'nao-lida', 0, { id: 'hospedagem', nome: 'Hospedagem' }, 'Sinais']]);
  assert.deepEqual(cartoes(html), [['hospedagem', '1 ligada', 'st-nunca=Ainda não lida;', '', 'fechado']]);
  // Com um serviço ligado, a aba não explica mais o que é uma conexão: a tela já mostra.
  assert.ok(!aba.includes(INTRO_DAS_CONEXOES) && !aba.includes(NENHUMA_CONEXAO));
  let g = grupo(html, 'hospedagem');
  assert.match(g, /^<details class="lt" id="conexao-hospedagem" data-id="conexao:hospedagem">\s*<summary><span class="lt-cab"><span class="lt-nome">Sinais<\/span><span class="lt-sub">ainda não lida<\/span><\/span><\/summary>/);
  // A que ainda não foi lida: a linha e o selo já dizem; dentro, só quem aprovou a lista e as duas frases, numa linha discreta.
  assert.ok(!g.includes('Esta conexão ainda não foi lida') && !g.includes('Lida em'));
  assert.ok(g.includes('<p class="pequeno" data-id="pedidos:hospedagem">Para ler, peça <span class="frase">“Ronda, leia a conexão Hospedagem.”</span> · Para tirar esta conexão, peça <span class="frase">“Ronda, desconecte Hospedagem.”</span></p>'));
  assert.ok(g.includes(`Lista de sinais aprovada por ${APROVOU.replace(/"/g, '&quot;')} em 01/12/2026`));

  // Lida, tudo dentro do normal: o cartão e a linha vêm fechados, a linha com três números e "lido há X".
  p.le('hospedagem', { pode_escrever: true, sinais: { 'publicacoes-com-falha': 0, 'protecao-de-previa': 'ligado', 'erros-do-servidor': 0.4 } }, dia(8));
  s = p.situacao();
  html = paginaDaSituacao(s);
  assert.deepEqual(s.conexoes.conectadas.map((c) => [c.id, c.selo, c.dias, c.antiga]), [['hospedagem', 'normal', 2, false]]);
  assert.deepEqual(cartoes(html), [['hospedagem', '1 ligada', 'st-limpa=Dentro do normal;', '', 'fechado']]);
  g = grupo(html, 'hospedagem');
  assert.match(
    g,
    /^<details class="lt" id="conexao-hospedagem" data-id="conexao:hospedagem">\s*<summary><span class="lt-cab"><span class="lt-nome">Sinais<\/span><span class="lt-sub"><span title="08\/12\/2026 \d\d:\d\d">lido há 2 dias<\/span><\/span><\/span><span class="lt-nums na-tabela"><span class="lt-num"><b>0 na semana<\/b> <span>Publicações que falharam<\/span><\/span><span class="lt-num"><b>ligado<\/b> <span>Proteção das páginas de prévia<\/span><\/span><span class="lt-num"><b>0,4%<\/b> <span>Erros do servidor<\/span><\/span><\/span><\/summary>/,
  );
  // Aberta: "Segurança e abuso" em cima, "Saúde do sistema" embaixo, cada sinal com o valor e a faixa normal ao lado.
  const seguranca = g.indexOf('<div class="bloco" data-id="sinais:seguranca"><h4>Segurança e abuso</h4>');
  const saude = g.indexOf('<div class="bloco" data-id="sinais:saude"><h4>Saúde do sistema</h4>');
  assert.ok(seguranca > 0 && saude > seguranca);
  assert.ok(g.includes('<li class="sinal" id="sinal-hospedagem-erros-do-servidor" data-id="sinal:hospedagem:erros-do-servidor"><span class="s-nome">Erros do servidor</span><span class="s-dados"><b class="s-valor">0,4%</b><span class="s-faixa">normal: até 1%</span></span></li>'));
  assert.ok(g.includes('<li class="sinal" id="sinal-hospedagem-protecao-de-previa" data-id="sinal:hospedagem:protecao-de-previa"><span class="s-nome">Proteção das páginas de prévia</span><span class="s-dados"><b class="s-valor">ligado</b><span class="s-faixa">normal: ligado</span></span></li>'));
  // Cada número aparece uma vez: os da linha são os sinais da tabela, e somem quando a linha abre (é o CSS que tira).
  assert.ok(html.includes('details.lt[open] > summary .lt-nums.na-tabela { display:none; }'));
  // O que leu também escreve no provedor: o painel diz que só as leituras foram usadas.
  assert.ok(g.includes('o Ronda usou só as leituras e não alterou nada no ar'));
  assert.doesNotMatch(g, /st-vulneravel|st-aviso|class="resolver"|class="sinal fora"|e-vuln|e-fora/);
  assert.ok(!secao(html, 'conexoes').includes('Leitura antiga é a que tem') && !secao(html, 'conexoes').includes(FORA_DO_NORMAL_NAO_E_VULNERABILIDADE));
  assert.deepEqual(rotulos(html), ['', '', '']);
  assert.doesNotMatch(html, /data-id="fora-do-normal"/);

  // A leitura antiga: sete dias ou mais. O selo do cartão muda, e os números continuam lá, com a data deles.
  s = p.situacao(dia(8 + DIAS_DA_LEITURA - 1));
  assert.deepEqual([s.conexoes.conectadas[0]!.selo, s.conexoes.conectadas[0]!.dias], ['normal', 6]);
  s = p.situacao(dia(8 + DIAS_DA_LEITURA));
  assert.deepEqual([s.conexoes.conectadas[0]!.selo, s.conexoes.conectadas[0]!.dias, s.conexoes.conectadas[0]!.antiga], ['antiga', 7, true]);
  assert.deepEqual(cartoes(paginaDaSituacao(s)), [['hospedagem', '1 ligada · leitura de 7 dias atrás', 'st-nunca=Leitura antiga;', '', 'fechado']]);
  g = grupo(paginaDaSituacao(s), 'hospedagem');
  assert.match(g, /<span class="lt-sub"><span title="08\/12\/2026 \d\d:\d\d">lido há 7 dias<\/span> · leitura antiga<\/span><\/span><span class="lt-nums na-tabela">/);
  // O selo diz "Leitura antiga" e a frase diz de quando ela é: a aba não explica o que é uma leitura antiga.
  assert.ok(!secao(paginaDaSituacao(s), 'conexoes').includes('Leitura antiga é a que tem'));
  assert.ok(g.includes('<p class="pequeno" data-id="pedidos:hospedagem">Para ler de novo, peça <span class="frase">“Ronda, leia a conexão Hospedagem.”</span>'));
  assert.deepEqual(conexoesAFazer(situacaoDasConexoes(lerConexoes(p.conexoes), dia(8 + DIAS_DA_LEITURA))).filter((c) => !c.def.conhecida).map((c) => c.aFazer), ['ler-de-novo']);

  // Várias: uma com vulnerabilidade, uma com sinal fora do normal, uma normal. A que pede atenção vem primeiro.
  p.conecta('Banco gerenciado', receitaDoBanco());
  p.conecta('Proteção na borda', {
    le: 'o conector do provedor desta sessão, só as leituras',
    sinais: [sinal('pedidos-bloqueados', 'Pedidos bloqueados', 'seguranca', { historico: 'sobe' }, 'por dia'), sinal('protecao-contra-robos', 'Proteção contra robôs', 'seguranca', { estados: ['ligado'] }), sinal('certificado', 'Dias até o certificado vencer', 'saude', { desde: 15 }, 'dias')],
  });
  const borda = (bloqueados: number) => ({ pode_escrever: false, sinais: { 'pedidos-bloqueados': bloqueados, 'protecao-contra-robos': 'ligado', certificado: 60 } });
  [40, 44, 38, 42, 41].forEach((n, i) => p.le('protecao-na-borda', borda(n), dia(i + 4)));
  p.le('protecao-na-borda', borda(480), dia(9));
  [10, 12, 11, 13, 12].forEach((n, i) => p.le('banco-gerenciado', leituraDoBanco(n), dia(i + 4)));
  // A proteção por linha apareceu desligada. A sessão investigou, registrou o achado com a prova e o citou na leitura.
  const achado = p.achado('tabela consultas', 'consultas', 'Um paciente lê a consulta de outro paciente', 'critico');
  p.le('banco-gerenciado', { ...leituraDoBanco(11, 'desligado'), achados: [{ achado, origem: 'a proteção por linha da tabela de consultas está desligada no provedor', sinal: 'protecao-por-linha' }] }, dia(9));
  p.le('hospedagem', { pode_escrever: false, sinais: { 'publicacoes-com-falha': 0, 'protecao-de-previa': 'ligado', 'erros-do-servidor': 0.4 } }, dia(9));

  s = p.situacao();
  html = paginaDaSituacao(s);
  aba = secao(html, 'conexoes');
  assert.deepEqual(s.conexoes.conectadas.map((c) => [c.id, c.selo, c.abertas, c.foraDoNormal]), [['banco-gerenciado', 'vulnerabilidades', 1, 1], ['protecao-na-borda', 'fora', 0, 1], ['hospedagem', 'normal', 0, 0]]);
  // A ordem dos cartões: com vulnerabilidade aberta, depois com sinal fora do normal, depois o normal. Um selo em cada.
  assert.deepEqual(cartoes(html), [
    ['banco-gerenciado', '1 ligada · 1 sinal fora do normal', 'st-vulneravel=Vulnerabilidade crítica;', '', 'fechado'],
    ['protecao-na-borda', '1 ligada', 'st-aviso=Fora do normal;', '', 'fechado'],
    ['hospedagem', '1 ligada', 'st-limpa=Dentro do normal;', '', 'fechado'],
  ]);
  // Tudo vem fechado, também o cartão com vulnerabilidade e a linha da leitura dela.
  assert.equal(vezes(aba, '<details class="svc'), 3);
  assert.doesNotMatch(aba, /<details class="(svc|lt)[^>]* open/);

  // A leitura com vulnerabilidade: o número fora do normal em destaque na linha; o cartão completo e a frase da
  // correção ficam no topo do serviço, no mesmo bloco de uma área da aba Painel.
  g = grupo(html, 'banco-gerenciado');
  assert.match(
    g,
    /<summary><span class="lt-cab"><span class="lt-nome">Sinais<\/span><span class="lt-sub"><span title="09\/12\/2026 \d\d:\d\d">lido há 1 dia<\/span> · <span class="e-fora">1 fora do normal<\/span><\/span><\/span><span class="lt-nums na-tabela"><span class="lt-num fora"><b>desligado<\/b> <span>Proteção por linha nas tabelas<\/span><\/span><span class="lt-num"><b>11 por dia<\/b> <span>Tentativas de entrada recusadas<\/span><\/span><span class="lt-num"><b>62%<\/b> <span>Espaço usado do banco<\/span><\/span><\/span><\/summary>/,
  );
  assert.ok(g.includes('<li class="sinal fora" id="sinal-banco-gerenciado-protecao-por-linha" data-id="sinal:banco-gerenciado:protecao-por-linha"><span class="s-nome">Proteção por linha nas tabelas</span><span class="s-dados"><b class="s-valor">desligado</b><span class="s-faixa">normal: ligado · <span class="s-estado">diferente do esperado</span></span></span></li>'));
  const topo = topoDoServico(html, 'banco-gerenciado');
  assert.match(topo, /^<div class="area-corpo svc-corpo">\s*<h3>Vulnerabilidades \(1\)<\/h3><p class="pequeno">1 confirmada pelo código<\/p><details class="item" id="achado-/);
  assert.ok(topo.includes(`id="achado-${achado}"`) && topo.includes('Um paciente lê a consulta de outro paciente') && !g.includes('id="achado-'));
  assert.ok(topo.includes(`<div data-id="veio-de:${achado}"><div class="rotulo">Veio de: Banco gerenciado</div><div>A fonte apontou: a proteção por linha da tabela de consultas está desligada no provedor</div></div>`));
  assert.ok(topo.includes(`“Ronda, corrija a vulnerabilidade ${achado} (Um paciente lê a consulta de outro paciente).”`));
  assert.ok(topo.trimEnd().endsWith('<div class="pedido"><b>Peça ao Claude Code</b> <span class="frase">“Ronda, corrija as vulnerabilidades que vieram da conexão Banco gerenciado.”</span></div>'));
  assert.doesNotMatch(aba, /que veio daqui|O que a fonte disse|class="resolver"|Para corrigir, peça/);
  // O cartão está uma vez só na página; na área dela, na aba Painel, fica uma linha que leva até ele.
  assert.equal(vezes(html, `id="achado-${achado}"`), 1);
  assert.ok(secao(html, 'painel').includes(`href="#achado-${achado}"`));

  // A que tem um sinal fora do normal, pelo histórico: o número em destaque e a faixa que o código calculou.
  g = grupo(html, 'protecao-na-borda');
  assert.match(g, /<span class="lt-sub"><span title="[^"]+">lido há 1 dia<\/span> · <span class="e-fora">1 fora do normal<\/span><\/span><\/span><span class="lt-nums na-tabela"><span class="lt-num fora"><b>480 por dia<\/b> <span>Pedidos bloqueados<\/span><\/span>/);
  assert.ok(g.includes('<li class="sinal fora" id="sinal-protecao-na-borda-pedidos-bloqueados" data-id="sinal:protecao-na-borda:pedidos-bloqueados"><span class="s-nome">Pedidos bloqueados</span><span class="s-dados"><b class="s-valor">480 por dia</b><span class="s-faixa">normal: até 82 por dia, pelas últimas leituras · <span class="s-estado">acima do normal</span></span></span></li>'));
  assert.doesNotMatch(g, /e-vuln|class="resolver"|id="achado-/);
  // A normal continua sem nada pintado.
  assert.doesNotMatch(cartao(html, 'hospedagem'), /st-vulneravel|st-aviso|class="sinal fora"|e-vuln|e-fora/);
  // Com algo fora do normal, o pé da aba diz que isso é aviso, não vulnerabilidade.
  assert.ok(aba.includes(`<p class="pequeno cx-nota">${FORA_DO_NORMAL_NAO_E_VULNERABILIDADE}</p>`));

  // A faixa do topo da aba Painel: só os sinais fora do normal, de segurança ou de saúde, cada um com o link que leva
  // à linha dele, dentro do cartão do serviço certo.
  const painel = secao(html, 'painel');
  const faixa = painel.slice(painel.indexOf('data-id="fora-do-normal"'), painel.indexOf('</div>', painel.indexOf('data-id="fora-do-normal"')));
  assert.match(faixa, /<b>Fora do normal \(2\)<\/b>/);
  assert.deepEqual([...faixa.matchAll(/<a href="#(sinal-[a-z-]+)" data-id="fora:([a-z-]+):([a-z-]+)"><b>(.*?)<\/b> <span>(.*?)<\/span>/g)].map((m) => m.slice(1)), [
    ['sinal-banco-gerenciado-protecao-por-linha', 'banco-gerenciado', 'protecao-por-linha', 'Proteção por linha nas tabelas: desligado', 'normal: ligado · segurança e abuso · Banco gerenciado'],
    ['sinal-protecao-na-borda-pedidos-bloqueados', 'protecao-na-borda', 'pedidos-bloqueados', 'Pedidos bloqueados: 480 por dia', 'normal: até 82 por dia, pelas últimas leituras · segurança e abuso · Proteção na borda'],
  ]);
  assert.deepEqual(s.conexoes.foraDoNormal.map((x) => x.servico.id), ['banco-gerenciado', 'protecao-na-borda']);
  assert.ok(cartao(html, 'banco-gerenciado').includes('id="sinal-banco-gerenciado-protecao-por-linha"') && cartao(html, 'protecao-na-borda').includes('id="sinal-protecao-na-borda-pedidos-bloqueados"'));
  assert.ok(faixa.includes(FORA_DO_NORMAL_NAO_E_VULNERABILIDADE));
  // A faixa fica no topo da aba, antes das áreas; e não está na aba Conexões nem na das fechadas.
  assert.ok(painel.indexOf('data-id="fora-do-normal"') < painel.indexOf('class="area'));
  assert.equal(vezes(html, 'data-id="fora-do-normal"'), 1);
  // No arquivo da aba Painel, o link da faixa leva ao cartão do serviço no arquivo da aba Conexões.
  const arquivoDoPainel = paginaDaSituacao(s, '', undefined, 'painel');
  assert.ok(arquivoDoPainel.includes('<a href="situacao-conexoes.html#sinal-protecao-na-borda-pedidos-bloqueados" data-id="fora:protecao-na-borda:pedidos-bloqueados">'));
  assert.ok(cartao(paginaDaSituacao(s, '', undefined, 'conexoes'), 'protecao-na-borda').includes('id="sinal-protecao-na-borda-pedidos-bloqueados"'));

  // O rótulo da aba Conexões conta o que pede atenção: as vulnerabilidades em aberto e os sinais fora do normal.
  assert.deepEqual(rotulos(html), ['', '1 aberta · crítica · 2 fora do normal', '']);
  assert.match(painel, /data-id="resumo:conexoes"><b>Conexões<\/b><span>1 vulnerabilidade em aberto \(crítica\): o conserto é pedido de lá · 2 sinais fora do normal · 3 conectadas<\/span>/);
  // O sinal fora do normal não entra no placar das vulnerabilidades, nem derruba a nota de uma área.
  assert.equal(s.numeros.vulnerabilidades, 1);

  // Nada fora do normal: a faixa some e o rótulo fica só com a vulnerabilidade.
  p.le('protecao-na-borda', borda(43), dia(10));
  p.le('banco-gerenciado', { ...leituraDoBanco(11), achados: [{ achado, origem: 'a proteção por linha da tabela de consultas estava desligada no provedor', sinal: 'protecao-por-linha' }] }, dia(10));
  s = p.situacao();
  html = paginaDaSituacao(s);
  assert.equal(s.conexoes.foraDoNormal.length, 0);
  assert.doesNotMatch(html, /data-id="fora-do-normal"|class="sinal fora"|class="lt-num fora"|class="e-fora"/);
  assert.ok(!secao(html, 'conexoes').includes(FORA_DO_NORMAL_NAO_E_VULNERABILIDADE));
  assert.deepEqual(cartoes(html).map((c) => [c[0], c[1]]), [['banco-gerenciado', '1 ligada'], ['hospedagem', '1 ligada'], ['protecao-na-borda', '1 ligada']]);
  assert.deepEqual(rotulos(html), ['', '1 aberta · crítica', '']);
});

test('os tetos do painel: oito sinais à vista por conexão e o resto atrás de "ver todos"; o que está fora do normal nunca fica escondido', () => {
  const p = projeto();
  const dez = { le: 'o conector do provedor, só as leituras', sinais: Array.from({ length: 10 }, (_, i) => sinal(`sinal-${i + 1}`, `Sinal ${i + 1}`, i < 5 ? 'seguranca' : 'saude', { ate: 100 })) };
  p.conecta('Painel grande', dez);
  const valores = (decimo: number) => ({ pode_escrever: false, sinais: Object.fromEntries(dez.sinais.map((s, i) => [s.id, i === 9 ? decimo : i + 1])) });
  p.le('painel-grande', valores(10));
  let g = grupo(paginaDaSituacao(p.situacao()), 'painel-grande');
  assert.equal(SINAIS_A_VISTA, 8);
  const [aVista, resto] = g.split('<details class="tecnico ver-todos" data-id="ver-todos:painel-grande">') as [string, string];
  assert.equal(vezes(aVista, '<li class="sinal'), 8);
  assert.match(resto, /^<summary>Ver todos os 10 sinais \(mais 2\)<\/summary>/);
  assert.equal(vezes(resto.slice(0, resto.indexOf('</details>')), '<li class="sinal'), 2);
  assert.ok(resto.includes('data-id="sinal:painel-grande:sinal-9"') && resto.includes('data-id="sinal:painel-grande:sinal-10"') && !aVista.includes('data-id="sinal:painel-grande:sinal-9"'));
  // Na linha da leitura, fechada, só três números.
  assert.equal(vezes(cabecalho(g), 'class="lt-num"'), 3);

  // O décimo sai do normal: ele passa para a frente, e quem vai para trás é um dos normais.
  p.le('painel-grande', valores(500), dia(11));
  g = grupo(paginaDaSituacao(p.situacao(dia(11))), 'painel-grande');
  const [frente, atras] = g.split('<details class="tecnico ver-todos" data-id="ver-todos:painel-grande">') as [string, string];
  assert.ok(frente.includes('<li class="sinal fora" id="sinal-painel-grande-sinal-10" data-id="sinal:painel-grande:sinal-10">') && !atras.includes('data-id="sinal:painel-grande:sinal-10"'));
  assert.equal(vezes(frente, '<li class="sinal'), 8);
  assert.ok(atras.includes('data-id="sinal:painel-grande:sinal-8"') && atras.includes('data-id="sinal:painel-grande:sinal-9"'));
  assert.match(frente, /<span class="e-fora">1 fora do normal<\/span><\/span><\/span><span class="lt-nums na-tabela"><span class="lt-num fora"><b>500<\/b> <span>Sinal 10<\/span><\/span>/);
  // Com oito ou menos, não há "ver todos".
  p.conecta('Painel pequeno', { ...dez, sinais: dez.sinais.slice(0, 8) });
  assert.doesNotMatch(grupo(paginaDaSituacao(p.situacao(dia(11))), 'painel-pequeno'), /ver-todos/);
});

test('as sugestões: quem as grava é a sessão; pronta é só a que ela conseguiu ler, a outra diz o que falta; a que virou conexão sai da lista', () => {
  const p = projeto();
  const lista = [
    { nome: 'Hospedagem', pronta: true, como: 'o comando do provedor de hospedagem já está com a conta da pessoa', pedido: 'Ronda, conecte a hospedagem.' },
    { nome: 'Proteção na borda', pronta: false, falta: 'esta sessão não tem um conector do provedor nem o comando dele instalado' },
    { nome: 'Banco gerenciado', pronta: true, como: 'o conector do provedor desta sessão respondeu a uma leitura de teste' },
  ];
  // A forma: pronta pede "como" (com o que leu); a que não está pronta pede "falta"; e há teto.
  const com = (i: number, mudanca: Record<string, unknown>) => lista.map((x, j) => (j === i ? { ...x, ...mudanca } : x));
  assert.throws(() => gravarSugestoes(p.conexoes, p.travas, com(0, { como: '' }), agora), /a sugestão pronta diz com o que a leitura de teste foi feita.+Sem ter conseguido ler, ela não é pronta/s);
  assert.throws(() => gravarSugestoes(p.conexoes, p.travas, com(1, { falta: undefined }), agora), /diz o que falta para ler/);
  assert.throws(() => gravarSugestoes(p.conexoes, p.travas, com(1, { pronta: 'sim' }), agora), /falta "pronta" \(true ou false\)/);
  assert.throws(() => gravarSugestoes(p.conexoes, p.travas, com(2, { nome: 'hospedagem' }), agora), /está repetida/);
  assert.throws(() => gravarSugestoes(p.conexoes, p.travas, com(0, { pedido: 'conecte isso' }), agora), /"pedido" é a frase da pessoa/);
  assert.throws(() => gravarSugestoes(p.conexoes, p.travas, com(0, { url: 'x' }), agora), /tem um campo que não é da sugestão/);
  assert.throws(() => gravarSugestoes(p.conexoes, p.travas, Array.from({ length: TETO_DE_SUGESTOES + 1 }, (_, i) => ({ nome: `Serviço ${i}`, pronta: false, falta: 'um jeito de ler' })), agora), /são 9 sugestões, e o Ronda guarda até 8/);
  assert.equal(existsSync(p.conexoes), false);

  assert.equal(p.cli('conexao', 'sugere', '--arquivo', p.arquivo('sugestoes.json', lista)), 0, p.erros.join('\n'));
  assert.match(p.saida.join('\n'), /3 sugestões gravadas: Hospedagem \(pronta\), Proteção na borda \(falta algo para ler\), Banco gerenciado \(pronta\)/);
  assert.deepEqual(lerSugestoes(p.conexoes).map((s) => s.pedido), ['Ronda, conecte a hospedagem.', 'Ronda, conecte Proteção na borda.', 'Ronda, conecte Banco gerenciado.']);

  // Projeto sem conexão: a aba explica o que é uma conexão e mostra, em "Dá para conectar", um cartão por serviço, mais
  // leve, as prontas primeiro. Cada um com o selo "Falta ligar" e, dentro, o que falta e a frase para pedir.
  let s = p.situacao();
  assert.deepEqual(s.conexoes.sugestoes.map((x) => [x.nome, x.pronta]), [['Hospedagem', true], ['Banco gerenciado', true], ['Proteção na borda', false]]);
  let html = paginaDaSituacao(s);
  let aba = secao(html, 'conexoes');
  assert.ok(aba.includes(`<p class="vazio">${NENHUMA_CONEXAO}`) && aba.includes(`<h3>${TITULO_DO_QUE_DA_PARA_CONECTAR}</h3>`));
  assert.deepEqual(cartoes(html), [
    ['hospedagem', 'dá para conectar agora', 'st-falta=Falta ligar;', 'leve', 'fechado'],
    ['banco-gerenciado', 'dá para conectar agora', 'st-falta=Falta ligar;', 'leve', 'fechado'],
    ['protecao-na-borda', '', 'st-falta=Falta ligar;', 'leve', 'fechado'],
  ]);
  assert.ok(aba.indexOf('data-id="sugestoes"') < aba.indexOf('id="servico-hospedagem"'));
  assert.ok(cartao(html, 'hospedagem').includes('<div class="svc-bloco" data-id="falta-ligar:hospedagem"><ul class="faltas"><li class="ft so" data-id="falta:hospedagem"><div class="ft-corpo"><span class="ft-oque">o comando do provedor de hospedagem já está com a conta da pessoa</span><div class="pedido leve"><b>Para conectar, peça</b> <span class="frase">“Ronda, conecte a hospedagem.”</span></div></div></li></ul></div>'));
  assert.ok(cartao(html, 'protecao-na-borda').includes('<li class="ft so" data-id="falta:protecao-na-borda"><div class="ft-corpo"><span class="ft-oque">esta sessão não tem um conector do provedor nem o comando dele instalado</span><div class="pedido leve"><b>Feito isso, peça</b> <span class="frase">“Ronda, conecte Proteção na borda.”</span></div></div></li>'));
  assert.doesNotMatch(aba, /data-id="ligado:/);
  assert.match(secao(html, 'painel'), /data-id="resumo:conexoes"><b>Conexões<\/b><span>Nenhuma conexão ainda\. · 3 sugestões do que conectar<\/span>/);
  // Sugestão não é defeito: nada pintado de vermelho, e nenhum número no rótulo da aba.
  assert.doesNotMatch(aba, /st-vulneravel|st-aviso/);
  assert.deepEqual(rotulos(html), ['', '', '']);

  // A que virou conexão sai das sugestões: o cartão dela sobe para a lista dos ligados, antes de "Dá para conectar".
  p.conecta('Hospedagem', { le: 'o comando do provedor de hospedagem, já com a conta da pessoa', sinais: [sinal('erros-do-servidor', 'Erros do servidor', 'saude', { ate: 1 }, '%')] });
  s = p.situacao();
  assert.deepEqual(s.conexoes.sugestoes.map((x) => x.nome), ['Banco gerenciado', 'Proteção na borda']);
  html = paginaDaSituacao(s);
  aba = secao(html, 'conexoes');
  assert.deepEqual(cartoes(html).map((c) => [c[0], c[3]]), [['hospedagem', ''], ['banco-gerenciado', 'leve'], ['protecao-na-borda', 'leve']]);
  assert.ok(aba.indexOf('data-id="sugestoes"') > aba.indexOf('data-id="conexao:hospedagem"'));
  assert.equal(vezes(aba, 'id="servico-hospedagem"'), 1);
  assert.match(secao(html, 'painel'), /1 conectada · 1 pronta para conectar/);
  // A lista nova substitui a anterior; a vazia apaga, e a aba volta a mostrar só a frase para descobrir.
  assert.equal(p.cli('conexao', 'sugere', '--arquivo', p.arquivo('sugestoes.json', [])), 0);
  assert.deepEqual(lerSugestoes(p.conexoes), []);
  html = paginaDaSituacao(p.situacao());
  assert.ok(!secao(html, 'conexoes').includes(TITULO_DO_QUE_DA_PARA_CONECTAR) && secao(html, 'conexoes').includes(FRASES.sugestoes));
});

test('a leitura que não deu certo fica dita com o motivo, sem número inventado; e desconectar tira a conexão sem apagar o achado', () => {
  const p = projeto();
  p.conecta('Banco gerenciado', receitaDoBanco());
  // Antes de qualquer leitura: fica o motivo, e nenhum valor.
  assert.equal(p.cli('conexao', 'nao-deu', 'banco-gerenciado'), 2);
  assert.equal(p.cli('conexao', 'nao-deu', 'banco-gerenciado', '--motivo', 'o conector do provedor não respondeu nesta sessão'), 0, p.erros.join('\n'));
  assert.match(p.saida.join('\n'), /Não deu para ler Banco gerenciado: o conector do provedor não respondeu nesta sessão .+Nenhum número foi inventado\./);
  assert.equal(existsSync(p.sinais), false);
  let s = p.situacao(new Date());
  assert.deepEqual([s.conexoes.conectadas[0]!.selo, s.conexoes.conectadas[0]!.sinais.every((x) => x.situacao === 'sem-leitura'), s.conexoes.conectadas[0]!.numeros], ['nao-leu', true, []]);
  let g = grupo(paginaDaSituacao(s), 'banco-gerenciado');
  assert.deepEqual(cartoes(paginaDaSituacao(s)), [['banco-gerenciado', '1 ligada', 'st-nunca=Não deu para ler;', '', 'fechado']]);
  assert.match(g, /<summary><span class="lt-cab"><span class="lt-nome">Sinais<\/span><span class="lt-sub">a última leitura não deu certo<\/span><\/span><\/summary>/);
  assert.match(g, /<p class="lt-nota" data-id="falha:banco-gerenciado">A última tentativa de leitura, em \d\d\/\d\d\/\d{4}, não deu certo: o conector do provedor não respondeu nesta sessão\.<\/p>/);
  // A inspeção não tenta de novo sozinha logo em seguida.
  assert.deepEqual(conexoesAFazer(situacaoDasConexoes(lerConexoes(p.conexoes), new Date())).filter((c) => !c.def.conhecida), []);

  // Com uma leitura anterior: os números dela continuam, com a data deles, e o aviso diz de quando são.
  const achado = p.achado('tabela consultas', 'consultas', 'Um paciente lê a consulta de outro paciente');
  p.le('banco-gerenciado', { ...leituraDoBanco(10), achados: [{ achado, origem: 'a regra de acesso da tabela de consultas deixa qualquer conta ler tudo' }] }, dia(5));
  assert.equal(lerConexoes(p.conexoes)['banco-gerenciado']!.falha, undefined);
  registrarFalha(p.conexoes, p.travas, 'banco-gerenciado', 'a conta desta sessão perdeu o acesso ao provedor', dia(9));
  s = p.situacao();
  assert.deepEqual([s.conexoes.conectadas[0]!.selo, s.conexoes.conectadas[0]!.abertas, s.conexoes.conectadas[0]!.numeros.map((n) => n.valor)], ['vulnerabilidades', 1, ['10 por dia', 'ligado', '62%']]);
  g = grupo(paginaDaSituacao(s), 'banco-gerenciado');
  assert.ok(g.includes('A última tentativa de leitura, em 09/12/2026, não deu certo: a conta desta sessão perdeu o acesso ao provedor. Os números são da leitura anterior, de 05/12/2026.'));
  assert.deepEqual(lerSinais(p.sinais)['banco-gerenciado']!['espaco-do-banco'], [{ em: dia(5).toISOString(), valor: 62 }]);
  // Só a conexão conectada registra a leitura que não deu certo.
  assert.throws(() => registrarFalha(p.conexoes, p.travas, 'provedor', 'sem acesso', agora), /não está conectada/);
  assert.throws(() => registrarFalha(p.conexoes, p.travas, 'banco-gerenciado', ' ', agora), /diga por que não deu para ler/);

  // "Ronda, desconecte o banco gerenciado": sai a conexão, a receita e o histórico; o achado continua, na área dele.
  assert.equal(p.cli('conexao', 'desconecta', 'Banco', 'gerenciado'), 0, p.erros.join('\n'));
  assert.match(p.saida.join('\n'), new RegExp(`Desconectada: Banco gerenciado \\(banco-gerenciado\\)\\. A receita e as leituras dos sinais dela saíram\\.\\n1 achado veio dela \\(${achado}\\) e continua no registro: nada foi apagado\\.`));
  assert.deepEqual(lerConexoes(p.conexoes), {});
  assert.deepEqual(lerSinais(p.sinais), {});
  assert.deepEqual(loadFindingStates(p.files.findings).map((f) => [f.id, f.status]), [[achado, 'aberto']]);
  s = p.situacao();
  const html = paginaDaSituacao(s);
  assert.equal(s.numeros.vulnerabilidades, 1);
  assert.ok(secao(html, 'painel').includes(`id="achado-${achado}"`) && !secao(html, 'conexoes').includes(`id="achado-${achado}"`));
  assert.ok(secao(html, 'conexoes').includes(NENHUMA_CONEXAO));
  assert.equal(p.cli('conexao', 'desconecta', 'banco-gerenciado'), 3);
  assert.throws(() => desconectar(p.conexoes, p.travas, 'banco-gerenciado', agora), /não achei essa conexão neste projeto/);
});

test('a parte que não deu para ver pode esperar uma conexão aberta do projeto, e só uma que existe', () => {
  const p = projeto();
  p.conecta('Banco gerenciado', receitaDoBanco());
  const cob = join(p.dados, 'cobertura.json');
  const olhada = (conexao: string) => [{ parte: 'tabela consultas', resultado: 'nao-deu-para-ver' as const, nota: 'a regra de acesso pode ter sido mudada no painel do provedor', conexao }];
  const recusa = registrarOlhadas(olhada('outro-servico'), partes, cob, { agora, conexoes: ['banco-gerenciado'] });
  assert.equal(recusa.length, 1);
  assert.match(recusa[0]!, /"nao-deu-para-ver" precisa da conexão que resolveria \("conexao": .+visao-de-fora, banco-gerenciado\)/);
  assert.equal(existsSync(cob), false);
  assert.deepEqual(registrarOlhadas(olhada('banco-gerenciado'), partes, cob, { agora, conexoes: ['banco-gerenciado'] }), []);
  const s = p.situacao();
  const html = paginaDaSituacao(s);
  // A conexão está conectada: o nome dela na parte é um link para a linha dela, dentro do cartão do serviço.
  assert.ok(secao(html, 'painel').includes('Resolve com a conexão <a href="#conexao-banco-gerenciado">“Banco gerenciado”</a>.'));
  assert.ok(cartao(html, 'banco-gerenciado').includes('<details class="lt" id="conexao-banco-gerenciado"'));
});

test('os três arquivos do painel com conexões e sinais: a mesma política de conteúdo, letra por letra, nenhum script, e a recarga de 300 segundos', () => {
  const p = projeto();
  p.conecta('Banco gerenciado', receitaDoBanco());
  [10, 12, 11, 13, 12].forEach((n, i) => p.le('banco-gerenciado', leituraDoBanco(n), dia(i + 4)));
  const achado = p.achado('tabela consultas', 'consultas', 'Um paciente lê a consulta de outro paciente', 'critico');
  p.le('banco-gerenciado', { ...leituraDoBanco(70, 'desligado', 91), achados: [{ achado, origem: 'a proteção por linha da tabela de consultas está desligada no provedor', sinal: 'protecao-por-linha' }] }, dia(9));
  gravarSugestoes(p.conexoes, p.travas, [{ nome: 'Hospedagem', pronta: true, como: 'o comando do provedor já está com a conta da pessoa' }], agora);
  const pasta = abrirPasta(p.raiz);
  const s = gravarPainel(pasta, { semGit: true, agora });
  assert.equal(s.conexoes.foraDoNormal.length, 3);
  assert.equal(CSP_DA_FOTO, "default-src 'none'; style-src 'unsafe-inline'; script-src 'none'; img-src data:");
  const arquivos = { painel: 'situacao.html', conexoes: 'situacao-conexoes.html', fechadas: 'situacao-fechadas.html' } as const;
  for (const a of ABAS) {
    const arquivo = arquivoDaAba(pasta.dadosDir, a.id);
    assert.ok(arquivo.endsWith(arquivos[a.id]), a.id);
    const html = readFileSync(arquivo, 'utf8');
    assert.equal(vezes(html, `<meta http-equiv="Content-Security-Policy" content="${CSP_DA_FOTO}">`), 1, a.id);
    assert.equal(vezes(html, 'Content-Security-Policy'), 1, a.id);
    assert.equal(vezes(html, `<meta http-equiv="refresh" content="300; url=${arquivos[a.id]}">`), 1, a.id);
    // Nenhum script: nem a etiqueta, nem um manipulador de evento, nem um endereço que roda código, nem nada de fora.
    assert.doesNotMatch(html, /<script|<\/script|javascript:|\son[a-z]+\s*=|<iframe|<object|<embed|<link\b|<form\b|<img\b|@import|url\(/i, a.id);
    assert.doesNotMatch(html, /https?:\/\//i, a.id);
    assert.match(html, /Atualizado em 10\/12\/2026/, a.id);
    // O cartão e a leitura abrem e fecham só com HTML (<details>), vêm fechados, e os mesmos dados estão nos três arquivos.
    assert.ok(html.includes('<details class="svc" id="servico-banco-gerenciado" data-id="servico:banco-gerenciado">') && html.includes('<details class="lt" id="conexao-banco-gerenciado" data-id="conexao:banco-gerenciado">'), a.id);
    // A logo é desenho dentro da página (SVG em linha), só enfeite: nada de imagem, de endereço nem de fonte de fora.
    assert.ok(html.includes('<span class="logo inicial" aria-hidden="true">B</span>') && html.includes('<span class="logo inicial" aria-hidden="true">H</span>'), a.id);
    assert.doesNotMatch(html, /xlink:|<use\b|<image\b|href="(?!#|situacao)/i, a.id);
    assert.ok(html.includes('data-id="fora-do-normal"') && html.includes('data-id="sugestoes"'), a.id);
  }
  // A cópia para enviar e o conteúdo do painel ao vivo trazem a mesma aba Conexões.
  const conexoesDe = (html: string) => secao(html, 'conexoes');
  const doArquivo = conexoesDe(readFileSync(arquivoDaAba(pasta.dadosDir, 'conexoes'), 'utf8'));
  assert.equal(conexoesDe(paginaDaSituacao(s)), doArquivo);
  assert.equal(conexoesDe(paginaDaSituacao(s, '', { script: '/painel.js' })), doArquivo);
});

// ---------------------------------------------------------------------------------------------------------
// O que a revisão independente da 1.20.0 achou, cada item com o seu teste.

test('a credencial escrita num comando ou numa frase recusa a receita; e-mail, endereço de rede e documento não entram no nome, no "le", no motivo nem na sugestão', () => {
  const p = projeto();
  const base = receitaDoBanco();
  const comoLer = (como_ler: string) => ({ ...base, sinais: [{ ...base.sinais[2]!, como_ler }] });
  // A credencial no "le" e no "como_ler", nas formas que um comando costuma ter.
  assert.throws(() => p.conecta('Banco', { ...base, le: "curl -H 'X-API-Key: 9f8e7d6c5b4a3210' na API do provedor" }), /"le" traz o que parece uma chave/);
  for (const texto of ['rodar redis-cli --pass S3nhaForte! info e contar as chaves', 'curl -u admin:S3nhaForte2026 na rota de saúde', 'mysql -pS3nhaForte2026 e contar as linhas', 'entrar com a senha do painel: S3nhaForte2026 e ler o uso'])
    assert.throws(() => p.conecta('Banco', comoLer(texto)), /"como_ler" traz o que parece uma chave/, texto);
  // A frase que só fala de senha ou de token, sem trazer nenhum, continua valendo.
  for (const texto of ['ler a política de senha do projeto e dizer o tamanho mínimo exigido', 'contar os tokens de acesso emitidos nas últimas 24 horas']) assert.equal(p.conecta('Banco', comoLer(texto)).id, 'banco', texto);
  // Quem e de onde não entram: nem no nome (que vira o id), nem no "le", nem no motivo, nem na sugestão.
  for (const nome of ['Conta joao.silva@empresa.example', 'Servidor 10.0.0.5', 'Painel 123.456.789-09']) assert.throws(() => p.conecta(nome, base), /o nome da conexão traz um e-mail, um endereço de rede ou um número de documento/, nome);
  assert.throws(() => p.conecta('Fila', { ...base, le: 'o psql apontado para 10.0.0.5' }), /"le" traz um e-mail, um endereço de rede/);
  for (const motivo of ['o servidor 10.1.2.3 não respondeu', 'o servidor 2001:db8::1 não respondeu', 'a conta de ana@clinica.example não tem acesso']) assert.throws(() => registrarFalha(p.conexoes, p.travas, 'banco', motivo, agora), /o motivo traz um e-mail, um endereço de rede/, motivo);
  assert.throws(() => gravarSugestoes(p.conexoes, p.travas, [{ nome: 'Fila', pronta: false, falta: 'o servidor 10.9.8.7 só aceita a conta de ana@clinica.example' }], agora), /"falta" traz um e-mail, um endereço de rede/);
  // O id de um sinal com cara de token, ou com nome reservado, não vira chave de arquivo; e a recusa não o repete.
  for (const id of ['0123456789abcdef0123456789abcdef', 'constructor']) assert.throws(() => p.conecta('Fila', { ...base, sinais: [{ ...base.sinais[2]!, id }] }), /esse "id" não pode ser usado/, id);
  assert.throws(
    () => p.le('banco', { pode_escrever: false, sinais: { 'espaco-do-banco': 60, '0123456789abcdef0123456789abcdef': 1 } }),
    (e: Error) => /tem um sinal que não está na receita aprovada\./.test(e.message) && !e.message.includes('0123456789abcdef'),
  );
  const tudo = tudoDoRonda(p.ronda);
  for (const proibido of ['S3nhaForte', '9f8e7d6c5b4a3210', '10.0.0.5', '10.1.2.3', '10.9.8.7', '2001:db8', 'joao.silva', 'clinica.example', '123.456.789', '0123456789abcdef']) assert.ok(!tudo.includes(proibido), proibido);
});

test('o número grande aparece inteiro no painel, e o valor que passou do limite por pouco não aparece arredondado para o limite', () => {
  const p = projeto();
  p.conecta('Banco', { le: 'o conector do provedor desta sessão, só as leituras', sinais: [sinal('espaco', 'Espaço usado do banco', 'saude', { ate: 20_000_000_000 }, 'bytes'), sinal('uso', 'Uso do plano', 'saude', { ate: 85 }, '%')] });
  p.le('banco', { pode_escrever: false, sinais: { espaco: 12_884_901_888, uso: 85.04 } });
  const g = grupo(paginaDaSituacao(p.situacao()), 'banco');
  assert.ok(g.includes('<b class="s-valor">12.884.901.888 bytes</b><span class="s-faixa">normal: até 20.000.000.000 bytes</span></span></li>'));
  assert.ok(!g.includes('apagado'));
  assert.ok(g.includes('<b class="s-valor">85,04%</b><span class="s-faixa">normal: até 85% · <span class="s-estado">acima do normal</span></span>'));
});

test('dois nomes não viram a mesma conexão, o nome do arquivo não passa por cima do nome do comando, e os comandos aceitam o nome com várias palavras', () => {
  const p = projeto();
  const r = receitaDoBanco();
  // O nome que passa do tamanho do id é recusado: cortado, ele viraria o id de outra conexão de nome parecido.
  assert.throws(() => p.conecta('Banco de dados gerenciado do ambiente de produção', r), /o nome da conexão é longo demais/);
  assert.throws(() => p.conecta('constructor', r), /esse nome não pode ser usado/);
  assert.throws(() => p.conecta('Supabase', { ...r, nome: 'Vercel' }), /é diferente do nome dito no comando/);
  assert.equal(existsSync(p.conexoes), false);
  p.conecta('Banco', r);
  p.conecta('Banco de filas', r);
  // "Banco de filas" é a segunda conexão, não a primeira palavra dela.
  assert.equal(p.cli('conexao', 'nao-deu', 'Banco', 'de', 'filas', '--motivo', 'o conector da fila não respondeu'), SAIDA.ok);
  assert.equal(p.cli('conexao', 'grava', 'Banco', 'de', 'filas', '--arquivo', p.arquivo('leitura.json', leituraDoBanco(12))), SAIDA.ok);
  const c = lerConexoes(p.conexoes);
  assert.equal(c['banco-de-filas']?.leitura?.tipo, 'sinais');
  assert.deepEqual([c.banco?.leitura, c.banco?.falha], [undefined, undefined]);
  assert.deepEqual(Object.keys(lerSinais(p.sinais)), ['banco-de-filas']);
  p.saida.length = 0;
  assert.equal(p.cli('conexao', 'receita', 'Banco', 'de', 'filas'), SAIDA.ok);
  assert.match(p.saida.join('\n'), /Receita de Banco de filas \(banco-de-filas\)/);
  // A palavra que todo objeto já tem não é conexão de ninguém.
  assert.equal(p.cli('conexao', 'receita', 'constructor'), SAIDA.uso);
});

test('a regra do histórico perto de zero e abaixo dele: o que costuma ser 1 e zera fica fora; o que vive perto de zero não tem limite para baixo', () => {
  const numeros = (...xs: number[]): LeituraDoSinal[] => xs.map((valor, i) => ({ em: dia(i + 1).toISOString(), valor }));
  const j = (historico: 'sobe' | 'desce' | 'muda', ...xs: number[]) => julgarSinal({ id: 'x', nome: 'X', tipo: 'saude', como_ler: 'a leitura', normal: { historico } }, numeros(...xs));
  // Uma cópia de segurança por dia que parou: o costume é 1, e o zero fica fora do normal.
  assert.deepEqual([j('desce', 1, 1, 1, 1, 0).porque, j('desce', 1, 1, 1, 1, 0).faixa], ['abaixo do normal', 'a partir de 0,5, pelas últimas leituras']);
  assert.equal(j('desce', 1, 1, 1, 1, 1).situacao, 'normal');
  assert.deepEqual([j('muda', 2, 2, 2, 2, 0).porque, j('muda', 2, 2, 2, 2, 1).situacao], ['abaixo do normal', 'normal']);
  // O que vive perto de zero não tem limite para baixo, e a página diz isso em vez de inventar uma faixa.
  assert.deepEqual([j('desce', 0, 0, 0, 0, 0).situacao, j('desce', 0, 0, 0, 0, 0).faixa], ['normal', 'sem limite para baixo, porque o costume é perto de zero']);
  assert.deepEqual([j('muda', 0, 0, 0, 0, 1).situacao, j('muda', 0, 0, 0, 0, 1).faixa, j('muda', 0, 0, 0, 0, 2).porque], ['normal', 'até 1, pelas últimas leituras', 'acima do normal']);
  assert.deepEqual(limitesDoHistorico([0.5, 0.5, 0.5, 0.5]), { tipico: 0.5, cima: 1.5 });
  // Abaixo de zero a conta é a mesma, pelo tamanho do valor típico: a faixa escrita é a que é julgada.
  assert.deepEqual(limitesDoHistorico([-10, -10, -10, -10]), { tipico: -10, cima: 0, baixo: -15 });
  assert.deepEqual([j('muda', -10, -10, -10, -10, -8).situacao, j('muda', -10, -10, -10, -10, -8).faixa, j('muda', -10, -10, -10, -10, -16).porque, j('muda', -10, -10, -10, -10, 1).porque], ['normal', 'de -15 a 0, pelas últimas leituras', 'abaixo do normal', 'acima do normal']);
});

test('uma leitura por dia: o "não deu para ler" não apaga o valor lido no mesmo dia, e o valor novo do dia fica no lugar dos dois', () => {
  const s: SinalDaReceita[] = [{ id: 'x', nome: 'X', tipo: 'saude', como_ler: 'a leitura', normal: { historico: 'sobe' } }];
  const hora = (h: number) => new Date(Date.UTC(2026, 11, 5, h)).toISOString();
  const ontem = { em: dia(4).toISOString(), valor: 6 };
  let h = juntarLeituras({ x: [ontem] }, s, { x: { em: hora(13), valor: 7 } });
  h = juntarLeituras(h, s, { x: { em: hora(15), nao_deu: 'o provedor não respondeu' } });
  assert.deepEqual(h.x, [ontem, { em: hora(13), valor: 7 }, { em: hora(15), nao_deu: 'o provedor não respondeu' }]);
  // O painel diz que não deu para ler, e o 7 continua na base de comparação.
  assert.equal(julgarSinal(s[0]!, h.x).situacao, 'nao-leu');
  h = juntarLeituras(h, s, { x: { em: hora(16), nao_deu: 'o provedor ainda não respondeu' } });
  assert.equal(h.x!.length, 3);
  h = juntarLeituras(h, s, { x: { em: hora(17), valor: 9 } });
  assert.deepEqual(h.x, [ontem, { em: hora(17), valor: 9 }]);
});

test('o arquivo das conexões mexido à mão não derruba o painel: a receita com um sinal fora do formato não se lê', () => {
  const p = projeto();
  p.conecta('Banco', receitaDoBanco());
  p.conecta('Hospedagem', receitaDoBanco());
  const a = JSON.parse(readFileSync(p.conexoes, 'utf8')) as { conexoes: Record<string, { receita: { sinais: Array<Record<string, unknown>> } }> };
  delete a.conexoes.banco!.receita.sinais[0]!.normal;
  // A palavra que todo objeto já tem, posta à mão como se fosse uma conexão.
  const reservada: string = 'constructor';
  a.conexoes[reservada] = a.conexoes.hospedagem!;
  writeFileSync(p.conexoes, JSON.stringify(a));
  assert.deepEqual(Object.keys(lerConexoes(p.conexoes)), ['hospedagem']);
  const s = p.situacao();
  assert.deepEqual(s.conexoes.conectadas.map((c) => c.id), ['hospedagem']);
  assert.ok(secao(paginaDaSituacao(s), 'conexoes').includes('id="conexao-hospedagem"'));
});

test('com mais sinais fora do normal do que cabem à vista, o "ver todos" já vem aberto; e a leitura não guarda mais achados do que o teto', () => {
  const p = projeto();
  const muitos = Array.from({ length: 10 }, (_, i) => sinal(`fila-${i}`, `Fila ${i} parada`, 'saude', { ate: 0 }));
  p.conecta('Filas', { le: 'o conector do provedor desta sessão, só as leituras', sinais: muitos });
  const todos = (valor: number) => Object.fromEntries(muitos.map((s) => [s.id, valor]));
  p.le('filas', { pode_escrever: false, sinais: todos(1) });
  assert.ok(grupo(paginaDaSituacao(p.situacao()), 'filas').includes('<details class="tecnico ver-todos" data-id="ver-todos:filas" open><summary>Ver todos os 10 sinais (mais 2)</summary>'));
  p.le('filas', { pode_escrever: false, sinais: { ...todos(1), 'fila-9': 0, 'fila-8': 0 } }, dia(11));
  assert.ok(grupo(paginaDaSituacao(p.situacao(dia(11))), 'filas').includes('<details class="tecnico ver-todos" data-id="ver-todos:filas"><summary>'));
  const f = p.achado('tabela consultas', 'consultas', 'Um paciente lê a consulta de outro paciente');
  assert.throws(() => p.le('filas', { pode_escrever: false, sinais: todos(0), achados: Array.from({ length: 501 }, () => ({ achado: f, origem: 'a fila parada mostrou a tabela sem proteção' })) }), /"achados" tem 501 itens, e uma leitura guarda até 500/);
});
