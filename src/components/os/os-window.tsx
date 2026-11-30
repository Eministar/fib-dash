'use client'

import dynamic from 'next/dynamic'
import { ArrowLeft, ArrowRight, Copy, Maximize2, Minus, RotateCw, Square, X } from 'lucide-react'
import { memo, useCallback, useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react'

import {
  resizeBounds,
  restoreUnderPointer,
  snapBounds,
  snapZoneAt,
  type Bounds,
  type MissionSlot,
  type ResizeEdge,
  type SnapZone,
} from '@/lib/os/geometry'
import { shortcutLabel } from '@/lib/os/shortcuts'

import { AppIcon } from './app-icon'
import { useOs, useOsState, usePrefs } from './core/os-context'
import type { OsWindow as OsWindowState } from './core/types'
import { FrameHost } from './frame-host'
import { openMenu, type MenuEntry } from './menu'

const SettingsApp = dynamic(() => import('./apps/settings-app').then((module) => module.SettingsApp), {
  ssr: false,
  loading: () => <div className="os-frame-loading" aria-hidden />,
})

const EDGES: ResizeEdge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']

function pathLabel(path: string | null) {
  if (!path) return ''
  return decodeURIComponent(path.split(/[?#]/)[0]).replace(/^\//, '').replace(/\//g, ' › ')
}

export const OsWindow = memo(function OsWindow({ id, slot, onSnapPreview, invertContent }: {
  id: string
  /** Platz in der Fensterübersicht, sonst `null`. */
  slot: MissionSlot | null
  onSnapPreview: (bounds: Bounds | null) => void
  invertContent: boolean
}) {
  const { wm, appById, mac } = useOs()
  const window = useOsState((state) => state.windows[id]) as OsWindowState | undefined
  const focused = useOsState((state) => state.focusedId === id)
  const zIndex = useOsState((state) => state.order.indexOf(id))
  const activeWorkspace = useOsState((state) => state.activeWorkspace)
  const interacting = useOsState((state) => state.interacting)
  const overlay = useOsState((state) => state.overlay)
  const device = useOsState((state) => state.device)
  const workspaceCount = usePrefs((prefs) => prefs.windows.workspaces)
  const snapping = usePrefs((prefs) => prefs.windows.snapping)
  const titleDoubleClick = usePrefs((prefs) => prefs.windows.titleDoubleClick)
  const ref = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{ kind: 'move' | 'resize'; edge?: ResizeEdge; startX: number; startY: number; bounds: Bounds; current: Bounds; zone: SnapZone | null; restored: boolean; pointerId: number } | null>(null)

  const app = window ? appById(window.appId) : null

  // Bekommt ein Fenster den Fokus, landet die Tastatur in seinem Inhalt.
  useEffect(() => {
    if (!focused || overlay) return
    const frame = wm.frame(id)
    const active = document.activeElement
    if (frame && (!active || active === document.body || !ref.current?.contains(active))) frame.focus({ preventScroll: true })
  }, [focused, id, overlay, wm])

  const applyBounds = (bounds: Bounds) => {
    const el = ref.current
    if (!el) return
    el.style.transform = `translate3d(${bounds.x}px, ${bounds.y}px, 0)`
    el.style.width = `${bounds.width}px`
    el.style.height = `${bounds.height}px`
  }

  const endInteraction = useCallback(() => {
    wm.setInteracting(false)
    onSnapPreview(null)
    if (ref.current) ref.current.dataset.animate = 'true'
  }, [onSnapPreview, wm])

  const onPointerMove = useCallback((event: PointerEvent) => {
    const drag = dragRef.current
    if (!drag || event.pointerId !== drag.pointerId || !window) return
    const dx = event.clientX - drag.startX
    const dy = event.clientY - drag.startY
    const area = wm.workArea()
    if (drag.kind === 'move') {
      // Maximiert oder eingerastet: erst beim echten Ziehen wiederherstellen.
      if (!drag.restored && window.mode !== 'normal') {
        if (Math.hypot(dx, dy) < 6) return
        const restore = window.restoreBounds ?? { ...drag.bounds, width: Math.round(drag.bounds.width * 0.7), height: Math.round(drag.bounds.height * 0.75) }
        drag.bounds = restoreUnderPointer({ x: event.clientX, y: event.clientY }, drag.bounds, restore, area)
        drag.startX = event.clientX
        drag.startY = event.clientY
        drag.restored = true
        return
      }
      const next = { ...drag.bounds, x: drag.bounds.x + dx, y: Math.max(area.y, drag.bounds.y + dy) }
      drag.current = next
      applyBounds(next)
      const zone = snapping && device === 'desktop' ? snapZoneAt({ x: event.clientX, y: event.clientY }, area) : null
      if (zone !== drag.zone) {
        drag.zone = zone
        onSnapPreview(zone ? snapBounds(zone, area) : null)
      }
    } else if (drag.edge) {
      const limits = { minWidth: app?.window.minWidth ?? 420, minHeight: app?.window.minHeight ?? 320, maxWidth: app?.window.maxWidth, maxHeight: app?.window.maxHeight }
      drag.current = resizeBounds(drag.bounds, drag.edge, dx, dy, limits, area)
      applyBounds(drag.current)
    }
  }, [app, device, onSnapPreview, snapping, window, wm])

  const onPointerUp = useCallback((event: PointerEvent) => {
    const drag = dragRef.current
    if (!drag || event.pointerId !== drag.pointerId) return
    dragRef.current = null
    document.removeEventListener('pointermove', onPointerMove)
    document.removeEventListener('pointerup', onPointerUp)
    document.removeEventListener('pointercancel', onPointerUp)
    endInteraction()
    if (drag.kind === 'move' && drag.zone) wm.snap(id, drag.zone)
    else if (drag.kind === 'resize' || drag.restored || drag.current !== drag.bounds) {
      if (drag.kind === 'move' && !drag.restored && drag.current === drag.bounds) return
      wm.setBounds(id, drag.current)
    }
  }, [endInteraction, id, onPointerMove, wm])

  useEffect(() => () => {
    document.removeEventListener('pointermove', onPointerMove)
    document.removeEventListener('pointerup', onPointerUp)
    document.removeEventListener('pointercancel', onPointerUp)
  }, [onPointerMove, onPointerUp])

  if (!window || !app) return null

  const visibleOnWorkspace = window.workspace === activeWorkspace
  const hidden = !visibleOnWorkspace || (window.minimized && !slot)
  const isFrame = app.kind === 'frame'

  const startDrag = (event: ReactPointerEvent, kind: 'move' | 'resize', edge?: ResizeEdge) => {
    if (event.button !== 0 || slot) return
    if (kind === 'move' && window.mode === 'fullscreen') return
    if ((event.target as Element).closest('button')) return
    event.preventDefault()
    wm.focus(id)
    dragRef.current = {
      kind, edge, startX: event.clientX, startY: event.clientY,
      bounds: window.bounds, current: window.bounds, zone: null, restored: false, pointerId: event.pointerId,
    }
    if (ref.current) ref.current.dataset.animate = 'false'
    wm.setInteracting(true)
    document.addEventListener('pointermove', onPointerMove)
    document.addEventListener('pointerup', onPointerUp)
    document.addEventListener('pointercancel', onPointerUp)
  }

  const onTitleDoubleClick = (event: React.MouseEvent) => {
    if ((event.target as Element).closest('button')) return
    if (titleDoubleClick === 'maximize' && app.window.maximizable) wm.toggleMaximize(id)
    else if (titleDoubleClick === 'minimize') wm.minimize(id)
  }

  const windowMenu = (): MenuEntry[] => {
    const others = wm.recentWindows().filter((other) => other !== id)
    return [
      { label: 'Minimieren', shortcut: shortcutLabel('minimizeWindow', mac), onSelect: () => wm.minimize(id) },
      { label: window.mode === 'maximized' ? 'Verkleinern' : 'Maximieren', shortcut: shortcutLabel('toggleMaximize', mac), disabled: !app.window.maximizable, onSelect: () => wm.toggleMaximize(id) },
      { label: window.mode === 'fullscreen' ? 'Vollbild beenden' : 'Vollbild', shortcut: shortcutLabel('toggleFullscreen', mac), onSelect: () => wm.toggleFullscreen(id) },
      { type: 'separator' },
      { label: 'Links anordnen', shortcut: shortcutLabel('snapLeft', mac), onSelect: () => wm.snap(id, 'left') },
      { label: 'Rechts anordnen', shortcut: shortcutLabel('snapRight', mac), onSelect: () => wm.snap(id, 'right') },
      {
        label: 'Split-Screen mit',
        disabled: others.length === 0,
        submenu: others.slice(0, 12).map((other) => {
          const target = wm.state.windows[other]
          return { label: `${appById(target.appId)?.name ?? ''} – ${target.title}`, onSelect: () => wm.split(id, 'left', other) }
        }),
      },
      {
        label: 'Ecke',
        submenu: [
          { label: 'Oben links', onSelect: () => wm.snap(id, 'top-left') },
          { label: 'Oben rechts', onSelect: () => wm.snap(id, 'top-right') },
          { label: 'Unten links', onSelect: () => wm.snap(id, 'bottom-left') },
          { label: 'Unten rechts', onSelect: () => wm.snap(id, 'bottom-right') },
        ],
      },
      {
        label: 'Auf Arbeitsfläche',
        submenu: Array.from({ length: workspaceCount }, (_, index) => ({
          label: `Arbeitsfläche ${index + 1}`,
          checked: window.workspace === index,
          onSelect: () => wm.moveToWorkspace(id, index),
        })),
      },
      { type: 'separator' },
      ...(isFrame
        ? [
            { label: 'Neu laden', onSelect: () => wm.reload(id) },
            { label: 'In neuem Browser-Tab öffnen', disabled: !window.path, onSelect: () => { if (window.path) globalThis.open(window.path, '_blank', 'noopener') } },
            { label: 'Drucken …', onSelect: () => { try { wm.frame(id)?.contentWindow?.print() } catch { /* ignorieren */ } } },
            { type: 'separator' as const },
          ]
        : []),
      { label: 'Schließen', shortcut: shortcutLabel('closeWindow', mac), tone: 'danger', onSelect: () => void wm.close(id) },
    ]
  }

  const onTitleContextMenu = (event: React.MouseEvent) => {
    event.preventDefault()
    openMenu({ x: event.clientX, y: event.clientY, entries: windowMenu(), returnFocus: event.currentTarget as HTMLElement })
  }

  // Lage: in der Übersicht die Zelle, sonst die eigene Geometrie; minimiert fliegt es ins Dock.
  const b = window.bounds
  let transform = `translate3d(${b.x}px, ${b.y}px, 0)`
  let opacity = 1
  if (slot) {
    transform = `translate3d(${slot.x}px, ${slot.y}px, 0) scale(${slot.scale})`
  } else if (window.minimized) {
    const vw = globalThis.innerWidth ?? 1440
    const vh = globalThis.innerHeight ?? 900
    transform = `translate3d(${vw / 2 - b.width * 0.04}px, ${vh - 40}px, 0) scale(0.08)`
    opacity = 0
  }
  const canResize = app.window.resizable && window.mode === 'normal' && !slot && device !== 'phone'
  const title = window.title || app.name
  const subtitle = isFrame && title !== app.name ? app.name : ''

  return (
    <div
      ref={ref}
      role="group"
      aria-label={`${app.name}: ${title}`}
      aria-hidden={hidden || undefined}
      inert={hidden || undefined}
      className="os-window os-window-enter"
      data-focused={focused && !slot ? 'true' : 'false'}
      data-mode={window.mode}
      data-animate="true"
      style={{
        transform,
        transformOrigin: '0 0',
        width: b.width,
        height: b.height,
        zIndex: slot ? 9250 + zIndex : 100 + zIndex,
        opacity,
        visibility: hidden ? 'hidden' : undefined,
        pointerEvents: hidden || slot ? 'none' : undefined,
        // Minimieren: erst wegfliegen, dann unsichtbar – Wiederherstellen sofort sichtbar.
        transition: window.minimized && !slot
          ? 'transform var(--os-dur-slow) var(--os-ease-in), opacity var(--os-dur-slow) ease, visibility 0s linear var(--os-dur-slow)'
          : undefined,
      }}
      onPointerDownCapture={() => { if (!slot && !focused) wm.focus(id) }}
    >
      <div
        className="os-titlebar"
        onPointerDown={(event) => startDrag(event, 'move')}
        onDoubleClick={onTitleDoubleClick}
        onContextMenu={onTitleContextMenu}
      >
        <AppIcon app={app} size={18} />
        <div className="os-titlebar-title">
          <strong>{title}</strong>
          {subtitle && <span>{subtitle}</span>}
          {!subtitle && isFrame && window.path && <span>{pathLabel(window.path)}</span>}
        </div>
        {window.dirty && <span className="os-dirty-dot" title="Ungespeicherte Eingaben" aria-label="Ungespeicherte Eingaben" />}
        {isFrame && device !== 'phone' && (
          <div className="flex items-center" aria-label="Navigation">
            <button type="button" className="os-tb-button" aria-label="Zurück" title="Zurück" onClick={() => wm.back(id)}><ArrowLeft size={15} /></button>
            <button type="button" className="os-tb-button" aria-label="Vorwärts" title="Vorwärts" onClick={() => wm.forward(id)}><ArrowRight size={15} /></button>
            <button type="button" className="os-tb-button" aria-label="Neu laden" title="Neu laden" onClick={() => wm.reload(id)}><RotateCw size={14} /></button>
          </div>
        )}
        <span className="mx-1 h-4 w-px bg-[color:var(--os-hairline-strong)]" aria-hidden />
        <div className="flex items-center gap-0.5">
          <button type="button" className="os-tb-button" aria-label="Minimieren" title={`Minimieren (${shortcutLabel('minimizeWindow', mac)})`} onClick={() => wm.minimize(id)}>
            <Minus size={15} />
          </button>
          {app.window.maximizable && (
            <button
              type="button"
              className="os-tb-button"
              aria-label={window.mode === 'maximized' ? 'Verkleinern' : 'Maximieren'}
              title={`${window.mode === 'maximized' ? 'Verkleinern' : 'Maximieren'} (${shortcutLabel('toggleMaximize', mac)}) – Rechtsklick für Anordnen`}
              onClick={() => (window.mode === 'fullscreen' ? wm.toggleFullscreen(id) : wm.toggleMaximize(id))}
              onContextMenu={onTitleContextMenu}
            >
              {window.mode === 'fullscreen' ? <Maximize2 size={13} /> : window.mode === 'maximized' ? <Copy size={13} /> : <Square size={12} />}
            </button>
          )}
          <button type="button" className="os-tb-button" data-role="close" aria-label="Schließen" title={`Schließen (${shortcutLabel('closeWindow', mac)})`} onClick={() => void wm.close(id)}>
            <X size={15} />
          </button>
        </div>
      </div>

      <div className="os-window-body">
        {window.mounted && (isFrame && window.src ? (
          <FrameHost
            windowId={id}
            src={window.src}
            reloadKey={window.reloadKey}
            title={`${app.name}: ${title}`}
            invert={invertContent}
            interactive={!interacting && !slot}
          />
        ) : app.id === 'system-settings' ? (
          <SettingsApp section={window.props?.section} />
        ) : null)}
      </div>

      {canResize && EDGES.map((edge) => (
        <div key={edge} className="os-resize" data-edge={edge} onPointerDown={(event) => startDrag(event, 'resize', edge)} aria-hidden />
      ))}
    </div>
  )
})
