'use client'

import { useEffect, useState, useSyncExternalStore } from 'react'

import { getConnectionState, reportConnection, subscribeConnection, type ConnectionState } from '@/lib/core/connection-status'

/** Uhrzeit, minutengenau – rendert genau zum Minutenwechsel neu. */
export function useClock(resolution: 'minute' | 'second' = 'minute') {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    let timer: number
    const tick = () => {
      const date = new Date()
      setNow(date)
      const delay = resolution === 'second' ? 1000 - date.getMilliseconds() : 60_000 - (date.getSeconds() * 1000 + date.getMilliseconds())
      timer = window.setTimeout(tick, delay + 5)
    }
    tick()
    return () => window.clearTimeout(timer)
  }, [resolution])
  return now
}

const SERVER_STATE: ConnectionState = { failing: false, lastOkAt: null }

function subscribeOnline(notify: () => void) {
  window.addEventListener('online', notify)
  window.addEventListener('offline', notify)
  return () => {
    window.removeEventListener('online', notify)
    window.removeEventListener('offline', notify)
  }
}

export type ConnectionStatus = 'online' | 'degraded' | 'offline'

/**
 * Echter Verbindungsstatus: Browser online/offline plus Erreichbarkeit des
 * Servers. Gemessen wird an `/api/version` (ohne Datenbank, ohne Login) und
 * an jedem Datenabruf, der über `useFetch` läuft.
 */
export function useConnectionStatus(): { status: ConnectionStatus; lastOkAt: number | null } {
  const connection = useSyncExternalStore(subscribeConnection, getConnectionState, () => SERVER_STATE)
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true)

  useEffect(() => {
    let stopped = false
    const ping = async () => {
      if (document.visibilityState !== 'visible') return
      try {
        const response = await fetch('/api/version', { cache: 'no-store' })
        if (!stopped) reportConnection(response.ok)
      } catch {
        if (!stopped) reportConnection(false)
      }
    }
    const interval = window.setInterval(ping, 45_000)
    window.addEventListener('online', ping)
    return () => {
      stopped = true
      window.clearInterval(interval)
      window.removeEventListener('online', ping)
    }
  }, [])

  return { status: !online ? 'offline' : connection.failing ? 'degraded' : 'online', lastOkAt: connection.lastOkAt }
}

export const CONNECTION_LABELS: Record<ConnectionStatus, string> = {
  online: 'Verbunden',
  degraded: 'Server nicht erreichbar',
  offline: 'Keine Internetverbindung',
}

/** System-Farbschema, für „Automatisch“. */
export function useSystemDark() {
  return useSyncExternalStore(
    (notify) => {
      const media = window.matchMedia('(prefers-color-scheme: dark)')
      media.addEventListener('change', notify)
      return () => media.removeEventListener('change', notify)
    },
    () => window.matchMedia('(prefers-color-scheme: dark)').matches,
    () => true,
  )
}
