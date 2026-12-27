import { mkdir, readFile, rename, rm } from 'node:fs/promises'
import path from 'node:path'
import { killClipVideoUrl } from '@/lib/kill-clips/kill-clips-server'
import { runMediaTool } from '@/lib/media/clip-transcode'
import { uploadDir } from '@/lib/media/uploads'

/** So lange nach Clip-Beginn fällt der erste Kill (Standard: 3 Sekunden Vorlauf). */
const KILL_AT_SECONDS = 3
const PARALLEL = 2
const TIMEOUT_MS = 30_000
const RETRY_AFTER_MS = 10 * 60_000

export function thumbnailArgs(input: string, output: string, seconds: number) {
  return [
    '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
    // Das Video kommt von außen: nur als MP4 lesen, nie als Playliste, die andere Adressen lädt.
    '-protocol_whitelist', 'file,https,tls,tcp', '-f', 'mov', '-threads', '1',
    '-ss', String(seconds), '-i', input,
    '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '5', '-f', 'mjpeg', output,
  ]
}

const pending = new Map<string, Promise<Buffer | null>>()
const failedAt = new Map<string, number>()
const waiting: (() => void)[] = []
let running = 0

/** Höchstens zwei ffmpeg gleichzeitig: Eine Katalogseite fragt 30 Bilder auf einmal an. */
async function limited<T>(job: () => Promise<T>) {
  if (running >= PARALLEL) await new Promise<void>((resolve) => waiting.push(resolve))
  else running++
  try {
    return await job()
  } finally {
    // Der Platz geht direkt an den Nächsten über.
    const next = waiting.shift()
    if (next) next()
    else running--
  }
}

async function create(clip: Parameters<typeof killClipVideoUrl>[0], file: string) {
  const url = await killClipVideoUrl(clip)
  if (!url) return null
  await mkdir(path.dirname(file), { recursive: true })
  const partial = `${file}.part`
  try {
    // Kürzere Clips haben an der Stelle kein Bild mehr, dann das erste nehmen.
    for (const seconds of [KILL_AT_SECONDS, 0]) {
      const run = runMediaTool(process.env.FFMPEG_PATH?.trim() || 'ffmpeg', thumbnailArgs(url, partial, seconds), TIMEOUT_MS)
      // Je nach Version meldet ffmpeg ein fehlendes Bild als Fehler; dann zählt der zweite Versuch.
      await (seconds ? run.catch(() => undefined) : run)
      const image = await readFile(partial).catch(() => null)
      if (image?.length) {
        await rename(partial, file)
        return image
      }
    }
    return null
  } finally {
    await rm(partial, { force: true })
  }
}

/** Wird beim ersten Ansehen aus dem Video erzeugt und danach aufgehoben. `null`, wenn es keins gibt. */
export async function killClipThumbnail(clip: Parameters<typeof killClipVideoUrl>[0]): Promise<Buffer | null> {
  const file = path.join(/*turbopackIgnore: true*/ uploadDir(), 'kill-clip-bilder', `${clip.id}.jpg`)
  const existing = await readFile(file).catch(() => null)
  if (existing) return existing
  if (Date.now() - (failedAt.get(clip.id) ?? 0) < RETRY_AFTER_MS) return null
  let job = pending.get(clip.id)
  if (!job) {
    job = limited(() => create(clip, file))
      .catch((cause) => {
        // Ohne Adresse protokollieren: Sie ist signiert.
        console.error(`[KillClips] Vorschaubild ${clip.id}:`, cause instanceof Error ? cause.name : 'Fehler')
        return null
      })
      .then((image) => {
        if (image) failedAt.delete(clip.id)
        else failedAt.set(clip.id, Date.now())
        return image
      })
      .finally(() => pending.delete(clip.id))
    pending.set(clip.id, job)
  }
  return job
}
