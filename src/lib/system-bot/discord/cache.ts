import type { ApiChannel, ApiEmoji, ApiGuild, ApiMember, ApiRole, ApiUser, Snowflake } from './types'
import { isThreadType } from './types'

/** Mitglied mit garantiertem User-Objekt (JDA: Member). */
export type CachedMember = ApiMember & { user: ApiUser; guildId: Snowflake }

export type GuildState = {
  id: Snowflake
  name: string
  icon: string | null
  ownerId: Snowflake
  memberCount: number
  roles: Map<Snowflake, ApiRole>
  channels: Map<Snowflake, ApiChannel>
  members: Map<Snowflake, CachedMember>
  emojis: ApiEmoji[]
  raw: ApiGuild
}

/**
 * Speicher für Guilds, Rollen, Channels, Threads und Mitglieder – das, was JDA
 * mit MemberCachePolicy.ALL und ChunkingFilter.ALL im Speicher hält.
 */
export class DiscordCache {
  readonly guilds = new Map<Snowflake, GuildState>()
  readonly users = new Map<Snowflake, ApiUser>()
  /** Channel-ID → Guild-ID, damit Events ohne guild_id zugeordnet werden können. */
  private readonly channelGuild = new Map<Snowflake, Snowflake>()

  guild(id: Snowflake | undefined | null) {
    return id ? this.guilds.get(id) ?? null : null
  }

  channel(id: Snowflake | undefined | null) {
    if (!id) return null
    const guildId = this.channelGuild.get(id)
    return guildId ? this.guilds.get(guildId)?.channels.get(id) ?? null : null
  }

  guildOfChannel(channelId: Snowflake) {
    const guildId = this.channelGuild.get(channelId)
    return guildId ? this.guilds.get(guildId) ?? null : null
  }

  member(guildId: Snowflake | undefined | null, userId: Snowflake | undefined | null) {
    if (!guildId || !userId) return null
    return this.guilds.get(guildId)?.members.get(userId) ?? null
  }

  role(guildId: Snowflake, roleId: Snowflake) {
    return this.guilds.get(guildId)?.roles.get(roleId) ?? null
  }

  user(id: Snowflake) {
    return this.users.get(id) ?? null
  }

  rememberUser(user: ApiUser | undefined) {
    if (!user?.id) return
    const known = this.users.get(user.id)
    this.users.set(user.id, known ? { ...known, ...user } : user)
  }

  // --------------------------------------------------------------- Guild

  upsertGuild(guild: ApiGuild) {
    const known = this.guilds.get(guild.id)
    const state: GuildState = known ?? {
      id: guild.id,
      name: guild.name,
      icon: guild.icon,
      ownerId: guild.owner_id,
      memberCount: guild.member_count ?? 0,
      roles: new Map(),
      channels: new Map(),
      members: new Map(),
      emojis: [],
      raw: guild,
    }
    state.name = guild.name ?? state.name
    state.icon = guild.icon ?? null
    state.ownerId = guild.owner_id ?? state.ownerId
    if (guild.member_count !== undefined) state.memberCount = guild.member_count
    state.raw = { ...state.raw, ...guild, roles: [], channels: undefined, threads: undefined, members: undefined }
    if (guild.roles) {
      state.roles.clear()
      for (const role of guild.roles) state.roles.set(role.id, role)
    }
    if (guild.emojis) state.emojis = guild.emojis
    for (const channel of [...(guild.channels ?? []), ...(guild.threads ?? [])]) this.putChannel(state, { ...channel, guild_id: guild.id })
    for (const member of guild.members ?? []) this.putMember(state, member)
    this.guilds.set(guild.id, state)
    return state
  }

  removeGuild(id: Snowflake) {
    const state = this.guilds.get(id)
    if (!state) return
    for (const channelId of state.channels.keys()) this.channelGuild.delete(channelId)
    this.guilds.delete(id)
  }

  // --------------------------------------------------------------- Rollen

