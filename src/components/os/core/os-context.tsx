'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

import { useAuth } from '@/context/auth-context'
import { useConfirm } from '@/components/ui/confirm-dialog'
import { useFetch } from '@/hooks/use-fetch'
import { OS_BRIDGE_VERSION, OS_HOST_KEY, type OsHostBridge } from '@/lib/os/embed'
import {
  STATIC_APPS,
  isAppAvailable,
  isSafeInternalPath,
  resolveAppForPath,
  unitApps,
  type OsAppDefinition,
  type UnitNavigationLike,
} from '@/lib/os/registry'
import { initialDesktopIcons, type OsPreferences } from '@/lib/os/preferences'
import type { NotificationInbox } from '@/lib/core/notifications'

import { PreferencesSync, type PreferencesState } from './preferences-sync'
import { createStore, useStore, type Store } from './store'
import type { OsState, PersistedSession } from './types'
import { WindowManager, initialOsState } from './window-manager'

export interface OsProfile {
  agent: {
    id: string
    name: string
    badgeNumber: string
    status: string
    rank: { name: string; color: string } | null
  } | null
}

interface OsContextValue {
  wm: WindowManager
  store: Store<OsState>
  prefsStore: Store<PreferencesState>
  updatePrefs: (recipe: (prefs: OsPreferences) => OsPreferences) => void
  apps: OsAppDefinition[]
  appById: (id: string) => OsAppDefinition | null
  appForPath: (path: string) => OsAppDefinition | null
  badges: Record<string, number>
  notifications: {
    inbox: NotificationInbox | null
    loading: boolean
    error: string | null
    refetch: () => Promise<void>
    markRead: (ids: string[] | 'all') => Promise<void>
  }
  profile: OsProfile | null
  user: NonNullable<ReturnType<typeof useAuth>['user']>
  mac: boolean
  logout: () => Promise<void>
  lock: (reason?: 'manual' | 'idle') => Promise<void>
}

const OsContext = createContext<OsContextValue | null>(null)

export function useOs() {
  const value = useContext(OsContext)
  if (!value) throw new Error('useOs must be used inside OsProvider')
  return value
}

export function useOsState<S>(selector: (state: OsState) => S) {
  const { store } = useOs()
  return useStore(store, selector)
}

export function usePrefs<S>(selector: (prefs: OsPreferences) => S) {
  const { prefsStore } = useOs()
  return useStore(prefsStore, (state) => selector(state.prefs))
}

export function usePrefsSync() {
  const { prefsStore } = useOs()
  return useStore(prefsStore, (state) => state.sync)
}

const SESSION_KEY = (userId: string) => `fibos:session:${userId}`
export const LOCK_HINT_KEY = 'fibos:lock-hint'

function readSession(userId: string): PersistedSession | null {
  try {
    const raw = window.localStorage.getItem(SESSION_KEY(userId))
    if (!raw) return null
    const parsed = JSON.parse(raw) as PersistedSession
    return parsed?.version === 1 && Array.isArray(parsed.windows) ? parsed : null
  } catch {
    return null
  }
}

