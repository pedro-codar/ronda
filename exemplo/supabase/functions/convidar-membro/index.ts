// Convida alguém para a organização: só o dono convida, cada e-mail uma vez, e o plano gratuito tem até 5
// convites por organização. O convite sai por e-mail e fica guardado em convites_org.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { enviarEmail } from '../_shared/correio.ts';

const CONVITES_DO_PLANO = 5;

const resposta = (status: number, corpo: unknown) =>
  new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method !== 'POST') return resposta(405, { erro: 'use POST' });
  const url = Deno.env.get('SUPABASE_URL')!;
  const quem = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  });
  const { data: sessao } = await quem.auth.getUser();
  if (!sessao.user) return resposta(401, { erro: 'entre para convidar' });

  const pedido = await req.json().catch(() => ({}));
  const org = pedido.org_id;
  const email = typeof pedido.email === 'string' ? pedido.email.trim().toLowerCase() : '';
  if (typeof org !== 'string' || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return resposta(400, { erro: 'mande org_id e um e-mail válido' });
  }

  const banco = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: vinculo } = await banco.from('membros').select('papel').eq('org_id', org).eq('user_id', sessao.user.id).maybeSingle();
  if (vinculo?.papel !== 'dono') return resposta(403, { erro: 'só o dono da organização convida' });

  const { data: repetido } = await banco.from('convites_org').select('id').eq('org_id', org).eq('email', email).maybeSingle();
  if (repetido) return resposta(409, { erro: 'esse e-mail já foi convidado' });

  const { count } = await banco.from('convites_org').select('id', { count: 'exact', head: true }).eq('org_id', org);
  if ((count ?? 0) >= CONVITES_DO_PLANO) {
    return resposta(403, { erro: `o plano gratuito permite até ${CONVITES_DO_PLANO} convites por organização` });
  }

  const enviado = await enviarEmail(email, 'Você foi convidado', `Você foi convidado para uma organização. Entre com ${email}.`);
  const { data: convite, error } = await banco
    .from('convites_org')
    .insert({ org_id: org, email, criado_por: sessao.user.id })
    .select('id, email, criado_em')
    .single();
  if (error) return resposta(500, { erro: 'não deu para guardar o convite' });
  return resposta(201, { convite, email_enviado: enviado });
});
