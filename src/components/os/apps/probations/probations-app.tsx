'use client'

import { Check, Plus, ThumbsDown, ThumbsUp } from 'lucide-react'
import { useMemo, useState } from 'react'

import { useFetch } from '@/hooks/use-fetch'
import { hasPermission } from '@/lib/permissions'
import { matchesSearch } from '@/lib/core/search-match'

import { useOs } from '../../core/os-context'
import {
  HrChips,
  HrDrawer,
  HrEmpty,
  HrSearch,
  HrSection,
  HrSummary,
  HrTable,
  HrTimeline,
  HrWindow,
  Person,
  Pill,
  shortName,
  useNow,
  type HrColumn,
  type Tone,
} from '../../kit/hr'
import { ErrorState, Loading, api, formatDate } from '../../kit/ui'

type Status = 'ACTIVE' | 'PASSED' | 'EXTENDED' | 'FAILED'
type Kind = 'ROOKIE' | 'SERGEANT_SUPERVISOR' | 'LEADERSHIP' | 'CHIEF'

interface ChecklistItem { id: string; label: string; completed: boolean }
interface Entry { id: string; rating: 'POSITIVE' | 'NEGATIVE'; comment: string; createdAt: string; createdBy: { displayName: string } | null }
interface Probation {
  id: string
  type: Kind
  status: Status
  startsAt: string
  endsAt: string
  checklist: ChecklistItem[] | null
  resultNote: string | null
  decidedAt: string | null
  agent: { id: string; firstName: string; lastName: string; badgeNumber: string; rank: { name: string; color: string } }
  createdBy: { displayName: string } | null
  decidedBy: { displayName: string } | null
  entries: Entry[]
}
interface AgentOption { id: string; firstName: string; lastName: string; badgeNumber: string; status: string; rank: { name: string } }

const KIND_LABEL: Record<Kind, string> = { ROOKIE: 'Rookie', SERGEANT_SUPERVISOR: 'Sergeant / Supervisor', LEADERSHIP: 'Leitungsebene', CHIEF: 'Chief-Ebene' }
const STATUS: Record<Status, { label: string; tone: Tone }> = {
  ACTIVE: { label: 'Läuft', tone: 'blue' },
  EXTENDED: { label: 'Verlängert', tone: 'amber' },
  PASSED: { label: 'Bestanden', tone: 'green' },
  FAILED: { label: 'Nicht bestanden', tone: 'red' },
}
const DAY = 86_400_000
const running = (item: Probation) => item.status === 'ACTIVE' || item.status === 'EXTENDED'
const fullName = (item: Probation) => `${item.agent.firstName} ${item.agent.lastName}`
const isoDay = (date: Date) => date.toISOString().slice(0, 10)

function daysLeft(item: Probation, now: number) {
  return Math.ceil((new Date(item.endsAt).getTime() - now) / DAY)
}

function Timeline({ item }: { item: Probation }) {
  const now = useNow(60_000)
  const start = new Date(item.startsAt).getTime()
  const end = new Date(item.endsAt).getTime()
  const progress = Math.min(1, Math.max(0, (now.getTime() - start) / Math.max(1, end - start)))
  const left = daysLeft(item, now.getTime())
  const tone = !running(item) ? STATUS[item.status].tone : left < 0 ? 'red' : left <= 7 ? 'amber' : 'blue'
  return (
    <span className="prob-span">
      <span className="prob-track" data-tone={tone}><i style={{ width: `${(running(item) ? progress : 1) * 100}%` }} /></span>
      <small>{running(item) ? (left < 0 ? `${-left} Tage überfällig` : left === 0 ? 'endet heute' : `noch ${left} Tage`) : `bis ${formatDate(item.endsAt)}`}</small>
    </span>
  )
}

