export type SettingsSectionId =
  | 'general' | 'appearance' | 'desktop' | 'dock' | 'windows' | 'notifications' | 'keyboard'
  | 'accessibility' | 'account' | 'security' | 'privacy' | 'about'

export interface SettingsSectionDef {
  id: SettingsSectionId
  label: string
  keywords: string[]
}

/** Bereiche der Systemeinstellungen – auch die Suche findet sie hierüber. */
export const SETTINGS_SECTIONS: SettingsSectionDef[] = [
  { id: 'general', label: 'Allgemein', keywords: ['sitzung', 'wiederherstellen', 'start'] },
  { id: 'appearance', label: 'Erscheinungsbild', keywords: ['hell', 'dunkel', 'dark mode', 'light mode', 'akzent', 'farbe', 'theme'] },
  { id: 'desktop', label: 'Schreibtisch', keywords: ['hintergrund', 'wallpaper', 'symbole', 'widgets', 'icons'] },
  { id: 'dock', label: 'Dock', keywords: ['größe', 'vergrößerung', 'ausblenden', 'angeheftet'] },
  { id: 'windows', label: 'Fensterverwaltung', keywords: ['einrasten', 'snapping', 'arbeitsflächen', 'split', 'fenster'] },
  { id: 'notifications', label: 'Mitteilungen', keywords: ['benachrichtigungen', 'nicht stören', 'banner'] },
  { id: 'keyboard', label: 'Tastatur', keywords: ['kürzel', 'shortcuts', 'tastenkombinationen'] },
  { id: 'accessibility', label: 'Bedienungshilfen', keywords: ['barrierefreiheit', 'bewegung', 'transparenz', 'kontrast'] },
  { id: 'account', label: 'Benutzerkonto', keywords: ['profil', 'dienstnummer', 'rang', 'konto'] },
  { id: 'security', label: 'Sicherheit', keywords: ['sperren', 'automatisch sperren', 'abmelden', 'sitzung'] },
  { id: 'privacy', label: 'Datenschutz', keywords: ['lokale daten', 'löschen', 'speicher', 'synchronisation'] },
  { id: 'about', label: 'Über FIB OS', keywords: ['version', 'build', 'info'] },
]
