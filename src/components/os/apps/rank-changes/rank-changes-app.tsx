'use client'

import { ArrowDown, ArrowRight, ArrowUp, Check, ListChecks, Lock, LockOpen, MessageSquare, Plus, RefreshCw, Undo2 } from 'lucide-react'
import { useMemo, useState } from 'react'

import { useFetch } from '@/hooks/use-fetch'
import { hasPermission } from '@/lib/permissions'
import { matchesSearch } from '@/lib/core/search-match'
import dynamic from 'next/dynamic'
import { ToolWindow } from '../module-app'
import { useWindowChrome } from '../../kit/window-chrome'

import { useOs } from '../../core/os-context'
import {
  AppShell,
  Avatar,
  Dossier,
  EmptyState,
  ErrorState,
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
  formatDate,
} from '../../kit/ui'
import { displayBadge } from '../personnel/types'

type Vote = 'HIGHER' | 'CONFIRM' | 'LOWER'
interface Rank { id: string; name: string; color: string; sortOrder: number }
interface VoteSummary { higherVotes: number; confirmVotes: number; lowerVotes: number; currentUserVote: Vote | null }
interface Entry {
  id: string
  agent: { id: string; firstName: string; lastName: string; badgeNumber: string; avatarUrl: string | null }
  currentRank: Rank
  proposedRank: Rank
  newBadgeNumber: string | null
  note: string | null
  executed: boolean
  executedAt: string | null
  createdBy: { displayName: string } | null
  executedBy: { displayName: string } | null
  voteSummary: VoteSummary
  commentCount: number
}
interface RankList {
  id: string
  name: string
  description: string | null
  type: string
  status: string
  submissionsClosed: boolean
  createdBy: { displayName: string } | null
  createdAt: string
  entries: Entry[]
}

const isPromotion = (entry: Entry) => entry.proposedRank.sortOrder < entry.currentRank.sortOrder

const VOTES: { value: Vote; label: string; icon: typeof ArrowUp; color: string }[] = [
  { value: 'HIGHER', label: 'Höher', icon: ArrowUp, color: 'var(--os-success)' },
  { value: 'CONFIRM', label: 'Passt', icon: Check, color: 'var(--os-info)' },
  { value: 'LOWER', label: 'Niedriger', icon: ArrowDown, color: 'var(--os-danger)' },
]

const ManageLists = dynamic(() => import('@/app/(dashboard)/promotions/page'), { loading: () => <Loading /> })
const EntryView = dynamic(() => import('@/components/rank-changes/rank-change-entry-view').then((module) => module.RankChangeEntryView), { loading: () => <Loading /> })

export function RankChangesApp() {
  const chrome = useWindowChrome()
  const url = new URL(chrome.path ?? '/promotions', 'https://fib.invalid')
  const entryId = /^\/promotions\/([^/]+)$/.exec(url.pathname)?.[1]
  if (entryId || url.searchParams.get('view') === 'verwaltung') {
    return <ToolWindow title={entryId ? 'Rangvorschlag' : 'Listen verwalten'} back="/promotions">
      <div className="os-tool-content">{entryId ? <EntryView key={entryId} entryId={entryId} /> : <ManageLists />}</div>
    </ToolWindow>
  }
  return <RankRegister />
}

