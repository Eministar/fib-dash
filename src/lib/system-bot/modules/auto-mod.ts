import { prisma } from '@/lib/prisma'
import type { BotConfig } from '../config'
import { opt, slash, sub, type SlashCommand } from '../commands'
import {
  AutoModEngine, clampTimeout, defaultAutoModSettings, hitHasTimeout, hitReason, MAX_CUSTOM_WORDS, MAX_TIMEOUT_MINUTES, RULES, SpamTracker,
  type AutoModHit, type AutoModSettings,
} from '../automod/engine'
import { condense, INSULTS, MIN_TERM_LENGTH, SLURS } from '../automod/word-filter'
import type { CachedMember } from '../discord/cache'
import type { Interaction } from '../discord/interaction'
import { mentionedRoles, mentionedUsers, messageMember } from '../discord/message-utils'
import { Permission } from '../discord/permissions'
import type { ApiMessage } from '../discord/types'
import { ChannelType } from '../discord/types'
import { BotModule, UserError } from '../module'
import { error, success, systemContainer, title } from '../ui'
import { channelMention, isBlankId, joinIds, roleMention, splitIds } from '../util/text'

/**
 * Automatische Moderation: Ausdrücke, Beleidigungen, eigene Sperrwörter, Massen-Pings,
 * Einladungen und Spam. Übersprungen werden nur Owner, Administratoren sowie freigegebene
 * Rollen und Channels.
 */

const COMMAND = 'automod'
const CACHE_TTL_MS = 30_000
const TRACKER_RETENTION_MS = 5 * 60_000
const MAX_LOG_CONTENT_LENGTH = 500

// ---------------------------------------------------------------- Speicher

async function findSettings(guildId: string): Promise<AutoModSettings> {
  const row = await prisma.botAutoModSettings.findUnique({ where: { guildId } })
  if (!row) return defaultAutoModSettings(guildId)
  return {
    guildId,
    enabled: row.enabled,
    logChannelId: row.logChannelId ?? '',
    slurEnabled: row.slurEnabled,
    slurTimeoutMinutes: row.slurTimeoutMinutes,
    insultEnabled: row.insultEnabled,
    insultTimeoutMinutes: row.insultTimeoutMinutes,
    customWords: splitIds(row.customWords),
    customTimeoutMinutes: row.customTimeoutMinutes,
    whitelistWords: splitIds(row.whitelistWords),
    spamEnabled: row.spamEnabled,
    spamMessageLimit: row.spamMessageLimit,
    spamWindowSeconds: row.spamWindowSeconds,
    spamTimeoutMinutes: row.spamTimeoutMinutes,
    duplicateEnabled: row.duplicateEnabled,
    duplicateLimit: row.duplicateLimit,
    duplicateTimeoutMinutes: row.duplicateTimeoutMinutes,
    mentionEnabled: row.mentionEnabled,
    mentionLimit: row.mentionLimit,
    mentionTimeoutMinutes: row.mentionTimeoutMinutes,
    inviteEnabled: row.inviteEnabled,
    inviteTimeoutMinutes: row.inviteTimeoutMinutes,
    exemptRoleIds: splitIds(row.exemptRoleIds),
    exemptChannelIds: splitIds(row.exemptChannelIds),
    violationCount: row.violationCount,
  }
}

/** Speichert alles außer dem Verstoß-Zähler (der läuft über incrementViolationCount). */
async function saveSettings(settings: AutoModSettings) {
  const data = {
    enabled: settings.enabled,
    logChannelId: settings.logChannelId || null,
    slurEnabled: settings.slurEnabled,
    slurTimeoutMinutes: settings.slurTimeoutMinutes,
    insultEnabled: settings.insultEnabled,
    insultTimeoutMinutes: settings.insultTimeoutMinutes,
    customWords: joinIds(settings.customWords),
    customTimeoutMinutes: settings.customTimeoutMinutes,
    whitelistWords: joinIds(settings.whitelistWords),
    spamEnabled: settings.spamEnabled,
    spamMessageLimit: settings.spamMessageLimit,
    spamWindowSeconds: settings.spamWindowSeconds,
    spamTimeoutMinutes: settings.spamTimeoutMinutes,
    duplicateEnabled: settings.duplicateEnabled,
    duplicateLimit: settings.duplicateLimit,
    duplicateTimeoutMinutes: settings.duplicateTimeoutMinutes,
    mentionEnabled: settings.mentionEnabled,
    mentionLimit: settings.mentionLimit,
    mentionTimeoutMinutes: settings.mentionTimeoutMinutes,
    inviteEnabled: settings.inviteEnabled,
    inviteTimeoutMinutes: settings.inviteTimeoutMinutes,
    exemptRoleIds: joinIds(settings.exemptRoleIds),
    exemptChannelIds: joinIds(settings.exemptChannelIds),
    updatedAt: new Date(),
  }
  await prisma.botAutoModSettings.upsert({ where: { guildId: settings.guildId }, create: { guildId: settings.guildId, violationCount: settings.violationCount, ...data }, update: data })
}

