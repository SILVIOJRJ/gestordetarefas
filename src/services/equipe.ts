import { createClient } from '@supabase/supabase-js'
import type { Database, Funcionario, PerfilUsuario } from '@/types/database.types'

// ─── Cruzamento Equipe Interna ↔ Usuários do sistema ──────────

export type StatusAcessoEquipe = 'com_acesso' | 'bloqueado' | 'sem_conta'

export interface AcessoEquipe {
  status: StatusAcessoEquipe
  perfil: PerfilUsuario | null
}

function normalizarEmail(email: string | null | undefined): string {
  return (email ?? '').trim().toLowerCase()
}

/**
 * Relaciona cada colaborador da Equipe Interna à sua conta de login,
 * pelo vínculo funcionario_id (ou, na falta dele, pelo e-mail).
 */
export function cruzarEquipeComUsuarios(
  equipe: readonly Funcionario[],
  usuarios: readonly PerfilUsuario[],
): Map<string, AcessoEquipe> {
  const porFuncionario = new Map<string, PerfilUsuario>()
  const porEmail = new Map<string, PerfilUsuario>()
  for (const u of usuarios) {
    if (u.funcionario_id) porFuncionario.set(u.funcionario_id, u)
    porEmail.set(normalizarEmail(u.email), u)
  }

  const resultado = new Map<string, AcessoEquipe>()
  for (const f of equipe) {
    const perfil = porFuncionario.get(f.id) ?? porEmail.get(normalizarEmail(f.email)) ?? null
    const status: StatusAcessoEquipe = !perfil
      ? 'sem_conta'
      : perfil.ativo === false
        ? 'bloqueado'
        : 'com_acesso'
    resultado.set(f.id, { status, perfil })
  }
  return resultado
}

/**
 * Envia ao colaborador um link de acesso por e-mail (cria a conta se ainda
 * não existir). Ao entrar, o banco vincula a conta à Equipe Interna pelo
 * e-mail e aplica o papel "Equipe" com os módulos padrão.
 *
 * Usa um cliente isolado (fluxo implícito, sem sessão persistida) para que o
 * link funcione no dispositivo do colaborador e não mexa na sessão do admin.
 */
export async function enviarAcessoEquipe(email: string): Promise<void> {
  const url = process.env['NEXT_PUBLIC_SUPABASE_URL'] ?? 'https://placeholder.supabase.co'
  const key = process.env['NEXT_PUBLIC_SUPABASE_ANON_KEY'] ?? 'placeholder-anon-key'
  const convite = createClient<Database>(url, key, {
    auth: { flowType: 'implicit', persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })

  const { error } = await convite.auth.signInWithOtp({
    email: normalizarEmail(email),
    options: {
      shouldCreateUser: true,
      emailRedirectTo: `${window.location.origin}/login`,
    },
  })
  if (error) throw new Error(error.message)
}
