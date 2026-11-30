import { prisma } from '@/lib/prisma'
import type { BotConfig } from '../config'
import { opt, slash, sub, type SlashCommand } from '../commands'
import { textDisplay } from '../discord/components'
import type { Interaction } from '../discord/interaction'
import { ErrorCode, isDiscordError } from '../discord/rest'
import type { ApiComponent, ApiMessage, MessagePayload } from '../discord/types'
import { ChannelType } from '../discord/types'
import { BotModule, UserError } from '../module'
import { container, error, success, systemContainer, title } from '../ui'
import { channelMention, isBlankId } from '../util/text'

const COMMAND = 'feedback'

/** Feedback-Channel mit einer Anleitung, die immer ganz unten klebt. */
export type FeedbackSettings = { guildId: string; enabled: boolean; channelId: string; messageId: string }

const active = (settings: FeedbackSettings) => settings.enabled && !!settings.channelId.trim()

async function findSettings(guildId: string): Promise<FeedbackSettings> {
  const row = await prisma.botFeedbackSettings.findUnique({ where: { guildId } })
  return row
    ? { guildId, enabled: row.enabled, channelId: row.channelId ?? '', messageId: row.messageId ?? '' }
    : { guildId, enabled: false, channelId: '', messageId: '' }
}

async function saveSettings(settings: FeedbackSettings) {
  const data = { enabled: settings.enabled, channelId: settings.channelId || null, messageId: settings.messageId || null, updatedAt: new Date() }
  await prisma.botFeedbackSettings.upsert({ where: { guildId: settings.guildId }, create: { guildId: settings.guildId, ...data }, update: data })
}

export function feedbackPanelContainer(config: BotConfig): ApiComponent {
  return container([
    textDisplay('### `💬` Feedback an das FIB\n'
      + 'Lob oder Kritik? Erwähne den Agenten mit `@Name` (oder nenne Dienstnummer/Datum), '
      + 'beschreib kurz die Situation und bleib sachlich.\n'
      + '```text\n'
      + 'Agent: @Name (optional)\n'
      + 'Datum / Situation:\n'
      + 'Was war gut / was kann besser werden:\n'
      + '```\n'
      + `-# ${config.emojis.markdown('warning')} Beschwerden gehören in ein Ticket unter **Beschwerde / Meldung**.\n`),
  ], 'FEEDBACK')
}

export function feedbackPanelMessage(config: BotConfig): MessagePayload {
  // Die Beispiel-Erwähnung in der Anleitung darf niemanden pingen.
  return { components: [feedbackPanelContainer(config)], componentsV2: true, allowed_mentions: { parse: [] } }
}

export class FeedbackModule extends BotModule {
  /** Channels, deren Sticky gerade verschoben wird. */
  private readonly moving = new Set<string>()

  static commandData(): SlashCommand {
    const channel = opt.channel('channel', 'Feedback-Channel', true, { channel_types: [ChannelType.GUILD_TEXT, ChannelType.GUILD_ANNOUNCEMENT] })
    const enabled = opt.boolean('enabled', 'Feedback-Sticky aktivieren oder deaktivieren', false)
    return slash(COMMAND, '💬 Feedback-Sticky verwalten', [
      sub('setup', '⚙️ Feedback-Channel einrichten', [channel, enabled]),
      sub('panel', '📌 Feedback-Anleitung neu ans Ende setzen'),
      sub('status', '📁 Feedback-Konfiguration anzeigen'),
    ])
  }

  async onReady() {
    for (const guild of this.client.cache.guilds.values()) {
      try {
        const settings = await findSettings(guild.id)
        if (active(settings)) void this.moveToBottom(guild.id, settings)
      } catch (exception) {
        this.log.warn('Feedback-Konfiguration konnte beim Start nicht geladen werden.', exception)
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
        case 'panel': await this.refresh(interaction); break
        case 'status': await this.reply(interaction, statusContainer(config, await findSettings(interaction.guildId!))); break
      }
    } catch (exception) {
      if (exception instanceof UserError) {
        await this.reply(interaction, error(config, exception.message))
        return
      }
      this.log.error('Feedback-Command konnte nicht verarbeitet werden.', exception)
      await this.reply(interaction, error(config, 'Unerwarteter Fehler beim Ausführen des Commands.'))
    }
  }

