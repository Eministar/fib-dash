import { NextRequest } from 'next/server'

import { success } from '@/lib/api-response'
import { requirePermission } from '@/lib/auth'
import { OPEN_INVESTIGATION_STATUSES } from '@/lib/investigations/dossiers'
import { investigationVisibilityWhere } from '@/lib/investigations/investigations'
import { routeError } from '@/lib/investigations/investigations-server'
import { buildCheck } from '@/lib/mdt/check'
import { matchFamilies } from '@/lib/mdt/mdt'
import { personDirectory } from '@/lib/mdt/mdt-server'
import { prisma } from '@/lib/prisma'

export const dynamic = 'force-dynamic'

const LIMIT = 10

/** Fahndungs-Check der Desktop-App: zu Name oder Kennzeichen alles Wichtige auf einmal. */
export async function GET(req: NextRequest) {
  try {
    const user = await requirePermission('investigations:view')
    const query = (req.nextUrl.searchParams.get('q') ?? '').trim().slice(0, 100)
    if (query.length < 2) return success({ total: 0, error: null, persons: [], vehicles: [] })

    const { directory, warrants, vehicles } = await personDirectory(user, { search: query, limit: LIMIT })
    const ids = directory.items.flatMap((person) => person.personId ?? [])
    const [own, dossiers, cases] = await Promise.all([
      prisma.vehicle.findMany({
        select: { plate: true, model: true, stolen: true, wanted: true, ownerPersonId: true, ownerPerson: { select: { firstName: true, lastName: true } } },
      }),
      prisma.dossier.findMany({ select: { id: true, title: true, leaderId: true, persons: { where: { id: { in: ids } }, select: { id: true } } } }),
      prisma.investigation.findMany({
        // Nur Akten, die der Benutzer auch sehen darf.
        where: { AND: [investigationVisibilityWhere(user), { status: { in: [...OPEN_INVESTIGATION_STATUSES] }, persons: { some: { personId: { in: ids } } } }] },
        select: { id: true, caseNumber: true, title: true, status: true, persons: { select: { personId: true } } },
        orderBy: { updatedAt: 'desc' },
      }),
    ])
    const check = buildCheck({ query, persons: directory.items, warrants, vehicles, own })
    return success({
      total: directory.total,
      error: directory.error ?? (directory.configured ? null : 'Das MDT ist nicht verbunden.'),
      vehicles: check.vehicles,
      persons: check.persons.map((person) => {
        const byName = new Set(matchFamilies(person.organization, dossiers).map((dossier) => dossier.id))
        return {
          ...person,
          families: dossiers
            .filter((dossier) => byName.has(dossier.id) || (person.personId && (dossier.leaderId === person.personId || dossier.persons.some(({ id }) => id === person.personId))))
            .map(({ id, title, leaderId }) => ({ id, title, leader: leaderId !== null && leaderId === person.personId })),
          cases: cases
            .filter((item) => item.persons.some(({ personId }) => personId === person.personId))
            .map(({ id, caseNumber, title, status }) => ({ id, caseNumber, title, status })),
        }
      }),
    })
  } catch (cause) {
    return routeError(cause)
  }
}
