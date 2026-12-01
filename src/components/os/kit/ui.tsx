'use client'

/**
 * UI-Kit für native FIB-OS-Apps – macOS-Muster (Seitenleiste mit Vibrancy,
 * vereinheitlichte Symbolleiste, Tabelle, Inspektor, Sheet) plus Aktenwelt
 * (Aktenzeichen, Stempel, Aktendeckel).
 */

import { AlertTriangle, ChevronDown, ChevronUp, Loader2, Search, X } from 'lucide-react'
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react'

import { TrafficLights, useWindowChrome } from './window-chrome'
import { AppIcon } from '../app-icon'
import { useOs, useOsState } from '../core/os-context'

/* ───────── Fenster-Layout ───────── */

export function AppShell({ sidebar, sidebarHeader, toolbar, children, inspector, sidebarWidth = 220 }: {
  sidebar?: ReactNode
  /** Kopf der Seitenleiste – App-Symbol und Name. */
  sidebarHeader?: ReactNode
  toolbar: ReactNode
  children: ReactNode
  inspector?: ReactNode
  sidebarWidth?: number
}) {
  const chrome = useWindowChrome()
  const { appById } = useOs()
  const appId = useOsState((state) => state.windows[chrome.windowId]?.appId)
  const app = appById(appId ?? '')
  const rootRef = useRef<HTMLDivElement>(null)
  const narrow = useNarrow(rootRef)
  const showSidebar = Boolean(sidebar) && !narrow
  return (
    <div ref={rootRef} className="flex h-full w-full text-[color:var(--os-text)]" style={{ background: 'var(--os-content)' }}>
      {showSidebar && (
        <aside
          className="os-surface flex flex-none flex-col border-r-[0.5px] border-[color:var(--os-hairline)]"
          style={{ width: sidebarWidth, background: 'var(--os-sidebar)' }}
        >
          <div className="flex flex-none items-center gap-2.5 px-4" style={{ height: 'var(--os-toolbar-h)' }} {...chrome.dragHandlers}>
            {sidebarHeader}
          </div>
          <nav className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-3">{sidebar}</nav>
        </aside>
      )}
      <section className="flex min-w-0 flex-1 flex-col">
        <header
          className="os-app-toolbar flex flex-none items-center gap-2 border-b-[0.5px] border-[color:var(--os-hairline)] px-3"
          style={{ height: 'var(--os-toolbar-h)', background: chrome.focused ? 'var(--os-titlebar)' : 'var(--os-titlebar-inactive)' }}
          {...chrome.dragHandlers}
        >
          {app && <AppIcon app={app} size={22} className="os-app-toolbar-icon" />}
          {toolbar}
          <TrafficLights chrome={chrome} />
        </header>
        <div className="flex min-h-0 flex-1">
          <main className="relative min-w-0 flex-1 overflow-auto">{children}</main>
          {inspector && !narrow && (
            <aside className="w-[300px] flex-none overflow-y-auto border-l-[0.5px] border-[color:var(--os-hairline)] bg-[color:var(--os-sunken)]">{inspector}</aside>
          )}
        </div>
      </section>
    </div>
  )
}

/** Schmale Fenster (oder Telefon): Seitenleiste und Inspektor weichen. Gemessen am Fenster, nicht am Bildschirm. */
function useNarrow(ref: React.RefObject<HTMLDivElement | null>) {
  const [narrow, setNarrow] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) => setNarrow(entry.contentRect.width < 720))
    observer.observe(el)
    return () => observer.disconnect()
  }, [ref])
  return narrow
}

export function ToolbarTitle({ title, subtitle }: { title: string; subtitle?: ReactNode }) {
  return (
    <div className="min-w-0 pl-1 pr-3">
      <h1 className="os-display truncate text-[15px] font-bold leading-tight">{title}</h1>
      {subtitle && <p className="truncate text-[11px] text-[color:var(--os-text-3)]">{subtitle}</p>}
    </div>
  )
}

export function ToolbarSpacer() {
  return <div className="flex-1" />
}

