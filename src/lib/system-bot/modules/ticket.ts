import { opt, slash, sub } from '../commands'
import { uploadUsable } from '../config'
import type { CachedMember } from '../discord/cache'
import { label, modal, textInput, sanitizeReceivedComponents, walkComponents } from '../discord/components'
import type { Interaction } from '../discord/interaction'
import { Permission } from '../discord/permissions'
import type { ApiChannel, ApiMessage, ApiOverwrite } from '../discord/types'
import { BotModule, canManage, UserError } from '../module'
import * as db from '../storage/tickets'
import { findApplicationSettings, findApplicationUnit } from '../storage/applications'
import * as ui from '../tickets/ticket-support'
import { TranscriptBuilder } from '../tickets/transcript'
import { claimName, composeTicketName, sanitizeChannelName, ticketNameParts } from '../tickets/names'
import { error, success, systemContainer, title } from '../ui'

const READ = Permission.VIEW_CHANNEL | Permission.MESSAGE_HISTORY
const ACCESS = READ | Permission.MESSAGE_SEND | Permission.MESSAGE_ATTACH_FILES | Permission.MESSAGE_EMBED_LINKS | Permission.MESSAGE_ADD_REACTION
const BOT_ACCESS = ACCESS | Permission.MANAGE_CHANNEL | Permission.MANAGE_PERMISSIONS | Permission.MESSAGE_MANAGE
const categoryOption = (required = true) => opt.string('category', 'Ticket-Kategorie', required, { choices: ui.TICKET_CATEGORIES.map((c) => ({ name: c.label, value: c.key })) })
const parentOption = () => opt.channel('ticket-parent', 'Kategorie für Ticket-Channel', false, { channel_types: [4] })
const snippetOption = () => opt.string('name', 'Name des Snippets, z. B. fib-bewerbung', true, { min_length: 2, max_length: 80, autocomplete: true })
type Context = { ticket: db.TicketRecord; channel: ApiChannel; category: ui.TicketCategory; settings: db.TicketCategorySettings }

export class TicketModule extends BotModule {
  private readonly busy = new Set<string>()
  private stopping = false

  static commandData() {
    return slash('ticket', '🎫 Ticketsystem verwalten', [
      sub('setup', 'Ticket-Panel und Standard-Channel einstellen', [opt.channel('panel-channel', 'Channel für das Ticket-Panel', true, { channel_types: [0, 5] }), parentOption(), opt.channel('closed-parent', 'Kategorie für geschlossene Tickets', false, { channel_types: [4] }), opt.channel('log-channel', 'Ticket-Logs'), opt.channel('transcript-channel', 'Ticket-Transkripte'), opt.string('title', 'Panel-Titel', false, { max_length: 100 }), opt.string('description', 'Panel-Beschreibung', false, { max_length: 800 }), opt.boolean('enabled', 'Ticketsystem aktivieren'), opt.boolean('create-categories', 'Kategorien automatisch erstellen')]),
      sub('panel', 'Gespeichertes Ticket-Panel senden', [opt.channel('channel', 'Ziel-Channel', false, { channel_types: [0, 5] })]),
      sub('status', 'Ticket-Konfiguration anzeigen'), sub('category-info', 'Rollen und Personen einer Ticket-Kategorie einsehen', [categoryOption(false)]),
      sub('category', 'Ticket-Kategorie konfigurieren', [categoryOption(), opt.boolean('enabled', 'Kategorie aktivieren'), parentOption(), opt.string('auto-snippet', 'Automatisches Snippet', false, { autocomplete: true }), opt.boolean('clear-auto-snippet', 'Automatisches Snippet entfernen'), opt.boolean('create-category', 'Discord-Kategorie erstellen')]),
      ...['role-add', 'role-remove', 'user-add', 'user-remove'].map((name) => sub(name, 'Zugriff einer Ticket-Kategorie ändern', [categoryOption(), name.startsWith('role') ? opt.role('role', 'Rolle', true) : opt.user('user', 'Person', true)])),
      ...['add', 'remove'].map((name) => sub(name, 'Person im aktuellen Ticket ändern', [opt.user('user', 'Person', true)])),
      ...['add-role', 'remove-role'].map((name) => sub(name, 'Rollenzugriff im aktuellen Ticket ändern', [opt.role('role', 'Rolle', true)])),
      sub('claim', 'Aktuelles Ticket claimen'), sub('changecat', 'Ticket in eine andere Kategorie verschieben', [categoryOption()]),
      sub('set-status', 'Bearbeitungsstatus ändern', [opt.string('status', 'Neuer Bearbeitungsstatus', true, { choices: ui.STATUS_INDICATORS.map((s) => ({ name: s.emoji + ' ' + s.label, value: s.key })) })]),
      sub('rename', 'Aktuelles Ticket umbenennen', [opt.string('name', 'Neuer Channel-Name', true, { min_length: 1, max_length: 80 })]),
      sub('close', 'Aktuelles Ticket schließen', [opt.string('reason', 'Grund', false, { max_length: 400 })]), sub('reopen', 'Geschlossenes Ticket wieder öffnen'), sub('transcript', 'Transkript exportieren'),
      sub('snippet-save', 'Ticket-Snippet erstellen oder überschreiben', [snippetOption(), categoryOption(false)]), sub('snippet-send', 'Snippet im aktuellen Ticket senden', [snippetOption(), opt.string('note', 'Optionaler Hinweis', false, { max_length: 600 })]),
      sub('snippet-list', 'Gespeicherte Ticket-Snippets anzeigen', [categoryOption(false)]), sub('snippet-delete', 'Ticket-Snippet löschen', [snippetOption()]), sub('snippet-defaults', 'Standard-Snippets anlegen', [opt.boolean('overwrite', 'Bestehende Standard-Snippets überschreiben')]),
    ])
  }

