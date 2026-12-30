import { convertFileSrc } from '@tauri-apps/api/core'
import { api, query } from '../api'
import { backend } from '../backend'
import { $, errorText, escapeHtml, fillOptions, selectValue, type ButtonElement, type DropdownElement } from '../dom'
import { formatDateTime } from '../format'
import { icon } from '../icons'
import { playClip } from '../ui/clip-player'
import { toast } from '../ui/toast'
import { bestOfWeek, WEEK_MS } from './best'

// Katalog: alle Kill-Clips aller Agents, auch die von vor dem Katalog (die sucht das
// Dashboard einmalig aus den Clips-Kanälen zusammen).

export interface CatalogClip {
  id: string
  agentId: string
  startedAt: string
  kills: number
  deaths: number
  victims: string[]
  killers: string[]
  part: number
  parts: number
  recording: string | null
  link: string | null
  agentName: string
  badge: string | null
  likes: number
  dislikes: number
  myVote: -1 | 0 | 1
}

interface CatalogPage {
  importing: boolean
  ownAgentId: string | null
  agents: { id: string; name: string; clips: number }[]
  clips: CatalogClip[]
  nextCursor: string | null
}

const IMPORT_CHECK_MS = 4000

let filter: string | null = null
let clips: CatalogClip[] = []
let cursor: string | null = null
let revision = 0
let timer: number | undefined
let visible = false
let shownOptions = ''
let ownAgentId: string | null = null

// ── Auswahl für die Montage ──────────────────────────────────────────

/** Gewählte Clips in der Reihenfolge, in der sie angeklickt wurden. */
export const picked = new Map<string, CatalogClip>()
let picking = false
let onPick = () => {}

const pickable = (clip: CatalogClip) => clip.kills > 0

/** Sind Clips anderer Agents dabei? Dann stehen Dienstnummer und Name im Bild. */
export const pickedOthers = () => [...picked.values()].some((clip) => clip.agentId !== ownAgentId)

export function renderPicks() {
  const order = [...picked.keys()]
  for (const thumb of document.querySelectorAll<HTMLElement>('#kc-catalog-list [data-pick]')) {
    const place = order.indexOf(thumb.closest<HTMLElement>('[data-clip]')!.dataset.clip!) + 1
    thumb.setAttribute('aria-pressed', String(place > 0))
    thumb.querySelector('.kc-pick')!.textContent = place ? String(place) : ''
  }
  onPick()
}

/** Wählt die besten Clips der Woche aller Agents aus (ersetzt die bisherige Auswahl). */
export async function pickBestOfWeek() {
  const found: CatalogClip[] = []
  let next: string | null = null
  do {
    const page: CatalogPage = await api.get<CatalogPage>(`/api/kill-clips${query({ cursor: next })}`)
    found.push(...page.clips)
    next = page.nextCursor
    // Neueste zuerst: Ab dem ersten zu alten Clip kommt nichts mehr.
  } while (next && Date.now() - Date.parse(found[found.length - 1].startedAt) < WEEK_MS)
  const best = bestOfWeek(found)
  if (!best.length) return toast('In den letzten sieben Tagen gibt es keine Clips mit Kill.', 'error')
  picked.clear()
  for (const clip of best) picked.set(clip.id, clip)
  renderPicks()
}

export function countText(kills: number, deaths: number) {
  return [kills && `${kills} ${kills === 1 ? 'Kill' : 'Kills'}`, deaths && `${deaths} ${deaths === 1 ? 'Tod' : 'Tode'}`].filter(Boolean).join(', ')
}

function voteHtml(clip: CatalogClip, value: 1 | -1) {
  const on = clip.myVote === value
  const [name, label, count] = value === 1
    ? [on ? 'thumbLikeOn' : 'thumbLike', 'Gefällt mir', clip.likes] as const
    : [on ? 'thumbDislikeOn' : 'thumbDislike', 'Gefällt mir nicht', clip.dislikes] as const
  return `<button type="button" class="kc-vote" data-vote="${value}" aria-pressed="${on}" aria-label="${label}, ${count}" title="${label}">${icon(name)}<span>${count}</span></button>`
}

function votesHtml(clip: CatalogClip) {
  return voteHtml(clip, 1) + voteHtml(clip, -1)
}

