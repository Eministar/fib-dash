import type { BotConfig } from '../config'
import { choices, opt, slash, sub, type SlashCommand } from '../commands'
import type { CachedMember } from '../discord/cache'
import { divider, Spacing, textDisplay } from '../discord/components'
import { channelMentionOf, roleMentionOf } from '../discord/entities'
import type { Interaction } from '../discord/interaction'
import { isConnectivityError } from '../discord/rest'
import type { ApiChannel, ApiComponent } from '../discord/types'
import { ChannelType } from '../discord/types'
import { BotModule, canManage, UserError } from '../module'
import {
  applicationUnit as normalizeUnit, defaultApplicationSettings, findApplicationSettings, findApplicationUnit, fibUnit, FIB_KEY, GENERAL_CATEGORY,
  isFibUnit, listApplicationUnits, saveApplicationSettings, saveApplicationUnit, UNIT_CATEGORY, UNIT_STATUS, UNIT_STATUS_VALUES, unitStatusFrom,
  type ApplicationSettings, type ApplicationUnit, type ApplicationUnitStatus,
} from '../storage/applications'
import { container, error, success, systemContainer, title } from '../ui'
import { isBlankId, normalizeMultiline, roleMention } from '../util/text'
import { normalizeText } from './faq'

const PANEL_REFRESH_MS = 60_000

// ---------------------------------------------------------------- Panel

function legend() {
  return UNIT_STATUS_VALUES.map((status) => '`' + UNIT_STATUS[status].marker + ' ' + UNIT_STATUS[status].label + '`').join('  •  ')
}

function categoryPosition(category: string) {
  if (category.toLowerCase() === GENERAL_CATEGORY.toLowerCase()) return 0
  if (category.toLowerCase() === UNIT_CATEGORY.toLowerCase()) return 100
  return 50
}

function compareUnits(first: ApplicationUnit, second: ApplicationUnit) {
  if (isFibUnit(first) !== isFibUnit(second)) return isFibUnit(first) ? -1 : 1
  const category = categoryPosition(first.category) - categoryPosition(second.category)
  if (category !== 0) return category
  if (first.position !== second.position) return first.position - second.position
  const a = first.name.toLowerCase()
  const b = second.name.toLowerCase()
  return a < b ? -1 : a > b ? 1 : 0
}

function renderUnits(config: BotConfig, units: ApplicationUnit[]) {
  if (units.length === 0) return config.emojis.markdown('warning') + ' **Aktuell sind keine Bewerbungsbereiche eingerichtet.**'
  const groups = new Map<string, ApplicationUnit[]>()
  for (const unit of [...units].sort(compareUnits)) {
    if (!groups.has(unit.category)) groups.set(unit.category, [])
    groups.get(unit.category)!.push(unit)
  }
  let builder = ''
  for (const [category, group] of groups) {
    if (builder) builder += '\n\n'
    builder += '### ' + category
    for (const unit of [...group].sort(compareUnits)) {
      builder += '\n`' + UNIT_STATUS[unit.status].marker + '` **' + unit.name + '**  `' + UNIT_STATUS[unit.status].panelLabel + '`'
        + (unit.description.trim() ? '\n-# ' + unit.description.trim() : '')
    }
  }
  return builder
}

const clean = (value: string | null | undefined, fallback: string) => !value || !value.trim() ? fallback : value.trim()

export function applicationPanel(config: BotConfig, settings: ApplicationSettings, units: ApplicationUnit[]): ApiComponent {
  return container([
    textDisplay('## ' + clean(settings.panelTitle, 'FIB Bewerbungen') + '\n'
      + clean(settings.panelDescription, 'Hier siehst du, welche Bewerbungen aktuell geöffnet sind.') + '\n'),
    divider(),
    textDisplay(legend()),
    divider(Spacing.LARGE),
    textDisplay(renderUnits(config, units)),
  ], 'APPLICATION')
}

// ---------------------------------------------------------------- Hilfen

function sanitizeKey(rawName: string) {
  const sanitized = normalizeText(rawName).replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-+|-+$/g, '')
  return sanitized.trim() ? sanitized : 'bewerbung'
}

const unitKey = (value: string) => sanitizeKey(value).replaceAll('-', '_')

function statusOption() {
  return opt.string('status', 'Bewerbungsstatus', false, {
    choices: choices(['🟢 Offen', 'OPEN'], ['🟠 Nur schriftliche Bewerbungen', 'WRITTEN_ONLY'], ['🔴 Geschlossen', 'CLOSED']),
  })
}

