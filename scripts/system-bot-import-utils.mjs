// Shared by the server importer and its offline tests. Never logs record values.
export function parseProperties(text) {
  const result = Object.create(null)
  const unescape = (value) => value.replace(/\\u([0-9a-f]{4})|\\(.)/gi, (_, hex, char) => hex ? String.fromCharCode(parseInt(hex, 16)) : ({ n: '\n', r: '\r', t: '\t', f: '\f' }[char] ?? char))
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/)
  for (let index = 0; index < lines.length; index++) {
    let line = lines[index].trimStart()
    if (!line || /^[#!]/.test(line)) continue
    while ((line.match(/\\+$/)?.[0].length ?? 0) % 2 === 1 && index + 1 < lines.length) line = line.slice(0, -1) + lines[++index].trimStart()
    const match = line.match(/^((?:\\.|[^\s:=\\])*)(?:\s*[=:]\s*|\s+)?(.*)$/)
    if (match) result[unescape(match[1])] = unescape(match[2])
  }
  return result
}

export function convertValue(value, field, location) {
  if (value === null || value === undefined) {
    if (field.isRequired) throw new Error(`${location}: Pflichtwert fehlt`)
    return null
  }
  if (field.type === 'DateTime') {
    // Java Instant.toString(), including nanoseconds, is always UTC.
    const date = value instanceof Date ? value : new Date(String(value))
    if (!Number.isFinite(date.getTime())) throw new Error(`${location}: ungültiger Zeitstempel`)
    return date
  }
  if (field.type === 'Boolean') {
    if (![true, false, 0, 1, 0n, 1n, '0', '1'].includes(value)) throw new Error(`${location}: ungültiger Boolean`)
    return value === true || value === 1 || value === 1n || value === '1' ? 1 : 0
  }
  if (field.type === 'Int') {
    const number = Number(value)
    if (!Number.isSafeInteger(number) || number < -2147483648 || number > 2147483647) throw new Error(`${location}: ungültige Ganzzahl`)
    return number
  }
  if (field.type === 'BigInt') return BigInt(value)
  return String(value)
}
