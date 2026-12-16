import type { BotConfig } from '../config'
import { actionRow, Buttons, disabled, divider, entitySelect, EntitySelectTarget, selectOption, Spacing, stringSelect, textDisplay, walkComponents } from '../discord/components'
import type { ApiComponent } from '../discord/types'
import { ComponentType } from '../discord/types'
import type { TicketCategorySettings, TicketRecord } from '../storage/tickets'
import { formatDiscordCategoryName } from '../../discord/channel-names'
import { container, heading } from '../ui'
import { userMention } from '../util/text'
import { formatZoned } from '../util/time-formats'

// ---------------------------------------------------------------- Kategorien

export type TicketCategory = { id: string; key: string; label: string; channelPrefix: string; emojiKey: string; description: string }

export const TICKET_CATEGORIES: TicketCategory[] = [
  { id: 'APPLICATION', key: 'bewerbungen', label: 'Allgemeine Bewerbung', channelPrefix: 'bewerbung', emojiKey: 'document', description: 'Allgemeine Bewerbungen, Rückfragen zum Status oder Nachreichungen.' },
  { id: 'FIB_APPLICATION', key: 'fib-bewerbung', label: 'FIB-Bewerbung', channelPrefix: 'fib-bewerbung', emojiKey: 'staff', description: 'Bewerbungen für den regulären FIB-Dienst.' },
  { id: 'UNIT_APPLICATION', key: 'unit-bewerbung', label: 'Unit-Bewerbung', channelPrefix: 'unit-bewerbung', emojiKey: 'shield', description: 'Bewerbungen für Units, Abteilungen oder Spezialeinheiten.' },
  { id: 'APPOINTMENT', key: 'termine', label: 'Termine', channelPrefix: 'termin', emojiKey: 'calendar', description: 'Terminvereinbarungen oder Änderungen für Gespräche, Prüfungen oder Trainings.' },
  { id: 'REPORT', key: 'beschwerde', label: 'Beschwerde / Meldung', channelPrefix: 'beschwerde', emojiKey: 'viral', description: 'Beschwerden oder Meldungen zu Spielern, Fraktionen oder FIB-Mitgliedern.' },
  { id: 'UNIT_AFFAIRS', key: 'unit-angelegenheiten', label: 'Unit-Angelegenheiten', channelPrefix: 'unit', emojiKey: 'shield', description: 'Anliegen zu Units, Abteilungen, Zuständigkeiten oder internen Unit-Themen.' },
  { id: 'AGENCY_AFFAIRS', key: 'behoerdenangelegenheiten', label: 'Behördenangelegenheiten', channelPrefix: 'behoerde', emojiKey: 'partner', description: 'Anliegen mit anderen Behörden, Freigaben, Akten oder Kooperationen.' },
  { id: 'LEADERSHIP', key: 'leitungsanliegen', label: 'Leitungsebene', channelPrefix: 'leitung', emojiKey: 'owner', description: 'Anliegen für Ausbilder, Abteilungsleitung oder FIB-Leitung.' },
  { id: 'CHIEF_LEVEL', key: 'leadership-ebene', label: 'Leadership-Ebene', channelPrefix: 'leadership', emojiKey: 'owner', description: 'Vertrauliche Anliegen für die Leadership-Ebene oder den Command-Stab.' },
  { id: 'PROMOTION', key: 'befoerderung', label: 'Beförderung / Dienstgrad', channelPrefix: 'dienstgrad', emojiKey: 'booster', description: 'Anträge und Rückfragen zu Beförderungen, Dienstgrad oder Laufbahn.' },
  { id: 'TRANSFER', key: 'versetzungsantrag', label: 'Versetzungsantrag', channelPrefix: 'versetzung', emojiKey: 'transfer', description: 'Anträge auf Versetzung in eine andere Behörde.' },
]

export const categoryById = (id: string) => TICKET_CATEGORIES.find((category) => category.id === id)!

export function categoryFromKey(key: string | null | undefined) {
  if (!key || !key.trim()) return null
  const normalized = key.trim().toLowerCase()
  return TICKET_CATEGORIES.find((category) => category.key === normalized) ?? null
}

