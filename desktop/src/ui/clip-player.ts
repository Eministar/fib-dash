import { convertFileSrc } from '@tauri-apps/api/core'
import { api } from '../api'
import { $, errorText } from '../dom'

/** Was der Player von einem Clip braucht – aus Ermittlungsakte oder Agent-Akte. */
export interface PlayableClip {
  id: string
  title: string
  mimeType: string
}

/**
 * Spielt einen Clip im gemeinsamen Dialog ab. Das Fenster hat keinen Token,
 * darum lädt Rust die Datei in den Cache und das Video spielt sie lokal.
 */
export function playClip(clip: PlayableClip, streamPath = `/api/investigations/clips/${clip.id}/stream`) {
  const ext = clip.mimeType.includes('webm') ? 'webm' : 'mp4'
  return playFile(clip.title, api.download(streamPath, `${clip.id}.${ext}`))
}

/** Spielt eine Datei auf diesem PC im gemeinsamen Dialog ab. */
export async function playFile(title: string, file: string | Promise<string>) {
  const dialog = $('player-dialog') as HTMLElement & { show(): void; hide(): void }
  const video = $('player-dialog-video') as HTMLVideoElement
  $('player-dialog-title').textContent = title
  $('player-dialog-status').textContent = 'Clip wird geladen …'
  $('player-dialog-status').hidden = false
  video.hidden = true
  dialog.show()
  try {
    video.src = convertFileSrc(await file)
    video.hidden = false
    $('player-dialog-status').hidden = true
    void video.play()
  } catch (error) {
    $('player-dialog-status').textContent = `Clip konnte nicht geladen werden: ${errorText(error)}`
  }
}
