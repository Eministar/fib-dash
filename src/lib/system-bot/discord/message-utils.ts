import type { DiscordClient } from './client'
import type { CachedMember } from './cache'
import type { ApiMessage, ApiRole, ApiUser } from './types'

/** Hilfen rund um empfangene Nachrichten (JDA: Message#getMentions & Co.). */

export function isFromGuild(message: ApiMessage) {
  return !!message.guild_id
}

export function isWebhookMessage(message: ApiMessage) {
  return !!message.webhook_id
}

export function mentionsEveryone(message: ApiMessage) {
  return message.mention_everyone
}

/**
 * Im Text erwähnte User in Reihenfolge des Auftretens. Wie bei JDA zählt der Antwort-Ping
 * (ohne Mention im Text) nicht mit.
 */
export function mentionedUsers(message: ApiMessage): ApiUser[] {
  const byId = new Map(message.mentions.map((user) => [user.id, user]))
  const ordered: ApiUser[] = []
  for (const match of message.content.matchAll(/<@!?(\d+)>/g)) {
    const user = byId.get(match[1])
    if (user && !ordered.includes(user)) ordered.push(user)
  }
  return ordered
}

/** Erwähnte Mitglieder (nur die, die auf dem Server sind). */
export function mentionedMembers(client: DiscordClient, message: ApiMessage): CachedMember[] {
  if (!message.guild_id) return []
  const guildId = message.guild_id
  const members: CachedMember[] = []
  for (const user of mentionedUsers(message)) {
    const raw = message.mentions.find((mention) => mention.id === user.id)?.member
    const cached = client.cache.member(guildId, user.id)
    if (cached) members.push(cached)
    else if (raw) members.push({ ...raw, user, guildId })
  }
  return members
}

export function mentionedRoles(client: DiscordClient, message: ApiMessage): ApiRole[] {
  if (!message.guild_id) return []
  return message.mention_roles.map((id) => client.cache.role(message.guild_id!, id)).filter((role): role is ApiRole => !!role)
}

/** Mitglied des Autors (JDA: Message#getMember). */
export function messageMember(client: DiscordClient, message: ApiMessage): CachedMember | null {
  if (!message.guild_id || message.webhook_id) return null
  return client.cache.member(message.guild_id, message.author.id)
    ?? (message.member ? { ...message.member, user: message.author, guildId: message.guild_id } : null)
}

export function messageCreatedAt(message: ApiMessage) {
  return new Date(message.timestamp)
}
