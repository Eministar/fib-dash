import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import '../os/session.css'

export const metadata: Metadata = { title: 'Anmeldung' }

export default function Layout({ children }: { children: ReactNode }) {
  return children
}
