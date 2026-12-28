import { designBanner, designEmoji, type DesignId } from '../discord/discord-design'
import type { ApiComponent } from './discord/types'
import { container as rawContainer, divider, textDisplay } from './discord/components'
import { discordDateTime } from './util/time-formats'

/**
 * Gemeinsame Bausteine aller Module (Java: dev.eministar.discord.Components + Banner).
 */

export const CREDIT = 'Made by Emin'
const SEPARATOR = ' · '

// ---------------------------------------------------------------------------
// Überschriften und Container
// ---------------------------------------------------------------------------

/** `Willkommen • FIB of Nerowood` */
export function title(text: string, context?: string | null) {
  return context && context.trim() ? `${text} • ${context}` : text
}

/** Überschrift eines Containers mit dem Emoji seines Motivs. */
export function heading(design: DesignId, text: string, context?: string | null) {
  return `### ${designEmoji(design)} ${title(text, context)}`
}

export function footer() {
  return '-# ' + CREDIT + SEPARATOR + discordDateTime(new Date())
}

/** Container mit dem Banner des Motivs oben, Trennlinie und Fußzeile unten. */
export function container(design: DesignId, children: (ApiComponent | null | undefined | false)[], accentColor?: number | null): ApiComponent {
  return rawContainer([
    designBanner(design),
    ...children,
    divider(),
    textDisplay(footer()),
  ], accentColor)
}

export function systemContainer(design: DesignId, text: string, body: string) {
  return container(design, [
    textDisplay(heading(design, text)),
    divider(),
    textDisplay(body),
  ])
}

// Für allgemeine Rückmeldungen gibt es kein eigenes Motiv: Hinweis und Fehler passen.
export function success(body: string) {
  return systemContainer('fib_system_02', title('Erfolg', 'System'), body)
}

export function error(body: string) {
  return systemContainer('fib_system_01', title('Fehler', 'System'), body)
}

/** Farbe aus `#RRGGBB` (java.awt.Color.decode). */
export function decodeColor(value: string) {
  const trimmed = value.trim()
  const parsed = trimmed.startsWith('#') ? Number.parseInt(trimmed.slice(1), 16)
    : trimmed.toLowerCase().startsWith('0x') ? Number.parseInt(trimmed.slice(2), 16)
      : Number.parseInt(trimmed, 10)
  return Number.isFinite(parsed) ? parsed & 0xffffff : 0xc9a44c
}
