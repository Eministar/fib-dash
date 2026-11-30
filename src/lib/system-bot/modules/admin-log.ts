import { prisma } from '@/lib/prisma'
import type { BotConfig } from '../config'
import { opt, slash, sub, type SlashCommand } from '../commands'
import type { ChannelUpdateEvent, MemberRemoveEvent, MemberRoleEvent, MessageBulkDeleteEvent, MessageDeleteEvent, RoleUpdateEvent } from '../discord/client'
import type { CachedMember, GuildState } from '../discord/cache'
import { compareRoles } from '../discord/cache'
import { channelTypeName, memberEffectiveName, messageJumpUrl, userTag } from '../discord/entities'
import type { Interaction } from '../discord/interaction'
import { mentionedMembers, mentionedRoles, messageMember } from '../discord/message-utils'
import { Permission, permissionDisplayName, permissionNames, hasBits } from '../discord/permissions'
import type { ApiAuditLogEntry, ApiAuditLog, ApiChannel, ApiMessage, ApiRole, ApiUser } from '../discord/types'
import { ChannelType, isThreadType } from '../discord/types'
import { BotModule } from '../module'
import { error, success, systemContainer, title } from '../ui'
import { channelMention, isBlankId, userMention } from '../util/text'
import { snowflakeTime } from '../util/time-formats'

const MAX_CACHED_MESSAGES = 2_000
const MAX_LOG_VALUE_LENGTH = 900
const AUDIT_LOOKUP_SECONDS = 20
const AUDIT_BATCH_DELAY_MS = 3_000
const AUDIT_BATCH_SIZE = 100
const AUDIT_MIN_SPACING_MS = 5_000
const CONTENT_TOKEN_PATTERN = /<(a?):([A-Za-z0-9_]+):(\d+)>|<@!?(\d+)>|<@&(\d+)>|<#(\d+)>|<\/([^:>]+):(\d+)>/g
const REQUIRED_LOG_PERMISSIONS = [Permission.VIEW_CHANNEL, Permission.MESSAGE_SEND, Permission.MESSAGE_SEND_IN_THREADS, Permission.CREATE_PUBLIC_THREADS, Permission.MANAGE_THREADS, Permission.MESSAGE_HISTORY]
/** Channel-Flag REQUIRE_TAG bei Foren. */
const REQUIRE_TAG = 1 << 4
const DEFAULT_COLOR_RAW = 0x1fffffff

const ActionType = {
  CHANNEL_CREATE: 10, CHANNEL_UPDATE: 11, CHANNEL_DELETE: 12, KICK: 20, MEMBER_ROLE_UPDATE: 25,
  ROLE_CREATE: 30, ROLE_UPDATE: 31, ROLE_DELETE: 32, MESSAGE_DELETE: 72, MESSAGE_BULK_DELETE: 73,
} as const
const ACTION_NAMES: Record<number, string> = Object.fromEntries(Object.entries(ActionType).map(([name, id]) => [id, name]))

type AdminLogType = 'GENERAL' | 'ROLES' | 'MEMBERS' | 'CHANNELS' | 'MESSAGES'
const LOG_TYPES: AdminLogType[] = ['GENERAL', 'ROLES', 'MEMBERS', 'CHANNELS', 'MESSAGES']
const TYPE_INFO: Record<AdminLogType, { threadName: string; label: string; emojiKey: string }> = {
  GENERAL: { threadName: 'allgemein-logs', label: 'Allgemein / Admin', emojiKey: 'developer' },
  ROLES: { threadName: 'rollen-logs', label: 'Rollen', emojiKey: 'shield' },
  MEMBERS: { threadName: 'mitglieder-logs', label: 'Mitglieder', emojiKey: 'user' },
  CHANNELS: { threadName: 'channel-logs', label: 'Channel', emojiKey: 'designer' },
  MESSAGES: { threadName: 'nachrichten-logs', label: 'Nachrichten', emojiKey: 'editor' },
}

type AdminLogSettings = {
  guildId: string
  enabled: boolean
  logChannelId: string
  threads: Record<AdminLogType, string>
}

// ---------------------------------------------------------------- Speicher

async function findSettings(guildId: string): Promise<AdminLogSettings> {
  const row = await prisma.botAdminLogSettings.findUnique({ where: { guildId } })
  return {
    guildId,
    enabled: row?.enabled ?? false,
    logChannelId: row?.logChannelId ?? '',
    threads: {
      GENERAL: row?.generalThreadId ?? '',
      ROLES: row?.roleThreadId ?? '',
      MEMBERS: row?.memberThreadId ?? '',
      CHANNELS: row?.channelThreadId ?? '',
      MESSAGES: row?.messageThreadId ?? '',
    },
  }
}

async function saveSettings(settings: AdminLogSettings) {
  const data = {
    enabled: settings.enabled,
    logChannelId: settings.logChannelId || null,
    generalThreadId: settings.threads.GENERAL || null,
    roleThreadId: settings.threads.ROLES || null,
    memberThreadId: settings.threads.MEMBERS || null,
    channelThreadId: settings.threads.CHANNELS || null,
    messageThreadId: settings.threads.MESSAGES || null,
    updatedAt: new Date(),
  }
  await prisma.botAdminLogSettings.upsert({ where: { guildId: settings.guildId }, create: { guildId: settings.guildId, ...data }, update: data })
}

// ---------------------------------------------------------------- Formatierung

function truncate(value: string | null | undefined) {
  if (value === null || value === undefined) return ''
  return value.length <= MAX_LOG_VALUE_LENGTH ? value : value.substring(0, MAX_LOG_VALUE_LENGTH - 3) + '...'
}

function cleanInline(value: string | null | undefined) {
  return (value ?? '').replaceAll('`', "'").replaceAll('\r\n', ' ').replaceAll('\r', ' ').replaceAll('\n', ' ')
}

function inlineValue(value: unknown) {
  if (value === null || value === undefined) return '`leer`'
  return '`' + cleanInline(truncate(String(value))) + '`'
}

function quoteBlock(value: string | null | undefined) {
  const cleanValue = truncate(!value || !value.trim() ? 'kein Inhalt' : value.trim())
  return '> ' + cleanValue.replaceAll('\n', '\n> ')
}

