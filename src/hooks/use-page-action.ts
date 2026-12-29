'use client'

import { useSearchParams } from 'next/navigation'
import { useEffect, useRef } from 'react'

const PARAM = 'action'

/** Startet eine Seitenaktion (z. B. „Anlage-Dialog öffnen“) aus der Suche: öffnet die Seite mit `?action=…`. */
export function startPageAction(path: string, action: string, navigate: (href: string) => void) {
  navigate(`${path}?${PARAM}=${encodeURIComponent(action)}`)
}

/**
 * Gegenstück auf der Zielseite: ruft `handler` genau einmal auf, sobald die
 * Aktion angefordert wurde und die Seite bereit ist (`ready`, z. B. Daten und
 * Rechte geladen). Danach verschwindet der Parameter aus der URL, damit ein
 * Reload den Dialog nicht erneut öffnet.
 */
export function usePageAction(action: string, handler: () => void, ready = true) {
  const params = useSearchParams()
  const handlerRef = useRef(handler)

  useEffect(() => {
    handlerRef.current = handler
  })

  useEffect(() => {
    // Die Adresse selbst lesen: `params` kann nach dem Entfernen noch den alten Stand haben.
    const url = new URL(window.location.href)
    if (!ready || url.searchParams.get(PARAM) !== action) return
    url.searchParams.delete(PARAM)
    // Der Dialog gehört zur Verwaltungsansicht der Akte; ohne `view` würde sie wieder schließen.
    if (/^\/agents\/[^/]+$/.test(url.pathname)) url.searchParams.set('view', 'verwaltung')
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
    handlerRef.current()
  }, [action, params, ready])
}
