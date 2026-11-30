'use client'

import { useCallback, useRef, useSyncExternalStore } from 'react'

/**
 * Minimaler externer Store. Komponenten abonnieren nur den Ausschnitt, den sie
 * brauchen – ein verschobenes Fenster rendert deshalb nicht Dock, Menüleiste
 * und alle anderen Fenster neu.
 */
export interface Store<T> {
  get(): T
  set(updater: T | ((state: T) => T)): void
  subscribe(listener: () => void): () => void
}

export function createStore<T>(initial: T): Store<T> {
  let state = initial
  const listeners = new Set<() => void>()
  return {
    get: () => state,
    set(updater) {
      const next = typeof updater === 'function' ? (updater as (state: T) => T)(state) : updater
      if (Object.is(next, state)) return
      state = next
      for (const listener of [...listeners]) listener()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

export function shallowEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const keysA = Object.keys(a)
  const keysB = Object.keys(b)
  if (keysA.length !== keysB.length) return false
  for (const key of keysA) {
    if (!Object.is((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key])) return false
  }
  return true
}

/**
 * Abonniert einen Ausschnitt. Gibt der Selektor ein neues, aber gleiches
 * Objekt zurück, bleibt die alte Referenz – sonst würde useSyncExternalStore
 * endlos neu rendern.
 */
export function useStore<T, S>(store: Store<T>, selector: (state: T) => S, equal: (a: S, b: S) => boolean = shallowEqual as (a: S, b: S) => boolean): S {
  const cache = useRef<{ state: T; selector: (state: T) => S; selection: S } | null>(null)

  const getSnapshot = useCallback(() => {
    const state = store.get()
    const cached = cache.current
    if (cached && Object.is(cached.state, state) && cached.selector === selector) return cached.selection
    const selection = selector(state)
    if (cached && equal(cached.selection, selection)) {
      cache.current = { state, selector, selection: cached.selection }
      return cached.selection
    }
    cache.current = { state, selector, selection }
    return selection
  }, [store, selector, equal])

  return useSyncExternalStore(store.subscribe, getSnapshot, getSnapshot)
}
