import { prisma } from '@/lib/prisma'
import type { BotConfig } from '../config'
import { opt, slash, sub, type SlashCommand } from '../commands'
import type { ReactionAddEvent } from '../discord/client'
import type { CachedMember } from '../discord/cache'
import { textDisplay } from '../discord/components'
import type { Interaction } from '../discord/interaction'
import { ErrorCode, isDiscordError } from '../discord/rest'
import type { ApiMessage, MessagePayload } from '../discord/types'
import { ChannelType } from '../discord/types'
import { BotModule, UserError } from '../module'
import { container, error, success, systemContainer, title } from '../ui'
import { channelMention, isBlankId, joinIds, normalizeMultiline, roleMention, splitIds } from '../util/text'

const COMMAND = 'sticky'
const QUESTION_EMOJI = '❔'
const APPROVE_EMOJI = '✅'

export type StickySettings = {
  guildId: string
  enabled: boolean
  channelId: string
  messageId: string
  templateText: string
  approverRoleIds: string[]
}

export function defaultStickyTemplate() {
  return '**Vorlage für Rangvergabe**\n\n```text\nName:\nBehörde:\nRang:\n```'
}

async function findSettings(guildId: string): Promise<StickySettings> {
  const row = await prisma.botStickySettings.findUnique({ where: { guildId } })
  if (!row) return { guildId, enabled: false, channelId: '', messageId: '', templateText: defaultStickyTemplate(), approverRoleIds: [] }
  return {
    guildId,
    enabled: row.enabled,
    channelId: row.channelId ?? '',
    messageId: row.messageId ?? '',
    templateText: row.templateText.trim() ? row.templateText : defaultStickyTemplate(),
    approverRoleIds: splitIds(row.approverRoleIds),
  }
}

async function saveSettings(settings: StickySettings) {
  const data = {
    enabled: settings.enabled,
    channelId: settings.channelId || null,
    messageId: settings.messageId || null,
    templateText: settings.templateText,
    approverRoleIds: joinIds(settings.approverRoleIds) || null,
    updatedAt: new Date(),
  }
  await prisma.botStickySettings.upsert({ where: { guildId: settings.guildId }, create: { guildId: settings.guildId, ...data }, update: data })
}

function cleanTemplate(templateText: string | null | undefined) {
  const cleanText = !templateText || !templateText.trim() ? defaultStickyTemplate() : templateText.trim()
  return cleanText.length <= 1800 ? cleanText : cleanText.substring(0, 1800)
}

export function stickyPanelMessage(settings: StickySettings): MessagePayload {
  return {
    components: [container([textDisplay(cleanTemplate(settings.templateText))], 'STICKY')],
    componentsV2: true,
    allowed_mentions: { parse: [] },
  }
}

function updateIds(currentIds: string[], id: string, add: boolean) {
  const ids = [...currentIds]
  if (add && !ids.includes(id)) ids.push(id)
  if (!add) return ids.filter((item) => item !== id)
  return ids
}

function roleMentions(roleIds: string[]) {
  return roleIds.length ? roleIds.map(roleMention).join(', ') : '`keine`'
}

const isActiveStickyChannel = (settings: StickySettings, channelId: string) =>
  settings.enabled && !isBlankId(settings.channelId) && settings.channelId === channelId

export class StickyModule extends BotModule {
  private readonly movingStickies = new Set<string>()

  static commandData(): SlashCommand {
    const channel = opt.channel('channel', 'Channel für das Sticky-Rangvergabesystem', true, { channel_types: [ChannelType.GUILD_TEXT, ChannelType.GUILD_ANNOUNCEMENT] })
    const role = opt.role('rolle', 'Rolle, die Rangvergaben mit Haken bestätigen darf', true)
    const optionalRole = opt.role('rolle', 'Rolle, die Rangvergaben mit Haken bestätigen darf', false)
    const enabled = opt.boolean('enabled', 'Sticky-System aktivieren oder deaktivieren', false)
    const template = opt.string('vorlage', 'Text der Sticky-Vorlage', false, { min_length: 1, max_length: 1800 })
    return slash(COMMAND, '📌 Sticky-Rangvergabe verwalten', [
      sub('setup', 'Sticky-System einrichten oder aktualisieren', [channel, optionalRole, enabled, template]),
      sub('panel', 'Sticky-Panel neu ans Ende setzen'),
      sub('status', 'Sticky-Konfiguration anzeigen'),
      sub('role-add', 'Bestätiger-Rolle hinzufügen', [role]),
      sub('role-remove', 'Bestätiger-Rolle entfernen', [role]),
      sub('template', 'Sticky-Vorlage ändern', [opt.string('vorlage', 'Text der Sticky-Vorlage', true, { min_length: 1, max_length: 1800 })]),
    ])
  }

