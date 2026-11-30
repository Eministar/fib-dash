/**
 * Tastenkürzel von FIB OS.
 *
 * Systemkürzel nutzen eine eigene Modifier-Taste, damit Browser-Kürzel
 * (Strg+W, Strg+T, Strg+L …) unangetastet bleiben:
 * - Windows/Linux: Alt (ohne Strg – sonst wäre es AltGr und würde @, € usw. blockieren)
 * - macOS: Control (Option erzeugt auf deutschen Tastaturen @, ~, …)
 *
 * Verglichen wird `event.code` (physische Taste), damit QWERTZ und QWERTY
 * dieselben Kürzel haben und macOS-Sonderzeichen nicht stören.
 */

export type ShortcutId =
  | 'search' | 'launchpad' | 'missionControl' | 'showDesktop' | 'nextWindow' | 'previousWindow'
  | 'closeWindow' | 'minimizeWindow' | 'toggleMaximize' | 'toggleFullscreen' | 'snapLeft' | 'snapRight'
  | 'newWindow' | 'settings' | 'notifications' | 'lock'
  | 'workspace1' | 'workspace2' | 'workspace3' | 'workspace4' | 'workspace5' | 'workspace6'
  | 'moveToWorkspace1' | 'moveToWorkspace2' | 'moveToWorkspace3' | 'moveToWorkspace4' | 'moveToWorkspace5' | 'moveToWorkspace6'

export interface ShortcutDef {
  id: ShortcutId
  label: string
  group: 'Allgemein' | 'Fenster' | 'Arbeitsflächen'
  code: string
  /** `system`: Alt bzw. ⌃. `primary`: Strg bzw. ⌘ (nur für die Suche, wie überall üblich). */
  modifier: 'system' | 'primary'
  shift?: boolean
}

const workspaceShortcuts = (n: 1 | 2 | 3 | 4 | 5 | 6): ShortcutDef[] => [
  { id: `workspace${n}`, label: `Arbeitsfläche ${n}`, group: 'Arbeitsflächen', code: `Digit${n}`, modifier: 'system' },
  { id: `moveToWorkspace${n}`, label: `Fenster auf Arbeitsfläche ${n}`, group: 'Arbeitsflächen', code: `Digit${n}`, modifier: 'system', shift: true },
]

export const SHORTCUTS: ShortcutDef[] = [
  { id: 'search', label: 'FIB Search', group: 'Allgemein', code: 'KeyK', modifier: 'primary' },
  { id: 'launchpad', label: 'Programme', group: 'Allgemein', code: 'KeyP', modifier: 'system' },
  { id: 'missionControl', label: 'Fensterübersicht', group: 'Allgemein', code: 'ArrowUp', modifier: 'system' },
  { id: 'showDesktop', label: 'Schreibtisch anzeigen', group: 'Allgemein', code: 'ArrowDown', modifier: 'system' },
  { id: 'notifications', label: 'Mitteilungszentrale', group: 'Allgemein', code: 'KeyN', modifier: 'system', shift: true },
  { id: 'settings', label: 'Systemeinstellungen', group: 'Allgemein', code: 'Comma', modifier: 'system' },
  { id: 'lock', label: 'Bildschirm sperren', group: 'Allgemein', code: 'KeyL', modifier: 'system', shift: true },
  { id: 'nextWindow', label: 'Nächstes Fenster', group: 'Fenster', code: 'KeyJ', modifier: 'system' },
  { id: 'previousWindow', label: 'Vorheriges Fenster', group: 'Fenster', code: 'KeyJ', modifier: 'system', shift: true },
  { id: 'newWindow', label: 'Neues Fenster der App', group: 'Fenster', code: 'KeyN', modifier: 'system' },
  { id: 'closeWindow', label: 'Fenster schließen', group: 'Fenster', code: 'KeyW', modifier: 'system' },
  { id: 'minimizeWindow', label: 'Fenster minimieren', group: 'Fenster', code: 'KeyM', modifier: 'system' },
  { id: 'toggleMaximize', label: 'Fenster maximieren', group: 'Fenster', code: 'Enter', modifier: 'system' },
  { id: 'toggleFullscreen', label: 'Vollbild', group: 'Fenster', code: 'Enter', modifier: 'system', shift: true },
  { id: 'snapLeft', label: 'Links anordnen', group: 'Fenster', code: 'ArrowLeft', modifier: 'system', shift: true },
  { id: 'snapRight', label: 'Rechts anordnen', group: 'Fenster', code: 'ArrowRight', modifier: 'system', shift: true },
  ...workspaceShortcuts(1),
  ...workspaceShortcuts(2),
  ...workspaceShortcuts(3),
  ...workspaceShortcuts(4),
  ...workspaceShortcuts(5),
  ...workspaceShortcuts(6),
]

export interface KeyLike {
  code: string
  key?: string
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
}

export function isMacPlatform(platform: string): boolean {
  return /mac|iphone|ipad|ipod/i.test(platform)
}

function systemModifier(event: KeyLike, mac: boolean) {
  return mac
    ? event.ctrlKey && !event.metaKey && !event.altKey
    : event.altKey && !event.ctrlKey && !event.metaKey
}

function primaryModifier(event: KeyLike, mac: boolean) {
  return mac
    ? event.metaKey && !event.ctrlKey && !event.altKey
    : event.ctrlKey && !event.metaKey && !event.altKey
}

export function matchShortcut(event: KeyLike, mac: boolean): ShortcutId | null {
  for (const def of SHORTCUTS) {
    if (def.code !== event.code) continue
    if (Boolean(def.shift) !== event.shiftKey) continue
    const ok = def.modifier === 'system' ? systemModifier(event, mac) : primaryModifier(event, mac)
    if (ok) return def.id
  }
  return null
}

/** Ist die System-Modifier-Taste (noch) gedrückt? Für den Fensterwechsler. */
export function isSystemModifierHeld(event: KeyLike, mac: boolean) {
  return mac ? event.ctrlKey : event.altKey
}

const KEY_LABELS: Record<string, string> = {
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Enter: '↵', Comma: ',', Backquote: '`',
}

export function shortcutKeys(def: ShortcutDef, mac: boolean): string[] {
  const keys: string[] = []
  if (def.modifier === 'system') keys.push(mac ? '⌃' : 'Alt')
  else keys.push(mac ? '⌘' : 'Strg')
  if (def.shift) keys.push('⇧')
  const code = def.code
  keys.push(KEY_LABELS[code] ?? code.replace(/^Key|^Digit/, ''))
  return keys
}

export function shortcutLabel(id: ShortcutId, mac: boolean): string {
  const def = SHORTCUTS.find((item) => item.id === id)
  if (!def) return ''
  return shortcutKeys(def, mac).join(mac ? '' : '+')
}

/**
 * Auf macOS sind ⌃+Buchstabe in Textfeldern Cursor-Befehle (⌃A, ⌃E, ⌃N …).
 * Beim Tippen greifen dort deshalb nur Kürzel ohne Buchstabentaste.
 */
export function shortcutAllowedWhileTyping(id: ShortcutId, mac: boolean): boolean {
  if (id === 'search') return true
  if (!mac) return true
  const def = SHORTCUTS.find((item) => item.id === id)
  return Boolean(def && !def.code.startsWith('Key'))
}
