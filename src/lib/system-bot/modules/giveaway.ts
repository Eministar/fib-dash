import crypto from 'node:crypto'
import { prisma } from '@/lib/prisma'
import type { BotConfig } from '../config'
import { opt, slash, sub, type SlashCommand } from '../commands'
import type { CachedMember } from '../discord/cache'
import { actionRow, Buttons, divider, textDisplay } from '../discord/components'
import type { Interaction } from '../discord/interaction'
import { ErrorCode, isDiscordError } from '../discord/rest'
import type { ApiChannel, ApiComponent, MessagePayload } from '../discord/types'
import { ChannelType } from '../discord/types'
import { BotModule, canManage, UserError } from '../module'
import { container, error, heading, success, systemContainer, title } from '../ui'
import { channelMention, roleMention, splitIds, userMention } from '../util/text'

const JOIN_PREFIX = 'giveaway:join:'
const DURATION_PATTERN = /^(\d+)([mhdw])$/
const MAX_WINNERS = 25
const HISTORY_LIMIT = 15

export type GiveawayStatus = 'OPEN' | 'ENDED' | 'CANCELLED'

export type GiveawayRecord = {
  giveawayId: string
  guildId: string
  channelId: string
  messageId: string
  prize: string
  hostId: string
  winnerCount: number
  requiredRoleIds: string
  status: GiveawayStatus
  createdAt: Date
  endsAt: Date
  endedAt: Date | null
  winnerIds: string
}

const winnerIdList = (giveaway: GiveawayRecord) => splitIds(giveaway.winnerIds)
const requiredRoleIdList = (giveaway: GiveawayRecord) => splitIds(giveaway.requiredRoleIds)

function ended(giveaway: GiveawayRecord, status: GiveawayStatus, endedAt: Date, winners: string[]): GiveawayRecord {
  return { ...giveaway, status, endedAt, winnerIds: winners.join(',') }
}

// ---------------------------------------------------------------- Speicher

function statusFrom(value: string | null | undefined): GiveawayStatus {
  const upper = (value ?? '').trim().toUpperCase()
  return upper === 'ENDED' || upper === 'CANCELLED' ? upper : 'OPEN'
}

type GiveawayRow = NonNullable<Awaited<ReturnType<typeof prisma.botGiveaway.findFirst>>>

function toGiveaway(row: GiveawayRow): GiveawayRecord {
  return {
    giveawayId: row.giveawayId,
    guildId: row.guildId,
    channelId: row.channelId,
    messageId: row.messageId ?? '',
    prize: row.prize ?? '',
    hostId: row.hostId,
    winnerCount: row.winnerCount,
    requiredRoleIds: row.requiredRoleIds ?? '',
    status: statusFrom(row.status),
    createdAt: row.createdAt,
    endsAt: row.endsAt,
    endedAt: row.endedAt,
    winnerIds: row.winnerIds ?? '',
  }
}

function giveawayData(giveaway: GiveawayRecord) {
  return {
    channelId: giveaway.channelId,
    messageId: giveaway.messageId || null,
    prize: giveaway.prize,
    hostId: giveaway.hostId,
    winnerCount: giveaway.winnerCount,
    requiredRoleIds: giveaway.requiredRoleIds || null,
    status: giveaway.status,
    createdAt: giveaway.createdAt,
    endsAt: giveaway.endsAt,
    endedAt: giveaway.endedAt,
    winnerIds: giveaway.winnerIds || null,
    updatedAt: new Date(),
  }
}

async function insertGiveaway(giveaway: GiveawayRecord) {
  await prisma.botGiveaway.create({ data: { giveawayId: giveaway.giveawayId, guildId: giveaway.guildId, ...giveawayData(giveaway) } })
}

async function updateGiveaway(giveaway: GiveawayRecord) {
  await prisma.botGiveaway.updateMany({ where: { giveawayId: giveaway.giveawayId, guildId: giveaway.guildId }, data: giveawayData(giveaway) })
}

async function findGiveaway(guildId: string, giveawayId: string) {
  const row = await prisma.botGiveaway.findFirst({ where: { guildId, giveawayId } })
  return row ? toGiveaway(row) : null
}

