'use client'

import { ArrowDownRight, ArrowLeft, ArrowUpRight, FolderOpen } from 'lucide-react'
import dynamic from 'next/dynamic'
import type { ComponentType, ReactNode } from 'react'

import type { OsAppDefinition } from '@/lib/os/registry'

import { AppIcon } from '../app-icon'
import { useOs, useOsState } from '../core/os-context'
import AppLink, { AppNavigation } from '../kit/app-navigation'
import { HrWindow } from '../kit/hr'
import { EmptyState, Loading } from '../kit/ui'
import { useWindowChrome } from '../kit/window-chrome'

const load = <P extends object>(factory: () => Promise<ComponentType<P> | { default: ComponentType<P> }>) => dynamic(factory, {
  ssr: false,
  loading: () => <Loading />,
})

const VIEWS: Record<string, ComponentType> = {
  '/calendar': load(() => import('@/app/(dashboard)/calendar/page')),
  '/notes': load(() => import('@/app/(dashboard)/notes/page')),
  '/terminations': load(() => import('@/app/(dashboard)/terminations/page')),
  '/probations': load(() => import('@/components/probations/probations-workspace').then((module) => module.ProbationsWorkspace)),
  '/vertraege': load(() => import('@/app/(dashboard)/vertraege/page')),
  '/corruption-checks': load(() => import('@/components/corruption/corruption-workspace').then((module) => module.CorruptionWorkspace)),
  '/quality-checks': load(() => import('@/components/quality/qc-workspace').then((module) => module.QualityChecksWorkspace)),
  '/kummerkasten': load(() => import('@/app/(dashboard)/kummerkasten/page')),
  '/map': load(() => import('@/components/map/map-workspace').then((module) => module.MapWorkspace)),
  '/publications': load(() => import('@/app/(dashboard)/publications/page')),
  '/leadership/groups': load(() => import('@/app/(dashboard)/leadership/groups/page')),
  '/leadership/storage': load(() => import('@/components/leadership/storage-logs-workspace').then((module) => module.StorageLogsWorkspace)),
  '/logs': load(() => import('@/app/(dashboard)/logs/page')),
  '/admin/ranks': load(() => import('@/app/(dashboard)/admin/ranks/page')),
  '/admin/trainings': load(() => import('@/app/(dashboard)/admin/trainings/page')),
  '/admin/units': load(() => import('@/app/(dashboard)/admin/units/page')),
  '/admin/users': load(() => import('@/app/(dashboard)/admin/users/page')),
  '/admin/user-groups': load(() => import('@/app/(dashboard)/admin/user-groups/page')),
  '/admin/api-tokens': load(() => import('@/app/(dashboard)/admin/api-tokens/page')),
  '/exports': load(() => import('@/app/(dashboard)/exports/page')),
  '/admin/settings': load(() => import('@/app/(dashboard)/admin/settings/page')),
  '/admin/investigation-templates': load(() => import('@/components/investigations/investigation-templates').then((module) => module.InvestigationTemplates)),
  '/account': load(() => import('@/app/(dashboard)/account/page')),
  '/releases': load(() => import('@/app/(dashboard)/releases/page')),
  '/desktop': load(() => import('@/app/(dashboard)/desktop/page')),
  '/academy': load(() => import('@/app/(dashboard)/academy/page')),
  '/hr': load(() => import('@/app/(dashboard)/hr/page')),
  '/press': load(() => import('@/components/press/press-speaker-workspace').then((module) => module.PressSpeakerWorkspace)),
  '/sru': load(() => import('@/app/(dashboard)/sru/page')),
  '/air-support': load(() => import('@/app/(dashboard)/air-support/page')),
  '/detective': load(() => import('@/app/(dashboard)/detective/page')),
  '/internal-affairs': load(() => import('@/components/internal-affairs/internal-affairs-workspace').then((module) => module.InternalAffairsWorkspace)),
  '/internal-affairs/investigations': load(() => import('@/components/internal-affairs/internal-affairs-investigations').then((module) => module.InternalAffairsInvestigations)),
  '/internal-affairs/terminations': load(() => import('@/components/internal-affairs/internal-affairs-terminations-page').then((module) => module.InternalAffairsTerminationsPage)),
  '/lad': load(() => import('@/components/legal-affairs/legal-affairs-workspace').then((module) => module.LegalAffairsWorkspace)),
}

const QualityDetail = load(() => import('@/components/quality/qc-detail').then((module) => module.QualityCheckDetail))
const OfficerFile = load(() => import('@/components/quality/qc-officer-file').then((module) => module.QualityOfficerFile))
const StorageDetail = load(() => import('@/components/leadership/storage-log-entry').then((module) => module.StorageLogEntryView))
const PublicationDetail = load(() => import('@/components/publications/publication-detail').then((module) => module.PublicationDetail))
const Complaint = load(() => import('@/components/kummerkasten/kummerkasten-entry-view').then((module) => module.KummerkastenEntryView))
const TestResponses = load(() => import('@/components/modules/form-test-responses').then((module) => module.FormTestResponses))
const TestResponse = load(() => import('@/components/modules/form-test-response-detail').then((module) => module.FormTestResponseDetail))

