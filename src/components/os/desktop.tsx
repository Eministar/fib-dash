'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'

import { nearestFreeCell } from '@/lib/os/geometry'
import { OS_CATEGORY_ORDER, SETTINGS_APP_ID } from '@/lib/os/registry'
import type { OsPreferences } from '@/lib/os/preferences'

import { AppIcon } from './app-icon'
import { useOs, useOsState, usePrefs } from './core/os-context'
import { openMenu, type MenuEntry } from './menu'
import { WALLPAPER_DEFS, wallpaperDef } from './wallpapers'
import { ClockWidget, DutyWidget, NotificationsWidget } from './widgets'

const ICON_SIZES = {
  small: { icon: 40, cellW: 84, cellH: 86 },
  medium: { icon: 52, cellW: 96, cellH: 100 },
  large: { icon: 66, cellW: 112, cellH: 118 },
} as const

const PADDING = 14

type Icon = OsPreferences['desktop']['icons'][number]

export function Wallpaper() {
  const wallpaper = usePrefs((prefs) => prefs.desktop.wallpaper)
  const customUrl = usePrefs((prefs) => prefs.desktop.customWallpaperUrl)
  const def = wallpaperDef(wallpaper)
  return (
    <div className="os-wallpaper" style={def.style(customUrl)} aria-hidden>
      {/* Bloom: langsam drehende Lichtblätter in FIB-Blau mit Gold, das Siegel im Zentrum. */}
      {wallpaper === 'bloom' && (
        <>
          <div className="os-bloom" style={{ opacity: 0.85 }}>
            <span style={{ width: 760, height: 300, transform: 'translate(-50%,-50%) rotate(20deg)', background: 'radial-gradient(closest-side, #3d7bff, transparent)' }} />
            <span style={{ width: 760, height: 300, transform: 'translate(-50%,-50%) rotate(80deg)', background: 'radial-gradient(closest-side, #2a4fd8, transparent)' }} />
            <span style={{ width: 760, height: 300, transform: 'translate(-50%,-50%) rotate(140deg)', background: 'radial-gradient(closest-side, #57c7ff, transparent)' }} />
            <span style={{ width: 420, height: 160, transform: 'translate(-50%,-50%) rotate(-30deg)', background: 'radial-gradient(closest-side, #f2b84b, transparent)' }} />
          </div>
          <div className="absolute left-[62%] top-[46%] aspect-square w-[220px] -translate-x-1/2 -translate-y-1/2 bg-contain bg-center bg-no-repeat" style={{ backgroundImage: 'url(/home/fib-seal.png)', opacity: 0.22 }} />
        </>
      )}
      {def.seal && (
        <div
          className="absolute left-1/2 top-[44%] aspect-square w-[min(44vmin,500px)] -translate-x-1/2 -translate-y-1/2 bg-contain bg-center bg-no-repeat"
          style={{ backgroundImage: 'url(/home/fib-seal.png)', opacity: def.seal, filter: def.tone === 'dark' ? 'grayscale(1) brightness(1.6)' : 'grayscale(1)' }}
        />
      )}
    </div>
  )
}

