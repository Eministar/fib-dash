import { prisma } from '@/lib/prisma'
import type { BotConfig } from '../config'
import { opt, slash, sub, type SlashCommand } from '../commands'
import type { MessageBulkDeleteEvent, MessageDeleteEvent } from '../discord/client'
import { memberEffectiveName, userEffectiveName } from '../discord/entities'
import type { Interaction } from '../discord/interaction'
import { isWebhookMessage, mentionedMembers, mentionedRoles, mentionedUsers, mentionsEveryone, messageCreatedAt, messageMember } from '../discord/message-utils'
import type { ApiMessage } from '../discord/types'
import { ChannelType } from '../discord/types'
import { BotModule } from '../module'
import { error, systemContainer, title } from '../ui'
import { channelMention, isBlankId } from '../util/text'
import { discordRelative } from '../util/time-formats'

const MAX_CACHED_MESSAGES = 3_000
const MAX_CONTENT_LENGTH = 900
const CONTENT_TOKEN_PATTERN = /<(a?):([A-Za-z0-9_]+):(\d+)>|<@!?(\d+)>|<@&(\d+)>|<#(\d+)>|<\/([^:>]+):(\d+)>/g

export type GhostPingSettings = { guildId: string; enabled: boolean; logChannelId: string }

type CachedGhostPing = {
  guildId: string
  channelId: string
  messageId: string
  authorId: string
  authorName: string
  mentionSummary: string
  content: string
  attachments: string[]
  createdAt: Date
}

async function findSettings(guildId: string): Promise<GhostPingSettings> {
  const row = await prisma.botGhostPingSettings.findUnique({ where: { guildId } })
  return row ? { guildId, enabled: row.enabled, logChannelId: row.logChannelId ?? '' } : { guildId, enabled: true, logChannelId: '' }
}

async function saveSettings(settings: GhostPingSettings) {
  const data = { enabled: settings.enabled, logChannelId: settings.logChannelId || null, updatedAt: new Date() }
  await prisma.botGhostPingSettings.upsert({ where: { guildId: settings.guildId }, create: { guildId: settings.guildId, ...data }, update: data })
}

function isLogDestination(settings: GhostPingSettings, channelId: string) {
  return !isBlankId(settings.logChannelId) && settings.logChannelId === channelId
}

function truncate(value: string | null | undefined, maxLength: number) {
  if (!value || value.length <= maxLength) return value ?? ''
  return value.substring(0, Math.max(0, maxLength - 3)) + '...'
}

function cleanInline(value: string | null | undefined) {
  return (value ?? '').replaceAll('`', "'").replaceAll('\r\n', ' ').replaceAll('\r', ' ').replaceAll('\n', ' ')
}

function inlineValue(value: string | null | undefined) {
  const cleanValue = !value || !value.trim() ? 'leer' : value.trim()
  return '`' + cleanInline(truncate(cleanValue, MAX_CONTENT_LENGTH)) + '`'
}

function quoteBlock(value: string | null | undefined) {
  let cleanValue = !value || !value.trim() ? 'kein Inhalt' : value.trim()
  cleanValue = truncate(cleanValue, MAX_CONTENT_LENGTH)
  return '> ' + cleanValue.replaceAll('\n', '\n> ')
}

export class GhostPingModule extends BotModule {
  private readonly messageCache = new Map<string, CachedGhostPing>()

  static commandData(): SlashCommand {
    const enabled = opt.boolean('enabled', 'Ghost-Ping-System aktivieren oder deaktivieren', false)
    const logChannel = opt.channel('log-channel', 'Optionaler Ziel-Channel für Ghost-Ping-Meldungen', false, { channel_types: [ChannelType.GUILD_TEXT, ChannelType.GUILD_ANNOUNCEMENT] })
    return slash('ghostping', '👻 Ghost-Ping-System verwalten', [
      sub('setup', 'Ghost-Ping-System konfigurieren', [enabled, logChannel]),
      sub('status', 'Ghost-Ping-Konfiguration anzeigen'),
    ])
  }

