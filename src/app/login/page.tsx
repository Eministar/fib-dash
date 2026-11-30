'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import Image from 'next/image'
import Link from 'next/link'
import { AlertCircle, LogIn } from 'lucide-react'

import { useAuth } from '@/context/auth-context'

const REMEMBER_KEY = 'fib-discord-remember-login'

/** Nur app-interne Pfade weiterreichen — kein offener Redirect. */
function safeRedirect(value: string | null) {
  if (!value || !value.startsWith('/') || value.startsWith('//') || /[\\\u0000-\u001f]/.test(value)) return ''
  return value
}

const dateFormat = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })
const timeFormat = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' })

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
    const saved = window.localStorage.getItem(REMEMBER_KEY)
    if (saved !== null) setRemember(saved === '1')

    const params = new URLSearchParams(window.location.search)
    setError(params.get('error') ?? '')
    setRedirect(safeRedirect(params.get('redirect')))
  }, [])

  const startDiscordLogin = () => {
    setPending(true)
    window.localStorage.setItem(REMEMBER_KEY, remember ? '1' : '0')
    const query = new URLSearchParams({ remember: remember ? '1' : '0' })
    if (redirect) query.set('redirect', redirect)
    window.location.href = `/api/auth/discord/login?${query.toString()}`
  }

  const checking = loading || Boolean(user)

  return (
    <div className="fixed inset-0 flex flex-col items-center overflow-hidden bg-[#07090c] text-[#f2f3f5] select-none">
      <div className="absolute inset-0" style={{ background: 'radial-gradient(90% 70% at 50% 35%, #172231 0%, #0b1017 55%, #04060a 100%)' }} aria-hidden />
      <div className="absolute inset-0 bg-[url(/os/wallpapers/contour.svg)] bg-cover bg-center opacity-45" aria-hidden />

      <header className="relative mt-[11vh] text-center" aria-live="off">
        <p className="min-h-[24px] text-[17px] font-medium text-white/80">{now ? dateFormat.format(now) : ''}</p>
        <p className="mt-1 min-h-[1em] text-[clamp(60px,11vw,112px)] font-semibold leading-none tracking-[-0.035em] tabular-nums [text-shadow:0_2px_24px_rgba(0,0,0,0.35)]">
          {now ? timeFormat.format(now) : ''}
        </p>
      </header>

      <main className="relative mt-auto mb-[9vh] flex w-[min(360px,calc(100vw-32px))] flex-col items-center text-center">
        <div className="relative mb-3 h-[84px] w-[84px] overflow-hidden rounded-full ring-1 ring-white/20 shadow-[0_10px_40px_rgba(0,0,0,0.45)]">
          <Image src="/shield.webp" alt="FIB-Siegel" fill sizes="84px" className="object-cover" priority />
        </div>
        <h1 className="text-[17px] font-semibold tracking-[0.02em]">FIB OS</h1>
        <p className="mt-1 text-[12.5px] text-white/65">
          {redirect && redirect !== '/os' ? 'Anmelden, um die angeforderte Seite zu öffnen.' : 'Federal Investigation Bureau · Mitarbeiter-Anmeldung'}
        </p>

        {error && (
          <div role="alert" className="mt-4 flex w-full items-start gap-2 rounded-[10px] border border-[#ff6b61]/35 bg-[#2a1210]/80 px-3 py-2.5 text-left text-[12.5px] text-[#ffb4ad]">
            <AlertCircle size={15} className="mt-px flex-none" aria-hidden />
            <span>{error} Bitte versuche es erneut.</span>
          </div>
        )}

        <button
          type="button"
          onClick={startDiscordLogin}
          disabled={pending || checking}
          className="mt-5 inline-flex h-11 w-full items-center justify-center gap-2 rounded-[11px] bg-white/92 text-[14px] font-semibold text-[#0b0e12] transition-[background-color,transform] hover:bg-white active:scale-[0.985] disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
        >
          <LogIn size={16} aria-hidden />
          {checking ? 'Sitzung wird geprüft …' : pending ? 'Weiterleitung zu Discord …' : 'Mit Discord anmelden'}
        </button>
        <p className="mt-2 text-[11.5px] text-white/50">Deine Rechte kommen automatisch aus deinen Discord-Rollen.</p>

        <label className="mt-4 flex items-center gap-2 text-[12.5px] text-white/80">
          <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} className="h-4 w-4 accent-[#8ea4bb]" />
          Angemeldet bleiben (30 Tage)
        </label>

        <Link href="/besucherportal" className="mt-5 text-[12px] text-white/55 underline-offset-4 transition-colors hover:text-white hover:underline">
          Besucherportal öffnen
        </Link>
      </main>
    </div>
  )
}
