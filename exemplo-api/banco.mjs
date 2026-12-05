// Os dados da bilheteria, em memória. O formato de cada coleção está em db/esquema.sql (o mesmo que um banco de
// verdade teria). Começa com dois eventos e a conta da equipe; nenhum dado de gente de verdade.
import { randomBytes, randomUUID, scryptSync } from 'node:crypto';

function senha(s) {
  const sal = randomBytes(16).toString('hex');
  return `${sal}:${scryptSync(s, sal, 32).toString('hex')}`;
}

export function esquema() {
  const equipe = { id: randomUUID(), nome: 'Equipe', email: 'equipe@ingressos.test', senha: senha(randomBytes(12).toString('hex')), papel: 'equipe' };
  return {
    usuarios: [equipe],
    eventos: [
      { id: randomUUID(), nome: 'Show de abertura', data: '2027-01-10', preco: 120, vagas: 300, organizador: equipe.id },
      { id: randomUUID(), nome: 'Oficina de fotografia', data: '2027-02-02', preco: 80, vagas: 20, organizador: equipe.id },
    ],
    pedidos: [],
    proximoPedido: 1001,
  };
}
