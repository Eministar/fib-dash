'use client'

import {
  AppWindow, ArrowRight, Car, Clock, CornerDownLeft, FolderPlus, Gavel, History, Lock, LogOut, Moon, Monitor,
  PanelsTopLeft, Plane, Search, Settings, Sun, UserPlus, UserRound, type LucideIcon,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

import { useFetch } from '@/hooks/use-fetch'
import { RECENT_KIND_LABELS, useRecentItems } from '@/hooks/use-recent-items'
import { SEARCH_GROUPS, isSearchable, type SearchGroup, type SearchHit } from '@/lib/core/global-search'
import { matchesSearch } from '@/lib/core/search-match'
import {
  agentHitActions,
  allowedAgentActions,
  allowedPageActions,
  type AgentActionDef,
  type PaletteActionIcon,
  type PaletteTarget,
} from '@/lib/core/palette-actions'
import { SETTINGS_APP_ID, visibleRoutes } from '@/lib/os/registry'
import { shortcutLabel } from '@/lib/os/shortcuts'

import { AppIcon } from './app-icon'
import { useOs } from './core/os-context'
import { SETTINGS_SECTIONS } from './apps/settings-sections'

const GROUP_ORDER: SearchGroup[] = ['agents', 'investigations', 'dossiers', 'persons', 'vehicles', 'mapSpots', 'entries', 'sanctions', 'ordnungen']

const ACTION_ICONS: Record<PaletteActionIcon, LucideIcon> = {
  investigation: FolderPlus,
  person: UserRound,
  vehicle: Car,
  sanction: Gavel,
  absence: Plane,
  agent: UserPlus,
  timeline: History,
}

interface Item {
  key: string
  section: string
  title: string
  code?: string
  hint?: string
  icon: ReactNode
  run: (newWindow: boolean) => void
  /** Bleibt die Suche nach Auswahl offen (z. B. Agent für eine Aktion wählen)? */
  keepOpen?: boolean
  /** Zusätzliche Suchwörter. */
  keywords?: string[]
}

const lucide = (Icon: LucideIcon) => <Icon size={17} strokeWidth={1.7} className="opacity-80" aria-hidden />

/**
 * FIB Search: Apps, Unterseiten, Einstellungen, Systemaktionen und – über
 * /api/search – Agents, Akten, Personen usw. Welche Treffer kommen, entscheidet
 * der Server anhand der Rechte; hier wird nichts zusätzlich offengelegt.
 */
export function Spotlight() {
  const { wm, apps, user, mac, logout, lock, updatePrefs, prefsStore } = useOs()
  const recent = useRecentItems()
  const [term, setTerm] = useState('')
  const [debounced, setDebounced] = useState('')
  const [active, setActive] = useState(0)
  const [agentAction, setAgentAction] = useState<AgentActionDef | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(term.trim()), 160)
    return () => window.clearTimeout(timer)
  }, [term])

  const { data, loading, error } = useFetch<SearchHit[]>(isSearchable(debounced) ? `/api/search?q=${encodeURIComponent(debounced)}` : null)
  const waiting = isSearchable(term) && (term.trim() !== debounced || loading)

  const close = () => wm.setOverlay(null)

  const items = useMemo<Item[]>(() => {
    const trimmed = term.trim()
    const go = (path: string) => (newWindow: boolean) => wm.openPath(path, { newWindow })
    const goTarget = (target: PaletteTarget) => (newWindow: boolean) => {
      if (target.action) wm.runPageAction(target.path, target.action)
      else wm.openPath(target.path, { newWindow })
    }
    const launchable = apps.filter((app) => !app.hidden)
    const hits = data ?? []

    if (agentAction) {
      if (!isSearchable(debounced)) return []
      return hits.filter((hit) => hit.group === 'agents').map((hit) => ({
        key: `${agentAction.id}:${hit.id}`,
        section: 'Agent wählen',
        title: agentAction.forAgent(hit.title),
        code: hit.code,
        hint: hit.hint,
        icon: lucide(ACTION_ICONS[agentAction.icon]),
        run: goTarget(agentAction.target(hit.id)),
      }))
    }

    const theme = prefsStore.get().prefs.appearance.theme
    const system: Item[] = [
      { key: 'sys:mission', section: 'System', title: 'Fensterübersicht', hint: shortcutLabel('missionControl', mac), icon: lucide(PanelsTopLeft), run: () => wm.setOverlay('mission'), keepOpen: true },
      { key: 'sys:launchpad', section: 'System', title: 'Programme', hint: shortcutLabel('launchpad', mac), icon: lucide(AppWindow), run: () => wm.setOverlay('launchpad'), keepOpen: true },
      { key: 'sys:desktop', section: 'System', title: 'Schreibtisch anzeigen', hint: shortcutLabel('showDesktop', mac), icon: lucide(Monitor), run: () => wm.toggleShowDesktop() },
      {
        key: 'sys:theme', section: 'System', title: theme === 'light' ? 'Dunkles Erscheinungsbild' : 'Helles Erscheinungsbild',
        icon: lucide(theme === 'light' ? Moon : Sun),
        run: () => updatePrefs((prefs) => ({ ...prefs, appearance: { ...prefs.appearance, theme: prefs.appearance.theme === 'light' ? 'dark' : 'light' } })),
      },
      { key: 'sys:lock', section: 'System', title: 'Bildschirm sperren', hint: shortcutLabel('lock', mac), icon: lucide(Lock), run: () => void lock() },
      { key: 'sys:logout', section: 'System', title: 'Abmelden', icon: lucide(LogOut), run: () => void logout() },
    ]

    const actions: Item[] = [
      ...allowedPageActions(user).map((action) => ({
        key: `action:${action.id}`, section: 'Aktionen', title: action.title, icon: lucide(ACTION_ICONS[action.icon]),
        run: goTarget({ path: action.path, action: action.action }),
        keywords: action.keywords,
      })),
      ...allowedAgentActions(user).map((action) => ({
        key: `agent-action:${action.id}`, section: 'Aktionen', title: action.title, hint: 'Danach Agent wählen', icon: lucide(ACTION_ICONS[action.icon]),
        keywords: action.keywords,
        keepOpen: true,
        run: () => {
          setAgentAction(action)
          setTerm('')
          setActive(0)
        },
      })),
    ]

    if (!trimmed) {
      return [
        ...recent.slice(0, 5).map((item) => ({
          key: `recent:${item.href}`, section: 'Zuletzt geöffnet', title: item.title, code: item.subtitle,
          hint: RECENT_KIND_LABELS[item.kind], icon: lucide(Clock), run: go(item.href),
        })),
        ...launchable.slice(0, 6).map((app) => ({
          key: `app:${app.id}`, section: 'Apps', title: app.name, hint: app.description,
          icon: <AppIcon app={app} size={22} />, run: (newWindow: boolean) => wm.openApp(app.id, { newWindow }),
        })),
      ]
    }

    const appItems = launchable
      .filter((app) => matchesSearch(trimmed, [app.name, app.description, ...(app.keywords ?? [])]))
      .slice(0, 6)
      .map((app) => ({
        key: `app:${app.id}`, section: 'Apps', title: app.name, hint: app.description,
        icon: <AppIcon app={app} size={22} />, run: (newWindow: boolean) => wm.openApp(app.id, { newWindow }),
      }))
    const routeItems = launchable.flatMap((app) => visibleRoutes(app, user.permissions)
      .filter((route) => matchesSearch(trimmed, [route.label, `${app.name} ${route.label}`, ...(route.keywords ?? [])]))
      .map((route) => ({
        key: `route:${route.path}`, section: 'Bereiche', title: route.label, hint: app.name,
        icon: <AppIcon app={app} size={22} />, run: go(route.path),
      })))
      .slice(0, 6)
    const settingsItems = SETTINGS_SECTIONS
      .filter((section) => matchesSearch(trimmed, [section.label, ...section.keywords]))
      .map((section) => ({
        key: `settings:${section.id}`, section: 'Einstellungen', title: section.label, hint: 'Systemeinstellungen',
        icon: lucide(Settings), run: () => wm.openApp(SETTINGS_APP_ID, { props: { section: section.id } }),
      }))
    const firstAgent = hits.find((hit) => hit.group === 'agents')
    const serverItems: Item[] = isSearchable(debounced)
      ? GROUP_ORDER.flatMap((group) => [
          ...hits.filter((hit) => hit.group === group).map((hit) => ({
            key: `${hit.group}:${hit.id}`, section: SEARCH_GROUPS[group], title: hit.title, code: hit.code, hint: hit.hint,
            icon: lucide(group === 'agents' ? UserRound : ArrowRight), run: go(hit.href),
          })),
          ...(group === 'agents' && firstAgent
            ? agentHitActions(user, firstAgent.id, firstAgent.title).map((action) => ({
                key: `agent-hit:${action.id}`, section: `Aktionen zu ${firstAgent.title}`, title: action.title,
                icon: lucide(ACTION_ICONS[action.icon]), run: goTarget(action.target),
              }))
            : []),
        ])
      : []

    return [
      ...appItems,
      ...serverItems,
      ...routeItems,
      ...actions.filter((action) => matchesSearch(trimmed, [action.title, ...(action.keywords ?? [])])),
      ...settingsItems,
      ...system.filter((item) => matchesSearch(trimmed, [item.title])),
    ]
  }, [agentAction, apps, data, debounced, lock, logout, mac, prefsStore, recent, term, updatePrefs, user, wm])

  const activeIndex = Math.min(active, Math.max(items.length - 1, 0))

  useEffect(() => {
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex])

  const choose = (item: Item | undefined, newWindow: boolean) => {
    if (!item) return
    if (!item.keepOpen) close()
    item.run(newWindow)
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      if (agentAction) setAgentAction(null)
      else close()
    } else if (event.key === 'Backspace' && agentAction && !term) {
      event.preventDefault()
      setAgentAction(null)
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActive((index) => (items.length ? (Math.min(index, items.length - 1) + 1) % items.length : 0))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActive((index) => (items.length ? (Math.min(index, items.length - 1) - 1 + items.length) % items.length : 0))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      choose(items[activeIndex], event.ctrlKey || event.metaKey)
    }
  }

  const sections = items.reduce<{ name: string; entries: { item: Item; index: number }[] }[]>((acc, item, index) => {
    const last = acc[acc.length - 1]
    if (last?.name === item.section) last.entries.push({ item, index })
    else acc.push({ name: item.section, entries: [{ item, index }] })
    return acc
  }, [])
  const trimmed = term.trim()

  return (
    <div className="os-overlay" onPointerDown={(event) => { if (event.target === event.currentTarget) close() }}>
      <div className="os-search os-panel" role="dialog" aria-modal="true" aria-label="FIB Search">
        <div className="relative border-b border-[color:var(--os-hairline)]">
          <Search size={20} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[color:var(--os-text-3)]" aria-hidden />
          <input
            ref={inputRef}
            value={term}
            onChange={(event) => { setTerm(event.target.value); setActive(0) }}
            onKeyDown={onKeyDown}
            className="os-search-input"
            placeholder={agentAction ? 'Agent: Name, Dienstnummer oder Discord-ID …' : 'Apps, Agents, Akten, Einstellungen, Aktionen …'}
            role="combobox"
            aria-expanded
            aria-controls="fibos-search-results"
            aria-activedescendant={items[activeIndex] ? `fibos-search-${activeIndex}` : undefined}
            aria-label="Suchbegriff"
            autoComplete="off"
            spellCheck={false}
          />
        </div>
        {agentAction && (
          <p className="flex items-center gap-2 px-4 pt-2.5 text-[12px] text-[color:var(--os-text-2)]">
            <span className="rounded-[6px] border border-[color:var(--os-hairline-strong)] px-1.5 py-0.5 text-[color:var(--os-text)]">{agentAction.title.replace(' …', '')}</span>
            Agent wählen · <kbd className="os-mono">⌫</kbd> zurück
          </p>
        )}
        <div ref={listRef} id="fibos-search-results" role="listbox" className="max-h-[min(58vh,520px)] overflow-y-auto p-2">
          {error && <p role="alert" className="px-3 py-6 text-center text-[12.5px] text-[color:var(--os-danger)]">{error}</p>}
          {sections.map((section) => (
            <section key={section.name} className="mb-2 last:mb-0" aria-label={section.name}>
              <h3 className="os-menu-label">{section.name}</h3>
              {section.entries.map(({ item, index }) => (
                <button
                  key={item.key}
                  id={`fibos-search-${index}`}
                  type="button"
                  role="option"
                  aria-selected={index === activeIndex}
                  data-active={index === activeIndex}
                  className="os-search-row"
                  onMouseMove={() => setActive(index)}
                  onClick={(event) => choose(item, event.ctrlKey || event.metaKey)}
                >
                  <span className="flex h-6 w-6 flex-none items-center justify-center">{item.icon}</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-2">
                      {item.code && <span className="os-mono text-[12px] opacity-80">{item.code}</span>}
                      <span className="truncate text-[13.5px] font-medium">{item.title}</span>
                    </span>
                    {item.hint && <span className="os-search-sub block truncate">{item.hint}</span>}
                  </span>
                  {index === activeIndex && <CornerDownLeft size={14} className="flex-none opacity-70" aria-hidden />}
                </button>
              ))}
            </section>
          ))}
          {agentAction && !trimmed && <p className="px-3 py-8 text-center text-[12.5px] text-[color:var(--os-text-3)]">Für wen? Name oder Dienstnummer eingeben.</p>}
          {isSearchable(trimmed) && waiting && <p className="px-3 py-2 text-center text-[12px] text-[color:var(--os-text-3)]" aria-live="polite">Wird gesucht …</p>}
          {trimmed && !waiting && !error && items.length === 0 && (
            <p className="px-3 py-8 text-center text-[12.5px] text-[color:var(--os-text-3)]">Nichts gefunden für „{trimmed}“.</p>
          )}
        </div>
        <div className="flex items-center gap-4 border-t border-[color:var(--os-hairline)] px-4 py-2 text-[11px] text-[color:var(--os-text-3)]">
          <span><kbd className="os-mono">↑↓</kbd> auswählen</span>
          <span><kbd className="os-mono">↵</kbd> öffnen</span>
          <span><kbd className="os-mono">{mac ? '⌘' : 'Strg'}↵</kbd> neues Fenster</span>
          <span className="ml-auto"><kbd className="os-mono">Esc</kbd> schließen</span>
        </div>
      </div>
    </div>
  )
}
