'use client'

import Image from 'next/image'
import { Bell, Cloud, CloudOff, Search, SlidersHorizontal } from 'lucide-react'
import { useRef, type ReactNode } from 'react'

import { visibleMenus, visibleRoutes, SETTINGS_APP_ID } from '@/lib/os/registry'
import { shortcutLabel } from '@/lib/os/shortcuts'

import { useOs, useOsState, usePrefs } from './core/os-context'
import { CONNECTION_LABELS, useClock, useConnectionStatus } from './hooks'
import { closeMenu, openMenu, useOpenMenuOwner, type MenuEntry } from './menu'

const dateFormat = new Intl.DateTimeFormat('de-DE', { weekday: 'short', day: 'numeric', month: 'short' })
const timeFormat = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' })

function MenuBarButton({ owner, label, strong, children, entries, ariaLabel }: {
  owner: string
  label?: string
  strong?: boolean
  children?: ReactNode
  entries: () => MenuEntry[]
  ariaLabel?: string
}) {
  const ref = useRef<HTMLButtonElement>(null)
  const openOwner = useOpenMenuOwner()
  const open = openOwner === owner
  const show = () => {
    const rect = ref.current?.getBoundingClientRect()
    if (!rect) return
    openMenu({ x: rect.left, y: rect.bottom + 4, entries: entries(), owner, returnFocus: ref.current })
  }
  return (
    <button
      ref={ref}
      type="button"
      className="os-menubar-item"
      data-strong={strong ? 'true' : 'false'}
      data-open={open ? 'true' : 'false'}
      data-menu-owner={owner}
      aria-haspopup="menu"
      aria-expanded={open}
      aria-label={ariaLabel}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        event.preventDefault()
        if (open) closeMenu()
        else show()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowDown') {
          event.preventDefault()
          show()
        }
      }}
      // Ist schon ein Menü der Leiste offen, wechselt Überfahren das Menü – wie gewohnt.
      onPointerEnter={() => { if (openOwner?.startsWith('menubar:') && !open) show() }}
    >
      {children}
      {label}
    </button>
  )
}