function roleMentions(roleIds: string[]) {
  return roleIds.length ? roleIds.map(roleMention).join(', ') : '`keine`'
}

const channelMention = (id: string) => isBlankId(id) ? '`nicht gesetzt`' : `<#${id}>`

// ---------------------------------------------------------------- Modul

export class ApplicationModule extends BotModule {
  private timer: ReturnType<typeof setInterval> | null = null

  static commandData(): SlashCommand {
    const textChannels = { channel_types: [ChannelType.GUILD_TEXT, ChannelType.GUILD_ANNOUNCEMENT] }
    const key = opt.string('key', 'Kurzer Unit-Key, z. B. swat oder detective', true, { min_length: 2, max_length: 32, autocomplete: true })
    const optionalKey = opt.string('key', 'Unit-Key. Ohne Angabe: Allgemein FIB', false, { min_length: 2, max_length: 32, autocomplete: true })
    const name = opt.string('name', 'Name der Unit', true, { min_length: 2, max_length: 80 })
    const unitDescription = opt.string('description', 'Beschreibung im Panel', false, { min_length: 1, max_length: 300 })
    const enabled = opt.boolean('enabled', 'Bewerbungen für diese Unit öffnen oder schließen', false)
    const role = opt.role('role', 'Rolle, die den Status dieser Unit verwalten darf', true)
    const category = opt.string('category', 'Panel-Kategorie, z. B. Units, Spezial Units oder Akademie', false, { min_length: 1, max_length: 80 })
    const position = opt.integer('position', 'Reihenfolge im Panel. Kleinere Zahl steht weiter oben.', false)
    const optionalName = opt.string('name', 'Neuer Name der Unit', false, { min_length: 2, max_length: 80 })
    const clearDescription = opt.boolean('clear-description', 'Beschreibung entfernen', false)
    return slash('bewerbung', '📋 Bewerbungsstatus verwalten', [
      sub('setup', '⚙️ Bewerbungsstatus-Panel konfigurieren', [
        opt.channel('panel-channel', 'Channel für das Bewerbungsstatus-Panel', true, textChannels),
        opt.string('title', 'Panel-Titel', false, { min_length: 1, max_length: 100 }),
        opt.string('description', 'Panel-Beschreibung', false, { min_length: 1, max_length: 800 }),
        enabled,
      ]),
      sub('panel', '📨 Gespeichertes Bewerbungsstatus-Panel senden', [opt.channel('channel', 'Optionaler Ziel-Channel', false, textChannels)]),
      sub('status', '📁 Bewerbungsstatus anzeigen'),
      sub('unit-create', '➕ Unit für den Bewerbungsstatus erstellen oder bearbeiten', [key, name, unitDescription, statusOption(), category, position]),
      sub('unit-edit', '✏️ Bestehende Unit bearbeiten', [key, optionalName, unitDescription, clearDescription, statusOption(), category, position]),
      sub('unit-status', '🔓 Bewerbungsstatus für FIB oder Unit setzen', [optionalKey, statusOption()]),
      sub('unit-display', '↕️ Kategorie und Reihenfolge einer Unit setzen', [key, category, position]),
      sub('role-add', '🛡️ Manager-Rolle für FIB oder Unit hinzufügen', [role, optionalKey]),
      sub('role-remove', '🛡️ Manager-Rolle für FIB oder Unit entfernen', [role, optionalKey]),
    ])
  }

  async onReady() {
    await this.refreshAllPanels()
    if (this.timer) return
    this.timer = setInterval(() => void this.refreshAllPanels(), PANEL_REFRESH_MS)
    this.timer.unref?.()
    this.log.info(`Bewerbungsstatus-Panels werden alle ${PANEL_REFRESH_MS / 1000} Sekunden automatisch aktualisiert.`)
  }

  onShutdown() {
    if (this.timer) clearInterval(this.timer)
  }

  async onSlashCommand(interaction: Interaction) {
    if (interaction.name !== 'bewerbung') return
    const config = this.config()
    if (!interaction.isFromGuild()) {
      await this.reply(interaction, error(config, 'Diese Commands funktionieren nur auf einem Server.'))
      return
    }
    try {
      switch (interaction.subcommandName) {
        case 'setup': await this.setup(interaction); break
        case 'panel': await this.sendPanel(interaction); break
        case 'status': await this.status(interaction); break
        case 'unit-create': await this.createUnit(interaction); break
        case 'unit-edit': await this.editUnit(interaction); break
        case 'unit-status': await this.setUnitStatus(interaction); break
        case 'unit-display': await this.setUnitDisplay(interaction); break
        case 'role-add': await this.updateManagerRole(interaction, true); break
        case 'role-remove': await this.updateManagerRole(interaction, false); break
      }
    } catch (exception) {
      this.log.error('Bewerbungsstatus-Command konnte nicht verarbeitet werden.', exception)
      await this.reply(interaction, error(config, 'Unerwarteter Fehler beim Ausführen des Commands.'))
    }
  }

