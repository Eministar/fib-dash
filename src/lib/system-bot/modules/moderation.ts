import type { BotConfig } from '../config'
import { choices, opt, slash, sub, type SlashCommand } from '../commands'
import type { CachedMember } from '../discord/cache'
import { actionRow, Buttons, disabled, divider, textDisplay } from '../discord/components'
import { channelMentionOf, userName } from '../discord/entities'
import type { Interaction } from '../discord/interaction'
import { errorText } from '../discord/rest'
import type { ApiComponent, ApiRole } from '../discord/types'
import { isThreadType } from '../discord/types'
import { BotModule } from '../module'
import { container, error, success } from '../ui'

const COMMAND = 'mod'
const MASSROLE_REFRESH_MS = 3_000
/** Interaktionen lassen sich 15 Minuten bearbeiten; mit Puffer. */
const HOOK_LIFETIME_MS = 14 * 60_000
export const BUTTON_CANCEL_PREFIX = 'mod:massrole:cancel:'
const BAR_WIDTH = 20

// ---------------------------------------------------------------- Massenrollen-Job

type JobState = 'LOADING' | 'RUNNING' | 'DONE' | 'CANCELLED' | 'FAILED'

export function bar(done: number, total: number) {
  const filled = total <= 0 ? BAR_WIDTH : Math.floor(done * BAR_WIDTH / total)
  return '█'.repeat(filled) + '░'.repeat(BAR_WIDTH - filled)
}

export function percent(done: number, total: number) {
  return total <= 0 ? 100 : Math.floor(done * 100 / total)
}

export function formatDuration(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (seconds < 60) return seconds + 's'
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`
  return `${Math.floor(seconds / 3600)}h ${String(Math.floor(seconds % 3600 / 60)).padStart(2, '0')}m`
}

export class MassRoleJob {
  private readonly startedAt = Date.now()
  private processed = 0
  private changed = 0
  private failed = 0
  private cancel = false
  private total = 0
  state: JobState = 'LOADING'
  private cancelledBy = ''
  private lastError = ''
  private finishedAt: number | null = null

  constructor(readonly guildId: string, private readonly roleMention: string, readonly add: boolean, private readonly startedById: string) {}

  finished() {
    return this.state === 'DONE' || this.state === 'CANCELLED' || this.state === 'FAILED'
  }

  cancelRequested() {
    return this.cancel
  }

  start(total: number) {
    this.total = total
    this.state = 'RUNNING'
  }

  success() {
    this.changed++
    this.processed++
  }

  failure(message: string | null | undefined) {
    this.failed++
    this.processed++
    this.lastError = message ?? ''
  }

  requestCancel(userId: string) {
    if (this.finished() || this.cancel) return false
    this.cancel = true
    this.cancelledBy = userId
    return true
  }

  finish(state: JobState) {
    this.state = state
    this.finishedAt = Date.now()
  }

  snapshotKey() {
    return `${this.state}:${this.processed}:${this.cancel}`
  }

  private elapsed() {
    return (this.finishedAt ?? Date.now()) - this.startedAt
  }

  private stateLabel() {
    switch (this.state) {
      case 'LOADING': return 'wird vorbereitet'
      case 'RUNNING': return this.cancel ? 'wird abgebrochen' : 'läuft'
      case 'DONE': return 'abgeschlossen'
      case 'CANCELLED': return 'abgebrochen'
      default: return 'fehlgeschlagen'
    }
  }

  private stateEmoji() {
    switch (this.state) {
      case 'LOADING': case 'RUNNING': return '`⏳`'
      case 'DONE': return '`✅`'
      case 'CANCELLED': return '`⏹️`'
      default: return '`⛔`'
    }
  }

  render(config: BotConfig): ApiComponent {
    const done = this.processed
    const all = this.total
    let body = `${config.emojis.markdown('shield')} \`Rolle:\` ${this.roleMention}  •  \`${this.add ? 'hinzufügen' : 'entfernen'}\`\n`
      + `${config.emojis.markdown('user')} \`Gestartet von:\` <@${this.startedById}>\n`
    if (this.state === 'LOADING') {
      body += '\n-# Mitgliederliste wird geladen …'
    } else {
      body += `\n\`${bar(done, all)}\` **${done} / ${all}** (${percent(done, all)} %)\n`
      body += `${config.emojis.markdown('verified')} \`Geändert:\` \`${this.changed}\`  •  ${config.emojis.markdown('warning')} \`Fehlgeschlagen:\` \`${this.failed}\`\n`
      body += `${config.emojis.markdown('calendar')} \`Laufzeit:\` \`${formatDuration(this.elapsed())}\``
      if (this.state === 'RUNNING' && done > 0 && done < all) {
        body += `  •  \`Restzeit:\` \`~${formatDuration(Math.floor(this.elapsed() * (all - done) / done))}\``
      }
    }
    if (this.lastError.trim()) body += '\n-# Letzter Fehler: ' + this.lastError.replaceAll('`', "'")
    if (this.state === 'CANCELLED' && this.cancelledBy.trim()) body += '\n-# Abgebrochen von <@' + this.cancelledBy + '>'
    const children: ApiComponent[] = [
      textDisplay(`### ${this.stateEmoji()} Massenrolle • ${this.stateLabel()}`),
      divider(),
      textDisplay(body.trim()),
    ]
    if (!this.finished()) {
      children.push(actionRow(disabled(Buttons.danger(BUTTON_CANCEL_PREFIX + this.guildId, this.cancel ? 'Wird abgebrochen …' : 'Abbrechen', config.emojis.emoji('error')), this.cancel)))
    }
    return container(children)
  }
}

