'use client'

import { useEffect, useState, ViewTransition } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { ShieldAlert } from 'lucide-react'
import { useAuth } from '@/context/auth-context'
import { AppLoader } from '@/components/ui/loading'
import { SessionRecoveryScreen } from '@/components/auth/session-recovery-screen'
import { Button } from '@/components/ui/button'
import { useFetch } from '@/hooks/use-fetch'
import { visitorRedirectTarget, type BodycamAnswer } from '@/lib/core/visitor-routing'
import { ConnectionBanner } from '@/components/layout/connection-banner'
import { EmbedBridge, useOsEmbedded } from '@/components/os/embed-bridge'
import { getOsHost } from '@/lib/os/embed'

interface ActiveTestSession {
  sessionId: string
  testId: string
  title: string
  shareToken: string
  startedAt: string
  expiresAt: string | null
}

export function DashboardShell({ children }: { children: React.ReactNode }) {
  const { user, loading, authError, refreshUser, clearClientCache } = useAuth()
  const pathname = usePathname()
  const router = useRouter()
  // Seiten laufen als Anwendungen in FIB OS. Außerhalb eines OS-Fensters
  // (Lesezeichen, geteilte Links, Benachrichtigungen) geht es ins OS weiter.
  const embedded = useOsEmbedded()
  // Läuft ein Test, wird eng nachgefragt (Ablaufzeit, Sperre); sonst reicht der
  // normale Takt – vorher fragte jede offene Seite alle 5 s nach.
  const [testRunning, setTestRunning] = useState(false)
  const { data: activeSession, loading: activeSessionLoading } = useFetch<ActiveTestSession | null>(
    !loading && user ? '/api/form-test-sessions/active' : null,
    testRunning ? 5_000 : 30_000,
  )
  useEffect(() => { setTestRunning(Boolean(activeSession)) }, [activeSession])
  // Der Bodycam-Lesezugriff haengt an einer Discord-Rolle, nicht an einer
  // Permission. Ohne diese Abfrage waere ein reiner Katalog-Leser `visitorOnly`
  // und wuerde ins Besucherportal geschoben, obwohl der Katalog fuer ihn offen ist.
  const {
    data: bodycamAccess,
    loading: bodycamAccessLoading,
    error: bodycamAccessError,
  } = useFetch<{ allowed: boolean }>(
    !loading && user ? '/api/investigations/clips/access' : null,
  )
  const visitorOnly = Boolean(user && !user.permissions.some((permission) => permission !== 'password:change'))
  // Nicht an `bodycamAccessLoading` haengen: das meldet `false`, solange die
  // URL noch `null` war, und wuerde eine unbeantwortete Abfrage als "kein
  // Zugriff" durchgehen lassen. Entschieden ist erst, wenn eine Antwort oder
  // ein Fehler vorliegt — ein 403 ist eine Antwort.
  const bodycam: BodycamAnswer = bodycamAccess
    ? (bodycamAccess.allowed ? 'allowed' : 'denied')
    : bodycamAccessError
      ? 'denied'
      : 'pending'
  const bodycamOnly = visitorOnly && bodycam === 'allowed'
  const isBodycamCatalog = pathname === '/investigations/clips' || pathname.startsWith('/investigations/clips/')
  // Ein geteilter Testlink (/form-tests/<token>) ist bewusst KEINE reguläre
  // Dashboard-Seite: Bewerber und frisch eingeladene Agent haben oft noch
  // gar keine Rechte. Vorher landeten genau die im Besucherportal und konnten
  // ihren Test nie öffnen. Die Manage-Ansichten bleiben ausgenommen.
  const isSharedFormTestLink = /^\/form-tests\/(?!manage(?:\/|$))[^/]+\/?$/.test(pathname)

  useEffect(() => {
    if (loading || activeSessionLoading) return
    const target = visitorRedirectTarget({
      visitorOnly,
      bodycam,
      isBodycamCatalog,
      isSharedFormTestLink,
    })
    if (target) router.replace(target)
  }, [
    activeSessionLoading,
    bodycam,
    isBodycamCatalog,
    isSharedFormTestLink,
    loading,
    router,
    visitorOnly,
  ])

  // Abgemeldet ist kein Fehler: direkt zur Anmeldung, danach zurück auf diese Seite.
  const signedOut = !loading && !user && !authError && !isSharedFormTestLink
  useEffect(() => {
    if (!signedOut || embedded === null) return
    // Im OS-Fenster übernimmt der Host: Sperrbildschirm statt Login im Fenster.
    if (embedded) getOsHost()?.sessionExpired(window)
    else router.replace(`/login?redirect=${encodeURIComponent(pathname)}`)
  }, [embedded, signedOut, pathname, router])

  // Außerhalb des OS: an FIB OS übergeben, mit dieser Seite als geöffnetem Fenster.
  const handoff = embedded === false && !!user && !isSharedFormTestLink && !activeSession && !activeSessionLoading
    && (!visitorOnly || bodycam === 'allowed')
  useEffect(() => {
    if (!handoff) return
    const target = `${window.location.pathname}${window.location.search}${window.location.hash}`
    router.replace(target === '/dashboard' ? '/os' : `/os?open=${encodeURIComponent(target)}`)
  }, [handoff, router])

  if (loading || signedOut || embedded === null) return <AppLoader />
  if (!user) {
    // Wer einen geteilten Testlink öffnet, ohne eingeloggt zu sein, hat keine
    // „kaputte Sitzung“ — er war nie angemeldet. Statt des Recovery-Screens
    // bekommt er den Login mit Rücksprung auf genau diesen Link.
    if (isSharedFormTestLink) {
      return (
        <main className="flex min-h-screen items-center justify-center bg-[#000000] px-4 py-10">
          <section className="glass-panel-elevated w-full max-w-md rounded-[14px] border border-[#38383a]/45 p-7 text-center">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-[14px] border border-[#d4d4d4]/30 bg-[#d4d4d4]/12 text-[#d4d4d4]">
              <ShieldAlert size={26} />
            </div>
            <h1 className="text-[19px] font-semibold text-white">Anmeldung erforderlich</h1>
            <p className="mx-auto mt-2 max-w-sm text-[13px] leading-5 text-[#98989d]">
              Melde dich mit Discord an, um diesen Test zu öffnen. Danach landest du automatisch
              wieder hier.
            </p>
            <div className="mt-5 flex justify-center">
              <Link href={`/login?redirect=${encodeURIComponent(pathname)}`}>
                <Button>Zur Anmeldung</Button>
              </Link>
            </div>
          </section>
        </main>
      )
    }

    return (
      <SessionRecoveryScreen
        message={authError}
        onRetry={refreshUser}
        onClearCache={clearClientCache}
      />
    )
  }
  if (activeSessionLoading || bodycamAccessLoading || (visitorOnly && bodycam === 'pending')) return <AppLoader />

  // Katalog-Leser bekommen die normale Shell; die Seitenleiste blendet fuer sie
  // ohnehin nur den Bodycam-Katalog ein.
  if (bodycamOnly && !isBodycamCatalog) return <AppLoader />

  // Nutzer ohne Dashboard-Rechte bekommen den Test ohne Seitenleiste — die
  // hätte für sie ohnehin keinen Inhalt.
  if (visitorOnly && !bodycamOnly) {
    if (!isSharedFormTestLink) return <AppLoader />
    return (
      <main className="min-h-screen bg-[#000000] px-3 pb-10 pt-6 sm:px-6 lg:px-8">{children}</main>
    )
  }

  const activeTestPath = activeSession ? `/form-tests/${activeSession.shareToken}` : ''
  if (activeSession && pathname !== activeTestPath) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#000000] px-4 py-10">
        <section className="glass-panel-elevated w-full max-w-xl rounded-[14px] border border-[#38383a]/45 p-7 text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-[14px] border border-[#d4d4d4]/30 bg-[#d4d4d4]/12 text-[#d4d4d4]">
            <ShieldAlert size={28} />
          </div>
          <h1 className="text-[20px] font-semibold text-white">Du hast gerade einen Test laufen.</h1>
          <p className="mx-auto mt-2 max-w-md text-[13px] leading-5 text-[#98989d]">
            Während der Test aktiv ist, kannst du keine andere Seite im Dashboard öffnen.
          </p>
          <div className="mt-5 flex justify-center">
            <Link href={activeTestPath}>
              <Button>
                Test fortsetzen
              </Button>
            </Link>
          </div>
        </section>
      </main>
    )
  }

  // Ein geteilter Testlink außerhalb des OS: ohne Systemoberfläche, wie eine Prüfungsansicht.
  if (!embedded) {
    if (!isSharedFormTestLink) return <AppLoader />
    return (
      <main className="min-h-screen bg-[#000000] px-3 pb-10 pt-6 sm:px-6 lg:px-8">{children}</main>
    )
  }

  // Im FIB-OS-Fenster: nur der Inhalt. Menüleiste, Suche, Mitteilungen und
  // Navigation stellt das Betriebssystem.
  return (
    <main className="min-h-screen w-full bg-[#000000] px-3 pb-10 pt-4 sm:px-6 lg:px-8 print:bg-white print:p-0">
      <EmbedBridge />
      <ConnectionBanner />
      {/* Nur beim Seitenwechsel überblenden – Datenaktualisierungen laufen nicht über Transitions. */}
      <ViewTransition key={pathname} enter="page-enter" exit="page-exit" default="none">
        <div>{children}</div>
      </ViewTransition>
    </main>
  )
}
