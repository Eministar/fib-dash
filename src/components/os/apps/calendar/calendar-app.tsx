'use client'

import { ChevronLeft, ChevronRight, Clock, MapPin, Megaphone, Plus, RefreshCw, Trash2, UserRound, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'

import { useFetch } from '@/hooks/use-fetch'
import { hasPermission } from '@/lib/permissions'

import { useOs } from '../../core/os-context'
import { AppShell, ErrorState, FormField, Loading, Sheet, ToolbarButton, ToolbarSpacer, ToolbarTitle, api } from '../../kit/ui'
import { displayBadge } from '../personnel/types'
import { EVENT_TYPES } from './event-types'

/* ───────── Daten ───────── */

interface CalendarAgent { id: string; firstName: string; lastName: string; badgeNumber: string }

interface CalendarEvent {
  id: string
  module: string | null
  title: string
  description: string | null
  type: string
  startsAt: string
  endsAt: string | null
  location: string | null
  discordAnnouncement: boolean
  agent: CalendarAgent | null
  createdBy: { displayName: string } | null
}

const CREATABLE = ['TRAINING', 'MEETING', 'ACADEMY', 'EXAM', 'HR_DEADLINE', 'OTHER']
const typeMeta = (type: string) => EVENT_TYPES.find((item) => item.value === type) ?? EVENT_TYPES[EVENT_TYPES.length - 1]

const MODULE_LABELS: Record<string, string> = { ACADEMY: 'Academy', HR: 'HR', SRU: 'S.R.U.', AIR_SUPPORT: 'Air Support', DETECTIVE: 'Detective Unit' }

/* ───────── Datum ───────── */

const HOUR_PX = 48
const DAY_MS = 86_400_000
const WEEKDAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So']

function startOfDay(date: Date) { const d = new Date(date); d.setHours(0, 0, 0, 0); return d }
function addDays(date: Date, days: number) { const d = new Date(date); d.setDate(d.getDate() + days); return d }
function startOfWeek(date: Date) { const d = startOfDay(date); return addDays(d, -((d.getDay() + 6) % 7)) }
function startOfMonth(date: Date) { return new Date(date.getFullYear(), date.getMonth(), 1) }
function sameDay(a: Date, b: Date) { return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate() }
function eventEnd(event: CalendarEvent) {
  const start = new Date(event.startsAt)
  const end = event.endsAt ? new Date(event.endsAt) : null
  return end && end > start ? end : new Date(start.getTime() + 60 * 60_000)
}
function isoWeek(date: Date) {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()))
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7))
  return Math.ceil(((d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 1)) / DAY_MS + 1) / 7)
}
const time = (date: Date) => date.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
function localInput(date: Date) {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

type View = 'week' | 'month' | 'agenda'

function visibleRange(view: View, cursor: Date) {
  if (view === 'week') { const from = startOfWeek(cursor); return { from, to: addDays(from, 7) } }
  const from = startOfWeek(startOfMonth(cursor))
  return { from, to: addDays(from, 42) }
}

/** Überlappende Termine eines Tages nebeneinander legen. */
function layoutDay(events: CalendarEvent[]) {
  const sorted = [...events].sort((a, b) => +new Date(a.startsAt) - +new Date(b.startsAt))
  const placed: { event: CalendarEvent; column: number; columns: number }[] = []
  let cluster: typeof placed = []
  let clusterEnd = 0
  const flush = () => {
    const columns = Math.max(1, ...cluster.map((item) => item.column + 1))
    cluster.forEach((item) => { item.columns = columns })
    cluster = []
  }
  for (const event of sorted) {
    const start = +new Date(event.startsAt)
    if (cluster.length && start >= clusterEnd) flush()
    const used = new Set(cluster.filter((item) => +eventEnd(item.event) > start).map((item) => item.column))
    let column = 0
    while (used.has(column)) column += 1
    const item = { event, column, columns: 1 }
    cluster.push(item)
    placed.push(item)
    clusterEnd = Math.max(clusterEnd, +eventEnd(event))
  }
  flush()
  return placed
}

/* ───────── App ───────── */

interface Draft {
  id?: string
  title: string
  type: string
  startsAt: string
  endsAt: string
  location: string
  description: string
  agentId: string
  discordAnnouncement: boolean
}

export function CalendarApp() {
  const { user } = useOs()
  const canManage = hasPermission(user, 'calendar:manage')
  const [view, setView] = useState<View>('week')
  const [cursor, setCursor] = useState(() => startOfDay(new Date()))
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  const range = useMemo(() => visibleRange(view === 'agenda' ? 'month' : view, cursor), [cursor, view])
  const url = `/api/calendar-events?from=${encodeURIComponent(range.from.toISOString())}&to=${encodeURIComponent(range.to.toISOString())}`
  const { data, loading, error, refetch } = useFetch<CalendarEvent[]>(url, 60_000)
  const { data: upcomingData } = useFetch<CalendarEvent[]>(`/api/calendar-events?from=${encodeURIComponent(startOfDay(now).toISOString())}&to=${encodeURIComponent(addDays(startOfDay(now), 15).toISOString())}`, 120_000)
  const { data: agents } = useFetch<CalendarAgent[]>(canManage && draft ? '/api/agents' : null, 0)

  const events = useMemo(() => (data ?? []).filter((event) => !hidden.has(event.type)), [data, hidden])
  const upcoming = useMemo(() => (upcomingData ?? []).filter((event) => eventEnd(event) >= now).slice(0, 6), [now, upcomingData])
  const selected = (data ?? []).find((event) => event.id === selectedId) ?? null

  const step = (direction: -1 | 1) => setCursor((current) => view === 'week' ? addDays(current, 7 * direction) : new Date(current.getFullYear(), current.getMonth() + direction, 1))

  const heading = view === 'week'
    ? (() => {
      const from = startOfWeek(cursor)
      const to = addDays(from, 6)
      const sameMonth = from.getMonth() === to.getMonth()
      return `${from.toLocaleDateString('de-DE', { day: 'numeric', ...(sameMonth ? {} : { month: 'long' }) })} bis ${to.toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' })}`
    })()
    : cursor.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' })

  const newDraft = (start: Date): Draft => ({
    title: '', type: 'TRAINING', startsAt: localInput(start), endsAt: localInput(new Date(start.getTime() + 60 * 60_000)),
    location: '', description: '', agentId: '', discordAnnouncement: false,
  })

  const openNew = (start?: Date) => {
    if (!canManage) return
    const base = start ?? (() => { const d = new Date(); d.setMinutes(0, 0, 0); d.setHours(d.getHours() + 1); return d })()
    setMessage(null)
    setDraft(newDraft(base))
  }

  const openEdit = (event: CalendarEvent) => {
    setMessage(null)
    setDraft({
      id: event.id, title: event.title, type: event.type, startsAt: localInput(new Date(event.startsAt)),
      endsAt: event.endsAt ? localInput(new Date(event.endsAt)) : '', location: event.location ?? '',
      description: event.description ?? '', agentId: event.agent?.id ?? '', discordAnnouncement: event.discordAnnouncement,
    })
  }

  const save = async () => {
    if (!draft) return
    if (!draft.title.trim()) { setMessage('Gib dem Termin einen Titel.'); return }
    if (!draft.startsAt) { setMessage('Lege fest, wann der Termin beginnt.'); return }
    setBusy(true)
    setMessage(null)
    try {
      const body = {
        title: draft.title.trim(),
        type: draft.type,
        // Ortszeit aus dem Formular → echter Zeitstempel (Server läuft in UTC).
        startsAt: new Date(draft.startsAt).toISOString(),
        endsAt: draft.endsAt ? new Date(draft.endsAt).toISOString() : null,
        location: draft.location.trim() || null,
        description: draft.description.trim() || null,
        agentId: draft.agentId || null,
        discordAnnouncement: draft.discordAnnouncement,
      }
      const saved = await api<CalendarEvent>(draft.id ? `/api/calendar-events/${draft.id}` : '/api/calendar-events', { method: draft.id ? 'PATCH' : 'POST', body })
      setDraft(null)
      setSelectedId(saved.id)
      setCursor(startOfDay(new Date(saved.startsAt)))
      await refetch()
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : 'Der Termin wurde nicht gespeichert.')
    } finally {
      setBusy(false)
    }
  }

  const remove = async (event: CalendarEvent) => {
    setBusy(true)
    try {
      await api(`/api/calendar-events/${event.id}`, { method: 'DELETE' })
      setSelectedId(null)
      await refetch()
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : 'Der Termin wurde nicht gelöscht.')
    } finally {
      setBusy(false)
    }
  }

  const toggleType = (type: string) => setHidden((current) => {
    const next = new Set(current)
    if (next.has(type)) next.delete(type)
    else next.add(type)
    return next
  })

  const presentTypes = new Set((data ?? []).map((event) => event.type))

  return (
    <AppShell toolbar={(
      <>
        <ToolbarTitle title="Dienstkalender" subtitle={view === 'week' ? `Kalenderwoche ${isoWeek(startOfWeek(cursor))}` : undefined} />
        <div className="cal-nav">
          <button type="button" aria-label={view === 'week' ? 'Vorige Woche' : 'Voriger Monat'} onClick={() => step(-1)}><ChevronLeft size={16} /></button>
          <button type="button" className="cal-today" onClick={() => setCursor(startOfDay(new Date()))}>Heute</button>
          <button type="button" aria-label={view === 'week' ? 'Nächste Woche' : 'Nächster Monat'} onClick={() => step(1)}><ChevronRight size={16} /></button>
        </div>
        <ToolbarSpacer />
        <div className="os-segmented" role="group" aria-label="Ansicht">
          {([['week', 'Woche'], ['month', 'Monat'], ['agenda', 'Liste']] as const).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={view === value} onClick={() => setView(value)}>{label}</button>
          ))}
        </div>
        <ToolbarButton icon={<RefreshCw size={15} />} label="Aktualisieren" onClick={() => void refetch()} />
        {canManage && <button type="button" className="os-button" data-variant="primary" onClick={() => openNew()}><Plus size={14} /> Termin</button>}
      </>
    )}>
      <div className="cal">
        <aside className="cal-rail">
          <MiniMonth cursor={cursor} onPick={(date) => { setCursor(date); if (view === 'month') setView('week') }} events={upcomingData ?? []} />
          <section>
            <h2 className="cal-rail-title">Terminarten</h2>
            <ul className="cal-legend">
              {EVENT_TYPES.filter((type) => presentTypes.has(type.value) || CREATABLE.includes(type.value)).map((type) => (
                <li key={type.value}>
                  <button type="button" aria-pressed={!hidden.has(type.value)} onClick={() => toggleType(type.value)} style={{ '--cal-c': type.color } as CSSProperties}>
                    <i aria-hidden />{type.label}
                  </button>
                </li>
              ))}
            </ul>
          </section>
          <section>
            <h2 className="cal-rail-title">Als Nächstes</h2>
            {upcoming.length === 0 ? <p className="cal-rail-empty">In den nächsten zwei Wochen steht nichts an.</p> : (
              <ol className="cal-next">
                {upcoming.map((event) => {
                  const start = new Date(event.startsAt)
                  return (
                    <li key={event.id}>
                      <button type="button" onClick={() => { setCursor(startOfDay(start)); setSelectedId(event.id) }} style={{ '--cal-c': typeMeta(event.type).color } as CSSProperties}>
                        <span className="cal-next-day">{sameDay(start, now) ? 'Heute' : sameDay(start, addDays(now, 1)) ? 'Morgen' : start.toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'short' })}</span>
                        <strong>{event.title}</strong>
                        <span className="cal-next-time">{time(start)} Uhr</span>
                      </button>
                    </li>
                  )
                })}
              </ol>
            )}
          </section>
        </aside>

        <div className="cal-stage">
          <header className="cal-heading"><h2>{heading}</h2>{loading && data && <span className="cal-sync">wird aktualisiert</span>}</header>
          {error && !data ? <ErrorState message={error} onRetry={() => void refetch()} /> : !data ? <Loading /> : view === 'week' ? (
            <WeekGrid cursor={cursor} now={now} events={events} selectedId={selectedId} onSelect={setSelectedId} onCreate={canManage ? openNew : undefined} />
          ) : view === 'month' ? (
            <MonthGrid cursor={cursor} now={now} events={events} selectedId={selectedId} onSelect={setSelectedId} onDay={(date) => { setCursor(date); setView('week') }} />
          ) : (
            <Agenda cursor={cursor} now={now} events={events} selectedId={selectedId} onSelect={setSelectedId} onCreate={canManage ? () => openNew() : undefined} />
          )}

          {selected && (
            <EventSheet
              event={selected}
              canManage={canManage}
              busy={busy}
              message={message}
              onClose={() => setSelectedId(null)}
              onEdit={() => openEdit(selected)}
              onDelete={() => void remove(selected)}
            />
          )}
        </div>
      </div>

      {draft && (
        <Sheet
          title={draft.id ? 'Termin bearbeiten' : 'Neuer Termin'}
          width={520}
          onClose={() => setDraft(null)}
          footer={<>
            <button type="button" className="os-button" onClick={() => setDraft(null)}>Abbrechen</button>
            <button type="button" className="os-button" data-variant="primary" disabled={busy} onClick={() => void save()}>{draft.id ? 'Änderungen speichern' : 'Termin anlegen'}</button>
          </>}
        >
          <FormField label="Titel"><input className="os-input w-full" value={draft.title} maxLength={190} onChange={(event) => setDraft({ ...draft, title: event.target.value })} placeholder="z. B. Schießtraining Gruppe B" /></FormField>
          <div className="cal-type-picker" role="radiogroup" aria-label="Terminart">
            {EVENT_TYPES.filter((type) => CREATABLE.includes(type.value) || type.value === draft.type).map((type) => (
              <button key={type.value} type="button" role="radio" aria-checked={draft.type === type.value} onClick={() => setDraft({ ...draft, type: type.value })} style={{ '--cal-c': type.color } as CSSProperties}>{type.label}</button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Beginn"><input type="datetime-local" className="os-input w-full" value={draft.startsAt} onChange={(event) => setDraft({ ...draft, startsAt: event.target.value })} /></FormField>
            <FormField label="Ende"><input type="datetime-local" className="os-input w-full" value={draft.endsAt} min={draft.startsAt} onChange={(event) => setDraft({ ...draft, endsAt: event.target.value })} /></FormField>
          </div>
          <FormField label="Ort"><input className="os-input w-full" value={draft.location} onChange={(event) => setDraft({ ...draft, location: event.target.value })} placeholder="Leer lassen, wenn offen" /></FormField>
          <FormField label="Betrifft Agent">
            <select className="os-input w-full" value={draft.agentId} onChange={(event) => setDraft({ ...draft, agentId: event.target.value })}>
              <option value="">Niemand bestimmtes</option>
              {(agents ?? []).map((agent) => <option key={agent.id} value={agent.id}>{agent.firstName} {agent.lastName} (FIB-{displayBadge(agent.badgeNumber)})</option>)}
            </select>
          </FormField>
          <FormField label="Beschreibung"><textarea className="os-input w-full" rows={4} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} /></FormField>
          <label className="cal-announce">
            <input type="checkbox" checked={draft.discordAnnouncement} onChange={(event) => setDraft({ ...draft, discordAnnouncement: event.target.checked })} />
            <span><strong>In Discord ankündigen</strong><small>{draft.id ? 'Bereits gesendete Ankündigungen werden nicht erneut verschickt.' : 'Der Termin wird im HR-Kanal veröffentlicht.'}</small></span>
          </label>
          {message && <p role="alert" className="mt-2 text-[12.5px] text-[color:var(--os-danger)]">{message}</p>}
        </Sheet>
      )}
    </AppShell>
  )
}

