'use client'

/**
 * HR-Kit für FIB OS – angelehnt an Personalsysteme wie Personio, Workday
 * oder SuccessFactors: Seitenkopf mit Reitern, Personenzeilen mit Status,
 * Detail-Schublade rechts, Kennzahlenleiste, Zeitleisten.
 *
 * Jede App nutzt diese Bausteine, damit sich alle Fenster wie ein System
 * anfühlen. Der Fensterrahmen (Ziehen, Fensterknöpfe) kommt aus `HrWindow`.
 */

import { Search, X } from 'lucide-react'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'

import { AppIcon } from '../app-icon'
import { useOs, useOsState } from '../core/os-context'
import { TrafficLights, useWindowChrome } from './window-chrome'
import { displayBadge } from '../apps/personnel/types'

/* ───────── Fenster ───────── */

export interface HrTab { id: string; label: string; count?: number | null }

/** Fenster einer HR-App: Titelzeile (zieht das Fenster), Seitenkopf, Reiter, Inhalt, optionale Schublade. */
export function HrWindow({ title, meta, actions, tabs, tab, onTab, toolbar, drawer, children, flush = false }: {
  title: string
  meta?: ReactNode
  actions?: ReactNode
  tabs?: HrTab[]
  tab?: string
  onTab?: (id: string) => void
  /** Filter- und Suchzeile unter den Reitern. */
  toolbar?: ReactNode
  drawer?: ReactNode
  children: ReactNode
  /** Inhalt ohne Innenabstand (Raster, Karten, Editoren). */
  flush?: boolean
}) {
  const chrome = useWindowChrome()
  const { appById } = useOs()
  const appId = useOsState((state) => state.windows[chrome.windowId]?.appId)
  const app = appById(appId ?? '')
  return (
    <div className="hr" data-focused={chrome.focused}>
      <div className="hr-titlebar" {...chrome.dragHandlers}>
        {app && <AppIcon app={app} size={18} />}
        <span className="hr-titlebar-name">{app?.name ?? title}</span>
        <TrafficLights chrome={chrome} />
      </div>
      <header className="hr-head" data-tabs={Boolean(tabs?.length)}>
        <div className="hr-head-row">
          <div className="hr-head-text">
            <h1>{title}</h1>
            {meta && <p>{meta}</p>}
          </div>
          {actions && <div className="hr-head-actions">{actions}</div>}
        </div>
        {tabs && tabs.length > 0 && (
          <nav className="hr-tabs" aria-label={`${title}: Bereiche`}>
            {tabs.map((item) => (
              <button key={item.id} type="button" aria-current={tab === item.id ? 'page' : undefined} onClick={() => onTab?.(item.id)}>
                {item.label}
                {item.count != null && item.count > 0 && <span>{item.count}</span>}
              </button>
            ))}
          </nav>
        )}
      </header>
      {toolbar && <div className="hr-toolbar">{toolbar}</div>}
      <div className="hr-body">
        <main className="hr-main" data-flush={flush}>{children}</main>
        {drawer}
      </div>
    </div>
  )
}

/* ───────── Schublade ───────── */

export function HrDrawer({ title, subtitle, onClose, children, footer, width = 400, accent }: {
  title: ReactNode
  subtitle?: ReactNode
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  width?: number
  accent?: string
}) {
  const ref = useRef<HTMLElement>(null)
  useEffect(() => { ref.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus() }, [])
  return (
    <aside
      ref={ref}
      className="hr-drawer"
      style={{ '--hr-drawer-w': `${width}px`, '--hr-accent': accent } as CSSProperties}
      onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); onClose() } }}
    >
      <header>
        <div className="min-w-0">
          <h2>{title}</h2>
          {subtitle && <p>{subtitle}</p>}
        </div>
        <button type="button" aria-label="Schließen" onClick={onClose} data-autofocus><X size={16} /></button>
      </header>
      <div className="hr-drawer-body">{children}</div>
      {footer && <footer>{footer}</footer>}
    </aside>
  )
}

export function HrSection({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="hr-section">
      <div className="hr-section-head"><h3>{title}</h3>{action}</div>
      {children}
    </section>
  )
}

