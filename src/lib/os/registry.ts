/**
 * Application Registry von FIB OS.
 *
 * Jede Anwendung beschreibt sich hier rein deklarativ: Kennung, Symbol,
 * Rechte, Fensterverhalten, Unterseiten und Menüs. Der Kern (Fenster, Dock,
 * Suche, Menüleiste) liest nur diese Daten – eine neue Anwendung braucht
 * deshalb nur einen Eintrag, keine Änderung am Betriebssystem.
 *
 * Wichtig: Die Rechte hier steuern nur, was angezeigt wird. Geprüft wird
 * weiterhin serverseitig in jeder Route und jedem API-Endpunkt.
 */
import { hasAnyPermission, hasPermission, type Permission } from '@/lib/permissions'

export type OsIconKey =
  | 'overview' | 'calendar' | 'duty' | 'notes' | 'agents' | 'rank' | 'termination'
  | 'probation' | 'sanction' | 'corruption' | 'quality' | 'investigation' | 'bodycam' | 'kummerkasten' | 'map'
  | 'agreement' | 'upload' | 'ordnung' | 'publication' | 'leadership' | 'storage' | 'logs' | 'ranks'
  | 'trainings' | 'units-admin' | 'users' | 'groups' | 'api-tokens' | 'exports' | 'admin-settings'
  | 'templates' | 'account' | 'releases' | 'desktop-app' | 'settings' | 'document' | 'statistics'
  | `unit:${string}`

/** Ruhige, behördentypische Flächenfarben – keine Neonfarben, keine Verläufe. */
export type OsTint = 'graphite' | 'navy' | 'slate' | 'oxblood' | 'olive' | 'bronze' | 'steel' | 'plum' | 'teal'

export type OsAppCategory = 'workspace' | 'personnel' | 'investigations' | 'documents' | 'units' | 'leadership' | 'admin' | 'account' | 'system'

export const OS_CATEGORY_LABELS: Record<OsAppCategory, string> = {
  workspace: 'Arbeitsplatz',
  personnel: 'Personal',
  investigations: 'Ermittlungen & Disziplin',
  documents: 'Unterlagen',
  units: 'Units',
  leadership: 'Leitung',
  admin: 'Administration',
  account: 'Konto',
  system: 'System',
}

export const OS_CATEGORY_ORDER: OsAppCategory[] = ['workspace', 'personnel', 'investigations', 'documents', 'units', 'leadership', 'admin', 'account', 'system']

export interface OsAppRoute {
  label: string
  path: string
  permission?: Permission
  keywords?: string[]
}

/** Menüpunkt einer App: Ziel in der App oder eine Seitenaktion (`?action=`). */
export interface OsMenuItem {
  label: string
  path: string
  /** Seitenaktion, z. B. „new“ öffnet den Anlage-Dialog (siehe usePageAction). */
  action?: string
  permission?: Permission
}

export interface OsAppMenu {
  label: string
  items: OsMenuItem[]
}

export interface OsWindowSpec {
  width: number
  height: number
  minWidth: number
  minHeight: number
  maxWidth?: number
  maxHeight?: number
  resizable: boolean
  maximizable: boolean
}

/** Zusätzliche Bedingungen, die erst eine Serverantwort klärt. */
export type OsAccessRequirement = 'leadership' | 'bodycam'

