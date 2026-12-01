'use client'

import Image from 'next/image'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useState } from 'react'

import { useAuth } from '@/context/auth-context'
import { SessionRecoveryScreen } from '@/components/auth/session-recovery-screen'
import { LOCK_HINT_KEY, OsProvider } from '@/components/os/core/os-context'
import { LockScreen, type LockScreenReason } from '@/components/os/lock-screen'
import { OsShell } from '@/components/os/os-shell'
import { SessionWelcome } from '@/components/os/session-welcome'
import { WorkstationPower, WorkstationStartup } from '@/components/os/workstation-startup'

const STARTUP_KEY = 'fib-os:workstation-started'
type Startup = 'checking' | 'off' | 'starting' | 'ready'

interface LockHint {
  displayName: string | null
  avatarUrl: string | null
  reason: LockScreenReason
}

function readLockHint(): LockHint | null {
  try {
    const raw = window.sessionStorage.getItem(LOCK_HINT_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<LockHint>
    return {
      displayName: typeof parsed.displayName === 'string' ? parsed.displayName : null,
      avatarUrl: typeof parsed.avatarUrl === 'string' && /^https:\/\//.test(parsed.avatarUrl) ? parsed.avatarUrl : null,
      reason: parsed.reason === 'idle' || parsed.reason === 'expired' ? parsed.reason : 'manual',
    }
  } catch {
    return null
  }
}

function SessionLoadingScreen({ label }: { label: string }) {
  return (
    <div className="fib-boot fixed inset-0 flex flex-col items-center justify-center text-[#eef4ff]" role="status" aria-live="polite">
      <Image src="/home/fib-seal.png" alt="" width={72} height={72} priority />
      <p className="mt-4 text-[24px] font-semibold tracking-[-0.03em]">FIB OS</p>
      <div className="mt-5 h-[3px] w-40 overflow-hidden rounded-full bg-white/10" aria-hidden>
        <div className="h-full w-1/3 animate-[fibos-boot_1.1s_ease-in-out_infinite] rounded-full bg-[#8ea4bb]" />
      </div>
      <p className="mt-3 text-[12px] text-[#c4d2e8]">{label}</p>
      <style>{'@keyframes fibos-boot { 0% { transform: translateX(-100%); } 100% { transform: translateX(300%); } } @media (prefers-reduced-motion: reduce) { [class*="fibos-boot"] { animation: none !important; } }'}</style>
    </div>
  )
}

type Gate = 'checking' | 'ready'

/**
 * Einstieg in FIB OS. Entscheidet vor dem Start: angemeldet? gesperrt?
 * Besucherkonto ohne Rechte? laufende Prüfung? Erst dann startet die Shell.
 */
export default function OsPage() {
  const { user, loading, authError, refreshUser, clearClientCache } = useAuth()
  const router = useRouter()
  const [startup, setStartup] = useState<Startup>('checking')
  const [gate, setGate] = useState<Gate>('checking')
  const [lockHint, setLockHint] = useState<LockHint | null>(null)
  const [hintChecked, setHintChecked] = useState(false)
  const [welcome, setWelcome] = useState<'discord' | 'session' | null>(null)
  const [desktopReady, setDesktopReady] = useState(false)

  useEffect(() => {
    const url = new URL(window.location.href)
    const discordWelcome = url.searchParams.get('welcome') === 'discord'
    // Hochfahren läuft bei jedem Aufruf. Ausnahme: Rückkehr von der
    // Discord-Anmeldung – der Rechner ist da gerade erst hochgefahren.
    let resumed = false
    try {
      resumed = discordWelcome && window.sessionStorage.getItem(STARTUP_KEY) === '1'
      window.sessionStorage.removeItem(STARTUP_KEY)
    } catch { /* Start bleibt möglich. */ }
    setStartup(resumed ? 'ready' : 'off')
    // Die Anmelde-Animation gehört zu jedem Start, nicht nur zur Discord-Anmeldung.
    setWelcome(discordWelcome ? 'discord' : 'session')

    if (!url.searchParams.has('power') && !discordWelcome) return
    url.searchParams.delete('power')
    url.searchParams.delete('welcome')
    window.history.replaceState(window.history.state, '', url)
  }, [])

  const finishStartup = useCallback(() => {
    try { window.sessionStorage.setItem(STARTUP_KEY, '1') } catch { /* Start bleibt möglich. */ }
    setStartup('ready')
  }, [])

  // Neu lesen, sobald die Anmeldung wegfällt – etwa direkt nach dem Sperren.
  useEffect(() => {
    if (user) return
    setLockHint(readLockHint())
    setHintChecked(true)
  }, [user])

  // Abgemeldet und nicht gesperrt: zur Anmeldung, danach zurück ins OS (inkl. Deep Link).
  useEffect(() => {
    if (startup !== 'ready' || loading || user || authError || !hintChecked || lockHint) return
    const target = `${window.location.pathname}${window.location.search}${window.location.hash}`
    router.replace(`/login?redirect=${encodeURIComponent(target)}`)
  }, [authError, hintChecked, loading, lockHint, router, startup, user])

  // Angemeldet: Sperrhinweis verwerfen und Zugangsregeln prüfen.
  useEffect(() => {
    if (startup !== 'ready' || !user) return
    try { window.sessionStorage.removeItem(LOCK_HINT_KEY) } catch { /* ignorieren */ }
    let cancelled = false
    const check = async () => {
      // Während einer Prüfung ist nur der Test erreichbar – wie bisher außerhalb des OS.
      try {
        const response = await fetch('/api/form-test-sessions/active', { cache: 'no-store' })
        const json = await response.json() as { success: boolean; data?: { shareToken?: string } | null }
        if (!cancelled && json.success && json.data?.shareToken) {
          window.location.replace(`/form-tests/${encodeURIComponent(json.data.shareToken)}`)
          return
        }
      } catch { /* Ohne Antwort startet das OS normal; die Testseite sperrt selbst. */ }

      const visitorOnly = !user.permissions.some((permission) => permission !== 'password:change')
      if (visitorOnly) {
        let bodycam = false
        try {
          const response = await fetch('/api/investigations/clips/access', { cache: 'no-store' })
          const json = await response.json() as { success: boolean; data?: { allowed: boolean } }
          bodycam = Boolean(json.success && json.data?.allowed)
        } catch { /* kein Zugriff */ }
        if (!bodycam) {
          if (!cancelled) window.location.replace('/besucherportal')
          return
        }
      }
      if (!cancelled) setGate('ready')
    }
    void check()
    return () => { cancelled = true }
  }, [startup, user])

  const onReady = useCallback(() => setDesktopReady(true), [])
  const finishWelcome = useCallback(() => setWelcome(null), [])

  if (startup === 'checking' || startup === 'off') {
    return <WorkstationPower pending={startup === 'checking'} onStart={() => setStartup('starting')} />
  }
  if (startup === 'starting') return <WorkstationStartup onComplete={finishStartup} />

  if (!user) {
    if (loading || !hintChecked) return <SessionLoadingScreen label="Sitzung wird geprüft …" />
    if (authError) return <SessionRecoveryScreen message={authError} onRetry={refreshUser} onClearCache={clearClientCache} />
    if (lockHint) {
      return (
        <div className="fibos" data-theme="dark" data-accent="steel">
          <LockScreen displayName={lockHint.displayName} avatarUrl={lockHint.avatarUrl} reason={lockHint.reason} onSignOut={() => {
            try { window.sessionStorage.removeItem(LOCK_HINT_KEY) } catch { /* ignorieren */ }
            router.replace('/login?redirect=/os')
          }} />
        </div>
      )
    }
    return <SessionLoadingScreen label="Weiter zur Anmeldung …" />
  }

  if (gate !== 'ready') return <SessionLoadingScreen label="Arbeitsplatz wird vorbereitet …" />

  return (
    <OsProvider user={user} onReady={onReady}>
      <OsShell />
      {welcome && <SessionWelcome via={welcome} ready={desktopReady} onComplete={finishWelcome} />}
    </OsProvider>
  )
}
