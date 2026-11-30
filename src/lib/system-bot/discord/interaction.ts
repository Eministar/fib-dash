import type { DiscordClient } from './client'
import type { CachedMember, GuildState } from './cache'
import type { Modal } from './components'
import { walkComponents } from './components'
import { prepareMessage } from './messages'
import type {
  ApiAttachment, ApiChannel, ApiCommandOption, ApiComponent, ApiInteraction, ApiMember, ApiMessage, ApiRole, ApiUser, MessagePayload,
} from './types'
import { ComponentType, InteractionType, MessageFlags, OptionType } from './types'

const CALLBACK = {
  PONG: 1,
  CHANNEL_MESSAGE: 4,
  DEFERRED_CHANNEL_MESSAGE: 5,
  DEFERRED_UPDATE_MESSAGE: 6,
  UPDATE_MESSAGE: 7,
  AUTOCOMPLETE_RESULT: 8,
  MODAL: 9,
} as const

/** Wert einer Slash-Command-Option (JDA: OptionMapping). */
export class OptionMapping {
  constructor(private readonly interaction: Interaction, readonly raw: ApiCommandOption) {}

  get name() {
    return this.raw.name
  }

  get type() {
    return this.raw.type
  }

  getAsString() {
    return String(this.raw.value ?? '')
  }

  getAsInt() {
    return Math.trunc(Number(this.raw.value))
  }

  getAsLong() {
    return Math.trunc(Number(this.raw.value))
  }

  getAsDouble() {
    return Number(this.raw.value)
  }

  getAsBoolean() {
    return this.raw.value === true || this.raw.value === 'true'
  }

  getAsUser(): ApiUser {
    const id = this.getAsString()
    return this.interaction.resolvedUser(id) ?? { id, username: 'unbekannt' }
  }

  /** Mitglied oder null, wenn der User nicht auf dem Server ist. */
  getAsMember(): CachedMember | null {
    return this.interaction.resolvedMember(this.getAsString())
  }

  getAsRole(): ApiRole {
    const id = this.getAsString()
    return this.interaction.resolvedRole(id) ?? { id, name: 'unbekannt', color: 0, hoist: false, position: 0, permissions: '0', managed: false, mentionable: false }
  }

  getAsChannel(): ApiChannel {
    const id = this.getAsString()
    return this.interaction.client.cache.channel(id) ?? this.interaction.raw.data?.resolved?.channels?.[id] ?? { id, type: 0 }
  }

  getAsAttachment(): ApiAttachment {
    const id = this.getAsString()
    const attachment = this.interaction.raw.data?.resolved?.attachments?.[id]
    if (!attachment) throw new Error(`Anhang ${id} fehlt in der Interaction`)
    return attachment
  }

  /** Mentionable: Rolle oder User. */
  getAsMentionableId() {
    return this.getAsString()
  }

  isRole() {
    const id = this.getAsString()
    return !!this.interaction.raw.data?.resolved?.roles?.[id]
  }
}

/**
 * Eine eingehende Interaction mit den Antwortwegen von JDA:
 * reply, deferReply, deferEdit, editMessage, replyModal, getHook().
 */
export class Interaction {
  private acknowledged = false
  private deferredEphemeral = false
  private readonly options: ApiCommandOption[]
  readonly subcommandName: string | null
  readonly subcommandGroup: string | null

  constructor(readonly client: DiscordClient, readonly raw: ApiInteraction) {
    let options = raw.data?.options ?? []
    let group: string | null = null
    let sub: string | null = null
    const groupOption = options.find((option) => option.type === OptionType.SUB_COMMAND_GROUP)
    if (groupOption) {
      group = groupOption.name
      options = groupOption.options ?? []
    }
    const subOption = options.find((option) => option.type === OptionType.SUB_COMMAND)
    if (subOption) {
      sub = subOption.name
      options = subOption.options ?? []
    }
    this.options = options
    this.subcommandGroup = group
    this.subcommandName = sub
  }

  // ------------------------------------------------------------- Kontext

  get id() {
    return this.raw.id
  }

  get type() {
    return this.raw.type
  }

  get name() {
    return this.raw.data?.name ?? ''
  }

  /** Vollständiger Pfad wie JDA getFullCommandName: `ticket category add`. */
  get fullCommandName() {
    return [this.name, this.subcommandGroup, this.subcommandName].filter(Boolean).join(' ')
  }

  get customId() {
    return this.raw.data?.custom_id ?? ''
  }

  get componentType() {
    return this.raw.data?.component_type ?? 0
  }

