/**
 * Persönliche Einstellungen von FIB OS. Dieselbe Prüfung läuft im Browser und
 * im API-Endpunkt: unbekannte oder kaputte Werte fallen feldweise auf den
 * Standard zurück, statt die ganzen Einstellungen zu verwerfen.
 *
 * Hier stehen bewusst KEINE Fachdaten – nur Darstellung und Bedienung.
 */
import { z } from 'zod'

import { DEFAULT_DESKTOP_APPS, DEFAULT_DOCK_APPS } from './registry'

export const WALLPAPERS = ['bloom', 'nightfall', 'bureau', 'contour', 'grid', 'operation', 'dawn', 'graphite', 'custom'] as const
export type WallpaperId = (typeof WALLPAPERS)[number]

export const ACCENTS = ['blue', 'gold', 'steel', 'green', 'red'] as const
export type AccentId = (typeof ACCENTS)[number]

export const AUTO_LOCK_OPTIONS = [0, 5, 10, 15, 30, 60] as const
export const DOCK_SIZE = { min: 36, max: 72 } as const
export const MAX_WORKSPACES = 6
export const PREFERENCES_MAX_BYTES = 32_000

const appId = z.string().min(1).max(80).regex(/^[a-z0-9:_-]+$/i)

const desktopIcon = z.object({
  appId,
  col: z.number().int().min(0).max(60),
  row: z.number().int().min(0).max(40),
})

const customWallpaper = z.string().max(500).refine((value) => value === '' || /^https:\/\/[^\s"'()<>]+$/i.test(value))

export const preferencesSchema = z.object({
  version: z.literal(2).catch(2),
  appearance: z.object({
    theme: z.enum(['auto', 'light', 'dark']).catch('dark'),
    accent: z.enum(ACCENTS).catch('blue'),
    reduceTransparency: z.boolean().catch(false),
    /** `system` folgt `prefers-reduced-motion`. */
    motion: z.enum(['system', 'reduced', 'full']).catch('system'),
    /** Hell-Modus auch für App-Inhalte (Farbumkehr der dunklen Seiten). */
    lightAppContent: z.boolean().catch(true),
  }).catch(() => defaultPreferences().appearance),
  desktop: z.object({
    wallpaper: z.enum(WALLPAPERS).catch('bloom'),
    customWallpaperUrl: customWallpaper.catch(''),
    iconSize: z.enum(['small', 'medium', 'large']).catch('medium'),
    icons: z.array(desktopIcon).max(80).catch([]),
    showWidgets: z.boolean().catch(false),
    widgets: z.array(z.enum(['clock', 'duty', 'notifications'])).max(3).catch(['clock', 'duty', 'notifications']),
    initialized: z.boolean().catch(false),
  }).catch(() => defaultPreferences().desktop),
  dock: z.object({
    pinned: z.array(appId).max(40).catch([...DEFAULT_DOCK_APPS]),
    size: z.number().int().min(DOCK_SIZE.min).max(DOCK_SIZE.max).catch(52),
    magnification: z.boolean().catch(true),
    autohide: z.boolean().catch(false),
    showRecents: z.boolean().catch(true),
  }).catch(() => defaultPreferences().dock),
  windows: z.object({
    snapping: z.boolean().catch(true),
    restoreSession: z.boolean().catch(true),
    titleDoubleClick: z.enum(['maximize', 'minimize', 'none']).catch('maximize'),
    workspaces: z.number().int().min(1).max(MAX_WORKSPACES).catch(4),
  }).catch(() => defaultPreferences().windows),
  notifications: z.object({
    banners: z.boolean().catch(true),
    doNotDisturb: z.boolean().catch(false),
    mutedKinds: z.array(z.string().max(40)).max(30).catch([]),
  }).catch(() => defaultPreferences().notifications),
  keyboard: z.object({
    shortcuts: z.boolean().catch(true),
  }).catch(() => defaultPreferences().keyboard),
  security: z.object({
    autoLockMinutes: z.number().int().refine((value) => (AUTO_LOCK_OPTIONS as readonly number[]).includes(value)).catch(0),
  }).catch(() => defaultPreferences().security),
})

export type OsPreferences = z.infer<typeof preferencesSchema>
const PREVIOUS_DOCK_DEFAULT = 'overview,investigations,personnel,duty,calendar,ordnungen,notes'

export function defaultPreferences(): OsPreferences {
  return {
    version: 2,
    appearance: { theme: 'dark', accent: 'blue', reduceTransparency: false, motion: 'system', lightAppContent: true },
    desktop: {
      wallpaper: 'bloom',
      customWallpaperUrl: '',
      iconSize: 'medium',
      icons: [],
      showWidgets: false,
      widgets: ['clock', 'duty', 'notifications'],
      initialized: false,
    },
    dock: { pinned: [...DEFAULT_DOCK_APPS], size: 52, magnification: true, autohide: false, showRecents: true },
    windows: { snapping: true, restoreSession: true, titleDoubleClick: 'maximize', workspaces: 4 },
    notifications: { banners: true, doNotDisturb: false, mutedKinds: [] },
    keyboard: { shortcuts: true },
    security: { autoLockMinutes: 0 },
  }
}

/** Liest beliebige Eingaben robust ein. Nie eine Exception. */
export function sanitizePreferences(input: unknown): OsPreferences {
  if (!input || typeof input !== 'object') return defaultPreferences()
  const parsed = preferencesSchema.safeParse(input)
  if (!parsed.success) return defaultPreferences()
  const prefs = parsed.data
  // Version 1 stammt aus dem ersten Entwurf (macOS-Optik): Erscheinungsbild einmalig
  // auf das Fluent-Design umstellen, alle anderen Einstellungen bleiben.
  if ((input as { version?: unknown }).version !== 2) {
    const defaults = defaultPreferences()
    prefs.appearance.accent = defaults.appearance.accent
    prefs.desktop.wallpaper = defaults.desktop.wallpaper
    prefs.desktop.showWidgets = defaults.desktop.showWidgets
  }
  // Doppelte Einträge entfernen – sonst zeigt das Dock eine App zweimal.
  prefs.dock.pinned = [...new Set(prefs.dock.pinned)]
  if (prefs.dock.pinned.join(',') === PREVIOUS_DOCK_DEFAULT) prefs.dock.pinned = [...DEFAULT_DOCK_APPS]
  const seenIcons = new Set<string>()
  const seenCells = new Set<string>()
  prefs.desktop.icons = prefs.desktop.icons.filter((icon) => {
    const cell = `${icon.col}:${icon.row}`
    if (seenIcons.has(icon.appId) || seenCells.has(cell)) return false
    seenIcons.add(icon.appId)
    seenCells.add(cell)
    return true
  })
  prefs.desktop.widgets = [...new Set(prefs.desktop.widgets)]
  prefs.notifications.mutedKinds = [...new Set(prefs.notifications.mutedKinds)]
  return prefs
}

/** Startbelegung des Schreibtischs: eine Spalte mit den wichtigsten Apps. */
export function initialDesktopIcons(available: readonly string[]): OsPreferences['desktop']['icons'] {
  return DEFAULT_DESKTOP_APPS.filter((id) => available.includes(id)).map((id, row) => ({ appId: id, col: 0, row }))
}
