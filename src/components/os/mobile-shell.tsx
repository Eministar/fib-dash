'use client'

import Image from 'next/image'
import { Bell, ChevronLeft, Cloud, CloudOff, Layers, Search, SlidersHorizontal, X } from 'lucide-react'
import { useEffect, useMemo, useRef } from 'react'

import { OS_CATEGORY_LABELS, OS_CATEGORY_ORDER } from '@/lib/os/registry'

import { AppIcon } from './app-icon'
import { useOs, useOsState, usePrefs } from './core/os-context'
import { ControlCenter } from './control-center'
import { FrameHost } from './frame-host'
import { useClock, useConnectionStatus } from './hooks'
import { NotificationBanners, NotificationCenter } from './notification-center'
import { Spotlight } from './spotlight'
import { useResolvedTheme } from './core/theme'

import { ModuleApp, NATIVE_APPS } from './apps/native-registry'
import { WindowChromeProvider, type WindowChrome } from './kit/window-chrome'

/** Am Telefon bleiben höchstens so viele Apps im Speicher – ältere schließen sich selbst. */
const MAX_LIVE_APPS = 5

function StatusBar() {
  const { wm, notifications } = useOs()
  const now = useClock()
  const connection = useConnectionStatus()
  const unread = notifications.inbox?.unreadCount ?? 0
  return (
    <header className="os-surface relative z-[60] flex h-11 flex-none items-center gap-1 border-b border-[color:var(--os-hairline)] px-3 text-[13px]">
      <span className="os-mono font-semibold">{now.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}</span>
      <span className="ml-1.5 inline-flex" title={connection.status} aria-label={connection.status === 'online' ? 'Verbunden' : 'Keine Verbindung'}>
        {connection.status === 'online' ? <Cloud size={14} className="text-[color:var(--os-text-2)]" /> : <CloudOff size={14} className="text-[color:var(--os-danger)]" />}
      </span>
      <div className="ml-auto flex items-center gap-1">
        <button type="button" className="os-tb-button !h-9 !w-9" aria-label="Suchen" onClick={() => wm.setOverlay('spotlight')}><Search size={17} /></button>
        <button type="button" className="os-tb-button !h-9 !w-9" aria-label="Kontrollzentrum" onClick={() => wm.togglePanel('control')}><SlidersHorizontal size={17} /></button>
        <button type="button" className="os-tb-button relative !h-9 !w-9" aria-label={`Mitteilungen${unread ? `, ${unread} ungelesen` : ''}`} onClick={() => wm.togglePanel('notifications')}>
          <Bell size={17} />
          {unread > 0 && <span className="os-badge !right-0 !top-0">{unread > 99 ? '99+' : unread}</span>}
        </button>
      </div>
    </header>
  )
}

