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
      <StatusLink href="/">Zur Startseite</StatusLink>
    </StatusPageFrame>
  )
}
