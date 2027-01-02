import { NextRequest } from 'next/server'
import { getCurrentAuth } from '@/lib/auth'
import { error, success } from '@/lib/api-response'
import { API_VERSION, CATEGORIES, ENDPOINTS } from '@/lib/core/openapi-spec'
import { hasAnyPermission, type Permission } from '@/lib/permissions'
import { resolveBaseUrl } from '@/lib/site'

/** Einstieg der API: nennt die Doku und, mit Token, was dieser Token darf. */
export async function GET(req: NextRequest) {
  const base = resolveBaseUrl(req)
  const docs = `${base}/api/v1`
  const auth = await getCurrentAuth(false)
  if (!auth && req.headers.has('authorization')) {
    return error(`Token ungültig, abgelaufen oder widerrufen. Anleitung: ${base}/llms.txt`, 401)
  }

  return success({
    name: 'FIB API',
    version: API_VERSION,
    baseUrl: `${base}/api`,
    guide: `${base}/llms.txt`,
    openapi: `${docs}/openapi.json`,
    authentication: 'Authorization: Bearer <Token>',
    categories: CATEGORIES.map((name) => ({
      name,
      docs: `${docs}/openapi.md?category=${name}`,
      openapi: `${docs}/openapi.json?category=${name}`,
    })),
    access: auth && !auth.portal
      ? {
          token: auth.api?.tokenName ?? null,
          actingAs: auth.impersonation?.displayName ?? null,
          permissions: auth.user.permissions,
          endpoints: ENDPOINTS
            .filter((e) => e.permissions.length === 0 || hasAnyPermission(auth.user, e.permissions as Permission[]))
            .map(({ method, path, summary, permissions }) => ({ method, path, summary, permissions })),
        }
      : null,
  })
}