/** Java OffsetDateTime#toString in UTC (z. B. `2024-05-01T12:30:15.123Z`). */
function javaInstantString(date: Date) {
  const pad = (n: number, l = 2) => String(n).padStart(l, '0')
  let text = `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}T${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`
  const seconds = date.getUTCSeconds()
  const millis = date.getUTCMilliseconds()
  if (seconds || millis) text += ':' + pad(seconds)
  if (millis) text += '.' + pad(millis, 3)
  return text + 'Z'
}

const roleLine = (role: ApiRole) => `<@&${role.id}> (\`${role.id}\`)`
const userLine = (user: ApiUser | null | undefined) => user ? `${userMention(user.id)} \`${cleanInline(userTag(user))}\` (\`${user.id}\`)` : '`unbekannt`'
const memberLine = (member: CachedMember | null | undefined) => member ? userLine(member.user) : '`unbekannt`'
const channelLine = (channel: ApiChannel) => `<#${channel.id}> \`${cleanInline(channel.name ?? '')}\` (\`${channel.id}\`)`

function permissionsLine(bits: string | bigint) {
  const names = permissionNames(BigInt(bits))
  if (!names.length) return '`keine`'
  return '`' + cleanInline(truncate(names.map(permissionDisplayName).join(', '))) + '`'
}

function roleColor(role: ApiRole) {
  return role.color ? '#' + (role.color & 0xffffff).toString(16).toUpperCase().padStart(6, '0') : 'Standard'
}

const IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'tiff', 'svg', 'apng']
const VIDEO_EXTENSIONS = ['webm', 'flv', 'vob', 'avi', 'mov', 'wmv', 'amv', 'mp4', 'mpg', 'mpeg', 'gifv']
const extension = (fileName: string) => fileName.includes('.') ? fileName.substring(fileName.lastIndexOf('.') + 1).toLowerCase() : ''

function attachmentSummary(message: ApiMessage) {
  if (!message.attachments.length) return '`keine`'
  const parts = message.attachments.map((attachment) => {
    const ext = extension(attachment.filename)
    const type = IMAGE_EXTENSIONS.includes(ext) ? 'Bild' : VIDEO_EXTENSIONS.includes(ext) ? 'Video' : 'Datei'
    return `${type}: ${attachment.filename} (${attachment.content_type ?? 'unbekannter Typ'}, ${Math.max(1, Math.floor(attachment.size / 1024))} KB) ${attachment.url}`
  })
  return '`' + cleanInline(truncate(parts.join(' | '))) + '`'
}

function embedSummary(message: ApiMessage) {
  if (!message.embeds.length) return '`keine`'
  const parts = message.embeds.map((embed, index) => {
    const items: string[] = []
    if (embed.title?.trim()) items.push('Titel: ' + embed.title)
    if (embed.description?.trim()) items.push('Text: ' + embed.description)
    if (embed.fields?.length) items.push('Felder: ' + embed.fields.map((field) => field.name + '=' + field.value).join(', '))
    if (embed.author?.name) items.push('Autor: ' + embed.author.name)
    if (embed.image) items.push('Bild: ' + embed.image.url)
    if (embed.thumbnail) items.push('Thumbnail: ' + embed.thumbnail.url)
    if (embed.url) items.push('URL: ' + embed.url)
    return `Embed ${index + 1}: ${items.length ? items.join(', ') : 'ohne sichtbaren Text'}`
  })
  return '`' + cleanInline(truncate(parts.join(' | '))) + '`'
}

function stickerSummary(message: ApiMessage) {
  if (!message.sticker_items?.length) return '`keine`'
  return '`' + cleanInline(truncate(message.sticker_items.map((sticker) => `${sticker.name} (${sticker.id})`).join(', '))) + '`'
}

// ---------------------------------------------------------------- Modul

type CachedMessage = {
  guildId: string
  channelId: string
  messageId: string
  authorId: string
  authorTag: string
  authorRoles: string
  rawContent: string
  safeContent: string
  mentions: string
  attachments: string
  embeds: string
  stickers: string
  jumpUrl: string
}

const cachedAuthorLine = (message: CachedMessage) => `${userMention(message.authorId)} \`${cleanInline(message.authorTag)}\` (\`${message.authorId}\`)`

export class AdminLogModule extends BotModule {
  private readonly messageCache = new Map<string, CachedMessage>()
  private readonly pendingAuditLookups = new Map<string, Promise<ApiAuditLog>>()
  private readonly nextAuditLookupAt = new Map<string, number>()

  static commandData(): SlashCommand {
    return slash('admin', '🛡️ Admin-System verwalten', [
      sub('logs-setup', 'Log-Channel setzen und Threads oder Forum-Posts pro Log-Art erstellen', [
        opt.channel('channel', 'Text-, News- oder Forum-Channel, in dem die Log-Threads liegen', true, { channel_types: [ChannelType.GUILD_TEXT, ChannelType.GUILD_ANNOUNCEMENT, ChannelType.GUILD_FORUM] }),
        opt.boolean('enabled', 'Admin-Logs aktivieren oder deaktivieren', false),
        opt.boolean('create-threads', 'Fehlende Threads oder Forum-Posts direkt erstellen', false),
      ]),
      sub('logs-status', 'Aktuelle Admin-Log-Konfiguration anzeigen'),
      sub('logs-threads', 'Fehlende Log-Threads oder Forum-Posts neu erstellen oder reparieren'),
    ])
  }

  // ------------------------------------------------------------- Commands

  async onSlashCommand(interaction: Interaction) {
    if (interaction.name !== 'admin') return
    if (!(await this.ensureManager(interaction))) return
    const config = this.config()
    try {
      switch (interaction.subcommandName) {
        case 'logs-setup': await this.setupLogs(interaction); break
        case 'logs-status':
          await this.reply(interaction, this.statusContainer(config, await findSettings(interaction.guildId!)))
          this.sendAdminCommandLog(interaction)
          break
        case 'logs-threads': await this.repairThreads(interaction); break
      }
    } catch (exception) {
      this.log.error('Admin-Command konnte nicht verarbeitet werden.', exception)
      await this.reply(interaction, error(config, 'Unerwarteter Fehler beim Ausführen des Commands.'))
    }
  }

