import { prisma } from '@/lib/prisma'
import type { BotConfig } from '../config'
import { opt, slash, sub, type SlashCommand } from '../commands'
import type { CachedMember, GuildState } from '../discord/cache'
import { divider, section, textDisplay, thumbnail } from '../discord/components'
import { channelMentionOf, userAvatarUrl, userCreatedAt, userEffectiveName, userTag } from '../discord/entities'
import type { Interaction } from '../discord/interaction'
import type { ApiChannel, ApiComponent, ApiUser, MessagePayload } from '../discord/types'
import { ChannelType } from '../discord/types'
import { BotModule } from '../module'
import { container, error, heading, success, systemContainer, title } from '../ui'
import { channelMention, isBlankId, userMention } from '../util/text'
import { discordDate, discordRelative } from '../util/time-formats'

// ---------------------------------------------------------------- Einstellungen

export type WelcomeSettings = { guildId: string; enabled: boolean; channelId: string }

function defaults(guildId: string, config: BotConfig): WelcomeSettings {
  return { guildId, enabled: config.welcome.enabled, channelId: config.welcome.channelId }
}

function effectiveChannelId(settings: WelcomeSettings, config: BotConfig) {
  return settings.channelId?.trim() ? settings.channelId : config.welcome.channelId
}

async function findSettings(guildId: string): Promise<WelcomeSettings | null> {
  const row = await prisma.botWelcomeSettings.findUnique({ where: { guildId } })
  return row ? { guildId: row.guildId, enabled: row.enabled, channelId: row.channelId ?? '' } : null
}

async function saveSettings(settings: WelcomeSettings) {
  const data = { enabled: settings.enabled, channelId: settings.channelId || null, updatedAt: new Date() }
  await prisma.botWelcomeSettings.upsert({ where: { guildId: settings.guildId }, create: { guildId: settings.guildId, ...data }, update: data })
}

async function insertWelcomeLog(guild: GuildState, channel: ApiChannel, user: ApiUser, messageId: string) {
  try {
    await prisma.botWelcomeEvent.create({
      data: {
        guildId: guild.id,
        userId: user.id,
        userTag: userTag(user),
        accountCreatedAt: userCreatedAt(user),
        memberCount: guild.memberCount,
        sentChannelId: channel.id,
        sentMessageId: messageId,
        createdAt: new Date(),
      },
    })
  } catch (exception) {
    console.error('[SystemBot:WelcomeModule] Welcome-Event konnte nicht gespeichert werden.', exception)
  }
}

// ---------------------------------------------------------------- Nachricht

export function createWelcomeContainer(config: BotConfig, guild: GuildState, user: ApiUser): ApiComponent {
  const accountCreatedAt = userCreatedAt(user)
  const components: ApiComponent[] = [
    section(
      thumbnail(userAvatarUrl(user), userEffectiveName(user)),
      textDisplay(`${heading(config, 'fib', 'Willkommen', config.design.guildName)}\n${userMention(user.id)}\n-# Mitglied #${guild.memberCount}\n`),
    ),
    divider(),
    textDisplay('Schön, dass du da bist. Schau dich in Ruhe um und mach dich mit ' + config.design.guildName + ' vertraut.'),
    // Die Eckdaten bleiben bewusst eine einzige Subtext-Zeile.
    textDisplay(`-# Account erstellt ${discordDate(accountCreatedAt)} • ${discordRelative(accountCreatedAt)} • ID ${user.id}`),
  ]
  return container(components, 'WELCOME')
}

export function createWelcomeMessage(config: BotConfig, guild: GuildState, user: ApiUser): MessagePayload {
  return {
    components: [createWelcomeContainer(config, guild, user)],
    componentsV2: true,
    // JDA: setAllowedMentions(EnumSet.of(USER)) (+ mentionUsers bei welcome.mention-user)
    allowed_mentions: { parse: ['users'] },
  }
}

// ---------------------------------------------------------------- Modul

export class WelcomeModule extends BotModule {
  static commandData(): SlashCommand {
    const welcomeChannel = opt.channel('channel', '📁 Channel für Willkommensnachrichten', true, { channel_types: [ChannelType.GUILD_TEXT, ChannelType.GUILD_ANNOUNCEMENT] })
    return slash('welcome', '👤 Welcome-Modul verwalten', [
      sub('setup', '⚙️ Welcome-Channel setzen', [welcomeChannel, opt.boolean('enabled', '✅ Welcome-Modul aktivieren oder deaktivieren', false)]),
      sub('test', '🧪 Test-Willkommensnachricht in den Welcome-Channel senden', [opt.user('user', '👤 Nutzer für die Testnachricht', false)]),
      sub('status', '📁 Aktuelle Welcome-Konfiguration anzeigen'),
    ])
  }

