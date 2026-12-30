import { success } from '@/lib/api-response'
import { requireAuth } from '@/lib/auth'
import { routeError } from '@/lib/investigations/investigations-server'
import { getLaws } from '@/lib/laws/laws'

export const dynamic = 'force-dynamic'

/** Gesetzbuch mit Strafrechner in der Desktop-App. Der Text ist öffentlich, darum genügt die Anmeldung. */
export async function GET() {
  try {
    await requireAuth()
    const { syncedAt, origin, laws, norms } = await getLaws()
    return success({
      syncedAt,
      origin,
      laws: laws.map(({ abbr, name, group }) => ({ abbr, name, group })),
      norms: norms.map(({ ref, law, section, label, title, text }) => ({ ref, law, section, label, title, text })),
    })
  } catch (cause) {
    return routeError(cause)
  }
}
