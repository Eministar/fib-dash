'use client'

import { FileQuestion } from 'lucide-react'
import { StatusPageFrame, StatusLink } from '@/components/layout/status-page-frame'

export function NotFoundContent() {
  return (
    <StatusPageFrame
      icon={FileQuestion}
      kicker="Nicht gefunden"
      code="404"
      title="Seite nicht gefunden"
      description="Diese Seite existiert nicht, wurde verschoben oder der Link ist veraltet."
    >
      <StatusLink href="/">Zur Startseite</StatusLink>
    </StatusPageFrame>
  )
}