/* ───────── Mini-Monat ───────── */

function MiniMonth({ cursor, onPick, events }: { cursor: Date; onPick: (date: Date) => void; events: CalendarEvent[] }) {
  const [month, setMonth] = useState(() => startOfMonth(cursor))
  useEffect(() => { setMonth(startOfMonth(cursor)) }, [cursor])
  const first = startOfWeek(month)
  const today = new Date()
  const busy = new Set(events.map((event) => startOfDay(new Date(event.startsAt)).getTime()))
  const weekStart = startOfWeek(cursor).getTime()
  return (
    <section className="cal-mini" aria-label="Monatsübersicht">
      <header>
        <strong>{month.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' })}</strong>
        <button type="button" aria-label="Voriger Monat" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}><ChevronLeft size={14} /></button>
        <button type="button" aria-label="Nächster Monat" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}><ChevronRight size={14} /></button>
      </header>
      <div className="cal-mini-grid">
        {WEEKDAYS.map((day) => <span key={day} className="cal-mini-wd">{day.slice(0, 1)}</span>)}
        {Array.from({ length: 42 }, (_, index) => {
          const date = addDays(first, index)
          const inWeek = date.getTime() >= weekStart && date.getTime() < weekStart + 7 * DAY_MS
          return (
            <button
              key={index}
              type="button"
              onClick={() => onPick(date)}
              data-out={date.getMonth() !== month.getMonth()}
              data-today={sameDay(date, today)}
              data-week={inWeek}
              data-busy={busy.has(date.getTime())}
              aria-label={date.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })}
            >
              {date.getDate()}
            </button>
          )
        })}
      </div>
    </section>
  )
}

