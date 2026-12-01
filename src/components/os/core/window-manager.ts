'use client'

import {
  clampBounds,
  fitBounds,
  oppositeZone,
  placeNewWindow,
  snapBounds,
  type Bounds,
  type SnapZone,
} from '@/lib/os/geometry'
import { OS_FRAME_KEY, type OsFrameApi } from '@/lib/os/embed'
import {
  VIEWER_APP_ID,
  isSafeInternalPath,
  resolveAppForPath,
  type OsAppDefinition,
} from '@/lib/os/registry'
import type { OsPreferences } from '@/lib/os/preferences'

import type { Store } from './store'
import type { DeviceMode, LockReason, OsOverlay, OsPanel, OsState, OsWindow, PersistedSession } from './types'

export const MENUBAR_HEIGHT = 0
export const TABLET_MENUBAR_HEIGHT = 0
export const TASKBAR_HEIGHT = 60
export const TABLET_TASKBAR_HEIGHT = 64

export interface ConfirmLike {
  (options: { title: string; description?: string; confirmLabel?: string; cancelLabel?: string; tone?: 'danger' | 'default' }): Promise<boolean>
}

export interface WindowManagerDeps {
  store: Store<OsState>
  getApps: () => OsAppDefinition[]
  getPrefs: () => OsPreferences
  confirm: ConfirmLike
}

export function initialOsState(): OsState {
  return {
    windows: {},
    order: [],
    focusedId: null,
    activeWorkspace: 0,
    overlay: null,
    panel: null,
    desktopPeek: null,
    switcher: null,
    viewport: { width: 1440, height: 900 },
    device: 'desktop',
    locked: null,
    home: true,
    interacting: false,
  }
}

export function deviceFor(width: number, height: number, coarse: boolean): DeviceMode {
  if (width < 640 || (coarse && Math.min(width, height) < 560)) return 'phone'
  if (width < 1024 || (coarse && width < 1400)) return 'tablet'
  return 'desktop'
}

