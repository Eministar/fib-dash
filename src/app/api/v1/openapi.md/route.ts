import { NextRequest } from 'next/server'
import { buildCategoryDocs, buildGuide, endpointsFor } from '@/lib/core/api-docs'
import { CATEGORIES } from '@/lib/core/openapi-spec'
import { error } from '@/lib/api-response'
import { resolveBaseUrl } from '@/lib/site'

/** Ohne `category` der Einstieg mit allen Endpunkten, sonst die Details eines Bereichs. */
export async function GET(req: NextRequest) {
  const category = req.nextUrl.searchParams.get('category')
  const endpoints = endpointsFor(category)
  if (!endpoints) return error(`Unbekannter Bereich. Möglich: ${CATEGORIES.join(', ')}`, 404)
  const base = resolveBaseUrl(req)
  return new Response(category ? buildCategoryDocs(base, category, endpoints) : buildGuide(base), {
    headers: { 'Content-Type': 'text/markdown; charset=utf-8' },
  })
}
