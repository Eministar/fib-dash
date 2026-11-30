'use client'

import Image from 'next/image'
import { Bell, Cloud, CloudOff, LayoutGrid, Search, SlidersHorizontal } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'

import { appPaths, type OsAppDefinition } from '@/lib/os/registry'
import { shortcutLabel } from '@/lib/os/shortcuts'

import { AppIcon } from './app-icon'
import { useOs, useOsState, usePrefs } from './core/os-context'
import { CONNECTION_LABELS, useClock, useConnectionStatus } from './hooks'
import { openMenu, type MenuEntry } from './menu'

function badgeFor(app: OsAppDefinition, badges: Record<string, number>) {
  let total = 0
  for (const [href, count] of Object.entries(badges)) {
    if (appPaths(app).some((path) => href === path || href.startsWith(`${path}/`))) total += count
  }
  return total
}

/**
 * Taskleiste: Start, Suche, angeheftete und laufende Apps, rechts Status,
 * Uhrzeit und Mitteilungen. Ersetzt Menüleiste und Dock.
 */
export function Taskbar() {
  const { wm, appById, badges, notifications, updatePrefs, mac } = useOs()
  const pinned = usePrefs((prefs) => prefs.dock.pinned)
  const autohide = usePrefs((prefs) => prefs.dock.autohide)
  const desktopIcons = usePrefs((prefs) => prefs.desktop.icons)
  const overlay = useOsState((state) => state.overlay)
  const panel = useOsState((state) => state.panel)
  const fullscreen = useOsState((state) => Boolean(state.focusedId && state.windows[state.focusedId]?.mode === 'fullscreen' && !state.windows[state.focusedId]?.minimized))
  const runningRaw = useOsState((state) => {
    const result: Record<string, string> = {}
    for (const window of Object.values(state.windows)) {
      const [count, focused] = (result[window.appId] ?? '0:0').split(':')
      result[window.appId] = `${Number(count) + 1}:${focused === '1' || (state.focusedId === window.id && !window.minimized) ? 1 : 0}`
    }
    return result
  })
  const running = useMemo(() => Object.fromEntries(Object.entries(runningRaw).map(([id, value]) => {
    const [count, focused] = value.split(':')
    return [id, { count: Number(count), focused: focused === '1' }]
  })) as Record<string, { count: number; focused: boolean }>, [runningRaw])
  const [hovered, setHovered] = useState<string | null>(null)
  const [revealed, setRevealed] = useState(false)
  const now = useClock()
  const connection = useConnectionStatus()
  const unread = notifications.inbox?.unreadCount ?? 0

  const items = useMemo(() => {
    const list = pinned.map((id) => appById(id)).filter((app): app is OsAppDefinition => Boolean(app))
    for (const id of Object.keys(running)) if (!pinned.includes(id)) { const app = appById(id); if (app) list.push(app) }
    return list
  }, [appById, pinned, running])

  useEffect(() => {
    if (!autohide) return
    const onMove = (event: PointerEvent) => { if (event.clientY >= window.innerHeight - 4) setRevealed(true) }
    document.addEventListener('pointermove', onMove)
    return () => document.removeEventListener('pointermove', onMove)
  }, [autohide])

  const activate = (app: OsAppDefinition) => {
    const windows = wm.windowsOfApp(app.id)
    if (windows.length === 0) { wm.openApp(app.id); return }
    const top = windows[0]
    const state = wm.state
    // Wie unter Windows: ein Klick auf die aktive App minimiert sie, sonst kommt sie nach vorn.
    if (state.focusedId === top && !state.windows[top].minimized && windows.length === 1) wm.minimize(top)
    else if (state.focusedId === top && windows.length > 1) wm.focus(windows[windows.length - 1])
    else wm.focus(top)
  }

  const contextMenu = (app: OsAppDefinition, x: number, y: number, target: HTMLElement) => {
    const windows = wm.windowsOfApp(app.id)
    const isPinned = pinned.includes(app.id)
    const onDesktop = desktopIcons.some((icon) => icon.appId === app.id)
    const entries: MenuEntry[] = [
      { type: 'label', label: app.name },
      ...windows.map((id) => ({ label: wm.state.windows[id].title || app.name, checked: wm.state.focusedId === id, onSelect: () => wm.focus(id) })),
      ...(windows.length ? [{ type: 'separator' as const }] : []),
      { label: windows.length ? 'Neues Fenster' : 'Öffnen', disabled: windows.length > 0 && !app.multiInstance, onSelect: () => wm.openApp(app.id, { newWindow: windows.length > 0 }) },
      { label: isPinned ? 'Von Taskleiste lösen' : 'An Taskleiste anheften', onSelect: () => updatePrefs((prefs) => ({ ...prefs, dock: { ...prefs.dock, pinned: isPinned ? prefs.dock.pinned.filter((id) => id !== app.id) : [...prefs.dock.pinned, app.id] } })) },
      {
        label: onDesktop ? 'Vom Desktop entfernen' : 'Auf den Desktop legen',
        onSelect: () => updatePrefs((prefs) => {
          if (onDesktop) return { ...prefs, desktop: { ...prefs.desktop, icons: prefs.desktop.icons.filter((icon) => icon.appId !== app.id) } }
          const taken = new Set(prefs.desktop.icons.map((icon) => `${icon.col}:${icon.row}`))
          let row = 0
          while (taken.has(`0:${row}`)) row += 1
          return { ...prefs, desktop: { ...prefs.desktop, icons: [...prefs.desktop.icons, { appId: app.id, col: 0, row }] } }
        }),
      },
      ...(windows.length ? [{ type: 'separator' as const }, { label: windows.length > 1 ? 'Alle Fenster schließen' : 'Fenster schließen', tone: 'danger' as const, onSelect: () => void wm.closeApp(app.id) }] : []),
    ]
    openMenu({ x, y: y - 8, entries, returnFocus: target })
  }

  const hidden = fullscreen || (autohide && !revealed && overlay !== 'start' && !panel)
  const ConnectionIcon = connection.status === 'online' ? Cloud : CloudOff

  return (
    <nav
      className="os-taskbar"
      aria-label="Taskleiste"
      data-hidden={hidden ? 'true' : 'false'}
      onPointerLeave={() => { if (autohide) setRevealed(false) }}
    >
      <button
        type="button"
        className="os-task"
        data-active={overlay === 'start' ? 'true' : 'false'}
        aria-label="Start"
        aria-expanded={overlay === 'start'}
        onClick={() => wm.toggleOverlay('start')}
        onPointerEnter={() => setHovered('start')}
        onPointerLeave={() => setHovered(null)}
      >
        <Image src="/home/fib-seal.png" alt="" width={28} height={28} />
        {hovered === 'start' && <span className="os-tooltip" role="tooltip">Start</span>}
      </button>
      <button type="button" className="os-task" aria-label={`Suchen (${shortcutLabel('search', mac)})`} onClick={() => wm.toggleOverlay('spotlight')} onPointerEnter={() => setHovered('search')} onPointerLeave={() => setHovered(null)}>
        <Search size={19} />
        {hovered === 'search' && <span className="os-tooltip" role="tooltip">Suchen · {shortcutLabel('search', mac)}</span>}
      </button>
      <button type="button" className="os-task" aria-label="Alle Apps" onClick={() => wm.toggleOverlay('launchpad')} onPointerEnter={() => setHovered('apps')} onPointerLeave={() => setHovered(null)}>
        <LayoutGrid size={19} />
        {hovered === 'apps' && <span className="os-tooltip" role="tooltip">Alle Apps</span>}
      </button>
      <span className="mx-1 h-6 w-px bg-[color:var(--os-hairline-strong)]" aria-hidden />
      {items.map((app) => {
        const run = running[app.id]
        const badge = badgeFor(app, badges)
        return (
          <button
            key={app.id}
            type="button"
            className="os-task"
            data-active={run?.focused ? 'true' : 'false'}
            aria-label={`${app.name}${run ? `, ${run.count} Fenster` : ''}${badge ? `, ${badge} offen` : ''}`}
            onClick={() => activate(app)}
            onPointerEnter={() => setHovered(app.id)}
            onPointerLeave={() => setHovered(null)}
            onContextMenu={(event) => {
              event.preventDefault()
              contextMenu(app, event.clientX, event.currentTarget.getBoundingClientRect().top, event.currentTarget)
            }}
            onKeyDown={(event) => {
              if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
                event.preventDefault()
                const rect = event.currentTarget.getBoundingClientRect()
                contextMenu(app, rect.left, rect.top, event.currentTarget)
              }
            }}
          >
            <AppIcon app={app} size={26} />
            {run && <span className="os-task-indicator" aria-hidden />}
            {badge > 0 && <span className="os-task-badge">{badge > 99 ? '99+' : badge}</span>}
            {hovered === app.id && <span className="os-tooltip" role="tooltip">{app.name}</span>}
          </button>
        )
      })}

      <div className="os-tray">
        <span className="os-tray-item hidden text-[11px] font-semibold tracking-[0.08em] text-[color:var(--os-text-2)] lg:flex" title="Verschlusssache – nur für den Dienstgebrauch">VS-NfD</span>
        <span className="os-tray-item" role="status" title={CONNECTION_LABELS[connection.status]} style={{ color: connection.status === 'online' ? undefined : connection.status === 'degraded' ? 'var(--os-warning)' : 'var(--os-danger)' }}>
          <ConnectionIcon size={16} />
          <span className="hidden xl:inline">{CONNECTION_LABELS[connection.status]}</span>
        </span>
        <button type="button" className="os-tray-item" aria-label="Schnelleinstellungen" aria-expanded={panel === 'control'} onClick={() => wm.togglePanel('control')}>
          <SlidersHorizontal size={15} />
        </button>
        <button type="button" className="os-tray-item text-right leading-[1.3]" aria-label={`${now.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr, Mitteilungen öffnen`} onClick={() => wm.togglePanel('notifications')}>
          <span className="tabular-nums">{now.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}<br />{now.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' })}</span>
        </button>
        <button type="button" className="os-tray-item relative" aria-label={`Mitteilungen${unread ? `, ${unread} ungelesen` : ''}`} aria-expanded={panel === 'notifications'} onClick={() => wm.togglePanel('notifications')}>
          <Bell size={16} />
          {unread > 0 && <span className="os-task-badge !right-0 !top-1">{unread > 99 ? '99+' : unread}</span>}
        </button>
      </div>
    </nav>
  )
}
