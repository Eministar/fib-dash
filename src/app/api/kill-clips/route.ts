import { NextRequest } from 'next/server'
import { getCurrentAuth } from '@/lib/auth'
import { forbidden, success, unauthorized } from '@/lib/api-response'
import { displayBadgeNumber } from '@/lib/agents/badge-number'
import { routeError } from '@/lib/investigations/investigations-server'
import { canViewKillClips, clipVotes, ensureOldClipsImported, ownAgent } from '@/lib/kill-clips/kill-clips-server'
import { prisma } from '@/lib/prisma'

export const dynamic = 'force-dynamic'

const PAGE_SIZE = 30

/** Katalog aller Kill-Clips, neueste zuerst. `agentId=me` zeigt die eigenen. */
export async function GET(req: NextRequest) {
  try {
    const auth = await getCurrentAuth()
    if (!auth) return unauthorized()
    if (!(await canViewKillClips(auth.user))) return forbidden()
    const importing = ensureOldClipsImported()

    const own = await ownAgent(auth.user)
    const requested = req.nextUrl.searchParams.get('agentId')
    const agentId = requested === 'me' ? own?.id ?? '-' : requested
    const cursor = req.nextUrl.searchParams.get('cursor')
    const visible = { available: true, agent: { status: { not: 'TERMINATED' as const } } }
    const [rows, counts] = await Promise.all([
      prisma.killClip.findMany({
        where: { ...visible, ...(agentId ? { agentId } : {}) },
        orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
        take: PAGE_SIZE + 1,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        // Ohne `webhookUrl`: Die Adresse ist ein Geheimnis.
        select: {
          id: true, agentId: true, startedAt: true, kills: true, deaths: true, victims: true, killers: true,
          part: true, parts: true, recording: true, link: true,
          agent: { select: { firstName: true, lastName: true, badgeNumber: true } },
        },
      }),
      prisma.killClip.groupBy({ by: ['agentId'], where: visible, _count: { _all: true } }),
    ])
    const agents = await prisma.agent.findMany({
      where: { id: { in: counts.map((row) => row.agentId) } },
      select: { id: true, firstName: true, lastName: true },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    })
    const clipCount = new Map(counts.map((row) => [row.agentId, row._count._all]))
    const page = rows.slice(0, PAGE_SIZE)
    const votesOf = await clipVotes(page.map((clip) => clip.id), auth.user.id)
    return success({
      importing,
      ownAgentId: own?.id ?? null,
      agents: agents.map((agent) => ({ id: agent.id, name: `${agent.firstName} ${agent.lastName}`, clips: clipCount.get(agent.id) ?? 0 })),
      clips: page.map(({ agent, ...clip }) => ({ ...clip, ...votesOf(clip.id), agentName: `${agent.firstName} ${agent.lastName}`, badge: displayBadgeNumber(agent.badgeNumber) })),
      nextCursor: rows.length > PAGE_SIZE ? page[page.length - 1].id : null,
    })
  } catch (cause) {
    return routeError(cause)
  }
}