export function MenuBar() {
  const { wm, appById, user, profile, mac, notifications, logout, lock } = useOs()
  const focusedId = useOsState((state) => state.focusedId)
  const focused = useOsState((state) => (state.focusedId ? state.windows[state.focusedId] : null))
  const panel = useOsState((state) => state.panel)
  const fullscreen = useOsState((state) => Boolean(state.focusedId && state.windows[state.focusedId]?.mode === 'fullscreen' && !state.windows[state.focusedId]?.minimized))
  const workspaceCount = usePrefs((prefs) => prefs.windows.workspaces)
  const activeWorkspace = useOsState((state) => state.activeWorkspace)
  const now = useClock()
  const connection = useConnectionStatus()
  const app = focused ? appById(focused.appId) : null
  const unread = notifications.inbox?.unreadCount ?? 0
  const sc = (id: Parameters<typeof shortcutLabel>[0]) => shortcutLabel(id, mac)

  const systemMenu = (): MenuEntry[] => [
    { label: 'Über FIB OS', onSelect: () => wm.openApp(SETTINGS_APP_ID, { props: { section: 'about' } }) },
    { type: 'separator' },
    { label: 'Systemeinstellungen …', shortcut: sc('settings'), onSelect: () => wm.openApp(SETTINGS_APP_ID) },
    { label: 'Programme', shortcut: sc('launchpad'), onSelect: () => wm.toggleOverlay('launchpad') },
    { label: 'Fensterübersicht', shortcut: sc('missionControl'), onSelect: () => wm.toggleOverlay('mission') },
    { type: 'separator' },
    { label: 'Bildschirm sperren', shortcut: sc('lock'), onSelect: () => void lock() },
    { label: `${user.displayName} abmelden …`, onSelect: () => void logout() },
  ]

  const appMenus = (): { label: string; entries: () => MenuEntry[] }[] => {
    if (!focused || !app) {
      return [
        {
          label: 'Ablage',
          entries: () => [
            { label: 'Programme öffnen …', shortcut: sc('launchpad'), onSelect: () => wm.toggleOverlay('launchpad') },
            { label: 'Suchen …', shortcut: sc('search'), onSelect: () => wm.setOverlay('spotlight') },
          ],
        },
        {
          label: 'Fenster',
          entries: () => [
            { label: 'Fensterübersicht', shortcut: sc('missionControl'), onSelect: () => wm.toggleOverlay('mission') },
            { label: 'Schreibtisch anzeigen', shortcut: sc('showDesktop'), onSelect: () => wm.toggleShowDesktop() },
            { type: 'separator' },
            ...Array.from({ length: workspaceCount }, (_, index) => ({
              label: `Arbeitsfläche ${index + 1}`,
              checked: activeWorkspace === index,
              shortcut: sc(`workspace${index + 1}` as Parameters<typeof shortcutLabel>[0]),
              onSelect: () => wm.switchWorkspace(index),
            })),
          ],
        },
      ]
    }
    const id = focused.id
    const isFrame = app.kind === 'frame'
    const menus: { label: string; entries: () => MenuEntry[] }[] = [
      {
        label: 'Ablage',
        entries: () => [
          { label: 'Neues Fenster', shortcut: sc('newWindow'), disabled: !app.multiInstance, onSelect: () => wm.openApp(app.id, { newWindow: true }) },
          ...(isFrame
            ? [
                { label: 'In neuem Browser-Tab öffnen', disabled: !focused.path, onSelect: () => { if (focused.path) window.open(focused.path, '_blank', 'noopener') } },
                { type: 'separator' as const },
                { label: 'Drucken …', onSelect: () => { try { wm.frame(id)?.contentWindow?.print() } catch { /* ignorieren */ } } },
              ]
            : []),
          { type: 'separator' },
          { label: 'Fenster schließen', shortcut: sc('closeWindow'), onSelect: () => void wm.close(id) },
          { label: `Alle Fenster von „${app.name}“ schließen`, onSelect: () => void wm.closeApp(app.id) },
        ],
      },
    ]
    if (isFrame) {
      const routes = visibleRoutes(app, user.permissions)
      menus.push({
        label: 'Gehe zu',
        entries: () => [
          { label: 'Zurück', onSelect: () => wm.back(id) },
          { label: 'Vorwärts', onSelect: () => wm.forward(id) },
          { label: 'Neu laden', onSelect: () => wm.reload(id) },
          { type: 'separator' },
          { label: `Startseite von ${app.name}`, onSelect: () => app.path && wm.navigate(id, app.path) },
          ...(routes.length ? [{ type: 'separator' as const }, ...routes.map((route) => ({ label: route.label, checked: focused.path?.split(/[?#]/)[0] === route.path, onSelect: () => wm.navigate(id, route.path) }))] : []),
        ],
      })
      for (const menu of visibleMenus(app, user.permissions)) {
        menus.push({
          label: menu.label,
          entries: () => menu.items.map((item) => ({
            label: item.label,
            onSelect: () => (item.action ? wm.runPageAction(item.path, item.action) : wm.openPath(item.path)),
          })),
        })
      }
    }
    menus.push({
      label: 'Fenster',
      entries: () => {
        const appWindows = wm.windowsOfApp(app.id)
        return [
          { label: 'Minimieren', shortcut: sc('minimizeWindow'), onSelect: () => wm.minimize(id) },
          { label: focused.mode === 'maximized' ? 'Verkleinern' : 'Maximieren', shortcut: sc('toggleMaximize'), disabled: !app.window.maximizable, onSelect: () => wm.toggleMaximize(id) },
          { label: focused.mode === 'fullscreen' ? 'Vollbild beenden' : 'Vollbild', shortcut: sc('toggleFullscreen'), onSelect: () => wm.toggleFullscreen(id) },
          { type: 'separator' },
          { label: 'Links anordnen', shortcut: sc('snapLeft'), onSelect: () => wm.snap(id, 'left') },
          { label: 'Rechts anordnen', shortcut: sc('snapRight'), onSelect: () => wm.snap(id, 'right') },
          { label: 'Nächstes Fenster', shortcut: sc('nextWindow'), onSelect: () => wm.cycle(1) },
          {
            label: 'Auf Arbeitsfläche',
            submenu: Array.from({ length: workspaceCount }, (_, index) => ({
              label: `Arbeitsfläche ${index + 1}`,
              checked: focused.workspace === index,
              onSelect: () => wm.moveToWorkspace(id, index),
            })),
          },
          { type: 'separator' },
          ...appWindows.map((windowId) => {
            const target = wm.state.windows[windowId]
            return { label: target.title || app.name, checked: windowId === id, onSelect: () => wm.focus(windowId) }
          }),
        ]
      },
    })
    menus.push({
      label: 'Hilfe',
      entries: () => [
        { label: 'Tastenkürzel', onSelect: () => wm.openApp(SETTINGS_APP_ID, { props: { section: 'keyboard' } }) },
        { label: 'Über FIB OS', onSelect: () => wm.openApp(SETTINGS_APP_ID, { props: { section: 'about' } }) },
      ],
    })
    return menus
  }

  const userMenu = (): MenuEntry[] => [
    { type: 'label', label: user.displayName },
    ...(profile?.agent
      ? [
          { label: `Dienstnummer ${profile.agent.badgeNumber}`, disabled: true },
          ...(profile.agent.rank ? [{ label: profile.agent.rank.name, disabled: true }] : []),
        ]
      : [{ label: 'Keine Agent-Akte verknüpft', disabled: true }]),
    { type: 'separator' },
    { label: 'Mein Konto', onSelect: () => wm.openApp('account') },
    ...(profile?.agent ? [{ label: 'Meine Personalakte', onSelect: () => wm.openPath(`/agents/${profile.agent!.id}`) }] : []),
    { label: 'Systemeinstellungen …', onSelect: () => wm.openApp(SETTINGS_APP_ID, { props: { section: 'account' } }) },
    { type: 'separator' },
    { label: 'Bildschirm sperren', shortcut: sc('lock'), onSelect: () => void lock() },
    { label: 'Abmelden …', tone: 'danger', onSelect: () => void logout() },
  ]

  const ConnectionIcon = connection.status === 'online' ? Cloud : CloudOff

  return (
    <header className="os-menubar os-surface" role="menubar" aria-label="Menüleiste" data-hidden={fullscreen ? 'true' : 'false'}>
      <MenuBarButton owner="menubar:system" entries={systemMenu} ariaLabel="FIB-Systemmenü">
        <Image src="/shield.webp" alt="" width={17} height={17} className="rounded-full" priority />
      </MenuBarButton>
      <MenuBarButton owner="menubar:app" strong label={app?.name ?? 'Schreibtisch'} entries={() => (app ? [
        { label: `Über ${app.name}`, disabled: true },
        { label: app.description, disabled: true },
        { type: 'separator' },
        { label: 'Neues Fenster', disabled: !app.multiInstance, onSelect: () => wm.openApp(app.id, { newWindow: true }) },
        { label: `${app.name} beenden`, onSelect: () => void wm.closeApp(app.id) },
      ] : systemMenu())} />
      <nav className="hidden min-w-0 items-center gap-0.5 md:flex" aria-label="Menüs der Anwendung" key={focusedId ?? 'desktop'}>
        {appMenus().map((menu) => (
          <MenuBarButton key={menu.label} owner={`menubar:${menu.label}`} label={menu.label} entries={menu.entries} />
        ))}
      </nav>

      <div className="ml-auto flex items-center gap-0.5">
        <span className="os-classification mr-2 hidden xl:inline-flex" title="Verschlusssache – nur für den Dienstgebrauch">VS · NfD</span>
        {workspaceCount > 1 && (
          <span className="os-menubar-item os-mono hidden text-[11.5px] text-[color:var(--os-text-2)] sm:inline-flex" title="Aktive Arbeitsfläche">
            {activeWorkspace + 1}/{workspaceCount}
          </span>
        )}
        <span
          className="os-menubar-item"
          title={CONNECTION_LABELS[connection.status]}
          aria-label={CONNECTION_LABELS[connection.status]}
          role="status"
          style={{ color: connection.status === 'online' ? 'var(--os-text-2)' : connection.status === 'degraded' ? 'var(--os-warning)' : 'var(--os-danger)' }}
        >
          <ConnectionIcon size={15} />
        </span>
        <button type="button" className="os-menubar-item" aria-label={`Suchen (${sc('search')})`} title={`FIB Search (${sc('search')})`} onClick={() => wm.toggleOverlay('spotlight')}>
          <Search size={14} />
        </button>
        <button
          type="button"
          className="os-menubar-item"
          data-open={panel === 'control' ? 'true' : 'false'}
          aria-label="Kontrollzentrum"
          aria-expanded={panel === 'control'}
          title="Kontrollzentrum"
          onClick={() => wm.togglePanel('control')}
        >
          <SlidersHorizontal size={14} />
        </button>
        <button
          type="button"
          className="os-menubar-item relative"
          data-open={panel === 'notifications' ? 'true' : 'false'}
          aria-label={`Mitteilungen${unread ? ` (${unread} ungelesen)` : ''}`}
          aria-expanded={panel === 'notifications'}
          title="Mitteilungszentrale"
          onClick={() => wm.togglePanel('notifications')}
        >
          <Bell size={14} />
          {unread > 0 && <span className="os-mono rounded-full bg-[color:var(--os-danger)] px-1.5 text-[10.5px] font-semibold leading-4 text-white">{unread > 99 ? '99+' : unread}</span>}
        </button>
        <button type="button" className="os-menubar-item tabular-nums" onClick={() => wm.togglePanel('notifications')} aria-label={`${dateFormat.format(now)}, ${timeFormat.format(now)} Uhr`}>
          <span className="hidden sm:inline">{dateFormat.format(now)}</span>
          <span className="os-mono">{timeFormat.format(now)}</span>
        </button>
        <MenuBarButton owner="menubar:user" entries={userMenu} ariaLabel={`Benutzer: ${user.displayName}`}>
          {user.avatarUrl ? (
            <span className="h-[18px] w-[18px] rounded-full bg-cover bg-center" style={{ backgroundImage: `url(${user.avatarUrl})` }} aria-hidden />
          ) : (
            <span className="flex h-[18px] w-[18px] items-center justify-center rounded-full bg-[color:var(--os-press)] text-[10px] font-semibold" aria-hidden>{user.displayName.charAt(0).toUpperCase()}</span>
          )}
          {profile?.agent && (
            <span className="hidden items-baseline gap-1.5 lg:inline-flex">
              <span className="os-mono text-[12px]">{profile.agent.badgeNumber}</span>
              {profile.agent.rank && <span className="max-w-[160px] truncate text-[12px] text-[color:var(--os-text-2)]">{profile.agent.rank.name}</span>}
            </span>
          )}
        </MenuBarButton>
      </div>
    </header>
  )
}
