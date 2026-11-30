import fs from 'node:fs/promises'
import path from 'node:path'
import type { BotConfig } from '../config'
import { choices, opt, slash, sub, type SlashCommand } from '../commands'
import type { CachedMember, GuildState } from '../discord/cache'
import { compareRoles } from '../discord/cache'
import { channelTypeName, memberEffectiveName } from '../discord/entities'
import type { Interaction } from '../discord/interaction'
import type { ApiChannel, ApiRole } from '../discord/types'
import { ChannelType, isThreadType } from '../discord/types'
import { BotModule } from '../module'
import { error, success, systemContainer, title } from '../ui'

const COMMAND = 'backup'
const DIFF_EXAMPLES = 8
const CURRENT_VERSION = 2
/** JDA Role.DEFAULT_COLOR_RAW – Rolle ohne Farbe. */
const DEFAULT_COLOR_RAW = 0x1fffffff

const VERIFICATION_LEVELS = ['NONE', 'LOW', 'MEDIUM', 'HIGH', 'VERY_HIGH']

type GuildSettingsEntry = { name: string; verificationLevel: string; afkTimeoutSeconds: number; boostTier: number; afkChannelId?: string; systemChannelId?: string }
type RoleEntry = { id: string; name: string; position: number; colorRaw: number; hoisted: boolean; mentionable: boolean; managed: boolean; publicRole: boolean; permissionsRaw: number }
type MemberEntry = { id: string; effectiveName: string; roleIds: string[] }
type OverrideEntry = { type: 'role' | 'member'; holderId: string; allowedRaw: number; deniedRaw: number }
type ChannelEntry = { id: string; name: string; type: string; position: number; parentId?: string; topic?: string; nsfw: boolean; slowmode: number; overrides: OverrideEntry[] }

/**
 * Vollständiges Server-Backup (Version 2, kompatibel zu den Dateien des Java-Bots).
 */
export type BackupModel = {
  version: number
  guildId: string
  guildName: string
  createdAt: string
  type: string
  settings?: GuildSettingsEntry
  roles?: RoleEntry[]
  members?: MemberEntry[]
  channels?: ChannelEntry[]
}

const rolesOf = (backup: BackupModel) => backup.roles ?? []
const membersOf = (backup: BackupModel) => backup.members ?? []
const channelsOf = (backup: BackupModel) => backup.channels ?? []

/** Rollen in JDA-Reihenfolge (höchste zuerst, @everyone zuletzt) mit JDA-Positionen. */
function jdaRoles(guild: GuildState) {
  const sorted = [...guild.roles.values()].filter((role) => role.id !== guild.id).sort(compareRoles)
  const list = sorted.map((role, index) => ({ role, position: sorted.length - 1 - index }))
  const everyone = guild.roles.get(guild.id)
  if (everyone) list.push({ role: everyone, position: -1 })
  return list
}

const colorRaw = (role: ApiRole) => role.color ? role.color : DEFAULT_COLOR_RAW
const colorFromRaw = (raw: number) => raw === DEFAULT_COLOR_RAW ? 0 : raw & 0xffffff

/** Channels ohne Threads, sortiert wie JDA Guild#getChannels (nach Kategorie und Position). */
function guildChannels(guild: GuildState) {
  return [...guild.channels.values()].filter((channel) => !isThreadType(channel.type))
}

