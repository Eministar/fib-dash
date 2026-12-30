/**
 * Geburtstage und Jubiläen. Reine Logik, damit sie ohne Datenbank und Discord
 * testbar bleibt.
 */
import { componentMessage, markdownPlain, textDisplay } from '@/lib/discord/discord-components'

/** Ab dieser Stunde (deutsche Zeit) wird gratuliert. */
export const CONGRATS_HOUR = 10
const MAX_LINES = 40

const berlin = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
})

/** Datum „2026-12-30“ und Uhrzeit „20:15“ in deutscher Zeit, egal wie der Server eingestellt ist. */
export function berlinTime(date: Date) {
  const [day, time] = berlin.format(date).split(' ')
  return { day, time }
}

function lastDayOfMonth(day: string) {
  const [year, month] = day.split('-').map(Number)
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

/** Fällt der Tag im Monat auf heute? Den 31. oder 29. Februar gibt es nicht immer, dann zählt der Monatsletzte. */
function sameDayOfMonth(day: number, today: string) {
  const current = Number(today.slice(8))
  return day === current || (day > current && current === lastDayOfMonth(today))
}

/** „1 Jahr“, „3 Jahren“, „einem halben Jahr“ – oder null, wenn heute kein Jubiläum ist. */
export function anniversary(hireDay: string, today: string) {
  const [year, month, day] = hireDay.split('-').map(Number)
  const [currentYear, currentMonth] = today.split('-').map(Number)
  const months = (currentYear - year) * 12 + currentMonth - month
  if (months <= 0 || !sameDayOfMonth(day, today)) return null
  if (months === 6) return 'einem halben Jahr'
  if (months % 12) return null
  return months === 12 ? 'einem Jahr' : `${months / 12} Jahren`
}

/** Geburtstag „12-30“ (ohne Jahr). */
export function isBirthday(birthday: string, today: string) {
  const [month, day] = birthday.split('-').map(Number)
  return month === Number(today.slice(5, 7)) && sameDayOfMonth(day, today)
}

export function isBirthdayText(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{2}-\d{2}$/.test(value)) return false
  const [month, day] = value.split('-').map(Number)
  // 2024 ist ein Schaltjahr: Der 29. Februar ist erlaubt.
  return month >= 1 && month <= 12 && day >= 1 && day <= lastDayOfMonth(`2024-${value}`)
}

export type CongratsAgent = { firstName: string; lastName: string; discordId: string | null; hireDate: Date; birthday: string | null }

export function congratsMessage(agents: CongratsAgent[], now: Date) {
  const today = berlinTime(now).day
  const mentioned: string[] = []
  const lines = agents.flatMap((agent) => {
    const since = anniversary(berlinTime(agent.hireDate).day, today)
    const birthday = !!agent.birthday && isBirthday(agent.birthday, today)
    if (!since && !birthday) return []
    if (agent.discordId) mentioned.push(agent.discordId)
    const name = `**${markdownPlain(`${agent.firstName} ${agent.lastName}`)}**${agent.discordId ? ` (<@${agent.discordId}>)` : ''}`
    return [
      ...(birthday ? [`🎂 ${name} hat heute Geburtstag.`] : []),
      ...(since ? [`🎉 ${name} ist seit ${since} beim FIB.`] : []),
    ]
  })
  if (!lines.length) return null
  const more = lines.length - MAX_LINES
  const text = [...lines.slice(0, MAX_LINES), ...(more > 0 ? [`… und ${more} weitere`] : [])].join('\n')
  return componentMessage(null, [textDisplay(`## Herzlichen Glückwunsch\n${text}`)], {
    // Discord erlaubt höchstens 100 Erwähnungen.
    allowedMentions: { parse: [], users: [...new Set(mentioned)].slice(0, 100) },
  })
}
