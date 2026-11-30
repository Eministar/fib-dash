'use client'

import { Bell, BellOff, CheckCheck, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'

import { NOTIFICATION_KIND_LABELS, type NotificationItem, type NotificationKind } from '@/lib/core/notifications'
import { SETTINGS_APP_ID } from '@/lib/os/registry'

import { useOs, useOsState, usePrefs } from './core/os-context'

const relative = new Intl.RelativeTimeFormat('de-DE', { numeric: 'auto' })

function timeAgo(iso: string) {
  const diff = (new Date(iso).getTime() - Date.now()) / 1000
  const abs = Math.abs(diff)
  if (abs < 60) return 'gerade eben'
  if (abs < 3600) return relative.format(Math.round(diff / 60), 'minute')
  if (abs < 86_400) return relative.format(Math.round(diff / 3600), 'hour')
  return relative.format(Math.round(diff / 86_400), 'day')
}

function kindLabel(kind: string) {
  return NOTIFICATION_KIND_LABELS[kind as NotificationKind] ?? 'Mitteilung'
}

export function NotificationCenter() {
  const { wm, notifications, appForPath, updatePrefs } = useOs()
  const dnd = usePrefs((prefs) => prefs.notifications.doNotDisturb)
  const [filter, setFilter] = useState<'all' | 'unread'>('all')
  const items = useMemo(() => notifications.inbox?.items ?? [], [notifications.inbox])
  const unread = notifications.inbox?.unreadCount ?? 0
  const ref = useRef<HTMLElement>(null)

  useEffect(() => { ref.current?.focus() }, [])

  // Nach Art gruppiert, neueste Gruppe zuerst.
  const groups = useMemo(() => {
    const visible = filter === 'unread' ? items.filter((item) => !item.read) : items
    const map = new Map<string, NotificationItem[]>()
    for (const item of visible) map.set(item.kind, [...(map.get(item.kind) ?? []), item])
    return [...map.entries()]
  }, [filter, items])

  const open = (item: NotificationItem) => {
    if (!item.read) void notifications.markRead([item.id])
    if (item.href) {
      wm.setPanel(null)
      wm.openPath(item.href)
    }
  }

  return (
    <aside
      ref={ref}
      tabIndex={-1}
      className="os-sidepanel os-panel"
      role="dialog"
      aria-label="Mitteilungszentrale"
      onKeyDown={(event) => { if (event.key === 'Escape') wm.setPanel(null) }}
    >
      <header className="flex items-center gap-2 border-b border-[color:var(--os-hairline)] px-4 py-3">
        <h2 className="text-[14px] font-semibold">Mitteilungen</h2>
        {unread > 0 && <span className="os-mono rounded-full bg-[color:var(--os-press)] px-2 text-[11.5px]">{unread}</span>}
        <div className="ml-auto flex items-center gap-1">
          <button type="button" className="os-tb-button" title={dnd ? 'Nicht stören ausschalten' : 'Nicht stören'} aria-pressed={dnd} aria-label="Nicht stören"
            onClick={() => updatePrefs((prefs) => ({ ...prefs, notifications: { ...prefs.notifications, doNotDisturb: !prefs.notifications.doNotDisturb } }))}>
            {dnd ? <BellOff size={15} /> : <Bell size={15} />}
          </button>
          <button type="button" className="os-tb-button" title="Alle als gelesen markieren" aria-label="Alle als gelesen markieren" disabled={unread === 0} onClick={() => void notifications.markRead('all')}>
            <CheckCheck size={15} />
          </button>
          <button type="button" className="os-tb-button" aria-label="Schließen" onClick={() => wm.setPanel(null)}><X size={15} /></button>
        </div>
      </header>
      <div className="flex items-center gap-2 px-4 pt-3">
        <div className="os-segmented" role="group" aria-label="Filter">
          <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>Alle</button>
          <button type="button" aria-pressed={filter === 'unread'} onClick={() => setFilter('unread')}>Ungelesen</button>
        </div>
        {dnd && <span className="text-[11.5px] text-[color:var(--os-text-3)]">Nicht stören ist aktiv</span>}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {notifications.error && !notifications.inbox && <p role="alert" className="px-2 py-6 text-center text-[12.5px] text-[color:var(--os-danger)]">{notifications.error}</p>}
        {notifications.loading && !notifications.inbox && <p className="px-2 py-6 text-center text-[12.5px] text-[color:var(--os-text-3)]">Wird geladen …</p>}
        {notifications.inbox && groups.length === 0 && (
          <p className="px-2 py-10 text-center text-[12.5px] text-[color:var(--os-text-3)]">{filter === 'unread' ? 'Alles gelesen.' : 'Keine Mitteilungen der letzten 30 Tage.'}</p>
        )}
        {groups.map(([kind, entries]) => {
          const unreadInGroup = entries.filter((item) => !item.read).map((item) => item.id)
          return (
            <section key={kind} className="mb-3" aria-label={kindLabel(kind)}>
              <div className="flex items-center px-1.5 pb-1">
                <h3 className="text-[11.5px] font-semibold uppercase tracking-[0.07em] text-[color:var(--os-text-3)]">{kindLabel(kind)}</h3>
                {unreadInGroup.length > 0 && (
                  <button type="button" className="ml-auto text-[11.5px] text-[color:var(--os-accent)] hover:underline" onClick={() => void notifications.markRead(unreadInGroup)}>
                    Gelesen
                  </button>
                )}
              </div>
              <ul className="space-y-1.5">
                {entries.map((item) => {
                  const app = item.href ? appForPath(item.href) : null
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => open(item)}
                        className="w-full rounded-[10px] border border-[color:var(--os-hairline)] bg-[color:var(--os-elevated)] px-3 py-2.5 text-left transition-colors hover:border-[color:var(--os-hairline-strong)]"
                      >
                        <span className="flex items-start gap-2">
                          {!item.read && <span className="mt-1.5 h-2 w-2 flex-none rounded-full bg-[color:var(--os-accent)]" aria-label="Ungelesen" />}
                          <span className="min-w-0 flex-1">
                            <span className="block text-[13px] font-semibold leading-snug">{item.title}</span>
                            {item.body && <span className="mt-0.5 block text-[12.5px] leading-snug text-[color:var(--os-text-2)]">{item.body}</span>}
                            <span className="mt-1 block text-[11px] text-[color:var(--os-text-3)]">
                              {timeAgo(item.createdAt)}{item.actorName ? ` · ${item.actorName}` : ''}{app ? ` · ${app.name}` : ''}
                            </span>
                          </span>
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            </section>
          )
        })}
      </div>
      <footer className="border-t border-[color:var(--os-hairline)] px-4 py-2">
        <button type="button" className="text-[12px] text-[color:var(--os-text-2)] hover:text-[color:var(--os-text)]" onClick={() => wm.openApp(SETTINGS_APP_ID, { props: { section: 'notifications' } })}>
          Mitteilungseinstellungen …
        </button>
      </footer>
    </aside>
  )
}

/**
 * Banner für neu eingetroffene Mitteilungen. Beim ersten Laden wird nichts
 * gezeigt – nur, was während der Sitzung dazukommt. „Nicht stören“ und
 * stummgeschaltete Arten unterdrücken Banner, nicht die Mitteilungen selbst.
 */
export function NotificationBanners() {
  const { notifications, wm } = useOs()
  const banners = usePrefs((prefs) => prefs.notifications.banners)
  const dnd = usePrefs((prefs) => prefs.notifications.doNotDisturb)
  const muted = usePrefs((prefs) => prefs.notifications.mutedKinds)
  const locked = useOsState((state) => state.locked)
  const seen = useRef<Set<string> | null>(null)
  const [queue, setQueue] = useState<NotificationItem[]>([])

  useEffect(() => {
    const items = notifications.inbox?.items
    if (!items) return
    if (!seen.current) {
      seen.current = new Set(items.map((item) => item.id))
      return
    }
    const fresh = items.filter((item) => !item.read && !seen.current!.has(item.id))
    for (const item of items) seen.current.add(item.id)
    if (!fresh.length || !banners || dnd || locked) return
    const visible = fresh.filter((item) => !muted.includes(item.kind))
    if (visible.length) setQueue((current) => [...visible, ...current].slice(0, 3))
  }, [banners, dnd, locked, muted, notifications.inbox])

  useEffect(() => {
    if (!queue.length) return
    const timer = window.setTimeout(() => setQueue((current) => current.slice(0, -1)), 7000)
    return () => window.clearTimeout(timer)
  }, [queue])

  if (!queue.length) return null
  return (
    <div className="pointer-events-none absolute bottom-[calc(var(--os-taskbar-h)+12px)] right-3 z-[9150] flex flex-col-reverse gap-2" role="region" aria-label="Neue Mitteilungen" aria-live="polite">
      {queue.map((item) => (
        <div key={item.id} className="os-toast os-panel pointer-events-auto">
          <button
            type="button"
            className="min-w-0 flex-1 text-left"
            onClick={() => {
              setQueue((current) => current.filter((entry) => entry.id !== item.id))
              void notifications.markRead([item.id])
              if (item.href) wm.openPath(item.href)
            }}
          >
            <span className="block text-[11px] font-semibold uppercase tracking-[0.07em] text-[color:var(--os-text-3)]">{kindLabel(item.kind)}</span>
            <span className="mt-0.5 block text-[13px] font-semibold">{item.title}</span>
            {item.body && <span className="mt-0.5 line-clamp-2 block text-[12.5px] text-[color:var(--os-text-2)]">{item.body}</span>}
          </button>
          <button type="button" className="os-tb-button self-start" aria-label="Banner schließen" onClick={() => setQueue((current) => current.filter((entry) => entry.id !== item.id))}>
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  )
}