export function ToolbarButton({ icon, label, onClick, active, disabled, primary }: { icon: ReactNode; label: string; onClick?: () => void; active?: boolean; disabled?: boolean; primary?: boolean }) {
  return (
    <button
      type="button"
      className="os-tb-button gap-1.5"
      aria-label={label}
      title={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      style={primary ? { color: 'var(--os-accent)' } : undefined}
    >
      {icon}
    </button>
  )
}

export function SearchField({ value, onChange, placeholder = 'Suchen', width = 220, autoFocus }: { value: string; onChange: (value: string) => void; placeholder?: string; width?: number; autoFocus?: boolean }) {
  return (
    <label className="relative flex items-center" style={{ width }}>
      <Search size={13} className="pointer-events-none absolute left-2 text-[color:var(--os-text-3)]" aria-hidden />
      <input
        className="os-input w-full pl-7 pr-6"
        value={value}
        placeholder={placeholder}
        aria-label={placeholder}
        autoFocus={autoFocus}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => { if (event.key === 'Escape' && value) { event.stopPropagation(); onChange('') } }}
      />
      {value && (
        <button type="button" className="absolute right-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-[color:var(--os-text-3)] text-[color:var(--os-content)]" aria-label="Suche leeren" onClick={() => onChange('')}>
          <X size={10} strokeWidth={3} />
        </button>
      )}
    </label>
  )
}

/* ───────── Seitenleiste ───────── */

export function SidebarSection({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <div className="mb-3">
      {title && <p className="px-2 pb-1 pt-2 text-[11px] font-semibold text-[color:var(--os-text-3)]">{title}</p>}
      <ul className="space-y-px">{children}</ul>
    </div>
  )
}

export function SidebarItem({ icon, label, count, active, onClick, color }: { icon?: ReactNode; label: string; count?: number | null; active?: boolean; onClick: () => void; color?: string }) {
  return (
    <li>
      <button
        type="button"
        aria-current={active ? 'page' : undefined}
        onClick={onClick}
        className="flex h-[28px] w-full items-center gap-2 rounded-[6px] px-2 text-left text-[13px]"
        style={{ background: active ? 'var(--os-press)' : undefined }}
      >
        <span className="flex w-4 flex-none justify-center" style={{ color: color ?? 'var(--os-accent)' }} aria-hidden>{icon}</span>
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {count != null && count > 0 && <span className="os-mono text-[11.5px] text-[color:var(--os-text-3)]">{count}</span>}
      </button>
    </li>
  )
}

/* ───────── Tabelle ───────── */

export interface Column<T> {
  key: string
  header: string
  width?: number | string
  align?: 'left' | 'right'
  render: (row: T) => ReactNode
  sortValue?: (row: T) => string | number
}

