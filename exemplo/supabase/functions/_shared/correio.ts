// O envio de e-mail pelo provedor transacional. A URL e a chave vêm do ambiente.
const API = Deno.env.get('CORREIO_API_URL') ?? 'https://api.correio.example/v1/mensagens';

export async function enviarEmail(para: string, assunto: string, texto: string): Promise<boolean> {
  try {
    const r = await fetch(API, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${Deno.env.get('CORREIO_API_KEY') ?? ''}` },
      body: JSON.stringify({ para, assunto, texto }),
      signal: AbortSignal.timeout(5000),
    });
    return r.ok;
  } catch {
    return false;
  }
}
