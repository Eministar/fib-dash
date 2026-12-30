import { NextRequest } from 'next/server'

import { agentAvatarUrl, resolveAgentAvatarUrls } from '@/lib/agents/agent-avatar'
import { displayBadgeNumber } from '@/lib/agents/badge-number'
import { error, success } from '@/lib/api-response'
import { requireAuth } from '@/lib/auth'
import { gameDay, isPlanTime, sortPlans } from '@/lib/duty/game-plan'
import { findAgentForUser } from '@/lib/duty/manual-duty'
import { routeError } from '@/lib/investigations/investigations-server'
import { prisma } from '@/lib/prisma'

export const dynamic = 'force-dynamic'

async function overview(agentId: string | undefined, day: string) {
  const plans = await prisma.gamePlan.findMany({
    where: { day, agent: { status: { not: 'TERMINATED' } } },
    select: { time: true, agent: { select: { id: true, firstName: true, lastName: true, badgeNumber: true, discordId: true } } },
  })
  const avatars = await resolveAgentAvatarUrls(plans.map((plan) => plan.agent))
  return {
    canJoin: !!agentId,
    myTime: plans.find((plan) => plan.agent.id === agentId)?.time ?? null,
    players: sortPlans(plans).map(({ time, agent }) => ({
      id: agent.id,
      name: `${agent.firstName} ${agent.lastName}`,
      badge: displayBadgeNumber(agent.badgeNumber),
      avatarUrl: agentAvatarUrl(agent, avatars),
      time,
    })),
  }
}

/** „Wer zockt heute“ in der Desktop-App. */
export async function GET() {
  try {
    const agent = await findAgentForUser(await requireAuth())
    return success(await overview(agent?.id, gameDay(new Date())))
  } catch (cause) {
    return routeError(cause)
  }
}

/** Eigene Zusage setzen oder mit `time: null` zurücknehmen. */
export async function PUT(req: NextRequest) {
  try {
    const agent = await findAgentForUser(await requireAuth())
    if (!agent) return error('Ihr Konto ist mit keinem Agent verknüpft.', 409)
    const { time } = (await req.json().catch(() => null)) ?? {}
    const day = gameDay(new Date())
    if (time === null) await prisma.gamePlan.deleteMany({ where: { agentId: agent.id, day } })
    else if (!isPlanTime(time)) return error('Ungültige Uhrzeit')
    else {
      await prisma.gamePlan.upsert({ where: { agentId_day: { agentId: agent.id, day } }, create: { agentId: agent.id, day, time }, update: { time } })
      await prisma.gamePlan.deleteMany({ where: { day: { lt: day } } })
    }
    return success(await overview(agent.id, day))
  } catch (cause) {
    return routeError(cause)
  }
}
