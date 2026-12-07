'use client'

import { Archive, ArrowLeft, Check, Download, Flag, Lock, LockOpen, Plane, RefreshCw, Search, UserMinus, UserPlus, Users } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'

import { UnitMultiSelect, type UnitOption } from '@/components/agents/unit-multi-select'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/modal'
import { useApi } from '@/hooks/use-api'
import { useFetch } from '@/hooks/use-fetch'
import { agentUnitKeys, agentUnitsChanged } from '@/lib/agents/agent-units'
import { canManageUnitAssignments, hasPermission } from '@/lib/permissions'
import { matchesSearch } from '@/lib/core/search-match'

import { useOs } from '../../core/os-context'
import { shortName } from '../../kit/hr'
import { ErrorState, Loading, api, formatDate, relativeTime } from '../../kit/ui'
import { TrafficLights, useWindowChrome } from '../../kit/window-chrome'
import { FLAG_COLOR, SANCTION_STATUS, STATUS_LABEL, displayBadge, fullName, type AgentDetail, type ListAgent, type Rank, type TimelineEntry } from './types'

type FullAgent = AgentDetail & { hiredBy?: { displayName: string | null } | null }

const STAMP: Record<string, { text: string; tone: string }> = {
  ACTIVE: { text: 'Im Dienst', tone: 'green' },
  AWAY: { text: 'Abgemeldet', tone: 'blue' },
  ON_LEAVE: { text: 'Beurlaubt', tone: 'blue' },
  INACTIVE: { text: 'Inaktiv', tone: 'amber' },
  TERMINATED: { text: 'Ausgeschieden', tone: 'red' },
}
const FLAGS = [
  { value: '', label: 'Keine' }, { value: 'RED', label: 'Rot' }, { value: 'ORANGE', label: 'Orange' },
  { value: 'YELLOW', label: 'Gelb' }, { value: 'BLUE', label: 'Blau' }, { value: 'PURPLE', label: 'Lila' },
]
/** Zeiterfassung und technisches Protokoll gehören nicht in die Personalakte. */
const HIDDEN_HISTORY = new Set(['duty', 'audit'])
const VIEW_KEY = 'fib-os:personnel-last'

/**
 * Personalbestand als Arbeitsplatz: links das Verzeichnis, rechts die
 * ausgewählte Personalakte als durchgehendes Schriftstück. Alles in einem
 * Fenster, ohne Ordner zu öffnen oder Seiten zu blättern.
 */
