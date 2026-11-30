import { prisma } from '@/lib/prisma'
import type { BotConfig } from '../config'
import { joinIds, splitIds } from '../util/text'

/** Ticket-Daten (Java: TicketRecord, TicketSettings, TicketCategorySettings, TicketSnippet + JdbcBotDatabase). */

export type TicketStatus = 'OPEN' | 'CLOSED'

export type TicketRecord = {
  guildId: string
  channelId: string
  ownerId: string
  categoryKey: string
  subject: string
  status: TicketStatus
  createdAt: Date
  closedAt: Date | null
  closedById: string
  closeReason: string
  firstResponseAt: Date | null
}

export type TicketClaim = { userId: string; nameSuffix: string }

export type TicketSettings = {
  guildId: string
  enabled: boolean
  panelChannelId: string
  panelMessageId: string
  panelTitle: string
  panelDescription: string
  ticketParentChannelId: string
  closedTicketParentChannelId: string
  logChannelId: string
  transcriptChannelId: string
}

export type TicketCategorySettings = {
  guildId: string
  categoryKey: string
  enabled: boolean
  viewerRoleIds: string[]
  viewerUserIds: string[]
  parentChannelId: string
  autoSnippetKey: string
}

export type TicketSnippet = {
  guildId: string
  snippetKey: string
  title: string
  body: string
  categoryKey: string
  createdById: string
}

export function openTicket(guildId: string, channelId: string, ownerId: string, categoryKey: string, subject: string): TicketRecord {
  return { guildId, channelId, ownerId, categoryKey, subject, status: 'OPEN', createdAt: new Date(), closedAt: null, closedById: '', closeReason: '', firstResponseAt: null }
}

export function closedTicket(ticket: TicketRecord, closedById: string, closeReason: string): TicketRecord {
  return { ...ticket, status: 'CLOSED', closedAt: new Date(), closedById, closeReason }
}

export function reopenedTicket(ticket: TicketRecord): TicketRecord {
  return { ...ticket, status: 'OPEN', closedAt: null, closedById: '', closeReason: '' }
}

export function defaultTicketSettings(guildId: string, config: BotConfig): TicketSettings {
  return {
    guildId,
    enabled: true,
    panelChannelId: '',
    panelMessageId: '',
    panelTitle: config.design.guildName + ' Ticketsystem',
    panelDescription: 'Wähle die passende Kategorie aus, damit dein Anliegen direkt bei der richtigen Stelle landet.',
    ticketParentChannelId: '',
    closedTicketParentChannelId: '',
    logChannelId: '',
    transcriptChannelId: '',
  }
}

export function defaultCategorySettings(guildId: string, categoryKey: string): TicketCategorySettings {
  return { guildId, categoryKey, enabled: true, viewerRoleIds: [], viewerUserIds: [], parentChannelId: '', autoSnippetKey: '' }
}

export function snippetIsGlobal(snippet: TicketSnippet) {
  return !snippet.categoryKey
}

export function snippetAppliesTo(snippet: TicketSnippet, categoryKey: string) {
  return snippetIsGlobal(snippet) || snippet.categoryKey === categoryKey
}

type TicketRow = Awaited<ReturnType<typeof prisma.botTicketChannel.findFirst>>

function toRecord(row: NonNullable<TicketRow>): TicketRecord {
  return {
    guildId: row.guildId,
    channelId: row.channelId,
    ownerId: row.ownerId,
    categoryKey: row.categoryKey,
    subject: row.subject ?? '',
    status: (row.status?.trim().toUpperCase() || 'OPEN') === 'CLOSED' ? 'CLOSED' : 'OPEN',
    createdAt: row.createdAt,
    closedAt: row.closedAt,
    closedById: row.closedById ?? '',
    closeReason: row.closeReason ?? '',
    firstResponseAt: row.firstResponseAt,
  }
}

const clean = (value: string | null | undefined) => (value ?? '').trim()

// ---------------------------------------------------------------- Einstellungen

export async function findTicketSettings(guildId: string): Promise<TicketSettings | null> {
  const row = await prisma.botTicketSettings.findUnique({ where: { guildId } })
  if (!row) return null
  return {
    guildId,
    enabled: row.enabled,
    panelChannelId: row.panelChannelId ?? '',
    panelMessageId: row.panelMessageId ?? '',
    panelTitle: row.panelTitle ?? '',
    panelDescription: row.panelDescription ?? '',
    ticketParentChannelId: row.ticketParentChannelId ?? '',
    closedTicketParentChannelId: row.closedTicketParentChannelId ?? '',
    logChannelId: row.logChannelId ?? '',
    transcriptChannelId: row.transcriptChannelId ?? '',
  }
}

