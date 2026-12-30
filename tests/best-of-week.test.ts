import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bestOfWeek } from '../desktop/src/killclips/best'

test('Beste der Woche: Stimmen vor Kills, höchstens drei je Agent, nur sieben Tage und nur mit Kill', () => {
  const now = Date.parse('2026-12-30T12:00:00Z')
  const clip = (id: string, agentId: string, days: number, kills: number, likes = 0, dislikes = 0) =>
    ({ id, agentId, startedAt: new Date(now - days * 864e5).toISOString(), kills, likes, dislikes })
  const ids = (clips: { id: string }[]) => clips.map((entry) => entry.id)
  assert.deepEqual(ids(bestOfWeek([
    clip('alt', 'b', 8, 9, 9), clip('tod', 'b', 1, 0, 9), clip('viele-kills', 'b', 1, 5),
    clip('a1', 'a', 1, 1, 4), clip('a2', 'a', 2, 1, 3), clip('a3', 'a', 3, 1, 2), clip('a4', 'a', 3, 1, 1),
    clip('unbeliebt', 'c', 1, 6, 1, 3),
  ], now)), ['a1', 'a2', 'a3', 'viele-kills', 'unbeliebt'])
  assert.equal(bestOfWeek(Array.from({ length: 30 }, (_, i) => clip(String(i), String(i), 1, 1)), now).length, 12)
})
