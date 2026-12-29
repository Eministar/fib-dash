'use client'

import { Check, UserMinus, UserRoundCheck } from 'lucide-react'
import { useMemo, useState } from 'react'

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
  HrTimeline,
  HrWindow,
  Person,
  Pill,
  shortName,
  useNow,
  type HrColumn,
} from '../../kit/hr'
import { ErrorState, Loading, api, formatDate } from '../../kit/ui'
import { displayBadge } from '../personnel/types'

interface Termination {
  id: string
  reason: string
  terminatedAt: string
  previousRank: string | null
  previousBadgeNumber: string | null
  previousFirstName: string | null
  previousLastName: string | null
  agent: { id: string; firstName: string; lastName: string; badgeNumber: string; status: string; rank: { name: string; color: string } } | null
  terminatedBy: { displayName: string } | null
}

interface ActiveAgent { id: string; firstName: string; lastName: string; badgeNumber: string; status: string; hireDate?: string; rank: { name: string; color: string } }

type State = 'out' | 'rehired' | 'deleted'
type Filter = 'all' | State

function state(entry: Termination): State {
  if (!entry.agent) return 'deleted'
  return entry.agent.status === 'TERMINATED' ? 'out' : 'rehired'
}
const STATE_PILL: Record<State, { tone: 'red' | 'green' | 'gray'; label: string }> = {
  out: { tone: 'red', label: 'Ausgeschieden' },
  rehired: { tone: 'green', label: 'Wiedereingestellt' },
  deleted: { tone: 'gray', label: 'Akte gelöscht' },
}
const personName = (entry: Termination) => `${entry.agent?.firstName ?? entry.previousFirstName ?? ''} ${entry.agent?.lastName ?? entry.previousLastName ?? ''}`.trim() || 'Unbekannt'
const REASONS = ['Inaktivität', 'Auf eigenen Wunsch', 'Dienstvergehen', 'Probezeit nicht bestanden', 'Wechsel zu einer anderen Behörde']