export const parentCategoryName = (category: TicketCategory) => formatDiscordCategoryName('Tickets - ' + category.label.replaceAll(' / ', ' '))

// ---------------------------------------------------------------- Status-Anzeige im Channel-Namen

export type TicketStatusIndicator = { key: string; emoji: string; label: string }

export const STATUS_INDICATORS: TicketStatusIndicator[] = [
  { key: 'wartend', emoji: '⚪', label: 'Wartend' },
  { key: 'in-bearbeitung', emoji: '🔵', label: 'In Bearbeitung' },
  { key: 'angenommen', emoji: '🟢', label: 'Angenommen' },
  { key: 'abgelehnt', emoji: '🔴', label: 'Abgelehnt' },
]
export const [STATUS_WAITING, STATUS_IN_PROGRESS, STATUS_ACCEPTED, STATUS_REJECTED] = STATUS_INDICATORS

export function statusFromButtonId(buttonId: string | null | undefined) {
  const prefix = 'ticket:status:'
  if (!buttonId || !buttonId.startsWith(prefix)) return null
  return STATUS_INDICATORS.find((status) => status.key === buttonId.substring(prefix.length)) ?? null
}

export const statusFromKey = (key: string | null | undefined) => STATUS_INDICATORS.find((status) => status.key === key) ?? null

export function statusFromChannelName(channelName: string | null | undefined) {
  if (!channelName || !channelName.trim()) return null
  return STATUS_INDICATORS.find((status) => channelName.startsWith('ㅏ' + status.emoji + 'ㅓ') || channelName.startsWith(status.emoji + '│') || channelName.startsWith(status.emoji + '-')) ?? null
}

// ---------------------------------------------------------------- Wartezeit

export const RESPONSE_SAMPLE_SIZE = 25

export function averageResponseSeconds(tickets: TicketRecord[]) {
  let total = 0
  let count = 0
  for (const ticket of tickets) {
    if (!ticket.firstResponseAt || !ticket.createdAt) continue
    const seconds = Math.floor((ticket.firstResponseAt.getTime() - ticket.createdAt.getTime()) / 1000)
    if (seconds < 0) continue
    total += seconds
    count++
  }
  return count === 0 ? null : Math.floor(total / count)
}

export function formatWaitTime(seconds: number) {
  const minutes = Math.max(0, Math.floor(seconds / 60))
  if (minutes < 1) return 'unter einer Minute'
  if (minutes < 60) return 'ca. ' + minutes + (minutes === 1 ? ' Minute' : ' Minuten')
  const hours = Math.floor(seconds / 3600)
  if (hours < 24) {
    const restMinutes = minutes % 60
    const base = 'ca. ' + hours + (hours === 1 ? ' Stunde' : ' Stunden')
    return restMinutes === 0 ? base : base + ' ' + restMinutes + ' Min.'
  }
  const days = Math.floor(seconds / 86400)
  return 'ca. ' + days + (days === 1 ? ' Tag' : ' Tage')
}

export function waitTimeLine(tickets: TicketRecord[]) {
  const average = averageResponseSeconds(tickets)
  return average === null ? null : 'Geschätzte Wartezeit auf eine erste Antwort: **' + formatWaitTime(average) + '**'
}

// ---------------------------------------------------------------- Stellenausschreibungs-Rückfrage

export const JOBCHECK_CONFIRM_PREFIX = 'ticket:jobcheck:yes:'
export const JOBCHECK_DECLINE_PREFIX = 'ticket:jobcheck:no:'

/** Unit-Bewerbungen fehlen bewusst: die gehen nur für Mitarbeiter. */
export const jobCheckAppliesTo = (category: TicketCategory) => category.id === 'APPLICATION' || category.id === 'FIB_APPLICATION'
export const dependsOnGeneralStatus = jobCheckAppliesTo