/* ───────── Woche ───────── */

function WeekGrid({ cursor, now, events, selectedId, onSelect, onCreate }: {
  cursor: Date
  now: Date
  events: CalendarEvent[]
  selectedId: string | null
  onSelect: (id: string) => void
  onCreate?: (start: Date) => void
}) {
  const scroller = useRef<HTMLDivElement>(null)
  const first = startOfWeek(cursor)
  const days = Array.from({ length: 7 }, (_, index) => addDays(first, index))

  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const inWeek = days.some((day) => sameDay(day, new Date()))
    el.scrollTop = Math.max(0, ((inWeek ? new Date().getHours() - 2 : 8) * HOUR_PX))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [first.getTime()])

  return (
    <div className="cal-week">
      <div className="cal-week-head" aria-hidden>
        <span />
        {days.map((day) => (
          <span key={day.getTime()} data-today={sameDay(day, now)} data-weekend={day.getDay() === 0 || day.getDay() === 6}>
            <small>{WEEKDAYS[(day.getDay() + 6) % 7]}</small>
            <b>{day.getDate()}</b>
          </span>
        ))}
      </div>
      <div className="cal-week-body" ref={scroller}>
        <div className="cal-week-grid" style={{ height: 24 * HOUR_PX }}>
          <div className="cal-hours" aria-hidden>
            {Array.from({ length: 24 }, (_, hour) => <span key={hour} style={{ top: hour * HOUR_PX }}>{hour === 0 ? '' : `${String(hour).padStart(2, '0')}:00`}</span>)}
          </div>
          {days.map((day) => {
            const dayStart = day.getTime()
            const dayEnd = dayStart + DAY_MS
            const dayEvents = events.filter((event) => +new Date(event.startsAt) < dayEnd && +eventEnd(event) > dayStart)
            return (
              <div
                key={dayStart}
                className="cal-day"
                data-today={sameDay(day, now)}
                data-weekend={day.getDay() === 0 || day.getDay() === 6}
                role="group"
                aria-label={day.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })}
                onDoubleClick={onCreate ? (event) => {
                  if ((event.target as HTMLElement).closest('.cal-event')) return
                  const rect = event.currentTarget.getBoundingClientRect()
                  const minutes = Math.floor(((event.clientY - rect.top) / HOUR_PX) * 2) * 30
                  onCreate(new Date(dayStart + minutes * 60_000))
                } : undefined}
              >
                {layoutDay(dayEvents).map(({ event, column, columns }) => {
                  const start = Math.max(+new Date(event.startsAt), dayStart)
                  const end = Math.min(+eventEnd(event), dayEnd)
                  const top = ((start - dayStart) / 3_600_000) * HOUR_PX
                  const height = Math.max(22, ((end - start) / 3_600_000) * HOUR_PX - 2)
                  const meta = typeMeta(event.type)
                  return (
                    <button
                      key={event.id}
                      type="button"
                      className="cal-event"
                      data-selected={selectedId === event.id}
                      data-short={height < 40}
                      data-past={+eventEnd(event) < now.getTime()}
                      onClick={() => onSelect(event.id)}
                      style={{ top, height, left: `calc(${(column / columns) * 100}% + 2px)`, width: `calc(${100 / columns}% - 4px)`, '--cal-c': meta.color } as CSSProperties}
                    >
                      <strong>{event.title}</strong>
                      <span>{time(new Date(event.startsAt))}{event.location ? `, ${event.location}` : ''}</span>
                    </button>
                  )
                })}
                {sameDay(day, now) && (
                  <div className="cal-now" style={{ top: ((now.getTime() - dayStart) / 3_600_000) * HOUR_PX }} aria-label={`Jetzt, ${time(now)} Uhr`} />
                )}
              </div>
            )
          })}
        </div>
      </div>
      {onCreate && <p className="cal-hint">Doppelklick in eine freie Stunde legt dort einen Termin an.</p>}
    </div>
  )
}

