import { listen } from '@tauri-apps/api/event'
import { open } from '@tauri-apps/plugin-dialog'
import { api } from '../api'
import { backend, type Montage, type MontageRequest } from '../backend'
import { $, errorText, textOf, type ButtonElement, type DropdownElement, type ProgressElement, type ValueElement } from '../dom'
import { playFile } from '../ui/clip-player'
import { toast } from '../ui/toast'
import { countText, picked, pickedOthers, renderPicks, type CatalogClip } from './catalog'

// Montage: gewählte Kill-Clips, ein Lied und eine Länge – den Schnitt auf die Beats macht Rust.

const PARALLEL_DOWNLOADS = 4

let result: Montage | null = null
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
  $('kc-montage-play').hidden = $('kc-montage-reveal').hidden = running || !result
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
  return clips.flatMap((clip, i) => paths[i] ? [{ path: paths[i], kills: clip.kills, agent: clip.agentName, badge: clip.badge }] : [])
}

async function cut() {
  const song = textOf('kc-montage-song')
  if (!song) return toast('Wählen Sie zuerst ein Lied.', 'error')
  const chosen = [...picked.values()]
  const seconds = Number($<DropdownElement>('kc-montage-length').value ?? 30)
  const intro = ($('kc-montage-intro') as HTMLElement & { checked: boolean }).checked
  const names = pickedOthers()
  running = true
  result = null
  renderMontage()
  try {
    // Zuerst das Lied: Ein falscher Link fällt so sofort auf.
    status('Lied wird geladen …')
    const music = /^[a-z]:\\|^\\\\/i.test(song) ? song : (await backend.montageSong(song)).path
    const clips: MontageRequest['clips'] = await download(chosen)
    if (!clips.length) throw new Error('Keiner der Clips ließ sich laden.')
    status('Montage wird geschnitten …')
    result = await backend.montageCreate({ clips, music, seconds, intro, names })
    const missing = chosen.length - clips.length
    const unused = clips.length - result.used
    status([
      `Fertig: ${Math.round(result.seconds)} Sekunden mit ${countText(result.kills, 0)}.`,
      missing && `${missing} ${missing === 1 ? 'Clip ließ' : 'Clips ließen'} sich nicht laden.`,
      unused && `${unused} ${unused === 1 ? 'Clip hatte' : 'Clips hatten'} keinen Platz mehr – wählen Sie eine längere Montage.`,
      !unused && result.seconds - (intro ? 6 : 0) < seconds - 5 && 'Für die volle Länge braucht es mehr Clips.',
    ].filter(Boolean).join(' '))
  } catch (error) {
    status(errorText(error))
    toast(errorText(error), 'error')
  } finally {
    running = false
    renderMontage()
  }
}

export function initMontage() {
  $('kc-montage-clear').addEventListener('click', () => {
    picked.clear()
    renderPicks()
  })
  $('kc-montage-file').addEventListener('click', async () => {
    const path = await open({ multiple: false, directory: false, filters: [{ name: 'Musik', extensions: ['mp3', 'm4a', 'wav', 'flac', 'ogg', 'opus', 'aac'] }] })
    if (typeof path === 'string') $<ValueElement>('kc-montage-song').value = path
  })
  $('kc-montage-cut').addEventListener('click', () => void cut())
  $('kc-montage-play').addEventListener('click', () => void playFile('Montage', result!.path))
  $('kc-montage-reveal').addEventListener('click', () => void backend.killClipReveal(result!.path).catch((e) => toast(errorText(e), 'error')))
  void listen<{ done: number; total: number }>('montage-progress', ({ payload }) =>
    status(`Montage wird geschnitten … ${payload.done} von ${payload.total}`, (payload.done / payload.total) * 100))
  renderMontage()
}
