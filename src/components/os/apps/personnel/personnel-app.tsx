'use client'

import { ArrowLeft, ArrowUpRight, Flag, RefreshCw, UserPlus, Users, UserX } from 'lucide-react'
import dynamic from 'next/dynamic'
import { useMemo, useState } from 'react'

import { useFetch } from '@/hooks/use-fetch'
import { hasPermission } from '@/lib/permissions'
import { matchesSearch } from '@/lib/core/search-match'

import { useOs } from '../../core/os-context'
import { AppNavigation } from '../../kit/app-navigation'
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
import { FLAG_COLOR, STATUS_LABEL, STATUS_TONE, displayBadge, fullName, type ListAgent } from './types'

const AgentIntake = dynamic(() => import('@/components/agents/agent-intake').then((module) => module.AgentIntake), { loading: () => <Loading /> })
const AgentAdministration = dynamic(() => import('@/components/agents/agent-administration').then((module) => module.AgentAdministration), { loading: () => <Loading /> })
const AgentTimeline = dynamic(() => import('@/components/agents/agent-timeline-view').then((module) => module.AgentTimelineView), { loading: () => <Loading /> })

export function PersonnelApp() {
  const chrome = useWindowChrome()
  const url = new URL(chrome.path ?? '/agents', 'https://fib.invalid')
  const path = url.pathname.replace(/\/$/, '')
  const match = /^\/agents\/([^/]+)(?:\/(timeline))?$/.exec(path)
  const agentId = match?.[1]
  const archive = url.searchParams.get('from') === 'archive'
  const backToList = () => chrome.navigate(archive ? '/terminated-agents' : '/agents', 'Personalverwaltung')
  const edit = url.searchParams.get('view') === 'verwaltung' || ['absence', 'sanction'].includes(url.searchParams.get('action') ?? '')
  const intake = path === '/agents/new'
  const timeline = Boolean(match?.[2])

  if (intake || (agentId && (edit || timeline))) {
    const title = intake ? 'Agent einstellen' : timeline ? 'Dienstverlauf' : 'Aktenverwaltung'
    const back = () => {
      if (agentId && !intake) chrome.navigate(`/agents/${agentId}${archive ? '?from=archive' : ''}`, 'Personalakte')
      else backToList()
    }
    return (
      <AppNavigation>
        <AppShell toolbar={<><ToolbarButton icon={<ArrowLeft size={17} />} label="Zurück" onClick={back} /><ToolbarTitle title={title} /><ToolbarSpacer /></>}>
          <div className="os-case-page os-form-workspace" data-print-workspace={timeline ? 'personnel' : undefined}>
            {intake ? <AgentIntake /> : timeline ? <AgentTimeline key={agentId} id={agentId!} /> : <AgentAdministration key={agentId} id={agentId!} />}
          </div>
        </AppShell>
      </AppNavigation>
    )
  }
  if (agentId) {
    const archiveParam = archive ? '&from=archive' : ''
    return <AgentFile key={agentId} agentId={agentId} onBack={backToList} onManage={() => chrome.navigate(`/agents/${agentId}?view=verwaltung${archiveParam}`, 'Aktenverwaltung')} onTimeline={() => chrome.navigate(`/agents/${agentId}/timeline${archive ? '?from=archive' : ''}`, 'Dienstverlauf')} />
  }
  const terminated = path === '/terminated-agents'
  const sanction = url.searchParams.get('action') === 'sanction'
  return <AgentList key={`${terminated}:${sanction}`} terminated={terminated} sanction={sanction} />
}

