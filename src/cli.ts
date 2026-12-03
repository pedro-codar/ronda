#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** A pasta do Ronda (a cópia instalada do plugin ou o repositório clonado). */
export const RONDA_DIR = join(import.meta.dirname, '..');

/** Códigos de saída: 0 ok, 2 erro de uso. Os outros chegam com os comandos que precisam deles. */
export const SAIDA = { ok: 0, uso: 2 } as const;

interface Pacote {
  name: string;
  version: string;
}

export function versao(): string {
  const pacote = JSON.parse(readFileSync(join(RONDA_DIR, 'package.json'), 'utf8')) as Pacote;
  return `${pacote.name} ${pacote.version}`;
}

const AJUDA = `Ronda: inspeção de segurança de projetos Supabase, só no ambiente local.

Uso: node src/cli.ts <comando>

Comandos:
  versao     mostra a versão instalada
  ajuda      esta mensagem

O que vem nas próximas etapas: iniciar (perfil do projeto), inspecionar, consertar e a rodada automática.`;

export function rodar(args: string[], escrever: (texto: string) => void = console.log): number {
  const [comando] = args;
  switch (comando) {
    case 'versao':
    case '--version':
      escrever(versao());
      return SAIDA.ok;
    case undefined:
    case 'ajuda':
    case '--help':
      escrever(AJUDA);
      return SAIDA.ok;
    default:
      escrever(`Comando desconhecido: ${comando}\n\n${AJUDA}`);
      return SAIDA.uso;
  }
}

if (import.meta.main) {
  process.exitCode = rodar(process.argv.slice(2));
}