// ---------------------------------------------------------------- Modul

export class ModerationModule extends BotModule {
  /** Letzte Massenaktion je Guild – laufend oder abgeschlossen. */
  private readonly massRoleJobs = new Map<string, MassRoleJob>()

  static commandData(): SlashCommand {
    const target = opt.string('ziel', 'Auf wen die Rolle angewendet wird', false, { choices: choices(['Alle Mitglieder', 'alle'], ['Nur Menschen', 'menschen'], ['Nur Bots', 'bots']) })
    const withRole = opt.role('mit-rolle', 'Nur Mitglieder mit dieser Rolle', false)
    const withoutRole = opt.role('ohne-rolle', 'Nur Mitglieder ohne diese Rolle', false)
    return slash(COMMAND, '🛠️ Moderationswerkzeuge', [
      sub('massrole-add', '🚀 Rolle an viele Mitglieder vergeben', [opt.role('rolle', 'Rolle, die vergeben wird', true), target, withRole, withoutRole]),
      sub('massrole-remove', '🧹 Rolle vielen Mitgliedern entziehen', [opt.role('rolle', 'Rolle, die entzogen wird', true), target, withRole, withoutRole]),
      sub('massrole-status', '📊 Live-Stand der aktuellen Massenaktion anzeigen'),
      sub('kick', '👢 Mitglied kicken', [opt.user('user', 'Mitglied', true), opt.string('grund', 'Grund', false)]),
      sub('ban', '🔨 Mitglied bannen', [opt.user('user', 'Mitglied', true), opt.string('grund', 'Grund', false), opt.integer('loeschtage', 'Tage an Nachrichten löschen (0-7)', false, { min_value: 0, max_value: 7 })]),
      sub('unban', '♻️ Bann aufheben', [opt.string('user-id', 'User-ID', true), opt.string('grund', 'Grund', false)]),
      sub('timeout', '⏳ Mitglied stummschalten (Timeout)', [opt.user('user', 'Mitglied', true), opt.integer('minuten', 'Dauer in Minuten (1-40320)', true, { min_value: 1, max_value: 40320 }), opt.string('grund', 'Grund', false)]),
      sub('untimeout', '✅ Timeout aufheben', [opt.user('user', 'Mitglied', true)]),
      sub('clear', '🧽 Nachrichten löschen', [opt.integer('anzahl', 'Anzahl (1-100)', true, { min_value: 1, max_value: 100 }), opt.user('user', 'Nur Nachrichten dieses Users', false)]),
      sub('slowmode', '🐌 Slowmode setzen', [opt.integer('sekunden', 'Sekunden (0-21600)', true, { min_value: 0, max_value: 21600 }), opt.channel('channel', 'Channel (Standard: aktueller)', false)]),
      sub('nick', '✏️ Nickname ändern', [opt.user('user', 'Mitglied', true), opt.string('name', 'Neuer Name (leer = zurücksetzen)', false)]),
    ])
  }