export function jobCheckQuestion(config: BotConfig, category: TicketCategory) {
  return container([
    textDisplay(`### ${config.emojis.markdown('question')} Kurze Rückfrage vor deiner ${category.label}\n`
      + '**Hast du dir die Stellenausschreibungen sicher genau durchgelesen?**\n\n'
      + 'Dort steht, welche Voraussetzungen du mitbringen musst und was wir in deiner Bewerbung sehen wollen. '
      + 'Bewerbungen, die daran vorbeigehen, können wir leider nicht berücksichtigen.\n'),
    divider(),
    actionRow(
      Buttons.success(JOBCHECK_CONFIRM_PREFIX + category.key, 'Ja, habe ich gelesen', config.emojis.emoji('verified')),
      Buttons.secondary(JOBCHECK_DECLINE_PREFIX + category.key, 'Nein, noch nicht', config.emojis.emoji('document')),
    ),
  ], 'APPLICATION')
}

export function jobCheckDeclined(config: BotConfig, category: TicketCategory, postingsChannelId: string | null | undefined) {
  const where = !postingsChannelId || !postingsChannelId.trim() ? 'im Bewerbungsbereich des Servers' : `in <#${postingsChannelId}>`
  return container([
    textDisplay(`### ${config.emojis.markdown('closed')} Kein Ticket erstellt\n`
      + `Bitte lies dir zuerst die Stellenausschreibungen ${where} in Ruhe durch.\n\n`
      + 'Achte besonders auf die **Voraussetzungen** und darauf, **welche Unit** gerade sucht.\n'
      + `Wenn du alles gelesen hast, wähle die Kategorie **${category.label}** im Ticket-Panel einfach erneut aus.\n`),
  ], 'APPLICATION')
}

export function closedButConfirmed(config: BotConfig, postingsChannelId: string | null | undefined) {
  const where = !postingsChannelId || !postingsChannelId.trim() ? 'im Bewerbungsstatus' : `in <#${postingsChannelId}>`
  return container([
    textDisplay(`### ${config.emojis.markdown('error')} Glaube ich nicht!\n`
      + 'Dann hättest du das Ticket ja nicht aufgemacht – die **allgemeinen FIB-Bewerbungen sind aktuell geschlossen**.\n\n'
      + `Den aktuellen Stand siehst du ${where}. Sobald wieder geöffnet ist, kannst du dich hier bewerben.\n`),
  ], 'APPLICATION')
}

export function unitRequiresStaff(config: BotConfig) {
  return container([
    textDisplay(`### ${config.emojis.markdown('closed')} Unit-Bewerbungen nur für Mitarbeiter\n`
      + 'Für eine Unit kannst du dich **nur bewerben, wenn du bereits Mitarbeiter im FIB bist**.\n\n'
      + 'Bewirb dich zuerst über **FIB-Bewerbung** für den regulären Dienst. '
      + 'Sobald du Mitarbeiter bist, steht dir auch die Unit-Bewerbung offen.\n'),
  ], 'APPLICATION')
}

// ---------------------------------------------------------------- Panels

const quote = (value: string | null | undefined) => !value || !value.trim() ? '> `keine Angabe`' : '> ' + value.trim().replaceAll('\n', '\n> ')

function activeCategories(categorySettings: Map<string, TicketCategorySettings>) {
  return TICKET_CATEGORIES.filter((category) => categorySettings.get(category.key)?.enabled ?? true)
}

function categoryGroups(categories: TicketCategory[]) {
  const groups: Record<string, TicketCategory[]> = { applications: [], operations: [], leadership: [], career: [] }
  for (const category of categories) {
    if (['APPLICATION', 'FIB_APPLICATION', 'UNIT_APPLICATION'].includes(category.id)) groups.applications.push(category)
    else if (['APPOINTMENT', 'REPORT', 'UNIT_AFFAIRS', 'AGENCY_AFFAIRS'].includes(category.id)) groups.operations.push(category)
    else if (['LEADERSHIP', 'CHIEF_LEVEL'].includes(category.id)) groups.leadership.push(category)
    else groups.career.push(category)
  }
  const result = [groups.applications, groups.operations, groups.leadership, groups.career].filter((group) => group.length)
  if (!result.length && categories.length) result.push([...categories])
  return result
}

