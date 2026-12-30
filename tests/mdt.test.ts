import { buildCheck, type OwnVehicle } from '../src/lib/mdt/check'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { buildImportDraft, draftChanges, importSourceKey, parseImportDraft, type SyncedDraft } from '../src/lib/investigations/fib-code-import'
import {
  affiliationFamilies, buildDirectory, matchFamilies, isMdtIdentifier, matchPersons, mdtCaseNumber, payloadFromMdtCase, searchVehicles, splitName,
  type LocalPerson, type MdtCaseFull, type MdtProfile, type MdtVehicle, type MdtWarrant,
} from '../src/lib/mdt/mdt'

const profile = (identifier: string, firstname: string, lastname: string, extra: Partial<MdtProfile> = {}): MdtProfile => ({
  identifier, firstname, lastname, name: `${firstname} ${lastname}`, dateofbirth: null, sex: 'male', height: 180,
  job: null, badge_number: null, online: false, active_warrants: 0, ...extra,
})
const local = (id: string, firstName: string, lastName: string, extra: Partial<LocalPerson> = {}): LocalPerson => ({
  id, personNumber: `PER-${id}`, identifier: null, firstName, lastName, alias: null, dateOfBirth: null, occupation: null, organization: null,
  wanted: false, dangerous: false, photoId: null, photoUrl: null, photoCrop: null, investigations: 0, ...extra,
})

test('Zuordnung: Kennung schlägt Name, Namensvettern bleiben offen', () => {
  const profiles = [profile('char1:a', 'Karl', 'Krimi'), profile('char1:b', 'Max', 'Muster'), profile('char2:b', 'Max', 'Muster'), profile('char1:d', 'José', 'Pérez', { dateofbirth: '1990-01-01' })]
  const matches = matchPersons(profiles, [
    local('1', 'Falscher', 'Name', { identifier: 'char1:a' }),
    local('2', 'Karl', 'Krimi'), // Kennung ist schon vergeben
    local('3', 'Max', 'Muster'), // zwei Kandidaten im MDT
    local('4', 'jose', 'PEREZ'),
    local('5', 'Unbekannt', 'Person', { identifier: 'Ausweis 12' }),
  ])
  assert.deepEqual([...matches], [['1', { identifier: 'char1:a', by: 'identifier' }], ['4', { identifier: 'char1:d', by: 'name' }]])
  assert.equal(matchPersons(profiles, [local('4', 'José', 'Pérez', { dateOfBirth: '1991-02-02T00:00:00.000Z' })]).size, 0)
})

test('Register: jede Person einmal, Suche über Name und Kennzeichen, Fahndung aus Haftbefehlen', () => {
  const input = {
    profiles: [profile('char1:a', 'Karl', 'Krimi'), profile('char1:b', 'Berta', 'Brav')],
    warrants: [{ id: 1, active: true, person: { identifier: 'char1:a', name: 'Karl Krimi' } }, { id: 2, active: false, person: { identifier: 'char1:b', name: 'Berta Brav' } }] as MdtWarrant[],
    vehicles: [{ plate: 'ABC 123', owner: { identifier: 'char1:b', name: 'Berta Brav' } }] as MdtVehicle[],
    persons: [local('1', 'Karl', 'Krimi'), local('2', 'Nur', 'Hier')],
  }
  const all = buildDirectory(input)
  assert.deepEqual(all.items.map((row) => [row.key, row.personId]), [['2', '2'], ['char1:a', '1'], ['char1:b', null]])
  assert.deepEqual(buildDirectory({ ...input, search: 'krimi karl' }).items.map((row) => row.key), ['char1:a'])
  assert.deepEqual(buildDirectory({ ...input, search: 'abc12' }).items.map((row) => row.key), ['char1:b'])
  assert.deepEqual(buildDirectory({ ...input, search: 'char1:b' }).items.map((row) => row.key), ['char1:b'])
  // Kurze Eingaben dürfen nicht mitten in der Kennung treffen.
  assert.equal(buildDirectory({ ...input, search: 'har' }).total, 0)
  assert.deepEqual(buildDirectory({ ...input, wantedOnly: true }).items.map((row) => row.activeWarrants), [1])
  assert.deepEqual([buildDirectory({ ...input, limit: 1 }).total, buildDirectory({ ...input, limit: 1 }).items.length], [3, 1])
})

test('Eingaben: Aktennummer oder Einsatzcode, Kennung ohne Pfadtricks', () => {
  assert.equal(mdtCaseNumber(' #5524 '), 5524)
  assert.equal(mdtCaseNumber('0'), null)
  assert.equal(mdtCaseNumber('1'.repeat(60)), null)
  assert.ok(isMdtIdentifier('char1:abcdef123'))
  for (const bad of ['...', '../v1/me', 'a?b=c', '', null]) assert.equal(isMdtIdentifier(bad), false)
  assert.deepEqual(splitName('Karl Heinz Krimi'), { first: 'Karl Heinz', last: 'Krimi' })
})

