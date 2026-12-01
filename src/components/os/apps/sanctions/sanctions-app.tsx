'use client'

import { ArrowLeft, BookOpen, Check, CircleSlash, FilePlus2, Gavel, RefreshCw, Search, ShieldCheck } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'

import { useFetch } from '@/hooks/use-fetch'
import { hasPermission } from '@/lib/permissions'
import { matchesSearch } from '@/lib/core/search-match'
import {
  AGGRAVATING_CIRCUMSTANCES,
  DECISION_CHECKLIST,
  MITIGATING_CIRCUMSTANCES,
  PENAL_GRADE_ORDER,
  PENAL_GRADE_RULES,
  SANCTION_LEVELS,
  SANCTION_LEVEL_ORDER,
  SANCTION_VIOLATIONS,
  type PenalGrade,
  type SanctionLevel,
} from '@/lib/sanctions/sanction-catalog'

import { useOs } from '../../core/os-context'
import { shortName } from '../../kit/hr'
import { ErrorState, Loading, api, formatDate } from '../../kit/ui'
import { TrafficLights, useWindowChrome } from '../../kit/window-chrome'
import { SANCTION_STATUS, displayBadge, type ListAgent } from '../personnel/types'

interface SanctionItem {
  id: string
  reason: string
  penalGrade: string
  level: string
  violationCode: string | null
  penalty: string | null
  status: string
  suspendedUntil: string | null
  executedAt: string | null
  confirmedAt: string | null
  createdAt: string
  issuedByUserId: string | null
  mitigating?: string[] | null
  aggravating?: string[] | null
  checklist?: Record<string, boolean> | null
  previousRank?: string | null
  issuedBy: { displayName: string } | null
  confirmedBy?: { displayName: string } | null
  agent: { id: string; firstName: string; lastName: string; badgeNumber: string; status: string; rank: { name: string; color: string } | null } | null
  previousFirstName: string | null
  previousLastName: string | null
  previousBadgeNumber: string | null
}

type Filter = 'all' | 'confirm' | 'ISSUED' | 'EXECUTED' | 'IN_COURT' | 'UPHELD' | 'REVOKED'

const GRADE_COLOR: Record<string, string> = { '1': '#8e8e93', '2': '#3f7cc0', '3': '#c9a227', '4': '#d0782a', '5': '#c0392b', '6': '#7d3c98' }
const needsConfirmation = (item: SanctionItem) => ['5', '6'].includes(item.penalGrade) && !item.confirmedAt && item.status === 'ISSUED'
const agentLabel = (item: SanctionItem) => item.agent ? `${item.agent.firstName} ${item.agent.lastName}` : [item.previousFirstName, item.previousLastName].filter(Boolean).join(' ') || 'Gelöschter Agent'
const measure = (level: string) => SANCTION_LEVELS[level as SanctionLevel]?.measure ?? `Stufe ${level}`
const reference = (item: SanctionItem) => `S-${new Date(item.createdAt).getFullYear()}-${item.id.slice(-5).toUpperCase()}`

/** Sanktionen: Register, Disziplinarverfügung als Schriftstück, eigene Seite zum Erlassen, Katalog. */
export function SanctionsApp() {
  const chrome = useWindowChrome()
  const url = new URL(chrome.path ?? '/sanktionen', 'https://fib.invalid')
  const path = url.pathname.replace(/\/$/, '')
  if (path === '/sanktionen/neu') return <NewSanction presetAgent={url.searchParams.get('agent')} />
  if (path.endsWith('/katalog') || path === '/hr/sanktionskatalog' || url.searchParams.get('view') === 'katalog') return <CatalogPage />
  const id = /^\/sanktionen\/([^/]+)$/.exec(path)?.[1] ?? null
  return <Register selectedId={id} />
}

function Frame({ title, children, hasFile }: { title: string; children: React.ReactNode; hasFile?: boolean }) {
  const chrome = useWindowChrome()
  return (
    <div className="share-room os-shelf-room pd" data-has-file={hasFile}>
      <div className="os-shelf-bar" {...chrome.dragHandlers}>
        <span className="os-shelf-bar-title">{title}</span>
        <TrafficLights chrome={chrome} />
      </div>
      {children}
    </div>
  )
}

