/** Discord-API-Objekte (v10), soweit der System-Bot sie braucht. */

export type Snowflake = string

export type ApiUser = {
  id: Snowflake
  username: string
  discriminator?: string
  global_name?: string | null
  avatar?: string | null
  bot?: boolean
  system?: boolean
}

export type ApiMember = {
  user?: ApiUser
  nick?: string | null
  avatar?: string | null
  roles: Snowflake[]
  joined_at?: string | null
  premium_since?: string | null
  pending?: boolean
  communication_disabled_until?: string | null
  /** Nur in Interactions: berechnete Rechte im Channel. */
  permissions?: string
}

export type ApiRole = {
  id: Snowflake
  name: string
  color: number
  colors?: { primary_color: number; secondary_color?: number | null; tertiary_color?: number | null }
  hoist: boolean
  icon?: string | null
  unicode_emoji?: string | null
  position: number
  permissions: string
  managed: boolean
  mentionable: boolean
  tags?: Record<string, unknown>
}

export type ApiOverwrite = { id: Snowflake; type: 0 | 1; allow: string; deny: string }

export type ApiForumTag = { id: Snowflake; name: string; moderated: boolean; emoji_id?: Snowflake | null; emoji_name?: string | null }

export type ApiThreadMetadata = {
  archived: boolean
  auto_archive_duration: number
  archive_timestamp: string
  locked: boolean
  invitable?: boolean
  create_timestamp?: string | null
}

export type ApiChannel = {
  id: Snowflake
  type: number
  guild_id?: Snowflake
  position?: number
  permission_overwrites?: ApiOverwrite[]
  name?: string | null
  topic?: string | null
  nsfw?: boolean
  last_message_id?: Snowflake | null
  bitrate?: number
  user_limit?: number
  rate_limit_per_user?: number
  parent_id?: Snowflake | null
  owner_id?: Snowflake
  thread_metadata?: ApiThreadMetadata
  message_count?: number
  member_count?: number
  available_tags?: ApiForumTag[]
  applied_tags?: Snowflake[]
  flags?: number
  default_auto_archive_duration?: number
}

export const ChannelType = {
  GUILD_TEXT: 0,
  DM: 1,
  GUILD_VOICE: 2,
  GROUP_DM: 3,
  GUILD_CATEGORY: 4,
  GUILD_ANNOUNCEMENT: 5,
  ANNOUNCEMENT_THREAD: 10,
  PUBLIC_THREAD: 11,
  PRIVATE_THREAD: 12,
  GUILD_STAGE_VOICE: 13,
  GUILD_DIRECTORY: 14,
  GUILD_FORUM: 15,
  GUILD_MEDIA: 16,
} as const

export function isThreadType(type: number) {
  return type === ChannelType.ANNOUNCEMENT_THREAD || type === ChannelType.PUBLIC_THREAD || type === ChannelType.PRIVATE_THREAD
}

export function isMessageChannelType(type: number) {
  return type === ChannelType.GUILD_TEXT || type === ChannelType.GUILD_ANNOUNCEMENT || type === ChannelType.GUILD_VOICE
    || type === ChannelType.GUILD_STAGE_VOICE || isThreadType(type) || type === ChannelType.DM
}

export type ApiEmoji = { id: Snowflake | null; name: string | null; animated?: boolean; roles?: Snowflake[]; managed?: boolean; available?: boolean }

export type ApiAttachment = {
  id: Snowflake
  filename: string
  title?: string
  description?: string
  content_type?: string
  size: number
  url: string
  proxy_url: string
  height?: number | null
  width?: number | null
  ephemeral?: boolean
  duration_secs?: number
}

export type ApiEmbed = {
  title?: string
  type?: string
  description?: string
  url?: string
  timestamp?: string
  color?: number
  footer?: { text: string; icon_url?: string }
  image?: { url: string; proxy_url?: string; height?: number; width?: number }
  thumbnail?: { url: string; proxy_url?: string; height?: number; width?: number }
  video?: { url?: string }
  provider?: { name?: string; url?: string }
  author?: { name: string; url?: string; icon_url?: string }
  fields?: { name: string; value: string; inline?: boolean }[]
}

export type ApiReaction = { count: number; me: boolean; emoji: ApiEmoji }

export type ApiStickerItem = { id: Snowflake; name: string; format_type: number }

export type ApiMessageReference = { message_id?: Snowflake; channel_id?: Snowflake; guild_id?: Snowflake; type?: number }

export type ApiMessage = {
  id: Snowflake
  channel_id: Snowflake
  guild_id?: Snowflake
  author: ApiUser
  member?: ApiMember
  content: string
  timestamp: string
  edited_timestamp: string | null
  tts: boolean
  mention_everyone: boolean
  mentions: (ApiUser & { member?: ApiMember })[]
  mention_roles: Snowflake[]
  attachments: ApiAttachment[]
  embeds: ApiEmbed[]
  reactions?: ApiReaction[]
  pinned: boolean
  webhook_id?: Snowflake
  type: number
  flags?: number
  components?: ApiComponent[]
  sticker_items?: ApiStickerItem[]
  message_reference?: ApiMessageReference
  referenced_message?: ApiMessage | null
  thread?: ApiChannel
  position?: number
}