  private async setupLogs(interaction: Interaction) {
    const config = this.config()
    const guild = interaction.guild!
    const channel = this.client.cache.channel(interaction.getOption('channel')?.getAsChannel().id)
    if (!channel || ![ChannelType.GUILD_TEXT, ChannelType.GUILD_ANNOUNCEMENT, ChannelType.GUILD_FORUM, ChannelType.GUILD_MEDIA].includes(channel.type as 0)) {
      throw new Error('Option ist kein Thread- oder Forum-fähiger Channel.')
    }
    const self = this.client.selfMember(guild.id)
    if (!self || !hasBits(this.client.memberChannelPermissions(self, channel), ...REQUIRED_LOG_PERMISSIONS)) {
      await this.reply(interaction, error(config, 'Dem Bot fehlen im Log-Channel Rechte für Nachrichten, öffentliche Threads oder Forum-Posts.'))
      return
    }
    if (this.isForum(channel) && this.tagRequired(channel) && !channel.available_tags?.length) {
      await this.reply(interaction, error(config, 'Der Forum-Channel verlangt Tags, hat aber keinen verfügbaren Tag. Lege im Forum mindestens einen Tag an oder deaktiviere die Tag-Pflicht.'))
      return
    }
    const enabledOption = interaction.getOption('enabled')
    const settings: AdminLogSettings = { ...(await findSettings(guild.id)), logChannelId: channel.id, enabled: !enabledOption || enabledOption.getAsBoolean() }
    const createThreadsOption = interaction.getOption('create-threads')
    if (createThreadsOption && !createThreadsOption.getAsBoolean()) {
      await saveSettings(settings)
      await this.reply(interaction, this.setupContainer(config, settings))
      this.sendAdminCommandLog(interaction)
      return
    }
    await interaction.deferReply(true)
    const hook = interaction.getHook()
    let updated: AdminLogSettings
    try {
      updated = await this.ensureThreads(guild, settings)
    } catch (err) {
      this.log.error('Admin-Log-Threads konnten nicht erstellt werden.', err)
      await hook.sendMessage({ components: [error(config, 'Die Log-Threads konnten nicht erstellt werden.')], componentsV2: true }, true)
      return
    }
    try {
      await saveSettings(updated)
      await hook.sendMessage({ components: [this.setupContainer(config, updated)], componentsV2: true }, true)
      this.sendAdminCommandLog(interaction)
    } catch (exception) {
      this.log.error('Admin-Log-Konfiguration konnte nicht gespeichert werden.', exception)
      await hook.sendMessage({ components: [error(config, 'Die Log-Konfiguration konnte nicht gespeichert werden.')], componentsV2: true }, true)
    }
  }

  private async repairThreads(interaction: Interaction) {
    const config = this.config()
    const guild = interaction.guild!
    const settings = await findSettings(guild.id)
    if (isBlankId(settings.logChannelId)) {
      await this.reply(interaction, error(config, 'Es ist kein Log-Channel gesetzt. Nutze zuerst `/admin logs-setup`.'))
      return
    }
    await interaction.deferReply(true)
    const hook = interaction.getHook()
    let updated: AdminLogSettings
    try {
      updated = await this.ensureThreads(guild, settings)
    } catch (err) {
      this.log.error('Admin-Log-Threads konnten nicht repariert werden.', err)
      await hook.sendMessage({ components: [error(config, 'Die Log-Threads konnten nicht repariert werden.')], componentsV2: true }, true)
      return
    }
    try {
      await saveSettings(updated)
      await hook.sendMessage({ components: [success(config, config.emojis.markdown('settings') + ' • Log-Threads wurden geprüft und gespeichert.')], componentsV2: true }, true)
      this.sendAdminCommandLog(interaction)
    } catch (exception) {
      this.log.error('Admin-Log-Threads konnten nicht gespeichert werden.', exception)
      await hook.sendMessage({ components: [error(config, 'Die Log-Threads konnten nicht gespeichert werden.')], componentsV2: true }, true)
    }
  }

  private sendAdminCommandLog(interaction: Interaction) {
    const emojis = this.config().emojis
    void this.sendLog(interaction.guild!, 'GENERAL', 'Admin-Command ausgeführt',
      `${emojis.markdown('settings')} \`Command:\` \`/${interaction.name} ${interaction.subcommandName}\`\n`
      + `${emojis.markdown('user')} \`Ausgeführt von:\` ${memberLine(interaction.member)}\n`)
  }

  // ------------------------------------------------------------- Threads

  private isForum(channel: ApiChannel) {
    return channel.type === ChannelType.GUILD_FORUM || channel.type === ChannelType.GUILD_MEDIA
  }

  private tagRequired(channel: ApiChannel) {
    return ((channel.flags ?? 0) & REQUIRE_TAG) !== 0
  }

  private logContainer(guild: GuildState, channelId: string) {
    const channel = guild.channels.get(channelId)
    if (!channel) return null
    return [ChannelType.GUILD_TEXT, ChannelType.GUILD_ANNOUNCEMENT, ChannelType.GUILD_FORUM, ChannelType.GUILD_MEDIA].includes(channel.type as 0) ? channel : null
  }

  private existingThread(guild: GuildState, container: ApiChannel, threadId: string, threadName: string) {
    if (!isBlankId(threadId)) {
      const thread = guild.channels.get(threadId)
      if (thread && isThreadType(thread.type)) return thread
    }
    return [...guild.channels.values()].find((thread) => isThreadType(thread.type) && thread.parent_id === container.id && (thread.name ?? '').toLowerCase() === threadName.toLowerCase()) ?? null
  }

  private async activateThread(thread: ApiChannel) {
    if (thread.thread_metadata?.archived) {
      const updated = await this.client.modifyChannel(thread.id, { archived: false })
      this.client.cache.upsertChannel(updated)
      return updated
    }
    return thread
  }

  private async ensureThread(guild: GuildState, container: ApiChannel, settings: AdminLogSettings, type: AdminLogType) {
    const info = TYPE_INFO[type]
    const existing = this.existingThread(guild, container, settings.threads[type], info.threadName)
    if (existing) return this.activateThread(existing)
    if (this.isForum(container)) {
      if (this.tagRequired(container) && !container.available_tags?.length) throw new Error('Forum-Channel verlangt Tags, hat aber keinen verfügbaren Tag.')
      const config = this.config()
      const extra: Record<string, unknown> = { auto_archive_duration: 10080 }
      if (this.tagRequired(container) && container.available_tags?.length) extra.applied_tags = [container.available_tags[0].id]
      const post = await this.client.createForumPost(container.id, info.threadName, {
        componentsV2: true,
        components: [systemContainer(config, title(config, info.emojiKey, info.label, 'Admin-Logs'), 'Dieser Forum-Post sammelt automatisch alle Logs dieser Kategorie.')],
      }, extra)
      this.client.cache.upsertChannel({ ...post, guild_id: guild.id })
      return this.activateThread(post)
    }
    const thread = await this.client.createThread(container.id, { name: info.threadName, type: ChannelType.PUBLIC_THREAD, auto_archive_duration: 10080 })
    this.client.cache.upsertChannel({ ...thread, guild_id: guild.id })
    return this.activateThread(thread)
  }

