/**
 * Übersetzt Discord-Markdown nach HTML – für das Ticket-Transkript (Java: DiscordMarkdown).
 * Reiner Text zwischen den Auszeichnungen geht durch den Renderer (Escaping, Mentions, Emojis).
 */

export type TextRenderer = (plainText: string) => string

const SAFE_SCHEMES = ['http://', 'https://']

const isWhitespace = (char: string) => /\s/.test(char)
const isDigit = (char: string) => char >= '0' && char <= '9'
const stripLeading = (value: string) => value.replace(/^\s+/, '')

export function markdownToHtml(raw: string | null | undefined, renderer: TextRenderer): string {
  if (!raw || !raw.trim()) return ''
  const lines = raw.replaceAll('\r\n', '\n').replaceAll('\r', '\n').split('\n')
  let html = ''
  let index = 0
  while (index < lines.length) {
    const line = lines[index]
    if (stripLeading(line).startsWith('```')) {
      const result = appendCodeBlock(lines, index)
      html += result.html
      index = result.index
    } else if (!line.trim()) {
      index++
    } else if (headingLevel(line) > 0) {
      const level = headingLevel(line)
      const tag = 'h' + Math.min(5, level + 2)
      html += `<${tag}>${inline(stripLeading(line).substring(level).trim(), renderer)}</${tag}>`
      index++
    } else if (isQuote(line)) {
      const result = appendQuote(lines, index, renderer)
      html += result.html
      index = result.index
    } else if (bulletContent(line) !== null) {
      const result = appendList(lines, index, renderer, false)
      html += result.html
      index = result.index
    } else if (numberedContent(line) !== null) {
      const result = appendList(lines, index, renderer, true)
      html += result.html
      index = result.index
    } else {
      const result = appendParagraph(lines, index, renderer)
      html += result.html
      index = result.index
    }
  }
  return html
}

function appendCodeBlock(lines: string[], start: number) {
  let code = ''
  let index = start + 1
  let closed = false
  while (index < lines.length) {
    if (stripLeading(lines[index]).startsWith('```')) {
      closed = true
      index++
      break
    }
    if (code) code += '\n'
    code += lines[index]
    index++
  }
  if (!closed && !code) return { html: `<p>${escape(lines[start])}</p>`, index: start + 1 }
  return { html: `<pre class="code-block"><code>${escape(code)}</code></pre>`, index }
}

function appendQuote(lines: string[], start: number, renderer: TextRenderer) {
  let quoted = ''
  let index = start
  let first = true
  while (index < lines.length && isQuote(lines[index])) {
    if (!first) quoted += '\n'
    first = false
    quoted += quoteContent(lines[index])
    index++
  }
  return { html: `<blockquote>${markdownToHtml(quoted, renderer)}</blockquote>`, index }
}

function appendList(lines: string[], start: number, renderer: TextRenderer, numbered: boolean) {
  const tag = numbered ? 'ol' : 'ul'
  let html = `<${tag}>`
  let index = start
  while (index < lines.length) {
    const content = numbered ? numberedContent(lines[index]) : bulletContent(lines[index])
    if (content === null) break
    html += `<li>${inline(content, renderer)}</li>`
    index++
  }
  return { html: html + `</${tag}>`, index }
}

function appendParagraph(lines: string[], start: number, renderer: TextRenderer) {
  let paragraph = ''
  let index = start
  while (index < lines.length) {
    const line = lines[index]
    if (!line.trim() || headingLevel(line) > 0 || isQuote(line) || bulletContent(line) !== null
      || numberedContent(line) !== null || stripLeading(line).startsWith('```')) break
    if (paragraph) paragraph += '<br>'
    paragraph += inline(line, renderer)
    index++
  }
  return { html: `<p>${paragraph}</p>`, index }
}

function headingLevel(line: string) {
  const stripped = stripLeading(line)
  let level = 0
  while (level < stripped.length && stripped[level] === '#') level++
  if (level === 0 || level > 3 || level >= stripped.length || stripped[level] !== ' ') return 0
  return level
}

function isQuote(line: string) {
  const stripped = stripLeading(line)
  return stripped === '>' || stripped.startsWith('> ')
}

function quoteContent(line: string) {
  const stripped = stripLeading(line)
  return stripped === '>' ? '' : stripped.substring(2)
}

function bulletContent(line: string) {
  const stripped = stripLeading(line)
  if (stripped.startsWith('- ') || stripped.startsWith('* ')) return stripped.substring(2).trim()
  return null
}

function numberedContent(line: string) {
  const stripped = stripLeading(line)
  let digits = 0
  while (digits < stripped.length && isDigit(stripped[digits])) digits++
  if (digits === 0 || digits + 1 >= stripped.length || stripped[digits] !== '.' || stripped[digits + 1] !== ' ') return null
  return stripped.substring(digits + 2).trim()
}

// ------------------------------------------------------------------ inline

type Buffers = { html: string; plain: string }

