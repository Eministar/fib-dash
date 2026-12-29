import type { Metadata } from 'next'
import Link from 'next/link'
import { FileText, Lock, Pin, Table2 } from 'lucide-react'
import { prisma } from '@/lib/prisma'
import { PublicPageTitle, PublicShell } from '@/components/portal/public-shell'
import { formatDate } from '@/lib/utils'
import { publicationAccess, publicationViewer } from '@/lib/publications/publications-server'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Schwarzes Brett',
  description: 'Öffentliche Schreiben, Bekanntmachungen und Listen des FIB.',
}

export default async function PublicNoticeBoardPage() {
  const all = await prisma.publication.findMany({
    where: { status: 'PUBLISHED', listed: true },
    orderBy: [{ pinned: 'desc' }, { publishedAt: 'desc' }],
    select: { slug: true, kind: true, title: true, summary: true, pinned: true, publishedAt: true, updatedAt: true, access: true, roleIds: true },
  })
  // Geschlossene Aushänge nur für Berechtigte aufführen; Discord-Rollen nur abfragen, wenn es welche gibt.
  const viewer = all.some((item) => item.access === 'ROLES') ? await publicationViewer() : null
  const items = all.filter((item) => item.access !== 'ROLES' || (viewer && publicationAccess(item, viewer) === 'allowed'))

  return (
    <PublicShell active="aushang">
      <PublicPageTitle title="Schwarzes Brett" description="Öffentliche Schreiben, Bekanntmachungen und Listen des Federal Investigation Bureau." />
      {items.length === 0
        ? <p className="public-retro-box">Derzeit ist nichts ausgehängt.</p>
        : (
          <ul className="public-retro-list">
            {items.map((item) => {
              const Icon = item.kind === 'TABLE' ? Table2 : FileText
              return (
                <li key={item.slug}>
                  <Link href={`/aushang/${item.slug}`} className="flex items-center gap-3">
                    <Icon size={18} className="shrink-0 text-[#42586d]" aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2 font-bold">
                        {item.pinned && <Pin size={13} className="shrink-0 text-[#42586d]" aria-label="Angeheftet" />}
                        {item.access === 'ROLES' && <Lock size={13} className="shrink-0 text-[#42586d]" aria-label="Nur für freigegebene Rollen" />}
                        <span className="truncate">{item.title}</span>
                      </span>
                      {item.summary && <span className="mt-0.5 block truncate font-normal">{item.summary}</span>}
                    </span>
                    <span className="public-retro-meta hidden shrink-0 sm:block">{formatDate(item.publishedAt ?? item.updatedAt)}</span>
                  </Link>
                </li>
              )
            })}
          </ul>
        )}
    </PublicShell>
  )
}
