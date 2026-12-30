import { api, query } from '../api'
import { $, errorText, escapeHtml, showMessage, textOf } from '../dom'
import { STATUS, STATUS_TONE, type Person, type StatusKey } from '../investigations/model'
import { openCase } from '../investigations/detail'
import { loadImages, portrait } from '../investigations/registers'
import { navigation } from '../store'
import { openFamily } from './families'

// Fahndungs-Check: Name oder Kennzeichen eingeben, alles Wichtige steht auf einer Karte.

type CheckVehicle = { plate: string | null; model: string | null; wanted: boolean; reason: string | null; stolen: boolean; owner: string | null }
type CheckPerson = Pick<Person, 'firstName' | 'lastName' | 'alias' | 'dateOfBirth' | 'occupation' | 'organization' | 'photoId' | 'photoUrl' | 'photoCrop' | 'wanted' | 'dangerous'> & {
  personNumber: string | null
  warrants: { id: number; type: string; description: string | null; createdAt: string }[]
  vehicles: CheckVehicle[]
  families: { id: string; title: string; leader: boolean }[]
  cases: { id: string; caseNumber: string; title: string; status: StatusKey }[]
}
type Check = { total: number; error: string | null; persons: CheckPerson[]; vehicles: CheckVehicle[] }

const DEBOUNCE_MS = 250
let timer: number | undefined
let revision = 0

const pill = (tone: string, text: string) => `<span class="pill tone-${tone}">${escapeHtml(text)}</span>`
const row = (label: string, content: string, empty: string) =>
  `<div class="check-fact"><span class="type-caption muted">${label}</span><div>${content || `<span class="muted">${empty}</span>`}</div></div>`

const vehicleHtml = (vehicle: CheckVehicle, owner = false) => `<div class="check-line">
  <strong>${escapeHtml(vehicle.plate ?? 'Ohne Kennzeichen')}</strong> ${escapeHtml(vehicle.model ?? '')}
  ${vehicle.wanted ? pill('danger', vehicle.reason ? `Fahndung: ${vehicle.reason}` : 'Fahndung') : ''}${vehicle.stolen ? pill('danger', 'Gestohlen') : ''}
  ${owner ? (vehicle.owner ? `<button type="button" class="check-link" data-search="${escapeHtml(vehicle.owner)}">Halter: ${escapeHtml(vehicle.owner)}</button>` : '<span class="muted">Halter unbekannt</span>') : ''}
</div>`

function personHtml(person: CheckPerson) {
  const born = person.dateOfBirth ? new Date(person.dateOfBirth) : null
  const facts = [
    person.alias && `„${person.alias}“`,
    born && !Number.isNaN(born.getTime()) && `geboren ${born.toLocaleDateString('de-DE', { timeZone: 'UTC' })}`,
    person.occupation, person.organization, person.personNumber,
  ].filter(Boolean).join(' · ')
  const wanted = person.wanted || person.warrants.length > 0
  return `<article class="card check-card${wanted ? ' wanted' : ''}">
    <div class="register-heading">${portrait(person)}<div>
      <h2 class="type-subtitle">${escapeHtml(`${person.firstName} ${person.lastName}`.trim())}</h2>
      <p class="type-caption muted">${escapeHtml(facts)}</p>
      ${wanted ? pill('danger', 'Fahndung') : pill('success', 'Keine Fahndung')} ${person.dangerous ? pill('warning', 'Gefährlich') : ''}
    </div></div>
    ${person.warrants.length ? row('Haftbefehle', person.warrants.map((w) => `<div class="check-line">${escapeHtml(w.description || w.type)}</div>`).join(''), '') : ''}
    ${row('Familie', person.families.map((f) => `<button type="button" class="check-link" data-family="${escapeHtml(f.id)}">${escapeHtml(f.title)}${f.leader ? ' (Leiter)' : ''}</button>`).join(''), 'Keine bekannt')}
    ${row('Fahrzeuge', person.vehicles.map((v) => vehicleHtml(v)).join(''), 'Keine bekannt')}
    ${row('Offene Akten', person.cases.map((c) => `<button type="button" class="check-link" data-case="${escapeHtml(c.id)}">${escapeHtml(c.caseNumber)} ${escapeHtml(c.title)}</button> <span class="pill tone-${STATUS_TONE[c.status]}">${STATUS[c.status]}</span>`).join('<br>'), 'Keine')}
  </article>`
}

async function search() {
  const mine = ++revision
  const term = textOf('check-query')
  const results = $('check-results')
  showMessage('check-error', null)
  if (term.length < 2) {
    results.innerHTML = '<div class="card empty">Geben Sie einen Namen oder ein Kennzeichen ein.</div>'
    return
  }
  try {
    const check = await api.get<Check>(`/api/desktop/check${query({ q: term })}`)
    // Nur die Antwort auf die letzte Eingabe zählt.
    if (mine !== revision) return
    // Ohne MDT ist „keine Fahndung“ nicht sicher.
    showMessage('check-error', check.error && `${check.error} Es werden nur eigene Akten angezeigt, Haftbefehle können fehlen.`)
    results.innerHTML = [
      ...check.vehicles.map((vehicle) => `<article class="card check-card">${vehicleHtml(vehicle, true)}</article>`),
      ...check.persons.map(personHtml),
      check.total > check.persons.length ? `<p class="muted">${check.total - check.persons.length} weitere Treffer. Geben Sie mehr vom Namen ein.</p>` : '',
    ].join('') || '<div class="card empty">Nichts gefunden.</div>'
    void loadImages(results)
  } catch (error) {
    if (mine !== revision) return
    results.innerHTML = ''
    showMessage('check-error', errorText(error))
  }
}

export function initCheck() {
  $('check-query').addEventListener('input', () => {
    window.clearTimeout(timer)
    timer = window.setTimeout(() => void search(), DEBOUNCE_MS)
  })
  $('check-results').addEventListener('click', (event) => {
    const { search: name, family, case: caseId } = (event.target as HTMLElement).closest<HTMLElement>('.check-link')?.dataset ?? {}
    if (name) {
      ;($('check-query') as HTMLElement & { value: string }).value = name
      void search()
    } else if (family) {
      navigation.go('families')
      void openFamily(family)
    } else if (caseId) {
      navigation.go('investigations')
      void openCase(caseId)
    }
  })
}

export function showCheck() {
  $('check-query').focus()
  // Fahndungen können sich geändert haben.
  void search()
}