function Letterhead({ label, value }: { label: string; value: string }) {
  return (
    <header className="a4-header">
      <div className="a4-mark">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/shield.webp" alt="" aria-hidden />
        <div><p className="a4-dept">Federal Investigation Bureau</p><p className="a4-division">Disziplinarstelle · Los Santos</p></div>
      </div>
      <div className="a4-header-meta"><span>{label}</span><strong>{value}</strong></div>
    </header>
  )
}

/* ───────── Register ───────── */

function Register({ selectedId }: { selectedId: string | null }) {
  const chrome = useWindowChrome()
  const { user } = useOs()
  const canManage = hasPermission(user, 'sanctions:manage')
  const [filter, setFilter] = useState<Filter>('all')
  const [search, setSearch] = useState('')
  const { data, error, refetch } = useFetch<SanctionItem[]>('/api/sanctions', 60_000)
  const items = useMemo(() => data ?? [], [data])

  const visible = useMemo(() => items.filter((item) => {
    if (filter === 'confirm' && !needsConfirmation(item)) return false
    if (filter !== 'all' && filter !== 'confirm' && item.status !== filter) return false
    return !search.trim() || matchesSearch(search, [agentLabel(item), item.reason, item.agent?.badgeNumber, item.previousBadgeNumber, item.penalty, item.issuedBy?.displayName, measure(item.level)])
  }), [filter, items, search])

  const groups = useMemo(() => {
    const map = new Map<string, SanctionItem[]>()
    for (const item of visible) {
      const key = new Date(item.createdAt).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' })
      map.set(key, [...(map.get(key) ?? []), item])
    }
    return [...map.entries()]
  }, [visible])

  const counts = useMemo(() => {
    const result: Record<string, number> = { confirm: items.filter(needsConfirmation).length }
    for (const item of items) result[item.status] = (result[item.status] ?? 0) + 1
    return result
  }, [items])

  const open = (item: SanctionItem) => chrome.navigate(`/sanktionen/${item.id}`, `${agentLabel(item)}, ${measure(item.level)}`)
  useEffect(() => {
    if (selectedId || !visible.length) return
    chrome.navigate(`/sanktionen/${visible[0].id}`, agentLabel(visible[0]))
  }, [chrome, selectedId, visible])

  const fileRef = useRef<HTMLElement>(null)
  // Neue Akte beginnt oben.
  useEffect(() => { fileRef.current?.scrollTo({ top: 0 }) }, [selectedId])
  const selected = items.find((item) => item.id === selectedId) ?? null

  return (
    <Frame title="Sanktionen" hasFile={Boolean(selected)}>
      <div className="pd-body">
        <aside className="pd-list" aria-label="Sanktionsregister">
          <header className="pd-list-head">
            <div><h1>Sanktionsregister</h1><p>{data ? `${visible.length} von ${items.length} Vorgängen` : 'wird geladen …'}</p></div>
            <div className="pd-list-tools">
              <button type="button" className="binder-tool" aria-label="Aktualisieren" onClick={() => void refetch()}><RefreshCw size={14} /></button>
              <button type="button" className="binder-tool" title="Sanktionskatalog" onClick={() => chrome.navigate('/sanktionen/katalog', 'Sanktionskatalog')}><BookOpen size={14} /></button>
              {canManage && <button type="button" className="binder-tool os-binder-primary" title="Sanktion erlassen" onClick={() => chrome.navigate('/sanktionen/neu', 'Sanktion erlassen')}><FilePlus2 size={14} /></button>}
            </div>
          </header>
          <div className="pd-search"><Search size={14} aria-hidden /><input aria-label="Sanktionen durchsuchen" placeholder="Agent, Grund, Maßnahme" value={search} onChange={(event) => setSearch(event.target.value)} /></div>
          <div className="pd-chips" role="group" aria-label="Filter">
            <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>Alle</button>
            {counts.confirm > 0 && <button type="button" aria-pressed={filter === 'confirm'} onClick={() => setFilter('confirm')}>Vier-Augen {counts.confirm}</button>}
            {(['ISSUED', 'EXECUTED', 'IN_COURT', 'REVOKED'] as const).filter((status) => counts[status]).map((status) => (
              <button key={status} type="button" aria-pressed={filter === status} onClick={() => setFilter(status)}>{SANCTION_STATUS[status]} {counts[status]}</button>
            ))}
          </div>
          <div className="pd-rows">
            {error && !data ? <ErrorState message={error} onRetry={() => void refetch()} /> : !data ? <Loading /> : groups.length === 0 ? <p className="pd-empty">Keine Vorgänge.</p> : groups.map(([month, list]) => (
              <section key={month}>
                <h2>{month}<span>{list.length}</span></h2>
                {list.map((item) => (
                  <button key={item.id} type="button" aria-current={item.id === selectedId ? 'true' : undefined} onClick={() => open(item)}>
                    <span className="sx-grade" style={{ background: GRADE_COLOR[item.penalGrade] }}>{item.penalGrade}</span>
                    <span className="pd-row-text">
                      <strong>{agentLabel(item)}</strong>
                      <small><b>{formatDate(item.createdAt)}</b>{measure(item.level)}</small>
                    </span>
                    <span className="pd-dot" data-status={needsConfirmation(item) ? 'INACTIVE' : item.status === 'REVOKED' ? 'TERMINATED' : item.status === 'ISSUED' ? 'INACTIVE' : 'ACTIVE'} aria-label={needsConfirmation(item) ? 'Bestätigung offen' : SANCTION_STATUS[item.status]} />
                  </button>
                ))}
              </section>
            ))}
          </div>
        </aside>
        <main className="pd-file" ref={fileRef}>
          {selected ? <Decree key={selected.id} item={selected} onChanged={() => void refetch()} onBack={() => chrome.navigate('/sanktionen', 'Sanktionen')} /> : <p className="pd-empty">{data && items.length === 0 ? 'Noch keine Sanktionen.' : 'Wähle links einen Vorgang aus.'}</p>}
        </main>
      </div>
    </Frame>
  )
}

