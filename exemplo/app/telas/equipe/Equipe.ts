// A tela da equipe: a organização, quem faz parte dela e os convites para entrar.
import type { SupabaseClient } from '@supabase/supabase-js';

export async function carregarEquipe(supabase: SupabaseClient, orgId: string) {
  const [org, membros, convites] = await Promise.all([
    supabase.from('organizacoes').select('id, nome').eq('id', orgId).single(),
    supabase.from('membros').select('user_id, papel').eq('org_id', orgId),
    supabase.from('convites_org').select('id, email, criado_em').eq('org_id', orgId),
  ]);
  return { org: org.data, membros: membros.data ?? [], convites: convites.data ?? [] };
}

export async function convidar(supabase: SupabaseClient, orgId: string, email: string) {
  return supabase.functions.invoke('convidar-membro', { body: { org_id: orgId, email } });
}
