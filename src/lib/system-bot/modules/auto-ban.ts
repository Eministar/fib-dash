import { prisma } from '@/lib/prisma'
import type { BotConfig } from '../config'
import { opt, slash, sub, type SlashCommand } from '../commands'
import type { Interaction } from '../discord/interaction'
import { messageMember } from '../discord/message-utils'
import { Permission } from '../discord/permissions'
import type { ApiMessage, MessagePayload } from '../discord/types'
import { ChannelType } from '../discord/types'
import { BotModule, UserError } from '../module'
import { error, systemContainer, title } from '../ui'
import { channelMention, isBlankId, joinIds, roleMention, splitIds, userMention } from '../util/text'

const COMMAND = 'autoban'
const MESSAGE_DELETE_DAYS = 7

export type AutoBanSettings = {
  guildId: string
  enabled: boolean
  channelId: string
  panelMessageId: string
  banCount: number
  bypassRoleIds: string[]
  bypassUserIds: string[]
}

async function findSettings(guildId: string): Promise<AutoBanSettings> {
  const row = await prisma.botAutoBanSettings.findUnique({ where: { guildId } })
  if (!row) return { guildId, enabled: false, channelId: '', panelMessageId: '', banCount: 0, bypassRoleIds: [], bypassUserIds: [] }
  return {
    guildId,
    enabled: row.enabled,
    channelId: row.channelId ?? '',
    panelMessageId: row.panelMessageId ?? '',
    banCount: row.banCount,
    bypassRoleIds: splitIds(row.bypassRoleIds),
    bypassUserIds: splitIds(row.bypassUserIds),
  }
}

/** Speichert die Einstellungen; der Ban-Zähler wird nur über incrementBanCount geändert. */
async function saveSettings(settings: AutoBanSettings) {
  const data = {
    enabled: settings.enabled,
    channelId: settings.channelId || null,
    panelMessageId: settings.panelMessageId || null,
    bypassRoleIds: joinIds(settings.bypassRoleIds) || null,
    bypassUserIds: joinIds(settings.bypassUserIds) || null,
    updatedAt: new Date(),
  }
  await prisma.botAutoBanSettings.upsert({ where: { guildId: settings.guildId }, create: { guildId: settings.guildId, banCount: settings.banCount, ...data }, update: data })
}

async function updatePanelMessageId(guildId: string, panelMessageId: string) {
  await prisma.botAutoBanSettings.updateMany({ where: { guildId }, data: { panelMessageId: panelMessageId || null, updatedAt: new Date() } })
}

async function incrementBanCount(guildId: string) {
  await prisma.botAutoBanSettings.updateMany({ where: { guildId }, data: { banCount: { increment: 1 }, updatedAt: new Date() } })
}

function updateIds(currentIds: string[], id: string, add: boolean) {
  if (add) return currentIds.includes(id) ? [...currentIds] : [...currentIds, id]
  const index = currentIds.indexOf(id)
  return index < 0 ? [...currentIds] : currentIds.filter((_, i) => i !== index)
}

const roleMentions = (ids: string[]) => ids.length ? ids.map(roleMention).join(', ') : '`keine`'
const userMentions = (ids: string[]) => ids.length ? ids.map(userMention).join(', ') : '`keine`'

export class AutoBanModule extends BotModule {
  private readonly activeBans = new Set<string>()

  static commandData(): SlashCommand {
    const role = opt.role('rolle', 'Rolle, die von der Bärenfalle ignoriert wird', true)
    const user = opt.user('user', 'User, der von der Bärenfalle ignoriert wird', true)
    return slash(COMMAND, 'Bärenfalle verwalten', [
      sub('setup', 'Bärenfallen-Kanal setzen oder Status ändern', [
        opt.channel('channel', 'Kanal, in dem jede Nachricht sofort zum Bann führt', false, { channel_types: [ChannelType.GUILD_TEXT, ChannelType.GUILD_ANNOUNCEMENT] }),
        opt.boolean('enabled', 'Auto-Bann aktivieren oder deaktivieren', false),
      ]),
      sub('status', 'Bärenfallen-Konfiguration anzeigen'),
      sub('bypass-role-add', 'Bypass-Rolle hinzufügen', [role]),
      sub('bypass-role-remove', 'Bypass-Rolle entfernen', [role]),
      sub('bypass-user-add', 'Bypass-User hinzufügen', [user]),
      sub('bypass-user-remove', 'Bypass-User entfernen', [user]),
    ])
  }

  async onReady() {
    for (const guild of this.client.cache.guilds.values()) await this.refreshSavedPanel(guild.id)
  }