async function incrementViolationCount(guildId: string) {
  await prisma.botAutoModSettings.updateMany({ where: { guildId }, data: { violationCount: { increment: 1 } } })
}

// ---------------------------------------------------------------- Hilfen

function humanDuration(minutes: number) {
  if (minutes % 1_440 === 0) {
    const days = minutes / 1_440
    return days + (days === 1 ? ' Tag' : ' Tage')
  }
  if (minutes % 60 === 0) {
    const hours = minutes / 60
    return hours + (hours === 1 ? ' Stunde' : ' Stunden')
  }
  return minutes + (minutes === 1 ? ' Minute' : ' Minuten')
}

const punishment = (minutes: number) => minutes <= 0 ? 'nur löschen' : 'Timeout ' + humanDuration(minutes)
const inlineList = (values: string[]) => values.length ? '`' + values.join('`, `') + '`' : '`keine`'
const mentionList = (ids: string[], formatter: (id: string) => string) => ids.length ? ids.map(formatter).join(', ') : '`keine`'
const sanitizeWord = (raw: string) => raw.trim().replaceAll(',', '').toLowerCase()

function updateValues(current: string[], value: string, add: boolean) {
  if (add) return value.trim() && !current.includes(value) ? [...current, value] : [...current]
  const index = current.indexOf(value)
  return index < 0 ? [...current] : current.filter((_, i) => i !== index)
}

function quoteBlock(value: string | null | undefined) {
  let clean = !value || !value.trim() ? 'kein Text' : value.trim()
  if (clean.length > MAX_LOG_CONTENT_LENGTH) clean = clean.substring(0, MAX_LOG_CONTENT_LENGTH - 3) + '...'
  clean = clean.replaceAll('@everyone', '@​everyone').replaceAll('@here', '@​here')
  return '> ' + clean.replaceAll('\n', '\n> ')
}

// ---------------------------------------------------------------- Modul

export class AutoModModule extends BotModule {
  private readonly spamTracker = new SpamTracker(TRACKER_RETENTION_MS)
  private readonly engineCache = new Map<string, { engine: AutoModEngine; expiresAt: number }>()

