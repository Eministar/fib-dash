'use client'

import { memo } from 'react'
import {
  ArrowUpDown, BadgeCheck, CalendarDays, ClipboardCheck, Download, FileText, FolderSearch, FolderUp, Gavel,
  GraduationCap, History, KeyRound, LayoutDashboard, Map as MapIcon, Megaphone, MessageSquareWarning,
  MonitorDown, ScrollText, Settings, Settings2, Shield, ShieldCheck, Sliders, StickyNote, Timer, UserCog, UserRound,
  UserX, Users, Video, Warehouse, Briefcase, FileSignature, LibraryBig, Hourglass, BarChart3, Network,
  type LucideIcon,
} from 'lucide-react'

import { unitIconComponent } from '@/components/units/unit-icon'
import type { OsAppDefinition, OsIconKey, OsTint } from '@/lib/os/registry'

const ICONS: Record<Exclude<OsIconKey, `unit:${string}`>, LucideIcon> = {
  overview: LayoutDashboard,
  calendar: CalendarDays,
  duty: Timer,
  notes: StickyNote,
  agents: Users,
  rank: ArrowUpDown,
  termination: UserX,
  probation: Hourglass,
  sanction: Gavel,
  corruption: ShieldCheck,
  quality: ClipboardCheck,
  investigation: FolderSearch,
  bodycam: Video,
  kummerkasten: MessageSquareWarning,
  map: MapIcon,
  agreement: FileSignature,
  upload: FolderUp,
  ordnung: LibraryBig,
  publication: Megaphone,
  leadership: Network,
  storage: Warehouse,
  logs: ScrollText,
  ranks: Shield,
  trainings: GraduationCap,
  'units-admin': Briefcase,
  users: UserCog,
  groups: BadgeCheck,
  'api-tokens': KeyRound,
  exports: Download,
  'admin-settings': Sliders,
  templates: FileText,
  account: UserRound,
  releases: History,
  'desktop-app': MonitorDown,
  settings: Settings,
  document: FileText,
  statistics: BarChart3,
}

/** Flächenfarbe und Symbolfarbe je Tint – gedämpft, ohne Verläufe. */
/** Kräftige Big-Sur-Farben; das Licht macht der Verlauf in .os-app-icon. */
export const TINTS: Record<OsTint, { bg: string; fg: string }> = {
  graphite: { bg: '#4a4a52', fg: '#ffffff' },
  navy: { bg: '#1d4fc4', fg: '#ffffff' },
  slate: { bg: '#4f6378', fg: '#ffffff' },
  oxblood: { bg: '#b3263a', fg: '#ffffff' },
  olive: { bg: '#5f8a26', fg: '#ffffff' },
  bronze: { bg: '#c98a14', fg: '#ffffff' },
  steel: { bg: '#5b7a9c', fg: '#ffffff' },
  plum: { bg: '#7d3dc4', fg: '#ffffff' },
  teal: { bg: '#0f9a8f', fg: '#ffffff' },
}

/** Akten-Apps tragen einen manilafarbenen Reiter im Symbol. */
const DOSSIER_APPS = new Set(['personnel', 'investigations', 'ordnungen', 'sanctions', 'terminations', 'quality', 'corruption', 'agreements'])

function mix(hex: string, amount: number) {
  // Unit-Farben dunkel abmischen, damit beliebige Farben ruhig wirken.
  const value = Number.parseInt(hex.slice(1), 16)
  const channel = (shift: number) => Math.round(((value >> shift) & 255) * amount + 18 * (1 - amount))
  return `rgb(${channel(16)}, ${channel(8)}, ${channel(0)})`
}

function iconFor(key: OsIconKey): LucideIcon {
  if (key.startsWith('unit:')) return unitIconComponent(key.slice(5)) ?? Settings2
  return ICONS[key as keyof typeof ICONS] ?? FileText
}

export const AppIcon = memo(function AppIcon({ app, size = 48, className }: { app: Pick<OsAppDefinition, 'icon' | 'tint' | 'color' | 'name'> & { id?: string }; size?: number; className?: string }) {
  const Icon = iconFor(app.icon)
  const tint = TINTS[app.tint]
  const bg = app.color ? mix(app.color, 0.85) : tint.bg
  const fg = app.color ? '#f2f2f2' : tint.fg
  return (
    <span
      className={`os-app-icon ${className ?? ''}`}
      data-dossier={app.id && DOSSIER_APPS.has(app.id) && size >= 28 ? 'true' : undefined}
      style={{ width: size, height: size, ['--icon-bg' as string]: bg, ['--icon-fg' as string]: fg }}
      aria-hidden
    >
      <Icon size={Math.round(size * 0.52)} strokeWidth={1.9} />
    </span>
  )
})