  upsertRole(guildId: Snowflake, role: ApiRole) {
    const state = this.guilds.get(guildId)
    if (!state) return { before: null, after: role }
    const before = state.roles.get(role.id) ?? null
    state.roles.set(role.id, role)
    return { before, after: role }
  }

  removeRole(guildId: Snowflake, roleId: Snowflake) {
    const state = this.guilds.get(guildId)
    if (!state) return null
    const role = state.roles.get(roleId) ?? null
    state.roles.delete(roleId)
    for (const member of state.members.values()) member.roles = member.roles.filter((id) => id !== roleId)
    return role
  }

  // --------------------------------------------------------------- Channels

  private putChannel(state: GuildState, channel: ApiChannel) {
    state.channels.set(channel.id, channel)
    this.channelGuild.set(channel.id, state.id)
  }

  upsertChannel(channel: ApiChannel) {
    const guildId = channel.guild_id ?? this.channelGuild.get(channel.id)
    const state = guildId ? this.guilds.get(guildId) : undefined
    if (!state) return { before: null, after: channel }
    const before = state.channels.get(channel.id) ?? null
    const merged = before && isThreadType(channel.type) ? { ...before, ...channel } : { ...channel, guild_id: state.id }
    this.putChannel(state, merged)
    return { before, after: merged }
  }

  removeChannel(channelId: Snowflake) {
    const state = this.guildOfChannel(channelId)
    if (!state) return null
    const channel = state.channels.get(channelId) ?? null
    state.channels.delete(channelId)
    this.channelGuild.delete(channelId)
    return channel
  }

  // --------------------------------------------------------------- Mitglieder

  putMember(state: GuildState, member: ApiMember) {
    if (!member.user) return null
    this.rememberUser(member.user)
    const cached: CachedMember = { ...member, user: member.user, guildId: state.id }
    state.members.set(member.user.id, cached)
    return cached
  }

  upsertMember(guildId: Snowflake, member: ApiMember) {
    const state = this.guilds.get(guildId)
    if (!state || !member.user) return { before: null, after: null }
    const before = state.members.get(member.user.id) ?? null
    const merged = before ? { ...before, ...member, user: { ...before.user, ...member.user } } : member
    const after = this.putMember(state, merged)
    return { before, after }
  }

  removeMember(guildId: Snowflake, userId: Snowflake) {
    const state = this.guilds.get(guildId)
    if (!state) return null
    const member = state.members.get(userId) ?? null
    state.members.delete(userId)
    return member
  }

  // --------------------------------------------------------------- Abfragen

  /** Alle Mitglieder mit allen angegebenen Rollen (JDA: Guild#getMembersWithRoles). */
  membersWithRoles(guildId: Snowflake, ...roleIds: Snowflake[]) {
    const state = this.guilds.get(guildId)
    if (!state) return []
    return [...state.members.values()].filter((member) => roleIds.every((roleId) => member.roles.includes(roleId) || roleId === guildId))
  }

  /** Rollen nach Position absteigend (JDA: Guild#getRoles, ohne @everyone). */
  sortedRoles(guildId: Snowflake) {
    const state = this.guilds.get(guildId)
    if (!state) return []
    return [...state.roles.values()].filter((role) => role.id !== guildId).sort(compareRoles)
  }

  /** Rollen eines Mitglieds, höchste zuerst (JDA: Member#getRoles). */
  memberRoles(member: CachedMember) {
    const state = this.guilds.get(member.guildId)
    if (!state) return []
    return member.roles.map((id) => state.roles.get(id)).filter((role): role is ApiRole => !!role).sort(compareRoles)
  }
}

/** JDA-Sortierung: höhere Position zuerst, bei Gleichstand kleinere ID zuerst. */
export function compareRoles(a: ApiRole, b: ApiRole) {
  if (a.position !== b.position) return b.position - a.position
  return BigInt(a.id) < BigInt(b.id) ? -1 : 1
}
