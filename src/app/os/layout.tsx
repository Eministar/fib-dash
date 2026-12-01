import type { Metadata, Viewport } from 'next'
import type { ReactNode } from 'react'

import './os.css'
import './workspaces.css'
import './documents.css'
import './session.css'
import './startup.css'
import './calendar.css'
import './hr.css'
import './apps.css'
import './legacy.css'
import './overlays.css'
import './akte.css'
import '@/components/investigations/binder/binder.css'
import './binder-os.css'
import './personnel.css'
import './sanctions.css'

export const metadata: Metadata = {
  title: { absolute: 'FIB OS' },
  description: 'Digitaler Arbeitsplatz des Federal Investigation Bureau.',
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#07090c',
}

export default function OsLayout({ children }: { children: ReactNode }) {
  return children
}
