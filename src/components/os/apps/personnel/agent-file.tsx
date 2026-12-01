'use client'

import { Award, CheckCircle2, ChevronLeft, Circle, Flag, History as HistoryIcon, RefreshCw, SlidersHorizontal } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'

import { useFetch } from '@/hooks/use-fetch'

import {
  AppShell,
  Avatar,
  Dossier,
  EmptyState,
  ErrorState,
  GroupBox,
  InfoGrid,
  ListRow,
  Loading,
  Stamp,
  Tag,
  ToolbarButton,
  ToolbarSpacer,
  ToolbarTitle,
  formatDate,
  formatDuration,
  relativeTime,
} from '../../kit/ui'
import { useWindowChrome } from '../../kit/window-chrome'
import { FLAG_COLOR, SANCTION_STATUS, STATUS_LABEL, STATUS_STAMP, displayBadge, fullName, type AgentDetail, type TimelineEntry } from './types'

type Tab = 'overview' | 'career' | 'discipline' | 'duty' | 'history'

const TABS: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'Übersicht' },
  { id: 'career', label: 'Laufbahn' },
  { id: 'discipline', label: 'Disziplin' },
  { id: 'duty', label: 'Dienst' },
  { id: 'history', label: 'Verlauf' },
]

interface Achievement { id: string; title: string; description: string; tier: 1 | 2 | 3 }
interface OpenTask { id: string; title: string; detail: string; kind: string; dueDate: string | null; overdue?: boolean }

const TONE_COLOR = { positive: 'var(--os-success)', negative: 'var(--os-danger)', neutral: 'var(--os-text-3)' } as const

export function AgentFile({ agentId, onBack, onManage, onTimeline }: { agentId: string; onBack: () => void; onManage: () => void; onTimeline: () => void }) {
  const chrome = useWindowChrome()
  const [tab, setTab] = useState<Tab>('overview')
  const { data: agent, loading, error, refetch } = useFetch<AgentDetail>(`/api/agents/${encodeURIComponent(agentId)}`, 60_000)

  // Fenstertitel folgt der Akte.
  useEffect(() => {
    if (agent && chrome.path) chrome.navigate(chrome.path, fullName(agent))
  }, [agent?.id, agent?.firstName, agent?.lastName]) // eslint-disable-line react-hooks/exhaustive-deps

  const toolbar = (
    <>
      <ToolbarButton icon={<ChevronLeft size={18} />} label="Zurück zur Liste" onClick={onBack} />
      <ToolbarTitle title={agent ? fullName(agent) : 'Personalakte'} subtitle={agent ? `Personalakte · FIB-${displayBadge(agent.badgeNumber)}` : undefined} />
      <ToolbarSpacer />
      <ToolbarButton icon={<RefreshCw size={15} />} label="Aktualisieren" onClick={() => void refetch()} />
      <ToolbarButton icon={<HistoryIcon size={15} />} label="Vollständiger Dienstverlauf" onClick={onTimeline} />
      <ToolbarButton icon={<SlidersHorizontal size={15} />} label="Aktenverwaltung öffnen" onClick={onManage} />
    </>
  )

  return (
    <AppShell toolbar={toolbar}>
      {error && !agent ? <ErrorState message={error} onRetry={() => void refetch()} />
        : loading && !agent ? <Loading label="Akte wird geladen …" />
        : agent ? (
          <div className="os-person-file">
            <FileHeader agent={agent} />
            <nav className="os-module-tabs" aria-label="Bereiche der Personalakte">
              {TABS.map((item) => <button key={item.id} type="button" aria-current={tab === item.id ? 'page' : undefined} onClick={() => setTab(item.id)}>{item.label}</button>)}
            </nav>
            <div className="os-person-file-content">
              {tab === 'overview' && <Overview agent={agent} />}
              {tab === 'career' && <Career agent={agent} />}
              {tab === 'discipline' && <Discipline agent={agent} />}
              {tab === 'duty' && <Duty agent={agent} />}
              {tab === 'history' && <History agentId={agent.id} />}
            </div>
          </div>
        ) : null}
    </AppShell>
  )
}