export function TerminationsApp() {
  const { user } = useOs()
  const now = useNow(60_000)
  const canManage = hasPermission(user, 'terminations:manage')
  const { data, error, refetch } = useFetch<Termination[]>('/api/terminations', 60_000)
  const [filter, setFilter] = useState<Filter>('all')
  const [search, setSearch] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)
  const [wizard, setWizard] = useState(false)

  const entries = useMemo(() => data ?? [], [data])
  const rows = useMemo(() => entries.filter((entry) => {
    if (filter !== 'all' && state(entry) !== filter) return false
    return !search.trim() || matchesSearch(search, [personName(entry), entry.reason, entry.previousBadgeNumber ?? '', entry.agent?.badgeNumber ?? '', entry.previousRank ?? ''])
  }), [entries, filter, search])
  const open = entries.find((entry) => entry.id === openId) ?? null

  const last30 = entries.filter((entry) => now.getTime() - new Date(entry.terminatedAt).getTime() < 30 * 86_400_000).length
  const thisYear = entries.filter((entry) => new Date(entry.terminatedAt).getFullYear() === now.getFullYear()).length
  const count = (value: State) => entries.filter((entry) => state(entry) === value).length

  const columns: HrColumn<Termination>[] = [
    {
      key: 'name', header: 'Person', width: 'minmax(200px, 1.5fr)', sort: (entry) => personName(entry),
      render: (entry) => <Person name={personName(entry)} badge={entry.previousBadgeNumber ?? entry.agent?.badgeNumber} />,
    },
    { key: 'rank', header: 'Letzter Rang', width: 'minmax(120px, 1fr)', optional: true, sort: (entry) => entry.previousRank ?? '', render: (entry) => entry.previousRank ?? <span className="hr-muted">–</span> },
    { key: 'date', header: 'Austritt', width: '104px', sort: (entry) => +new Date(entry.terminatedAt), render: (entry) => <span className="hr-num">{formatDate(entry.terminatedAt)}</span> },
    { key: 'reason', header: 'Grund', width: 'minmax(160px, 1.6fr)', optional: true, render: (entry) => <span className="term-reason">{entry.reason}</span> },
    { key: 'by', header: 'Bearbeitet von', width: 'minmax(110px, 0.9fr)', optional: true, render: (entry) => <span className="hr-muted">{shortName(entry.terminatedBy?.displayName)}</span> },
    { key: 'state', header: 'Status', width: '150px', sort: (entry) => state(entry), render: (entry) => <Pill tone={STATE_PILL[state(entry)].tone}>{STATE_PILL[state(entry)].label}</Pill> },
  ]

  return (
    <HrWindow
      title="Austritte"
      meta="Kündigungen, Offboarding und Wiedereinstellungen"
      actions={canManage && <button type="button" className="hr-btn" data-variant="primary" onClick={() => { setOpenId(null); setWizard(true) }}><UserMinus size={15} /> Kündigung erfassen</button>}
      toolbar={<>
        <HrSearch value={search} onChange={setSearch} placeholder="Name, Dienstnummer oder Grund" />
        <HrChips label="Status" value={filter} onChange={setFilter} options={[
          { value: 'all', label: 'Alle', count: entries.length },
          { value: 'out', label: 'Ausgeschieden', count: count('out') },
          { value: 'rehired', label: 'Wiedereingestellt', count: count('rehired') },
          { value: 'deleted', label: 'Akte gelöscht', count: count('deleted') },
        ]} />
      </>}
      drawer={wizard ? (
        <TerminationWizard onClose={() => setWizard(false)} onDone={(id) => { setWizard(false); void refetch().then(() => setOpenId(id)) }} />
      ) : open ? (
        <TerminationDrawer entry={open} canManage={canManage} onClose={() => setOpenId(null)} onChanged={() => void refetch()} />
      ) : null}
    >
      {error && !data ? <ErrorState message={error} onRetry={() => void refetch()} /> : !data ? <Loading /> : (
        <>
          <HrSummary items={[
            { label: 'Letzte 30 Tage', value: last30, tone: last30 ? 'red' : undefined },
            { label: `Im Jahr ${new Date().getFullYear()}`, value: thisYear },
            { label: 'Wiedereingestellt', value: count('rehired'), tone: 'green' },
            { label: 'Austritte insgesamt', value: entries.length },
          ]} />
          <HrTable
            label="Austrittsregister"
            rows={rows}
            columns={columns}
            selectedId={openId}
            onOpen={(entry) => { setWizard(false); setOpenId(entry.id) }}
            initialSort={{ key: 'date', dir: 'desc' }}
            empty={<HrEmpty title={entries.length ? 'Kein Eintrag passt zum Filter' : 'Noch keine Austritte'} text={entries.length ? 'Ändere Suche oder Status.' : 'Erfasste Kündigungen erscheinen hier mit Grund und Verlauf.'} />}
          />
        </>
      )}
    </HrWindow>
  )
}

/* ───────── Detail ───────── */