export interface OsAppDefinition {
  id: string
  name: string
  description: string
  icon: OsIconKey
  tint: OsTint
  /** Freie Unit-Farbe (Hex) – überschreibt den Tint für dynamische Units. */
  color?: string
  category: OsAppCategory
  /** `frame`: bestehende Seite im Fenster. `native`: eigene OS-Komponente. */
  kind: 'frame' | 'native'
  /** Startseite der App (nur `frame`). */
  path?: string
  /** Pfadpräfixe, die zu dieser App gehören. Standard: `[path]`. */
  matchPaths?: string[]
  /** Mindestens eines dieser Rechte (leer = jeder Angemeldete). */
  permissions?: Permission[]
  requires?: OsAccessRequirement
  /** Nur zeigen, wenn dem Nutzer dieses Recht FEHLT (Bodycam-Leser ohne Aktenzugriff). */
  hiddenWith?: Permission
  window: OsWindowSpec
  multiInstance: boolean
  routes?: OsAppRoute[]
  menus?: OsAppMenu[]
  keywords?: string[]
  /** Nicht in Launchpad/Suche – z. B. der Dokumentbetrachter für unbekannte Pfade. */
  hidden?: boolean
}

const STANDARD: OsWindowSpec = { width: 1180, height: 760, minWidth: 420, minHeight: 320, resizable: true, maximizable: true }
const WIDE: OsWindowSpec = { ...STANDARD, width: 1320, height: 820, minWidth: 560 }
const COMPACT: OsWindowSpec = { ...STANDARD, width: 920, height: 680 }

function frame(def: Omit<OsAppDefinition, 'kind' | 'window' | 'multiInstance'> & Partial<Pick<OsAppDefinition, 'window' | 'multiInstance'>>): OsAppDefinition {
  return { kind: 'frame', window: STANDARD, multiInstance: true, ...def }
}

/** Eigenständig in FIB OS gebaute App – arbeitet direkt mit den API-Endpunkten. */
function native(def: Omit<OsAppDefinition, 'kind' | 'window' | 'multiInstance'> & Partial<Pick<OsAppDefinition, 'window' | 'multiInstance'>>): OsAppDefinition {
  return { kind: 'native', window: { ...WIDE, minWidth: 520 }, multiInstance: true, ...def }
}

export const SETTINGS_APP_ID = 'system-settings'
export const VIEWER_APP_ID = 'viewer'

