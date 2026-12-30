import { penaltiesOf, penaltyText, sumPenalties, type Penalty } from '../../../src/lib/laws/penalty'
import { api } from '../api'
import { $, errorText, escapeHtml, showMessage, textOf, type ButtonElement, type DropdownElement, type ValueElement } from '../dom'
import { formatDateTime } from '../format'
import { changedNorm, changeText, newChanges, type LawChange } from '../law-changes'
import { searchNorms, type Norm } from '../law-search'
import { notify } from '../ui/notify'

export type { LawChange }

type LawNorm = Norm & { law: string; section: string | null }
type Laws = { syncedAt: string; origin: 'live' | 'fallback'; laws: { abbr: string; name: string }[]; norms: LawNorm[] }
type Entry = LawNorm & { penalties: Penalty[] }
type Pick = { label: string; title: string; he: number; money: number }

let laws: Laws['laws'] = []
let norms: Entry[] = []
let shown: Entry[] = []
let picks: Pick[] = []
let changes: LawChange[] = []

// ── Änderungen ───────────────────────────────────────────────────────

const SEEN_KEY = 'fib-desktop.laws-seen'
const NOTIFIED_KEY = 'fib-desktop.laws-notified'
const reading = () => !document.querySelector<HTMLElement>('[data-page="laws"]')!.hidden

function renderChanges() {
  const fresh = new Set(newChanges(changes, localStorage.getItem(SEEN_KEY)))
  const badge = $('nav-laws-badge')
  badge.hidden = !fresh.size
  badge.textContent = String(fresh.size)
  badge.title = fresh.size === 1 ? '1 Gesetzesänderung' : `${fresh.size} Gesetzesänderungen`
  $('laws-changes').hidden = !changes.length
  // Neues bleibt markiert und aufgeklappt, bis man die Seite wieder verlässt.
  if (fresh.size) ($('laws-changes') as HTMLDetailsElement).open = true
  $('laws-changes-list').innerHTML = changes.map((change, i) => `
    <button type="button" class="laws-change" data-change="${i}">
      ${fresh.has(change) ? '<span class="pill tone-warning">Neu</span>' : ''}
      <span>${escapeHtml(changeText(change))}</span>
      <span class="type-caption muted">${escapeHtml(formatDateTime(new Date(change.date)))}</span>
    </button>`).join('')
}

/** Kommt mit jeder Abfrage der Neuigkeiten, also auch, wenn die Seite zu ist. */
export function showLawChanges(next: LawChange[]) {
  if (!next.length || JSON.stringify(next) === JSON.stringify(changes)) return
  changes = next
  const newest = next[0].date
  if (!localStorage.getItem(SEEN_KEY)) localStorage.setItem(SEEN_KEY, newest)
  renderChanges()
  const seen = localStorage.getItem(SEEN_KEY)!
  const notified = localStorage.getItem(NOTIFIED_KEY)
  const unknown = newChanges(next, notified && notified > seen ? notified : seen)
  if (!unknown.length) return
  localStorage.setItem(NOTIFIED_KEY, newest)
  void notify(unknown.length === 1 ? 'Gesetz geändert' : `${unknown.length} Gesetzesänderungen`, changeText(unknown[0]))
}

/** Beim Verlassen der Seite gilt alles als gelesen. */
export function hideLaws() {
  if (!changes.length || !reading()) return
  localStorage.setItem(SEEN_KEY, changes[0].date)
  renderChanges()
}

// ── Gesetzbuch ───────────────────────────────────────────────────────

function renderList() {
  const law = $<DropdownElement>('laws-law').value ?? ''
  const penal = ($('laws-penal') as HTMLElement & { checked: boolean }).checked
  shown = searchNorms(norms, textOf('laws-query')).filter((norm) => (!law || norm.law === law) && (!penal || norm.penalties.length))
  let heading = ''
  $('laws-list').innerHTML = shown.map((norm, i) => {
    const next = [laws.find((entry) => entry.abbr === norm.law)?.name ?? norm.law, norm.section].filter(Boolean).join(' · ')
    const title = next === heading ? '' : `<h2 class="type-caption muted laws-heading">${escapeHtml(next)}</h2>`
    heading = next
    const several = norm.penalties.length > 1
    return `${title}
    <details class="laws-item">
      <summary>
        <span><strong>${escapeHtml(norm.label)}</strong> ${escapeHtml(norm.title)}</span>
        ${norm.penalties.map((p, k) => `<button type="button" data-add="${i}:${k}" title="${escapeHtml(p.text)}">+ ${several && p.where ? `${escapeHtml(p.where)}: ` : ''}${penaltyText(p)}</button>`).join('')}
      </summary>
      <p>${escapeHtml(norm.text)}</p>
    </details>`
  }).join('') || '<div class="empty">Kein passender Paragraf gefunden.</div>'
}