  private async ensureThreads(guild: GuildState, settings: AdminLogSettings) {
    const container = this.logContainer(guild, settings.logChannelId)
    if (!container) throw new Error('Log-Channel wurde nicht gefunden.')
    let current = settings
    for (const type of LOG_TYPES) {
      const thread = await this.ensureThread(guild, container, current, type)
      current = { ...current, threads: { ...current.threads, [type]: thread.id } }
    }
    return current
  }

  private resolveThread(guild: GuildState, settings: AdminLogSettings, type: AdminLogType) {
    const container = this.logContainer(guild, settings.logChannelId)
    return container ? this.existingThread(guild, container, settings.threads[type], TYPE_INFO[type].threadName) : null
  }

  private async sendToThread(thread: ApiChannel, type: AdminLogType, heading: string, body: string) {
    const config = this.config()
    if (thread.thread_metadata?.archived) {
      try {
        await this.activateThread(thread)
      } catch (err) {
        this.log.warn('Admin-Log-Thread konnte nicht geöffnet werden.', err)
        return
      }
    }
    await this.client.sendMessage(thread.id, {
      componentsV2: true,
      allowed_mentions: { parse: [] },
      components: [systemContainer(config, title(config, TYPE_INFO[type].emojiKey, heading, TYPE_INFO[type].label), body)],
    }).catch((err) => this.log.warn(`Admin-Log konnte nicht in Thread ${thread.id} gesendet werden.`, err))
  }

  private async sendLog(guild: GuildState, type: AdminLogType, heading: string, body: string) {
    try {
      const settings = await findSettings(guild.id)
      if (!settings.enabled || isBlankId(settings.logChannelId)) return
      const thread = this.resolveThread(guild, settings, type)
      if (thread) {
        await this.sendToThread(thread, type, heading, body)
        return
      }
      try {
        const updated = await this.ensureThreads(guild, settings)
        await saveSettings(updated).catch((exception) => this.log.error('Admin-Log-Threads konnten nicht gespeichert werden.', exception))
        const created = this.resolveThread(guild, updated, type)
        if (created) await this.sendToThread(created, type, heading, body)
      } catch (err) {
        this.log.error('Admin-Log konnte nicht gesendet werden.', err)
      }
    } catch (exception) {
      this.log.error('Admin-Log-Konfiguration konnte nicht geladen werden.', exception)
    }
  }

  // ------------------------------------------------------------- Audit-Log

  private async sendLogWithAudit(guild: GuildState, type: AdminLogType, heading: string, body: string, actionType: number, targetId: string | null, channelId: string | null) {
    const self = this.client.selfMember(guild.id)
    if (!self || !this.client.hasPermission(self, Permission.VIEW_AUDIT_LOGS)) {
      await this.sendLog(guild, type, heading, body + '\n' + this.auditUnavailable('Bot braucht `Audit-Log anzeigen`, um den Ausführenden zu ermitteln.'))
      return
    }
    const settings = await findSettings(guild.id).catch(() => null)
    if (!settings || !settings.enabled || isBlankId(settings.logChannelId)) return
    if (actionType === ActionType.MESSAGE_DELETE && isBlankId(targetId)) {
      await this.sendLog(guild, type, heading, body + '\n' + this.auditUnavailable('Nachricht war nicht im Cache, der Ausführende lässt sich nicht zuordnen.'))
      return
    }
    try {
      const log = await this.auditEntries(guild.id)
      await this.sendLog(guild, type, heading, body + '\n' + this.auditBlock(this.findAuditEntry(log, actionType, targetId, channelId), log))
    } catch (err) {
      this.log.warn(`Audit-Log konnte für ${ACTION_NAMES[actionType]} nicht abgefragt werden.`, err)
      await this.sendLog(guild, type, heading, body + '\n' + this.auditUnavailable('Audit-Log konnte nicht abgefragt werden.'))
    }
  }

  /** Alle Events eines Zeitfensters teilen sich eine Audit-Log-Abfrage (Discord drosselt stark). */
  private auditEntries(guildId: string) {
    const pending = this.pendingAuditLookups.get(guildId)
    if (pending) return pending
    const now = Date.now()
    const delay = Math.max(AUDIT_BATCH_DELAY_MS, (this.nextAuditLookupAt.get(guildId) ?? 0) - now)
    this.nextAuditLookupAt.set(guildId, now + delay + AUDIT_MIN_SPACING_MS)
    const batch = new Promise<ApiAuditLog>((resolve, reject) => {
      setTimeout(() => {
        this.pendingAuditLookups.delete(guildId)
        this.client.auditLog(guildId, { limit: AUDIT_BATCH_SIZE }).then(resolve, reject)
      }, delay)
    })
    this.pendingAuditLookups.set(guildId, batch)
    return batch
  }

  private findAuditEntry(log: ApiAuditLog, actionType: number, targetId: string | null, channelId: string | null) {
    const minimumTime = Date.now() - AUDIT_LOOKUP_SECONDS * 1000
    return log.audit_log_entries.find((entry) => entry.action_type === actionType
      && snowflakeTime(entry.id).getTime() >= minimumTime
      && (isBlankId(targetId) || entry.target_id === targetId)
      && (isBlankId(channelId) || !entry.options?.channel_id || entry.options.channel_id === channelId || String(entry.options.channel_id).includes(channelId!))) ?? null
  }

  private auditBlock(entry: ApiAuditLogEntry | null, log: ApiAuditLog) {
    if (!entry) return this.auditUnavailable('Kein passender Audit-Log-Eintrag in den letzten ' + AUDIT_LOOKUP_SECONDS + ' Sekunden gefunden.')
    const emojis = this.config().emojis
    const user = log.users.find((candidate) => candidate.id === entry.user_id) ?? this.client.cache.user(entry.user_id ?? '')
    const reason = entry.reason
    const reasonText = !reason || !reason.trim() ? '*kein Grund angegeben*' : '`' + cleanInline(truncate(reason)) + '`'
    return `${emojis.markdown('user')} \`Ausgeführt von:\` ${user ? userLine(user) : userMention(entry.user_id) + ' (`' + entry.user_id + '`)'}\n`
      + `${emojis.markdown('settings')} \`Audit-Aktion:\` \`${ACTION_NAMES[entry.action_type] ?? 'UNKNOWN'}\`\n`
      + `${emojis.markdown('document')} \`Audit-ID:\` \`${entry.id}\`\n`
      + `${emojis.markdown('document')} \`Zeit:\` <t:${Math.floor(snowflakeTime(entry.id).getTime() / 1000)}:F>\n`
      + `${emojis.markdown('warning')} \`Grund:\` ${reasonText}\n`
  }

