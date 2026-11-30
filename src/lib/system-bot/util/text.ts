/** Kleine Text-Helfer (Java: Snowflakes, TextChunks, TextInputs). */

export function isBlankId(id: string | null | undefined) {
  return !id || !id.trim() || id === '0'
}

export function channelMention(id: string | null | undefined) {
  return isBlankId(id) ? '`nicht gesetzt`' : `<#${id}>`
}

export function userMention(id: string | null | undefined) {
  return isBlankId(id) ? '`unbekannt`' : `<@${id}>`
}

export function roleMention(id: string | null | undefined) {
  return isBlankId(id) ? '`nicht gesetzt`' : `<@&${id}>`
}

/** Fügt Teile zu Blöcken zusammen, die höchstens maxLength Zeichen lang sind. */
export function joinChunks(parts: Iterable<string>, separator: string, maxLength: number) {
  const blocks: string[] = []
  let current = ''
  for (const part of parts) {
    if (!current) {
      current = part
      continue
    }
    if (current.length + separator.length + part.length > maxLength) {
      blocks.push(current)
      current = part
      continue
    }
    current += separator + part
  }
  if (current) blocks.push(current)
  return blocks
}

/** Wandelt literale `\n`, `\r\n`, `\t` aus Slash-Command-Optionen in echte Zeichen um. */
export function normalizeMultiline(raw: string | null | undefined) {
  if (raw === null || raw === undefined) return ''
  return raw.replaceAll('\\r\\n', '\n').replaceAll('\\n', '\n').replaceAll('\\t', '\t').trim()
}

/** Kommagetrennte IDs (JdbcBotDatabase.splitIds). */
export function splitIds(value: string | null | undefined) {
  if (!value?.trim()) return []
  return [...new Set(value.split(',').map((id) => id.trim()).filter((id) => id && id !== '0'))]
}

export function joinIds(ids: Iterable<string>) {
  return [...ids].join(',')
}

export function nullIfBlank(value: string | null | undefined) {
  return value && value.trim() ? value : null
}

export function emptyIfNull(value: string | null | undefined) {
  return value ?? ''
}

/** Java String#strip auf null-sichere Art. */
export function strip(value: string | null | undefined) {
  return (value ?? '').trim()
}

/** Kürzt auf maxLength UTF-16-Zeichen (wie Java substring) inklusive Suffix. */
export function truncate(value: string, maxLength: number, suffix = '…') {
  if (value.length <= maxLength) return value
  return value.slice(0, Math.max(0, maxLength - suffix.length)) + suffix
}

export function escapeHtml(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

/** Markdown-Sonderzeichen entschärfen (JDA: MarkdownSanitizer.escape). */
export function escapeMarkdown(value: string) {
  return value.replace(/([*_`~|>\\])/g, '\\$1')
}
