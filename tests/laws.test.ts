import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseApiLaw, parseNotices, parseLawIndex, parseLawPage, type ApiLaw, type Lawbook } from '../src/lib/laws/fjd-parser'
import { highestPenalty, penaltiesOf, penaltyText, sumPenalties } from '../src/lib/laws/penalty'
import { changedNorm, changeText, newChanges } from '../desktop/src/law-changes'
import { lawLines, searchNorms } from '../desktop/src/law-search'
import { buildCatalog } from '../src/lib/laws/laws'
import { normalizeCharges } from '../src/lib/laws/charges-server'
import { chargeLine, mergeCharges, readCharges } from '../src/lib/investigations/charges'
import { readDraftEntries } from '../src/lib/investigations/draft-entries'
import { emptyRaidRequest, raidDocument } from '../src/lib/investigations/raid-request'
import { buildSystemPrompt, buildUserPrompt, parseEntriesPlan, parseSuggestion, readChanges } from '../src/lib/ai/ai-prompts'
import { splitText } from '../src/components/investigations/binder/a4-pages'

const INDEX = `<main><section><h2 class="x">Strafrecht und Strafverfahren</h2><ul>
<li class="a"><a class="b" href="/recht/stgb">Strafgesetzbuch<!-- --> <span class="muted">(<!-- -->StGB<!-- -->)</span></a><span class="muted text-xs">Gesetz<!-- --> · Stand <a href="/recht/bekanntmachungen/2026-001">BK-2026/001</a> vom <!-- -->26.10.2026</span></li>
</ul></section><section><h2>Verfassung</h2><ul><li><a href="/recht/gg">Grundgesetz <span>(GG)</span></a><span>Gesetz · Stand BK-2026/001</span></li></ul></section></main>`

const PAGE = `<nav aria-label="Inhaltsverzeichnis" class="n"><ul>
<li class="pt-2">Besonderer Teil</li>
<li><a href="#p9" title="§ 9 Diebstahl"><span class="tabular-nums">§ 9</span> <!-- -->Diebstahl</a></li>
<li><a href="#p13" title="§ 13 Unterlassene Hilfeleistung"><span class="tabular-nums">§ 13</span> <!-- -->Unterlassene Hilfeleistung</a></li>
</ul></nav><nav aria-label="Inhaltsverzeichnis">doppelt</nav>
<section id="p9" class="recht-norm scroll-mt-20"><h3><a href="/recht/stgb/9">§ 9 Diebstahl</a></h3><div><p><span>Wer einem anderen eine fremde Sache wegnimmt, wird mit 15 HE &amp; 4.500 $ bestraft.</span></p></div></section>
<section id="p13" class="recht-norm scroll-mt-20"><h3>§ 13 Unterlassene Hilfeleistung</h3><div><div id="p13-abs1" class="recht-abs flex"><span><a>(<!-- -->1<!-- -->)</a></span><div>Wer nicht hilft, wird bestraft.</div></div><div id="p13-abs2" class="recht-abs flex"><span><a>(2)</a></span><div>Ebenso:<ol><li>1.erstens</li></ol></div></div></div></section>`

function book(): Lawbook {
  return {
    source: 'test', syncedAt: '2026-11-14T00:00:00.000Z',
    laws: [
      { code: 'stgb', abbr: 'StGB', name: 'Strafgesetzbuch', kind: 'Gesetz', group: 'Strafrecht', status: '', url: 'https://x/recht/stgb', norms: parseLawPage(PAGE) },
      { code: 'stpo', abbr: 'StPO', name: 'Strafprozessordnung', kind: 'Ordnung', group: 'Strafrecht', status: '', url: 'https://x/recht/stpo', norms: [{ id: 'p9', number: '§ 9', title: 'Beschlagnahme', section: null, text: 'Gegenstände können beschlagnahmt werden.' }] },
    ],
  }
}

test('FJD-Übersicht: Gruppen, Kürzel, Art und Stand werden gelesen', () => {
  const laws = parseLawIndex(INDEX)
  assert.deepEqual(laws[0], { code: 'stgb', name: 'Strafgesetzbuch', abbr: 'StGB', kind: 'Gesetz', group: 'Strafrecht und Strafverfahren', status: 'BK-2026/001 vom 26.10.2026' })
  assert.equal(laws[1].abbr, 'GG')
  assert.equal(laws[1].group, 'Verfassung')
})

