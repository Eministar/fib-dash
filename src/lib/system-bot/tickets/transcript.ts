import type { DiscordClient } from '../discord/client'
import type { GuildState } from '../discord/cache'
import { guildIconUrl, memberAvatarUrl, memberEffectiveName, messageJumpUrl, userAvatarUrl, userEffectiveName } from '../discord/entities'
import { mentionedMembers, mentionedUsers } from '../discord/message-utils'
import type { ApiChannel, ApiComponent, ApiEmoji, ApiMessage } from '../discord/types'
import { ComponentType } from '../discord/types'
import type { TicketRecord } from '../storage/tickets'
import { markdownToHtml } from '../util/discord-markdown'
import { formatZoned } from '../util/time-formats'
import { responseTimeText, runtimeText, type TicketCategory, type TicketTranscriptFile } from './ticket-support'
import { TRANSCRIPT_STYLE } from './transcript-style'

/**
 * HTML-Transkript eines Tickets im Discord-Look (Java: TicketTranscriptFactory + TicketComponentRenderer).
 */

const GROUP_WINDOW_MINUTES = 7
const CONTENT_TOKEN_PATTERN = /<(a?):([A-Za-z0-9_]+):(\d+)>|<@!?(\d+)>|<@&(\d+)>|<#(\d+)>|<\/([^:>]+):(\d+)>|https?:\/\/\S+/g
const IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'tiff', 'svg', 'apng']
const VIDEO_EXTENSIONS = ['webm', 'flv', 'vob', 'avi', 'mov', 'wmv', 'amv', 'mp4', 'mpg', 'mpeg', 'gifv']
const WEEKDAYS = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag']

export function escapeHtml(value: string | null | undefined) {
  if (!value) return ''
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')
}

const escapeAttr = escapeHtml

const pad = (value: number) => String(value).padStart(2, '0')
/** Nachrichtenzeiten liefert JDA in UTC – das Transkript zeigt sie genauso. */
const utcParts = (date: Date) => ({ y: date.getUTCFullYear(), mo: date.getUTCMonth() + 1, d: date.getUTCDate(), h: date.getUTCHours(), mi: date.getUTCMinutes(), s: date.getUTCSeconds() })
const formatMessage = (date: Date | null) => {
  if (!date) return '-'
  const p = utcParts(date)
  return `${pad(p.d)}.${pad(p.mo)}.${p.y} ${pad(p.h)}:${pad(p.mi)}`
}
const formatTime = (date: Date) => `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`
const formatFull = (date: Date | null) => date ? formatZoned(date, 'dd.MM.yyyy HH:mm:ss') : '-'
const dayKey = (date: Date) => `${date.getUTCFullYear()}-${date.getUTCMonth()}-${date.getUTCDate()}`
const dayLabel = (date: Date) => `${WEEKDAYS[date.getUTCDay()]}, ${pad(date.getUTCDate())}.${pad(date.getUTCMonth() + 1)}.${date.getUTCFullYear()}`

export function sameDay(first: Date | null, second: Date | null) {
  return !!first && !!second && dayKey(first) === dayKey(second)
}

export function groupsWith(previousAuthorId: string | null, previousTime: Date | null, authorId: string, time: Date, isReply: boolean) {
  if (!previousAuthorId || !previousTime || isReply) return false
  if (previousAuthorId !== authorId || !sameDay(previousTime, time)) return false
  return Math.floor((time.getTime() - previousTime.getTime()) / 60_000) < GROUP_WINDOW_MINUTES
}

const normalize = (value: string | null | undefined) => (value ?? '').replaceAll('\r\n', '\n').replaceAll('\r', '\n').trim()

function truncate(value: string | null | undefined, maxLength: number) {
  if (!value || value.length <= maxLength) return value ?? ''
  return value.substring(0, Math.max(0, maxLength - 3)) + '...'
}

