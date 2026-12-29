import { NextRequest } from 'next/server'

import { success } from '@/lib/api-response'
import { requirePermission } from '@/lib/auth'
import { routeError } from '@/lib/investigations/investigations-server'
import type { MdtPersonFile } from '@/lib/mdt/mdt'
import { ensureMdtPerson, mdtErrorResponse, mdtPerson } from '@/lib/mdt/mdt-server'
import { prisma } from '@/lib/prisma'

export const dynamic = 'force-dynamic'

/** Eine MDT-Person mit Strafakten, Haftbefehlen, Fahrzeugen und Lizenzen: `?identifier=char1:…`. */
export async function GET(req: NextRequest) {
  try {
    await requirePermission('investigations:view')
    const identifier = req.nextUrl.searchParams.get('identifier') ?? ''
    const [person, local] = await Promise.all([
      mdtPerson(identifier),
      prisma.person.findFirst({ where: { identifier }, select: { id: true } }),
    ])
    const file: MdtPersonFile = { configured: true, ...person, matchedBy: 'identifier', personId: local?.id ?? null }
    return success(file)
  } catch (cause: unknown) {
    return mdtErrorResponse(cause) ?? routeError(cause)
  }
}

/** Legt zur MDT-Person eine eigene Personenakte an oder liefert die vorhandene. */
export async function POST(req: NextRequest) {
  try {
    const user = await requirePermission('investigations:manage')
    const body = await req.json().catch(() => null) as { identifier?: unknown } | null
    const person = await ensureMdtPerson(String(body?.identifier ?? ''), user.id)
    return success({ id: person.id, personNumber: person.personNumber }, 201)
  } catch (cause: unknown) {
    return mdtErrorResponse(cause) ?? routeError(cause)
  }
}