function ticketSelectMenu(config: BotConfig, categorySettings: Map<string, TicketCategorySettings>) {
  let options = activeCategories(categorySettings).map((category) => selectOption(category.label, category.key, category.description, config.emojis.emoji(category.emojiKey)))
  const none = options.length === 0
  if (none) options = [selectOption('Keine Kategorie aktiv', 'disabled', 'Das Ticketsystem ist aktuell nicht freigegeben.', config.emojis.emoji('warning'))]
  return stringSelect('ticket:open', options, { placeholder: 'Wähle eine Ticket-Kategorie aus', min: 1, max: 1, disabled: none })
}

export function ticketPanelContainer(config: BotConfig, panelTitle: string, panelDescription: string, categorySettings: Map<string, TicketCategorySettings>, waitLine: string | null): ApiComponent {
  const components: ApiComponent[] = [
    textDisplay(`## ${panelTitle.trim() ? panelTitle.trim() : 'Ticketsystem'}\n\n`
      + `${panelDescription.trim() ? panelDescription.trim() : 'Wähle unten die passende Kategorie aus, damit dein Anliegen direkt beim richtigen Team landet.'}\n`),
  ]
  if (waitLine) components.push(textDisplay('-# ' + waitLine))
  components.push(divider(Spacing.LARGE))
  components.push(textDisplay('### So eröffnest du ein Ticket\n1. Kategorie auswählen\n2. Betreff und Beschreibung ausfüllen\n3. Auf Rückmeldung vom Team warten\n'))
  components.push(divider(Spacing.LARGE))
  components.push(textDisplay('### Kategorien\n-# Wähle die Kategorie, die am besten zu deinem Anliegen passt.'))
  const groups = categoryGroups(activeCategories(categorySettings))
  for (const group of groups) {
    components.push(divider())
    // Fette Zeile statt eigener Überschrift pro Kategorie.
    components.push(textDisplay(group.map((category) => config.emojis.markdown(category.emojiKey) + ' **' + category.label + '**\n-# ' + category.description).join('\n')))
  }
  if (!groups.length) {
    components.push(divider())
    components.push(textDisplay('**Aktuell ist keine Ticket-Kategorie freigeschaltet.**'))
  }
  components.push(divider(Spacing.LARGE))
  components.push(actionRow(ticketSelectMenu(config, categorySettings)))
  return container(components, 'TICKET')
}

export function ticketControlRows(config: BotConfig): ApiComponent[] {
  return [
    actionRow(
      Buttons.primary('ticket:claim', 'Claim', config.emojis.emoji('user')),
      Buttons.secondary('ticket:rename', 'Umbenennen', config.emojis.emoji('settings')),
      Buttons.secondary('ticket:transcript', 'Transkript', config.emojis.emoji('document')),
      Buttons.danger('ticket:close', 'Schließen', config.emojis.emoji('closed')),
    ),
    actionRow(
      Buttons.secondary('ticket:status:' + STATUS_WAITING.key, STATUS_WAITING.label, { name: STATUS_WAITING.emoji }),
      Buttons.primary('ticket:status:' + STATUS_IN_PROGRESS.key, STATUS_IN_PROGRESS.label, { name: STATUS_IN_PROGRESS.emoji }),
      Buttons.success('ticket:status:' + STATUS_ACCEPTED.key, STATUS_ACCEPTED.label, { name: STATUS_ACCEPTED.emoji }),
      Buttons.danger('ticket:status:' + STATUS_REJECTED.key, STATUS_REJECTED.label, { name: STATUS_REJECTED.emoji }),
    ),
  ]
}

export function ticketContainer(config: BotConfig, category: TicketCategory, ticket: TicketRecord, description: string): ApiComponent {
  return container([
    textDisplay(`${heading(config, category.emojiKey, category.label, 'Ticket')}\n`
      + `**Ersteller:** ${userMention(ticket.ownerId)}\n`
      + `**Kategorie:** \`${category.label}\`\n`
      + `**Betreff:** \`${ticket.subject}\`\n\n`
      + '**Beschreibung**\n'
      + `${quote(description)}\n`),
    divider(),
    ...ticketControlRows(config),
    actionRow(entitySelect(EntitySelectTarget.USER, 'ticket:user:add', { placeholder: 'Person zum Ticket hinzufügen', min: 1, max: 1 })),
    actionRow(entitySelect(EntitySelectTarget.USER, 'ticket:user:remove', { placeholder: 'Person aus dem Ticket entfernen', min: 1, max: 1 })),
  ], 'TICKET')
}

