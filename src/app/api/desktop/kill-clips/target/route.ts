import { z } from 'zod'
import { getCurrentAuth } from '@/lib/auth'
import { error as badRequest, success, unauthorized } from '@/lib/api-response'
import { routeError } from '@/lib/investigations/investigations-server'
import { ownAgent, readWebhook } from '@/lib/kill-clips/kill-clips-server'
import { parseDiscordWebhookUrl } from '@/lib/kill-clips/webhook-url'
import { prisma } from '@/lib/prisma'

export const dynamic = 'force-dynamic'

const bodySchema = z.object({ webhookUrl: z.string().trim().max(300).nullable() })

/** Eigenen Webhook eintragen; `null` stellt zurück auf den Clips-Channel. */
export async function PUT(request: Request) {
  try {
    const auth = await getCurrentAuth()
    if (!auth) return unauthorized()
    const parsed = bodySchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return badRequest('Ungültige Angaben')
    const agent = await ownAgent(auth.user)
    if (!agent) return badRequest('Ihr Konto ist mit keinem Agent verknüpft.')

    if (!parsed.data.webhookUrl) {
      await prisma.killClipTarget.deleteMany({ where: { agentId: agent.id } })
      return success({ webhook: false })
    }
    const url = parseDiscordWebhookUrl(parsed.data.webhookUrl)
    if (!url) return badRequest('Das ist keine Discord-Webhook-Adresse. Sie beginnt mit https://discord.com/api/webhooks/ …')
    const webhook = await readWebhook(url)
    if (!webhook) return badRequest('Discord kennt diesen Webhook nicht. Bitte kopieren Sie die Adresse noch einmal.')
    const data = { url, name: (webhook.name?.trim() || 'Webhook').slice(0, 100), guildId: webhook.guild_id ?? null }
    await prisma.killClipTarget.upsert({ where: { agentId: agent.id }, update: data, create: { agentId: agent.id, ...data } })
    return success({ webhook: true })
  } catch (cause) {
    return routeError(cause)
  }
}