/* ───────── Disziplinarverfügung ───────── */

function Decree({ item, onChanged, onBack }: { item: SanctionItem; onChanged: () => void; onBack: () => void }) {
  const { user, wm } = useOs()
  const canManage = hasPermission(user, 'sanctions:manage')
  const canConfirm = hasPermission(user, 'sanctions:confirm')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const [revoking, setRevoking] = useState(false)
  const grade = PENAL_GRADE_RULES[item.penalGrade as PenalGrade]
  const violation = SANCTION_VIOLATIONS.find((entry) => entry.code === item.violationCode)
  const dn = `FIB-${displayBadge(item.agent?.badgeNumber ?? item.previousBadgeNumber)}`
  const stamp = needsConfirmation(item) ? { text: 'Bestätigung offen', tone: 'amber' } : item.status === 'REVOKED' ? { text: 'Aufgehoben', tone: 'gray' } : item.status === 'EXECUTED' ? { text: 'Vollzogen', tone: 'blue' } : { text: SANCTION_STATUS[item.status] ?? item.status, tone: 'red' }

  const act = async (action: 'EXECUTE' | 'CONFIRM' | 'REVOKE', done: string) => {
    setBusy(true)
    setMessage(null)
    try {
      await api(`/api/sanctions/${item.id}`, { method: 'PATCH', body: { action } })
      setMessage({ tone: 'ok', text: done })
      onChanged()
    } catch (cause) {
      setMessage({ tone: 'error', text: cause instanceof Error ? cause.message : 'Aktion fehlgeschlagen.' })
    } finally {
      setBusy(false)
      setRevoking(false)
    }
  }

  return (
    <div className="pd-desk">
      <div className="pd-actions">
        <button type="button" className="binder-tool pd-back" onClick={onBack}><ArrowLeft size={15} /> Register</button>
        <span className="pd-actions-spacer" />
        {canConfirm && needsConfirmation(item) && item.issuedByUserId !== user.id && <button type="button" className="binder-tool os-binder-primary" disabled={busy} onClick={() => void act('CONFIRM', 'Vier-Augen-Bestätigung erteilt.')}><ShieldCheck size={15} /> Bestätigen</button>}
        {canManage && item.status === 'ISSUED' && <button type="button" className="binder-tool" disabled={busy} onClick={() => void act('EXECUTE', 'Als vollzogen vermerkt.')}><Check size={15} /> Vollzogen</button>}
        {canManage && item.status !== 'REVOKED' && (revoking
          ? <><button type="button" className="binder-tool" onClick={() => setRevoking(false)}>Abbrechen</button><button type="button" className="binder-tool os-binder-danger" disabled={busy} onClick={() => void act('REVOKE', 'Sanktion aufgehoben.')}>Jetzt aufheben</button></>
          : <button type="button" className="binder-tool os-binder-danger" onClick={() => setRevoking(true)}><CircleSlash size={15} /> Aufheben</button>)}
        {item.agent && <button type="button" className="binder-tool" onClick={() => wm.openPath(`/agents/${item.agent!.id}`)}>Personalakte</button>}
      </div>
      {message && <p className="pd-message" data-tone={message.tone} role={message.tone === 'error' ? 'alert' : 'status'}>{message.text}</p>}

      <article className="os-paper pd-sheet sx-decree">
        <Letterhead label="Disziplinarverfügung" value={reference(item)} />
        <div className="sx-addressee">
          <p>An</p>
          <strong>{agentLabel(item)}</strong>
          <span>{dn}{item.agent?.rank?.name ?? item.previousRank ? `, ${item.agent?.rank?.name ?? item.previousRank}` : ''}</span>
        </div>
        <p className="sx-date">Los Santos, {new Date(item.createdAt).toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' })}</p>
        <h2 className="sx-title">Disziplinarverfügung: {measure(item.level)}</h2>
        <div className="pd-stamp" data-tone={stamp.tone === 'gray' ? undefined : stamp.tone} style={stamp.tone === 'gray' ? { color: 'rgba(90,90,90,0.8)' } : undefined}>{stamp.text}</div>

        <table className="a4-table">
          <tbody>
            <tr><th>Penal Grade</th><td><span className="sx-grade sx-grade-inline" style={{ background: GRADE_COLOR[item.penalGrade] }}>{item.penalGrade}</span> {grade?.severity}</td></tr>
            <tr><th>Sanktionsstufe</th><td>Stufe {item.level}: {measure(item.level)}</td></tr>
            {violation && <tr><th>Verstoß</th><td>{violation.label}</td></tr>}
            {item.penalty && <tr><th>Auflage</th><td>{item.penalty}</td></tr>}
            {item.suspendedUntil && <tr><th>Suspendiert bis</th><td>{formatDate(item.suspendedUntil, true)}</td></tr>}
            {item.executedAt && <tr><th>Vollzogen am</th><td>{formatDate(item.executedAt, true)}</td></tr>}
          </tbody>
        </table>

        <h3 className="pd-h">Begründung</h3>
        <p className="a4-text">{item.reason}</p>

        {(item.mitigating?.length || item.aggravating?.length) ? (
          <>
            <h3 className="pd-h">Umstände</h3>
            <div className="sx-circ">
              {item.mitigating?.length ? <div><p>Mildernd</p><ul>{item.mitigating.map((entry) => <li key={entry}>{entry}</li>)}</ul></div> : null}
              {item.aggravating?.length ? <div><p>Erschwerend</p><ul>{item.aggravating.map((entry) => <li key={entry}>{entry}</li>)}</ul></div> : null}
            </div>
          </>
        ) : null}

        {item.checklist && Object.keys(item.checklist).length > 0 && (
          <>
            <h3 className="pd-h">Entscheidungs-Check</h3>
            <ul className="sx-check">
              {DECISION_CHECKLIST.map((entry) => <li key={entry.key} data-ok={item.checklist?.[entry.key] === true}>{entry.label}</li>)}
            </ul>
          </>
        )}

        <div className="a4-signatures">
          <div>
            <p className="a4-signature-script">{shortName(item.issuedBy?.displayName)}</p>
            <p className="a4-signature-line">Erlassen von {shortName(item.issuedBy?.displayName)}, {formatDate(item.createdAt)}</p>
          </div>
          <div>
            <p className="a4-signature-script">{item.confirmedBy ? shortName(item.confirmedBy.displayName) : ''}</p>
            <p className="a4-signature-line">{item.confirmedAt ? `Bestätigt von ${shortName(item.confirmedBy?.displayName)}, ${formatDate(item.confirmedAt)}` : ['5', '6'].includes(item.penalGrade) ? 'Vier-Augen-Bestätigung ausstehend' : 'Keine Zweitprüfung erforderlich'}</p>
          </div>
        </div>
        <footer className="a4-footer"><span>{reference(item)} · Disziplinarverfügung</span><span>Nur für den Dienstgebrauch</span></footer>
      </article>
    </div>
  )
}

/* ───────── Sanktion erlassen ───────── */

function NewSanction({ presetAgent }: { presetAgent: string | null }) {
  const chrome = useWindowChrome()
  const { user } = useOs()
  const { data: agents } = useFetch<ListAgent[]>('/api/agents', 0)
  const [agentId, setAgentId] = useState(presetAgent ?? '')
  const [violationCode, setViolationCode] = useState('')
  const [grade, setGrade] = useState<PenalGrade>('1')
  const [level, setLevel] = useState<SanctionLevel>(PENAL_GRADE_RULES['1'].regularLevels[0])
  const [reason, setReason] = useState('')
  const [penalty, setPenalty] = useState('')
  const [suspensionHours, setSuspensionHours] = useState('24')
  const [mitigating, setMitigating] = useState<string[]>([])
  const [aggravating, setAggravating] = useState<string[]>([])
  const [checklist, setChecklist] = useState<Record<string, boolean>>({})
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const canManage = hasPermission(user, 'sanctions:manage')
  const agent = agents?.find((entry) => entry.id === agentId) ?? null
  const repeatUrl = agentId && violationCode ? `/api/sanctions/repeat-check?agentId=${encodeURIComponent(agentId)}&penalGrade=${grade}&violationCode=${encodeURIComponent(violationCode)}` : null
  const { data: repeat } = useFetch<{ occurrence: number; principle: string }>(repeatUrl, 0)
  const suspends = SANCTION_LEVELS[level]?.suspends
  const checklistDone = DECISION_CHECKLIST.every((entry) => checklist[entry.key])

  const pickViolation = (code: string) => {
    setViolationCode(code)
    const violation = SANCTION_VIOLATIONS.find((entry) => entry.code === code)
    if (violation) {
      setGrade(violation.grade)
      setLevel(PENAL_GRADE_RULES[violation.grade].regularLevels[0])
    }
  }
  const pickGrade = (value: PenalGrade) => {
    setGrade(value)
    setLevel(PENAL_GRADE_RULES[value].regularLevels[0])
    if (violationCode && SANCTION_VIOLATIONS.find((entry) => entry.code === violationCode)?.grade !== value) setViolationCode('')
  }
  const toggle = (list: string[], set: (next: string[]) => void, value: string) => set(list.includes(value) ? list.filter((entry) => entry !== value) : [...list, value])

  const submit = async () => {
    if (!agentId) { setMessage('Wähle den betroffenen Agent.'); return }
    if (!reason.trim()) { setMessage('Begründe die Sanktion.'); return }
    if (!checklistDone) { setMessage('Bestätige alle Punkte des Entscheidungs-Checks.'); return }
    setBusy(true)
    setMessage(null)
    try {
      const created = await api<{ id: string }>('/api/sanctions', {
        method: 'POST',
        body: {
          agentId, reason: reason.trim(), penalGrade: grade, level, violationCode: violationCode || null, penalty: penalty.trim() || null,
          suspensionHours: suspends ? Number(suspensionHours) : undefined, mitigating, aggravating, checklist,
        },
      })
      chrome.navigate(`/sanktionen/${created.id}`, 'Disziplinarverfügung')
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : 'Die Sanktion wurde nicht erlassen.')
      setBusy(false)
    }
  }

  return (
    <Frame title="Sanktion erlassen">
      <div className="pd-file">
        <div className="pd-desk">
          <div className="pd-actions">
            <button type="button" className="binder-tool" onClick={() => chrome.navigate('/sanktionen', 'Sanktionen')}><ArrowLeft size={15} /> Register</button>
            <span className="pd-actions-spacer" />
            <button type="button" className="binder-tool os-binder-primary" disabled={busy || !canManage} onClick={() => void submit()}><Gavel size={15} /> Verfügung erlassen</button>
          </div>
          {message && <p className="pd-message" data-tone="error" role="alert">{message}</p>}
          <article className="os-paper pd-sheet sx-form">
            <Letterhead label="Entwurf" value="Disziplinarverfügung" />
            <h2 className="sx-title">Disziplinarverfügung erlassen</h2>

            <h3 className="pd-h">1. Betroffener Agent</h3>
            <select className="sx-input" value={agentId} onChange={(event) => setAgentId(event.target.value)}>
              <option value="">Agent wählen …</option>
              {(agents ?? []).filter((entry) => entry.status !== 'TERMINATED').map((entry) => <option key={entry.id} value={entry.id}>FIB-{displayBadge(entry.badgeNumber)} · {entry.firstName} {entry.lastName} · {entry.rank.name}</option>)}
            </select>

            <h3 className="pd-h">2. Verstoß und Einstufung</h3>
            <label className="sx-label">Verstoß laut Katalog
              <select className="sx-input" value={violationCode} onChange={(event) => pickViolation(event.target.value)}>
                <option value="">Kein Katalogverstoß</option>
                {PENAL_GRADE_ORDER.map((entry) => (
                  <optgroup key={entry} label={`Penal Grade ${entry}: ${PENAL_GRADE_RULES[entry].severity}`}>
                    {SANCTION_VIOLATIONS.filter((violation) => violation.grade === entry).map((violation) => <option key={violation.code} value={violation.code}>{violation.label}</option>)}
                  </optgroup>
                ))}
              </select>
            </label>
            <p className="sx-label">Penal Grade</p>
            <div className="sx-grades" role="radiogroup" aria-label="Penal Grade">
              {PENAL_GRADE_ORDER.map((entry) => (
                <button key={entry} type="button" role="radio" aria-checked={grade === entry} onClick={() => pickGrade(entry)} style={{ ['--g' as string]: GRADE_COLOR[entry] }}>
                  <b>{entry}</b><span>{PENAL_GRADE_RULES[entry].severity}</span>
                </button>
              ))}
            </div>
            <p className="sx-hint">{PENAL_GRADE_RULES[grade].description} Regelsanktion: {PENAL_GRADE_RULES[grade].typicalConsequence}.</p>
            <label className="sx-label">Sanktionsstufe
              <select className="sx-input" value={level} onChange={(event) => setLevel(event.target.value as SanctionLevel)}>
                {SANCTION_LEVEL_ORDER.map((entry) => <option key={entry} value={entry}>Stufe {entry}: {SANCTION_LEVELS[entry].measure}{PENAL_GRADE_RULES[grade].regularLevels.includes(entry) ? ' (Regelsanktion)' : ''}</option>)}
              </select>
            </label>
            {suspends && <label className="sx-label">Suspendierung in Stunden<input className="sx-input" type="number" min={1} max={8760} value={suspensionHours} onChange={(event) => setSuspensionHours(event.target.value)} /></label>}
            {repeat && repeat.occurrence > 1 && <p className="pd-notice">Wiederholungsfall: {repeat.occurrence}. gleichartiger Verstoß. Grundsatz: {repeat.principle}.</p>}
            {['5', '6'].includes(grade) && <p className="pd-notice">Ab Penal Grade 5 muss eine zweite berechtigte Person die Verfügung bestätigen.</p>}

            <h3 className="pd-h">3. Begründung</h3>
            <textarea className="sx-input" rows={5} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Sachverhalt und Begründung" />
            <label className="sx-label">Auflage (optional)<input className="sx-input" value={penalty} onChange={(event) => setPenalty(event.target.value)} placeholder="z. B. Nachschulung bis …" /></label>

            <h3 className="pd-h">4. Umstände</h3>
            <div className="sx-circ">
              <div><p>Mildernd</p><div className="sx-tags">{MITIGATING_CIRCUMSTANCES.map((entry) => <button key={entry} type="button" aria-pressed={mitigating.includes(entry)} onClick={() => toggle(mitigating, setMitigating, entry)}>{entry}</button>)}</div></div>
              <div><p>Erschwerend</p><div className="sx-tags">{AGGRAVATING_CIRCUMSTANCES.map((entry) => <button key={entry} type="button" aria-pressed={aggravating.includes(entry)} onClick={() => toggle(aggravating, setAggravating, entry)}>{entry}</button>)}</div></div>
            </div>

            <h3 className="pd-h">5. Entscheidungs-Check</h3>
            <div className="pd-checks">
              {DECISION_CHECKLIST.map((entry) => (
                <button key={entry.key} type="button" className="os-a4-check" role="checkbox" aria-checked={Boolean(checklist[entry.key])} onClick={() => setChecklist({ ...checklist, [entry.key]: !checklist[entry.key] })}>
                  <span aria-hidden>{checklist[entry.key] && <Check size={13} strokeWidth={3} />}</span>{entry.label}
                </button>
              ))}
            </div>
            <p className="sx-hint">{agent ? `Die Verfügung ergeht an ${agent.firstName} ${agent.lastName} und wird in die Personalakte übernommen.` : 'Nach dem Erlass erscheint die Verfügung im Register und in der Personalakte.'}</p>
          </article>
        </div>
      </div>
    </Frame>
  )
}