function AgentList({ terminated, sanction }: { terminated: boolean; sanction: boolean }) {
  const chrome = useWindowChrome()
  const { user } = useOs()
  const [status, setStatus] = useState('')
  const [rankId, setRankId] = useState('')
  const [unit, setUnit] = useState('')
  const [flagged, setFlagged] = useState(false)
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
    if (status && agent.status !== status) return false
    if (rankId && agent.rankId !== rankId) return false
    if (unit && !(agent.units ?? [agent.unit]).includes(unit)) return false
    if (flagged && !agent.flag) return false
    if (search.trim() && !matchesSearch(search, [agent.firstName, agent.lastName, fullName(agent), agent.badgeNumber, agent.discordId, agent.rank.name])) return false
    return true
  }), [agents, status, rankId, unit, flagged, search])

  const selected = visible.find((agent) => agent.id === selectedId) ?? visible[0]
  const openFile = (agent: ListAgent) => chrome.navigate(`/agents/${agent.id}${sanction ? '?view=verwaltung&action=sanction' : terminated ? '?from=archive' : ''}`, fullName(agent))

  const columns: Column<ListAgent>[] = [
    { key: 'badge', header: 'DN', width: 76, render: (agent) => <span className="os-mono">FIB-{displayBadge(agent.badgeNumber)}</span>, sortValue: (agent) => Number(displayBadge(agent.badgeNumber).replace(/\D/g, '')) || 0 },
    {
      key: 'name', header: 'Name', width: 240,
      render: (agent) => (
        <span className="flex items-center gap-2">
          <Avatar name={fullName(agent)} url={agent.avatarUrl} size={30} />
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

  const inspector = selected ? (
    <aside className="os-person-preview" aria-label="Personalakte in der Vorschau">
      <div className="os-person-id">
        <Avatar name={fullName(selected)} url={selected.avatarUrl} size={62} />
        <div>
          <FileNumber>FIB-{displayBadge(selected.badgeNumber)}</FileNumber>
          <h2>{fullName(selected)}</h2>
          <Tag tone={STATUS_TONE[selected.status]}>{STATUS_LABEL[selected.status] ?? selected.status}</Tag>
        </div>
      </div>
      <div className="mt-5">
        <InfoGrid items={[
          { label: 'Rang', value: selected.rank.name },
          { label: 'Eingestellt', value: formatDate(selected.hireDate) },
          { label: 'Zuletzt online', value: relativeTime(selected.lastOnline) },
          { label: 'Ausbildungen', value: `${selected.trainings.filter((training) => training.completed).length} / ${selected.trainings.length}` },
        ]} />
      </div>
      <button type="button" className="os-case-open" onClick={() => openFile(selected)}>{sanction ? 'Sanktion ausstellen' : 'Personalakte öffnen'} <ArrowUpRight size={16} aria-hidden /></button>
    </aside>
  ) : null

  return (
    <AppShell
      toolbar={(
        <>
          <ToolbarTitle title="Personalverwaltung" />
          <ToolbarSpacer />
          <ToolbarButton icon={<RefreshCw size={15} />} label="Aktualisieren" onClick={() => void refetch()} />
          {hasPermission(user, 'agents:write') && !terminated && (
            <ToolbarButton icon={<UserPlus size={16} />} label="Agent einstellen" onClick={() => chrome.navigate('/agents/new', 'Agent einstellen')} primary />
          )}
        </>
      )}
    >
      <div className="os-personnel">
        <nav className="os-module-tabs" aria-label="Personalbestand">
          <button type="button" aria-current={!terminated ? 'page' : undefined} onClick={() => chrome.navigate('/agents', 'Personalverwaltung')}><Users size={16} /> Personalbestand</button>
          <button type="button" aria-current={terminated ? 'page' : undefined} onClick={() => chrome.navigate('/terminated-agents', 'Ehemalige Agents')}><UserX size={16} /> Ehemalige Agents</button>
        </nav>
        <header className="os-person-filters">
          <div className="os-person-title"><h1>{sanction ? 'Agent für Sanktion auswählen' : terminated ? 'Ehemalige Agents' : 'Personalbestand'}</h1>{data && <span>{visible.length} von {agents.length}</span>}</div>
          <div className="os-person-filter-row">
            <SearchField value={search} onChange={setSearch} placeholder="Name, DN, Discord-ID" />
            {!terminated && <select aria-label="Status" value={status} onChange={(event) => setStatus(event.target.value)}><option value="">Alle Status</option>{Object.entries(STATUS_LABEL).filter(([value]) => value !== 'TERMINATED').map(([value, label]) => <option value={value} key={value}>{label} ({statusCounts[value] ?? 0})</option>)}</select>}
            <select aria-label="Rang" value={rankId} onChange={(event) => setRankId(event.target.value)}><option value="">Alle Ränge</option>{ranks.map((rank) => <option value={rank.id} key={rank.id}>{rank.name} ({rank.count})</option>)}</select>
            <select aria-label="Unit" value={unit} onChange={(event) => setUnit(event.target.value)}><option value="">Alle Units</option>{units.map(([name, count]) => <option value={name} key={name}>{name} ({count})</option>)}</select>
            {!terminated && <button className="os-button" type="button" aria-pressed={flagged} onClick={() => setFlagged(!flagged)}><Flag size={14} /> Markiert</button>}
          </div>
        </header>
        {error && !data ? (
        <ErrorState message={error} onRetry={() => void refetch()} />
      ) : loading && !data ? (
        <Loading />
      ) : (
        <div className="os-person-rows"><div className="min-w-0 overflow-auto"><DataTable
          label="Agents"
          rows={visible}
          columns={columns}
          selectedId={selected?.id}
          onSelect={(agent) => setSelectedId(agent.id)}
          onOpen={openFile}
          initialSort={{ key: 'rank', dir: 'asc' }}
          empty={<EmptyState icon={<Users size={30} />} title="Keine Agents" text={search ? `Nichts gefunden für „${search}“.` : 'In dieser Ansicht gibt es keine Einträge.'} />}
        /></div>{inspector}</div>
        )}
      </div>
    </AppShell>
  )
}