  static commandData(): SlashCommand {
    const enabled = opt.boolean('enabled', 'System aktivieren oder deaktivieren', false)
    const word = opt.string('wort', 'Wort oder Wortstamm', true)
    const minutes = (name: string, description: string) => opt.integer(name, description, false, { min_value: 0, max_value: MAX_TIMEOUT_MINUTES })
    return slash(COMMAND, '🤖 AutoMod verwalten', [
      sub('status', 'AutoMod-Konfiguration anzeigen'),
      sub('setup', 'AutoMod aktivieren und Log-Channel setzen', [
        enabled,
        opt.channel('log-channel', 'Channel für AutoMod-Meldungen', false, { channel_types: [ChannelType.GUILD_TEXT, ChannelType.GUILD_ANNOUNCEMENT] }),
      ]),
      sub('woerter', 'Strafen für verbotene Ausdrücke und Beleidigungen setzen', [
        opt.boolean('ausdruecke-enabled', 'Filter für harte Ausdrücke', false),
        minutes('ausdruecke-minuten', 'Timeout in Minuten (0 = nur löschen)'),
        opt.boolean('beleidigungen-enabled', 'Filter für Beleidigungen', false),
        minutes('beleidigungen-minuten', 'Timeout in Minuten (0 = nur löschen)'),
        minutes('eigene-minuten', 'Timeout für eigene Sperrwörter in Minuten'),
      ]),
      sub('wort-add', 'Eigenes Sperrwort hinzufügen', [word]),
      sub('wort-remove', 'Eigenes Sperrwort entfernen', [word]),
      sub('wort-liste', 'Eigene Sperrwörter und Ausnahmen anzeigen'),
      sub('whitelist-add', 'Wort von allen Filtern ausnehmen', [word]),
      sub('whitelist-remove', 'Ausnahme entfernen', [word]),
      sub('spam', 'Nachrichtenflut konfigurieren', [
        enabled,
        opt.integer('nachrichten', 'Nachrichten bis zum Eingreifen', false, { min_value: 2, max_value: 30 }),
        opt.integer('sekunden', 'Zeitfenster in Sekunden', false, { min_value: 1, max_value: 300 }),
        minutes('minuten', 'Timeout in Minuten (0 = nur löschen)'),
      ]),
      sub('duplikate', 'Wiederholte Nachrichten konfigurieren', [
        enabled,
        opt.integer('anzahl', 'Gleiche Nachrichten bis zum Eingreifen', false, { min_value: 2, max_value: 20 }),
        minutes('minuten', 'Timeout in Minuten (0 = nur löschen)'),
      ]),
      sub('mentions', 'Massen-Pings konfigurieren', [
        enabled,
        opt.integer('limit', 'Erlaubte Erwähnungen pro Nachricht', false, { min_value: 1, max_value: 50 }),
        minutes('minuten', 'Timeout in Minuten (0 = nur löschen)'),
      ]),
      sub('invites', 'Fremde Server-Einladungen konfigurieren', [enabled, minutes('minuten', 'Timeout in Minuten (0 = nur löschen)')]),
      sub('bypass-role-add', 'Rolle vom AutoMod ausnehmen', [opt.role('rolle', 'Ausgenommene Rolle', true)]),
      sub('bypass-role-remove', 'Rollen-Ausnahme entfernen', [opt.role('rolle', 'Rolle', true)]),
      sub('bypass-channel-add', 'Channel vom AutoMod ausnehmen', [opt.channel('channel', 'Ausgenommener Channel', true)]),
      sub('bypass-channel-remove', 'Channel-Ausnahme entfernen', [opt.channel('channel', 'Channel', true)]),
      sub('test', 'Text gegen die Filter prüfen, ohne zu bestrafen', [opt.string('text', 'Zu prüfender Text', true)]),
    ])
  }