function clipHtml(clip: CatalogClip) {
  const title = countText(clip.kills, clip.deaths) + (clip.parts > 1 ? ` · Teil ${clip.part} von ${clip.parts}` : '')
  const names = [clip.victims.length && clip.victims.join(', '), clip.killers.length && `Getötet von ${clip.killers.join(', ')}`].filter(Boolean).join(' · ')
  const tooltip = [names, clip.recording].filter(Boolean).join('\n')
  return `
    <article class="card kc-tile" data-clip="${escapeHtml(clip.id)}" title="${escapeHtml(tooltip)}">
      <button type="button" class="kc-thumb" ${picking ? 'data-pick aria-pressed="false"' : 'data-play'} aria-label="${escapeHtml(`${title} von ${clip.agentName} ${picking ? 'auswählen' : 'ansehen'}`)}">
        ${icon(clip.kills ? 'target' : 'dismiss')}
        ${picking ? '<span class="kc-pick"></span>' : `<span class="kc-thumb-play">${icon('play')}</span>`}
      </button>
      <div class="kc-tile-body">
        <span class="type-body-strong truncate">${escapeHtml(title)}</span>
        <span class="type-caption truncate">${escapeHtml(names) || '&nbsp;'}</span>
        <span class="type-caption muted truncate">${escapeHtml(`${clip.agentName} · ${formatDateTime(new Date(clip.startedAt))}`)}</span>
      </div>
      <div class="kc-tile-actions">
        ${picking ? `<fluent-button size="small" appearance="subtle" data-play>Ansehen</fluent-button>` : `<span class="kc-votes">${votesHtml(clip)}</span>`}
        <span class="spacer"></span>
        ${clip.link ? `<fluent-button size="small" appearance="subtle" icon-only data-link aria-label="In Discord öffnen" title="In Discord öffnen">${icon('open')}</fluent-button>` : ''}
      </div>
    </article>`
}

// ── Vorschaubilder ───────────────────────────────────────────────────

/** Geladene Bilder je Clip; `null` = es gibt keins. */
const images = new Map<string, string | null>()

function showImage(thumb: HTMLElement, src: string) {
  thumb.style.backgroundImage = `url("${src}")`
  thumb.classList.add('loaded')
}

// Nur laden, was zu sehen ist: Beim ersten Mal muss der Server das Bild erst erzeugen.
const observer = new IntersectionObserver((entries) => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue
    const thumb = entry.target as HTMLElement
    observer.unobserve(thumb)
    const id = thumb.closest<HTMLElement>('[data-clip]')!.dataset.clip!
    void api.image(`/api/kill-clips/${id}/thumbnail`).then((src) => {
      images.set(id, src)
      showImage(thumb, src)
    }, () => images.set(id, null))
  }
}, { rootMargin: '200px' })

function loadImages() {
  observer.disconnect()
  for (const tile of document.querySelectorAll<HTMLElement>('#kc-catalog-list [data-clip]')) {
    const thumb = tile.querySelector<HTMLElement>('.kc-thumb')!
    const known = images.get(tile.dataset.clip!)
    if (known) showImage(thumb, known)
    else if (known === undefined) observer.observe(thumb)
  }
}

// ── Vorschau: Maus auf der Kachel spielt den Clip ─────────────────────

const preview = document.createElement('video')
preview.className = 'kc-preview'
preview.muted = preview.loop = true
let hovered: HTMLElement | null = null

function hoverPreview(thumb: HTMLElement | null) {
  if (thumb === hovered) return
  hovered = thumb
  preview.remove()
  preview.removeAttribute('src')
  if (!thumb) return
  const id = thumb.closest<HTMLElement>('[data-clip]')!.dataset.clip!
  // Erst laden, wenn die Maus kurz stehen bleibt.
  window.setTimeout(async () => {
    if (hovered !== thumb) return
    thumb.classList.add('loading')
    // Ohne Vorschau bleibt das Standbild.
    const path = await api.download(`/api/kill-clips/${id}/stream`, `${id}.mp4`).catch(() => null)
    thumb.classList.remove('loading')
    if (!path || hovered !== thumb) return
    preview.src = convertFileSrc(path)
    thumb.prepend(preview)
    void preview.play().catch(() => {})
  }, 200)
}

// ── Likes ────────────────────────────────────────────────────────────

async function vote(clip: CatalogClip, value: 1 | -1, holder: HTMLElement) {
  const buttons = holder.querySelectorAll<HTMLButtonElement>('button')
  for (const button of buttons) button.disabled = true
  try {
    // Noch einmal auf dieselbe Stimme: zurücknehmen.
    const votes = await api.put<Pick<CatalogClip, 'likes' | 'dislikes' | 'myVote'>>(`/api/kill-clips/${clip.id}/vote`, { vote: clip.myVote === value ? 0 : value })
    Object.assign(clip, votes)
  } catch (error) {
    toast(errorText(error), 'error')
  }
  holder.innerHTML = votesHtml(clip)
  holder.querySelector<HTMLElement>(`[data-vote="${value}"]`)?.focus()
}

