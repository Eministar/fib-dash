import { prisma } from '@/lib/prisma'
import { opt, slash, sub, type SlashCommand } from '../commands'
import type { MemberRemoveEvent, MemberRoleEvent } from '../discord/client'
import type { CachedMember, GuildState } from '../discord/cache'
import { actionRow, divider, entitySelect, EntitySelectTarget, Spacing, textDisplay } from '../discord/components'
import { channelMentionOf, memberEffectiveName } from '../discord/entities'
import type { Interaction } from '../discord/interaction'
import type { ApiComponent, ApiRole, MessagePayload } from '../discord/types'
import { ChannelType } from '../discord/types'
import { BotModule, canManage, UserError } from '../module'
import { container, error, heading, success, systemContainer, title } from '../ui'
import { channelMention, isBlankId, joinIds, splitIds } from '../util/text'
import { normalizeText } from './faq'

const COMMAND = 'memberlist'
const ROLE_SELECT_PREFIX = 'memberlist:roles:'
const MEMBERS_PER_ROLE = 20
const MAX_ROLE_SECTION_LENGTH = 3500

export type MemberListSettings = {
  guildId: string
  listKey: string
  title: string
  channelId: string
  messageId: string
  roleIds: string[]
}

// ---------------------------------------------------------------- Speicher

function toSettings(row: { guildId: string; listKey: string; title: string; channelId: string | null; messageId: string | null; roleIds: string | null }): MemberListSettings {
  return { guildId: row.guildId, listKey: row.listKey, title: row.title ?? '', channelId: row.channelId ?? '', messageId: row.messageId ?? '', roleIds: splitIds(row.roleIds) }
}

async function findMemberList(guildId: string, listKey: string) {
  const row = await prisma.botMemberList.findUnique({ where: { guildId_listKey: { guildId, listKey } } })
  return row ? toSettings(row) : null
}

async function listMemberLists(guildId: string) {
  return (await prisma.botMemberList.findMany({ where: { guildId }, orderBy: { title: 'asc' } })).map(toSettings)
}

async function saveMemberList(settings: MemberListSettings) {
  const data = { title: settings.title, channelId: settings.channelId || null, messageId: settings.messageId || null, roleIds: joinIds(settings.roleIds) || null, updatedAt: new Date() }
  await prisma.botMemberList.upsert({
    where: { guildId_listKey: { guildId: settings.guildId, listKey: settings.listKey } },
    create: { guildId: settings.guildId, listKey: settings.listKey, ...data },
    update: data,
  })
}

function listKey(name: string) {
  const sanitized = normalizeText(name).replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-+|-+$/g, '')
  if (!sanitized.trim()) return 'memberliste'
  return sanitized.length > 64 ? sanitized.substring(0, 64).replace(/-+$/, '') : sanitized
}

// ---------------------------------------------------------------- Nachricht

function roles(guild: GuildState, settings: MemberListSettings) {
  return settings.roleIds.map((id) => guild.roles.get(id)).filter((role): role is ApiRole => !!role)
}

const membersWithRole = (members: CachedMember[], role: ApiRole) => members.filter((member) => member.roles.includes(role.id))

function appendLine(state: { text: string }, line: string) {
  if (state.text.length + line.length + 1 > MAX_ROLE_SECTION_LENGTH) return false
  state.text += '\n' + line
  return true
}

function summary(guild: GuildState, settings: MemberListSettings, loadedMembers: CachedMember[]) {
  const roleList = roles(guild, settings)
  const visibleMembers = roleList.reduce((sum, role) => sum + membersWithRole(loadedMembers, role).length, 0)
  return `\`Rollen:\` \`${roleList.length}\`\n`
    + `\`Einträge:\` \`${visibleMembers}\`\n`
    + `\`Server:\` \`${guild.name}\`\n`
}

