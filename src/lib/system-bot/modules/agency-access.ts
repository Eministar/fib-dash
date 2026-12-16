import { randomUUID } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { getDiscordConfig } from '@/lib/discord/discord-integration'
import type { DiscordClient } from '../discord/client'
import type { CachedMember } from '../discord/cache'
import {
  AGENCY_ACCESS_AUTHORITIES,
  agencyAccessNickname,
  isAgencyAccessAuthority,
  type AgencyAccessAuthority,
} from '@/lib/agency-access'
import { opt, slash, sub, type SlashCommand } from '../commands'
import type { Interaction } from '../discord/interaction'
import { actionRow, Buttons, container, divider, entitySelect, EntitySelectTarget, label, modal, selectOption, stringSelect, textInput, textDisplay } from '../discord/components'
import { Permission } from '../discord/permissions'
import type { ApiComponent } from '../discord/types'
import { BotModule, UserError } from '../module'
import { container as brandedContainer, error, heading, success, systemContainer, title } from '../ui'

const COMMAND = 'zugang'
const PREFIX = 'agency-access:'
const AUTHORITIES = Object.keys(AGENCY_ACCESS_AUTHORITIES) as AgencyAccessAuthority[]
const AUTHORITY_EMOJIS: Record<AgencyAccessAuthority, string> = {
  NWPD: '🚓',
  NWMD: '⛑️',
  PARL: '🏛️',
  ANALYST: '🔎',
}
const DATA_UPDATE_NOTICE = 'Wenn sich dein Name, Rang, deine Dienstnummer oder Behörde ändert, aktualisierst du deine Daten über „Zugang verwalten“ selbst.'

type AccessProfile = {
  authority: AgencyAccessAuthority
  firstName: string
  lastName: string
  rankName: string
  serviceNumber: string
}

type AccessSettings = {
  guildId: string
  enabled: boolean
  panelChannelId: string | null
  panelMessageId: string | null
  reviewChannelId: string | null
}

function isAdmin(client: DiscordClient, interaction: Interaction) {
  return client.hasPermission(interaction.member, Permission.ADMINISTRATOR)
}

function formatProfile(profile: AccessProfile) {
  const authority = AGENCY_ACCESS_AUTHORITIES[profile.authority]
  const details = authority.requiresRankAndServiceNumber
    ? `\n**Rang:** ${profile.rankName}\n**Dienstnummer:** ${profile.serviceNumber}`
    : ''
  const name = profile.authority === 'ANALYST'
    ? `**Teamname:** ${profile.firstName}`
    : `**Name:** ${profile.firstName} ${profile.lastName}`
  return `**Behörde:** ${profile.authority} · ${authority.label}\n${name}${details}`
}

function normalizeField(value: string, field: string, maxLength: number, required = true) {
  const normalized = value
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (required && !normalized) throw new UserError(`${field} ist ein Pflichtfeld.`)
  if ([...normalized].length > maxLength) throw new UserError(`${field} darf höchstens ${maxLength} Zeichen lang sein.`)
  return normalized
}

export class AgencyAccessModule extends BotModule {
  static commandData(): SlashCommand {
    return slash(COMMAND, 'Behördenzugang verwalten', [
      sub('setup', 'Zugangspanel und Admin-Prüfkanal einrichten', [
        opt.channel('panel-channel', 'Öffentlicher Channel für das Zugangspanel', true, { channel_types: [0, 5] }),
        opt.channel('review-channel', 'Privater Prüf-Channel, nur für Administratoren', true, { channel_types: [0] }),
      ]),
      sub('panel', 'Zugangspanel erneut senden'),
      sub('status', 'Zugangspanel-Konfiguration anzeigen'),
    ])
  }

  private async run(interaction: Interaction, action: () => Promise<void>) {
    try {
      await action()
    } catch (exception) {
      if (!(exception instanceof UserError)) this.log.error('Behördenzugangsaktion fehlgeschlagen.', exception)
      await this.reply(interaction, error(
        this.config(),
        exception instanceof UserError ? exception.message : 'Die Aktion konnte nicht abgeschlossen werden. Bitte erneut versuchen.',
      ))
    }
  }

  private async settings(guildId: string): Promise<AccessSettings> {
    const row = await prisma.botAgencyAccessSettings.findUnique({ where: { guildId } })
    return row ?? {
      guildId,
      enabled: false,
      panelChannelId: null,
      panelMessageId: null,
      reviewChannelId: null,
    }
  }

  private async saveSettings(settings: AccessSettings) {
    const data = {
      enabled: settings.enabled,
      panelChannelId: settings.panelChannelId,
      panelMessageId: settings.panelMessageId,
      reviewChannelId: settings.reviewChannelId,
      updatedAt: new Date(),
    }
    await prisma.botAgencyAccessSettings.upsert({
      where: { guildId: settings.guildId },
      create: { guildId: settings.guildId, ...data },
      update: data,
    })
  }

