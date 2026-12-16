import type { SlashCommand } from './commands'
import legacyCommands from './legacy-commands.json'
import type { BotContext } from './module'
import { AdminLogModule } from './modules/admin-log'
import { ApplicationModule } from './modules/application'
import { AutoBanModule } from './modules/auto-ban'
import { AutoModModule } from './modules/auto-mod'
import { BackupModule } from './modules/backup'
import { TicketModule } from './modules/ticket'
import { PollModule } from './modules/poll'
import { GiveawayModule } from './modules/giveaway'
import { ActivityCheckModule } from './modules/activity-check'
import { AgencyAccessModule } from './modules/agency-access'
import { StatusModule } from './modules/status'
import { FaqModule } from './modules/faq'
import { InfoModule } from './modules/info'
import { FeedbackModule } from './modules/feedback'
import { LawBookModule } from './modules/law-book'
import { GhostPingModule } from './modules/ghost-ping'
import { JoinRoleModule } from './modules/join-role'
import { MemberListModule } from './modules/member-list'
import { ModerationModule } from './modules/moderation'
import { WelcomeModule } from './modules/welcome'
import { SystemModule } from './modules/system'

export const MODULES = [AdminLogModule, ApplicationModule, AutoBanModule, AutoModModule, BackupModule, TicketModule, PollModule, GiveawayModule, ActivityCheckModule, AgencyAccessModule, StatusModule, FaqModule, InfoModule, FeedbackModule, LawBookModule, GhostPingModule, JoinRoleModule, MemberListModule, ModerationModule, WelcomeModule, SystemModule] as const
// Exported from CommandRegistrar.commands() of the original Java bot. This also
// preserves descriptions, option ordering, limits and autocomplete behavior.
export const systemCommands = (): SlashCommand[] => structuredClone(legacyCommands) as SlashCommand[]
export function registerModules(context: BotContext) {
  for (const Module of MODULES) context.client.addHandler(new Module(context))
  context.client.addHandler({
    async onReady() {
      const config = context.configService.current()
      const guild = config.guildId && context.client.cache.guild(config.guildId)
      const base = `/applications/${context.client.applicationId}${guild ? '/guilds/' + guild.id : ''}/commands`
      // Upsert individual commands: unrelated dashboard commands remain registered.
      for (const command of systemCommands()) await context.client.rest.post(base, { body: command })
      const existing = await context.client.rest.get<{ id: string; name: string }[]>(base)
      for (const command of existing) if (command.name === 'warteliste' || command.name === 'sticky') await context.client.rest.delete(base + '/' + command.id)
      console.log(`[SystemBot] ${systemCommands().length} Commands synchronisiert.`)
    },
  })
}
