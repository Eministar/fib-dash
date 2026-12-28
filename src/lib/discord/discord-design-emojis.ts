/**
 * Lädt die Emojis des Design-Pakets als Anwendungs-Emojis zum Bot hoch.
 * Vorhandene werden nur eingelesen; fehlende einmalig ergänzt. Fehler halten
 * nichts auf: Nachrichten gehen dann ohne Emoji raus.
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { DESIGN_IDS, designEmojiIds, type DesignBot } from './discord-design'

const API_BASE = 'https://discord.com/api/v10'
const MAX_ATTEMPTS = 5

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function request<T>(token: string, url: string, body?: unknown): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`${API_BASE}${url}`, {
      method: body ? 'POST' : 'GET',
      headers: { authorization: `Bot ${token}`, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    })
    if (res.status === 429 && attempt < MAX_ATTEMPTS) {
      const data = await res.json().catch(() => ({})) as { retry_after?: number }
      await wait((data.retry_after ?? 2) * 1000 + 250)
      continue
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text().catch(() => '')).slice(0, 300)}`)
    return res.json() as Promise<T>
  }
}

export async function syncDesignEmojis(bot: DesignBot, token: string) {
  const ids = designEmojiIds(bot)
  const { id: applicationId } = await request<{ id: string }>(token, '/applications/@me')
  const { items } = await request<{ items: { id: string; name: string }[] }>(token, `/applications/${applicationId}/emojis`)
  for (const item of items) ids.set(item.name, item.id)

  let uploaded = 0
  for (const name of DESIGN_IDS) {
    if (ids.has(name)) continue
    const file = await readFile(path.join(/*turbopackIgnore: true*/ process.cwd(), 'public', 'discord', 'emojis', `${name}.png`))
    const created = await request<{ id: string }>(token, `/applications/${applicationId}/emojis`, {
      name,
      image: `data:image/png;base64,${file.toString('base64')}`,
    })
    ids.set(name, created.id)
    uploaded++
  }
  return uploaded
}

const TOKENS: Record<DesignBot, () => string> = {
  dashboard: () => process.env.DISCORD_BOT_TOKEN?.trim() || process.env.FIB_DISCORD_BOT_TOKEN?.trim() || '',
  system: () => process.env.SYSTEM_BOT_ENABLED === '1' ? process.env.SYSTEM_BOT_TOKEN?.trim() || '' : '',
}

const runtime = globalThis as typeof globalThis & { __fibDesignEmojiSync?: Record<DesignBot, Promise<boolean>> }

/** Startet den Abgleich beider Bots genau einmal je Prozess; schlägt nie fehl, `true` = alle Emojis bereit. */
export function ensureDesignEmojis() {
  if (runtime.__fibDesignEmojiSync) return runtime.__fibDesignEmojiSync
  const run = async (bot: DesignBot) => {
    const token = TOKENS[bot]()
    if (!token) return false
    try {
      const uploaded = await syncDesignEmojis(bot, token)
      if (uploaded) console.log(`[DiscordDesign] ${uploaded} Emojis für ${bot} hochgeladen`)
      return true
    } catch (error) {
      console.error(`[DiscordDesign] Emojis für ${bot} nicht vollständig:`, error)
      return false
    }
  }
  const dashboard = run('dashboard')
  // Nacheinander: Beide Token können zur selben Anwendung gehören.
  const system = dashboard.then(() => run('system'))
  return runtime.__fibDesignEmojiSync = { dashboard, system }
}