  async onGuildMemberJoin(member: CachedMember) {
    const config = this.config()
    const guild = this.client.cache.guild(member.guildId)
    if (!guild) return
    let settings: WelcomeSettings
    try {
      settings = (await findSettings(guild.id)) ?? defaults(guild.id, config)
    } catch (exception) {
      this.log.error('Welcome-Konfiguration konnte nicht geladen werden.', exception)
      return
    }
    if (!settings.enabled) return

    const channelId = effectiveChannelId(settings, config)
    if (isBlankId(channelId)) {
      this.log.warn(`Kein Welcome-Channel für Guild ${guild.id} gesetzt.`)
      return
    }
    const channel = this.messageChannel(guild.id, channelId)
    if (!channel) {
      this.log.warn(`Welcome-Channel ${channelId} wurde in Guild ${guild.id} nicht gefunden.`)
      return
    }
    try {
      const message = await this.client.sendMessage(channel.id, createWelcomeMessage(config, guild, member.user))
      await insertWelcomeLog(guild, channel, member.user, message.id)
    } catch (exception) {
      this.log.error('Welcome-Nachricht konnte nicht gesendet werden.', exception)
    }
  }

  async onSlashCommand(interaction: Interaction) {
    if (interaction.name !== 'welcome') return
    if (!(await this.ensureManager(interaction))) return
    const config = this.config()
    try {
      switch (interaction.subcommandName) {
        case 'setup': await this.setupWelcome(interaction); break
        case 'test': await this.testWelcome(interaction); break
        case 'status': await this.showWelcomeStatus(interaction); break
      }
    } catch (exception) {
      this.log.error('Welcome-Command konnte nicht verarbeitet werden.', exception)
      await this.reply(interaction, error(config, 'Unerwarteter Fehler beim Ausführen des Commands.'))
    }
  }

  private statusBody(config: BotConfig, settings: WelcomeSettings) {
    return `${config.emojis.markdown('folder')} \`Welcome:\` ${channelMention(effectiveChannelId(settings, config))}\n`
      + `${config.emojis.markdown('success')} \`Status:\` \`${settings.enabled ? 'aktiv' : 'inaktiv'}\`\n`
  }

  private async setupWelcome(interaction: Interaction) {
    const guildId = interaction.guildId!
    const config = this.config()
    let settings = (await findSettings(guildId)) ?? defaults(guildId, config)
    settings = { ...settings, channelId: interaction.getOption('channel')!.getAsChannel().id }
    const enabledOption = interaction.getOption('enabled')
    if (enabledOption) settings = { ...settings, enabled: enabledOption.getAsBoolean() }
    await saveSettings(settings)
    await this.reply(interaction, success(config, this.statusBody(config, settings)))
  }

  private async testWelcome(interaction: Interaction) {
    const guild = interaction.guild
    if (!guild) return
    const config = this.config()
    const settings = (await findSettings(guild.id)) ?? defaults(guild.id, config)
    const channelId = effectiveChannelId(settings, config)
    if (isBlankId(channelId)) {
      await this.reply(interaction, error(config, 'Es ist noch kein `Welcome-Channel` gesetzt. Nutze zuerst `/welcome setup`.'))
      return
    }
    const channel = this.messageChannel(guild.id, channelId)
    if (!channel) {
      await this.reply(interaction, error(config, 'Der gespeicherte Welcome-Channel wurde nicht gefunden: `' + channelId + '`.'))
      return
    }
    const userOption = interaction.getOption('user')
    const user = userOption ? userOption.getAsUser() : interaction.user

    await interaction.deferReply(true)
    const hook = interaction.getHook()
    try {
      const message = await this.client.sendMessage(channel.id, createWelcomeMessage(config, guild, user))
      await insertWelcomeLog(guild, channel, user, message.id)
      await hook.sendMessage({ components: [success(config, config.emojis.markdown('success') + ' • Test-Welcome wurde in ' + channelMentionOf(channel) + ' gesendet.')], componentsV2: true }, true)
    } catch (exception) {
      this.log.error('Test-Welcome konnte nicht gesendet werden.', exception)
      await hook.sendMessage({ components: [error(config, 'Die Test-Welcome-Nachricht konnte nicht gesendet werden.')], componentsV2: true }, true)
    }
  }

  private async showWelcomeStatus(interaction: Interaction) {
    const guildId = interaction.guildId!
    const config = this.config()
    const settings = (await findSettings(guildId)) ?? defaults(guildId, config)
    await this.reply(interaction, systemContainer(config, title(config, 'settings', 'Welcome', 'Status'), this.statusBody(config, settings), 'WELCOME'))
  }
}