const DETAILS = [
  { pattern: /^\/quality-checks\/officers\/([^/]+)$/, parent: '/quality-checks', label: 'Beamtenakte', render: (id: string) => <OfficerFile lspdOfficerId={id} /> },
  { pattern: /^\/quality-checks\/([^/]+)$/, parent: '/quality-checks', label: 'Qualitätskontrolle', render: (id: string) => <QualityDetail checkId={id} /> },
  { pattern: /^\/leadership\/storage\/([^/]+)$/, parent: '/leadership/storage', label: 'Lagerprotokoll', render: (slug: string) => <StorageDetail slug={slug.toUpperCase()} /> },
  { pattern: /^\/publications\/([^/]+)$/, parent: '/publications', label: 'Aushang', render: (id: string) => <PublicationDetail id={id} /> },
  { pattern: /^\/kummerkasten\/([^/]+)$/, parent: '/kummerkasten', label: 'Einsendung', render: (id: string) => <Complaint id={id} /> },
  { pattern: /^\/form-tests\/manage\/([^/]+)\/responses\/([^/]+)$/, parent: '', label: 'Testantwort', render: (id: string, responseId?: string) => <TestResponse testId={id} responseId={responseId!} /> },
  { pattern: /^\/form-tests\/manage\/([^/]+)\/responses$/, parent: '', label: 'Testergebnisse', render: (id: string) => <TestResponses testId={id} /> },
]

export function ToolWindow({ app, title, back, children, canvas = false, detail = false, nav }: {
  app?: OsAppDefinition | null
  title: string
  back?: string
  children: ReactNode
  canvas?: boolean
  /** Detailansicht: die Seite trägt ihren eigenen, spezifischeren Titel. */
  detail?: boolean
  nav?: ReactNode
}) {
  const chrome = useWindowChrome()
  return (
    <AppNavigation>
      <HrWindow
        title={title}
        meta={detail ? undefined : app?.description}
        actions={back ? <button type="button" className="hr-btn" onClick={() => chrome.navigate(back, app?.name)}><ArrowLeft size={15} /> Zur Übersicht</button> : undefined}
        toolbar={nav}
        flush
      >
        <div className="hr-legacy os-tool-workspace" data-category={app?.category} data-app={app?.id} data-canvas={canvas} data-detail={detail}>
          {children}
        </div>
      </HrWindow>
    </AppNavigation>
  )
}

export function ModuleApp() {
  const chrome = useWindowChrome()
  const id = useOsState((state) => state.windows[chrome.windowId]?.appId)
  const { appById } = useOs()
  const app = appById(id ?? '')
  const path = (chrome.path ?? app?.path ?? '').split(/[?#]/)[0].replace(/\/$/, '')
  const details = DETAILS.find((item) => item.pattern.test(path))
  const params = details?.pattern.exec(path)
  const View = VIEWS[path]
  const unitHub = app?.category === 'units' && path.startsWith('/units/')
  const hasUnitNavigation = app?.category === 'units' && (app.routes?.length ?? 0) > 1
  return (
    <ToolWindow
      app={app}
      title={details?.label ?? app?.name ?? 'Dokument'}
      back={details?.parent || undefined}
      canvas={path === '/map'}
      detail={Boolean(details)}
      nav={hasUnitNavigation ? (
        <nav className="os-module-tabs" aria-label="Module der Unit">
          <AppLink href={app.path!} aria-current={unitHub ? 'page' : undefined}><FolderOpen size={15} aria-hidden />Übersicht</AppLink>
          {app.routes?.map((route) => <AppLink key={route.path} href={route.path} aria-current={path === route.path ? 'page' : undefined}>{route.label}</AppLink>)}
        </nav>
      ) : undefined}
    >
      <div className="os-tool-content" key={path}>
        {unitHub ? <UnitIndex app={app} />
          : details && params ? details.render(params[1], params[2])
          : View ? <View />
          : <EmptyState icon={<FolderOpen size={28} />} title="Ansicht nicht gefunden" action={app?.path && app.path !== path ? <AppLink className="os-case-open" href={app.path}>Zur App-Übersicht <ArrowUpRight size={16} aria-hidden /></AppLink> : undefined} />}
      </div>
    </ToolWindow>
  )
}

function UnitIndex({ app }: { app: OsAppDefinition }) {
  return (
    <section className="os-unit-index">
      <header><AppIcon app={app} size={62} /><div><h1>{app.name}</h1>{app.description && <p>{app.description}</p>}</div></header>
      <h2>Module öffnen</h2>
      <ul>
        {app.routes?.map((route) => <li key={route.path}><AppLink href={route.path}>
          <ArrowDownRight size={18} aria-hidden /><span><strong>{route.label}</strong>{route.keywords?.[0] && <small>{route.keywords[0]}</small>}</span><ArrowUpRight size={17} aria-hidden />
        </AppLink></li>)}
      </ul>
    </section>
  )
}
