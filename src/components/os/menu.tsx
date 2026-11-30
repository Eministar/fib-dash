'use client'

import { Check, ChevronRight } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'

import { createStore, useStore } from './core/store'

export type MenuEntry =
  | { type?: 'item'; label: string; onSelect?: () => void; shortcut?: string; disabled?: boolean; tone?: 'danger'; checked?: boolean; icon?: ReactNode; submenu?: MenuEntry[] }
  | { type: 'separator' }
  | { type: 'label'; label: string }

interface OpenMenu {
  x: number
  y: number
  entries: MenuEntry[]
  /** Element, das das Menü geöffnet hat – bekommt danach den Fokus zurück. */
  returnFocus?: HTMLElement | null
  /** Für Menüleisten-Menüs: wer gerade offen ist. */
  owner?: string
  onClose?: () => void
}

/** Nur UI-Zustand, keine Nutzerdaten – deshalb ein einfacher Modul-Store. */
const menuStore = createStore<OpenMenu | null>(null)

export function openMenu(menu: OpenMenu) {
  menuStore.get()?.onClose?.()
  menuStore.set(menu)
}

export function closeMenu() {
  const current = menuStore.get()
  if (!current) return
  menuStore.set(null)
  current.onClose?.()
  current.returnFocus?.focus?.()
}

export function useOpenMenuOwner() {
  return useStore(menuStore, (menu) => menu?.owner ?? null)
}

function isItem(entry: MenuEntry): entry is Extract<MenuEntry, { label: string; type?: 'item' }> {
  return entry.type === undefined || entry.type === 'item'
}

function MenuList({ entries, x, y, onDone, level = 0 }: { entries: MenuEntry[]; x: number; y: number; onDone: () => void; level?: number }) {
  const ref = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState({ x, y })
  const [active, setActive] = useState(-1)
  const [sub, setSub] = useState<{ index: number; x: number; y: number } | null>(null)
  const items = entries.map((entry, index) => ({ entry, index })).filter(({ entry }) => isItem(entry) && !entry.disabled)

  // Im sichtbaren Bereich halten.
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const maxX = window.innerWidth - rect.width - 6
    const maxY = window.innerHeight - rect.height - 6
    setPosition({ x: Math.max(6, Math.min(x, maxX)), y: Math.max(6, Math.min(y, maxY)) })
  }, [x, y])

  useEffect(() => {
    if (level === 0) ref.current?.focus()
  }, [level])

  const select = (index: number) => {
    const entry = entries[index]
    if (!entry || !isItem(entry) || entry.disabled) return
    if (entry.submenu) {
      const row = ref.current?.querySelector<HTMLElement>(`[data-index="${index}"]`)?.getBoundingClientRect()
      if (row) setSub({ index, x: row.right + 2, y: row.top - 5 })
      return
    }
    onDone()
    entry.onSelect?.()
  }

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (sub && level === 0 && event.key !== 'Escape' && event.key !== 'ArrowLeft') return
    const position = items.findIndex(({ index }) => index === active)
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActive(items[(position + 1) % items.length]?.index ?? -1)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActive(items[(position - 1 + items.length) % items.length]?.index ?? -1)
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      if (active >= 0) select(active)
    } else if (event.key === 'ArrowRight' && active >= 0) {
      const entry = entries[active]
      if (isItem(entry) && entry.submenu) {
        event.preventDefault()
        select(active)
      }
    } else if (event.key === 'Escape' || (event.key === 'ArrowLeft' && sub)) {
      event.preventDefault()
      event.stopPropagation()
      if (sub) setSub(null)
      else onDone()
    }
  }

  const subEntry = sub ? entries[sub.index] : null

  return (
    <>
      <div
        ref={ref}
        role="menu"
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className="os-panel os-menu os-panel-enter fixed"
        style={{ left: position.x, top: position.y, zIndex: 9600 + level }}
        onContextMenu={(event) => event.preventDefault()}
      >
        {entries.map((entry, index) => {
          if (entry.type === 'separator') return <div key={`sep-${index}`} role="separator" className="os-menu-separator" />
          if (entry.type === 'label') return <div key={`label-${index}`} className="os-menu-label">{entry.label}</div>
          return (
            <button
              key={`${entry.label}-${index}`}
              type="button"
              role={entry.checked !== undefined ? 'menuitemcheckbox' : 'menuitem'}
              aria-checked={entry.checked}
              aria-haspopup={entry.submenu ? 'menu' : undefined}
              aria-disabled={entry.disabled || undefined}
              data-index={index}
              data-active={active === index}
              data-disabled={entry.disabled ? 'true' : 'false'}
              data-tone={entry.tone}
              tabIndex={-1}
              className="os-menu-item"
              onMouseEnter={() => {
                setActive(index)
                if (entry.submenu) select(index)
                else setSub(null)
              }}
              onClick={() => select(index)}
            >
              <span className="flex w-4 flex-none justify-center" aria-hidden>
                {entry.checked ? <Check size={13} strokeWidth={2.4} /> : entry.icon}
              </span>
              <span className="min-w-0 flex-1 truncate">{entry.label}</span>
              {entry.shortcut && <span className="os-menu-shortcut">{entry.shortcut}</span>}
              {entry.submenu && <ChevronRight size={13} className="ml-auto opacity-70" aria-hidden />}
            </button>
          )
        })}
      </div>
      {sub && subEntry && isItem(subEntry) && subEntry.submenu && (
        <MenuList entries={subEntry.submenu} x={sub.x} y={sub.y} onDone={onDone} level={level + 1} />
      )}
    </>
  )
}

/** Einmal im OS gerendert: zeigt das gerade offene Menü. */
export function MenuLayer() {
  const menu = useStore(menuStore, (state) => state)

  useEffect(() => {
    if (!menu) return
    const onPointer = (event: PointerEvent) => {
      if ((event.target as Element | null)?.closest?.('[role="menu"]')) return
      if (menu.owner && (event.target as Element | null)?.closest?.(`[data-menu-owner="${menu.owner}"]`)) return
      closeMenu()
    }
    const onBlur = () => closeMenu()
    window.addEventListener('pointerdown', onPointer, true)
    window.addEventListener('blur', onBlur)
    window.addEventListener('resize', onBlur)
    return () => {
      window.removeEventListener('pointerdown', onPointer, true)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('resize', onBlur)
    }
  }, [menu])

  if (!menu) return null
  return <MenuList key={`${menu.x}:${menu.y}:${menu.owner ?? ''}`} entries={menu.entries} x={menu.x} y={menu.y} onDone={closeMenu} />
}