function inline(text: string, renderer: TextRenderer): string {
  const buffers: Buffers = { html: '', plain: '' }
  let index = 0
  while (index < text.length) {
    const current = text[index]
    let next = -1
    if (current === '`') next = appendCodeSpan(text, index, buffers, renderer)
    else if (current === '[') next = appendMaskedLink(text, index, buffers, renderer)
    else if (current === '<') next = appendAngleLink(text, index, buffers, renderer)
    else if (current === '|') next = appendWrapped(text, index, '||', '<span class="spoiler">', '</span>', buffers, renderer)
    else if (current === '*' && text.startsWith('**', index)) next = appendWrapped(text, index, '**', '<strong>', '</strong>', buffers, renderer)
    else if (current === '_' && text.startsWith('__', index)) next = appendWrapped(text, index, '__', '<u>', '</u>', buffers, renderer)
    else if (current === '~' && text.startsWith('~~', index)) next = appendWrapped(text, index, '~~', '<s>', '</s>', buffers, renderer)
    else if (current === '*' || current === '_') next = appendWrapped(text, index, current, '<em>', '</em>', buffers, renderer)
    else if (current === 'h') next = appendBareLink(text, index, buffers, renderer)

    if (next > index) {
      index = next
    } else {
      buffers.plain += current
      index++
    }
  }
  flush(buffers, renderer)
  return buffers.html
}

function appendCodeSpan(text: string, start: number, buffers: Buffers, renderer: TextRenderer) {
  let ticks = 0
  while (start + ticks < text.length && text[start + ticks] === '`') ticks++
  const fence = '`'.repeat(ticks)
  const contentStart = start + ticks
  const close = text.indexOf(fence, contentStart)
  if (close < 0 || close === contentStart) return -1
  flush(buffers, renderer)
  buffers.html += `<code>${escape(text.substring(contentStart, close))}</code>`
  return close + ticks
}

function appendMaskedLink(text: string, start: number, buffers: Buffers, renderer: TextRenderer) {
  const labelEnd = text.indexOf(']', start + 1)
  if (labelEnd < 0 || labelEnd + 1 >= text.length || text[labelEnd + 1] !== '(') return -1
  const urlEnd = text.indexOf(')', labelEnd + 2)
  if (urlEnd < 0) return -1
  const url = text.substring(labelEnd + 2, urlEnd).trim()
  if (!isSafeUrl(url)) return -1
  const labelText = text.substring(start + 1, labelEnd)
  flush(buffers, renderer)
  buffers.html += link(url, inline(labelText, renderer))
  return urlEnd + 1
}

function appendAngleLink(text: string, start: number, buffers: Buffers, renderer: TextRenderer) {
  const close = text.indexOf('>', start + 1)
  if (close < 0) return -1
  const url = text.substring(start + 1, close).trim()
  if (!isSafeUrl(url)) return -1
  flush(buffers, renderer)
  buffers.html += link(url, escape(url))
  return close + 1
}

function appendBareLink(text: string, start: number, buffers: Buffers, renderer: TextRenderer) {
  if (!isSafeUrl(text.substring(start))) return -1
  let end = start
  while (end < text.length && !isWhitespace(text[end])) end++
  const url = trimUrlTail(text.substring(start, end))
  if (!url) return -1
  flush(buffers, renderer)
  buffers.html += link(url, escape(url))
  return start + url.length
}

function trimUrlTail(url: string) {
  let trimmed = url
  while (trimmed) {
    const last = trimmed[trimmed.length - 1]
    if ('.,;:!?"\''.includes(last)) trimmed = trimmed.slice(0, -1)
    else if (last === ')' && count(trimmed, ')') > count(trimmed, '(')) trimmed = trimmed.slice(0, -1)
    else break
  }
  return trimmed
}

function appendWrapped(text: string, start: number, fence: string, openTag: string, closeTag: string, buffers: Buffers, renderer: TextRenderer) {
  const contentStart = start + fence.length
  const close = text.indexOf(fence, contentStart)
  if (close < 0 || close === contentStart) return -1
  flush(buffers, renderer)
  buffers.html += openTag + inline(text.substring(contentStart, close), renderer) + closeTag
  return close + fence.length
}

function flush(buffers: Buffers, renderer: TextRenderer) {
  if (!buffers.plain) return
  buffers.html += renderer(buffers.plain)
  buffers.plain = ''
}

function link(url: string, labelHtml: string) {
  return `<a href="${escapeAttr(url)}" target="_blank" rel="noreferrer">${labelHtml}</a>`
}

function isSafeUrl(value: string) {
  const lower = value.toLowerCase()
  return SAFE_SCHEMES.some((scheme) => lower.startsWith(scheme))
}

function count(value: string, character: string) {
  let total = 0
  for (const char of value) if (char === character) total++
  return total
}

function escape(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function escapeAttr(value: string) {
  return escape(value).replaceAll('"', '&quot;')
}
