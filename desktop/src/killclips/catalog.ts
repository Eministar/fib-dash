import { api, query } from '../api'
import { backend } from '../backend'
import { $, errorText, escapeHtml, fillOptions, selectValue, type ButtonElement, type DropdownElement } from '../dom'
import { formatDateTime } from '../format'
import { icon } from '../icons'
import { playClip } from '../ui/clip-player'
import { toast } from '../ui/toast'

// Katalog: alle Kill-Clips aller Agents, auch die von vor dem Katalog (die sucht das
// Dashboard einmalig aus den Clips-Kanälen zusammen).

interface CatalogClip {
  id: string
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

export function countText(kills: number, deaths: number) {
  return [kills && `${kills} ${kills === 1 ? 'Kill' : 'Kills'}`, deaths && `${deaths} ${deaths === 1 ? 'Tod' : 'Tode'}`].filter(Boolean).join(', ')
}

function clipHtml(clip: CatalogClip, index: number) {
  const names = [clip.victims.length && `Getötet: ${clip.victims.join(', ')}`, clip.killers.length && `Getötet von: ${clip.killers.join(', ')}`]
  const facts = [clip.agentName, formatDateTime(new Date(clip.startedAt)), clip.parts > 1 && `Teil ${clip.part} von ${clip.parts}`, clip.recording]
  const line = (parts: unknown[]) => escapeHtml(parts.filter(Boolean).join(' · '))
  return `
    <div class="kc-event ${clip.kills ? 'kill' : 'death'}">
      <span class="kc-event-icon">${icon(clip.kills ? 'target' : 'dismiss')}</span>
      <span class="kc-event-text">
        <span class="truncate">${line([countText(clip.kills, clip.deaths), ...names])}</span>
        <span class="type-caption muted truncate">${line(facts)}</span>
      </span>
      <span class="row-actions">
        <fluent-button size="small" data-play="${index}">${icon('play').replace('<i ', '<i slot="start" ')}Ansehen</fluent-button>
        ${clip.link ? `<fluent-button size="small" appearance="subtle" data-link="${index}">In Discord öffnen</fluent-button>` : ''}
      </span>
    </div>`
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
  $('kc-catalog-list').innerHTML = clips.length ? clips.map(clipHtml).join('') : `<div class="empty small">${empty}</div>`
  $('kc-catalog-importing').hidden = !importing || !clips.length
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
    else $('kc-catalog-list').innerHTML = `<div class="empty small">Katalog konnte nicht geladen werden: ${escapeHtml(errorText(error))}</div>`
  } finally {
    if (request === revision) button.disabled = false
  }
}

export function showCatalog() {
  visible = true
  filter ??= 'me'
  void load()
}

export function hideCatalog() {
  visible = false
  window.clearTimeout(timer)
}

export function initCatalog() {
  $('kc-catalog-filter').addEventListener('change', () => {
    const next = $<DropdownElement>('kc-catalog-filter').value
    if (!next || next === filter) return
    filter = next
    void load()
  })
  $('kc-catalog-refresh').addEventListener('click', () => void load())
  $('kc-catalog-more').addEventListener('click', () => void load(true))
  $('kc-catalog-list').addEventListener('click', (event) => {
    const target = event.target as HTMLElement
    const play = target.closest<HTMLElement>('[data-play]')
    const link = target.closest<HTMLElement>('[data-link]')
    if (play) {
      const clip = clips[Number(play.dataset.play)]
      const title = `${clip.agentName} · ${countText(clip.kills, clip.deaths)}`
      void playClip({ id: clip.id, title, mimeType: 'video/mp4' }, `/api/kill-clips/${clip.id}/stream`)
    }
    if (link) void backend.killClipOpenLink(clips[Number(link.dataset.link)].link!).catch((e) => toast(errorText(e), 'error'))
  })
}
