// O tempo real da tela do projeto: o mural de atividades, os avisos da organização e as salas da equipe.
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';

export interface TempoReal {
  fechar: () => Promise<void>;
}

export async function abrirTempoReal(
  supabase: SupabaseClient,
  usuario: { id: string; nome: string },
  orgId: string,
  projetoId: string,
  aoMudar: (oQue: string, dado: unknown) => void,
): Promise<TempoReal> {
  await supabase.realtime.setAuth();
  const canais: RealtimeChannel[] = [];

  canais.push(
    supabase
      .channel(`mural:${projetoId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'atividades', filter: `projeto_id=eq.${projetoId}` }, (m) => aoMudar('atividade', m.new))
      .subscribe(),
  );

  canais.push(
    supabase
      .channel(`avisos:${orgId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'avisos', filter: `org_id=eq.${orgId}` }, (m) => aoMudar('aviso', m.new))
      .subscribe(),
  );

  // A sala da organização: quem está online e os recados rápidos da equipe.
  const sala = supabase.channel(`org:${orgId}`, { config: { private: true, presence: { key: usuario.id } } });
  sala
    .on('broadcast', { event: 'recado' }, ({ payload }) => aoMudar('recado', payload))
    .on('presence', { event: 'sync' }, () => aoMudar('online', sala.presenceState()))
    .subscribe(async (status) => {
      if (status === 'SUBSCRIBED') await sala.track({ nome: usuario.nome, projeto: projetoId });
    });
  canais.push(sala);

  // A sala do projeto: quem está editando agora.
  const projeto = supabase.channel(`projeto:${projetoId}`, { config: { private: true } });
  projeto.on('broadcast', { event: 'editando' }, ({ payload }) => aoMudar('editando', payload)).subscribe();
  canais.push(projeto);

  return {
    fechar: async () => {
      for (const c of canais) await supabase.removeChannel(c);
    },
  };
}

export async function mandarRecado(supabase: SupabaseClient, orgId: string, texto: string): Promise<void> {
  await supabase.channel(`org:${orgId}`, { config: { private: true } }).send({ type: 'broadcast', event: 'recado', payload: { texto } });
}