export function closedTicketContainer(config: BotConfig, ticket: TicketRecord): ApiComponent {
  const reason = !ticket.closeReason || !ticket.closeReason.trim() ? '`kein Grund angegeben`' : quote(ticket.closeReason)
  return container([
    textDisplay(`${heading(config, 'closed', 'Ticket geschlossen', 'System')}\n**Geschlossen von:** ${userMention(ticket.closedById)}\n**Grund:** ${reason}\n`),
    divider(),
    actionRow(
      Buttons.secondary('ticket:transcript', 'Transkript', config.emojis.emoji('document')),
      Buttons.success('ticket:reopen', 'Wieder öffnen', config.emojis.emoji('open')),
      Buttons.danger('ticket:delete', 'Löschen', config.emojis.emoji('delete')),
    ),
  ], 'TICKET')
}

/** Tauscht in empfangenen Komponenten den Claim-Button gegen Claim/Unclaim (Java: TicketClaimButtons). */
export function updateClaimButtons(components: ApiComponent[], claimed: boolean) {
  const copy = JSON.parse(JSON.stringify(components)) as ApiComponent[]
  walkComponents(copy, (component) => {
    if (component.type !== ComponentType.BUTTON) return
    if (component.custom_id !== 'ticket:claim' && component.custom_id !== 'ticket:unclaim') return
    const replacement = claimed ? Buttons.secondary('ticket:unclaim', 'Unclaim') : Buttons.primary('ticket:claim', 'Claim')
    const keep = { emoji: component.emoji, disabled: component.disabled, id: component.id }
    for (const key of Object.keys(component)) delete component[key]
    Object.assign(component, replacement)
    if (keep.emoji) component.emoji = keep.emoji
    if (keep.disabled) Object.assign(component, disabled(component, true))
    if (keep.id !== undefined) component.id = keep.id
  })
  return copy
}

/** Upgrade an old creation panel in place, retaining its text, selects and banner. */
export function upgradeTicketControls(config: BotConfig, components: ApiComponent[], claimed: boolean) {
  const copy = structuredClone(components)
  const ids = new Set<string>()
  walkComponents(copy, (component) => { if (component.custom_id) ids.add(String(component.custom_id)) })
  if (!ids.has('ticket:claim') && !ids.has('ticket:unclaim') && ![...ids].some((id) => id.startsWith('ticket:status:'))) {
    walkComponents(copy, (component) => {
      if (component.type !== ComponentType.CONTAINER || !Array.isArray(component.components)) return
      const children = component.components as ApiComponent[]
      const index = children.findIndex((child) => {
        if (child.type !== ComponentType.ACTION_ROW) return false
        const childIds = new Set((child.components as ApiComponent[] ?? []).map((item) => item.custom_id))
        return ['ticket:rename', 'ticket:transcript', 'ticket:close'].every((id) => childIds.has(id))
      })
      if (index >= 0) children.splice(index, 1, ...ticketControlRows(config))
    })
  }
  return updateClaimButtons(copy, claimed)
}

// ---------------------------------------------------------------- Upload-Details

export type TicketTranscriptFile = { fileName: string; data: Buffer; messageCount: number; limited: boolean }

const TIMESTAMP = (date: Date) => formatZoned(date, 'dd.MM.yyyy HH:mm')

function formatDuration(ms: number) {
  if (ms < 0) return 'unbekannt'
  const totalMinutes = Math.floor(ms / 60_000)
  const days = Math.floor(totalMinutes / 1440)
  const hours = Math.floor(totalMinutes / 60) % 24
  const minutes = totalMinutes % 60
  const parts: string[] = []
  if (days > 0) parts.push(days + (days === 1 ? ' Tag' : ' Tage'))
  if (hours > 0) parts.push(hours + ' Std.')
  if (minutes > 0) parts.push(minutes + ' Min.')
  return parts.length ? parts.join(' ') : 'unter einer Minute'
}