  private auditUnavailable(reason: string) {
    const emojis = this.config().emojis
    return `${emojis.markdown('user')} \`Ausgeführt von:\` \`nicht ermittelbar\`\n${emojis.markdown('warning')} \`Hinweis:\` \`${cleanInline(reason)}\`\n`
  }

  // ------------------------------------------------------------- Rollen

  private memberRoleList(member: CachedMember) {
    return this.client.cache.memberRoles(member)
  }

  private memberRoles(member: CachedMember | null | undefined) {
    if (!member) return '`keine`'
    const roles = this.memberRoleList(member)
    return roles.length ? truncate(roles.map(roleLine).join(', ')) : '`keine`'
  }

  private memberRolesBlock(member: CachedMember) {
    const roles = this.memberRoleList(member)
    if (!roles.length) return '> `keine`'
    let builder = roles.slice(0, 15).map((role) => '> ' + roleLine(role)).join('\n')
    if (roles.length > 15) builder += '\n> `… +' + (roles.length - 15) + ' weitere`'
    return builder
  }

  private roleChange(event: MemberRoleEvent, heading: string, labelText: string, remainingLabel: string) {
    const guild = this.client.cache.guild(event.guildId)
    if (!guild) return
    const emojis = this.config().emojis
    const roles = [...event.roles].sort(compareRoles)
    void this.sendLogWithAudit(guild, 'ROLES', heading,
      `${emojis.markdown('user')} \`Mitglied:\` ${memberLine(event.member)}\n`
      + `${emojis.markdown('shield')} \`${labelText}:\` ${roles.length ? roles.map(roleLine).join(', ') : '`keine`'}\n`
      + `${emojis.markdown('document')} \`${remainingLabel}\` \`(${this.memberRoleList(event.member).length})\`\n`
      + `${this.memberRolesBlock(event.member)}\n`,
      ActionType.MEMBER_ROLE_UPDATE, event.member.user.id, null)
  }

  onGuildMemberRoleAdd(event: MemberRoleEvent) {
    this.roleChange(event, 'Rolle hinzugefügt', 'Hinzugefügt', 'Aktuelle Rollen')
  }

  onGuildMemberRoleRemove(event: MemberRoleEvent) {
    this.roleChange(event, 'Rolle entfernt', 'Entfernt', 'Verbleibende Rollen')
  }

  /** JDA: Role#getPosition – Rang unterhalb der höchsten Rolle, @everyone = -1. */
  private rolePosition(guildId: string, role: ApiRole) {
    if (role.id === guildId) return -1
    const sorted = this.client.cache.sortedRoles(guildId)
    const index = sorted.findIndex((item) => item.id === role.id)
    return index < 0 ? role.position : sorted.length - 1 - index
  }

  private roleBody(guildId: string, role: ApiRole) {
    const emojis = this.config().emojis
    const flags: string[] = []
    if (role.hoist) flags.push('separat angezeigt')
    if (role.mentionable) flags.push('erwähnbar')
    if (role.managed) flags.push('verwaltet')
    if (role.id === guildId) flags.push('@everyone')
    return `${emojis.markdown('shield')} \`Rolle:\` ${roleLine(role)}\n`
      + `${emojis.markdown('document')} \`ID:\` \`${role.id}\`\n`
      + `${emojis.markdown('settings')} \`Position:\` \`${this.rolePosition(guildId, role)}\`\n`
      + `${emojis.markdown('settings')} \`Farbe:\` \`${roleColor(role)}\`\n`
      + `${emojis.markdown('settings')} \`Eigenschaften:\` ${flags.length ? '`' + cleanInline(flags.join(', ')) + '`' : '`keine`'}\n`
      + `${emojis.markdown('document')} \`Rechte:\` ${permissionsLine(role.permissions)}\n`
  }

  onRoleCreate(guildId: string, role: ApiRole) {
    const guild = this.client.cache.guild(guildId)
    if (guild) void this.sendLogWithAudit(guild, 'ROLES', 'Rolle erstellt', this.roleBody(guildId, role), ActionType.ROLE_CREATE, role.id, null)
  }

  onRoleDelete(guildId: string, role: ApiRole) {
    const guild = this.client.cache.guild(guildId)
    if (guild) void this.sendLogWithAudit(guild, 'ROLES', 'Rolle gelöscht', this.roleBody(guildId, role), ActionType.ROLE_DELETE, role.id, null)
  }

  /** JDA feuert pro geändertem Feld ein eigenes Update-Event – genauso hier. */
  onRoleUpdate(event: RoleUpdateEvent) {
    const guild = this.client.cache.guild(event.guildId)
    const before = event.before
    if (!guild || !before) return
    const after = event.after
    const permissionSet = (bits: string) => '[' + permissionNames(BigInt(bits)).join(', ') + ']'
    const colorRaw = (role: ApiRole) => role.color ? role.color : DEFAULT_COLOR_RAW
    const changes: [string, unknown, unknown][] = []
    if (before.name !== after.name) changes.push(['name', before.name, after.name])
    if (colorRaw(before) !== colorRaw(after)) changes.push(['color', colorRaw(before), colorRaw(after)])
    if (before.hoist !== after.hoist) changes.push(['hoist', before.hoist, after.hoist])
    if (before.mentionable !== after.mentionable) changes.push(['mentionable', before.mentionable, after.mentionable])
    if (before.permissions !== after.permissions) changes.push(['permission', permissionSet(before.permissions), permissionSet(after.permissions)])
    if (before.position !== after.position) changes.push(['position', before.position, after.position])
    if ((before.icon ?? null) !== (after.icon ?? null) || (before.unicode_emoji ?? null) !== (after.unicode_emoji ?? null)) changes.push(['icon', before.icon ?? before.unicode_emoji ?? null, after.icon ?? after.unicode_emoji ?? null])
    const emojis = this.config().emojis
    for (const [field, oldValue, newValue] of changes) {
      void this.sendLogWithAudit(guild, 'ROLES', 'Rolle bearbeitet',
        `${emojis.markdown('shield')} \`Rolle:\` ${roleLine(after)}\n`
        + `${emojis.markdown('settings')} \`Feld:\` \`${field}\`\n`
        + `${emojis.markdown('down')} \`Alt:\` ${inlineValue(oldValue)}\n`
        + `${emojis.markdown('up')} \`Neu:\` ${inlineValue(newValue)}\n`
        + `${emojis.markdown('document')} \`Aktuelle Rechte:\` ${permissionsLine(after.permissions)}\n`,
        ActionType.ROLE_UPDATE, after.id, null)
    }
  }

