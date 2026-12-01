'use client'

import { ArrowLeft } from 'lucide-react'
import dynamic from 'next/dynamic'

import { AppNavigation } from '../../kit/app-navigation'
import { AppShell, Loading, ToolbarButton, ToolbarSpacer, ToolbarTitle } from '../../kit/ui'
import { useWindowChrome } from '../../kit/window-chrome'
import { AgentOnboarding } from './agent-onboarding'
import { PersonnelDesk } from './personnel-desk'

const AgentIntake = dynamic(() => import('@/components/agents/agent-intake').then((module) => module.AgentIntake), { loading: () => <Loading /> })
const AgentAdministration = dynamic(() => import('@/components/agents/agent-administration').then((module) => module.AgentAdministration), { loading: () => <Loading /> })
const AgentTimeline = dynamic(() => import('@/components/agents/agent-timeline-view').then((module) => module.AgentTimelineView), { loading: () => <Loading /> })

export function PersonnelApp() {
  const chrome = useWindowChrome()
  const url = new URL(chrome.path ?? '/agents', 'https://fib.invalid')
  const path = url.pathname.replace(/\/$/, '')
  const match = /^\/agents\/([^/]+)(?:\/(timeline))?$/.exec(path)
  const agentId = match?.[1]
  const archive = url.searchParams.get('from') === 'archive'
  const backToList = () => chrome.navigate(archive ? '/terminated-agents' : '/agents', 'Personalverwaltung')
  const edit = url.searchParams.get('view') === 'verwaltung' || ['absence', 'sanction'].includes(url.searchParams.get('action') ?? '')
  const intake = path === '/agents/new'
  const timeline = Boolean(match?.[2])

  if (intake) return <AgentOnboarding onBack={backToList} />
  if (agentId && (edit || timeline)) {
    const title = intake ? 'Agent einstellen' : timeline ? 'Dienstverlauf' : 'Aktenverwaltung'
    const back = () => {
      if (agentId && !intake) chrome.navigate(`/agents/${agentId}${archive ? '?from=archive' : ''}`, 'Personalakte')
      else backToList()
    }
    return (
      <AppNavigation>
        <AppShell toolbar={<><ToolbarButton icon={<ArrowLeft size={17} />} label="Zurück" onClick={back} /><ToolbarTitle title={title} /><ToolbarSpacer /></>}>
          <div className="os-case-page os-form-workspace hr-legacy" data-detail="true" data-print-workspace={timeline ? 'personnel' : undefined}>
            {intake ? <AgentIntake /> : timeline ? <AgentTimeline key={agentId} id={agentId!} /> : <AgentAdministration key={agentId} id={agentId!} />}
          </div>
        </AppShell>
      </AppNavigation>
    )
  }
  const terminated = path === '/terminated-agents'
  const sanction = url.searchParams.get('action') === 'sanction'
  return <PersonnelDesk agentId={agentId ?? null} archive={terminated || archive} sanction={sanction && !agentId} />
}