  async onSlashCommand(interaction: Interaction) {
    if (interaction.name !== COMMAND) return
    if (!(await this.ensureManager(interaction))) return
    switch (interaction.subcommandName) {
      case 'massrole-add': await this.massRole(interaction, true); break
      case 'massrole-remove': await this.massRole(interaction, false); break
      case 'massrole-status': await this.massRoleStatus(interaction); break
      case 'kick': await this.kick(interaction); break
      case 'ban': await this.ban(interaction); break
      case 'unban': await this.unban(interaction); break
      case 'timeout': await this.timeout(interaction); break
      case 'untimeout': await this.untimeout(interaction); break
      case 'clear': await this.clear(interaction); break
      case 'slowmode': await this.slowmode(interaction); break
      case 'nick': await this.nick(interaction); break
    }
  }

  async onButton(interaction: Interaction) {
    const id = interaction.customId
    if (!id.startsWith(BUTTON_CANCEL_PREFIX) || !interaction.isFromGuild()) return
    if (!(await this.ensureManager(interaction))) return
    const config = this.config()
    const job = this.massRoleJobs.get(id.substring(BUTTON_CANCEL_PREFIX.length))
    if (!job || !job.requestCancel(interaction.user.id)) {
      await this.reply(interaction, error(config, 'Diese Massenaktion läuft nicht mehr.'))
      return
    }
    await interaction.editMessage({ components: [job.render(config)], componentsV2: true, allowed_mentions: { parse: [] } })
  }

  private optionString(interaction: Interaction, key: string, fallback: string) {
    const value = interaction.getOption(key)?.getAsString().trim()
    return value ? value : fallback
  }

  private async massRole(interaction: Interaction, add: boolean) {
    const config = this.config()
    const guildId = interaction.guildId!
    const role = interaction.getOption('rolle')!.getAsRole()
    const self = this.client.selfMember(guildId)
    if (role.managed || role.id === guildId) {
      await this.reply(interaction, error(config, config.emojis.markdown('warning') + ' • Diese Rolle kann nicht über Massenaktionen vergeben werden.'))
      return
    }
    if (!self || !this.client.canInteractRole(self, role)) {
      await this.reply(interaction, error(config, config.emojis.markdown('warning') + ' • Die Rolle steht über meiner höchsten Rolle. Verschiebe meine Bot-Rolle nach oben.'))
      return
    }
    const scope = this.optionString(interaction, 'ziel', 'alle')
    const withRole = interaction.getOption('mit-rolle')?.getAsRole() ?? null
    const withoutRole = interaction.getOption('ohne-rolle')?.getAsRole() ?? null
    const filter = (member: CachedMember) => {
      if (member.user.bot && scope === 'menschen') return false
      if (!member.user.bot && scope === 'bots') return false
      if (withRole && !member.roles.includes(withRole.id)) return false
      if (withoutRole && member.roles.includes(withoutRole.id)) return false
      return add !== member.roles.includes(role.id)
    }

    const previous = this.massRoleJobs.get(guildId)
    if (previous && !previous.finished()) {
      await this.reply(interaction, error(config, config.emojis.markdown('warning') + ' • Auf diesem Server läuft bereits eine Massenaktion. Den Stand siehst du mit `/mod massrole-status`.'))
      return
    }
    const job = new MassRoleJob(guildId, `<@&${role.id}>`, add, interaction.user.id)
    this.massRoleJobs.set(guildId, job)
    try {
      await interaction.deferReply(true)
    } catch {
      if (this.massRoleJobs.get(guildId) === job) this.massRoleJobs.delete(guildId)
      return
    }
    this.watchMassRole(job, interaction)
    void this.runMassRole(guildId, role, filter, job, userName(interaction.user))
  }