  // ------------------------------------------------------------- Mitglieder

  onGuildMemberJoin(member: CachedMember) {
    const guild = this.client.cache.guild(member.guildId)
    if (!guild) return
    const emojis = this.config().emojis
    void this.sendLog(guild, 'MEMBERS', 'Mitglied beigetreten',
      `${emojis.markdown('user')} \`Mitglied:\` ${memberLine(member)}\n`
      + `${emojis.markdown('document')} \`Account erstellt:\` \`${javaInstantString(snowflakeTime(member.user.id))}\`\n`
      + `${emojis.markdown('up')} \`Server beigetreten:\` \`${member.joined_at ? javaInstantString(new Date(member.joined_at)) : 'unbekannt'}\`\n`
      + `${emojis.markdown('shield')} \`Rollen:\` ${this.memberRoles(member)}\n`)
  }

  onGuildMemberRemove(event: MemberRemoveEvent) {
    const guild = this.client.cache.guild(event.guildId)
    if (!guild) return
    const emojis = this.config().emojis
    void this.sendLogWithAudit(guild, 'MEMBERS', 'Mitglied verlassen',
      `${emojis.markdown('user')} \`Mitglied:\` ${event.member ? memberLine(event.member) : userLine(event.user)}\n`
      + `${emojis.markdown('shield')} \`Rollen beim Verlassen:\` ${event.member ? this.memberRoles(event.member) : '`nicht im Cache`'}\n`
      + `${emojis.markdown('document')} \`Account erstellt:\` \`${javaInstantString(snowflakeTime(event.user.id))}\`\n`,
      ActionType.KICK, event.user.id, null)
  }

  // ------------------------------------------------------------- Channels

  private channelDetails(channel: ApiChannel) {
    const guild = this.client.cache.guildOfChannel(channel.id) ?? this.client.cache.guild(channel.guild_id)
    const details = ['Name: ' + (channel.name ?? ''), 'Typ: ' + channelTypeName(channel.type)]
    if (channel.type !== ChannelType.GUILD_CATEGORY) {
      const parent = channel.parent_id ? guild?.channels.get(channel.parent_id) : null
      details.push('Kategorie: ' + (parent ? parent.name : 'keine'))
      details.push('Position: ' + (channel.position ?? 0))
      const synced = !parent || JSON.stringify([...(parent.permission_overwrites ?? [])].sort((a, b) => a.id.localeCompare(b.id)))
        === JSON.stringify([...(channel.permission_overwrites ?? [])].sort((a, b) => a.id.localeCompare(b.id)))
      details.push('Sync: ' + (synced ? 'ja' : 'nein'))
    }
    if ((channel.type === ChannelType.GUILD_TEXT || channel.type === ChannelType.GUILD_ANNOUNCEMENT) && channel.topic?.trim()) details.push('Topic: ' + channel.topic)
    if (channel.rate_limit_per_user !== undefined && channel.type !== ChannelType.GUILD_CATEGORY && channel.type !== ChannelType.GUILD_ANNOUNCEMENT) details.push('Slowmode: ' + channel.rate_limit_per_user + 's')
    details.push('Overrides: ' + (channel.permission_overwrites?.length ?? 0))
    return '`' + cleanInline(truncate(details.join(' | '))) + '`'
  }

  private channelBody(channel: ApiChannel) {
    const emojis = this.config().emojis
    return `${emojis.markdown('folder')} \`Channel:\` ${channelLine(channel)}\n`
      + `${emojis.markdown('settings')} \`Typ:\` \`${channelTypeName(channel.type)}\`\n`
      + `${emojis.markdown('document')} \`ID:\` \`${channel.id}\`\n`
      + `${emojis.markdown('document')} \`Details:\` ${this.channelDetails(channel)}\n`
  }

  onChannelCreate(channel: ApiChannel) {
    if (isThreadType(channel.type)) return
    const guild = this.client.cache.guild(channel.guild_id)
    if (guild) void this.sendLogWithAudit(guild, 'CHANNELS', 'Channel erstellt', this.channelBody(channel), ActionType.CHANNEL_CREATE, channel.id, null)
  }

  onChannelDelete(channel: ApiChannel) {
    if (isThreadType(channel.type)) return
    const guild = this.client.cache.guild(channel.guild_id)
    if (guild) void this.sendLogWithAudit(guild, 'CHANNELS', 'Channel gelöscht', this.channelBody(channel), ActionType.CHANNEL_DELETE, channel.id, null)
  }

