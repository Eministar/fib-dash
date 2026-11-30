import type { ApiChannel, ApiMember, ApiOverwrite, ApiRole } from './types'

const ZERO = BigInt(0)
const bit = (n: number) => BigInt(1) << BigInt(n)

/** Discord-Rechte als BigInt-Bits (Namen wie in JDA). */
export const Permission = {
  CREATE_INSTANT_INVITE: bit(0),
  KICK_MEMBERS: bit(1),
  BAN_MEMBERS: bit(2),
  ADMINISTRATOR: bit(3),
  MANAGE_CHANNEL: bit(4),
  MANAGE_SERVER: bit(5),
  MESSAGE_ADD_REACTION: bit(6),
  VIEW_AUDIT_LOGS: bit(7),
  PRIORITY_SPEAKER: bit(8),
  VOICE_STREAM: bit(9),
  VIEW_CHANNEL: bit(10),
  MESSAGE_SEND: bit(11),
  MESSAGE_TTS: bit(12),
  MESSAGE_MANAGE: bit(13),
  MESSAGE_EMBED_LINKS: bit(14),
  MESSAGE_ATTACH_FILES: bit(15),
  MESSAGE_HISTORY: bit(16),
  MESSAGE_MENTION_EVERYONE: bit(17),
  MESSAGE_EXT_EMOJI: bit(18),
  VIEW_GUILD_INSIGHTS: bit(19),
  VOICE_CONNECT: bit(20),
  VOICE_SPEAK: bit(21),
  VOICE_MUTE_OTHERS: bit(22),
  VOICE_DEAF_OTHERS: bit(23),
  VOICE_MOVE_OTHERS: bit(24),
  VOICE_USE_VAD: bit(25),
  NICKNAME_CHANGE: bit(26),
  NICKNAME_MANAGE: bit(27),
  MANAGE_ROLES: bit(28),
  MANAGE_PERMISSIONS: bit(28),
  MANAGE_WEBHOOKS: bit(29),
  MANAGE_GUILD_EXPRESSIONS: bit(30),
  USE_APPLICATION_COMMANDS: bit(31),
  REQUEST_TO_SPEAK: bit(32),
  MANAGE_EVENTS: bit(33),
  MANAGE_THREADS: bit(34),
  CREATE_PUBLIC_THREADS: bit(35),
  CREATE_PRIVATE_THREADS: bit(36),
  MESSAGE_EXT_STICKER: bit(37),
  MESSAGE_SEND_IN_THREADS: bit(38),
  VOICE_START_ACTIVITIES: bit(39),
  MODERATE_MEMBERS: bit(40),
  VIEW_CREATOR_MONETIZATION_ANALYTICS: bit(41),
  VOICE_USE_SOUNDBOARD: bit(42),
  CREATE_GUILD_EXPRESSIONS: bit(43),
  CREATE_SCHEDULED_EVENTS: bit(44),
  VOICE_USE_EXTERNAL_SOUNDS: bit(45),
  MESSAGE_SEND_VOICE: bit(46),
  MESSAGE_SEND_POLLS: bit(49),
  USE_EXTERNAL_APPLICATIONS: bit(50),
  PIN_MESSAGES: bit(51),
} as const

export type PermissionName = keyof typeof Permission

export const ALL_PERMISSIONS = Object.values(Permission).reduce((all, value) => all | value, ZERO)

/** Anzeigenamen wie JDA-Permission#getName(). */
const DISPLAY_NAMES: Partial<Record<PermissionName, string>> = {
  CREATE_INSTANT_INVITE: 'Create Instant Invite',
  KICK_MEMBERS: 'Kick Members',
  BAN_MEMBERS: 'Ban Members',
  ADMINISTRATOR: 'Administrator',
  MANAGE_CHANNEL: 'Manage Channels',
  MANAGE_SERVER: 'Manage Server',
  MESSAGE_ADD_REACTION: 'Add Reactions',
  VIEW_AUDIT_LOGS: 'View Audit Logs',
  PRIORITY_SPEAKER: 'Priority Speaker',
  VOICE_STREAM: 'Video',
  VIEW_CHANNEL: 'View Channel(s)',
  MESSAGE_SEND: 'Send Messages',
  MESSAGE_TTS: 'Send TTS Messages',
  MESSAGE_MANAGE: 'Manage Messages',
  MESSAGE_EMBED_LINKS: 'Embed Links',
  MESSAGE_ATTACH_FILES: 'Attach Files',
  MESSAGE_HISTORY: 'Read History',
  MESSAGE_MENTION_EVERYONE: 'Mention Everyone',
  MESSAGE_EXT_EMOJI: 'Use External Emojis',
  VIEW_GUILD_INSIGHTS: 'View Server Insights',
  VOICE_CONNECT: 'Connect',
  VOICE_SPEAK: 'Speak',
  VOICE_MUTE_OTHERS: 'Mute Members',
  VOICE_DEAF_OTHERS: 'Deafen Members',
  VOICE_MOVE_OTHERS: 'Move Members',
  VOICE_USE_VAD: 'Use Voice Activity',
  NICKNAME_CHANGE: 'Change Nickname',
  NICKNAME_MANAGE: 'Manage Nicknames',
  MANAGE_ROLES: 'Manage Roles',
  MANAGE_WEBHOOKS: 'Manage Webhooks',
  MANAGE_GUILD_EXPRESSIONS: 'Manage Expressions',
  USE_APPLICATION_COMMANDS: 'Use Application Commands',
  REQUEST_TO_SPEAK: 'Request to Speak',
  MANAGE_EVENTS: 'Manage Events',
  MANAGE_THREADS: 'Manage Threads',
  CREATE_PUBLIC_THREADS: 'Create Public Threads',
  CREATE_PRIVATE_THREADS: 'Create Private Threads',
  MESSAGE_EXT_STICKER: 'Use External Stickers',
  MESSAGE_SEND_IN_THREADS: 'Send Messages in Threads',
  VOICE_START_ACTIVITIES: 'Launch Activities in Voice Channels',
  MODERATE_MEMBERS: 'Timeout Members',
  VIEW_CREATOR_MONETIZATION_ANALYTICS: 'View Creator Analytics',
  VOICE_USE_SOUNDBOARD: 'Use Soundboard',
  CREATE_GUILD_EXPRESSIONS: 'Create Expressions',
  CREATE_SCHEDULED_EVENTS: 'Create Events',
  VOICE_USE_EXTERNAL_SOUNDS: 'Use External Sounds',
  MESSAGE_SEND_VOICE: 'Send Voice Messages',
  MESSAGE_SEND_POLLS: 'Create Polls',
  USE_EXTERNAL_APPLICATIONS: 'Use External Apps',
  PIN_MESSAGES: 'Pin Messages',
}

