/**
 * Kern von FIB OS: Fenstergeometrie, App-Zuordnung, Einstellungen, Kürzel.
 * Alles reine Funktionen – die Fehler, die hier auffallen, wären im Browser
 * nur als „Fenster verschwindet hinter der Menüleiste“ sichtbar.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  clampBounds,
  fitBounds,
  missionControlLayout,
  nearestFreeCell,
  placeNewWindow,
  resizeBounds,
  restoreUnderPointer,
  snapBounds,
  snapZoneAt,
  MIN_VISIBLE_WIDTH,
  TITLEBAR_HEIGHT,
} from '../src/lib/os/geometry'
import {
  STATIC_APPS,
  isAppAvailable,
  isSafeInternalPath,
  resolveAppForPath,
  unitApps,
  visibleMenus,
  visibleRoutes,
} from '../src/lib/os/registry'
import { defaultPreferences, sanitizePreferences } from '../src/lib/os/preferences'
import { matchShortcut, shortcutAllowedWhileTyping, shortcutLabel } from '../src/lib/os/shortcuts'

const area = { x: 0, y: 28, width: 1440, height: 800 }
const limits = { minWidth: 400, minHeight: 300 }

test('Fenster bleiben greifbar: nie über der Menüleiste, Titelleiste nie außerhalb', () => {
  const above = clampBounds({ x: 100, y: -200, width: 800, height: 600 }, area, limits)
  assert.equal(above.y, area.y)

  const below = clampBounds({ x: 100, y: 5000, width: 800, height: 600 }, area, limits)
  assert.equal(below.y, area.y + area.height - TITLEBAR_HEIGHT)

  const left = clampBounds({ x: -5000, y: 100, width: 800, height: 600 }, area, limits)
  assert.equal(left.x + left.width, MIN_VISIBLE_WIDTH)

  const right = clampBounds({ x: 5000, y: 100, width: 800, height: 600 }, area, limits)
  assert.equal(right.x, area.width - MIN_VISIBLE_WIDTH)
})

test('Mindest- und Maximalgrößen gelten, aber nie größer als der Bildschirm', () => {
  const tiny = clampBounds({ x: 0, y: 40, width: 10, height: 10 }, area, limits)
  assert.equal(tiny.width, 400)
  assert.equal(tiny.height, 300)

  const huge = fitBounds({ x: 0, y: 0, width: 9000, height: 9000 }, area, limits)
  assert.deepEqual(huge, { x: 0, y: 28, width: 1440, height: 800 })

  const smallScreen = fitBounds({ x: 0, y: 0, width: 800, height: 600 }, { x: 0, y: 28, width: 360, height: 500 }, limits)
  assert.equal(smallScreen.width, 360)
})

test('Neue Fenster kaskadieren statt sich exakt zu verdecken', () => {
  const first = placeNewWindow({ width: 800, height: 600 }, area, [], limits)
  const second = placeNewWindow({ width: 800, height: 600 }, area, [first], limits)
  const third = placeNewWindow({ width: 800, height: 600 }, area, [first, second], limits)
  assert.notDeepEqual([first.x, first.y], [second.x, second.y])
  assert.notDeepEqual([second.x, second.y], [third.x, third.y])
  for (const bounds of [first, second, third]) {
    assert.ok(bounds.x >= area.x && bounds.x + bounds.width <= area.x + area.width)
    assert.ok(bounds.y >= area.y && bounds.y + bounds.height <= area.y + area.height)
  }
})

test('Einrastzonen an Rändern und Ecken', () => {
  assert.equal(snapZoneAt({ x: 2, y: 400 }, area), 'left')
  assert.equal(snapZoneAt({ x: 1438, y: 400 }, area), 'right')
  assert.equal(snapZoneAt({ x: 700, y: 30 }, area), 'maximize')
  assert.equal(snapZoneAt({ x: 2, y: 40 }, area), 'top-left')
  assert.equal(snapZoneAt({ x: 1439, y: 820 }, area), 'bottom-right')
  assert.equal(snapZoneAt({ x: 700, y: 400 }, area), null)
})

test('Split-Screen teilt den Arbeitsbereich lückenlos', () => {
  const left = snapBounds('left', area)
  const right = snapBounds('right', area)
  assert.equal(left.x + left.width, right.x)
  assert.equal(right.x + right.width, area.width)
  assert.equal(left.height, area.height)
  const quarter = snapBounds('bottom-right', area)
  assert.equal(quarter.y + quarter.height, area.y + area.height)
})

test('Größenänderung hält die Gegenkante und die Mindestgröße', () => {
  const start = { x: 200, y: 100, width: 800, height: 600 }
  const shrunk = resizeBounds(start, 'w', 700, 0, limits, area)
  assert.equal(shrunk.width, 400)
  assert.equal(shrunk.x + shrunk.width, start.x + start.width)

  const grown = resizeBounds(start, 'n', 0, -500, limits, area)
  assert.equal(grown.y, area.y, 'nicht über die Menüleiste hinaus')
  assert.equal(grown.y + grown.height, start.y + start.height)

  const se = resizeBounds(start, 'se', 5000, 5000, limits, area)
  assert.equal(se.x + se.width, area.x + area.width)
  assert.equal(se.y + se.height, area.y + area.height)
})

test('Abziehen eines maximierten Fensters behält die Zeigerposition relativ bei', () => {
  const maximized = { x: 0, y: 28, width: 1440, height: 800 }
  const restored = restoreUnderPointer({ x: 720, y: 40 }, maximized, { width: 800, height: 600 }, area)
  assert.equal(restored.width, 800)
  assert.equal(restored.x, 320)
})

test('Fensterübersicht: jedes Fenster bekommt einen Platz, verkleinert, ohne Überlappung', () => {
  const windows = Array.from({ length: 5 }, (_, index) => ({ id: `w${index}`, bounds: { x: index * 50, y: 60 + index * 30, width: 900, height: 600 } }))
  const layout = missionControlLayout(windows, area)
  assert.equal(layout.size, 5)
  const rects = windows.map((window) => {
    const slot = layout.get(window.id)!
    assert.ok(slot.scale > 0 && slot.scale <= 1)
    return { x: slot.x, y: slot.y, w: window.bounds.width * slot.scale, h: window.bounds.height * slot.scale }
  })
  for (let i = 0; i < rects.length; i += 1) {
    for (let j = i + 1; j < rects.length; j += 1) {
      const a = rects[i]
      const b = rects[j]
      const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
      assert.equal(overlap, false, `w${i} und w${j} überlappen`)
    }
  }
})

test('Schreibtischsymbole landen in der nächsten freien Zelle', () => {
  const occupied = new Set(['0:0', '0:1', '1:0'])
  assert.deepEqual(nearestFreeCell({ col: 0, row: 0 }, occupied, { cols: 5, rows: 5 }), { col: 1, row: 1 })
  assert.deepEqual(nearestFreeCell({ col: 9, row: 9 }, occupied, { cols: 5, rows: 5 }), { col: 4, row: 4 })
})

const everything = { permissions: ['investigations:view', 'agents:view', 'dashboard:view'], leadership: false, bodycam: true }

test('Pfade gehören zur App mit dem längsten Präfix', () => {
  const apps = STATIC_APPS.filter((app) => isAppAvailable(app, everything))
  assert.equal(resolveAppForPath('/investigations/123?tab=x', apps)?.id, 'investigations')
  assert.equal(resolveAppForPath('/agents/abc/timeline', apps)?.id, 'personnel')
  assert.equal(resolveAppForPath('/terminated-agents', apps)?.id, 'personnel')
  assert.equal(resolveAppForPath('/unbekannt', apps), null)

  // Bodycam-Leser ohne Aktenrecht: der Katalog gehört dann der Bodycam-App.
  const readerApps = STATIC_APPS.filter((app) => isAppAvailable(app, { permissions: [], leadership: false, bodycam: true }))
  assert.equal(resolveAppForPath('/investigations/clips', readerApps)?.id, 'bodycam')
  assert.equal(readerApps.some((app) => app.id === 'investigations'), false)
})

test('Apps ohne Recht sind unsichtbar – und versteckte Apps ersetzen keine Serverprüfung', () => {
  const none = { permissions: [], leadership: false, bodycam: false }
  const visible = STATIC_APPS.filter((app) => isAppAvailable(app, none) && !app.hidden).map((app) => app.id)
  assert.ok(visible.includes('ordnungen'), 'Ordnungen sind für jeden Angemeldeten')
  assert.ok(!visible.includes('admin-users'))
  assert.ok(!visible.includes('leadership-groups'))
  assert.ok(!visible.includes('bodycam'))
})

test('Menüs und Unterseiten folgen den Rechten', () => {
  const personnel = STATIC_APPS.find((app) => app.id === 'personnel')!
  assert.equal(visibleRoutes(personnel, ['agents:view']).some((route) => route.path === '/agents/new'), false)
  assert.equal(visibleRoutes(personnel, ['agents:view', 'agents:write']).some((route) => route.path === '/agents/new'), true)
  const investigations = STATIC_APPS.find((app) => app.id === 'investigations')!
  assert.equal(visibleMenus(investigations, ['investigations:view']).length, 0)
})

test('Units werden zu Apps mit ihren Modulen', () => {
  const [academy] = unitApps([{
    key: 'academy', name: 'FIB Academy', description: null, color: '#123456', icon: 'graduation-cap', href: '/units/academy',
    modules: [
      { key: 'academy', label: 'Academy', href: '/academy', description: 'Ausbildung' },
      { key: 'hr', label: 'HR', href: '/hr', description: 'Personal' },
    ],
  }])
  assert.equal(academy.id, 'unit:academy')
  assert.equal(resolveAppForPath('/hr/sanktionskatalog', [academy])?.id, 'unit:academy')
  assert.equal(academy.routes?.length, 2)
})

test('Nur app-interne Pfade werden geöffnet', () => {
  assert.equal(isSafeInternalPath('/agents/1'), true)
  assert.equal(isSafeInternalPath('/ordnungen'), true)
  assert.equal(isSafeInternalPath('//evil.example'), false)
  assert.equal(isSafeInternalPath('/\\evil.example'), false)
  assert.equal(isSafeInternalPath('https://evil.example'), false)
  assert.equal(isSafeInternalPath('/api/users'), false)
  assert.equal(isSafeInternalPath('/os?open=/agents'), false)
  assert.equal(isSafeInternalPath('/login'), false)
  assert.equal(isSafeInternalPath(42), false)
})

test('Einstellungen: kaputte Felder fallen einzeln auf den Standard zurück', () => {
  const prefs = sanitizePreferences({
    version: 2,
    appearance: { theme: 'neon', accent: 'gold' },
    dock: { pinned: ['overview', 'overview', 'notes'], size: 500 },
    desktop: { icons: [{ appId: 'a', col: 0, row: 0 }, { appId: 'b', col: 0, row: 0 }], customWallpaperUrl: 'javascript:alert(1)' },
    security: { autoLockMinutes: 7 },
  })
  const defaults = defaultPreferences()
  assert.equal(prefs.appearance.theme, defaults.appearance.theme)
  assert.equal(prefs.appearance.accent, 'gold')
  assert.deepEqual(prefs.dock.pinned, ['overview', 'notes'])
  assert.equal(prefs.dock.size, defaults.dock.size)
  assert.equal(prefs.desktop.icons.length, 1, 'zwei Symbole in einer Zelle')
  assert.equal(prefs.desktop.customWallpaperUrl, '')
  assert.equal(prefs.security.autoLockMinutes, 0)
  assert.deepEqual(sanitizePreferences('kaputt'), defaults)
  assert.deepEqual(sanitizePreferences(null), defaults)
})

test('Alte Einstellungen (Version 1) bekommen einmalig das neue Erscheinungsbild', () => {
  const migrated = sanitizePreferences({ version: 1, appearance: { theme: 'light', accent: 'gold' }, desktop: { wallpaper: 'nightfall' }, dock: { pinned: ['notes'] } })
  assert.equal(migrated.version, 2)
  assert.equal(migrated.appearance.accent, 'blue')
  assert.equal(migrated.desktop.wallpaper, 'bloom')
  assert.equal(migrated.appearance.theme, 'light', 'eigene Wahl hell/dunkel bleibt')
  assert.deepEqual(migrated.dock.pinned, ['notes'], 'angeheftete Apps bleiben')
  assert.equal(sanitizePreferences(migrated).appearance.accent, 'blue')
})

test('Kürzel: Alt unter Windows, ⌃ unter macOS, AltGr blockiert nichts', () => {
  const key = (code: string, mods: Partial<{ altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }>) =>
    ({ code, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...mods })

  assert.equal(matchShortcut(key('KeyW', { altKey: true }), false), 'closeWindow')
  assert.equal(matchShortcut(key('KeyW', { ctrlKey: true }), false), null, 'Strg+W bleibt beim Browser')
  // AltGr = Strg+Alt: darf kein Systemkürzel auslösen (@ auf QWERTZ ist AltGr+Q).
  assert.equal(matchShortcut(key('KeyL', { altKey: true, ctrlKey: true, shiftKey: true }), false), null)
  assert.equal(matchShortcut(key('KeyK', { ctrlKey: true }), false), 'search')
  assert.equal(matchShortcut(key('KeyK', { metaKey: true }), true), 'search')
  assert.equal(matchShortcut(key('KeyW', { ctrlKey: true }), true), 'closeWindow')
  assert.equal(matchShortcut(key('KeyW', { altKey: true }), true), null, 'Option bleibt für Sonderzeichen')
  assert.equal(matchShortcut(key('Digit3', { altKey: true, shiftKey: true }), false), 'moveToWorkspace3')
  assert.equal(shortcutAllowedWhileTyping('closeWindow', true), false)
  assert.equal(shortcutAllowedWhileTyping('missionControl', true), true)
  assert.equal(shortcutLabel('search', false), 'Strg+K')
  assert.equal(shortcutLabel('snapLeft', true), '⌃⇧←')
})