  onChannelUpdate(event: ChannelUpdateEvent) {
    const after = event.after
    const before = event.before
    if (!before || isThreadType(after.type)) return
    const guild = this.client.cache.guild(event.guildId ?? after.guild_id)
    if (!guild) return
    const categoryString = (id: string | null | undefined) => {
      if (!id) return null
      const category = guild.channels.get(id)
      return category ? `Category:${category.name}(id=${id})` : `Category(id=${id})`
    }
    const changes: [string, unknown, unknown][] = []
    if (before.name !== after.name) changes.push(['name', before.name, after.name])
    if ((before.topic ?? null) !== (after.topic ?? null)) changes.push(['topic', before.topic ?? null, after.topic ?? null])
    if ((before.rate_limit_per_user ?? 0) !== (after.rate_limit_per_user ?? 0)) changes.push(['slowmode', before.rate_limit_per_user ?? 0, after.rate_limit_per_user ?? 0])
    if (!!before.nsfw !== !!after.nsfw) changes.push(['nsfw', !!before.nsfw, !!after.nsfw])
    if ((before.parent_id ?? null) !== (after.parent_id ?? null)) changes.push(['parent', categoryString(before.parent_id), categoryString(after.parent_id)])
    if ((before.position ?? 0) !== (after.position ?? 0)) changes.push(['position', before.position ?? 0, after.position ?? 0])
    if ((before.bitrate ?? 0) !== (after.bitrate ?? 0)) changes.push(['bitrate', before.bitrate ?? 0, after.bitrate ?? 0])
    if ((before.user_limit ?? 0) !== (after.user_limit ?? 0)) changes.push(['userlimit', before.user_limit ?? 0, after.user_limit ?? 0])
    if ((before.default_auto_archive_duration ?? null) !== (after.default_auto_archive_duration ?? null)) changes.push(['default_auto_archive_duration', before.default_auto_archive_duration ?? null, after.default_auto_archive_duration ?? null])
    if ((before.flags ?? 0) !== (after.flags ?? 0)) changes.push(['flags', before.flags ?? 0, after.flags ?? 0])
    const emojis = this.config().emojis
    for (const [field, oldValue, newValue] of changes) {
      void this.sendLogWithAudit(guild, 'CHANNELS', 'Channel bearbeitet',
        `${emojis.markdown('folder')} \`Channel:\` ${channelLine(after)}\n`
        + `${emojis.markdown('settings')} \`Feld:\` \`${field}\`\n`
        + `${emojis.markdown('down')} \`Alt:\` ${inlineValue(oldValue)}\n`
        + `${emojis.markdown('up')} \`Neu:\` ${inlineValue(newValue)}\n`
        + `${emojis.markdown('document')} \`Details:\` ${this.channelDetails(after)}\n`,
        ActionType.CHANNEL_UPDATE, after.id, null)
    }
  }

  // ------------------------------------------------------------- Nachrichten

  private async isLogDestination(guildId: string, channelId: string) {
    try {
      const settings = await findSettings(guildId)
      return channelId === settings.logChannelId || LOG_TYPES.some((type) => settings.threads[type] === channelId)
    } catch (exception) {
      this.log.error('Admin-Log-Ziel konnte nicht geprüft werden.', exception)
      return false
    }
  }

  private safeContent(guildId: string, rawContent: string | null | undefined) {
    if (!rawContent || !rawContent.trim()) return 'kein Inhalt'
    const guild = this.client.cache.guild(guildId)
    return rawContent.replace(CONTENT_TOKEN_PATTERN, (match, _a, emojiName, _emojiId, userId, roleId, channelId, commandName) => {
      if (emojiName) return ':' + emojiName + ':'
      if (userId) {
        const member = guild?.members.get(userId)
        if (member) return '@' + memberEffectiveName(member) + ' (`' + userId + '`)'
        const user = this.client.cache.user(userId)
        return user ? '@' + user.username + ' (`' + userId + '`)' : '@unbekannt (`' + userId + '`)'
      }
      if (roleId) {
        const role = guild?.roles.get(roleId)
        return role ? '@' + role.name + ' (`' + roleId + '`)' : '@unbekannte Rolle (`' + roleId + '`)'
      }
      if (channelId) {
        const channel = guild?.channels.get(channelId)
        return channel ? '#' + channel.name + ' (`' + channelId + '`)' : '#unbekannter-channel (`' + channelId + '`)'
      }
      if (commandName) return '/' + commandName
      return match
    }).replaceAll('@everyone', '@​everyone').replaceAll('@here', '@​here')
  }