export function captureBackup(guild: GuildState, members: CachedMember[], type: string, memberRoleOrder: (member: CachedMember) => ApiRole[]): BackupModel {
  const raw = guild.raw
  const settings: GuildSettingsEntry = {
    name: guild.name,
    verificationLevel: VERIFICATION_LEVELS[raw.verification_level ?? 0] ?? 'UNKNOWN',
    afkTimeoutSeconds: raw.afk_timeout ?? 300,
    boostTier: raw.premium_tier ?? 0,
  }
  if (raw.afk_channel_id) settings.afkChannelId = raw.afk_channel_id
  if (raw.system_channel_id) settings.systemChannelId = raw.system_channel_id

  return {
    version: CURRENT_VERSION,
    guildId: guild.id,
    guildName: guild.name,
    createdAt: new Date().toISOString(),
    type,
    settings,
    roles: jdaRoles(guild).map(({ role, position }) => ({
      id: role.id,
      name: role.name,
      position,
      colorRaw: colorRaw(role),
      hoisted: role.hoist,
      mentionable: role.mentionable,
      managed: role.managed,
      publicRole: role.id === guild.id,
      permissionsRaw: Number(BigInt(role.permissions)),
    })),
    members: members.map((member) => ({
      id: member.user.id,
      effectiveName: memberEffectiveName(member),
      roleIds: memberRoleOrder(member).filter((role) => !role.managed).map((role) => role.id),
    })),
    channels: guildChannels(guild).map((channel) => {
      const entry: ChannelEntry = {
        id: channel.id,
        name: channel.name ?? '',
        type: channelTypeName(channel.type).toLowerCase(),
        position: channel.position ?? 0,
        nsfw: !!channel.nsfw,
        slowmode: channel.rate_limit_per_user ?? 0,
        overrides: (channel.permission_overwrites ?? [])
          .filter((overwrite) => overwrite.type === 0 ? guild.roles.has(overwrite.id) : guild.members.has(overwrite.id))
          .map((overwrite) => ({
            type: overwrite.type === 0 ? 'role' as const : 'member' as const,
            holderId: overwrite.id,
            allowedRaw: Number(BigInt(overwrite.allow)),
            deniedRaw: Number(BigInt(overwrite.deny)),
          })),
      }
      if (channel.parent_id && channel.type !== ChannelType.GUILD_CATEGORY) entry.parentId = channel.parent_id
      if (channel.type === ChannelType.GUILD_TEXT || channel.type === ChannelType.GUILD_ANNOUNCEMENT) {
        if (channel.topic !== null && channel.topic !== undefined) entry.topic = channel.topic
      }
      return entry
    }),
  }
}

type RestoreResult = { updatedRoles: number; createdRoles: number; changedMembers: number; permissionOverrides: number; channelSettings: number; skipped: number }

// ---------------------------------------------------------------- Modul

export class BackupModule extends BotModule {
  private timer: ReturnType<typeof setInterval> | null = null

  static commandData(): SlashCommand {
    const name = opt.string('name', 'Dateiname oder Backup-ID aus /backup list', true, { min_length: 3, max_length: 120 })
    const scope = opt.string('bereich', 'Was wiederhergestellt wird (Standard: alles)', false, {
      choices: choices(['Alles', 'alles'], ['Nur Rollen', 'rollen'], ['Nur Channel-Rechte', 'rechte'], ['Nur Mitglieder-Rollen', 'member-rollen'], ['Nur Channel-Einstellungen', 'channels']),
    })
    return slash(COMMAND, '💾 Server-Backups verwalten', [
      sub('create', '💾 Backup sofort erstellen'),
      sub('list', '📁 Backups anzeigen'),
      sub('status', '⚙️ Backup-System anzeigen'),
      sub('diff', '🔍 Änderungen gegenüber einem Backup anzeigen', [name]),
      sub('load', '♻️ Backup laden, nur Server-Owner', [name, scope]),
      sub('delete', '🗑️ Backup löschen, nur Server-Owner', [name]),
    ])
  }

  onReady() {
    const config = this.config()
    if (!config.backup.enabled || this.timer) return
    const run = async () => {
      const current = this.config()
      if (!current.backup.enabled) return
      for (const guild of this.client.cache.guilds.values()) {
        if (current.guildId.trim() && current.guildId !== guild.id) continue
        try {
          const file = await this.createBackup(guild, current, 'auto')
          this.log.info(`Automatisches Backup erstellt: ${file}`)
        } catch (exception) {
          this.log.error(`Automatisches Backup für ${guild.name} konnte nicht erstellt werden.`, exception)
        }
      }
    }
    const start = setTimeout(() => {
      void run()
      this.timer = setInterval(() => void run(), config.backup.intervalMinutes * 60_000)
      this.timer.unref?.()
    }, 60_000)
    start.unref?.()
  }