  async onAutocomplete(interaction: Interaction) {
    if (interaction.name !== 'bewerbung' || interaction.getFocusedOption().name !== 'key' || !interaction.isFromGuild()) return
    try {
      const query = interaction.getFocusedOption().value.toLowerCase()
      const units = (await this.applicationUnits(interaction.guildId!)).filter((unit) => !query.trim()
        || unit.unitKey.toLowerCase().includes(query) || unit.name.toLowerCase().includes(query) || UNIT_STATUS[unit.status].label.toLowerCase().includes(query))
      await interaction.replyChoices(units.slice(0, 25).map((unit) => ({
        name: (UNIT_STATUS[unit.status].marker + ' ' + unit.name + ' (' + unit.unitKey + ')').substring(0, 100),
        value: unit.unitKey,
      })))
    } catch (exception) {
      this.log.warn('Bewerbungsstatus-Autocomplete konnte nicht geladen werden.', exception)
      await interaction.replyChoices([]).catch(() => undefined)
    }
  }

  private async requireManage(interaction: Interaction) {
    const config = this.config()
    if (canManage(this.client, interaction.member, config)) return true
    await this.reply(interaction, error(config, config.emojis.markdown('warning') + ' • Dir fehlt die Berechtigung für dieses Bot-System.'))
    return false
  }

  private optionalString(interaction: Interaction, name: string, fallback: string) {
    const option = interaction.getOption(name)
    return option ? normalizeMultiline(option.getAsString()) : fallback
  }

  private optionalInt(interaction: Interaction, name: string, fallback: number) {
    return interaction.getOption(name)?.getAsLong() ?? fallback
  }

  private optionalStatus(interaction: Interaction, fallback: ApplicationUnitStatus) {
    const option = interaction.getOption('status')
    return option ? unitStatusFrom(option.getAsString(), true) : fallback
  }

  private selectedUnitKey(interaction: Interaction) {
    const option = interaction.getOption('key')
    return option ? unitKey(option.getAsString()) : FIB_KEY
  }

  private requiredMessageChannel(interaction: Interaction, name: string): ApiChannel {
    const channel = this.messageChannel(interaction.guildId, interaction.getOption(name)?.getAsChannel().id)
    if (!channel) throw new UserError('Option ist kein Text-Channel.')
    return channel
  }

  private async setup(interaction: Interaction) {
    if (!(await this.requireManage(interaction))) return
    const guildId = interaction.guildId!
    const panelChannel = this.requiredMessageChannel(interaction, 'panel-channel')
    let settings = { ...(await this.applicationSettings(guildId)), panelChannelId: panelChannel.id }
    if (interaction.getOption('title') || interaction.getOption('description')) {
      settings = { ...settings, panelTitle: this.optionalString(interaction, 'title', settings.panelTitle), panelDescription: this.optionalString(interaction, 'description', settings.panelDescription) }
    }
    const enabledOption = interaction.getOption('enabled')
    if (enabledOption) settings = { ...settings, enabled: enabledOption.getAsBoolean() }
    await saveApplicationSettings(settings)
    await this.upsertFibUnit(guildId)
    void this.refreshPanel(guildId)
    await this.reply(interaction, success(this.config(), 'Bewerbungsstatus wurde konfiguriert. Nutze `/bewerbung panel`, um das Panel zu senden.'))
  }