function renderPicks() {
  const total = sumPenalties(picks)
  $('laws-picks').innerHTML = picks.map((pick, i) =>
    `<button type="button" data-remove="${i}" title="Entfernen">${escapeHtml(pick.label)} ${escapeHtml(pick.title)} ✕</button>`).join('')
  $('laws-total').textContent = picks.length ? penaltyText(total) : 'Strafrechner'
  $('laws-hint').textContent = !picks.length
    ? 'Klicken Sie bei einem Paragrafen auf die Strafe, um sie hinzuzufügen.'
    : total.needsJudiciary
      ? 'Höchststrafe, nur mit Staatsanwalt oder Richter (§ 29 PolG)'
      : 'Höchststrafe, ohne Staatsanwalt oder Richter möglich (§ 29 PolG)'
  for (const id of ['laws-clear', 'laws-copy']) $<ButtonElement>(id).disabled = !picks.length
}

export async function showLaws() {
  try {
    const data = await api.get<Laws>('/api/desktop/laws')
    showMessage('laws-error', null)
    if (!laws.length) {
      $('laws-law-options').insertAdjacentHTML('beforeend', data.laws.map(({ abbr, name }) =>
        `<fluent-option value="${escapeHtml(abbr)}">${escapeHtml(`${abbr} – ${name}`)}</fluent-option>`).join(''))
    }
    laws = data.laws
    norms = data.norms.map((norm) => ({ ...norm, penalties: penaltiesOf(norm) }))
    $('laws-stand').textContent = `Gesetze des Federal Justice Department, ${data.origin === 'live' ? `Stand ${formatDateTime(new Date(data.syncedAt))}` : 'gerade nicht erreichbar, letzter gespeicherter Stand'}`
    renderList()
  } catch (error) {
    if (!norms.length) $('laws-list').innerHTML = ''
    showMessage('laws-error', errorText(error))
  }
}

export function initLaws() {
  $('laws-changes-list').addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>('[data-change]')
    if (!button) return
    $<ValueElement>('laws-query').value = changedNorm(changes[Number(button.dataset.change)])
    $<DropdownElement>('laws-law').value = ''
    ;($('laws-penal') as HTMLElement & { checked: boolean }).checked = false
    renderList()
    const item = $('laws-list').querySelector<HTMLDetailsElement>('.laws-item')
    if (item) item.open = true
    item?.scrollIntoView({ block: 'center' })
  })
  $('laws-query').addEventListener('input', renderList)
  $('laws-law').addEventListener('change', renderList)
  $('laws-penal').addEventListener('change', renderList)
  $('laws-list').addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>('[data-add]')
    if (!button) return
    // Sonst klappt der Paragraf auf.
    event.preventDefault()
    const [norm, index] = button.dataset.add!.split(':').map(Number)
    const { label, title, penalties } = shown[norm]
    const { where, he, money } = penalties[index]
    picks.push({ label: penalties.length > 1 && where ? label.replace(/(?= \S+$)/, ` ${where}`) : label, title, he, money })
    renderPicks()
  })
  $('laws-picks').addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>('[data-remove]')
    if (!button) return
    picks.splice(Number(button.dataset.remove), 1)
    renderPicks()
  })
  $('laws-clear').addEventListener('click', () => {
    picks = []
    renderPicks()
  })
  $('laws-copy').addEventListener('click', async () => {
    const lines = picks.map((pick) => `${pick.label} ${pick.title}: ${penaltyText(pick)}`)
    try {
      await navigator.clipboard.writeText([...lines, `Gesamt: ${penaltyText(sumPenalties(picks))}`].join('\n'))
      $('laws-hint').textContent = 'Kopiert.'
    } catch (error) {
      showMessage('laws-error', errorText(error))
    }
  })
  renderPicks()
}
