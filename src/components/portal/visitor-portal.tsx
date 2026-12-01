'use client'

import { useMemo } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { useAuth } from '@/context/auth-context'
import { useFetch } from '@/hooks/use-fetch'
import { formatDate, formatDateTime } from '@/lib/utils'
import { JOB_APPLICATION_STATUS_META, type JobApplicationStatusValue } from '@/lib/hr/job-applications'
import { renderMarkdown } from '@/lib/core/markdown'
import { pressReleaseExcerpt } from '@/lib/publications/press-releases'
import { PublicPageTitle, PublicShell } from '@/components/portal/public-shell'

interface PublicPressRelease {
  id: string
  title: string
  summary: string | null
  content: string
  imageUrl: string | null
  imageAlt: string | null
  publishedAt: string | null
  createdAt: string
}

interface PortalApplication {
  caseNumber: string | null
  status: JobApplicationStatusValue
  statusText: string
  updatedAt: string
}

type Section = 'start' | 'bewerbung' | 'presse'

const START_ITEMS = [
  { href: '/besucherportal/bewerbung', title: 'Bewerbung und Bearbeitungsstand', description: 'Reichen Sie Ihre Bewerbung ein oder rufen Sie den aktuellen Stand ab.' },
  { href: '/besucherportal/presse', title: 'Pressemitteilungen', description: 'Lesen Sie die offiziellen Mitteilungen des Bureaus.' },
  { href: '/aushang', title: 'Schwarzes Brett', description: 'Öffentliche Schreiben, Bekanntmachungen und Listen.' },
]

export function VisitorPortal({ section = 'start', pressId }: { section?: Section; pressId?: string }) {
  const { user, loading: authLoading, logout } = useAuth()
  const press = useFetch<PublicPressRelease[]>(section === 'presse' ? '/api/press-releases' : null, 120_000)
  const application = useFetch<{ application: PortalApplication | null }>(section === 'bewerbung' && !authLoading && user ? '/api/applications/me' : null)
  const article = press.data?.find(item => item.id === pressId)
  const html = useMemo(() => article ? renderMarkdown(article.content) : '', [article])
  const currentApplication = application.data?.application

  const actions = user
    ? <>
      {user.permissions.some(permission => permission !== 'password:change') && <Link href="/os">Zum FIB-Dienstrechner</Link>}
      <button type="button" onClick={() => void logout()}>Abmelden</button>
    </>
    : undefined

  return <PublicShell active={section} actions={actions}>
    {section === 'start' && <section>
      <PublicPageTitle title="Willkommen beim FIB" />
      <div className="public-retro-intro">
        <p>Hier können Sie sich beim Federal Investigation Bureau bewerben, Ihre Bewerbung verfolgen und öffentliche Bekanntmachungen des Bureaus in Nerowood lesen.</p>
        <figure>
          <Image src="/home/banner.png" alt="FIB-Ermittlungsteam im nächtlichen Nerowood" width={224} height={125} />
          <figcaption>Einsatzbild des Federal Investigation Bureau</figcaption>
        </figure>
      </div>
      <h2 className="public-retro-band">Öffentliche Dienste</h2>
      <ul className="public-retro-list">
        {START_ITEMS.map(item => <li key={item.href}>
          <Link href={item.href}>{item.title}</Link>
          <p>{item.description}</p>
        </li>)}
      </ul>
    </section>}

    {section === 'bewerbung' && <section>
      <PublicPageTitle title="Ihre Bewerbung" description="Reichen Sie Ihre Bewerbung ein oder prüfen Sie den Bearbeitungsstand." />
      {authLoading ? <p role="status">Anmeldung wird geprüft …</p> : !user ? <>
        <h2 className="public-retro-band">Anmeldung zum Bewerbungsverfahren</h2>
        <div className="public-retro-box">
          <p className="mb-3">Ihre Bewerbung wird mit Ihrem Discord-Konto verknüpft. So können Sie den Bearbeitungsstand später wieder aufrufen.</p>
          <a href="/api/auth/discord/login?mode=application&remember=1" className="public-retro-button">Mit Discord fortfahren</a>
        </div>
      </> : <>
        <h2 className="public-retro-band">Bearbeitungsstand</h2>
        {application.loading && !application.data ? <p role="status" className="public-retro-box">Ihre Bewerbung wird geladen …</p> : application.error ? <PortalError message={application.error} retry={application.refetch} /> : <div className="public-retro-box">
          {currentApplication ? <>
            <p><strong>{JOB_APPLICATION_STATUS_META[currentApplication.status].label}</strong>{currentApplication.caseNumber && <> · {currentApplication.caseNumber}</>}</p>
            <p>{currentApplication.statusText}</p>
            <p className="public-retro-meta">Aktualisiert am {formatDateTime(currentApplication.updatedAt)}</p>
          </> : <p>Sie haben noch keine Bewerbung eingereicht.</p>}
        </div>}
        {(!application.loading || application.data) && !application.error && <Link href="/bewerbung" className="public-retro-button mt-3">{currentApplication ? 'Bewerbung ansehen' : 'Bewerbung beginnen'}</Link>}
      </>}
    </section>}

    {section === 'presse' && <section>
      {pressId && <Link href="/besucherportal/presse" className="mb-3 inline-block">‹ Alle Mitteilungen</Link>}
      {!pressId && <PublicPageTitle title="Pressemitteilungen" description="Offizielle Veröffentlichungen des Federal Investigation Bureau." />}
      {press.loading && !press.data ? <p role="status">Mitteilungen werden geladen …</p> : press.error ? <PortalError message={press.error} retry={press.refetch} /> : pressId ? article ? <article>
        <PublicPageTitle title={article.title} />
        <p className="public-retro-meta">Veröffentlicht am {formatDate(article.publishedAt ?? article.createdAt)}</p>
        {article.imageUrl && <div className="public-retro-article"><Image unoptimized src={article.imageUrl} alt={article.imageAlt ?? article.title} width={900} height={450} /></div>}
        {article.summary && <p className="public-retro-article"><strong>{article.summary}</strong></p>}
        <div className="public-retro-content markdown-document" dangerouslySetInnerHTML={{ __html: html }} />
      </article> : <p>Diese Mitteilung ist nicht verfügbar.</p> : <>
        <h2 className="public-retro-band">Veröffentlichungen</h2>
        {press.data?.length ? <ul className="public-retro-list">
          {press.data.map(item => <li key={item.id}>
            <p className="public-retro-meta">{formatDate(item.publishedAt ?? item.createdAt)}</p>
            <h2><Link href={'/besucherportal/presse/' + item.id}>{item.title}</Link></h2>
            <p>{item.summary || pressReleaseExcerpt(item.content)}</p>
          </li>)}
        </ul> : <p className="public-retro-box">Es wurden noch keine Mitteilungen veröffentlicht.</p>}
      </>}
    </section>}
  </PublicShell>
}

function PortalError({ message, retry }: { message: string; retry: () => Promise<void> }) {
  return <div role="alert" className="public-retro-box"><p>{message}</p><button className="public-retro-button mt-3" type="button" onClick={() => void retry()}>Erneut laden</button></div>
}
