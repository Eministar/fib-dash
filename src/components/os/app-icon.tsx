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
/** Fluent-Farbverläufe je Tint – hell oben links, satt unten rechts. */
export const TINTS: Record<OsTint, { from: string; to: string }> = {
  navy: { from: '#5b8cff', to: '#2747c7' },
  bronze: { from: '#ffd27a', to: '#d18a14' },
  teal: { from: '#4ee0b0', to: '#0f9a7a' },
  oxblood: { from: '#ff7a8a', to: '#c22b45' },
  plum: { from: '#b38bff', to: '#6a3fd1' },
  steel: { from: '#7ad0ff', to: '#1b86c7' },
  olive: { from: '#8fe07a', to: '#3a9a2a' },
  graphite: { from: '#9aa6bd', to: '#56617a' },
  slate: { from: '#8fb0d6', to: '#41607f' },
}

function shade(hex: string, amount: number) {
  const value = Number.parseInt(hex.slice(1), 16)
  const channel = (shift: number) => {
    const c = (value >> shift) & 255
    return Math.round(amount >= 0 ? c + (255 - c) * amount : c * (1 + amount))
  }
  return `rgb(${channel(16)}, ${channel(8)}, ${channel(0)})`
}

function iconFor(key: OsIconKey): LucideIcon {
  if (key.startsWith('unit:')) return unitIconComponent(key.slice(5)) ?? Settings2
  return ICONS[key as keyof typeof ICONS] ?? FileText
}

export const AppIcon = memo(function AppIcon({ app, size = 48, className }: { app: Pick<OsAppDefinition, 'icon' | 'tint' | 'color' | 'name'> & { id?: string }; size?: number; className?: string }) {
  const Icon = iconFor(app.icon)
  const tint = TINTS[app.tint]
  const from = app.color ? shade(app.color, 0.35) : tint.from
  const to = app.color ? shade(app.color, -0.25) : tint.to
  return (
    <span
      className={`os-app-icon ${className ?? ''}`}
      style={{ width: size, height: size, ['--icon-from' as string]: from, ['--icon-to' as string]: to }}
      aria-hidden
    >
      <Icon size={Math.round(size * 0.55)} strokeWidth={size < 24 ? 2.2 : 1.9} />
    </span>
  )
})
