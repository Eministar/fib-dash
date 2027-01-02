import { AsyncLocalStorage } from 'node:async_hooks'

export const CHANGE_SET_HEADER = 'x-change-set-id'

export interface ChangeTrackingContext {
  changeSetId: string
  userId: string
  /** Aufruf per API-Token: Hier wird jede Änderung gesichert, auch an sonst ausgenommenen Modellen. */
  api?: boolean
}

const OFF = Symbol('change tracking off')
const storage = new AsyncLocalStorage<ChangeTrackingContext | typeof OFF>()

const globalStore = globalThis as typeof globalThis & { fibApiChanges?: Map<string, ChangeTrackingContext> }
/** Laufende API-Anfragen. `enterWith` in der Anmeldung erreicht die Route nicht, der Header der Anfrage schon. */
const apiChanges = (globalStore.fibApiChanges ??= new Map())

export function activateChangeTracking(context: ChangeTrackingContext): void {
  storage.enterWith(context)
}

export function registerApiChange(context: ChangeTrackingContext): void {
  apiChanges.set(context.changeSetId, context)
}

export function finishApiChange(changeSetId: string): void {
  apiChanges.delete(changeSetId)
}

export function isApiChangeRegistered(changeSetId: string): boolean {
  return apiChanges.has(changeSetId)
}

export function currentChangeTracking(): ChangeTrackingContext | undefined {
  const context = storage.getStore()
  return context === OFF ? undefined : context
}

/** Wie {@link currentChangeTracking}, erkennt zusätzlich die laufende API-Anfrage. */
export async function resolveChangeTracking(): Promise<ChangeTrackingContext | undefined> {
  const context = storage.getStore()
  if (context === OFF) return undefined
  if (context) return context
  if (apiChanges.size === 0) return undefined
  try {
    const { headers } = await import('next/headers')
    return apiChanges.get((await headers()).get(CHANGE_SET_HEADER) ?? '')
  } catch {
    // Kein Request, z. B. Hintergrundjob.
    return undefined
  }
}

/** Dateien zu API-Löschungen bleiben liegen, damit sich die Löschung zurücknehmen lässt. */
export async function keepsDeletedFiles(): Promise<boolean> {
  return Boolean((await resolveChangeTracking())?.api)
}

/** Background media jobs must not inherit the initiating request's undo snapshot. */
export function withoutChangeTracking<T>(callback: () => T): T {
  return storage.run(OFF, callback)
}