export function Desktop() {
  const { wm, apps, appById, updatePrefs } = useOs()
  const icons = usePrefs((prefs) => prefs.desktop.icons)
  const iconSize = usePrefs((prefs) => prefs.desktop.iconSize)
  const showWidgets = usePrefs((prefs) => prefs.desktop.showWidgets)
  const widgets = usePrefs((prefs) => prefs.desktop.widgets)
  const wallpaper = usePrefs((prefs) => prefs.desktop.wallpaper)
  const viewport = useOsState((state) => state.viewport)
  const device = useOsState((state) => state.device)
  const area = useMemo(() => wm.workArea(), [wm, viewport, device]) // eslint-disable-line react-hooks/exhaustive-deps
  const metrics = ICON_SIZES[iconSize]
  const widgetWidth = showWidgets && viewport.width >= 900 ? 272 : 0
  const grid = {
    cols: Math.max(1, Math.floor((area.width - PADDING * 2 - widgetWidth) / metrics.cellW)),
    rows: Math.max(1, Math.floor((area.height - PADDING) / metrics.cellH)),
  }

  const [selected, setSelected] = useState<string[]>([])
  const [band, setBand] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null)
  const [drag, setDrag] = useState<{ dx: number; dy: number } | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const lightText = wallpaperDef(wallpaper).tone === 'light'

  // Symbole von Apps, die (nicht mehr) verfügbar sind, bleiben gespeichert, werden aber nicht gezeigt.
  const visibleIcons = useMemo(() => icons.filter((icon) => appById(icon.appId)), [appById, icons])

  const cellPosition = useCallback((icon: Icon) => ({
    left: PADDING + Math.min(icon.col, grid.cols - 1) * metrics.cellW,
    top: area.y + PADDING + Math.min(icon.row, grid.rows - 1) * metrics.cellH,
  }), [area.y, grid.cols, grid.rows, metrics.cellH, metrics.cellW])

  const setIcons = (recipe: (icons: Icon[]) => Icon[]) => updatePrefs((prefs) => ({ ...prefs, desktop: { ...prefs.desktop, icons: recipe(prefs.desktop.icons) } }))

  const arrange = (by: 'name' | 'category') => {
    setIcons((current) => {
      const sorted = [...current].sort((a, b) => {
        const appA = appById(a.appId)
        const appB = appById(b.appId)
        if (!appA || !appB) return 0
        if (by === 'category') {
          const diff = OS_CATEGORY_ORDER.indexOf(appA.category) - OS_CATEGORY_ORDER.indexOf(appB.category)
          if (diff) return diff
        }
        return appA.name.localeCompare(appB.name, 'de')
      })
      return sorted.map((icon, index) => ({ ...icon, col: Math.floor(index / grid.rows), row: index % grid.rows }))
    })
  }

  const open = (appIds: string[]) => {
    for (const id of appIds) wm.openApp(id)
  }

  const removeFromDesktop = (appIds: string[]) => {
    setIcons((current) => current.filter((icon) => !appIds.includes(icon.appId)))
    setSelected([])
  }

  /* Ziehen der Auswahl; Loslassen rastet jedes Symbol in die nächste freie Zelle. */
  const startIconDrag = (event: ReactPointerEvent, appId: string) => {
    if (event.button !== 0) return
    event.stopPropagation()
    rootRef.current?.focus({ preventScroll: true })
    const additive = event.ctrlKey || event.metaKey || event.shiftKey
    const nextSelection = additive
      ? (selected.includes(appId) ? selected.filter((id) => id !== appId) : [...selected, appId])
      : (selected.includes(appId) ? selected : [appId])
    setSelected(nextSelection)
    if (additive) return
    const startX = event.clientX
    const startY = event.clientY
    let moved = false
    const move = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - startX
      const dy = moveEvent.clientY - startY
      if (!moved && Math.hypot(dx, dy) < 5) return
      moved = true
      setDrag({ dx, dy })
    }
    const up = (upEvent: PointerEvent) => {
      document.removeEventListener('pointermove', move)
      document.removeEventListener('pointerup', up)
      setDrag(null)
      if (!moved) return
      const dCol = Math.round((upEvent.clientX - startX) / metrics.cellW)
      const dRow = Math.round((upEvent.clientY - startY) / metrics.cellH)
      if (!dCol && !dRow) return
      setIcons((current) => {
        const moving = current.filter((icon) => nextSelection.includes(icon.appId))
        const staying = current.filter((icon) => !nextSelection.includes(icon.appId))
        const occupied = new Set(staying.map((icon) => `${icon.col}:${icon.row}`))
        const placed = moving.map((icon) => {
          const cell = nearestFreeCell({ col: icon.col + dCol, row: icon.row + dRow }, occupied, grid)
          occupied.add(`${cell.col}:${cell.row}`)
          return { ...icon, ...cell }
        })
        return [...staying, ...placed]
      })
    }
    document.addEventListener('pointermove', move)
    document.addEventListener('pointerup', up)
  }

  /* Auswahlrahmen auf freier Fläche. */
  const startBand = (event: ReactPointerEvent) => {
    if (event.button !== 0 || event.target !== event.currentTarget) return
    wm.setPanel(null)
    rootRef.current?.focus({ preventScroll: true })
    const x0 = event.clientX
    const y0 = event.clientY
    const additive = event.ctrlKey || event.metaKey || event.shiftKey
    const base = additive ? selected : []
    if (!additive) setSelected([])
    const move = (moveEvent: PointerEvent) => {
      const rect = { x0, y0, x1: moveEvent.clientX, y1: moveEvent.clientY }
      setBand(rect)
      const left = Math.min(rect.x0, rect.x1)
      const right = Math.max(rect.x0, rect.x1)
      const top = Math.min(rect.y0, rect.y1)
      const bottom = Math.max(rect.y0, rect.y1)
      const hits = visibleIcons.filter((icon) => {
        const pos = cellPosition(icon)
        return pos.left < right && pos.left + metrics.cellW > left && pos.top < bottom && pos.top + metrics.cellH > top
      }).map((icon) => icon.appId)
      setSelected([...new Set([...base, ...hits])])
    }
    const up = () => {
      document.removeEventListener('pointermove', move)
      document.removeEventListener('pointerup', up)
      setBand(null)
    }
    document.addEventListener('pointermove', move)
    document.addEventListener('pointerup', up)
  }

  const desktopMenu = (): MenuEntry[] => [
    { label: 'Programme …', onSelect: () => wm.setOverlay('launchpad') },
    { label: 'Suchen …', onSelect: () => wm.setOverlay('spotlight') },
    { type: 'separator' },
    {
      label: 'Hintergrund',
      submenu: [
        ...WALLPAPER_DEFS.filter((def) => def.id !== 'custom').map((def) => ({
          label: def.name,
          checked: wallpaper === def.id,
          onSelect: () => updatePrefs((prefs) => ({ ...prefs, desktop: { ...prefs.desktop, wallpaper: def.id } })),
        })),
        { type: 'separator' as const },
        { label: 'Weitere Optionen …', onSelect: () => wm.openApp(SETTINGS_APP_ID, { props: { section: 'desktop' } }) },
      ],
    },
    {
      label: 'Symbole anordnen',
      submenu: [
        { label: 'Nach Name', onSelect: () => arrange('name') },
        { label: 'Nach Kategorie', onSelect: () => arrange('category') },
      ],
    },
    {
      label: 'Symbolgröße',
      submenu: (['small', 'medium', 'large'] as const).map((size) => ({
        label: size === 'small' ? 'Klein' : size === 'medium' ? 'Mittel' : 'Groß',
        checked: iconSize === size,
        onSelect: () => updatePrefs((prefs) => ({ ...prefs, desktop: { ...prefs.desktop, iconSize: size } })),
      })),
    },
    { label: 'Widgets anzeigen', checked: showWidgets, onSelect: () => updatePrefs((prefs) => ({ ...prefs, desktop: { ...prefs.desktop, showWidgets: !prefs.desktop.showWidgets } })) },
    { type: 'separator' },
    { label: 'Fensterübersicht', onSelect: () => wm.setOverlay('mission') },
    { label: 'Systemeinstellungen …', onSelect: () => wm.openApp(SETTINGS_APP_ID, { props: { section: 'desktop' } }) },
  ]

  const iconMenu = (appId: string): MenuEntry[] => {
    const targets = selected.includes(appId) ? selected : [appId]
    const app = appById(appId)
    return [
      { label: targets.length > 1 ? `${targets.length} Apps öffnen` : 'Öffnen', onSelect: () => open(targets) },
      ...(targets.length === 1 && app?.multiInstance ? [{ label: 'In neuem Fenster öffnen', onSelect: () => wm.openApp(appId, { newWindow: true }) }] : []),
      { type: 'separator' },
      {
        label: 'Im Dock behalten',
        onSelect: () => updatePrefs((prefs) => ({ ...prefs, dock: { ...prefs.dock, pinned: [...new Set([...prefs.dock.pinned, ...targets])] } })),
      },
      { label: 'Vom Schreibtisch entfernen', onSelect: () => removeFromDesktop(targets) },
    ]
  }

  /* Tastatur: Pfeile wählen, Enter öffnet, Entf entfernt die Verknüpfung, Strg+A alles. */
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.target !== event.currentTarget) return
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
      event.preventDefault()
      setSelected(visibleIcons.map((icon) => icon.appId))
      return
    }
    if (event.key === 'Enter' && selected.length) {
      event.preventDefault()
      open(selected)
      return
    }
    if ((event.key === 'Delete' || event.key === 'Backspace') && selected.length) {
      event.preventDefault()
      removeFromDesktop(selected)
      return
    }
    if (event.key === 'Escape') {
      setSelected([])
      return
    }
    const delta = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[event.key as 'ArrowUp']
    if (!delta || visibleIcons.length === 0) return
    event.preventDefault()
    const current = visibleIcons.find((icon) => icon.appId === selected[selected.length - 1])
    if (!current) {
      setSelected([visibleIcons[0].appId])
      return
    }
    // Nächstes Symbol in Pfeilrichtung, das nächstgelegene gewinnt.
    const candidates = visibleIcons
      .filter((icon) => icon.appId !== current.appId)
      .map((icon) => ({ icon, dc: icon.col - current.col, dr: icon.row - current.row }))
      .filter(({ dc, dr }) => (delta[0] ? Math.sign(dc) === delta[0] : Math.sign(dr) === delta[1]))
      .sort((a, b) => (Math.abs(a.dc) + Math.abs(a.dr) * 1.5) - (Math.abs(b.dc) + Math.abs(b.dr) * 1.5))
    if (candidates[0]) setSelected([candidates[0].icon.appId])
  }

  // Auswahl aufheben, wenn ein Fenster den Fokus bekommt.
  const focusedId = useOsState((state) => state.focusedId)
  useEffect(() => {
    if (focusedId) setSelected([])
  }, [focusedId])

  const iconLabelStyle = lightText ? { color: '#16181b', textShadow: '0 1px 2px rgba(255,255,255,0.6)' } : undefined

  return (
    <div
      ref={rootRef}
      className="os-desktop"
      role="listbox"
      aria-label="Schreibtisch"
      aria-multiselectable
      tabIndex={0}
      onPointerDown={startBand}
      onKeyDown={onKeyDown}
      onContextMenu={(event) => {
        event.preventDefault()
        if (event.target === event.currentTarget) setSelected([])
        openMenu({ x: event.clientX, y: event.clientY, entries: desktopMenu() })
      }}
    >
      {visibleIcons.map((icon) => {
        const app = appById(icon.appId)
        if (!app) return null
        const pos = cellPosition(icon)
        const isSelected = selected.includes(icon.appId)
        const offset = drag && isSelected ? `translate(${drag.dx}px, ${drag.dy}px)` : undefined
        return (
          <div
            key={icon.appId}
            role="option"
            aria-selected={isSelected}
            aria-label={app.name}
            className="os-desktop-icon"
            data-selected={isSelected ? 'true' : 'false'}
            style={{ left: pos.left, top: pos.top, width: metrics.cellW - 8, transform: offset, zIndex: offset ? 4 : undefined, opacity: offset ? 0.85 : undefined }}
            onPointerDown={(event) => startIconDrag(event, icon.appId)}
            onDoubleClick={() => open(selected.includes(icon.appId) ? selected : [icon.appId])}
            onContextMenu={(event) => {
              event.preventDefault()
              event.stopPropagation()
              if (!selected.includes(icon.appId)) setSelected([icon.appId])
              openMenu({ x: event.clientX, y: event.clientY, entries: iconMenu(icon.appId) })
            }}
          >
            <AppIcon app={app} size={metrics.icon} />
            <span className="os-desktop-icon-label" style={isSelected ? undefined : iconLabelStyle}>{app.name}</span>
          </div>
        )
      })}

      {band && (
        <div
          className="os-rubberband"
          style={{ left: Math.min(band.x0, band.x1), top: Math.min(band.y0, band.y1), width: Math.abs(band.x1 - band.x0), height: Math.abs(band.y1 - band.y0) }}
        />
      )}

      {widgetWidth > 0 && (
        <aside
          className="absolute flex flex-col gap-3"
          style={{ right: PADDING + 4, top: area.y + PADDING, width: widgetWidth - 16, maxHeight: area.height - PADDING * 2 }}
          aria-label="Widgets"
          onPointerDown={(event) => event.stopPropagation()}
        >
          {widgets.includes('clock') && <ClockWidget />}
          {widgets.includes('duty') && apps.some((app) => app.id === 'duty') && <DutyWidget />}
          {widgets.includes('notifications') && <NotificationsWidget />}
        </aside>
      )}

      <p className="sr-only" aria-live="polite">{selected.length > 1 ? `${selected.length} Symbole ausgewählt` : ''}</p>
    </div>
  )
}