  async onSlashCommand(interaction: Interaction) {
    if (interaction.name !== COMMAND) return
    if (!(await this.ensureManager(interaction))) return
    const config = this.config()
    try {
      switch (interaction.subcommandName) {
        case 'setup': await this.setup(interaction); break
        case 'status': await this.reply(interaction, this.statusContainer(config, await findSettings(interaction.guildId!))); break
        case 'bypass-role-add': await this.updateBypass(interaction, 'role', true); break
        case 'bypass-role-remove': await this.updateBypass(interaction, 'role', false); break
        case 'bypass-user-add': await this.updateBypass(interaction, 'user', true); break
        case 'bypass-user-remove': await this.updateBypass(interaction, 'user', false); break
      }
    } catch (exception) {
      this.log.error('Auto-Bann-Command konnte nicht verarbeitet werden.', exception)
      await this.reply(interaction, error(config, 'Unerwarteter Fehler beim Ausführen des Commands.'))
    }
  }

  async onMessageReceived(message: ApiMessage) {
    if (!message.guild_id || message.webhook_id || message.author.id === this.client.selfUser?.id) return
    try {
      const settings = await findSettings(message.guild_id)
      if (!settings.enabled || isBlankId(settings.channelId) || settings.channelId !== message.channel_id) return
      await this.autoBan(message)
    } catch (exception) {
      this.log.error('Auto-Bann-Konfiguration konnte nicht geladen werden.', exception)
    }
  }

  private async setup(interaction: Interaction) {
    let settings = await findSettings(interaction.guildId!)
    const channelOption = interaction.getOption('channel')
    if (channelOption) {
      const channel = this.messageChannel(interaction.guildId, channelOption.getAsChannel().id)
      if (!channel) throw new UserError('Option ist kein Text-Channel.')
      settings = { ...settings, channelId: channel.id }
    }
    const enabledOption = interaction.getOption('enabled')
    if (enabledOption) settings = { ...settings, enabled: enabledOption.getAsBoolean() }
    else if (channelOption) settings = { ...settings, enabled: true }

    if (settings.enabled && isBlankId(settings.channelId)) {
      await this.reply(interaction, error(this.config(), 'Setze zuerst einen Auto-Bann-Kanal.'))
      return
    }
    await saveSettings(settings)
    void this.upsertPanelMessage(this.config(), settings)
    await this.reply(interaction, this.statusContainer(this.config(), settings))
  }

  private async updateBypass(interaction: Interaction, kind: 'role' | 'user', add: boolean) {
    let settings = await findSettings(interaction.guildId!)
    if (kind === 'role') {
      const role = interaction.getOption('rolle')?.getAsRole()
      if (!role) {
        await this.reply(interaction, error(this.config(), 'Die Rolle fehlt.'))
        return
      }
      settings = { ...settings, bypassRoleIds: updateIds(settings.bypassRoleIds, role.id, add) }
    } else {
      const user = interaction.getOption('user')?.getAsUser()
      if (!user) {
        await this.reply(interaction, error(this.config(), 'Der User fehlt.'))
        return
      }
      settings = { ...settings, bypassUserIds: updateIds(settings.bypassUserIds, user.id, add) }
    }
    await saveSettings(settings)
    void this.refreshSavedPanel(interaction.guildId!)
    await this.reply(interaction, this.statusContainer(this.config(), settings))
  }

  private async autoBan(message: ApiMessage) {
    const guildId = message.guild_id!
    const user = message.author
    const activeKey = `${guildId}:${user.id}`
    if (this.activeBans.has(activeKey)) return
    this.activeBans.add(activeKey)
    try {
      const self = this.client.selfMember(guildId)
      const member = messageMember(this.client, message)
      const settings = await findSettings(guildId)
      if (settings.bypassUserIds.includes(user.id) || (member && member.roles.some((roleId) => settings.bypassRoleIds.includes(roleId)))) {
        this.log.info(`Auto-Bann für ${user.id} übersprungen: Bypass aktiv.`)
        return
      }
      if (!self || !this.client.hasPermission(self, Permission.BAN_MEMBERS)) {
        this.log.warn(`Auto-Bann konnte ${user.id} nicht bannen: BAN_MEMBERS fehlt.`)
        return
      }
      if (member && (this.client.isOwner(member) || !this.client.canInteract(self, member))) {
        this.log.warn(`Auto-Bann konnte ${user.id} nicht bannen: Rollen-Hierarchie oder Server-Owner.`)
        return
      }
      const channel = this.client.cache.channel(message.channel_id)
      const reason = 'Auto-Bann-Kanal: Nachricht in #' + (channel?.name ?? '') + ' (' + message.channel_id + ')'
      try {
        await this.client.ban(guildId, user.id, MESSAGE_DELETE_DAYS * 86_400, reason)
      } catch (err) {
        this.log.warn(`Auto-Bann für ${user.id} konnte nicht ausgeführt werden.`, err)
        return
      }
      this.log.info(`Auto-Bann ausgeführt: ${user.id} in ${message.channel_id}.`)
      try {
        await incrementBanCount(guildId)
        await this.refreshSavedPanel(guildId)
      } catch (exception) {
        this.log.warn('Ban-Zähler konnte nicht erhöht werden.', exception)
      }
    } finally {
      this.activeBans.delete(activeKey)
    }
  }

