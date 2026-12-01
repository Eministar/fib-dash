'use client'

import { BarChart3, CalendarPlus, Clock, FilePlus2, RefreshCw, StickyNote, UserPlus } from 'lucide-react'
import dynamic from 'next/dynamic'
import type { ReactNode } from 'react'

import { useFetch } from '@/hooks/use-fetch'
import { hasPermission } from '@/lib/permissions'

import { useOs } from '../../core/os-context'
import { hours, shortName } from '../../kit/hr'
import { ErrorState, Loading, formatDate, relativeTime } from '../../kit/ui'
import { TrafficLights, useWindowChrome } from '../../kit/window-chrome'
import { EVENT_TYPES } from '../calendar/event-types'
import { ToolWindow } from '../module-app'
import { displayBadge } from '../personnel/types'

const Statistics = dynamic(() => import('@/components/dashboard/statistics'), { loading: () => <Loading /> })

interface RankSummary { name: string; color: string }
interface AgentPreview { id: string; badgeNumber: string; firstName: string; lastName: string; hireDate?: string; lastOnline?: string | null; rank: RankSummary }
interface Stats {
  activeAgents: number
  awayAgents: number
  inactiveAgents: number
  currentAgents: number
  recentPromotions: number
  recentTerminations: number
  trainingCompletionRate: number
  draftRankChangeLists: number
  recentWindowDays: number
  dutyTimes: { activeCount: number; totalWeekDurationMs: number } | null
  activeAbsences: { id: string; startsAt: string; endsAt: string; reason: string; agent: { id: string; firstName: string; lastName: string; badgeNumber: string; rank: RankSummary } }[]
  attentionAgents: AgentPreview[]
  recentHires: AgentPreview[]
  recentActivity: { id: string; action: string; details: string | null; createdAt: string; user: { displayName: string } | null; agent: { id: string; firstName: string; lastName: string } | null }[]
  notifications: { id: string; severity: 'info' | 'warning' | 'error'; title: string; description: string; href: string }[]
}
interface DutyRow { id: string; badgeNumber: string; firstName: string; lastName: string; avatarUrl: string | null; rank: RankSummary; activeSession: { clockInAt: string; currentDurationMs: number } | null }
interface CalendarEvent { id: string; title: string; type: string; startsAt: string; location: string | null }

/** Lagezentrum: der Lagebericht des Tages – als Schriftstück auf dem Tisch. */
export function OverviewApp() {
  const chrome = useWindowChrome()
  const path = new URL(chrome.path ?? '/dashboard', 'https://fib.invalid')
  if (path.pathname === '/statistics' || path.searchParams.get('view') === 'statistics') {
    return <ToolWindow title="Statistik" back="/dashboard"><div className="os-tool-content"><Statistics /></div></ToolWindow>
  }
  return <Briefing />
}

function greeting() {
  const hour = new Date().getHours()
  return hour < 5 ? 'Gute Nacht' : hour < 11 ? 'Guten Morgen' : hour < 18 ? 'Guten Tag' : 'Guten Abend'
}

/** Technische Kürzel aus Protokolltexten entfernen. */
function cleanDetails(text: string) {
  return text.replace(/__terminated__?\w*/g, '').replace(/\bTERMINATED\b/g, 'gekündigt').replace(/\bACTIVE\b/g, 'aktiv')
}