export async function saveTicketSettings(settings: TicketSettings) {
  const data = {
    enabled: settings.enabled,
    panelChannelId: settings.panelChannelId || null,
    panelMessageId: settings.panelMessageId || null,
    panelTitle: settings.panelTitle,
    panelDescription: settings.panelDescription,
    ticketParentChannelId: settings.ticketParentChannelId || null,
    closedTicketParentChannelId: settings.closedTicketParentChannelId || null,
    logChannelId: settings.logChannelId || null,
    transcriptChannelId: settings.transcriptChannelId || null,
    updatedAt: new Date(),
  }
  await prisma.botTicketSettings.upsert({ where: { guildId: settings.guildId }, create: { guildId: settings.guildId, ...data }, update: data })
}

function toCategorySettings(row: { guildId: string; categoryKey: string; enabled: boolean; viewerRoleIds: string | null; viewerUserIds: string | null; parentChannelId: string | null; autoSnippetKey: string | null }): TicketCategorySettings {
  return {
    guildId: row.guildId,
    categoryKey: row.categoryKey,
    enabled: row.enabled,
    viewerRoleIds: splitIds(row.viewerRoleIds),
    viewerUserIds: splitIds(row.viewerUserIds),
    parentChannelId: clean(row.parentChannelId),
    autoSnippetKey: clean(row.autoSnippetKey),
  }
}

export async function findTicketCategorySettings(guildId: string, categoryKey: string) {
  const row = await prisma.botTicketCategorySettings.findUnique({ where: { guildId_categoryKey: { guildId, categoryKey } } })
  return row ? toCategorySettings(row) : null
}

export async function listTicketCategorySettings(guildId: string) {
  const rows = await prisma.botTicketCategorySettings.findMany({ where: { guildId }, orderBy: { categoryKey: 'asc' } })
  return rows.map(toCategorySettings)
}

export async function saveTicketCategorySettings(settings: TicketCategorySettings) {
  const data = {
    enabled: settings.enabled,
    viewerRoleIds: joinIds(settings.viewerRoleIds) || null,
    viewerUserIds: joinIds(settings.viewerUserIds) || null,
    parentChannelId: settings.parentChannelId || null,
    autoSnippetKey: settings.autoSnippetKey || null,
    updatedAt: new Date(),
  }
  await prisma.botTicketCategorySettings.upsert({
    where: { guildId_categoryKey: { guildId: settings.guildId, categoryKey: settings.categoryKey } },
    create: { guildId: settings.guildId, categoryKey: settings.categoryKey, ...data },
    update: data,
  })
}

// ---------------------------------------------------------------- Tickets

export async function findTicketByChannel(channelId: string) {
  const row = await prisma.botTicketChannel.findUnique({ where: { channelId } })
  return row ? toRecord(row) : null
}

export async function findOpenTicket(guildId: string, ownerId: string, categoryKey: string) {
  const row = await prisma.botTicketChannel.findFirst({ where: { guildId, ownerId, categoryKey, status: 'OPEN' }, orderBy: { createdAt: 'desc' } })
  return row ? toRecord(row) : null
}

export async function listTicketsByCategory(guildId: string, categoryKey: string) {
  const rows = await prisma.botTicketChannel.findMany({ where: { guildId, categoryKey }, orderBy: { createdAt: 'desc' } })
  return rows.map(toRecord)
}

export async function insertTicket(ticket: TicketRecord) {
  await prisma.botTicketChannel.create({
    data: {
      guildId: ticket.guildId,
      channelId: ticket.channelId,
      ownerId: ticket.ownerId,
      categoryKey: ticket.categoryKey,
      subject: ticket.subject,
      status: ticket.status,
      createdAt: ticket.createdAt,
      closedAt: ticket.closedAt,
      closedById: ticket.closedById || null,
      closeReason: ticket.closeReason || null,
      firstResponseAt: ticket.firstResponseAt,
    },
  })
}

export async function updateTicket(ticket: TicketRecord) {
  await prisma.botTicketChannel.updateMany({
    where: { channelId: ticket.channelId },
    data: {
      status: ticket.status,
      closedAt: ticket.closedAt,
      closedById: ticket.closedById || null,
      closeReason: ticket.closeReason || null,
      categoryKey: ticket.categoryKey,
    },
  })
}

