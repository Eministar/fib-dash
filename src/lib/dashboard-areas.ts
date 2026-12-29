import type { OsAppDefinition } from '@/lib/os/registry'

export interface DashboardArea {
  id: string
  label: string
  apps: OsAppDefinition[]
}

/** Reihenfolge im Menü. Ein Eintrag mit `category` nimmt alle Werkzeuge dieser Kategorie auf. */
const AREAS: { id: string; label: string; apps: string[]; category?: OsAppDefinition['category'] }[] = [
  { id: 'dienst', label: 'Dienst', apps: ['duty', 'calendar', 'map', 'notes', 'statistics'] },
  { id: 'personal', label: 'Personal', apps: ['personnel', 'rank-changes', 'probations', 'sanctions', 'agreements', 'terminations'] },
  { id: 'ermittlungen', label: 'Ermittlungen', apps: ['investigations', 'bodycam', 'corruption', 'quality', 'kummerkasten', 'leadership-groups'] },
  { id: 'dokumente', label: 'Dokumente', apps: ['ordnungen', 'uploads', 'publications'] },
  { id: 'units', label: 'Units', apps: [], category: 'units' },
  { id: 'verwaltung', label: 'Verwaltung', apps: ['storage-logs'], category: 'admin' },
]

/** Kopf- und Fußzeile statt Menü. */
export const PERSONAL_APPS = ['account', 'desktop-app', 'releases']

/** Bereiche mit den Werkzeugen, die der Nutzer sehen darf. Leere Bereiche entfallen. */
export function dashboardAreas(apps: readonly OsAppDefinition[]): DashboardArea[] {
  return AREAS.map(({ id, label, apps: ids, category }) => ({
    id,
    label,
    apps: [
      ...ids.flatMap((appId) => apps.find((app) => app.id === appId) ?? []),
      ...(category ? apps.filter((app) => app.category === category && !ids.includes(app.id)) : []),
    ],
  })).filter((area) => area.apps.length > 0)
}