async function listActiveGiveaways(guildId: string) {
  return (await prisma.botGiveaway.findMany({ where: { guildId, status: 'OPEN' }, orderBy: { endsAt: 'asc' } })).map(toGiveaway)
}

async function listEndedGiveaways(guildId: string, limit: number) {
  return (await prisma.botGiveaway.findMany({ where: { guildId, status: { not: 'OPEN' } }, orderBy: [{ endedAt: 'desc' }, { endsAt: 'desc' }], take: limit })).map(toGiveaway)
}

/** Teilnahme umschalten; true = jetzt dabei. */
async function toggleGiveawayEntry(giveawayId: string, userId: string) {
  return prisma.$transaction(async (tx) => {
    const key = { giveawayId_userId: { giveawayId, userId } }
    if (await tx.botGiveawayEntry.findUnique({ where: key })) {
      await tx.botGiveawayEntry.delete({ where: key })
      return false
    }
    await tx.botGiveawayEntry.create({ data: { giveawayId, userId, createdAt: new Date() } })
    return true
  })
}

async function listGiveawayEntries(giveawayId: string) {
  return (await prisma.botGiveawayEntry.findMany({ where: { giveawayId }, orderBy: { createdAt: 'asc' }, select: { userId: true } })).map((row) => row.userId)
}

function countGiveawayEntries(giveawayId: string) {
  return prisma.botGiveawayEntry.count({ where: { giveawayId } })
}

// ---------------------------------------------------------------- Hilfen

const epoch = (date: Date) => Math.floor(date.getTime() / 1000)

function cleanInline(value: string | null | undefined) {
  return (value ?? '').replaceAll('\r\n', ' ').replaceAll('\r', ' ').replaceAll('\n', ' ')
}

const userMentions = (ids: string[]) => ids.map(userMention).join(', ')

function parseDuration(value: string) {
  const match = DURATION_PATTERN.exec(value.toLowerCase().trim())
  if (!match) throw new UserError('Die Dauer muss z. B. `30m`, `12h`, `3d` oder `1w` sein.')
  const amount = Number(match[1])
  if (amount <= 0) throw new UserError('Die Dauer muss größer als null sein.')
  const unit = match[2]
  return unit === 'm' ? amount * 60_000 : unit === 'h' ? amount * 3_600_000 : unit === 'd' ? amount * 86_400_000 : amount * 7 * 86_400_000
}

function requiredRolesLine(giveaway: GiveawayRecord) {
  const roles = requiredRoleIdList(giveaway)
  return roles.length ? roles.map(roleMention).join(', ') : '`alle Mitglieder`'
}

const endTimestamp = (giveaway: GiveawayRecord) => giveaway.endedAt ?? giveaway.endsAt

/** Fisher-Yates mit kryptografischem Zufall (Java: SecureRandom + Collections.shuffle). */
function shuffle<T>(items: T[]) {
  for (let index = items.length - 1; index > 0; index--) {
    const swap = crypto.randomInt(index + 1)
    ;[items[index], items[swap]] = [items[swap], items[index]]
  }
  return items
}

function pickWinners(entries: string[], winnerCount: number, exclude: string[]) {
  const excluded = new Set(exclude)
  const pool: string[] = []
  for (const userId of entries) if (!excluded.has(userId) && !pool.includes(userId)) pool.push(userId)
  shuffle(pool)
  return pool.slice(0, Math.min(Math.max(1, winnerCount), pool.length))
}

