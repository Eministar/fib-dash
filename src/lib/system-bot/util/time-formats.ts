/** Discord-Zeitstempel und Altersangaben (Java: TimeFormats). */

function epochSeconds(date: Date) {
  return Math.floor(date.getTime() / 1000)
}

export function discordDate(date: Date) {
  return `<t:${epochSeconds(date)}:D>`
}

/** Kurzes Datum mit Uhrzeit, das Discord in der Zeitzone des Lesers rendert. */
export function discordDateTime(date: Date) {
  return `<t:${epochSeconds(date)}:f>`
}

export function discordRelative(date: Date) {
  return `<t:${epochSeconds(date)}:R>`
}

function suffix(value: number) {
  return value === 1 ? '' : 'e'
}

export function age(createdAt: Date) {
  const days = Math.max(0, Math.floor((Date.now() - createdAt.getTime()) / 86_400_000))
  const years = Math.floor(days / 365)
  const months = Math.floor((days % 365) / 30)
  const restDays = (days % 365) % 30

  if (years > 0) return `${years} Jahr${suffix(years)}` + (months > 0 ? `, ${months} Monat${suffix(months)}` : '')
  if (months > 0) return `${months} Monat${suffix(months)}` + (restDays > 0 ? `, ${restDays} Tag${suffix(restDays)}` : '')
  return `${restDays} Tag${suffix(restDays)}`
}

/** Erstellungszeitpunkt aus einer Discord-ID (Snowflake). */
export function snowflakeTime(id: string) {
  return new Date(Number((BigInt(id) >> BigInt(22)) + BigInt(1420070400000)))
}

/** Zeitzone des Bots – der Java-Bot lief mit der Systemzeitzone des Servers (Europe/Berlin). */
export const BOT_TIME_ZONE = process.env.SYSTEM_BOT_TIME_ZONE?.trim() || 'Europe/Berlin'

const partsFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: BOT_TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
})

/** Datumsteile in der Bot-Zeitzone. */
export function zonedParts(date: Date) {
  const parts = Object.fromEntries(partsFormatter.formatToParts(date).map((part) => [part.type, part.value]))
  return {
    year: Number(parts.year), month: Number(parts.month), day: Number(parts.day),
    hour: Number(parts.hour) % 24, minute: Number(parts.minute), second: Number(parts.second),
  }
}

/** Offset der Bot-Zeitzone zu UTC in Minuten für den angegebenen Zeitpunkt. */
function zoneOffsetMinutes(date: Date) {
  const parts = zonedParts(date)
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second)
  return Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60_000)
}

/** Lokale Wanduhrzeit in der Bot-Zeitzone → Date (LocalDateTime#atZone). */
export function fromZonedParts(year: number, month: number, day: number, hour = 0, minute = 0, second = 0) {
  const guess = Date.UTC(year, month - 1, day, hour, minute, second)
  let offset = zoneOffsetMinutes(new Date(guess))
  let result = guess - offset * 60_000
  // Zweiter Durchlauf für Sommer-/Winterzeitwechsel.
  offset = zoneOffsetMinutes(new Date(result))
  result = guess - offset * 60_000
  return new Date(result)
}

function pad(value: number, length = 2) {
  return String(value).padStart(length, '0')
}

/** Formatiert in der Bot-Zeitzone nach einem Java-ähnlichen Muster (dd, MM, yyyy, HH, mm, ss). */
export function formatZoned(date: Date, pattern: string) {
  const parts = zonedParts(date)
  return pattern
    .replace(/yyyy|uuuu/g, String(parts.year))
    .replace(/dd/g, pad(parts.day))
    .replace(/MM/g, pad(parts.month))
    .replace(/HH/g, pad(parts.hour))
    .replace(/mm/g, pad(parts.minute))
    .replace(/ss/g, pad(parts.second))
}