test('MDT-Akte wird zu einem gültigen Import-Entwurf', () => {
  const file: MdtCaseFull = {
    id: 5524, title: 'LSPD-Karl Krimi', department: 'LSPD', status: 'Offen', finalized: true, is_test: false,
    incident: { date: '2026-12-24', time: '20:15', postal_code: '4000' }, affiliation: 'Ballas',
    created_by: { identifier: 'char1:o', name: 'Max Muster' }, created_at: '2026-12-24T20:00:00.000Z', updated_at: null,
    criminals: [{ identifier: 'char1:a', name: 'Karl Heinz Krimi', totals: { offenses: 1, fine: 500, jail_time: 0 }, offenses: [{ id: 1, name: 'Rasen', paragraph: '§1', fine: 500, jail_time: 0 }] }],
    civilians: [{ identifier: 'char1:x', name: null, censored: true }], officers: [{ identifier: 'char1:o', name: 'Max Muster' }], trainers: [],
    totals: { offenses: 1, fine: 500, jail_time: 0 },
    vehicles: [{ plate: 'ABC 123', model: 'sultan', model_label: 'Sultan', owner: { identifier: 'char1:a', name: 'Karl Krimi' } }],
    items: [{ id: 1, item: 'weed', label: 'Gras', amount: 5, returned: false }],
    evidence: [{ id: 1, url: 'https://bild.example/1.png', description: 'Tatort', street: 'Strawberry', taken_at: null, added_by: null }],
    linked_cases: [], warrants: [],
  }
  const payload = payloadFromMdtCase(file, new Map([['char1:a', { first: 'Karl', last: 'Heinz Krimi' }]]))
  assert.equal(importSourceKey(payload), 'nerov:5524')
  const draft = parseImportDraft(JSON.parse(JSON.stringify(buildImportDraft(payload))))
  // Zensierte Personen haben keinen Namen und werden ausgelassen.
  assert.deepEqual(draft.persons, [{ firstName: 'Karl', lastName: 'Heinz Krimi', identifier: 'char1:a', role: 'SUSPECT', note: '- §1 Rasen (500 $)' }])
  assert.equal(draft.occurredTime, '20:15')
  assert.match(draft.report, /\[Tatort\]\(https:\/\/bild\.example\/1\.png\) \(Strawberry\)/)
  assert.deepEqual(draft.items, [{ title: 'Gras', quantity: 5 }])
})

test('Abgleich: eigene Änderungen bleiben, Neues aus dem MDT kommt dazu', () => {
  const before: SyncedDraft = {
    title: 'FIB-Karl', summary: 'Alt', status: 'OPEN', priority: 'NORMAL', occurredDate: '2026-12-24', occurredTime: '20:15', location: '', report: 'Bericht', dossierId: '',
    persons: [{ firstName: 'Karl', lastName: 'Krimi', identifier: 'char1:a', role: 'SUSPECT', note: '- Rasen' }],
    vehicles: [{ plate: '0 1', model: '', owner: '' }], items: [{ title: 'Gras', quantity: 5 }], dossierIds: ['d1'],
  }
  const after: SyncedDraft = {
    ...before, title: 'FIB-Karl Krimi', summary: 'Neu', status: 'CLOSED',
    persons: [{ ...before.persons[0], note: '- Rasen\n- Raub' }, { firstName: 'Eva', lastName: 'Neu', identifier: 'char1:b', role: 'SUSPECT', note: '' }],
    vehicles: [...before.vehicles, { plate: '01', model: '', owner: '' }], dossierIds: ['d1', 'd2'],
  }
  const untouched = draftChanges(before, after, { title: 'FIB-Karl', status: 'OPEN', summary: 'Alt' })
  assert.deepEqual([untouched.title, untouched.status, untouched.summary], ['FIB-Karl Krimi', 'CLOSED', 'Neu'])
  assert.deepEqual(untouched.persons.map((person) => person.identifier), ['char1:b'])
  assert.deepEqual(untouched.notes, [{ identifier: 'char1:a', role: 'SUSPECT', before: '- Rasen', after: '- Rasen\n- Raub' }])
  assert.deepEqual([untouched.vehicles.map((vehicle) => vehicle.plate), untouched.items, untouched.dossierIds], [['01'], [], ['d2']])

  const edited = draftChanges(before, after, { title: 'Eigener Titel', status: 'ARCHIVED', summary: 'Eigener Text' })
  assert.deepEqual([edited.title, edited.status, edited.summary], ['Eigener Titel', null, 'Eigener Text'])
})

