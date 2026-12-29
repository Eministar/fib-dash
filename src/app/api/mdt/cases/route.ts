import { NextRequest } from 'next/server'

import { notFound, success } from '@/lib/api-response'
import { requirePermission } from '@/lib/auth'
import { investigationVisibilityWhere } from '@/lib/investigations/investigations'
import { routeError } from '@/lib/investigations/investigations-server'
import { affiliationFamilies, matchFamilies, normalizeName, type CaseDirectory, type MdtCaseFull } from '@/lib/mdt/mdt'
import { mdtConfigured, mdtDataset } from '@/lib/mdt/mdt-server'
import { prisma } from '@/lib/prisma'

export const dynamic = 'force-dynamic'

/** Alle FIB-Akten aus dem MDT, die noch nicht übernommen sind; mit `dossierId` nur die einer Familie. */
export async function GET(req: NextRequest) {
  try {
    const user = await requirePermission('investigations:view')
    const { searchParams } = req.nextUrl
    const dossierId = searchParams.get('dossierId')
    const dossier = dossierId ? await prisma.dossier.findUnique({ where: { id: dossierId }, select: { title: true } }) : null
    if (dossierId && !dossier) return notFound('Akte')

    const configured = mdtConfigured()
    let error: string | null = null
    const [cases, imported] = await Promise.all([
      configured ? mdtDataset('cases').catch((cause: unknown): MdtCaseFull[] => {
        error = cause instanceof Error ? cause.message : 'Das MDT antwortet gerade nicht.'
        return []
      }) : [],
      // Übernommene Akten stehen schon als eigene Akte in derselben Liste – sofern der Benutzer sie dort sieht.
      prisma.investigation.findMany({
        where: { AND: [investigationVisibilityWhere(user), { sourceKey: { not: null } }, dossierId ? { dossiers: { some: { id: dossierId } } } : {}] },
        select: { sourceKey: true },
      }),
    ])
    const known = new Set(imported.map(({ sourceKey }) => sourceKey!.slice(sourceKey!.lastIndexOf(':') + 1)))
    const tokens = normalizeName(searchParams.get('search')).split(' ').filter(Boolean)

    const directory: CaseDirectory = {
      configured,
      error,
      items: cases.filter((item) => {
        if (item.department !== 'FIB' || item.is_test || known.has(String(item.id))) return false
        if (dossier && !matchFamilies(item.affiliation, [dossier]).length) return false
        const text = normalizeName([`#${item.id}`, item.title, item.affiliation, ...[...item.criminals, ...item.officers].map((person) => person.name)].filter(Boolean).join(' '))
        return tokens.every((token) => text.includes(token))
      }).map(({ id, title, status, finalized, created_at, affiliation }) => ({ id, title, status, finalized, created_at, families: affiliationFamilies(affiliation) })),
    }
    return success(directory)
  } catch (cause: unknown) {
    return routeError(cause)
  }
}
