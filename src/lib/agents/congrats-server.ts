import { prisma } from '@/lib/prisma'
import { getDiscordConfig, postChannelMessage } from '@/lib/discord/discord-integration'
import { berlinTime, CONGRATS_HOUR, congratsMessage } from '@/lib/agents/congrats'

const LAST_SENT_KEY = 'congrats.lastDay'
const CHECK_INTERVAL_MS = 15 * 60_000

/**
 * Gratuliert höchstens einmal am Tag. Der Tag wird wie beim Wochenbericht vor dem
 * Senden vermerkt, damit parallele Läufe nicht doppelt posten.
 */
export async function runCongrats(now = new Date()) {
  const { day, time } = berlinTime(now)
  if (Number(time.slice(0, 2)) < CONGRATS_HOUR) return false
  const { congratsChannelId } = await getDiscordConfig()
  if (!congratsChannelId) return false

  const row = await prisma.systemSetting.findUnique({ where: { key: LAST_SENT_KEY } })
  if (row?.value === day) return false
  const agents = await prisma.agent.findMany({
    where: { status: { not: 'TERMINATED' } },
    select: { firstName: true, lastName: true, discordId: true, hireDate: true, birthday: { select: { day: true } } },
    orderBy: { hireDate: 'asc' },
  })
  const claimed = row
    ? (await prisma.systemSetting.updateMany({ where: { key: LAST_SENT_KEY, value: row.value }, data: { value: day } })).count === 1
    : await prisma.systemSetting.create({ data: { key: LAST_SENT_KEY, value: day } }).then(() => true, () => false)
  const message = congratsMessage(agents.map((agent) => ({ ...agent, birthday: agent.birthday?.day ?? null })), now)
  if (!claimed || !message) return false

  try {
    await postChannelMessage(congratsChannelId, message)
    return true
  } catch (error) {
    await prisma.systemSetting.update({ where: { key: LAST_SENT_KEY }, data: { value: row?.value ?? '' } }).catch(() => undefined)
    throw error
  }
}

let workerStarted = false

export function ensureCongratsWorker() {
  if (workerStarted) return
  workerStarted = true
  const tick = () => {
    void runCongrats()
      .then((sent) => { if (sent) console.log('[Congrats] Glückwünsche gesendet') })
      .catch((error) => console.error('[Congrats] Glückwünsche fehlgeschlagen:', error))
  }
  setTimeout(tick, 60_000).unref?.()
  setInterval(tick, CHECK_INTERVAL_MS).unref?.()
}