  private mentionSummary(message: ApiMessage) {
    const mentions: string[] = []
    if (message.mention_everyone) mentions.push('@​everyone/@​here')
    for (const member of mentionedMembers(this.client, message)) mentions.push('User: @' + memberEffectiveName(member) + ' (' + member.user.id + ')')
    for (const role of mentionedRoles(this.client, message)) mentions.push('Rolle: @' + role.name + ' (' + role.id + ')')
    const guild = this.client.cache.guild(message.guild_id)
    const seenChannels = new Set<string>()
    for (const match of message.content.matchAll(/<#(\d+)>/g)) {
      const channel = guild?.channels.get(match[1])
      if (channel && !seenChannels.has(channel.id)) {
        seenChannels.add(channel.id)
        mentions.push('Channel: #' + channel.name + ' (' + channel.id + ')')
      }
    }
    for (const match of message.content.matchAll(/<a?:([A-Za-z0-9_]+):(\d+)>/g)) mentions.push('Emoji: :' + match[1] + ': (' + match[2] + ')')
    for (const match of message.content.matchAll(/<\/([^:>]+):(\d+)>/g)) mentions.push('Command: /' + match[1])
    return mentions.length ? '`' + cleanInline(truncate(mentions.join(', '))) + '`' : '`keine`'
  }

  private cachedFrom(message: ApiMessage): CachedMessage {
    const member = messageMember(this.client, message)
    return {
      guildId: message.guild_id!,
      channelId: message.channel_id,
      messageId: message.id,
      authorId: message.author.id,
      authorTag: userTag(message.author),
      authorRoles: member ? this.memberRoles(member) : '`nicht im Cache`',
      rawContent: message.content,
      safeContent: this.safeContent(message.guild_id!, message.content),
      mentions: this.mentionSummary(message),
      attachments: attachmentSummary(message),
      embeds: embedSummary(message),
      stickers: stickerSummary(message),
      jumpUrl: messageJumpUrl(message.guild_id, message.channel_id, message.id),
    }
  }

  private cacheMessage(message: ApiMessage) {
    this.messageCache.set(`${message.guild_id}:${message.id}`, this.cachedFrom(message))
    if (this.messageCache.size > MAX_CACHED_MESSAGES) {
      const first = this.messageCache.keys().next().value
      if (first !== undefined) this.messageCache.delete(first)
    }
  }

  private removeCached(guildId: string, messageId: string) {
    const key = `${guildId}:${messageId}`
    const cached = this.messageCache.get(key) ?? null
    this.messageCache.delete(key)
    return cached
  }

  onMessageReceived(message: ApiMessage) {
    if (!message.guild_id || message.webhook_id) return
    this.cacheMessage(message)
  }

  async onMessageUpdate(message: ApiMessage) {
    if (!message.guild_id || await this.isLogDestination(message.guild_id, message.channel_id)) return
    const guild = this.client.cache.guild(message.guild_id)
    if (!guild) return
    const old = this.messageCache.get(`${message.guild_id}:${message.id}`) ?? null
    this.cacheMessage(message)
    if (old && old.rawContent === message.content) return
    const emojis = this.config().emojis
    const member = messageMember(this.client, message)
    void this.sendLog(guild, 'MESSAGES', 'Nachricht bearbeitet',
      `${emojis.markdown('folder')} \`Channel:\` ${channelMention(message.channel_id)}\n`
      + `${emojis.markdown('user')} \`Autor:\` ${member ? memberLine(member) : userLine(message.author)}\n`
      + `${emojis.markdown('shield')} \`Autor-Rollen:\` ${member ? this.memberRoles(member) : '`nicht im Cache`'}\n`
      + `${emojis.markdown('down')} \`Vorher:\`\n`
      + `${old ? quoteBlock(old.safeContent) : '> `Nachricht war nicht im Cache.`'}\n`
      + `${emojis.markdown('up')} \`Nachher:\`\n`
      + `${quoteBlock(this.safeContent(message.guild_id, message.content))}\n`
      + `${emojis.markdown('settings')} \`Erwähnungen:\` ${this.mentionSummary(message)}\n`
      + `${emojis.markdown('document')} \`Anhänge:\` ${attachmentSummary(message)}\n`
      + `${emojis.markdown('document')} \`Embeds:\` ${embedSummary(message)}\n`
      + `${emojis.markdown('document')} \`Sticker:\` ${stickerSummary(message)}\n`
      + `${emojis.markdown('document')} \`Link:\` ${messageJumpUrl(message.guild_id, message.channel_id, message.id)}\n`)
  }

  async onMessageDelete(event: MessageDeleteEvent) {
    if (!event.guildId || await this.isLogDestination(event.guildId, event.channelId)) return
    const guild = this.client.cache.guild(event.guildId)
    if (!guild) return
    const cached = this.removeCached(event.guildId, event.messageId)
    // Eigene Nachrichten räumt der Bot ständig selbst weg (Sticky/Feedback) – nur Rauschen.
    if (cached && cached.authorId === this.client.selfUser?.id) return
    const emojis = this.config().emojis
    const missing = '`nicht im Cache`'
    void this.sendLogWithAudit(guild, 'MESSAGES', 'Nachricht gelöscht',
      `${emojis.markdown('folder')} \`Channel:\` ${channelMention(event.channelId)}\n`
      + `${emojis.markdown('user')} \`Autor:\` ${cached ? cachedAuthorLine(cached) : '`unbekannt`'}\n`
      + `${emojis.markdown('shield')} \`Autor-Rollen:\` ${cached ? cached.authorRoles : missing}\n`
      + `${emojis.markdown('document')} \`Message-ID:\` \`${event.messageId}\`\n`
      + `${emojis.markdown('warning')} \`Inhalt:\`\n`
      + `${cached ? quoteBlock(cached.safeContent) : '> `Nachricht war nicht im Cache.`'}\n`
      + `${emojis.markdown('settings')} \`Erwähnungen:\` ${cached ? cached.mentions : missing}\n`
      + `${emojis.markdown('document')} \`Anhänge:\` ${cached ? cached.attachments : missing}\n`
      + `${emojis.markdown('document')} \`Embeds:\` ${cached ? cached.embeds : missing}\n`
      + `${emojis.markdown('document')} \`Sticker:\` ${cached ? cached.stickers : missing}\n`
      + `${emojis.markdown('document')} \`Link:\` ${cached ? cached.jumpUrl : missing}\n`,
      ActionType.MESSAGE_DELETE, cached?.authorId ?? null, event.channelId)
  }

  async onMessageBulkDelete(event: MessageBulkDeleteEvent) {
    if (!event.guildId || await this.isLogDestination(event.guildId, event.channelId)) return
    const guild = this.client.cache.guild(event.guildId)
    if (!guild) return
    const deleted = event.messageIds.map((id) => this.removeCached(event.guildId!, id)).filter((message): message is CachedMessage => !!message)
    let summary: string
    if (!deleted.length) {
      summary = '> `Keine der gelöschten Nachrichten war im Cache.`'
    } else {
      const lines: string[] = []
      for (const [index, message] of deleted.entries()) {
        if (index >= 8) {
          lines.push('- ... weitere gecachte Nachrichten gekürzt')
          break
        }
        lines.push(`- \`${message.messageId}\` von ${cachedAuthorLine(message)}: ${cleanInline(truncate(message.safeContent))}`)
      }
      summary = '> ' + truncate(lines.join('\n> '))
    }
    const emojis = this.config().emojis
    void this.sendLogWithAudit(guild, 'MESSAGES', 'Nachrichten gesammelt gelöscht',
      `${emojis.markdown('folder')} \`Channel:\` ${channelMention(event.channelId)}\n`
      + `${emojis.markdown('document')} \`Anzahl:\` \`${event.messageIds.length}\`\n`
      + `${emojis.markdown('settings')} \`Davon im Cache:\` \`${deleted.length}\`\n`
      + `${emojis.markdown('settings')} \`Message-IDs:\` ${inlineValue(event.messageIds.join(', '))}\n`
      + `${emojis.markdown('warning')} \`Gecachte Inhalte:\`\n`
      + `${summary}\n`,
      ActionType.MESSAGE_BULK_DELETE, null, event.channelId)
  }

  // ------------------------------------------------------------- Anzeige

  private setupContainer(config: BotConfig, settings: AdminLogSettings) {
    const count = LOG_TYPES.filter((type) => !isBlankId(settings.threads[type])).length
    return success(config,
      `${config.emojis.markdown('settings')} \`Logs:\` \`${settings.enabled ? 'aktiv' : 'inaktiv'}\`\n`
      + `${config.emojis.markdown('folder')} \`Channel:\` ${channelMention(settings.logChannelId)}\n`
      + `${config.emojis.markdown('document')} \`Threads/Posts:\` \`${count}\`\n`)
  }

  private statusContainer(config: BotConfig, settings: AdminLogSettings) {
    let body = `${config.emojis.markdown('settings')} \`Status:\` \`${settings.enabled ? 'aktiv' : 'inaktiv'}\`\n`
      + `${config.emojis.markdown('folder')} \`Channel:\` ${channelMention(settings.logChannelId)}\n`
    for (const type of LOG_TYPES) {
      body += '\n' + config.emojis.markdown(TYPE_INFO[type].emojiKey) + ' `' + TYPE_INFO[type].label + ':` ' + channelMention(settings.threads[type])
    }
    return systemContainer(config, title(config, 'settings', 'Admin-Logs', 'Status'), body)
  }
}