function roleSections(guild: GuildState, settings: MemberListSettings, loadedMembers: CachedMember[]) {
  const roleList = roles(guild, settings)
  if (roleList.length === 0) return '**Noch keine Rollen ausgewählt.**'
  const state = { text: '' }
  for (const role of roleList) {
    const members = membersWithRole(loadedMembers, role)
      .sort((a, b) => {
        const left = memberEffectiveName(a).toLowerCase()
        const right = memberEffectiveName(b).toLowerCase()
        return left < right ? -1 : left > right ? 1 : 0
      })
    if (state.text) state.text += '\n\n'
    state.text += `<@&${role.id}> **${members.length} Mitglieder**`
    if (members.length === 0) {
      if (!appendLine(state, '> `Keine Mitglieder mit dieser Rolle`')) break
      continue
    }
    for (const member of members.slice(0, MEMBERS_PER_ROLE)) {
      if (!appendLine(state, `<@${member.user.id}>`)) {
        return state.text + '\n' + '`Weitere Einträge ausgeblendet`'
      }
    }
    if (members.length > MEMBERS_PER_ROLE) {
      if (!appendLine(state, '`' + (members.length - MEMBERS_PER_ROLE) + ' weitere Mitglieder`')) break
    }
  }
  return state.text
}

export function memberListContainer(guild: GuildState, settings: MemberListSettings, loadedMembers: CachedMember[]): ApiComponent {
  return container('fib_mitglieder_01', [
    textDisplay(`${heading('fib_mitglieder_01', settings.title)}\n`
      + `**Offizielle Rollenübersicht**\n`
      + '\n'
      + `${summary(guild, settings, loadedMembers)}\n`),
    divider(Spacing.LARGE),
    textDisplay(roleSections(guild, settings, loadedMembers)),
  ])
}

function rolePicker(settings: MemberListSettings): ApiComponent {
  return container('fib_mitglieder_02', [
    textDisplay(`${heading('fib_mitglieder_02', 'Rollen auswählen')}\n`
      + `**Liste:** \`${settings.title}\`\n`
      + '\n'
      + 'Wähle alle Rollen aus, die in dieser Memberliste angezeigt werden sollen. Die Auswahl ersetzt die aktuelle Rollenliste.\n'),
    divider(),
    actionRow(entitySelect(EntitySelectTarget.ROLE, ROLE_SELECT_PREFIX + settings.listKey, { placeholder: 'Rollen für diese Memberliste auswählen', min: 0, max: 25 })),
  ])
}

// ---------------------------------------------------------------- Modul

export class MemberListModule extends BotModule {
  static commandData(): SlashCommand {
    const name = opt.string('name', 'Name der Memberliste', true, { min_length: 2, max_length: 80 })
    const channel = opt.channel('channel', 'Channel für die öffentliche Memberliste', true, { channel_types: [ChannelType.GUILD_TEXT, ChannelType.GUILD_ANNOUNCEMENT] })
    const newName = opt.string('new-name', 'Neuer Name der Memberliste', true, { min_length: 2, max_length: 80 })
    return slash(COMMAND, '👤 Memberlisten verwalten', [
      sub('create', '📋 Memberliste erstellen und senden', [name, channel]),
      sub('configure', '🛡️ Rollen der Memberliste auswählen', [name]),
      sub('rename', '⚙️ Memberliste umbenennen', [name, newName]),
      sub('refresh', '🔄 Memberliste aktualisieren', [name]),
      sub('status', '📁 Memberlisten anzeigen'),
    ])
  }

  async onSlashCommand(interaction: Interaction) {
    if (interaction.name !== COMMAND) return
    if (!(await this.ensureManager(interaction))) return
    try {
      switch (interaction.subcommandName) {
        case 'create': await this.create(interaction); break
        case 'configure': await this.configure(interaction); break
        case 'rename': await this.rename(interaction); break
        case 'refresh': await this.refresh(interaction); break
        case 'status': await this.status(interaction); break
      }
    } catch (exception) {
      this.log.error('Memberlist-Command konnte nicht verarbeitet werden.', exception)
      await this.reply(interaction, error('Unerwarteter Fehler beim Ausführen des Commands.'))
    }
  }

