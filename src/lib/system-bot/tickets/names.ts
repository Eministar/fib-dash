import { STATUS_INDICATORS, STATUS_WAITING, type TicketStatusIndicator } from './ticket-support'
import { formatDiscordChannelName } from '../../discord/channel-names'

export function sanitizeChannelName(value: string) {
  return (value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-+|-+$/g, '') || 'ticket').slice(0, 95).replace(/-+$/, '')
}

export function ticketNameParts(name: string) {
  let closed = name.startsWith('closed-')
  let body = closed ? name.slice(7) : name
  const status = STATUS_INDICATORS.find((item) => body.startsWith(`ㅏ${item.emoji}ㅓ`) || body.startsWith(item.emoji + '│') || body.startsWith(item.emoji + '-')) ?? STATUS_WAITING
  if (body.startsWith(`ㅏ${status.emoji}ㅓ`)) body = body.slice(`ㅏ${status.emoji}ㅓ`.length)
  else if (body.startsWith(status.emoji)) body = body.slice(status.emoji.length + 1)
  if (body.startsWith('closed-')) {
    closed = true
    body = body.slice(7)
  }
  return { closed, status, body }
}

export function composeTicketName(closed: boolean, status: TicketStatusIndicator, body: string) {
  return formatDiscordChannelName(status.emoji, (closed ? 'closed-' : '') + sanitizeChannelName(body)).slice(0, 95).replace(/-+$/, '')
}

export function claimName(name: string) {
  // Alte Form „[FIB-123] Max Mustermann“, neue Form „FIB-123 | Max Mustermann“, optional mit „[X]“ davor.
  const cleaned = name.trim().replace(/^(?:\[[^\]]+\]\s*)+/, '').replace(/^FIB[-\s]*\d+\s*(?:\|\s*)?/i, '')
  return cleaned.split(/\s+/).map(sanitizeChannelName).find((part) => !['dr', 'doktor'].includes(part)) ?? ''
}