  async onSlashCommand(interaction: Interaction) {
    if (interaction.name !== COMMAND) return
    if (!(await this.ensureManager(interaction))) return
    const config = this.config()
    try {
      const guildId = interaction.guildId!
      const settings = await findSettings(guildId)
      const bool = (name: string, apply: (value: boolean) => void) => {
        const option = interaction.getOption(name)
        if (option) apply(option.getAsBoolean())
      }
      const int = (name: string, apply: (value: number) => void) => {
        const option = interaction.getOption(name)
        if (option) apply(option.getAsInt())
      }
      const next = { ...settings }
      switch (interaction.subcommandName) {
        case 'status':
          await this.reply(interaction, this.statusContainer(config, settings))
          return
        case 'setup': {
          bool('enabled', (value) => { next.enabled = value })
          const logChannel = interaction.getOption('log-channel')
          if (logChannel) {
            const channel = this.messageChannel(guildId, logChannel.getAsChannel().id)
            if (!channel) throw new UserError('Option ist kein Text-Channel.')
            next.logChannelId = channel.id
          }
          break
        }
        case 'woerter':
          bool('ausdruecke-enabled', (value) => { next.slurEnabled = value })
          int('ausdruecke-minuten', (value) => { next.slurTimeoutMinutes = clampTimeout(value) })
          bool('beleidigungen-enabled', (value) => { next.insultEnabled = value })
          int('beleidigungen-minuten', (value) => { next.insultTimeoutMinutes = clampTimeout(value) })
          int('eigene-minuten', (value) => { next.customTimeoutMinutes = clampTimeout(value) })
          break
        case 'spam':
          bool('enabled', (value) => { next.spamEnabled = value })
          int('nachrichten', (value) => { next.spamMessageLimit = Math.max(2, value) })
          int('sekunden', (value) => { next.spamWindowSeconds = Math.max(1, value) })
          int('minuten', (value) => { next.spamTimeoutMinutes = clampTimeout(value) })
          break
        case 'duplikate':
          bool('enabled', (value) => { next.duplicateEnabled = value })
          int('anzahl', (value) => { next.duplicateLimit = Math.max(2, value) })
          int('minuten', (value) => { next.duplicateTimeoutMinutes = clampTimeout(value) })
          break
        case 'mentions':
          bool('enabled', (value) => { next.mentionEnabled = value })
          int('limit', (value) => { next.mentionLimit = Math.max(1, value) })
          int('minuten', (value) => { next.mentionTimeoutMinutes = clampTimeout(value) })
          break
        case 'invites':
          bool('enabled', (value) => { next.inviteEnabled = value })
          int('minuten', (value) => { next.inviteTimeoutMinutes = clampTimeout(value) })
          break
        case 'wort-add':
        case 'wort-remove':
        case 'whitelist-add':
        case 'whitelist-remove': {
          const add = interaction.subcommandName.endsWith('-add')
          const custom = interaction.subcommandName.startsWith('wort')
          const word = sanitizeWord(interaction.getOption('wort')?.getAsString() ?? '')
          if (add && condense(word).length < MIN_TERM_LENGTH) {
            await this.reply(interaction, error(config, config.emojis.markdown('warning') + ' • Das Wort ist zu kurz. Mindestens ' + MIN_TERM_LENGTH + ' Buchstaben sind nötig.'))
            return
          }
          if (custom && add && settings.customWords.length >= MAX_CUSTOM_WORDS) {
            await this.reply(interaction, error(config, config.emojis.markdown('warning') + ' • Es sind höchstens ' + MAX_CUSTOM_WORDS + ' eigene Wörter möglich.'))
            return
          }
          if (custom) next.customWords = updateValues(settings.customWords, word, add)
          else next.whitelistWords = updateValues(settings.whitelistWords, word, add)
          break
        }
        case 'bypass-role-add':
        case 'bypass-role-remove': {
          const role = interaction.getOption('rolle')?.getAsRole()
          if (!role) {
            await this.reply(interaction, error(config, 'Die Rolle fehlt.'))
            return
          }
          next.exemptRoleIds = updateValues(settings.exemptRoleIds, role.id, interaction.subcommandName.endsWith('-add'))
          break
        }
        case 'bypass-channel-add':
        case 'bypass-channel-remove': {
          const channel = interaction.getOption('channel')?.getAsChannel()
          if (!channel) {
            await this.reply(interaction, error(config, 'Der Channel fehlt.'))
            return
          }
          next.exemptChannelIds = updateValues(settings.exemptChannelIds, channel.id, interaction.subcommandName.endsWith('-add'))
          break
        }
        case 'wort-liste':
          await this.reply(interaction, systemContainer(config, title(config, 'document', 'AutoMod', 'Wortlisten'),
            `${config.emojis.markdown('shield')} \`Mitgelieferte Ausdrücke:\` \`${SLURS.length}\`\n`
            + `${config.emojis.markdown('shield')} \`Mitgelieferte Beleidigungen:\` \`${INSULTS.length}\`\n`
            + '\n'
            + `${config.emojis.markdown('warning')} \`Eigene Sperrwörter (${settings.customWords.length}):\`\n`
            + `${inlineList(settings.customWords)}\n`
            + '\n'
            + `${config.emojis.markdown('verified')} \`Ausnahmen (${settings.whitelistWords.length}):\`\n`
            + `${inlineList(settings.whitelistWords)}\n`))
          return
        case 'test': {
          const hit = AutoModEngine.of(settings).inspectContent(interaction.getOption('text')?.getAsString() ?? '', 0)
          if (!hit) {
            await this.reply(interaction, success(config, config.emojis.markdown('verified') + ' • Kein Treffer. Der Text würde durchgehen.'))
            return
          }
          await this.reply(interaction, systemContainer(config, title(config, 'warning', 'AutoMod', 'Testtreffer'),
            `${config.emojis.markdown('settings')} \`Regel:\` \`${RULES[hit.rule].label}\`\n`
            + `${config.emojis.markdown('document')} \`Grund:\` ${hit.detail}\n`
            + `${config.emojis.markdown('shield')} \`Strafe:\` \`${hitHasTimeout(hit) ? 'Löschen + Timeout ' + humanDuration(hit.timeoutMinutes) : 'nur löschen'}\`\n`))
          return
        }
        default:
          return
      }
      await saveSettings(next)
      this.engineCache.delete(guildId)
      await this.reply(interaction, this.statusContainer(config, next))
    } catch (exception) {
      this.log.error('AutoMod-Command konnte nicht verarbeitet werden.', exception)
      await this.reply(interaction, error(config, 'Unerwarteter Fehler beim Ausführen des Commands.'))
    }
  }

