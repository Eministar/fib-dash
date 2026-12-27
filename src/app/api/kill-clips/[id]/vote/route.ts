import { z } from 'zod'
import { getCurrentAuth } from '@/lib/auth'
import { error as badRequest, forbidden, notFound, success, unauthorized } from '@/lib/api-response'
import { routeError } from '@/lib/investigations/investigations-server'
import { canViewKillClips, clipVotes, findCatalogClip } from '@/lib/kill-clips/kill-clips-server'
import { prisma } from '@/lib/prisma'

export const dynamic = 'force-dynamic'

const bodySchema = z.object({ vote: z.union([z.literal(1), z.literal(0), z.literal(-1)]) })

/** Eigene Stimme setzen: 1 = gefällt mir, -1 = gefällt mir nicht, 0 = zurücknehmen. */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getCurrentAuth()
    if (!auth) return unauthorized()
    if (!(await canViewKillClips(auth.user))) return forbidden()
    const parsed = bodySchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return badRequest('Ungültige Angaben')
    const clip = await findCatalogClip((await params).id)
    if (!clip) return notFound('Clip')

    const key = { clipId: clip.id, userId: auth.user.id }
    const value = parsed.data.vote
    if (value === 0) await prisma.killClipVote.deleteMany({ where: key })
    else await prisma.killClipVote.upsert({ where: { clipId_userId: key }, update: { value }, create: { ...key, value } })
    return success((await clipVotes([clip.id], auth.user.id))(clip.id))
  } catch (cause) {
    return routeError(cause)
  }
}
