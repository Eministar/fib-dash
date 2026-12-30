import { getCurrentAuth } from '@/lib/auth'
import { success, unauthorized } from '@/lib/api-response'
import { getDesktopAnnouncements } from '@/lib/desktop/desktop-news'
import { readDesktopReleaseHistory } from '@/lib/desktop/desktop-releases'
import { routeError } from '@/lib/investigations/investigations-server'
import { getLaws } from '@/lib/laws/laws'

export const dynamic = 'force-dynamic'

/**
 * Seite „Neuigkeiten“ der Desktop-App: Ankündigungen aus Discord und die
 * Änderungen der letzten App-Versionen. Fällt Discord aus, kommen die
 * Versionen trotzdem – mit Fehlertext für den Ankündigungsbereich. Die
 * Gesetzesänderungen fahren mit, weil die App hier ohnehin regelmäßig fragt.
 */
export async function GET(request: Request) {
  try {
    const auth = await getCurrentAuth()
    if (!auth) return unauthorized()

    const [releases, laws, announcements] = await Promise.all([
      readDesktopReleaseHistory().catch(() => []),
      getLaws(),
      getDesktopAnnouncements(new URL(request.url).searchParams.has('refresh')).then(
        (data) => ({ ...data, error: null }),
        (cause: unknown) => {
          console.error('[DesktopNews] Ankündigungen konnten nicht geladen werden', cause)
          return { configured: true, server: null, announcements: [], mentions: { users: {}, roles: {}, channels: {} }, error: 'Discord ist gerade nicht erreichbar.' }
        },
      ),
    ])
    return success({ releases, lawChanges: laws.changes, ...announcements })
  } catch (cause) {
    return routeError(cause)
  }
}
