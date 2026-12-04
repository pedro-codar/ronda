// A tela de projetos: a lista dos projetos da organização, as tarefas de cada um e os comentários da tarefa.
import type { SupabaseClient } from '@supabase/supabase-js';

export async function carregarProjetos(supabase: SupabaseClient, orgId: string) {
  const { data } = await supabase.from('projetos').select('id, nome, descricao').eq('org_id', orgId).order('nome');
  return data ?? [];
}

export async function carregarTarefas(supabase: SupabaseClient, projetoId: string) {
  const { data } = await supabase.from('tarefas').select('id, titulo, feita').eq('projeto_id', projetoId);
  return data ?? [];
}

export async function marcarFeita(supabase: SupabaseClient, tarefaId: string, feita: boolean) {
  return supabase.from('tarefas').update({ feita }).eq('id', tarefaId);
}

export async function comentar(supabase: SupabaseClient, orgId: string, tarefaId: string, texto: string) {
  return supabase.from('comentarios').insert({ org_id: orgId, tarefa_id: tarefaId, texto });
}

export async function carregarComentarios(supabase: SupabaseClient, tarefaId: string) {
  const { data } = await supabase.from('comentarios').select('id, texto, autor, criado_em').eq('tarefa_id', tarefaId);
  return data ?? [];
}
