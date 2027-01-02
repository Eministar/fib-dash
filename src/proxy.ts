import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'

/**
 * Public-API-CORS:
 *
 * Erlaubt Browser-Calls von beliebigen Origins auf /api/*.
 *
 * **Sicherheit:** Wir setzen bewusst KEINE Allowlist. Da API-Endpoints
 * ausschließlich über Bearer-Tokens (`Authorization: Bearer fib_…`) oder
 * Session-Cookies authentifiziert werden, ist der Origin kein
 * vertrauenswürdiger Kontext. Wer ein gültiges Token hat, darf von überall
 * aus zugreifen — genau wie bei GitHub-PATs, Stripe-Keys etc.
 *
 * Cookies werden fremden Origins bewusst NICHT freigegeben (kein
 * `Access-Control-Allow-Credentials`): Ein reflektierter Origin zusammen mit
 * Credentials würde jeder Website erlauben, im Namen eingeloggter Nutzer
 * Antworten mitzulesen. Cross-Origin-Clients nutzen Bearer-Tokens.
 */
function applyCors(req: NextRequest, res: NextResponse): NextResponse {
  const origin = req.headers.get('origin')
  if (origin) {
    res.headers.set('Access-Control-Allow-Origin', origin)
    res.headers.set('Vary', 'Origin')
    res.headers.set('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS')
    res.headers.set(
      'Access-Control-Allow-Headers',
      'Authorization, Content-Type, X-Requested-With, X-Idempotency-Key, X-Discord-Id',
    )
    res.headers.set(
      'Access-Control-Expose-Headers',
      'X-RateLimit-Remaining, X-RateLimit-Reset, Retry-After, X-Request-Id, X-Change-Id',
    )
    res.headers.set('Access-Control-Max-Age', '600')
  }
  return res
}

/**
 * Gibt jeder schreibenden Anfrage mit API-Token eine eigene Änderungs-ID, unter der
 * der alte Stand gesichert wird. Mitgeschickte Werte des Aufrufers zählen nicht.
 */
function apiChangeHeaders(req: NextRequest): Headers | null {
  if (!/^Bearer\s+fib_/i.test(req.headers.get('authorization')?.trim() ?? '')) return null
  const headers = new Headers(req.headers)
  for (const name of ['x-change-set-id', 'x-change-method', 'x-change-path']) headers.delete(name)
  const { pathname } = req.nextUrl
  if (!['GET', 'HEAD'].includes(req.method) && !pathname.startsWith('/api/change-history')) {
    headers.set('x-change-set-id', crypto.randomUUID())
    headers.set('x-change-method', req.method)
    headers.set('x-change-path', pathname)
  }
  return headers
}

export function proxy(req: NextRequest) {
  // Nur API-Routen — Dashboard-Routen sind same-origin und brauchen kein CORS.
  if (!req.nextUrl.pathname.startsWith('/api/')) return NextResponse.next()

  if (req.method === 'OPTIONS') {
    return applyCors(req, new NextResponse(null, { status: 204 }))
  }

  const changeHeaders = apiChangeHeaders(req)
  const res = changeHeaders ? NextResponse.next({ request: { headers: changeHeaders } }) : NextResponse.next()
  const changeId = changeHeaders?.get('x-change-set-id')
  if (changeId) res.headers.set('X-Change-Id', changeId)
  applyCors(req, res)
  return res
}

export const config = {
  // Die Chunk-Route und der Release-Upload der Desktop-App sind die einzigen
  // Requests, die noch gross werden. Sie muessen am Body-Klonen des Proxys
  // vorbei, das Bodys bei 10 MB abschneidet. Alle anderen Upload-Endpunkte
  // tragen nur noch JSON.
  matcher: '/api/((?!uploads/[^/]+/chunks/|desktop/releases$).*)',
}