/** Alle fest eingebauten Anwendungen. Units kommen dynamisch dazu. */
export const STATIC_APPS: OsAppDefinition[] = [
  frame({
    id: 'overview', name: 'Lagezentrum', description: 'Übersicht über Dienstbetrieb, offene Vorgänge und Kennzahlen.',
    icon: 'overview', tint: 'navy', category: 'workspace', path: '/dashboard', permissions: ['dashboard:view'],
    window: WIDE, keywords: ['dashboard', 'übersicht', 'start'],
    routes: [{ label: 'Statistiken', path: '/statistics', keywords: ['kennzahlen', 'auswertung'] }],
    matchPaths: ['/dashboard', '/statistics'],
  }),
  frame({
    id: 'calendar', name: 'Dienstkalender', description: 'Termine, Einsätze und Abwesenheiten.',
    icon: 'calendar', tint: 'oxblood', category: 'workspace', path: '/calendar', permissions: ['calendar:view'],
    keywords: ['termine', 'kalender'],
  }),
  frame({
    id: 'duty', name: 'Dienstzeiten', description: 'Dienstzeiten, Ranglisten und Stempeluhr.',
    icon: 'duty', tint: 'teal', category: 'workspace', path: '/duty-times', permissions: ['duty-times:view'],
    keywords: ['stempeln', 'dienst', 'zeiten', 'leaderboard'],
  }),
  frame({
    id: 'notes', name: 'Notizen', description: 'Gemeinsame und persönliche Notizen.',
    icon: 'notes', tint: 'bronze', category: 'workspace', path: '/notes', permissions: ['notes:view'], window: COMPACT,
  }),
  native({
    id: 'personnel', name: 'Personal', description: 'Personalakten, Dienstnummern, Ränge und Ausbildungen der Agents.',
    icon: 'agents', tint: 'navy', category: 'personnel', path: '/agents', permissions: ['agents:view'], window: WIDE,
    matchPaths: ['/agents', '/terminated-agents'], keywords: ['agents', 'personalverwaltung', 'dienstnummer', 'mitarbeiter'],
    routes: [
      { label: 'Alle Agents', path: '/agents' },
      { label: 'Neuer Agent', path: '/agents/new', permission: 'agents:write', keywords: ['anlegen', 'einstellen'] },
      { label: 'Ehemalige Agents', path: '/terminated-agents', keywords: ['gekündigt', 'archiv'] },
    ],
    menus: [{
      label: 'Personal',
      items: [
        { label: 'Neuer Agent …', path: '/agents/new', permission: 'agents:write' },
        { label: 'Ehemalige Agents', path: '/terminated-agents' },
      ],
    }],
  }),
  frame({
    id: 'rank-changes', name: 'Rangänderungen', description: 'Beförderungs- und Degradierungslisten mit Abstimmung.',
    icon: 'rank', tint: 'steel', category: 'personnel', path: '/promotions', permissions: ['rank-changes:view'],
    matchPaths: ['/promotions', '/demotions'], keywords: ['beförderung', 'degradierung', 'uprank'],
  }),
  frame({
    id: 'terminations', name: 'Kündigungen', description: 'Kündigungen und Austritte.',
    icon: 'termination', tint: 'oxblood', category: 'personnel', path: '/terminations', permissions: ['terminations:view'],
  }),
  frame({
    id: 'probations', name: 'Probezeiten', description: 'Laufende Probezeiten und Bewertungen.',
    icon: 'probation', tint: 'olive', category: 'personnel', path: '/probations', permissions: ['probations:view'],
  }),
  frame({
    id: 'agreements', name: 'Vereinbarungen', description: 'Freie Verträge, Vorlagen und Unterschriften.',
    icon: 'agreement', tint: 'slate', category: 'personnel', path: '/vertraege', permissions: ['agreements:view'],
    keywords: ['verträge', 'unterschrift'],
  }),
  frame({
    id: 'investigations', name: 'Ermittlungsakten', description: 'Einsatzakten, Personen, Fahrzeuge, Beweismittel und Verknüpfungen.',
    icon: 'investigation', tint: 'navy', category: 'investigations', path: '/investigations', permissions: ['investigations:view'],
    window: WIDE, keywords: ['akten', 'ermittlungen', 'fall', 'asservat'],
    routes: [
      { label: 'Einsatzakten', path: '/investigations' },
      { label: 'Personen', path: '/investigations/persons', keywords: ['personenregister'] },
      { label: 'Fahrzeuge', path: '/investigations/vehicles', keywords: ['kennzeichen'] },
      { label: 'Familienakten', path: '/investigations/dossiers', keywords: ['familien', 'gruppierungen'] },
      { label: 'Fotos', path: '/investigations/photos' },
      { label: 'Bodycams', path: '/investigations/clips', keywords: ['clips', 'video'] },
      { label: 'Verknüpfungen', path: '/investigations/graph', keywords: ['graph', 'netzwerk'] },
      { label: 'Freigaben', path: '/investigations/shares', keywords: ['teilen', 'links'] },
    ],
    menus: [{
      label: 'Akte',
      items: [
        { label: 'Neue Ermittlung …', path: '/investigations', action: 'new', permission: 'investigations:manage' },
        { label: 'Neue Person …', path: '/investigations/persons', action: 'new', permission: 'investigations:manage' },
        { label: 'Neues Fahrzeug …', path: '/investigations/vehicles', action: 'new', permission: 'investigations:manage' },
      ],
    }],
  }),
  frame({
    id: 'bodycam', name: 'Bodycams', description: 'Bodycam-Katalog.',
    icon: 'bodycam', tint: 'graphite', category: 'investigations', path: '/investigations/clips',
    requires: 'bodycam', hiddenWith: 'investigations:view', keywords: ['clips', 'video'],
  }),
  frame({
    id: 'sanctions', name: 'Sanktionen', description: 'Sanktionen, Vier-Augen-Bestätigung und Sanktionskatalog.',
    icon: 'sanction', tint: 'oxblood', category: 'investigations', path: '/sanktionen',
    routes: [{ label: 'Sanktionskatalog', path: '/sanktionen/katalog', keywords: ['katalog', 'strafmaß'] }],
    keywords: ['disziplin', 'strafe'],
  }),
  frame({
    id: 'corruption', name: 'Korruptionskontrollen', description: 'Kontrollen, Beamte und Beweise.',
    icon: 'corruption', tint: 'plum', category: 'investigations', path: '/corruption-checks',
  }),
  frame({
    id: 'quality', name: 'Qualitätskontrollen', description: 'Qualitätskontrollen und Beamtenakten.',
    icon: 'quality', tint: 'teal', category: 'investigations', path: '/quality-checks', permissions: ['quality-checks:view'],
  }),
  frame({
    id: 'kummerkasten', name: 'Kummerkasten', description: 'Anonyme Hinweise und Beschwerden.',
    icon: 'kummerkasten', tint: 'slate', category: 'investigations', path: '/kummerkasten', permissions: ['kummerkasten:view'],
  }),
  frame({
    id: 'map', name: 'Lagekarte', description: 'Stadtkarte mit Orten, Beobachtungen und Akten.',
    icon: 'map', tint: 'olive', category: 'investigations', path: '/map', permissions: ['map:view'], window: WIDE,
    keywords: ['karte', 'orte', 'spots'],
  }),
  frame({
    id: 'ordnungen', name: 'Dienstvorschriften', description: 'Ordnungen und Dienstvorschriften des FIB.',
    icon: 'ordnung', tint: 'steel', category: 'documents', path: '/ordnungen', matchPaths: ['/ordnungen', '/dienstordnung'],
    window: COMPACT, keywords: ['ordnungen', 'dienstordnung', 'regeln', 'vorschrift'],
  }),
  frame({
    id: 'publications', name: 'Aushänge', description: 'Öffentliche Aushänge verwalten.',
    icon: 'publication', tint: 'bronze', category: 'documents', path: '/publications', permissions: ['publications:manage'],
  }),
  frame({
    id: 'uploads', name: 'Dokumente', description: 'Hochgeladene Dateien und Upload-Schlüssel.',
    icon: 'upload', tint: 'graphite', category: 'documents', path: '/uploads', permissions: ['uploads:view'],
    keywords: ['uploads', 'dateien', 'dokumentenverwaltung'],
    routes: [{ label: 'Upload-Schlüssel', path: '/uploads/keys', permission: 'uploads:manage' }],
  }),
  frame({
    id: 'leadership-groups', name: 'Ermittlungsgruppen', description: 'Vertrauliche Ermittlungsgruppen der Leitung.',
    icon: 'leadership', tint: 'navy', category: 'leadership', path: '/leadership/groups', requires: 'leadership',
  }),
  frame({
    id: 'storage-logs', name: 'Lagerlogs', description: 'Lagerbewegungen und Protokolle.',
    icon: 'storage', tint: 'olive', category: 'leadership', path: '/leadership/storage', permissions: ['storage-logs:view'],
  }),
  frame({
    id: 'logs', name: 'Protokoll', description: 'Audit-Log aller Änderungen.',
    icon: 'logs', tint: 'graphite', category: 'admin', path: '/logs', permissions: ['logs:view'], window: WIDE,
    keywords: ['audit', 'log', 'verlauf'],
  }),
  frame({ id: 'admin-ranks', name: 'Ränge', description: 'Ränge und Dienstnummernbereiche.', icon: 'ranks', tint: 'steel', category: 'admin', path: '/admin/ranks', permissions: ['ranks:manage'] }),
  frame({ id: 'admin-trainings', name: 'Ausbildungen', description: 'Ausbildungen verwalten.', icon: 'trainings', tint: 'teal', category: 'admin', path: '/admin/trainings', permissions: ['trainings:manage'] }),
  frame({ id: 'admin-units', name: 'Units verwalten', description: 'Units, Gruppen und Module.', icon: 'units-admin', tint: 'slate', category: 'admin', path: '/admin/units', permissions: ['units:manage'] }),
  frame({ id: 'admin-users', name: 'Benutzer', description: 'Benutzerkonten und Rechte.', icon: 'users', tint: 'navy', category: 'admin', path: '/admin/users', permissions: ['users:manage'] }),
  frame({ id: 'admin-groups', name: 'Benutzergruppen', description: 'Gruppen und Berechtigungen.', icon: 'groups', tint: 'plum', category: 'admin', path: '/admin/user-groups', permissions: ['groups:manage'], keywords: ['rollen', 'berechtigungen'] }),
  frame({ id: 'admin-api-tokens', name: 'API-Tokens', description: 'Zugangstoken für Integrationen.', icon: 'api-tokens', tint: 'graphite', category: 'admin', path: '/admin/api-tokens', permissions: ['groups:manage'] }),
  frame({ id: 'exports', name: 'Exporte', description: 'Datenexporte.', icon: 'exports', tint: 'olive', category: 'admin', path: '/exports', permissions: ['exports:view'] }),
  frame({
    id: 'admin-settings', name: 'Systemverwaltung', description: 'Administrative Systemeinstellungen (Discord, Automatisierung, Module).',
    icon: 'admin-settings', tint: 'oxblood', category: 'admin', path: '/admin/settings', permissions: ['settings:manage'],
    keywords: ['admin', 'einstellungen', 'discord', 'konfiguration'],
  }),
  frame({
    id: 'admin-templates', name: 'Aktenvorlagen', description: 'Vorlagen für Ermittlungsakten.',
    icon: 'templates', tint: 'steel', category: 'admin', path: '/admin/investigation-templates', permissions: ['investigations:templates'],
  }),
  frame({ id: 'account', name: 'Mein Konto', description: 'Eigenes Konto, Akte und Passwort.', icon: 'account', tint: 'graphite', category: 'account', path: '/account', window: COMPACT, multiInstance: false }),
  frame({ id: 'releases', name: 'Build-Historie', description: 'Ausgelieferte Versionen und Änderungen.', icon: 'releases', tint: 'slate', category: 'account', path: '/releases', window: COMPACT, multiInstance: false }),
  frame({ id: 'desktop-app', name: 'Desktop-App', description: 'FIB-Desktop-Client herunterladen und verbinden.', icon: 'desktop-app', tint: 'steel', category: 'account', path: '/desktop', window: COMPACT, multiInstance: false }),
  {
    id: SETTINGS_APP_ID, name: 'Systemeinstellungen', description: 'Persönliche Einstellungen von FIB OS.',
    icon: 'settings', tint: 'graphite', category: 'system', kind: 'native', multiInstance: false,
    window: { width: 860, height: 600, minWidth: 640, minHeight: 440, resizable: true, maximizable: true },
    keywords: ['einstellungen', 'präferenzen', 'erscheinungsbild', 'dunkel', 'hell', 'hintergrund', 'dock', 'tastatur'],
  },
  frame({
    id: VIEWER_APP_ID, name: 'Dokument', description: 'Zeigt Seiten, die keiner Anwendung zugeordnet sind.',
    icon: 'document', tint: 'graphite', category: 'system', path: '/dashboard', hidden: true, matchPaths: [],
  }),
]