  async onSlashCommand(interaction: Interaction) {
    if (interaction.name !== 'ghostping') return
    if (!(await this.ensureManager(interaction))) return
    const config = this.config()
    try {
      const guildId = interaction.guildId!
      if (interaction.subcommandName === 'setup') {
        let settings = await findSettings(guildId)
        const enabledOption = interaction.getOption('enabled')
        if (enabledOption) settings = { ...settings, enabled: enabledOption.getAsBoolean() }
        const logChannelOption = interaction.getOption('log-channel')
        if (logChannelOption) settings = { ...settings, logChannelId: logChannelOption.getAsChannel().id }
        await saveSettings(settings)
        await this.reply(interaction, this.statusContainer(config, settings))
      } else if (interaction.subcommandName === 'status') {
        await this.reply(interaction, this.statusContainer(config, await findSettings(guildId)))
      }
    } catch (exception) {
      this.log.error('Ghost-Ping-Command konnte nicht verarbeitet werden.', exception)
      await this.reply(interaction, error(config, 'Unerwarteter Fehler beim Ausführen des Commands.'))
    }
  }

  async onMessageReceived(message: ApiMessage) {
    if (!message.guild_id || isWebhookMessage(message) || message.author.bot) return
    try {
      const settings = await findSettings(message.guild_id)
      if (!settings.enabled || isLogDestination(settings, message.channel_id)) return
      if (!this.hasGhostPingTarget(message)) return
      this.cacheMessage(this.cachedFrom(message))
    } catch (exception) {
      this.log.error('Ghost-Ping-Konfiguration konnte nicht geladen werden.', exception)
    }
  }

  async onMessageDelete(event: MessageDeleteEvent) {
    if (!event.guildId) return
    const cached = this.removeCachedMessage(event.guildId, event.messageId)
    if (cached) await this.sendGhostPingLog(event.guildId, event.channelId, cached)
  }

  async onMessageBulkDelete(event: MessageBulkDeleteEvent) {
    if (!event.guildId) return
    for (const messageId of event.messageIds) {
      const cached = this.removeCachedMessage(event.guildId, messageId)
      if (cached) await this.sendGhostPingLog(event.guildId, event.channelId, cached)
    }
  }

  private async sendGhostPingLog(guildId: string, sourceChannelId: string, cached: CachedGhostPing) {
    try {
      const settings = await findSettings(guildId)
      if (!settings.enabled || isLogDestination(settings, sourceChannelId)) return
      const target = this.messageChannel(guildId, isBlankId(settings.logChannelId) ? sourceChannelId : settings.logChannelId)
      if (!target) return
      await this.client.sendMessage(target.id, {
        components: [this.logContainer(this.config(), cached)],
        componentsV2: true,
        allowed_mentions: { parse: [] },
      }).catch((err) => this.log.warn('Ghost-Ping-Meldung konnte nicht gesendet werden.', err))
    } catch (exception) {
      this.log.error('Ghost-Ping-Konfiguration konnte nicht geladen werden.', exception)
    }
  }

  private logContainer(config: BotConfig, message: CachedGhostPing) {
    const attachments = message.attachments.length === 0
      ? ''
      : '\n' + config.emojis.markdown('folder') + ' `Anhänge:` ' + inlineValue(message.attachments.join(', '))
    return systemContainer(config, title(config, 'warning', 'Ghost Ping', 'Nachricht gelöscht'),
      `${config.emojis.markdown('folder')} \`Channel:\` ${channelMention(message.channelId)}\n`
      + `${config.emojis.markdown('user')} \`Autor:\` ${inlineValue(message.authorName + ' (' + message.authorId + ')')}\n`
      + `${config.emojis.markdown('ticket')} \`Gepingt:\` ${inlineValue(message.mentionSummary)}\n`
      + `${config.emojis.markdown('document')} \`Gesendet:\` ${discordRelative(message.createdAt)}\n`
      + `${config.emojis.markdown('settings')} \`Message-ID:\` \`${message.messageId}\`\n`
      + '\n'
      + `${config.emojis.markdown('warning')} \`Inhalt:\`\n`
      + `${quoteBlock(message.content)}${attachments}\n`)
  }

