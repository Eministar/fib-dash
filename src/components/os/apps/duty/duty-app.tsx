'use client'

import { Clock, LogOut, Radio, RefreshCw, Trophy, Users } from 'lucide-react'
import { useMemo, useState } from 'react'

import { useFetch } from '@/hooks/use-fetch'
import { hasPermission } from '@/lib/permissions'
import { matchesSearch } from '@/lib/core/search-match'

import { useOs } from '../../core/os-context'
import {
  AppShell,
  Avatar,
  DataTable,
  EmptyState,
  ErrorState,
  InfoGrid,
  Loading,
  SearchField,
  SidebarItem,
  SidebarSection,
  Stamp,
  Tag,
  ToolbarButton,
  ToolbarSpacer,
  ToolbarTitle,
  api,
  formatDuration,
  relativeTime,
  type Column,
} from '../../kit/ui'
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
  daily: { date: string; label: string; durationMs: number }[]
}

interface DutySnapshot {
  mode: 'api' | 'manual'
  weekStart: string
  activeCount: number
  totalWeekDurationMs: number
  totalAllTimeDurationMs: number
  totalSessionCount: number
  rows: DutyAgent[]
}

interface MyDuty {
  mode: string
  linked: boolean
  session: { id: string; clockInAt: string; activityCheckDeadline: string | null } | null
}

type View = 'live' | 'ranking' | 'all'

const name = (agent: DutyAgent) => `${agent.firstName} ${agent.lastName}`

