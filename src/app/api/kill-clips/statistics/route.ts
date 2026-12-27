import { getCurrentAuth } from '@/lib/auth'
import { forbidden, success, unauthorized } from '@/lib/api-response'
import { agentAvatarUrl, resolveAgentAvatarUrls } from '@/lib/agents/agent-avatar'
import { routeError } from '@/lib/investigations/investigations-server'
import { recentWeeks, sumKillsPerWeek, type KillClipStatsPayload } from '@/lib/kill-clips/kill-clip-stats'
import { canViewKillClips, ensureOldClipsImported } from '@/lib/kill-clips/kill-clips-server'
import { prisma } from '@/lib/prisma'

export const dynamic = 'force-dynamic'

const WEEKS = 8

/** Kills je Agent und Woche aus den veröffentlichten Kill-Clips. */
export async function GET() {
  try {
    const auth = await getCurrentAuth()
    if (!auth) return unauthorized()
    if (!(await canViewKillClips(auth.user))) return forbidden()
    ensureOldClipsImported()
    const weeks = recentWeeks(WEEKS)
    const clips = await prisma.killClip.findMany({
      where: { startedAt: { gte: weeks[0] }, agent: { status: { not: 'TERMINATED' } } },
      select: { agentId: true, startedAt: true, kills: true, deaths: true },
    })
    const sums = sumKillsPerWeek(clips, weeks)
    const agents = await prisma.agent.findMany({
      where: { id: { in: [...sums.keys()] } },
      select: { id: true, firstName: true, lastName: true, discordId: true, userId: true },
    })
    const avatars = await resolveAgentAvatarUrls(agents)
    const label = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit' })
    const payload: KillClipStatsPayload = {
      weeks: weeks.map((start) => ({ start: start.toISOString(), label: label.format(start) })),
      rows: agents
        .map((agent) => ({
          agentId: agent.id,
          name: `${agent.firstName} ${agent.lastName}`,
          avatarUrl: agentAvatarUrl(agent, avatars),
          ...sums.get(agent.id)!,
        }))
        .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'de')),
    }
    return success(payload)
  } catch (cause) {
    return routeError(cause)
  }
}