  private async runMassRole(guildId: string, role: ApiRole, filter: (member: CachedMember) => boolean, job: MassRoleJob, actorName: string) {
    try {
      const guild = this.client.cache.guild(guildId)
      if (!guild) throw new Error('Server nicht im Cache')
      const members = [...guild.members.values()].filter(filter)
      job.start(members.length)
      for (const member of members) {
        if (job.cancelRequested()) {
          job.finish('CANCELLED')
          return
        }
        try {
          if (job.add) await this.client.addRole(guildId, member.user.id, role.id, 'Massrole von ' + actorName)
          else await this.client.removeRole(guildId, member.user.id, role.id, 'Massrole von ' + actorName)
          job.success()
        } catch (memberError) {
          job.failure(userName(member.user) + ': ' + errorText(memberError))
        }
      }
      job.finish('DONE')
    } catch (exception) {
      this.log.error('Massrole konnte nicht ausgeführt werden.', exception)
      job.failure(errorText(exception))
      job.finish('FAILED')
    }
  }

  private async massRoleStatus(interaction: Interaction) {
    const config = this.config()
    const job = this.massRoleJobs.get(interaction.guildId!)
    if (!job) {
      await this.reply(interaction, error(config, config.emojis.markdown('warning') + ' • Seit dem Start des Bots lief hier noch keine Massenaktion.'))
      return
    }
    await interaction.reply({ components: [job.render(config)], componentsV2: true, allowed_mentions: { parse: [] } }, true)
    if (!job.finished()) this.watchMassRole(job, interaction)
  }

  /** Aktualisiert die private Statusnachricht, bis die Aktion fertig ist (max. 14 Minuten). */
  private watchMassRole(job: MassRoleJob, interaction: Interaction) {
    const watchedSince = Date.now()
    let lastShown = ''
    const hook = interaction.getHook()
    const tick = () => {
      const expired = Date.now() - watchedSince > HOOK_LIFETIME_MS
      const finished = job.finished()
      const key = job.snapshotKey()
      if (!expired && key !== lastShown) {
        lastShown = key
        hook.editOriginal({ components: [job.render(this.config())], componentsV2: true, allowed_mentions: { parse: [] } }).catch(() => undefined)
      }
      if (expired || finished) clearInterval(timer)
    }
    const timer = setInterval(tick, MASSROLE_REFRESH_MS)
    timer.unref?.()
    tick()
  }

  /** Prüft Ziel, Bot-Hierarchie und Moderator-Hierarchie. */
  private async guardTarget(interaction: Interaction, config: BotConfig, target: CachedMember | null): Promise<boolean> {
    if (!target) {
      await this.reply(interaction, error(config, config.emojis.markdown('warning') + ' • Mitglied nicht gefunden (evtl. nicht mehr auf dem Server).'))
      return false
    }
    if (this.client.isOwner(target)) {
      await this.reply(interaction, error(config, config.emojis.markdown('warning') + ' • Der Server-Owner kann nicht moderiert werden.'))
      return false
    }
    const self = this.client.selfMember(target.guildId)
    if (!self || !this.client.canInteract(self, target)) {
      await this.reply(interaction, error(config, config.emojis.markdown('warning') + ' • Dieses Mitglied steht über mir in der Rollenhierarchie.'))
      return false
    }
    const moderator = interaction.member
    if (moderator && !this.client.isOwner(moderator) && !this.client.canInteract(moderator, target)) {
      await this.reply(interaction, error(config, config.emojis.markdown('warning') + ' • Dieses Mitglied steht über dir in der Rollenhierarchie.'))
      return false
    }
    return true
  }