export function DutyApp() {
  const { user } = useOs()
  const [view, setView] = useState<View>('live')
  const [search, setSearch] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const { data, loading, error, refetch } = useFetch<DutySnapshot>('/api/duty-times', 30_000)
  const { data: me, setData: setMe } = useFetch<MyDuty>('/api/duty-times/me', 30_000)
  const canManage = hasPermission(user, 'duty-times:manage')

  const rows = useMemo(() => {
    const all = data?.rows ?? []
    const filtered = all.filter((agent) => {
      if (view === 'live' && !agent.activeSession && !agent.online) return false
      if (search.trim() && !matchesSearch(search, [name(agent), agent.badgeNumber, agent.rank.name])) return false
      return true
    })
    return view === 'ranking' ? [...filtered].sort((a, b) => b.weekDurationMs - a.weekDurationMs) : filtered
  }, [data, search, view])

  const selected = rows.find((agent) => agent.id === selectedId) ?? null

  const act = async (run: () => Promise<unknown>) => {
    setBusy(true)
    setMessage(null)
    try {
      await run()
      await refetch()
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : 'Aktion fehlgeschlagen')
    } finally {
      setBusy(false)
    }
  }

  const clock = (action: 'clock-in' | 'clock-out' | 'confirm') => act(async () => {
    setMe(await api<MyDuty>('/api/duty-times/me', { method: 'POST', body: { action, sessionId: me?.session?.id } }))
  })

  const columns: Column<DutyAgent>[] = [
    ...(view === 'ranking' ? [{ key: 'place', header: '#', width: 44, render: (agent: DutyAgent) => <span className="os-mono">{rows.indexOf(agent) + 1}</span> }] : []),
    { key: 'badge', header: 'DN', width: 76, render: (agent) => <span className="os-mono">FIB-{displayBadge(agent.badgeNumber)}</span>, sortValue: (agent) => Number(displayBadge(agent.badgeNumber).replace(/\D/g, '')) || 0 },
    {
      key: 'name', header: 'Name', width: 220,
      render: (agent) => (
        <span className="flex items-center gap-2">
          <span className="h-2 w-2 flex-none rounded-full" style={{ background: agent.activeSession ? 'var(--os-success)' : agent.online ? 'var(--os-warning)' : 'var(--os-hairline-strong)' }} aria-label={agent.activeSession ? 'Im Dienst' : agent.online ? 'Online' : 'Offline'} />
          <span className="truncate font-medium">{name(agent)}</span>
        </span>
      ),
      sortValue: (agent) => agent.lastName,
    },
    { key: 'rank', header: 'Rang', width: 170, render: (agent) => agent.rank.name, sortValue: (agent) => agent.rank.sortOrder },
    { key: 'now', header: 'Aktuell', width: 110, align: 'right', render: (agent) => agent.activeSession ? <span className="os-mono text-[color:var(--os-success)]">{formatDuration(agent.activeSession.currentDurationMs)}</span> : <span className="text-[color:var(--os-text-3)]">—</span>, sortValue: (agent) => agent.activeSession?.currentDurationMs ?? 0 },
    { key: 'week', header: 'Woche', width: 100, align: 'right', render: (agent) => <span className="os-mono">{formatDuration(agent.weekDurationMs)}</span>, sortValue: (agent) => agent.weekDurationMs },
    { key: 'total', header: 'Gesamt', width: 100, align: 'right', render: (agent) => <span className="os-mono text-[color:var(--os-text-2)]">{formatDuration(agent.totalDurationMs)}</span>, sortValue: (agent) => agent.totalDurationMs },
  ]

  const maxDay = Math.max(1, ...(selected?.daily.map((day) => day.durationMs) ?? [1]))

  const inspector = (
    <div className="p-4">
      {me?.linked && me.mode === 'manual' && (
        <div className="mb-5 rounded-[12px] bg-[color:var(--os-elevated)] p-4 shadow-[inset_0_0_0_0.5px_var(--os-hairline-strong)]">
          <p className="os-file-no uppercase">Meine Stempeluhr</p>
          <div className="mt-2">{me.session ? <Stamp tone="green">Im Dienst</Stamp> : <Stamp tone="gray">Außer Dienst</Stamp>}</div>
          {me.session && <p className="mt-2 text-[12px] text-[color:var(--os-text-2)]">seit {new Date(me.session.clockInAt).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            {me.session?.activityCheckDeadline && <button type="button" className="os-button" data-variant="primary" disabled={busy} onClick={() => void clock('confirm')}>Aktivität bestätigen</button>}
            <button type="button" className="os-button" data-variant={me.session ? undefined : 'primary'} disabled={busy} onClick={() => void clock(me.session ? 'clock-out' : 'clock-in')}>
              {me.session ? 'Ausstempeln' : 'Einstempeln'}
            </button>
          </div>
        </div>
      )}
      {message && <p role="alert" className="mb-3 text-[12px] text-[color:var(--os-danger)]">{message}</p>}
      {selected ? (
        <>
          <div className="flex items-center gap-3">
            <Avatar name={name(selected)} url={selected.avatarUrl} size={44} ring={selected.rank.color} />
            <div className="min-w-0">
              <p className="truncate text-[15px] font-bold">{name(selected)}</p>
              <p className="os-file-no">FIB-{displayBadge(selected.badgeNumber)} · {selected.rank.name}</p>
            </div>
          </div>
          <div className="mt-4">
            <InfoGrid items={[
              { label: 'Sitzungen', value: selected.sessionCount },
              { label: 'Ø Sitzung', value: <span className="os-mono">{formatDuration(selected.averageSessionMs)}</span> },
              { label: 'Längste', value: <span className="os-mono">{formatDuration(selected.longestSessionMs)}</span> },
              { label: 'Zuletzt gesehen', value: relativeTime(selected.lastSeenAt) },
            ]} />
          </div>
          {selected.daily.length > 0 && (
            <div className="mt-5">
              <p className="mb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-[color:var(--os-text-3)]">Letzte Tage</p>
              <div className="flex h-24 items-end gap-1" role="img" aria-label="Dienstzeit pro Tag">
                {selected.daily.map((day) => (
                  <div key={day.date} className="flex flex-1 flex-col items-center gap-1" title={`${day.label}: ${formatDuration(day.durationMs)}`}>
                    <div className="w-full rounded-t-[3px] bg-[color:var(--os-accent)]" style={{ height: `${Math.max(2, (day.durationMs / maxDay) * 80)}px`, opacity: day.durationMs ? 1 : 0.25 }} />
                    <span className="text-[9.5px] text-[color:var(--os-text-3)]">{day.label.slice(0, 2)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          {canManage && selected.activeSession && (
            <button type="button" className="os-button mt-5 w-full" data-variant="danger" disabled={busy} onClick={() => void act(() => api(`/api/duty-times/${selected.id}/clock-out`, { method: 'POST' }))}>
              <LogOut size={13} /> Ausstempeln erzwingen
            </button>
          )}
        </>
      ) : (
        <p className="text-[12.5px] text-[color:var(--os-text-3)]">Agent wählen, um Details zu sehen.</p>
      )}
    </div>
  )

  return (
    <AppShell
      sidebar={(
        <SidebarSection title="Dienstzeiten">
          <SidebarItem icon={<Radio size={14} />} label="Jetzt im Dienst" count={data?.activeCount} active={view === 'live'} onClick={() => setView('live')} />
          <SidebarItem icon={<Trophy size={14} />} label="Wochenrangliste" active={view === 'ranking'} onClick={() => setView('ranking')} />
          <SidebarItem icon={<Users size={14} />} label="Alle Agents" count={data?.rows.length} active={view === 'all'} onClick={() => setView('all')} />
        </SidebarSection>
      )}
      inspector={inspector}
      toolbar={(
        <>
          <ToolbarTitle
            title={view === 'live' ? 'Jetzt im Dienst' : view === 'ranking' ? 'Wochenrangliste' : 'Alle Agents'}
            subtitle={data ? <>Woche: <span className="os-mono">{formatDuration(data.totalWeekDurationMs)}</span> · {data.mode === 'manual' ? 'Stempeluhr' : 'automatische Erfassung'}</> : undefined}
          />
          <ToolbarSpacer />
          {data && <Tag tone="success"><Clock size={11} />{data.activeCount} aktiv</Tag>}
          <ToolbarButton icon={<RefreshCw size={15} />} label="Aktualisieren" onClick={() => void refetch()} />
          <SearchField value={search} onChange={setSearch} placeholder="Agent suchen" width={190} />
        </>
      )}
    >
      {error && !data ? <ErrorState message={error} onRetry={() => void refetch()} /> : loading && !data ? <Loading /> : (
        <DataTable
          label="Dienstzeiten"
          rows={rows}
          columns={columns}
          selectedId={selectedId}
          onSelect={(agent) => setSelectedId(agent.id)}
          initialSort={view === 'ranking' ? undefined : { key: 'now', dir: 'desc' }}
          empty={<EmptyState icon={<Radio size={28} />} title={view === 'live' ? 'Niemand im Dienst' : 'Keine Einträge'} text={view === 'live' ? 'Sobald jemand einstempelt, erscheint er hier – live.' : undefined} />}
        />
      )}
    </AppShell>
  )
}
