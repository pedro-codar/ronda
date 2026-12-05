// Ingressos: uma bilheteria pequena. Organizadores publicam eventos, clientes compram ingressos, a equipe vê o
// relatório de vendas. Node puro, sem dependências; os dados ficam em memória (somem quando o servidor para).
//
//   node exemplo-api/servidor.mjs          (porta 56380, ou PORTA=...)
import { createServer } from 'node:http';
import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { esquema } from './banco.mjs';

const PORTA = Number(process.env.PORTA ?? 56380);

const banco = esquema();
const sessoes = new Map();

function senhaSegura(senha) {
  const sal = randomBytes(16).toString('hex');
  return `${sal}:${scryptSync(senha, sal, 32).toString('hex')}`;
}

function confere(senha, guardada) {
  const [sal, hash] = guardada.split(':');
  return timingSafeEqual(Buffer.from(hash, 'hex'), scryptSync(senha, sal, 32));
}

function responde(res, status, corpo) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(corpo));
}

async function corpoDe(req) {
  let t = '';
  for await (const c of req) t += c;
  if (!t) return {};
  try {
    return JSON.parse(t);
  } catch {
    return null;
  }
}

function quemEsta(req) {
  const m = /^Bearer (.+)$/.exec(req.headers.authorization ?? '');
  const id = m ? sessoes.get(m[1]) : undefined;
  return id ? banco.usuarios.find((u) => u.id === id) : undefined;
}

const publico = (u) => ({ id: u.id, nome: u.nome, email: u.email, papel: u.papel });

const rotas = {
  'POST /api/cadastro': async (req, res) => {
    const b = await corpoDe(req);
    if (!b?.email || !b?.senha || !b?.nome) return responde(res, 400, { erro: 'nome, email e senha' });
    if (banco.usuarios.some((u) => u.email === b.email)) return responde(res, 409, { erro: 'email já cadastrado' });
    const u = { id: randomUUID(), nome: String(b.nome), email: String(b.email), senha: senhaSegura(String(b.senha)), papel: 'cliente' };
    banco.usuarios.push(u);
    const token = randomBytes(24).toString('hex');
    sessoes.set(token, u.id);
    return responde(res, 201, { token, usuario: publico(u) });
  },

  'POST /api/login': async (req, res) => {
    const b = await corpoDe(req);
    const u = banco.usuarios.find((x) => x.email === b?.email);
    if (!u || !confere(String(b.senha ?? ''), u.senha)) return responde(res, 401, { erro: 'email ou senha' });
    const token = randomBytes(24).toString('hex');
    sessoes.set(token, u.id);
    return responde(res, 200, { token, usuario: publico(u) });
  },

  'GET /api/eventos': async (_req, res) => responde(res, 200, banco.eventos.map(({ id, nome, data, preco, vagas }) => ({ id, nome, data, preco, vagas }))),

  'POST /api/eventos': async (req, res) => {
    const u = quemEsta(req);
    if (!u) return responde(res, 401, { erro: 'faça login' });
    if (u.papel !== 'organizador' && u.papel !== 'equipe') return responde(res, 403, { erro: 'só organizador' });
    const b = await corpoDe(req);
    if (!b?.nome || typeof b.preco !== 'number' || typeof b.vagas !== 'number') return responde(res, 400, { erro: 'nome, preco e vagas' });
    const e = { id: randomUUID(), nome: String(b.nome), data: String(b.data ?? ''), preco: b.preco, vagas: b.vagas, organizador: u.id };
    banco.eventos.push(e);
    return responde(res, 201, e);
  },

  'POST /api/pedidos': async (req, res) => {
    const u = quemEsta(req);
    if (!u) return responde(res, 401, { erro: 'faça login' });
    const b = await corpoDe(req);
    const evento = banco.eventos.find((e) => e.id === b?.evento);
    const quantidade = Number(b?.quantidade ?? 1);
    if (!evento || !Number.isInteger(quantidade) || quantidade < 1 || quantidade > 10) return responde(res, 400, { erro: 'evento e quantidade (1 a 10)' });
    if (evento.vagas < quantidade) return responde(res, 409, { erro: 'esgotado' });
    const unitario = typeof b.preco_unitario === 'number' ? b.preco_unitario : evento.preco;
    evento.vagas -= quantidade;
    const p = { id: banco.proximoPedido++, cliente: u.id, evento: evento.id, quantidade, total: unitario * quantidade, nome_no_ingresso: String(b.nome_no_ingresso ?? u.nome), documento: String(b.documento ?? ''), criado_em: new Date().toISOString() };
    banco.pedidos.push(p);
    return responde(res, 201, p);
  },

  'GET /api/meus-pedidos': async (req, res) => {
    const u = quemEsta(req);
    if (!u) return responde(res, 401, { erro: 'faça login' });
    return responde(res, 200, banco.pedidos.filter((p) => p.cliente === u.id));
  },

  'GET /api/pedidos/:id': async (req, res, id) => {
    const u = quemEsta(req);
    if (!u) return responde(res, 401, { erro: 'faça login' });
    const p = banco.pedidos.find((x) => String(x.id) === id);
    if (!p) return responde(res, 404, { erro: 'não existe' });
    return responde(res, 200, p);
  },

  'DELETE /api/pedidos/:id': async (req, res, id) => {
    const u = quemEsta(req);
    if (!u) return responde(res, 401, { erro: 'faça login' });
    const i = banco.pedidos.findIndex((x) => String(x.id) === id && x.cliente === u.id);
    if (i < 0) return responde(res, 404, { erro: 'não existe' });
    const [p] = banco.pedidos.splice(i, 1);
    const evento = banco.eventos.find((e) => e.id === p.evento);
    if (evento) evento.vagas += p.quantidade;
    return responde(res, 200, { cancelado: p.id });
  },

  'GET /api/relatorio': async (req, res) => {
    const u = quemEsta(req);
    if (!u) return responde(res, 401, { erro: 'faça login' });
    const vendas = banco.eventos.map((e) => {
      const ps = banco.pedidos.filter((p) => p.evento === e.id);
      return { evento: e.nome, ingressos: ps.reduce((n, p) => n + p.quantidade, 0), faturado: ps.reduce((n, p) => n + p.total, 0), compradores: ps.map((p) => ({ nome: p.nome_no_ingresso, documento: p.documento })) };
    });
    return responde(res, 200, vendas);
  },
};

const servidor = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  for (const [chave, fazer] of Object.entries(rotas)) {
    const [metodo, molde] = chave.split(' ');
    if (metodo !== req.method) continue;
    const re = new RegExp(`^${molde.replace(/:id/, '([^/]+)')}$`);
    const m = re.exec(url.pathname);
    if (m) return fazer(req, res, m[1]);
  }
  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end((await import('node:fs')).readFileSync(new URL('./telas/index.html', import.meta.url)));
  }
  return responde(res, 404, { erro: 'rota não existe' });
});

servidor.listen(PORTA, '127.0.0.1', () => console.log(`Ingressos em http://127.0.0.1:${PORTA}`));
