import { NextResponse, type NextRequest } from 'next/server'
import { createServerClient, type CookieOptions } from '@supabase/ssr'
import type { Database, PermissoesModulos, RoleUsuario } from '@/types/database.types'
import { homeDoPapel, isPapelValido, isRotaPublica, isStaff, podeAcessar } from '@/lib/rbac'

interface PerfilAcesso {
  role: RoleUsuario
  permissoes_modulos: Partial<PermissoesModulos> | null
  ativo: boolean | null
}

const SUPABASE_URL = process.env['NEXT_PUBLIC_SUPABASE_URL'] ?? 'https://placeholder.supabase.co'
const SUPABASE_KEY = process.env['NEXT_PUBLIC_SUPABASE_ANON_KEY'] ?? 'placeholder-anon-key'

/**
 * Zero-Trust: toda rota exige sessão válida, e o papel (RBAC) + módulos
 * liberados decidem quais páginas o usuário pode abrir. O RLS do banco
 * continua sendo a barreira final dos dados.
 */
export async function middleware(request: NextRequest) {
  let response = NextResponse.next({ request })

  const supabase = createServerClient<Database>(SUPABASE_URL, SUPABASE_KEY, {
    cookies: {
      getAll() {
        return request.cookies.getAll()
      },
      setAll(cookiesToSet: { name: string; value: string; options: CookieOptions }[]) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
        response = NextResponse.next({ request })
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options))
      },
    },
  })

  const { pathname, searchParams } = request.nextUrl
  const isApi = pathname.startsWith('/api/')

  // Redireciona preservando cookies de sessão eventualmente renovados.
  const redirecionar = (destino: string): NextResponse => {
    const url = request.nextUrl.clone()
    url.pathname = destino
    url.search = ''
    const r = NextResponse.redirect(url)
    response.cookies.getAll().forEach((c) => r.cookies.set(c))
    return r
  }

  // Link mágico (OTP / PKCE): troca o ?code= por sessão antes de seguir.
  const code = searchParams.get('code')
  if (code && !isApi) {
    await supabase.auth.exchangeCodeForSession(code)
    return redirecionar('/')
  }

  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    if (isRotaPublica(pathname)) return response
    if (isApi) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })
    return redirecionar('/login')
  }

  const { data } = await supabase
    .from('perfis_usuarios')
    .select('role, permissoes_modulos, ativo')
    .eq('id', user.id)
    .maybeSingle()
  const perfil = data as PerfilAcesso | null

  // Perfil inexistente, inativo ou com papel desconhecido: sem acesso
  if (!perfil || perfil.ativo === false || !isPapelValido(perfil.role)) {
    if (isRotaPublica(pathname) || pathname === '/perfil') return response
    if (isApi) return NextResponse.json({ error: 'Perfil inativo ou inexistente' }, { status: 403 })
    return redirecionar('/login')
  }

  if (isApi) {
    return isStaff(perfil.role)
      ? response
      : NextResponse.json({ error: 'Acesso negado' }, { status: 403 })
  }

  const home = homeDoPapel(perfil.role)
  if (pathname === '/' || isRotaPublica(pathname)) return redirecionar(home)
  if (!podeAcessar(perfil.role, perfil.permissoes_modulos, pathname)) return redirecionar(home)

  return response
}

export const config = {
  matcher: [
    // Tudo, exceto assets estáticos, imagens e arquivos PWA.
    '/((?!_next/static|_next/image|favicon.ico|manifest.json|sw.js|icons/|.*\\.(?:png|jpg|jpeg|gif|svg|webp|ico)$).*)',
  ],
}
