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
import { parseDeadline } from '../util/deadline-parser'
import { channelMention, joinChunks, roleMention, userMention } from '../util/text'

/**
 * Aktivitätscheck: pingt eine Rolle und verlangt von jedem Mitglied einen Klick. Nach Ablauf
 * wertet der Bot aus und postet die Liste derer, die nicht geklickt haben.
 */

const ACK_PREFIX = 'activity:ack:'
const DEFAULT_TITLE = 'Aktivitätscheck'
const CHUNK_LENGTH = 1700

export type ActivityCheckStatus = 'OPEN' | 'ENDED' | 'CANCELLED'

export type ActivityCheckRecord = {
  checkId: string
  guildId: string
  channelId: string
  messageId: string
  title: string
  roleId: string
  startedById: string
  status: ActivityCheckStatus
  createdAt: Date
  endsAt: Date
  endedAt: Date | null
}

export type ActivityCheckResult = { present: string[]; missing: string[] }

/** Wer aus der Zielrolle hat geklickt und wer nicht. */
export function evaluateActivity(roleMemberIds: Iterable<string>, clickedIds: Iterable<string>): ActivityCheckResult {
  const clicked = new Set(clickedIds)
  const present: string[] = []
  const missing: string[] = []
  for (const userId of new Set(roleMemberIds)) (clicked.has(userId) ? present : missing).push(userId)
  return { present, missing }
}

const total = (result: ActivityCheckResult) => result.present.length + result.missing.length
const isOpen = (check: ActivityCheckRecord) => check.status === 'OPEN'
const endTimestamp = (check: ActivityCheckRecord) => check.endedAt ?? check.endsAt
const epoch = (date: Date) => Math.floor(date.getTime() / 1000)

function cleanInline(value: string | null | undefined) {
  return (value ?? '').replaceAll('\r\n', ' ').replaceAll('\r', ' ').replaceAll('\n', ' ')
}

// ---------------------------------------------------------------- Speicher

function statusFrom(value: string | null | undefined): ActivityCheckStatus {
  const upper = (value ?? '').trim().toUpperCase()
  return upper === 'ENDED' || upper === 'CANCELLED' ? upper : 'OPEN'
}

type CheckRow = NonNullable<Awaited<ReturnType<typeof prisma.botActivityCheck.findFirst>>>

function toCheck(row: CheckRow): ActivityCheckRecord {
  return {
    checkId: row.checkId,
    guildId: row.guildId,
    channelId: row.channelId,
    messageId: row.messageId ?? '',
    title: row.title ?? '',
    roleId: row.roleId,
    startedById: row.startedById,
    status: statusFrom(row.status),
    createdAt: row.createdAt,
    endsAt: row.endsAt,
    endedAt: row.endedAt,
  }
}

function checkData(check: ActivityCheckRecord) {
  return {
    channelId: check.channelId,
    messageId: check.messageId || null,
    title: check.title,
    roleId: check.roleId,
    startedById: check.startedById,
    status: check.status,
    createdAt: check.createdAt,
    endsAt: check.endsAt,
    endedAt: check.endedAt,
    updatedAt: new Date(),
  }
}

async function insertCheck(check: ActivityCheckRecord) {
  await prisma.botActivityCheck.create({ data: { checkId: check.checkId, guildId: check.guildId, ...checkData(check) } })
}

async function updateCheck(check: ActivityCheckRecord) {
  await prisma.botActivityCheck.updateMany({ where: { checkId: check.checkId, guildId: check.guildId }, data: checkData(check) })
}

async function findCheck(guildId: string, checkId: string) {
  const row = await prisma.botActivityCheck.findFirst({ where: { guildId, checkId } })
  return row ? toCheck(row) : null
}

async function listActiveChecks(guildId: string) {
  return (await prisma.botActivityCheck.findMany({ where: { guildId, status: 'OPEN' }, orderBy: { endsAt: 'asc' } })).map(toCheck)
}

/** Legt eine Aktivmeldung an. false, wenn das Mitglied schon gemeldet war. */
async function addEntry(checkId: string, userId: string) {
  const exists = await prisma.botActivityCheckEntry.findUnique({ where: { checkId_userId: { checkId, userId } } })
  if (exists) return false
  try {
    await prisma.botActivityCheckEntry.create({ data: { checkId, userId, createdAt: new Date() } })
    return true
  } catch {
    return false
  }
}

