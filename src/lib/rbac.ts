import { PERMISSOES_DEFAULT } from '@/types/database.types'
import type { PermissoesModulos, RoleUsuario } from '@/types/database.types'

// ─── Regras de acesso por rota (fonte única: middleware + Shell) ──────────

export type ModuloKey = keyof PermissoesModulos

/** Rotas que não exigem login. */
export const ROTAS_PUBLICAS: readonly string[] = ['/login']

/** Rotas exclusivas do admin. */
const ROTAS_ADMIN: readonly string[] = ['/admin', '/configuracoes']

/** Rotas da equipe interna que dependem de um módulo liberado. */
export const ROTAS_MODULO: Readonly<Record<string, ModuloKey>> = {
  '/clientes':                         'modulo_contabil',
  '/controle-mensal':                  'modulo_contabil',
  '/departamentos/contabil':           'modulo_contabil',
  '/legalizacao':                      'modulo_societario',
  '/processos':                        'modulo_societario',
  '/certificado-digital':              'modulo_societario',
  '/departamentos/societario':         'modulo_societario',
  '/departamentos/certificado-digital':'modulo_societario',
  '/gerencial':                        'modulo_financeiro',
  '/departamentos/financeiro':         'modulo_financeiro',
  '/parcelamentos':                    'modulo_fiscal',
  '/inss-pf':                          'modulo_fiscal',
  '/departamentos/fiscal':             'modulo_fiscal',
  '/departamentos/pessoal':            'modulo_pessoal',
}

/** Rotas permitidas para cada papel de cliente (prefixos). */
const ROTAS_CLIENTE: Readonly<Record<'gestor_cliente' | 'colaborador_cliente', readonly string[]>> = {
  gestor_cliente:      ['/portal', '/meu-rh', '/perfil'],
  colaborador_cliente: ['/meu-rh', '/perfil'],
}

const PAPEIS_VALIDOS: readonly RoleUsuario[] = ['admin', 'funcionario', 'gestor_cliente', 'colaborador_cliente']

/** Permissões efetivas: padrão + o que estiver salvo no perfil. */
export function permissoesEfetivas(salvas: Partial<PermissoesModulos> | null | undefined): PermissoesModulos {
  return { ...PERMISSOES_DEFAULT, ...(salvas ?? {}) }
}

export function isPapelValido(role: string | null | undefined): role is RoleUsuario {
  return PAPEIS_VALIDOS.some((p) => p === role)
}

export function isStaff(role: RoleUsuario | null | undefined): boolean {
  return role === 'admin' || role === 'funcionario'
}

/** Página inicial de cada papel após o login. */
export function homeDoPapel(role: RoleUsuario): string {
  switch (role) {
    case 'admin':
    case 'funcionario':
      return '/dashboard'
    case 'gestor_cliente':
      return '/portal'
    case 'colaborador_cliente':
      return '/meu-rh'
  }
}

function casaPrefixo(pathname: string, prefixo: string): boolean {
  return pathname === prefixo || pathname.startsWith(`${prefixo}/`)
}

export function isRotaPublica(pathname: string): boolean {
  return ROTAS_PUBLICAS.some((r) => casaPrefixo(pathname, r))
}

/** Módulo exigido pela rota (ou null se a rota não for de módulo). */
export function moduloDaRota(pathname: string): ModuloKey | null {
  const match = Object.keys(ROTAS_MODULO)
    .filter((r) => casaPrefixo(pathname, r))
    .sort((a, b) => b.length - a.length)[0]
  return match ? ROTAS_MODULO[match] ?? null : null
}

/** Decide se o papel/permissões podem abrir a rota. */
export function podeAcessar(
  role: RoleUsuario,
  permissoes: Partial<PermissoesModulos> | null,
  pathname: string,
): boolean {
  if (isRotaPublica(pathname)) return true
  if (role === 'admin') return true

  if (role === 'funcionario') {
    if (ROTAS_ADMIN.some((r) => casaPrefixo(pathname, r))) return false
    const modulo = moduloDaRota(pathname)
    if (!modulo) return true
    // Sem valor salvo → padrão (mesma regra de public.tem_modulo no banco)
    return (permissoes?.[modulo] ?? PERMISSOES_DEFAULT[modulo]) === true
  }

  return ROTAS_CLIENTE[role].some((r) => casaPrefixo(pathname, r))
}
