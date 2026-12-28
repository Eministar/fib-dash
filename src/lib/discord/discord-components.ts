import { designBanner, designEmoji, type DesignId } from './discord-design'

export const DISCORD_COMPONENTS_V2_FLAG = 1 << 15

export type DiscordMessageComponent = Record<string, unknown>

export function textDisplay(content: string): DiscordMessageComponent {
  return {
    type: 10,
    content,
  }
}

export function separator(): DiscordMessageComponent {
  return {
    type: 14,
    divider: true,
    spacing: 1,
  }
}

/**
 * Bilder und Videos direkt in der Nachricht (Media Gallery, höchstens 10).
 * `attachment://name` verweist auf eine im selben Request hochgeladene Datei.
 */
export function mediaGallery(urls: string[]): DiscordMessageComponent {
  return {
    type: 12,
    items: urls.slice(0, 10).map((url) => ({ media: { url } })),
  }
}

export function actionRow(components: DiscordMessageComponent[]): DiscordMessageComponent {
  return {
    type: 1,
    components,
  }
}

/** Container bewusst ohne Akzentfarbe – alle Meldungen wirken gleich ruhig. */
export function container(components: DiscordMessageComponent[]): DiscordMessageComponent {
  return {
    type: 17,
    components,
  }
}

/** Link-Button (Style 5). Braucht keine Interaction — öffnet nur eine URL. */
export function linkButton(label: string, url: string): DiscordMessageComponent {
  return {
    type: 2,
    style: 5,
    label: label.slice(0, 80),
    url,
  }
}

/**
 * Meldung in einem Container. Das Motiv liefert das Banner ganz oben; `null` nur
 * für reine Fortsetzungen direkt unter einer Meldung, die schon ein Banner hat.
 */
export function componentMessage(
  design: DesignId | null,
  components: DiscordMessageComponent[],
  options?: { allowedMentions?: Record<string, unknown>; accentColor?: number },
) {
  const box = container(design ? [designBanner(design), ...components] : components)
  // Akzent nur, wo die Farbe etwas bedeutet (z. B. Aktenstatus).
  if (options?.accentColor !== undefined) box.accent_color = options.accentColor
  return {
    flags: DISCORD_COMPONENTS_V2_FLAG,
    allowed_mentions: options?.allowedMentions ?? { parse: [] },
    components: [box],
  }
}

/** Zwischenüberschrift innerhalb einer Meldung. */
export function markdownSubheading(title: string) {
  return `### ${title}`
}

/** Großer Titel mit dem Emoji des Motivs. */
export function markdownTitle(design: DesignId, title: string) {
  return `# ${designEmoji(design)} ${title}`
}

/** Titelzeile; der Betreff (meist ein Name) steht fett darunter statt in derselben Zeile. */
export function markdownHeader(design: DesignId, title: string, subject?: string | null) {
  return `${markdownTitle(design, title)}${subject?.trim() ? `
**${markdownPlain(subject.trim())}**` : ''}`
}

// Mentions, Rollen, Channels, Zeitstempel, Custom-Emojis, Links und vorhandener
// Inline-Code bleiben außerhalb der Backticks, sonst rendert Discord sie nicht.
const RICH_TOKEN = /(<(?:@[!&]?|#|t:|a?:\w+:)[^>]+>|https?:\/\/\S+|`[^`]+`)/
const VALUE_SEPARATOR = /(\s*(?:·|→|->)\s*)/

function codeSegment(text: string) {
  return text
    .split(VALUE_SEPARATOR)
    .map((piece, index) => {
      const value = piece.trim()
      if (index % 2 === 1 || !value) return piece
      const leading = piece.match(/^\s*/)?.[0] ?? ''
      const trailing = piece.match(/\s*$/)?.[0] ?? ''
      return `${leading}\`${value.replace(/`/g, "'")}\`${trailing}`
    })
    .join('')
}

/** Setzt Klartext eines Werts in Backticks; Mentions & Zeitstempel bleiben klickbar. */
export function markdownCode(value: string) {
  return value
    .replace(/\*\*/g, '')
    .split(RICH_TOKEN)
    .map((part, index) => (index % 2 === 1 ? part : codeSegment(part)))
    .join('')
}

const PLAIN_SPECIAL = /([\\*_~|`[\]])/g

/**
 * Klartext ohne ungewollte Formatierung: Sternchen, Unterstriche usw. werden
 * maskiert, Mentions, Zeitstempel, Links und gewollter Inline-Code bleiben.
 * Ersetzt in den Zeilen die frühere Code-Darstellung jedes Werts.
 */
export function markdownPlain(value: string) {
  return value
    .split(RICH_TOKEN)
    .map((part, index) => (index % 2 === 1 ? part : part.replace(PLAIN_SPECIAL, '\\$1')))
    .join('')
    .replace(/^(\s*)([#>-])/gm, '$1\\$2')
}

const LONG_VALUE_CHARS = 90

export function markdownRows(rows: Array<{ label: string; value: string | null | undefined }>) {
  return rows
    .filter((row): row is { label: string; value: string } => Boolean(row.value?.trim()))
    .map((row) => {
      const value = row.value.trim()
      // Längere Freitexte (Begründungen, Notizen) lesen sich als Zitat besser als als Code.
      if (value.includes('\n') || value.length > LONG_VALUE_CHARS) {
        return `**${row.label}**\n${markdownQuote(value.replace(/\*\*/g, ''))}`
      }
      return `**${row.label}:** ${markdownPlain(value.replace(/\*\*/g, ''))}`
    })
    .join('\n')
}

export function markdownQuote(value: string | null | undefined) {
  if (!value?.trim()) return ''
  return value.trim().split('\n').map((line) => `> ${line}`).join('\n')
}

export function markdownMeta(parts: Array<string | null | undefined>) {
  return `-# ${parts.filter(Boolean).join(' · ')}`
}

export function markdownTextDisplays(parts: Array<string | null | undefined>, maxChars = 3900) {
  const chunks: string[] = []
  let current = ''

  for (const part of parts.map((value) => value?.trim()).filter((value): value is string => Boolean(value))) {
    const candidate = current ? `${current}\n\n${part}` : part
    if (candidate.length <= maxChars) {
      current = candidate
      continue
    }
    if (current) chunks.push(current)
    current = part.length <= maxChars ? part : `${part.slice(0, maxChars - 1)}…`
  }

  if (current) chunks.push(current)
  return chunks.flatMap((content, index) => index === 0 ? [textDisplay(content)] : [separator(), textDisplay(content)])
}
