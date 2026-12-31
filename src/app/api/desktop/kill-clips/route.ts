import { readFile, unlink } from 'node:fs/promises'
import { z } from 'zod'
import { getCurrentAuth } from '@/lib/auth'
import { error as badRequest, success, unauthorized } from '@/lib/api-response'
import { displayBadgeNumber } from '@/lib/agents/badge-number'
import { DiscordApiError, postDiscordFile } from '@/lib/discord/discord-integration'
import { killClipMessage, recordingLabel } from '@/lib/discord/kill-clip-message'
import { routeError } from '@/lib/investigations/investigations-server'
import { killClipDestination, ownAgent } from '@/lib/kill-clips/kill-clips-server'
import { consumeUploadSession, UploadSessionError } from '@/lib/media/upload-sessions'
import { prisma } from '@/lib/prisma'

export const dynamic = 'force-dynamic'

const NO_CHANNEL = 'Für Sie wurde noch kein Clips-Kanal eingerichtet. Ein Admin kann ihn im Dashboard unter Discord anlegen, oder Sie tragen einen eigenen Webhook ein.'

/**
 * Wohin die Kill-Clips der Desktop-App gehen und welche Dateigröße Discord dort
 * annimmt (die App rendert passend darunter). `channel` trägt auch bei einem Webhook
 * dessen Namen: Ältere App-Versionen laden ohne `channel` nichts hoch.
 */
export async function GET() {
  try {
    const auth = await getCurrentAuth()
    if (!auth) return unauthorized()
    const agent = await ownAgent(auth.user)
    if (!agent) return success({ channel: null, webhook: false, limitBytes: 0, reason: 'Ihr Konto ist mit keinem Agent verknüpft.' })
    const destination = await killClipDestination(agent.id)
    return success({
      channel: destination ? { name: destination.name } : null,
      webhook: !!destination && 'webhookUrl' in destination.post,
      limitBytes: destination?.limitBytes ?? 0,
      reason: destination ? null : NO_CHANNEL,
    })
  } catch (cause) {
    return routeError(cause)
  }
}

const names = z.array(z.string().trim().min(1).max(120)).max(100).default([])

const bodySchema = z.object({
  uploadId: z.string().trim().min(1).max(64),
  /** Zeitpunkt des ersten und letzten Kills (ISO). */
  startedAt: z.string().datetime(),
  endedAt: z.string().datetime().optional(),
  kills: z.number().int().min(0).max(500),
  /** Eigene Tode im Video; ältere App-Versionen schicken das nicht mit. */
  deaths: z.number().int().min(0).max(500).default(0),
  /** Namen aus dem Kill-Feed: wen es erwischt hat und wer einen selbst erwischt hat. */
  victims: names,
  killers: names,
  /** Teil x von y, wenn eine Serie auf mehrere Videos verteilt werden musste. */
  part: z.number().int().min(1).max(50).default(1),
  parts: z.number().int().min(1).max(50).default(1),
  /** Womit aufgenommen wurde; ältere App-Versionen schicken das nicht mit. */
  recording: z
    .object({
      program: z.string().trim().min(1).max(40),
      encoder: z.string().trim().min(1).max(40).optional(),
      codec: z.string().trim().min(1).max(20).optional(),
    })
    .optional(),
}).refine((body) => body.kills + body.deaths > 0, 'weder Kill noch Tod im Video')

/** Übernimmt einen fertigen Upload, postet ihn in Discord und trägt ihn in den Katalog ein. */
export async function POST(request: Request) {
  let viaWebhook = false
  try {
    const auth = await getCurrentAuth()
    if (!auth) return unauthorized()
    const parsed = bodySchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      console.error('[KillClips] Ungültige Angaben:', parsed.error.issues)
      const details = parsed.error.issues.map((issue) => `${issue.path.join('.') || 'Clip'}: ${issue.message}`).join(', ')
      return badRequest(`Ungültige Angaben zum Kill-Clip (${details})`)
    }
    const meta = parsed.data

    const agent = await ownAgent(auth.user)
    if (!agent) return badRequest('Ihr Konto ist mit keinem Agent verknüpft.')
    const destination = await killClipDestination(agent.id)
    if (!destination) return badRequest(NO_CHANNEL)
    const webhookUrl = 'webhookUrl' in destination.post ? destination.post.webhookUrl : null
    viaWebhook = !!webhookUrl

    const startedAt = new Date(meta.startedAt)
    const endedAt = new Date(meta.endedAt ?? meta.startedAt)
    let message: { id: string; channel_id: string } | null = null
    await consumeUploadSession(meta.uploadId, auth.user.id, 'CLIP', async (source, extension) => {
      const stamp = startedAt.toISOString().slice(0, 19).replace(/[:T]/g, '-')
      const name = `${meta.kills ? 'kill' : 'tod'}-clip-${stamp}${meta.parts > 1 ? `-teil${meta.part}` : ''}${extension}`
      const payload = killClipMessage({
        ...meta,
        agentName: `${agent.firstName} ${agent.lastName}`,
        badge: displayBadgeNumber(agent.badgeNumber),
        startedAt,
        endedAt,
      }, name)
      message = await postDiscordFile(destination.post, payload, { data: await readFile(source), name, type: 'video/mp4' })
      // Die Datei liegt jetzt in Discord – auf dem Server bleibt nichts zurück.
      await unlink(source).catch(() => {})
      return 'discord'
    })
    const { id: messageId, channel_id: channelId } = message!
    const link = `https://discord.com/channels/${destination.guildId ?? '@me'}/${channelId}/${messageId}`

    // Der Clip ist schon veröffentlicht: Scheitert nur der Katalog, darf die App nicht noch einmal posten.
    await prisma.killClip.create({
      data: {
        agentId: agent.id,
        startedAt,
        endedAt,
        kills: meta.kills,
        deaths: meta.deaths,
        victims: meta.victims,
        killers: meta.killers,
        part: meta.part,
        parts: meta.parts,
        recording: recordingLabel(meta.recording) || null,
        channelId,
        messageId,
        link,
        webhookUrl,
      },
    }).catch((cause) => console.error('[KillClips] Katalogeintrag fehlgeschlagen:', cause))
    return success({ link, channel: destination.name })
  } catch (cause) {
    if (cause instanceof UploadSessionError) return badRequest(cause.message)
    if (cause instanceof DiscordApiError) {
      if (cause.status === 413) return badRequest('Discord hat die Datei als zu groß abgelehnt.')
      if (viaWebhook && [401, 403, 404].includes(cause.status)) return badRequest('Ihr Webhook funktioniert nicht mehr. Bitte tragen Sie ihn neu ein oder wechseln Sie zum Clips-Kanal.')
      if (viaWebhook && cause.status === 400) return badRequest('Der Webhook nimmt den Clip nicht an. Er muss zu einem normalen Textkanal gehören.')
      if (cause.status === 403) return badRequest('Der Bot darf in Ihrem Clips-Kanal keine Dateien posten.')
    }
    return routeError(cause)
  }
}
