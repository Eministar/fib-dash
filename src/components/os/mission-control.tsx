'use client'

import { Plus, X } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'

import { missionControlLayout, type Bounds, type MissionSlot } from '@/lib/os/geometry'
import { MAX_WORKSPACES } from '@/lib/os/preferences'

import { AppIcon } from './app-icon'
import { useOs, useOsState, usePrefs } from './core/os-context'

const STRIP_HEIGHT = 128

/** Fenster der aktiven Fläche in der Übersicht – dieselbe Rechnung für Fenster und Beschriftungen. */
export function useMissionLayout(): Map<string, MissionSlot> | null {
  const { wm } = useOs()
  const active = useOsState((state) => state.overlay === 'mission')
  const viewport = useOsState((state) => state.viewport)
  const windows = useOsState((state) => state.order
    .filter((id) => state.windows[id] && !state.windows[id].minimized && state.windows[id].workspace === state.activeWorkspace)
    .map((id) => `${id}|${state.windows[id].bounds.x}|${state.windows[id].bounds.y}|${state.windows[id].bounds.width}|${state.windows[id].bounds.height}`))
  return useMemo(() => {
    if (!active) return null
    const top = wm.menubarHeight() + STRIP_HEIGHT
    const area: Bounds = { x: 24, y: top, width: viewport.width - 48, height: viewport.height - top - 32 }
    return missionControlLayout(windows.map((raw) => {
      const [id, x, y, width, height] = raw.split('|')
      return { id, bounds: { x: Number(x), y: Number(y), width: Number(width), height: Number(height) } }
    }), area)
  }, [active, viewport, windows, wm])
}

function WorkspaceThumb({ index, active, drop, onSelect, onRemove }: { index: number; active: boolean; drop: boolean; onSelect: () => void; onRemove?: () => void }) {
  const viewport = useOsState((state) => state.viewport)
  const rects = useOsState((state) => state.order
    .filter((id) => state.windows[id]?.workspace === index && !state.windows[id].minimized)
    .map((id) => `${state.windows[id].bounds.x}|${state.windows[id].bounds.y}|${state.windows[id].bounds.width}|${state.windows[id].bounds.height}`))
  const scaleX = 150 / viewport.width
  const scaleY = 88 / viewport.height
  return (
    <div className="group relative flex flex-col items-center gap-1.5">
      <button
        type="button"
        className="os-workspace-thumb"
        data-active={active ? 'true' : 'false'}
        data-drop={drop ? 'true' : 'false'}
        data-workspace={index}
        aria-label={`Arbeitsfläche ${index + 1}${active ? ' (aktiv)' : ''}, ${rects.length} Fenster`}
        aria-current={active || undefined}
        onClick={onSelect}
      >
        {rects.map((raw, rectIndex) => {
          const [x, y, width, height] = raw.split('|').map(Number)
          return (
            <span
              key={rectIndex}
              className="absolute rounded-[2px] border border-[color:var(--os-hairline-strong)] bg-[color:var(--os-elevated)]"
              style={{ left: x * scaleX, top: y * scaleY, width: Math.max(4, width * scaleX), height: Math.max(3, height * scaleY) }}
            />
          )
        })}
      </button>
      <span className="text-[11.5px] text-[color:var(--os-text-2)]">Arbeitsfläche {index + 1}</span>
      {onRemove && (
        <button
          type="button"
          className="absolute -left-2 -top-2 hidden h-5 w-5 items-center justify-center rounded-full bg-[color:var(--os-surface-solid)] text-[color:var(--os-text)] shadow group-hover:flex focus-visible:flex"
          aria-label={`Arbeitsfläche ${index + 1} entfernen`}
          onClick={onRemove}
        >
          <X size={11} />
        </button>
      )}
    </div>
  )
}

