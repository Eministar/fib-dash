'use client'

import dynamic from 'next/dynamic'
import type { ComponentType } from 'react'

import { Loading } from '../kit/ui'

/**
 * Native Apps, je eigenes Code-Bundle: geladen erst beim ersten Öffnen.
 * Neue native App = Eintrag in der Registry (kind: 'native') + Zeile hier.
 */
const load = (factory: () => Promise<ComponentType>) => dynamic(factory, { ssr: false, loading: () => <Loading /> })

export const NATIVE_APPS: Record<string, ComponentType> = {
  'system-settings': load(() => import('./settings-app').then((module) => module.SettingsWindow)),
  personnel: load(() => import('./personnel/personnel-app').then((module) => module.PersonnelApp)),
}