async function listEntries(checkId: string) {
  return (await prisma.botActivityCheckEntry.findMany({ where: { checkId }, orderBy: { createdAt: 'asc' }, select: { userId: true } })).map((row) => row.userId)
}

const countEntries = (checkId: string) => prisma.botActivityCheckEntry.count({ where: { checkId } })

// ---------------------------------------------------------------- Modul

export class ActivityCheckModule extends BotModule {
  private schedulerStarted = false
  private timer: ReturnType<typeof setInterval> | null = null

  static commandData(): SlashCommand {
    const id = () => opt.string('id', 'Check-ID', true)
    return slash('aktivcheck', '📋 Aktivitätschecks mit Button und Frist verwalten', [
      sub('start', '▶️ Aktivitätscheck starten', [
        opt.role('rolle', 'Rolle, die sich melden muss', true),
        opt.string('zeit', 'Frist wie 3d, 12h oder 24.09.2026 20:00', true, { min_length: 2, max_length: 32 }),
        opt.string('titel', 'Überschrift des Checks', false, { min_length: 2, max_length: 100 }),
        opt.channel('channel', 'Channel, in dem der Check gepostet wird', false, { channel_types: [ChannelType.GUILD_TEXT, ChannelType.GUILD_ANNOUNCEMENT] }),
      ]),
      sub('end', '🏁 Check sofort auswerten', [id()]),
      sub('cancel', '🛑 Check abbrechen ohne Auswertung', [id()]),
      sub('status', '📊 Zwischenstand eines laufenden Checks', [id()]),
      sub('list', '📋 Laufende Checks anzeigen'),
    ])
  }

  async onReady() {
    if (this.schedulerStarted) return
    this.schedulerStarted = true
    await this.refreshActiveChecks()
    const start = setTimeout(() => {
      void this.finishExpiredChecks()
      this.timer = setInterval(() => void this.finishExpiredChecks(), 30_000)
      this.timer.unref?.()
    }, 10_000)
    start.unref?.()
  }

  onShutdown() {
    if (this.timer) clearInterval(this.timer)
  }

  async onSlashCommand(interaction: Interaction) {
    if (interaction.name !== 'aktivcheck') return
    const config = this.config()
    if (!interaction.isFromGuild()) {
      await this.reply(interaction, error(config, 'Diese Commands funktionieren nur auf einem Server.'))
      return
    }
    try {
      if (!canManage(this.client, interaction.member, config)) {
        throw new UserError(config.emojis.markdown('warning') + ' • Dir fehlt die Berechtigung für Aktivitätschecks.')
      }
      switch (interaction.subcommandName) {
        case 'start': await this.startCheck(interaction); break
        case 'end': await this.endCheck(interaction, await this.loadCheck(interaction)); break
        case 'cancel': await this.cancelCheck(interaction, await this.loadCheck(interaction)); break
        case 'status': await this.status(interaction, await this.loadCheck(interaction)); break
        case 'list': await this.list(interaction); break
      }
    } catch (exception) {
      if (exception instanceof UserError) {
        await this.reply(interaction, error(config, exception.message))
        return
      }
      this.log.error('Aktivcheck-Command konnte nicht verarbeitet werden.', exception)
      await this.reply(interaction, error(config, 'Unerwarteter Fehler beim Ausführen des Commands.'))
    }
  }

