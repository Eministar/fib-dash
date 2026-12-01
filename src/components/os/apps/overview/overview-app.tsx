'use client'

import { Activity, AlertTriangle, ArrowUpRight, BarChart3, RefreshCw, Timer, UserMinus, UserPlus, Users } from 'lucide-react'
import dynamic from 'next/dynamic'
import type { ReactNode } from 'react'

import { useFetch } from '@/hooks/use-fetch'
import { hasPermission } from '@/lib/permissions'

import { useOs } from '../../core/os-context'
import {
  AppShell,
  Avatar,
  Dossier,
  ErrorState,
  GroupBox,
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
import { displayBadge } from '../personnel/types'
import { ToolWindow } from '../module-app'
import { useWindowChrome } from '../../kit/window-chrome'

const Statistics = dynamic(() => import('@/components/dashboard/statistics'), { loading: () => <Loading /> })

interface RankSummary { name: string; color: string; sortOrder?: number }
interface AgentPreview { id: string; badgeNumber: string; firstName: string; lastName: string; status?: string; hireDate?: string; lastOnline?: string | null; rank: RankSummary }
interface Stats {
  totalAgents: number
  activeAgents: number
  awayAgents: number
  inactiveAgents: number
  currentAgents: number
  recentPromotions: number
  recentTerminations: number
  readinessRate: number
  trainingCompletionRate: number
  draftRankChangeLists: number
  recentWindowDays: number
  dutyTimes: {
    activeCount: number
    totalActiveDurationMs: number
    totalWeekDurationMs: number
    activeRows: { id: string; badgeNumber: string; firstName: string; lastName: string; rank: RankSummary; activeSession: { clockInAt: string; currentDurationMs: number } | null; weekDurationMs: number }[]
  } | null
  activeAbsences: { id: string; startsAt: string; endsAt: string; reason: string; agent: { id: string; firstName: string; lastName: string; badgeNumber: string; rank: RankSummary } }[]
  rankDistribution: { rank: string; color: string; count: number }[]
  attentionAgents: AgentPreview[]
  recentHires: AgentPreview[]
  recentActivity: { id: string; action: string; details: string | null; createdAt: string; user: { displayName: string } | null; agent: { id: string; firstName: string; lastName: string } | null }[]
  notifications: { id: string; severity: 'info' | 'warning' | 'error'; title: string; description: string; href: string }[]
}

function Kpi({ label, value, hint, icon, tone }: { label: string; value: ReactNode; hint?: string; icon: ReactNode; tone: string }) {
  return (
    <div className="relative overflow-hidden rounded-[14px] bg-[color:var(--os-elevated)] p-4 shadow-[inset_0_0_0_0.5px_var(--os-hairline-strong)]">
      <div className="flex items-center gap-2 text-[12px] font-medium text-[color:var(--os-text-2)]">
        <span className="flex h-6 w-6 items-center justify-center rounded-[7px] text-white" style={{ background: tone }} aria-hidden>{icon}</span>
        {label}
      </div>
      <p className="os-display mt-3 text-[30px] font-bold leading-none tabular-nums">{value}</p>
      {hint && <p className="mt-1.5 text-[11.5px] text-[color:var(--os-text-3)]">{hint}</p>}
    </div>
  )
}

/** Lagezentrum: der Morgenbericht des Bureaus auf einen Blick. */
export function OverviewApp() {
  const chrome = useWindowChrome()
  const path = new URL(chrome.path ?? '/dashboard', 'https://fib.invalid')
  if (path.pathname === '/statistics' || path.searchParams.get('view') === 'statistics') {
    return <ToolWindow title="Statistik" back="/dashboard"><div className="os-tool-content"><Statistics /></div></ToolWindow>
  }
  return <SituationReport />
}

function SituationReport() {
  const chrome = useWindowChrome()
  const { wm, user } = useOs()
  const { data, loading, error, refetch } = useFetch<Stats>('/api/stats', 60_000)
  const today = new Date().toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  const openAgent = (id: string) => wm.openPath(`/agents/${id}`)

  return (
    <AppShell toolbar={(
      <>
        <ToolbarTitle title="Lagezentrum" subtitle={today} />
        <ToolbarSpacer />
        <ToolbarButton icon={<BarChart3 size={15} />} label="Statistik öffnen" onClick={() => chrome.navigate('/dashboard?view=statistics', 'Statistik')} />
        <ToolbarButton icon={<RefreshCw size={15} />} label="Aktualisieren" onClick={() => void refetch()} />
      </>
    )}>
      {error && !data ? <ErrorState message={error} onRetry={() => void refetch()} /> : loading && !data ? <Loading /> : data ? (
        <div className="mx-auto max-w-[1180px] px-6 pb-10 pt-6">
          <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="os-file-no uppercase">Lagebericht · {new Date().toLocaleDateString('de-DE')}</p>
              <h2 className="os-display mt-1 text-[28px] font-bold">Guten {new Date().getHours() < 11 ? 'Morgen' : new Date().getHours() < 18 ? 'Tag' : 'Abend'}, {user.displayName.split('|').pop()?.trim()}.</h2>
            </div>
            <Stamp tone="gold">Nur für den Dienstgebrauch</Stamp>
          </div>

          {data.notifications.length > 0 && (
            <div className="mb-5 space-y-2">
              {data.notifications.map((note) => (
                <button key={note.id} type="button" onClick={() => wm.openPath(note.href)} className="flex w-full items-center gap-3 rounded-[12px] px-4 py-2.5 text-left shadow-[inset_0_0_0_0.5px_var(--os-hairline-strong)]" style={{ background: `color-mix(in srgb, ${note.severity === 'error' ? 'var(--os-danger)' : note.severity === 'warning' ? 'var(--os-warning)' : 'var(--os-info)'} 12%, var(--os-elevated))` }}>
                  <AlertTriangle size={16} style={{ color: note.severity === 'error' ? 'var(--os-danger)' : note.severity === 'warning' ? 'var(--os-warning)' : 'var(--os-info)' }} aria-hidden />
                  <span className="min-w-0 flex-1"><span className="block font-semibold">{note.title}</span><span className="block truncate text-[12px] text-[color:var(--os-text-2)]">{note.description}</span></span>
                  <ArrowUpRight size={14} className="text-[color:var(--os-text-3)]" aria-hidden />
                </button>
              ))}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi label="Im Dienst" value={data.dutyTimes?.activeCount ?? 0} hint={data.dutyTimes ? `${formatDuration(data.dutyTimes.totalWeekDurationMs)} diese Woche` : undefined} icon={<Timer size={13} />} tone="#28a745" />
            <Kpi label="Aktive Agents" value={data.activeAgents} hint={`${data.currentAgents} im Bestand · ${data.awayAgents} abgemeldet`} icon={<Users size={13} />} tone="#1d4fc4" />
            <Kpi label="Beförderungen" value={data.recentPromotions} hint={`letzte ${data.recentWindowDays} Tage`} icon={<UserPlus size={13} />} tone="#c98a14" />
            <Kpi label="Kündigungen" value={data.recentTerminations} hint={`letzte ${data.recentWindowDays} Tage`} icon={<UserMinus size={13} />} tone="#b3263a" />
          </div>

          <div className="mt-6 grid gap-5 lg:grid-cols-[1.3fr_1fr]">
            <div>
              <Dossier tab="Lage · Jetzt im Dienst">
                <div className="p-1">
                  {!data.dutyTimes || data.dutyTimes.activeRows.length === 0 ? (
                    <p className="px-3 py-6 text-center text-[12.5px] text-[color:var(--os-text-3)]">Derzeit ist niemand im Dienst.</p>
                  ) : data.dutyTimes.activeRows.map((row) => (
                    <ListRow key={row.id} onClick={() => openAgent(row.id)} trailing={<span className="os-mono text-[12px] text-[color:var(--os-success)]">{formatDuration(row.activeSession?.currentDurationMs ?? 0)}</span>}>
                      <span className="flex items-center gap-2.5">
                        <span className="h-2 w-2 flex-none animate-pulse rounded-full bg-[color:var(--os-success)]" aria-hidden />
                        <span className="os-mono w-[58px] flex-none text-[12px] text-[color:var(--os-text-2)]">FIB-{displayBadge(row.badgeNumber)}</span>
                        <span className="truncate font-medium">{row.firstName} {row.lastName}</span>
                        <span className="truncate text-[12px] text-[color:var(--os-text-3)]">{row.rank.name}</span>
                      </span>
                    </ListRow>
                  ))}
                </div>
              </Dossier>

              <div className="mt-5">
                <GroupBox title="Abmeldungen">
                  {data.activeAbsences.length === 0 ? <p className="px-3 py-4 text-[12.5px] text-[color:var(--os-text-3)]">Niemand abgemeldet.</p> : data.activeAbsences.map((absence) => (
                    <ListRow key={absence.id} onClick={() => openAgent(absence.agent.id)} trailing={<span className="text-[11.5px] text-[color:var(--os-text-3)]">bis {formatDate(absence.endsAt)}</span>}>
                      <p className="truncate font-medium">{absence.agent.firstName} {absence.agent.lastName}</p>
                      <p className="truncate text-[12px] text-[color:var(--os-text-3)]">{absence.reason}</p>
                    </ListRow>
                  ))}
                </GroupBox>
              </div>
            </div>

            <div>
              <GroupBox title="Rangverteilung">
                <div className="p-4">
                  <div className="flex h-3 overflow-hidden rounded-full bg-[color:var(--os-control)]" role="img" aria-label="Rangverteilung">
                    {data.rankDistribution.map((rank) => (
                      <span key={rank.rank} style={{ width: `${(rank.count / Math.max(1, data.currentAgents)) * 100}%`, background: rank.color }} title={`${rank.rank}: ${rank.count}`} />
                    ))}
                  </div>
                  <ul className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-[12px]">
                    {data.rankDistribution.map((rank) => (
                      <li key={rank.rank} className="flex items-center gap-1.5">
                        <span className="h-2 w-2 flex-none rounded-full" style={{ background: rank.color }} aria-hidden />
                        <span className="min-w-0 flex-1 truncate">{rank.rank}</span>
                        <span className="os-mono text-[color:var(--os-text-3)]">{rank.count}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="mt-4 grid grid-cols-2 gap-3 border-t-[0.5px] border-[color:var(--os-hairline)] pt-3 text-[12px]">
                    <div><p className="text-[color:var(--os-text-3)]">Einsatzbereitschaft</p><p className="os-display text-[20px] font-bold">{Math.round(data.readinessRate)} %</p></div>
                    <div><p className="text-[color:var(--os-text-3)]">Ausbildungen erledigt</p><p className="os-display text-[20px] font-bold">{Math.round(data.trainingCompletionRate)} %</p></div>
                  </div>
                </div>
              </GroupBox>

              {data.attentionAgents.length > 0 && (
                <GroupBox title="Braucht Aufmerksamkeit">
                  {data.attentionAgents.slice(0, 6).map((agent) => (
                    <ListRow key={agent.id} onClick={() => openAgent(agent.id)} trailing={<span className="text-[11.5px] text-[color:var(--os-text-3)]">{relativeTime(agent.lastOnline)}</span>}>
                      <span className="flex items-center gap-2"><Avatar name={`${agent.firstName} ${agent.lastName}`} size={20} /><span className="truncate">{agent.firstName} {agent.lastName}</span></span>
                    </ListRow>
                  ))}
                </GroupBox>
              )}

              <GroupBox title="Letzte Aktivität">
                {data.recentActivity.slice(0, 8).map((item) => (
                  <ListRow key={item.id} onClick={item.agent ? () => openAgent(item.agent!.id) : undefined}>
                    <span className="flex items-center gap-2">
                      <Activity size={13} className="flex-none text-[color:var(--os-text-3)]" aria-hidden />
                      <span className="min-w-0 flex-1 truncate">{item.details || item.action}</span>
                    </span>
                    <p className="pl-5 text-[11px] text-[color:var(--os-text-3)]">{relativeTime(item.createdAt)} · {item.user?.displayName ?? 'System'}</p>
                  </ListRow>
                ))}
              </GroupBox>

              {hasPermission(user, 'rank-changes:view') && data.draftRankChangeLists > 0 && (
                <button type="button" onClick={() => wm.openApp('rank-changes')} className="flex w-full items-center justify-between rounded-[12px] bg-[color:var(--os-elevated)] px-4 py-3 text-left shadow-[inset_0_0_0_0.5px_var(--os-hairline-strong)]">
                  <span><span className="block font-semibold">Rangänderungen offen</span><span className="text-[12px] text-[color:var(--os-text-3)]">{data.draftRankChangeLists} Liste(n) im Entwurf</span></span>
                  <Tag tone="warning">{data.draftRankChangeLists}</Tag>
                </button>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </AppShell>
  )
}
