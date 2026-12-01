'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { AlertCircle, ArrowRight } from 'lucide-react'
import Image from 'next/image'

import { SessionScreen } from '@/components/os/session-screen'
import { useAuth } from '@/context/auth-context'

const REMEMBER_KEY = 'fib-discord-remember-login'

/** Nur app-interne Pfade weiterreichen — kein offener Redirect. */
function safeRedirect(value: string | null) {
  if (!value || !value.startsWith('/') || value.startsWith('//') || /[\\\u0000-\u001f]/.test(value)) return ''
  return value
}

function useMinuteClock() {
  const [now, setNow] = useState<Date | null>(null)
  useEffect(() => {
    let timer: number
    const tick = () => {
      const date = new Date()
      setNow(date)
      timer = window.setTimeout(tick, 60_000 - (date.getSeconds() * 1000 + date.getMilliseconds()) + 5)
    }
    tick()
    return () => window.clearTimeout(timer)
  }, [])
  return now
}

/**
 * Anmeldebildschirm von FIB OS. Die Anmeldung selbst bleibt unverändert der
 * Discord-OAuth-Flow; danach geht es direkt auf den Schreibtisch – oder auf
 * die angeforderte Seite, die dann im passenden Fenster aufgeht.
 */
export default function LoginPage() {
  const [remember, setRemember] = useState(true)
  const [error, setError] = useState('')
  const [redirect, setRedirect] = useState('')
  const [pending, setPending] = useState(false)
  const { user, loading } = useAuth()
  const router = useRouter()
  const now = useMinuteClock()

  // Schon angemeldet: nicht erneut nach Discord schicken, sondern direkt weiter.
  useEffect(() => {
    if (!loading && user) router.replace(redirect || '/os')
  }, [loading, user, redirect, router])

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(REMEMBER_KEY)
      if (saved !== null) setRemember(saved === '1')
    } catch { /* Standardwert verwenden */ }

    const params = new URLSearchParams(window.location.search)
    setError(params.get('error') ?? '')
    setRedirect(safeRedirect(params.get('redirect')))
  }, [])

  const startDiscordLogin = () => {
    setPending(true)
    try { window.localStorage.setItem(REMEMBER_KEY, remember ? '1' : '0') } catch { /* Anmelden bleibt möglich */ }
    const query = new URLSearchParams({ remember: remember ? '1' : '0' })
    if (redirect) query.set('redirect', redirect)
    window.location.href = `/api/auth/discord/login?${query.toString()}`
  }

  const checking = loading || Boolean(user)

  return (
    <SessionScreen now={now} status="Arbeitsplatz gesperrt" centered>
      <main>
        <h1>Dienstanmeldung</h1>
        <p className="fib-session-description">
          {redirect && redirect !== '/os' ? 'Melden Sie sich an, um die angeforderte Ansicht zu öffnen.' : 'Melden Sie sich mit Ihrem Discord-Konto am Dienstrechner an.'}
        </p>

        {error && (
          <div role="alert" className="fib-session-error">
            <AlertCircle size={15} aria-hidden />
            <span>{error} Bitte versuchen Sie es erneut.</span>
          </div>
        )}

        <button
          type="button"
          onClick={startDiscordLogin}
          disabled={pending || checking}
          className="fib-session-primary"
        >
          <Image src="/os/discord-symbol.svg" width={19} height={15} alt="" unoptimized />
          {checking ? 'Sitzung wird geprüft …' : pending ? 'Weiterleitung zu Discord …' : 'Mit Discord anmelden'}
          <ArrowRight size={17} aria-hidden />
        </button>

        <label className="fib-session-remember">
          <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />
          Angemeldet bleiben (30 Tage)
        </label>

        <Link href="/besucherportal" className="fib-session-link">
          Besucherportal öffnen
        </Link>
        <Link href="/os?power=off" className="fib-session-link ml-4">
          Zum Einschaltbildschirm
        </Link>
      </main>
    </SessionScreen>
  )
}
