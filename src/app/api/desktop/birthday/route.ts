import { NextRequest } from 'next/server'

import { isBirthdayText } from '@/lib/agents/congrats'
import { error, success } from '@/lib/api-response'
import { requireAuth } from '@/lib/auth'
import { findAgentForUser } from '@/lib/duty/manual-duty'
import { routeError } from '@/lib/investigations/investigations-server'
import { prisma } from '@/lib/prisma'

export const dynamic = 'force-dynamic'

/** Eigener Geburtstag (nur Tag und Monat) für die Glückwünsche in Discord. */
export async function GET() {
  try {
    const agent = await findAgentForUser(await requireAuth())
    const birthday = agent && (await prisma.agentBirthday.findUnique({ where: { agentId: agent.id } }))
    return success({ hasAgent: !!agent, day: birthday?.day ?? null })
  } catch (cause) {
    return routeError(cause)
  }
}

export async function PUT(req: NextRequest) {
  try {
    const agent = await findAgentForUser(await requireAuth())
    if (!agent) return error('Ihr Konto ist mit keinem Agent verknüpft.', 409)
    const { day } = (await req.json().catch(() => null)) ?? {}
    if (day === null) await prisma.agentBirthday.deleteMany({ where: { agentId: agent.id } })
    else if (!isBirthdayText(day)) return error('Diesen Tag gibt es nicht.')
    else await prisma.agentBirthday.upsert({ where: { agentId: agent.id }, create: { agentId: agent.id, day }, update: { day } })
    return success({ hasAgent: true, day })
  } catch (cause) {
    return routeError(cause)
  }
}
