import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft, Lock } from 'lucide-react'
import { prisma } from '@/lib/prisma'
import { renderMarkdown } from '@/lib/core/markdown'
import { readTable } from '@/lib/publications/publications'
import { PublicShell } from '@/components/portal/public-shell'
import { publicationAccess, publicationViewer } from '@/lib/publications/publications-server'
import { PublicTable } from '@/components/publications/public-table'
import { formatDate } from '@/lib/utils'

export const dynamic = 'force-dynamic'

type Props = { params: Promise<{ slug: string }> }

// Entwürfe und Archiviertes sind öffentlich nicht erreichbar – auch nicht mit Link.
async function load(slug: string) {
  return prisma.publication.findFirst({ where: { slug, status: 'PUBLISHED' } })
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const publication = await load((await params).slug)
  if (!publication) return { title: 'Aushang nicht gefunden' }
  // Geschlossene Aushänge verraten in Link-Vorschauen nichts über ihren Inhalt.
  if (publication.access === 'ROLES') return { title: 'Geschlossener Aushang', robots: { index: false } }
  return { title: publication.title, description: publication.summary ?? undefined }
}

function Gate({ slug, state }: { slug: string; state: 'login' | 'denied' }) {
  return (
    <div className="public-retro-box">
      <div className="mb-3"><Lock size={20} /></div>
      <h1 className="text-lg font-bold">{state === 'login' ? 'Geschlossener Aushang' : 'Kein Zugriff'}</h1>
      <p className="mt-2 text-[13px] leading-6 text-[#42586d]">
        {state === 'login'
          ? 'Dieser Aushang ist nur für bestimmte Discord-Rollen freigegeben. Melden Sie sich mit Discord an. Danach gelangen Sie zurück zu diesem Aushang.'
          : 'Ihrem Discord-Konto fehlt eine freigegebene Rolle. Wenden Sie sich an die Person, von der Sie den Link erhalten haben.'}
      </p>
      {state === 'login' && (
        <a
          href={`/api/auth/discord/login?mode=contract&remember=1&redirect=${encodeURIComponent(`/aushang/${slug}`)}`}
          className="public-retro-button mt-4"
        >
          Mit Discord anmelden
        </a>
      )}
    </div>
  )
}

export default async function PublicNoticePage({ params }: Props) {
  const publication = await load((await params).slug)
  if (!publication) notFound()
  const access = publicationAccess(publication, await publicationViewer())
  if (access !== 'allowed') return <PublicShell active="aushang"><Gate slug={publication.slug} state={access} /></PublicShell>
  const table = publication.kind === 'TABLE' ? readTable(publication.table) : null
  const html = publication.content.trim() ? renderMarkdown(publication.content) : ''

  return (
    <PublicShell active="aushang">
      <Link href="/aushang" className="mb-3 inline-flex items-center gap-1.5">
        <ArrowLeft size={14} /> Schwarzes Brett
      </Link>
      <header className="public-retro-title">
        <h1 className="flex items-center gap-2">
          {publication.access === 'ROLES' && <Lock size={18} className="shrink-0 text-[#42586d]" aria-label="Geschlossener Aushang" />}
          {publication.title}
        </h1>
        {publication.summary && <p className="mt-2 text-[14px] leading-6 text-[#42586d]">{publication.summary}</p>}
        <p className="public-retro-meta mt-2">
          Veröffentlicht am {formatDate(publication.publishedAt ?? publication.createdAt)}
          {publication.updatedAt > (publication.publishedAt ?? publication.createdAt) && ` · aktualisiert am ${formatDate(publication.updatedAt)}`}
        </p>
      </header>
      {html && (
        <article
          className={`markdown-document public-retro-content ${table ? 'mb-6' : ''}`}
          dangerouslySetInnerHTML={{ __html: html }}
        />
      )}
      {table && <PublicTable table={table} />}
    </PublicShell>
  )
}