  private settings(guildId: string) { return db.findTicketSettings(guildId).then((s) => s ?? db.defaultTicketSettings(guildId, this.config())) }
  private categorySettings(guildId: string, key: string) { return db.findTicketCategorySettings(guildId, key).then((s) => s ?? db.defaultCategorySettings(guildId, key)) }
  private value(i: Interaction, name: string) { return i.getValue(name)?.getAsString().trim() ?? '' }
  private option(i: Interaction, name: string) { return i.getOption(name)?.getAsString() ?? '' }
  private async ok(i: Interaction, text: string) { await this.reply(i, success(this.config(), text)) }
  private async run(i: Interaction, action: () => Promise<void>) {
    try { await action() } catch (exception) {
      if (!(exception instanceof UserError)) this.log.error('Ticket-Aktion fehlgeschlagen', exception)
      await this.reply(i, error(this.config(), exception instanceof UserError ? exception.message : 'Die Ticket-Aktion konnte nicht abgeschlossen werden. Bitte erneut versuchen.'))
    }
  }
  private async exclusive(key: string, action: () => Promise<void>) {
    if (this.busy.has(key)) throw new UserError('Diese Aktion wird gerade ausgeführt. Bitte kurz warten.')
    this.busy.add(key)
    try { await action() } finally { this.busy.delete(key) }
  }
  private manages(member: CachedMember | null, settings: db.TicketCategorySettings) {
    return canManage(this.client, member, this.config()) || !!member && (settings.viewerUserIds.includes(member.user.id) || member.roles.some((id) => settings.viewerRoleIds.includes(id)))
  }
  private async context(i: Interaction, ownerAllowed = false): Promise<Context> {
    const ticket = await db.findTicketByChannel(i.channelId)
    const category = ticket && ui.categoryFromKey(ticket.categoryKey)
    if (!ticket || ticket.guildId !== i.guildId || !category || !i.channel) throw new UserError('Dieser Befehl funktioniert nur in einem Ticket-Channel.')
    const settings = await this.categorySettings(ticket.guildId, ticket.categoryKey)
    if (!this.manages(i.member, settings) && !(ownerAllowed && ticket.ownerId === i.user.id)) throw new UserError('Dir fehlt die Berechtigung für dieses Ticket.')
    return { ticket, category, settings, channel: i.channel }
  }
  private overwrites(guildId: string, settings: db.TicketCategorySettings, ownerId?: string): ApiOverwrite[] {
    const roles = new Set([...this.config().permissions.adminRoleIds, ...settings.viewerRoleIds])
    const users = new Set([...this.config().permissions.ownerUserIds, ...settings.viewerUserIds, ...(ownerId ? [ownerId] : [])])
    const entries: ApiOverwrite[] = [{ id: guildId, type: 0, allow: '0', deny: String(Permission.VIEW_CHANNEL) }]
    for (const id of roles) if (id !== guildId && this.client.cache.role(guildId, id)) entries.push({ id, type: 0, allow: String(ACCESS), deny: '0' })
    for (const id of users) if (/^\d+$/.test(id) && id !== this.client.selfUser?.id) entries.push({ id, type: 1, allow: String(ACCESS), deny: '0' })
    if (this.client.selfUser) entries.push({ id: this.client.selfUser.id, type: 1, allow: String(BOT_ACCESS), deny: '0' })
    return entries
  }
  private setAccess(channelId: string, id: string, type: number, allow = ACCESS, deny = BigInt(0)) {
    return this.client.rest.put(`/channels/${channelId}/permissions/${id}`, { body: { type, allow: String(allow), deny: String(deny) } })
  }
  private async panel(guildId: string, override?: string) {
    const settings = await this.settings(guildId)
    const channelId = override || settings.panelChannelId
    if (!channelId) throw new UserError('Bitte zuerst `/ticket setup` nutzen.')
    const categories = new Map((await db.listTicketCategorySettings(guildId)).map((s) => [s.categoryKey, s]))
    const payload = { components: [ui.ticketPanelContainer(this.config(), settings.panelTitle, settings.panelDescription, categories, ui.waitTimeLine(await db.listAnsweredTickets(guildId, ui.RESPONSE_SAMPLE_SIZE)))], componentsV2: true, allowed_mentions: { parse: [] as never[] } }
    const existing = settings.panelMessageId && channelId === settings.panelChannelId ? await this.client.fetchMessageOrNull(channelId, settings.panelMessageId) : null
    const message = existing ? await this.client.editMessage(channelId, existing.id, payload) : await this.client.sendMessage(channelId, payload)
    await db.saveTicketSettings({ ...settings, panelChannelId: channelId, panelMessageId: message.id })
  }
  async onReady() {
    for (const guild of this.client.cache.guilds.values()) {
      const settings = await this.settings(guild.id)
      if (settings.panelChannelId && settings.panelMessageId) await this.panel(guild.id).catch((e) => this.log.warn('Ticket-Panel konnte nicht aktualisiert werden', e))
      for (const category of ui.TICKET_CATEGORIES) {
        for (const ticket of await db.listTicketsByCategory(guild.id, category.key)) {
          if (this.stopping) return
          const channel = this.client.cache.channel(ticket.channelId)
          if (!channel || channel.type !== 0) continue
          try {
            const name = channel.name ?? ''
            const parts = ticketNameParts(name)
            const currentPrefix = ui.STATUS_INDICATORS.some((status) => (parts.closed ? name.slice(7) : name).startsWith(status.emoji + '│'))
            const normalized = ticket.status === 'CLOSED' ? composeTicketName(true, ui.STATUS_REJECTED, parts.body) : currentPrefix ? name : composeTicketName(parts.closed, ui.STATUS_WAITING, parts.body)
            if (normalized !== name && this.client.hasPermission(this.client.selfMember(guild.id), Permission.MANAGE_CHANNEL)) await this.client.modifyChannel(channel.id, { name: normalized })
            if (ticket.status !== 'OPEN') continue
            const claimed = !!await db.findTicketClaim(channel.id)
            for (const message of await this.client.fetchMessages(channel.id, { limit: 100 })) {
              if (message.author.id !== this.client.selfUser?.id || !message.components?.length) continue
              const components = ui.upgradeTicketControls(this.config(), message.components, claimed)
              if (JSON.stringify(components) !== JSON.stringify(message.components)) await this.client.editMessage(channel.id, message.id, { components: sanitizeReceivedComponents(components), componentsV2: true })
            }
          } catch (exception) { this.log.warn(`Ticket ${ticket.channelId} konnte beim Start nicht aktualisiert werden`, exception) }
        }
      }
    }
  }
  onShutdown() { this.stopping = true }
  async onSlashCommand(i: Interaction) {
    if (i.name !== 'ticket') return
    await this.run(i, async () => {
      if (!i.guildId) throw new UserError('Diese Commands funktionieren nur auf einem Server.')
      const command = i.subcommandName ?? ''
      if (['setup', 'panel', 'status', 'category-info', 'category', 'role-add', 'role-remove', 'user-add', 'user-remove', 'snippet-save', 'snippet-list', 'snippet-delete', 'snippet-defaults'].includes(command)) {
        if (!await this.ensureManager(i)) return
        if (command === 'snippet-save') { await this.snippetModal(i); return }
        await i.deferReply(true)
        await this.configure(i, command)
        return
      }
      await i.deferReply(true)
      await this.action(i, command)
    })
  }
  private async configure(i: Interaction, command: string) {
    const guildId = i.guildId!
    const settings = await this.settings(guildId)
    if (command === 'setup') {
      const pairs = { 'panel-channel': 'panelChannelId', 'ticket-parent': 'ticketParentChannelId', 'closed-parent': 'closedTicketParentChannelId', 'log-channel': 'logChannelId', 'transcript-channel': 'transcriptChannelId', title: 'panelTitle', description: 'panelDescription' } as const
      for (const [option, field] of Object.entries(pairs)) if (i.getOption(option)) settings[field] = this.option(i, option)
      if (i.getOption('enabled')) settings.enabled = i.getOption('enabled')!.getAsBoolean()
      await db.saveTicketSettings(settings)
      if (i.getOption('create-categories')?.getAsBoolean()) for (const category of ui.TICKET_CATEGORIES) await this.createParent(guildId, category, await this.categorySettings(guildId, category.key))
      await this.panel(guildId)
      await this.ok(i, 'Das Ticket-Panel wurde eingerichtet.'); return
    }
    if (command === 'panel') { await this.panel(guildId, this.option(i, 'channel')); await this.ok(i, 'Das Ticket-Panel wurde gesendet.'); return }
    if (command === 'status') {
      await this.reply(i, systemContainer(this.config(), 'Ticketsystem', `**Status:** ${settings.enabled ? 'aktiv' : 'deaktiviert'}\n**Panel:** <#${settings.panelChannelId}>\n**Ticket-Kategorie:** <#${settings.ticketParentChannelId}>\n**Geschlossene Tickets:** <#${settings.closedTicketParentChannelId}>\n**Logs:** <#${settings.logChannelId}>\n**Transkripte:** <#${settings.transcriptChannelId || settings.logChannelId}>`)); return
    }
    if (command.startsWith('snippet-')) { await this.configureSnippets(i, command); return }
    const selected = ui.categoryFromKey(this.option(i, 'category'))
    if (command === 'category-info') {
      const lines: string[] = []
      for (const category of selected ? [selected] : ui.TICKET_CATEGORIES) {
        const s = await this.categorySettings(guildId, category.key)
        lines.push(`**${category.label}** (${s.enabled ? 'aktiv' : 'deaktiviert'})\nRollen: ${s.viewerRoleIds.map((id) => `<@&${id}>`).join(', ') || 'keine'}\nPersonen: ${s.viewerUserIds.map((id) => `<@${id}>`).join(', ') || 'keine'}`)
      }
      await this.reply(i, systemContainer(this.config(), 'Ticket-Kategorien', lines.join('\n\n'))); return
    }
    if (!selected) throw new UserError('Unbekannte Ticket-Kategorie.')
    const categorySettings = await this.categorySettings(guildId, selected.key)
    if (command === 'category') {
      if (i.getOption('enabled')) categorySettings.enabled = i.getOption('enabled')!.getAsBoolean()
      if (i.getOption('ticket-parent')) categorySettings.parentChannelId = this.option(i, 'ticket-parent')
      if (i.getOption('auto-snippet')) {
        const snippet = await db.findTicketSnippet(guildId, this.option(i, 'auto-snippet'))
        if (!snippet || !db.snippetAppliesTo(snippet, selected.key)) throw new UserError('Dieses Snippet passt nicht zur Kategorie.')
        categorySettings.autoSnippetKey = snippet.snippetKey
      }
      if (i.getOption('clear-auto-snippet')?.getAsBoolean()) categorySettings.autoSnippetKey = ''
      await db.saveTicketCategorySettings(categorySettings)
      if (i.getOption('create-category')?.getAsBoolean()) await this.createParent(guildId, selected, categorySettings)
      await this.panel(guildId).catch((e) => this.log.warn('Panel-Aktualisierung fehlgeschlagen', e))
    } else {
      const role = command.startsWith('role-')
      const id = this.option(i, role ? 'role' : 'user')
      if (id === guildId || id === this.client.selfUser?.id) throw new UserError('Diese Freigabe kann nicht geändert werden.')
      const field = role ? 'viewerRoleIds' : 'viewerUserIds'
      const add = command.endsWith('-add')
      categorySettings[field] = add ? [...new Set([...categorySettings[field], id])] : categorySettings[field].filter((value) => value !== id)
      await db.saveTicketCategorySettings(categorySettings)
      const channels = new Set((await db.listTicketsByCategory(guildId, selected.key)).map((ticket) => ticket.channelId))
      if (categorySettings.parentChannelId) channels.add(categorySettings.parentChannelId)
      for (const channelId of channels) {
        if (!this.client.cache.channel(channelId)) continue
        if (add) await this.setAccess(channelId, id, role ? 0 : 1)
        else {
          const ticket = await db.findTicketByChannel(channelId)
          const protectedId = role ? this.config().permissions.adminRoleIds.includes(id) : this.config().permissions.ownerUserIds.includes(id) || ticket?.ownerId === id || (await db.listTicketParticipantIds(channelId)).includes(id)
          if (!protectedId) await this.client.rest.delete(`/channels/${channelId}/permissions/${id}`)
        }
      }
    }
    await this.ok(i, 'Ticket-Kategorie wurde aktualisiert.')
  }
  private async createParent(guildId: string, category: ui.TicketCategory, settings: db.TicketCategorySettings) {
    if (settings.parentChannelId && this.client.cache.channel(settings.parentChannelId)) return
    const channel = await this.client.createChannel(guildId, { name: ui.parentCategoryName(category), type: 4, permission_overwrites: this.overwrites(guildId, settings) })
    await db.saveTicketCategorySettings({ ...settings, parentChannelId: channel.id })
  }
  private createModal(category: ui.TicketCategory) {
    return modal('ticket:create:' + category.key, category.label, [label('Betreff', textInput('subject', 1, { placeholder: 'Kurzer Betreff', required: true, min: 3, max: 80 })), label('Beschreibung', textInput('description', 2, { placeholder: 'Beschreibe dein Anliegen', required: true, min: 10, max: 1000 }))])
  }
  private async checkCategory(i: Interaction, key: string) {
    const category = ui.categoryFromKey(key)
    if (!category || !i.guildId) throw new UserError('Diese Ticket-Kategorie ist nicht bekannt.')
    if (!(await this.settings(i.guildId)).enabled || !(await this.categorySettings(i.guildId, key)).enabled) throw new UserError('Diese Ticket-Kategorie ist aktuell deaktiviert.')
    if (category.id === 'UNIT_APPLICATION') {
      const role = await this.configService.property('ticket.staff-role-id.' + i.guildId)
      if (!i.member || role && !i.member.roles.includes(role)) throw new UserError('Unit-Bewerbungen sind nur für Mitarbeiter möglich.')
    }
    return category
  }
  async onStringSelect(i: Interaction) {
    if (i.customId !== 'ticket:open') return
    await this.run(i, async () => {
      const category = await this.checkCategory(i, i.values[0])
      if (ui.jobCheckAppliesTo(category)) await this.reply(i, ui.jobCheckQuestion(this.config(), category))
      else await i.replyModal(this.createModal(category))
    })
  }
  async onButton(i: Interaction) {
    if (!i.customId.startsWith('ticket:')) return
    await this.run(i, async () => {
      if (i.customId.startsWith(ui.JOBCHECK_CONFIRM_PREFIX) || i.customId.startsWith(ui.JOBCHECK_DECLINE_PREFIX)) {
        const confirm = i.customId.startsWith(ui.JOBCHECK_CONFIRM_PREFIX)
        const category = await this.checkCategory(i, i.customId.slice((confirm ? ui.JOBCHECK_CONFIRM_PREFIX : ui.JOBCHECK_DECLINE_PREFIX).length))
        const application = await findApplicationSettings(i.guildId!)
        if (!confirm) { await i.editMessage({ components: [ui.jobCheckDeclined(this.config(), category, application?.panelChannelId)], componentsV2: true }); return }
        const general = await findApplicationUnit(i.guildId!, 'fib')
        if (ui.dependsOnGeneralStatus(category) && general?.status === 'CLOSED') { await i.editMessage({ components: [ui.closedButConfirmed(this.config(), application?.panelChannelId)], componentsV2: true }); return }
        await i.replyModal(this.createModal(category)); return
      }
      const action = i.customId.slice(7)
      if (action === 'rename' || action === 'close') {
        await this.context(i, action === 'close')
        await i.replyModal(modal('ticket:modal:' + action, action === 'close' ? 'Ticket schließen' : 'Ticket umbenennen', [label(action === 'close' ? 'Grund' : 'Neuer Channel-Name', textInput(action === 'close' ? 'reason' : 'name', action === 'close' ? 2 : 1, { required: action !== 'close', max: action === 'close' ? 400 : 80 }))])); return
      }
      await i.deferReply(true)
      await this.action(i, action)
    })
  }
  async onEntitySelect(i: Interaction) {
    if (!['ticket:user:add', 'ticket:user:remove'].includes(i.customId)) return
    await this.run(i, async () => { await i.deferReply(true); await this.participant(i, i.values[0], i.customId.endsWith(':add'), false) })
  }
  async onModal(i: Interaction) {
    if (!i.customId.startsWith('ticket:')) return
    await this.run(i, async () => {
      await i.deferReply(true)
      if (i.customId.startsWith('ticket:create:')) { await this.create(i, i.customId.slice(14)); return }
      if (i.customId.startsWith('ticket:ss:')) { await this.saveSnippet(i); return }
      if (i.customId === 'ticket:modal:rename') await this.action(i, 'rename')
      if (i.customId === 'ticket:modal:close') await this.action(i, 'close')
    })
  }
  private async create(i: Interaction, key: string) {
    const category = await this.checkCategory(i, key)
    await this.exclusive('create:' + i.guildId + ':' + i.user.id + ':' + key, async () => {
      const existing = await db.findOpenTicket(i.guildId!, i.user.id, key)
      if (existing && this.client.cache.channel(existing.channelId)) throw new UserError(`Du hast bereits ein offenes Ticket in dieser Kategorie: <#${existing.channelId}>`)
      if (existing) await db.updateTicket(db.closedTicket(existing, this.client.selfUser!.id, 'Ticket-Channel existiert nicht mehr.'))
      const settings = await this.settings(i.guildId!)
      const categorySettings = await this.categorySettings(i.guildId!, key)
      const subject = this.value(i, 'subject')
      const description = this.value(i, 'description')
      if (!subject || !description) throw new UserError('Betreff und Beschreibung fehlen.')
      const channel = await this.client.createChannel(i.guildId!, { name: composeTicketName(false, ui.STATUS_WAITING, category.channelPrefix + '-' + i.user.username), type: 0, parent_id: categorySettings.parentChannelId || settings.ticketParentChannelId || null, topic: `Ticket von ${i.user.username} • ${category.label} • ${subject}`.slice(0, 1024), permission_overwrites: this.overwrites(i.guildId!, categorySettings, i.user.id) })
      const ticket = db.openTicket(i.guildId!, channel.id, i.user.id, key, subject)
      try { await db.insertTicket(ticket) } catch (exception) { await this.client.deleteChannel(channel.id, 'Ticket konnte nicht gespeichert werden').catch(() => {}); throw exception }
      await this.client.sendMessage(channel.id, { components: [ui.ticketContainer(this.config(), category, ticket, description)], componentsV2: true, allowed_mentions: { parse: [] } })
      const roles = categorySettings.viewerRoleIds.filter((id) => this.client.cache.role(i.guildId!, id))
      if (roles.length) await this.client.sendMessage(channel.id, { content: roles.map((id) => `<@&${id}>`).join(' '), allowed_mentions: { roles, parse: [] } })
      if (categorySettings.autoSnippetKey) {
        const snippet = await db.findTicketSnippet(i.guildId!, categorySettings.autoSnippetKey)
        if (snippet && db.snippetAppliesTo(snippet, key)) await this.sendSnippet(channel.id, ticket, category, snippet, this.client.selfUser!.id)
      }
      await this.logTicket(ticket, 'erstellt')
      await this.ok(i, `🎫 • Dein Ticket wurde erstellt: <#${channel.id}>`)
    })
  }
  private async action(i: Interaction, action: string) {
    if (['add', 'remove', 'add-role', 'remove-role'].includes(action)) { await this.participant(i, this.option(i, action.endsWith('-role') ? 'role' : 'user'), action.startsWith('add'), action.endsWith('-role')); return }
    const context = await this.context(i, ['close', 'transcript'].includes(action))
    const { ticket, channel, category } = context
    await this.exclusive(channel.id, async () => {
      const parts = ticketNameParts(channel.name ?? '')
      let actionText = ''
      let replyText = ''
      if (action === 'claim' || action === 'unclaim') {
        if (ticket.status === 'CLOSED') throw new UserError('Bei geschlossenen Tickets kann die Übernahme nicht geändert werden.')
        const previous = await db.findTicketClaim(channel.id)
        if (action === 'claim' && previous || action === 'unclaim' && !previous) throw new UserError(previous ? 'Dieses Ticket ist bereits geclaimt. Bitte zuerst Unclaim verwenden.' : 'Dieses Ticket ist nicht geclaimt.')
        const name = claimName(i.member?.nick || i.user.global_name || i.user.username)
        let body = parts.body
        if (action === 'unclaim') { if (previous!.nameSuffix && body.endsWith(previous!.nameSuffix)) body = body.slice(0, -previous!.nameSuffix.length) }
        else if (body !== name && !body.endsWith('-' + name)) body += '-' + name
        const newName = composeTicketName(false, action === 'claim' ? ui.STATUS_IN_PROGRESS : ui.STATUS_WAITING, body)
        const newBody = ticketNameParts(newName).body
        await db.setTicketClaim(channel.id, action === 'unclaim' ? null : { userId: i.user.id, nameSuffix: newBody.startsWith(parts.body) ? newBody.slice(parts.body.length) : '' })
        try { await this.client.modifyChannel(channel.id, { name: newName }) } catch (exception) { await db.setTicketClaim(channel.id, previous); throw exception }
        actionText = action === 'unclaim' ? 'Übernahme aufgehoben (Unclaim); Ticket wartet wieder auf Bearbeitung.' : 'Ticket geclaimt und auf `🔵 In Bearbeitung` gesetzt.'
        replyText = actionText
        for (const message of await this.client.fetchHistory(channel.id, 1000)) {
          if (message.author.id !== this.client.selfUser?.id) continue
          let controls = false
          walkComponents(message.components, (component) => { if (['ticket:claim', 'ticket:unclaim'].includes(String(component.custom_id))) controls = true })
          if (controls) await this.client.editMessage(channel.id, message.id, { components: ui.updateClaimButtons(sanitizeReceivedComponents(message.components), action === 'claim'), componentsV2: true })
        }
      } else if (action === 'rename' || action === 'set-status' || action.startsWith('status:')) {
        const status = action === 'rename' ? parts.status : ui.statusFromKey(action.startsWith('status:') ? action.slice(7) : this.option(i, 'status'))
        if (!status) throw new UserError('Unbekannter Ticket-Status.')
        const body = action === 'rename' ? this.value(i, 'name') || this.option(i, 'name') : parts.body
        const name = composeTicketName(parts.closed, status, body)
        await this.client.modifyChannel(channel.id, { name })
        actionText = action === 'rename' ? `Ticket umbenannt in \`${name}\`.` : `Status gesetzt: ${status.emoji} ${status.label}`
        replyText = action === 'rename' ? `Ticket wurde in \`${name}\` umbenannt.` : `Ticket-Status wurde auf \`${status.emoji} ${status.label}\` gesetzt.`
      } else if (action === 'close') {
        if (ticket.status !== 'OPEN') throw new UserError('Dieses Ticket ist bereits geschlossen.')
        const closed = db.closedTicket(ticket, i.user.id, this.value(i, 'reason') || this.option(i, 'reason'))
        const settings = await this.settings(ticket.guildId)
        await this.setAccess(channel.id, ticket.ownerId, 1, READ, Permission.MESSAGE_SEND)
        await this.client.modifyChannel(channel.id, { name: composeTicketName(true, ui.STATUS_REJECTED, parts.body), ...(settings.closedTicketParentChannelId ? { parent_id: settings.closedTicketParentChannelId, lock_permissions: false } : {}) })
        await db.updateTicket(closed)
        let archive = ''
        try { archive = await this.archive(i, { ...context, ticket: closed }, false) } catch (exception) { this.log.error('Ticket geschlossen, Transkript fehlgeschlagen', exception) }
        await this.client.sendMessage(channel.id, { components: [ui.closedTicketContainer(this.config(), closed)], componentsV2: true })
        await this.logTicket(closed, 'geschlossen', archive)
        await this.ok(i, archive ? 'Ticket wurde geschlossen. Transkript: ' + archive : 'Ticket wurde geschlossen. Das Transkript konnte nicht archiviert werden.'); return
      } else if (action === 'reopen') {
        if (ticket.status !== 'CLOSED') throw new UserError('Nur geschlossene Tickets können wieder geöffnet werden.')
        if (!await this.client.fetchMember(ticket.guildId, ticket.ownerId)) throw new UserError('Der Ticket-Ersteller wurde auf dem Server nicht gefunden.')
        const settings = await this.settings(ticket.guildId)
        await this.setAccess(channel.id, ticket.ownerId, 1)
        await this.client.modifyChannel(channel.id, { name: composeTicketName(false, ui.STATUS_WAITING, parts.body), ...(context.settings.parentChannelId || settings.ticketParentChannelId ? { parent_id: context.settings.parentChannelId || settings.ticketParentChannelId, lock_permissions: false } : {}) })
        await db.updateTicket(db.reopenedTicket(ticket))
        actionText = 'Ticket wieder geöffnet.'
        replyText = 'Ticket wurde wieder geöffnet.'
        await this.client.sendMessage(channel.id, { components: [success(this.config(), replyText)], componentsV2: true })
      } else if (action === 'delete') {
        if (ticket.status !== 'CLOSED') throw new UserError('Nur geschlossene Tickets können gelöscht werden.')
        await this.ok(i, 'Ticket wird in wenigen Sekunden gelöscht.')
        await this.logTicket(ticket, 'gelöscht')
        await new Promise((resolve) => setTimeout(resolve, 3000))
        await this.client.deleteChannel(channel.id); return
      } else if (action === 'transcript') { await this.archive(i, context, true); return
      } else if (action === 'changecat') {
        const target = ui.categoryFromKey(this.option(i, 'category'))
        if (!target) throw new UserError('Unbekannte Ticket-Kategorie.')
        const next = await this.categorySettings(ticket.guildId, target.key)
        const settings = await this.settings(ticket.guildId)
        if (ticket.status === 'CLOSED') throw new UserError('Bitte öffne das Ticket vor dem Kategorienwechsel wieder.')
        if (target.key === category.key || !next.enabled) throw new UserError('Diese Kategorie ist bereits ausgewählt oder deaktiviert.')
        if (await db.findOpenTicket(ticket.guildId, ticket.ownerId, target.key)) throw new UserError('Der Ersteller hat bereits ein offenes Ticket in dieser Kategorie.')
        const parentId = next.parentChannelId || settings.ticketParentChannelId
        if (!parentId || this.client.cache.channel(parentId)?.type !== 4) throw new UserError('Für diese Kategorie ist keine gültige Discord-Zielkategorie eingerichtet.')
        const overwrites = this.overwrites(ticket.guildId, next, ticket.ownerId)
        // Preserve explicitly added people and roles; remove only old category grants.
        const oldRoles = new Set([...this.config().permissions.adminRoleIds, ...context.settings.viewerRoleIds])
        const oldUsers = new Set([...this.config().permissions.ownerUserIds, ...context.settings.viewerUserIds])
        for (const overwrite of channel.permission_overwrites ?? []) {
          if (!overwrites.some((o) => o.id === overwrite.id) && !(overwrite.type === 0 ? oldRoles : oldUsers).has(overwrite.id)) overwrites.push(overwrite)
        }
        for (const id of await db.listTicketParticipantIds(channel.id)) if (!overwrites.some((o) => o.id === id)) overwrites.push({ id, type: 1, allow: String(ACCESS), deny: '0' })
        const body = parts.body.startsWith(category.channelPrefix + '-') ? parts.body.slice(category.channelPrefix.length + 1) : parts.body
        await this.client.modifyChannel(channel.id, { name: composeTicketName(parts.closed, parts.status, target.channelPrefix + '-' + body), parent_id: parentId, topic: `Ticket von <@${ticket.ownerId}> • ${target.label} • ${ticket.subject}`, permission_overwrites: overwrites, lock_permissions: false })
        await db.updateTicket({ ...ticket, categoryKey: target.key })
        actionText = `Kategorie geändert: \`${category.label}\` → \`${target.label}\``
        replyText = 'Ticket wurde verschoben, umbenannt und die Zugriffsrechte wurden angepasst.'
      } else if (action === 'snippet-send') {
        const snippet = await db.findTicketSnippet(ticket.guildId, sanitizeChannelName(this.option(i, 'name')).slice(0, 64))
        if (!snippet || !db.snippetAppliesTo(snippet, ticket.categoryKey)) throw new UserError('Dieses Snippet passt nicht zu diesem Ticket.')
        await this.sendSnippet(channel.id, ticket, category, snippet, i.user.id, this.option(i, 'note'))
        await this.ok(i, 'Snippet wurde im Ticket gesendet.'); return
      } else throw new UserError('Unbekannte Ticket-Aktion.')
      await this.logTicket(ticket, actionText + ' von <@' + i.user.id + '>')
      await this.client.sendMessage(channel.id, { content: `<@${i.user.id}> • ${actionText}`, allowed_mentions: { parse: [] } })
      await this.ok(i, replyText)
    })
  }
  private async participant(i: Interaction, id: string, add: boolean, role: boolean) {
    const { ticket, channel } = await this.context(i)
    if (!id || id === ticket.guildId || id === this.client.selfUser?.id) throw new UserError('Diese Freigabe kann nicht geändert werden.')
    if (!add && id === ticket.ownerId) throw new UserError('Der Ticket-Ersteller kann nicht aus seinem Ticket entfernt werden.')
    if (role && this.client.cache.role(ticket.guildId, id)?.managed) throw new UserError('Diese Rolle kann nicht für Tickets verwendet werden.')
    if (!role && !await this.client.fetchMember(ticket.guildId, id)) throw new UserError('Diese Person wurde auf dem Server nicht gefunden.')
    const overwrite = channel.permission_overwrites?.find((entry) => entry.id === id)
    if (role && !add && !overwrite) throw new UserError(`<@&${id}> hat keinen direkten Zugriff auf dieses Ticket.`)
    if (add) await this.setAccess(ticket.channelId, id, role ? 0 : 1, BigInt(overwrite?.allow ?? '0') | ACCESS, BigInt(overwrite?.deny ?? '0') & ~ACCESS)
    else await this.client.rest.delete(`/channels/${ticket.channelId}/permissions/${id}`)
    if (!role) {
      if (add) await db.addTicketParticipant(ticket.guildId, ticket.channelId, id, i.user.id)
      else await db.removeTicketParticipant(ticket.channelId, id)
    }
    const mention = `${role ? '<@&' : '<@'}${id}>`
    const text = mention + (add ? ' wurde zum Ticket hinzugefügt.' : ' wurde aus dem Ticket entfernt.')
    await this.logTicket(ticket, (role ? 'Rolle' : 'Person') + (add ? ' hinzugefügt' : ' entfernt'))
    await this.client.sendMessage(ticket.channelId, { content: add && !role ? `👤 ${mention} wurde von <@${i.user.id}> zum Ticket hinzugefügt.` : `<@${i.user.id}> • ${text}`, allowed_mentions: { parse: [], ...(add && !role ? { users: [id] } : {}) } })
    await this.ok(i, text)
  }
  private async archive(i: Interaction, context: Context, respond: boolean) {
    const { ticket, channel, category } = context
    const guild = this.client.cache.guild(ticket.guildId)!
    const transcript = new TranscriptBuilder(this.client, guild).create(channel, ticket, category, await this.client.fetchHistory(channel.id, 1001), 1000)
    let link = ''
    if (uploadUsable(this.config().upload)) {
      try {
        const upload = this.config().upload
        const details = ui.uploadDetails(ticket, category, guild.name, channel.name ?? channel.id, guild.members.get(ticket.ownerId)?.nick || ticket.ownerId, guild.members.get(ticket.closedById)?.nick || ticket.closedById, upload.category, transcript)
        const form = new FormData()
        for (const key of ['title', 'description', 'category', 'externalRef', 'externalUrl', 'externalUser'] as const) form.append(key, details[key])
        for (const tag of details.tags) form.append('tags', tag)
        form.append('metadata', JSON.stringify(Object.fromEntries(details.metadata)))
        form.append('file', new Blob([new Uint8Array(transcript.data)], { type: 'text/html' }), transcript.fileName)
        const response = await fetch(upload.url, { method: 'POST', headers: { 'X-Upload-Key': upload.key }, body: form, signal: AbortSignal.timeout(60_000) })
        if (!response.ok) throw new Error('Upload HTTP ' + response.status)
        const result = await response.json() as { viewUrl?: string }
        if (result.viewUrl) link = new URL(result.viewUrl, upload.baseUrl || new URL(upload.url).origin).href
      } catch (exception) { this.log.warn('Dashboard-Upload fehlgeschlagen; Discord-Archiv wird verwendet', exception) }
    }
    const file = { name: transcript.fileName, data: transcript.data, contentType: 'text/html; charset=utf-8' }
    const settings = await this.settings(ticket.guildId)
    const archiveChannel = settings.transcriptChannelId || settings.logChannelId
    if (archiveChannel) {
      try {
        const config = this.config()
        const body = `${config.emojis.markdown(category.emojiKey)} \`Kategorie:\` \`${category.label}\`\n📁 \`Ticket:\` <#${ticket.channelId}>\n👤 \`Ersteller:\` <@${ticket.ownerId}>\n📄 \`Betreff:\` \`${ticket.subject.replaceAll('`', "'") || 'kein Betreff'}\`\n🎫 \`Nachrichten:\` \`${transcript.messageCount}\`${link ? '\n🔺 `Online-Transkript:` ' + link : ''}`
        const message = await this.client.sendMessage(archiveChannel, { components: [systemContainer(config, title(config, 'document', 'Ticket-Transkript', 'Archiv'), body, 'TICKET')], componentsV2: true, files: [file], allowed_mentions: { parse: [] } })
        link ||= message.attachments?.find((attachment) => attachment.filename === file.name)?.url || `https://discord.com/channels/${ticket.guildId}/${archiveChannel}/${message.id}`
      } catch (exception) { this.log.warn('Transkript-Archiv konnte nicht gesendet werden', exception) }
    }
    if (respond || !link) await i.getHook().sendMessage({ components: [success(this.config(), `📄 \`HTML-Datei:\` \`${transcript.fileName}\`\n🎫 \`Nachrichten:\` \`${transcript.messageCount}\`${transcript.limited ? '\n⚠️ `Hinweis:` Das Transkript ist auf die letzten 1000 Nachrichten begrenzt.' : ''}${link ? '\n🔺 `Link:` ' + link : ''}`)], componentsV2: true, files: [file] }, true)
    return link
  }
  private async logTicket(ticket: db.TicketRecord, action: string, link = '') {
    const settings = await this.settings(ticket.guildId)
    if (!settings.logChannelId) return
    await this.client.sendMessage(settings.logChannelId, { components: [systemContainer(this.config(), '🎫 Ticket ' + action, `**Ticket:** <#${ticket.channelId}>\n**Ersteller:** <@${ticket.ownerId}>\n**Kategorie:** ${ticket.categoryKey}\n**Betreff:** ${ticket.subject}${link ? '\n**Transkript:** ' + link : ''}`)], componentsV2: true, allowed_mentions: { parse: [] } }).catch((e) => this.log.warn('Ticket-Log fehlgeschlagen', e))
  }
  async onMessageReceived(message: ApiMessage) {
    if (!message.guild_id || message.author.bot || message.webhook_id) return
    const ticket = await db.findTicketByChannel(message.channel_id)
    if (!ticket || ticket.status !== 'OPEN' || ticket.firstResponseAt || message.author.id === ticket.ownerId) return
    await db.markTicketFirstResponse(ticket.channelId, new Date(message.timestamp))
    await this.panel(ticket.guildId).catch((e) => this.log.warn('Wartezeit-Panel konnte nicht aktualisiert werden', e))
  }
  private async snippetModal(i: Interaction) {
    const key = sanitizeChannelName(this.option(i, 'name')).slice(0, 64)
    const category = this.option(i, 'category') || '-'
    const existing = await db.findTicketSnippet(i.guildId!, key)
    await i.replyModal(modal('ticket:ss:' + key + ':' + category, existing ? 'Snippet bearbeiten' : 'Snippet erstellen', [label('Titel', textInput('snippet-title', 1, { required: true, min: 1, max: 120, value: existing?.title })), label('Text', textInput('snippet-body', 2, { required: true, min: 1, max: 3200, value: existing?.body }))]))
  }
  private async saveSnippet(i: Interaction) {
    if (!await this.ensureManager(i)) return
    const [key, category] = i.customId.slice('ticket:ss:'.length).split(':')
    const title = this.value(i, 'snippet-title'), body = this.value(i, 'snippet-body')
    if (!key || !title || !body || category !== '-' && !ui.categoryFromKey(category)) throw new UserError('Ungültiges Snippet.')
    await db.saveTicketSnippet({ guildId: i.guildId!, snippetKey: key, categoryKey: category === '-' ? '' : category, title, body, createdById: i.user.id })
    await this.ok(i, 'Snippet wurde gespeichert.')
  }
  private async configureSnippets(i: Interaction, command: string) {
    const key = sanitizeChannelName(this.option(i, 'name')).slice(0, 64)
    if (command === 'snippet-delete') { await db.deleteTicketSnippet(i.guildId!, key); await this.ok(i, 'Snippet wurde gelöscht.'); return }
    if (command === 'snippet-defaults') {
      const { defaultSnippets } = await import('../tickets/default-snippets')
      for (const snippet of defaultSnippets(i.guildId!, i.user.id)) if (i.getOption('overwrite')?.getAsBoolean() || !await db.findTicketSnippet(i.guildId!, snippet.snippetKey)) await db.saveTicketSnippet(snippet)
      await this.ok(i, 'Standard-Snippets wurden angelegt.'); return
    }
    const snippets = (await db.listTicketSnippets(i.guildId!)).filter((s) => !this.option(i, 'category') || db.snippetAppliesTo(s, this.option(i, 'category')))
    await this.reply(i, systemContainer(this.config(), 'Ticket-Snippets', snippets.map((s) => `**${s.title}** • \`${s.snippetKey}\` • ${s.categoryKey || 'global'}`).join('\n').slice(0, 3400) || 'Keine Snippets gespeichert.'))
  }
  private async sendSnippet(channelId: string, ticket: db.TicketRecord, category: ui.TicketCategory, snippet: db.TicketSnippet, actorId: string, note = '') {
    const config = this.config()
    const body = `${config.emojis.markdown('document')} \`Snippet:\` \`${snippet.snippetKey}\`\n${config.emojis.markdown(snippet.categoryKey ? category.emojiKey : 'ticket')} \`Kategorie:\` \`${snippet.categoryKey ? category.label : 'Alle Tickets'}\`\n${config.emojis.markdown('ticket')} \`Ticket:\` <#${channelId}>\n${config.emojis.markdown('user')} \`Gesendet von:\` <@${actorId}>${note ? '\n⚠️ `Hinweis:` `' + note.replaceAll('`', "'") + '`' : ''}\n\n${snippet.body}`
    await this.client.sendMessage(channelId, { components: [systemContainer(config, title(config, 'document', snippet.title, 'Ticket-Snippet'), body, 'TICKET')], componentsV2: true, allowed_mentions: { parse: [] } })
  }
  async onAutocomplete(i: Interaction) {
    if (i.name !== 'ticket') return
    const focused = i.getOptions().find((option) => option.raw.focused)
    const query = focused?.getAsString().toLowerCase() ?? ''
    const snippets = await db.listTicketSnippets(i.guildId ?? '')
    await i.replyChoices(snippets.filter((s) => s.snippetKey.includes(query) || s.title.toLowerCase().includes(query)).slice(0, 25).map((s) => ({ name: s.title, value: s.snippetKey })))
  }
}
