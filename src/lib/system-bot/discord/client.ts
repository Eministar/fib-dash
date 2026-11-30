import { DiscordCache, type CachedMember, type GuildState } from './cache'
import { Interaction } from './interaction'
import { prepareMessage } from './messages'
import { channelPermissions, basePermissions, hasBits, Permission } from './permissions'
import { DiscordRest, ErrorCode, isDiscordError } from './rest'
import type {
  ApiAuditLog, ApiChannel, ApiEmoji, ApiGuild, ApiMember, ApiMessage, ApiRole, ApiUser, MessagePayload, Snowflake,
} from './types'
import { InteractionType, isThreadType } from './types'

const GATEWAY_URL = 'wss://gateway.discord.gg/?v=10&encoding=json'

/** Wie im Java-Bot: GUILDS + GUILD_MEMBERS + GUILD_EXPRESSIONS + GUILD_MESSAGES + GUILD_MESSAGE_REACTIONS + MESSAGE_CONTENT. */
export const INTENTS = (1 << 0) | (1 << 1) | (1 << 3) | (1 << 9) | (1 << 10) | (1 << 15)

const FATAL_CLOSE_CODES = new Set([4004, 4010, 4011, 4012, 4013, 4014])
const LOG = '[SystemBot]'

type GatewayPayload = { op: number; d: unknown; s: number | null; t: string | null }

export type MessageDeleteEvent = { messageId: Snowflake; channelId: Snowflake; guildId: Snowflake | null }
export type MessageBulkDeleteEvent = { messageIds: Snowflake[]; channelId: Snowflake; guildId: Snowflake | null }
export type MemberRemoveEvent = { guildId: Snowflake; user: ApiUser; member: CachedMember | null }
export type MemberRoleEvent = { guildId: Snowflake; member: CachedMember; roles: ApiRole[] }
export type RoleUpdateEvent = { guildId: Snowflake; before: ApiRole | null; after: ApiRole }
export type ChannelUpdateEvent = { guildId: Snowflake | null; before: ApiChannel | null; after: ApiChannel }
export type ReactionAddEvent = {
  userId: Snowflake
  channelId: Snowflake
  messageId: Snowflake
  guildId: Snowflake | null
  emoji: ApiEmoji
  member: CachedMember | null
  messageAuthorId?: Snowflake
}

/** Alle Ereignisse, die Module empfangen (entspricht den ListenerAdapter-Methoden von JDA). */
export interface BotEventHandler {
  onReady?(): void | Promise<void>
  onGuildReady?(guild: GuildState): void | Promise<void>
  onShutdown?(): void | Promise<void>
  onSlashCommand?(interaction: Interaction): void | Promise<void>
  onAutocomplete?(interaction: Interaction): void | Promise<void>
  onButton?(interaction: Interaction): void | Promise<void>
  onStringSelect?(interaction: Interaction): void | Promise<void>
  onEntitySelect?(interaction: Interaction): void | Promise<void>
  onModal?(interaction: Interaction): void | Promise<void>
  onMessageReceived?(message: ApiMessage): void | Promise<void>
  onMessageUpdate?(message: ApiMessage): void | Promise<void>
  onMessageDelete?(event: MessageDeleteEvent): void | Promise<void>
  onMessageBulkDelete?(event: MessageBulkDeleteEvent): void | Promise<void>
  onGuildMemberJoin?(member: CachedMember): void | Promise<void>
  onGuildMemberRemove?(event: MemberRemoveEvent): void | Promise<void>
  onGuildMemberRoleAdd?(event: MemberRoleEvent): void | Promise<void>
  onGuildMemberRoleRemove?(event: MemberRoleEvent): void | Promise<void>
  onRoleCreate?(guildId: Snowflake, role: ApiRole): void | Promise<void>
  onRoleDelete?(guildId: Snowflake, role: ApiRole): void | Promise<void>
  onRoleUpdate?(event: RoleUpdateEvent): void | Promise<void>
  onChannelCreate?(channel: ApiChannel): void | Promise<void>
  onChannelDelete?(channel: ApiChannel): void | Promise<void>
  onChannelUpdate?(event: ChannelUpdateEvent): void | Promise<void>
  onMessageReactionAdd?(event: ReactionAddEvent): void | Promise<void>
}