function FileHeader({ agent }: { agent: AgentDetail }) {
  const units = agent.units ?? (agent.unit ? [agent.unit] : [])
  return (
    <Dossier tab={`Personalakte · FIB-${displayBadge(agent.badgeNumber)}`}>
      <div className="relative flex flex-wrap items-start gap-5 p-5">
        <Avatar name={fullName(agent)} url={agent.avatarUrl} size={88} ring={agent.rank.color} />
        <div className="min-w-0 flex-1">
          <p className="os-file-no">FIB-{displayBadge(agent.badgeNumber)} · {agent.rank.name.toUpperCase()}</p>
          <h2 className="os-display mt-1 text-[26px] font-bold leading-tight" data-selectable>{fullName(agent)}</h2>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Tag color={agent.rank.color}>{agent.rank.name}</Tag>
            {units.map((unit) => <Tag key={unit}>{unit}</Tag>)}
            {agent.flag && <Tag color={FLAG_COLOR[agent.flag]}><Flag size={10} />Markiert</Tag>}
          </div>
        </div>
        {/* Stempel wie auf einem Aktendeckel. */}
        <div className="flex flex-col items-end gap-2 pr-1 pt-1">
          <Stamp tone={STATUS_STAMP[agent.status]}>{STATUS_LABEL[agent.status] ?? agent.status}</Stamp>
          {agent.promotionBlocked && <Stamp tone="red" style={{ transform: 'rotate(3deg)' }}>Uprank-Sperre</Stamp>}
          {agent.onLeave && <Stamp tone="blue" style={{ transform: 'rotate(2deg)' }}>Beurlaubt</Stamp>}
        </div>
      </div>
      <div className="border-t-[0.5px] border-dashed border-[color:var(--os-hairline-strong)] px-5 py-4">
        <InfoGrid items={[
          { label: 'Dienstnummer', value: <span className="os-mono">FIB-{displayBadge(agent.badgeNumber)}</span> },
          { label: 'Eingestellt', value: formatDate(agent.hireDate) },
          { label: 'Zuletzt online', value: relativeTime(agent.lastOnline) },
          { label: 'Telefon', value: agent.phoneNumber || '—' },
          { label: 'Discord-ID', value: agent.discordId ? <span className="os-mono text-[12px]">{agent.discordId}</span> : '—' },
          { label: 'Ausbildungen', value: `${agent.trainings.filter((training) => training.completed).length} von ${agent.trainings.length}` },
        ]} />
      </div>
    </Dossier>
  )
}

function Overview({ agent }: { agent: AgentDetail }) {
  const { data: tasks } = useFetch<OpenTask[]>(`/api/agents/${agent.id}/open-tasks`, 120_000)
  const { data: achievements } = useFetch<Achievement[]>(`/api/agents/${agent.id}/achievements`, 300_000)
  return (
    <div className="grid gap-x-5 md:grid-cols-2">
      <div>
        <GroupBox title="Offene Punkte">
          {tasks === null ? <Loading /> : tasks.length === 0 ? <p className="px-3 py-4 text-[12.5px] text-[color:var(--os-text-3)]">Nichts offen.</p> : tasks.map((task) => (
            <ListRow key={task.id} trailing={task.overdue ? <Tag tone="danger">Überfällig</Tag> : task.dueDate ? <span className="text-[11.5px] text-[color:var(--os-text-3)]">bis {formatDate(task.dueDate)}</span> : null}>
              <p className="truncate font-medium">{task.title}</p>
              <p className="truncate text-[12px] text-[color:var(--os-text-3)]">{task.detail}</p>
            </ListRow>
          ))}
        </GroupBox>
        {agent.notes && (
          <GroupBox title="Vermerk">
            <p className="whitespace-pre-wrap px-3 py-3 text-[13px] leading-relaxed" data-selectable>{agent.notes}</p>
          </GroupBox>
        )}
      </div>
      <div>
        <GroupBox title="Auszeichnungen">
          {achievements === null ? <Loading /> : achievements.length === 0 ? <p className="px-3 py-4 text-[12.5px] text-[color:var(--os-text-3)]">Noch keine Auszeichnungen.</p> : achievements.map((item) => (
            <ListRow key={item.id} trailing={<Award size={16} style={{ color: ['', '#c08a5a', '#c7c7cc', '#e3c26b'][item.tier] }} aria-label={['', 'Bronze', 'Silber', 'Gold'][item.tier]} />}>
              <p className="font-medium">{item.title}</p>
              <p className="text-[12px] text-[color:var(--os-text-3)]">{item.description}</p>
            </ListRow>
          ))}
        </GroupBox>
        <GroupBox title="Notizen">
          {agent.agentNotes.length === 0 ? <p className="px-3 py-4 text-[12.5px] text-[color:var(--os-text-3)]">Keine Notizen.</p> : agent.agentNotes.slice(0, 5).map((note) => (
            <ListRow key={note.id}>
              <p className="truncate font-medium">{note.title || 'Notiz'}</p>
              <p className="line-clamp-2 text-[12px] text-[color:var(--os-text-2)]">{note.content}</p>
              <p className="mt-0.5 text-[11px] text-[color:var(--os-text-3)]">{formatDate(note.createdAt)} · {note.author?.displayName ?? 'Unbekannt'}</p>
            </ListRow>
          ))}
        </GroupBox>
      </div>
    </div>
  )
}