  onShutdown() {
    if (this.timer) clearInterval(this.timer)
  }

  async onSlashCommand(interaction: Interaction) {
    if (interaction.name !== COMMAND) return
    if (!(await this.ensureManager(interaction))) return
    switch (interaction.subcommandName) {
      case 'create': await this.create(interaction); break
      case 'list': await this.list(interaction); break
      case 'status': await this.status(interaction); break
      case 'diff': await this.diff(interaction); break
      case 'load': await this.load(interaction); break
      case 'delete': await this.delete(interaction); break
    }
  }

  private async sendHook(interaction: Interaction, component: ReturnType<typeof success>) {
    await interaction.getHook().sendMessage({ components: [component], componentsV2: true }, true).catch(() => undefined)
  }

  private async create(interaction: Interaction) {
    const config = this.config()
    await interaction.deferReply(true)
    try {
      const file = await this.createBackup(interaction.guild!, config, 'manual')
      const model = await this.readBackup(file)
      await this.sendHook(interaction, success(config,
        `${config.emojis.markdown('verified')} • Backup wurde erstellt.\n`
        + `${config.emojis.markdown('settings')} \`Datei:\` \`${path.basename(file)}\`\n`
        + `${config.emojis.markdown('shield')} \`Rollen:\` \`${rolesOf(model).length}\`  ${config.emojis.markdown('folder')} \`Channels:\` \`${channelsOf(model).length}\`  ${config.emojis.markdown('user')} \`Mitglieder:\` \`${membersOf(model).length}\`\n`))
    } catch (exception) {
      this.log.error('Backup konnte nicht erstellt werden.', exception)
      await this.sendHook(interaction, error(config, 'Backup konnte nicht erstellt werden. Prüfe Bot-Rechte und Logs.'))
    }
  }

  private async list(interaction: Interaction) {
    const config = this.config()
    try {
      const backups = await this.backupFiles(config, interaction.guildId!)
      if (backups.length === 0) {
        await this.reply(interaction, systemContainer(config, title(config, 'settings', 'Backups', 'Liste'), config.emojis.markdown('warning') + ' `Keine Backups gefunden.`'))
        return
      }
      const body = backups.slice(0, 15).map((file) => config.emojis.markdown('settings') + ' `' + path.basename(file) + '`').join('\n')
      await this.reply(interaction, systemContainer(config, title(config, 'settings', 'Backups', 'Liste'), body))
    } catch (exception) {
      this.log.error('Backups konnten nicht gelesen werden.', exception)
      await this.reply(interaction, error(config, 'Backups konnten nicht gelesen werden.'))
    }
  }

  private async status(interaction: Interaction) {
    const config = this.config()
    await this.reply(interaction, systemContainer(config, title(config, 'settings', 'Backups', 'Status'),
      `${config.emojis.markdown('settings')} \`Auto-Backups:\` \`${config.backup.enabled ? 'aktiv' : 'deaktiviert'}\`\n`
      + `${config.emojis.markdown('settings')} \`Intervall:\` \`${config.backup.intervalMinutes} Minuten\`\n`
      + `${config.emojis.markdown('settings')} \`Aufbewahrung:\` \`${config.backup.keepCount} Backups\`\n`
      + `${config.emojis.markdown('settings')} \`Ordner:\` \`${path.resolve(/*turbopackIgnore: true*/ process.cwd(), config.backup.directory)}\`\n`
      + `${config.emojis.markdown('document')} \`Erfasst:\` \`Rollen, Mitglieder-Rollen, Channel-Struktur, Rechte, Server-Einstellungen\`\n`
      + `${config.emojis.markdown('shield')} \`Restore:\` \`nur Server-Owner, bereichsweise wählbar\`\n`))
  }