function giveawayContainer(config: BotConfig, giveaway: GiveawayRecord, entryCount: number): ApiComponent {
  const open = giveaway.status === 'OPEN' && giveaway.endsAt.getTime() > Date.now()
  const state = giveaway.status === 'OPEN' ? (open ? 'Offen' : 'Wird ausgewertet') : giveaway.status === 'ENDED' ? 'Beendet' : 'Abgebrochen'
  const timestamp = epoch(giveaway.status === 'OPEN' ? giveaway.endsAt : endTimestamp(giveaway))
  const components: ApiComponent[] = [
    textDisplay(`${heading(config, 'booster', 'Giveaway', state)}\n`
      + `## 🎁 ${cleanInline(giveaway.prize)}\n`
      + '\n'
      + '**Details**\n'
      + `- **Veranstalter:** ${userMention(giveaway.hostId)}\n`
      + `- **Gewinner:** \`${giveaway.winnerCount}\`\n`
      + `- **${giveaway.status === 'OPEN' ? 'Endet' : 'Geendet'}:** <t:${timestamp}:F> (<t:${timestamp}:R>)\n`
      + `- **Teilnahme:** ${requiredRolesLine(giveaway)}\n`
      + `- **Teilnehmer:** \`${entryCount}\`\n`
      + `- **ID:** \`${giveaway.giveawayId}\``),
  ]
  if (giveaway.status !== 'OPEN') {
    components.push(divider())
    if (giveaway.status === 'CANCELLED') components.push(textDisplay('**Status**\nDieses Giveaway wurde abgebrochen.'))
    else if (winnerIdList(giveaway).length === 0) components.push(textDisplay('**Ergebnis**\nKeine gültigen Teilnahmen – es gibt keinen Gewinner.'))
    else components.push(textDisplay('**🏆 Gewinner**\n' + userMentions(winnerIdList(giveaway))))
  }
  if (open) {
    components.push(actionRow(Buttons.success(JOIN_PREFIX + giveaway.giveawayId, 'Teilnehmen' + (entryCount > 0 ? ` (${entryCount})` : ''), { name: '🎉' })))
  }
  return container(components)
}

function giveawayMessage(config: BotConfig, giveaway: GiveawayRecord, entryCount: number): MessagePayload {
  return { components: [giveawayContainer(config, giveaway, entryCount)], componentsV2: true, allowed_mentions: { parse: [] } }
}

// ---------------------------------------------------------------- Modul

export class GiveawayModule extends BotModule {
  private schedulerStarted = false
  private timer: ReturnType<typeof setInterval> | null = null

  static commandData(): SlashCommand {
    const id = () => opt.string('id', 'Giveaway-ID', true)
    return slash('giveaway', '🎉 Giveaways mit Auto-Ende und Reroll verwalten', [
      sub('start', 'Giveaway starten', [
        opt.string('preis', 'Was wird verlost?', true, { min_length: 2, max_length: 240 }),
        opt.string('dauer', 'Laufzeit wie 30m, 12h, 3d oder 1w', true, { min_length: 2, max_length: 8 }),
        opt.integer('gewinner', 'Anzahl der Gewinner (Standard 1)', false, { min_value: 1, max_value: MAX_WINNERS }),
        opt.role('rolle', 'Nur Mitglieder mit dieser Rolle dürfen teilnehmen', false),
        opt.user('veranstalter', 'Veranstalter des Giveaways (Standard: du)', false),
        opt.channel('channel', 'Channel, in dem das Giveaway gepostet wird', false, { channel_types: [ChannelType.GUILD_TEXT, ChannelType.GUILD_ANNOUNCEMENT] }),
      ]),
      sub('end', 'Giveaway sofort beenden und Gewinner ziehen', [id()]),
      sub('reroll', 'Neue Gewinner ziehen', [id(), opt.integer('anzahl', 'Anzahl neuer Gewinner (Standard: ursprüngliche Anzahl)', false, { min_value: 1, max_value: MAX_WINNERS })]),
      sub('cancel', 'Giveaway abbrechen ohne Gewinner', [id()]),
      sub('edit', 'Laufendes Giveaway bearbeiten', [
        id(),
        opt.string('preis', 'Neuer Preis', false, { min_length: 2, max_length: 240 }),
        opt.string('dauer', 'Neue Laufzeit ab jetzt, z. B. 30m, 12h, 3d', false, { min_length: 2, max_length: 8 }),
        opt.integer('gewinner', 'Neue Anzahl der Gewinner', false, { min_value: 1, max_value: MAX_WINNERS }),
        opt.role('rolle', 'Neue Rolle, die teilnehmen darf', false),
      ]),
      sub('entries', 'Teilnehmer eines Giveaways anzeigen', [id()]),
      sub('list', 'Laufende Giveaways anzeigen'),
      sub('history', 'Beendete Giveaways anzeigen'),
    ])
  }

