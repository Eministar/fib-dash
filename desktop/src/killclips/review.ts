import { convertFileSrc } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { backend, type PendingClip } from '../backend'
import { $, errorText, escapeHtml, showMessage, type ButtonElement } from '../dom'
import { formatClock, formatDateTime } from '../format'
import { toast } from '../ui/toast'
import { videoErrorText } from '../ui/video-loading'
import { countText } from './catalog'

// Vorschau: fertige Clips ansehen, kürzen, hochladen oder verwerfen.

type DialogElement = HTMLElement & { show(): void; hide(): void }

const MIN_RANGE = 1
/** So nah am Rand gilt der Clip als ungekürzt. */
const TOLERANCE = 0.15

let clips: PendingClip[] = []
let current: PendingClip | null = null
let busy = false
let confirmDiscard = false
const range = { duration: 0, start: 0, end: 0 }

const video = () => $<HTMLVideoElement>('kc-review-video')

function titleOf(clip: PendingClip) {
  return countText(clip.kills, clip.deaths) + (clip.parts > 1 ? ` · Teil ${clip.part} von ${clip.parts}` : '')
}

function renderList() {
  $('kc-review').hidden = !clips.length
  $('kc-review-list').innerHTML = clips
    .map((clip, index) => `
      <div class="setting-row">
        <div class="setting-text">
          <span class="truncate">${escapeHtml([titleOf(clip), ...clip.victims].join(' · '))}</span>
          <span class="type-caption muted">${escapeHtml(formatDateTime(new Date(clip.startedAt)))}</span>
        </div>
        <fluent-button class="setting-control" data-review="${index}">Ansehen …</fluent-button>
      </div>`)
    .join('')
}

export async function refreshReview() {
  try {
    clips = await backend.killClipReviewList()
    renderList()
  } catch (error) {
    toast(errorText(error), 'error')
  }
}

function renderRange() {
  const { duration, start, end } = range
  const percent = (seconds: number) => (duration ? `${(seconds / duration) * 100}%` : '0%')
  Object.assign($('kc-review-range').style, { left: percent(start), width: percent(end - start) })
  $('kc-review-shade-left').style.width = percent(start)
  $('kc-review-shade-right').style.width = percent(duration - end)
  for (const [id, value] of [['kc-review-start', start], ['kc-review-end', end]] as const) {
    const handle = $(id)
    handle.style.left = percent(value)
    handle.setAttribute('aria-valuemax', String(duration))
    handle.setAttribute('aria-valuenow', String(value))
    handle.setAttribute('aria-valuetext', formatClock(value))
  }
  $('kc-review-playhead').style.left = percent(video().currentTime)
  $('kc-review-time').textContent = `${formatClock(start)} – ${formatClock(end)} (${formatClock(end - start)})`
}

function setBusy(next: boolean) {
  busy = next
  for (const id of ['kc-review-upload', 'kc-review-discard']) $<ButtonElement>(id).disabled = next
  $('kc-review-upload').textContent = next ? 'Lädt hoch …' : 'Hochladen'
}

function setConfirm(next: boolean) {
  confirmDiscard = next
  $('kc-review-discard').textContent = next ? 'Wirklich löschen?' : 'Verwerfen'
}

function openClip(clip: PendingClip) {
  if (!busy) {
    current = clip
    Object.assign(range, { duration: 0, start: 0, end: 0 })
    showMessage('kc-review-error', null)
    setConfirm(false)
    $('kc-review-title').textContent = titleOf(clip)
    video().src = convertFileSrc(clip.path)
    renderRange()
  }
  // Läuft noch ein Upload, zeigt der Dialog weiter diesen Clip.
  $<DialogElement>('kc-review-dialog').show()
}

function closeVideo() {
  // Sonst hält das Fenster die Datei offen und Windows kann sie nicht löschen.
  video().removeAttribute('src')
  video().load()
}

async function finish(action: (clip: PendingClip) => Promise<void>) {
  const clip = current
  if (!clip || busy) return
  setBusy(true)
  showMessage('kc-review-error', null)
  try {
    await action(clip)
    current = null
    $<DialogElement>('kc-review-dialog').hide()
  } catch (error) {
    showMessage('kc-review-error', errorText(error))
    toast(errorText(error), 'error')
  } finally {
    setBusy(false)
    void refreshReview()
  }
}

function move(which: 'start' | 'end', seconds: number) {
  if (!range.duration || busy) return
  if (which === 'start') range.start = Math.max(0, Math.min(seconds, range.end - MIN_RANGE))
  else range.end = Math.min(range.duration, Math.max(seconds, range.start + MIN_RANGE))
  video().pause()
  video().currentTime = range[which]
  renderRange()
}

function bindTrim() {
  const track = $('kc-review-track')
  const secondsAt = (clientX: number) => {
    const rect = track.getBoundingClientRect()
    return Math.min(Math.max((clientX - rect.left) / rect.width, 0), 1) * range.duration
  }
  for (const which of ['start', 'end'] as const) {
    const handle = $(`kc-review-${which}`)
    handle.addEventListener('pointerdown', (event) => handle.setPointerCapture(event.pointerId))
    handle.addEventListener('pointermove', (event) => {
      if (handle.hasPointerCapture(event.pointerId)) move(which, secondsAt(event.clientX))
    })
    handle.addEventListener('keydown', (event) => {
      const step = event.shiftKey ? 1 : 0.1
      if (event.key === 'ArrowLeft') move(which, range[which] - step)
      else if (event.key === 'ArrowRight') move(which, range[which] + step)
      else return
      event.preventDefault()
    })
  }
  track.addEventListener('pointerdown', (event) => {
    if (!(event.target as HTMLElement).classList.contains('trim-handle')) video().currentTime = secondsAt(event.clientX)
  })
  const v = video()
  v.addEventListener('loadedmetadata', () => {
    if (!Number.isFinite(v.duration)) return
    Object.assign(range, { duration: v.duration, start: 0, end: v.duration })
    renderRange()
  })
  v.addEventListener('timeupdate', () => {
    if (!v.paused && range.end < range.duration - TOLERANCE && v.currentTime >= range.end) v.pause()
    renderRange()
  })
  v.addEventListener('play', () => {
    if (v.currentTime < range.start || v.currentTime >= range.end - 0.05) v.currentTime = range.start
  })
  v.addEventListener('error', () => {
    if (v.error && v.getAttribute('src')) showMessage('kc-review-error', `Vorschau nicht möglich: ${videoErrorText(v.error)}`)
  })
}

export function initReview() {
  bindTrim()
  $('kc-review-list').addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>('[data-review]')
    if (button) openClip(clips[Number(button.dataset.review)])
  })
  $('kc-review-upload').addEventListener('click', () => {
    const { duration, start, end } = range
    const trimmed = duration > 0 && (start > TOLERANCE || end < duration - TOLERANCE)
    void finish((clip) => backend.killClipReviewRelease(clip.path, trimmed ? start : null, trimmed ? end : null))
  })
  $('kc-review-discard').addEventListener('click', () => {
    if (!confirmDiscard) return setConfirm(true)
    closeVideo()
    void finish((clip) => backend.killClipReviewDiscard(clip.path))
  })
  $('kc-review-dialog').addEventListener('toggle', (event) => {
    if ((event as unknown as CustomEvent<{ newState: string }>).detail?.newState !== 'closed') return
    video().pause()
    if (!busy) closeVideo()
  })
  void listen('killclip-review', () => void refreshReview())
}
