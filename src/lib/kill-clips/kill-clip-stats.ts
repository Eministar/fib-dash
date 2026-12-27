import { startOfWeek } from '@/lib/core/statistics'

export type ClipVotes = { likes: number; dislikes: number; myVote: -1 | 0 | 1 }

/** Stimmen je Clip; Clips ohne Stimme fehlen. */
export function countVotes(votes: { clipId: string; userId: string; value: number }[], userId: string) {
  const result = new Map<string, ClipVotes>()
  for (const vote of votes) {
    const row = result.get(vote.clipId) ?? { likes: 0, dislikes: 0, myVote: 0 }
    if (vote.value > 0) row.likes++
    else row.dislikes++
    if (vote.userId === userId) row.myVote = vote.value > 0 ? 1 : -1
    result.set(vote.clipId, row)
  }
  return result
}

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
