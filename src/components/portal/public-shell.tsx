'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import Image from 'next/image'
import Link from 'next/link'

import { ThemeToggle } from '@/components/ui/theme-toggle'
import { useInsideDashboard } from '@/components/os/core/os-context'
import { useAuth } from '@/context/auth-context'
import { useFetch } from '@/hooks/use-fetch'
import { IMPRINT_URL } from '@/lib/site'
import './public-portal.css'

export type PublicSection = 'start' | 'bewerbung' | 'presse' | 'aushang'

export const PUBLIC_LINKS: { id: PublicSection; label: string; href: string }[] = [
  { id: 'start', label: 'Startseite', href: '/' },
  { id: 'bewerbung', label: 'Bewerbung', href: '/besucherportal/bewerbung' },
  { id: 'presse', label: 'Pressemitteilungen', href: '/besucherportal/presse' },
  { id: 'aushang', label: 'Schwarzes Brett', href: '/aushang' },
]

const REMEMBER_KEY = 'fib-discord-remember-login'

/** Nur app-interne Pfade weiterreichen, kein offener Redirect. */
function safeRedirect(value: string | null) {
  if (!value || !value.startsWith('/') || value.startsWith('//') || /[\\\u0000-\u001f]/.test(value)) return ''
  return value
}

/** Öffentliche Seite. Angemeldete Agents sehen denselben Inhalt im Rahmen des Dashboards. */
export function PublicShell({ active, children }: { active?: PublicSection; children: ReactNode }) {
  if (useInsideDashboard()) {
    return <div className="public-retro"><div className="public-retro-main">{children}</div></div>
  }
  return <PublicFrame active={active}>{children}</PublicFrame>
}

function PublicFrame({ active, children }: { active?: PublicSection; children: ReactNode }) {
  const section = PUBLIC_LINKS.find(link => link.id === active)
  const { user, loading, logout, setupRequired } = useAuth()
  // Katalog-Leser haben kein Dashboard-Recht, dürfen aber die Bodycams sehen.
  const { data: bodycam } = useFetch<{ allowed: boolean }>(user ? '/api/investigations/clips/access' : null)
  const pathname = usePathname()
  const router = useRouter()
  const [remember, setRemember] = useState(true)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [redirect, setRedirect] = useState('')

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(REMEMBER_KEY)
      if (saved !== null) setRemember(saved === '1')
    } catch { /* Standardwert verwenden */ }
    const params = new URLSearchParams(window.location.search)
    setError(params.get('error') ?? '')
    setRedirect(safeRedirect(params.get('redirect')))
  }, [pathname])

  // Schon angemeldet: nicht erneut nach Discord schicken, sondern direkt weiter.
  useEffect(() => {
    if (!loading && user && redirect) router.replace(redirect)
  }, [loading, redirect, router, user])

  const login = () => {
    if (setupRequired) { router.push('/setup'); return }
    setPending(true)
    try { window.localStorage.setItem(REMEMBER_KEY, remember ? '1' : '0') } catch { /* Anmelden bleibt möglich */ }
    const query = new URLSearchParams({ remember: remember ? '1' : '0', redirect: redirect || pathname })
    window.location.href = `/api/auth/discord/login?${query}`
  }

  return (
    <div className="public-retro">
      <div className="public-retro-frame">
        <header>
          <div className="public-retro-utility">
            <span>Federal Investigation Bureau · Nerowood</span>
            <div>
              <ThemeToggle />
              {user ? <>
                <span>{user.displayName}</span>
                {bodycam?.allowed && <Link href="/investigations/clips">Bodycams</Link>}
                <button type="button" onClick={() => void logout()}>Abmelden</button>
              </> : <button type="button" onClick={login} disabled={loading || pending}>Anmelden</button>}
            </div>
          </div>
          <Link href="/" className="public-retro-masthead">
            <Image src="/home/fib-seal.png" alt="" width={86} height={86} />
            <span>Federal<br className="public-retro-mobile-break" /> Investigation Bureau<small>Öffentliche Informationen · Nerowood</small></span>
          </Link>
        </header>
        <div className="public-retro-location">
          <Link href="/">Nerowood</Link><span aria-hidden="true">›</span><span>{section?.label ?? 'Startseite'}</span>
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
            {!user && <section className="public-retro-login" aria-labelledby="anmeldung">
              <h2 id="anmeldung" className="public-retro-band">Für Agents</h2>
              <div>
                {error ? <p role="alert">{error} Bitte versuchen Sie es erneut.</p> : redirect && <p>Bitte melden Sie sich an, um die Seite zu öffnen.</p>}
                <button type="button" className="public-retro-button" onClick={login} disabled={loading || pending}>
                  <Image src="/os/discord-symbol.svg" width={17} height={13} alt="" unoptimized />
                  {pending ? 'Weiterleitung …' : 'Mit Discord anmelden'}
                </button>
                <label><input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} /> Angemeldet bleiben</label>
              </div>
            </section>}
          </aside>
          <main className="public-retro-main">{children}</main>
        </div>
        <footer className="public-retro-footer">
          <span>Federal Investigation Bureau · Nerowood</span>
          <a href={IMPRINT_URL} target="_blank" rel="noopener noreferrer">Impressum</a>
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