/* ───────── Monat ───────── */

function MonthGrid({ cursor, now, events, selectedId, onSelect, onDay }: {
  cursor: Date
  now: Date
  events: CalendarEvent[]
  selectedId: string | null
  onSelect: (id: string) => void
  onDay: (date: Date) => void
}) {
  const first = startOfWeek(startOfMonth(cursor))
  return (
    <div className="cal-month">
      <div className="cal-month-head" aria-hidden>{WEEKDAYS.map((day) => <span key={day}>{day}</span>)}</div>
      <div className="cal-month-grid">
        {Array.from({ length: 42 }, (_, index) => {
          const day = addDays(first, index)
          const dayEvents = events.filter((event) => sameDay(new Date(event.startsAt), day))
          return (
            <div key={index} className="cal-cell" data-out={day.getMonth() !== cursor.getMonth()} data-today={sameDay(day, now)}>
              <button type="button" className="cal-cell-date" onClick={() => onDay(day)} aria-label={`Woche mit dem ${day.toLocaleDateString('de-DE', { day: 'numeric', month: 'long' })} öffnen`}>{day.getDate()}</button>
              {dayEvents.slice(0, 3).map((event) => (
                <button key={event.id} type="button" className="cal-chip" data-selected={selectedId === event.id} onClick={() => onSelect(event.id)} style={{ '--cal-c': typeMeta(event.type).color } as CSSProperties}>
                  <span>{time(new Date(event.startsAt))}</span>{event.title}
                </button>
              ))}
              {dayEvents.length > 3 && <button type="button" className="cal-more" onClick={() => onDay(day)}>{dayEvents.length - 3} weitere</button>}
            </div>
          )
        })}
      </div>
    </div>
  )
}

