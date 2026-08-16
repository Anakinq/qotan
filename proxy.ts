import { NextRequest, NextResponse } from 'next/server'
import { createServerClient } from '@supabase/ssr'

const PUBLIC_ROUTES = ['/auth/login', '/auth/signup']
const API_PUBLIC_ROUTES = ['/api/auth/login', '/api/auth/signup', '/api/health']

const PLACEHOLDER_MARKERS = ['your-project', 'your-anon-key', 'changeme', 'placeholder', 'xxx']

function isPlaceholderValue(value: string | undefined) {
  if (!value) return true
  const normalized = value.trim().toLowerCase()
  if (normalized.length === 0) return true
  return PLACEHOLDER_MARKERS.some((marker) => normalized.includes(marker))
}

export async function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname

  // Provider webhooks (/api/webhooks/{channel}) must be reachable WITHOUT a
  // browser session: Telegram/Meta sign each delivery and the route handler
  // verifies the signature server-side (fail closed). Everything else under
  // /api/* stays authenticated.
  if (pathname === '/api/webhooks' || pathname.startsWith('/api/webhooks/')) {
    return NextResponse.next()
  }

  // Allow public API routes
  if (API_PUBLIC_ROUTES.some((route) => pathname === route)) {
    return NextResponse.next()
  }

  // Allow public pages
  if (PUBLIC_ROUTES.some((route) => pathname.startsWith(route))) {
    return NextResponse.next()
  }

  // Allow static files
  if (
    pathname.startsWith('/_next') ||
    pathname.startsWith('/favicon.ico') ||
    pathname === '/icon.svg'
  ) {
    return NextResponse.next()
  }

  // Optimistic auth check. Route handlers always re-verify with the server
  // client; this only short-circuits clearly-unauthenticated requests.
  const cookieStore = request.cookies

  let supabase
  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

    if (isPlaceholderValue(supabaseUrl) || isPlaceholderValue(supabaseAnonKey) || !supabaseUrl || !supabaseAnonKey) {
      // If Supabase is not configured, allow the request through
      // (it will be caught by route handlers).
      return NextResponse.next()
    }

    supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
      cookies: {
        getAll() {
          return cookieStore.getAll()
        },
        setAll() {
          // Cookies are written by the server client in route handlers.
        },
      },
    })

    const { data: { user }, error } = await supabase.auth.getUser()

    if (error || !user) {
      if (pathname.startsWith('/api/')) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
      }

      const loginUrl = new URL('/auth/login', request.url)
      loginUrl.searchParams.set('redirect', pathname)
      return NextResponse.redirect(loginUrl)
    }
  } catch {
    // Fall through to the route handler, which enforces real authorization.
  }

  return NextResponse.next()
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     */
    '/((?!_next/static|_next/image|favicon.ico).*)',
  ],
}