test('FJD-Gesetz: Nummer und Titel aus dem Inhaltsverzeichnis, Absätze und Aufzählungen als Zeilen', () => {
  const norms = parseLawPage(PAGE)
  assert.equal(norms.length, 2)
  assert.deepEqual({ ...norms[0], text: undefined }, { id: 'p9', number: '§ 9', title: 'Diebstahl', section: 'Besonderer Teil', text: undefined })
  assert.match(norms[0].text, /15 HE & 4\.500 \$ bestraft/)
  assert.equal(norms[1].text, '(1) Wer nicht hilft, wird bestraft.\n(2) Ebenso:\n• 1. erstens')
})

test('Fundstellen werden tolerant und eindeutig aufgelöst', () => {
  const catalog = buildCatalog(book(), 'fallback')
  assert.equal(catalog.resolve('stgb:p9')?.title, 'Diebstahl')
  assert.equal(catalog.resolve('§ 9 StGB')?.ref, 'stgb:p9')
  assert.equal(catalog.resolve('StGB 13')?.label, '§ 13 StGB')
  assert.equal(catalog.resolve('§ 9 StPO')?.ref, 'stpo:p9', 'StPO nicht mit StGB verwechseln')
  assert.equal(catalog.resolve('§ 99 StGB'), null)
  assert.equal(catalog.resolve('Diebstahl'), null)
  assert.equal(catalog.find('stgb:p9')?.penal, true)
  assert.equal(catalog.find('stpo:p9')?.penal, false)
})

test('Straftatbestände: nur Normen aus dem Gesetzbuch, ohne Doppelte', async () => {
  const catalog = buildCatalog(book(), 'fallback')
  const charges = await normalizeCharges(['§ 9 StGB', { ref: 'stgb:p9' }, 'stgb:p13', 'erfunden:p1', 42], catalog)
  assert.deepEqual(charges, [
    { ref: 'stgb:p9', label: '§ 9 StGB', title: 'Diebstahl' },
    { ref: 'stgb:p13', label: '§ 13 StGB', title: 'Unterlassene Hilfeleistung' },
  ])
  assert.deepEqual(await normalizeCharges([], catalog), [])
  assert.deepEqual(readCharges([{ ref: 'a', label: 'X' }, { ref: 'a', label: 'X' }, { label: 'ohne ref' }, 'x']), [{ ref: 'a', label: 'X', title: '' }])
  assert.equal(chargeLine(charges[0]), '§ 9 StGB – Diebstahl')
  assert.deepEqual(mergeCharges([charges[0]], charges).map((charge) => charge.ref), ['stgb:p9', 'stgb:p13'])
})

test('Razzia-Antrag: Tatvorwürfe je Zeile werden zur Aufzählung', () => {
  const request = { ...emptyRaidRequest('Max Muster'), target: 'Anwesen', offenses: '§ 9 StGB – Diebstahl\n§ 4 BtMG – Unerlaubter Umgang', facts: 'Sachverhalt.' }
  const doc = raidDocument(request, { reference: 'R', createdAt: new Date('2026-11-14'), attachments: [] })
  const offenses = doc.sections.find((section) => section.heading === 'III. Tatvorwurf')!
  assert.deepEqual(offenses.list, ['§ 9 StGB – Diebstahl', '§ 4 BtMG – Unerlaubter Umgang'])
  const prose = raidDocument({ ...request, offenses: 'Diebstahl in mehreren Fällen.' }, { reference: 'R', createdAt: new Date(), attachments: [] })
  assert.equal(prose.sections.find((section) => section.heading === 'III. Tatvorwurf')!.list, undefined)
})

