'use client'

import { ArrowUpRight, Bell, CircleUserRound, LayoutGrid, LockKeyhole, Search, Settings, X } from 'lucide-react'
import { useEffect, useRef } from 'react'

import { SETTINGS_APP_ID } from '@/lib/os/registry'

import { AppIcon } from './app-icon'
import { useOs, useOsState, usePrefs } from './core/os-context'

export function StartHome() {
  const { wm, user, apps, lock, profile, notifications } = useOs()
  const pinned = usePrefs((prefs) => prefs.dock.pinned)
  const showRecents = usePrefs((prefs) => prefs.dock.showRecents)
  const ref = useRef<HTMLDivElement>(null)
  const state = useOsState((state) => state)
  const recent = wm.recentWindows(state).slice(0, 4)
  const shortcuts = (pinned.length ? pinned.map((id) => apps.find((app) => app.id === id)) : apps).filter((app) => app && !app.hidden).slice(0, 10)
  const close = () => wm.setOverlay(null)

  useEffect(() => { ref.current?.querySelector('button')?.focus() }, [])

  return (
    <>
      <div className="os-start-dismiss" onPointerDown={close} aria-hidden />
      <div className="os-start-menu" ref={ref} role="dialog" aria-label="Start" onKeyDown={(event) => {
        if (event.key === 'Escape') { event.stopPropagation(); close() }
      }}>
        <div className="os-start-search-row">
          <button type="button" className="os-home-search" onClick={() => wm.setOverlay('spotlight')}><Search size={17} aria-hidden /> Apps, Agents, Akten und Befehle suchen</button>
          <button type="button" className="os-tb-button" aria-label="Startmenü schließen" onClick={close}><X size={17} /></button>
        </div>
        <div className="os-start-body">
          <section aria-label="Angeheftete Apps">
            <header><h2>Angeheftet</h2><button type="button" onClick={() => wm.setOverlay('launchpad')}><LayoutGrid size={14} aria-hidden />Alle Apps</button></header>
            <ul className="os-start-shortcuts">
              {shortcuts.map((app) => app && <li key={app.id}><button type="button" onClick={() => { close(); wm.openApp(app.id) }}>
                <AppIcon app={app} size={34} /><span><strong>{app.name}</strong></span><ArrowUpRight size={14} aria-hidden />
              </button></li>)}
            </ul>
          </section>
          {showRecents && recent.length > 0 && <section aria-label="Geöffnete Fenster">
            <header><h2>Geöffnete Fenster</h2></header>
            <ul className="os-start-recents">
              {recent.map((id) => {
                const current = state.windows[id]
                const app = apps.find((candidate) => candidate.id === current?.appId)
                return app && current && <li key={id}><button type="button" onClick={() => { close(); wm.focus(id) }}><AppIcon app={app} size={23} /><span>{current.title || app.name}</span></button></li>
              })}
            </ul>
          </section>}
        </div>
        <footer className="os-start-footer">
          <button type="button" className="os-start-account" onClick={() => { close(); wm.openApp('account') }}>
            <CircleUserRound size={23} aria-hidden /><span><strong>{user.displayName}</strong>{profile?.agent && <small>{profile.agent.rank?.name} · {profile.agent.badgeNumber}</small>}</span>
          </button>
          <div>
            <button type="button" className="os-tb-button" title="Mitteilungen" aria-label={`Mitteilungen, ${notifications.inbox?.unreadCount ?? 0} ungelesen`} onClick={() => { close(); wm.setPanel('notifications') }}><Bell size={17} /></button>
            <button type="button" className="os-tb-button" title="Systemeinstellungen" aria-label="Systemeinstellungen" onClick={() => { close(); wm.openApp(SETTINGS_APP_ID) }}><Settings size={17} /></button>
            <button type="button" className="os-tb-button" title="Arbeitsplatz sperren" aria-label="Arbeitsplatz sperren" onClick={() => { close(); void lock() }}><LockKeyhole size={17} /></button>
          </div>
        </footer>
      </div>
    </>
  )
}
