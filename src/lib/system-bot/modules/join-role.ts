import { prisma } from '@/lib/prisma'
import type { BotConfig } from '../config'
import { opt, slash, sub, type SlashCommand } from '../commands'
import type { CachedMember } from '../discord/cache'
import type { Interaction } from '../discord/interaction'
import { Permission } from '../discord/permissions'
import { BotModule } from '../module'
import { error, systemContainer, title } from '../ui'
import { joinIds, roleMention, splitIds } from '../util/text'

const COMMAND = 'joinrole'

export type JoinRoleSettings = { guildId: string; enabled: boolean; roleIds: string[] }

async function findSettings(guildId: string): Promise<JoinRoleSettings> {
  const row = await prisma.botJoinRoleSettings.findUnique({ where: { guildId } })
  return row ? { guildId, enabled: row.enabled, roleIds: splitIds(row.roleIds) } : { guildId, enabled: false, roleIds: [] }
}

async function saveSettings(settings: JoinRoleSettings) {
  const data = { enabled: settings.enabled, roleIds: joinIds(settings.roleIds) || null, updatedAt: new Date() }
  await prisma.botJoinRoleSettings.upsert({ where: { guildId: settings.guildId }, create: { guildId: settings.guildId, ...data }, update: data })
}

function roleMentions(roleIds: string[]) {
  return roleIds.length ? roleIds.map(roleMention).join(', ') : '`keine`'
}

export class JoinRoleModule extends BotModule {
  static commandData(): SlashCommand {
    const role = opt.role('rolle', 'Rolle, die neue Member automatisch bekommen', true)
    const enabled = opt.boolean('enabled', 'Join-Role aktivieren oder deaktivieren', true)
    return slash(COMMAND, 'Join-Rollen verwalten', [
      sub('add', 'Join-Rolle hinzufügen', [role]),
      sub('remove', 'Join-Rolle entfernen', [role]),
      sub('enable', 'Join-Role aktivieren oder deaktivieren', [enabled]),
      sub('status', 'Join-Role-Konfiguration anzeigen'),
    ])
  }

  async onGuildMemberJoin(member: CachedMember) {
    let settings: JoinRoleSettings
    try {
      settings = await findSettings(member.guildId)
    } catch (exception) {
      this.log.error('Join-Role-Konfiguration konnte nicht geladen werden.', exception)
      return
    }
    if (!settings.enabled || settings.roleIds.length === 0) return

    const self = this.client.selfMember(member.guildId)
    if (!self || !this.client.hasPermission(self, Permission.MANAGE_ROLES)) {
      this.log.warn('Join-Role konnte nicht vergeben werden: MANAGE_ROLES fehlt.')
      return
    }

    for (const roleId of settings.roleIds) {
      const role = this.client.cache.role(member.guildId, roleId)
      if (!role) {
        this.log.warn(`Join-Role ${roleId} wurde in Guild ${member.guildId} nicht gefunden.`)
        continue
      }
      if (!this.client.canInteractRole(self, role)) {
        this.log.warn(`Join-Role ${roleId} konnte nicht vergeben werden: Rollen-Hierarchie.`)
        continue
      }
      this.client.addRole(member.guildId, member.user.id, role.id, 'Join-Role')
        .then(() => this.log.info(`Join-Role ${role.id} an ${member.user.id} vergeben.`))
        .catch((err) => this.log.warn(`Join-Role ${role.id} konnte nicht an ${member.user.id} vergeben werden.`, err))
    }
  }

  async onSlashCommand(interaction: Interaction) {
    if (interaction.name !== COMMAND) return
    if (!(await this.ensureManager(interaction))) return
    const config = this.config()
    try {
      const guildId = interaction.guildId!
      switch (interaction.subcommandName) {
        case 'add': {
          const role = interaction.getOption('rolle')!.getAsRole()
          const settings = await findSettings(guildId)
          const roleIds = settings.roleIds.includes(role.id) ? settings.roleIds : [...settings.roleIds, role.id]
          const updated = { ...settings, roleIds, enabled: true }
          await saveSettings(updated)
          await this.reply(interaction, this.statusContainer(config, updated))
          break
        }
        case 'remove': {
          const role = interaction.getOption('rolle')!.getAsRole()
          const settings = await findSettings(guildId)
          const updated = { ...settings, roleIds: settings.roleIds.filter((id) => id !== role.id) }
          await saveSettings(updated)
          await this.reply(interaction, this.statusContainer(config, updated))
          break
        }
        case 'enable': {
          const updated = { ...(await findSettings(guildId)), enabled: interaction.getOption('enabled')!.getAsBoolean() }
          await saveSettings(updated)
          await this.reply(interaction, this.statusContainer(config, updated))
          break
        }
        case 'status':
          await this.reply(interaction, this.statusContainer(config, await findSettings(guildId)))
          break
      }
    } catch (exception) {
      this.log.error('Join-Role-Command konnte nicht verarbeitet werden.', exception)
      await this.reply(interaction, error(config, 'Unerwarteter Fehler beim Ausführen des Commands.'))
    }
  }

  private statusContainer(config: BotConfig, settings: JoinRoleSettings) {
    return systemContainer(config, title(config, 'user', 'Join-Role', 'Status'),
      `${config.emojis.markdown('settings')} \`Status:\` \`${settings.enabled ? 'aktiv' : 'inaktiv'}\`\n`
      + `${config.emojis.markdown('staff')} \`Rollen:\` ${roleMentions(settings.roleIds)}\n`)
  }
}
