'use client'

import { defaultPreferences, sanitizePreferences, type OsPreferences } from '@/lib/os/preferences'

import { createStore, type Store } from './store'

export interface PreferencesState {
  prefs: OsPreferences
  /** Lokal geändert, aber noch nicht beim Server. */
  pending: boolean
  /** `server`: synchronisiert. `local`: nur in diesem Browser (Server ohne Tabelle oder offline). */
  sync: 'loading' | 'server' | 'local'
}

interface LocalRecord {
  prefs: OsPreferences
  pending: boolean
}

const PUSH_DELAY_MS = 1200

/**
 * Hält die persönlichen Einstellungen: sofort aus dem lokalen Speicher, dann
 * mit dem Server abgeglichen. Lokale Änderungen, die den Server noch nicht
 * erreicht haben, gewinnen – sonst würde ein Gerät offline Gemachtes beim
 * nächsten Start verlieren.
 */
export class PreferencesSync {
  readonly store: Store<PreferencesState>
  private timer: number | undefined
  private disposed = false
  private readonly key: string

  constructor(userId: string) {
    this.key = `fibos:prefs:${userId}`
    const local = this.readLocal()
    this.store = createStore<PreferencesState>({
      prefs: local?.prefs ?? defaultPreferences(),
      pending: local?.pending ?? false,
      sync: 'loading',
    })
  }

  get prefs() {
    return this.store.get().prefs
  }

  private readLocal(): LocalRecord | null {
    try {
      const raw = window.localStorage.getItem(this.key)
      if (!raw) return null
      const parsed = JSON.parse(raw) as Partial<LocalRecord>
      return { prefs: sanitizePreferences(parsed.prefs), pending: parsed.pending === true }
    } catch {
      return null
    }
  }

  private writeLocal() {
    const { prefs, pending } = this.store.get()
    try {
      window.localStorage.setItem(this.key, JSON.stringify({ prefs, pending }))
    } catch { /* Speicher voll oder gesperrt: die Sitzung arbeitet im Speicher weiter. */ }
  }

  async pull() {
    // Im StrictMode läuft der Effekt nach dispose() erneut mit derselben Instanz.
    this.disposed = false
    try {
      const response = await fetch('/api/os/preferences', { cache: 'no-store' })
      const json = await response.json() as { success: boolean; data?: { stored: boolean; preferences: unknown } }
      if (this.disposed) return
      if (!response.ok || !json.success || !json.data) throw new Error('unavailable')
      if (!json.data.stored) {
        this.store.set((state) => ({ ...state, sync: 'local' }))
        return
      }
      const state = this.store.get()
      if (state.pending || !json.data.preferences) {
        this.store.set((current) => ({ ...current, sync: 'server' }))
        await this.push()
        return
      }
      const prefs = sanitizePreferences(json.data.preferences)
      this.store.set((current) => ({ ...current, prefs, pending: false, sync: 'server' }))
      this.writeLocal()
    } catch {
      if (!this.disposed) this.store.set((state) => ({ ...state, sync: 'local' }))
    }
  }

  private async push() {
    window.clearTimeout(this.timer)
    const sent = this.store.get().prefs
    try {
      const response = await fetch('/api/os/preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ preferences: sent }),
      })
      const json = await response.json() as { success: boolean; data?: { stored: boolean } }
      if (this.disposed) return
      if (!response.ok || !json.success) throw new Error('failed')
      this.store.set((state) => ({
        ...state,
        // Wurde während des Sendens weiter geändert, bleibt der neue Stand offen.
        pending: state.prefs !== sent,
        sync: json.data?.stored ? 'server' : 'local',
      }))
      this.writeLocal()
    } catch {
      if (!this.disposed) this.store.set((state) => ({ ...state, sync: 'local' }))
    }
  }

  update(recipe: (prefs: OsPreferences) => OsPreferences) {
    this.store.set((state) => {
      const prefs = sanitizePreferences(recipe(structuredClone(state.prefs)))
      return { ...state, prefs, pending: true }
    })
    this.writeLocal()
    window.clearTimeout(this.timer)
    this.timer = window.setTimeout(() => { void this.push() }, PUSH_DELAY_MS)
  }

  /** Änderung aus einem anderen Tab übernehmen. */
  adoptFromStorage(event: StorageEvent) {
    if (event.key !== this.key || !event.newValue) return
    const local = this.readLocal()
    if (local) this.store.set((state) => ({ ...state, prefs: local.prefs }))
  }

  /** Beim Verlassen: Offenes sofort senden. */
  flush() {
    if (!this.store.get().pending) return
    try {
      const body = JSON.stringify({ preferences: this.store.get().prefs })
      void fetch('/api/os/preferences', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body, keepalive: true })
    } catch { /* Beim nächsten Start gewinnt der lokale, offene Stand. */ }
  }

  dispose() {
    this.disposed = true
    window.clearTimeout(this.timer)
  }
}