  private async sendPanel(interaction: Interaction) {
    if (!(await this.requireManage(interaction))) return
    const config = this.config()
    const guildId = interaction.guildId!
    const settings = await this.applicationSettings(guildId)
    const channel = interaction.getOption('channel') ? this.requiredMessageChannel(interaction, 'channel') : this.configuredPanelChannel(guildId, settings)
    if (!channel) {
      await this.reply(interaction, error(config, 'Es ist kein gültiger Panel-Channel gesetzt.'))
      return
    }
    await interaction.deferReply(true)
    const hook = interaction.getHook()
    const send = (component: ApiComponent) => hook.sendMessage({ components: [component], componentsV2: true }, true)
    let units: ApplicationUnit[]
    try {
      units = await this.applicationUnits(guildId)
    } catch (exception) {
      this.log.error('Bewerbungsstatus-Panel konnte nicht geladen werden.', exception)
      await send(error(config, 'Die Datenbank konnte das Panel nicht laden.'))
      return
    }
    let messageId: string
    try {
      messageId = (await this.client.sendMessage(channel.id, { components: [applicationPanel(config, settings, units)], componentsV2: true })).id
    } catch (err) {
      this.log.error('Bewerbungsstatus-Panel konnte nicht gesendet werden.', err)
      await send(error(config, 'Das Panel konnte nicht gesendet werden.'))
      return
    }
    try {
      await saveApplicationSettings({ ...settings, panelChannelId: channel.id, panelMessageId: messageId })
      await send(success(config, 'Bewerbungsstatus-Panel wurde gesendet: ' + channelMentionOf(channel)))
    } catch (exception) {
      this.log.error('Bewerbungsstatus-Panel-ID konnte nicht gespeichert werden.', exception)
      await send(error(config, 'Panel wurde gesendet, aber nicht gespeichert.'))
    }
  }

  private async status(interaction: Interaction) {
    if (!(await this.requireManage(interaction))) return
    const config = this.config()
    const settings = await this.applicationSettings(interaction.guildId!)
    const units = await this.applicationUnits(interaction.guildId!)
    let body = `${config.emojis.markdown('settings')} \`System:\` \`${settings.enabled ? 'aktiv' : 'inaktiv'}\`\n`
      + `${config.emojis.markdown('document')} \`Panel:\` ${channelMention(settings.panelChannelId)}\n`
      + `${config.emojis.markdown('shield')} \`Bereiche:\` \`${units.length}\`\n`
    for (const unit of units) {
      body += '\n' + UNIT_STATUS[unit.status].marker + ' `' + unit.unitKey + '` **' + unit.name + '** • Kategorie: `' + unit.category
        + '` • Position: `' + unit.position + '` • Manager: ' + roleMentions(unit.managerRoleIds)
    }
    await this.reply(interaction, systemContainer(config, title(config, 'document', 'Bewerbungen', 'Status'), body, 'APPLICATION'))
  }

  private async createUnit(interaction: Interaction) {
    if (!(await this.requireManage(interaction))) return
    const config = this.config()
    const guildId = interaction.guildId!
    const key = unitKey(interaction.getOption('key')!.getAsString())
    if (key === FIB_KEY) {
      await this.reply(interaction, error(config, '`fib` ist für Allgemein FIB reserviert. Nutze `/bewerbung unit-status`, um FIB zu öffnen oder zu schließen.'))
      return
    }
    const name = interaction.getOption('name')!.getAsString()
    const existing = (await findApplicationUnit(guildId, key))
      ?? normalizeUnit({ guildId, unitKey: key, name, description: '', status: 'OPEN', category: UNIT_CATEGORY, position: 100, managerRoleIds: [], managerUserIds: [] })
    const updated = normalizeUnit({
      ...existing,
      name,
      description: this.optionalString(interaction, 'description', existing.description),
      status: this.optionalStatus(interaction, existing.status),
      category: this.optionalString(interaction, 'category', existing.category),
      position: this.optionalInt(interaction, 'position', existing.position),
    })
    await saveApplicationUnit(updated)
    void this.refreshPanel(guildId)
    await this.reply(interaction, success(config, 'Unit `' + updated.unitKey + '` wurde gespeichert.'))
  }

  private async editUnit(interaction: Interaction) {
    if (!(await this.requireManage(interaction))) return
    const guildId = interaction.guildId!
    const current = await this.applicationUnit(guildId, this.selectedUnitKey(interaction))
    const description = interaction.getOption('clear-description')?.getAsBoolean() ? '' : this.optionalString(interaction, 'description', current.description)
    const updated = normalizeUnit({
      ...current,
      name: this.optionalString(interaction, 'name', current.name),
      description,
      status: this.optionalStatus(interaction, current.status),
      category: this.optionalString(interaction, 'category', current.category),
      position: this.optionalInt(interaction, 'position', current.position),
    })
    await saveApplicationUnit(updated)
    void this.refreshPanel(guildId)
    await this.reply(interaction, success(this.config(), 'Unit `' + updated.unitKey + '` wurde aktualisiert.'))
  }

