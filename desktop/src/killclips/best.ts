type Rated = { agentId: string; startedAt: string; kills: number; likes: number; dislikes: number }

export const WEEK_MS = 7 * 864e5
const MAX_CLIPS = 12
/** Damit nicht ein Agent das ganze Video füllt. */
const MAX_PER_AGENT = 3

/** Die besten Clips der letzten sieben Tage: nach Stimmen, bei Gleichstand nach Kills. */
export function bestOfWeek<T extends Rated>(clips: T[], now = Date.now()): T[] {
  const perAgent = new Map<string, number>()
  return clips
    .filter((clip) => clip.kills > 0 && now - Date.parse(clip.startedAt) < WEEK_MS)
    .sort((a, b) => (b.likes - b.dislikes) - (a.likes - a.dislikes) || b.kills - a.kills)
    .filter((clip) => {
      const count = (perAgent.get(clip.agentId) ?? 0) + 1
      perAgent.set(clip.agentId, count)
      return count <= MAX_PER_AGENT
    })
    .slice(0, MAX_CLIPS)
}
