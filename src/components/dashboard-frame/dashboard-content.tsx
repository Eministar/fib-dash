'use client'

import { usePathname } from 'next/navigation'
import { useEffect, type ReactNode } from 'react'

import { ModuleApp, NATIVE_APPS } from '@/components/os/apps/native-registry'
import { useOs } from '@/components/os/core/os-context'
import { isPublicPath } from '@/lib/public-paths'
import { Loading } from '@/components/os/kit/ui'
import { StartPage } from './start-page'

/** Ordnet der Adresse ihr Werkzeug zu. Seiten ohne Werkzeug zeigen ihren eigenen Inhalt. */
export function DashboardContent({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  const { appForPath, appsReady } = useOs()
  const app = appForPath(pathname)

  if (pathname === '/') return <><StartPage />{children}</>
  if (isPublicPath(pathname)) return children
  if (app) {
    const App = NATIVE_APPS[app.id] ?? ModuleApp
    return <><PageTitle title={app.name} /><App key={app.id} /></>
  }
  if (!appsReady) return <Loading />
  if (pathname.startsWith('/form-tests/manage/')) return <ModuleApp />
  return <div className="hr"><div className="hr-legacy os-tool-workspace"><div className="os-tool-content">{children}</div></div></div>
}

/** Steht vor dem Werkzeug, damit dessen genauerer Titel danach gewinnt. */
function PageTitle({ title }: { title: string }) {
  useEffect(() => { document.title = `${title} · FIB` }, [title])
  return null
}