export function MissionControl({ layout }: { layout: Map<string, MissionSlot> }) {
  const { wm, appById, updatePrefs } = useOs()
  const activeWorkspace = useOsState((state) => state.activeWorkspace)
  const windows = useOsState((state) => state.windows)
  const count = usePrefs((prefs) => prefs.windows.workspaces)
  const [drag, setDrag] = useState<{ id: string; x: number; y: number; over: number | null } | null>(null)
  const movedRef = useRef(false)

  const close = () => wm.setOverlay(null)

  const startDrag = (event: React.PointerEvent, id: string) => {
    if (event.button !== 0) return
    const startX = event.clientX
    const startY = event.clientY
    movedRef.current = false
    const over = (x: number, y: number) => {
      const el = document.elementsFromPoint(x, y).find((node) => (node as HTMLElement).dataset?.workspace !== undefined) as HTMLElement | undefined
      return el ? Number(el.dataset.workspace) : null
    }
    const move = (moveEvent: PointerEvent) => {
      if (!movedRef.current && Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < 6) return
      movedRef.current = true
      setDrag({ id, x: moveEvent.clientX, y: moveEvent.clientY, over: over(moveEvent.clientX, moveEvent.clientY) })
    }
    const up = (upEvent: PointerEvent) => {
      document.removeEventListener('pointermove', move)
      document.removeEventListener('pointerup', up)
      const target = movedRef.current ? over(upEvent.clientX, upEvent.clientY) : null
      setDrag(null)
      if (target !== null) wm.moveToWorkspace(id, target)
    }
    document.addEventListener('pointermove', move)
    document.addEventListener('pointerup', up)
  }

  const removeWorkspace = (index: number) => {
    // Fenster der entfernten Fläche wandern auf die vorherige.
    for (const window of Object.values(wm.state.windows)) {
      if (window.workspace === index) wm.moveToWorkspace(window.id, Math.max(0, index - 1))
      else if (window.workspace > index) wm.moveToWorkspace(window.id, window.workspace - 1)
    }
    if (activeWorkspace >= index && activeWorkspace > 0) wm.switchWorkspace(activeWorkspace - 1)
    updatePrefs((prefs) => ({ ...prefs, windows: { ...prefs.windows, workspaces: Math.max(1, prefs.windows.workspaces - 1) } }))
  }

  return (
    <div className="os-overlay" role="dialog" aria-modal="true" aria-label="Fensterübersicht" onKeyDown={(event) => { if (event.key === 'Escape') close() }}>
      <div className="os-scrim" onPointerDown={close} />
      <nav className="relative flex items-start justify-center gap-5 pt-[calc(var(--os-menubar-h)+14px)]" aria-label="Arbeitsflächen">
        {Array.from({ length: count }, (_, index) => (
          <WorkspaceThumb
            key={index}
            index={index}
            active={index === activeWorkspace}
            drop={drag?.over === index}
            onSelect={() => { wm.switchWorkspace(index) }}
            onRemove={count > 1 ? () => removeWorkspace(index) : undefined}
          />
        ))}
        {count < MAX_WORKSPACES && (
          <button
            type="button"
            className="os-workspace-thumb flex items-center justify-center text-[color:var(--os-text-2)] hover:text-[color:var(--os-text)]"
            style={{ width: 64 }}
            aria-label="Arbeitsfläche hinzufügen"
            onClick={() => updatePrefs((prefs) => ({ ...prefs, windows: { ...prefs.windows, workspaces: Math.min(MAX_WORKSPACES, prefs.windows.workspaces + 1) } }))}
          >
            <Plus size={18} />
          </button>
        )}
      </nav>

      {layout.size === 0 && (
        <p className="relative mt-24 text-center text-[13px] text-[color:var(--os-text-2)]">Auf dieser Arbeitsfläche sind keine Fenster geöffnet.</p>
      )}

      {/* Klick- und Zielflächen über den verkleinerten Fenstern. */}
      {[...layout.entries()].map(([id, slot]) => {
        const window = windows[id]
        const app = window ? appById(window.appId) : null
        if (!window || !app) return null
        const width = window.bounds.width * slot.scale
        const height = window.bounds.height * slot.scale
        return (
          <div key={id} className="group absolute" style={{ left: slot.x, top: slot.y, width, height: height + 28, zIndex: 9300, opacity: drag?.id === id ? 0.35 : 1 }}>
            <button
              type="button"
              className="os-mission-target"
              style={{ left: 0, top: 0, width, height }}
              aria-label={`${app.name}: ${window.title} – öffnen`}
              onPointerDown={(event) => startDrag(event, id)}
              onClick={() => {
                if (movedRef.current) return
                close()
                wm.focus(id)
              }}
            />
            <button
              type="button"
              className="absolute -left-2 -top-2 z-[9301] hidden h-6 w-6 items-center justify-center rounded-full bg-[color:var(--os-surface-solid)] text-[color:var(--os-text)] shadow-lg group-hover:flex focus-visible:flex"
              aria-label={`${window.title} schließen`}
              onClick={() => void wm.close(id)}
            >
              <X size={13} />
            </button>
            <div className="os-mission-label" style={{ top: height + 6 }}>
              <span className="flex items-center gap-1.5"><AppIcon app={app} size={14} />{window.title || app.name}</span>
            </div>
          </div>
        )
      })}

      {drag && (() => {
        const window = windows[drag.id]
        const app = window ? appById(window.appId) : null
        return app ? (
          <div className="pointer-events-none fixed z-[9400] flex items-center gap-2 rounded-[9px] bg-[color:var(--os-surface-solid)] px-2.5 py-1.5 text-[12px] shadow-xl" style={{ left: drag.x + 12, top: drag.y + 12 }}>
            <AppIcon app={app} size={18} />
            {window.title}
          </div>
        ) : null
      })()}
    </div>
  )
}

export function AppSwitcher() {
  const { appById } = useOs()
  const switcher = useOsState((state) => state.switcher)
  const windows = useOsState((state) => state.windows)
  if (!switcher) return null
  return (
    <div className="os-overlay flex items-center justify-center" aria-live="polite">
      <div className="os-panel flex max-w-[92vw] gap-2 overflow-x-auto p-3" role="listbox" aria-label="Fenster wechseln">
        {switcher.ids.map((id, index) => {
          const window = windows[id]
          const app = window ? appById(window.appId) : null
          if (!window || !app) return null
          const selected = index === switcher.index
          return (
            <div
              key={id}
              role="option"
              aria-selected={selected}
              className="flex w-[112px] flex-none flex-col items-center gap-2 rounded-[11px] px-2 py-3"
              style={{ background: selected ? 'var(--os-press)' : undefined, boxShadow: selected ? 'inset 0 0 0 1px var(--os-hairline-strong)' : undefined }}
            >
              <AppIcon app={app} size={56} />
              <span className="line-clamp-2 text-center text-[12px] leading-tight">{window.title || app.name}</span>
              {window.minimized && <span className="text-[10.5px] text-[color:var(--os-text-3)]">minimiert</span>}
            </div>
          )
        })}
      </div>
    </div>
  )
}
