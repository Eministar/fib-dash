import { penaltiesOf, penaltyText, sumPenalties, type Penalty } from '../../../src/lib/laws/penalty'
import { api } from '../api'
import { $, errorText, escapeHtml, showMessage, textOf, type ButtonElement, type ValueElement } from '../dom'
import { formatDateTime } from '../format'
import { changedNorm, changeText, newChanges, type LawChange } from '../law-changes'
import { lawLines, searchNorms, type Norm } from '../law-search'
import { notify } from '../ui/notify'

export type { LawChange }

type LawNorm = Norm & { law: string; section: string | null }
type Laws = { syncedAt: string; origin: 'live' | 'fallback'; laws: { abbr: string; name: string; /** Fehlt bei älteren Servern. */ group?: string }[]; norms: LawNorm[] }
type Entry = LawNorm & { penalties: Penalty[] }
type Pick = { label: string; title: string; he: number; money: number }

let laws: Laws['laws'] = []
let norms: Entry[] = []
let shown: Entry[] = []
/** Kürzel des geöffneten Gesetzes; leer = Übersicht bzw. Suche in allen. */
let openLaw = ''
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

const penalSwitch = () => $<HTMLElement & { checked: boolean }>('laws-penal')
const count = (n: number) => (n === 1 ? '1 Paragraf' : `${n} Paragrafen`)

/** Startansicht: die Gesetze nach Bereich statt aller Paragrafen auf einmal. */
function booksHtml(pool: Entry[]) {
  const sizes = new Map<string, number>()
  for (const { law } of pool) sizes.set(law, (sizes.get(law) ?? 0) + 1)
  const groups = new Map<string, string[]>()
  for (const { abbr, name, group = 'Gesetze' } of laws) {
    const size = sizes.get(abbr)
    if (!size) continue
    if (!groups.has(group)) groups.set(group, [])
    groups.get(group)!.push(`
      <button type="button" class="card laws-tile" data-law="${escapeHtml(abbr)}">
        <strong>${escapeHtml(abbr)}</strong>
        <span class="type-caption muted">${count(size)}</span>
        <span class="laws-tile-name">${escapeHtml(name)}</span>
      </button>`)
  }
  return [...groups].map(([group, tiles]) =>
    `<h2 class="type-caption muted laws-heading">${escapeHtml(group)}</h2><div class="laws-tiles">${tiles.join('')}</div>`).join('')
}

const textHtml = (text: string) => lawLines(text).map((line) => line.mark
  ? `<p class="laws-line${line.item ? ' item' : ''}"><span>${escapeHtml(line.mark)}</span> <span>${escapeHtml(line.text)}</span></p>`
  : `<p>${escapeHtml(line.text)}</p>`).join('')

/** `offset`: Stelle des ersten Eintrags in `shown`. */
function normsHtml(entries: Entry[], offset: number) {
  let heading = ''
  return entries.map((norm, k) => {
    const i = offset + k
    const name = laws.find((entry) => entry.abbr === norm.law)?.name ?? norm.law
    // Im geöffneten Gesetz steht der Name schon oben.
    const next = [!openLaw && name, norm.section].filter(Boolean).join(' · ')
    const title = !next || next === heading ? '' : `<h3 class="type-caption muted laws-heading">${escapeHtml(next)}</h3>`
    heading = next
    const several = norm.penalties.length > 1
    return `${title}
    <details class="laws-item">
      <summary>
        <span><strong>${escapeHtml(norm.label)}</strong> ${escapeHtml(norm.title)}</span>
        ${norm.penalties.map((p, n) => `<button type="button" data-add="${i}:${n}" title="${escapeHtml(p.text)}">+ ${several && p.where ? `${escapeHtml(p.where)}: ` : ''}${penaltyText(p)}</button>`).join('')}
      </summary>
      <div class="laws-text">${textHtml(norm.text)}</div>
    </details>`
  }).join('')
}

function renderList() {
  const query = textOf('laws-query')
  const penal = penalSwitch().checked
  const pool = norms.filter((norm) => (!openLaw || norm.law === openLaw) && (!penal || norm.penalties.length))
  $('laws-book').hidden = !openLaw
  $('laws-book-title').textContent = openLaw ? `${openLaw} – ${laws.find((entry) => entry.abbr === openLaw)?.name ?? openLaw}` : ''
  if (!query && !openLaw) {
    shown = []
    $('laws-list').innerHTML = booksHtml(pool) || '<div class="empty">Keine Gesetze vorhanden.</div>'
    return
  }
  const { head, body } = searchNorms(pool, query)
  shown = [...head, ...body]
  const rest = body.length
    ? `<details class="laws-rest"${head.length ? '' : ' open'}><summary class="type-body-strong">Nur im Text erwähnt (${body.length})</summary>${normsHtml(body, head.length)}</details>`
    : ''
  $('laws-list').innerHTML = normsHtml(head, 0) + rest || `<div class="empty">Kein passender Paragraf gefunden.${penal ? '<br><button type="button" class="laws-all" data-all>Auch Paragrafen ohne Strafe zeigen</button>' : ''}</div>`
}

function openBook(law: string) {
  const previous = openLaw
  openLaw = law
  renderList()
  $('content').scrollTop = 0
  // Die angeklickte Schaltfläche ist weg; ohne neues Ziel verliert die Tastatur ihre Stelle.
  if (law) $('laws-back').focus()
  else $('laws-list').querySelector<HTMLElement>(`[data-law="${CSS.escape(previous)}"]`)?.focus()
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
    openLaw = ''
    penalSwitch().checked = false
    renderList()
    const item = $('laws-list').querySelector<HTMLDetailsElement>('.laws-item')
    if (item) item.open = true
    item?.scrollIntoView({ block: 'center' })
  })
  $('laws-query').addEventListener('input', renderList)
  $('laws-back').addEventListener('click', () => openBook(''))
  $('laws-penal').addEventListener('change', renderList)
  $('laws-list').addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>('[data-add], [data-law], [data-all]')
    if (!button) return
    if (button.dataset.law) return openBook(button.dataset.law)
    if ('all' in button.dataset) {
      penalSwitch().checked = false
      return renderList()
    }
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
