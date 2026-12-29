import { cookies } from 'next/headers'
import { DashboardShell } from '@/components/layout/dashboard-shell'

import '../os/os.css'
import '../os/workspaces.css'
import '../os/documents.css'
import '../os/calendar.css'
import '../os/hr.css'
import '../os/apps.css'
import '../os/legacy.css'
import '../os/overlays.css'
import '../os/akte.css'
import '@/components/investigations/binder/binder.css'
import '../os/binder-os.css'
import '../os/personnel.css'
import '../os/sanctions.css'
import '../os/retro.css'
import '@/components/dashboard-frame/dashboard-frame.css'

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const hasSession = (await cookies()).has('auth-token')

  return <DashboardShell hasSession={hasSession}>{children}</DashboardShell>
}
