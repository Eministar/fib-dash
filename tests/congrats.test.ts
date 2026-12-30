import assert from 'node:assert/strict'
import test from 'node:test'

import { anniversary, berlinTime, congratsMessage, isBirthday, isBirthdayText } from '../src/lib/agents/congrats'
import { gameDay, isPlanTime, sortPlans } from '../src/lib/duty/game-plan'

test('Jubiläen: halbes Jahr und jedes volle Jahr, sonst nichts', () => {
  assert.equal(anniversary('2025-12-30', '2026-12-30'), 'einem Jahr')
  assert.equal(anniversary('2023-12-30', '2026-12-30'), '3 Jahren')
  assert.equal(anniversary('2026-06-30', '2026-12-30'), 'einem halben Jahr')
  for (const day of ['2026-12-30', '2026-11-30', '2025-06-30', '2025-12-29', '2027-12-30']) assert.equal(anniversary(day, '2026-12-30'), null)
  // Den 31. gibt es im Juni nicht: genau ein Glückwunsch, am 30.
  assert.equal(anniversary('2025-12-31', '2026-06-30'), 'einem halben Jahr')
  assert.equal(anniversary('2024-02-29', '2025-02-28'), 'einem Jahr')
  assert.equal(anniversary('2024-02-29', '2028-02-28'), null)
})

test('Geburtstag: Schaltjahr und ungültige Tage', () => {
  assert.ok(isBirthday('02-29', '2027-02-28') && isBirthday('02-29', '2028-02-29') && !isBirthday('02-29', '2028-02-28'))
  assert.ok(isBirthdayText('02-29') && isBirthdayText('12-31'))
  for (const value of ['02-30', '13-01', '00-10', '04-31', '4-1', null, 5]) assert.ok(!isBirthdayText(value))
})

test('Glückwunsch erwähnt nur die Gefeierten und bleibt sonst still', () => {
  const now = new Date('2026-12-30T10:00:00Z')
  const agent = { firstName: 'Max', lastName: 'Muster', discordId: '1', hireDate: new Date('2025-12-30T08:00:00Z'), birthday: '12-30' }
  const other = { ...agent, firstName: 'Eva', discordId: '2', hireDate: new Date('2026-12-01T08:00:00Z'), birthday: null }
  const message = congratsMessage([agent, other], now)
  assert.deepEqual(message?.allowed_mentions, { parse: [], users: ['1'] })
  const text = JSON.stringify(message)
  assert.ok(text.includes('hat heute Geburtstag') && text.includes('seit einem Jahr beim FIB') && !text.includes('Eva'))
  assert.equal(congratsMessage([other], now), null)
  assert.ok(JSON.stringify(congratsMessage(Array(90).fill(agent), now)).length < 4000 * 1.5)
})

test('Wer zockt heute: Spieltag bis 5 Uhr, Sortierung über Mitternacht', () => {
  assert.deepEqual(berlinTime(new Date('2026-07-01T22:30:00Z')), { day: '2026-07-02', time: '00:30' })
  assert.equal(gameDay(new Date('2026-12-31T01:00:00Z')), '2026-12-30')
  assert.equal(gameDay(new Date('2026-12-31T04:30:00Z')), '2026-12-31')
  assert.deepEqual(sortPlans([{ time: '00:30' }, { time: '20:00' }, { time: '23:00' }]).map((plan) => plan.time), ['20:00', '23:00', '00:30'])
  assert.ok(isPlanTime('20:00') && !isPlanTime('24:00') && !isPlanTime('8:00') && !isPlanTime(null))
})
