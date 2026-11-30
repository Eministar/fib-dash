'use client'

import { Bell, Timer } from 'lucide-react'
import { useState } from 'react'

import { useFetch } from '@/hooks/use-fetch'
import { NOTIFICATION_KIND_LABELS, type NotificationKind } from '@/lib/core/notifications'

import { useOs } from './core/os-context'
import { useClock } from './hooks'

interface DutyState {
  mode: string
  linked: boolean
  session: { id: string; clockInAt: string; activityCheckDeadline: string | null } | null
}

function isoWeek(date: Date) {
  const target = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()))
  const day = target.getUTCDay() || 7
  target.setUTCDate(target.getUTCDate() + 4 - day)
  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1))
  return Math.ceil(((target.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7)
}

function formatDuration(ms: number) {
  const minutes = Math.max(0, Math.floor(ms / 60_000))
  const hours = Math.floor(minutes / 60)
  return `${hours}:${String(minutes % 60).padStart(2, '0')} h`
}

export function ClockWidget() {
  const now = useClock()
  return (
    <section className="os-widget os-surface" aria-label="Uhrzeit und Datum">
      <p className="os-mono text-[40px] font-semibold leading-none tracking-[-0.03em]">
        {now.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}
      </p>
      <p className="mt-2 text-[13px] text-[color:var(--os-text-2)]">
        {now.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })}
        <span className="os-mono ml-2 text-[color:var(--os-text-3)]">KW {isoWeek(now)}</span>
      </p>
    </section>
  )
}

/** Stempeluhr direkt auf dem Schreibtisch – derselbe Endpunkt wie die Dienstzeiten-Seite. */
export function DutyWidget() {
  const { wm, apps } = useOs()
  const { data, error, setData } = useFetch<DutyState>('/api/duty-times/me', 60_000)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const now = useClock()
  if (!data?.linked && !error) return null
  if (!data) return null

  const act = async (action: 'clock-in' | 'clock-out' | 'confirm') => {
    setBusy(true)
    setMessage(null)
    try {
      const response = await fetch('/api/duty-times/me', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, sessionId: data.session?.id }),
      })
      const json = await response.json() as { success: boolean; data?: DutyState; error?: string }
      if (!response.ok || !json.success || !json.data) throw new Error(json.error || 'Aktion fehlgeschlagen')
      setData(json.data)
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : 'Aktion fehlgeschlagen')
    } finally {
      setBusy(false)
    }
  }

  const session = data.session
  const manual = data.mode === 'manual'
  const hasDutyApp = apps.some((app) => app.id === 'duty')

  return (
    <section className="os-widget os-surface" aria-label="Dienststatus">
      <div className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-[0.07em] text-[color:var(--os-text-3)]">
        <Timer size={13} aria-hidden />
        Dienst
      </div>
      {manual ? (
        <>
          <p className="mt-2 flex items-center gap-2 text-[15px] font-semibold">
            <span className="h-2 w-2 rounded-full" style={{ background: session ? 'var(--os-success)' : 'var(--os-text-3)' }} aria-hidden />
            {session ? 'Im Dienst' : 'Außer Dienst'}
          </p>
          {session && (
            <p className="mt-1 text-[12.5px] text-[color:var(--os-text-2)]">
              seit {new Date(session.clockInAt).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} ·{' '}
              <span className="os-mono">{formatDuration(now.getTime() - new Date(session.clockInAt).getTime())}</span>
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            {session?.activityCheckDeadline && (
              <button type="button" className="os-button" data-variant="primary" disabled={busy} onClick={() => void act('confirm')}>
                Aktivität bestätigen
              </button>
            )}
            <button type="button" className="os-button" data-variant={session ? undefined : 'primary'} disabled={busy} onClick={() => void act(session ? 'clock-out' : 'clock-in')}>
              {session ? 'Ausstempeln' : 'Einstempeln'}
            </button>
          </div>
        </>
      ) : (
        <p className="mt-2 text-[12.5px] leading-5 text-[color:var(--os-text-2)]">Dienstzeiten werden automatisch erfasst.</p>
      )}
      {message && <p role="alert" className="mt-2 text-[12px] text-[color:var(--os-danger)]">{message}</p>}
      {hasDutyApp && (
        <button type="button" className="mt-3 text-[12px] text-[color:var(--os-accent)] hover:underline" onClick={() => wm.openApp('duty')}>
          Dienstzeiten öffnen
        </button>
      )}
    </section>
  )
}

export function NotificationsWidget() {
  const { notifications, wm } = useOs()
  const items = (notifications.inbox?.items ?? []).filter((item) => !item.read).slice(0, 3)
  const unread = notifications.inbox?.unreadCount ?? 0
  return (
    <section className="os-widget os-surface" aria-label="Ungelesene Mitteilungen">
      <button type="button" className="flex w-full items-center gap-2 text-left text-[12px] font-semibold uppercase tracking-[0.07em] text-[color:var(--os-text-3)]" onClick={() => wm.setPanel('notifications')}>
        <Bell size={13} aria-hidden />
        Mitteilungen
        <span className="os-mono ml-auto text-[13px] normal-case tracking-normal text-[color:var(--os-text)]">{unread}</span>
      </button>
      {items.length === 0 ? (
        <p className="mt-2 text-[12.5px] text-[color:var(--os-text-2)]">Keine ungelesenen Mitteilungen.</p>
      ) : (
        <ul className="mt-2 space-y-1.5">
          {items.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                className="w-full rounded-[7px] px-1.5 py-1 text-left hover:bg-[color:var(--os-hover)]"
                onClick={() => {
                  if (item.href) wm.openPath(item.href)
                  void notifications.markRead([item.id])
                }}
              >
                <span className="block text-[11px] text-[color:var(--os-text-3)]">{NOTIFICATION_KIND_LABELS[item.kind as NotificationKind] ?? 'Mitteilung'}</span>
                <span className="block truncate text-[12.5px] font-medium">{item.title}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
