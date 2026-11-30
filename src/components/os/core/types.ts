import type { Bounds, SnapZone } from '@/lib/os/geometry'

export type WindowMode = 'normal' | 'maximized' | 'snapped' | 'fullscreen'

export interface OsWindow {
  id: string
  appId: string
  /** Zuletzt gemeldeter Seitentitel. */
  title: string
  /** Aktueller Pfad der Seite im Fenster (nur Frame-Apps). */
  path: string | null
  /** Adresse, mit der der Frame startet. Ändert sich nur bei harter Navigation. */
  src: string | null
  /** Hochzählen erzwingt ein Neuladen des Frames. */
  reloadKey: number
  bounds: Bounds
  /** Größe vor Maximieren/Einrasten/Vollbild. */
  restoreBounds: Bounds | null
  mode: WindowMode
  snap: SnapZone | null
  minimized: boolean
  workspace: number
  /** Ungespeicherte Eingaben in der Seite. */
  dirty: boolean
  /** Frame erst erzeugen, wenn das Fenster zum ersten Mal sichtbar ist. */
  mounted: boolean
  /** Startparameter nativer Apps, z. B. der Bereich der Systemeinstellungen. */
  props?: Record<string, string>
  openedAt: number
}

export type OsOverlay = 'start' | 'spotlight' | 'mission' | 'launchpad' | 'switcher' | null
export type OsPanel = 'notifications' | 'control' | null
export type LockReason = 'manual' | 'idle' | 'expired'
export type DeviceMode = 'desktop' | 'tablet' | 'phone'

export interface OsState {
  windows: Record<string, OsWindow>
  /** Stapelreihenfolge, unten → oben. */
  order: string[]
  focusedId: string | null
  activeWorkspace: number
  overlay: OsOverlay
  panel: OsPanel
  /** Fenster, die „Schreibtisch anzeigen“ beiseitegeschoben hat. */
  desktopPeek: string[] | null
  /** Fensterwechsler: Kandidaten und Auswahl. */
  switcher: { ids: string[]; index: number } | null
  viewport: { width: number; height: number }
  device: DeviceMode
  locked: LockReason | null
  /** Mobil: Startbildschirm statt App im Vordergrund. */
  home: boolean
  /** Während Ziehen/Skalieren: Frames bekommen keine Zeigerereignisse. */
  interacting: boolean
}

export interface PersistedSession {
  version: 1
  windows: Omit<OsWindow, 'mounted' | 'dirty' | 'reloadKey'>[]
  focusedId: string | null
  activeWorkspace: number
}
