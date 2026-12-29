import assert from 'node:assert/strict'
import { test } from 'node:test'
import { playerFields } from '../src/lib/duty/player-fields'
import { newSessionStart, reconnectedDuringGap, sessionEnd } from '../src/lib/duty/playtime-rules'

const at = (time: string) => new Date(`2026-12-29T${time}:00Z`)

test('Jobwechsel: neue Sitzung beginnt nicht wieder beim Verbindungsstart', () => {
  const base = { reportedStart: at('18:00'), now: at('20:01') }
  assert.deepEqual(newSessionStart({ ...base, lastEndedAt: at('19:00'), lastOffDutyAt: at('20:00').getTime() }), at('20:00'))
  assert.deepEqual(newSessionStart({ ...base, lastEndedAt: at('19:00'), lastOffDutyAt: null }), at('19:00'))
  assert.deepEqual(newSessionStart({ ...base, lastEndedAt: null, lastOffDutyAt: null }), at('18:00'))
})

test('Beginn liegt nie in der Zukunft', () => {
  assert.deepEqual(newSessionStart({ reportedStart: at('21:00'), lastEndedAt: null, lastOffDutyAt: null, now: at('20:00') }), at('20:00'))
})

test('Ausfall zählt nicht als Dienst, normales Ende bleibt genau', () => {
  assert.deepEqual(sessionEnd(at('19:00'), at('23:00')), at('19:00'))
  assert.deepEqual(sessionEnd(at('19:00'), at('19:01')), at('19:01'))
})

test('Neuverbindung während eines Ausfalls wird erkannt', () => {
  assert.equal(reconnectedDuringGap(at('19:00'), at('20:00'), at('21:00')), true)
  assert.equal(reconnectedDuringGap(at('19:00'), at('18:00'), at('21:00')), false)
  assert.equal(reconnectedDuringGap(at('19:00'), at('19:01'), at('19:02')), false)
  assert.equal(reconnectedDuringGap(at('19:00'), null, at('21:00')), false)
})

test('Spielerdaten: Geld aus allen üblichen Formen, Status und Zugangsdaten fehlen', () => {
  const fields = playerFields({
    discordId: '1', online: true, lastHeartbeat: 'x',
    player: { name: 'Max', ping: 42, playtimeSeconds: 5400, money: { cash: 1500, bank: 20000 }, accounts: [{ name: 'black_money', money: 7 }], job: { name: 'police', grade: 3 }, token: 'geheim', ip: '1.2.3.4', favoriteCar: 'Sultan', connectedAt: '2026-12-29T18:00:00Z', leer: null },
  })
  const byLabel = Object.fromEntries(fields.map((field) => [field.label, field.value]))
  assert.deepEqual(fields.filter((field) => field.money).map((field) => [field.label, field.value]), [['Bargeld', '1.500 $'], ['Bankkonto', '20.000 $'], ['Schwarzgeld', '7 $']])
  assert.equal(byLabel['Spielzeit'], '1 Std. 30 Min.')
  assert.equal(byLabel['Favorite Car'], 'Sultan')
  assert.equal(byLabel['Job: Name'], 'police')
  assert.match(byLabel['Verbunden seit'], /19:00 Uhr$/)
  assert.equal(JSON.stringify(fields).includes('geheim') || JSON.stringify(fields).includes('1.2.3.4'), false)
  assert.equal(fields.length, 10)
})

test('Spielerdaten: leere oder kaputte Antworten ergeben keine Felder', () => {
  for (const value of [null, undefined, 'x', [], { player: null }]) assert.deepEqual(playerFields(value), [])
})
