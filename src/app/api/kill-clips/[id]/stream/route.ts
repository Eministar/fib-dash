import { NextResponse } from 'next/server'
import { getCurrentAuth } from '@/lib/auth'
import { forbidden, notFound, unauthorized } from '@/lib/api-response'
import { routeError } from '@/lib/investigations/investigations-server'
import { canViewKillClips, killClipVideoUrl } from '@/lib/kill-clips/kill-clips-server'
import { prisma } from '@/lib/prisma'

export const dynamic = 'force-dynamic'

/** Leitet zum Video in Discord weiter; die Adresse wird jedes Mal frisch geholt. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getCurrentAuth()
    if (!auth) return unauthorized()
    if (!(await canViewKillClips(auth.user))) return forbidden()
    const clip = await prisma.killClip.findFirst({
      where: { id: (await params).id, agent: { status: { not: 'TERMINATED' } } },
      select: { id: true, channelId: true, messageId: true, webhookUrl: true },
    })
    const url = clip && await killClipVideoUrl(clip)
    if (!url) return notFound('Clip')
    return NextResponse.redirect(url, { status: 302, headers: { 'cache-control': 'no-store' } })
  } catch (cause) {
    return routeError(cause)
  }
}