export function PersonnelDesk({ agentId, archive, sanction }: { agentId: string | null; archive: boolean; sanction: boolean }) {
  const chrome = useWindowChrome()
  const { user, wm } = useOs()
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [flagged, setFlagged] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)
  const { data, error, refetch } = useFetch<ListAgent[]>(archive ? '/api/agents?status=TERMINATED' : '/api/agents', 60_000)
  const agents = useMemo(() => data ?? [], [data])

  const visible = useMemo(() => agents.filter((agent) => {
    if (status && agent.status !== status) return false
    if (flagged && !agent.flag) return false
    return !search.trim() || matchesSearch(search, [agent.firstName, agent.lastName, fullName(agent), agent.badgeNumber, agent.discordId, agent.rank.name, ...(agent.units ?? [])])
  }), [agents, flagged, search, status])

  const groups = useMemo(() => {
    const map = new Map<string, { rank: ListAgent['rank']; agents: ListAgent[] }>()
    for (const agent of visible) {
      const entry = map.get(agent.rankId) ?? { rank: agent.rank, agents: [] }
      entry.agents.push(agent)
      map.set(agent.rankId, entry)
    }
    const badge = (agent: ListAgent) => Number(displayBadge(agent.badgeNumber).replace(/\D/g, '')) || 0
    return [...map.values()].sort((a, b) => a.rank.sortOrder - b.rank.sortOrder).map((group) => ({ ...group, agents: group.agents.sort((a, b) => badge(a) - badge(b)) }))
  }, [visible])
  const ordered = useMemo(() => groups.flatMap((group) => group.agents), [groups])

  const counts = useMemo(() => {
    const result: Record<string, number> = {}
    for (const agent of agents) result[agent.status] = (result[agent.status] ?? 0) + 1
    return result
  }, [agents])

  const select = (agent: ListAgent) => {
    if (sanction) { wm.openPath(`/sanktionen/neu?agent=${agent.id}`); return }
    chrome.navigate(`/agents/${agent.id}${archive ? '?from=archive' : ''}`, fullName(agent))
    try { window.sessionStorage.setItem(VIEW_KEY, agent.id) } catch { /* egal */ }
  }

  // Ohne Auswahl die zuletzt geöffnete oder die erste Akte zeigen.
  useEffect(() => {
    if (agentId || sanction || !ordered.length) return
    let last: string | null = null
    try { last = window.sessionStorage.getItem(VIEW_KEY) } catch { /* egal */ }
    const target = ordered.find((agent) => agent.id === last) ?? ordered[0]
    chrome.navigate(`/agents/${target.id}${archive ? '?from=archive' : ''}`, fullName(target))
  }, [agentId, archive, chrome, ordered, sanction])

  useEffect(() => {
    if (!agentId) return
    listRef.current?.querySelector(`[data-agent="${CSS.escape(agentId)}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [agentId])

  const fileRef = useRef<HTMLElement>(null)
  // Neue Akte beginnt oben.
  useEffect(() => { fileRef.current?.scrollTo({ top: 0 }) }, [agentId])
  const onListKey = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const index = ordered.findIndex((agent) => agent.id === agentId)
    const next = ordered[Math.max(0, Math.min(ordered.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))]
    if (next) select(next)
  }

  return (
    <div className="share-room os-shelf-room pd" data-has-file={Boolean(agentId)}>
      <div className="os-shelf-bar" {...chrome.dragHandlers}>
        <span className="os-shelf-bar-title">{archive ? 'Personal · Archiv' : 'Personal'}</span>
        <TrafficLights chrome={chrome} />
      </div>
      <div className="pd-body">
        <aside className="pd-list" aria-label="Personalverzeichnis">
          <header className="pd-list-head">
            <div>
              <h1>{sanction ? 'Akte für Sanktion wählen' : archive ? 'Ehemalige Agents' : 'Personalbestand'}</h1>
              <p>{data ? `${visible.length} von ${agents.length}` : 'wird geladen …'}</p>
            </div>
            <div className="pd-list-tools">
              <button type="button" className="binder-tool" aria-label="Aktualisieren" onClick={() => void refetch()}><RefreshCw size={14} /></button>
              <button type="button" className="binder-tool" title={archive ? 'Personalbestand' : 'Archiv'} onClick={() => chrome.navigate(archive ? '/agents' : '/terminated-agents', archive ? 'Personalverwaltung' : 'Ehemalige Agents')}>
                {archive ? <Users size={14} /> : <Archive size={14} />}
              </button>
              {!archive && hasPermission(user, 'agents:write') && <button type="button" className="binder-tool os-binder-primary" title="Agent einstellen" onClick={() => chrome.navigate('/agents/new', 'Agent einstellen')}><UserPlus size={14} /></button>}
            </div>
          </header>
          <div className="pd-search">
            <Search size={14} aria-hidden />
            <input aria-label="Personal durchsuchen" placeholder="Name, DN, Discord-ID, Unit" value={search} onChange={(event) => setSearch(event.target.value)} />
          </div>
          {!archive && (
            <div className="pd-chips" role="group" aria-label="Filter">
              <button type="button" aria-pressed={!status && !flagged} onClick={() => { setStatus(''); setFlagged(false) }}>Alle</button>
              {['ACTIVE', 'AWAY', 'INACTIVE'].filter((value) => counts[value]).map((value) => (
                <button key={value} type="button" aria-pressed={status === value} onClick={() => setStatus(status === value ? '' : value)}>{STATUS_LABEL[value]} {counts[value]}</button>
              ))}
              <button type="button" aria-pressed={flagged} onClick={() => setFlagged(!flagged)} aria-label="Nur markierte"><Flag size={12} /></button>
            </div>
          )}
          <div className="pd-rows" ref={listRef} tabIndex={0} onKeyDown={onListKey}>
            {error && !data ? <ErrorState message={error} onRetry={() => void refetch()} /> : !data ? <Loading /> : groups.length === 0 ? (
              <p className="pd-empty">{search ? `Nichts gefunden für „${search}“.` : 'Keine Einträge.'}</p>
            ) : groups.map((group) => (
              <section key={group.rank.id}>
                <h2><i style={{ background: group.rank.color }} aria-hidden />{group.rank.name}<span>{group.agents.length}</span></h2>
                {group.agents.map((agent) => (
                  <button key={agent.id} type="button" data-agent={agent.id} aria-current={agent.id === agentId ? 'true' : undefined} onClick={() => select(agent)}>
                    <span className="pd-photo" style={{ backgroundImage: agent.avatarUrl ? `url(${agent.avatarUrl})` : undefined }} aria-hidden>{!agent.avatarUrl && `${agent.firstName[0] ?? ''}${agent.lastName[0] ?? ''}`}</span>
                    <span className="pd-row-text">
                      <strong>{fullName(agent)}{agent.flag && <i className="pd-flag" style={{ background: FLAG_COLOR[agent.flag] }} aria-label="markiert" />}</strong>
                      <small><b>FIB-{displayBadge(agent.badgeNumber)}</b>{agent.status !== 'ACTIVE' ? STATUS_LABEL[agent.status] : relativeTime(agent.lastOnline)}</small>
                    </span>
                    <span className="pd-dot" data-status={agent.status} aria-hidden />
                  </button>
                ))}
              </section>
            ))}
          </div>
        </aside>

        <main className="pd-file" ref={fileRef}>
          {agentId ? <AgentSheet key={agentId} agentId={agentId} onBack={() => chrome.navigate(archive ? '/terminated-agents' : '/agents', 'Personalverwaltung')} /> : (
            <p className="pd-empty">Wähle links eine Akte aus.</p>
          )}
        </main>
      </div>
    </div>
  )
}

/* ───────── Die Akte ───────── */

function AgentSheet({ agentId, onBack }: { agentId: string; onBack: () => void }) {
  const chrome = useWindowChrome()
  const { user, wm } = useOs()
  const canWrite = hasPermission(user, 'agents:write')
  const canManageUnits = canManageUnitAssignments(user)
  const canLeave = hasPermission(user, 'agents:leave')
  const canBlock = hasPermission(user, 'agents:promotion-block')
  const canTrain = canWrite || hasPermission(user, 'agent-trainings:manage')
  const canNote = hasPermission(user, 'notes:manage')
  const { data: agent, error, refetch, setData } = useFetch<FullAgent>(`/api/agents/${encodeURIComponent(agentId)}`, 60_000)
  const { data: ranks } = useFetch<Rank[]>(canWrite ? '/api/ranks' : null, 0)
  const { data: timeline } = useFetch<{ items: TimelineEntry[] }>(`/api/agents/${encodeURIComponent(agentId)}/timeline`, 120_000)
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const [leaveReason, setLeaveReason] = useState<string | null>(null)
  const [historyAll, setHistoryAll] = useState(false)
  const [selectedUnits, setSelectedUnits] = useState<string[] | null>(null)
  const [unitSaveError, setUnitSaveError] = useState<string | null>(null)
  const { data: assignableUnits, error: unitLoadError, refetch: refetchUnits } = useFetch<UnitOption[]>(
    canManageUnits && selectedUnits !== null ? '/api/units?active=true&forAssignment=true' : null,
    60_000,
  )
  const { execute: updateUnits, loading: savingUnits } = useApi<FullAgent>()

  useEffect(() => {
    if (agent && chrome.path) chrome.navigate(chrome.path, fullName(agent))
  }, [agent?.id, agent?.firstName, agent?.lastName]) // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (task: () => Promise<unknown>, done?: string) => {
    setMessage(null)
    try {
      await task()
      await refetch()
      if (done) setMessage({ tone: 'ok', text: done })
    } catch (cause) {
      setMessage({ tone: 'error', text: cause instanceof Error ? cause.message : 'Die Änderung wurde nicht gespeichert.' })
    }
  }
  const save = (patch: Record<string, unknown>) => run(async () => {
    const updated = await api<FullAgent>(`/api/agents/${agentId}`, { method: 'PATCH', body: patch })
    if (updated && typeof updated === 'object' && 'id' in updated) setData((current) => current ? { ...current, ...updated } : current)
  })

  if (error && !agent) return <ErrorState message={error} onRetry={() => void refetch()} />
  if (!agent) return <Loading label="Akte wird geholt …" />

  const terminated = agent.status === 'TERMINATED'
  const editable = canWrite && !terminated
  const currentUnits = agentUnitKeys(agent)
  const unitsChanged = selectedUnits !== null && agentUnitsChanged(currentUnits, selectedUnits)
  const stamp = STAMP[agent.onLeave ? 'ON_LEAVE' : agent.status] ?? STAMP.ACTIVE
  const dn = `FIB-${displayBadge(agent.badgeNumber)}`
  const trainings = [...agent.trainings].sort((a, b) => a.training.sortOrder - b.training.sortOrder)
  const history = (timeline?.items ?? []).filter((item) => !HIDDEN_HISTORY.has(item.category))
  const shownHistory = historyAll ? history : history.slice(0, 12)

  const toggleTraining = (id: string) => run(() => api(`/api/agents/${agent.id}/trainings`, {
    method: 'PUT',
    body: { trainings: trainings.map((entry) => ({ trainingId: entry.training.id, completed: entry.id === id ? !entry.completed : entry.completed })), overrideTrainingIds: [] },
  }))

  const saveUnits = async () => {
    if (!canManageUnits || terminated || !assignableUnits?.length || !selectedUnits || !unitsChanged) return
    setUnitSaveError(null)
    try {
      const updated = await updateUnits(`/api/agents/${encodeURIComponent(agentId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ units: selectedUnits }),
      })
      if (updated) setData((current) => current && { ...current, unit: updated.unit, units: updated.units })
      setSelectedUnits(null)
      setMessage({ tone: 'ok', text: 'Unit-Ränge gespeichert.' })
      await refetch()
    } catch (cause) {
      setUnitSaveError(cause instanceof Error ? cause.message : 'Die Unit-Ränge konnten nicht gespeichert werden.')
    }
  }

  return (
    <div className="pd-desk">
      <div className="pd-actions">
        <button type="button" className="binder-tool pd-back" onClick={onBack}><ArrowLeft size={15} /> Verzeichnis</button>
        <span className="pd-actions-spacer" />
        {!terminated && canManageUnits && (
          <button type="button" className="binder-tool" onClick={() => { setUnitSaveError(null); setSelectedUnits(currentUnits) }}><Users size={15} /> Unit-Ränge bearbeiten</button>
        )}
        {!terminated && canLeave && (agent.onLeave
          ? <button type="button" className="binder-tool" onClick={() => void run(() => api(`/api/agents/${agent.id}/leave`, { method: 'DELETE' }), 'Beurlaubung beendet.')}><Plane size={15} /> Beurlaubung beenden</button>
          : <button type="button" className="binder-tool" onClick={() => setLeaveReason('')}><Plane size={15} /> Beurlauben</button>)}
        {!terminated && canBlock && (
          <button type="button" className="binder-tool" onClick={() => void run(() => api(`/api/agents/${agent.id}/promotion-block`, { method: agent.promotionBlocked ? 'DELETE' : 'POST' }), agent.promotionBlocked ? 'Uprank-Sperre aufgehoben.' : 'Uprank-Sperre gesetzt.')}>
            {agent.promotionBlocked ? <><LockOpen size={15} /> Sperre aufheben</> : <><Lock size={15} /> Uprank sperren</>}
          </button>
        )}
        {!terminated && hasPermission(user, 'sanctions:manage') && <button type="button" className="binder-tool" onClick={() => wm.openPath(`/sanktionen/neu?agent=${agent.id}`)}>Sanktion</button>}
        {!terminated && hasPermission(user, 'terminations:manage') && <button type="button" className="binder-tool os-binder-danger" onClick={() => wm.openApp('terminations')}><UserMinus size={15} /> Kündigen</button>}
        <a className="binder-tool" href={`/api/exports?type=agent&format=html&agentId=${agent.id}`} target="_blank" rel="noreferrer"><Download size={15} /> Drucken</a>
      </div>

      {leaveReason !== null && (
        <div className="pd-memo">
          <label>Grund der Beurlaubung<input value={leaveReason} autoFocus onChange={(event) => setLeaveReason(event.target.value)} onKeyDown={(event) => { if (event.key === 'Escape') setLeaveReason(null) }} /></label>
          <button type="button" className="binder-tool" onClick={() => setLeaveReason(null)}>Abbrechen</button>
          <button type="button" className="binder-tool os-binder-primary" disabled={!leaveReason.trim()} onClick={() => { const reason = leaveReason; setLeaveReason(null); void run(() => api(`/api/agents/${agent.id}/leave`, { method: 'POST', body: { reason } }), 'Agent beurlaubt.') }}>Beurlauben</button>
        </div>
      )}
      {message && <p className="pd-message" data-tone={message.tone} role={message.tone === 'error' ? 'alert' : 'status'}>{message.text}</p>}

      <Modal open={canManageUnits && !terminated && selectedUnits !== null} onClose={() => { if (!savingUnits) setSelectedUnits(null) }} title="Unit-Ränge bearbeiten">
        {unitLoadError ? (
          <ErrorState message={unitLoadError} onRetry={() => void refetchUnits()} />
        ) : !assignableUnits ? (
          <Loading label="Unit-Ränge werden geladen …" />
        ) : assignableUnits.length === 0 ? (
          <p className="text-[13px] text-[#98989d]">Für dieses Konto sind keine aktiven Unit-Ränge zuweisbar.</p>
        ) : (
          <fieldset disabled={savingUnits}>
            <UnitMultiSelect label="Verfügbare Ränge" value={selectedUnits ?? []} units={assignableUnits} onChange={setSelectedUnits} />
          </fieldset>
        )}
        {unitSaveError && <p className="mt-3 text-[13px] text-red-500" role="alert">{unitSaveError}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <Button type="button" variant="secondary" disabled={savingUnits} onClick={() => setSelectedUnits(null)}>Abbrechen</Button>
          <Button type="button" disabled={!assignableUnits?.length || !!unitLoadError || !unitsChanged} loading={savingUnits} onClick={saveUnits}>Speichern</Button>
        </div>
      </Modal>

      <article className="os-paper pd-sheet">
        <header className="a4-header">
          <div className="a4-mark">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/shield.webp" alt="" aria-hidden />
            <div><p className="a4-dept">Federal Investigation Bureau</p><p className="a4-division">Personalabteilung · Los Santos</p></div>
          </div>
          <div className="a4-header-meta"><span>Personalakte</span><strong>{dn}</strong></div>
        </header>

        <div className="pd-ident">
          <figure className="pd-passbild">
            {agent.avatarUrl
              // eslint-disable-next-line @next/next/no-img-element
              ? <img src={agent.avatarUrl} alt={`Passbild ${fullName(agent)}`} />
              : <span>{agent.firstName[0]}{agent.lastName[0]}</span>}
          </figure>
          <div className="pd-ident-text">
            <p className="a4-cover-kind">Personalakte {dn}</p>
            <h2>{fullName(agent)}</h2>
            <p className="pd-rank"><i style={{ background: agent.rank.color }} aria-hidden />{agent.rank.name}</p>
            <p className="pd-ident-meta">Eingestellt am {formatDate(agent.hireDate)}{currentUnits.length > 0 ? ` · ${currentUnits.join(', ')}` : ''}</p>
          </div>
          <div className="pd-stamp" data-tone={stamp.tone}>{stamp.text}</div>
          {agent.flag && <span className="pd-flag-tab" style={{ background: FLAG_COLOR[agent.flag] }} aria-label="Markierung" />}
        </div>
        {(agent.promotionBlocked || (agent.onLeave && agent.onLeaveReason)) && (
          <p className="pd-notice">{agent.onLeave && agent.onLeaveReason ? `Beurlaubt seit ${formatDate(agent.onLeaveSince)}: ${agent.onLeaveReason}. ` : ''}{agent.promotionBlocked ? 'Uprank-Sperre aktiv.' : ''}</p>
        )}

        <h3 className="pd-h">Stammdaten</h3>
        <table className="a4-table pd-facts">
          <tbody>
            <tr><th>Vorname</th><td><SheetField value={agent.firstName} editable={editable} onSave={(value) => save({ firstName: value })} /></td></tr>
            <tr><th>Nachname</th><td><SheetField value={agent.lastName} editable={editable} onSave={(value) => save({ lastName: value })} /></td></tr>
            <tr><th>Dienstnummer</th><td><SheetField value={agent.badgeNumber} display={dn} editable={editable} onSave={(value) => save({ badgeNumber: value })} /></td></tr>
            <tr><th>Dienstgrad</th><td><SheetField value={agent.rankId} display={agent.rank.name} editable={editable && Boolean(ranks?.length)} options={[...(ranks ?? [])].sort((a, b) => a.sortOrder - b.sortOrder).map((rank) => ({ value: rank.id, label: rank.name }))} onSave={(value) => save({ rankId: value })} /></td></tr>
            <tr><th>Discord-ID</th><td><SheetField value={agent.discordId ?? ''} editable={editable} onSave={(value) => save({ discordId: value.trim() || null })} /></td></tr>
            <tr><th>Telefon</th><td><SheetField value={agent.phoneNumber ?? ''} editable={editable} onSave={(value) => save({ phoneNumber: value.trim() || null })} /></td></tr>
            <tr><th>Eingestellt am</th><td><SheetField value={agent.hireDate.slice(0, 10)} display={formatDate(agent.hireDate)} type="date" editable={editable} onSave={(value) => save({ hireDate: value })} /></td></tr>
            <tr><th>Markierung</th><td><SheetField value={agent.flag ?? ''} display={FLAGS.find((flag) => flag.value === (agent.flag ?? ''))?.label} options={FLAGS} editable={editable} onSave={(value) => save({ flag: value || null })} /></td></tr>
            <tr><th>Zuletzt gesehen</th><td>{formatDate(agent.lastOnline, true)}</td></tr>
            {agent.hiredBy?.displayName && <tr><th>Eingestellt von</th><td>{shortName(agent.hiredBy.displayName)}</td></tr>}
          </tbody>
        </table>
        {editable && <p className="pd-hint">Auf einen Eintrag klicken, um ihn zu ändern. Enter übernimmt, Escape verwirft.</p>}

        <h3 className="pd-h">Ausbildung <span>{trainings.filter((item) => item.completed).length} von {trainings.length}</span></h3>
        <div className="pd-checks">
          {trainings.map((item) => (
            <button key={item.id} type="button" className="os-a4-check" role="checkbox" aria-checked={item.completed} disabled={!canTrain || terminated} onClick={() => void toggleTraining(item.id)}>
              <span aria-hidden>{item.completed && <Check size={13} strokeWidth={3} />}</span>{item.training.label}
            </button>
          ))}
          {trainings.length === 0 && <p className="a4-muted">Keine Ausbildungen hinterlegt.</p>}
        </div>

        <h3 className="pd-h">Laufbahn</h3>
        {agent.promotionLogs.length === 0 ? <p className="a4-muted">Seit der Einstellung keine Rangänderung.</p> : (
          <ol className="pd-log">
            {agent.promotionLogs.map((log) => (
              <li key={log.id}>
                <time>{formatDate(log.createdAt)}</time>
                <p><strong>{log.newRank.sortOrder < log.oldRank.sortOrder ? 'Beförderung' : 'Rangänderung'}</strong> von {log.oldRank.name} zu {log.newRank.name}{log.note ? `. ${log.note}` : ''}</p>
                <small>gez. {shortName(log.performedBy?.displayName)}</small>
              </li>
            ))}
          </ol>
        )}

        <h3 className="pd-h">Disziplin {agent.sanctions.length > 0 && <span>{agent.sanctions.length}</span>}</h3>
        {agent.sanctions.length === 0 ? <p className="a4-muted">Ohne disziplinarischen Eintrag.</p> : (
          <ol className="pd-log">
            {agent.sanctions.map((sanction) => (
              <li key={sanction.id} data-tone={sanction.status === 'REVOKED' ? 'muted' : 'red'}>
                <time>{formatDate(sanction.createdAt)} · PG {sanction.penalGrade} · Stufe {sanction.level}</time>
                <p><strong>{SANCTION_STATUS[sanction.status] ?? sanction.status}:</strong> {sanction.reason}{sanction.penalty ? ` Auflage: ${sanction.penalty}` : ''}</p>
                <small>gez. {shortName(sanction.issuedBy?.displayName)}</small>
              </li>
            ))}
          </ol>
        )}

        <h3 className="pd-h">Vermerke {agent.agentNotes.length > 0 && <span>{agent.agentNotes.length}</span>}</h3>
        {canNote && !terminated && <NoteComposer onSave={(content) => run(() => api('/api/notes', { method: 'POST', body: { agentId: agent.id, content } }), 'Vermerk zur Akte genommen.')} />}
        {agent.agentNotes.length === 0 ? <p className="a4-muted">Keine Vermerke.</p> : (
          <ol className="pd-log">
            {agent.agentNotes.map((note) => (
              <li key={note.id}>
                <time>{formatDate(note.createdAt, true)}</time>
                <p>{note.title && <strong>{note.title}. </strong>}{note.content}</p>
                <small>gez. {shortName(note.author?.displayName)}</small>
              </li>
            ))}
          </ol>
        )}

        <h3 className="pd-h">Verlauf {history.length > 0 && <span>{history.length}</span>}</h3>
        {!timeline ? <p className="a4-muted">Wird geladen …</p> : history.length === 0 ? <p className="a4-muted">Keine Einträge.</p> : (
          <>
            <ol className="pd-log">
              {shownHistory.map((item) => (
                <li key={item.id} data-tone={item.tone === 'negative' ? 'red' : item.tone === 'positive' ? 'green' : undefined}>
                  <time>{formatDate(item.occurredAt, true)}</time>
                  <p><strong>{item.title}</strong>{item.description ? `: ${item.description}` : ''}</p>
                </li>
              ))}
            </ol>
            {history.length > shownHistory.length && <button type="button" className="pd-more" onClick={() => setHistoryAll(true)}>Alle {history.length} Einträge zeigen</button>}
          </>
        )}
        <footer className="a4-footer"><span>{fullName(agent)} · Personalakte</span><span>Nur für den Dienstgebrauch</span></footer>
      </article>
    </div>
  )
}