export function DataTable<T extends { id: string }>({ rows, columns, selectedId, onSelect, onOpen, initialSort, empty, label }: {
  rows: T[]
  columns: Column<T>[]
  selectedId?: string | null
  onSelect?: (row: T) => void
  onOpen?: (row: T) => void
  initialSort?: { key: string; dir: 'asc' | 'desc' }
  empty?: ReactNode
  label: string
}) {
  const [sort, setSort] = useState(initialSort ?? null)
  const bodyRef = useRef<HTMLTableSectionElement>(null)
  const sorted = useMemo(() => {
    if (!sort) return rows
    const column = columns.find((item) => item.key === sort.key)
    if (!column?.sortValue) return rows
    const factor = sort.dir === 'asc' ? 1 : -1
    return [...rows].sort((a, b) => {
      const va = column.sortValue!(a)
      const vb = column.sortValue!(b)
      if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * factor
      return String(va).localeCompare(String(vb), 'de', { numeric: true }) * factor
    })
  }, [columns, rows, sort])

  const onKeyDown = (event: KeyboardEvent) => {
    if (!sorted.length) return
    const index = sorted.findIndex((row) => row.id === selectedId)
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const next = sorted[Math.min(sorted.length - 1, Math.max(0, index + (event.key === 'ArrowDown' ? 1 : -1)))]
      onSelect?.(next)
      bodyRef.current?.querySelector(`[data-row="${CSS.escape(next.id)}"]`)?.scrollIntoView({ block: 'nearest' })
    } else if (event.key === 'Enter' && index >= 0) {
      event.preventDefault()
      onOpen?.(sorted[index])
    }
  }

  if (rows.length === 0 && empty) return <>{empty}</>

  return (
    <table className="w-full border-separate border-spacing-0 text-[13px]" aria-label={label} tabIndex={0} onKeyDown={onKeyDown}>
      <thead className="sticky top-0 z-10">
        <tr>
          {columns.map((column) => {
            const active = sort?.key === column.key
            return (
              <th
                key={column.key}
                scope="col"
                style={{ width: column.width, textAlign: column.align ?? 'left' }}
                className="h-7 border-b-[0.5px] border-[color:var(--os-hairline)] bg-[color:var(--os-content)] px-3 text-[11.5px] font-medium text-[color:var(--os-text-2)]"
                aria-sort={active ? (sort!.dir === 'asc' ? 'ascending' : 'descending') : undefined}
              >
                {column.sortValue ? (
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 hover:text-[color:var(--os-text)]"
                    onClick={() => setSort({ key: column.key, dir: active && sort!.dir === 'asc' ? 'desc' : 'asc' })}
                  >
                    {column.header}
                    {active && (sort!.dir === 'asc' ? <ChevronUp size={11} /> : <ChevronDown size={11} />)}
                  </button>
                ) : column.header}
              </th>
            )
          })}
        </tr>
      </thead>
      <tbody ref={bodyRef}>
        {sorted.map((row, index) => {
          const selected = row.id === selectedId
          return (
            <tr
              key={row.id}
              data-row={row.id}
              aria-selected={selected}
              onClick={() => onSelect?.(row)}
              onDoubleClick={() => onOpen?.(row)}
              className="cursor-default"
              style={{
                background: selected ? 'var(--os-accent-strong)' : index % 2 ? 'var(--os-row-alt)' : undefined,
                color: selected ? 'var(--os-accent-ink)' : undefined,
              }}
            >
              {columns.map((column) => (
                <td key={column.key} className="h-[30px] truncate px-3" style={{ textAlign: column.align ?? 'left', maxWidth: column.width ?? 260 }}>
                  {column.render(row)}
                </td>
              ))}
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

/* ───────── Akten-Elemente ───────── */

export function Stamp({ children, tone = 'red', style }: { children: ReactNode; tone?: 'red' | 'blue' | 'green' | 'gray' | 'gold'; style?: CSSProperties }) {
  return <span className="os-stamp" data-tone={tone} style={style}>{children}</span>
}

export function FileNumber({ children }: { children: ReactNode }) {
  return <span className="os-file-no">{children}</span>
}

export function Dossier({ tab, children, className }: { tab: string; children: ReactNode; className?: string }) {
  return <section className={`os-dossier ${className ?? ''}`} data-tab={tab}>{children}</section>
}

export function Tag({ children, color, tone }: { children: ReactNode; color?: string; tone?: 'success' | 'warning' | 'danger' | 'info' | 'muted' }) {
  const palette = tone ? { success: 'var(--os-success)', warning: 'var(--os-warning)', danger: 'var(--os-danger)', info: 'var(--os-info)', muted: 'var(--os-text-3)' }[tone] : color ?? 'var(--os-text-2)'
  return (
    <span
      className="inline-flex h-[19px] items-center gap-1 rounded-[5px] px-1.5 text-[11.5px] font-medium"
      style={{ color: palette, background: `color-mix(in srgb, ${palette} 14%, transparent)` }}
    >
      {children}
    </span>
  )
}

export function Avatar({ name, url, size = 28, ring }: { name: string; url?: string | null; size?: number; ring?: string }) {
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('')
  return url ? (
    <span className="inline-block flex-none rounded-full bg-cover bg-center" style={{ width: size, height: size, backgroundImage: `url(${url})`, boxShadow: ring ? `0 0 0 2px ${ring}` : undefined }} aria-hidden />
  ) : (
    <span
      className="inline-flex flex-none items-center justify-center rounded-full font-semibold text-white"
      style={{ width: size, height: size, fontSize: size * 0.38, background: 'linear-gradient(180deg, #8e8e93, #636366)', boxShadow: ring ? `0 0 0 2px ${ring}` : undefined }}
      aria-hidden
    >
      {initials}
    </span>
  )
}

/* ───────── Zustände ───────── */

export function Loading({ label = 'Wird geladen …' }: { label?: string }) {
  return (
    <div className="flex h-full min-h-[160px] items-center justify-center gap-2 text-[12.5px] text-[color:var(--os-text-3)]" role="status">
      <Loader2 size={15} className="animate-spin" aria-hidden />
      {label}
    </div>
  )
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="flex h-full min-h-[200px] flex-col items-center justify-center gap-3 px-6 text-center" role="alert">
      <AlertTriangle size={26} className="text-[color:var(--os-warning)]" aria-hidden />
      <p className="max-w-sm text-[13px] text-[color:var(--os-text-2)]">{message}</p>
      {onRetry && <button type="button" className="os-button" onClick={onRetry}>Erneut versuchen</button>}
    </div>
  )
}

export function EmptyState({ icon, title, text, action }: { icon?: ReactNode; title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="flex h-full min-h-[220px] flex-col items-center justify-center gap-2 px-6 text-center">
      {icon && <div className="mb-1 text-[color:var(--os-text-3)]">{icon}</div>}
      <p className="text-[15px] font-semibold">{title}</p>
      {text && <p className="max-w-sm text-[12.5px] text-[color:var(--os-text-3)]">{text}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}

/* ───────── Detail-Bausteine ───────── */

export function InfoGrid({ items }: { items: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-x-5 gap-y-3">
      {items.map((item) => (
        <div key={item.label} className="min-w-0">
          <dt className="text-[11px] font-medium uppercase tracking-[0.06em] text-[color:var(--os-text-3)]">{item.label}</dt>
          <dd className="mt-0.5 truncate text-[13px]" data-selectable>{item.value}</dd>
        </div>
      ))}
    </dl>
  )
}

export function GroupBox({ title, action, children }: { title?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="mb-4">
      {(title || action) && (
        <div className="mb-1.5 flex items-center justify-between px-1">
          {title && <h3 className="text-[12px] font-semibold text-[color:var(--os-text-2)]">{title}</h3>}
          {action}
        </div>
      )}
      <div className="rounded-[10px] bg-[color:var(--os-elevated)] shadow-[inset_0_0_0_0.5px_var(--os-hairline-strong)]">{children}</div>
    </section>
  )
}

export function ListRow({ children, onClick, trailing }: { children: ReactNode; onClick?: () => void; trailing?: ReactNode }) {
  const Comp = onClick ? 'button' : 'div'
  return (
    <Comp
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className="flex w-full items-center gap-3 border-b-[0.5px] border-[color:var(--os-hairline)] px-3 py-2 text-left last:border-b-0 hover:enabled:bg-[color:var(--os-hover)]"
    >
      <div className="min-w-0 flex-1">{children}</div>
      {trailing}
    </Comp>
  )
}

/* ───────── Sheet (Dialog am Fenster) ───────── */

export function Sheet({ title, children, onClose, footer, width = 480 }: { title: string; children: ReactNode; onClose: () => void; footer?: ReactNode; width?: number }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const first = ref.current?.querySelector<HTMLElement>('input, select, textarea, button')
    first?.focus()
  }, [])
  return (
    <div className="absolute inset-0 z-40 flex justify-center bg-black/20" onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); onClose() } }}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="os-panel mt-0 flex max-h-[85%] flex-col overflow-hidden rounded-t-none"
        style={{ width: `min(${width}px, calc(100% - 24px))`, animation: 'os-sheet-in 260ms var(--os-ease) both', background: 'var(--os-surface-solid)' }}
      >
        <style>{'@keyframes os-sheet-in { from { transform: translateY(-100%); } }'}</style>
        <h2 className="px-5 pb-1 pt-4 text-[14px] font-bold">{title}</h2>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-3">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t-[0.5px] border-[color:var(--os-hairline)] px-5 py-3">{footer}</div>}
      </div>
    </div>
  )
}