  async onReady() {
    for (const guild of this.client.cache.guilds.values()) {
      try {
        const settings = await findSettings(guild.id)
        if (settings.enabled) void this.moveStickyToBottom(guild.id, settings)
      } catch (exception) {
        this.log.warn('Sticky-Konfiguration konnte beim Start nicht geladen werden.', exception)
      }
    }
  }

  async onSlashCommand(interaction: Interaction) {
    if (interaction.name !== COMMAND) return
    if (!(await this.ensureManager(interaction))) return
    const config = this.config()
    try {
      switch (interaction.subcommandName) {
        case 'setup': await this.setup(interaction); break
        case 'panel': await this.refreshPanel(interaction); break
        case 'status': await this.reply(interaction, this.statusContainer(config, await findSettings(interaction.guildId!))); break
        case 'role-add': await this.updateApproverRole(interaction, true); break
        case 'role-remove': await this.updateApproverRole(interaction, false); break
        case 'template': await this.updateTemplate(interaction); break
      }
    } catch (exception) {
      this.log.error('Sticky-Command konnte nicht verarbeitet werden.', exception)
      await this.reply(interaction, error(config, 'Unerwarteter Fehler beim Ausführen des Commands.'))
    }
  }

  async onMessageReceived(message: ApiMessage) {
    if (!message.guild_id || message.webhook_id || message.author.bot) return
    try {
      const settings = await findSettings(message.guild_id)
      if (!isActiveStickyChannel(settings, message.channel_id)) return
      this.client.addReaction(message.channel_id, message.id, QUESTION_EMOJI)
        .catch((err) => this.log.warn('Fragezeichen-Reaktion konnte nicht gesetzt werden.', err))
      void this.moveStickyToBottom(message.guild_id, settings)
    } catch (exception) {
      this.log.error('Sticky-Konfiguration konnte für neue Nachricht nicht geladen werden.', exception)
    }
  }

  async onMessageReactionAdd(event: ReactionAddEvent) {
    if (!event.guildId || event.userId === this.client.selfUser?.id) return
    if (event.emoji.name !== APPROVE_EMOJI) return
    let member = event.member
    if (!member) {
      try {
        member = await this.client.fetchMember(event.guildId, event.userId)
      } catch (err) {
        this.log.warn('Sticky-Bestätiger konnte nicht geladen werden.', err)
        return
      }
    }
    if (member) await this.handleApproval(event, member)
  }

  private async setup(interaction: Interaction) {
    const guildId = interaction.guildId!
    let settings = await findSettings(guildId)
    const channel = this.messageChannel(guildId, interaction.getOption('channel')?.getAsChannel().id)
    if (!channel) throw new UserError('Option ist kein Text-Channel.')
    const previousChannelId = settings.channelId
    const previousMessageId = settings.messageId
    const channelChanged = !isBlankId(previousChannelId) && previousChannelId !== channel.id
    settings = channelChanged ? { ...settings, channelId: channel.id, messageId: '' } : { ...settings, channelId: channel.id }

    const roleOption = interaction.getOption('rolle')
    if (roleOption) settings = { ...settings, approverRoleIds: updateIds(settings.approverRoleIds, roleOption.getAsRole().id, true) }
    const templateOption = interaction.getOption('vorlage')
    if (templateOption) settings = { ...settings, templateText: normalizeMultiline(templateOption.getAsString()) }
    const enabledOption = interaction.getOption('enabled')
    settings = { ...settings, enabled: !enabledOption || enabledOption.getAsBoolean() }

    await saveSettings(settings)
    if (channelChanged) void this.deleteOldSticky(guildId, previousChannelId, previousMessageId)
    if (settings.enabled) void this.moveStickyToBottom(guildId, settings)
    await this.reply(interaction, this.statusContainer(this.config(), settings))
  }

  private async refreshPanel(interaction: Interaction) {
    const settings = await findSettings(interaction.guildId!)
    if (!settings.enabled) {
      await this.reply(interaction, error(this.config(), 'Das Sticky-System ist deaktiviert.'))
      return
    }
    if (isBlankId(settings.channelId)) {
      await this.reply(interaction, error(this.config(), 'Es ist kein Sticky-Channel gesetzt.'))
      return
    }
    void this.moveStickyToBottom(interaction.guildId!, settings)
    await this.reply(interaction, success(this.config(), 'Sticky-Panel wurde neu ans Ende gesetzt.'))
  }