/** Antwort von /api/navigation/units, auf das Nötigste reduziert. */
export interface UnitNavigationLike {
  key: string
  name: string
  description: string | null
  color: string
  icon: string
  href: string
  modules: { key: string; label: string; href: string; description: string }[]
}

/** Units werden zu eigenen Apps – mit ihren Modulen als Unterseiten. */
export function unitApps(units: readonly UnitNavigationLike[]): OsAppDefinition[] {
  return units.map((unit) => ({
    id: `unit:${unit.key}`,
    name: unit.name,
    description: unit.description || unit.modules.map((module) => module.label).join(', '),
    icon: `unit:${unit.icon}` as OsIconKey,
    tint: 'graphite' as const,
    color: /^#[0-9a-f]{6}$/i.test(unit.color) ? unit.color : undefined,
    category: 'units' as const,
    kind: 'frame' as const,
    path: unit.href,
    matchPaths: [unit.href, ...unit.modules.map((module) => module.href)],
    window: WIDE,
    multiInstance: true,
    routes: unit.modules.length > 1 ? unit.modules.map((module) => ({ label: module.label, path: module.href, keywords: [module.description] })) : undefined,
    keywords: unit.modules.map((module) => module.label),
  }))
}

export interface AppAccessContext {
  permissions: readonly string[]
  leadership: boolean
  bodycam: boolean
}