  private async syncPanel(settings: AccessSettings) {
    if (!settings.enabled || !settings.panelChannelId) throw new UserError('Bitte zuerst `/zugang setup` vollständig einrichten.')
    const channel = this.messageChannel(settings.guildId, settings.panelChannelId)
    if (!channel) throw new UserError('Der gespeicherte Panel-Channel ist nicht verfügbar.')
    const existing = settings.panelMessageId
      ? await this.client.fetchMessageOrNull(channel.id, settings.panelMessageId)
      : null
    const payload = {
      components: [this.panelContainer()],
      componentsV2: true,
      allowed_mentions: { parse: [] as never[] },
    }
    const message = existing
      ? await this.client.editMessage(channel.id, existing.id, payload)
      : await this.client.sendMessage(channel.id, payload)
    if (message.id !== settings.panelMessageId) {
      await this.saveSettings({ ...settings, panelMessageId: message.id })
    }
  }

  private panelContainer(): ApiComponent {
    return brandedContainer([
      textDisplay(`# ${title(this.config(), 'document', 'Behördenzugang')}`),
      divider(),
      textDisplay('Beantrage hier den Zugang für deine Behörde. Bestehende Zugangsdaten kannst du später aktualisieren.'),
      textDisplay(`## Verfügbare Behörden\n${AUTHORITIES.map((code) => `- \`${AUTHORITY_EMOJIS[code]}\` **${code}** — ${AGENCY_ACCESS_AUTHORITIES[code].label}`).join('\n')}`),
      divider(),
      textDisplay(`## Datenpflege\n${DATA_UPDATE_NOTICE}`),
      actionRow(
        Buttons.primary(PREFIX + 'apply', 'Zugang beantragen'),
        Buttons.secondary(PREFIX + 'manage', 'Zugang verwalten'),
      ),
    ], 'STICKY')
  }

  private async startSelfEdit(interaction: Interaction) {
    const guildId = interaction.guildId
    if (!guildId) throw new UserError('Diese Aktion funktioniert nur auf einem Server.')
    const profile = await this.profileFor(guildId, interaction.user.id)
    if (!profile?.active || !isAgencyAccessAuthority(profile.authority)) throw new UserError('Für dich ist aktuell kein aktiver Behördenzugang gespeichert.')
    if (await this.pendingRequest(guildId, interaction.user.id)) throw new UserError('Dein Behördenwechsel wird bereits geprüft.')
    await this.reply(interaction, this.authoritySelect(PREFIX + 'choose-self', profile.authority))
  }

  private accentColor() {
    const value = this.config().design.accentColor.replace(/^#/, '')
    const color = Number.parseInt(value, 16)
    return Number.isFinite(color) ? color : 0xC9A44C
  }

  async onReady() {
    const configured = await prisma.botAgencyAccessSettings.findMany({ where: { enabled: true } })
    for (const settings of configured) {
      try {
        await this.syncPanel(settings)
      } catch (exception) {
        this.log.warn(`Zugangspanel für Guild ${settings.guildId} konnte nicht aktualisiert werden.`, exception)
      }
    }
  }

  async onSlashCommand(interaction: Interaction) {
    if (interaction.name !== COMMAND) return
    await this.run(interaction, async () => {
      if (!interaction.guildId) throw new UserError('Dieser Command funktioniert nur auf einem Server.')
      if (!isAdmin(this.client, interaction)) throw new UserError('Nur Discord-Administratoren dürfen das Zugangspanel konfigurieren.')
      const guildId = interaction.guildId
      const command = interaction.subcommandName
      await interaction.deferReply(true)

      if (command === 'setup') {
        const panelId = interaction.getOption('panel-channel')?.getAsString() ?? ''
        const reviewId = interaction.getOption('review-channel')?.getAsString() ?? ''
        const panel = this.messageChannel(guildId, panelId)
        const review = this.messageChannel(guildId, reviewId)
        if (!panel || ![0, 5].includes(panel.type)) throw new UserError('Bitte einen Text- oder Announcement-Channel als Panel auswählen.')
        if (!review || review.type !== 0) throw new UserError('Der Prüf-Channel muss ein normaler Text-Channel sein.')
        for (const authority of AUTHORITIES) await this.roleIdFor(guildId, authority)
        const previousSettings = await this.settings(guildId)
        const settings: AccessSettings = {
          guildId,
          enabled: true,
          panelChannelId: panel.id,
          panelMessageId: previousSettings.panelChannelId === panel.id ? previousSettings.panelMessageId : null,
          reviewChannelId: review.id,
        }
        await this.saveSettings(settings)
        await this.syncPanel(settings)
        if (previousSettings.panelChannelId && previousSettings.panelChannelId !== panel.id && previousSettings.panelMessageId) {
          try {
            await this.client.deleteMessage(previousSettings.panelChannelId, previousSettings.panelMessageId, 'Behördenzugang-Panel wurde verschoben')
          } catch (exception) {
            this.log.warn('Das vorherige Behördenzugang-Panel konnte nicht entfernt werden.', exception)
          }
        }
        const sticky = await prisma.botStickySettings.findUnique({ where: { guildId } })
        if (sticky?.enabled) {
          if (sticky.channelId && sticky.messageId) {
            try {
              await this.client.deleteMessage(sticky.channelId, sticky.messageId, 'Freitext-Rangvergabe durch Behördenzugang-Panel ersetzt')
            } catch (exception) {
              this.log.warn('Das alte Sticky-Rangvergabe-Panel konnte nicht entfernt werden.', exception)
            }
          }
          await prisma.botStickySettings.update({
            where: { guildId },
            data: { enabled: false, updatedAt: new Date() },
          })
        }
        await this.reply(interaction, success(this.config(), 'Das Zugangspanel wurde eingerichtet. Der Prüf-Channel sollte ausschließlich für Administratoren sichtbar sein.'))
        return
      }

      const settings = await this.settings(guildId)
      if (command === 'status') {
        await this.reply(interaction, systemContainer(
          this.config(),
          'Behördenzugang',
          `**Status:** ${settings.enabled ? 'aktiv' : 'deaktiviert'}\n**Panel:** ${settings.panelChannelId ? `<#${settings.panelChannelId}>` : 'nicht eingerichtet'}\n**Prüf-Channel:** ${settings.reviewChannelId ? `<#${settings.reviewChannelId}>` : 'nicht eingerichtet'}`,
        ))
        return
      }
      if (command === 'panel') {
        await this.syncPanel(settings)
        await this.reply(interaction, success(this.config(), 'Das Zugangspanel wurde aktualisiert.'))
        return
      }
      throw new UserError('Unbekannter `/zugang`-Unterbefehl.')
    })
  }

  private authorityOptions(current?: AgencyAccessAuthority) {
    return AUTHORITIES.map((authority) => selectOption(
      `${authority} · ${AGENCY_ACCESS_AUTHORITIES[authority].label}`,
      authority,
      undefined,
      undefined,
      authority === current,
    ))
  }

  private authoritySelect(customId: string, current?: AgencyAccessAuthority) {
    return container([
      textDisplay('## Behörde auswählen'),
      textDisplay('Wähle die Behörde aus, für die deine Zugangsdaten gelten sollen.'),
      actionRow(stringSelect(customId, this.authorityOptions(current), { placeholder: 'Behörde auswählen', min: 1, max: 1 })),
    ], this.accentColor())
  }

  private formModal(
    authority: AgencyAccessAuthority,
    kind: 'new' | 'self' | 'admin',
    initial?: { authority: string } & Pick<AccessProfile, 'firstName' | 'lastName' | 'rankName' | 'serviceNumber'>,
    targetUserId?: string,
  ) {
    const fields = authority === 'ANALYST'
      ? [label('Teamname', textInput('team_name', 1, {
        required: true,
        min: 1,
        max: 27,
        value: initial?.authority === 'ANALYST' ? initial.firstName : undefined,
      }))]
      : [
        label('Vorname', textInput('first_name', 1, { required: true, min: 1, max: 32, value: initial?.authority === 'ANALYST' ? undefined : initial?.firstName })),
        label('Nachname', textInput('last_name', 1, { required: true, min: 1, max: 32, value: initial?.authority === 'ANALYST' ? undefined : initial?.lastName })),
      ]
    if (AGENCY_ACCESS_AUTHORITIES[authority].requiresRankAndServiceNumber) {
      fields.push(
        label('Rangname', textInput('rank_name', 1, { required: true, min: 1, max: 64, value: initial?.rankName })),
        label('Dienstnummer', textInput('service_number', 1, { required: true, min: 1, max: 32, value: initial?.serviceNumber })),
      )
    }
    const customId = kind === 'admin'
      ? `${PREFIX}admin-submit:${targetUserId}:${authority}`
      : `${PREFIX}${kind}-submit:${authority}`
    return modal(customId, `${authority} · Zugangsdaten`, fields)
  }

  private profileFromModal(interaction: Interaction, authority: AgencyAccessAuthority): AccessProfile {
    const get = (field: string) => interaction.getValue(field)?.getAsString() ?? ''
    const isAnalyst = authority === 'ANALYST'
    const requiresDetails = AGENCY_ACCESS_AUTHORITIES[authority].requiresRankAndServiceNumber
    const profile: AccessProfile = {
      authority,
      firstName: normalizeField(get(isAnalyst ? 'team_name' : 'first_name'), isAnalyst ? 'Teamname' : 'Vorname', isAnalyst ? 27 : 32),
      lastName: isAnalyst ? '' : normalizeField(get('last_name'), 'Nachname', 32),
      rankName: requiresDetails ? normalizeField(get('rank_name'), 'Rangname', 64) : '',
      serviceNumber: requiresDetails ? normalizeField(get('service_number'), 'Dienstnummer', 32) : '',
    }
    if (!agencyAccessNickname(profile)) {
      throw new UserError(isAnalyst
        ? 'Der Teamname darf höchstens 27 Zeichen lang sein.'
        : 'Der Name im Discord-Spitznamen wäre länger als 32 Zeichen. Bitte kürze Vor- oder Nachnamen.')
    }
    return profile
  }

  private async roleMap() {
    return (await getDiscordConfig()).agencyAccessRoleMap
  }

  private async roleIdFor(guildId: string, authority: AgencyAccessAuthority) {
    const roleId = (await this.roleMap())[authority]
    if (!roleId) throw new UserError(`Für ${authority} wurde im Dashboard noch keine Discord-Rolle ausgewählt.`)
    const role = this.client.cache.role(guildId, roleId)
    if (!role) throw new UserError(`Die konfigurierte Rolle für ${authority} wurde auf diesem Server nicht gefunden.`)
    const self = this.client.selfMember(guildId)
    if (!self
      || !this.client.hasPermission(self, Permission.MANAGE_ROLES)
      || !this.client.hasPermission(self, Permission.NICKNAME_MANAGE)
      || !this.client.canInteractRole(self, role)) {
      throw new UserError(`Der Bot kann die Rolle für ${authority} nicht vergeben oder Spitznamen ändern. Prüfe „Rollen verwalten“, „Spitznamen verwalten“ und die Rollen-Hierarchie.`)
    }
    return role.id
  }

  private ensureCanManageMember(member: CachedMember) {
    const self = this.client.selfMember(member.guildId)
    if (!self
      || !this.client.hasPermission(self, Permission.NICKNAME_MANAGE)
      || !this.client.canInteract(self, member)) {
      throw new UserError('Der Bot kann dieses Mitglied wegen der Rollen-Hierarchie nicht verwalten.')
    }
  }

  private async pendingRequest(guildId: string, userId: string) {
    return prisma.botAgencyAccessRequest.findFirst({
      where: { guildId, userId, status: 'PENDING' },
      orderBy: { createdAt: 'desc' },
    })
  }

  private async submitRequest(
    interaction: Interaction,
    profile: AccessProfile,
    requestType: 'NEW' | 'CHANGE',
    acceptedTerms: boolean,
  ) {
    const guildId = interaction.guildId!
    const userId = interaction.user.id
    const settings = await this.settings(guildId)
    if (!settings.enabled || !settings.reviewChannelId) throw new UserError('Das Zugangspanel ist aktuell nicht eingerichtet.')
    if (!acceptedTerms) throw new UserError('Du musst der selbstständigen Pflege deiner Zugangsdaten zustimmen.')
    const currentProfile = await this.profileFor(guildId, userId)
    if (requestType === 'NEW' && currentProfile?.active) {
      throw new UserError('Für dich ist bereits ein Zugang gespeichert. Nutze „Zugang verwalten“, um ihn zu aktualisieren.')
    }
    if (requestType === 'CHANGE' && (!currentProfile?.active || currentProfile.authority === profile.authority)) {
      throw new UserError('Dieser Behördenwechsel ist nicht mehr aktuell. Öffne „Zugang verwalten“ erneut.')
    }
    if (await this.pendingRequest(guildId, userId)) throw new UserError('Für dich liegt bereits ein Antrag zur Prüfung vor.')
    await this.roleIdFor(guildId, profile.authority)
    const reviewChannel = this.messageChannel(guildId, settings.reviewChannelId)
    if (!reviewChannel || reviewChannel.type !== 0) throw new UserError('Der Admin-Prüf-Channel ist nicht verfügbar.')
    const now = new Date()
    const requestId = randomUUID()
    const request = await prisma.botAgencyAccessRequest.create({
      data: {
        id: requestId,
        guildId,
        userId,
        pendingKey: `${guildId}:${userId}`,
        requestType,
        status: 'PENDING',
        authority: profile.authority,
        firstName: profile.firstName,
        lastName: profile.lastName,
        rankName: profile.rankName,
        serviceNumber: profile.serviceNumber,
        acceptedTerms,
        reviewChannelId: reviewChannel.id,
        createdAt: now,
        updatedAt: now,
      },
    })
    try {
      const message = await this.client.sendMessage(reviewChannel.id, {
        components: [this.reviewContainer(request)],
        componentsV2: true,
        allowed_mentions: { parse: [] as never[] },
      })
      await prisma.botAgencyAccessRequest.update({
        where: { id: request.id },
        data: { reviewMessageId: message.id, updatedAt: new Date() },
      })
    } catch (exception) {
      await prisma.botAgencyAccessRequest.delete({ where: { id: request.id } })
      throw exception
    }
    await this.reply(interaction, success(this.config(), 'Dein Antrag wurde an die Administratoren gesendet. Du erhältst nach der Entscheidung eine DM.'))
  }

  private reviewContainer(request: {
    id: string
    userId: string
    requestType: string
    status: string
    authority: string
    firstName: string
    lastName: string
    rankName: string
    serviceNumber: string
  }, status = request.status): ApiComponent {
    const authority = isAgencyAccessAuthority(request.authority) ? request.authority : 'PARL'
    const profile: AccessProfile = {
      authority,
      firstName: request.firstName,
      lastName: request.lastName,
      rankName: request.rankName,
      serviceNumber: request.serviceNumber,
    }
    const details = status === 'PENDING'
      ? actionRow(
        Buttons.success(`${PREFIX}approve:${request.id}`, 'Annehmen'),
        Buttons.danger(`${PREFIX}reject:${request.id}`, 'Ablehnen'),
      )
      : textDisplay(`**Entscheidung:** ${status === 'APPROVED' ? 'angenommen' : 'abgelehnt'}`)
    return container([
      textDisplay(`## Antrag auf Behördenzugang · ${request.requestType === 'CHANGE' ? 'Behördenwechsel' : 'Neuantrag'}`),
      textDisplay(`**Mitglied:** <@${request.userId}>\n${formatProfile(profile)}`),
      textDisplay(`> ${DATA_UPDATE_NOTICE}`),
      details,
    ], this.accentColor())
  }

  private async notifyUser(userId: string, text: string) {
    try {
      await this.client.sendDm(userId, { components: [systemContainer(this.config(), 'Behördenzugang', text)], componentsV2: true })
    } catch (exception) {
      this.log.warn(`DM an Mitglied ${userId} konnte nicht gesendet werden.`, exception)
    }
  }

  private async cancelPendingRequests(guildId: string, userId: string, reviewerId: string) {
    const pending = await prisma.botAgencyAccessRequest.findMany({
      where: { guildId, userId, status: 'PENDING' },
    })
    for (const request of pending) {
      const updated = await prisma.botAgencyAccessRequest.updateMany({
        where: { id: request.id, status: 'PENDING' },
        data: {
          status: 'REJECTED',
          pendingKey: null,
          reviewerId,
          updatedAt: new Date(),
        },
      })
      if (updated.count !== 1 || !request.reviewChannelId || !request.reviewMessageId) continue
      try {
        await this.client.editMessage(request.reviewChannelId, request.reviewMessageId, {
          components: [this.reviewContainer(request, 'REJECTED')],
          componentsV2: true,
          allowed_mentions: { parse: [] as never[] },
        })
      } catch (exception) {
        this.log.warn(`Abgebrochener Antrag ${request.id} konnte nicht aktualisiert werden.`, exception)
      }
    }
  }

  private async applyApprovedRequest(interaction: Interaction, requestId: string, approve: boolean) {
    const request = await prisma.botAgencyAccessRequest.findUnique({ where: { id: requestId } })
    if (!request || request.guildId !== interaction.guildId) throw new UserError('Dieser Antrag wurde nicht gefunden.')
    if (request.status !== 'PENDING') throw new UserError('Dieser Antrag wurde bereits entschieden.')
    if (!isAgencyAccessAuthority(request.authority)) throw new UserError('Der Antrag enthält eine unbekannte Behörde.')

    if (approve) {
      const roleId = await this.roleIdFor(request.guildId, request.authority)
      const member = await this.client.fetchMember(request.guildId, request.userId)
      if (!member) throw new UserError('Die antragstellende Person ist nicht mehr auf dem Server.')
      this.ensureCanManageMember(member)
      const nickname = agencyAccessNickname({
        authority: request.authority,
        firstName: request.firstName,
        lastName: request.lastName,
        serviceNumber: request.serviceNumber,
      })
      if (!nickname) throw new UserError('Der gespeicherte Name überschreitet Discords Spitznamenlimit.')

      await this.client.addRole(request.guildId, request.userId, roleId, 'Behördenzugang durch Administrator freigegeben')
      await this.client.modifyMember(request.guildId, request.userId, { nick: nickname }, 'Behördenzugang freigegeben')
      const roleMap = await this.roleMap()
      for (const oldAuthority of AUTHORITIES) {
        const oldRoleId = roleMap[oldAuthority]
        if (oldRoleId && oldRoleId !== roleId && member.roles.includes(oldRoleId)) {
          await this.client.removeRole(request.guildId, request.userId, oldRoleId, 'Behördenwechsel freigegeben')
        }
      }
      await prisma.botAgencyAccessMember.upsert({
        where: { guildId_userId: { guildId: request.guildId, userId: request.userId } },
        create: {
          guildId: request.guildId,
          userId: request.userId,
          authority: request.authority,
          firstName: request.firstName,
          lastName: request.lastName,
          rankName: request.rankName,
          serviceNumber: request.serviceNumber,
          active: true,
          updatedAt: new Date(),
        },
        update: {
          authority: request.authority,
          firstName: request.firstName,
          lastName: request.lastName,
          rankName: request.rankName,
          serviceNumber: request.serviceNumber,
          active: true,
          updatedAt: new Date(),
        },
      })
    }

    const decision = await prisma.botAgencyAccessRequest.updateMany({
      where: { id: request.id, status: 'PENDING' },
      data: {
        status: approve ? 'APPROVED' : 'REJECTED',
        pendingKey: null,
        reviewerId: interaction.user.id,
        updatedAt: new Date(),
      },
    })
    if (decision.count !== 1) throw new UserError('Dieser Antrag wurde bereits von einem anderen Administrator entschieden.')
    await this.notifyUser(request.userId, approve
      ? `Dein Antrag auf Zugang zur ${AGENCY_ACCESS_AUTHORITIES[request.authority].label} wurde angenommen. Deine Rolle und dein Server-Spitzname wurden aktualisiert.\n\nMit freundlichen Grüßen\n**FIB**`
      : 'Dein Antrag auf Behördenzugang wurde abgelehnt. Bitte wende dich bei Rückfragen an einen Administrator.\n\nMit freundlichen Grüßen\n**FIB**')

    if (interaction.message) {
      try {
        await interaction.getHook().editMessageById(interaction.message.id, {
          components: [this.reviewContainer(request, approve ? 'APPROVED' : 'REJECTED')],
          componentsV2: true,
          allowed_mentions: { parse: [] as never[] },
        })
      } catch (exception) {
        this.log.warn(`Entschiedener Antrag ${request.id} konnte nicht aktualisiert werden.`, exception)
      }
    }
  }

  private async profileFor(guildId: string, userId: string) {
    return prisma.botAgencyAccessMember.findUnique({ where: { guildId_userId: { guildId, userId } } })
  }

  private managementContainer(userId: string, profile: AccessProfile): ApiComponent {
    return container([
      textDisplay('## Behördenzugang verwalten'),
      textDisplay(`**Mitglied:** ${userId}\n${formatProfile(profile)}`),
      actionRow(
        Buttons.primary(`${PREFIX}admin-edit:${userId}`, 'Daten bearbeiten'),
        Buttons.danger(`${PREFIX}remove-confirm:${userId}`, 'Zugang entziehen'),
      ),
    ], this.accentColor())
  }

  private unassignedMemberContainer(userId: string): ApiComponent {
    return container([
      textDisplay('## Behördenzugang verwalten'),
      textDisplay(`Für <@${userId}> ist noch kein aktiver Behördenzugang gespeichert.`),
      actionRow(Buttons.primary(`${PREFIX}admin-add:${userId}`, 'Zugang zuweisen')),
    ], this.accentColor())
  }

  private async removeAccess(guildId: string, userId: string, reviewerId: string) {
    const profile = await this.profileFor(guildId, userId)
    if (!profile?.active || !isAgencyAccessAuthority(profile.authority)) throw new UserError('Für dieses Mitglied ist kein aktiver Behördenzugang gespeichert.')
    await this.cancelPendingRequests(guildId, userId, reviewerId)
    const member = await this.client.fetchMember(guildId, userId)
    if (!member) throw new UserError('Das Mitglied ist nicht mehr auf dem Server.')
    this.ensureCanManageMember(member)
    const roleMap = await this.roleMap()
    for (const roleId of new Set(Object.values(roleMap).filter(Boolean))) {
      if (member.roles.includes(roleId)) await this.client.removeRole(guildId, userId, roleId, 'Behördenzugang durch Administrator entzogen')
    }
    await this.client.modifyMember(guildId, userId, { nick: null }, 'Behördenzugang entzogen')
    await prisma.botAgencyAccessMember.update({
      where: { guildId_userId: { guildId, userId } },
      data: { active: false, updatedAt: new Date() },
    })
    await this.notifyUser(userId, 'Dein Behördenzugang wurde durch einen Administrator entzogen. Wenn du glaubst, dass dies ein Fehler war, wende dich bitte an einen Administrator.')
  }

  private async saveProfile(guildId: string, userId: string, profile: AccessProfile, actorId: string) {
    await this.cancelPendingRequests(guildId, userId, actorId)
    const nickname = agencyAccessNickname(profile)
    if (!nickname) throw new UserError('Der Name im Discord-Spitznamen wäre länger als 32 Zeichen. Bitte kürze Vor- oder Nachnamen.')
    const member = await this.client.fetchMember(guildId, userId)
    if (!member) throw new UserError('Das Mitglied ist nicht mehr auf dem Server.')
    this.ensureCanManageMember(member)
    const nextRoleId = await this.roleIdFor(guildId, profile.authority)
    if (!member.roles.includes(nextRoleId)) {
      await this.client.addRole(guildId, userId, nextRoleId, 'Behördenzugang durch Administrator bearbeitet')
    }
    const currentRoleMap = await this.roleMap()
    for (const oldRoleId of new Set(Object.values(currentRoleMap).filter(Boolean))) {
      if (oldRoleId !== nextRoleId && member.roles.includes(oldRoleId)) {
        await this.client.removeRole(guildId, userId, oldRoleId, 'Behördenzugang durch Administrator bearbeitet')
      }
    }
    await this.client.modifyMember(guildId, userId, { nick: nickname }, 'Behördenzugang durch Administrator bearbeitet')
    await prisma.botAgencyAccessMember.upsert({
      where: { guildId_userId: { guildId, userId } },
      create: { guildId, userId, ...profile, active: true, updatedAt: new Date() },
      update: { ...profile, active: true, updatedAt: new Date() },
    })
  }

  async onButton(interaction: Interaction) {
    if (!interaction.customId.startsWith(PREFIX)) return
    await this.run(interaction, async () => {
      if (!interaction.guildId) throw new UserError('Diese Aktion funktioniert nur auf einem Server.')
      const id = interaction.customId
      if (id === PREFIX + 'apply') {
        await this.reply(interaction, container([
          textDisplay('## Bitte bestätige die Datenpflege'),
          textDisplay(`Mit dem Antrag bestätigst du, dass du Änderungen an deinem Namen, Rang, deiner Dienstnummer oder Behörde eigenständig über „Zugang verwalten“ aktualisierst. Ein Behördenwechsel muss erneut von Administratoren freigegeben werden.\n\n${DATA_UPDATE_NOTICE}`),
          actionRow(Buttons.primary(PREFIX + 'accept-terms', 'Ich stimme zu & weiter'), Buttons.secondary(PREFIX + 'cancel', 'Abbrechen')),
        ], this.accentColor()))
        return
      }
      if (id === PREFIX + 'cancel') {
        await this.reply(interaction, success(this.config(), 'Vorgang abgebrochen.'))
        return
      }
      if (id === PREFIX + 'accept-terms') {
        if ((await this.profileFor(interaction.guildId, interaction.user.id))?.active) {
          throw new UserError('Für dich ist bereits ein Zugang gespeichert. Nutze „Zugang verwalten“, um ihn zu aktualisieren.')
        }
        if (await this.pendingRequest(interaction.guildId, interaction.user.id)) {
          throw new UserError('Für dich liegt bereits ein Antrag zur Prüfung vor.')
        }
        await interaction.editMessage({
          components: [this.authoritySelect(PREFIX + 'choose-new')],
          componentsV2: true,
          allowed_mentions: { parse: [] as never[] },
        })
        return
      }
      if (id === PREFIX + 'self-edit') {
        await this.startSelfEdit(interaction)
        return
      }
      if (id === PREFIX + 'manage') {
        if (!isAdmin(this.client, interaction)) {
          await this.startSelfEdit(interaction)
          return
        }
        await this.reply(interaction, brandedContainer([
          textDisplay(heading(this.config(), 'settings', 'Zugang verwalten')),
          divider(),
          textDisplay('Wähle, welche Zugangsdaten du verwalten möchtest.'),
          actionRow(
            Buttons.secondary(PREFIX + 'self-edit', 'Eigene Daten'),
            Buttons.secondary(PREFIX + 'manage-members', 'Mitglied verwalten'),
          ),
        ], 'STICKY', this.accentColor()))
        return
      }
      if (id === PREFIX + 'manage-members') {
        if (!isAdmin(this.client, interaction)) throw new UserError('Nur Discord-Administratoren dürfen andere Mitglieder verwalten.')
        await this.reply(interaction, brandedContainer([
          textDisplay(heading(this.config(), 'settings', 'Behördenzugang verwalten')),
          divider(),
          textDisplay('Wähle ein Mitglied aus. Du kannst aktive Zugangsdaten bearbeiten oder den Behördenzugang entziehen.'),
          actionRow(entitySelect(EntitySelectTarget.USER, PREFIX + 'manage-user', { placeholder: 'Mitglied auswählen', min: 1, max: 1 })),
        ], 'STICKY', this.accentColor()))
        return
      }
      if (id.startsWith(PREFIX + 'admin-edit:')) {
        if (!isAdmin(this.client, interaction)) throw new UserError('Nur Discord-Administratoren dürfen Mitgliederdaten bearbeiten.')
        const userId = id.slice((PREFIX + 'admin-edit:').length)
        const profile = await this.profileFor(interaction.guildId, userId)
        if (!profile?.active || !isAgencyAccessAuthority(profile.authority)) throw new UserError('Für dieses Mitglied ist kein aktiver Behördenzugang gespeichert.')
        await this.reply(interaction, this.authoritySelect(`${PREFIX}choose-admin:${userId}`, profile.authority))
        return
      }
      if (id.startsWith(PREFIX + 'admin-add:')) {
        if (!isAdmin(this.client, interaction)) throw new UserError('Nur Discord-Administratoren dürfen Behördenzugänge zuweisen.')
        const userId = id.slice((PREFIX + 'admin-add:').length)
        const existing = await this.profileFor(interaction.guildId, userId)
        if (existing?.active) {
          throw new UserError('Für dieses Mitglied besteht bereits ein aktiver Zugang.')
        }
        await this.reply(interaction, this.authoritySelect(`${PREFIX}choose-admin-new:${userId}`))
        return
      }
      if (id.startsWith(PREFIX + 'remove-confirm:')) {
        if (!isAdmin(this.client, interaction)) throw new UserError('Nur Discord-Administratoren dürfen Behördenzugänge entziehen.')
        const userId = id.slice((PREFIX + 'remove-confirm:').length)
        await this.reply(interaction, container([
          textDisplay('## Behördenzugang entziehen?'),
          textDisplay(`Der Zugang, die konfigurierte Behördenrolle und der Server-Spitzname für <@${userId}> werden entfernt. Das Mitglied bleibt auf dem Server.`),
          actionRow(Buttons.danger(`${PREFIX}remove:${userId}`, 'Zugang endgültig entziehen'), Buttons.secondary(PREFIX + 'cancel', 'Abbrechen')),
        ], this.accentColor()))
        return
      }
      if (id.startsWith(PREFIX + 'remove:')) {
        if (!isAdmin(this.client, interaction)) throw new UserError('Nur Discord-Administratoren dürfen Behördenzugänge entziehen.')
        const userId = id.slice((PREFIX + 'remove:').length)
        await this.removeAccess(interaction.guildId, userId, interaction.user.id)
        await this.reply(interaction, success(this.config(), 'Behördenzugang wurde entzogen. Das Mitglied bleibt auf dem Server.'))
        return
      }
      const reviewMatch = id.match(/^agency-access:(approve|reject):([0-9a-f-]{36})$/i)
      if (reviewMatch) {
        if (!isAdmin(this.client, interaction)) throw new UserError('Nur Discord-Administratoren dürfen Anträge entscheiden.')
        await interaction.deferEdit()
        await this.applyApprovedRequest(interaction, reviewMatch[2], reviewMatch[1] === 'approve')
        await this.reply(interaction, success(this.config(), reviewMatch[1] === 'approve' ? 'Der Antrag wurde angenommen.' : 'Der Antrag wurde abgelehnt.'))
        return
      }
      throw new UserError('Unbekannte Behördenzugangsaktion.')
    })
  }

  async onStringSelect(interaction: Interaction) {
    const customId = interaction.customId
    if (!customId.startsWith(PREFIX + 'choose-')) return
    await this.run(interaction, async () => {
      if (!interaction.guildId) throw new UserError('Diese Auswahl funktioniert nur auf einem Server.')
      const authorityId = interaction.values[0] ?? ''
      if (!isAgencyAccessAuthority(authorityId)) throw new UserError('Bitte wähle eine gültige Behörde aus.')
      if (customId === PREFIX + 'choose-new') {
        await interaction.replyModal(this.formModal(authorityId, 'new'))
        return
      }
      if (customId === PREFIX + 'choose-self') {
        const profile = await this.profileFor(interaction.guildId, interaction.user.id)
        if (!profile?.active || !isAgencyAccessAuthority(profile.authority)) throw new UserError('Dein Behördenzugang wurde zwischenzeitlich geändert.')
        await interaction.replyModal(this.formModal(authorityId, 'self', profile))
        return
      }
      const adminMatch = customId.match(/^agency-access:choose-admin:(\d{17,22})$/)
      if (adminMatch) {
        if (!isAdmin(this.client, interaction)) throw new UserError('Nur Discord-Administratoren dürfen Mitgliederdaten bearbeiten.')
        const profile = await this.profileFor(interaction.guildId, adminMatch[1])
        if (!profile?.active || !isAgencyAccessAuthority(profile.authority)) throw new UserError('Der gespeicherte Behördenzugang wurde nicht gefunden.')
        await interaction.replyModal(this.formModal(authorityId, 'admin', profile, adminMatch[1]))
        return
      }
      const addMatch = customId.match(/^agency-access:choose-admin-new:(\d{17,22})$/)
      if (addMatch) {
        if (!isAdmin(this.client, interaction)) throw new UserError('Nur Discord-Administratoren dürfen Behördenzugänge zuweisen.')
        await interaction.replyModal(this.formModal(authorityId, 'admin', undefined, addMatch[1]))
        return
      }
      throw new UserError('Unbekannte Behördenauswahl.')
    })
  }

  async onEntitySelect(interaction: Interaction) {
    if (interaction.customId !== PREFIX + 'manage-user') return
    await this.run(interaction, async () => {
      if (!interaction.guildId || !isAdmin(this.client, interaction)) throw new UserError('Nur Discord-Administratoren dürfen andere Mitglieder verwalten.')
      const userId = interaction.values[0]
      if (!userId) throw new UserError('Bitte wähle ein Mitglied aus.')
      const profile = await this.profileFor(interaction.guildId, userId)
      if (!profile?.active || !isAgencyAccessAuthority(profile.authority)) {
        await interaction.editMessage({
          components: [this.unassignedMemberContainer(userId)],
          componentsV2: true,
          allowed_mentions: { parse: [] as never[] },
        })
        return
      }
      await interaction.editMessage({
        components: [this.managementContainer(userId, {
          authority: profile.authority,
          firstName: profile.firstName,
          lastName: profile.lastName,
          rankName: profile.rankName,
          serviceNumber: profile.serviceNumber,
        })],
        componentsV2: true,
        allowed_mentions: { parse: [] as never[] },
      })
    })
  }

  async onModal(interaction: Interaction) {
    const customId = interaction.customId
    if (!customId.startsWith(PREFIX) || !customId.includes('-submit:')) return
    await this.run(interaction, async () => {
      if (!interaction.guildId) throw new UserError('Dieses Formular funktioniert nur auf einem Server.')
      const adminMatch = customId.match(/^agency-access:admin-submit:(\d{17,22}):([^:]+)$/)
      const submitMatch = customId.match(/^agency-access:(new|self)-submit:([^:]+)$/)
      const authorityId = adminMatch?.[2] ?? submitMatch?.[2] ?? ''
      if (!isAgencyAccessAuthority(authorityId)) throw new UserError('Das Formular enthält eine unbekannte Behörde.')
      const authority = authorityId
      const profile = this.profileFromModal(interaction, authority)
      await interaction.deferReply(true)

      if (adminMatch) {
        if (!isAdmin(this.client, interaction)) throw new UserError('Nur Discord-Administratoren dürfen Mitgliederdaten bearbeiten.')
        await this.saveProfile(interaction.guildId, adminMatch[1], profile, interaction.user.id)
        await this.notifyUser(adminMatch[1], 'Ein Administrator hat deine Behördenzugangsdaten aktualisiert.')
        await this.reply(interaction, success(this.config(), 'Mitgliederdaten wurden aktualisiert.'))
        return
      }
      if (submitMatch?.[1] === 'new') {
        await this.submitRequest(interaction, profile, 'NEW', true)
        return
      }
      if (submitMatch?.[1] === 'self') {
        const current = await this.profileFor(interaction.guildId, interaction.user.id)
        if (!current?.active || !isAgencyAccessAuthority(current.authority)) throw new UserError('Dein Behördenzugang wurde zwischenzeitlich geändert.')
        if (await this.pendingRequest(interaction.guildId, interaction.user.id)) throw new UserError('Für dich liegt bereits ein Antrag zur Prüfung vor.')
        if (current.authority !== profile.authority) {
          await this.submitRequest(interaction, profile, 'CHANGE', true)
        } else {
          await this.saveProfile(interaction.guildId, interaction.user.id, profile, interaction.user.id)
          await this.reply(interaction, success(this.config(), 'Deine Daten wurden aktualisiert.'))
        }
      }
    })
  }
}