export function FormField({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="mb-3 block">
      <span className="mb-1 block text-[12px] font-medium text-[color:var(--os-text-2)]">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[11.5px] text-[color:var(--os-text-3)]">{hint}</span>}
    </label>
  )
}

/* ───────── Daten ───────── */

export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message)
  }
}

/** JSON-Aufruf gegen die bestehenden Endpunkte – Fehler mit der Servermeldung. */
export async function api<T>(url: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const response = await fetch(url, {
    method: init?.method ?? 'GET',
    cache: 'no-store',
    headers: init?.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
  })
  const json = await response.json().catch(() => null) as { success?: boolean; data?: T; error?: string } | null
  if (!response.ok || !json?.success) {
    throw new ApiError(json?.error || (response.status === 403 ? 'Keine Berechtigung.' : response.status === 401 ? 'Nicht angemeldet.' : 'Anfrage fehlgeschlagen.'), response.status)
  }
  return json.data as T
}

export const dateFormat = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' })
export const dateTimeFormat = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })

export function formatDate(value: string | null | undefined, withTime = false) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : (withTime ? dateTimeFormat : dateFormat).format(date)
}

export function relativeTime(value: string | null | undefined) {
  if (!value) return '—'
  const diff = (new Date(value).getTime() - Date.now()) / 1000
  const format = new Intl.RelativeTimeFormat('de-DE', { numeric: 'auto' })
  const abs = Math.abs(diff)
  if (abs < 3600) return format.format(Math.round(diff / 60), 'minute')
  if (abs < 86_400) return format.format(Math.round(diff / 3600), 'hour')
  if (abs < 86_400 * 30) return format.format(Math.round(diff / 86_400), 'day')
  return formatDate(value)
}

export function formatDuration(ms: number) {
  const minutes = Math.max(0, Math.round(ms / 60_000))
  const hours = Math.floor(minutes / 60)
  return `${hours}:${String(minutes % 60).padStart(2, '0')} h`
}
