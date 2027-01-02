import { NextRequest } from 'next/server'
import { error } from '@/lib/api-response'
import { resolveBaseUrl } from '@/lib/site'

/** Unbekannte API-Adressen antworten als JSON statt mit der HTML-Fehlerseite. */
function unknownRoute(req: NextRequest) {
  return error(`Endpunkt ${req.method} ${req.nextUrl.pathname} gibt es nicht. Übersicht: ${resolveBaseUrl(req)}/llms.txt`, 404)
}

export { unknownRoute as GET, unknownRoute as POST, unknownRoute as PUT, unknownRoute as PATCH, unknownRoute as DELETE }
