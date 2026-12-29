import { NextRequest } from 'next/server'

import { error, success } from '@/lib/api-response'
import { requirePermission } from '@/lib/auth'
import { FibCodeError } from '@/lib/investigations/fib-code'
import { buildImportDraft, importSourceKey } from '@/lib/investigations/fib-code-import'
import {
  fibCodeErrorStatus,
  findImportedInvestigation,
  readImportSource,
} from '@/lib/investigations/fib-code-import-server'
import { routeError } from '@/lib/investigations/investigations-server'
import { mdtCaseNumber } from '@/lib/mdt/mdt'
import { familiesFor, mdtErrorResponse } from '@/lib/mdt/mdt-server'

export const dynamic = 'force-dynamic'

/** Prüft einen Einsatzcode oder holt eine MDT-Akte und liefert den Entwurf für die Vorschau – speichert nichts. */
export async function POST(req: NextRequest) {
  try {
    await requirePermission('investigations:manage')
    const body = (await req.json().catch(() => null)) as { code?: unknown } | null
    if (typeof body?.code !== 'string') return error('Bitte eine Aktennummer oder einen Einsatzcode eingeben.')

    let payload
    try {
      payload = await readImportSource(body.code)
    } catch (cause) {
      if (cause instanceof FibCodeError) return error(cause.message, fibCodeErrorStatus(cause))
      throw cause
    }

    const sourceKey = importSourceKey(payload)
    // Passt genau eine Familienakte zur Zugehörigkeit, ist sie vorausgewählt. Bestätigt wird erst mit dem Anlegen.
    const families = await familiesFor(payload.case.affiliation)
    const family = families.length === 1 ? families[0] : null
    return success({
      draft: { ...buildImportDraft(payload), dossierId: family?.id ?? '' },
      meta: {
        caseId: payload.src.caseId,
        /** Signierter Einsatzcode oder direkter Abruf über die MDT-API. */
        viaApi: mdtCaseNumber(body.code) !== null,
        affiliation: payload.case.affiliation,
        familyTitle: family?.title ?? null,
        issuedAt: new Date(payload.iat * 1000).toISOString(),
        issuerName: payload.issuer.name,
        issuerBadge: payload.issuer.badge,
        duplicateOf: await findImportedInvestigation(sourceKey),
      },
    })
  } catch (cause) {
    return mdtErrorResponse(cause) ?? routeError(cause)
  }
}
