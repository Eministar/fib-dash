'use client'

import { ShieldX } from 'lucide-react'
import { StatusPageFrame, StatusLink } from '@/components/layout/status-page-frame'

export function UnauthorizedContent() {
  return (
    <StatusPageFrame
      icon={ShieldX}
      kicker="Nicht berechtigt"
      code="401"
      title="Kein Zugriff"
      description="Sie haben keine Berechtigung, diese Seite anzuzeigen. Wenden Sie sich bei Rückfragen an die Administration."
    >
      <div className="mt-6 flex flex-col gap-2.5">
        <StatusLink href="/dashboard" variant="primary">Zum Dashboard</StatusLink>
        <StatusLink href="/besucherportal" variant="secondary">Zum Besucherportal</StatusLink>
        <StatusLink href="/login" variant="secondary">Zur Anmeldung</StatusLink>
      </div>
    </StatusPageFrame>
  )
}
