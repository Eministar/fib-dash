'use client'

import Image from 'next/image'
import { ArrowLeft, Check, FileSignature } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'

import { useFetch } from '@/hooks/use-fetch'
import { hasPermission, PERMISSIONS } from '@/lib/permissions'
import { stripApplicationCaseNumber } from '@/lib/hr/application-case-number'

import { useOs } from '../../core/os-context'
import { HrEmpty, HrWindow } from '../../kit/hr'
import { api } from '../../kit/ui'
import { useWindowChrome } from '../../kit/window-chrome'

interface Rank { id: string; name: string; sortOrder: number; color?: string }
interface Unit { id: string; key: string; name: string; group?: { name: string } | null }
interface Template { id: string; name: string; isDefault: boolean }
interface Application { id: string; caseNumber: string | null; applicantDisplayName: string; discordId: string; status: string; submittedAt: string }

const today = () => {
  const date = new Date()
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function splitName(value: string) {
  const parts = stripApplicationCaseNumber(value).split(' ').filter(Boolean)
  return parts.length < 2 ? { firstName: parts[0] ?? '', lastName: '' } : { firstName: parts[0], lastName: parts.slice(1).join(' ') }
}

const SECTIONS = [
  { id: 'person', label: 'Person' },
  { id: 'service', label: 'Dienst' },
  { id: 'units', label: 'Units' },
  { id: 'contract', label: 'Vertrag' },
]

/** Einstellung eines Agents: Formular links, Dienstausweis rechts als Vorschau. */
export function AgentOnboarding({ onBack }: { onBack: () => void }) {
  const chrome = useWindowChrome()
  const { user } = useOs()
  const canCreate = hasPermission(user, 'agents:write')
  const admin = user.groups?.some((group: { name: string }) => ['admin', 'administration', 'administrator'].includes(group.name.toLowerCase())) || PERMISSIONS.every((permission) => user.permissions.includes(permission))
  const canAssignUnits = admin || hasPermission(user, 'unit-leadership:manage')
  const { data: ranks } = useFetch<Rank[]>('/api/ranks', 0)
  const { data: units } = useFetch<Unit[]>(canAssignUnits ? '/api/units?active=true&forAssignment=true' : null, 0)
  const { data: applications } = useFetch<Application[]>('/api/applications/linkable', 0)
  const { data: templates } = useFetch<Template[]>('/api/contract-templates?active=true', 0)
  const auto = useRef<{ firstName: string; lastName: string; discordId: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [form, setForm] = useState({
    firstName: '', lastName: '', badgeNumber: '', rankId: '', discordId: '', phoneNumber: '', notes: '',
    units: [] as string[], hireDate: today(), applicationId: '', contractTemplateId: '',
  })
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((current) => ({ ...current, [key]: value }))

  const sortedRanks = useMemo(() => [...(ranks ?? [])].sort((a, b) => b.sortOrder - a.sortOrder), [ranks])
  const rank = ranks?.find((item) => item.id === form.rankId) ?? null
  const unitGroups = useMemo(() => {
    const map = new Map<string, Unit[]>()
    for (const unit of units ?? []) map.set(unit.group?.name ?? 'Eigenständige Units', [...(map.get(unit.group?.name ?? 'Eigenständige Units') ?? []), unit])
    return [...map.entries()]
  }, [units])

  const pickApplication = (id: string) => {
    const application = applications?.find((item) => item.id === id) ?? null
    const incoming = application ? { ...splitName(application.applicantDisplayName), discordId: application.discordId } : { firstName: '', lastName: '', discordId: '' }
    setForm((current) => {
      const previous = auto.current
      const take = (value: string, old: string, next: string) => (!value.trim() || value === old ? next : value)
      return {
        ...current,
        applicationId: id,
        firstName: take(current.firstName, previous?.firstName ?? '', incoming.firstName),
        lastName: take(current.lastName, previous?.lastName ?? '', incoming.lastName),
        discordId: take(current.discordId, previous?.discordId ?? '', incoming.discordId),
      }
    })
    auto.current = application ? incoming : null
  }

  const discordValid = !form.discordId.trim() || /^\d{17,22}$/.test(form.discordId.trim())
  const ready = Boolean(form.firstName.trim() && form.lastName.trim() && form.rankId && discordValid)
  const checklist = [
    { label: 'Vor- und Nachname', done: Boolean(form.firstName.trim() && form.lastName.trim()) },
    { label: 'Rang gewählt', done: Boolean(form.rankId) },
    { label: 'Discord verknüpft', done: Boolean(form.discordId.trim()) && discordValid, optional: true },
    { label: 'Units zugewiesen', done: form.units.length > 0, optional: true },
  ]

  const submit = async () => {
    if (!ready) { setMessage(!discordValid ? 'Die Discord-ID hat 17 bis 22 Ziffern.' : 'Name und Rang fehlen noch.'); return }
    setBusy(true)
    setMessage(null)
    try {
      const created = await api<{ id: string }>('/api/agents', {
        method: 'POST',
        body: {
          ...form,
          firstName: form.firstName.trim(),
          lastName: form.lastName.trim(),
          discordId: form.discordId.trim() || null,
          phoneNumber: form.phoneNumber.trim() || null,
          applicationId: form.applicationId || null,
          contractTemplateId: form.contractTemplateId || null,
        },
      })
      chrome.navigate(created?.id ? `/agents/${created.id}` : '/agents', 'Personalakte')
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : 'Der Agent wurde nicht angelegt.')
      setBusy(false)
    }
  }

  if (!canCreate) return <HrWindow title="Agent einstellen"><HrEmpty title="Keine Berechtigung" text="Agents einstellen darf nur, wer Personalakten schreiben darf." /></HrWindow>

  const name = `${form.firstName} ${form.lastName}`.trim()

  return (
    <HrWindow
      title="Agent einstellen"
      meta="Neue Personalakte anlegen. Der Arbeitsvertrag geht danach automatisch raus."
      actions={<>
        <button type="button" className="hr-btn" onClick={onBack}><ArrowLeft size={15} /> Abbrechen</button>
        <button type="button" className="hr-btn" data-variant="primary" disabled={busy || !ready} onClick={() => void submit()}>Agent einstellen</button>
      </>}
      flush
    >
      <div className="onb">
        <nav className="onb-index" aria-label="Abschnitte">
          {SECTIONS.map((section) => <a key={section.id} href={`#onb-${section.id}`} onClick={(event) => { event.preventDefault(); document.getElementById(`onb-${section.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }}>{section.label}</a>)}
        </nav>

        <div className="onb-form">
          {(applications?.length ?? 0) > 0 && (
            <section className="onb-apply">
              <p><strong>Aus Bewerbung übernehmen</strong><span>Name und Discord-ID werden eingesetzt.</span></p>
              <select className="hr-input" value={form.applicationId} onChange={(event) => pickApplication(event.target.value)}>
                <option value="">Keine Bewerbung</option>
                {applications!.map((item) => <option key={item.id} value={item.id}>{item.caseNumber ? `${item.caseNumber}, ` : ''}{stripApplicationCaseNumber(item.applicantDisplayName)}</option>)}
              </select>
            </section>
          )}

          <section id="onb-person" className="onb-section">
            <h2>Person</h2>
            <div className="onb-grid">
              <label className="hr-field"><span>Vorname</span><input className="hr-input" value={form.firstName} onChange={(event) => set('firstName', event.target.value)} autoFocus /></label>
              <label className="hr-field"><span>Nachname</span><input className="hr-input" value={form.lastName} onChange={(event) => set('lastName', event.target.value)} /></label>
              <label className="hr-field"><span>Discord-ID</span><input className="hr-input" value={form.discordId} inputMode="numeric" placeholder="17 bis 22 Ziffern" aria-invalid={!discordValid} onChange={(event) => set('discordId', event.target.value)} />{!discordValid && <small className="onb-invalid">Das ist keine gültige Discord-ID.</small>}</label>
              <label className="hr-field"><span>Telefon</span><input className="hr-input" value={form.phoneNumber} placeholder="z. B. 555-1234" onChange={(event) => set('phoneNumber', event.target.value)} /></label>
            </div>
          </section>

          <section id="onb-service" className="onb-section">
            <h2>Dienst</h2>
            <div className="hr-field">
              <span>Rang</span>
              <div className="onb-ranks" role="radiogroup" aria-label="Rang">
                {sortedRanks.map((item) => (
                  <button key={item.id} type="button" role="radio" aria-checked={form.rankId === item.id} onClick={() => set('rankId', item.id)} style={{ ['--onb-c' as string]: item.color ?? 'var(--os-accent)' }}>
                    <i aria-hidden />{item.name}
                  </button>
                ))}
              </div>
            </div>
            <div className="onb-grid">
              <label className="hr-field"><span>Dienstnummer</span><input className="hr-input" value={form.badgeNumber} placeholder="Wird nach Rang vergeben" onChange={(event) => set('badgeNumber', event.target.value)} /><small>Leer lassen, dann wird die nächste freie Nummer des Rangs vergeben.</small></label>
              <label className="hr-field"><span>Einstellungsdatum</span><input type="date" className="hr-input" value={form.hireDate} onChange={(event) => set('hireDate', event.target.value)} /></label>
            </div>
            <label className="hr-field"><span>Notiz zur Einstellung</span><textarea className="hr-input" rows={3} value={form.notes} onChange={(event) => set('notes', event.target.value)} placeholder="Optional, erscheint in der Akte" /></label>
          </section>

          <section id="onb-units" className="onb-section">
            <h2>Units</h2>
            {!canAssignUnits ? <p className="hr-muted text-[13px]">Units weist die Unit-Leitung nach der Einstellung zu.</p> : unitGroups.length === 0 ? <p className="hr-muted text-[13px]">Es gibt keine aktiven Units.</p> : unitGroups.map(([group, items]) => (
              <div key={group} className="onb-units">
                <p>{group}</p>
                <div className="hr-chips">
                  {items.map((unit) => {
                    const on = form.units.includes(unit.key)
                    return <button key={unit.key} type="button" aria-pressed={on} onClick={() => set('units', on ? form.units.filter((key) => key !== unit.key) : [...form.units, unit.key])}>{on && <Check size={13} />}{unit.name}</button>
                  })}
                </div>
              </div>
            ))}
          </section>

          <section id="onb-contract" className="onb-section">
            <h2>Vertrag</h2>
            <div className="onb-contract">
              <FileSignature size={18} aria-hidden />
              <p>Nach dem Anlegen bekommt der Agent seinen Vertragslink per Discord-Nachricht. Geht das nicht, erscheint die Aufforderung im Vertragskanal. Die Einstellung gilt erst mit der Unterschrift als abgeschlossen.</p>
            </div>
            {(templates?.length ?? 0) > 1 && (
              <label className="hr-field"><span>Vertragsvorlage</span>
                <select className="hr-input" value={form.contractTemplateId} onChange={(event) => set('contractTemplateId', event.target.value)}>
                  <option value="">Standardvorlage</option>
                  {templates!.map((template) => <option key={template.id} value={template.id}>{template.name}{template.isDefault ? ' (Standard)' : ''}</option>)}
                </select>
              </label>
            )}
          </section>
          {message && <p role="alert" className="hr-error">{message}</p>}
        </div>

        <aside className="onb-preview" aria-label="Vorschau des Dienstausweises">
          <div className="onb-card" style={{ ['--onb-c' as string]: rank?.color ?? '#7c8799' }}>
            <header><Image src="/home/fib-seal.png" alt="" width={34} height={34} /><span>Federal Investigation Bureau<small>Dienstausweis</small></span></header>
            <div className="onb-card-photo" aria-hidden>{name ? name.split(' ').map((part) => part[0]).slice(0, 2).join('').toUpperCase() : '?'}</div>
            <p className="onb-card-name">{name || 'Name des Agents'}</p>
            <p className="onb-card-rank">{rank?.name ?? 'Rang offen'}</p>
            <dl>
              <div><dt>Dienstnummer</dt><dd>{form.badgeNumber.trim() ? `FIB-${form.badgeNumber.trim()}` : 'automatisch'}</dd></div>
              <div><dt>Eingestellt</dt><dd>{form.hireDate ? new Date(`${form.hireDate}T12:00:00`).toLocaleDateString('de-DE') : '–'}</dd></div>
            </dl>
          </div>
          <ul className="onb-check">
            {checklist.map((item) => <li key={item.label} data-done={item.done}><span aria-hidden>{item.done && <Check size={11} strokeWidth={3} />}</span>{item.label}{item.optional && !item.done && <small>optional</small>}</li>)}
          </ul>
        </aside>
      </div>
    </HrWindow>
  )
}