function Career({ agent }: { agent: AgentDetail }) {
  const trainings = [...agent.trainings].sort((a, b) => a.training.sortOrder - b.training.sortOrder)
  return (
    <div className="grid gap-x-5 md:grid-cols-2">
      <GroupBox title={`Ausbildungen · ${trainings.filter((training) => training.completed).length}/${trainings.length}`}>
        {trainings.length === 0 ? <p className="px-3 py-4 text-[12.5px] text-[color:var(--os-text-3)]">Keine Ausbildungen hinterlegt.</p> : trainings.map((training) => (
          <ListRow key={training.id}>
            <span className="flex items-center gap-2">
              {training.completed
                ? <CheckCircle2 size={15} className="flex-none text-[color:var(--os-success)]" aria-label="Abgeschlossen" />
                : <Circle size={15} className="flex-none text-[color:var(--os-text-3)]" aria-label="Offen" />}
              <span className={training.completed ? '' : 'text-[color:var(--os-text-2)]'}>{training.training.label}</span>
            </span>
          </ListRow>
        ))}
      </GroupBox>
      <GroupBox title="Rangänderungen">
        {agent.promotionLogs.length === 0 ? <p className="px-3 py-4 text-[12.5px] text-[color:var(--os-text-3)]">Keine Rangänderungen.</p> : [...agent.promotionLogs].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((log) => {
          const up = log.newRank.sortOrder < log.oldRank.sortOrder
          return (
            <ListRow key={log.id} trailing={<Tag tone={up ? 'success' : 'danger'}>{up ? 'Beförderung' : 'Degradierung'}</Tag>}>
              <p className="truncate font-medium">{log.oldRank.name} → {log.newRank.name}</p>
              <p className="truncate text-[12px] text-[color:var(--os-text-3)]">{formatDate(log.createdAt)} · {log.performedBy?.displayName ?? 'System'}{log.note ? ` · ${log.note}` : ''}</p>
            </ListRow>
          )
        })}
      </GroupBox>
    </div>
  )
}

function Discipline({ agent }: { agent: AgentDetail }) {
  const sanctions = [...agent.sanctions].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  if (sanctions.length === 0) return <EmptyState title="Keine Sanktionen" text="In dieser Akte sind keine Sanktionen verzeichnet." icon={<Stamp tone="green">Unbelastet</Stamp>} />
  return (
    <GroupBox title={`Sanktionen · ${sanctions.length}`}>
      {sanctions.map((sanction) => (
        <ListRow key={sanction.id} trailing={<Tag tone={sanction.status === 'REVOKED' ? 'muted' : sanction.status === 'ISSUED' ? 'warning' : 'danger'}>{SANCTION_STATUS[sanction.status] ?? sanction.status}</Tag>}>
          <p className="flex items-center gap-2">
            <span className="os-mono rounded-[4px] bg-[color:var(--os-control)] px-1.5 text-[11.5px]">PG {sanction.penalGrade} · St. {sanction.level}</span>
            <span className="truncate font-medium">{sanction.reason}</span>
          </p>
          <p className="truncate text-[12px] text-[color:var(--os-text-3)]">{formatDate(sanction.createdAt)} · {sanction.issuedBy?.displayName ?? 'Unbekannt'}{sanction.penalty ? ` · ${sanction.penalty}` : ''}</p>
        </ListRow>
      ))}
    </GroupBox>
  )
}