function readableSize(bytes: number) {
  if (bytes < 1024) return bytes + ' B'
  const kib = bytes / 1024
  if (kib < 1024) return kib.toFixed(1).replace('.', ',') + ' KiB'
  return (kib / 1024).toFixed(1).replace('.', ',') + ' MiB'
}

function sanitize(rawName: string | null | undefined) {
  const sanitized = (rawName ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-+|-+$/g, '')
  return sanitized.trim() ? sanitized : 'ticket'
}

const extension = (name: string) => name.includes('.') ? name.substring(name.lastIndexOf('.') + 1).toLowerCase() : ''
const customEmojiUrl = (id: string, animated: boolean) => `https://cdn.discordapp.com/emojis/${id}${animated ? '.gif' : '.png'}?quality=lossless`

function customEmojiHtml(name: string | null, id: string, imageUrl: string | null, cssClass: string) {
  const safeName = !name || !name.trim() ? id : name
  const safeImageUrl = !imageUrl || !imageUrl.trim() ? customEmojiUrl(id, false) : imageUrl
  return `<img class="${cssClass}" src="${escapeAttr(safeImageUrl)}" alt=":${escapeAttr(safeName)}:" title=":${escapeAttr(safeName)}:">`
}

const mentionHtml = (prefix: string, name: string) => `<span class="mention">${escapeHtml(prefix + name)}</span>`

export class TranscriptBuilder {
  constructor(private readonly client: DiscordClient, private readonly guild: GuildState) {}

  create(channel: ApiChannel, ticket: TicketRecord, category: TicketCategory, messages: ApiMessage[], limit: number): TicketTranscriptFile {
    let ordered = [...messages].sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime())
    const limited = ordered.length > limit
    if (limited) ordered = ordered.slice(ordered.length - limit)

