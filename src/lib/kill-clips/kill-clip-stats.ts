import { startOfWeek } from '@/lib/core/statistics'

export type KillClipWeek = { start: string; label: string }
export type KillClipStatsRow = {
  agentId: string
  name: string
  avatarUrl: string | null
  /** Kills je Woche, in der Reihenfolge von `weeks`. */
  kills: number[]
  total: number
  deaths: number
}
export type KillClipStatsPayload = { weeks: KillClipWeek[]; rows: KillClipStatsRow[] }

/** Montage der letzten `count` Wochen, älteste zuerst. Kalendertage statt Millisekunden wegen der Zeitumstellung. */
export function recentWeeks(count: number, now = new Date()) {
  const current = startOfWeek(now)
  return Array.from({ length: count }, (_, index) => {
    const start = new Date(current)
    start.setDate(start.getDate() - 7 * (count - 1 - index))
    return start
  })
}

export function sumKillsPerWeek(clips: { agentId: string; startedAt: Date; kills: number; deaths: number }[], weeks: Date[]) {
  const rows = new Map<string, { kills: number[]; total: number; deaths: number }>()
  for (const clip of clips) {
    const week = weeks.findLastIndex((start) => clip.startedAt >= start)
    if (week < 0) continue
    const row = rows.get(clip.agentId) ?? { kills: weeks.map(() => 0), total: 0, deaths: 0 }
    row.kills[week] += clip.kills
    row.total += clip.kills
    row.deaths += clip.deaths
    rows.set(clip.agentId, row)
  }
  return rows
}