test('Fahrzeugsuche: Kennzeichen, Halter, Fahndung und vorhandene Akte', () => {
  const vehicles = [
    { plate: 'ABC 123', model: 'sultan', model_label: 'Sultan', owner: { identifier: 'char1:b', name: 'Berta Brav' }, wanted: { active: true, status: 'open', reason: null } },
    { plate: 'XYZ 9', model: 'bati', model_label: null, owner: null, wanted: null },
  ] as MdtVehicle[]
  const plates = (search: string, wantedOnly = false) => searchVehicles({ vehicles, own: [{ id: 'v1', plate: 'abc 123' }, { id: 'v2', plate: null }, { id: 'v3', plate: 'XYZ9' }], search, wantedOnly, limit: 10 }).items.map((item) => [item.plate, item.vehicleId])
  assert.deepEqual(plates('abc12'), [['ABC 123', 'v1']])
  assert.deepEqual(plates('brav sultan'), [['ABC 123', 'v1']])
  assert.deepEqual(plates('bati'), [['XYZ 9', null]])
  assert.equal(plates('').length, 2)
  assert.deepEqual(plates('', true), [['ABC 123', 'v1']])
})

test('Zugehörigkeit: Familien ja, Zivilisten, Behörden und leere Angaben nein', () => {
  for (const none of [null, '', '/', '-', 'Zivi', 'ZIVIL', 'Zivilisten', 'keine', 'LSPD']) assert.deepEqual(affiliationFamilies(none), [], String(none))
  assert.deepEqual(affiliationFamilies('Veto / inoffi MG13'), ['Veto', 'inoffi MG13'])
  const dossiers = [{ title: 'Familie Veto' }, { title: 'MG-13' }, { title: 'Los Muertos' }, { title: 'Zivilist' }]
  const titles = (affiliation: string) => matchFamilies(affiliation, dossiers).map((dossier) => dossier.title)
  assert.deepEqual(titles('veto / inoffi mg13'), ['Familie Veto', 'MG-13'])
  assert.deepEqual(titles('LOS MUERTOS'), ['Los Muertos'])
  assert.deepEqual(titles('Muertos'), [])
  assert.deepEqual(titles('Zivilist'), [])
})

test('Fahndungs-Check: Haftbefehle und Fahrzeuge zur Person, Kennzeichen ohne gefundenen Halter extra', () => {
  const vehicle = (plate: string, identifier: string | null, active = false) => ({
    plate, model: 'sultan', model_label: 'Sultan', type: 'car', stored: false,
    owner: identifier ? { identifier, name: 'Karl Krimi' } : null, wanted: active ? { active, status: 'active', reason: 'Raub' } : null,
  })
  const warrant = (id: number, identifier: string, active: boolean) => ({
    id, person: { identifier, name: null }, type: 'arrest', status: 'x', active, priority: 'high', description: `Befehl ${id}`, created_by: null, created_at: '2026-12-01',
  })
  const own = (plate: string, ownerPersonId: string | null, extra: Partial<OwnVehicle> = {}): OwnVehicle =>
    ({ plate, model: 'Blista', stolen: false, wanted: false, ownerPersonId, ownerPerson: null, ...extra })
  const vehicles = [vehicle('KRIMI 1', 'char1:a', true), vehicle('KRIMI 2', 'char1:a'), vehicle('KRIMI 9', null), vehicle('ANDERS', 'char1:b')]
  const warrants = [warrant(1, 'char1:a', true), warrant(2, 'char1:a', false), warrant(3, 'char1:b', true)]
  const { items } = buildDirectory({ profiles: [profile('char1:a', 'Karl', 'Krimi')], warrants, vehicles, persons: [], search: 'krimi' })
  const check = buildCheck({
    query: 'krimi', persons: items.map((item) => ({ ...item, personId: 'p1' })), warrants, vehicles,
    own: [own('krimi 2', 'p1', { stolen: true }), own('EIGEN', 'p1'), own('KRIMI 7', 'p2', { ownerPerson: { firstName: 'Max', lastName: 'Muster' } })],
  })
  assert.equal(check.persons.length, 1)
  assert.deepEqual(check.persons[0].warrants.map((entry) => entry.id), [1])
  assert.deepEqual(check.persons[0].vehicles.map((v) => [v.plate, v.wanted, v.reason, v.stolen]), [
    ['KRIMI 1', true, 'Raub', false], ['KRIMI 2', false, null, true], ['EIGEN', false, null, false],
  ])
  assert.deepEqual(check.vehicles.map((v) => [v.plate, v.owner]), [['KRIMI 9', null], ['KRIMI 7', 'Max Muster']])
  // Zwei Buchstaben treffen nur ein genau gleiches Kennzeichen, sonst käme fast alles.
  assert.deepEqual(buildCheck({ query: 'kr', persons: [], warrants, vehicles, own: [] }).vehicles, [])
})
