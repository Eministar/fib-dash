import { NextRequest } from 'next/server'

import { notFound, success } from '@/lib/api-response'
import { requirePermission } from '@/lib/auth'
import { routeError } from '@/lib/investigations/investigations-server'
import type { MdtPersonFile } from '@/lib/mdt/mdt'
import { matchLocalPerson, mdtConfigured, MdtError, mdtPerson } from '@/lib/mdt/mdt-server'
import { prisma } from '@/lib/prisma'

export const dynamic = 'force-dynamic'

/** MDT-Daten zu einer eigenen Personenakte. Ausfälle stehen in `error`, die Akte bleibt nutzbar. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requirePermission('investigations:view')
    const { id } = await params
    if (!(await prisma.person.findUnique({ where: { id }, select: { id: true } }))) return notFound('Person')

    const empty: MdtPersonFile = { configured: mdtConfigured(), profile: null, partial: false, stale: false, matchedBy: null, personId: id }
    if (!empty.configured) return success(empty)
    try {
      const match = await matchLocalPerson(id)
      return success(match ? { ...empty, ...(await mdtPerson(match.identifier)), matchedBy: match.by } : empty)
    } catch (cause) {
      if (cause instanceof MdtError) return success({ ...empty, error: cause.message })
      throw cause
    }
  } catch (cause: unknown) {
    return routeError(cause)
  }
}
