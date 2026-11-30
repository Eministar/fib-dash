import { displayBadgeNumber } from '@/lib/agents/badge-number'
import { prisma } from '@/lib/prisma'
import { getBadgePrefix } from '@/lib/core/settings-helpers'

type UserDisplaySource = {
  displayName: string
  discordId: string | null
}

const DEFAULT_DISPLAY_BADGE_PREFIX = 'FIB-'

/** Marker, der bei aktiver Uprank-Sperre oder Beurlaubung vor den Namen gesetzt wird. */
export const PROMOTION_BLOCK_MARKER = '[X]'

export type LinkedAgentDisplaySource = {
  badgeNumber: string
  firstName: string
  lastName: string
  discordId?: string | null
  status?: string | null
  promotionBlocked?: boolean | null
  onLeave?: boolean | null
}

/** Dienstnummer mit Präfix, z. B. `FIB-01`. Leer, wenn der Agent keine Nummer hat. */
export function serviceNumberLabel(badgeNumber: string, prefix: string) {
  const displayed = displayBadgeNumber(badgeNumber)
  if (displayed === '—') return ''

  const configuredPrefix = prefix.trim()
  const cleanPrefix = configuredPrefix || DEFAULT_DISPLAY_BADGE_PREFIX
  if (displayed.startsWith(cleanPrefix)) return displayed
  if (!configuredPrefix && /^\D/.test(displayed)) return displayed

  return cleanPrefix.endsWith('-') ? `${cleanPrefix}${displayed}` : `${cleanPrefix}-${displayed}`
}

/**
 * Namensschema für Anzeigename und Discord-Nickname: `FIB-01 | Max Mustermann`.
 * Bei Uprank-Sperre oder Beurlaubung steht davor die Markierung `[X]`.
 */
export function formatLinkedAgentDisplayName(agent: LinkedAgentDisplaySource, prefix: string) {
  const name = `${agent.firstName} ${agent.lastName}`.replace(/\s+/g, ' ').trim()
  const marker = agent.promotionBlocked || agent.onLeave ? PROMOTION_BLOCK_MARKER : ''
  const service = serviceNumberLabel(agent.badgeNumber, prefix)
  const label = service && name ? `${service} | ${name}` : service || name
  return [marker, label].filter(Boolean).join(' ')
}

export async function resolveLinkedAgentDisplayName(discordId: string | null | undefined) {
  const cleanDiscordId = discordId?.trim()
  if (!cleanDiscordId) return null

  const agent = await prisma.agent.findFirst({
    where: {
      discordId: cleanDiscordId,
      status: { not: 'TERMINATED' },
    },
    select: {
      badgeNumber: true,
      firstName: true,
      lastName: true,
      promotionBlocked: true,
      onLeave: true,
    },
  })
  if (!agent) return null

  const displayName = formatLinkedAgentDisplayName(agent, await getBadgePrefix())
  return displayName || null
}

export async function resolveUserDisplayName(user: UserDisplaySource) {
  const displayName = await resolveLinkedAgentDisplayName(user.discordId)
  if (!displayName) return user.displayName

  const discordId = user.discordId?.trim()
  if (discordId && displayName !== user.displayName) {
    await prisma.user.updateMany({
      where: { discordId },
      data: { displayName },
    }).catch((error) => {
      console.error('[UserDisplayName] Anzeigename konnte nicht synchronisiert werden:', error)
    })
  }

  return displayName
}

export async function syncLinkedUserDisplayNameForAgent(agent: LinkedAgentDisplaySource) {
  const discordId = agent.discordId?.trim()
  if (!discordId || agent.status === 'TERMINATED') return null

  const displayName = formatLinkedAgentDisplayName(agent, await getBadgePrefix())
  if (!displayName) return null

  await prisma.user.updateMany({
    where: { discordId },
    data: { displayName },
  })
  return displayName
}