  private async kick(interaction: Interaction) {
    const config = this.config()
    const member = interaction.getOption('user')!.getAsMember()
    const reason = this.optionString(interaction, 'grund', 'Kein Grund angegeben')
    if (!(await this.guardTarget(interaction, config, member))) return
    try {
      await this.client.kick(member!.guildId, member!.user.id, reason)
      await this.reply(interaction, success(config, `${config.emojis.markdown('verified')} • <@${member!.user.id}> wurde gekickt.\n${config.emojis.markdown('document')} \`Grund:\` \`${reason}\``))
    } catch (err) {
      await this.reply(interaction, error(config, 'Kick fehlgeschlagen: `' + errorText(err) + '`'))
    }
  }

  private async ban(interaction: Interaction) {
    const config = this.config()
    const option = interaction.getOption('user')!
    const member = option.getAsMember()
    const user = option.getAsUser()
    const reason = this.optionString(interaction, 'grund', 'Kein Grund angegeben')
    const deleteDays = interaction.getOption('loeschtage')?.getAsInt() ?? 0
    if (member && !(await this.guardTarget(interaction, config, member))) return
    try {
      await this.client.ban(interaction.guildId!, user.id, deleteDays * 86_400, reason)
      await this.reply(interaction, success(config, `${config.emojis.markdown('verified')} • <@${user.id}> wurde gebannt.\n${config.emojis.markdown('document')} \`Grund:\` \`${reason}\``))
    } catch (err) {
      await this.reply(interaction, error(config, 'Ban fehlgeschlagen: `' + errorText(err) + '`'))
    }
  }

  private async unban(interaction: Interaction) {
    const config = this.config()
    const userId = this.optionString(interaction, 'user-id', '').replace(/[^0-9]/g, '')
    const reason = this.optionString(interaction, 'grund', 'Kein Grund angegeben')
    if (!userId.trim()) {
      await this.reply(interaction, error(config, config.emojis.markdown('warning') + ' • Ungültige User-ID.'))
      return
    }
    try {
      await this.client.unban(interaction.guildId!, userId, reason)
      await this.reply(interaction, success(config, `${config.emojis.markdown('verified')} • Bann für \`${userId}\` wurde aufgehoben.`))
    } catch (err) {
      await this.reply(interaction, error(config, 'Unban fehlgeschlagen: `' + errorText(err) + '`'))
    }
  }

  private async timeout(interaction: Interaction) {
    const config = this.config()
    const member = interaction.getOption('user')!.getAsMember()
    const minutes = interaction.getOption('minuten')!.getAsInt()
    const reason = this.optionString(interaction, 'grund', 'Kein Grund angegeben')
    if (!(await this.guardTarget(interaction, config, member))) return
    try {
      await this.client.timeout(member!.guildId, member!.user.id, new Date(Date.now() + minutes * 60_000), reason)
      await this.reply(interaction, success(config, `${config.emojis.markdown('verified')} • <@${member!.user.id}> wurde für \`${minutes} Minuten\` stummgeschaltet.\n${config.emojis.markdown('document')} \`Grund:\` \`${reason}\``))
    } catch (err) {
      await this.reply(interaction, error(config, 'Timeout fehlgeschlagen: `' + errorText(err) + '`'))
    }
  }

  private async untimeout(interaction: Interaction) {
    const config = this.config()
    const member = interaction.getOption('user')!.getAsMember()
    if (!member) {
      await this.reply(interaction, error(config, config.emojis.markdown('warning') + ' • Mitglied nicht gefunden.'))
      return
    }
    try {
      await this.client.timeout(member.guildId, member.user.id, null)
      await this.reply(interaction, success(config, `${config.emojis.markdown('verified')} • Timeout für <@${member.user.id}> wurde aufgehoben.`))
    } catch (err) {
      await this.reply(interaction, error(config, 'Aktion fehlgeschlagen: `' + errorText(err) + '`'))
    }
  }

