import { NextRequest } from 'next/server'

import { success } from '@/lib/api-response'
import { requirePermission } from '@/lib/auth'
import { investigationVisibilityWhere } from '@/lib/investigations/investigations'
import { routeError } from '@/lib/investigations/investigations-server'
import { buildDirectory, type LocalPerson, type PersonDirectory } from '@/lib/mdt/mdt'
import { mdtConfigured, mdtDataset } from '@/lib/mdt/mdt-server'
import { prisma } from '@/lib/prisma'

export const dynamic = 'force-dynamic'

/** Personenregister: alle Personen aus dem MDT zusammen mit den eigenen Personenakten. */
export async function GET(req: NextRequest) {
  try {
    const user = await requirePermission('investigations:view')
    const { searchParams } = req.nextUrl
    const limit = Math.min(Math.max(Number(searchParams.get('limit')) || 60, 1), 600)

    const persons = await prisma.person.findMany({
      select: {
        id: true, personNumber: true, identifier: true, firstName: true, lastName: true, alias: true, dateOfBirth: true,
        occupation: true, organization: true, wanted: true, dangerous: true, photoId: true, photoUrl: true, photoCrop: true,
        // Nur Akten mitzählen, die der Benutzer auch sehen darf.
        _count: { select: { investigations: { where: { investigation: investigationVisibilityWhere(user) } } } },
      },
    })

    // Fällt das MDT aus, bleiben die eigenen Akten erreichbar.
    const configured = mdtConfigured()
    let error: string | null = null
    const [profiles, warrants, vehicles] = configured
      ? await Promise.all([mdtDataset('profiles'), mdtDataset('warrants'), mdtDataset('vehicles')]).catch((cause: unknown) => {
        error = cause instanceof Error ? cause.message : 'Das MDT antwortet gerade nicht.'
        return [[], [], []]
      })
      : [[], [], []]

    const directory: PersonDirectory = {
      configured,
      error,
      ...buildDirectory({
        profiles, warrants, vehicles,
        persons: persons.map(({ _count, ...person }): LocalPerson => ({
          ...person,
          dateOfBirth: person.dateOfBirth?.toISOString() ?? null,
          photoCrop: person.photoCrop as LocalPerson['photoCrop'],
          investigations: _count.investigations,
        })),
        search: searchParams.get('search') ?? '',
        wantedOnly: searchParams.get('wanted') === 'true',
        limit,
      }),
    }
    return success(directory)
  } catch (cause: unknown) {
    return routeError(cause)
  }
}
