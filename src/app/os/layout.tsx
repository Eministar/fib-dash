import type { Metadata, Viewport } from 'next'
import type { ReactNode } from 'react'

import './os.css'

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