  private async clear(interaction: Interaction) {
    const config = this.config()
    const channel = this.messageChannel(interaction.guildId, interaction.channelId)
    if (!channel) {
      await this.reply(interaction, error(config, config.emojis.markdown('warning') + ' • Nur in Text-Channels möglich.'))
      return
    }
    const amount = interaction.getOption('anzahl')!.getAsInt()
    const filterUser = interaction.getOption('user')?.getAsUser() ?? null
    await interaction.deferReply(true)
    const hook = interaction.getHook()
    try {
      const history = await this.client.fetchMessages(channel.id, { limit: Math.min(100, amount) })
      const cutoff = Date.now() - 14 * 86_400_000
      const toDelete = history
        .filter((message) => !filterUser || message.author.id === filterUser.id)
        .filter((message) => new Date(message.timestamp).getTime() > cutoff)
        .slice(0, amount)
      if (toDelete.length === 0) {
        await hook.sendMessage({ components: [error(config, config.emojis.markdown('warning') + ' • Keine passenden Nachrichten (max. 14 Tage alt) gefunden.')], componentsV2: true }, true)
        return
      }
      // JDA purgeMessages: Massenlöschung, bei einer Nachricht einzeln.
      this.client.bulkDelete(channel.id, toDelete.map((message) => message.id)).catch((err) => this.log.warn('Nachrichten konnten nicht gelöscht werden.', err))
      await hook.sendMessage({ components: [success(config, `${config.emojis.markdown('verified')} • \`${toDelete.length}\` Nachrichten gelöscht.`)], componentsV2: true }, true)
    } catch (err) {
      await hook.sendMessage({ components: [error(config, 'Löschen fehlgeschlagen: `' + errorText(err) + '`')], componentsV2: true }, true)
    }
  }

  private async slowmode(interaction: Interaction) {
    const config = this.config()
    const option = interaction.getOption('channel')
    const channel = (option ? this.messageChannel(interaction.guildId, option.getAsChannel().id) : null)
      ?? this.messageChannel(interaction.guildId, interaction.channelId)
    if (!channel) {
      await this.reply(interaction, error(config, config.emojis.markdown('warning') + ' • Kein gültiger Text-Channel.'))
      return
    }
    if (!(channel.type === 0 || channel.type === 5 || channel.type === 2 || channel.type === 13 || isThreadType(channel.type))) {
      await this.reply(interaction, error(config, config.emojis.markdown('warning') + ' • Dieser Channel-Typ unterstützt keinen Slowmode.'))
      return
    }
    const seconds = interaction.getOption('sekunden')!.getAsInt()
    try {
      await this.client.modifyChannel(channel.id, { rate_limit_per_user: seconds })
      await this.reply(interaction, success(config, `${config.emojis.markdown('verified')} • Slowmode in ${channelMentionOf(channel)} auf \`${seconds} Sekunden\` gesetzt.`))
    } catch (err) {
      await this.reply(interaction, error(config, 'Slowmode fehlgeschlagen: `' + errorText(err) + '`'))
    }
  }

  private async nick(interaction: Interaction) {
    const config = this.config()
    const member = interaction.getOption('user')!.getAsMember()
    if (!member) {
      await this.reply(interaction, error(config, config.emojis.markdown('warning') + ' • Mitglied nicht gefunden.'))
      return
    }
    const self = this.client.selfMember(member.guildId)
    if (!self || !this.client.canInteract(self, member)) {
      await this.reply(interaction, error(config, config.emojis.markdown('warning') + ' • Ich kann diesen Nickname nicht ändern (Rollenhierarchie).'))
      return
    }
    const name = this.optionString(interaction, 'name', '')
    try {
      await this.client.modifyMember(member.guildId, member.user.id, { nick: name.trim() ? name : null })
      await this.reply(interaction, success(config, `${config.emojis.markdown('verified')} • Nickname von <@${member.user.id}> wurde ${name.trim() ? 'auf `' + name + '` gesetzt' : 'zurückgesetzt'}.`))
    } catch (err) {
      await this.reply(interaction, error(config, 'Nickname fehlgeschlagen: `' + errorText(err) + '`'))
    }
  }
}
