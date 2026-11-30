import { prisma } from '@/lib/prisma'
import { joinIds, splitIds } from '../util/text'

/** Bewerbungsstatus (Java: ApplicationSettings, ApplicationUnit, ApplicationUnitStatus + JdbcBotDatabase). */

export type ApplicationSettings = {
  guildId: string
  enabled: boolean
  panelChannelId: string
  panelMessageId: string
  panelTitle: string
  panelDescription: string
}

export type ApplicationUnitStatus = 'OPEN' | 'WRITTEN_ONLY' | 'CLOSED'

export const UNIT_STATUS: Record<ApplicationUnitStatus, { label: string; marker: string; panelLabel: string }> = {
  OPEN: { label: 'offen', marker: '🟢', panelLabel: 'offen' },
  WRITTEN_ONLY: { label: 'nur schriftlich', marker: '🟠', panelLabel: 'nur schriftliche Bewerbungen' },
  CLOSED: { label: 'geschlossen', marker: '🔴', panelLabel: 'geschlossen' },
}

export const UNIT_STATUS_VALUES: ApplicationUnitStatus[] = ['OPEN', 'WRITTEN_ONLY', 'CLOSED']

export function unitStatusFrom(value: string | null | undefined, enabledFallback: boolean): ApplicationUnitStatus {
  if (!value || !value.trim()) return enabledFallback ? 'OPEN' : 'CLOSED'
  switch (value.trim().toUpperCase().replaceAll('-', '_')) {
    case 'WRITTEN_ONLY': case 'WRITTEN': case 'SCHRIFTLICH': return 'WRITTEN_ONLY'
    case 'CLOSED': case 'GESCHLOSSEN': return 'CLOSED'
    default: return 'OPEN'
  }
}

export const FIB_KEY = 'fib'
export const GENERAL_CATEGORY = 'Allgemein'
export const UNIT_CATEGORY = 'Units'

export type ApplicationUnit = {
  guildId: string
  unitKey: string
  name: string
  description: string
  status: ApplicationUnitStatus
  category: string
  position: number
  managerRoleIds: string[]
  managerUserIds: string[]
}

export function applicationUnit(unit: ApplicationUnit): ApplicationUnit {
  return {
    ...unit,
    category: !unit.category || !unit.category.trim() ? (unit.unitKey === FIB_KEY ? GENERAL_CATEGORY : UNIT_CATEGORY) : unit.category.trim(),
    managerRoleIds: [...unit.managerRoleIds],
    managerUserIds: [...unit.managerUserIds],
  }
}

export function fibUnit(guildId: string): ApplicationUnit {
  return applicationUnit({
    guildId,
    unitKey: FIB_KEY,
    name: 'Allgemein FIB',
    description: 'Normale Bewerbung für das Federal Investigation Bureau.',
    status: 'OPEN',
    category: GENERAL_CATEGORY,
    position: 0,
    managerRoleIds: [],
    managerUserIds: [],
  })
}

export const unitEnabled = (unit: ApplicationUnit) => unit.status !== 'CLOSED'
export const isFibUnit = (unit: ApplicationUnit) => unit.unitKey === FIB_KEY

export function defaultApplicationSettings(guildId: string): ApplicationSettings {
  return {
    guildId,
    enabled: true,
    panelChannelId: '',
    panelMessageId: '',
    panelTitle: 'FIB Bewerbungen',
    panelDescription: 'Hier siehst du, ob Bewerbungen für das FIB und die einzelnen Units aktuell geöffnet sind.',
  }
}

export async function findApplicationSettings(guildId: string): Promise<ApplicationSettings | null> {
  const row = await prisma.botApplicationSettings.findUnique({ where: { guildId } })
  if (!row) return null
  return {
    guildId,
    enabled: row.enabled,
    panelChannelId: row.panelChannelId ?? '',
    panelMessageId: row.panelMessageId ?? '',
    panelTitle: row.panelTitle ?? '',
    panelDescription: row.panelDescription ?? '',
  }
}

export async function saveApplicationSettings(settings: ApplicationSettings) {
  const data = {
    enabled: settings.enabled,
    panelChannelId: settings.panelChannelId || null,
    panelMessageId: settings.panelMessageId || null,
    panelTitle: settings.panelTitle,
    panelDescription: settings.panelDescription,
    updatedAt: new Date(),
  }
  await prisma.botApplicationSettings.upsert({ where: { guildId: settings.guildId }, create: { guildId: settings.guildId, ...data }, update: data })
}

type UnitRow = { guildId: string; unitKey: string; name: string; description: string; enabled: boolean; status: string | null; displayCategory: string | null; displayPosition: number; managerRoleIds: string | null; managerUserIds: string | null }

function toUnit(row: UnitRow) {
  return applicationUnit({
    guildId: row.guildId,
    unitKey: row.unitKey,
    name: row.name ?? '',
    description: row.description ?? '',
    status: unitStatusFrom(row.status ?? '', row.enabled),
    category: row.displayCategory ?? '',
    position: row.displayPosition,
    managerRoleIds: splitIds(row.managerRoleIds),
    managerUserIds: splitIds(row.managerUserIds),
  })
}

export async function findApplicationUnit(guildId: string, unitKey: string) {
  const row = await prisma.botApplicationUnit.findUnique({ where: { guildId_unitKey: { guildId, unitKey } } })
  return row ? toUnit(row) : null
}

export async function listApplicationUnits(guildId: string) {
  const rows = await prisma.botApplicationUnit.findMany({ where: { guildId }, orderBy: [{ displayPosition: 'asc' }, { unitKey: 'asc' }] })
  return rows.map(toUnit)
}

export async function saveApplicationUnit(unit: ApplicationUnit) {
  const data = {
    name: unit.name,
    description: unit.description,
    enabled: unitEnabled(unit),
    status: unit.status,
    displayCategory: unit.category || null,
    displayPosition: unit.position,
    managerRoleIds: joinIds(unit.managerRoleIds) || null,
    managerUserIds: joinIds(unit.managerUserIds) || null,
    updatedAt: new Date(),
  }
  await prisma.botApplicationUnit.upsert({
    where: { guildId_unitKey: { guildId: unit.guildId, unitKey: unit.unitKey } },
    create: { guildId: unit.guildId, unitKey: unit.unitKey, ...data },
    update: data,
  })
}
