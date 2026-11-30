import { requireAuth } from '@/lib/auth'
import { error, success, unauthorized } from '@/lib/api-response'
import { prisma } from '@/lib/prisma'
import { displayBadgeNumber } from '@/lib/agents/badge-number'

export const dynamic = 'force-dynamic'

/**
 * Dienstnummer und Dienstrang des angemeldeten Nutzers für die Menüleiste.
 * Liefert ausschließlich die eigene Akte – keine Abfrage fremder Agents.
 */
export async function GET() {
  try {
    const user = await requireAuth()
    const agent = await prisma.agent.findFirst({
      where: {
        status: { not: 'TERMINATED' },
        OR: [{ userId: user.id }, ...(user.discordId ? [{ discordId: user.discordId }] : [])],
      },
      // Direkt verknüpfte Akte vor einer, die nur über die Discord-ID passt.
      orderBy: { userId: 'desc' },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        badgeNumber: true,
        status: true,
        rank: { select: { name: true, color: true } },
      },
    })

    return success({
      agent: agent && {
        id: agent.id,
        name: `${agent.firstName} ${agent.lastName}`.trim(),
        badgeNumber: displayBadgeNumber(agent.badgeNumber),
        status: agent.status,
        rank: agent.rank ? { name: agent.rank.name, color: agent.rank.color } : null,
      },
    })
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : 'Serverfehler'
    if (message === 'Unauthorized') return unauthorized()
    if (message === 'Forbidden') return error('Keine Berechtigung', 403)
    return error(message, 500)
  }
}
