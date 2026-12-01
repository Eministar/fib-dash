'use client'

import { Archive, FilePlus2, FileText, KeyRound, PenLine } from 'lucide-react'
import dynamic from 'next/dynamic'
import { useState } from 'react'

import { UploadKeysManager } from '@/components/uploads/upload-keys-manager'
import { UploadsWorkspace } from '@/components/uploads/uploads-workspace'
import { useConfirm } from '@/components/ui/confirm-dialog'
import { useFetch } from '@/hooks/use-fetch'
import { hasPermission } from '@/lib/permissions'

import { useOs } from '../../core/os-context'
import { AppNavigation } from '../../kit/app-navigation'
import { AppShell, ToolbarSpacer, ToolbarTitle, Loading, formatDate } from '../../kit/ui'
import { useWindowChrome } from '../../kit/window-chrome'

const Editor = dynamic(() => import('./document-editor').then((module) => module.DocumentEditor), { ssr: false, loading: () => <Loading label="Schreibplatz wird geladen …" /> })
const BASE = '/uploads/schreiben'

type Summary = { id: string; title: string; updatedAt: string }

export function DocumentsApp() {
  const chrome = useWindowChrome()
  const { user, wm } = useOs()
  const confirm = useConfirm()
  const [reset, setReset] = useState(0)
  const path = (chrome.path ?? BASE).split(/[?#]/)[0].replace(/\/$/, '')
  const writing = path === BASE || path.startsWith(`${BASE}/`)
  const keys = path === '/uploads/keys'
  const draftId = writing && path !== BASE ? path.slice(BASE.length + 1) : null
  const canManage = hasPermission(user, 'uploads:manage')
  const drafts = useFetch<Summary[]>(writing ? '/api/os/documents' : null, 60_000)

  const go = async (target: string, title?: string, forceNew = false) => {
    if (path === target && !forceNew) return
    const active = wm.state.windows[chrome.windowId]
    if (active?.dirty && !await confirm({
      title: 'Ungespeicherte Änderungen verwerfen?',
      description: 'Der letzte gespeicherte Stand bleibt in Ihren Entwürfen.',
      confirmLabel: 'Änderungen verwerfen',
      tone: 'danger',
    })) return
    chrome.setDirty(false)
    if (forceNew) setReset((value) => value + 1)
    chrome.navigate(target, title ?? 'Dokumente')
  }

  return (
    <AppNavigation>
      <AppShell toolbar={<><ToolbarTitle title="Dokumente" /><ToolbarSpacer /></>}>
        <div className="os-documents">
          <nav className="os-module-tabs" aria-label="Dokumentbereiche">
            <button type="button" aria-current={writing ? 'page' : undefined} onClick={() => void go(BASE)}><PenLine size={16} aria-hidden />Schreibplatz</button>
            <button type="button" aria-current={!writing && !keys ? 'page' : undefined} onClick={() => void go('/uploads')}><Archive size={16} aria-hidden />Dateiablage</button>
            {canManage && <button type="button" aria-current={keys ? 'page' : undefined} onClick={() => void go('/uploads/keys')}><KeyRound size={16} aria-hidden />Upload-Schlüssel</button>}
          </nav>
          {writing ? (
            <div className="os-writing-desk">
              <aside className="os-draft-index" aria-label="Meine Entwürfe">
                <button className="os-new-draft" type="button" onClick={() => void go(BASE, 'Neues Dokument', true)}><FilePlus2 size={17} aria-hidden />Neues Dokument</button>
                <h2>Meine Entwürfe</h2>
                {drafts.error ? <p role="status">{drafts.error} <button type="button" onClick={() => void drafts.refetch()}>Erneut laden</button></p>
                  : drafts.loading && !drafts.data ? <p>Wird geladen …</p>
                  : drafts.data?.length === 0 ? <p>Gespeicherte Entwürfe erscheinen hier.</p> : null}
                <ul>
                  {drafts.data?.map((draft) => <li key={draft.id}><button className="os-draft-link" type="button" aria-current={draftId === draft.id ? 'page' : undefined} onClick={() => void go(`${BASE}/${draft.id}`, draft.title)}>
                    <FileText size={16} aria-hidden /><span><strong>{draft.title}</strong><small>{formatDate(draft.updatedAt)}</small></span>
                  </button></li>)}
                </ul>
              </aside>
              <Editor
                key={`${draftId ?? 'new'}:${reset}`}
                draftId={draftId}
                onSaved={(id, title) => { chrome.navigate(`${BASE}/${id}`, title); void drafts.refetch() }}
              />
            </div>
          ) : <div className="os-case-page os-form-workspace">
            {keys ? (canManage ? <UploadKeysManager /> : <p>Für die Verwaltung von Upload-Schlüsseln fehlt Ihnen die Berechtigung.</p>) : <UploadsWorkspace canManage={canManage} />}
          </div>}
        </div>
      </AppShell>
    </AppNavigation>
  )
}
