import { NextRequest } from 'next/server'

import { success } from '@/lib/api-response'
import { requirePermission } from '@/lib/auth'
import { routeError } from '@/lib/investigations/investigations-server'
import { personDirectory } from '@/lib/mdt/mdt-server'

export const dynamic = 'force-dynamic'

/** Personenregister: alle Personen aus dem MDT zusammen mit den eigenen Personenakten. */
export async function GET(req: NextRequest) {
  try {
    const user = await requirePermission('investigations:view')
    const { searchParams } = req.nextUrl
    const limit = Math.min(Math.max(Number(searchParams.get('limit')) || 60, 1), 600)

    const { directory } = await personDirectory(user, {
      search: searchParams.get('search') ?? '',
      wantedOnly: searchParams.get('wanted') === 'true',
      limit,
    })
    return success(directory)
  } catch (cause: unknown) {
    return routeError(cause)
  }
}