export function ProbationsApp() {
  const { user } = useOs()
  const now = useNow(60_000)
  const canManage = hasPermission(user, 'probations:manage')
  const { data, error, refetch, setData } = useFetch<Probation[]>('/api/probations', 60_000)
  const [tab, setTab] = useState<'running' | 'done' | 'all'>('running')
  const [kind, setKind] = useState<'all' | Kind>('all')
  const [search, setSearch] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)

  const items = useMemo(() => (data ?? []).map((item) => ({ ...item, checklist: Array.isArray(item.checklist) ? item.checklist : [] })), [data])
  const rows = items.filter((item) => {
    if (tab === 'running' && !running(item)) return false
    if (tab === 'done' && running(item)) return false
    if (kind !== 'all' && item.type !== kind) return false
    return !search.trim() || matchesSearch(search, [fullName(item), item.agent.badgeNumber, item.agent.rank.name])
  })
  const open = items.find((item) => item.id === openId) ?? null
  const active = items.filter(running)
  const overdue = active.filter((item) => daysLeft(item, now.getTime()) < 0).length
  const soon = active.filter((item) => daysLeft(item, now.getTime()) >= 0 && daysLeft(item, now.getTime()) <= 7).length
  const decided = items.filter((item) => item.status === 'PASSED' || item.status === 'FAILED')
  const passRate = decided.length ? Math.round((decided.filter((item) => item.status === 'PASSED').length / decided.length) * 100) : null

  const replace = (next: Probation) => setData((current) => (current ?? []).map((item) => item.id === next.id ? next : item))

  const columns: HrColumn<Probation>[] = [
    { key: 'name', header: 'Agent', width: 'minmax(190px, 1.4fr)', sort: (item) => item.agent.lastName, render: (item) => <Person name={fullName(item)} badge={item.agent.badgeNumber} sub={<span>{item.agent.rank.name}</span>} color={item.agent.rank.color} /> },
    { key: 'kind', header: 'Art', width: 'minmax(110px, 0.8fr)', optional: true, sort: (item) => item.type, render: (item) => KIND_LABEL[item.type] },
    { key: 'span', header: 'Laufzeit', width: 'minmax(150px, 1.2fr)', sort: (item) => +new Date(item.endsAt), render: (item) => <Timeline item={item} /> },
    {
      key: 'check', header: 'Checkliste', width: '100px', optional: true, sort: (item) => (item.checklist ?? []).filter((c) => c.completed).length,
      render: (item) => { const list = item.checklist ?? []; const done = list.filter((c) => c.completed).length; return <span className="hr-num" style={{ color: list.length && done === list.length ? 'var(--hr-green)' : undefined }}>{done} von {list.length}</span> },
    },
    {
      key: 'feedback', header: 'Feedback', width: '96px', optional: true, sort: (item) => item.entries.length,
      render: (item) => {
        const up = item.entries.filter((entry) => entry.rating === 'POSITIVE').length
        const down = item.entries.length - up
        return item.entries.length ? <span className="prob-votes"><span data-up><ThumbsUp size={12} />{up}</span><span><ThumbsDown size={12} />{down}</span></span> : <span className="hr-muted">–</span>
      },
    },
    { key: 'status', header: 'Status', width: '132px', sort: (item) => item.status, render: (item) => <Pill tone={STATUS[item.status].tone}>{STATUS[item.status].label}</Pill> },
  ]

  return (
    <HrWindow
      title="Probezeiten"
      meta="Einarbeitung, Bewertungen und Abschlussentscheidungen"
      actions={canManage && <button type="button" className="hr-btn" data-variant="primary" onClick={() => { setOpenId(null); setCreating(true) }}><Plus size={15} /> Probezeit starten</button>}
      tabs={[{ id: 'running', label: 'Laufend', count: active.length }, { id: 'done', label: 'Abgeschlossen', count: items.length - active.length }, { id: 'all', label: 'Alle' }]}
      tab={tab}
      onTab={(id) => setTab(id as typeof tab)}
      toolbar={<>
        <HrSearch value={search} onChange={setSearch} placeholder="Agent suchen" />
        <HrChips label="Art" value={kind} onChange={setKind} options={[{ value: 'all', label: 'Alle Arten' }, ...(Object.keys(KIND_LABEL) as Kind[]).map((value) => ({ value, label: KIND_LABEL[value] }))]} />
      </>}
      drawer={creating ? <NewProbation onClose={() => setCreating(false)} onCreated={(item) => { setCreating(false); setData((current) => [item, ...(current ?? [])]); setOpenId(item.id) }} />
        : open ? <ProbationDrawer item={open} canManage={canManage} onClose={() => setOpenId(null)} onChange={replace} onReload={() => void refetch()} /> : null}
    >
      {error && !data ? <ErrorState message={error} onRetry={() => void refetch()} /> : !data ? <Loading /> : (
        <>
          <HrSummary items={[
            { label: 'Laufende Probezeiten', value: active.length, tone: 'blue' },
            { label: 'Enden in 7 Tagen', value: soon, tone: soon ? 'amber' : undefined },
            { label: 'Überfällig', value: overdue, tone: overdue ? 'red' : undefined },
            { label: 'Bestehensquote', value: passRate == null ? '–' : `${passRate} %`, tone: 'green' },
          ]} />
          <HrTable
            label="Probezeiten"
            rows={rows}
            columns={columns}
            selectedId={openId}
            onOpen={(item) => { setCreating(false); setOpenId(item.id) }}
            initialSort={{ key: 'span', dir: 'asc' }}
            empty={<HrEmpty title={tab === 'running' ? 'Keine laufenden Probezeiten' : 'Keine Einträge'} text={canManage && tab === 'running' ? 'Starte eine Probezeit für neue oder beförderte Agents.' : undefined} />}
          />
        </>
      )}
    </HrWindow>
  )
}

/* ───────── Detail ───────── */

