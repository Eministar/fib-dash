'use client'

import { ArrowLeft, Car, FolderOpen, Images, Library, Network, Share2, UserSearch, Video } from 'lucide-react'
import { useEffect, useRef } from 'react'

import { BodycamCatalog } from '@/components/investigations/bodycam-catalog'
import { CustodyPrintView } from '@/components/investigations/custody-print-view'
import { DossiersWorkspace } from '@/components/investigations/dossiers-workspace'
import { InvestigationDetail } from '@/components/investigations/investigation-detail'
import { InvestigationsWorkspace } from '@/components/investigations/investigations-workspace'
import { LinkGraphView } from '@/components/investigations/link-graph-view'
import { PersonRegister } from '@/components/investigations/person-register'
import { PhotoCatalogPage } from '@/components/investigations/photo-catalog'
import { ShareManager } from '@/components/investigations/share-manager'
import { VehicleRegister } from '@/components/investigations/vehicle-register'
import { hasPermission } from '@/lib/permissions'

import { useOs } from '../core/os-context'
import AppLink, { AppNavigation } from '../kit/app-navigation'
import { AppShell, ToolbarButton, ToolbarSpacer, ToolbarTitle } from '../kit/ui'
import { useWindowChrome } from '../kit/window-chrome'

const SECTIONS = [
  { path: '/investigations', label: 'Einsatzakten', icon: FolderOpen, View: InvestigationsWorkspace },
  { path: '/investigations/dossiers', label: 'Familienregister', icon: Library, View: DossiersWorkspace },
  { path: '/investigations/persons', label: 'Personen', icon: UserSearch, View: PersonRegister },
  { path: '/investigations/vehicles', label: 'Fahrzeuge', icon: Car, View: VehicleRegister },
  { path: '/investigations/graph', label: 'Netzwerk', icon: Network, View: LinkGraphView },
  { path: '/investigations/clips', label: 'Bodycams', icon: Video, View: BodycamCatalog },
  { path: '/investigations/photos', label: 'Fotos', icon: Images, View: PhotoCatalogPage },
  { path: '/investigations/shares', label: 'Freigaben', icon: Share2, View: ShareManager },
]

export function InvestigationsApp({ bodycamOnly = false }: { bodycamOnly?: boolean }) {
  const chrome = useWindowChrome()
  const { user } = useOs()
  const location = chrome.path ?? '/investigations'
  const path = location.split(/[?#]/)[0].replace(/\/$/, '')
  const caseIndex = useRef('/investigations')
  useEffect(() => {
    if (path === '/investigations') caseIndex.current = location
  }, [location, path])
  const custodyId = /^\/investigations\/evidence\/([^/]+)\/custody$/.exec(path)?.[1]
  const section = SECTIONS.find((item) => item.path === path)
  const caseId = !section && /^\/investigations\/([^/]+)$/.exec(path)?.[1]
  const View = bodycamOnly ? BodycamCatalog : section?.View
  const sections = SECTIONS.filter((item) => item.View !== ShareManager || hasPermission(user, 'investigations:manage'))

  return (
    <AppNavigation>
      <AppShell toolbar={<>
        {!bodycamOnly && (caseId || custodyId) && (
          <ToolbarButton icon={<ArrowLeft size={17} />} label="Zur Aktenliste" onClick={() => chrome.navigate(caseIndex.current, 'Ermittlungsakten')} />
        )}
        <ToolbarTitle title={bodycamOnly ? 'Bodycams' : 'Ermittlungsakten'} />
        <ToolbarSpacer />
      </>}>
        <div className="os-case-app" data-print-workspace={!bodycamOnly && custodyId ? 'custody' : undefined}>
          {!bodycamOnly && (
            <nav className="os-module-tabs print:hidden" aria-label="Ermittlungsbereiche">
              {sections.map(({ path: href, label, icon: Icon }) => (
                <AppLink key={href} href={href} aria-current={(href === path || (!section && href === '/investigations')) ? 'page' : undefined}>
                  <Icon size={16} aria-hidden />{label}
                </AppLink>
              ))}
            </nav>
          )}
          {View ? <div className="os-case-page" key={path}><View /></div>
            : custodyId ? <div className="os-case-page"><CustodyPrintView key={custodyId} evidenceId={custodyId} /></div>
            : caseId ? <div className="os-case-page"><InvestigationDetail key={caseId} investigationId={caseId} /></div>
            : <p className="os-case-page">Diese Ermittlungsansicht wurde nicht gefunden.</p>}
        </div>
      </AppShell>
    </AppNavigation>
  )
}