  private statusContainer(config: BotConfig, settings: GhostPingSettings) {
    return systemContainer(config, title(config, 'warning', 'Ghost Ping', 'Status'),
      `${config.emojis.markdown('settings')} \`Status:\` \`${settings.enabled ? 'aktiv' : 'inaktiv'}\`\n`
      + `${config.emojis.markdown('folder')} \`Meldungen:\` ${isBlankId(settings.logChannelId) ? '`im betroffenen Channel`' : channelMention(settings.logChannelId)}\n`)
  }

  private hasGhostPingTarget(message: ApiMessage) {
    return mentionsEveryone(message) || mentionedUsers(message).length > 0 || mentionedRoles(this.client, message).length > 0
  }

  private cacheMessage(message: CachedGhostPing) {
    this.messageCache.set(`${message.guildId}:${message.messageId}`, message)
    if (this.messageCache.size > MAX_CACHED_MESSAGES) {
      const firstKey = this.messageCache.keys().next().value
      if (firstKey !== undefined) this.messageCache.delete(firstKey)
    }
  }

  private removeCachedMessage(guildId: string, messageId: string) {
    const key = `${guildId}:${messageId}`
    const cached = this.messageCache.get(key) ?? null
    this.messageCache.delete(key)
    return cached
  }

  private cachedFrom(message: ApiMessage): CachedGhostPing {
    const member = messageMember(this.client, message)
    return {
      guildId: message.guild_id!,
      channelId: message.channel_id,
      messageId: message.id,
      authorId: message.author.id,
      authorName: member ? memberEffectiveName(member) : userEffectiveName(message.author),
      mentionSummary: this.mentionSummary(message),
      content: this.safeContent(message),
      attachments: message.attachments.map((attachment) => attachment.filename),
      createdAt: messageCreatedAt(message),
    }
  }

  private mentionSummary(message: ApiMessage) {
    const mentions: string[] = []
    if (mentionsEveryone(message)) {
      if (message.content.includes('@everyone')) mentions.push('@​everyone')
      if (message.content.includes('@here')) mentions.push('@​here')
    }
    const members = mentionedMembers(this.client, message)
    for (const member of members) mentions.push('@' + memberEffectiveName(member))
    for (const user of mentionedUsers(message)) {
      if (!members.some((member) => member.user.id === user.id)) mentions.push('@' + userEffectiveName(user))
    }
    for (const role of mentionedRoles(this.client, message)) mentions.push('@' + role.name)
    return mentions.length ? mentions.join(', ') : 'unbekannt'
  }

  private safeContent(message: ApiMessage) {
    const guildId = message.guild_id!
    const content = message.content
    const safe = content.replace(CONTENT_TOKEN_PATTERN, (_match, _animated, emojiName, emojiId, userId, roleId, channelId, commandName) => {
      if (emojiId) return ':' + emojiName + ':'
      if (userId) return '@' + this.userDisplayName(message, userId)
      if (roleId) return '@' + (this.client.cache.role(guildId, roleId)?.name ?? roleId)
      if (channelId) {
        const channel = this.client.cache.channel(channelId)
        return '#' + (channel && channel.guild_id === guildId ? channel.name ?? channelId : channelId)
      }
      if (commandName) return '/' + commandName
      return _match
    })
    return safe.replaceAll('@everyone', '@​everyone').replaceAll('@here', '@​here')
  }

  private userDisplayName(message: ApiMessage, userId: string) {
    const member = mentionedMembers(this.client, message).find((item) => item.user.id === userId)
    if (member) return memberEffectiveName(member)
    const user = mentionedUsers(message).find((item) => item.id === userId)
    if (user) return userEffectiveName(user)
    const cached = this.client.cache.member(message.guild_id, userId)
    return cached ? memberEffectiveName(cached) : userId
  }
}