  async onEntitySelect(interaction: Interaction) {
    if (!interaction.customId.startsWith(ROLE_SELECT_PREFIX)) return
    const config = this.config()
    if (!interaction.isFromGuild()) {
      await this.reply(interaction, error('Diese Auswahl funktioniert nur auf einem Server.'))
      return
    }
    if (!canManage(this.client, interaction.member, config)) {
      await this.reply(interaction, error('Dir fehlt die Berechtigung für dieses Bot-System.'))
      return
    }
    const key = interaction.customId.substring(ROLE_SELECT_PREFIX.length)
    try {
      const settings = await findMemberList(interaction.guildId!, key)
      if (!settings) {
        await this.reply(interaction, error('Diese Memberliste wurde nicht gefunden.'))
        return
      }
      const updated = { ...settings, roleIds: [...new Set(interaction.values)] }
      await saveMemberList(updated)
      await interaction.deferEdit()
      const hook = interaction.getHook()
      try {
        await this.refreshSavedMessage(updated)
        await hook.sendMessage({ componentsV2: true, components: [success('Rollen wurden gespeichert und die Memberliste wurde aktualisiert.')] }, true)
      } catch {
        await hook.sendMessage({ componentsV2: true, components: [error('Rollen wurden gespeichert, aber die Memberliste konnte nicht aktualisiert werden.')] }, true)
      }
    } catch (exception) {
      this.log.error('Memberlist-Rollen konnten nicht gespeichert werden.', exception)
      await this.reply(interaction, error('Die Datenbank konnte die Rollen nicht speichern.'))
    }
  }

  onGuildMemberRoleAdd(event: MemberRoleEvent) {
    void this.refreshAffectedLists(event.guildId, event.roles.map((role) => role.id), false)
  }

  onGuildMemberRoleRemove(event: MemberRoleEvent) {
    void this.refreshAffectedLists(event.guildId, event.roles.map((role) => role.id), false)
  }

  onGuildMemberJoin(member: CachedMember) {
    void this.refreshAffectedLists(member.guildId, member.roles, false)
  }

  onGuildMemberRemove(event: MemberRemoveEvent) {
    void this.refreshAffectedLists(event.guildId, [], true)
  }

  onGuildReady(guild: GuildState) {
    void this.refreshAffectedLists(guild.id, [], true)
  }

  private requiredString(interaction: Interaction, name: string) {
    return interaction.getOption(name)?.getAsString().trim() ?? ''
  }

  private async create(interaction: Interaction) {
    const guild = interaction.guild!
    const listTitle = this.requiredString(interaction, 'name')
    const key = listKey(listTitle)
    if (await findMemberList(guild.id, key)) {
      await this.reply(interaction, error('Es gibt bereits eine Memberliste mit diesem Namen. Nutze einen anderen Namen oder `/memberlist configure`.'))
      return
    }
    const channel = this.messageChannel(guild.id, interaction.getOption('channel')?.getAsChannel().id)
    if (!channel) throw new UserError('Option ist kein Text-Channel.')
    const settings: MemberListSettings = { guildId: guild.id, listKey: key, title: listTitle, channelId: channel.id, messageId: '', roleIds: [] }

    await interaction.deferReply(true)
    const hook = interaction.getHook()
    let messageId: string
    try {
      messageId = (await this.client.sendMessage(channel.id, this.listMessage(guild, settings))).id
    } catch (err) {
      this.log.error('Memberliste konnte nicht gesendet werden.', err)
      await hook.sendMessage({ componentsV2: true, components: [error('Die Memberliste konnte nicht gesendet werden.')] }, true)
      return
    }
    try {
      await saveMemberList({ ...settings, channelId: channel.id, messageId })
      await hook.sendMessage({ componentsV2: true, components: [success(`Memberliste wurde in ${channelMentionOf(channel)} erstellt.\n`
        + `Rollen danach mit \`/memberlist configure\` auswählen.\n`)] }, true)
    } catch (exception) {
      this.log.error('Memberliste konnte nicht gespeichert werden.', exception)
      await hook.sendMessage({ componentsV2: true, components: [error('Die Memberliste wurde gesendet, konnte aber nicht gespeichert werden.')] }, true)
    }
  }

  private async configure(interaction: Interaction) {
    const settings = await this.resolveMemberList(interaction.guildId!, this.requiredString(interaction, 'name'))
    if (!settings) {
      await this.reply(interaction, error('Memberliste wurde nicht gefunden.'))
      return
    }
    await this.reply(interaction, rolePicker(settings))
  }

