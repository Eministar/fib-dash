import { stat, unlink } from 'node:fs/promises'
import { z } from 'zod'
import { getCurrentAuth } from '@/lib/auth'
import { error as badRequest, success, unauthorized } from '@/lib/api-response'
import { routeError } from '@/lib/investigations/investigations-server'
import { killClipDestination, ownAgent, readWebhook } from '@/lib/kill-clips/kill-clips-server'
import { consumeUploadSession, UploadSessionError } from '@/lib/media/upload-sessions'

export const dynamic = 'force-dynamic'

const bodySchema = z.object({ uploadId: z.string().trim().min(1).max(64) })

/** PC-Check der App: nimmt einen Testupload an, prüft das Ziel und wirft die Datei weg. Postet nichts. */
export async function POST(request: Request) {
  try {
    const auth = await getCurrentAuth()
    if (!auth) return unauthorized()
    const parsed = bodySchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return badRequest('Ungültige Angaben')

    let bytes = 0
    await consumeUploadSession(parsed.data.uploadId, auth.user.id, 'CLIP', async (source) => {
      bytes = (await stat(source)).size
      await unlink(source)
      return 'test'
    })
    const agent = await ownAgent(auth.user)
    const destination = agent && await killClipDestination(agent.id)
    if (!destination) return badRequest('Der Upload klappt, aber es gibt kein Ziel für Ihre Clips.')
    if ('webhookUrl' in destination.post && !(await readWebhook(destination.post.webhookUrl))) {
      return badRequest('Der Upload klappt, aber Ihr Webhook existiert nicht mehr.')
    }
    return success({ bytes, channel: destination.name })
  } catch (cause) {
    if (cause instanceof UploadSessionError) return badRequest(cause.message)
    return routeError(cause)
  }
}