/**
 * Discord-Client des System-Bots: Gateway, Cache, REST und Event-Verteilung.
 * Ersetzt JDA im ehemaligen Java-Bot.
 */
export class DiscordClient {
  readonly cache = new DiscordCache()
  readonly rest: DiscordRest
  private readonly handlers: BotEventHandler[] = []
  selfUser: ApiUser | null = null
  applicationId = ''

  private socket: WebSocket | null = null
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null
  private firstHeartbeat: ReturnType<typeof setTimeout> | null = null
  private heartbeatAcked = true
  private sequence: number | null = null
  private sessionId: string | null = null
  private resumeUrl: string | null = null
  private reconnectDelayMs = 1_000
  private stopped = false
  private readyFired = false
  private readonly pendingGuilds = new Set<Snowflake>()
  private readonly chunking = new Set<Snowflake>()
  private presence: { activities: { name: string; type: number; state?: string }[]; status: string } = { activities: [], status: 'online' }
  private readyWaiters: (() => void)[] = []

  constructor(private readonly token: () => string) {
    this.rest = new DiscordRest(token)
  }

  /** Registriert ein Modul; es implementiert beliebige Methoden aus BotEventHandler. */
  addHandler(handler: object) {
    this.handlers.push(handler as BotEventHandler)
  }

  get isReady() {
    return this.readyFired
  }

  waitUntilReady() {
    if (this.readyFired) return Promise.resolve()
    return new Promise<void>((resolve) => this.readyWaiters.push(resolve))
  }

  // ===================================================================== Gateway

  start(initialPresence?: { name: string; type: number }) {
    if (initialPresence) this.presence = { activities: [initialPresence], status: 'online' }
    this.stopped = false
    this.connect()
  }

  async shutdown() {
    this.stopped = true
    await this.emit('onShutdown')
    this.stopHeartbeat()
    this.socket?.close(1000, 'shutdown')
    this.socket = null
  }

  /** Setzt die Aktivität (JDA: getPresence().setActivity). Typ: 0 Playing, 2 Listening, 3 Watching, 4 Custom. */
  setActivity(activity: { name: string; type: number; state?: string }) {
    this.presence = { activities: [activity], status: 'online' }
    this.send({ op: 3, d: { since: null, activities: this.presence.activities, status: 'online', afk: false } })
  }