  async onReady() {
    if (this.schedulerStarted) return
    this.schedulerStarted = true
    await this.refreshActiveGiveaways()
    const start = setTimeout(() => {
      void this.endExpiredGiveaways()
      this.timer = setInterval(() => void this.endExpiredGiveaways(), 30_000)
      this.timer.unref?.()
    }, 10_000)
    start.unref?.()
  }

  onShutdown() {
    if (this.timer) clearInterval(this.timer)
  }

  async onSlashCommand(interaction: Interaction) {
    if (interaction.name !== 'giveaway') return
    const config = this.config()
    if (!interaction.isFromGuild()) {
      await this.reply(interaction, error(config, 'Diese Commands funktionieren nur auf einem Server.'))
      return
    }
    try {
      switch (interaction.subcommandName) {
        case 'start':
          this.requireManage(interaction, config)
          await this.startGiveaway(interaction)
          break
        case 'end': await this.endGiveaway(interaction, await this.loadGiveaway(interaction)); break
        case 'reroll': await this.reroll(interaction, await this.loadGiveaway(interaction)); break
        case 'cancel': await this.cancelGiveaway(interaction, await this.loadGiveaway(interaction)); break
        case 'edit': await this.editGiveaway(interaction, await this.loadGiveaway(interaction)); break
        case 'entries': await this.entries(interaction, await this.loadGiveaway(interaction)); break
        case 'list':
          this.requireManage(interaction, config)
          await this.list(interaction)
          break
        case 'history':
          this.requireManage(interaction, config)
          await this.history(interaction)
          break
      }
    } catch (exception) {
      if (exception instanceof UserError) {
        await this.reply(interaction, error(config, exception.message))
        return
      }
      this.log.error('Giveaway-Command konnte nicht verarbeitet werden.', exception)
      await this.reply(interaction, error(config, 'Unerwarteter Fehler beim Ausführen des Commands.'))
    }
  }

  async onButton(interaction: Interaction) {
    if (!interaction.customId.startsWith(JOIN_PREFIX)) return
    const config = this.config()
    if (!interaction.isFromGuild()) {
      await this.reply(interaction, error(config, 'Dieses Giveaway funktioniert nur auf einem Server.'))
      return
    }
    try {
      const giveaway = await findGiveaway(interaction.guildId!, interaction.customId.substring(JOIN_PREFIX.length))
      if (!giveaway) throw new Error('Dieses Giveaway wurde nicht gefunden.')
      if (giveaway.status !== 'OPEN') {
        await this.reply(interaction, error(config, 'Dieses Giveaway ist bereits beendet.'))
        return
      }
      if (giveaway.endsAt.getTime() <= Date.now()) {
        await this.reply(interaction, error(config, 'Dieses Giveaway ist abgelaufen und wird gerade ausgewertet.'))
        return
      }
      if (!this.canEnter(interaction.member, giveaway)) {
        await this.reply(interaction, error(config, 'Dir fehlt eine erforderliche Rolle, um teilzunehmen.'))
        return
      }
      const joined = await toggleGiveawayEntry(giveaway.giveawayId, interaction.user.id)
      await this.updateGiveawayMessage(interaction.guildId!, giveaway)
      await this.reply(interaction, success(config, joined
        ? 'Du nimmst jetzt am Giveaway um **' + cleanInline(giveaway.prize) + '** teil. Viel Glück!'
        : 'Deine Teilnahme am Giveaway wurde entfernt.'))
    } catch (exception) {
      this.log.error('Giveaway-Teilnahme konnte nicht verarbeitet werden.', exception)
      await this.reply(interaction, error(config, 'Unerwarteter Fehler bei der Teilnahme.'))
    }
  }

  private requiredString(interaction: Interaction, name: string) {
    return interaction.getOption(name)?.getAsString().trim() ?? ''
  }

  private optionalMessageChannel(interaction: Interaction): ApiChannel {
    const option = interaction.getOption('channel')
    const channel = this.messageChannel(interaction.guildId, option ? option.getAsChannel().id : interaction.channelId)
    if (channel) return channel
    throw new UserError(option ? 'Option ist kein Text-Channel.' : 'Dieser Command muss in einem Text-Channel ausgeführt werden.')
  }

