import type { BotConfig, ConfigService } from './config'
import type { DiscordClient } from './discord/client'
import type { CachedMember } from './discord/cache'
import type { Interaction } from './discord/interaction'
import type { ApiChannel, ApiComponent } from './discord/types'
import { isMessageChannelType } from './discord/types'
import { Permission } from './discord/permissions'
import { error as errorContainer } from './ui'

export { UserError } from './errors'

/** Gemeinsamer Zustand aller Module. */
export type BotContext = {
  client: DiscordClient
  configService: ConfigService
}

/**
 * Basisklasse der Module (Java: ListenerAdapter + gemeinsame Hilfen der Module).
 */
export abstract class BotModule {
  protected readonly log: { info: (...args: unknown[]) => void; warn: (...args: unknown[]) => void; error: (...args: unknown[]) => void }

  constructor(protected readonly bot: BotContext) {
    const prefix = `[SystemBot:${this.constructor.name}]`
    this.log = {
      info: (...args) => console.log(prefix, ...args),
      warn: (...args) => console.warn(prefix, ...args),
      error: (...args) => console.error(prefix, ...args),
    }
  }

  protected get client() {
    return this.bot.client
  }

  protected get configService() {
    return this.bot.configService
  }

  protected config(): BotConfig {
    return this.bot.configService.current()
  }

  /** Ephemere Components-V2-Antwort, je nach Zustand als Antwort oder Followup. */
  protected async reply(interaction: Interaction, container: ApiComponent) {
    try {
      if (interaction.isAcknowledged()) {
        await interaction.getHook().sendMessage({ components: [container], componentsV2: true }, true)
        return
      }
      await interaction.reply({ components: [container], componentsV2: true }, true)
    } catch (error) {
      this.log.warn('Antwort konnte nicht gesendet werden:', error)
    }
  }

  /** Prüft Server-Kontext und Verwaltungsrechte; antwortet selbst, wenn etwas fehlt. */
  protected async ensureManager(interaction: Interaction) {
    const config = this.config()
    if (!interaction.isFromGuild()) {
      await this.reply(interaction, errorContainer(config, 'Diese Commands funktionieren nur auf einem Server.'))
      return false
    }
    if (!canManage(this.client, interaction.member, config)) {
      await this.reply(interaction, errorContainer(config, config.emojis.markdown('warning') + ' • Dir fehlt die Berechtigung für dieses Bot-System.'))
      return false
    }
    return true
  }

  /** Text-/Thread-Channel eines Servers (JDA: Guild#getChannelById(GuildMessageChannel.class, id)). */
  protected messageChannel(guildId: string | null | undefined, channelId: string | null | undefined): ApiChannel | null {
    if (!guildId || !channelId) return null
    const channel = this.client.cache.channel(channelId)
    if (!channel || channel.guild_id !== guildId || !isMessageChannelType(channel.type)) return null
    return channel
  }
}

/** Java: PermissionService#canManage */
export function canManage(client: DiscordClient, member: CachedMember | null | undefined, config: BotConfig) {
  if (!member) return false
  if (config.permissions.ownerUserIds.includes(member.user.id)) return true
  if (member.roles.some((roleId) => config.permissions.adminRoleIds.includes(roleId))) return true
  if (client.isOwner(member)) return true
  if (client.hasPermission(member, Permission.ADMINISTRATOR)) return true
  return config.permissions.allowManageServer && client.hasPermission(member, Permission.MANAGE_SERVER)
}