/** Darf der Nutzer die App sehen? (Nur Anzeige – der Server prüft selbst.) */
export function isAppAvailable(app: OsAppDefinition, context: AppAccessContext): boolean {
  const user = { permissions: [...context.permissions] }
  if (app.hidden) return true
  if (app.hiddenWith && hasPermission(user, app.hiddenWith)) return false
  if (app.requires === 'leadership' && !context.leadership) return false
  if (app.requires === 'bodycam' && !context.bodycam) return false
  if (app.permissions?.length && !hasAnyPermission(user, app.permissions)) return false
  return true
}

export function appPaths(app: OsAppDefinition): string[] {
  return app.matchPaths ?? (app.path ? [app.path] : [])
}

function pathOnly(target: string): string {
  const cut = target.search(/[?#]/)
  return cut >= 0 ? target.slice(0, cut) : target
}

/**
 * Welche App ist für einen Pfad zuständig? Der längste passende Präfix
 * gewinnt, damit „/investigations/clips“ beim Bodycam-Leser im Katalog
 * landet und nicht in den Akten.
 */
export function resolveAppForPath(target: string, apps: readonly OsAppDefinition[]): OsAppDefinition | null {
  const path = pathOnly(target)
  let best: { app: OsAppDefinition; length: number } | null = null
  for (const app of apps) {
    for (const prefix of appPaths(app)) {
      if (path === prefix || path.startsWith(`${prefix}/`)) {
        if (!best || prefix.length > best.length) best = { app, length: prefix.length }
      }
    }
  }
  return best?.app ?? null
}

/** Nur App-interne, absolute Pfade – nie fremde Hosts oder Protokolle. */
export function isSafeInternalPath(value: unknown): value is string {
  return typeof value === 'string'
    && value.startsWith('/')
    && !value.startsWith('//')
    && !/[\\\u0000-\u001f]/.test(value)
    && !value.startsWith('/api/')
    && !/^\/os(?:[/?#]|$)/.test(value)
    && !/^\/(login|setup)(?:[/?#]|$)/.test(value)
    && value.length <= 600
}

/** Menüpunkte und Unterseiten, die der Nutzer sehen darf. */
export function visibleRoutes(app: OsAppDefinition, permissions: readonly string[]): OsAppRoute[] {
  const user = { permissions: [...permissions] }
  return (app.routes ?? []).filter((route) => !route.permission || hasPermission(user, route.permission))
}

export function visibleMenus(app: OsAppDefinition, permissions: readonly string[]): OsAppMenu[] {
  const user = { permissions: [...permissions] }
  return (app.menus ?? [])
    .map((menu) => ({ ...menu, items: menu.items.filter((item) => !item.permission || hasPermission(user, item.permission)) }))
    .filter((menu) => menu.items.length > 0)
}

export const DEFAULT_DOCK_APPS = ['overview', 'investigations', 'personnel', 'duty', 'calendar', 'ordnungen', 'notes']
export const DEFAULT_DESKTOP_APPS = ['overview', 'investigations', 'personnel', 'ordnungen', 'account']
