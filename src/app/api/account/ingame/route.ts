import { requireAuth } from '@/lib/auth'
import { success, error, unauthorized, forbidden } from '@/lib/api-response'
import { findAgentForUser } from '@/lib/duty/manual-duty'
import { fetchPlayerFields, playerOnlineApiConfigured } from '@/lib/duty/player-online'

/** Eigene Spieldaten des angemeldeten Agents. Die Discord-ID kommt immer aus der Akte, nie aus der Anfrage. */
export async function GET() {
  try {
    const user = await requireAuth()
    const agent = await findAgentForUser(user)
    if (!agent) return success({ state: 'no-agent', fields: [] })
    if (!agent.discordId) return success({ state: 'not-linked', fields: [] })
    if (!playerOnlineApiConfigured()) return success({ state: 'not-configured', fields: [] })

    try {
      const fields = await fetchPlayerFields(agent.discordId)
      return success({ state: fields ? 'online' : 'offline', fields: fields ?? [] })
    } catch (e) {
      // 424 statt 5xx: Ein Ausfall des Spielservers soll keine Discord-Fehlermeldung auslösen.
      console.warn('[PlayerOnline] Spieldaten:', e instanceof Error ? e.message : e)
      return error('Der Spielserver liefert gerade keine Daten. Versuche es später noch einmal.', 424)
    }
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : 'Serverfehler'
    if (msg === 'Unauthorized') return unauthorized()
    if (msg === 'Forbidden') return forbidden()
    return error(msg, 500)
  }
}