    const parts: string[] = []
    this.documentStart(parts, channel, ticket, category, ordered.length, limited, limit, this.participants(ordered))
    let previousAuthorId: string | null = null
    let previousTime: Date | null = null
    for (const message of ordered) {
      const time = new Date(message.timestamp)
      if (!sameDay(previousTime, time)) {
        parts.push(`<div class="day-divider"><span>${escapeHtml(dayLabel(time))}</span></div>\n`)
        previousAuthorId = null
        previousTime = null
      }
      const grouped = groupsWith(previousAuthorId, previousTime, message.author.id, time, !!message.referenced_message)
      this.message(parts, message, grouped)
      previousAuthorId = message.author.id
      previousTime = time
    }
    parts.push('</section>\n</main>\n</div>\n</body>\n</html>\n')
    return {
      fileName: `transkript-${sanitize(channel.name)}-${ticket.channelId}.html`,
      data: Buffer.from(parts.join(''), 'utf8'),
      messageCount: ordered.length,
      limited,
    }
  }

  // ------------------------------------------------------------- Kopf und Seitenleiste

  private documentStart(parts: string[], channel: ApiChannel, ticket: TicketRecord, category: TicketCategory, messageCount: number, limited: boolean, limit: number, participants: [string, number][]) {
    const icon = guildIconUrl(this.guild)
    const serverIcon = icon
      ? `<div class="server-icon"><img src="${escapeAttr(icon)}" alt=""></div>`
      : `<div class="server-icon">${this.serverInitials(this.guild.name)}</div>`
    parts.push(`<!doctype html>\n<html lang="de">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n`
      + `<title>Transkript - #${escapeHtml(channel.name ?? '')}</title>\n<style>${TRANSCRIPT_STYLE}</style>\n</head>\n<body>\n<div class="app">\n<aside class="sidebar">\n`
      + `<div class="server">\n${serverIcon}\n<div>\n<div class="server-name">${escapeHtml(this.guild.name)}</div>\n<div class="server-subtitle">Ticket-Transkript</div>\n</div>\n</div>\n`
      + `<div class="channel-group">\n<div class="channel-group-title">${escapeHtml(category.label)}</div>\n<div class="channel">${escapeHtml(channel.name ?? '')}</div>\n</div>\n<div class="meta">\n`)
    const meta = (label: string, value: string | null | undefined) => parts.push(
      `<div class="meta-item">\n<span class="meta-label">${escapeHtml(label)}</span>\n<div class="meta-value">${escapeHtml(!value || !value.trim() ? '-' : value)}</div>\n</div>\n`)
    meta('Betreff', ticket.subject)
    meta('Ersteller', this.userLabel(ticket.ownerId))
    meta('Erstellt', formatFull(ticket.createdAt))
    meta('Erste Antwort', responseTimeText(ticket))
    meta('Laufzeit', runtimeText(ticket))
    if (ticket.closedAt) {
      meta('Geschlossen', formatFull(ticket.closedAt))
      meta('Geschlossen von', this.userLabel(ticket.closedById))
      meta('Grund', !ticket.closeReason || !ticket.closeReason.trim() ? 'kein Grund angegeben' : ticket.closeReason)
    }
    meta('Nachrichten', limited ? messageCount + ' von maximal ' + limit : String(messageCount))
    meta('Exportiert', formatFull(new Date()))
    parts.push('</div>\n')
    if (participants.length) {
      parts.push('<div class="channel-group">\n<div class="channel-group-title">Teilnehmer</div>\n<ul class="participants">\n')
      for (const [name, count] of participants) parts.push(`<li><span class="participant-name">${escapeHtml(name)}</span><span class="participant-count">${count}</span></li>\n`)
      parts.push('</ul>\n</div>\n')
    }
    const topic = !ticket.subject || !ticket.subject.trim() ? category.label : category.label + ' · ' + ticket.subject
    const closed = ticket.status === 'CLOSED'
    parts.push(`</aside>\n<main class="chat">\n<header class="chat-header">\n<span class="hash">#</span>\n<span class="chat-title">${escapeHtml(channel.name ?? '')}</span>\n`
      + `<span class="chat-topic">${escapeHtml(topic)}</span>\n<span class="status-pill ${closed ? 'status-closed' : 'status-open'}">${closed ? 'geschlossen' : 'offen'}</span>\n</header>\n`)
    if (limited) parts.push(`<div class="notice">Dieses Transkript ist auf die letzten ${limit} Nachrichten begrenzt.</div>\n`)
    parts.push('<section class="messages">\n')
  }

  private serverInitials(guildName: string) {
    const cleanName = (guildName ?? '').trim()
    if (!cleanName) return 'T'
    let initials = ''
    for (const part of cleanName.split(/\s+/)) {
      if (part) initials += part[0]
      if (initials.length === 2) break
    }
    return escapeHtml(initials.toUpperCase())
  }

  private participants(messages: ApiMessage[]): [string, number][] {
    const counts = new Map<string, number>()
    for (const message of messages) {
      const name = this.authorName(message)
      counts.set(name, (counts.get(name) ?? 0) + 1)
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].toLowerCase().localeCompare(b[0].toLowerCase()))
  }

  userLabel(userId: string | null | undefined) {
    if (!userId || !userId.trim()) return 'unbekannt'
    const member = this.guild.members.get(userId)
    if (member) return memberEffectiveName(member) + ' (' + userId + ')'
    const user = this.client.cache.user(userId)
    return user ? userEffectiveName(user) + ' (' + userId + ')' : userId
  }

  private authorName(message: ApiMessage) {
    const member = this.guild.members.get(message.author.id)
    if (member) return memberEffectiveName(member)
    if (message.member?.nick) return message.member.nick
    return userEffectiveName(message.author)
  }

  private authorAvatarUrl(message: ApiMessage) {
    const member = this.guild.members.get(message.author.id)
    return member ? memberAvatarUrl(member) : userAvatarUrl(message.author)
  }

  // ------------------------------------------------------------- Nachrichten

  private message(parts: string[], message: ApiMessage, grouped: boolean) {
    const time = new Date(message.timestamp)
    const edited = !!message.edited_timestamp
    parts.push(`<article class="${grouped ? 'message grouped' : 'message'}" id="message-${escapeAttr(message.id)}">\n`)
    if (grouped) {
      parts.push(`<span class="gutter-time">${formatTime(time)}</span>\n<div class="message-body">\n`)
    } else {
      parts.push(`<img class="avatar" src="${escapeAttr(this.authorAvatarUrl(message))}" alt="" loading="lazy">\n<div class="message-body">\n<div class="message-head">\n`
        + `<span class="author">${escapeHtml(this.authorName(message))}</span>\n`)
      if (message.author.bot) parts.push('<span class="bot-tag">Bot</span>\n')
      parts.push(`<span class="timestamp">${formatMessage(time)}</span>\n`)
      if (edited) parts.push('<span class="timestamp">(bearbeitet)</span>\n')
      parts.push('</div>\n')
    }
    if (grouped && edited) parts.push('<span class="timestamp">(bearbeitet)</span>\n')

    const reference = message.referenced_message
    if (reference) {
      let preview = normalize(reference.content)
      if (!preview) preview = reference.attachments?.length ? 'Anhang' : 'kein Textinhalt'
      parts.push(`<div class="timestamp">Antwort auf ${escapeHtml(this.authorName(reference))}: ${escapeHtml(truncate(preview, 120))}</div>\n`)
    }

    const text = normalize(message.content)
    if (text) {
      parts.push(`<div class="content">${this.renderContent(message, text)}</div>\n`)
    } else if (!message.components?.length && !message.attachments.length && !message.embeds.length && !message.sticker_items?.length) {
      parts.push('<div class="content empty">(kein Textinhalt)</div>\n')
    }

    this.components(parts, message)
    this.attachments(parts, message)
    this.embeds(parts, message)
    this.stickers(parts, message)
    this.reactions(parts, message)
    parts.push(`<a class="jump" href="${escapeAttr(messageJumpUrl(message.guild_id ?? this.guild.id, message.channel_id, message.id))}">Zur Nachricht springen</a>\n</div>\n</article>\n`)
  }

  private renderContent(message: ApiMessage | null, raw: string | null | undefined) {
    if (!raw || !raw.trim()) return ''
    return markdownToHtml(raw, (segment) => this.renderTokens(message, segment))
  }

  private renderTokens(message: ApiMessage | null, raw: string) {
    if (!raw) return ''
    return escapeTokens(raw, (match) => {
      const [, animated, emojiName, emojiId, userId, roleId, channelId, commandName] = match
      if (emojiId) return customEmojiHtml(emojiName, emojiId, customEmojiUrl(emojiId, !!animated), 'custom-emoji')
      if (userId) return mentionHtml('@', this.userDisplayName(message, userId))
      if (roleId) return mentionHtml('@', this.guild.roles.get(roleId)?.name ?? roleId)
      if (channelId) return mentionHtml('#', this.guild.channels.get(channelId)?.name ?? channelId)
      if (commandName) return mentionHtml('/', commandName)
      const url = match[0]
      return `<a href="${escapeAttr(url)}" target="_blank" rel="noreferrer">${escapeHtml(url)}</a>`
    })
  }

  private userDisplayName(message: ApiMessage | null, userId: string) {
    if (message) {
      const member = mentionedMembers(this.client, message).find((item) => item.user.id === userId)
      if (member) return memberEffectiveName(member)
      const user = mentionedUsers(message).find((item) => item.id === userId)
      if (user) return userEffectiveName(user)
    }
    const member = this.guild.members.get(userId)
    if (member) return memberEffectiveName(member)
    const user = this.client.cache.user(userId)
    return user ? userEffectiveName(user) : userId
  }

  private attachments(parts: string[], message: ApiMessage) {
    if (!message.attachments.length) return
    parts.push('<div class="attachments">\n')
    for (const attachment of message.attachments) {
      const ext = extension(attachment.filename)
      if (IMAGE_EXTENSIONS.includes(ext)) {
        parts.push(`<a class="image-preview" href="${escapeAttr(attachment.url)}" target="_blank" rel="noreferrer">\n<img src="${escapeAttr(attachment.url)}" alt="${escapeAttr(attachment.filename)}">\n</a>\n`)
        continue
      }
      const metaParts: string[] = []
      if (attachment.content_type?.trim()) metaParts.push(attachment.content_type)
      metaParts.push(readableSize(attachment.size))
      if ((attachment.width ?? 0) > 0 && (attachment.height ?? 0) > 0) metaParts.push(attachment.width + 'x' + attachment.height)
      if (attachment.filename.startsWith('SPOILER_')) metaParts.push('Spoiler')
      const link = `<a class="attachment" href="${escapeAttr(attachment.url)}" target="_blank" rel="noreferrer">${escapeHtml(attachment.filename)} <span class="attachment-meta">${escapeHtml(metaParts.join(' • '))}</span></a>\n`
      if (VIDEO_EXTENSIONS.includes(ext)) parts.push(`<video class="video-preview" controls src="${escapeAttr(attachment.url)}"></video>\n`)
      parts.push(link)
    }
    parts.push('</div>\n')
  }

  private embeds(parts: string[], message: ApiMessage) {
    if (!message.embeds.length) return
    parts.push('<div class="embeds">\n')
    for (const embed of message.embeds) {
      const color = embed.color ? '#' + (embed.color & 0xffffff).toString(16).toUpperCase().padStart(6, '0') : '#5865f2'
      parts.push(`<div class="embed" style="border-left-color: ${color}">\n<div class="embed-grid">\n<div>\n`)
      if (embed.provider?.name?.trim()) {
        parts.push(embed.provider.url?.trim()
          ? `<a class="embed-provider" href="${escapeAttr(embed.provider.url)}" target="_blank" rel="noreferrer">${escapeHtml(embed.provider.name)}</a>\n`
          : `<div class="embed-provider">${escapeHtml(embed.provider.name)}</div>\n`)
      }
      if (embed.author?.name?.trim()) {
        const authorText = this.renderContent(message, embed.author.name)
        parts.push('<div class="embed-author">\n')
        if (embed.author.icon_url?.trim()) parts.push(`<img src="${escapeAttr(embed.author.icon_url)}" alt="">\n`)
        parts.push(embed.author.url?.trim() ? `<a href="${escapeAttr(embed.author.url)}" target="_blank" rel="noreferrer">${authorText}</a>\n` : authorText)
        parts.push('</div>\n')
      }
      if (embed.title?.trim()) {
        const titleHtml = this.renderContent(message, embed.title)
        parts.push(embed.url?.trim()
          ? `<a class="embed-title" href="${escapeAttr(embed.url)}" target="_blank" rel="noreferrer">${titleHtml}</a>\n`
          : `<div class="embed-title">${titleHtml}</div>\n`)
      }
      if (embed.description?.trim()) parts.push(`<div class="embed-description">${this.renderContent(message, embed.description)}</div>\n`)
      if (embed.fields?.length) {
        parts.push('<div class="embed-fields">\n')
        for (const field of embed.fields) {
          parts.push(`<div class="${field.inline ? 'embed-field' : 'embed-field embed-field-full'}">\n<div class="embed-field-name">${this.renderContent(message, field.name)}</div>\n`
            + `<div class="embed-field-value">${this.renderContent(message, field.value)}</div>\n</div>\n`)
        }
        parts.push('</div>\n')
      }
      if (embed.image?.url) parts.push(`<a href="${escapeAttr(embed.image.url)}" target="_blank" rel="noreferrer"><img class="embed-image" src="${escapeAttr(embed.image.url)}" alt=""></a>\n`)
      if (embed.video?.url?.trim()) parts.push(`<a class="attachment" href="${escapeAttr(embed.video.url)}" target="_blank" rel="noreferrer">Video öffnen</a>\n`)
      const hasFooter = !!embed.footer?.text?.trim()
      if (hasFooter || embed.timestamp) {
        parts.push('<div class="embed-footer">\n')
        if (hasFooter && embed.footer!.icon_url?.trim()) parts.push(`<img src="${escapeAttr(embed.footer!.icon_url)}" alt="">\n`)
        if (hasFooter) parts.push(`<span>${escapeHtml(embed.footer!.text)}</span>`)
        if (embed.timestamp) {
          if (hasFooter) parts.push('<span>•</span>')
          parts.push(`<span>${formatMessage(new Date(embed.timestamp))}</span>`)
        }
        parts.push('</div>\n')
      }
      parts.push('</div>\n')
      if (embed.thumbnail?.url) parts.push(`<a href="${escapeAttr(embed.thumbnail.url)}" target="_blank" rel="noreferrer"><img class="embed-thumbnail" src="${escapeAttr(embed.thumbnail.url)}" alt=""></a>\n`)
      parts.push('</div>\n</div>\n')
    }
    parts.push('</div>\n')
  }

  private stickers(parts: string[], message: ApiMessage) {
    if (!message.sticker_items?.length) return
    parts.push('<div class="stickers">\n')
    for (const sticker of message.sticker_items) {
      const ext = sticker.format_type === 4 ? 'gif' : sticker.format_type === 3 ? 'json' : 'png'
      const url = `https://media.discordapp.net/stickers/${sticker.id}.${ext}`
      parts.push(`<a class="sticker" href="${escapeAttr(url)}" target="_blank" rel="noreferrer">\n<img class="sticker-image" src="${escapeAttr(url)}" alt="${escapeAttr(sticker.name)}">\n<span>Sticker: ${escapeHtml(sticker.name)}</span>\n</a>\n`)
    }
    parts.push('</div>\n')
  }

  private reactions(parts: string[], message: ApiMessage) {
    if (!message.reactions?.length) return
    parts.push('<div class="reactions">\n')
    for (const reaction of message.reactions) parts.push(`<span class="reaction">${this.reactionEmoji(reaction.emoji)} ${reaction.count}</span>\n`)
    parts.push('</div>\n')
  }

  private reactionEmoji(emoji: ApiEmoji) {
    if (emoji.id) return customEmojiHtml(emoji.name, emoji.id, customEmojiUrl(emoji.id, !!emoji.animated), 'reaction-emoji')
    return escapeHtml(emoji.name)
  }

  // ------------------------------------------------------------- Components V2

  private components(parts: string[], message: ApiMessage) {
    if (!message.components?.length) return
    parts.push('<div class="components">')
    for (const component of message.components) this.component(parts, component, message)
    parts.push('</div>')
  }

  private component(parts: string[], component: ApiComponent, message: ApiMessage) {
    const children = (component.components as ApiComponent[] | undefined) ?? []
    switch (component.type) {
      case ComponentType.CONTAINER: {
        const accent = typeof component.accent_color === 'number' ? ` style="border-left-color:#${(component.accent_color & 0xffffff).toString(16).toUpperCase().padStart(6, '0')}"` : ''
        parts.push(`<div class="component-container"${accent}>`)
        for (const child of children) this.component(parts, child, message)
        parts.push('</div>')
        break
      }
      case ComponentType.TEXT_DISPLAY:
        parts.push(`<div class="component-text">${this.renderContent(message, String(component.content ?? ''))}</div>`)
        break
      case ComponentType.SECTION: {
        parts.push('<div class="component-section"><div class="component-section-body">')
        for (const child of children) this.component(parts, child, message)
        parts.push('</div>')
        if (component.accessory) {
          parts.push('<div class="component-accessory">')
          this.component(parts, component.accessory as ApiComponent, message)
          parts.push('</div>')
        }
        parts.push('</div>')
        break
      }
      case ComponentType.SEPARATOR:
        parts.push(component.divider === false ? '<div class="component-space"></div>' : '<hr class="component-separator">')
        break
      case ComponentType.MEDIA_GALLERY: {
        const items = (component.items as { media?: { url?: string; proxy_url?: string }; description?: string }[] | undefined) ?? []
        if (!items.length) break
        parts.push('<div class="component-gallery">')
        for (const item of items) {
          const url = item.media?.proxy_url || item.media?.url
          if (!url || !url.trim()) continue
          parts.push(`<a href="${escapeAttr(url)}" target="_blank" rel="noreferrer"><img src="${escapeAttr(url)}" alt="${escapeAttr(item.description ?? '')}" loading="lazy"></a>`)
        }
        parts.push('</div>')
        break
      }
      case ComponentType.FILE: {
        const file = component.file as { url?: string; proxy_url?: string } | undefined
        const url = file?.proxy_url || file?.url
        if (!url || !url.trim()) break
        const withoutQuery = url.includes('?') ? url.substring(0, url.indexOf('?')) : url
        const name = withoutQuery.substring(withoutQuery.lastIndexOf('/') + 1) || url
        parts.push(`<a class="component-file" href="${escapeAttr(url)}" target="_blank" rel="noreferrer">${escapeHtml(name)}</a>`)
        break
      }
      case ComponentType.ACTION_ROW:
        if (!children.length) break
        parts.push('<div class="component-actions">')
        for (const child of children) this.component(parts, child, message)
        parts.push('</div>')
        break
      case ComponentType.BUTTON: {
        const emoji = component.emoji as ApiEmoji | undefined
        let labelText = typeof component.label === 'string' ? component.label : ''
        if (!labelText.trim() && emoji) labelText = emoji.id ? `<${emoji.animated ? 'a' : ''}:${emoji.name}:${emoji.id}>` : emoji.name ?? ''
        if (!labelText.trim()) labelText = 'Button'
        if (typeof component.url === 'string' && component.url.trim()) {
          parts.push(`<a class="component-button link" href="${escapeAttr(component.url)}" target="_blank" rel="noreferrer">${escapeHtml(labelText)}</a>`)
        } else {
          parts.push(`<span class="component-button">${escapeHtml(labelText)}</span>`)
        }
        break
      }
      case ComponentType.STRING_SELECT:
      case ComponentType.USER_SELECT:
      case ComponentType.ROLE_SELECT:
      case ComponentType.MENTIONABLE_SELECT:
      case ComponentType.CHANNEL_SELECT: {
        const placeholder = typeof component.placeholder === 'string' && component.placeholder.trim() ? component.placeholder : 'Auswahlmenü'
        parts.push(`<span class="component-select">${escapeHtml(placeholder)}</span>`)
        break
      }
      case ComponentType.THUMBNAIL: {
        const media = component.media as { url?: string; proxy_url?: string } | undefined
        const url = media?.proxy_url || media?.url
        if (!url || !url.trim()) break
        parts.push(`<img class="component-thumbnail" src="${escapeAttr(url)}" alt="${escapeAttr(String(component.description ?? ''))}" loading="lazy">`)
        break
      }
      default:
        // Unbekannte Typen still übergehen – ein Transkript soll nie an neuen Features scheitern.
        break
    }
  }
}

/** Ersetzt Tokens per Callback und escaped alles dazwischen. */
function escapeTokens(raw: string, replace: (match: RegExpExecArray) => string) {
  let rendered = ''
  let index = 0
  CONTENT_TOKEN_PATTERN.lastIndex = 0
  for (let match = CONTENT_TOKEN_PATTERN.exec(raw); match; match = CONTENT_TOKEN_PATTERN.exec(raw)) {
    rendered += escapeHtml(raw.substring(index, match.index))
    rendered += replace(match)
    index = match.index + match[0].length
  }
  return rendered + escapeHtml(raw.substring(index))
}
