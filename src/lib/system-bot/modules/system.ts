import { opt, slash, sub } from '../commands'
import { BotModule } from '../module'
import type { Interaction } from '../discord/interaction'
import { success, systemContainer } from '../ui'

export class SystemModule extends BotModule {
  private timer: ReturnType<typeof setInterval> | undefined
  private index = 0
  static commandData() {
    return slash('system', '⚙️ Bot-System verwalten', [sub('reload', 'Konfiguration neu laden'), sub('perms-status', 'Bot-Berechtigungen anzeigen'), ...['role', 'user'].flatMap((type) => ['add', 'remove'].map((action) => sub(`perm-${type}-${action}`, 'Bot-Verwaltungsrechte ändern', [type === 'role' ? opt.role('rolle', 'Rolle mit Bot-Verwaltungsrechten', true) : opt.user('user', 'User mit Bot-Verwaltungsrechten', true)])))])
  }
  private permissionsBody() {
    const p = this.config().permissions
    return `🛡️ \`Admin-Rollen:\` ${p.adminRoleIds.map((id) => `<@&${id}>`).join(', ') || '`keine`'}\n👤 \`Owner-User:\` ${p.ownerUserIds.map((id) => `<@${id}>`).join(', ') || '`keine`'}\n⚙️ \`Manage-Server erlaubt:\` \`${p.allowManageServer ? 'ja' : 'nein'}\``
  }
  async onSlashCommand(i: Interaction) {
    if (i.name !== 'system' || !await this.ensureManager(i)) return
    await i.deferReply(true)
    const command = i.subcommandName ?? ''
    if (command === 'reload') {
      await this.configService.reload()
      this.onReady()
      await this.reply(i, success(this.config(), '⚙️ • Die Konfiguration wurde neu geladen.'))
    } else if (command === 'perms-status') await this.reply(i, systemContainer(this.config(), '🛡️ Berechtigungen · Status', this.permissionsBody()))
    else {
      const role = command.startsWith('perm-role-')
      const key = role ? 'permissions.admin-role-ids' : 'permissions.owner-user-ids'
      const ids = new Set(role ? this.config().permissions.adminRoleIds : this.config().permissions.ownerUserIds)
      const id = i.getOption(role ? 'rolle' : 'user')?.getAsString()
      if (!id) return
      if (command.endsWith('-add')) ids.add(id)
      else ids.delete(id)
      await this.configService.setProperties({ [key]: [...ids].join(',') })
      await this.reply(i, success(this.config(), `Berechtigungen aktualisiert.\n${this.permissionsBody()}`))
    }
  }
  onReady() {
    this.onShutdown()
    const config = this.config()
    if (!config.presence.rotationEnabled) return
    const rotate = () => {
      const ids = new Set<string>()
      for (const guild of this.client.cache.guilds.values()) {
        if (config.guildId && guild.id !== config.guildId) continue
        for (const member of guild.members.values()) if (member.roles.some((id) => config.presence.fibMemberRoleIds.includes(id))) ids.add(member.user.id)
      }
      const activities = [{ name: '🕵️ ' + config.activity, type: 3 }, { name: '🛡️ Fidelity • Bravery • Integrity', type: 0 }, ...(config.presence.fibMemberRoleIds.length ? [{ name: `🕵️ ${ids.size} Agents im Dienst`, type: 3 }, { name: '📻 FIB Funk', type: 2 }] : [{ name: '📡 FIB Dispatch', type: 3 }])]
      this.client.setActivity(activities[this.index++ % activities.length])
    }
    rotate()
    this.timer = setInterval(rotate, config.presence.rotationIntervalSeconds * 1000)
    this.timer.unref?.()
  }
  onShutdown() { if (this.timer) clearInterval(this.timer); this.timer = undefined }
}