  get values() {
    return this.raw.data?.values ?? []
  }

  get guildId() {
    return this.raw.guild_id ?? null
  }

  get channelId() {
    return this.raw.channel_id ?? this.raw.channel?.id ?? ''
  }

  get guild(): GuildState | null {
    return this.client.cache.guild(this.raw.guild_id)
  }

  get channel(): ApiChannel | null {
    return this.client.cache.channel(this.channelId) ?? this.raw.channel ?? null
  }

  get user(): ApiUser {
    return this.raw.member?.user ?? this.raw.user ?? { id: '0', username: 'unbekannt' }
  }

  /** Mitglied aus dem Cache (aktuelle Rollen) bzw. aus der Interaction. */
  get member(): CachedMember | null {
    if (!this.raw.guild_id || !this.raw.member) return null
    return this.client.cache.member(this.raw.guild_id, this.user.id)
      ?? { ...this.raw.member, user: this.raw.member.user, guildId: this.raw.guild_id }
  }

  /** Vom Discord berechnete Rechte des Mitglieds im Channel. */
  get memberPermissions() {
    return BigInt(this.raw.member?.permissions ?? '0')
  }

  get message(): ApiMessage | null {
    return this.raw.message ?? null
  }

  isFromGuild() {
    return !!this.raw.guild_id
  }

  isAcknowledged() {
    return this.acknowledged
  }

  isCommand() {
    return this.raw.type === InteractionType.APPLICATION_COMMAND
  }

  isAutocomplete() {
    return this.raw.type === InteractionType.APPLICATION_COMMAND_AUTOCOMPLETE
  }

  isModal() {
    return this.raw.type === InteractionType.MODAL_SUBMIT
  }

  isButton() {
    return this.raw.type === InteractionType.MESSAGE_COMPONENT && this.componentType === ComponentType.BUTTON
  }

  isStringSelect() {
    return this.raw.type === InteractionType.MESSAGE_COMPONENT && this.componentType === ComponentType.STRING_SELECT
  }

  isEntitySelect() {
    return this.raw.type === InteractionType.MESSAGE_COMPONENT && this.componentType >= ComponentType.USER_SELECT && this.componentType <= ComponentType.CHANNEL_SELECT
  }

  // ------------------------------------------------------------- Optionen

  getOption(name: string): OptionMapping | null {
    const option = this.options.find((item) => item.name === name)
    return option ? new OptionMapping(this, option) : null
  }

  getOptions() {
    return this.options.map((option) => new OptionMapping(this, option))
  }

  /** Fokussierte Option beim Autocomplete. */
  getFocusedOption() {
    const option = this.options.find((item) => item.focused)
    return option ? { name: option.name, value: String(option.value ?? '') } : { name: '', value: '' }
  }

  resolvedUser(id: string): ApiUser | null {
    return this.raw.data?.resolved?.users?.[id] ?? this.client.cache.user(id)
  }

  resolvedMember(id: string): CachedMember | null {
    const guildId = this.raw.guild_id
    if (!guildId) return null
    const cached = this.client.cache.member(guildId, id)
    if (cached) return cached
    const member = this.raw.data?.resolved?.members?.[id]
    const user = this.resolvedUser(id)
    if (!member || !user) return null
    return { ...(member as ApiMember), user, guildId }
  }

  resolvedRole(id: string): ApiRole | null {
    return (this.raw.guild_id ? this.client.cache.role(this.raw.guild_id, id) : null) ?? this.raw.data?.resolved?.roles?.[id] ?? null
  }

  /** Entity-Select: ausgewählte Rollen/User/Channels. */
  get mentions() {
    const resolved = this.raw.data?.resolved
    const ids = this.values
    return {
      roles: ids.map((id) => this.resolvedRole(id)).filter((role): role is ApiRole => !!role),
      users: ids.map((id) => resolved?.users?.[id]).filter((user): user is ApiUser => !!user),
      members: ids.map((id) => this.resolvedMember(id)).filter((member): member is CachedMember => !!member),
      channels: ids.map((id) => this.client.cache.channel(id) ?? resolved?.channels?.[id]).filter((channel): channel is ApiChannel => !!channel),
    }
  }

