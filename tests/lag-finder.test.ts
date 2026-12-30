import assert from 'node:assert/strict'
import test from 'node:test'

import { analyseLag, type LagCause, type LagSample } from '../desktop/src/lag'

const good: Omit<LagSample, 't'> = { active: true, fps: 75, hang: 60, gpu: 70, cpu: 40, ram: 60, server: 18, internet: 9 }
/** Zehn Minuten Spiel; `change` verändert die Sekunden 300 bis 319. */
const play = (change: Partial<LagSample>, base: Partial<LagSample> = {}) =>
  Array.from({ length: 600 }, (_, t): LagSample => ({ ...good, ...base, t, ...(t >= 300 && t < 320 ? change : {}) }))

test('Lag-Finder nennt die richtige Ursache', () => {
  const cases: [LagCause | null, Partial<LagSample>][] = [
    [null, {}],
    ['internet', { internet: -1, server: -1 }],
    ['internet', { internet: 200, server: 220, fps: 20 }],
    ['server', { server: 180 }],
    ['gpu', { fps: 25, gpu: 99 }],
    ['ram', { fps: 25, ram: 97 }],
    ['cpu', { fps: 25, cpu: 98 }],
    ['game', { hang: 900 }],
  ]
  for (const [cause, change] of cases) {
    const report = analyseLag(play(change))
    assert.equal(report?.cause, cause, JSON.stringify(change))
    if (cause) assert.deepEqual([report!.bad[cause], report!.moments.length, report!.moments[0].from, report!.moments[0].seconds], [20, 1, 300, 20])
  }
})

test('Lag-Finder lässt sich nicht täuschen', () => {
  // Herausgetabbt, Ladebildschirm, einzelne verlorene Pakete, Server ohne Ping-Antwort.
  assert.equal(analyseLag(play({ active: false, fps: 0, hang: 9000 }))?.cause, null)
  assert.equal(analyseLag(play({}).map((s) => (s.t < 100 ? { ...s, fps: 5, hang: 3000 } : s)))?.cause, null)
  assert.equal(analyseLag(play({}).map((s) => (s.t % 10 ? s : { ...s, internet: -1 })))?.cause, null)
  const silent = analyseLag(play({}, { server: -1 }))
  assert.deepEqual([silent?.cause, silent?.ping], [null, null])
  // Zu kurz oder leer.
  assert.equal(analyseLag(play({}).slice(0, 150)), null)
  assert.equal(analyseLag([]), null)
  // Das Hauptmenü zählt nicht: Erst ab der Verbindung läuft die Ladezeit.
  assert.equal(analyseLag(play({}).map((s) => (s.t < 200 ? { ...s, server: null, fps: 10 } : s)))?.cause, null)
})