  private async updateApproverRole(interaction: Interaction, add: boolean) {
    let settings = await findSettings(interaction.guildId!)
    const role = interaction.getOption('rolle')?.getAsRole()
    if (!role) {
      await this.reply(interaction, error(this.config(), 'Die Rolle fehlt.'))
      return
    }
    settings = { ...settings, approverRoleIds: updateIds(settings.approverRoleIds, role.id, add) }
    await saveSettings(settings)
    await this.reply(interaction, this.statusContainer(this.config(), settings))
  }

  private async updateTemplate(interaction: Interaction) {
    const settings = { ...(await findSettings(interaction.guildId!)), templateText: normalizeMultiline(interaction.getOption('vorlage')?.getAsString()) }
    await saveSettings(settings)
    if (settings.enabled) void this.moveStickyToBottom(interaction.guildId!, settings)
    await this.reply(interaction, success(this.config(), 'Sticky-Vorlage wurde gespeichert.'))
  }

  private async handleApproval(event: ReactionAddEvent, member: CachedMember) {
    try {
      const settings = await findSettings(event.guildId!)
      if (!isActiveStickyChannel(settings, event.channelId)) return
      if (event.messageId === settings.messageId) return
      if (!this.canApprove(member, settings)) return
      try {
        await this.client.deleteMessage(event.channelId, event.messageId)
        void this.moveStickyToBottom(event.guildId!, settings)
      } catch (err) {
        if (isDiscordError(err, ErrorCode.UNKNOWN_MESSAGE)) {
          void this.moveStickyToBottom(event.guildId!, settings)
          return
        }
        this.log.warn('Sticky-Nachricht konnte nicht gelöscht werden.', err)
      }
    } catch (exception) {
      this.log.error('Sticky-Bestätigung konnte nicht verarbeitet werden.', exception)
    }
  }

  private async deleteOldSticky(guildId: string, channelId: string, messageId: string) {
    if (isBlankId(channelId) || isBlankId(messageId)) return
    const channel = this.messageChannel(guildId, channelId)
    if (!channel) return
    try {
      await this.client.deleteMessage(channel.id, messageId)
    } catch (err) {
      if (!isDiscordError(err, ErrorCode.UNKNOWN_MESSAGE)) this.log.warn('Altes Sticky-Panel im vorherigen Channel konnte nicht gelöscht werden.', err)
    }
  }

  private async moveStickyToBottom(guildId: string, settings: StickySettings) {
    if (!settings.enabled || isBlankId(settings.channelId)) return
    const channel = this.messageChannel(guildId, settings.channelId)
    if (!channel) {
      this.log.warn(`Sticky-Channel ${settings.channelId} wurde in Guild ${guildId} nicht gefunden.`)
      return
    }
    const moveKey = `${guildId}:${channel.id}`
    if (this.movingStickies.has(moveKey)) return
    this.movingStickies.add(moveKey)
    try {
      if (!isBlankId(settings.messageId)) {
        try {
          await this.client.deleteMessage(channel.id, settings.messageId)
        } catch (err) {
          if (!isDiscordError(err, ErrorCode.UNKNOWN_MESSAGE)) this.log.warn('Altes Sticky-Panel konnte nicht gelöscht werden.', err)
        }
      }
      try {
        const message = await this.client.sendMessage(channel.id, stickyPanelMessage(settings))
        try {
          await saveSettings({ ...settings, channelId: channel.id, messageId: message.id })
        } catch (exception) {
          this.log.warn('Sticky-Message-ID konnte nicht gespeichert werden.', exception)
        }
      } catch (err) {
        this.log.warn('Sticky-Panel konnte nicht gesendet werden.', err)
      }
    } finally {
      this.movingStickies.delete(moveKey)
    }
  }

  private canApprove(member: CachedMember, settings: StickySettings) {
    if (settings.approverRoleIds.length === 0) return false
    return member.roles.some((roleId) => settings.approverRoleIds.includes(roleId))
  }

  private statusContainer(config: BotConfig, settings: StickySettings) {
    return systemContainer(config, title(config, 'document', 'Sticky', 'Status'),
      `${config.emojis.markdown('settings')} \`Status:\` \`${settings.enabled ? 'aktiv' : 'inaktiv'}\`\n`
      + `${config.emojis.markdown('folder')} \`Channel:\` ${channelMention(settings.channelId)}\n`
      + `${config.emojis.markdown('document')} \`Panel:\` \`${isBlankId(settings.messageId) ? 'nicht gesetzt' : settings.messageId}\`\n`
      + `${config.emojis.markdown('shield')} \`Bestätiger-Rollen:\` ${roleMentions(settings.approverRoleIds)}\n`,
      'STICKY')
  }
}