test('KI: Gesetzbuch im Prompt, Straftatbestände und mehrere Einträge in der Antwort', () => {
  assert.match(buildSystemPrompt('investigation'), /"entries"/)
  assert.match(buildSystemPrompt('investigation'), /Kennung aus dem Abschnitt „Gesetzbuch“/)
  assert.match(buildSystemPrompt('entries', 'report'), /Teile ihn in Chronologie-Einträge auf/)
  assert.doesNotMatch(buildSystemPrompt('entry'), /Gesetzbuch/)
  assert.match(buildSystemPrompt('entry', 'message'), /"charges"/)

  const prompt = buildUserPrompt({ kind: 'entries', source: 'report', keywords: 'Bericht', laws: 'stgb:p9 = § 9 StGB Diebstahl', existingCharges: ['stgb:p9 (§ 9 StGB)'] })
  assert.ok(prompt.includes('## Gesetzbuch (FJD)'))
  assert.ok(prompt.includes('Schon in der Akte: stgb:p9'))
  assert.ok(prompt.indexOf('## Gesetzbuch') < prompt.indexOf('## Bericht des Agents'))

  const suggestion = parseSuggestion('{"title":"T","content":"C","entries":[{"title":"A","content":"B","kind":"evidence"},{"title":"","content":"x"}],"charges":["stgb:p9",3]}')
  assert.deepEqual(suggestion.entries, [{ title: 'A', content: 'B', kind: 'EVIDENCE' }])
  assert.deepEqual(suggestion.charges, ['stgb:p9'])

  assert.throws(() => parseEntriesPlan('{"entries":[]}'), /keine Einträge/)
  assert.equal(parseEntriesPlan('{"entries":[{"title":"A","content":"B","kind":"UNBEKANNT"}]}').entries[0].kind, 'NOTE')
  assert.deepEqual(readChanges({ charges: ['stgb:p9', ''] }).charges, ['stgb:p9'])
  assert.equal(readDraftEntries(Array.from({ length: 20 }, () => ({ title: 'a', content: 'b' }))).length, 12)
})

test('A4-Seiten: lange Texte werden an Satzgrenzen geteilt', () => {
  const text = `${'Ein Satz. '.repeat(150)}\n\nZweiter Absatz.`
  const parts = splitText(text, 300)
  assert.ok(parts.length > 3)
  assert.ok(parts.every((part) => part.length <= 300))
  assert.equal(parts.at(-1), 'Zweiter Absatz.')
  assert.deepEqual(splitText(''), [])
})

test('FJD-API: Kennungen und Schreibweise wie beim Auslesen der Webseite', () => {
  const law: ApiLaw = {
    gesetz: { titel: 'Strafgesetzbuch', kuerzel: 'StGB', slug: 'stgb', art: 'Gesetz', normen: 3, stand: { bekanntmachung: 'BK-2026/001', datum: '2026-10-26T13:57' }, link: 'https://fjd.kian-hahn.de/recht/stgb' },
    elemente: [
      { art: 'gliederung', titel: 'Allgemeiner Teil' },
      { art: 'norm', typ: 'Nummer im Allgemeinen Teil', nummer: '1', titel: 'Keine Strafe ohne Gesetz', anker: 'at1', status: 'gilt', inhalt: [{ t: 'text', text: 'Text.' }] },
      { art: 'gliederung', titel: 'Besonderer Teil' },
      { art: 'norm', typ: 'Paragraph', nummer: '9', titel: 'Diebstahl', anker: 'p9', status: 'gilt', inhalt: [
        { t: 'absatz', nr: '1', text: 'Wer', liste: { art: 'num', items: [{ nr: '1', text: 'stiehlt,', sub: { art: 'paren', items: [{ nr: 'a', text: 'nachts,' }] } }] }, nach: 'wird bestraft.' },
      ] },
      { art: 'norm', typ: 'Paragraph', nummer: '10', titel: '', anker: 'p10', status: 'aufgehoben', inhalt: [] },
    ],
  }
  const parsed = parseApiLaw(law, 'Strafrecht')
  assert.equal(parsed.status, 'BK-2026/001 vom 26.10.2026')
  assert.deepEqual(parsed.norms.map((norm) => [norm.id, norm.number, norm.title, norm.section]), [
    ['at1', 'AT Nr. 1', 'Keine Strafe ohne Gesetz', 'Allgemeiner Teil'],
    ['p9', '§ 9', 'Diebstahl', 'Besonderer Teil'],
    ['p10', '§ 10', '(aufgehoben)', 'Besonderer Teil'],
  ])
  assert.equal(parsed.norms[1].text, '(1) Wer\n• 1. stiehlt,\n• a) nachts,\nwird bestraft.')
  // Eine unvollständige Antwort darf kein halbes Gesetz ergeben.
  assert.throws(() => parseApiLaw({ ...law, gesetz: { ...law.gesetz, normen: 4 } }, ''), /3 von 4/)
})