export function HrFacts({ items }: { items: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="hr-facts">
      {items.map((item) => <div key={item.label}><dt>{item.label}</dt><dd data-selectable>{item.value}</dd></div>)}
    </dl>
  )
}

/* ───────── Kennzahlenleiste ───────── */

export function HrSummary({ items }: { items: { label: string; value: ReactNode; tone?: Tone; onClick?: () => void; active?: boolean }[] }) {
  return (
    <div className="hr-summary">
      {items.map((item) => {
        const body = <><strong data-tone={item.tone}>{item.value}</strong><span>{item.label}</span></>
        return item.onClick
          ? <button key={item.label} type="button" onClick={item.onClick} aria-pressed={item.active}>{body}</button>
          : <div key={item.label}>{body}</div>
      })}
    </div>
  )
}

/* ───────── Filter ───────── */

export function HrSearch({ value, onChange, placeholder = 'Suchen' }: { value: string; onChange: (value: string) => void; placeholder?: string }) {
  return (
    <label className="hr-search">
      <Search size={14} aria-hidden />
      <input value={value} placeholder={placeholder} aria-label={placeholder} onChange={(event) => onChange(event.target.value)} onKeyDown={(event) => { if (event.key === 'Escape' && value) { event.stopPropagation(); onChange('') } }} />
      {value && <button type="button" aria-label="Suche leeren" onClick={() => onChange('')}><X size={12} /></button>}
    </label>
  )
}

export function HrChips<T extends string>({ value, onChange, options, label }: { value: T; onChange: (value: T) => void; options: { value: T; label: string; count?: number }[]; label: string }) {
  return (
    <div className="hr-chips" role="group" aria-label={label}>
      {options.map((option) => (
        <button key={option.value} type="button" aria-pressed={value === option.value} onClick={() => onChange(option.value)}>
          {option.label}{option.count != null && <span>{option.count}</span>}
        </button>
      ))}
    </div>
  )
}

/* ───────── Personen & Status ───────── */

export type Tone = 'green' | 'amber' | 'red' | 'blue' | 'violet' | 'gray' | 'teal'

export function Pill({ tone = 'gray', children, dot = true }: { tone?: Tone; children: ReactNode; dot?: boolean }) {
  return <span className="hr-pill" data-tone={tone}>{dot && <i aria-hidden />}{children}</span>
}

export function Face({ name, url, size = 32, color }: { name: string; url?: string | null; size?: number; color?: string | null }) {
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('')
  return (
    <span
      className="hr-face"
      style={{ width: size, height: size, fontSize: size * 0.36, backgroundImage: url ? `url(${url})` : undefined, '--hr-ring': color ?? 'transparent' } as CSSProperties}
      aria-hidden
    >
      {!url && initials}
    </span>
  )
}

export function Person({ name, badge, sub, url, color, size = 32, onClick }: { name: string; badge?: string | null; sub?: ReactNode; url?: string | null; color?: string | null; size?: number; onClick?: () => void }) {
  const content = (
    <>
      <Face name={name} url={url} size={size} color={color} />
      <span className="hr-person-text">
        <strong>{name}</strong>
        {(badge || sub) && <small>{badge && <span className="hr-dn">FIB-{displayBadge(badge)}</span>}{sub}</small>}
      </span>
    </>
  )
  return onClick
    ? <button type="button" className="hr-person" data-link onClick={(event) => { event.stopPropagation(); onClick() }}>{content}</button>
    : <span className="hr-person">{content}</span>
}

/* ───────── Tabelle ───────── */

export interface HrColumn<T> {
  key: string
  header: string
  width?: string
  align?: 'left' | 'right'
  render: (row: T) => ReactNode
  sort?: (row: T) => string | number
  /** Spalte in schmalen Fenstern ausblenden. */
  optional?: boolean
}

