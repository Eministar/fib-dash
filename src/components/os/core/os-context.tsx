'use client'

import { useRouter } from 'next/navigation'
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'

import { useAuth } from '@/context/auth-context'
import { useConfirm } from '@/components/ui/confirm-dialog'
import { useFetch } from '@/hooks/use-fetch'
import { hasUnsavedChanges } from '@/hooks/use-unsaved-changes'
import {
  STATIC_APPS,
  isAppAvailable,
  isSafeInternalPath,
  resolveAppForPath,
  unitApps,
  type OsAppDefinition,
  type UnitNavigationLike,
} from '@/lib/os/registry'
import type { OsPreferences } from '@/lib/os/preferences'

import { PreferencesSync, type PreferencesState } from './preferences-sync'
import { useStore, type Store } from './store'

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
  /** Seite eines anderen Bereichs öffnen; fragt bei ungespeicherten Eingaben nach. */
  openPath: (path: string) => void
  openApp: (id: string) => void
  prefsStore: Store<PreferencesState>
  updatePrefs: (recipe: (prefs: OsPreferences) => OsPreferences) => void
  apps: OsAppDefinition[]
  /** Erst dann steht fest, welche Werkzeuge der Nutzer sieht. */
  appsReady: boolean
  appForPath: (path: string) => OsAppDefinition | null
  badges: Record<string, number>
  profile: OsProfile | null
  user: NonNullable<ReturnType<typeof useAuth>['user']>
}

const OsContext = createContext<OsContextValue | null>(null)

export function useOs() {
  const value = useContext(OsContext)
  if (!value) throw new Error('useOs must be used inside OsProvider')
  return value
}

/** Öffentliche Seiten zeigen im Dashboard nur ihren Inhalt, ohne eigenen Rahmen. */
export const useInsideDashboard = () => useContext(OsContext) !== null

export function usePrefs<S>(selector: (prefs: OsPreferences) => S) {
  const { prefsStore } = useOs()
  return useStore(prefsStore, (state) => selector(state.prefs))
}

export function OsProvider({ user, children }: {
  user: NonNullable<ReturnType<typeof useAuth>['user']>
  children: ReactNode
}) {
  const { logout } = useAuth()
  const confirm = useConfirm()
  const router = useRouter()

  // Serverantworten, die über sichtbare Werkzeuge entscheiden. Der Server prüft
  // jede Seite und jeden Endpunkt ohnehin selbst.
  const { data: leadership, loading: leadershipLoading } = useFetch<{ allowed: boolean }>('/api/leadership/groups/access', 300_000)
  const { data: bodycam, loading: bodycamLoading } = useFetch<{ allowed: boolean }>('/api/investigations/clips/access', 300_000)
  const { data: units, loading: unitsLoading } = useFetch<UnitNavigationLike[]>('/api/navigation/units', 300_000)
  const { data: badges } = useFetch<Record<string, number>>('/api/navigation/badges', 60_000)
  const { data: profile } = useFetch<OsProfile>('/api/os/profile', 300_000)

  const apps = useMemo(() => {
    const context = { permissions: user.permissions, leadership: Boolean(leadership?.allowed), bodycam: Boolean(bodycam?.allowed) }
    return [...STATIC_APPS, ...unitApps(units ?? [])].filter((app) => isAppAvailable(app, context))
  }, [bodycam?.allowed, leadership?.allowed, units, user.permissions])

  const [prefsSync] = useState(() => new PreferencesSync(user.id))
  const updatePrefs = useCallback((recipe: (prefs: OsPreferences) => OsPreferences) => prefsSync.update(recipe), [prefsSync])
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

  /* Automatisch abmelden nach Inaktivität (Einstellung unter „Mein Konto“). */
  const idleMinutes = useStore(prefsSync.store, (state) => state.prefs.security.autoLockMinutes)
  useEffect(() => {
    if (!idleMinutes) return
    let last = Date.now()
    const touch = () => { last = Date.now() }
    const events = ['pointerdown', 'pointermove', 'wheel', 'keydown'] as const
    events.forEach((name) => window.addEventListener(name, touch, { capture: true, passive: true }))
    const timer = window.setInterval(() => {
      if (Date.now() - last > idleMinutes * 60_000) void logout()
    }, 15_000)
    return () => {
      events.forEach((name) => window.removeEventListener(name, touch, { capture: true }))
      window.clearInterval(timer)
    }
  }, [idleMinutes, logout])

  const openPath = useCallback(async (path: string) => {
    if (!isSafeInternalPath(path)) return
    if (hasUnsavedChanges() && !await confirm({
      title: 'Ungespeicherte Änderungen verwerfen?',
      description: 'Wenn Sie die Seite verlassen, gehen Ihre ungespeicherten Änderungen verloren.',
      confirmLabel: 'Verwerfen',
      cancelLabel: 'Weiter bearbeiten',
      tone: 'danger',
    })) return
    router.push(path)
  }, [confirm, router])

  const value = useMemo<OsContextValue>(() => ({
    openPath: (path) => { void openPath(path) },
    openApp: (id) => { void openPath(apps.find((app) => app.id === id)?.path ?? '/') },
    prefsStore: prefsSync.store,
    updatePrefs,
    apps,
    appsReady: !unitsLoading && !leadershipLoading && !bodycamLoading,
    appForPath: (path) => resolveAppForPath(path, apps),
    badges: badges ?? {},
    profile: profile ?? null,
    user,
  }), [apps, badges, bodycamLoading, leadershipLoading, openPath, prefsSync.store, profile, unitsLoading, updatePrefs, user])

  return <OsContext.Provider value={value}>{children}</OsContext.Provider>
}