function ProbationDrawer({ item, canManage, onClose, onChange, onReload }: { item: Probation; canManage: boolean; onClose: () => void; onChange: (item: Probation) => void; onReload: () => void }) {
  const { openPath } = useOs()
  const [rating, setRating] = useState<'POSITIVE' | 'NEGATIVE'>('POSITIVE')
  const [comment, setComment] = useState('')
  const [decision, setDecision] = useState<'PASSED' | 'EXTENDED' | 'FAILED' | null>(null)
  const [note, setNote] = useState('')
  const [extendTo, setExtendTo] = useState(() => isoDay(new Date(Math.max(Date.now(), new Date(item.endsAt).getTime()) + 7 * DAY)))
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const checklist = item.checklist ?? []

  const run = async (task: () => Promise<void>) => {
    setBusy(true)
    setMessage(null)
    try { await task() } catch (cause) { setMessage(cause instanceof Error ? cause.message : 'Aktion fehlgeschlagen.') } finally { setBusy(false) }
  }

  const toggle = (id: string) => run(async () => {
    const next = checklist.map((entry) => entry.id === id ? { ...entry, completed: !entry.completed } : entry)
    onChange({ ...item, checklist: next })
    await api(`/api/probations/${item.id}`, { method: 'PATCH', body: { checklist: next } })
  })

  const addEntry = () => run(async () => {
    if (!comment.trim()) { setMessage('Schreib kurz, was du beobachtet hast.'); return }
    await api(`/api/probations/${item.id}/entries`, { method: 'POST', body: { rating, comment: comment.trim() } })
    setComment('')
    onReload()
  })

  const decide = () => run(async () => {
    if (!decision) return
    const body: Record<string, unknown> = { status: decision, resultNote: note.trim() }
    if (decision === 'EXTENDED') body.endsAt = new Date(`${extendTo}T23:59:00`).toISOString()
    await api(`/api/probations/${item.id}`, { method: 'PATCH', body })
    setDecision(null)
    setNote('')
    onReload()
  })

  return (
    <HrDrawer
      title={fullName(item)}
      subtitle={`${KIND_LABEL[item.type]}, ${formatDate(item.startsAt)} bis ${formatDate(item.endsAt)}`}
      accent={item.agent.rank.color}
      width={440}
      onClose={onClose}
      footer={<button type="button" className="hr-btn" data-variant="primary" onClick={() => openPath(`/agents/${item.agent.id}`)}>Personalakte öffnen</button>}
    >
      <HrSection title="Stand"><div className="grid gap-2"><Pill tone={STATUS[item.status].tone}>{STATUS[item.status].label}</Pill><Timeline item={item} /></div></HrSection>

      <HrSection title={`Checkliste, ${checklist.filter((entry) => entry.completed).length} von ${checklist.length} erledigt`}>
        <ul className="prob-check">
          {checklist.map((entry) => (
            <li key={entry.id}>
              <button type="button" role="checkbox" aria-checked={entry.completed} disabled={!canManage || busy} onClick={() => void toggle(entry.id)}>
                <span aria-hidden>{entry.completed && <Check size={12} strokeWidth={3} />}</span>{entry.label}
              </button>
            </li>
          ))}
        </ul>
      </HrSection>

      <HrSection title="Feedback">
        {canManage && running(item) && (
          <div className="prob-feedback">
            <div className="hr-chips" role="radiogroup" aria-label="Bewertung">
              <button type="button" role="radio" aria-checked={rating === 'POSITIVE'} aria-pressed={rating === 'POSITIVE'} onClick={() => setRating('POSITIVE')}><ThumbsUp size={13} /> Positiv</button>
              <button type="button" role="radio" aria-checked={rating === 'NEGATIVE'} aria-pressed={rating === 'NEGATIVE'} onClick={() => setRating('NEGATIVE')}><ThumbsDown size={13} /> Negativ</button>
            </div>
            <textarea className="hr-input" rows={3} value={comment} onChange={(event) => setComment(event.target.value)} placeholder="Beobachtung aus dem Dienst" />
            <button type="button" className="hr-btn" data-size="sm" disabled={busy || !comment.trim()} onClick={() => void addEntry()}>Feedback speichern</button>
          </div>
        )}
        {item.entries.length === 0 ? <p className="hr-muted text-[13px]">Noch kein Feedback.</p> : (
          <HrTimeline items={item.entries.map((entry) => ({
            id: entry.id,
            when: `${new Date(entry.createdAt).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })}, ${shortName(entry.createdBy?.displayName)}`,
            title: entry.rating === 'POSITIVE' ? 'Positiv' : 'Negativ',
            text: entry.comment,
            tone: entry.rating === 'POSITIVE' ? 'green' : 'red',
          }))} />
        )}
      </HrSection>

      {!running(item) && item.resultNote && <HrSection title="Begründung der Entscheidung"><p className="hr-prose hr-box">{item.resultNote}</p><p className="hr-muted mt-2 text-[12px]">{shortName(item.decidedBy?.displayName)}, {formatDate(item.decidedAt)}</p></HrSection>}

      {canManage && running(item) && (
        <HrSection title="Entscheidung">
          <div className="prob-decide" role="radiogroup" aria-label="Ergebnis">
            {(['PASSED', 'EXTENDED', 'FAILED'] as const).map((value) => (
              <button key={value} type="button" role="radio" aria-checked={decision === value} data-tone={STATUS[value].tone} onClick={() => setDecision(value)}>{value === 'EXTENDED' ? 'Verlängern' : STATUS[value].label}</button>
            ))}
          </div>
          {decision && (
            <div className="prob-feedback">
              {decision === 'EXTENDED' && <label className="hr-field"><span>Neues Ende</span><input type="date" className="hr-input" value={extendTo} min={isoDay(new Date())} onChange={(event) => setExtendTo(event.target.value)} /></label>}
              <textarea className="hr-input" rows={3} value={note} onChange={(event) => setNote(event.target.value)} placeholder="Begründung für die Personalakte" />
              <button type="button" className="hr-btn" data-variant={decision === 'FAILED' ? 'danger' : 'primary'} disabled={busy} onClick={() => void decide()}>
                {decision === 'PASSED' ? 'Als bestanden abschließen' : decision === 'EXTENDED' ? 'Probezeit verlängern' : 'Als nicht bestanden abschließen'}
              </button>
            </div>
          )}
        </HrSection>
      )}
      {message && <p role="alert" className="hr-error">{message}</p>}
    </HrDrawer>
  )
}