function Duty({ agent }: { agent: AgentDetail }) {
  const duty = agent.dutyTime
  const absences = agent.absences
  return (
    <div className="grid gap-x-5 md:grid-cols-2">
      <GroupBox title="Dienstzeit">
        <div className="p-4">
          {duty ? (
            <>
              {duty.activeSession && <div className="mb-3"><Stamp tone="green">Im Dienst seit {formatDate(duty.activeSession.clockInAt, true).split(', ')[1]}</Stamp></div>}
              <InfoGrid items={[
                { label: 'Diese Woche', value: <span className="os-mono">{formatDuration(duty.weekDurationMs)}</span> },
                { label: 'Gesamt', value: <span className="os-mono">{formatDuration(duty.totalDurationMs)}</span> },
                { label: 'Sitzungen', value: duty.sessionCount },
                { label: 'Ø pro Sitzung', value: <span className="os-mono">{formatDuration(duty.averageSessionMs)}</span> },
              ]} />
            </>
          ) : <p className="text-[12.5px] text-[color:var(--os-text-3)]">Keine Dienstzeiten erfasst.</p>}
        </div>
      </GroupBox>
      <GroupBox title="Abmeldungen">
        {!absences || (!absences.active && absences.upcoming.length === 0 && absences.recent.length === 0) ? (
          <p className="px-3 py-4 text-[12.5px] text-[color:var(--os-text-3)]">Keine Abmeldungen.</p>
        ) : (
          [...(absences.active ? [{ ...absences.active, label: 'Aktuell' }] : []), ...absences.upcoming.map((item) => ({ ...item, label: 'Geplant' })), ...absences.recent.map((item) => ({ ...item, label: 'Vergangen' }))].map((absence) => (
            <ListRow key={absence.id} trailing={<Tag tone={absence.label === 'Aktuell' ? 'info' : 'muted'}>{absence.label}</Tag>}>
              <p className="font-medium">{formatDate(absence.startsAt)} – {formatDate(absence.endsAt)}</p>
              <p className="truncate text-[12px] text-[color:var(--os-text-3)]">{absence.reason}</p>
            </ListRow>
          ))
        )}
      </GroupBox>
    </div>
  )
}

function History({ agentId }: { agentId: string }) {
  const { data, loading, error, refetch } = useFetch<{ items: TimelineEntry[] }>(`/api/agents/${agentId}/timeline`, 120_000)
  const groups = useMemo(() => {
    const map = new Map<string, TimelineEntry[]>()
    for (const item of data?.items ?? []) {
      const key = new Date(item.occurredAt).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' })
      map.set(key, [...(map.get(key) ?? []), item])
    }
    return [...map.entries()]
  }, [data])
  if (error && !data) return <ErrorState message={error} onRetry={() => void refetch()} />
  if (loading && !data) return <Loading label="Verlauf wird geladen …" />
  if (!groups.length) return <EmptyState title="Kein Verlauf" />
  return (
    <div className="relative pl-6">
      <div className="absolute bottom-2 left-[9px] top-2 w-px bg-[color:var(--os-hairline-strong)]" aria-hidden />
      {groups.map(([month, items]) => (
        <section key={month} className="mb-5">
          <h3 className="os-file-no -ml-6 mb-2 pl-6 uppercase">{month}</h3>
          <ol className="space-y-2">
            {items.map((item) => (
              <li key={item.id} className="relative">
                <span className="absolute -left-[19px] top-[7px] h-[9px] w-[9px] rounded-full ring-2 ring-[color:var(--os-content)]" style={{ background: TONE_COLOR[item.tone] }} aria-hidden />
                <div className="rounded-[9px] bg-[color:var(--os-elevated)] px-3 py-2 shadow-[inset_0_0_0_0.5px_var(--os-hairline-strong)]">
                  <div className="flex items-baseline justify-between gap-3">
                    <p className="font-medium">{item.title}</p>
                    <span className="flex-none text-[11px] text-[color:var(--os-text-3)]">{formatDate(item.occurredAt, true)}</span>
                  </div>
                  {item.description && <p className="mt-0.5 text-[12.5px] text-[color:var(--os-text-2)]" data-selectable>{item.description}</p>}
                  {item.details.length > 0 && (
                    <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[12px]">
                      {item.details.map((detail) => (
                        <div key={detail.label} className="contents">
                          <dt className="text-[color:var(--os-text-3)]">{detail.label}</dt>
                          <dd className="truncate" data-selectable>{detail.value}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  )
}