  async onMessageReceived(message: ApiMessage) {
    if (!message.guild_id || message.webhook_id || message.author.bot) return
    await this.inspect(message, true)
  }

  async onMessageUpdate(message: ApiMessage) {
    if (!message.guild_id || message.author.bot) return
    // Bearbeitungen werden nur inhaltlich geprüft, sonst zählt eine Korrektur als Spam.
    await this.inspect(message, false)
  }

  private async engine(guildId: string) {
    const cached = this.engineCache.get(guildId)
    if (cached && cached.expiresAt > Date.now()) return cached.engine
    const engine = AutoModEngine.of(await findSettings(guildId))
    this.engineCache.set(guildId, { engine, expiresAt: Date.now() + CACHE_TTL_MS })
    return engine
  }

  private async inspect(message: ApiMessage, trackRate: boolean) {
    const member = messageMember(this.client, message)
    if (!member) return
    const guildId = message.guild_id!
    try {
      const engine = await this.engine(guildId)
      const settings = engine.settings
      if (!settings.enabled || this.isExempt(member, message.channel_id, settings)) return
      const content = message.content
      let hit = engine.inspectContent(content, mentionedUsers(message).length + mentionedRoles(this.client, message).length)
      if (!hit && trackRate && (settings.spamEnabled || settings.duplicateEnabled)) {
        const snapshot = this.spamTracker.record(`${guildId}:${member.user.id}`, content)
        hit = engine.inspectRate(snapshot.countWithin(Date.now(), settings.spamWindowSeconds * 1000), snapshot.duplicateStreak())
      }
      if (hit) await this.enforce(message, member, settings, hit)
    } catch (exception) {
      this.log.error('AutoMod-Konfiguration konnte nicht geladen werden.', exception)
    }
  }

  private async enforce(message: ApiMessage, member: CachedMember, settings: AutoModSettings, hit: AutoModHit) {
    const guildId = message.guild_id!
    const self = this.client.selfMember(guildId)
    this.spamTracker.clear(`${guildId}:${member.user.id}`)
    const channel = this.client.cache.channel(message.channel_id)
    if (self && channel && this.client.hasChannelPermission(self, channel, Permission.MESSAGE_MANAGE)) {
      this.client.deleteMessage(message.channel_id, message.id, hitReason(hit)).catch(() => undefined)
    }
    const timedOut = this.applyTimeout(member, hit)
    void this.notifyMember(member, hit, timedOut)
    void this.sendLog(member, message, settings, hit, timedOut)
    await incrementViolationCount(guildId).catch((exception) => this.log.warn('AutoMod-Zähler konnte nicht erhöht werden.', exception))
    this.log.info(`AutoMod: ${RULES[hit.rule].key} in ${guildId} (${member.user.id}), Timeout: ${timedOut ? hit.timeoutMinutes : 0} Minuten.`)
  }

  private applyTimeout(member: CachedMember, hit: AutoModHit) {
    const timedOutAlready = !!member.communication_disabled_until && new Date(member.communication_disabled_until).getTime() > Date.now()
    if (!hitHasTimeout(hit) || this.client.isOwner(member) || timedOutAlready) return false
    const self = this.client.selfMember(member.guildId)
    if (!self || !this.client.hasPermission(self, Permission.MODERATE_MEMBERS) || !this.client.canInteract(self, member)) {
      this.log.warn(`AutoMod konnte ${member.user.id} nicht stummschalten: fehlende Rechte oder Rollen-Hierarchie.`)
      return false
    }
    this.client.timeout(member.guildId, member.user.id, new Date(Date.now() + hit.timeoutMinutes * 60_000), hitReason(hit))
      .catch((err) => this.log.warn(`AutoMod-Timeout für ${member.user.id} fehlgeschlagen.`, err))
    return true
  }

  private async notifyMember(member: CachedMember, hit: AutoModHit, timedOut: boolean) {
    const guild = this.client.cache.guild(member.guildId)
    const strafe = timedOut ? 'Du wurdest für `' + humanDuration(hit.timeoutMinutes) + '` stummgeschaltet.' : 'Deine Nachricht wurde entfernt.'
    const text = `**AutoMod • ${RULES[hit.rule].label}**\nServer: \`${guild?.name ?? ''}\`\nGrund: ${hit.detail}\n${strafe}\n`
    await this.client.sendDm(member.user.id, text).catch(() => undefined)
  }

