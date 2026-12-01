'use client'

import { ArrowRight, Lock } from 'lucide-react'
import { useState } from 'react'

import { useClock } from './hooks'
import { SessionScreen } from './session-screen'

export type LockScreenReason = 'manual' | 'idle' | 'expired'

const REMEMBER_KEY = 'fib-discord-remember-login'

const MESSAGES: Record<LockScreenReason, string> = {
  manual: 'Gesperrt. Zum Fortfahren erneut mit Discord bestätigen.',
  idle: 'Wegen Inaktivität automatisch gesperrt.',
  expired: 'Ihre Sitzung ist abgelaufen. Bitte melden Sie sich erneut an.',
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
    <SessionScreen now={now} status="Arbeitsplatz gesperrt" locked>
        <div className="fib-session-icon" style={avatarUrl ? { backgroundImage: `url("${avatarUrl}")` } : undefined}>{!avatarUrl && <Lock size={23} aria-hidden />}</div>
        <h1>{displayName ?? 'Arbeitsplatz gesperrt'}</h1>
        <p className="fib-session-description" role="status">{MESSAGES[reason]}</p>
        <button
          type="button"
          onClick={unlock}
          disabled={busy}
          autoFocus
          className="fib-session-primary"
        >
          {busy ? 'Weiterleitung zu Discord …' : 'Mit Discord entsperren'}
          <ArrowRight size={17} aria-hidden />
        </button>
        {onSignOut && (
          <button type="button" onClick={onSignOut} className="fib-session-link">
            Anderer Benutzer
          </button>
        )}
    </SessionScreen>
  )
}