  private async rename(interaction: Interaction) {
    const settings = await this.resolveMemberList(interaction.guildId!, this.requiredString(interaction, 'name'))
    if (!settings) {
      await this.reply(interaction, error('Memberliste wurde nicht gefunden.'))
      return
    }
    const updated = { ...settings, title: this.requiredString(interaction, 'new-name') }
    await saveMemberList(updated)
    await interaction.deferReply(true)
    const hook = interaction.getHook()
    try {
      await this.refreshSavedMessage(updated)
      await hook.sendMessage({ componentsV2: true, components: [success('Memberliste wurde umbenannt und aktualisiert.')] }, true)
    } catch {
      await hook.sendMessage({ componentsV2: true, components: [error('Die Memberliste wurde umbenannt, konnte aber nicht aktualisiert werden.')] }, true)
    }
  }

  private async refresh(interaction: Interaction) {
    const settings = await this.resolveMemberList(interaction.guildId!, this.requiredString(interaction, 'name'))
    if (!settings) {
      await this.reply(interaction, error('Memberliste wurde nicht gefunden.'))
      return
    }
    await interaction.deferReply(true)
    const hook = interaction.getHook()
    try {
      await this.refreshSavedMessage(settings)
      await hook.sendMessage({ componentsV2: true, components: [success('Memberliste wurde aktualisiert.')] }, true)
    } catch {
      await hook.sendMessage({ componentsV2: true, components: [error('Die Memberliste konnte nicht aktualisiert werden.')] }, true)
    }
  }

  private async status(interaction: Interaction) {
    const lists = await listMemberLists(interaction.guildId!)
    if (lists.length === 0) {
      await this.reply(interaction, systemContainer('fib_mitglieder_01', title('Memberlisten', 'Status'), '`Keine Memberliste erstellt.`'))
      return
    }
    const body = lists.map((settings) => '`' + settings.title + '` - ' + channelMention(settings.channelId) + ' - Rollen: `' + settings.roleIds.length + '`').join('\n')
    await this.reply(interaction, systemContainer('fib_mitglieder_01', title('Memberlisten', 'Status'), body))
  }

  private listMessage(guild: GuildState, settings: MemberListSettings): MessagePayload {
    const configured = new Set(roles(guild, settings).map((role) => role.id))
    const members = configured.size ? [...guild.members.values()].filter((member) => member.roles.some((roleId) => configured.has(roleId))) : []
    return { components: [memberListContainer(guild, settings, members)], componentsV2: true }
  }

  /** Aktualisiert die gespeicherte Nachricht; wirft bei Fehlern (für die Antworten der Commands). */
  private async refreshSavedMessage(settings: MemberListSettings) {
    if (isBlankId(settings.channelId) || isBlankId(settings.messageId)) {
      throw new Error('Memberliste hat keinen gespeicherten Channel oder keine gespeicherte Nachricht.')
    }
    const guild = this.client.cache.guild(settings.guildId)
    const channel = this.messageChannel(settings.guildId, settings.channelId)
    if (!guild || !channel) throw new Error('Memberlisten-Channel wurde nicht gefunden.')
    try {
      await this.client.editMessage(channel.id, settings.messageId, this.listMessage(guild, settings))
    } catch (err) {
      this.log.warn('Memberliste konnte nicht aktualisiert werden.', err)
      throw err
    }
  }

  private async refreshAffectedLists(guildId: string, changedRoleIds: string[], refreshAll: boolean) {
    try {
      for (const settings of await listMemberLists(guildId)) {
        if (!refreshAll && !settings.roleIds.some((id) => changedRoleIds.includes(id))) continue
        await this.refreshSavedMessage(settings).catch(() => undefined)
      }
    } catch (exception) {
      this.log.error('Memberlisten konnten nach Mitgliederänderung nicht aktualisiert werden.', exception)
    }
  }

  private async resolveMemberList(guildId: string, name: string) {
    const settings = await findMemberList(guildId, listKey(name))
    if (settings) return settings
    return (await listMemberLists(guildId)).find((list) => list.title.toLowerCase() === name.toLowerCase()) ?? null
  }
}