  private async startGiveaway(interaction: Interaction) {
    const prize = this.requiredString(interaction, 'preis')
    const duration = parseDuration(this.requiredString(interaction, 'dauer'))
    const winnerCount = interaction.getOption('gewinner')?.getAsLong() ?? 1
    const channel = this.optionalMessageChannel(interaction)
    const role = interaction.getOption('rolle')?.getAsRole() ?? null
    const hostId = interaction.getOption('veranstalter')?.getAsUser().id ?? interaction.user.id
    const giveawayId = crypto.randomUUID().replaceAll('-', '').substring(0, 8)
    const now = new Date()
    const giveaway: GiveawayRecord = {
      giveawayId,
      guildId: interaction.guildId!,
      channelId: channel.id,
      messageId: '',
      prize,
      hostId,
      winnerCount: Math.max(1, winnerCount),
      requiredRoleIds: role ? role.id : '',
      status: 'OPEN',
      createdAt: now,
      endsAt: new Date(now.getTime() + duration),
      endedAt: null,
      winnerIds: '',
    }
    await insertGiveaway(giveaway)
    this.client.sendMessage(channel.id, giveawayMessage(this.config(), giveaway, 0))
      .then((message) => updateGiveaway({ ...giveaway, messageId: message.id }).catch((exception) => this.log.error('Giveaway-Message-ID konnte nicht gespeichert werden.', exception)))
      .catch((err) => this.log.warn('Giveaway konnte nicht gepostet werden.', err))
    await this.reply(interaction, success(this.config(), 'Giveaway `' + giveawayId + '` um **' + cleanInline(prize) + '** wurde in ' + channelMention(channel.id) + ' gestartet.'))
  }

  private async endGiveaway(interaction: Interaction, giveaway: GiveawayRecord) {
    if (giveaway.status !== 'OPEN') {
      await this.reply(interaction, error(this.config(), 'Dieses Giveaway ist bereits beendet.'))
      return
    }
    const result = await this.drawAndClose(interaction.guildId!, giveaway, giveaway.winnerCount, [], true)
    const winners = winnerIdList(result)
    await this.reply(interaction, success(this.config(), winners.length === 0
      ? 'Giveaway `' + giveaway.giveawayId + '` wurde beendet, es gab keine gültigen Teilnahmen.'
      : 'Giveaway `' + giveaway.giveawayId + '` wurde beendet. Gewinner: ' + userMentions(winners)))
  }

  private async cancelGiveaway(interaction: Interaction, giveaway: GiveawayRecord) {
    if (giveaway.status !== 'OPEN') {
      await this.reply(interaction, error(this.config(), 'Dieses Giveaway ist bereits beendet.'))
      return
    }
    const cancelled = ended(giveaway, 'CANCELLED', new Date(), [])
    await updateGiveaway(cancelled)
    await this.updateGiveawayMessage(interaction.guildId!, cancelled)
    await this.reply(interaction, success(this.config(), 'Giveaway `' + giveaway.giveawayId + '` wurde abgebrochen.'))
  }

  private async reroll(interaction: Interaction, giveaway: GiveawayRecord) {
    if (giveaway.status !== 'ENDED') {
      await this.reply(interaction, error(this.config(), 'Nur beendete Giveaways können neu gezogen werden. Nutze `/giveaway end` zuerst.'))
      return
    }
    const amount = interaction.getOption('anzahl')?.getAsLong() ?? giveaway.winnerCount
    const winners = pickWinners(await listGiveawayEntries(giveaway.giveawayId), amount, winnerIdList(giveaway))
    if (winners.length === 0) {
      await this.reply(interaction, error(this.config(), 'Es gibt keine weiteren gültigen Teilnehmer für einen Reroll.'))
      return
    }
    const updated = ended(giveaway, 'ENDED', giveaway.endedAt ?? new Date(), winners)
    await updateGiveaway(updated)
    await this.updateGiveawayMessage(interaction.guildId!, updated)
    void this.announceWinners(interaction.guildId!, updated, winners, true)
    await this.reply(interaction, success(this.config(), 'Neue Gewinner für `' + giveaway.giveawayId + '`: ' + userMentions(winners)))
  }

