import { NextRequest } from 'next/server'
import { endpointsFor } from '@/lib/core/api-docs'
import { buildOpenApiSpec, CATEGORIES } from '@/lib/core/openapi-spec'
import { error } from '@/lib/api-response'
import { resolveBaseUrl } from '@/lib/site'

export async function GET(req: NextRequest) {
  const endpoints = endpointsFor(req.nextUrl.searchParams.get('category'))
  if (!endpoints) return error(`Unbekannter Bereich. Möglich: ${CATEGORIES.join(', ')}`, 404)
  return Response.json(buildOpenApiSpec(resolveBaseUrl(req), endpoints))
}
