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
  ordnungen: load(() => import('./regulations-app').then((module) => module.RegulationsApp)),
  uploads: load(() => import('./documents/documents-app').then((module) => module.DocumentsApp)),
  investigations: load(() => import('./investigations-app').then((module) => module.InvestigationsApp)),
  bodycam: load(() => import('./investigations-app').then(({ InvestigationsApp }) => function Bodycams() { return <InvestigationsApp bodycamOnly /> })),
  overview: load(() => import('./overview/overview-app').then((module) => module.OverviewApp)),
  calendar: load(() => import('./calendar/calendar-app').then((module) => module.CalendarApp)),
  notes: load(() => import('./notes/notes-app').then((module) => module.NotesApp)),
  terminations: load(() => import('./terminations/terminations-app').then((module) => module.TerminationsApp)),
  probations: load(() => import('./probations/probations-app').then((module) => module.ProbationsApp)),
  duty: load(() => import('./duty/duty-app').then((module) => module.DutyApp)),
  sanctions: load(() => import('./sanctions/sanctions-app').then((module) => module.SanctionsApp)),
  'rank-changes': load(() => import('./rank-changes/rank-changes-app').then((module) => module.RankChangesApp)),
}

export const ModuleApp = load(() => import('./module-app').then((module) => module.ModuleApp))