  private async editGiveaway(interaction: Interaction, giveaway: GiveawayRecord) {
    if (giveaway.status !== 'OPEN') {
      await this.reply(interaction, error(this.config(), 'Nur laufende Giveaways können bearbeitet werden.'))
      return
    }
    const updated: GiveawayRecord = {
      ...giveaway,
      prize: interaction.getOption('preis') ? this.requiredString(interaction, 'preis') : giveaway.prize,
      endsAt: interaction.getOption('dauer') ? new Date(Date.now() + parseDuration(this.requiredString(interaction, 'dauer'))) : giveaway.endsAt,
      winnerCount: Math.max(1, interaction.getOption('gewinner')?.getAsLong() ?? giveaway.winnerCount),
      requiredRoleIds: interaction.getOption('rolle')?.getAsRole().id ?? giveaway.requiredRoleIds,
    }
    await updateGiveaway(updated)
    await this.updateGiveawayMessage(interaction.guildId!, updated)
    await this.reply(interaction, success(this.config(), 'Giveaway `' + giveaway.giveawayId + '` wurde aktualisiert.'))
  }

  private async entries(interaction: Interaction, giveaway: GiveawayRecord) {
    const config = this.config()
    const userIds = await listGiveawayEntries(giveaway.giveawayId)
    let body = '**Preis:** ' + cleanInline(giveaway.prize) + '\n**Teilnehmer:** `' + userIds.length + '`'
    if (userIds.length) {
      body += '\n\n' + userMentions(userIds.length > 50 ? userIds.slice(0, 50) : userIds)
      if (userIds.length > 50) body += ' … und `' + (userIds.length - 50) + '` weitere'
    }
    await this.reply(interaction, systemContainer(config, title(config, 'booster', 'Giveaway', 'Teilnehmer'), body))
  }

  private async list(interaction: Interaction) {
    const config = this.config()
    const giveaways = await listActiveGiveaways(interaction.guildId!)
    if (giveaways.length === 0) {
      await this.reply(interaction, systemContainer(config, title(config, 'booster', 'Giveaways', 'Laufend'), '`keine laufenden Giveaways`'))
      return
    }
    const body = [...giveaways].sort((a, b) => a.endsAt.getTime() - b.endsAt.getTime()).map((giveaway) =>
      '- `' + giveaway.giveawayId + '` ' + cleanInline(giveaway.prize)
      + ' • `' + giveaway.winnerCount + '` Gewinner'
      + ' • endet <t:' + epoch(giveaway.endsAt) + ':R>').join('\n')
    await this.reply(interaction, systemContainer(config, title(config, 'booster', 'Giveaways', 'Laufend'), body))
  }

  private async history(interaction: Interaction) {
    const config = this.config()
    const giveaways = await listEndedGiveaways(interaction.guildId!, HISTORY_LIMIT)
    if (giveaways.length === 0) {
      await this.reply(interaction, systemContainer(config, title(config, 'booster', 'Giveaways', 'Verlauf'), '`keine beendeten Giveaways`'))
      return
    }
    const body = giveaways.map((giveaway) => {
      let line = '- `' + giveaway.giveawayId + '` ' + cleanInline(giveaway.prize)
        + ' • `' + (giveaway.status === 'CANCELLED' ? 'abgebrochen' : 'beendet') + '`'
        + ' • <t:' + epoch(endTimestamp(giveaway)) + ':R>'
      if (giveaway.status === 'ENDED' && winnerIdList(giveaway).length) line += '\n  ↳ ' + userMentions(winnerIdList(giveaway))
      return line
    }).join('\n')
    await this.reply(interaction, systemContainer(config, title(config, 'booster', 'Giveaways', 'Verlauf'), body))
  }

  private async drawAndClose(guildId: string, giveaway: GiveawayRecord, winnerCount: number, exclude: string[], announce: boolean) {
    const winners = pickWinners(await listGiveawayEntries(giveaway.giveawayId), winnerCount, exclude)
    const result = ended(giveaway, 'ENDED', new Date(), winners)
    await updateGiveaway(result)
    await this.updateGiveawayMessage(guildId, result)
    if (announce && winners.length) void this.announceWinners(guildId, result, winners, false)
    return result
  }