export const closeTicketRecord = updateTicket

export async function findTicketClaim(channelId: string): Promise<TicketClaim | null> {
  const row = await prisma.botTicketChannel.findUnique({ where: { channelId }, select: { claimedById: true, claimSuffix: true } })
  if (!row || !row.claimedById.trim()) return null
  return { userId: row.claimedById, nameSuffix: row.claimSuffix }
}

export async function setTicketClaim(channelId: string, claim: TicketClaim | null) {
  const result = await prisma.botTicketChannel.updateMany({
    where: { channelId },
    data: { claimedById: claim?.userId ?? '', claimSuffix: claim?.nameSuffix ?? '' },
  })
  if (result.count !== 1) throw new Error('Ticket nicht gefunden: ' + channelId)
}

/** Erste Team-Antwort; bereits gesetzte Zeitpunkte bleiben stehen. */
export async function markTicketFirstResponse(channelId: string, respondedAt: Date) {
  const result = await prisma.botTicketChannel.updateMany({ where: { channelId, firstResponseAt: null }, data: { firstResponseAt: respondedAt } })
  return result.count > 0
}

export async function listAnsweredTickets(guildId: string, limit: number) {
  const rows = await prisma.botTicketChannel.findMany({ where: { guildId, firstResponseAt: { not: null } }, orderBy: { createdAt: 'desc' }, take: limit })
  return rows.map(toRecord)
}

export async function listTicketsAwaitingResponse(guildId: string) {
  const rows = await prisma.botTicketChannel.findMany({ where: { guildId, status: 'OPEN', firstResponseAt: null } })
  return rows.map(toRecord)
}

// ---------------------------------------------------------------- Teilnehmer

export async function addTicketParticipant(guildId: string, channelId: string, userId: string, addedById: string) {
  const exists = await prisma.botTicketParticipant.findUnique({ where: { channelId_userId: { channelId, userId } } })
  if (exists) return
  await prisma.botTicketParticipant.create({ data: { guildId, channelId, userId, addedById, createdAt: new Date() } })
}

export async function removeTicketParticipant(channelId: string, userId: string) {
  await prisma.botTicketParticipant.deleteMany({ where: { channelId, userId } })
}

export async function listTicketParticipantIds(channelId: string) {
  const rows = await prisma.botTicketParticipant.findMany({ where: { channelId }, select: { userId: true } })
  return rows.map((row) => row.userId)
}

// ---------------------------------------------------------------- Textbausteine

function toSnippet(row: { guildId: string; snippetKey: string; title: string; body: string; categoryKey: string | null; createdById: string | null }): TicketSnippet {
  return {
    guildId: clean(row.guildId),
    snippetKey: clean(row.snippetKey),
    title: clean(row.title),
    body: (row.body ?? '').trim(),
    categoryKey: clean(row.categoryKey),
    createdById: clean(row.createdById),
  }
}

export async function findTicketSnippet(guildId: string, snippetKey: string) {
  const row = await prisma.botTicketSnippet.findUnique({ where: { guildId_snippetKey: { guildId, snippetKey } } })
  return row ? toSnippet(row) : null
}

export async function listTicketSnippets(guildId: string) {
  const rows = await prisma.botTicketSnippet.findMany({ where: { guildId } })
  // MySQL sortiert NULL vor Text: globale Bausteine (ohne Kategorie) zuerst, dann nach Titel.
  return rows.map(toSnippet).sort((a, b) => a.categoryKey.localeCompare(b.categoryKey) || a.title.localeCompare(b.title))
}

export async function saveTicketSnippet(snippet: TicketSnippet) {
  const data = {
    title: snippet.title,
    body: snippet.body,
    categoryKey: snippet.categoryKey || null,
    createdById: snippet.createdById || null,
    updatedAt: new Date(),
  }
  await prisma.botTicketSnippet.upsert({
    where: { guildId_snippetKey: { guildId: snippet.guildId, snippetKey: snippet.snippetKey } },
    create: { guildId: snippet.guildId, snippetKey: snippet.snippetKey, ...data },
    update: data,
  })
}

export async function deleteTicketSnippet(guildId: string, snippetKey: string) {
  const result = await prisma.botTicketSnippet.deleteMany({ where: { guildId, snippetKey } })
  return result.count > 0
}
