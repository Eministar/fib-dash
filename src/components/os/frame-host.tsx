'use client'

import { memo, useCallback, useEffect, useRef, useState } from 'react'

import { useOs } from './core/os-context'

const INVERT_STYLE_ID = 'fibos-invert-media'
/** Im Hell-Modus wird der ganze Frame umgekehrt – Fotos, Videos und Karten drehen wir zurück. */
const INVERT_CSS = `img, video, canvas, picture, iframe, svg image, [style*="background-image"], .leaflet-tile, [data-os-keep-colors] { filter: invert(1) hue-rotate(180deg) !important; }`

function applyInvert(frame: HTMLIFrameElement, invert: boolean) {
  try {
    const doc = frame.contentDocument
    if (!doc?.head) return
    const existing = doc.getElementById(INVERT_STYLE_ID)
    if (invert && !existing) {
      const style = doc.createElement('style')
      style.id = INVERT_STYLE_ID
      style.textContent = INVERT_CSS
      doc.head.appendChild(style)
    } else if (!invert && existing) {
      existing.remove()
    }
    doc.documentElement.dataset.osTheme = invert ? 'light' : 'dark'
  } catch { /* fremder Origin – kann nicht vorkommen, aber nie abstürzen */ }
}

/**
 * Bettet eine bestehende Seite ein. Der Frame bleibt beim Minimieren und
 * beim Wechsel der Arbeitsfläche erhalten – Formulare, Scrollpositionen und
 * Dialoge überstehen das unverändert.
 */
export const FrameHost = memo(function FrameHost({ windowId, src, reloadKey, title, invert, interactive }: {
  windowId: string
  src: string
  reloadKey: number
  title: string
  invert: boolean
  interactive: boolean
}) {
  const { wm } = useOs()
  const ref = useRef<HTMLIFrameElement>(null)
  const [loaded, setLoaded] = useState(false)
  const invertRef = useRef(invert)
  useEffect(() => { invertRef.current = invert }, [invert])

  // Bewusst nur beim ersten Rendern bzw. bei hartem Neuladen: spätere
  // Navigation passiert im Frame selbst und darf ihn nicht neu laden.
  const [initialSrc] = useState(src)
  const [srcState, setSrcState] = useState({ key: reloadKey, src: initialSrc })
  if (srcState.key !== reloadKey) {
    setSrcState({ key: reloadKey, src })
    setLoaded(false)
  }

  useEffect(() => {
    const frame = ref.current
    wm.registerFrame(windowId, frame)
    return () => wm.registerFrame(windowId, null)
  }, [windowId, wm, srcState.key])

  useEffect(() => {
    if (ref.current && loaded) applyInvert(ref.current, invert)
  }, [invert, loaded])

  const onLoad = useCallback(() => {
    const frame = ref.current
    if (!frame) return
    setLoaded(true)
    applyInvert(frame, invertRef.current)
    try {
      const win = frame.contentWindow
      const doc = frame.contentDocument
      if (!win || !doc) return
      // Klicks und Tasten im Frame erreichen den Host nicht von selbst.
      doc.addEventListener('pointerdown', () => {
        if (wm.state.focusedId !== windowId) wm.focus(windowId)
        wm.onActivity?.()
      }, true)
      doc.addEventListener('keydown', (event) => {
        wm.onActivity?.()
        if (wm.keyHandler?.(event)) {
          event.preventDefault()
          event.stopPropagation()
        }
      }, true)
      doc.addEventListener('keyup', (event) => wm.keyUpHandler?.(event), true)
      const path = `${win.location.pathname}${win.location.search}${win.location.hash}`
      wm.reportLocation(windowId, path, doc.title)
    } catch { /* gleicher Origin vorausgesetzt */ }
  }, [windowId, wm])

  return (
    <>
      <iframe
        ref={ref}
        key={srcState.key}
        src={srcState.src}
        title={title}
        className="os-frame"
        data-invert={invert ? 'true' : 'false'}
        onLoad={onLoad}
        allow="clipboard-read; clipboard-write; fullscreen; autoplay"
        allowFullScreen
        style={{ pointerEvents: interactive ? 'auto' : 'none' }}
      />
      {!loaded && (
        <div className="os-frame-loading" aria-hidden>
          <span className="block h-5 w-5 animate-spin rounded-full border-2 border-[color:var(--os-hairline-strong)] border-t-[color:var(--os-accent)]" />
        </div>
      )}
    </>
  )
})
