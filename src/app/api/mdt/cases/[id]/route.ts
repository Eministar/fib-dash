import { NextRequest } from 'next/server'

import { error, success } from '@/lib/api-response'
import { requirePermission } from '@/lib/auth'
import { findImportedInvestigation } from '@/lib/investigations/fib-code-import-server'
import { routeError } from '@/lib/investigations/investigations-server'
import { MDT_SOURCE, mdtCaseNumber } from '@/lib/mdt/mdt'
import { familiesFor, mdtCase, mdtErrorResponse } from '@/lib/mdt/mdt-server'

export const dynamic = 'force-dynamic'

/** Eine vollständige MDT-Akte und, falls schon übernommen, die eigene Einsatzakte dazu. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requirePermission('investigations:view')
    const id = mdtCaseNumber((await params).id)
    if (!id) return error('Ungültige Aktennummer')
    const [file, imported] = await Promise.all([mdtCase(id), findImportedInvestigation(`${MDT_SOURCE}:${id}`)])
    return success({ file, families: await familiesFor(file.affiliation), imported: imported && { id: imported.id, caseNumber: imported.caseNumber } })
  } catch (cause: unknown) {
    return mdtErrorResponse(cause) ?? routeError(cause)
  }
}