function renderFilter(page: CatalogPage) {
  const all = page.agents.reduce((sum, agent) => sum + agent.clips, 0)
  const own = page.agents.find((agent) => agent.id === page.ownAgentId)
  const options = [
    ...(page.ownAgentId ? [{ id: 'me', label: `Meine Clips (${own?.clips ?? 0})` }] : []),
    { id: 'all', label: `Alle Agents (${all})` },
    ...page.agents.filter((agent) => agent.id !== page.ownAgentId).map((agent) => ({ id: agent.id, label: `${agent.name} (${agent.clips})` })),
  ]
  const labels = JSON.stringify(options)
  if (labels !== shownOptions) {
    shownOptions = labels
    fillOptions('kc-catalog-options', options)
  }
  // Das Dropdown übernimmt neue Einträge erst danach; eine sofort gesetzte Auswahl ginge verloren.
  requestAnimationFrame(() => selectValue($<DropdownElement>('kc-catalog-filter'), filter))
}

function renderList(importing: boolean) {
  const empty = importing ? 'Ältere Clips werden gerade aus Discord geladen …' : 'Hier gibt es noch keine Clips.'
  const shown = picking ? clips.filter(pickable) : clips
  $('kc-catalog-list').innerHTML = shown.length ? shown.map(clipHtml).join('') : `<div class="card empty small">${empty}</div>`
  loadImages()
  if (picking) renderPicks()
  $('kc-catalog-importing').hidden = !importing || !shown.length
  $('kc-catalog-more').hidden = !cursor
}

async function load(more = false) {
  const request = ++revision
  window.clearTimeout(timer)
  const button = $<ButtonElement>('kc-catalog-more')
  button.disabled = true
  try {
    const page = await api.get<CatalogPage>(`/api/kill-clips${query({ agentId: filter === 'all' ? null : filter, cursor: more && cursor })}`)
    if (request !== revision) return
    clips = more ? [...clips, ...page.clips] : page.clips
    cursor = page.nextCursor
    // Anderes Konto angemeldet: dessen Auswahl beginnt leer.
    if (page.ownAgentId !== ownAgentId) picked.clear()
    ownAgentId = page.ownAgentId
    // Ohne eigene Agent-Akte gibt es keine eigenen Clips.
    if (filter === 'me' && !page.ownAgentId) {
      filter = 'all'
      return void load()
    }
    renderFilter(page)
    renderList(page.importing)
    if (page.importing && visible && !more) timer = window.setTimeout(() => void load(), IMPORT_CHECK_MS)
  } catch (error) {
    if (request !== revision) return
    if (more) toast(errorText(error), 'error')
    else $('kc-catalog-list').innerHTML = `<div class="card empty small">Katalog konnte nicht geladen werden: ${escapeHtml(errorText(error))}</div>`
  } finally {
    if (request === revision) button.disabled = false
  }
}

export function showCatalog(pick = false) {
  visible = true
  picking = pick
  filter ??= 'me'
  void load()
}

export function hideCatalog() {
  visible = false
  window.clearTimeout(timer)
}

export function initCatalog(pickChanged: () => void) {
  onPick = pickChanged
  $('kc-catalog-filter').addEventListener('change', () => {
    const next = $<DropdownElement>('kc-catalog-filter').value
    if (!next || next === filter) return
    filter = next
    void load()
  })
  $('kc-catalog-refresh').addEventListener('click', () => void load())
  $('kc-catalog-more').addEventListener('click', () => void load(true))
  $('kc-catalog-list').addEventListener('pointerover', (event) => hoverPreview((event.target as HTMLElement).closest('[data-pick]')))
  $('kc-catalog-list').addEventListener('pointerleave', () => hoverPreview(null))
  $('kc-catalog-list').addEventListener('click', (event) => {
    const target = event.target as HTMLElement
    const tile = target.closest<HTMLElement>('[data-clip]')
    const clip = clips.find((entry) => entry.id === tile?.dataset.clip)
    if (!clip) return
    const voted = target.closest<HTMLElement>('[data-vote]')
    if (voted) void vote(clip, voted.dataset.vote === '1' ? 1 : -1, voted.parentElement!)
    else if (target.closest('[data-link]')) void backend.killClipOpenLink(clip.link!).catch((e) => toast(errorText(e), 'error'))
    else if (target.closest('[data-pick]')) {
      if (!picked.delete(clip.id)) picked.set(clip.id, clip)
      renderPicks()
    } else if (target.closest('[data-play]')) {
      const title = `${clip.agentName} · ${countText(clip.kills, clip.deaths)}`
      void playClip({ id: clip.id, title, mimeType: 'video/mp4' }, `/api/kill-clips/${clip.id}/stream`)
    }
  })
}
