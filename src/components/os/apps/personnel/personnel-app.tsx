'use client'

import { ExternalLink, Flag, RefreshCw, UserPlus, Users, UserX, Circle, Shield, ChevronLeft } from 'lucide-react'
import { useMemo, useState } from 'react'

import { useFetch } from '@/hooks/use-fetch'
import { hasPermission } from '@/lib/permissions'
import { matchesSearch } from '@/lib/core/search-match'
import { VIEWER_APP_ID } from '@/lib/os/registry'

import { useOs } from '../../core/os-context'
import {
  AppShell,
  Avatar,
  DataTable,
  EmptyState,
  ErrorState,
  FileNumber,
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
  formatDate,
  relativeTime,
  type Column,
} from '../../kit/ui'
import { useWindowChrome } from '../../kit/window-chrome'
import { AgentFile } from './agent-file'
import { FLAG_COLOR, STATUS_LABEL, STATUS_STAMP, STATUS_TONE, displayBadge, fullName, type ListAgent } from './types'

type Filter = { kind: 'all' } | { kind: 'status'; status: string } | { kind: 'rank'; rankId: string } | { kind: 'unit'; unit: string } | { kind: 'flagged' }

/** Pfad im Fenster ↔ Ansicht: /agents, /agents/<id>, /terminated-agents. */
function parsePath(path: string | null) {
  const clean = (path ?? '/agents').split(/[?#]/)[0]
  if (clean.startsWith('/terminated-agents')) return { view: 'list' as const, terminated: true, agentId: null }
  const match = /^\/agents\/([^/]+)/.exec(clean)
  if (match && match[1] !== 'new') return { view: 'file' as const, terminated: false, agentId: decodeURIComponent(match[1]) }
  return { view: 'list' as const, terminated: false, agentId: null }
}

export function PersonnelApp() {
  const chrome = useWindowChrome()
  const { wm, user } = useOs()
  const route = parsePath(chrome.path)

  const openClassic = (path: string) => wm.openApp(VIEWER_APP_ID, { path, newWindow: true })

  if (route.view === 'file' && route.agentId) {
    return <AgentFile agentId={route.agentId} onBack={() => chrome.navigate('/agents', 'Personal')} openClassic={openClassic} canWrite={hasPermission(user, 'agents:write')} />
  }
  return <AgentList terminated={route.terminated} openClassic={openClassic} />
}

function AgentList({ terminated, openClassic }: { terminated: boolean; openClassic: (path: string) => void }) {
  const chrome = useWindowChrome()
  const { user } = useOs()
  const [filter, setFilter] = useState<Filter>({ kind: 'all' })
  const [search, setSearch] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const { data, loading, error, refetch } = useFetch<ListAgent[]>(terminated ? '/api/agents?status=TERMINATED' : '/api/agents', 60_000)
  const agents = useMemo(() => data ?? [], [data])

  const ranks = useMemo(() => {
    const map = new Map<string, ListAgent['rank'] & { count: number }>()
    for (const agent of agents) {
      const entry = map.get(agent.rankId)
      if (entry) entry.count += 1
      else map.set(agent.rankId, { ...agent.rank, count: 1 })
    }
    return [...map.values()].sort((a, b) => a.sortOrder - b.sortOrder)
  }, [agents])

  const units = useMemo(() => {
    const counts = new Map<string, number>()
    for (const agent of agents) for (const unit of agent.units ?? (agent.unit ? [agent.unit] : [])) counts.set(unit, (counts.get(unit) ?? 0) + 1)
    return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0], 'de'))
  }, [agents])

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = {}
    for (const agent of agents) counts[agent.status] = (counts[agent.status] ?? 0) + 1
    return counts
  }, [agents])

  const visible = useMemo(() => agents.filter((agent) => {
    if (filter.kind === 'status' && agent.status !== filter.status) return false
    if (filter.kind === 'rank' && agent.rankId !== filter.rankId) return false
    if (filter.kind === 'unit' && !(agent.units ?? [agent.unit]).includes(filter.unit)) return false
    if (filter.kind === 'flagged' && !agent.flag) return false
    if (search.trim() && !matchesSearch(search, [agent.firstName, agent.lastName, fullName(agent), agent.badgeNumber, agent.discordId, agent.rank.name])) return false
    return true
  }), [agents, filter, search])

  const selected = visible.find((agent) => agent.id === selectedId) ?? null
  const openFile = (agent: ListAgent) => chrome.navigate(`/agents/${agent.id}`, fullName(agent))
  const is = (candidate: Filter) => JSON.stringify(candidate) === JSON.stringify(filter)

  const columns: Column<ListAgent>[] = [
    { key: 'badge', header: 'DN', width: 76, render: (agent) => <span className="os-mono">FIB-{displayBadge(agent.badgeNumber)}</span>, sortValue: (agent) => Number(displayBadge(agent.badgeNumber).replace(/\D/g, '')) || 0 },
    {
      key: 'name', header: 'Name', width: 240,
      render: (agent) => (
        <span className="flex items-center gap-2">
          <Avatar name={fullName(agent)} url={agent.avatarUrl} size={20} />
          <span className="truncate font-medium">{fullName(agent)}</span>
          {agent.flag && <Flag size={11} style={{ color: FLAG_COLOR[agent.flag] }} aria-label={`Markierung ${agent.flag}`} />}
        </span>
      ),
      sortValue: (agent) => `${agent.lastName} ${agent.firstName}`,
    },
    {
      key: 'rank', header: 'Rang', width: 190,
      render: (agent) => <span className="flex items-center gap-1.5"><span className="h-2 w-2 flex-none rounded-full" style={{ background: agent.rank.color }} aria-hidden />{agent.rank.name}</span>,
      sortValue: (agent) => agent.rank.sortOrder,
    },
    { key: 'status', header: 'Status', width: 110, render: (agent) => <Tag tone={STATUS_TONE[agent.status]}>{STATUS_LABEL[agent.status] ?? agent.status}</Tag>, sortValue: (agent) => agent.status },
    { key: 'units', header: 'Units', render: (agent) => <span className="text-[color:var(--os-text-2)]">{(agent.units ?? (agent.unit ? [agent.unit] : [])).join(', ') || '—'}</span> },
    { key: 'online', header: 'Zuletzt online', width: 130, render: (agent) => <span className="text-[color:var(--os-text-2)]">{relativeTime(agent.lastOnline)}</span>, sortValue: (agent) => (agent.lastOnline ? new Date(agent.lastOnline).getTime() : 0) },
  ]

  const sidebar = (
    <>
      <SidebarSection title="Personal">
        <SidebarItem icon={<Users size={15} />} label="Alle Agents" count={terminated ? null : agents.length} active={!terminated && is({ kind: 'all' })} onClick={() => { if (terminated) chrome.navigate('/agents', 'Personal'); setFilter({ kind: 'all' }) }} />
        {!terminated && Object.entries(STATUS_LABEL).filter(([status]) => status !== 'TERMINATED').map(([status, label]) => (
          <SidebarItem key={status} icon={<Circle size={9} fill="currentColor" />} color={`var(--os-${STATUS_TONE[status] === 'muted' ? 'text-3' : STATUS_TONE[status]})`} label={label} count={statusCounts[status] ?? 0} active={is({ kind: 'status', status })} onClick={() => setFilter({ kind: 'status', status })} />
        ))}
        {!terminated && <SidebarItem icon={<Flag size={14} />} label="Markiert" count={agents.filter((agent) => agent.flag).length} active={is({ kind: 'flagged' })} onClick={() => setFilter({ kind: 'flagged' })} />}
        <SidebarItem icon={<UserX size={15} />} label="Ehemalige" active={terminated} onClick={() => { setFilter({ kind: 'all' }); chrome.navigate('/terminated-agents', 'Ehemalige Agents') }} />
      </SidebarSection>
      {ranks.length > 0 && (
        <SidebarSection title="Ränge">
          {ranks.map((rank) => (
            <SidebarItem key={rank.id} icon={<Shield size={13} />} color={rank.color} label={rank.name} count={rank.count} active={is({ kind: 'rank', rankId: rank.id })} onClick={() => setFilter({ kind: 'rank', rankId: rank.id })} />
          ))}
        </SidebarSection>
      )}
      {units.length > 0 && (
        <SidebarSection title="Units">
          {units.map(([unit, count]) => (
            <SidebarItem key={unit} icon={<Shield size={13} />} color="var(--os-text-2)" label={unit} count={count} active={is({ kind: 'unit', unit })} onClick={() => setFilter({ kind: 'unit', unit })} />
          ))}
        </SidebarSection>
      )}
    </>
  )

  const inspector = selected ? (
    <div className="p-4">
      <div className="flex flex-col items-center text-center">
        <Avatar name={fullName(selected)} url={selected.avatarUrl} size={72} ring={selected.rank.color} />
        <p className="os-display mt-3 text-[17px] font-bold">{fullName(selected)}</p>
        <FileNumber>FIB-{displayBadge(selected.badgeNumber)}</FileNumber>
        <div className="mt-3"><Stamp tone={STATUS_STAMP[selected.status]}>{STATUS_LABEL[selected.status] ?? selected.status}</Stamp></div>
      </div>
      <div className="mt-5">
        <InfoGrid items={[
          { label: 'Rang', value: selected.rank.name },
          { label: 'Eingestellt', value: formatDate(selected.hireDate) },
          { label: 'Zuletzt online', value: relativeTime(selected.lastOnline) },
          { label: 'Ausbildungen', value: `${selected.trainings.filter((training) => training.completed).length} / ${selected.trainings.length}` },
        ]} />
      </div>
      <button type="button" className="os-button mt-5 w-full" data-variant="primary" onClick={() => openFile(selected)}>Personalakte öffnen</button>
    </div>
  ) : (
    <EmptyState title="Kein Agent ausgewählt" text="Einen Eintrag wählen – Doppelklick oder ↵ öffnet die Akte." />
  )

  return (
    <AppShell
      sidebar={sidebar}
      inspector={inspector}
      toolbar={(
        <>
          {terminated && <ToolbarButton icon={<ChevronLeft size={18} />} label="Zurück" onClick={() => chrome.navigate('/agents', 'Personal')} />}
          <ToolbarTitle title={terminated ? 'Ehemalige Agents' : 'Personal'} subtitle={loading && !data ? 'Wird geladen …' : `${visible.length} von ${agents.length} Agents`} />
          <ToolbarSpacer />
          <ToolbarButton icon={<RefreshCw size={15} />} label="Aktualisieren" onClick={() => void refetch()} />
          {hasPermission(user, 'agents:write') && !terminated && (
            <ToolbarButton icon={<UserPlus size={16} />} label="Agent einstellen" onClick={() => openClassic('/agents/new')} primary />
          )}
          {selected && <ToolbarButton icon={<ExternalLink size={15} />} label="In der Aktenansicht bearbeiten" onClick={() => openClassic(`/agents/${selected.id}`)} />}
          <SearchField value={search} onChange={setSearch} placeholder="Name, DN, Discord-ID" />
        </>
      )}
    >
      {error && !data ? (
        <ErrorState message={error} onRetry={() => void refetch()} />
      ) : loading && !data ? (
        <Loading />
      ) : (
        <DataTable
          label="Agents"
          rows={visible}
          columns={columns}
          selectedId={selectedId}
          onSelect={(agent) => setSelectedId(agent.id)}
          onOpen={openFile}
          initialSort={{ key: 'rank', dir: 'asc' }}
          empty={<EmptyState icon={<Users size={30} />} title="Keine Agents" text={search ? `Nichts gefunden für „${search}“.` : 'In dieser Ansicht gibt es keine Einträge.'} />}
        />
      )}
    </AppShell>
  )
}
