import { NextRequest } from 'next/server'
import { error, success } from '@/lib/api-response'
import { listApiChanges } from '@/lib/audit/change-history'
import { apiChangeScope, changeHistoryError, requireHistoryAuth } from '@/lib/audit/change-history-route'

/** Änderungen über API-Tokens, neueste zuerst, 50 je Seite. Weiter geht es mit `before` = `createdAt` des letzten Eintrags. */
export async function GET(req: NextRequest) {
  try {
    const scope = apiChangeScope(await requireHistoryAuth())
    const value = req.nextUrl.searchParams.get('before')
    const before = value ? new Date(value) : undefined
    if (before && Number.isNaN(before.getTime())) return error('before muss ein Datum im ISO-Format sein')
    return success(await listApiChanges({ ...scope, before }))
  } catch (cause) {
    return changeHistoryError(cause)
  }
}
