'use client'

import Image from 'next/image'
import { Lock, LogIn } from 'lucide-react'
import { useState } from 'react'

import { useClock } from './hooks'

export type LockScreenReason = 'manual' | 'idle' | 'expired'

const REMEMBER_KEY = 'fib-discord-remember-login'

const MESSAGES: Record<LockScreenReason, string> = {
  manual: 'Gesperrt. Zum Fortfahren erneut mit Discord bestätigen.',
  idle: 'Wegen Inaktivität automatisch gesperrt.',
  expired: 'Deine Sitzung ist abgelaufen. Bitte melde dich erneut an.',
}

/**
 * Sperrbildschirm. Beim Sperren ist die Sitzung bereits serverseitig beendet
 * und alle Fenster sind entladen – hier liegen keine Daten mehr im DOM.
 * Entsperren läuft über den regulären Discord-Login; danach stellt FIB OS die
 * gespeicherte Fensteranordnung wieder her.
 */
export function LockScreen({ displayName, avatarUrl, reason, onSignOut }: {
  displayName: string | null
  avatarUrl: string | null
  reason: LockScreenReason
  onSignOut?: () => void
}) {
  const now = useClock()
  const [busy, setBusy] = useState(false)

  const unlock = () => {
    setBusy(true)
    let remember = '1'
    try { remember = window.localStorage.getItem(REMEMBER_KEY) === '0' ? '0' : '1' } catch { /* Standard */ }
    const query = new URLSearchParams({ remember, redirect: '/os' })
    window.location.href = `/api/auth/discord/login?${query.toString()}`
  }

  return (
    <div className="os-lock" role="dialog" aria-modal="true" aria-label="Bildschirm gesperrt">
      <div
        className="absolute inset-0 -z-10"
        style={{ background: 'radial-gradient(90% 70% at 50% 35%, #1a2532 0%, #0b1017 55%, #04060a 100%)' }}
        aria-hidden
      />
      <div className="absolute inset-0 -z-10 bg-[url(/os/wallpapers/contour.svg)] bg-cover bg-center opacity-40" aria-hidden />
      <p className="mt-[12vh] text-[17px] font-medium text-white/80">
        {now.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })}
      </p>
      <p className="os-lock-clock mt-1">{now.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}</p>

      <div className="mt-auto mb-[12vh] flex w-[min(340px,calc(100vw-32px))] flex-col items-center text-center">
        <div className="relative mb-3 h-[76px] w-[76px] overflow-hidden rounded-full ring-1 ring-white/25">
          {avatarUrl ? (
            <span className="block h-full w-full bg-cover bg-center" style={{ backgroundImage: `url(${avatarUrl})` }} aria-hidden />
          ) : (
            <Image src="/shield.webp" alt="" fill sizes="76px" className="object-cover" />
          )}
        </div>
        <p className="text-[16px] font-semibold">{displayName ?? 'FIB OS'}</p>
        <p className="mt-1 flex items-center gap-1.5 text-[12.5px] text-white/70" role="status">
          <Lock size={12} aria-hidden />
          {MESSAGES[reason]}
        </p>
        <button
          type="button"
          onClick={unlock}
          disabled={busy}
          autoFocus
          className="mt-5 inline-flex h-10 w-full items-center justify-center gap-2 rounded-[10px] bg-white/90 text-[13.5px] font-semibold text-[#0b0e12] transition-[background-color,transform] hover:bg-white active:scale-[0.98] disabled:opacity-60"
        >
          <LogIn size={15} aria-hidden />
          {busy ? 'Weiterleitung zu Discord …' : 'Mit Discord entsperren'}
        </button>
        {onSignOut && (
          <button type="button" onClick={onSignOut} className="mt-3 text-[12px] text-white/60 hover:text-white">
            Anderer Benutzer
          </button>
        )}
      </div>
    </div>
  )
}