test('Strafrechner: Strafmaße aus dem Wortlaut, Summe bis zum Höchstmaß', () => {
  const text = '(1) Wer schießt, ist mit einer Freiheitsstrafe von 15 HE, einer Geldstrafe von mindestens 1.500 $ zu bestrafen. Gilt ab 20 Einheiten.\n(2) Stufen:\n• 1. Freiheitsstrafe bis zu 40 HE.\n(3) Die Gebühr beträgt 900 $.'
  const penalties = penaltiesOf({ ref: 'waffg:p8', text })
  assert.deepEqual(penalties.map(({ where, he, money }) => [where, he, money]), [['Abs. 1', 15, 1500], ['Abs. 2 Nr. 1', 40, 0]])
  assert.deepEqual(highestPenalty(penalties), { he: 40, money: 1500 })
  assert.deepEqual(highestPenalty([]), { he: 0, money: 0 })
  // Der Allgemeine Teil nennt nur Höchstmaße.
  assert.deepEqual(penaltiesOf({ ref: 'stgb:at8', text: 'Freiheitsstrafen über 60 HE' }), [])

  assert.deepEqual(sumPenalties([{ he: 25, money: 50_000 }, { he: 25, money: 0 }]), { he: 50, money: 50_000, needsJudiciary: false })
  assert.deepEqual(sumPenalties([{ he: 60, money: 60_000 }, { he: 60, money: 60_000 }]), { he: 90, money: 65_000, needsJudiciary: true })
  assert.equal(penaltyText({ he: 15, money: 4500 }), '15 HE + 4.500 $')
})

test('Gesetzessuche: Überschrift vor Text, Paragraf genau', () => {
  const norm = (ref: string, label: string, title: string, text = '') => ({ ref, label, title, text })
  const norms = [norm('a', '§ 1 WaffG', 'Zweck', 'Schutz vor Diebstahl'), norm('b', '§ 9 StGB', 'Diebstahl'), norm('c', '§ 90 StGB', 'Übung')]
  const refs = (query: string) => {
    const { head, body } = searchNorms(norms, query)
    return [head.map((n) => n.ref), body.map((n) => n.ref)]
  }
  assert.deepEqual(refs('diebstahl'), [['b'], ['a']])
  assert.deepEqual(refs('§ 9'), [['b'], []])
  assert.deepEqual(refs('ubung stgb'), [['c'], []])
})

test('Normtext: Absätze und Aufzählungen mit ihrem Zeichen', () => {
  const lines = lawLines('Einleitung (1) im Satz\n(2a) Absatz\n• 1. Ziffer\n• a) Buchstabe\n• III)Römisch\n• (c)Klammer\n• Punkt (FJD)')
  assert.deepEqual(lines.map(({ mark, item, text }) => [mark, item, text]), [
    ['', false, 'Einleitung (1) im Satz'],
    ['(2a)', false, 'Absatz'],
    ['1.', true, 'Ziffer'],
    ['a)', true, 'Buchstabe'],
    ['III)', true, 'Römisch'],
    ['(c)', true, 'Klammer'],
    ['•', true, 'Punkt (FJD)'],
  ])
})

test('Gesetzesänderungen: neueste zuerst, lesbarer Text, beim ersten Start nichts neu', () => {
  const change = (gesetz: string, zeichen: string, fundstelle: string, stichwort: string) => ({ gesetz, zeichen, fundstelle, stichwort })
  const changes = parseNotices({ bekanntmachungen: [
    { nummer: 'BK-2026/001', datum: '2026-10-26T13:57', aenderungen: [] },
    { nummer: 'BK-2026/002', datum: '2026-10-27T08:41', aenderungen: [change('StPO', '~', '§ 15 Abs. 2', 'Belehrung')] },
    { nummer: 'BK-2026/004', datum: '2026-11-06T10:38', aenderungen: [change('AnwG', '+', '§ 1a', 'Neue Vorschrift – Anwaltsreferat')] },
  ] })
  assert.deepEqual(changes.map(changeText), ['§ 1a AnwG ist neu: Anwaltsreferat', '§ 15 Abs. 2 StPO wurde geändert: Belehrung'])
  assert.deepEqual(changes.map(changedNorm), ['§ 1a AnwG', '§ 15 StPO'])
  assert.equal(changedNorm({ ...changes[0], place: 'AT Nr. 8 Abs. 4', law: 'StGB' }), 'AT Nr. 8 StGB')
  assert.deepEqual(newChanges(changes, '2026-10-27T08:41').map((entry) => entry.law), ['AnwG'])
  assert.deepEqual(newChanges(changes, null), [])
})
