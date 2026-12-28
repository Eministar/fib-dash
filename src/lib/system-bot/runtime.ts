import { createHash } from 'node:crypto'
import mariadb from 'mariadb'
import { ConfigService, systemBotToken } from './config'
import { ensureDesignEmojis } from '../discord/discord-design-emojis'
import { DiscordClient } from './discord/client'
import { registerModules } from './registry'

type Runtime = { client: DiscordClient; stop: () => Promise<void> }
const state = globalThis as typeof globalThis & { __fibSystemBot?: Promise<Runtime | null> }

export function ensureSystemBot() {
  if (process.env.SYSTEM_BOT_ENABLED !== '1') return Promise.resolve(null)
  if (!systemBotToken()) return Promise.reject(new Error('[SystemBot] SYSTEM_BOT_ENABLED=1, aber SYSTEM_BOT_TOKEN fehlt.'))
  return state.__fibSystemBot ??= start().catch((error) => { delete state.__fibSystemBot; throw error })
}

async function start(): Promise<Runtime | null> {
  if (!process.env.DATABASE_URL) throw new Error('[SystemBot] DATABASE_URL fehlt.')
  const url = new URL(process.env.DATABASE_URL)
  const connection = await mariadb.createConnection({ host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), database: decodeURIComponent(url.pathname.slice(1)), connectTimeout: 10_000 })
  const lockName = 'fib-system-bot:' + createHash('sha256').update(systemBotToken()).digest('hex').slice(0, 40)
  try {
    const result = await connection.query('SELECT GET_LOCK(?, 0) AS acquired', [lockName])
    if (Number(result[0].acquired) !== 1) {
      await connection.end()
      console.warn('[SystemBot] Eine andere Dashboard-Instanz führt diesen Bot bereits aus.')
      setTimeout(() => {
        delete state.__fibSystemBot
        void ensureSystemBot().catch((error) => console.error('[SystemBot] Übernahme fehlgeschlagen', error))
      }, 15_000).unref?.()
      return null
    }
    const configService = new ConfigService()
    const config = await configService.reload()
    const client = new DiscordClient(systemBotToken)
    registerModules({ client, configService })
    let stopped = false
    let checking = false
    const stop = async () => {
      if (stopped) return
      stopped = true
      clearInterval(heartbeat)
      await client.shutdown()
      await connection.end().catch(() => {})
    }
    const heartbeat = setInterval(async () => {
      if (checking || stopped) return
      checking = true
      try {
        const lock = await connection.query('SELECT IS_USED_LOCK(?) = CONNECTION_ID() AS owned', [lockName])
        if (Number(lock[0].owned) !== 1) throw new Error('Bot-Sperre verloren')
      } catch (error) { console.error('[SystemBot] Datenbankverbindung verloren; Bot wird angehalten.', error); await stop() }
      finally { checking = false }
    }, 10_000)
    heartbeat.unref?.()
    connection.on('error', () => { void stop() })
    process.once('SIGTERM', () => { void stop() })
    process.once('SIGINT', () => { void stop() })
    // Beim allerersten Start warten, bis die Emojis hochgeladen sind: Die Panels werden gleich nach
    // dem Verbinden geschrieben. Danach dauert der Abgleich nur einen Augenblick.
    void Promise.race([ensureDesignEmojis().system, new Promise((resolve) => setTimeout(resolve, 180_000).unref?.())])
      .then(() => { if (!stopped) client.start({ name: '🕵️ ' + config.activity, type: 3 }) })
    console.log('[SystemBot] TypeScript-Bot gestartet (Warteliste ausgenommen).')
    return { client, stop }
  } catch (error) { await connection.end().catch(() => {}); throw error }
}