  private async announceWinners(guildId: string, giveaway: GiveawayRecord, winners: string[], reroll: boolean) {
    const channel = this.messageChannel(guildId, giveaway.channelId)
    if (!channel) return
    const text = (reroll ? '🎉 **Reroll!** Neue Gewinner für ' : '🎉 **Giveaway beendet!** Herzlichen Glückwunsch ')
      + userMentions(winners) + ' – ihr habt **' + cleanInline(giveaway.prize) + '** gewonnen!'
    const message: MessagePayload = { content: text, allowed_mentions: { parse: ['users'], replied_user: false } }
    if (giveaway.messageId.trim()) {
      try {
        await this.client.sendMessage(channel.id, { ...message, message_reference: { message_id: giveaway.messageId } })
        return
      } catch {
        // Ohne Bezug erneut versuchen.
      }
    }
    await this.client.sendMessage(channel.id, message).catch((err) => this.log.warn('Gewinner-Nachricht konnte nicht gesendet werden.', err))
  }

  private async updateGiveawayMessage(guildId: string, giveaway: GiveawayRecord) {
    if (!giveaway.messageId.trim()) return
    const channel = this.messageChannel(guildId, giveaway.channelId)
    if (!channel) return
    const entryCount = await countGiveawayEntries(giveaway.giveawayId)
    try {
      await this.client.editMessage(channel.id, giveaway.messageId, giveawayMessage(this.config(), giveaway, entryCount))
    } catch (err) {
      if (!isDiscordError(err, ErrorCode.UNKNOWN_MESSAGE)) {
        this.log.warn('Giveaway-Nachricht konnte nicht aktualisiert werden.', err)
        return
      }
      try {
        const message = await this.client.sendMessage(channel.id, giveawayMessage(this.config(), giveaway, await countGiveawayEntries(giveaway.giveawayId)))
        await updateGiveaway({ ...giveaway, messageId: message.id }).catch((exception) => this.log.error('Neue Giveaway-Message-ID konnte nicht gespeichert werden.', exception))
      } catch (sendError) {
        this.log.warn('Ersatz-Giveaway-Nachricht konnte nicht gepostet werden.', sendError)
      }
    }
  }

  private async endExpiredGiveaways() {
    const now = Date.now()
    for (const guild of this.client.cache.guilds.values()) {
      try {
        for (const giveaway of await listActiveGiveaways(guild.id)) {
          if (giveaway.endsAt.getTime() > now) continue
          await this.drawAndClose(guild.id, giveaway, giveaway.winnerCount, [], true)
        }
      } catch (exception) {
        this.log.error(`Abgelaufene Giveaways konnten für Guild ${guild.id} nicht beendet werden.`, exception)
      }
    }
  }

  private async refreshActiveGiveaways() {
    const now = Date.now()
    for (const guild of this.client.cache.guilds.values()) {
      try {
        for (const giveaway of await listActiveGiveaways(guild.id)) {
          if (giveaway.endsAt.getTime() <= now) await this.drawAndClose(guild.id, giveaway, giveaway.winnerCount, [], true)
          else await this.updateGiveawayMessage(guild.id, giveaway)
        }
      } catch (exception) {
        this.log.error(`Aktive Giveaways konnten für Guild ${guild.id} beim Start nicht aktualisiert werden.`, exception)
      }
    }
  }

  private async loadGiveaway(interaction: Interaction) {
    const giveaway = await findGiveaway(interaction.guildId!, this.requiredString(interaction, 'id'))
    if (!giveaway) throw new UserError('Dieses Giveaway wurde nicht gefunden.')
    const member = interaction.member
    if (!canManage(this.client, member, this.config()) && !(member && member.user.id === giveaway.hostId)) {
      throw new UserError('Dir fehlt die Berechtigung für dieses Giveaway.')
    }
    return giveaway
  }

  private requireManage(interaction: Interaction, config: BotConfig) {
    if (!canManage(this.client, interaction.member, config)) {
      throw new UserError(config.emojis.markdown('warning') + ' • Dir fehlt die Berechtigung für Giveaways.')
    }
  }

  private canEnter(member: CachedMember | null, giveaway: GiveawayRecord) {
    if (!member) return false
    const required = requiredRoleIdList(giveaway)
    if (required.length === 0) return true
    return member.roles.some((roleId) => required.includes(roleId))
  }
}
