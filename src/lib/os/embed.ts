/**
 * Brücke zwischen FIB OS (Host) und den bestehenden Seiten, die in den
 * Fenstern laufen. Beide liegen auf demselben Origin, deshalb ruft die Seite
 * den Host direkt und synchron auf – ohne postMessage-Protokoll, das man
 * gegen fremde Absender absichern müsste.
 */

export const OS_HOST_KEY = '__FIBOS_HOST__'
export const OS_BRIDGE_VERSION = 1

export interface OsLinkRequest {
  /** Pfad inkl. Query/Hash, immer app-intern. */
  path: string
  /** Strg/⌘/Mittelklick: in einem neuen Fenster öffnen. */
  newWindow: boolean
}

export interface OsHostBridge {
  version: number
  /** Die Seite meldet ihren aktuellen Pfad und Titel. */
  reportLocation(frame: Window, path: string, title: string): void
  /**
   * Gehört ein Link zu einer anderen App, öffnet der Host ihn dort und gibt
   * `true` zurück – die Seite bricht ihre eigene Navigation dann ab.
   */
  routeLink(frame: Window, request: OsLinkRequest): boolean
  /** Ungespeicherte Eingaben (aus useUnsavedChanges). */
  reportDirty(frame: Window, dirty: boolean): void
  /** Sitzung abgelaufen: der Host zeigt den Sperrbildschirm. */
  sessionExpired(frame: Window): void
}

export const OS_FRAME_KEY = '__FIBOS_FRAME__'

/** Was eine Seite im Fenster dem Host anbietet: weiche Navigation über ihren eigenen Router. */
export interface OsFrameApi {
  navigate(path: string): void
  back(): void
  forward(): void
  /** Seitenaktion wie „Neue Akte“ (siehe usePageAction). */
  pageAction(path: string, action: string): void
}

declare global {
  interface Window {
    [OS_HOST_KEY]?: OsHostBridge
    [OS_FRAME_KEY]?: OsFrameApi
  }
}

/**
 * Der Host, falls diese Seite in einem FIB-OS-Fenster läuft. Fremde Origins
 * werfen beim Zugriff auf `parent` – dann gibt es keinen Host.
 */
export function getOsHost(): OsHostBridge | null {
  if (typeof window === 'undefined' || window.parent === window) return null
  try {
    if (window.parent.location.origin !== window.location.origin) return null
    const host = window.parent[OS_HOST_KEY]
    return host && host.version === OS_BRIDGE_VERSION ? host : null
  } catch {
    return null
  }
}