/** JDA-Permission#getName(). */
export function permissionDisplayName(name: PermissionName) {
  return DISPLAY_NAMES[name] ?? name
}

/** Alle Rechte-Namen eines Bitfelds in fester Reihenfolge (ohne Alias MANAGE_PERMISSIONS). */
export function permissionNames(bits: bigint | string): PermissionName[] {
  const value = typeof bits === 'string' ? BigInt(bits || '0') : bits
  const names: PermissionName[] = []
  for (const [name, bit] of Object.entries(Permission) as [PermissionName, bigint][]) {
    if (name === 'MANAGE_PERMISSIONS') continue
    if ((value & bit) === bit) names.push(name)
  }
  return names
}

export function toBits(value: string | bigint | undefined | null) {
  if (value === undefined || value === null || value === '') return ZERO
  return typeof value === 'bigint' ? value : BigInt(value)
}

export function hasBits(bits: bigint, ...required: bigint[]) {
  if ((bits & Permission.ADMINISTRATOR) === Permission.ADMINISTRATOR) return true
  return required.every((bit) => (bits & bit) === bit)
}

type GuildLike = { id: string; ownerId: string; roles: Map<string, ApiRole> }

/** Server-Rechte eines Mitglieds (Rollen + @everyone). */
export function basePermissions(guild: GuildLike, member: Pick<ApiMember, 'roles'> & { userId: string }) {
  if (member.userId === guild.ownerId) return ALL_PERMISSIONS
  let bits = toBits(guild.roles.get(guild.id)?.permissions)
  for (const roleId of member.roles) bits |= toBits(guild.roles.get(roleId)?.permissions)
  if ((bits & Permission.ADMINISTRATOR) === Permission.ADMINISTRATOR) return ALL_PERMISSIONS
  return bits
}

/** Effektive Rechte in einem Channel inkl. Overwrites. Threads erben vom Eltern-Channel. */
export function channelPermissions(
  guild: GuildLike,
  member: Pick<ApiMember, 'roles' | 'communication_disabled_until'> & { userId: string },
  channel: Pick<ApiChannel, 'permission_overwrites'>,
) {
  let bits = basePermissions(guild, member)
  if ((bits & Permission.ADMINISTRATOR) === Permission.ADMINISTRATOR) return ALL_PERMISSIONS
  const overwrites: ApiOverwrite[] = channel.permission_overwrites ?? []
  const everyone = overwrites.find((overwrite) => overwrite.id === guild.id)
  if (everyone) bits = (bits & ~toBits(everyone.deny)) | toBits(everyone.allow)
  let allow = ZERO
  let deny = ZERO
  for (const overwrite of overwrites) {
    if (overwrite.type === 0 && member.roles.includes(overwrite.id)) {
      allow |= toBits(overwrite.allow)
      deny |= toBits(overwrite.deny)
    }
  }
  bits = (bits & ~deny) | allow
  const own = overwrites.find((overwrite) => overwrite.type === 1 && overwrite.id === member.userId)
  if (own) bits = (bits & ~toBits(own.deny)) | toBits(own.allow)
  // Getimeoutete Mitglieder dürfen nur lesen.
  if (member.communication_disabled_until && new Date(member.communication_disabled_until).getTime() > Date.now()) {
    bits &= Permission.VIEW_CHANNEL | Permission.MESSAGE_HISTORY
  }
  return bits
}