/* ───────── Neu ───────── */

function NewProbation({ onClose, onCreated }: { onClose: () => void; onCreated: (item: Probation) => void }) {
  const { data: agents } = useFetch<AgentOption[]>('/api/agents', 0)
  const [agentId, setAgentId] = useState('')
  const [type, setType] = useState<Kind>('ROOKIE')
  const [startsAt, setStartsAt] = useState(isoDay(new Date()))
  const [endsAt, setEndsAt] = useState(isoDay(new Date(new Date().getTime() + 14 * DAY)))
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  const submit = async () => {
    if (!agentId) { setMessage('Wähle einen Agent aus.'); return }
    setBusy(true)
    setMessage(null)
    try {
      onCreated(await api<Probation>('/api/probations', { method: 'POST', body: { agentId, type, startsAt: new Date(`${startsAt}T00:00:00`).toISOString(), endsAt: new Date(`${endsAt}T23:59:00`).toISOString() } }))
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : 'Die Probezeit wurde nicht angelegt.')
      setBusy(false)
    }
  }

  return (
    <HrDrawer
      title="Probezeit starten"
      subtitle="Die Checkliste richtet sich nach der Art."
      onClose={onClose}
      footer={<><button type="button" className="hr-btn" onClick={onClose}>Abbrechen</button><button type="button" className="hr-btn" data-variant="primary" disabled={busy} onClick={() => void submit()}>Probezeit starten</button></>}
    >
      <label className="hr-field">
        <span>Agent</span>
        <select className="hr-input" value={agentId} onChange={(event) => setAgentId(event.target.value)}>
          <option value="">Bitte wählen</option>
          {(agents ?? []).filter((agent) => agent.status !== 'TERMINATED').map((agent) => <option key={agent.id} value={agent.id}>{agent.firstName} {agent.lastName}, {agent.rank.name}</option>)}
        </select>
      </label>
      <div className="hr-field"><span>Art</span>
        <div className="hr-chips" role="radiogroup" aria-label="Art">
          {(Object.keys(KIND_LABEL) as Kind[]).map((value) => <button key={value} type="button" role="radio" aria-checked={type === value} aria-pressed={type === value} onClick={() => setType(value)}>{KIND_LABEL[value]}</button>)}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className="hr-field"><span>Beginn</span><input type="date" className="hr-input" value={startsAt} onChange={(event) => setStartsAt(event.target.value)} /></label>
        <label className="hr-field"><span>Ende</span><input type="date" className="hr-input" value={endsAt} min={startsAt} onChange={(event) => setEndsAt(event.target.value)} /></label>
      </div>
      <div className="hr-chips" role="group" aria-label="Dauer">
        {[7, 14, 30].map((days) => <button key={days} type="button" aria-pressed={endsAt === isoDay(new Date(new Date(`${startsAt}T12:00:00`).getTime() + days * DAY))} onClick={() => setEndsAt(isoDay(new Date(new Date(`${startsAt}T12:00:00`).getTime() + days * DAY)))}>{days} Tage</button>)}
      </div>
      {message && <p role="alert" className="hr-error">{message}</p>}
    </HrDrawer>
  )
}