function SheetField({ value, display, options, type = 'text', onSave, editable }: {
  value: string
  display?: string
  options?: { value: string; label: string }[]
  type?: 'text' | 'date'
  onSave: (value: string) => Promise<void> | void
  editable: boolean
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(value)
  const ref = useRef<HTMLInputElement & HTMLSelectElement>(null)
  useEffect(() => { if (!editing) setDraft(value) }, [editing, value])
  useEffect(() => { if (editing) ref.current?.focus() }, [editing])
  const commit = async () => {
    setEditing(false)
    if (draft !== value) await onSave(draft)
  }
  const keys = (event: KeyboardEvent) => {
    if (event.key === 'Escape') { event.stopPropagation(); setEditing(false) }
    if (event.key === 'Enter') void commit()
  }
  if (editing) {
    return options
      ? <select ref={ref} className="os-a4-input" value={draft} onChange={(event) => setDraft(event.target.value)} onBlur={() => void commit()} onKeyDown={keys}>{options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select>
      : <input ref={ref} className="os-a4-input" type={type} value={draft} onChange={(event) => setDraft(event.target.value)} onBlur={() => void commit()} onKeyDown={keys} />
  }
  const shown = display ?? (value || '–')
  return editable ? <button type="button" className="os-a4-value" onClick={() => setEditing(true)}>{shown}</button> : <span>{shown}</span>
}

function NoteComposer({ onSave }: { onSave: (content: string) => Promise<void> }) {
  const [text, setText] = useState('')
  return (
    <div className="os-a4-compose">
      <textarea value={text} rows={2} onChange={(event) => setText(event.target.value)} placeholder="Vermerk zur Akte nehmen …" />
      <button type="button" disabled={!text.trim()} onClick={() => { const content = text.trim(); setText(''); void onSave(content) }}>Zur Akte nehmen</button>
    </div>
  )
}
