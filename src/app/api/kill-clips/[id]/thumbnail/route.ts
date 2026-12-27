import { getCurrentAuth } from '@/lib/auth'
import { forbidden, notFound, unauthorized } from '@/lib/api-response'
import { routeError } from '@/lib/investigations/investigations-server'
import { killClipThumbnail } from '@/lib/kill-clips/kill-clip-thumbnail'
import { canViewKillClips, findCatalogClip } from '@/lib/kill-clips/kill-clips-server'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/** Vorschaubild eines Clips für den Katalog. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getCurrentAuth()
    if (!auth) return unauthorized()
    if (!(await canViewKillClips(auth.user))) return forbidden()
    const clip = await findCatalogClip((await params).id)
    const image = clip && await killClipThumbnail(clip)
    if (!image) return notFound('Vorschaubild')
    return new Response(new Uint8Array(image), { headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=86400' } })
  } catch (cause) {
    return routeError(cause)
  }
}
