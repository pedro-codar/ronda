// A tela de cobrança: as faturas da organização, o resumo do mês e o detalhe de uma fatura.
import type { SupabaseClient } from '@supabase/supabase-js';

export async function carregarFaturas(supabase: SupabaseClient, orgId: string) {
  const { data } = await supabase.from('faturas').select('id, descricao, valor_centavos, paga, vencimento').eq('org_id', orgId);
  return data ?? [];
}

export async function resumoDoMes(supabase: SupabaseClient) {
  const { data } = await supabase.rpc('resumo_faturas');
  return data;
}

export async function detalheDaFatura(supabase: SupabaseClient, faturaId: string) {
  const { data } = await supabase.rpc('fatura_detalhe', { p_id: faturaId });
  return data;
}