/* ───────── Liste ───────── */

function Agenda({ cursor, now, events, selectedId, onSelect, onCreate }: {
  cursor: Date
  now: Date
  events: CalendarEvent[]
  selectedId: string | null
  onSelect: (id: string) => void
  onCreate?: () => void
}) {
  const monthEvents = events.filter((event) => {
    const start = new Date(event.startsAt)
    return start.getMonth() === cursor.getMonth() && start.getFullYear() === cursor.getFullYear()
  })
  const days = new Map<number, CalendarEvent[]>()
  for (const event of monthEvents) {
    const key = startOfDay(new Date(event.startsAt)).getTime()
    days.set(key, [...(days.get(key) ?? []), event])
  }
  if (days.size === 0) {
    return (
      <div className="cal-empty">
        <p>Für {cursor.toLocaleDateString('de-DE', { month: 'long' })} ist noch kein Termin eingetragen.</p>
        {onCreate && <button type="button" className="os-button" data-variant="primary" onClick={onCreate}><Plus size={14} /> Termin anlegen</button>}
      </div>
    )
  }
  return (
    <ol className="cal-agenda">
      {[...days.entries()].map(([key, items]) => {
        const day = new Date(key)
        return (
          <li key={key} data-past={key + DAY_MS < now.getTime()} data-today={sameDay(day, now)}>
            <div className="cal-agenda-date">
              <b>{day.getDate()}</b>
              <span>{day.toLocaleDateString('de-DE', { weekday: 'long' })}</span>
            </div>
            <ul>
              {items.map((event) => {
                const start = new Date(event.startsAt)
                const meta = typeMeta(event.type)
                return (
                  <li key={event.id}>
                    <button type="button" data-selected={selectedId === event.id} onClick={() => onSelect(event.id)} style={{ '--cal-c': meta.color } as CSSProperties}>
                      <span className="cal-agenda-time">{time(start)}{event.endsAt ? `–${time(new Date(event.endsAt))}` : ''}</span>
                      <span className="cal-agenda-main"><strong>{event.title}</strong>{event.location && <small>{event.location}</small>}</span>
                      <span className="cal-agenda-type">{meta.label}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </li>
        )
      })}
    </ol>
  )
}

/* ───────── Terminblatt ───────── */

function EventSheet({ event, canManage, busy, message, onClose, onEdit, onDelete }: {
  event: CalendarEvent
  canManage: boolean
  busy: boolean
  message: string | null
  onClose: () => void
  onEdit: () => void
  onDelete: () => void
}) {
  const { openPath } = useOs()
  const [confirming, setConfirming] = useState(false)
  useEffect(() => setConfirming(false), [event.id])
  const meta = typeMeta(event.type)
  const start = new Date(event.startsAt)
  const end = event.endsAt ? new Date(event.endsAt) : null
  return (
    <aside className="cal-sheet" style={{ '--cal-c': meta.color } as CSSProperties} aria-label={`Termin ${event.title}`} onKeyDown={(key) => { if (key.key === 'Escape') onClose() }}>
      <header>
        <span className="cal-sheet-type">{meta.label}{event.module ? ` der ${MODULE_LABELS[event.module] ?? event.module}` : ''}</span>
        <button type="button" aria-label="Schließen" onClick={onClose} autoFocus><X size={15} /></button>
      </header>
      <h3>{event.title}</h3>
      <dl>
        <div><dt><Clock size={14} aria-label="Zeit" /></dt><dd>
          {start.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })}<br />
          {time(start)}{end ? ` bis ${sameDay(start, end) ? time(end) : `${end.toLocaleDateString('de-DE')} ${time(end)}`}` : ''} Uhr
        </dd></div>
        {event.location && <div><dt><MapPin size={14} aria-label="Ort" /></dt><dd>{event.location}</dd></div>}
        {event.agent && <div><dt><UserRound size={14} aria-label="Agent" /></dt><dd>
          <button type="button" className="cal-link" onClick={() => openPath(`/agents/${event.agent!.id}`)}>{event.agent.firstName} {event.agent.lastName}</button>
          <span className="cal-badge">FIB-{displayBadge(event.agent.badgeNumber)}</span>
        </dd></div>}
        {event.discordAnnouncement && <div><dt><Megaphone size={14} aria-label="Discord" /></dt><dd>In Discord angekündigt</dd></div>}
      </dl>
      {event.description && <p className="cal-sheet-text" data-selectable>{event.description}</p>}
      <footer>
        <small>Eingetragen von {event.createdBy?.displayName.split('|').pop()?.trim() ?? 'unbekannt'}</small>
        {canManage && (
          <div>
            {confirming ? (
              <>
                <button type="button" className="os-button" onClick={() => setConfirming(false)}>Behalten</button>
                <button type="button" className="os-button" data-variant="danger" disabled={busy} onClick={onDelete}>Endgültig löschen</button>
              </>
            ) : (
              <>
                <button type="button" className="os-button" aria-label="Termin löschen" onClick={() => setConfirming(true)}><Trash2 size={13} /></button>
                <button type="button" className="os-button" data-variant="primary" onClick={onEdit}>Bearbeiten</button>
              </>
            )}
          </div>
        )}
      </footer>
      {message && <p role="alert" className="cal-sheet-error">{message}</p>}
    </aside>
  )
}
