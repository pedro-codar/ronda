// O menu lateral do sistema: as telas que a pessoa vê.
export const MENU = [
  { rota: '/projetos', rotulo: 'Projetos e tarefas', tela: 'telas/projetos/Projetos' },
  { rota: '/cobranca', rotulo: 'Cobrança', tela: 'telas/cobranca/Faturas' },
  { rota: '/equipe', rotulo: 'Equipe', tela: 'telas/equipe/Equipe' },
] as const;