export function OsProvider({ user, onReady, children }: {
  user: NonNullable<ReturnType<typeof useAuth>['user']>
  onReady?: () => void
  children: ReactNode
}) {
  const { logout: authLogout } = useAuth()
  const confirm = useConfirm()

  // Serverantworten, die über sichtbare Apps entscheiden. Der Server prüft
  // jede Seite und jeden Endpunkt ohnehin selbst.
  const { data: leadership, loading: leadershipLoading } = useFetch<{ allowed: boolean }>('/api/leadership/groups/access', 300_000)
  const { data: bodycam, loading: bodycamLoading } = useFetch<{ allowed: boolean }>('/api/investigations/clips/access', 300_000)
  const { data: units, loading: unitsLoading } = useFetch<UnitNavigationLike[]>('/api/navigation/units', 300_000)
  const { data: badges } = useFetch<Record<string, number>>('/api/navigation/badges', 60_000)
  const { data: profile } = useFetch<OsProfile>('/api/os/profile', 300_000)
  const inbox = useFetch<NotificationInbox>('/api/notifications', 60_000)

  const apps = useMemo(() => {
    const context = { permissions: user.permissions, leadership: Boolean(leadership?.allowed), bodycam: Boolean(bodycam?.allowed) }
    return [...STATIC_APPS, ...unitApps(units ?? [])].filter((app) => isAppAvailable(app, context))
  }, [bodycam?.allowed, leadership?.allowed, units, user.permissions])

  const appsRef = useRef(apps)
  useEffect(() => { appsRef.current = apps }, [apps])

  const [prefsSync] = useState(() => new PreferencesSync(user.id))
  const [store] = useState(() => createStore<OsState>(initialOsState()))
  const confirmRef = useRef(confirm)
  useEffect(() => { confirmRef.current = confirm }, [confirm])
  // Die Refs werden nur in Callbacks gelesen, die der Window Manager später aufruft – nie beim Rendern.
  // eslint-disable-next-line react-hooks/refs
  const [wm] = useState(() => new WindowManager({
    store,
    getApps: () => appsRef.current,
    getPrefs: () => prefsSync.prefs,
    confirm: (options) => confirmRef.current(options),
  }))

  const updatePrefs = useCallback((recipe: (prefs: OsPreferences) => OsPreferences) => prefsSync.update(recipe), [prefsSync])

  /* Einstellungen laden und abgleichen. */
  useEffect(() => {
    void prefsSync.pull()
    const onStorage = (event: StorageEvent) => prefsSync.adoptFromStorage(event)
    const onHide = () => prefsSync.flush()
    window.addEventListener('storage', onStorage)
    window.addEventListener('pagehide', onHide)
    return () => {
      window.removeEventListener('storage', onStorage)
      window.removeEventListener('pagehide', onHide)
      prefsSync.flush()
      prefsSync.dispose()
    }
  }, [prefsSync])

  /* Dock-/Arbeitsflächen-Einstellungen wirken sofort auf die Fenster. */
  useEffect(() => {
    let previous = prefsSync.prefs
    return prefsSync.store.subscribe(() => {
      const next = prefsSync.prefs
      if (next.dock.size !== previous.dock.size || next.dock.autohide !== previous.dock.autohide) wm.relayout()
      if (next.windows.workspaces !== previous.windows.workspaces) wm.normalizeWorkspaces()
      previous = next
    })
  }, [prefsSync, wm])

  /* Viewport und Gerätetyp. */
  useEffect(() => {
    const coarse = window.matchMedia('(pointer: coarse)')
    const apply = () => wm.setViewport(window.innerWidth, window.innerHeight, coarse.matches)
    apply()
    window.addEventListener('resize', apply)
    coarse.addEventListener('change', apply)
    return () => {
      window.removeEventListener('resize', apply)
      coarse.removeEventListener('change', apply)
    }
  }, [wm])

  /* Sitzung wiederherstellen – erst, wenn die App-Liste vollständig ist. */
  const [restored, setRestored] = useState(false)
  const appsReady = !unitsLoading && !leadershipLoading && !bodycamLoading
  useEffect(() => {
    if (restored || !appsReady) return
    const session = prefsSync.prefs.windows.restoreSession ? readSession(user.id) : null
    if (session) wm.restore(session)

    // Startbelegung des Schreibtischs beim allerersten Start.
    if (!prefsSync.prefs.desktop.initialized) {
      prefsSync.update((prefs) => ({
        ...prefs,
        desktop: { ...prefs.desktop, initialized: true, icons: prefs.desktop.icons.length ? prefs.desktop.icons : initialDesktopIcons(apps.map((app) => app.id)) },
      }))
    }

    // Deep Link: /os?open=/agents/123 (aus Benachrichtigungen, geteilten Links, alten Lesezeichen).
    const params = new URLSearchParams(window.location.search)
    const open = params.get('open')
    if (open && isSafeInternalPath(open)) wm.openPath(open)
    else wm.setOverlay('start')
    if (params.has('open')) {
      params.delete('open')
      const query = params.toString()
      window.history.replaceState(window.history.state, '', `/os${query ? `?${query}` : ''}`)
    }
    setRestored(true)
    onReady?.()
  }, [apps, appsReady, onReady, prefsSync, restored, user.id, wm])

  /* Sitzung laufend sichern. */
  useEffect(() => {
    if (!restored) return
    let timer: number | undefined
    const save = () => {
      try {
        window.localStorage.setItem(SESSION_KEY(user.id), JSON.stringify(wm.serialize()))
      } catch { /* Kein Speicher: die Sitzung lebt nur bis zum Neuladen. */ }
    }
    const unsubscribe = store.subscribe(() => {
      window.clearTimeout(timer)
      timer = window.setTimeout(save, 400)
    })
    window.addEventListener('pagehide', save)
    return () => {
      unsubscribe()
      window.clearTimeout(timer)
      window.removeEventListener('pagehide', save)
    }
  }, [restored, store, user.id, wm])

  /* Brücke für die Seiten in den Fenstern. */
  useEffect(() => {
    const bridge: OsHostBridge = {
      version: OS_BRIDGE_VERSION,
      reportLocation(frame, path, title) {
        const id = wm.windowIdForFrame(frame)
        if (id && typeof path === 'string' && isSafeInternalPath(path)) wm.reportLocation(id, path, String(title ?? ''))
      },
      routeLink(frame, request) {
        const id = wm.windowIdForFrame(frame)
        if (!id || !isSafeInternalPath(request.path)) return false
        const window = wm.state.windows[id]
        if (request.newWindow) {
          wm.openPath(request.path, { newWindow: true })
          return true
        }
        const target = resolveAppForPath(request.path, appsRef.current.filter((app) => !app.hidden))
        // Gleiche App: die Seite navigiert selbst – Verlauf und Zustand bleiben im Fenster.
        if (!target || !window || target.id === window.appId) return false
        wm.openPath(request.path)
        return true
      },
      reportDirty(frame, dirty) {
        const id = wm.windowIdForFrame(frame)
        if (id) wm.reportDirty(id, Boolean(dirty))
      },
      sessionExpired() {
        try {
          window.sessionStorage.setItem(LOCK_HINT_KEY, JSON.stringify({ displayName: user.displayName, avatarUrl: user.avatarUrl, reason: 'expired' }))
        } catch { /* ignorieren */ }
        wm.lock('expired')
      },
    }
    window[OS_HOST_KEY] = bridge
    return () => {
      if (window[OS_HOST_KEY] === bridge) delete window[OS_HOST_KEY]
    }
  }, [user.avatarUrl, user.displayName, wm])

  const markRead = useCallback(async (ids: string[] | 'all') => {
    const body = ids === 'all' ? { all: true } : { ids }
    inbox.setData((current) => current && {
      unreadCount: ids === 'all' ? 0 : Math.max(0, current.unreadCount - current.items.filter((item) => !item.read && ids.includes(item.id)).length),
      items: current.items.map((item) => (ids === 'all' || ids.includes(item.id) ? { ...item, read: true } : item)),
    })
    await fetch('/api/notifications/read', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => undefined)
    void inbox.refetch()
  }, [inbox])

  /**
   * Sperren: Die Sitzung wird serverseitig beendet (Cookie gelöscht) und alle
   * Fenster entladen. Ohne gültige Anmeldung liefert kein Endpunkt mehr Daten –
   * eine rein optische Sperre wäre mit den Entwicklerwerkzeugen umgehbar.
   */
  const lock = useCallback(async (reason: 'manual' | 'idle' = 'manual') => {
    try {
      window.localStorage.setItem(SESSION_KEY(user.id), JSON.stringify(wm.serialize()))
      window.sessionStorage.setItem(LOCK_HINT_KEY, JSON.stringify({ displayName: user.displayName, avatarUrl: user.avatarUrl, reason }))
    } catch { /* ignorieren */ }
    prefsSync.flush()
    wm.lock(reason)
    await fetch('/api/auth/login', { method: 'DELETE' }).catch(() => undefined)
  }, [prefsSync, user.avatarUrl, user.displayName, user.id, wm])

  const logout = useCallback(async () => {
    const dirty = Object.values(wm.state.windows).filter((window) => window.dirty)
    if (dirty.length > 0) {
      const ok = await confirm({
        title: 'Abmelden?',
        description: `${dirty.length === 1 ? 'Ein Fenster hat' : `${dirty.length} Fenster haben`} ungespeicherte Eingaben. Sie gehen beim Abmelden verloren.`,
        confirmLabel: 'Abmelden',
        cancelLabel: 'Abbrechen',
        tone: 'danger',
      })
      if (!ok) return
    }
    prefsSync.flush()
    // Beim Abmelden bleibt keine Fensterliste mit Aktenpfaden im Browser zurück.
    try { window.localStorage.removeItem(SESSION_KEY(user.id)) } catch { /* ignorieren */ }
    wm.clearAll()
    await authLogout()
  }, [authLogout, confirm, prefsSync, user.id, wm])

  const mac = useMemo(() => typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent), [])

  const value = useMemo<OsContextValue>(() => ({
    wm,
    store,
    prefsStore: prefsSync.store,
    updatePrefs,
    apps,
    appById: (id) => apps.find((app) => app.id === id) ?? null,
    appForPath: (path) => resolveAppForPath(path, apps.filter((app) => !app.hidden)),
    badges: badges ?? {},
    notifications: { inbox: inbox.data, loading: inbox.loading, error: inbox.error, refetch: inbox.refetch, markRead },
    profile: profile ?? null,
    user,
    mac,
    logout,
    lock,
  }), [apps, badges, inbox.data, inbox.error, inbox.loading, inbox.refetch, lock, logout, mac, markRead, prefsSync.store, profile, store, updatePrefs, user, wm])

  return <OsContext.Provider value={value}>{children}</OsContext.Provider>
}
