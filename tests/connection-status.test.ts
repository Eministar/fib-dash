import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isConnectionError } from '../src/lib/core/connection-status'

test('Ausfall eines Fremdsystems gilt nicht als Ausfall des eigenen Servers', () => {
  assert.equal(isConnectionError(new Error('Das LSPD-Panel ist gerade nicht erreichbar.'), 503), false)
  assert.equal(isConnectionError(new Error('LSPD antwortet nicht'), 502), false)
})

test('Netzfehler, Proxy-Fehlerseite und 500 gelten als Verbindungsproblem', () => {
  assert.equal(isConnectionError(new TypeError('Failed to fetch')), true)
  assert.equal(isConnectionError(new SyntaxError('Unexpected token <'), 502), true)
  assert.equal(isConnectionError(new Error('Serverfehler'), 500), true)
})