  private async diff(interaction: Interaction) {
    const config = this.config()
    const name = interaction.getOption('name')?.getAsString().trim() ?? ''
    await interaction.deferReply(true)
    try {
      const file = await this.resolveBackup(config, interaction.guildId!, name)
      if (!file) {
        await this.sendHook(interaction, error(config, 'Backup wurde nicht gefunden. Nutze `/backup list`.'))
        return
      }
      const model = await this.readBackup(file)
      if (!model || model.guildId !== interaction.guildId) {
        await this.sendHook(interaction, error(config, 'Backup passt nicht zu diesem Server.'))
        return
      }
      await this.sendHook(interaction, systemContainer(config, title(config, 'settings', 'Backup-Vergleich', path.basename(file)), this.renderDiff(config, interaction.guild!, model, file)))
    } catch (exception) {
      this.log.error('Backup-Vergleich fehlgeschlagen.', exception)
      await this.sendHook(interaction, error(config, 'Vergleich fehlgeschlagen. Prüfe die Logs.'))
    }
  }

  private async delete(interaction: Interaction) {
    const config = this.config()
    const member = interaction.member
    if (!member || !this.client.isOwner(member)) {
      await this.reply(interaction, error(config, config.emojis.markdown('warning') + ' • Nur der Server-Owner darf Backups löschen.'))
      return
    }
    try {
      const file = await this.resolveBackup(config, interaction.guildId!, interaction.getOption('name')?.getAsString().trim() ?? '')
      if (!file) {
        await this.reply(interaction, error(config, 'Backup wurde nicht gefunden. Nutze `/backup list`.'))
        return
      }
      await fs.rm(file, { force: true })
      await this.reply(interaction, success(config, `${config.emojis.markdown('verified')} • Backup \`${path.basename(file)}\` wurde gelöscht.`))
    } catch (exception) {
      this.log.error('Backup konnte nicht gelöscht werden.', exception)
      await this.reply(interaction, error(config, 'Backup konnte nicht gelöscht werden.'))
    }
  }

  private async load(interaction: Interaction) {
    const config = this.config()
    const member = interaction.member
    if (!member || !this.client.isOwner(member)) {
      await this.reply(interaction, error(config, config.emojis.markdown('warning') + ' • Nur der Server-Owner darf Backups laden.'))
      return
    }
    const name = interaction.getOption('name')?.getAsString().trim() ?? ''
    const scope = interaction.getOption('bereich')?.getAsString().trim() || 'alles'
    await interaction.deferReply(true)
    try {
      const file = await this.resolveBackup(config, interaction.guildId!, name)
      if (!file) {
        await this.sendHook(interaction, error(config, 'Backup wurde nicht gefunden. Nutze `/backup list`.'))
        return
      }
      const result = await this.restoreBackup(interaction.guild!, file, scope)
      await this.sendHook(interaction, success(config,
        `${config.emojis.markdown('verified')} • Backup wurde geladen (\`${scope}\`).\n`
        + `${config.emojis.markdown('shield')} \`Rollen aktualisiert:\` \`${result.updatedRoles}\`\n`
        + `${config.emojis.markdown('shield')} \`Rollen erstellt:\` \`${result.createdRoles}\`\n`
        + `${config.emojis.markdown('user')} \`Mitglieder-Rollen geändert:\` \`${result.changedMembers}\`\n`
        + `${config.emojis.markdown('settings')} \`Channel-Rechte gesetzt:\` \`${result.permissionOverrides}\`\n`
        + `${config.emojis.markdown('folder')} \`Channel-Einstellungen:\` \`${result.channelSettings}\`\n`
        + `${config.emojis.markdown('warning')} \`Übersprungen:\` \`${result.skipped}\`\n`))
    } catch (exception) {
      this.log.error('Backup konnte nicht geladen werden.', exception)
      await this.sendHook(interaction, error(config, 'Backup konnte nicht geladen werden. Prüfe Bot-Rechte, Rollenhierarchie und Logs.'))
    }
  }

  // ---------------------------------------------------------------- Dateien

  private backupDirectory(config: BotConfig, guildId: string) {
    return path.resolve(/*turbopackIgnore: true*/ process.cwd(), config.backup.directory, guildId)
  }

