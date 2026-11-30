import { UserError } from '../errors'
import { fromZonedParts } from './time-formats'

/**
 * Wandelt eine Zeitangabe in einen festen Endzeitpunkt um (Java: DeadlineParser).
 * Relativ: `30m`, `12h`, `3d`, `1w`, kombiniert `1d12h`. Fest: `24.09.2026 20:00` bzw. `24.09.2026`.
 */

const DURATION = /(\d+)([mhdw])/g

export function parseDeadline(input: string | null | undefined, now = new Date()): Date {
  const value = (input ?? '').trim()
  if (!value) throw new UserError('Gib eine Zeit an, z. B. `3d`, `12h` oder `24.09.2026 20:00`.')

  const fixed = parseFixedPoint(value)
  if (fixed) {
    if (fixed.getTime() <= now.getTime()) throw new UserError('Der Termin liegt in der Vergangenheit.')
    return fixed
  }

  return new Date(now.getTime() + parseDuration(value))
}

function validDate(year: number, month: number, day: number) {
  if (month < 1 || month > 12 || day < 1) return false
  return day <= new Date(Date.UTC(year, month, 0)).getUTCDate()
}

function parseFixedPoint(value: string): Date | null {
  if (!value.includes('.')) return null
  const normalized = value.replace(/\s+/g, ' ')

  const dateTime = /^(\d{2})\.(\d{2})\.(\d{4}) (\d{2}):(\d{2})$/.exec(normalized)
  if (dateTime) {
    const [, d, m, y, h, min] = dateTime.map(Number)
    if (validDate(y, m, d) && h <= 23 && min <= 59) return fromZonedParts(y, m, d, h, min)
  }

  const date = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(normalized)
  if (date) {
    const [, d, m, y] = date.map(Number)
    if (validDate(y, m, d)) return fromZonedParts(y, m, d)
  }

  throw new UserError('`' + value + '` ist kein gültiger Termin. Nutze `24.09.2026 20:00`.')
}

function parseDuration(value: string) {
  const normalized = value.toLowerCase().replace(/\s+/g, '')
  let total = 0
  let consumed = 0
  DURATION.lastIndex = 0
  for (let match = DURATION.exec(normalized); match; match = DURATION.exec(normalized)) {
    if (match.index !== consumed) break
    consumed = match.index + match[0].length
    const amount = Number(match[1])
    const unit = match[2]
    total += unit === 'm' ? amount * 60_000 : unit === 'h' ? amount * 3_600_000 : unit === 'd' ? amount * 86_400_000 : amount * 7 * 86_400_000
  }
  if (consumed !== normalized.length || total === 0) {
    throw new UserError('`' + value + '` ist keine gültige Zeit. Nutze `30m`, `12h`, `3d`, `1w` oder `24.09.2026 20:00`.')
  }
  return total
}
