import { NextRequest } from 'next/server'
import { buildGuide } from '@/lib/core/api-docs'
import { resolveBaseUrl } from '@/lib/site'

/** Übliche Adresse, unter der KI-Assistenten nach einer Anleitung suchen. */
export async function GET(req: NextRequest) {
  return new Response(buildGuide(resolveBaseUrl(req)), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  })
}
