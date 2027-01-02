'use client'

import { CircleUserRound, Clock, FileText, FolderSearch, House, LogOut, Newspaper, Pin, Settings, Shield, UserPlus, Users, type LucideIcon } from 'lucide-react'
import Image from 'next/image'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useState, type ReactNode } from 'react'

import { ConnectionBanner } from '@/components/layout/connection-banner'
import { GlobalSearch } from '@/components/layout/global-search'
import { NotificationBell } from '@/components/layout/notification-bell'
import { ThemeToggle } from '@/components/ui/theme-toggle'
import { useOs } from '@/components/os/core/os-context'
import { PUBLIC_LINKS } from '@/components/portal/public-shell'
import { useAuth } from '@/context/auth-context'
import { IMPRINT_URL } from '@/lib/site'
import { PERSONAL_APPS, dashboardAreas } from '@/lib/dashboard-areas'
import { appPaths } from '@/lib/os/registry'

/** Zeichen im Menü, je Bereich aus dashboard-areas.ts und je öffentlicher Seite aus PUBLIC_LINKS. */
const ICONS: Record<string, LucideIcon> = {
  dienst: Clock, personal: Users, ermittlungen: FolderSearch, dokumente: FileText, units: Shield, verwaltung: Settings,
  bewerbung: UserPlus, presse: Newspaper, aushang: Pin,
}

function MenuIcon({ id }: { id: string }) {
  const Icon = ICONS[id] ?? FileText
  return <Icon size={15} aria-hidden />
}

/** Rahmen aller internen Seiten: Kopf, Menü und Fußzeile wie auf der öffentlichen Startseite. */
export function DashboardFrame({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth()
  const { apps, appForPath, badges } = useOs()
  const pathname = usePathname()
  // Der Pfad merkt sich, wo das Menü geöffnet wurde: nach einem Seitenwechsel ist es wieder zu.
  const [menuPath, setMenuPath] = useState<string | null>(null)
  const areas = dashboardAreas(apps)
  const current = appForPath(pathname)
  const area = areas.find((item) => item.apps.some((app) => app.id === current?.id))
  const publicPage = PUBLIC_LINKS.find((link) => link.href === '/' ? pathname === '/' : pathname.startsWith(link.href))
  const personal = PERSONAL_APPS.flatMap((id) => apps.find((app) => app.id === id) ?? [])
  const waiting = (paths: string[]) => paths.reduce((sum, path) => sum + (badges[path] ?? 0), 0)

  return (
    <div className="fibos dash" data-app-content="light" data-accent="blue" data-device="desktop">
      <a href="#dash-inhalt" className="dash-skip">Zum Inhalt springen</a>
      <div className="dash-frame">
        <header className="dash-header">
          <Link href="/" className="dash-masthead">
            <Image src="/home/fib-seal.png" alt="" width={62} height={62} priority />
            <span>Federal Investigation Bureau<small>Interner Bereich · Nerowood</small></span>
          </Link>
          <div className="dash-location">
            <nav aria-label="Brotkrumen">
              <Link href="/"><House size={14} aria-hidden />Startseite</Link>
              {area && <><span aria-hidden="true">›</span><Link href={area.apps[0].path!}>{area.label}</Link></>}
              {current && <><span aria-hidden="true">›</span><Link href={current.path!} aria-current="page">{current.name}</Link></>}
              {!current && publicPage && publicPage.href !== '/' && <><span aria-hidden="true">›</span><Link href={publicPage.href} aria-current="page">{publicPage.label}</Link></>}
            </nav>
            <button type="button" className="dash-menu-button" aria-expanded={menuPath === pathname} aria-controls="dash-menu" onClick={() => setMenuPath(menuPath === pathname ? null : pathname)}>
              {menuPath === pathname ? 'Menü schließen' : 'Menü'}
            </button>
            <div className="dash-controls">
              <GlobalSearch />
              <NotificationBell />
              <ThemeToggle />
              <Link href="/account"><CircleUserRound size={14} aria-hidden />{user?.displayName ?? 'Mein Konto'}</Link>
              <button type="button" onClick={() => void logout()}><LogOut size={14} aria-hidden />Abmelden</button>
            </div>
          </div>
        </header>
        {/* Nicht in .dash-main: Werkzeuge füllen dort 100 % und würden unten aus dem Rahmen ragen. */}
        <ConnectionBanner />
        <div className="dash-columns">
          <aside id="dash-menu" className="dash-sidebar" data-open={menuPath === pathname}>
            <nav aria-label="Dashboard">
              <h2 className="dash-band">Inhalt</h2>
              <ul>
                <li><Link href="/" aria-current={pathname === '/' ? 'page' : undefined}><House size={15} aria-hidden />Startseite</Link></li>
                {areas.map((item) => {
                  const open = item.id === area?.id
                  const count = waiting(item.apps.flatMap(appPaths))
                  return (
                    <li key={item.id}>
                      <Link href={item.apps[0].path!} data-open={open}>
                        <MenuIcon id={item.id} />
                        {item.label}
                        {!open && count > 0 && <b className="dash-count" title={`${count} offen`}>{count}</b>}
                      </Link>
                      {open && (
                        <ul>
                          {item.apps.map((app) => {
                            const open = waiting(appPaths(app))
                            return (
                              <li key={app.id}>
                                <Link href={app.path!} aria-current={app.id === current?.id ? 'page' : undefined}>
                                  {app.name}
                                  {open > 0 && <b className="dash-count" title={`${open} offen`}>{open}</b>}
                                </Link>
                              </li>
                            )
                          })}
                        </ul>
                      )}
                    </li>
                  )
                })}
              </ul>
              <h2 className="dash-band">Öffentlich</h2>
              <ul>
                {PUBLIC_LINKS.slice(1).map((link) => <li key={link.id}><Link href={link.href} aria-current={link === publicPage ? 'page' : undefined}><MenuIcon id={link.id} />{link.label}</Link></li>)}
              </ul>
            </nav>
          </aside>
          <main id="dash-inhalt" className="dash-main" tabIndex={-1}>{children}</main>
        </div>
        <footer className="dash-footer">
          <span>Federal Investigation Bureau · Nerowood</span>
          <nav aria-label="Weitere Seiten">{personal.map((app) => <Link key={app.id} href={app.path!}>{app.name}</Link>)}<a href={IMPRINT_URL} target="_blank" rel="noopener noreferrer">Impressum</a></nav>
        </footer>
      </div>
    </div>
  )
}
