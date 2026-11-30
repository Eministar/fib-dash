'use client'

import { LayoutGrid } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'

import { appPaths, type OsAppDefinition } from '@/lib/os/registry'

import { AppIcon } from './app-icon'
import { useOs, useOsState, usePrefs } from './core/os-context'
import { openMenu, type MenuEntry } from './menu'

type DockEntry =
  | { kind: 'app'; key: string; app: OsAppDefinition; pinned: boolean }
  | { kind: 'minimized'; key: string; app: OsAppDefinition; windowId: string; title: string }

/** Zähler aus /api/navigation/badges gehören zu der App, deren Pfad passt. */
function badgeFor(app: OsAppDefinition, badges: Record<string, number>) {
  let total = 0
  for (const [href, count] of Object.entries(badges)) {
    if (appPaths(app).some((path) => href === path || href.startsWith(`${path}/`))) total += count
  }
  return total
}

export function Dock() {
  const { wm, appById, badges, updatePrefs } = useOs()
  const pinned = usePrefs((prefs) => prefs.dock.pinned)
  const size = usePrefs((prefs) => prefs.dock.size)
  const magnification = usePrefs((prefs) => prefs.dock.magnification)
  const autohide = usePrefs((prefs) => prefs.dock.autohide)
  const showRecents = usePrefs((prefs) => prefs.dock.showRecents)
  const desktopIcons = usePrefs((prefs) => prefs.desktop.icons)
  const device = useOsState((state) => state.device)
  const overlay = useOsState((state) => state.overlay)
  const fullscreen = useOsState((state) => Boolean(state.focusedId && state.windows[state.focusedId]?.mode === 'fullscreen' && !state.windows[state.focusedId]?.minimized))
  // Flache Strings statt Objekten: so erkennt der Store-Vergleich „unverändert“
  // und das Dock rendert nicht bei jeder Fensterbewegung neu.
  const runningRaw = useOsState((state) => {
    const result: Record<string, string> = {}
    for (const window of Object.values(state.windows)) {
      const [count, focused] = (result[window.appId] ?? '0:0').split(':')
      result[window.appId] = `${Number(count) + 1}:${focused === '1' || state.focusedId === window.id ? 1 : 0}`
    }
    return result
  })
  const running = useMemo(() => Object.fromEntries(Object.entries(runningRaw).map(([appId, value]) => {
    const [count, focused] = value.split(':')
    return [appId, { count: Number(count), focused: focused === '1' }]
  })) as Record<string, { count: number; focused: boolean }>, [runningRaw])
  const minimizedRaw = useOsState((state) => state.order
    .filter((id) => state.windows[id]?.minimized && state.windows[id]?.workspace === state.activeWorkspace && !state.desktopPeek?.includes(id))
    .map((id) => `${id}\u001f${state.windows[id].appId}\u001f${state.windows[id].title}`))
  const minimized = useMemo(() => minimizedRaw.map((raw) => {
    const [id, appId, title] = raw.split('\u001f')
    return { id, appId, title }
  }), [minimizedRaw])

  const base = device === 'tablet' ? Math.max(size, 56) : size
  const [revealed, setRevealed] = useState(false)
  const [hovered, setHovered] = useState<string | null>(null)
  const [drag, setDrag] = useState<{ key: string; appId: string; fromPinned: boolean; x: number; y: number; insert: number; remove: boolean } | null>(null)
  const dockRef = useRef<HTMLDivElement>(null)
  const frame = useRef(0)

  const entries = useMemo<DockEntry[]>(() => {
    const list: DockEntry[] = []
    for (const id of pinned) {
      const app = appById(id)
      if (app) list.push({ kind: 'app', key: `pin:${id}`, app, pinned: true })
    }
    if (showRecents) {
      for (const appId of Object.keys(running)) {
        if (pinned.includes(appId)) continue
        const app = appById(appId)
        if (app) list.push({ kind: 'app', key: `run:${appId}`, app, pinned: false })
      }
    }
    return list
  }, [appById, pinned, running, showRecents])

  const minimizedEntries = useMemo<DockEntry[]>(() => minimized.flatMap((item) => {
    const app = appById(item.appId)
    return app ? [{ kind: 'minimized' as const, key: `min:${item.id}`, app, windowId: item.id, title: item.title }] : []
  }), [appById, minimized])

  /* Vergrößerung: direkt am DOM, ohne React-Renders pro Mausbewegung. */
  const resetMagnify = useCallback(() => {
    for (const el of dockRef.current?.querySelectorAll<HTMLElement>('[data-dock-item]') ?? []) {
      el.style.width = `${base}px`
      el.style.height = `${base}px`
    }
  }, [base])

  const onPointerMove = (event: ReactPointerEvent) => {
    if (!magnification || device !== 'desktop' || drag || event.pointerType !== 'mouse') return
    const x = event.clientX
    cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(() => {
      for (const el of dockRef.current?.querySelectorAll<HTMLElement>('[data-dock-item]') ?? []) {
        const rect = el.getBoundingClientRect()
        const distance = Math.abs(x - (rect.left + rect.width / 2))
        const factor = Math.max(0, 1 - distance / (base * 2.6))
        const target = Math.round(base * (1 + 0.42 * factor * factor))
        el.style.width = `${target}px`
        el.style.height = `${target}px`
      }
    })
  }

  useEffect(() => {
    resetMagnify()
  }, [resetMagnify, entries.length, minimizedEntries.length])

  /* Automatisches Ausblenden: ein schmaler Streifen am unteren Rand holt das Dock zurück. */
  useEffect(() => {
    if (!autohide) return
    const onMove = (event: PointerEvent) => {
      if (event.clientY >= window.innerHeight - 6) setRevealed(true)
    }
    document.addEventListener('pointermove', onMove)
    return () => document.removeEventListener('pointermove', onMove)
  }, [autohide])

  const activate = (entry: DockEntry) => {
    if (entry.kind === 'minimized') {
      wm.focus(entry.windowId)
      return
    }
    const [top] = wm.windowsOfApp(entry.app.id)
    if (!top) {
      wm.openApp(entry.app.id)
      return
    }
    // Ist die App schon vorne, wechselt ein weiterer Klick durch ihre Fenster.
    const appWindows = wm.windowsOfApp(entry.app.id)
    if (wm.state.focusedId === top && appWindows.length > 1) wm.focus(appWindows[appWindows.length - 1])
    else wm.focus(top)
  }

  const contextMenu = (entry: DockEntry, x: number, y: number, target: HTMLElement) => {
    const app = entry.app
    const windows = wm.windowsOfApp(app.id)
    const isPinned = pinned.includes(app.id)
    const onDesktop = desktopIcons.some((icon) => icon.appId === app.id)
    const items: MenuEntry[] = [
      { type: 'label', label: app.name },
      ...windows.map((id) => ({ label: wm.state.windows[id].title || app.name, checked: wm.state.focusedId === id, onSelect: () => wm.focus(id) })),
      ...(windows.length ? [{ type: 'separator' as const }] : []),
      { label: windows.length ? 'Neues Fenster' : 'Öffnen', disabled: windows.length > 0 && !app.multiInstance, onSelect: () => wm.openApp(app.id, { newWindow: windows.length > 0 }) },
      { label: 'Im Dock behalten', checked: isPinned, onSelect: () => updatePrefs((prefs) => ({ ...prefs, dock: { ...prefs.dock, pinned: isPinned ? prefs.dock.pinned.filter((id) => id !== app.id) : [...prefs.dock.pinned, app.id] } })) },
      {
        label: onDesktop ? 'Vom Schreibtisch entfernen' : 'Auf den Schreibtisch legen',
        onSelect: () => updatePrefs((prefs) => {
          if (onDesktop) return { ...prefs, desktop: { ...prefs.desktop, icons: prefs.desktop.icons.filter((icon) => icon.appId !== app.id) } }
          const taken = new Set(prefs.desktop.icons.map((icon) => `${icon.col}:${icon.row}`))
          let row = 0
          while (taken.has(`0:${row}`)) row += 1
          return { ...prefs, desktop: { ...prefs.desktop, icons: [...prefs.desktop.icons, { appId: app.id, col: 0, row }] } }
        }),
      },
      ...(windows.length
        ? [{ type: 'separator' as const }, { label: windows.length > 1 ? 'Alle Fenster schließen' : 'Beenden', tone: 'danger' as const, onSelect: () => void wm.closeApp(app.id) }]
        : []),
    ]
    openMenu({ x, y: y - 8, entries: items, returnFocus: target })
  }

  /* Ziehen zum Sortieren (nur angeheftete und laufende Apps). */
  const pinnedCount = entries.filter((entry) => entry.kind === 'app' && entry.pinned).length
  const startDrag = (event: ReactPointerEvent, entry: DockEntry) => {
    if (entry.kind !== 'app' || event.button !== 0) return
    const startX = event.clientX
    const startY = event.clientY
    let active = false
    const move = (moveEvent: PointerEvent) => {
      if (!active && Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < 6) return
      active = true
      resetMagnify()
      const items = [...(dockRef.current?.querySelectorAll<HTMLElement>('[data-dock-pinned="true"]') ?? [])]
      let insert = items.length
      for (let index = 0; index < items.length; index += 1) {
        const rect = items[index].getBoundingClientRect()
        if (moveEvent.clientX < rect.left + rect.width / 2) { insert = index; break }
      }
      const remove = entry.pinned && moveEvent.clientY < window.innerHeight - base - 90
      setDrag({ key: entry.key, appId: entry.app.id, fromPinned: entry.pinned, x: moveEvent.clientX, y: moveEvent.clientY, insert, remove })
    }
    const up = () => {
      document.removeEventListener('pointermove', move)
      document.removeEventListener('pointerup', up)
      document.removeEventListener('pointercancel', up)
      setDrag((current) => {
        if (current) {
          updatePrefs((prefs) => {
            const list = prefs.dock.pinned.filter((id) => id !== current.appId)
            if (current.remove) return { ...prefs, dock: { ...prefs.dock, pinned: list } }
            const originalIndex = prefs.dock.pinned.indexOf(current.appId)
            const insert = originalIndex >= 0 && originalIndex < current.insert ? current.insert - 1 : current.insert
            list.splice(Math.min(insert, list.length), 0, current.appId)
            return { ...prefs, dock: { ...prefs.dock, pinned: list } }
          })
        }
        return null
      })
    }
    document.addEventListener('pointermove', move)
    document.addEventListener('pointerup', up)
    document.addEventListener('pointercancel', up)
  }

  const hidden = fullscreen || overlay === 'launchpad' || (autohide && !revealed && !drag)

  const renderItem = (entry: DockEntry, index: number) => {
    const app = entry.app
    const run = running[app.id]
    const badge = entry.kind === 'app' ? badgeFor(app, badges) : 0
    const label = entry.kind === 'minimized' ? `${entry.title || app.name} (minimiert)` : app.name
    const placeholder = drag && !drag.remove && entry.kind === 'app' && entry.pinned && index === drag.insert
    return (
      <div key={entry.key} className="flex items-end">
        {placeholder && <div style={{ width: base, height: base }} aria-hidden />}
        <button
          type="button"
          data-dock-item
          data-dock-pinned={entry.kind === 'app' && entry.pinned ? 'true' : 'false'}
          data-dragging={drag?.key === entry.key ? 'true' : 'false'}
          className="os-dock-item"
          style={{ width: base, height: base }}
          aria-label={`${label}${run ? `, ${run.count} ${run.count === 1 ? 'Fenster' : 'Fenster'} geöffnet` : ''}${badge ? `, ${badge} offen` : ''}`}
          onClick={() => { if (!drag) activate(entry) }}
          onPointerDown={(event) => startDrag(event, entry)}
          onPointerEnter={() => setHovered(entry.key)}
          onPointerLeave={() => setHovered((current) => (current === entry.key ? null : current))}
          onFocus={() => setHovered(entry.key)}
          onBlur={() => setHovered((current) => (current === entry.key ? null : current))}
          onContextMenu={(event) => {
            event.preventDefault()
            contextMenu(entry, event.clientX, event.currentTarget.getBoundingClientRect().top, event.currentTarget)
          }}
          onKeyDown={(event) => {
            if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
              event.preventDefault()
              const rect = event.currentTarget.getBoundingClientRect()
              contextMenu(entry, rect.left, rect.top, event.currentTarget)
            }
          }}
        >
          <span className="relative h-full w-full" style={entry.kind === 'minimized' ? { transform: 'scale(0.86)', opacity: 0.85 } : undefined}>
            <AppIcon app={app} size={256} className="!h-full !w-full" />
          </span>
          {badge > 0 && <span className="os-badge">{badge > 99 ? '99+' : badge}</span>}
          {entry.kind === 'app' && run && <span className="os-dock-indicator" data-focused={run.focused ? 'true' : 'false'} aria-hidden />}
          {hovered === entry.key && !drag && <span className="os-dock-tooltip" role="tooltip">{label}</span>}
        </button>
      </div>
    )
  }

  return (
    <div
      className="os-dock-wrap"
      data-hidden={hidden ? 'true' : 'false'}
      onPointerLeave={() => { if (autohide) setRevealed(false) }}
    >
      <div
        ref={dockRef}
        className="os-dock os-surface"
        role="toolbar"
        aria-label="Dock"
        aria-orientation="horizontal"
        onPointerMove={onPointerMove}
        onPointerLeave={resetMagnify}
        onPointerEnter={() => { if (autohide) setRevealed(true) }}
        style={{ padding: `${Math.round(base * 0.12)}px ${Math.round(base * 0.16)}px` }}
      >
        {entries.map((entry, index) => renderItem(entry, index))}
        {drag && !drag.remove && drag.insert >= pinnedCount && <div style={{ width: base, height: base }} aria-hidden />}
        <span className="os-dock-separator" aria-hidden />
        {minimizedEntries.map((entry, index) => renderItem(entry, index))}
        <button
          type="button"
          data-dock-item
          className="os-dock-item"
          style={{ width: base, height: base }}
          aria-label="Programme"
          onClick={() => wm.toggleOverlay('launchpad')}
          onPointerEnter={() => setHovered('launchpad')}
          onPointerLeave={() => setHovered((current) => (current === 'launchpad' ? null : current))}
        >
          <span className="os-app-icon !h-full !w-full" style={{ ['--icon-bg' as string]: 'var(--os-elevated)', ['--icon-fg' as string]: 'var(--os-text)' }} aria-hidden>
            <LayoutGrid size={Math.round(base * 0.46)} strokeWidth={1.6} />
          </span>
          {hovered === 'launchpad' && <span className="os-dock-tooltip" role="tooltip">Programme</span>}
        </button>
      </div>
      {drag && (
        <div className="pointer-events-none fixed z-[9700]" style={{ left: drag.x - base / 2, top: drag.y - base / 2, width: base, height: base, opacity: drag.remove ? 0.5 : 0.9 }} aria-hidden>
          {(() => { const app = appById(drag.appId); return app ? <AppIcon app={app} size={base} /> : null })()}
          {drag.remove && <span className="absolute -top-5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-[color:var(--os-surface-solid)] px-1.5 text-[11px]">Entfernen</span>}
        </div>
      )}
    </div>
  )
}

