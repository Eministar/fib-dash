'use client'

import { LogIn, LogOut, RefreshCw, ShieldCheck } from 'lucide-react'
import { useMemo, useState, type CSSProperties } from 'react'

import { useFetch } from '@/hooks/use-fetch'
import { hasPermission } from '@/lib/permissions'
import { matchesSearch } from '@/lib/core/search-match'

import { useOs } from '../../core/os-context'
import {
  ConfirmAction,
  HrChips,
  HrDrawer,
  HrEmpty,
  HrFacts,
  HrSearch,
  HrSection,
  HrSummary,
  HrTable,
  HrWindow,
  Person,
  Pill,
  clock,
  hours,
  useNow,
  type HrColumn,
} from '../../kit/hr'
import { ErrorState, Loading, api, relativeTime } from '../../kit/ui'
import { displayBadge } from '../personnel/types'

interface DutyAgent {
  id: string
  badgeNumber: string
  firstName: string
  lastName: string
  avatarUrl: string | null
  rank: { name: string; color: string; sortOrder: number }
  activeSession: { id: string; clockInAt: string; currentDurationMs: number } | null
  online: boolean
  weekDurationMs: number
  totalDurationMs: number
  sessionCount: number
  averageSessionMs: number
  longestSessionMs: number
  lastSeenAt: string | null
  activityCheckPending?: boolean
  daily: { date: string; label: string; durationMs: number }[]
}

interface DutySnapshot {
  mode: 'api' | 'manual'
  weekStart: string
  activeCount: number
  totalWeekDurationMs: number
  totalSessionCount: number
  rows: DutyAgent[]
  sync: { configured: boolean; errorCount: number; errorSummary: { message: string; count: number }[]; results: unknown[] }
}

interface MyDuty {
  mode: string
  linked: boolean
  session: { id: string; clockInAt: string; activityCheckDeadline: string | null } | null
}

interface Board {
  period: string
  start: string
  end: string
  participantCount: number
  totalDurationMs: number
  rows: { id: string; badgeNumber: string; firstName: string; lastName: string; avatarUrl: string | null; rank: { name: string; color: string }; durationMs: number }[]
}

type Tab = 'me' | 'presence' | 'timesheet' | 'report'
type Period = 'week' | 'month' | 'last-month'

const fullName = (agent: { firstName: string; lastName: string }) => `${agent.firstName} ${agent.lastName}`
const WEEK_TARGET_MS = 10 * 3_600_000

export function DutyApp() {
  const { user, profile } = useOs()
  const canManage = hasPermission(user, 'duty-times:manage')
  const [tab, setTab] = useState<Tab>('me')
  const [openId, setOpenId] = useState<string | null>(null)
  const { data, loading, error, refetch } = useFetch<DutySnapshot>('/api/duty-times', 30_000)
  const { data: me, setData: setMe, refetch: refetchMe } = useFetch<MyDuty>('/api/duty-times/me', 30_000)

  const open = data?.rows.find((agent) => agent.id === openId) ?? null
  const myRow = data?.rows.find((agent) => agent.id === profile?.agent?.id) ?? null
  const weekLabel = data ? `Woche ab ${new Date(data.weekStart).toLocaleDateString('de-DE', { day: 'numeric', month: 'long' })}` : undefined

  return (
    <HrWindow
      title="Zeiterfassung"
      meta={data ? `${weekLabel}, ${data.mode === 'manual' ? 'Erfassung per Stempeluhr' : 'automatische Erfassung über den Spielserver'}` : undefined}
      actions={<button type="button" className="hr-btn" onClick={() => { void refetch(); void refetchMe() }}><RefreshCw size={14} /> Aktualisieren</button>}
      tabs={[
        { id: 'me', label: 'Meine Zeiten' },
        { id: 'presence', label: 'Anwesenheit', count: data?.activeCount },
        { id: 'timesheet', label: 'Stundenzettel' },
        { id: 'report', label: 'Auswertung' },
      ]}
      tab={tab}
      onTab={(id) => setTab(id as Tab)}
      drawer={open && (
        <AgentDrawer agent={open} canManage={canManage} onClose={() => setOpenId(null)} onChanged={() => void refetch()} />
      )}
    >
      {data?.mode === 'api' && <SyncProblem sync={data.sync} showDetails={canManage} />}
      {error && !data ? <ErrorState message={error} onRetry={() => void refetch()} /> : !data ? <Loading /> : (
        tab === 'me' ? <MyTime me={me} myRow={myRow} mode={data.mode} onMe={setMe} onChanged={() => void refetch()} />
          : tab === 'presence' ? <Presence rows={data.rows} syncFailed={data.mode === 'api' && (!data.sync.configured || data.sync.errorCount > 0)} onOpen={setOpenId} openId={openId} />
          : tab === 'timesheet' ? <Timesheet data={data} onOpen={setOpenId} openId={openId} />
          : <Report onOpen={setOpenId} />
      )}
      {loading && data && <span className="sr-only" role="status">Wird aktualisiert</span>}
    </HrWindow>
  )
}