function TerminationDrawer({ entry, canManage, onClose, onChanged }: { entry: Termination; canManage: boolean; onClose: () => void; onChanged: () => void }) {
  const { openPath } = useOs()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const current = state(entry)
  const date = new Date(entry.terminatedAt)

  const rehire = async () => {
    if (!entry.agent) return
    setBusy(true)
    setMessage(null)
    try {
      const updated = await api<{ badgeNumber?: string }>(`/api/agents/${entry.agent.id}`, { method: 'PATCH', body: { status: 'ACTIVE' } })
      setMessage(updated?.badgeNumber ? `Wiedereingestellt mit Dienstnummer FIB-${displayBadge(updated.badgeNumber)}.` : 'Wiedereingestellt.')
      onChanged()
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : 'Wiedereinstellung fehlgeschlagen.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <HrDrawer
      title={personName(entry)}
      subtitle={`Ausgeschieden am ${date.toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' })}`}
      accent={current === 'rehired' ? 'var(--hr-green)' : 'var(--hr-red)'}
      onClose={onClose}
      width={420}
      footer={<>
        {canManage && current === 'out' && <ConfirmAction tone="primary" icon={<UserRoundCheck size={14} />} label="Wiedereinstellen" confirmLabel="Jetzt wiedereinstellen" busy={busy} onConfirm={() => void rehire()} />}
        {entry.agent && <button type="button" className="hr-btn" data-variant="primary" onClick={() => openPath(`/agents/${entry.agent!.id}`)}>Personalakte öffnen</button>}
      </>}
    >
      <HrSection title="Status"><Pill tone={STATE_PILL[current].tone}>{STATE_PILL[current].label}</Pill></HrSection>
      <HrSection title="Angaben zum Austritt">
        <HrFacts items={[
          { label: 'Dienstnummer', value: entry.previousBadgeNumber ? `FIB-${displayBadge(entry.previousBadgeNumber)}` : '–' },
          { label: 'Letzter Rang', value: entry.previousRank ?? '–' },
          { label: 'Austrittsdatum', value: formatDate(entry.terminatedAt) },
          { label: 'Bearbeitet von', value: shortName(entry.terminatedBy?.displayName) },
        ]} />
      </HrSection>
      <HrSection title="Begründung"><p className="hr-prose hr-box">{entry.reason}</p></HrSection>
      <HrSection title="Ablauf">
        <HrTimeline items={[
          { id: 'filed', when: date.toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' }), title: 'Kündigung erfasst', text: `durch ${shortName(entry.terminatedBy?.displayName)}`, tone: 'red' },
          { id: 'roles', when: 'automatisch', title: 'Discord-Rollen entzogen', text: 'Alle Dienstrollen wurden vom Bot entfernt.' },
          { id: 'badge', when: 'automatisch', title: 'Dienstnummer freigegeben', text: 'Die Nummer steht wieder für Neueinstellungen bereit.' },
          ...(current === 'rehired' && entry.agent ? [{ id: 'back', when: 'später', title: 'Wiedereingestellt', text: `Heute als ${entry.agent.rank.name} mit FIB-${displayBadge(entry.agent.badgeNumber)} im Dienst.`, tone: 'green' as const }] : []),
          ...(current === 'deleted' ? [{ id: 'deleted', when: 'später', title: 'Personalakte gelöscht', text: 'Die Angaben oben stammen aus dem Austrittsprotokoll.' }] : []),
        ]} />
      </HrSection>
      {message && <p role="status" className="term-message">{message}</p>}
    </HrDrawer>
  )
}

/* ───────── Kündigung erfassen ───────── */

function TerminationWizard({ onClose, onDone }: { onClose: () => void; onDone: (id: string) => void }) {
  const { data: agents, error } = useFetch<ActiveAgent[]>('/api/agents', 0)
  const [step, setStep] = useState(1)
  const [search, setSearch] = useState('')
  const [agentId, setAgentId] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  const agent = agents?.find((item) => item.id === agentId) ?? null
  const matches = (agents ?? []).filter((item) => item.status !== 'TERMINATED' && (!search.trim() || matchesSearch(search, [`${item.firstName} ${item.lastName}`, item.badgeNumber, item.rank.name]))).slice(0, 40)
  const expected = agent ? displayBadge(agent.badgeNumber) : ''
  const confirmed = Boolean(agent) && confirmation.replace(/^fib-?/i, '').trim() === expected

  const submit = async () => {
    if (!agent || !reason.trim() || !confirmed) return
    setBusy(true)
    setMessage(null)
    try {
      const created = await api<{ id: string }>('/api/terminations', { method: 'POST', body: { agentId: agent.id, reason: reason.trim() } })
      onDone(created.id)
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : 'Die Kündigung wurde nicht gespeichert.')
      setBusy(false)
    }
  }

  const steps = ['Person', 'Begründung', 'Bestätigen']

  return (
    <HrDrawer
      title="Kündigung erfassen"
      subtitle="Der Agent verliert sofort alle Dienstrollen."
      accent="var(--hr-red)"
      onClose={onClose}
      width={440}
      footer={<>
        {step > 1 && <button type="button" className="hr-btn" onClick={() => setStep(step - 1)}>Zurück</button>}
        {step < 3
          ? <button type="button" className="hr-btn" data-variant="primary" disabled={step === 1 ? !agent : !reason.trim()} onClick={() => setStep(step + 1)}>Weiter</button>
          : <button type="button" className="hr-btn" data-variant="danger" disabled={!confirmed || busy} onClick={() => void submit()}>Kündigung aussprechen</button>}
      </>}
    >
      <ol className="term-steps" aria-label="Fortschritt">
        {steps.map((label, index) => (
          <li key={label} data-state={index + 1 < step ? 'done' : index + 1 === step ? 'current' : 'todo'} aria-current={index + 1 === step ? 'step' : undefined}>
            <span>{index + 1 < step ? <Check size={12} /> : index + 1}</span>{label}
          </li>
        ))}
      </ol>

      {step === 1 && (
        <>
          <HrSearch value={search} onChange={setSearch} placeholder="Name oder Dienstnummer" />
          {error ? <p className="hr-error">{error}</p> : !agents ? <Loading /> : (
            <ul className="term-pick" role="listbox" aria-label="Agent wählen">
              {matches.map((item) => (
                <li key={item.id}>
                  <button type="button" role="option" aria-selected={agentId === item.id} onClick={() => setAgentId(item.id)}>
                    <Person name={`${item.firstName} ${item.lastName}`} badge={item.badgeNumber} sub={<span>{item.rank.name}</span>} color={item.rank.color} size={30} />
                    {agentId === item.id && <Check size={16} aria-hidden />}
                  </button>
                </li>
              ))}
              {matches.length === 0 && <li className="hr-muted p-3">Niemand gefunden.</li>}
            </ul>
          )}
        </>
      )}

      {step === 2 && agent && (
        <>
          <div className="term-who"><Person name={`${agent.firstName} ${agent.lastName}`} badge={agent.badgeNumber} sub={<span>{agent.rank.name}</span>} color={agent.rank.color} size={36} /></div>
          <div className="hr-chips mb-3" role="group" aria-label="Häufige Gründe">
            {REASONS.map((item) => <button key={item} type="button" aria-pressed={reason === item} onClick={() => setReason(item)}>{item}</button>)}
          </div>
          <label className="hr-field">
            <span>Begründung</span>
            <textarea className="hr-input" rows={6} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Was ist passiert? Die Begründung steht im Austrittsprotokoll und in Discord." />
          </label>
        </>
      )}

      {step === 3 && agent && (
        <>
          <div className="term-summary hr-box">
            <Person name={`${agent.firstName} ${agent.lastName}`} badge={agent.badgeNumber} sub={<span>{agent.rank.name}</span>} color={agent.rank.color} size={36} />
            <p className="hr-prose">{reason}</p>
          </div>
          <ul className="term-effects">
            <li>Status wird auf „Gekündigt“ gesetzt</li>
            <li>Alle Discord-Rollen werden entzogen</li>
            <li>Die Dienstnummer FIB-{expected} wird freigegeben</li>
            <li>Im HR-Kanal erscheint eine Meldung</li>
          </ul>
          <label className="hr-field">
            <span>Zur Bestätigung Dienstnummer eingeben</span>
            <input className="hr-input" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} placeholder={expected} inputMode="numeric" autoComplete="off" />
          </label>
        </>
      )}
      {message && <p role="alert" className="hr-error">{message}</p>}
    </HrDrawer>
  )
}