  private send(payload: { op: number; d: unknown }) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(payload))
  }

  private stopHeartbeat() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer)
    if (this.firstHeartbeat) clearTimeout(this.firstHeartbeat)
    this.heartbeatTimer = null
    this.firstHeartbeat = null
  }

  private startHeartbeat(intervalMs: number) {
    this.stopHeartbeat()
    this.heartbeatAcked = true
    const beat = () => {
      if (!this.heartbeatAcked) {
        this.socket?.close(4000, 'heartbeat timeout')
        return
      }
      this.heartbeatAcked = false
      this.send({ op: 1, d: this.sequence })
    }
    this.firstHeartbeat = setTimeout(beat, Math.floor(intervalMs * Math.random()))
    this.firstHeartbeat.unref?.()
    this.heartbeatTimer = setInterval(beat, intervalMs)
    this.heartbeatTimer.unref?.()
  }

  private identify() {
    this.send({
      op: 2,
      d: {
        token: this.token(),
        intents: INTENTS,
        properties: { os: process.platform, browser: 'fib-system-bot', device: 'fib-system-bot' },
        presence: { since: null, activities: this.presence.activities, status: this.presence.status, afk: false },
        large_threshold: 250,
      },
    })
  }

  private resume() {
    this.send({ op: 6, d: { token: this.token(), session_id: this.sessionId, seq: this.sequence } })
  }

  private forgetSession() {
    this.sessionId = null
    this.resumeUrl = null
    this.sequence = null
  }

  private scheduleReconnect() {
    if (this.stopped) return
    const delay = this.reconnectDelayMs
    this.reconnectDelayMs = Math.min(this.reconnectDelayMs * 2, 60_000)
    setTimeout(() => this.connect(), delay).unref?.()
  }

  private connect() {
    if (this.stopped) return
    const resuming = !!(this.sessionId && this.resumeUrl)
    const ws = new WebSocket(resuming ? `${this.resumeUrl}/?v=10&encoding=json` : GATEWAY_URL)
    this.socket = ws

    ws.addEventListener('message', (event) => {
      let payload: GatewayPayload
      try {
        payload = JSON.parse(String(event.data)) as GatewayPayload
      } catch {
        return
      }
      if (payload.s !== null && payload.s !== undefined) this.sequence = payload.s
      switch (payload.op) {
        case 0:
          try {
            this.onDispatch(payload.t ?? '', payload.d)
          } catch (error) {
            console.error(`${LOG} Event ${payload.t} fehlgeschlagen:`, error)
          }
          break
        case 1: this.send({ op: 1, d: this.sequence }); break
        case 7: ws.close(4000, 'reconnect requested'); break
        case 9:
          if (!payload.d) this.forgetSession()
          setTimeout(() => (payload.d ? this.resume() : this.identify()), 1_000 + Math.random() * 4_000).unref?.()
          break
        case 10:
          this.startHeartbeat((payload.d as { heartbeat_interval: number }).heartbeat_interval)
          if (resuming) this.resume()
          else this.identify()
          break
        case 11: this.heartbeatAcked = true; break
      }
    })

    ws.addEventListener('close', (event) => {
      if (this.socket === ws) this.socket = null
      this.stopHeartbeat()
      if (this.stopped) return
      if (FATAL_CLOSE_CODES.has(event.code)) {
        console.error(`${LOG} Verbindung dauerhaft abgelehnt (${event.code} ${event.reason}). ` +
          (event.code === 4014
            ? 'Im Discord Developer Portal „Server Members Intent“ und „Message Content Intent“ aktivieren.'
            : 'SYSTEM_BOT_TOKEN prüfen.'))
        return
      }
      if (event.code === 1000 || event.code === 1001) this.forgetSession()
      console.warn(`${LOG} Gateway getrennt (${event.code || 'unbekannt'}), verbinde neu …`)
      this.scheduleReconnect()
    })

    ws.addEventListener('error', () => {
      // close folgt und baut neu auf.
    })
  }

  private requestMembers(guildId: Snowflake) {
    this.chunking.add(guildId)
    this.send({ op: 8, d: { guild_id: guildId, query: '', limit: 0 } })
  }

  private markGuildReady(guildId: Snowflake) {
    this.chunking.delete(guildId)
    const guild = this.cache.guild(guildId)
    if (guild) void this.emit('onGuildReady', guild)
    if (this.pendingGuilds.delete(guildId) && this.pendingGuilds.size === 0) this.fireReady()
  }

  private fireReady() {
    if (this.readyFired) return
    this.readyFired = true
    console.log(`${LOG} Bereit als ${this.selfUser?.username ?? '?'} (${this.selfUser?.id ?? '?'}) · ${this.cache.guilds.size} Server`)
    for (const resolve of this.readyWaiters.splice(0)) resolve()
    void this.emit('onReady')
  }

  // ===================================================================== Dispatch

  private onDispatch(type: string, data: unknown) {
    switch (type) {
      case 'READY': {
        const ready = data as { session_id: string; resume_gateway_url: string; user: ApiUser; application: { id: string }; guilds: { id: string }[] }
        this.sessionId = ready.session_id
        this.resumeUrl = ready.resume_gateway_url
        this.selfUser = ready.user
        this.applicationId = ready.application?.id ?? ready.user.id
        this.reconnectDelayMs = 1_000
        this.cache.rememberUser(ready.user)
        if (!this.readyFired) {
          for (const guild of ready.guilds) this.pendingGuilds.add(guild.id)
          if (this.pendingGuilds.size === 0) this.fireReady()
          // Sicherheitsnetz: falls ein Server nie ankommt, trotzdem starten.
          setTimeout(() => {
            if (!this.readyFired) {
              console.warn(`${LOG} Nicht alle Server geladen (${this.pendingGuilds.size} offen) – starte trotzdem.`)
              this.pendingGuilds.clear()
              this.fireReady()
            }
          }, 60_000).unref?.()
        }
        break
      }
      case 'RESUMED':
        this.reconnectDelayMs = 1_000
        break
      case 'GUILD_CREATE': {
        const guild = data as ApiGuild
        if (guild.unavailable) break
        this.cache.upsertGuild(guild)
        this.requestMembers(guild.id)
        break
      }
      case 'GUILD_UPDATE':
        this.cache.upsertGuild(data as ApiGuild)
        break
      case 'GUILD_DELETE': {
        const guild = data as { id: string; unavailable?: boolean }
        if (!guild.unavailable) this.cache.removeGuild(guild.id)
        break
      }
      case 'GUILD_MEMBERS_CHUNK': {
        const chunk = data as { guild_id: string; members: ApiMember[]; chunk_index: number; chunk_count: number }
        const guild = this.cache.guild(chunk.guild_id)
        if (guild) for (const member of chunk.members) this.cache.putMember(guild, member)
        if (chunk.chunk_index >= chunk.chunk_count - 1 && this.chunking.has(chunk.guild_id)) this.markGuildReady(chunk.guild_id)
        break
      }
      case 'GUILD_MEMBER_ADD': {
        const member = data as ApiMember & { guild_id: string }
        const guild = this.cache.guild(member.guild_id)
        if (!guild) break
        guild.memberCount++
        const cached = this.cache.putMember(guild, member)
        if (cached) void this.emit('onGuildMemberJoin', cached)
        break
      }
      case 'GUILD_MEMBER_UPDATE': {
        const update = data as ApiMember & { guild_id: string; user: ApiUser }
        const { before, after } = this.cache.upsertMember(update.guild_id, update)
        if (!after) break
        if (before) {
          const added = after.roles.filter((id) => !before.roles.includes(id))
          const removed = before.roles.filter((id) => !after.roles.includes(id))
          const guild = this.cache.guild(update.guild_id)
          const toRoles = (ids: string[]) => ids.map((id) => guild?.roles.get(id)).filter((role): role is ApiRole => !!role)
          if (removed.length) void this.emit('onGuildMemberRoleRemove', { guildId: update.guild_id, member: after, roles: toRoles(removed) })
          if (added.length) void this.emit('onGuildMemberRoleAdd', { guildId: update.guild_id, member: after, roles: toRoles(added) })
        }
        break
      }
      case 'GUILD_MEMBER_REMOVE': {
        const removal = data as { guild_id: string; user: ApiUser }
        const guild = this.cache.guild(removal.guild_id)
        if (guild) guild.memberCount = Math.max(0, guild.memberCount - 1)
        const member = this.cache.removeMember(removal.guild_id, removal.user.id)
        this.cache.rememberUser(removal.user)
        void this.emit('onGuildMemberRemove', { guildId: removal.guild_id, user: removal.user, member })
        break
      }
      case 'GUILD_ROLE_CREATE': {
        const event = data as { guild_id: string; role: ApiRole }
        this.cache.upsertRole(event.guild_id, event.role)
        void this.emit('onRoleCreate', event.guild_id, event.role)
        break
      }
      case 'GUILD_ROLE_UPDATE': {
        const event = data as { guild_id: string; role: ApiRole }
        const { before, after } = this.cache.upsertRole(event.guild_id, event.role)
        void this.emit('onRoleUpdate', { guildId: event.guild_id, before, after })
        break
      }
      case 'GUILD_ROLE_DELETE': {
        const event = data as { guild_id: string; role_id: string }
        const role = this.cache.removeRole(event.guild_id, event.role_id)
        if (role) void this.emit('onRoleDelete', event.guild_id, role)
        break
      }
      case 'GUILD_EMOJIS_UPDATE': {
        const event = data as { guild_id: string; emojis: ApiEmoji[] }
        const guild = this.cache.guild(event.guild_id)
        if (guild) guild.emojis = event.emojis
        break
      }
      case 'CHANNEL_CREATE': {
        const channel = data as ApiChannel
        if (!channel.guild_id) break
        this.cache.upsertChannel(channel)
        void this.emit('onChannelCreate', channel)
        break
      }
      case 'CHANNEL_UPDATE': {
        const channel = data as ApiChannel
        const { before, after } = this.cache.upsertChannel(channel)
        void this.emit('onChannelUpdate', { guildId: channel.guild_id ?? null, before, after })
        break
      }
      case 'CHANNEL_DELETE': {
        const channel = data as ApiChannel
        this.cache.removeChannel(channel.id)
        void this.emit('onChannelDelete', channel)
        break
      }
      case 'THREAD_CREATE':
      case 'THREAD_UPDATE':
        this.cache.upsertChannel(data as ApiChannel)
        break
      case 'THREAD_DELETE':
        this.cache.removeChannel((data as { id: string }).id)
        break
      case 'THREAD_LIST_SYNC': {
        const sync = data as { guild_id: string; threads: ApiChannel[] }
        for (const thread of sync.threads) this.cache.upsertChannel({ ...thread, guild_id: sync.guild_id })
        break
      }
      case 'MESSAGE_CREATE': {
        const message = data as ApiMessage
        this.cache.rememberUser(message.author)
        if (message.guild_id && message.member && !message.webhook_id) {
          const known = this.cache.member(message.guild_id, message.author.id)
          if (known) this.cache.upsertMember(message.guild_id, { ...message.member, user: message.author })
        }
        void this.emit('onMessageReceived', message)
        break
      }
      case 'MESSAGE_UPDATE': {
        const message = data as ApiMessage
        // JDA meldet nur echte Bearbeitungen (Embed-Nachladen zählt nicht).
        if (!message.author || !message.edited_timestamp) break
        void this.emit('onMessageUpdate', message)
        break
      }
      case 'MESSAGE_DELETE': {
        const event = data as { id: string; channel_id: string; guild_id?: string }
        void this.emit('onMessageDelete', { messageId: event.id, channelId: event.channel_id, guildId: event.guild_id ?? null })
        break
      }
      case 'MESSAGE_DELETE_BULK': {
        const event = data as { ids: string[]; channel_id: string; guild_id?: string }
        void this.emit('onMessageBulkDelete', { messageIds: event.ids, channelId: event.channel_id, guildId: event.guild_id ?? null })
        break
      }
      case 'MESSAGE_REACTION_ADD': {
        const event = data as { user_id: string; channel_id: string; message_id: string; guild_id?: string; emoji: ApiEmoji; member?: ApiMember; message_author_id?: string }
        let member: CachedMember | null = null
        if (event.guild_id && event.member?.user) member = this.cache.upsertMember(event.guild_id, event.member).after
        void this.emit('onMessageReactionAdd', {
          userId: event.user_id,
          channelId: event.channel_id,
          messageId: event.message_id,
          guildId: event.guild_id ?? null,
          emoji: event.emoji,
          member,
          messageAuthorId: event.message_author_id,
        })
        break
      }
      case 'INTERACTION_CREATE':
        this.dispatchInteraction(new Interaction(this, data as import('./types').ApiInteraction))
        break
    }
  }

  private dispatchInteraction(interaction: Interaction) {
    switch (interaction.type) {
      case InteractionType.APPLICATION_COMMAND:
        void this.emit('onSlashCommand', interaction)
        break
      case InteractionType.APPLICATION_COMMAND_AUTOCOMPLETE:
        void this.emit('onAutocomplete', interaction)
        break
      case InteractionType.MODAL_SUBMIT:
        void this.emit('onModal', interaction)
        break
      case InteractionType.MESSAGE_COMPONENT:
        if (interaction.isButton()) void this.emit('onButton', interaction)
        else if (interaction.isStringSelect()) void this.emit('onStringSelect', interaction)
        else if (interaction.isEntitySelect()) void this.emit('onEntitySelect', interaction)
        break
    }
  }

  /** Ruft das Ereignis in allen Modulen auf; Fehler eines Moduls stören die anderen nicht. */
  private async emit<K extends keyof BotEventHandler>(name: K, ...args: Parameters<NonNullable<BotEventHandler[K]>>) {
    await Promise.all(this.handlers.map(async (handler) => {
      const fn = handler[name] as ((...params: unknown[]) => unknown) | undefined
      if (!fn) return
      try {
        await fn.apply(handler, args)
      } catch (error) {
        console.error(`${LOG} ${handler.constructor.name}.${String(name)} fehlgeschlagen:`, error)
      }
    }))
  }

  // ===================================================================== REST-Helfer

  sendMessage(channelId: Snowflake, payload: MessagePayload | string) {
    const message = typeof payload === 'string' ? { content: payload } : payload
    const { body, files } = prepareMessage(message)
    return this.rest.post<ApiMessage>(`/channels/${channelId}/messages`, { body, files })
  }

  editMessage(channelId: Snowflake, messageId: Snowflake, payload: MessagePayload | string) {
    const message = typeof payload === 'string' ? { content: payload } : payload
    const { body, files } = prepareMessage(message)
    return this.rest.patch<ApiMessage>(`/channels/${channelId}/messages/${messageId}`, { body, files })
  }

  deleteMessage(channelId: Snowflake, messageId: Snowflake, reason?: string) {
    return this.rest.delete<void>(`/channels/${channelId}/messages/${messageId}`, { reason })
  }

  fetchMessage(channelId: Snowflake, messageId: Snowflake) {
    return this.rest.get<ApiMessage>(`/channels/${channelId}/messages/${messageId}`)
  }

  /** Nachricht oder null, wenn sie (oder der Channel) nicht mehr existiert. */
  async fetchMessageOrNull(channelId: Snowflake, messageId: Snowflake) {
    try {
      return await this.fetchMessage(channelId, messageId)
    } catch (error) {
      if (isDiscordError(error, ErrorCode.UNKNOWN_MESSAGE, ErrorCode.UNKNOWN_CHANNEL, ErrorCode.MISSING_ACCESS)) return null
      throw error
    }
  }

  fetchMessages(channelId: Snowflake, query: { before?: string; after?: string; around?: string; limit?: number } = {}) {
    return this.rest.get<ApiMessage[]>(`/channels/${channelId}/messages`, { query: { limit: query.limit ?? 100, before: query.before, after: query.after, around: query.around } })
  }

  /** Gesamter Verlauf, älteste Nachricht zuerst (für Transkripte). */
  async fetchHistory(channelId: Snowflake, max = 10_000) {
    const messages: ApiMessage[] = []
    let before: string | undefined
    while (messages.length < max) {
      const batch = await this.fetchMessages(channelId, { before, limit: 100 })
      if (!batch.length) break
      messages.push(...batch)
      before = batch[batch.length - 1].id
      if (batch.length < 100) break
    }
    return messages.reverse()
  }

  bulkDelete(channelId: Snowflake, messageIds: Snowflake[], reason?: string) {
    if (messageIds.length === 1) return this.deleteMessage(channelId, messageIds[0], reason)
    return this.rest.post<void>(`/channels/${channelId}/messages/bulk-delete`, { body: { messages: messageIds }, reason })
  }

  pinMessage(channelId: Snowflake, messageId: Snowflake) {
    return this.rest.put<void>(`/channels/${channelId}/pins/${messageId}`)
  }

  addReaction(channelId: Snowflake, messageId: Snowflake, emoji: string) {
    return this.rest.put<void>(`/channels/${channelId}/messages/${messageId}/reactions/${encodeURIComponent(emoji)}/@me`)
  }

  removeUserReaction(channelId: Snowflake, messageId: Snowflake, emoji: string, userId: Snowflake) {
    return this.rest.delete<void>(`/channels/${channelId}/messages/${messageId}/reactions/${encodeURIComponent(emoji)}/${userId}`)
  }

  async openDm(userId: Snowflake) {
    return this.rest.post<ApiChannel>('/users/@me/channels', { body: { recipient_id: userId } })
  }

  async sendDm(userId: Snowflake, payload: MessagePayload | string) {
    const channel = await this.openDm(userId)
    return this.sendMessage(channel.id, payload)
  }

  async fetchUser(userId: Snowflake) {
    const cached = this.cache.user(userId)
    if (cached) return cached
    const user = await this.rest.get<ApiUser>(`/users/${userId}`)
    this.cache.rememberUser(user)
    return user
  }

  async fetchUserOrNull(userId: Snowflake) {
    try {
      return await this.fetchUser(userId)
    } catch (error) {
      if (isDiscordError(error, ErrorCode.UNKNOWN_USER)) return null
      if (isDiscordError(error) && error.status === 404) return null
      throw error
    }
  }

  /** Mitglied aus Cache oder per REST (JDA: retrieveMemberById); null, wenn nicht auf dem Server. */
  async fetchMember(guildId: Snowflake, userId: Snowflake): Promise<CachedMember | null> {
    const cached = this.cache.member(guildId, userId)
    if (cached) return cached
    try {
      const member = await this.rest.get<ApiMember>(`/guilds/${guildId}/members/${userId}`)
      const guild = this.cache.guild(guildId)
      return guild ? this.cache.putMember(guild, member) : member.user ? { ...member, user: member.user, guildId } : null
    } catch (error) {
      if (isDiscordError(error, ErrorCode.UNKNOWN_MEMBER, ErrorCode.UNKNOWN_USER)) return null
      throw error
    }
  }

  addRole(guildId: Snowflake, userId: Snowflake, roleId: Snowflake, reason?: string) {
    return this.rest.put<void>(`/guilds/${guildId}/members/${userId}/roles/${roleId}`, { reason })
  }

  removeRole(guildId: Snowflake, userId: Snowflake, roleId: Snowflake, reason?: string) {
    return this.rest.delete<void>(`/guilds/${guildId}/members/${userId}/roles/${roleId}`, { reason })
  }

  modifyMember(guildId: Snowflake, userId: Snowflake, body: Record<string, unknown>, reason?: string) {
    return this.rest.patch<ApiMember>(`/guilds/${guildId}/members/${userId}`, { body, reason })
  }

  timeout(guildId: Snowflake, userId: Snowflake, until: Date | null, reason?: string) {
    return this.modifyMember(guildId, userId, { communication_disabled_until: until ? until.toISOString() : null }, reason)
  }

  kick(guildId: Snowflake, userId: Snowflake, reason?: string) {
    return this.rest.delete<void>(`/guilds/${guildId}/members/${userId}`, { reason })
  }

  ban(guildId: Snowflake, userId: Snowflake, deleteMessageSeconds = 0, reason?: string) {
    return this.rest.put<void>(`/guilds/${guildId}/bans/${userId}`, { body: { delete_message_seconds: deleteMessageSeconds }, reason })
  }

  unban(guildId: Snowflake, userId: Snowflake, reason?: string) {
    return this.rest.delete<void>(`/guilds/${guildId}/bans/${userId}`, { reason })
  }

  createChannel(guildId: Snowflake, body: Record<string, unknown>, reason?: string) {
    return this.rest.post<ApiChannel>(`/guilds/${guildId}/channels`, { body, reason })
  }

  modifyChannel(channelId: Snowflake, body: Record<string, unknown>, reason?: string) {
    return this.rest.patch<ApiChannel>(`/channels/${channelId}`, { body, reason })
  }

  deleteChannel(channelId: Snowflake, reason?: string) {
    return this.rest.delete<ApiChannel>(`/channels/${channelId}`, { reason })
  }

  /** Overwrite setzen (type 0 Rolle, 1 Mitglied). */
  putOverwrite(channelId: Snowflake, targetId: Snowflake, type: 0 | 1, allow: bigint, deny: bigint, reason?: string) {
    return this.rest.put<void>(`/channels/${channelId}/permissions/${targetId}`, { body: { type, allow: allow.toString(), deny: deny.toString() }, reason })
  }

  deleteOverwrite(channelId: Snowflake, targetId: Snowflake, reason?: string) {
    return this.rest.delete<void>(`/channels/${channelId}/permissions/${targetId}`, { reason })
  }

  createThread(channelId: Snowflake, body: Record<string, unknown>, reason?: string) {
    return this.rest.post<ApiChannel>(`/channels/${channelId}/threads`, { body, reason })
  }

  /** Forum-Beitrag mit Startnachricht. */
  createForumPost(channelId: Snowflake, name: string, message: MessagePayload, extra: Record<string, unknown> = {}) {
    const { body, files } = prepareMessage(message)
    return this.rest.post<ApiChannel & { message?: ApiMessage }>(`/channels/${channelId}/threads`, { body: { name, message: body, ...extra }, files })
  }

  auditLog(guildId: Snowflake, query: { action_type?: number; user_id?: string; limit?: number; before?: string } = {}) {
    return this.rest.get<ApiAuditLog>(`/guilds/${guildId}/audit-logs`, { query: { limit: query.limit ?? 50, action_type: query.action_type, user_id: query.user_id, before: query.before } })
  }

  createRole(guildId: Snowflake, body: Record<string, unknown>, reason?: string) {
    return this.rest.post<ApiRole>(`/guilds/${guildId}/roles`, { body, reason })
  }

  modifyRole(guildId: Snowflake, roleId: Snowflake, body: Record<string, unknown>, reason?: string) {
    return this.rest.patch<ApiRole>(`/guilds/${guildId}/roles/${roleId}`, { body, reason })
  }

  modifyRolePositions(guildId: Snowflake, positions: { id: string; position: number }[], reason?: string) {
    return this.rest.patch<ApiRole[]>(`/guilds/${guildId}/roles`, { body: positions, reason })
  }

  modifyChannelPositions(guildId: Snowflake, positions: { id: string; position: number; parent_id?: string | null; lock_permissions?: boolean }[], reason?: string) {
    return this.rest.patch<void>(`/guilds/${guildId}/channels`, { body: positions, reason })
  }

  // ===================================================================== Rechte

  /** Server-Rechte eines Mitglieds. */
  memberPermissions(member: CachedMember) {
    const guild = this.cache.guild(member.guildId)
    if (!guild) return BigInt(0)
    return basePermissions(guild, { roles: member.roles, userId: member.user.id })
  }

  /** Rechte in einem Channel; Threads nutzen den Eltern-Channel. */
  memberChannelPermissions(member: CachedMember, channel: ApiChannel) {
    const guild = this.cache.guild(member.guildId)
    if (!guild) return BigInt(0)
    const target = isThreadType(channel.type) && channel.parent_id ? this.cache.channel(channel.parent_id) ?? channel : channel
    return channelPermissions(guild, { roles: member.roles, userId: member.user.id, communication_disabled_until: member.communication_disabled_until }, target)
  }

  /** JDA: Member#hasPermission(Permission...) */
  hasPermission(member: CachedMember | null | undefined, ...permissions: bigint[]) {
    if (!member) return false
    return hasBits(this.memberPermissions(member), ...permissions)
  }

  /** JDA: Member#hasPermission(GuildChannel, Permission...) */
  hasChannelPermission(member: CachedMember | null | undefined, channel: ApiChannel | null | undefined, ...permissions: bigint[]) {
    if (!member || !channel) return false
    return hasBits(this.memberChannelPermissions(member, channel), ...permissions)
  }

  /** Eigenes Mitglied des Bots auf dem Server (JDA: Guild#getSelfMember). */
  selfMember(guildId: Snowflake) {
    return this.selfUser ? this.cache.member(guildId, this.selfUser.id) : null
  }

  isOwner(member: CachedMember) {
    return this.cache.guild(member.guildId)?.ownerId === member.user.id
  }

  /** Höchste Rollenposition (JDA: Member#canInteract-Grundlage). */
  highestRolePosition(member: CachedMember) {
    const guild = this.cache.guild(member.guildId)
    if (!guild) return 0
    return Math.max(0, ...member.roles.map((id) => guild.roles.get(id)?.position ?? 0))
  }

  /** JDA: Member#canInteract(Member) */
  canInteract(actor: CachedMember, target: CachedMember) {
    if (this.isOwner(target)) return false
    if (this.isOwner(actor)) return true
    return this.highestRolePosition(actor) > this.highestRolePosition(target)
  }

  /** JDA: Member#canInteract(Role) */
  canInteractRole(actor: CachedMember, role: ApiRole) {
    if (this.isOwner(actor)) return true
    return this.highestRolePosition(actor) > role.position
  }
}

export { Permission }