/** Komponenten bleiben bewusst locker typisiert – sie werden als JSON durchgereicht. */
export type ApiComponent = { type: number; id?: number; [key: string]: unknown }

export type ApiGuild = {
  id: Snowflake
  name: string
  icon: string | null
  owner_id: Snowflake
  roles: ApiRole[]
  emojis: ApiEmoji[]
  member_count?: number
  approximate_member_count?: number
  channels?: ApiChannel[]
  threads?: ApiChannel[]
  members?: ApiMember[]
  unavailable?: boolean
  premium_tier?: number
  premium_subscription_count?: number
  description?: string | null
  banner?: string | null
  splash?: string | null
  vanity_url_code?: string | null
  verification_level?: number
  features?: string[]
  system_channel_id?: Snowflake | null
  rules_channel_id?: Snowflake | null
  afk_channel_id?: Snowflake | null
  afk_timeout?: number
  preferred_locale?: string
  joined_at?: string
  default_message_notifications?: number
  explicit_content_filter?: number
  mfa_level?: number
  nsfw_level?: number
}

export type ApiAuditLogEntry = {
  id: Snowflake
  target_id: Snowflake | null
  user_id: Snowflake | null
  action_type: number
  reason?: string
  changes?: { key: string; old_value?: unknown; new_value?: unknown }[]
  options?: Record<string, string>
}

export type ApiAuditLog = {
  audit_log_entries: ApiAuditLogEntry[]
  users: ApiUser[]
}

export type ApiBan = { reason: string | null; user: ApiUser }

export type ApiInvite = { code: string; guild?: { id: Snowflake; name: string }; channel?: { id: Snowflake; name: string } | null }

export type ApiCommandOption = {
  name: string
  type: number
  value?: string | number | boolean
  options?: ApiCommandOption[]
  focused?: boolean
}

export type ApiResolved = {
  users?: Record<Snowflake, ApiUser>
  members?: Record<Snowflake, ApiMember>
  roles?: Record<Snowflake, ApiRole>
  channels?: Record<Snowflake, ApiChannel>
  messages?: Record<Snowflake, ApiMessage>
  attachments?: Record<Snowflake, ApiAttachment>
}

export type ApiInteraction = {
  id: Snowflake
  application_id: Snowflake
  type: number
  data?: {
    id?: Snowflake
    name?: string
    type?: number
    options?: ApiCommandOption[]
    resolved?: ApiResolved
    custom_id?: string
    component_type?: number
    values?: string[]
    components?: ApiComponent[]
    target_id?: Snowflake
  }
  guild_id?: Snowflake
  channel_id?: Snowflake
  channel?: ApiChannel
  member?: ApiMember & { user: ApiUser; permissions: string }
  user?: ApiUser
  token: string
  version: number
  message?: ApiMessage
  app_permissions?: string
  locale?: string
  guild_locale?: string
}

export const InteractionType = {
  PING: 1,
  APPLICATION_COMMAND: 2,
  MESSAGE_COMPONENT: 3,
  APPLICATION_COMMAND_AUTOCOMPLETE: 4,
  MODAL_SUBMIT: 5,
} as const

export const ComponentType = {
  ACTION_ROW: 1,
  BUTTON: 2,
  STRING_SELECT: 3,
  TEXT_INPUT: 4,
  USER_SELECT: 5,
  ROLE_SELECT: 6,
  MENTIONABLE_SELECT: 7,
  CHANNEL_SELECT: 8,
  SECTION: 9,
  TEXT_DISPLAY: 10,
  THUMBNAIL: 11,
  MEDIA_GALLERY: 12,
  FILE: 13,
  SEPARATOR: 14,
  CONTAINER: 17,
  LABEL: 18,
  FILE_UPLOAD: 19,
} as const

export const OptionType = {
  SUB_COMMAND: 1,
  SUB_COMMAND_GROUP: 2,
  STRING: 3,
  INTEGER: 4,
  BOOLEAN: 5,
  USER: 6,
  CHANNEL: 7,
  ROLE: 8,
  MENTIONABLE: 9,
  NUMBER: 10,
  ATTACHMENT: 11,
} as const

export const MessageFlags = {
  CROSSPOSTED: 1 << 0,
  SUPPRESS_EMBEDS: 1 << 2,
  EPHEMERAL: 1 << 6,
  SUPPRESS_NOTIFICATIONS: 1 << 12,
  IS_COMPONENTS_V2: 1 << 15,
} as const

/** Nachrichten-Payload für Senden/Bearbeiten/Antworten. */
export type MessagePayload = {
  content?: string
  embeds?: ApiEmbed[]
  components?: ApiComponent[]
  flags?: number
  files?: import('./rest').FileAttachment[]
  allowed_mentions?: { parse?: ('users' | 'roles' | 'everyone')[]; users?: string[]; roles?: string[]; replied_user?: boolean }
  attachments?: { id: string | number; filename?: string; description?: string }[]
  message_reference?: ApiMessageReference & { fail_if_not_exists?: boolean }
  /** Für Components V2 (setzt IS_COMPONENTS_V2). */
  componentsV2?: boolean
  /** Für Interaction-Antworten. */
  ephemeral?: boolean
  tts?: boolean
  poll?: unknown
}