function RankRegister() {
  const chrome = useWindowChrome()
  const { openPath, user } = useOs()
  const { data, loading, error, refetch, setData } = useFetch<RankList[]>('/api/rank-change-lists', 60_000)
  const [listId, setListId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const canManage = hasPermission(user, 'rank-changes:manage')
  const canExecute = hasPermission(user, 'rank-change-lists:execute')
  const lists = useMemo(() => data ?? [], [data])
  const list = lists.find((item) => item.id === listId) ?? lists.find((item) => item.status === 'DRAFT') ?? lists[0] ?? null

  const entries = useMemo(() => (list?.entries ?? []).filter((entry) => !search.trim() || matchesSearch(search, [entry.agent.firstName, entry.agent.lastName, entry.agent.badgeNumber, entry.proposedRank.name])), [list, search])

  const run = async (id: string, task: () => Promise<unknown>) => {
    setBusyId(id)
    setMessage(null)
    try {
      await task()
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : 'Aktion fehlgeschlagen')
    } finally {
      setBusyId(null)
    }
  }

  const vote = (entry: Entry, value: Vote) => run(entry.id, async () => {
    if (!list) return
    const next = entry.voteSummary.currentUserVote === value ? null : value
    const summary = await api<VoteSummary>(`/api/rank-change-lists/${list.id}/entries/${entry.id}/vote`, { method: 'PATCH', body: { vote: next } })
    setData((current) => current?.map((item) => item.id !== list.id ? item : { ...item, entries: item.entries.map((row) => row.id === entry.id ? { ...row, voteSummary: summary } : row) }) ?? null)
  })

  const execute = (entry: Entry, undo = false) => run(entry.id, async () => {
    if (!list) return
    await api(`/api/rank-change-lists/${list.id}/execute`, { method: 'POST', body: undo ? { entryId: entry.id, action: 'undo' } : { entryId: entry.id } })
    await refetch()
  })

  const toggleSubmissions = () => run('list', async () => {
    if (!list) return
    await api(`/api/rank-change-lists/${list.id}`, { method: 'PATCH', body: { submissionsClosed: !list.submissionsClosed } })
    await refetch()
  })

  const sidebar = (
    <>
      <SidebarSection title="Offene Listen">
        {lists.filter((item) => item.status === 'DRAFT').map((item) => (
          <SidebarItem key={item.id} icon={<ListChecks size={14} />} label={item.name} count={item.entries.filter((entry) => !entry.executed).length} active={list?.id === item.id} onClick={() => setListId(item.id)} />
        ))}
        {lists.every((item) => item.status !== 'DRAFT') && <li className="px-2 py-1 text-[12px] text-[color:var(--os-text-3)]">Keine offenen Listen</li>}
      </SidebarSection>
      <SidebarSection title="Abgeschlossen">
        {lists.filter((item) => item.status !== 'DRAFT').slice(0, 20).map((item) => (
          <SidebarItem key={item.id} icon={<Lock size={13} />} color="var(--os-text-3)" label={item.name} active={list?.id === item.id} onClick={() => setListId(item.id)} />
        ))}
      </SidebarSection>
    </>
  )

  return (
    <AppShell
      sidebar={sidebar}
      toolbar={(
        <>
          <ToolbarTitle title={list?.name ?? 'Rangänderungen'} subtitle={list ? `${list.entries.length} Vorschläge · erstellt ${formatDate(list.createdAt)} von ${list.createdBy?.displayName ?? '—'}` : undefined} />
          <ToolbarSpacer />
          {list && canManage && list.status === 'DRAFT' && (
            <ToolbarButton icon={list.submissionsClosed ? <LockOpen size={15} /> : <Lock size={15} />} label={list.submissionsClosed ? 'Einreichungen öffnen' : 'Einreichungen schließen'} onClick={() => void toggleSubmissions()} disabled={busyId === 'list'} />
          )}
          {canManage && <ToolbarButton icon={<Plus size={17} />} label="Liste oder Vorschlag anlegen" primary onClick={() => chrome.navigate('/promotions?view=verwaltung', 'Listen verwalten')} />}
          <ToolbarButton icon={<RefreshCw size={15} />} label="Aktualisieren" onClick={() => void refetch()} />
          <SearchField value={search} onChange={setSearch} placeholder="Agent oder Rang" width={180} />
        </>
      )}
    >
      {error && !data ? <ErrorState message={error} onRetry={() => void refetch()} /> : loading && !data ? <Loading /> : !list ? (
        <EmptyState icon={<ListChecks size={28} />} title="Keine Rangänderungslisten" />
      ) : (
        <div className="mx-auto max-w-[900px] px-6 pb-10 pt-5">
          <div className="mb-4 flex flex-wrap items-center gap-2">
            {list.status === 'DRAFT' ? <Stamp tone="gold">In Abstimmung</Stamp> : <Stamp tone="gray">Abgeschlossen</Stamp>}
            {list.submissionsClosed && <Tag tone="muted"><Lock size={10} />Einreichungen geschlossen</Tag>}
            {list.description && <p className="w-full pt-1 text-[12.5px] text-[color:var(--os-text-2)]">{list.description}</p>}
          </div>
          {message && <p role="alert" className="mb-3 text-[12px] text-[color:var(--os-danger)]">{message}</p>}
          {entries.length === 0 ? <EmptyState title="Keine Vorschläge" text={search ? 'Kein Treffer.' : 'Diese Liste ist leer.'} /> : (
            <div className="space-y-3">
              {entries.map((entry) => {
                const up = isPromotion(entry)
                const total = entry.voteSummary.higherVotes + entry.voteSummary.confirmVotes + entry.voteSummary.lowerVotes
                return (
                  <Dossier key={entry.id} tab={`${up ? 'Beförderung' : 'Degradierung'} · FIB-${displayBadge(entry.agent.badgeNumber)}`}>
                    <div className="flex flex-wrap items-center gap-4 p-4">
                      <button type="button" className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => openPath(`/agents/${entry.agent.id}`)}>
                        <Avatar name={`${entry.agent.firstName} ${entry.agent.lastName}`} url={entry.agent.avatarUrl} size={40} ring={entry.proposedRank.color} />
                        <span className="min-w-0">
                          <span className="block truncate text-[15px] font-bold">{entry.agent.firstName} {entry.agent.lastName}</span>
                          <span className="mt-0.5 flex items-center gap-1.5 text-[12.5px]">
                            <span style={{ color: entry.currentRank.color }}>{entry.currentRank.name}</span>
                            <ArrowRight size={12} className="text-[color:var(--os-text-3)]" aria-label="zu" />
                            <span className="font-semibold" style={{ color: entry.proposedRank.color }}>{entry.proposedRank.name}</span>
                            {entry.newBadgeNumber && <span className="os-mono text-[11px] text-[color:var(--os-text-3)]">→ FIB-{displayBadge(entry.newBadgeNumber)}</span>}
                          </span>
                        </span>
                      </button>
                      {entry.executed ? (
                        <div className="flex items-center gap-3">
                          <Stamp tone="green">Vollzogen</Stamp>
                          {canExecute && list.status === 'DRAFT' && (
                            <button type="button" className="os-button" disabled={busyId === entry.id} onClick={() => void execute(entry, true)}><Undo2 size={12} />Rückgängig</button>
                          )}
                        </div>
                      ) : (
                        <div className="flex items-center gap-2">
                          <div className="os-segmented" role="group" aria-label="Abstimmen">
                            {VOTES.map((option) => {
                              const count = option.value === 'HIGHER' ? entry.voteSummary.higherVotes : option.value === 'CONFIRM' ? entry.voteSummary.confirmVotes : entry.voteSummary.lowerVotes
                              const Icon = option.icon
                              return (
                                <button
                                  key={option.value}
                                  type="button"
                                  aria-pressed={entry.voteSummary.currentUserVote === option.value}
                                  disabled={busyId === entry.id || list.status !== 'DRAFT'}
                                  onClick={() => void vote(entry, option.value)}
                                  title={option.label}
                                  className="inline-flex items-center gap-1"
                                >
                                  <Icon size={12} style={{ color: option.color }} aria-hidden />
                                  <span className="os-mono">{count}</span>
                                  <span className="sr-only">{option.label}</span>
                                </button>
                              )
                            })}
                          </div>
                          {canExecute && list.status === 'DRAFT' && (
                            <button type="button" className="os-button" data-variant="primary" disabled={busyId === entry.id} onClick={() => void execute(entry)}>Durchführen</button>
                          )}
                        </div>
                      )}
                    </div>
                    {(entry.note || total > 0 || entry.commentCount > 0) && (
                      <div className="flex flex-wrap items-center gap-3 border-t-[0.5px] border-dashed border-[color:var(--os-hairline-strong)] px-4 py-2 text-[12px] text-[color:var(--os-text-2)]">
                        {entry.note && <span className="min-w-0 flex-1" data-selectable>„{entry.note}“</span>}
                        {total > 0 && (
                          <span className="flex h-1.5 w-28 overflow-hidden rounded-full bg-[color:var(--os-control)]" role="img" aria-label={`${total} Stimmen`}>
                            <span style={{ width: `${(entry.voteSummary.higherVotes / total) * 100}%`, background: 'var(--os-success)' }} />
                            <span style={{ width: `${(entry.voteSummary.confirmVotes / total) * 100}%`, background: 'var(--os-info)' }} />
                            <span style={{ width: `${(entry.voteSummary.lowerVotes / total) * 100}%`, background: 'var(--os-danger)' }} />
                          </span>
                        )}
                        {entry.commentCount > 0 && <span className="flex items-center gap-1"><MessageSquare size={11} />{entry.commentCount}</span>}
                        <span className="text-[color:var(--os-text-3)]">vorgeschlagen von {entry.createdBy?.displayName ?? '—'}</span>
                      </div>
                    )}
                  </Dossier>
                )
              })}
            </div>
          )}
        </div>
      )}
    </AppShell>
  )
}
