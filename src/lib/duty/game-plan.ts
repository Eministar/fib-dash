import { berlinTime } from '@/lib/agents/congrats'

/** Der Spieltag endet erst um 5 Uhr: Um 1 Uhr nachts gilt noch der Abend davor. */
export const gameDay = (now: Date) => berlinTime(new Date(now.getTime() - 5 * 3_600_000)).day

export const isPlanTime = (value: unknown): value is string => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value)

/** Nach Uhrzeit; „00:30“ kommt nach „23:00“. */
export function sortPlans<T extends { time: string }>(plans: T[]) {
  const key = (time: string) => (time < '05:00' ? `1${time}` : `0${time}`)
  return [...plans].sort((a, b) => key(a.time).localeCompare(key(b.time)))
}
