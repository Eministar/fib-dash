'use client'

import { Search } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'

import { matchesSearch } from '@/lib/core/search-match'
import { OS_CATEGORY_LABELS, OS_CATEGORY_ORDER, type OsAppDefinition } from '@/lib/os/registry'

import { AppIcon } from './app-icon'
import { useOs, usePrefs } from './core/os-context'
import { openMenu } from './menu'

/** Alle Apps, nach Bereichen geordnet. Tippen filtert, Pfeile bewegen, Enter öffnet. */
export function Launchpad() {
  const { wm, apps, updatePrefs } = useOs()
  const pinned = usePrefs((prefs) => prefs.dock.pinned)
  const desktopIcons = usePrefs((prefs) => prefs.desktop.icons)
  const [term, setTerm] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const gridRef = useRef<HTMLDivElement>(null)

  useEffect(() => { inputRef.current?.focus() }, [])

  const groups = useMemo(() => {
    const visible = apps.filter((app) => !app.hidden && (!term.trim() || matchesSearch(term, [app.name, app.description, ...(app.keywords ?? [])])))
    return OS_CATEGORY_ORDER
      .map((category) => ({ category, apps: visible.filter((app) => app.category === category).sort((a, b) => a.name.localeCompare(b.name, 'de')) }))
      .filter((group) => group.apps.length > 0)
  }, [apps, term])
  const flat = groups.flatMap((group) => group.apps)

  const close = () => wm.setOverlay(null)
  const launch = (app: OsAppDefinition, newWindow = false) => {
    close()
    wm.openApp(app.id, { newWindow })
  }

  const focusButton = (index: number) => gridRef.current?.querySelectorAll<HTMLButtonElement>('[data-launch]')[index]?.focus()

  const onGridKey = (event: React.KeyboardEvent) => {
    const buttons = [...(gridRef.current?.querySelectorAll<HTMLButtonElement>('[data-launch]') ?? [])]
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
    if (index < 0) return
    const rect = buttons[index].getBoundingClientRect()
    const sameRow = buttons.filter((button) => Math.abs(button.getBoundingClientRect().top - rect.top) < 4).length
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: sameRow, ArrowUp: -sameRow }[event.key]
    if (!step) return
    event.preventDefault()
    focusButton(Math.min(buttons.length - 1, Math.max(0, index + step)))
  }

  return (
    <div className="os-overlay flex flex-col" role="dialog" aria-modal="true" aria-label="Programme" onKeyDown={(event) => { if (event.key === 'Escape') close() }}>
      <div className="os-scrim" onPointerDown={close} />
      <div className="relative mx-auto mt-[calc(var(--os-menubar-h)+28px)] w-[min(420px,calc(100vw-32px))]">
        <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[color:var(--os-text-3)]" aria-hidden />
        <input
          ref={inputRef}
          value={term}
          onChange={(event) => setTerm(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && flat[0]) launch(flat[0], event.ctrlKey || event.metaKey)
            if (event.key === 'ArrowDown') { event.preventDefault(); focusButton(0) }
          }}
          placeholder="Programme durchsuchen"
          aria-label="Programme durchsuchen"
          className="os-input h-9 w-full rounded-[10px] pl-9 text-[14px]"
        />
      </div>
      <div ref={gridRef} className="relative mx-auto mt-6 w-full max-w-[1100px] flex-1 overflow-y-auto px-6 pb-24" onKeyDown={onGridKey} onPointerDown={(event) => { if (event.target === event.currentTarget) close() }}>
        {groups.length === 0 && <p className="mt-16 text-center text-[13px] text-[color:var(--os-text-2)]">Keine App gefunden.</p>}
        {groups.map((group) => (
          <section key={group.category} className="mb-7" aria-label={OS_CATEGORY_LABELS[group.category]}>
            <h2 className="mb-3 px-2 text-[11.5px] font-semibold uppercase tracking-[0.09em] text-[color:var(--os-text-2)]">{OS_CATEGORY_LABELS[group.category]}</h2>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(112px,1fr))] gap-y-4">
              {group.apps.map((app) => (
                <button
                  key={app.id}
                  type="button"
                  data-launch
                  className="group flex flex-col items-center gap-2 rounded-[12px] px-2 py-3 text-center transition-colors hover:bg-[color:var(--os-hover)] focus-visible:bg-[color:var(--os-hover)]"
                  onClick={(event) => launch(app, event.ctrlKey || event.metaKey)}
                  onContextMenu={(event) => {
                    event.preventDefault()
                    const isPinned = pinned.includes(app.id)
                    const onDesktop = desktopIcons.some((icon) => icon.appId === app.id)
                    openMenu({
                      x: event.clientX,
                      y: event.clientY,
                      returnFocus: event.currentTarget,
                      entries: [
                        { label: 'Öffnen', onSelect: () => launch(app) },
                        { label: 'In neuem Fenster öffnen', disabled: !app.multiInstance, onSelect: () => launch(app, true) },
                        { type: 'separator' },
                        { label: 'Im Dock behalten', checked: isPinned, onSelect: () => updatePrefs((prefs) => ({ ...prefs, dock: { ...prefs.dock, pinned: isPinned ? prefs.dock.pinned.filter((id) => id !== app.id) : [...prefs.dock.pinned, app.id] } })) },
                        {
                          label: onDesktop ? 'Vom Schreibtisch entfernen' : 'Auf den Schreibtisch legen',
                          onSelect: () => updatePrefs((prefs) => {
                            if (onDesktop) return { ...prefs, desktop: { ...prefs.desktop, icons: prefs.desktop.icons.filter((icon) => icon.appId !== app.id) } }
                            const taken = new Set(prefs.desktop.icons.map((icon) => `${icon.col}:${icon.row}`))
                            let row = 0
                            while (taken.has(`0:${row}`)) row += 1
                            return { ...prefs, desktop: { ...prefs.desktop, icons: [...prefs.desktop.icons, { appId: app.id, col: 0, row }] } }
                          }),
                        },
                      ],
                    })
                  }}
                >
                  <span className="transition-transform duration-150 group-active:scale-95">
                    <AppIcon app={app} size={64} />
                  </span>
                  <span className="line-clamp-2 text-[12.5px] leading-tight text-[color:var(--os-text)]">{app.name}</span>
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  )
}
