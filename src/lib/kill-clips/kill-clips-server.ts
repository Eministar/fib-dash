import type { CurrentUser } from '@/lib/auth'
import {
  DiscordApiError,
  discordFetch,
  findAgentClipChannel,
  getDiscordBotUserId,
  getMainGuildId,
  guildUploadLimitBytes,
  listAgentClipChannels,
} from '@/lib/discord/discord-integration'
import { messageVideoUrl, parseKillClipText } from '@/lib/discord/kill-clip-message'
import { countVotes, type ClipVotes } from '@/lib/kill-clips/kill-clip-stats'
import { hasPermission } from '@/lib/permissions'
import { prisma } from '@/lib/prisma'

/** Ohne Server-Boost; für Webhooks auf fremden Servern kennen wir die Stufe nicht. */
const DEFAULT_LIMIT_BYTES = 10 * 1024 * 1024
const IMPORTED_KEY = 'killClipsImportedChannels'

export async function ownAgent(user: CurrentUser) {
  return prisma.agent.findFirst({
    where: {
      status: { not: 'TERMINATED' },
      OR: [{ userId: user.id }, ...(user.discordId ? [{ discordId: user.discordId }] : [])],
    },
    select: { id: true, firstName: true, lastName: true, badgeNumber: true },
  })
}

/** Die Clips-Kanäle sind für alle Agents lesbar, der Katalog darum auch. */
export async function canViewKillClips(user: CurrentUser) {
  return hasPermission(user, 'dashboard:view') || !!(await ownAgent(user))
}

export type KillClipDestination = {
  name: string
  limitBytes: number
  guildId: string | null
  post: { channelId: string } | { webhookUrl: string }
}

/** Eigener Webhook, falls eingetragen, sonst der Clips-Channel. */
export async function killClipDestination(agentId: string): Promise<KillClipDestination | null> {
  const own = await prisma.killClipTarget.findUnique({ where: { agentId } })
  if (own) {
    const limitBytes = own.guildId && own.guildId === (await getMainGuildId()) ? await guildUploadLimitBytes() : DEFAULT_LIMIT_BYTES
    return { name: own.name, limitBytes, guildId: own.guildId, post: { webhookUrl: own.url } }
  }
  const channel = await findAgentClipChannel(agentId)
  if (!channel) return null
  return { name: channel.name, limitBytes: await guildUploadLimitBytes(), guildId: channel.guildId, post: { channelId: channel.id } }
}

/** Fragt den Webhook bei Discord ab; `null`, wenn es ihn nicht (mehr) gibt. */
export async function readWebhook(url: string) {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) })
  if (res.status === 401 || res.status === 404) return null
  if (!res.ok) throw new Error(`Discord antwortet gerade nicht (HTTP ${res.status}).`)
  return res.json() as Promise<{ name?: string | null; guild_id?: string | null }>
}

/** Frische Video-Adresse: Discords Links laufen nach etwa einem Tag ab. */
export async function killClipVideoUrl(clip: { id: string; channelId: string; messageId: string; webhookUrl: string | null }) {
  try {
    let message: Parameters<typeof messageVideoUrl>[0]
    if (clip.webhookUrl) {
      const res = await fetch(`${clip.webhookUrl}/messages/${clip.messageId}`, { signal: AbortSignal.timeout(15_000) })
      if (!res.ok) throw new DiscordApiError(res.status, undefined, 'Webhook-Nachricht nicht lesbar')
      message = await res.json()
    } else {
      message = await discordFetch(`/channels/${clip.channelId}/messages/${clip.messageId}`)
    }
    return messageVideoUrl(message)
  } catch (cause) {
    if (!(cause instanceof DiscordApiError) || cause.status !== 404) throw cause
    await prisma.killClip.update({ where: { id: clip.id }, data: { available: false } })
    return null
  }
}

/** Clip aus dem Katalog mit allem, was zum Lesen der Discord-Nachricht nötig ist. */
export function findCatalogClip(id: string) {
  return prisma.killClip.findFirst({
    where: { id, available: true, agent: { status: { not: 'TERMINATED' } } },
    select: { id: true, channelId: true, messageId: true, webhookUrl: true },
  })
}

export async function clipVotes(clipIds: string[], userId: string) {
  const votes = await prisma.killClipVote.findMany({ where: { clipId: { in: clipIds } }, select: { clipId: true, userId: true, value: true } })
  const counted = countVotes(votes, userId)
  return (clipId: string): ClipVotes => counted.get(clipId) ?? { likes: 0, dislikes: 0, myVote: 0 }
}

type ChannelMessage = { id: string; content?: string; author?: { id: string } }

async function importChannel(channel: { id: string; guildId: string; agentId: string }, botId: string) {
  if (!(await prisma.agent.findUnique({ where: { id: channel.agentId }, select: { id: true } }))) return
  let before = ''
  for (;;) {
    const page = await discordFetch<ChannelMessage[]>(`/channels/${channel.id}/messages?limit=100${before ? `&before=${before}` : ''}`)
    const clips = page.flatMap((message) => {
      // Nur Nachrichten des Bots: Sonst könnte jeder mit Schreibrecht Kills erfinden.
      const parsed = message.author?.id === botId ? parseKillClipText(message.content ?? '') : null
      return parsed ? [{
        ...parsed,
        recording: parsed.recording?.slice(0, 120) ?? null,
        killers: [],
        agentId: channel.agentId,
        channelId: channel.id,
        messageId: message.id,
        link: `https://discord.com/channels/${channel.guildId}/${channel.id}/${message.id}`,
        imported: true,
      }] : []
    })
    if (clips.length) await prisma.killClip.createMany({ data: clips, skipDuplicates: true })
    if (page.length < 100) return
    before = page[page.length - 1].id
  }
}

async function importOldClips() {
  const setting = await prisma.systemSetting.findUnique({ where: { key: IMPORTED_KEY } })
  const done = new Set<string>(setting ? JSON.parse(setting.value) as string[] : [])
  const open = (await listAgentClipChannels()).filter((channel) => !done.has(channel.id))
  if (!open.length) return
  const botId = await getDiscordBotUserId()
  for (const channel of open) {
    try {
      await importChannel(channel, botId)
      done.add(channel.id)
    } catch (cause) {
      console.error(`[KillClips] Channel ${channel.id} nicht eingelesen:`, cause)
    }
  }
  const value = JSON.stringify([...done])
  await prisma.systemSetting.upsert({ where: { key: IMPORTED_KEY }, update: { value }, create: { key: IMPORTED_KEY, value } })
}

const IMPORT_INTERVAL_MS = 10 * 60_000
let importing: Promise<void> | null = null
let lastImport = 0

/**
 * Liest Clips aus der Zeit vor dem Katalog einmal je Channel aus Discord ein. Läuft im
 * Hintergrund; liefert `true`, solange es läuft.
 */
export function ensureOldClipsImported() {
  if (!importing && Date.now() - lastImport > IMPORT_INTERVAL_MS) {
    lastImport = Date.now()
    importing = importOldClips()
      .catch((cause) => console.error('[KillClips] Einlesen fehlgeschlagen:', cause))
      .finally(() => { importing = null })
  }
  return importing !== null
}