  async onButton(interaction: Interaction) {
    if (!interaction.customId.startsWith(ACK_PREFIX)) return
    const config = this.config()
    if (!interaction.isFromGuild()) {
      await this.reply(interaction, error(config, 'Dieser Check funktioniert nur auf einem Server.'))
      return
    }
    try {
      const checkId = interaction.customId.substring(ACK_PREFIX.length)
      const check = await findCheck(interaction.guildId!, checkId)
      if (!check) throw new UserError('Dieser Aktivitätscheck wurde nicht gefunden.')
      if (!isOpen(check) || check.endsAt.getTime() <= Date.now()) {
        await this.reply(interaction, error(config, 'Dieser Aktivitätscheck ist bereits beendet.'))
        return
      }
      if (!this.hasTargetRole(interaction.member, check)) {
        await this.reply(interaction, error(config, 'Dieser Check gilt nur für ' + roleMention(check.roleId) + '.'))
        return
      }
      const added = await addEntry(checkId, interaction.user.id)
      if (added) await this.updateCheckMessage(interaction.guildId!, check)
      await this.reply(interaction, success(config, added ? 'Danke – du bist als **aktiv** eingetragen.' : 'Du bist bereits als **aktiv** eingetragen.'))
    } catch (exception) {
      if (exception instanceof UserError) {
        await this.reply(interaction, error(config, exception.message))
        return
      }
      this.log.error('Aktivmeldung konnte nicht verarbeitet werden.', exception)
      await this.reply(interaction, error(config, 'Unerwarteter Fehler bei der Aktivmeldung.'))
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

  private async startCheck(interaction: Interaction) {
    const role = interaction.getOption('rolle')!.getAsRole()
    const endsAt = parseDeadline(this.requiredString(interaction, 'zeit'))
    const checkTitle = interaction.getOption('titel') ? cleanInline(this.requiredString(interaction, 'titel')) : DEFAULT_TITLE
    const channel = this.optionalMessageChannel(interaction)
    const checkId = crypto.randomUUID().replaceAll('-', '').substring(0, 8)
    const check: ActivityCheckRecord = {
      checkId,
      guildId: interaction.guildId!,
      channelId: channel.id,
      messageId: '',
      title: checkTitle,
      roleId: role.id,
      startedById: interaction.user.id,
      status: 'OPEN',
      createdAt: new Date(),
      endsAt,
      endedAt: null,
    }
    await insertCheck(check)
    this.client.sendMessage(channel.id, this.checkMessage(this.config(), check, this.targetMemberIds(check).length, 0, true))
      .then((message) => updateCheck({ ...check, messageId: message.id }).catch((exception) => this.log.error('Message-ID des Aktivchecks konnte nicht gespeichert werden.', exception)))
      .catch((err) => this.log.warn('Aktivcheck konnte nicht gepostet werden.', err))
    await this.reply(interaction, success(this.config(),
      'Aktivitätscheck `' + checkId + '` für ' + roleMention(role.id) + ' läuft in ' + channelMention(channel.id) + ' bis <t:' + epoch(endsAt) + ':F>.'))
  }

  private async endCheck(interaction: Interaction, check: ActivityCheckRecord) {
    if (!isOpen(check)) {
      await this.reply(interaction, error(this.config(), 'Dieser Aktivitätscheck ist bereits beendet.'))
      return
    }
    const result = await this.finishCheck(interaction.guildId!, check)
    await this.reply(interaction, success(this.config(), 'Aktivitätscheck `' + check.checkId + '` wurde ausgewertet: `' + result.present.length + '/' + total(result) + '` gemeldet.'))
  }

  private async cancelCheck(interaction: Interaction, check: ActivityCheckRecord) {
    if (!isOpen(check)) {
      await this.reply(interaction, error(this.config(), 'Dieser Aktivitätscheck ist bereits beendet.'))
      return
    }
    const cancelled: ActivityCheckRecord = { ...check, status: 'CANCELLED', endedAt: new Date() }
    await updateCheck(cancelled)
    await this.updateCheckMessage(interaction.guildId!, cancelled)
    await this.reply(interaction, success(this.config(), 'Aktivitätscheck `' + check.checkId + '` wurde abgebrochen.'))
  }

  private async status(interaction: Interaction, check: ActivityCheckRecord) {
    const config = this.config()
    const result = await this.evaluate(check)
    let body = '**' + cleanInline(check.title) + '**'
      + '\n- **Zielrolle:** ' + roleMention(check.roleId)
      + '\n- **Gemeldet:** `' + result.present.length + '/' + total(result) + '`'
      + '\n- **' + (isOpen(check) ? 'Endet' : 'Geendet') + ':** <t:' + epoch(endTimestamp(check)) + ':F>'
    if (result.missing.length === 0) {
      body += '\n\n**Offen**\n`niemand – alle haben geklickt`'
    } else {
      const blocks = joinChunks(result.missing.map(userMention), ', ', CHUNK_LENGTH)
      body += '\n\n**Offen (`' + result.missing.length + '`)**\n' + blocks[0]
      if (blocks.length > 1) body += '\n-# … gekürzt, die volle Liste kommt bei der Auswertung.'
    }
    await this.reply(interaction, systemContainer(config, title(config, 'calendar', 'Aktivitätscheck', 'Zwischenstand'), body, 'ACTIVITY'))
  }

  private async list(interaction: Interaction) {
    const config = this.config()
    const checks = await listActiveChecks(interaction.guildId!)
    if (checks.length === 0) {
      await this.reply(interaction, systemContainer(config, title(config, 'calendar', 'Aktivitätschecks', 'Laufend'), '`keine laufenden Checks`', 'ACTIVITY'))
      return
    }
    const body = [...checks].sort((a, b) => a.endsAt.getTime() - b.endsAt.getTime()).map((check) =>
      '- `' + check.checkId + '` ' + cleanInline(check.title) + ' • ' + roleMention(check.roleId) + ' • endet <t:' + epoch(check.endsAt) + ':R>').join('\n')
    await this.reply(interaction, systemContainer(config, title(config, 'calendar', 'Aktivitätschecks', 'Laufend'), body, 'ACTIVITY'))
  }

  /** Wertet den Check aus, schließt ihn und postet das Ergebnis in den Check-Channel. */
  private async finishCheck(guildId: string, check: ActivityCheckRecord) {
    const result = await this.evaluate(check)
    const endedCheck: ActivityCheckRecord = { ...check, status: 'ENDED', endedAt: new Date() }
    await updateCheck(endedCheck)
    await this.updateCheckMessage(guildId, endedCheck)
    void this.announceResult(guildId, endedCheck, result)
    return result
  }

  private async evaluate(check: ActivityCheckRecord) {
    return evaluateActivity(this.targetMemberIds(check), await listEntries(check.checkId))
  }

  /** Mitglieder der Zielrolle ohne Bots – Bots können keinen Button drücken. */
  private targetMemberIds(check: ActivityCheckRecord) {
    const role = this.client.cache.role(check.guildId, check.roleId)
    if (!role) {
      this.log.warn(`Rolle ${check.roleId} des Aktivchecks ${check.checkId} existiert nicht mehr.`)
      return []
    }
    return this.client.cache.membersWithRoles(check.guildId, role.id).filter((member) => !member.user.bot).map((member) => member.user.id)
  }

  private async announceResult(guildId: string, check: ActivityCheckRecord, result: ActivityCheckResult) {
    const channel = this.messageChannel(guildId, check.channelId)
    if (!channel) return
    const summary = '🏁 **Aktivitätscheck beendet** – ' + cleanInline(check.title)
      + '\nGemeldet: `' + result.present.length + '/' + total(result) + '`'
      + ' • Zielrolle: ' + roleMention(check.roleId)
    const head = result.missing.length === 0
      ? summary + '\n\n✅ Alle haben geklickt.'
      : summary + '\n\n⚠️ **Nicht geklickt (`' + result.missing.length + '`):**'
    await this.sendFollowUp(channel, check, head)
    for (const block of joinChunks(result.missing.map(userMention), ', ', CHUNK_LENGTH)) await this.sendFollowUp(channel, check, block)
  }

  /** Ergebnis als Antwort auf die Check-Nachricht – ohne Pings. */
  private async sendFollowUp(channel: ApiChannel, check: ActivityCheckRecord, content: string) {
    const message: MessagePayload = { content, allowed_mentions: { parse: [], replied_user: false } }
    if (check.messageId.trim()) {
      try {
        await this.client.sendMessage(channel.id, { ...message, message_reference: { message_id: check.messageId } })
        return
      } catch {
        // Ohne Bezug erneut versuchen.
      }
    }
    await this.client.sendMessage(channel.id, message).catch((err) => this.log.warn('Ergebnis-Nachricht konnte nicht gesendet werden.', err))
  }

  private checkContainer(config: BotConfig, check: ActivityCheckRecord, targetCount: number, ackCount: number): ApiComponent {
    const open = isOpen(check) && check.endsAt.getTime() > Date.now()
    const state = check.status === 'OPEN' ? (open ? 'Offen' : 'Wird ausgewertet') : check.status === 'ENDED' ? 'Beendet' : 'Abgebrochen'
    const timestamp = epoch(endTimestamp(check))
    const components: ApiComponent[] = [
      textDisplay(`${heading(config, 'calendar', 'Aktivitätscheck', state)}\n`
        + `## ${cleanInline(check.title)}\n`
        + '\n'
        + `${roleMention(check.roleId)} – bitte meldet euch über den Button, sonst steht ihr nachher auf der Liste.\n`
        + '\n'
        + '**Details**\n'
        + `- **Zielrolle:** ${roleMention(check.roleId)}\n`
        + `- **${isOpen(check) ? 'Endet' : 'Geendet'}:** <t:${timestamp}:F> (<t:${timestamp}:R>)\n`
        + `- **Gemeldet:** \`${ackCount}/${targetCount}\`\n`
        + `- **Gestartet von:** ${userMention(check.startedById)}\n`
        + `- **ID:** \`${check.checkId}\``),
    ]
    if (check.status === 'CANCELLED') components.push(divider(), textDisplay('**Status**\nDieser Aktivitätscheck wurde abgebrochen.'))
    else if (check.status === 'ENDED') components.push(divider(), textDisplay('**Status**\nDieser Aktivitätscheck ist beendet – das Ergebnis steht darunter.'))
    if (open) components.push(actionRow(Buttons.success(ACK_PREFIX + check.checkId, 'Aktiv melden' + (ackCount > 0 ? ` (${ackCount})` : ''), { name: '✅' })))
    return container(components, 'ACTIVITY')
  }

  private checkMessage(config: BotConfig, check: ActivityCheckRecord, targetCount: number, ackCount: number, pingRole: boolean): MessagePayload {
    return {
      components: [this.checkContainer(config, check, targetCount, ackCount)],
      componentsV2: true,
      allowed_mentions: { parse: pingRole ? ['roles'] : [] },
    }
  }

  private async updateCheckMessage(guildId: string, check: ActivityCheckRecord) {
    if (!check.messageId.trim()) return
    const channel = this.messageChannel(guildId, check.channelId)
    if (!channel) return
    const ackCount = await countEntries(check.checkId)
    const targetCount = this.targetMemberIds(check).length
    try {
      await this.client.editMessage(channel.id, check.messageId, this.checkMessage(this.config(), check, targetCount, ackCount, false))
    } catch (err) {
      if (!isDiscordError(err, ErrorCode.UNKNOWN_MESSAGE)) {
        this.log.warn('Aktivcheck-Nachricht konnte nicht aktualisiert werden.', err)
        return
      }
      try {
        const message = await this.client.sendMessage(channel.id, this.checkMessage(this.config(), check, this.targetMemberIds(check).length, await countEntries(check.checkId), true))
        await updateCheck({ ...check, messageId: message.id }).catch((exception) => this.log.error('Neue Message-ID des Aktivchecks konnte nicht gespeichert werden.', exception))
      } catch (sendError) {
        this.log.warn('Ersatz-Nachricht des Aktivchecks konnte nicht gepostet werden.', sendError)
      }
    }
  }

  private async finishExpiredChecks() {
    const now = Date.now()
    for (const guild of this.client.cache.guilds.values()) {
      try {
        for (const check of await listActiveChecks(guild.id)) {
          if (check.endsAt.getTime() > now) continue
          await this.finishCheck(guild.id, check)
        }
      } catch (exception) {
        this.log.error(`Abgelaufene Aktivchecks konnten für Guild ${guild.id} nicht ausgewertet werden.`, exception)
      }
    }
  }

  private async refreshActiveChecks() {
    const now = Date.now()
    for (const guild of this.client.cache.guilds.values()) {
      try {
        for (const check of await listActiveChecks(guild.id)) {
          if (check.endsAt.getTime() <= now) await this.finishCheck(guild.id, check)
          else await this.updateCheckMessage(guild.id, check)
        }
      } catch (exception) {
        this.log.error(`Aktive Aktivchecks konnten für Guild ${guild.id} beim Start nicht aktualisiert werden.`, exception)
      }
    }
  }

  private async loadCheck(interaction: Interaction) {
    const check = await findCheck(interaction.guildId!, this.requiredString(interaction, 'id'))
    if (!check) throw new UserError('Dieser Aktivitätscheck wurde nicht gefunden.')
    return check
  }

  private hasTargetRole(member: CachedMember | null, check: ActivityCheckRecord) {
    return !!member && member.roles.includes(check.roleId)
  }
}