  async createBackup(guild: GuildState, config: BotConfig, type: string) {
    const backup = captureBackup(guild, [...guild.members.values()], type, (member) => this.client.cache.memberRoles(member))
    const directory = this.backupDirectory(config, guild.id)
    await fs.mkdir(directory, { recursive: true })
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)
    const file = path.join(directory, `${guild.id}-${stamp}-${type}.json`)
    await fs.writeFile(file, JSON.stringify(backup, null, 2), 'utf8')
    await this.pruneBackups(config, guild.id)
    return file
  }

  private async readBackup(file: string) {
    return JSON.parse(await fs.readFile(file, 'utf8')) as BackupModel
  }

  private async resolveBackup(config: BotConfig, guildId: string, name: string) {
    let fileName = path.basename(name)
    if (!fileName.endsWith('.json')) fileName += '.json'
    return (await this.backupFiles(config, guildId)).find((file) => path.basename(file) === fileName) ?? null
  }

  private async pruneBackups(config: BotConfig, guildId: string) {
    const backups = await this.backupFiles(config, guildId)
    for (const file of backups.slice(config.backup.keepCount)) await fs.rm(file, { force: true })
  }

  private async backupFiles(config: BotConfig, guildId: string) {
    const directory = this.backupDirectory(config, guildId)
    let names: string[]
    try {
      names = await fs.readdir(directory)
    } catch {
      return []
    }
    return names
      .filter((name) => name.startsWith(guildId + '-') && name.endsWith('.json'))
      .sort()
      .reverse()
      .map((name) => path.join(directory, name))
  }

  // ---------------------------------------------------------------- Wiederherstellen

  private async restoreBackup(guild: GuildState, file: string, scope: string): Promise<RestoreResult> {
    const backup = await this.readBackup(file)
    if (!backup || backup.guildId !== guild.id) throw new Error('Backup passt nicht zu diesem Server.')
    const all = scope === 'alles'
    const counts = { updated: 0, created: 0, skipped: 0 }
    const rolesByOldId = await this.resolveRoles(guild, backup, all || scope === 'rollen', counts)
    const changedMembers = all || scope === 'member-rollen' ? await this.restoreMemberRoles(guild, backup, rolesByOldId) : 0
    const permissionOverrides = all || scope === 'rechte' ? await this.restorePermissionOverrides(guild, backup, rolesByOldId) : 0
    const channelSettings = all || scope === 'channels' ? await this.restoreChannelSettings(guild, backup) : 0
    return { updatedRoles: counts.updated, createdRoles: counts.created, changedMembers, permissionOverrides, channelSettings, skipped: counts.skipped }
  }

  private async resolveRoles(guild: GuildState, backup: BackupModel, modify: boolean, counts: { updated: number; created: number; skipped: number }) {
    const rolesByOldId = new Map<string, ApiRole>()
    const current = jdaRoles(guild).map(({ role }) => role)
    for (const entry of [...rolesOf(backup)].sort((a, b) => a.position - b.position)) {
      if (entry.publicRole) {
        const publicRole = guild.roles.get(guild.id)!
        if (modify) {
          await this.client.modifyRole(guild.id, publicRole.id, { permissions: String(entry.permissionsRaw) })
          counts.updated++
        }
        rolesByOldId.set(entry.id, publicRole)
        continue
      }
      if (entry.managed) {
        counts.skipped++
        continue
      }
      let role: ApiRole | null = guild.roles.get(entry.id) ?? null
      if (!role) role = current.find((candidate) => candidate.name === entry.name && !candidate.managed && candidate.id !== guild.id) ?? null
      if (!modify) {
        if (role) rolesByOldId.set(entry.id, role)
        continue
      }
      const body = { name: entry.name, color: colorFromRaw(entry.colorRaw), hoist: entry.hoisted, mentionable: entry.mentionable, permissions: String(entry.permissionsRaw) }
      if (!role) {
        role = await this.client.createRole(guild.id, body)
        counts.created++
      } else {
        role = await this.client.modifyRole(guild.id, role.id, body)
        counts.updated++
      }
      rolesByOldId.set(entry.id, role)
    }
    return rolesByOldId
  }

  private async restoreMemberRoles(guild: GuildState, backup: BackupModel, rolesByOldId: Map<string, ApiRole>) {
    const savedMembers = new Map<string, MemberEntry>()
    for (const member of membersOf(backup)) if (!savedMembers.has(member.id)) savedMembers.set(member.id, member)
    const backupRoleIds = new Set(rolesOf(backup).map((role) => role.id))
    const mappedIds = new Set([...rolesByOldId.values()].map((role) => role.id))
    let changedMembers = 0
    for (const member of [...guild.members.values()]) {
      const saved = savedMembers.get(member.user.id)
      if (!saved) continue
      const targetRoles = [...new Map(saved.roleIds
        .map((id) => rolesByOldId.get(id))
        .filter((role): role is ApiRole => !!role && role.id !== guild.id && !role.managed)
        .map((role) => [role.id, role])).values()]
      const currentBackedUp = member.roles
        .map((id) => guild.roles.get(id))
        .filter((role): role is ApiRole => !!role && (backupRoleIds.has(role.id) || mappedIds.has(role.id)) && !role.managed)
      let changed = false
      for (const role of targetRoles) {
        if (!member.roles.includes(role.id)) {
          await this.client.addRole(guild.id, member.user.id, role.id)
          changed = true
        }
      }
      for (const role of currentBackedUp) {
        if (!targetRoles.some((target) => target.id === role.id)) {
          await this.client.removeRole(guild.id, member.user.id, role.id)
          changed = true
        }
      }
      if (changed) changedMembers++
    }
    return changedMembers
  }

  private async restorePermissionOverrides(guild: GuildState, backup: BackupModel, rolesByOldId: Map<string, ApiRole>) {
    let restored = 0
    for (const entry of channelsOf(backup)) {
      const channel = guild.channels.get(entry.id)
      if (!channel || isThreadType(channel.type)) continue
      for (const override of entry.overrides ?? []) {
        if (override.type === 'role') {
          const role = rolesByOldId.get(override.holderId)
          if (!role) continue
          await this.client.putOverwrite(channel.id, role.id, 0, BigInt(override.allowedRaw), BigInt(override.deniedRaw))
          restored++
          continue
        }
        if (!guild.members.has(override.holderId)) continue
        await this.client.putOverwrite(channel.id, override.holderId, 1, BigInt(override.allowedRaw), BigInt(override.deniedRaw))
        restored++
      }
    }
    return restored
  }

  private async restoreChannelSettings(guild: GuildState, backup: BackupModel) {
    let restored = 0
    for (const entry of channelsOf(backup)) {
      const channel: ApiChannel | undefined = guild.channels.get(entry.id)
      if (!channel) continue
      const changes: Record<string, unknown> = {}
      if ((channel.name ?? '') !== entry.name) changes.name = entry.name
      const slowmodeCapable = [ChannelType.GUILD_TEXT, ChannelType.GUILD_VOICE, ChannelType.GUILD_STAGE_VOICE, ChannelType.GUILD_FORUM, ChannelType.GUILD_MEDIA].includes(channel.type as 0)
      if (slowmodeCapable && (channel.rate_limit_per_user ?? 0) !== entry.slowmode) changes.rate_limit_per_user = entry.slowmode
      const nsfwCapable = channel.type !== ChannelType.GUILD_CATEGORY
      if (nsfwCapable && !!channel.nsfw !== entry.nsfw) changes.nsfw = entry.nsfw
      const topicCapable = channel.type === ChannelType.GUILD_TEXT || channel.type === ChannelType.GUILD_ANNOUNCEMENT
      if (entry.topic !== undefined && entry.topic !== null && topicCapable && (channel.topic ?? null) !== entry.topic) changes.topic = entry.topic
      if (Object.keys(changes).length) {
        await this.client.modifyChannel(channel.id, changes)
        restored++
      }
    }
    return restored
  }

  // ---------------------------------------------------------------- Vergleich

  private renderDiff(config: BotConfig, guild: GuildState, backup: BackupModel, file: string) {
    const backupRoleIds = new Set(rolesOf(backup).map((role) => role.id))
    const currentRoles = jdaRoles(guild).map(({ role }) => role)
    const rolesRemoved = rolesOf(backup).filter((role) => !role.managed && !role.publicRole && !guild.roles.has(role.id)).map((role) => role.name)
    const rolesAdded = currentRoles.filter((role) => !role.managed && role.id !== guild.id && !backupRoleIds.has(role.id)).map((role) => role.name)
    const rolesChanged = rolesOf(backup).filter((role) => {
      const current = guild.roles.get(role.id)
      return !!current && (current.name !== role.name || colorRaw(current) !== role.colorRaw || Number(BigInt(current.permissions)) !== role.permissionsRaw)
    }).map((role) => role.name)

    const channels = guildChannels(guild)
    const backupChannelIds = new Set(channelsOf(backup).map((channel) => channel.id))
    const currentChannels = new Map(channels.map((channel) => [channel.id, channel]))
    const channelsRemoved = channelsOf(backup).filter((channel) => !currentChannels.has(channel.id)).map((channel) => channel.name)
    const channelsAdded = channels.filter((channel) => !backupChannelIds.has(channel.id)).map((channel) => channel.name ?? '')
    const channelsRenamed = channelsOf(backup)
      .filter((channel) => currentChannels.has(channel.id) && currentChannels.get(channel.id)!.name !== channel.name)
      .map((channel) => channel.name + ' → ' + currentChannels.get(channel.id)!.name)

    const memberChanges = this.countMemberChanges(guild, backup)
    if (!rolesChanged.length && !rolesRemoved.length && !rolesAdded.length && !channelsRenamed.length && !channelsRemoved.length && !channelsAdded.length && memberChanges === 0) {
      return config.emojis.markdown('verified') + ' • Keine Unterschiede – der Server entspricht dem Backup `' + path.basename(file) + '`.'
    }

    const section = (labelText: string, items: string[]) => {
      if (!items.length) return ''
      const shown = items.slice(0, DIFF_EXAMPLES).map((item) => '`' + item + '`').join(', ')
      const suffix = items.length > DIFF_EXAMPLES ? ' … (+' + (items.length - DIFF_EXAMPLES) + ')' : ''
      return config.emojis.markdown('up') + ' **' + items.length + ' ' + labelText + ':** ' + shown + suffix + '\n'
    }
    let body = `${config.emojis.markdown('settings')} \`Erstellt:\` \`${backup.createdAt ?? 'unbekannt'}\`\n`
      + `${config.emojis.markdown('document')} \`Version:\` \`${backup.version}\`\n\n`
    body += `### ${config.emojis.markdown('shield')} Rollen\n` + section('geändert', rolesChanged) + section('im Backup, jetzt gelöscht', rolesRemoved) + section('neu seit Backup', rolesAdded)
    body += `\n### ${config.emojis.markdown('folder')} Channels\n` + section('umbenannt', channelsRenamed) + section('im Backup, jetzt gelöscht', channelsRemoved) + section('neu seit Backup', channelsAdded)
    body += `\n### ${config.emojis.markdown('user')} Mitglieder\n`
      + config.emojis.markdown(memberChanges === 0 ? 'verified' : 'warning') + ' `' + memberChanges + ' Mitglieder` haben abweichende Rollen.\n'
    return body
  }

  private countMemberChanges(guild: GuildState, backup: BackupModel) {
    const saved = new Map<string, Set<string>>()
    for (const member of membersOf(backup)) if (!saved.has(member.id)) saved.set(member.id, new Set(member.roleIds))
    let changes = 0
    for (const member of guild.members.values()) {
      const roles = saved.get(member.user.id)
      if (!roles) continue
      const current = new Set(member.roles.filter((id) => guild.roles.has(id) && !guild.roles.get(id)!.managed))
      if (current.size !== roles.size || [...current].some((id) => !roles.has(id))) changes++
    }
    return changes
  }
}