function Briefing() {
  const chrome = useWindowChrome()
  const { wm, user, profile } = useOs()
  const canCalendar = hasPermission(user, 'calendar:view')
  const canDuty = hasPermission(user, 'duty-times:view')
  const { data, error, refetch } = useFetch<Stats>('/api/stats', 60_000)
  const { data: duty } = useFetch<{ rows: DutyRow[] }>(canDuty ? '/api/duty-times' : null, 60_000)
  const from = new Date()
  from.setHours(0, 0, 0, 0)
  const { data: events } = useFetch<CalendarEvent[]>(canCalendar ? `/api/calendar-events?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(new Date(from.getTime() + 8 * 86_400_000).toISOString())}` : null, 120_000)
  const name = profile?.agent?.name ?? shortName(user.displayName)
  const today = new Date()
  const onDuty = (duty?.rows ?? []).filter((row) => row.activeSession).sort((a, b) => (b.activeSession!.currentDurationMs) - (a.activeSession!.currentDurationMs))
  const openAgent = (id: string) => wm.openPath(`/agents/${id}`)

  const quick: { label: string; icon: ReactNode; run: () => void; show: boolean }[] = [
    { label: 'Agent einstellen', icon: <UserPlus size={15} />, run: () => wm.openPath('/agents/new'), show: hasPermission(user, 'agents:write') },
    { label: 'Termin', icon: <CalendarPlus size={15} />, run: () => wm.openApp('calendar'), show: hasPermission(user, 'calendar:manage') },
    { label: 'Zeiterfassung', icon: <Clock size={15} />, run: () => wm.openApp('duty'), show: canDuty },
    { label: 'Notiz', icon: <StickyNote size={15} />, run: () => wm.openApp('notes'), show: hasPermission(user, 'notes:view') },
    { label: 'Dokument', icon: <FilePlus2 size={15} />, run: () => wm.openApp('uploads'), show: hasPermission(user, 'uploads:view') || hasPermission(user, 'uploads:manage') },
  ]

  const tasks = data ? [
    ...data.notifications.map((note) => ({ id: note.id, title: note.title, text: note.description, urgent: note.severity !== 'info', run: () => wm.openPath(note.href) })),
    ...(hasPermission(user, 'rank-changes:view') && data.draftRankChangeLists > 0 ? [{
      id: 'rank-drafts',
      title: data.draftRankChangeLists === 1 ? 'Eine Rangänderungsliste liegt im Entwurf' : `${data.draftRankChangeLists} Rangänderungslisten liegen im Entwurf`,
      text: 'Abstimmen und ausführen, damit die Ränge übernommen werden.',
      urgent: false,
      run: () => wm.openApp('rank-changes'),
    }] : []),
  ] : []

  return (
    <div className="share-room os-shelf-room os-brief">
      <div className="os-shelf-bar" {...chrome.dragHandlers}>
        <span className="os-shelf-bar-title">Lagezentrum</span>
        <TrafficLights chrome={chrome} />
      </div>
      <div className="os-shelf-scroll">
        <header className="share-head">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/shield.webp" alt="" aria-hidden className="share-crest" />
          <div className="min-w-0 flex-1">
            <p className="share-eyebrow">Federal Investigation Bureau · Lagezentrum</p>
            <h1 className="share-title">{greeting()}, {name}.</h1>
            <p className="share-sub">Lagebericht vom {today.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p>
          </div>
          <div className="os-shelf-actions">
            <button type="button" className="binder-tool" onClick={() => chrome.navigate('/dashboard?view=statistics', 'Statistik')}><BarChart3 size={15} /> Statistik</button>
            <button type="button" className="binder-tool" aria-label="Aktualisieren" onClick={() => void refetch()}><RefreshCw size={15} /></button>
          </div>
        </header>

        <nav className="os-brief-quick" aria-label="Schnellzugriff">
          {quick.filter((item) => item.show).map((item) => <button key={item.label} type="button" className="binder-tool" onClick={item.run}>{item.icon}{item.label}</button>)}
        </nav>

        {error && !data ? <ErrorState message={error} onRetry={() => void refetch()} /> : !data ? <Loading label="Lagebericht wird zusammengestellt …" /> : (
          <div className="os-brief-desk">
            <article className="os-paper">
              <header className="a4-header">
                <div className="a4-mark">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src="/shield.webp" alt="" aria-hidden />
                  <div><p className="a4-dept">Federal Investigation Bureau</p><p className="a4-division">Lagezentrum · Los Santos</p></div>
                </div>
                <div className="a4-header-meta"><span>Lagebericht</span><strong>{today.toLocaleDateString('de-DE')}</strong></div>
              </header>

              <h2 className="a4-section-title">1. Personallage</h2>
              <table className="a4-table">
                <tbody>
                  <tr><th>Im Dienst</th><td>{data.dutyTimes ? `${data.dutyTimes.activeCount} Agents, zusammen ${hours(data.dutyTimes.totalWeekDurationMs, 0)} in dieser Woche` : 'keine Erfassung'}</td></tr>
                  <tr><th>Personalbestand</th><td>{data.activeAgents} aktiv, {data.awayAgents} abgemeldet, {data.inactiveAgents} inaktiv</td></tr>
                  <tr><th>Bewegungen ({data.recentWindowDays} Tage)</th><td>{data.recentPromotions} Beförderungen, {data.recentTerminations} Austritte</td></tr>
                  <tr><th>Ausbildungsstand</th><td>{Math.round(data.trainingCompletionRate)} % abgeschlossen</td></tr>
                </tbody>
              </table>
              {data.activeAbsences.length > 0 && (
                <>
                  <h3 className="a4-subhead">Abwesend</h3>
                  {data.activeAbsences.map((absence) => (
                    <button key={absence.id} type="button" className="a4-link-row" onClick={() => openAgent(absence.agent.id)}>
                      <span className="a4-link-no">FIB-{displayBadge(absence.agent.badgeNumber)}</span>
                      <span className="a4-link-title">{absence.agent.firstName} {absence.agent.lastName}: {absence.reason}</span>
                      <span className="a4-link-no">bis {formatDate(absence.endsAt)}</span>
                    </button>
                  ))}
                </>
              )}

              <h2 className="a4-section-title">2. Offene Vorgänge</h2>
              {tasks.length === 0 ? <p className="a4-muted">Keine offenen Vorgänge.</p> : tasks.map((task, index) => (
                <button key={task.id} type="button" className="a4-link-row os-brief-task" onClick={task.run}>
                  <span className="a4-link-kind" style={{ background: task.urgent ? '#8a1c1c' : '#5b4a1c' }}>{task.urgent ? 'Prüfen' : 'Freigabe'}</span>
                  <span className="a4-link-title"><strong>{index + 1}. {task.title}</strong><br /><small>{task.text}</small></span>
                </button>
              ))}

              {canCalendar && (
                <>
                  <h2 className="a4-section-title">3. Termine</h2>
                  {!events ? <p className="a4-muted">Wird geladen …</p> : events.length === 0 ? <p className="a4-muted">In den nächsten sieben Tagen ist nichts angesetzt.</p> : events.slice(0, 6).map((event) => {
                    const start = new Date(event.startsAt)
                    const type = EVENT_TYPES.find((item) => item.value === event.type)
                    return (
                      <button key={event.id} type="button" className="a4-link-row" onClick={() => wm.openApp('calendar')}>
                        <span className="a4-link-no">{start.toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' })}, {start.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}</span>
                        <span className="a4-link-title">{event.title}{event.location ? `, ${event.location}` : ''}</span>
                        {type && <span className="a4-link-kind" style={{ background: type.color }}>{type.label}</span>}
                      </button>
                    )
                  })}
                </>
              )}

              <h2 className="a4-section-title">{canCalendar ? '4.' : '3.'} Vorkommnisse</h2>
              {data.recentActivity.slice(0, 8).map((item, index) => (
                <div key={item.id} className="a4-entry">
                  <div className="a4-entry-head">
                    <span className="a4-entry-no">{index + 1}</span>
                    <div>
                      <p className="a4-entry-meta">{relativeTime(item.createdAt)} · {shortName(item.user?.displayName ?? 'System')}</p>
                      <p className="a4-text a4-entry-text">
                        {item.agent && <button type="button" className="os-brief-name" onClick={() => openAgent(item.agent!.id)}>{item.agent.firstName} {item.agent.lastName}</button>}
                        {item.agent && ': '}{cleanDetails(item.details || item.action)}
                      </p>
                    </div>
                  </div>
                </div>
              ))}
              <footer className="a4-footer"><span>Lagebericht · Nur für den Dienstgebrauch</span><span>erstellt {today.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr</span></footer>
            </article>

            <aside className="os-brief-side">
              <h2 className="shelf-label">Im Dienst <span>{onDuty.length}</span></h2>
              {canDuty && onDuty.length === 0 && <p className="os-brief-quiet">Gerade ist niemand eingestempelt.</p>}
              <div className="os-brief-photos">
                {onDuty.map((row, index) => (
                  <button key={row.id} type="button" className="os-brief-photo" style={{ ['--tilt' as string]: `${(index % 3 - 1) * 1.6}deg` }} onClick={() => openAgent(row.id)}>
                    <span className="os-brief-photo-img" style={{ backgroundImage: row.avatarUrl ? `url(${row.avatarUrl})` : undefined }}>{!row.avatarUrl && `${row.firstName[0]}${row.lastName[0]}`}</span>
                    <strong>{row.firstName} {row.lastName}</strong>
                    <small>FIB-{displayBadge(row.badgeNumber)} · seit {new Date(row.activeSession!.clockInAt).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}</small>
                  </button>
                ))}
              </div>
              {data.recentHires.length > 0 && (
                <>
                  <h2 className="shelf-label">Neu im Bureau</h2>
                  <ul className="os-brief-list">
                    {data.recentHires.slice(0, 5).map((agent) => (
                      <li key={agent.id}><button type="button" onClick={() => openAgent(agent.id)}><span>FIB-{displayBadge(agent.badgeNumber)}</span>{agent.firstName} {agent.lastName}<small>{agent.hireDate ? formatDate(agent.hireDate) : ''}</small></button></li>
                    ))}
                  </ul>
                </>
              )}
              {data.attentionAgents.length > 0 && (
                <>
                  <h2 className="shelf-label">Lange nicht gesehen</h2>
                  <ul className="os-brief-list">
                    {data.attentionAgents.slice(0, 5).map((agent) => (
                      <li key={agent.id}><button type="button" onClick={() => openAgent(agent.id)}><span>FIB-{displayBadge(agent.badgeNumber)}</span>{agent.firstName} {agent.lastName}<small>{relativeTime(agent.lastOnline)}</small></button></li>
                    ))}
                  </ul>
                </>
              )}
            </aside>
          </div>
        )}
      </div>
    </div>
  )
}