  private async setUnitStatus(interaction: Interaction) {
    const config = this.config()
    const guildId = interaction.guildId!
    const current = await this.applicationUnit(guildId, this.selectedUnitKey(interaction))
    if (!this.canManageUnit(interaction.member, config, current)) {
      await this.reply(interaction, error(config, 'Dir fehlt die Berechtigung, diesen Bewerbungsstatus zu verwalten.'))
      return
    }
    const status = this.optionalStatus(interaction, 'OPEN')
    const unit = { ...current, status }
    await saveApplicationUnit(unit)
    void this.refreshPanel(guildId)
    await this.reply(interaction, success(config, '`' + unit.name + '` ist jetzt `' + UNIT_STATUS[status].label + '`.'))
  }

  private async setUnitDisplay(interaction: Interaction) {
    if (!(await this.requireManage(interaction))) return
    const guildId = interaction.guildId!
    const current = await this.applicationUnit(guildId, this.selectedUnitKey(interaction))
    const unit = normalizeUnit({
      ...current,
      category: this.optionalString(interaction, 'category', current.category),
      position: this.optionalInt(interaction, 'position', current.position),
    })
    await saveApplicationUnit(unit)
    void this.refreshPanel(guildId)
    await this.reply(interaction, success(this.config(), '`' + unit.name + '` steht jetzt in `' + unit.category + '` auf Position `' + unit.position + '`.'))
  }

  private async updateManagerRole(interaction: Interaction, add: boolean) {
    if (!(await this.requireManage(interaction))) return
    const guildId = interaction.guildId!
    const role = interaction.getOption('role')!.getAsRole()
    let unit = await this.applicationUnit(guildId, this.selectedUnitKey(interaction))
    let roleIds = [...unit.managerRoleIds]
    if (add && !roleIds.includes(role.id)) roleIds.push(role.id)
    if (!add) {
      const index = roleIds.indexOf(role.id)
      if (index >= 0) roleIds = roleIds.filter((_, i) => i !== index)
    }
    unit = { ...unit, managerRoleIds: roleIds }
    await saveApplicationUnit(unit)
    void this.refreshPanel(guildId)
    await this.reply(interaction, success(this.config(), roleMentionOf(role) + (add ? ' darf ' : ' darf nicht mehr ') + '`' + unit.name + '`-Status verwalten.'))
  }

  private async applicationSettings(guildId: string) {
    return (await findApplicationSettings(guildId)) ?? defaultApplicationSettings(guildId)
  }

  private async applicationUnits(guildId: string) {
    await this.upsertFibUnit(guildId)
    return listApplicationUnits(guildId)
  }

  private async applicationUnit(guildId: string, rawKey: string) {
    const key = unitKey(rawKey)
    if (key === FIB_KEY) await this.upsertFibUnit(guildId)
    const unit = await findApplicationUnit(guildId, key)
    if (!unit) throw new UserError('Diese Unit existiert nicht.')
    return unit
  }

  private async upsertFibUnit(guildId: string) {
    if (!(await findApplicationUnit(guildId, FIB_KEY))) await saveApplicationUnit(fibUnit(guildId))
  }

  private async refreshPanel(guildId: string) {
    try {
      const settings = await this.applicationSettings(guildId)
      if (isBlankId(settings.panelChannelId) || isBlankId(settings.panelMessageId)) return
      const channel = this.configuredPanelChannel(guildId, settings)
      if (!channel) return
      const units = await this.applicationUnits(guildId)
      await this.client.editMessage(channel.id, settings.panelMessageId, { components: [applicationPanel(this.config(), settings, units)], componentsV2: true })
    } catch (exception) {
      if (isConnectivityError(exception)) this.log.warn('Bewerbungsstatus-Panel konnte nicht aktualisiert werden — Discord nicht erreichbar.')
      else this.log.warn('Bewerbungsstatus-Panel konnte nicht aktualisiert werden.', exception)
    }
  }

  private async refreshAllPanels() {
    for (const guild of this.client.cache.guilds.values()) await this.refreshPanel(guild.id)
  }

  private canManageUnit(member: CachedMember | null, config: BotConfig, unit: ApplicationUnit) {
    if (canManage(this.client, member, config)) return true
    if (!member) return false
    return member.roles.some((roleId) => unit.managerRoleIds.includes(roleId)) || unit.managerUserIds.includes(member.user.id)
  }

  private configuredPanelChannel(guildId: string, settings: ApplicationSettings) {
    return isBlankId(settings.panelChannelId) ? null : this.messageChannel(guildId, settings.panelChannelId)
  }
}