let idCounter = 0
function newWindowId() {
  idCounter += 1
  return `w${Date.now().toString(36)}${idCounter.toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

function stripTitle(title: string) {
  return title.replace(/\s*·\s*FIB\s*$/i, '').trim()
}

/**
 * Der Window Manager. Er hält keine eigene UI – Fenster, Dock und Übersicht
 * lesen nur den Store. Dadurch gibt es genau eine Stelle, an der Fokus,
 * Stapelreihenfolge, Arbeitsflächen und Geometrie entschieden werden.
 */
export class WindowManager {
  private frames = new Map<string, HTMLIFrameElement>()
  /** Systemkürzel – auch aus Frames heraus aufgerufen. Gibt `true` zurück, wenn behandelt. */
  keyHandler: ((event: KeyboardEvent) => boolean) | null = null
  keyUpHandler: ((event: KeyboardEvent) => void) | null = null
  /** Aktivität (für die automatische Sperre). */
  onActivity: (() => void) | null = null

  setKeyHandlers(down: ((event: KeyboardEvent) => boolean) | null, up: ((event: KeyboardEvent) => void) | null) {
    this.keyHandler = down
    this.keyUpHandler = up
  }

  setActivityHandler(handler: (() => void) | null) {
    this.onActivity = handler
  }

  constructor(private deps: WindowManagerDeps) {}

  /* ───────── Grundlagen ───────── */

  get state() {
    return this.deps.store.get()
  }

  private update(recipe: (state: OsState) => OsState) {
    this.deps.store.set(recipe)
  }

  app(appId: string) {
    return this.deps.getApps().find((app) => app.id === appId) ?? null
  }

  menubarHeight() {
    return this.state.device === 'tablet' ? TABLET_MENUBAR_HEIGHT : MENUBAR_HEIGHT
  }

  /** Bereich unter der Menüleiste und über dem Dock. */
  workArea(state: OsState = this.state): Bounds {
    const prefs = this.deps.getPrefs()
    const top = 0
    const taskbar = state.device === 'tablet' ? TABLET_TASKBAR_HEIGHT : TASKBAR_HEIGHT
    const reserve = prefs.dock.autohide ? 4 : taskbar
    return { x: 0, y: top, width: state.viewport.width, height: Math.max(200, state.viewport.height - top - reserve) }
  }

  private limits(app: OsAppDefinition | null) {
    return {
      minWidth: app?.window.minWidth ?? 420,
      minHeight: app?.window.minHeight ?? 320,
      maxWidth: app?.window.maxWidth,
      maxHeight: app?.window.maxHeight,
    }
  }

  /** Geometrie für den aktuellen Modus eines Fensters. */
  private boundsForMode(window: OsWindow, state: OsState): Bounds {
    const area = this.workArea(state)
    if (window.mode === 'fullscreen') return { x: 0, y: 0, width: state.viewport.width, height: state.viewport.height }
    if (window.mode === 'maximized') return snapBounds('maximize', area)
    if (window.mode === 'snapped' && window.snap) return snapBounds(window.snap, area)
    return clampBounds(window.bounds, area, this.limits(this.app(window.appId)))
  }

  /* ───────── Frames ───────── */

  registerFrame(id: string, frame: HTMLIFrameElement | null) {
    if (frame) this.frames.set(id, frame)
    else this.frames.delete(id)
  }

  frame(id: string) {
    return this.frames.get(id) ?? null
  }

  /** Welches Fenster gehört zu diesem Frame-`window`? */
  windowIdForFrame(frameWindow: Window): string | null {
    for (const [id, frame] of this.frames) {
      if (frame.contentWindow === frameWindow) return id
    }
    return null
  }

  frameApi(id: string): OsFrameApi | null {
    try {
      return this.frames.get(id)?.contentWindow?.[OS_FRAME_KEY] ?? null
    } catch {
      return null
    }
  }

  /* ───────── Öffnen ───────── */

  /** Fenster einer App, oberstes zuerst – bevorzugt auf der aktuellen Arbeitsfläche. */
  windowsOfApp(appId: string, state: OsState = this.state) {
    const ids = [...state.order].reverse().filter((id) => state.windows[id]?.appId === appId)
    return ids.sort((a, b) => Number(state.windows[b].workspace === state.activeWorkspace) - Number(state.windows[a].workspace === state.activeWorkspace))
  }

  openApp(appId: string, options: { path?: string; newWindow?: boolean; props?: Record<string, string> } = {}): string | null {
    const app = this.app(appId)
    if (!app) return null
    const path = options.path && isSafeInternalPath(options.path) ? options.path : undefined

    if (!options.newWindow || !app.multiInstance) {
      const [existingId] = this.windowsOfApp(appId)
      const existing = existingId ? this.state.windows[existingId] : null
      // Ungespeicherte Eingaben nie durch eine fremde Navigation verwerfen.
      const reuse = existing && (!path || !existing.dirty || !app.multiInstance)
      if (existing && reuse) {
        if (path && path !== existing.path) this.navigate(existing.id, path)
        if (options.props) this.update((state) => ({ ...state, windows: { ...state.windows, [existing.id]: { ...state.windows[existing.id], props: options.props } } }))
        this.focus(existing.id)
        return existing.id
      }
    }
    return this.createWindow(app, path, options.props)
  }

  /** Öffnet einen app-internen Pfad in der zuständigen App. */
  openPath(path: string, options: { newWindow?: boolean } = {}): string | null {
    if (!isSafeInternalPath(path)) return null
    const apps = this.deps.getApps()
    const app = resolveAppForPath(path, apps.filter((candidate) => !candidate.hidden)) ?? this.app(VIEWER_APP_ID)
    if (!app) return null
    return this.openApp(app.id, { path, newWindow: options.newWindow })
  }

  private createWindow(app: OsAppDefinition, path: string | undefined, props?: Record<string, string>): string {
    const id = newWindowId()
    this.update((state) => {
      const area = this.workArea(state)
      const visible = state.order.map((wid) => state.windows[wid]).filter((w) => w && !w.minimized && w.workspace === state.activeWorkspace)
      const bounds = placeNewWindow(
        { width: app.window.width, height: app.window.height },
        area,
        visible.map((w) => w.bounds),
        this.limits(app),
      )
      // Auf Tablets und schmalen Fenstern startet jede App bildschirmfüllend.
      const startMaximized = state.device !== 'desktop' || area.width < app.window.minWidth + 80
      const src = app.kind === 'frame' ? (path ?? app.path ?? '/dashboard') : null
      const window: OsWindow = {
        id,
        appId: app.id,
        title: app.name,
        // Native Apps steuern ihre Ansicht über den Pfad (Deep Links, Wiederherstellung).
        path: src ?? path ?? app.path ?? null,
        src,
        reloadKey: 0,
        bounds,
        restoreBounds: startMaximized ? bounds : null,
        mode: startMaximized ? 'maximized' : 'normal',
        snap: null,
        minimized: false,
        workspace: state.activeWorkspace,
        dirty: false,
        mounted: true,
        props,
        openedAt: Date.now(),
      }
      return {
        ...state,
        windows: { ...state.windows, [id]: { ...window, bounds: this.boundsForMode(window, state) } },
        order: [...state.order, id],
        focusedId: id,
        overlay: null,
        panel: null,
        desktopPeek: null,
        home: false,
      }
    })
    return id
  }

  /* ───────── Fokus & Stapel ───────── */

  focus(id: string) {
    this.update((state) => {
      const window = state.windows[id]
      if (!window) return state
      const order = [...state.order.filter((wid) => wid !== id), id]
      let windows = state.windows
      if (window.minimized || !window.mounted) windows = { ...windows, [id]: { ...window, minimized: false, mounted: true } }
      // Wechselt der Fokus die Arbeitsfläche, werden deren Fenster mitgeladen.
      if (window.workspace !== state.activeWorkspace) {
        windows = { ...windows }
        for (const other of Object.values(windows)) {
          if (other.workspace === window.workspace && !other.minimized && !other.mounted) windows[other.id] = { ...other, mounted: true }
        }
      }
      if (state.focusedId === id && order.every((wid, index) => wid === state.order[index]) && windows === state.windows && !state.desktopPeek && !state.home) {
        return state
      }
      return {
        ...state,
        order,
        focusedId: id,
        activeWorkspace: window.workspace,
        desktopPeek: null,
        home: false,
        windows,
      }
    })
  }

  /** Oberstes sichtbares Fenster der aktiven Arbeitsfläche. */
  private topVisible(state: OsState, except?: string) {
    for (let index = state.order.length - 1; index >= 0; index -= 1) {
      const window = state.windows[state.order[index]]
      if (window && window.id !== except && !window.minimized && window.workspace === state.activeWorkspace) return window.id
    }
    return null
  }

  /* ───────── Schließen ───────── */

  async close(id: string, options: { force?: boolean } = {}) {
    const window = this.state.windows[id]
    if (!window) return false
    if (window.dirty && !options.force) {
      const app = this.app(window.appId)
      const ok = await this.deps.confirm({
        title: `„${window.title || app?.name || 'Fenster'}“ schließen?`,
        description: 'In diesem Fenster gibt es ungespeicherte Eingaben. Sie gehen beim Schließen verloren.',
        confirmLabel: 'Schließen',
        cancelLabel: 'Weiter bearbeiten',
        tone: 'danger',
      })
      if (!ok) {
        this.focus(id)
        return false
      }
    }
    this.update((state) => {
      if (!state.windows[id]) return state
      const windows = { ...state.windows }
      delete windows[id]
      const next = { ...state, windows, order: state.order.filter((wid) => wid !== id) }
      const focusedId = state.focusedId === id ? this.topVisible(next) : state.focusedId
      return { ...next, focusedId, switcher: null, home: state.device === 'phone' && !focusedId ? true : state.home }
    })
    return true
  }

  async closeApp(appId: string) {
    for (const id of this.windowsOfApp(appId)) {
      const closed = await this.close(id)
      if (!closed) return
    }
  }

  /* ───────── Fensterzustände ───────── */

  private patch(id: string, recipe: (window: OsWindow, state: OsState) => Partial<OsWindow>) {
    this.update((state) => {
      const window = state.windows[id]
      if (!window) return state
      return { ...state, windows: { ...state.windows, [id]: { ...window, ...recipe(window, state) } } }
    })
  }

  minimize(id: string) {
    this.update((state) => {
      const window = state.windows[id]
      if (!window || window.minimized) return state
      const next = { ...state, windows: { ...state.windows, [id]: { ...window, minimized: true } } }
      return { ...next, focusedId: state.focusedId === id ? this.topVisible(next) : state.focusedId }
    })
  }

  toggleMinimize(id: string) {
    const window = this.state.windows[id]
    if (!window) return
    if (window.minimized) this.focus(id)
    else if (this.state.focusedId === id) this.minimize(id)
    else this.focus(id)
  }

  setMode(id: string, mode: OsWindow['mode'], snap: SnapZone | null = null) {
    const app = this.app(this.state.windows[id]?.appId ?? '')
    if (mode !== 'normal' && mode !== 'fullscreen' && app && !app.window.maximizable && mode === 'maximized') return
    this.patch(id, (window, state) => {
      const restoreBounds = window.mode === 'normal' ? window.bounds : window.restoreBounds
      if (mode === 'normal') {
        const area = this.workArea(state)
        const bounds = fitBounds(window.restoreBounds ?? window.bounds, area, this.limits(app))
        return { mode, snap: null, bounds, restoreBounds: null }
      }
      const next = { ...window, mode, snap }
      return { mode, snap, restoreBounds, bounds: this.boundsForMode(next, state) }
    })
    this.focus(id)
  }

  toggleMaximize(id: string) {
    const window = this.state.windows[id]
    if (!window) return
    this.setMode(id, window.mode === 'maximized' ? 'normal' : 'maximized')
  }

  toggleFullscreen(id: string) {
    const window = this.state.windows[id]
    if (!window) return
    this.setMode(id, window.mode === 'fullscreen' ? 'normal' : 'fullscreen')
  }

  snap(id: string, zone: SnapZone) {
    if (zone === 'maximize') this.setMode(id, 'maximized')
    else this.setMode(id, 'snapped', zone)
  }

  /**
   * Split-Screen: dieses Fenster in die eine Hälfte, ein zweites in die andere.
   * Ohne zweites Fenster bleibt die andere Hälfte für die nächste Wahl frei.
   */
  split(id: string, zone: SnapZone, otherId?: string) {
    this.snap(id, zone)
    const opposite = oppositeZone(zone)
    if (otherId && opposite && otherId !== id) {
      this.snap(otherId, opposite)
      this.focus(id)
    }
  }

  /** Neue Geometrie nach Ziehen oder Skalieren. */
  setBounds(id: string, bounds: Bounds) {
    this.patch(id, (window, state) => ({
      bounds: clampBounds(bounds, this.workArea(state), this.limits(this.app(window.appId))),
      mode: 'normal',
      snap: null,
      restoreBounds: null,
    }))
  }

  setInteracting(interacting: boolean) {
    this.update((state) => (state.interacting === interacting ? state : { ...state, interacting }))
  }

  /* ───────── Arbeitsflächen ───────── */

  workspaceCount() {
    return this.deps.getPrefs().windows.workspaces
  }

  switchWorkspace(index: number) {
    const count = this.workspaceCount()
    if (index < 0 || index >= count) return
    this.update((state) => {
      if (state.activeWorkspace === index) return { ...state, overlay: state.overlay === 'mission' ? state.overlay : null }
      const next = { ...state, activeWorkspace: index, desktopPeek: null, switcher: null }
      const focusedId = this.topVisible(next)
      // Fenster der neuen Fläche werden jetzt erst geladen.
      const windows = { ...state.windows }
      for (const window of Object.values(windows)) {
        if (window.workspace === index && !window.minimized && !window.mounted) windows[window.id] = { ...window, mounted: true }
      }
      return { ...next, windows, focusedId }
    })
  }

  moveToWorkspace(id: string, index: number) {
    if (index < 0 || index >= this.workspaceCount()) return
    this.update((state) => {
      const window = state.windows[id]
      if (!window || window.workspace === index) return state
      const next = { ...state, windows: { ...state.windows, [id]: { ...window, workspace: index } } }
      return { ...next, focusedId: state.focusedId === id ? this.topVisible(next) : state.focusedId }
    })
  }

  /** Nach dem Verringern der Anzahl: Fenster von entfernten Flächen einsammeln. */
  normalizeWorkspaces() {
    const count = this.workspaceCount()
    this.update((state) => {
      const overflow = Object.values(state.windows).filter((window) => window.workspace >= count)
      if (overflow.length === 0 && state.activeWorkspace < count) return state
      const windows = { ...state.windows }
      for (const window of overflow) windows[window.id] = { ...window, workspace: count - 1 }
      return { ...state, windows, activeWorkspace: Math.min(state.activeWorkspace, count - 1) }
    })
  }

  /* ───────── Übersicht, Wechsler, Schreibtisch ───────── */

  setOverlay(overlay: OsOverlay) {
    this.update((state) => (state.overlay === overlay ? state : { ...state, overlay, panel: null, switcher: overlay === 'switcher' ? state.switcher : null }))
  }

  toggleOverlay(overlay: Exclude<OsOverlay, null>) {
    this.setOverlay(this.state.overlay === overlay ? null : overlay)
  }

  setPanel(panel: OsPanel) {
    this.update((state) => (state.panel === panel ? state : { ...state, panel, overlay: panel ? null : state.overlay }))
  }

  togglePanel(panel: Exclude<OsPanel, null>) {
    this.setPanel(this.state.panel === panel ? null : panel)
  }

  /** Fenster der aktuellen Fläche nach zuletzt benutzt. */
  recentWindows(state: OsState = this.state) {
    return [...state.order].reverse().filter((id) => state.windows[id]?.workspace === state.activeWorkspace)
  }

  /** Einen Schritt im Fensterwechsler – öffnet ihn beim ersten Druck. */
  switcherStep(direction: 1 | -1) {
    this.update((state) => {
      const ids = state.switcher?.ids ?? this.recentWindows(state)
      if (ids.length === 0) return state
      const current = state.switcher ? state.switcher.index : 0
      const index = (current + direction + ids.length) % ids.length
      return { ...state, overlay: 'switcher', panel: null, switcher: { ids, index } }
    })
  }

  commitSwitcher() {
    const switcher = this.state.switcher
    this.update((state) => ({ ...state, overlay: state.overlay === 'switcher' ? null : state.overlay, switcher: null }))
    const id = switcher?.ids[switcher.index]
    if (id) this.focus(id)
  }

  cancelSwitcher() {
    this.update((state) => ({ ...state, overlay: state.overlay === 'switcher' ? null : state.overlay, switcher: null }))
  }

  /** Direkter Wechsel ohne Overlay (Menü „Fenster > Nächstes Fenster“). */
  cycle(direction: 1 | -1) {
    const ids = this.recentWindows()
    if (ids.length < 2) return
    const target = direction === 1 ? ids[ids.length - 1] : ids[1]
    this.focus(target)
  }

  toggleShowDesktop() {
    this.update((state) => {
      if (state.desktopPeek) {
        const windows = { ...state.windows }
        for (const id of state.desktopPeek) if (windows[id]) windows[id] = { ...windows[id], minimized: false }
        const next = { ...state, windows, desktopPeek: null }
        return { ...next, focusedId: this.topVisible(next) }
      }
      const peek = state.order.filter((id) => state.windows[id] && !state.windows[id].minimized && state.windows[id].workspace === state.activeWorkspace)
      if (peek.length === 0) return state
      const windows = { ...state.windows }
      for (const id of peek) windows[id] = { ...windows[id], minimized: true }
      return { ...state, windows, desktopPeek: peek, focusedId: null, overlay: null, panel: null }
    })
  }

  goHome() {
    this.update((state) => ({ ...state, home: true, overlay: null, panel: null }))
  }

  /* ───────── Navigation in Frames ───────── */

  navigate(id: string, path: string) {
    if (!isSafeInternalPath(path)) return
    const window = this.state.windows[id]
    if (window && this.app(window.appId)?.kind === 'native') {
      this.patch(id, () => ({ path }))
      return
    }
    const api = this.frameApi(id)
    if (api) {
      api.navigate(path)
      this.patch(id, () => ({ path }))
      return
    }
    this.patch(id, (window) => ({ src: path, path, reloadKey: window.reloadKey + 1 }))
  }

  pageAction(id: string, path: string, action: string) {
    const api = this.frameApi(id)
    if (api) api.pageAction(path, action)
    else this.navigate(id, `${path}?action=${encodeURIComponent(action)}`)
  }

  /** Startet eine Seitenaktion in der zuständigen App – im offenen Fenster, wenn es eins gibt. */
  runPageAction(path: string, action: string) {
    const apps = this.deps.getApps().filter((app) => !app.hidden)
    const app = resolveAppForPath(path, apps)
    if (!app) return
    const [existingId] = this.windowsOfApp(app.id)
    const existing = existingId ? this.state.windows[existingId] : null
    if (existing && !existing.dirty) {
      this.focus(existing.id)
      this.pageAction(existing.id, path, action)
    } else {
      this.openApp(app.id, { path: `${path}?action=${encodeURIComponent(action)}`, newWindow: Boolean(existing) })
    }
  }

  back(id: string) {
    this.frameApi(id)?.back()
  }

  forward(id: string) {
    this.frameApi(id)?.forward()
  }

  reload(id: string) {
    const frame = this.frames.get(id)
    try {
      frame?.contentWindow?.location.reload()
    } catch {
      this.patch(id, (window) => ({ reloadKey: window.reloadKey + 1 }))
    }
  }

  reportLocation(id: string, path: string, title: string) {
    const clean = stripTitle(title)
    this.patch(id, (window) => (window.path === path && window.title === (clean || window.title)
      ? {}
      : { path, title: clean || window.title }))
  }

  reportDirty(id: string, dirty: boolean) {
    this.patch(id, (window) => (window.dirty === dirty ? {} : { dirty }))
  }

  /* ───────── Viewport ───────── */

  setViewport(width: number, height: number, coarse: boolean) {
    this.update((state) => {
      const device = deviceFor(width, height, coarse)
      if (state.viewport.width === width && state.viewport.height === height && state.device === device) return state
      const next = { ...state, viewport: { width, height }, device }
      const windows: Record<string, OsWindow> = {}
      for (const window of Object.values(state.windows)) {
        // Auf Tablets ist jedes freie Fenster nach einer Drehung wieder bildschirmfüllend.
        const mode = device === 'tablet' && window.mode === 'normal' ? 'maximized' : window.mode
        const adjusted = { ...window, mode, restoreBounds: mode !== window.mode ? window.bounds : window.restoreBounds }
        windows[window.id] = { ...adjusted, bounds: this.boundsForMode(adjusted, next) }
      }
      return { ...next, windows }
    })
  }

  /** Nach Änderungen an Dock-Größe/-Ausblenden passen sich maximierte Fenster an. */
  relayout() {
    this.update((state) => {
      const windows: Record<string, OsWindow> = {}
      for (const window of Object.values(state.windows)) windows[window.id] = { ...window, bounds: this.boundsForMode(window, state) }
      return { ...state, windows }
    })
  }

  /* ───────── Sperre ───────── */

  lock(reason: LockReason) {
    this.update((state) => ({ ...state, locked: reason, overlay: null, panel: null, switcher: null }))
  }

  /* ───────── Sitzung ───────── */

  serialize(): PersistedSession {
    const state = this.state
    return {
      version: 1,
      windows: state.order.map((id) => {
        const { mounted: _mounted, dirty: _dirty, reloadKey: _reloadKey, ...rest } = state.windows[id]
        void _mounted; void _dirty; void _reloadKey
        // Nach dem Neustart startet der Frame dort, wo man zuletzt war.
        return { ...rest, src: rest.path ?? rest.src }
      }),
      focusedId: state.focusedId,
      activeWorkspace: state.activeWorkspace,
    }
  }

  restore(session: PersistedSession) {
    const apps = this.deps.getApps()
    const ids = new Set(apps.map((app) => app.id))
    const count = this.workspaceCount()
    this.update((state) => {
      const windows: Record<string, OsWindow> = {}
      const order: string[] = []
      for (const saved of session.windows) {
        const path = saved.path ?? saved.src
        if (path && !isSafeInternalPath(path)) continue
        const appId = saved.appId === VIEWER_APP_ID && path ? resolveAppForPath(path, apps)?.id ?? saved.appId : saved.appId
        if (!ids.has(appId)) continue
        const workspace = Math.min(Math.max(0, saved.workspace | 0), count - 1)
        const base: OsWindow = { ...saved, appId, path, workspace, reloadKey: 0, dirty: false, mounted: false }
        windows[saved.id] = { ...base, bounds: this.boundsForMode(base, state) }
        order.push(saved.id)
      }
      const activeWorkspace = Math.min(Math.max(0, session.activeWorkspace | 0), count - 1)
      // Nur sichtbare Fenster der aktiven Fläche laden sofort – der Rest beim ersten Zeigen.
      for (const id of order) {
        const window = windows[id]
        if (window.workspace === activeWorkspace && !window.minimized) windows[id] = { ...window, mounted: true }
      }
      const focusedId = session.focusedId && windows[session.focusedId]?.mounted ? session.focusedId : null
      return { ...state, windows, order, activeWorkspace, focusedId, home: !focusedId }
    })
  }

  clearAll() {
    this.update((state) => ({ ...state, windows: {}, order: [], focusedId: null, desktopPeek: null, switcher: null, home: true }))
  }
}
