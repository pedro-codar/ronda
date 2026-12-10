// O gancho da abertura da sessão (hooks.json, SessionStart): diz uma linha quando o projeto já tem .ronda/ e há
// novidade desde o último aviso (src/aviso.ts). Em qualquer outro caso, não imprime nada e termina com o código 0:
// sem .ronda/, sem novidade, com o aviso desligado, com um Node antigo (o Ronda pede o 24) ou com qualquer erro.
//
// Este arquivo é JavaScript puro de propósito: um Node antigo consegue lê-lo e sair calado, e o projeto que o Ronda
// nunca inspecionou (o caso de quase toda sessão) sai daqui mesmo, sem carregar mais nada.
import { statSync } from 'node:fs';
import modulo from 'node:module';
import { join, resolve } from 'node:path';

process.exitCode = 0;
try {
  const env = process.env;
  const projeto = resolve(env.CLAUDE_PROJECT_DIR || process.cwd());
  if (env.RONDA_SEM_AVISO !== '1' && Number(process.versions.node.split('.')[0]) >= 24 && statSync(join(projeto, '.ronda', 'dados')).isDirectory()) {
    // O Node guarda o código do Ronda já preparado na pasta de dados do próprio plugin (nada do projeto vai para lá):
    // sem isso, ler o TypeScript custa mais do que o aviso inteiro.
    if (env.CLAUDE_PLUGIN_DATA && typeof modulo.enableCompileCache === 'function') {
      try {
        modulo.enableCompileCache(join(env.CLAUDE_PLUGIN_DATA, 'cache-do-node'));
      } catch {
        // sem o cache, só demora um pouco mais
      }
    }
    import('../src/aviso.ts')
      .then((m) => {
        const saida = m.avisoDaSessao({ projeto });
        if (saida) process.stdout.write(saida);
      })
      .catch(() => {});
  }
} catch {
  // sem .ronda/dados (o statSync lança) ou qualquer outro erro: calado
}
