import type { ReactNode } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import './public-portal.css'

export type PublicSection = 'start' | 'bewerbung' | 'presse' | 'aushang'

const PUBLIC_LINKS: { id: PublicSection; label: string; href: string }[] = [
  { id: 'start', label: 'Startseite', href: '/besucherportal' },
  { id: 'bewerbung', label: 'Bewerbung', href: '/besucherportal/bewerbung' },
  { id: 'presse', label: 'Pressemitteilungen', href: '/besucherportal/presse' },
  { id: 'aushang', label: 'Schwarzes Brett', href: '/aushang' },
]

export function PublicShell({ active, actions, children }: { active?: PublicSection; actions?: ReactNode; children: ReactNode }) {
  const section = PUBLIC_LINKS.find(link => link.id === active)

  return (
    <div className="public-retro">
      <div className="public-retro-frame">
        <header>
          <div className="public-retro-utility">
            <span>Federal Investigation Bureau · Nerowood</span>
            <div>{actions ?? <Link href="/os">Zum FIB-Dienstrechner</Link>}</div>
          </div>
          <Link href="/besucherportal" className="public-retro-masthead">
            <Image src="/home/fib-seal.png" alt="" width={86} height={86} />
            <span>Federal<br className="public-retro-mobile-break" /> Investigation Bureau<small>Öffentliches Besucherportal</small></span>
          </Link>
        </header>
        <div className="public-retro-location">
          <Link href="/besucherportal">Besucherportal</Link><span aria-hidden="true">›</span><span>{section?.label ?? 'Startseite'}</span>
        </div>
        <div className="public-retro-columns">
          <aside className="public-retro-sidebar">
            <nav aria-label="Öffentlicher Bereich">
              <h2 className="public-retro-band">Inhalt</h2>
              <ul>
                {PUBLIC_LINKS.map(link => (
                  <li key={link.id}><Link href={link.href} aria-current={active === link.id ? 'page' : undefined}>{link.label}</Link></li>
                ))}
              </ul>
            </nav>
          </aside>
          <main className="public-retro-main">{children}</main>
        </div>
        <footer className="public-retro-footer">
          <span>Federal Investigation Bureau · Nerowood</span>
          <a href="#portal-seitenanfang">Nach oben ↑</a>
        </footer>
      </div>
      <span id="portal-seitenanfang" className="public-retro-top" />
    </div>
  )
}

export function PublicPageTitle({ title, description }: { title: string; description?: string }) {
  return (
    <div className="public-retro-title">
      <h1>{title}</h1>
      {description && <p>{description}</p>}
    </div>
  )
}
