/** Zuordnung der Werkzeuge, Rechte und gespeicherte Einstellungen. */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { PERSONAL_APPS, dashboardAreas } from '../src/lib/dashboard-areas'
import {
  STATIC_APPS,
  isAppAvailable,
  isSafeInternalPath,
  resolveAppForPath,
  unitApps,
} from '../src/lib/os/registry'
import { defaultPreferences, sanitizePreferences } from '../src/lib/os/preferences'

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
  const visible = STATIC_APPS.filter((app) => isAppAvailable(app, none)).map((app) => app.id)
  assert.ok(visible.includes('ordnungen'), 'Ordnungen sind für jeden Angemeldeten')
  assert.ok(!visible.includes('admin-users'))
  assert.ok(!visible.includes('leadership-groups'))
  assert.ok(!visible.includes('bodycam'))
})

test('Menü: jedes Werkzeug steht in genau einem Bereich, leere Bereiche entfallen', () => {
  const units = unitApps([{ key: 'SRU', name: 'SRU', description: null, color: '#112233', icon: 'x', href: '/units/SRU', modules: [] }])
  const listed = dashboardAreas([...STATIC_APPS, ...units]).flatMap((area) => area.apps.map((app) => app.id))
  assert.equal(new Set(listed).size, listed.length)
  const elsewhere = [...PERSONAL_APPS]
  assert.deepEqual([...listed, ...elsewhere].sort(), [...STATIC_APPS, ...units].map((app) => app.id).sort())
  assert.deepEqual(dashboardAreas([]), [])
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