/* ───────── Katalog ───────── */

function CatalogPage() {
  const chrome = useWindowChrome()
  const [search, setSearch] = useState('')
  return (
    <Frame title="Sanktionskatalog">
      <div className="pd-file">
        <div className="pd-desk">
          <div className="pd-actions">
            <button type="button" className="binder-tool" onClick={() => chrome.navigate('/sanktionen', 'Sanktionen')}><ArrowLeft size={15} /> Register</button>
            <span className="pd-actions-spacer" />
            <div className="pd-search sx-catalog-search"><Search size={14} aria-hidden /><input aria-label="Verstoß suchen" placeholder="Verstoß suchen" value={search} onChange={(event) => setSearch(event.target.value)} /></div>
          </div>
          <article className="os-paper pd-sheet">
            <Letterhead label="Sanktionskatalog" value="Version 1.0" />
            {PENAL_GRADE_ORDER.map((grade) => {
              const rule = PENAL_GRADE_RULES[grade]
              const violations = SANCTION_VIOLATIONS.filter((violation) => violation.grade === grade && (!search.trim() || matchesSearch(search, [violation.label, violation.code])))
              if (search.trim() && violations.length === 0) return null
              return (
                <section key={grade}>
                  <h3 className="pd-h"><span className="sx-grade sx-grade-inline" style={{ background: GRADE_COLOR[grade] }}>{grade}</span> {rule.severity}</h3>
                  <p className="a4-text">{rule.description} Regelfolge: {rule.typicalConsequence}. {rule.repeatConsequence}.</p>
                  <ul className="sx-violations">{violations.map((violation) => <li key={violation.code}>{violation.label}</li>)}</ul>
                </section>
              )
            })}
          </article>
        </div>
      </div>
    </Frame>
  )
}
