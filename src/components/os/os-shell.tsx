'use client'

import { useCallback, useState, type ReactNode } from 'react'

import type { Bounds } from '@/lib/os/geometry'

import { useOs, useOsState, usePrefs } from './core/os-context'
import { ControlCenter } from './control-center'
import { Desktop, Wallpaper } from './desktop'
import { useResolvedTheme } from './core/theme'
import { Launchpad } from './launchpad'
import { LockScreen } from './lock-screen'
import { MenuLayer } from './menu'
import { AppSwitcher, MissionControl, useMissionLayout } from './mission-control'
import { MobileShell } from './mobile-shell'
import { NotificationBanners, NotificationCenter } from './notification-center'
import { OsWindow } from './os-window'
import { Spotlight } from './spotlight'
import { StartHome } from './start-home'
import { Taskbar } from './taskbar'
import { SystemController } from './system-controller'

/** Wurzel mit allen Darstellungs-Attributen, die das Designsystem auswertet. */
export function OsRoot({ children }: { children: ReactNode }) {
  const theme = useResolvedTheme()
  const accent = usePrefs((prefs) => prefs.appearance.accent)
  const reduceTransparency = usePrefs((prefs) => prefs.appearance.reduceTransparency)
  const motion = usePrefs((prefs) => prefs.appearance.motion)
  const device = useOsState((state) => state.device)
  const lightContent = usePrefs((prefs) => prefs.appearance.lightAppContent)
  return (
    <div
      className="fibos"
      data-theme={theme}
      data-app-content={theme === 'light' && lightContent ? 'light' : 'dark'}
      data-accent={accent}
      data-transparency={reduceTransparency ? 'reduced' : 'normal'}
      data-motion={motion}
      data-device={device}
      onContextMenu={(event) => {
        // Kein Browser-Kontextmenü auf Systemflächen – Eingabefelder behalten ihres.
        const target = event.target as HTMLElement
        if (!target.closest('input, textarea, [contenteditable="true"]')) event.preventDefault()
      }}
    >
      {children}
    </div>
  )
}

function WindowLayer() {
  const ids = useOsState((state) => state.order)
  const interacting = useOsState((state) => state.interacting)
  const theme = useResolvedTheme()
  const lightContent = usePrefs((prefs) => prefs.appearance.lightAppContent)
  const layout = useMissionLayout()
  const [snapPreview, setSnapPreview] = useState<Bounds | null>(null)
  const onSnapPreview = useCallback((bounds: Bounds | null) => setSnapPreview(bounds), [])
  const invert = theme === 'light' && lightContent

  return (
    <>
      {ids.map((id) => (
        <OsWindow key={id} id={id} slot={layout?.get(id) ?? null} onSnapPreview={onSnapPreview} invertContent={invert} />
      ))}
      {snapPreview && (
        <div className="os-snap-preview" style={{ left: snapPreview.x + 6, top: snapPreview.y + 6, width: snapPreview.width - 12, height: snapPreview.height - 12 }} aria-hidden />
      )}
      {/* Beim Ziehen fangen Frames keine Zeigerereignisse ab. */}
      {interacting && <div className="os-shield" aria-hidden />}
      {layout && <MissionControl layout={layout} />}
    </>
  )
}

function DesktopShell() {
  const overlay = useOsState((state) => state.overlay)
  const panel = useOsState((state) => state.panel)
  return (
    <>
      <Wallpaper />
      <Desktop />
      <WindowLayer />
      <Taskbar />
      <NotificationBanners />
      {panel === 'notifications' && <NotificationCenter />}
      {panel === 'control' && <ControlCenter />}
      {overlay === 'start' && <StartHome />}
      {overlay === 'spotlight' && <Spotlight />}
      {overlay === 'launchpad' && <Launchpad />}
      {overlay === 'switcher' && <AppSwitcher />}
    </>
  )
}

export function OsShell() {
  const { user, logout } = useOs()
  const device = useOsState((state) => state.device)
  const locked = useOsState((state) => state.locked)

  return (
    <OsRoot>
      {locked ? (
        <LockScreen displayName={user.displayName} avatarUrl={user.avatarUrl} reason={locked} onSignOut={() => void logout()} />
      ) : device === 'phone' ? (
        <MobileShell />
      ) : (
        <DesktopShell />
      )}
      <MenuLayer />
      {!locked && <SystemController />}
    </OsRoot>
  )
}
