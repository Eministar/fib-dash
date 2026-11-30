'use client'

import { createContext, useContext, type MouseEvent, type PointerEvent } from 'react'

export interface WindowChrome {
  windowId: string
  focused: boolean
  /** Aktueller Pfad des Fensters (native Apps steuern damit ihre Ansicht). */
  path: string | null
  props?: Record<string, string>
  maximizable: boolean
  mode: 'normal' | 'maximized' | 'snapped' | 'fullscreen'
  /** Ziehen, Doppelklick, Kontextmenü – auf jede Fläche legen, die als Titelleiste dient. */
  dragHandlers: {
    onPointerDown: (event: PointerEvent) => void
    onDoubleClick: (event: MouseEvent) => void
    onContextMenu: (event: MouseEvent) => void
  }
  close: () => void
  minimize: () => void
  zoom: () => void
  /** Interne Navigation einer nativen App: Pfad + Titel ins Fenster schreiben (Wiederherstellung, Deep Links). */
  navigate: (path: string, title?: string) => void
  /** Ungespeicherte Eingaben melden. */
  setDirty: (dirty: boolean) => void
}

const ChromeContext = createContext<WindowChrome | null>(null)
export const WindowChromeProvider = ChromeContext.Provider

export function useWindowChrome() {
  const chrome = useContext(ChromeContext)
  if (!chrome) throw new Error('useWindowChrome außerhalb eines Fensters')
  return chrome
}

/** Fensterknöpfe rechts: Minimieren, Maximieren/Wiederherstellen, Schließen. */
export function TrafficLights({ chrome }: { chrome: WindowChrome }) {
  const maximized = chrome.mode === 'maximized' || chrome.mode === 'fullscreen'
  return (
    <div className="os-caption" role="group" aria-label="Fenstersteuerung" onPointerDown={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}>
      <button type="button" aria-label="Minimieren" title="Minimieren" onClick={chrome.minimize}>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden><path d="M0 5h10" stroke="currentColor" strokeWidth="1" /></svg>
      </button>
      <button type="button" aria-label={maximized ? 'Wiederherstellen' : 'Maximieren'} title={maximized ? 'Wiederherstellen' : 'Maximieren'} disabled={!chrome.maximizable} onClick={chrome.zoom}>
        {maximized ? (
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden fill="none" stroke="currentColor" strokeWidth="1"><rect x="0.5" y="2.5" width="7" height="7" rx="1" /><path d="M2.5 2.5V1.5a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-1" /></svg>
        ) : (
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden fill="none" stroke="currentColor" strokeWidth="1"><rect x="0.5" y="0.5" width="9" height="9" rx="1.5" /></svg>
        )}
      </button>
      <button type="button" data-kind="close" aria-label="Schließen" title="Schließen" onClick={chrome.close}>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden><path d="M0 0l10 10M10 0L0 10" stroke="currentColor" strokeWidth="1" /></svg>
      </button>
    </div>
  )
}