  private statusContainer(config: BotConfig, settings: AutoBanSettings) {
    return systemContainer(config, title(config, 'shield', 'Bärenfalle', 'Status'),
      `${config.emojis.markdown('settings')} \`Status:\` \`${settings.enabled ? 'aktiv' : 'inaktiv'}\`\n`
      + `${config.emojis.markdown('folder')} \`Kanal:\` ${isBlankId(settings.channelId) ? '`nicht gesetzt`' : channelMention(settings.channelId)}\n`
      + `${config.emojis.markdown('document')} \`Panel:\` \`${isBlankId(settings.panelMessageId) ? 'nicht gesetzt' : settings.panelMessageId}\`\n`
      + `${config.emojis.markdown('warning')} \`Aktion:\` \`Ban + Nachrichten der letzten ${MESSAGE_DELETE_DAYS} Tage löschen\`\n`
      + `${config.emojis.markdown('shield')} \`Durchgeführte Bans:\` \`${settings.banCount}\`\n`
      + `${config.emojis.markdown('staff')} \`Bypass-Rollen:\` ${roleMentions(settings.bypassRoleIds)}\n`
      + `${config.emojis.markdown('user')} \`Bypass-User:\` ${userMentions(settings.bypassUserIds)}\n`,
      'AUTOBAN')
  }

  private panelMessage(config: BotConfig, settings: AutoBanSettings): MessagePayload {
    return {
      componentsV2: true,
      components: [systemContainer(config, title(config, 'shield', 'Bärenfalle', 'Aktiv'),
        'Jede Nachricht in diesem Kanal löst automatisch einen Bann aus.\n\n'
        + `${config.emojis.markdown('settings')} \`Status:\` \`${settings.enabled ? 'aktiv' : 'inaktiv'}\`\n`
        + `${config.emojis.markdown('shield')} \`Gebannte Member:\` \`${settings.banCount}\`\n`
        + `${config.emojis.markdown('staff')} \`Bypass-Rollen:\` \`${settings.bypassRoleIds.length}\`\n`
        + `${config.emojis.markdown('user')} \`Bypass-User:\` \`${settings.bypassUserIds.length}\`\n`,
        'AUTOBAN')],
    }
  }

  private async upsertPanelMessage(config: BotConfig, settings: AutoBanSettings) {
    if (isBlankId(settings.channelId)) return
    const channel = this.messageChannel(settings.guildId, settings.channelId)
    if (!channel) {
      this.log.warn(`Bärenfallen-Panel konnte nicht gesendet werden: Kanal ${settings.channelId} nicht gefunden.`)
      return
    }
    const message = this.panelMessage(config, settings)
    if (!isBlankId(settings.panelMessageId)) {
      try {
        await this.client.editMessage(channel.id, settings.panelMessageId, message)
        this.log.info(`Bärenfallen-Panel aktualisiert: ${settings.panelMessageId}.`)
        return
      } catch {
        // Nachricht weg – neu senden.
      }
    }
    try {
      const sent = await this.client.sendMessage(channel.id, message)
      await updatePanelMessageId(settings.guildId, sent.id).catch((exception) => this.log.warn('Bärenfallen-Panel-Message konnte nicht gespeichert werden.', exception))
    } catch (err) {
      this.log.warn('Bärenfallen-Panel konnte nicht gesendet werden.', err)
    }
  }

  private async refreshSavedPanel(guildId: string) {
    try {
      const settings = await findSettings(guildId)
      if (isBlankId(settings.channelId) || isBlankId(settings.panelMessageId)) return
      await this.upsertPanelMessage(this.config(), settings)
    } catch (exception) {
      this.log.warn('Bärenfallen-Panel konnte nicht aktualisiert werden.', exception)
    }
  }
}
