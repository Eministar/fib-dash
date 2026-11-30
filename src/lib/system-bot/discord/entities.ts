import type { CachedMember } from './cache'
import type { ApiChannel, ApiRole, ApiUser } from './types'
import { ChannelType } from './types'
import { snowflakeTime } from '../util/time-formats'

/** JDA: User#getName */
export function userName(user: ApiUser) {
  return user.username
}

/** JDA: User#getEffectiveName */
export function userEffectiveName(user: ApiUser) {
  return user.global_name || user.username
}

/** JDA: Member#getEffectiveName */
export function memberEffectiveName(member: CachedMember) {
  return member.nick || member.user.global_name || member.user.username
}

/** JDA: User#getAsTag – neue Usernamen haben keinen Diskriminator mehr. */
export function userTag(user: ApiUser) {
  return user.discriminator && user.discriminator !== '0' && user.discriminator !== '0000'
    ? `${user.username}#${user.discriminator}`
    : user.username
}

export function userCreatedAt(user: { id: string }) {
  return snowflakeTime(user.id)
}

/** JDA: User#getEffectiveAvatarUrl */
export function userAvatarUrl(user: ApiUser) {
  if (user.avatar) {
    const ext = user.avatar.startsWith('a_') ? 'gif' : 'png'
    return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.${ext}`
  }
  const index = user.discriminator && user.discriminator !== '0' && user.discriminator !== '0000'
    ? Number(user.discriminator) % 5
    : Number((BigInt(user.id) >> BigInt(22)) % BigInt(6))
  return `https://cdn.discordapp.com/embed/avatars/${index}.png`
}

/** JDA: Member#getEffectiveAvatarUrl (Server-Avatar vor Profil-Avatar). */
export function memberAvatarUrl(member: CachedMember) {
  if (member.avatar) {
    const ext = member.avatar.startsWith('a_') ? 'gif' : 'png'
    return `https://cdn.discordapp.com/guilds/${member.guildId}/users/${member.user.id}/avatars/${member.avatar}.${ext}`
  }
  return userAvatarUrl(member.user)
}

export function guildIconUrl(guild: { id: string; icon: string | null }) {
  if (!guild.icon) return null
  const ext = guild.icon.startsWith('a_') ? 'gif' : 'png'
  return `https://cdn.discordapp.com/icons/${guild.id}/${guild.icon}.${ext}`
}

export function userMentionOf(user: { id: string }) {
  return `<@${user.id}>`
}

export function roleMentionOf(role: ApiRole) {
  return `<@&${role.id}>`
}

export function channelMentionOf(channel: { id: string }) {
  return `<#${channel.id}>`
}

export function messageJumpUrl(guildId: string | null | undefined, channelId: string, messageId: string) {
  return `https://discord.com/channels/${guildId ?? '@me'}/${channelId}/${messageId}`
}

export function channelJumpUrl(guildId: string, channelId: string) {
  return `https://discord.com/channels/${guildId}/${channelId}`
}

export function timeCreated(entity: { id: string }) {
  return snowflakeTime(entity.id)
}

/** JDA ChannelType-Namen, wie sie in Logs auftauchen. */
export function channelTypeName(type: number) {
  switch (type) {
    case ChannelType.GUILD_TEXT: return 'TEXT'
    case ChannelType.DM: return 'PRIVATE'
    case ChannelType.GUILD_VOICE: return 'VOICE'
    case ChannelType.GROUP_DM: return 'GROUP'
    case ChannelType.GUILD_CATEGORY: return 'CATEGORY'
    case ChannelType.GUILD_ANNOUNCEMENT: return 'NEWS'
    case ChannelType.GUILD_STAGE_VOICE: return 'STAGE'
    case ChannelType.ANNOUNCEMENT_THREAD: return 'GUILD_NEWS_THREAD'
    case ChannelType.PUBLIC_THREAD: return 'GUILD_PUBLIC_THREAD'
    case ChannelType.PRIVATE_THREAD: return 'GUILD_PRIVATE_THREAD'
    case ChannelType.GUILD_FORUM: return 'FORUM'
    case ChannelType.GUILD_MEDIA: return 'MEDIA'
    default: return 'UNKNOWN'
  }
}

export function isTextLike(channel: ApiChannel | null | undefined) {
  return !!channel && (channel.type === ChannelType.GUILD_TEXT || channel.type === ChannelType.GUILD_ANNOUNCEMENT)
}

/** Rollenfarbe als Integer oder null für „keine Farbe“ (JDA: Role#getColor). */
export function roleColor(role: ApiRole) {
  const color = role.colors?.primary_color ?? role.color
  return color ? color : null
}
