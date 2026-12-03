import { supabase } from '@/lib/supabase'

export type TipoNotificacao =
  | 'tarefa_delegada'
  | 'tarefa_atualizada'
  | 'comentario'
  | 'andamento'
  | 'prazo'

interface CriarNotifParams {
  destinatario: string   // uuid do perfis_usuarios
  tipo: TipoNotificacao
  titulo: string
  corpo?: string
  referencia_tipo?: string
  referencia_id?: string
}

export async function criarNotificacao(params: CriarNotifParams) {
  const { error } = await (supabase.from('notificacoes') as any).insert({
    destinatario:    params.destinatario,
    tipo:            params.tipo,
    titulo:          params.titulo,
    corpo:           params.corpo ?? null,
    referencia_tipo: params.referencia_tipo ?? null,
    referencia_id:   params.referencia_id ?? null,
  })
  if (error) console.error('[notificacao]', error.message)
}

export async function marcarLida(id: string) {
  await (supabase.from('notificacoes') as any).update({ lida: true }).eq('id', id)
}

export async function marcarTodasLidas(userId: string) {
  await (supabase.from('notificacoes') as any)
    .update({ lida: true })
    .eq('destinatario', userId)
    .eq('lida', false)
}

export interface Notificacao {
  id: string
  tipo: TipoNotificacao
  titulo: string
  corpo: string | null
  referencia_tipo: string | null
  referencia_id: string | null
  lida: boolean
  criado_em: string
}

export async function buscarNotificacoes(userId: string, limit = 20): Promise<Notificacao[]> {
  const { data } = await (supabase.from('notificacoes') as any)
    .select('id, tipo, titulo, corpo, referencia_tipo, referencia_id, lida, criado_em')
    .eq('destinatario', userId)
    .order('criado_em', { ascending: false })
    .limit(limit)
  return (data ?? []) as Notificacao[]
}

export async function contarNaoLidas(userId: string): Promise<number> {
  const { count } = await (supabase.from('notificacoes') as any)
    .select('id', { count: 'exact', head: true })
    .eq('destinatario', userId)
    .eq('lida', false)
  return count ?? 0
}