function HomeScreen() {
  const { wm, apps, user, profile } = useOs()
  const pinned = usePrefs((prefs) => prefs.dock.pinned)
  const groups = useMemo(() => OS_CATEGORY_ORDER
    .map((category) => ({ category, apps: apps.filter((app) => !app.hidden && app.category === category).sort((a, b) => a.name.localeCompare(b.name, 'de')) }))
    .filter((group) => group.apps.length), [apps])
  const dockApps = pinned.map((id) => apps.find((app) => app.id === id)).filter((app): app is NonNullable<typeof app> => Boolean(app)).slice(0, 4)

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 pt-4">
        <div className="mb-5 flex items-center gap-3">
          <Image src="/shield.webp" alt="" width={40} height={40} className="rounded-full" />
          <div className="min-w-0">
            <p className="truncate text-[15px] font-semibold">{user.displayName}</p>
            <p className="truncate text-[12px] text-[color:var(--os-text-2)]">
              {profile?.agent ? `${profile.agent.badgeNumber}${profile.agent.rank ? ` · ${profile.agent.rank.name}` : ''}` : 'FIB OS'}
            </p>
          </div>
        </div>
        <button type="button" onClick={() => wm.setOverlay('spotlight')} className="os-input mb-6 flex h-10 w-full items-center gap-2 rounded-[11px] text-left text-[14px] text-[color:var(--os-text-3)]">
          <Search size={16} aria-hidden /> Suchen
        </button>
        {groups.map((group) => (
          <section key={group.category} className="mb-6" aria-label={OS_CATEGORY_LABELS[group.category]}>
            <h2 className="mb-2.5 text-[11.5px] font-semibold uppercase tracking-[0.08em] text-[color:var(--os-text-3)]">{OS_CATEGORY_LABELS[group.category]}</h2>
            <div className="grid grid-cols-4 gap-x-2 gap-y-4">
              {group.apps.map((app) => (
                <button key={app.id} type="button" className="flex flex-col items-center gap-1.5 rounded-[12px] py-1 active:bg-[color:var(--os-hover)]" onClick={() => wm.openApp(app.id)}>
                  <AppIcon app={app} size={54} />
                  <span className="line-clamp-2 text-center text-[11.5px] leading-tight">{app.name}</span>
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
      {dockApps.length > 0 && (
        <nav className="os-surface mx-3 mb-3 flex flex-none justify-around rounded-[22px] border border-[color:var(--os-hairline-strong)] px-2 py-2.5" aria-label="Dock">
          {dockApps.map((app) => (
            <button key={app.id} type="button" aria-label={app.name} onClick={() => wm.openApp(app.id)} className="rounded-[14px] active:scale-95">
              <AppIcon app={app} size={56} />
            </button>
          ))}
        </nav>
      )}
    </div>
  )
}

function MobileAppView({ id, visible }: { id: string; visible: boolean }) {
  const { wm, appById } = useOs()
  const window = useOsState((state) => state.windows[id])
  const theme = useResolvedTheme()
  const lightContent = usePrefs((prefs) => prefs.appearance.lightAppContent)
  const startY = useRef<number | null>(null)
  if (!window) return null
  const app = appById(window.appId)
  if (!app) return null
  const NativeApp = app.kind === 'native' ? NATIVE_APPS[app.id] ?? ModuleApp : null
  const noop = () => undefined
  const chrome: WindowChrome = {
    windowId: id,
    focused: visible,
    path: window.path,
    props: window.props,
    maximizable: false,
    mode: 'fullscreen',
    dragHandlers: { onPointerDown: noop, onDoubleClick: noop, onContextMenu: noop },
    close: () => void wm.close(id),
    minimize: () => wm.goHome(),
    zoom: noop,
    navigate: (path, title) => wm.reportLocation(id, path, title ?? window.title),
    setDirty: (dirty) => wm.reportDirty(id, dirty),
  }

  return (
    <section className="os-mobile-app" data-hidden={visible ? 'false' : 'true'} aria-hidden={!visible} inert={!visible || undefined} aria-label={app.name}>
      <header className="flex h-12 flex-none items-center gap-1 border-b border-[color:var(--os-hairline)] bg-[color:var(--os-titlebar)] px-1.5">
        {app.kind === 'frame' && (
          <button type="button" className="os-tb-button !h-10 !w-10" aria-label="Zurück" onClick={() => wm.back(id)}><ChevronLeft size={20} /></button>
        )}
        <AppIcon app={app} size={22} />
        <h1 className="min-w-0 flex-1 truncate pl-1 text-[14px] font-semibold">{window.title || app.name}</h1>
        {window.dirty && <span className="os-dirty-dot" aria-label="Ungespeicherte Eingaben" />}
        <button type="button" className="os-tb-button !h-10 !w-10" aria-label="Geöffnete Apps" onClick={() => wm.setOverlay('switcher')}><Layers size={18} /></button>
        <button type="button" className="os-tb-button !h-10 !w-10" aria-label="App schließen" onClick={() => void wm.close(id)}><X size={19} /></button>
      </header>
      <div className="relative min-h-0 flex-1">
        {window.mounted && (app.kind === 'frame' && window.src
          ? <FrameHost windowId={id} src={window.src} reloadKey={window.reloadKey} title={app.name} invert={theme === 'light' && lightContent} interactive />
          : NativeApp ? <WindowChromeProvider value={chrome}><NativeApp /></WindowChromeProvider> : null)}
      </div>
      {/* Wischen nach oben oder Tippen auf den Balken: zurück zum Startbildschirm. */}
      <div
        className="os-home-indicator"
        role="button"
        tabIndex={0}
        aria-label="Zum Startbildschirm"
        onClick={() => wm.goHome()}
        onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') wm.goHome() }}
        onPointerDown={(event) => { startY.current = event.clientY }}
        onPointerUp={(event) => {
          if (startY.current !== null && startY.current - event.clientY > 24) wm.goHome()
          startY.current = null
        }}
      >
        <span />
      </div>
    </section>
  )
}

function MobileSwitcher() {
  const { wm, appById } = useOs()
  const ids = useOsState((state) => [...state.order].reverse())
  const windows = useOsState((state) => state.windows)
  return (
    <div className="os-overlay flex flex-col" role="dialog" aria-modal="true" aria-label="Geöffnete Apps">
      <div className="os-scrim" onClick={() => wm.setOverlay(null)} />
      <div className="relative mt-14 flex items-center justify-between px-4">
        <h2 className="text-[15px] font-semibold">Geöffnete Apps</h2>
        <button type="button" className="os-button" onClick={() => { wm.setOverlay(null); wm.goHome() }}>Startbildschirm</button>
      </div>
      <ul className="relative mt-4 flex-1 space-y-2 overflow-y-auto px-4 pb-8">
        {ids.length === 0 && <li className="py-10 text-center text-[13px] text-[color:var(--os-text-2)]">Keine App geöffnet.</li>}
        {ids.map((id) => {
          const window = windows[id]
          const app = window ? appById(window.appId) : null
          if (!window || !app) return null
          return (
            <li key={id} className="flex items-center gap-3 rounded-[14px] border border-[color:var(--os-hairline)] bg-[color:var(--os-elevated)] p-3">
              <button type="button" className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => { wm.setOverlay(null); wm.focus(id) }}>
                <AppIcon app={app} size={40} />
                <span className="min-w-0">
                  <span className="block truncate text-[14px] font-semibold">{window.title || app.name}</span>
                  <span className="block truncate text-[12px] text-[color:var(--os-text-3)]">{app.name}</span>
                </span>
              </button>
              <button type="button" className="os-tb-button !h-10 !w-10" aria-label={`${window.title || app.name} schließen`} onClick={() => void wm.close(id)}><X size={18} /></button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

export function MobileShell() {
  const { wm } = useOs()
  const ids = useOsState((state) => state.order)
  const focusedId = useOsState((state) => state.focusedId)
  const home = useOsState((state) => state.home)
  const overlay = useOsState((state) => state.overlay)
  const panel = useOsState((state) => state.panel)

  // Speicher begrenzen: die am längsten nicht benutzten Apps ohne offene Eingaben schließen.
  useEffect(() => {
    if (ids.length <= MAX_LIVE_APPS) return
    const candidates = ids.filter((id) => id !== focusedId && !wm.state.windows[id]?.dirty)
    const surplus = ids.length - MAX_LIVE_APPS
    for (const id of candidates.slice(0, surplus)) void wm.close(id, { force: true })
  }, [focusedId, ids, wm])

  const showApp = !home && focusedId

  return (
    <div className="absolute inset-0 flex flex-col bg-[color:var(--os-bg)]">
      <StatusBar />
      <div className="relative flex min-h-0 flex-1 flex-col">
        <HomeScreen />
        {ids.map((id) => <MobileAppView key={id} id={id} visible={Boolean(showApp) && id === focusedId} />)}
      </div>
      <NotificationBanners />
      {panel === 'notifications' && <NotificationCenter />}
      {panel === 'control' && <ControlCenter />}
      {overlay === 'spotlight' && <Spotlight />}
      {(overlay === 'switcher' || overlay === 'mission') && <MobileSwitcher />}
    </div>
  )
}
