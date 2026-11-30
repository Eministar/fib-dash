/**
 * Namensschema für Anzeigenamen und Discord-Nicknames: `FIB-01 | Max Mustermann`.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { formatLinkedAgentDisplayName, serviceNumberLabel } from '../src/lib/agents/user-display-name'

const agent = { badgeNumber: '1', firstName: 'Max', lastName: 'Mustermann' }

test('Dienstnummer und Name, getrennt durch einen Strich', () => {
  assert.equal(formatLinkedAgentDisplayName(agent, ''), 'FIB-01 | Max Mustermann')
  assert.equal(formatLinkedAgentDisplayName({ ...agent, badgeNumber: '101' }, 'FIB-'), 'FIB-101 | Max Mustermann')
  assert.equal(formatLinkedAgentDisplayName({ ...agent, badgeNumber: 'FIB-27' }, 'FIB-'), 'FIB-27 | Max Mustermann')
})

test('Eigenes Präfix aus den Einstellungen', () => {
  assert.equal(formatLinkedAgentDisplayName(agent, 'LSPD'), 'LSPD-01 | Max Mustermann')
  assert.equal(serviceNumberLabel('7', 'FIB-'), 'FIB-07')
})

test('Uprank-Sperre oder Beurlaubung behalten die Markierung', () => {
  assert.equal(formatLinkedAgentDisplayName({ ...agent, onLeave: true }, ''), '[X] FIB-01 | Max Mustermann')
})

test('Ohne Dienstnummer bleibt nur der Name', () => {
  assert.equal(formatLinkedAgentDisplayName({ ...agent, badgeNumber: '' }, ''), 'Max Mustermann')
  assert.equal(serviceNumberLabel('', 'FIB-'), '')
})

test('Gekündigte Dienstnummern zeigen den Marker nicht', () => {
  assert.equal(serviceNumberLabel('12__terminated__abc', 'FIB-'), 'FIB-12')
})