/** Ohne diesen Hinweis sieht ein Ausfall der Schnittstelle aus wie „niemand im Dienst“. */
function SyncProblem({ sync, showDetails }: { sync: DutySnapshot['sync']; showDetails: boolean }) {
  if (sync.configured && sync.errorCount === 0) return null
  return (
    <div role="alert" className="duty-clock-warn duty-sync-warn">
      <strong>{sync.configured
        ? `Der Spielserver antwortet nicht richtig: ${sync.errorCount} von ${sync.results.length} Abfragen sind fehlgeschlagen.`
        : 'Die Verbindung zum Spielserver ist nicht eingerichtet.'}</strong>
      {' '}Anwesenheit und Zeiten sind deshalb unvollständig.
      {showDetails && sync.errorSummary.map((entry) => <div key={entry.message}>{entry.count}× {entry.message}</div>)}
    </div>
  )
}

/* ───────── Meine Zeiten ───────── */

function MyTime({ me, myRow, mode, onMe, onChanged }: {
  me: MyDuty | null
  myRow: DutyAgent | null
  mode: 'api' | 'manual'
  onMe: (value: MyDuty) => void
  onChanged: () => void
}) {
  const now = useNow(1000)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const session = me?.session ?? null
  const running = session ? now.getTime() - new Date(session.clockInAt).getTime() : myRow?.activeSession ? myRow.activeSession.currentDurationMs : 0
  const onDuty = Boolean(session || myRow?.activeSession)

  const act = async (action: 'clock-in' | 'clock-out' | 'confirm') => {
    setBusy(true)
    setMessage(null)
    try {
      onMe(await api<MyDuty>('/api/duty-times/me', { method: 'POST', body: { action, sessionId: me?.session?.id } }))
      onChanged()
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : 'Die Buchung ist fehlgeschlagen.')
    } finally {
      setBusy(false)
    }
  }

  if (me && !me.linked) {
    return <HrEmpty title="Kein Agent verknüpft" text="Dein Konto ist mit keiner Personalakte verbunden. Die Personalabteilung kann die Verknüpfung in deiner Akte herstellen." />
  }

  const week = myRow?.daily ?? []
  const maxDay = Math.max(3_600_000, ...week.map((day) => day.durationMs))
  const weekMs = myRow?.weekDurationMs ?? 0
  const today = new Date().toDateString()

  return (
    <div className="duty-me">
      <section className="duty-clock" data-on={onDuty}>
        <div className="duty-clock-state">
          <Pill tone={onDuty ? 'green' : 'gray'}>{onDuty ? 'Im Dienst' : 'Nicht eingestempelt'}</Pill>
          {session && <span>seit {new Date(session.clockInAt).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr</span>}
        </div>
        <p className="duty-clock-time" aria-live="off">{clock(running)}</p>
        {mode === 'manual' ? (
          <div className="duty-clock-actions">
            {session?.activityCheckDeadline && (
              <button type="button" className="hr-btn" data-variant="primary" disabled={busy} onClick={() => void act('confirm')}>
                <ShieldCheck size={15} /> Anwesenheit bestätigen
              </button>
            )}
            <button type="button" className="duty-punch" data-on={Boolean(session)} disabled={busy || !me} onClick={() => void act(session ? 'clock-out' : 'clock-in')}>
              {session ? <LogOut size={18} /> : <LogIn size={18} />}
              {session ? 'Ausstempeln' : 'Einstempeln'}
            </button>
          </div>
        ) : (
          <p className="duty-clock-note">Deine Zeit wird automatisch erfasst, solange du auf dem Server im Dienst bist.</p>
        )}
        {session?.activityCheckDeadline && <p className="duty-clock-warn">Bitte bestätige deine Anwesenheit bis {new Date(session.activityCheckDeadline).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr, sonst wirst du ausgestempelt.</p>}
        {message && <p role="alert" className="hr-error">{message}</p>}
      </section>

      <section className="duty-week">
        <div className="duty-week-head">
          <div>
            <h2>Diese Woche</h2>
            <p>{hours(weekMs)} von {hours(WEEK_TARGET_MS, 0)} Richtwert</p>
          </div>
          <div className="hr-bar duty-week-progress" style={{ '--hr-bar': weekMs >= WEEK_TARGET_MS ? 'var(--hr-green)' : 'var(--os-accent)' } as CSSProperties}>
            <i style={{ width: `${Math.min(100, (weekMs / WEEK_TARGET_MS) * 100)}%` }} />
          </div>
        </div>
        {week.length === 0 ? <p className="hr-muted">Noch keine Zeiten in dieser Woche.</p> : (
          <table className="duty-sheet">
            <thead><tr><th scope="col">Tag</th><th scope="col">Dienstzeit</th><th scope="col" aria-label="Verlauf" /></tr></thead>
            <tbody>
              {week.map((day) => {
                const date = new Date(day.date)
                return (
                  <tr key={day.date} data-today={date.toDateString() === today} data-future={date.getTime() > now.getTime()}>
                    <th scope="row">{date.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'numeric' })}</th>
                    <td className="hr-num">{day.durationMs ? hours(day.durationMs) : '–'}</td>
                    <td><div className="hr-bar"><i style={{ width: `${(day.durationMs / maxDay) * 100}%` }} /></div></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
        {myRow && (
          <HrFacts items={[
            { label: 'Einsätze diese Woche', value: myRow.sessionCount },
            { label: 'Längster Einsatz', value: hours(myRow.longestSessionMs) },
            { label: 'Durchschnitt', value: hours(myRow.averageSessionMs) },
            { label: 'Gesamt seit Beginn', value: hours(myRow.totalDurationMs, 0) },
          ]} />
        )}
      </section>
    </div>
  )
}

/* ───────── Anwesenheit ───────── */

function Presence({ rows, syncFailed, onOpen, openId }: { rows: DutyAgent[]; syncFailed: boolean; onOpen: (id: string) => void; openId: string | null }) {
  const now = useNow(30_000)
  const [search, setSearch] = useState('')
  const onDuty = rows.filter((agent) => agent.activeSession)
  const recent = rows
    .filter((agent) => !agent.activeSession && agent.lastSeenAt && now.getTime() - new Date(agent.lastSeenAt).getTime() < 3 * 86_400_000)
    .sort((a, b) => +new Date(b.lastSeenAt!) - +new Date(a.lastSeenAt!))
  const match = (agent: DutyAgent) => !search.trim() || matchesSearch(search, [fullName(agent), agent.badgeNumber, agent.rank.name])

  return (
    <>
      <div className="duty-presence-bar">
        <HrSearch value={search} onChange={setSearch} placeholder="Person suchen" />
        <span className="hr-muted">{onDuty.length} von {rows.length} Agents im Dienst</span>
      </div>
      <h2 className="duty-h">Jetzt im Dienst</h2>
      {onDuty.filter(match).length === 0 ? syncFailed
        ? <HrEmpty title="Kein aktueller Stand" text="Wer gerade im Dienst ist, lässt sich ohne den Spielserver nicht sagen." />
        : <HrEmpty title="Gerade ist niemand im Dienst" text="Sobald jemand einstempelt, erscheint die Person hier." /> : (
        <ul className="duty-cards">
          {onDuty.filter(match).sort((a, b) => b.activeSession!.currentDurationMs - a.activeSession!.currentDurationMs).map((agent) => {
            const since = new Date(agent.activeSession!.clockInAt)
            return (
              <li key={agent.id}>
                <button type="button" data-selected={openId === agent.id} onClick={() => onOpen(agent.id)}>
                  <Person name={fullName(agent)} badge={agent.badgeNumber} sub={<span>{agent.rank.name}</span>} url={agent.avatarUrl} color={agent.rank.color} size={40} />
                  <span className="duty-card-time">
                    <strong className="hr-num">{hours(now.getTime() - since.getTime())}</strong>
                    <small>seit {since.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr</small>
                  </span>
                  {agent.activityCheckPending && <Pill tone="amber">Bestätigung offen</Pill>}
                </button>
              </li>
            )
          })}
        </ul>
      )}
      {recent.filter(match).length > 0 && (
        <>
          <h2 className="duty-h">Zuletzt aktiv</h2>
          <ul className="duty-recent">
            {recent.filter(match).slice(0, 12).map((agent) => (
              <li key={agent.id}>
                <button type="button" onClick={() => onOpen(agent.id)}>
                  <Person name={fullName(agent)} badge={agent.badgeNumber} url={agent.avatarUrl} size={30} />
                  <span className="hr-muted">{relativeTime(agent.lastSeenAt)}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  )
}

/* ───────── Stundenzettel ───────── */

function Timesheet({ data, onOpen, openId }: { data: DutySnapshot; onOpen: (id: string) => void; openId: string | null }) {
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<'all' | 'low' | 'none'>('all')
  const days = data.rows[0]?.daily ?? []
  const rows = useMemo(() => data.rows.filter((agent) => {
    if (filter === 'none' && agent.weekDurationMs > 0) return false
    if (filter === 'low' && (agent.weekDurationMs === 0 || agent.weekDurationMs >= WEEK_TARGET_MS)) return false
    return !search.trim() || matchesSearch(search, [fullName(agent), agent.badgeNumber, agent.rank.name])
  }), [data.rows, filter, search])
  const counts = {
    none: data.rows.filter((agent) => agent.weekDurationMs === 0).length,
    low: data.rows.filter((agent) => agent.weekDurationMs > 0 && agent.weekDurationMs < WEEK_TARGET_MS).length,
  }
  const today = new Date().toDateString()

  const columns: HrColumn<DutyAgent>[] = [
    {
      key: 'name', header: 'Agent', width: 'minmax(190px, 1.6fr)', sort: (agent) => agent.lastName,
      render: (agent) => <Person name={fullName(agent)} badge={agent.badgeNumber} url={agent.avatarUrl} size={28} />,
    },
    ...days.map((day, index): HrColumn<DutyAgent> => ({
      key: `d${index}`,
      header: new Date(day.date).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric' }),
      width: 'minmax(52px, 0.6fr)',
      align: 'right',
      optional: true,
      sort: (agent) => agent.daily[index]?.durationMs ?? 0,
      render: (agent) => {
        const ms = agent.daily[index]?.durationMs ?? 0
        return <span className="duty-cell hr-num" data-level={ms === 0 ? 0 : ms < 3_600_000 ? 1 : ms < 3 * 3_600_000 ? 2 : 3} data-today={new Date(day.date).toDateString() === today}>{ms ? (ms / 3_600_000).toLocaleString('de-DE', { maximumFractionDigits: 1 }) : '·'}</span>
      },
    })),
    {
      key: 'week', header: 'Summe', width: '84px', align: 'right', sort: (agent) => agent.weekDurationMs,
      render: (agent) => <strong className="hr-num" style={{ color: agent.weekDurationMs === 0 ? 'var(--hr-red)' : agent.weekDurationMs < WEEK_TARGET_MS ? 'var(--hr-amber)' : undefined }}>{hours(agent.weekDurationMs)}</strong>,
    },
  ]

  return (
    <>
      <HrSummary items={[
        { label: 'Stunden im Team', value: hours(data.totalWeekDurationMs, 0) },
        { label: 'Einsätze', value: data.totalSessionCount },
        { label: 'Unter Richtwert', value: counts.low, tone: counts.low ? 'amber' : undefined, onClick: () => setFilter(filter === 'low' ? 'all' : 'low'), active: filter === 'low' },
        { label: 'Ohne Dienstzeit', value: counts.none, tone: counts.none ? 'red' : undefined, onClick: () => setFilter(filter === 'none' ? 'all' : 'none'), active: filter === 'none' },
      ]} />
      <div className="duty-presence-bar">
        <HrSearch value={search} onChange={setSearch} placeholder="Person suchen" />
        <HrChips label="Filter" value={filter} onChange={setFilter} options={[{ value: 'all', label: 'Alle' }, { value: 'low', label: 'Unter 10 h' }, { value: 'none', label: 'Ohne Dienst' }]} />
      </div>
      <HrTable
        label="Stundenzettel der Woche"
        rows={rows}
        columns={columns}
        onOpen={(agent) => onOpen(agent.id)}
        selectedId={openId}
        initialSort={{ key: 'week', dir: 'desc' }}
        empty={<HrEmpty title="Keine Einträge" text="Für diesen Filter gibt es niemanden." />}
      />
    </>
  )
}

/* ───────── Auswertung ───────── */

function Report({ onOpen }: { onOpen: (id: string) => void }) {
  const [period, setPeriod] = useState<Period>('month')
  const { data, error, refetch } = useFetch<Board>(`/api/duty-times/leaderboard?period=${period}`, 120_000)
  const max = Math.max(1, ...(data?.rows.map((row) => row.durationMs) ?? [1]))
  const range = data ? `${new Date(data.start).toLocaleDateString('de-DE', { day: 'numeric', month: 'long' })} bis ${new Date(new Date(data.end).getTime() - 1).toLocaleDateString('de-DE', { day: 'numeric', month: 'long' })}` : ''

  return (
    <>
      <div className="duty-presence-bar">
        <HrChips label="Zeitraum" value={period} onChange={setPeriod} options={[{ value: 'week', label: 'Diese Woche' }, { value: 'month', label: 'Dieser Monat' }, { value: 'last-month', label: 'Letzter Monat' }]} />
        <span className="hr-muted">{range}</span>
      </div>
      {error && !data ? <ErrorState message={error} onRetry={() => void refetch()} /> : !data ? <Loading /> : (
        <>
          <HrSummary items={[
            { label: 'Stunden gesamt', value: hours(data.totalDurationMs, 0) },
            { label: 'Aktive Agents', value: data.participantCount },
            { label: 'Durchschnitt je Agent', value: hours(data.participantCount ? data.totalDurationMs / data.participantCount : 0) },
          ]} />
          {data.rows.length === 0 ? <HrEmpty title="Keine Dienstzeiten im Zeitraum" /> : (
            <ol className="duty-rank">
              {data.rows.map((row, index) => (
                <li key={row.id}>
                  <span className="duty-rank-place hr-num" data-top={index < 3}>{index + 1}</span>
                  <Person name={fullName(row)} badge={row.badgeNumber} sub={<span>{row.rank.name}</span>} url={row.avatarUrl} color={row.rank.color} onClick={() => onOpen(row.id)} />
                  <div className="hr-bar" style={{ '--hr-bar': index === 0 ? 'var(--hr-amber)' : 'var(--os-accent)' } as CSSProperties}><i style={{ width: `${(row.durationMs / max) * 100}%` }} /></div>
                  <strong className="hr-num">{hours(row.durationMs)}</strong>
                </li>
              ))}
            </ol>
          )}
          {data.participantCount > data.rows.length && <p className="hr-muted mt-3 text-[12.5px]">Gezeigt werden die zehn Agents mit der meisten Dienstzeit.</p>}
        </>
      )}
    </>
  )
}

/* ───────── Detail ───────── */

function AgentDrawer({ agent, canManage, onClose, onChanged }: { agent: DutyAgent; canManage: boolean; onClose: () => void; onChanged: () => void }) {
  const { openPath } = useOs()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const maxDay = Math.max(3_600_000, ...agent.daily.map((day) => day.durationMs))
  const forceOut = async () => {
    setBusy(true)
    setMessage(null)
    try {
      await api(`/api/duty-times/${agent.id}/clock-out`, { method: 'POST' })
      onChanged()
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : 'Ausstempeln fehlgeschlagen.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <HrDrawer
      title={fullName(agent)}
      subtitle={agent.rank.name}
      accent={agent.rank.color}
      onClose={onClose}
      footer={<>
        {canManage && agent.activeSession && <ConfirmAction label="Ausstempeln" confirmLabel="Jetzt ausstempeln" busy={busy} onConfirm={() => void forceOut()} />}
        <button type="button" className="hr-btn" data-variant="primary" onClick={() => openPath(`/agents/${agent.id}`)}>Personalakte öffnen</button>
      </>}
    >
      <HrSection title="Status">
        {agent.activeSession
          ? <Pill tone="green">Im Dienst seit {new Date(agent.activeSession.clockInAt).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr</Pill>
          : <Pill tone="gray">Zuletzt aktiv {relativeTime(agent.lastSeenAt)}</Pill>}
      </HrSection>
      <HrSection title="Diese Woche">
        <div className="duty-mini" role="img" aria-label={`Dienstzeit je Tag, insgesamt ${hours(agent.weekDurationMs)}`}>
          {agent.daily.map((day) => (
            <span key={day.date} title={`${day.label}: ${hours(day.durationMs)}`}>
              <i style={{ height: `${Math.max(3, (day.durationMs / maxDay) * 100)}%`, opacity: day.durationMs ? 1 : 0.3 }} />
              <small>{day.label.replace('.', '')}</small>
            </span>
          ))}
        </div>
      </HrSection>
      <HrSection title="Kennzahlen">
        <HrFacts items={[
          { label: 'Woche', value: hours(agent.weekDurationMs) },
          { label: 'Einsätze', value: agent.sessionCount },
          { label: 'Längster Einsatz', value: hours(agent.longestSessionMs) },
          { label: 'Durchschnitt', value: hours(agent.averageSessionMs) },
          { label: 'Gesamt', value: hours(agent.totalDurationMs, 0) },
          { label: 'Dienstnummer', value: `FIB-${displayBadge(agent.badgeNumber)}` },
        ]} />
      </HrSection>
      {message && <p role="alert" className="hr-error">{message}</p>}
    </HrDrawer>
  )
}
