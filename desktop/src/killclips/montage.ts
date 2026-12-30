import { listen } from '@tauri-apps/api/event'
import { open } from '@tauri-apps/plugin-dialog'
import { api } from '../api'
import { backend, type MontageRequest } from '../backend'
import { $, errorText, escapeHtml, textOf, type ButtonElement, type ProgressElement, type ValueElement } from '../dom'
import { formatBytes, formatDateTime, formatDuration } from '../format'
import { icon } from '../icons'
import { playFile } from '../ui/clip-player'
import { toast } from '../ui/toast'
import { countText, pickBestOfWeek, picked, pickedOthers, renderPicks, type CatalogClip } from './catalog'

// Montage: gewählte Kill-Clips, ein Lied – Länge und Schnitt auf die Beats macht Rust.

const PARALLEL_DOWNLOADS = 4

let running = false

function status(text: string, progress?: number) {
  $('kc-montage-result').hidden = false
  $('kc-montage-status').textContent = text
  $<ProgressElement>('kc-montage-progress').value = progress
}

export function renderMontage() {
  const clips = [...picked.values()]
  const kills = clips.reduce((sum, clip) => sum + clip.kills, 0)
  $('kc-montage-count').textContent = clips.length
    ? `${clips.length} ${clips.length === 1 ? 'Clip' : 'Clips'} · ${countText(kills, 0)}`
    : 'Klicken Sie oben die Clips an, die hinein sollen'
  $('kc-montage-clear').hidden = !clips.length
  $<ButtonElement>('kc-montage-cut').disabled = running || !clips.length
  $('kc-montage-progress').hidden = !running
}

/** Die fertigen Montagen liegen als Dateien auf dem PC, darum sind sie auch nach einem Neustart da. */
export async function showMontages(visible: boolean) {
  const fold = $('kc-montages')
  if (!visible) return void (fold.hidden = true)
  const montages = await backend.montageList().catch(() => [])
  $('kc-montages-title').textContent = `Fertige Montagen (${montages.length})`
  $('kc-montages-list').innerHTML = montages.map((montage) => `
    <div class="setting-row" data-path="${escapeHtml(montage.path)}">
      <span class="setting-icon">${icon('filmstrip')}</span>
      <div class="setting-text">
        <span>${escapeHtml(formatDateTime(new Date(montage.savedAt)))}</span>
        <span class="type-caption muted">${formatDuration(montage.durationSeconds)} · ${formatBytes(montage.sizeBytes)}</span>
      </div>
      <fluent-button data-play>Ansehen</fluent-button>
      <fluent-button data-reveal appearance="subtle">Im Ordner zeigen</fluent-button>
    </div>`).join('')
  // Der Tab kann inzwischen gewechselt haben.
  fold.hidden = !montages.length || $('kc-panel-montage').hidden
}

async function download(clips: CatalogClip[]) {
  const paths: (string | null)[] = clips.map(() => null)
  let next = 0
  let done = 0
  await Promise.all(Array.from({ length: PARALLEL_DOWNLOADS }, async () => {
    while (next < clips.length) {
      const i = next++
      paths[i] = await api.download(`/api/kill-clips/${clips[i].id}/stream`, `${clips[i].id}.mp4`).catch(() => null)
      status(`Clips werden geladen … ${++done} von ${clips.length}`, (done / clips.length) * 100)
    }
  }))
  return clips.flatMap((clip, i) => paths[i] ? [{ path: paths[i], kills: clip.kills, agent: clip.agentName, badge: clip.badge, startedAt: Date.parse(clip.startedAt) }] : [])
}

async function cut() {
  const song = textOf('kc-montage-song')
  if (!song) return toast('Wählen Sie zuerst ein Lied.', 'error')
  const chosen = [...picked.values()]
  const isOn = (id: string) => ($(id) as HTMLElement & { checked: boolean }).checked
  const intro = isOn('kc-montage-intro')
  const bodycam = isOn('kc-montage-bodycam')
  const names = pickedOthers()
  running = true
  renderMontage()
  try {
    // Zuerst das Lied: Ein falscher Link fällt so sofort auf.
    status('Lied wird geladen …')
    const music = /^[a-z]:\\|^\\\\/i.test(song) ? song : (await backend.montageSong(song)).path
    const clips: MontageRequest['clips'] = await download(chosen)
    if (!clips.length) throw new Error('Keiner der Clips ließ sich laden.')
    status('Montage wird geschnitten …')
    const result = await backend.montageCreate({ clips, music, intro, names, bodycam })
    const missing = chosen.length - clips.length
    const { unclear } = result
    const unused = clips.length - result.used - unclear
    status([
      `Fertig: ${Math.round(result.seconds)} Sekunden mit ${countText(result.kills, 0)}.`,
      missing && `${missing} ${missing === 1 ? 'Clip ließ' : 'Clips ließen'} sich nicht laden.`,
      unclear && `In ${unclear === 1 ? 'einem Clip' : `${unclear} Clips`} ist der Kill nicht zu sehen, ${unclear === 1 ? 'er fehlt' : 'sie fehlen'}.`,
      unused > 0 && `${unused} ${unused === 1 ? 'Clip hatte' : 'Clips hatten'} keinen Platz mehr, das Lied ist zu kurz.`,
    ].filter(Boolean).join(' '))
    await showMontages(true)
    // Die neue steht ganz oben.
    ;($('kc-montages') as HTMLDetailsElement).open = true
    $('kc-montages').scrollIntoView({ block: 'center' })
  } catch (error) {
    status(errorText(error))
    toast(errorText(error), 'error')
  } finally {
    running = false
    renderMontage()
  }
}

export function initMontage() {
  $('kc-montage-best').addEventListener('click', async () => {
    const button = $<ButtonElement>('kc-montage-best')
    button.disabled = true
    await pickBestOfWeek().catch((error) => toast(errorText(error), 'error'))
    button.disabled = false
  })
  $('kc-montage-clear').addEventListener('click', () => {
    picked.clear()
    renderPicks()
  })
  $('kc-montage-file').addEventListener('click', async () => {
    const path = await open({ multiple: false, directory: false, filters: [{ name: 'Musik', extensions: ['mp3', 'm4a', 'wav', 'flac', 'ogg', 'opus', 'aac'] }] })
    if (typeof path === 'string') $<ValueElement>('kc-montage-song').value = path
  })
  $('kc-montage-cut').addEventListener('click', () => void cut())
  $('kc-montages-list').addEventListener('click', (event) => {
    const target = event.target as HTMLElement
    const path = target.closest<HTMLElement>('[data-path]')?.dataset.path
    if (!path) return
    if (target.closest('[data-play]')) void playFile('Montage', path)
    else if (target.closest('[data-reveal]')) void backend.killClipReveal(path).catch((e) => toast(errorText(e), 'error'))
  })
  void listen<{ done: number; total: number }>('montage-progress', ({ payload }) =>
    status(`Montage wird geschnitten … ${payload.done} von ${payload.total}`, (payload.done / payload.total) * 100))
  renderMontage()
}
