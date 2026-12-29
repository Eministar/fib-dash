'use client'

import { useEffect } from 'react'
import { AlertTriangle } from 'lucide-react'
import { StatusPageFrame, StatusLink } from '@/components/layout/status-page-frame'
import { isChunkLoadProblem, reloadOnce } from '@/components/runtime/chunk-load-guard'

export default function ErrorPage({
  error,
}: {
  error: Error & { digest?: string }
}) {
  useEffect(() => {
    if (isChunkLoadProblem(error)) {
      if (reloadOnce('ChunkLoadError im React-Error-Boundary erkannt — automatischer Reload nach Deploy.')) {
        return
      }
    }

    console.error(error)
    fetch('/api/runtime-events', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'App-Fehler',
        message: error?.message,
        digest: error?.digest,
        path: window.location.pathname,
        stack: error?.stack,
      }),
      keepalive: true,
    }).catch(() => {})
  }, [error])

  return (
    <StatusPageFrame
      icon={AlertTriangle}
      kicker="Etwas ist schiefgelaufen"
      title="Fehler beim Laden"
      description={
        process.env.NODE_ENV === 'development' && error?.message
          ? error.message
          : error?.name === 'ChunkLoadError'
            ? 'Das Dashboard wird gerade aktualisiert. Bitte versuchen Sie es in einer Minute erneut.'
            : 'Die Anwendung konnte diesen Inhalt nicht laden. Bitte versuchen Sie es erneut.'
      }
    >
      <button type="button" className="public-retro-button" onClick={() => window.location.reload()}>Erneut versuchen</button>
      <StatusLink href="/">Zur Startseite</StatusLink>
    </StatusPageFrame>
  )
}
