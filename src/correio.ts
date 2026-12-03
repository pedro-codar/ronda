// A caixa de e-mail do Supabase local (a porta [inbucket] do config.toml: o Mailpit, ou o Inbucket nas versões
// antigas do CLI). O Ronda só a lê para achar o link de confirmação de uma conta nova: o atacante do cadastro
// público é dono do e-mail com que se cadastra, então confirmar pela caixa é o que ele faria. Toda URL passa
// pela trava de só-local.
import { assertLocalUrl } from './guard.ts';

async function getJson(base: URL, path: string): Promise<unknown> {
  const url = assertLocalUrl(new URL(path, base).href, 'e-mail local');
  const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(10_000) });
  if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

const decodeEntities = (s: string) => s.replace(/&amp;/g, '&').replace(/&#x3D;|&#61;/g, '=').replace(/&#43;/g, '+');

/** O link de confirmação do Auth num texto de e-mail: só o caminho (a base é sempre a API local). */
export function linkDeVerificacao(texto: string): string | undefined {
  const m = /(?:https?:\/\/[^\s"'<>]+?)?(\/auth\/v1\/verify\?[^\s"'<>]+)/.exec(decodeEntities(texto));
  return m ? m[1] : undefined;
}

interface MailpitBusca {
  messages?: Array<{ ID: string; Created?: string }>;
}

/** Os textos dos e-mails para `email`, do mais novo ao mais velho (Mailpit; se não, Inbucket). */
export async function emailsPara(emailUrl: URL, email: string): Promise<string[]> {
  try {
    const busca = (await getJson(emailUrl, `/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`)) as MailpitBusca;
    const textos: string[] = [];
    for (const m of busca.messages ?? []) {
      const msg = (await getJson(emailUrl, `/api/v1/message/${encodeURIComponent(m.ID)}`)) as { Text?: string; HTML?: string };
      textos.push(`${msg.HTML ?? ''}\n${msg.Text ?? ''}`);
    }
    return textos;
  } catch {
    // Inbucket: a caixa é a parte antes do @.
    const caixa = encodeURIComponent(email.split('@')[0]!);
    const lista = (await getJson(emailUrl, `/api/v1/mailbox/${caixa}`)) as Array<{ id: string }>;
    const textos: string[] = [];
    for (const m of [...lista].reverse()) {
      const msg = (await getJson(emailUrl, `/api/v1/mailbox/${caixa}/${encodeURIComponent(m.id)}`)) as { body?: { text?: string; html?: string } };
      textos.push(`${msg.body?.html ?? ''}\n${msg.body?.text ?? ''}`);
    }
    return textos;
  }
}

/** Espera o e-mail de confirmação chegar à caixa local e devolve o caminho do link (ou undefined). */
export async function esperarLinkDeConfirmacao(emailUrl: URL, email: string, tentativas = 10, esperaMs = 500): Promise<string | undefined> {
  for (let i = 0; i < tentativas; i++) {
    try {
      for (const texto of await emailsPara(emailUrl, email)) {
        const link = linkDeVerificacao(texto);
        if (link) return link;
      }
    } catch {
      // a caixa ainda não respondeu: tenta de novo
    }
    if (i < tentativas - 1) await new Promise((r) => setTimeout(r, esperaMs));
  }
  return undefined;
}
