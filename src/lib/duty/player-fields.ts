/**
 * Macht aus dem Spieler-Objekt der Player-Online-API eine Anzeigeliste.
 * Unbekannte Felder werden mitgenommen, damit neue Angaben der API ohne Umbau erscheinen.
 */

export type PlayerField = { key: string; label: string; value: string; money: boolean }

type UnknownRecord = Record<string, unknown>

const MAX_FIELDS = 100
const MAX_DEPTH = 4

const LABELS: Record<string, string> = {
  name: 'Name', playername: 'Name', displayname: 'Name', firstname: 'Vorname', lastname: 'Nachname',
  job: 'Job', joblabel: 'Job', grade: 'Dienstgrad', jobgrade: 'Dienstgrad', gang: 'Gang', group: 'Gruppe',
  onduty: 'Im Dienst', duty: 'Im Dienst',
  cash: 'Bargeld', money: 'Bargeld', bank: 'Bankkonto', blackmoney: 'Schwarzgeld', dirtymoney: 'Schwarzgeld',
  balance: 'Kontostand', salary: 'Gehalt', crypto: 'Krypto',
  ping: 'Ping', playtimeseconds: 'Spielzeit', playtime: 'Spielzeit', connectedat: 'Verbunden seit', joinedat: 'Verbunden seit',
  identifier: 'Kennung', license: 'Lizenz', steamid: 'Steam-ID', phone: 'Telefon', phonenumber: 'Telefon',
  dateofbirth: 'Geburtsdatum', level: 'Level', id: 'ID', source: 'Server-ID', serverid: 'Server-ID',
}
const MONEY = new Set(['cash', 'money', 'bank', 'blackmoney', 'dirtymoney', 'balance', 'salary'])
/** Zugangsdaten und Netzwerkadressen gehören auch dann nicht in den Browser, wenn die API sie mitschickt. */
const HIDDEN = /token|secret|password|endpoint|^ip$|ipaddress/
/** Angaben zur Abfrage selbst, nicht zum Spieler. */
const STATUS_KEYS = new Set(['success', 'discordid', 'discord', 'online', 'isonline', 'scriptconnected', 'isscriptconnected', 'connected', 'lastheartbeat', 'heartbeatat'])

const normalize = (key: string) => key.toLowerCase().replace(/[^a-z0-9]/g, '')
const isRecord = (value: unknown): value is UnknownRecord => !!value && typeof value === 'object' && !Array.isArray(value)

function labelFor(key: string) {
  const known = LABELS[normalize(key)]
  if (known) return known
  const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

function formatDate(value: string | number) {
  const date = new Date(typeof value === 'number' && value < 10_000_000_000 ? value * 1000 : value)
  return Number.isNaN(date.getTime())
    ? null
    : `${date.toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Berlin' })} Uhr`
}

function formatValue(key: string, value: string | number | boolean): { value: string; money: boolean } {
  const id = normalize(key)
  if (typeof value === 'boolean') return { value: value ? 'Ja' : 'Nein', money: false }
  if (MONEY.has(id) && value !== '' && Number.isFinite(Number(value))) {
    return { value: `${Number(value).toLocaleString('de-DE')} $`, money: true }
  }
  if (/playtime/.test(id) && Number.isFinite(Number(value))) {
    const minutes = Math.floor(Number(value) / 60)
    return { value: `${Math.floor(minutes / 60)} Std. ${minutes % 60} Min.`, money: false }
  }
  if (/[a-z]At$|_at$/.test(key)) return { value: formatDate(value) ?? String(value), money: false }
  if (id === 'ping') return { value: `${value} ms`, money: false }
  return { value: String(value).slice(0, 300), money: false }
}

export function playerFields(source: unknown): PlayerField[] {
  const fields: PlayerField[] = []

  const add = (path: string, key: string, value: unknown, depth: number, prefix: string) => {
    if (fields.length >= MAX_FIELDS || HIDDEN.test(normalize(key))) return
    if (value === null || value === undefined || value === '') return
    if (Array.isArray(value)) {
      if (value.every((entry) => typeof entry !== 'object')) {
        if (value.length) fields.push({ key: path, label: prefix + labelFor(key), value: value.join(', ').slice(0, 300), money: false })
        return
      }
      value.forEach((entry, index) => {
        // Konten als Liste, z. B. [{ name: 'bank', money: 500 }]
        const amount = isRecord(entry) ? entry.money ?? entry.balance : undefined
        if (isRecord(entry) && typeof entry.name === 'string' && (typeof amount === 'number' || typeof amount === 'string')) {
          if (HIDDEN.test(normalize(entry.name))) return
          const known = MONEY.has(normalize(entry.name))
          const label = known || typeof entry.label !== 'string' ? labelFor(entry.name) : entry.label
          fields.push({ key: `${path}.${index}`, label, ...formatValue(known ? entry.name : 'money', amount) })
        } else walk(entry, `${path}.${index}`, depth + 1, `${prefix}${labelFor(key)} ${index + 1}: `)
      })
      return
    }
    if (isRecord(value)) {
      // Geld-Objekte wie { cash, bank } brauchen keinen Vorsatz, die Namen sind eindeutig.
      const plain = ['money', 'accounts', 'player', 'character'].includes(normalize(key))
      walk(value, path, depth + 1, plain ? prefix : `${prefix}${labelFor(key)}: `)
      return
    }
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') return
    fields.push({ key: path, label: prefix + labelFor(key), ...formatValue(key, value) })
  }

  const walk = (value: unknown, path: string, depth: number, prefix: string) => {
    if (!isRecord(value) || depth > MAX_DEPTH) return
    for (const [key, entry] of Object.entries(value)) {
      if (depth === 0 && STATUS_KEYS.has(normalize(key))) continue
      add(path ? `${path}.${key}` : key, key, entry, depth, prefix)
    }
  }

  walk(source, '', 0, '')
  return fields
}
