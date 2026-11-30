'use client'

import { Minus, Plus, X } from 'lucide-react'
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

/** Die drei Ampelknöpfe – Schließen, Minimieren, Zoomen (Alt/⌥ = Vollbild). */
export function TrafficLights({ chrome }: { chrome: WindowChrome }) {
  return (
    <div className="os-traffic" role="group" aria-label="Fenstersteuerung" onPointerDown={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}>
      <button type="button" className="os-light" data-kind="close" aria-label="Schließen" onClick={chrome.close}>
        <X size={8} strokeWidth={3} />
      </button>
      <button type="button" className="os-light" data-kind="min" aria-label="Minimieren" onClick={chrome.minimize}>
        <Minus size={8} strokeWidth={3} />
      </button>
      <button
        type="button"
        className="os-light"
        data-kind="max"
        aria-label={chrome.mode === 'maximized' ? 'Verkleinern' : 'Zoomen'}
        disabled={!chrome.maximizable}
        onClick={chrome.zoom}
      >
        <Plus size={8} strokeWidth={3} />
      </button>
    </div>
  )
}