  private async sendLog(member: CachedMember, message: ApiMessage, settings: AutoModSettings, hit: AutoModHit, timedOut: boolean) {
    if (isBlankId(settings.logChannelId)) return
    const channel = this.messageChannel(member.guildId, settings.logChannelId)
    if (!channel) {
      this.log.warn(`AutoMod-Log-Channel ${settings.logChannelId} wurde nicht gefunden.`)
      return
    }
    const config = this.config()
    const container = systemContainer(config, title(config, RULES[hit.rule].emojiKey, 'AutoMod', RULES[hit.rule].label),
      `${config.emojis.markdown('user')} \`Mitglied:\` <@${member.user.id}> \`(${member.user.id})\`\n`
      + `${config.emojis.markdown('folder')} \`Channel:\` ${channelMention(message.channel_id)}\n`
      + `${config.emojis.markdown('settings')} \`Regel:\` \`${RULES[hit.rule].label}\`\n`
      + `${config.emojis.markdown('document')} \`Grund:\` ${hit.detail}\n`
      + `${config.emojis.markdown('shield')} \`Aktion:\` \`${timedOut ? 'Nachricht gelöscht + Timeout ' + humanDuration(hit.timeoutMinutes) : 'Nachricht gelöscht'}\`\n`
      + '\n'
      + `${config.emojis.markdown('warning')} \`Nachricht:\`\n`
      + `${quoteBlock(message.content)}\n`)
    await this.client.sendMessage(channel.id, { components: [container], componentsV2: true, allowed_mentions: { parse: [] } })
      .catch((err) => this.log.warn('AutoMod-Log konnte nicht gesendet werden.', err))
  }

  private isExempt(member: CachedMember, channelId: string, settings: AutoModSettings) {
    if (member.user.bot || settings.exemptChannelIds.includes(channelId)) return true
    // Bewusst nur echte Administrator-Rechte.
    if (this.client.isOwner(member) || this.client.hasPermission(member, Permission.ADMINISTRATOR)) return true
    return member.roles.some((roleId) => settings.exemptRoleIds.includes(roleId))
  }

  private statusContainer(config: BotConfig, settings: AutoModSettings) {
    const e = (key: string) => config.emojis.markdown(key)
    const on = (value: boolean) => value ? 'aktiv' : 'aus'
    return systemContainer(config, title(config, 'shield', 'AutoMod', 'Status'),
      `${e('settings')} \`Status:\` \`${settings.enabled ? 'aktiv' : 'inaktiv'}\`\n`
      + `${e('folder')} \`Log-Channel:\` ${isBlankId(settings.logChannelId) ? '`nicht gesetzt`' : channelMention(settings.logChannelId)}\n`
      + `${e('shield')} \`Verstöße gesamt:\` \`${settings.violationCount}\`\n`
      + '\n'
      + `${e('warning')} \`Verbotene Ausdrücke:\` \`${on(settings.slurEnabled)}\` → \`${punishment(settings.slurTimeoutMinutes)}\`\n`
      + `${e('warning')} \`Beleidigungen:\` \`${on(settings.insultEnabled)}\` → \`${punishment(settings.insultTimeoutMinutes)}\`\n`
      + `${e('document')} \`Eigene Wörter:\` \`${settings.customWords.length}\` → \`${punishment(settings.customTimeoutMinutes)}\`\n`
      + `${e('staff')} \`Massen-Pings:\` \`${on(settings.mentionEnabled)}\` ab \`${settings.mentionLimit}\` → \`${punishment(settings.mentionTimeoutMinutes)}\`\n`
      + `${e('designer')} \`Server-Werbung:\` \`${on(settings.inviteEnabled)}\` → \`${punishment(settings.inviteTimeoutMinutes)}\`\n`
      + `${e('editor')} \`Duplikate:\` \`${on(settings.duplicateEnabled)}\` ab \`${settings.duplicateLimit}\` → \`${punishment(settings.duplicateTimeoutMinutes)}\`\n`
      + `${e('editor')} \`Spam:\` \`${on(settings.spamEnabled)}\` ab \`${settings.spamMessageLimit}\` in \`${settings.spamWindowSeconds}s\` → \`${punishment(settings.spamTimeoutMinutes)}\`\n`
      + '\n'
      + `${e('staff')} \`Ausgenommene Rollen:\` ${mentionList(settings.exemptRoleIds, roleMention)}\n`
      + `${e('folder')} \`Ausgenommene Channels:\` ${mentionList(settings.exemptChannelIds, channelMention)}\n`)
  }
}