  async onMessageReceived(message: ApiMessage) {
    // Eigene Nachrichten ignorieren, sonst verschiebt die neue Anleitung sich selbst endlos.
    if (!message.guild_id || message.webhook_id || message.author.bot) return
    try {
      const settings = await findSettings(message.guild_id)
      if (active(settings) && settings.channelId === message.channel_id) void this.moveToBottom(message.guild_id, settings)
    } catch (exception) {
      this.log.error('Feedback-Konfiguration konnte für neue Nachricht nicht geladen werden.', exception)
    }
  }

  private async setup(interaction: Interaction) {
    const guildId = interaction.guildId!
    const previous = await findSettings(guildId)
    const channel = this.messageChannel(guildId, interaction.getOption('channel')?.getAsChannel().id)
    if (!channel) throw new UserError('Bitte wähle einen Text-Channel aus.')
    const enabled = interaction.getOption('enabled')?.getAsBoolean() ?? true

    const channelChanged = previous.channelId !== channel.id
    let settings: FeedbackSettings = { ...previous, channelId: channel.id, messageId: channelChanged ? '' : previous.messageId, enabled }
    await saveSettings(settings)

    // Anleitung im alten Channel aufräumen, bzw. beim Deaktivieren entfernen.
    if (channelChanged || !enabled) {
      void this.deleteMessage(guildId, previous.channelId, previous.messageId)
      if (!enabled) {
        settings = { ...settings, messageId: '' }
        await saveSettings(settings)
      }
    }
    if (active(settings)) void this.moveToBottom(guildId, settings)
    await this.reply(interaction, statusContainer(this.config(), settings))
  }

  private async refresh(interaction: Interaction) {
    const config = this.config()
    const settings = await findSettings(interaction.guildId!)
    if (!active(settings)) {
      await this.reply(interaction, error(config, 'Der Feedback-Sticky ist nicht eingerichtet oder deaktiviert. Nutze `/feedback setup`.'))
      return
    }
    void this.moveToBottom(interaction.guildId!, settings)
    await this.reply(interaction, success(config, 'Feedback-Anleitung wurde neu ans Ende gesetzt.'))
  }

  private async moveToBottom(guildId: string, settings: FeedbackSettings) {
    const channel = this.messageChannel(guildId, settings.channelId)
    if (!channel) {
      this.log.warn(`Feedback-Channel ${settings.channelId} wurde in Guild ${guildId} nicht gefunden.`)
      return
    }
    const key = `${guildId}:${channel.id}`
    if (this.moving.has(key)) return
    this.moving.add(key)

    try {
      if (!isBlankId(settings.messageId)) {
        try {
          await this.client.deleteMessage(channel.id, settings.messageId)
        } catch (err) {
          if (!isDiscordError(err, ErrorCode.UNKNOWN_MESSAGE)) this.log.warn('Alte Feedback-Anleitung konnte nicht gelöscht werden.', err)
        }
      }
      try {
        const message = await this.client.sendMessage(channel.id, feedbackPanelMessage(this.config()))
        try {
          await saveSettings({ ...settings, channelId: channel.id, messageId: message.id })
        } catch (exception) {
          this.log.warn('Message-ID der Feedback-Anleitung konnte nicht gespeichert werden.', exception)
        }
      } catch (err) {
        this.log.warn('Feedback-Anleitung konnte nicht gesendet werden.', err)
      }
    } finally {
      this.moving.delete(key)
    }
  }

  private async deleteMessage(guildId: string, channelId: string, messageId: string) {
    if (isBlankId(channelId) || isBlankId(messageId)) return
    const channel = this.messageChannel(guildId, channelId)
    if (!channel) return
    try {
      await this.client.deleteMessage(channel.id, messageId)
    } catch (err) {
      if (!isDiscordError(err, ErrorCode.UNKNOWN_MESSAGE)) this.log.warn('Feedback-Anleitung konnte nicht gelöscht werden.', err)
    }
  }
}

function statusContainer(config: BotConfig, settings: FeedbackSettings) {
  return systemContainer(config, title(config, 'document', 'Feedback', 'Status'),
    `${config.emojis.markdown('settings')} \`Status:\` \`${settings.enabled ? 'aktiv' : 'inaktiv'}\`\n`
    + `${config.emojis.markdown('folder')} \`Channel:\` ${channelMention(settings.channelId)}\n`
    + `${config.emojis.markdown('document')} \`Anleitung:\` \`${isBlankId(settings.messageId) ? 'nicht gesetzt' : settings.messageId}\`\n`,
    'FEEDBACK')
}