export function HrTable<T extends { id: string }>({ rows, columns, onOpen, selectedId, label, empty, initialSort }: {
  rows: T[]
  columns: HrColumn<T>[]
  onOpen?: (row: T) => void
  selectedId?: string | null
  label: string
  empty?: ReactNode
  initialSort?: { key: string; dir: 'asc' | 'desc' }
}) {
  const [sort, setSort] = useState(initialSort ?? null)
  const column = sort ? columns.find((item) => item.key === sort.key) : null
  const sorted = column?.sort
    ? [...rows].sort((a, b) => {
      const va = column.sort!(a)
      const vb = column.sort!(b)
      const result = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb), 'de', { numeric: true })
      return sort!.dir === 'asc' ? result : -result
    })
    : rows
  if (rows.length === 0 && empty) return <>{empty}</>
  const template = columns.map((item) => item.width ?? 'minmax(0, 1fr)').join(' ')
  const narrow = columns.filter((item) => !item.optional).map((item) => item.width ?? 'minmax(0, 1fr)').join(' ')
  return (
    <div className="hr-table" role="table" aria-label={label} style={{ '--hr-cols': template, '--hr-cols-narrow': narrow } as CSSProperties}>
      <div className="hr-table-head" role="row">
        {columns.map((item) => {
          const active = sort?.key === item.key
          return (
            <span key={item.key} role="columnheader" data-align={item.align} data-optional={item.optional} aria-sort={active ? (sort!.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
              {item.sort ? (
                <button type="button" onClick={() => setSort({ key: item.key, dir: active && sort!.dir === 'asc' ? 'desc' : 'asc' })}>
                  {item.header}{active && <i aria-hidden>{sort!.dir === 'asc' ? '↑' : '↓'}</i>}
                </button>
              ) : item.header}
            </span>
          )
        })}
      </div>
      {sorted.map((row) => (
        <div
          key={row.id}
          role="row"
          className="hr-table-row"
          data-selected={selectedId === row.id}
          data-clickable={Boolean(onOpen)}
          tabIndex={onOpen ? 0 : undefined}
          onClick={onOpen ? () => onOpen(row) : undefined}
          onKeyDown={onOpen ? (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpen(row) } } : undefined}
        >
          {columns.map((item) => <span key={item.key} role="cell" data-align={item.align} data-optional={item.optional}>{item.render(row)}</span>)}
        </div>
      ))}
    </div>
  )
}

/* ───────── Zeitleiste ───────── */

export function HrTimeline({ items }: { items: { id: string; when: string; title: ReactNode; text?: ReactNode; tone?: Tone }[] }) {
  return (
    <ol className="hr-timeline">
      {items.map((item) => (
        <li key={item.id} data-tone={item.tone ?? 'gray'}>
          <time>{item.when}</time>
          <div><strong>{item.title}</strong>{item.text && <p>{item.text}</p>}</div>
        </li>
      ))}
    </ol>
  )
}

/* ───────── Zustände & Aktionen ───────── */

export function HrEmpty({ title, text, action }: { title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="hr-empty">
      <p className="hr-empty-title">{title}</p>
      {text && <p className="hr-empty-text">{text}</p>}
      {action}
    </div>
  )
}

/** Gefährliche Aktion in zwei Schritten – ohne Browser-Dialog. */
export function ConfirmAction({ label, confirmLabel, onConfirm, busy, tone = 'danger', icon }: { label: string; confirmLabel: string; onConfirm: () => void; busy?: boolean; tone?: 'danger' | 'primary'; icon?: ReactNode }) {
  const [armed, setArmed] = useState(false)
  if (!armed) return <button type="button" className="hr-btn" data-variant={tone === 'danger' ? 'ghost-danger' : undefined} onClick={() => setArmed(true)}>{icon}{label}</button>
  return (
    <span className="hr-confirm">
      <button type="button" className="hr-btn" onClick={() => setArmed(false)}>Abbrechen</button>
      <button type="button" className="hr-btn" data-variant={tone} disabled={busy} onClick={onConfirm}>{confirmLabel}</button>
    </span>
  )
}

export function useNow(intervalMs = 1000) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), intervalMs)
    return () => window.clearInterval(timer)
  }, [intervalMs])
  return now
}

export function hours(ms: number, digits = 1) {
  return `${(Math.max(0, ms) / 3_600_000).toLocaleString('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits })} h`
}

export function clock(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000))
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`
}

export const shortName = (displayName: string | null | undefined) => displayName?.split('|').pop()?.trim() || 'Unbekannt'
