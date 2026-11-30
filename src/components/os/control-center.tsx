'use client'

import { BellOff, Cloud, CloudOff, Expand, Eye, Lock, Monitor, Moon, PanelBottom, Sun, Sparkles } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'

import { DOCK_SIZE } from '@/lib/os/preferences'
import { SETTINGS_APP_ID } from '@/lib/os/registry'

import { useOs, usePrefs, usePrefsSync } from './core/os-context'
import { CONNECTION_LABELS, useConnectionStatus } from './hooks'

function Tile({ active, onClick, icon, label, sub }: { active: boolean; onClick: () => void; icon: ReactNode; label: string; sub?: string }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className="flex min-h-[64px] items-center gap-2.5 rounded-[12px] border border-[color:var(--os-hairline)] bg-[color:var(--os-elevated)] px-3 py-2.5 text-left transition-colors hover:border-[color:var(--os-hairline-strong)]"
    >
      <span
        className="flex h-8 w-8 flex-none items-center justify-center rounded-full"
        style={{ background: active ? 'var(--os-accent-strong)' : 'var(--os-press)', color: active ? 'var(--os-accent-ink)' : 'var(--os-text)' }}
        aria-hidden
      >
        {icon}
      </span>
      <span className="min-w-0">
        <span className="block text-[12.5px] font-semibold leading-tight">{label}</span>
        {sub && <span className="block truncate text-[11.5px] text-[color:var(--os-text-3)]">{sub}</span>}
      </span>
    </button>
  )
}

/** Nur Einstellungen, die tatsächlich wirken – keine Attrappen für WLAN, Akku oder Lautstärke. */
export function ControlCenter() {
  const { wm, updatePrefs, lock } = useOs()
  const appearance = usePrefs((prefs) => prefs.appearance)
  const dnd = usePrefs((prefs) => prefs.notifications.doNotDisturb)
  const dock = usePrefs((prefs) => prefs.dock)
  const sync = usePrefsSync()
  const connection = useConnectionStatus()
  const [browserFullscreen, setBrowserFullscreen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    ref.current?.focus()
    const update = () => setBrowserFullscreen(Boolean(document.fullscreenElement))
    update()
    document.addEventListener('fullscreenchange', update)
    return () => document.removeEventListener('fullscreenchange', update)
  }, [])

  const setAppearance = (patch: Partial<typeof appearance>) => updatePrefs((prefs) => ({ ...prefs, appearance: { ...prefs.appearance, ...patch } }))

  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="dialog"
      aria-label="Kontrollzentrum"
      className="os-panel os-panel-enter absolute bottom-[calc(var(--os-taskbar-h)+10px)] right-2.5 z-[9100] w-[min(360px,calc(100vw-20px))] p-3"
      style={{ ['--os-origin' as string]: 'bottom right' }}
      onKeyDown={(event) => { if (event.key === 'Escape') wm.setPanel(null) }}
    >
      <div className="mb-3 flex items-center gap-2 rounded-[12px] border border-[color:var(--os-hairline)] bg-[color:var(--os-elevated)] px-3 py-2.5" role="status">
        {connection.status === 'online' ? <Cloud size={16} /> : <CloudOff size={16} style={{ color: connection.status === 'offline' ? 'var(--os-danger)' : 'var(--os-warning)' }} />}
        <span className="min-w-0 flex-1">
          <span className="block text-[12.5px] font-semibold">{CONNECTION_LABELS[connection.status]}</span>
          <span className="block text-[11.5px] text-[color:var(--os-text-3)]">
            {connection.lastOkAt ? `Letzte Antwort ${new Date(connection.lastOkAt).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr` : 'Server wird geprüft'}
            {' · '}
            {sync === 'server' ? 'Einstellungen synchronisiert' : sync === 'local' ? 'Einstellungen nur lokal' : 'Synchronisiere …'}
          </span>
        </span>
      </div>

      <p className="mb-1.5 px-1 text-[11px] font-semibold uppercase tracking-[0.07em] text-[color:var(--os-text-3)]">Erscheinungsbild</p>
      <div className="os-segmented mb-3 flex w-full" role="group" aria-label="Erscheinungsbild">
        {([['light', 'Hell', Sun], ['dark', 'Dunkel', Moon], ['auto', 'Automatisch', Monitor]] as const).map(([value, label, Icon]) => (
          <button key={value} type="button" className="flex flex-1 items-center justify-center gap-1.5" aria-pressed={appearance.theme === value} onClick={() => setAppearance({ theme: value })}>
            <Icon size={13} aria-hidden />{label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Tile active={dnd} onClick={() => updatePrefs((prefs) => ({ ...prefs, notifications: { ...prefs.notifications, doNotDisturb: !prefs.notifications.doNotDisturb } }))} icon={<BellOff size={15} />} label="Nicht stören" sub={dnd ? 'Keine Banner' : 'Aus'} />
        <Tile active={appearance.motion === 'reduced'} onClick={() => setAppearance({ motion: appearance.motion === 'reduced' ? 'system' : 'reduced' })} icon={<Sparkles size={15} />} label="Weniger Bewegung" sub={appearance.motion === 'reduced' ? 'An' : 'Systemvorgabe'} />
        <Tile active={appearance.reduceTransparency} onClick={() => setAppearance({ reduceTransparency: !appearance.reduceTransparency })} icon={<Eye size={15} />} label="Transparenz aus" sub={appearance.reduceTransparency ? 'Deckende Flächen' : 'Aus'} />
        <Tile active={dock.autohide} onClick={() => updatePrefs((prefs) => ({ ...prefs, dock: { ...prefs.dock, autohide: !prefs.dock.autohide } }))} icon={<PanelBottom size={15} />} label="Dock ausblenden" sub={dock.autohide ? 'Automatisch' : 'Immer sichtbar'} />
        <Tile
          active={browserFullscreen}
          onClick={() => {
            if (document.fullscreenElement) void document.exitFullscreen()
            else void document.documentElement.requestFullscreen?.().catch(() => undefined)
          }}
          icon={<Expand size={15} />}
          label="Bildschirmfüllend"
          sub="Browser-Vollbild"
        />
        <Tile active={false} onClick={() => { wm.setPanel(null); void lock() }} icon={<Lock size={15} />} label="Sperren" sub="Sitzung beenden" />
      </div>

      <label className="mt-3 block px-1">
        <span className="mb-1 flex justify-between text-[11px] font-semibold uppercase tracking-[0.07em] text-[color:var(--os-text-3)]">
          Dockgröße <span className="os-mono normal-case">{dock.size}px</span>
        </span>
        <input
          type="range"
          min={DOCK_SIZE.min}
          max={DOCK_SIZE.max}
          step={2}
          value={dock.size}
          onChange={(event) => updatePrefs((prefs) => ({ ...prefs, dock: { ...prefs.dock, size: Number(event.target.value) } }))}
          className="w-full accent-[color:var(--os-accent)]"
        />
      </label>

      <button type="button" className="mt-2 w-full rounded-[8px] px-2 py-1.5 text-left text-[12.5px] text-[color:var(--os-text-2)] hover:bg-[color:var(--os-hover)] hover:text-[color:var(--os-text)]" onClick={() => { wm.setPanel(null); wm.openApp(SETTINGS_APP_ID) }}>
        Systemeinstellungen …
      </button>
    </div>
  )
}
