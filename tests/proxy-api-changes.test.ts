import test from 'node:test'
import assert from 'node:assert/strict'
import { NextRequest } from 'next/server'
import { proxy } from '../src/proxy'

const call = (method: string, path: string, headers: Record<string, string>) =>
  proxy(new NextRequest(`https://example.test${path}`, { method, headers }))
const token = { authorization: 'Bearer fib_test' }

test('Schreibende API-Aufrufe bekommen eine eigene Änderungs-ID, eigene Werte zählen nicht', () => {
  const res = call('PATCH', '/api/agents/1', { ...token, 'x-change-set-id': 'vom-aufrufer-gesetzt', 'x-change-path': '/falsch' })
  const id = res.headers.get('x-change-id')
  assert.match(id ?? '', /^[0-9a-f-]{36}$/)
  assert.equal(res.headers.get('x-middleware-request-x-change-set-id'), id)
  assert.equal(res.headers.get('x-middleware-request-x-change-path'), '/api/agents/1')
})

test('Lesen, Zurücknehmen und Browser-Sitzungen bekommen keine Änderungs-ID', () => {
  assert.equal(call('GET', '/api/agents', token).headers.get('x-change-id'), null)
  assert.equal(call('POST', '/api/change-history/1/undo', token).headers.get('x-change-id'), null)
  assert.equal(call('PATCH', '/api/agents/1', {}).headers.get('x-change-id'), null)
})
