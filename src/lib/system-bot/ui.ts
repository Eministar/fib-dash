import fs from 'node:fs'
import path from 'node:path'
import type { BotConfig } from './config'
import type { ApiComponent } from './discord/types'
import type { FileAttachment } from './discord/rest'
import { container as rawContainer, divider, mediaGallery, mediaItem, textDisplay } from './discord/components'
import { discordDateTime } from './util/time-formats'

/**
 * Gemeinsame Bausteine aller Module (Java: dev.eministar.discord.Components + Banner).
 */

export const CREDIT = 'Made by Emin'
const SEPARATOR = ' · '

// ---------------------------------------------------------------------------
// Banner
// ---------------------------------------------------------------------------

export type Banner = 'DEFAULT' | 'ACTIVITY' | 'AUTOBAN' | 'FEEDBACK' | 'MEMBERLIST' | 'STICKY' | 'APPLICATION' | 'TICKET' | 'WELCOME'

export const DEFAULT_BANNER_URL = 'https://nerovfib.de/home/banner.png'

const BANNER_FILES: Record<Exclude<Banner, 'DEFAULT'>, string> = {
  ACTIVITY: 'activity.png',
  AUTOBAN: 'autoban.png',
  FEEDBACK: 'feedback.png',
  MEMBERLIST: 'memberlist.png',
  STICKY: 'sticky.png',
  APPLICATION: 'application.png',
  TICKET: 'ticket.png',
  WELCOME: 'welcome.png',
}

const bannerCache = new Map<Banner, Buffer | null>()

function bannerData(banner: Banner): Buffer | null {
  if (banner === 'DEFAULT') return null
  if (bannerCache.has(banner)) return bannerCache.get(banner) ?? null
  const file = path.join(/*turbopackIgnore: true*/ process.cwd(), 'public', 'system-bot', 'banners', BANNER_FILES[banner])
  try {
    const data = fs.readFileSync(file)
    bannerCache.set(banner, data)
    return data
  } catch {
    console.warn(`[SystemBot] Banner ${banner} fehlt unter ${file}, nutze das Standard-Banner.`)
    bannerCache.set(banner, null)
    return null
  }
}

/** Dateiname des Anhangs: Discord mag keine Umlaute, deshalb ASCII. */
export function bannerFileName(banner: Banner) {
  return `banner-${banner.toLowerCase()}.png`
}

export function bannerUrl(banner: Banner) {
  return bannerData(banner) ? `attachment://${bannerFileName(banner)}` : DEFAULT_BANNER_URL
}

/** Hängt alle in den Komponenten referenzierten Banner als Dateien an (wie JDA beim Senden). */
export function bannerAttachments(components: unknown): FileAttachment[] {
  const json = JSON.stringify(components ?? [])
  const files: FileAttachment[] = []
  for (const banner of Object.keys(BANNER_FILES) as Banner[]) {
    const name = bannerFileName(banner)
    if (!json.includes(`attachment://${name}`)) continue
    const data = bannerData(banner)
    if (data) files.push({ name, data, contentType: 'image/png' })
  }
  return files
}

export function bannerGallery(banner: Banner = 'DEFAULT'): ApiComponent {
  return mediaGallery(mediaItem(bannerUrl(banner), 'FIB Banner'))
}

// ---------------------------------------------------------------------------
// Überschriften und Container
// ---------------------------------------------------------------------------

/** `🕵️ Willkommen • FIB of Nerowood` */
export function title(config: BotConfig, emojiKey: string, text: string, context?: string | null) {
  const emoji = config.emojis.markdown(emojiKey)
  const prefix = emoji ? emoji + ' ' : ''
  const contextPart = context && context.trim() ? ' • ' + context : ''
  return prefix + text + contextPart
}

export function heading(config: BotConfig, emojiKey: string, text: string, context?: string | null) {
  return '### ' + title(config, emojiKey, text, context)
}

export function footer() {
  return '-# ' + CREDIT + SEPARATOR + discordDateTime(new Date())
}

/** Container mit Banner oben, Trennlinie und Fußzeile unten. */
export function container(children: (ApiComponent | null | undefined | false)[], banner: Banner = 'DEFAULT', accentColor?: number | null): ApiComponent {
  return rawContainer([
    bannerGallery(banner),
    ...children,
    divider(),
    textDisplay(footer()),
  ], accentColor)
}

export function systemContainer(config: BotConfig, heading: string, body: string, banner: Banner = 'DEFAULT') {
  return container([
    textDisplay('### ' + heading),
    divider(),
    textDisplay(body),
  ], banner)
}

export function success(config: BotConfig, body: string) {
  return systemContainer(config, title(config, 'verified', 'Erfolg', 'System'), body)
}

export function error(config: BotConfig, body: string) {
  return systemContainer(config, title(config, 'error', 'Fehler', 'System'), body)
}

/** Farbe aus `#RRGGBB` (java.awt.Color.decode). */
export function decodeColor(value: string) {
  const trimmed = value.trim()
  const parsed = trimmed.startsWith('#') ? Number.parseInt(trimmed.slice(1), 16)
    : trimmed.toLowerCase().startsWith('0x') ? Number.parseInt(trimmed.slice(2), 16)
      : Number.parseInt(trimmed, 10)
  return Number.isFinite(parsed) ? parsed & 0xffffff : 0xc9a44c
}