  /** Modal-Wert per custom_id (Textfelder: Text, Menüs: erster Wert). */
  getValue(customId: string): { getAsString(): string; getAsStringList(): string[] } | null {
    let found: ApiComponent | null = null
    walkComponents(this.raw.data?.components, (component) => {
      if (component.custom_id === customId) found = component
    })
    if (!found) return null
    const component = found as ApiComponent
    const values = Array.isArray(component.values) ? (component.values as string[]) : []
    const text = typeof component.value === 'string' ? component.value : values[0] ?? ''
    return { getAsString: () => text, getAsStringList: () => values }
  }

  // ------------------------------------------------------------- Antworten

  private async callback(type: number, data?: unknown, files?: { name: string; data: Buffer | Uint8Array; contentType?: string }[]) {
    if (this.acknowledged) throw new Error('Interaction wurde bereits bestätigt')
    this.acknowledged = true
    const body = data === undefined ? { type } : { type, data }
    await this.client.rest.post(`/interactions/${this.raw.id}/${this.raw.token}/callback`, { body, files, auth: false })
  }

  /** Antwort (JDA: reply/replyComponents). */
  async reply(payload: MessagePayload | string, ephemeral = false) {
    const message = typeof payload === 'string' ? { content: payload } : payload
    const { body, files } = prepareMessage({ ...message, ephemeral: ephemeral || message.ephemeral })
    await this.callback(CALLBACK.CHANNEL_MESSAGE, body, files)
  }

  async replyEphemeral(payload: MessagePayload | string) {
    return this.reply(payload, true)
  }

  async deferReply(ephemeral = false) {
    this.deferredEphemeral = ephemeral
    await this.callback(CALLBACK.DEFERRED_CHANNEL_MESSAGE, ephemeral ? { flags: MessageFlags.EPHEMERAL } : {})
  }

  /** Bestätigt eine Komponenten-Interaction ohne sichtbare Änderung. */
  async deferEdit() {
    await this.callback(CALLBACK.DEFERRED_UPDATE_MESSAGE)
  }

  /** Bearbeitet die Nachricht der Komponente (JDA: editMessage/editComponents). */
  async editMessage(payload: MessagePayload) {
    const { body, files } = prepareMessage(payload)
    await this.callback(CALLBACK.UPDATE_MESSAGE, body, files)
  }

  async replyModal(modal: Modal) {
    await this.callback(CALLBACK.MODAL, modal)
  }

  async replyChoices(choices: { name: string; value: string | number }[]) {
    await this.callback(CALLBACK.AUTOCOMPLETE_RESULT, {
      choices: choices.slice(0, 25).map((choice) => ({ name: choice.name.slice(0, 100), value: typeof choice.value === 'string' ? choice.value.slice(0, 100) : choice.value })),
    })
  }

  /** Followups und Bearbeitungen der ursprünglichen Antwort (JDA: InteractionHook). */
  getHook() {
    const base = `/webhooks/${this.raw.application_id}/${this.raw.token}`
    const rest = this.client.rest
    const ephemeralDefault = () => this.deferredEphemeral
    return {
      sendMessage: async (payload: MessagePayload | string, ephemeral?: boolean) => {
        const message = typeof payload === 'string' ? { content: payload } : payload
        const { body, files } = prepareMessage({ ...message, ephemeral: ephemeral ?? message.ephemeral ?? ephemeralDefault() })
        return rest.post<ApiMessage>(base, { body, files, auth: false, query: { wait: true } })
      },
      editOriginal: async (payload: MessagePayload | string) => {
        const message = typeof payload === 'string' ? { content: payload } : payload
        const { body, files } = prepareMessage(message)
        return rest.patch<ApiMessage>(`${base}/messages/@original`, { body, files, auth: false })
      },
      deleteOriginal: async () => rest.delete(`${base}/messages/@original`, { auth: false }),
      editMessageById: async (messageId: string, payload: MessagePayload) => {
        const { body, files } = prepareMessage(payload)
        return rest.patch<ApiMessage>(`${base}/messages/${messageId}`, { body, files, auth: false })
      },
      deleteMessageById: async (messageId: string) => rest.delete(`${base}/messages/${messageId}`, { auth: false }),
      retrieveOriginal: async () => rest.get<ApiMessage>(`${base}/messages/@original`, { auth: false }),
    }
  }

  /**
   * Antwortet passend zum Zustand: vor der Bestätigung als Antwort, danach als Followup
   * (häufiges Muster im Java-Bot: `if (event.isAcknowledged()) hook.send… else reply…`).
   */
  async respond(payload: MessagePayload | string, ephemeral = true) {
    if (this.acknowledged) {
      await this.getHook().sendMessage(payload, ephemeral)
      return
    }
    await this.reply(payload, ephemeral)
  }
}