export function responseTimeText(ticket: TicketRecord) {
  if (!ticket.firstResponseAt || !ticket.createdAt) return 'keine Antwort'
  return formatDuration(ticket.firstResponseAt.getTime() - ticket.createdAt.getTime())
}

export function runtimeText(ticket: TicketRecord) {
  if (!ticket.createdAt) return 'unbekannt'
  return formatDuration((ticket.closedAt ?? new Date()).getTime() - ticket.createdAt.getTime())
}

const closeReasonText = (ticket: TicketRecord) => !ticket.closeReason || !ticket.closeReason.trim() ? 'kein Grund angegeben' : ticket.closeReason.trim()

export type UploadRequest = {
  fileName: string
  data: Buffer
  contentType: string
  title: string
  description: string
  category: string
  tags: string[]
  externalRef: string
  externalUrl: string
  externalUser: string
  metadata: [string, string][]
}

export function uploadDetails(ticket: TicketRecord, category: TicketCategory, guildName: string, channelName: string, ownerLabel: string, closedByLabel: string, uploadCategory: string, transcript: TicketTranscriptFile): UploadRequest {
  let titleText = category.label + ' · ' + channelName
  if (ticket.subject?.trim()) titleText += ' · ' + ticket.subject.trim()

  let description = category.label + ' von ' + ownerLabel
  if (ticket.createdAt) description += ', eröffnet am ' + TIMESTAMP(ticket.createdAt)
  description += '.'
  if (ticket.closedAt) {
    description += ' Geschlossen am ' + TIMESTAMP(ticket.closedAt)
    if (closedByLabel?.trim()) description += ' von ' + closedByLabel
    description += ' (' + closeReasonText(ticket) + ').'
  }
  description += ' ' + transcript.messageCount + ' Nachrichten im Transkript' + (transcript.limited ? ' (auf die letzten gekürzt).' : '.')

  const metadata: [string, string][] = [
    ['Server', guildName], ['Server-ID', ticket.guildId], ['Kanal', channelName], ['Kanal-ID', ticket.channelId],
    ['Kategorie', category.label], ['Kategorie-Key', category.key],
  ]
  if (ticket.subject?.trim()) metadata.push(['Betreff', ticket.subject.trim()])
  metadata.push(['Ersteller', ownerLabel], ['Ersteller-ID', ticket.ownerId], ['Status', ticket.status === 'CLOSED' ? 'Geschlossen' : 'Offen'])
  if (ticket.createdAt) metadata.push(['Erstellt', TIMESTAMP(ticket.createdAt)])
  metadata.push(['Erste Antwort', ticket.firstResponseAt ? TIMESTAMP(ticket.firstResponseAt) : 'keine Antwort'])
  metadata.push(['Reaktionszeit', responseTimeText(ticket)])
  if (ticket.closedAt) {
    metadata.push(['Geschlossen', TIMESTAMP(ticket.closedAt)])
    metadata.push(['Geschlossen von', closedByLabel?.trim() ? closedByLabel : 'unbekannt'])
    metadata.push(['Grund', closeReasonText(ticket)])
  }
  metadata.push(['Laufzeit', runtimeText(ticket)], ['Nachrichten', String(transcript.messageCount)], ['Gekürzt', transcript.limited ? 'ja' : 'nein'])

  return {
    fileName: transcript.fileName,
    data: transcript.data,
    contentType: 'text/html; charset=utf-8',
    title: titleText,
    description,
    category: uploadCategory,
    tags: ['ticket', category.key, ticket.status === 'CLOSED' ? 'geschlossen' : 'offen'],
    externalRef: ticket.channelId,
    externalUrl: ticket.guildId && ticket.channelId ? `https://discord.com/channels/${ticket.guildId}/${ticket.channelId}` : '',
    externalUser: ownerLabel,
    metadata,
  }
}
